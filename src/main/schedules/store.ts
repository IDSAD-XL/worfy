// The Schedules of this Machine and the history of their runs (worfy-schedules ticket 03), in worfy's data folder:
// - <WORFY_DATA_DIR>/schedules/schedules.json — every Schedule;
// - <WORFY_DATA_DIR>/schedules/runs/<id>.json — the last 50 scheduled runs of one, oldest first.
//
// Consent (owner's decisions Q3 of the grilling and Q4 of the spec). Accept writes the fingerprint of the text, the
// Project, the Vendor and the exact model; consentHolds() counts it again from what the file holds, so a record without
// one, or one changed by hand, is Needs Accept and starts nothing. The state of a Schedule is counted, never stored.
//
// Every change is one synchronous read, change and write of the file, and nothing but the parsed form of a record is
// kept between calls: two changes (an Accept here, a Pause from a Linked machine) can neither interleave nor undo one
// another. A pause and a consent are two fields, so neither change takes the other's place either.
//
// A file that does not read is set aside (json-file.ts). A single record that does not read — a newer build's after
// Roll back (ADR-0089), or one edited by hand — is left out and stays in the file as it is, and the other Schedules go
// on; so does a line of a history, and so do the keys this build does not know. The log never names the text of a prompt.
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { z } from 'zod'
import { nextOccurrences } from '../../shared/schedules/recurrence'
import {
  ACTIVE_SCHEDULES_MAX,
  checkedRuleSchema,
  SCHEDULE_HISTORY_MAX,
  SCHEDULE_REASON_MAX,
  scheduledRunSchema,
  scheduleFieldsSchema,
  scheduleIdSchema,
  scheduleSchema,
  type AcceptedFrom,
  type PauseReason,
  type Schedule,
  type ScheduledRun,
  type ScheduleFields,
  type ScheduleState,
} from '../../shared/schedules/schedule'
import { appNow } from '../clock'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'
import { removeFile } from '../storage/remove'

export const ACTIVE_LIMIT_REFUSAL = `${ACTIVE_SCHEDULES_MAX} active schedules is the limit on this machine. Pause one first.`
export const NO_DATES_REFUSAL = 'This rule has no dates'

/** How many marks a Schedule keeps from before its clock was moved (kept): the newest. */
const TAKEN_BACK_MAX = 10

/** The marks `schedule` keeps once its own is replaced: that one is the newest of them. */
function kept({ handledUntil, resumedAt, takenBack = [] }: Schedule): NonNullable<Schedule['takenBack']> {
  const mark = { handledUntil, ...(resumedAt === undefined ? {} : { resumedAt }) }
  return [...takenBack.filter((each) => each.handledUntil !== handledUntil), mark].slice(-TAKEN_BACK_MAX)
}

const schedulesFileSchema = z.looseObject({ schedules: z.array(z.unknown()) })
const runsFileSchema = z.looseObject({ runs: z.array(z.unknown()) })
/** A record about to be written: its rule was checked when it came in. */
const recordSchema = scheduleSchema.extend({ rule: checkedRuleSchema })

/** A record of schedules.json: as it lies there, and what it says; null — it does not read. */
interface Entry {
  raw: unknown
  schedule: Schedule | null
}

type Consented = Pick<Schedule, 'prompt' | 'projectId' | 'vendor' | 'model'>

/** SHA-256 of the four fields consent is given to; as a JSON array, so no text moves from one field to the next unseen. */
export function fingerprintOf({ prompt, projectId, vendor, model }: Consented): string {
  return createHash('sha256').update(JSON.stringify([prompt, projectId, vendor, model])).digest('hex')
}

/**
 * Whether consent was given to what `schedule` holds. `model` — the exact model a run would get: the one its alias leads
 * to now, or the one of the record; null — the alias leads nowhere, and no consent holds.
 */
export function consentHolds(schedule: Schedule, model: string | null): boolean {
  return model !== null && schedule.consent?.fingerprint === fingerprintOf({ ...schedule, model })
}

/** An outcome with its text cut to what a line holds; anything else is the schema's to refuse. */
function clipped(outcome: NonNullable<ScheduledRun['outcome']>): NonNullable<ScheduledRun['outcome']> {
  if (outcome.kind === 'needs-you' || outcome.kind === 'error') return { ...outcome, reason: outcome.reason.slice(0, SCHEDULE_REASON_MAX) }
  return outcome.kind === 'skipped' && outcome.detail !== undefined ? { ...outcome, detail: outcome.detail.slice(0, SCHEDULE_REASON_MAX) } : outcome
}

/** The slug of a name: lower-case Latin letters, digits and dashes; `schedule` when the name has none of them. */
function slugOf(name: string): string {
  const words = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g)
  return words?.join('-').slice(0, 40).replace(/-$/, '') ?? 'schedule'
}

/** The slug of `name` that none of `taken` has: branches of two Schedules of a Project never meet. */
function freeSlug(name: string, taken: readonly string[]): string {
  const slug = slugOf(name)
  let free = slug
  for (let n = 2; taken.includes(free); n++) free = `${slug}-${n}`
  return free
}

const sameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

const refuseNoDates = (rule: Schedule['rule']): void => {
  if (nextOccurrences(rule, -Infinity, 1).length === 0) throw new Error(NO_DATES_REFUSAL)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const hasId = (raw: unknown, id: string): boolean => isObject(raw) && raw.id === id

/** Emits `changed` with the id of a Project, after each write that changed its Schedules or their history. */
export class ScheduleStore extends EventEmitter<{ changed: [projectId: string] }> {
  /**
   * The records as they were last parsed, by their JSON: reading a rule checks its first 500 dates, which is too much to
   * do for every Schedule on every call.
   */
  private parsed = new Map<string, Schedule | null>()

  /** Does no I/O: the files are read on each call. */
  constructor(
    private readonly dir: string,
    private readonly options: { now?: () => number } = {},
  ) {
    super()
  }

  private now(): number {
    return (this.options.now ?? appNow)()
  }

  private get file(): string {
    return join(this.dir, 'schedules.json')
  }

  /** The history file of a Schedule of the list; `id` is one of its ids, so never a path. */
  private runsFile(id: string): string {
    return join(this.dir, 'runs', `${scheduleIdSchema.parse(id)}.json`)
  }

  private read(): { file: z.output<typeof schedulesFileSchema>; entries: Entry[] } {
    const file = readJsonFile(this.file, schedulesFileSchema) ?? { schedules: [] }
    const parsed = new Map<string, Schedule | null>()
    const ids = new Set<string>()
    const entries = file.schedules.map((raw): Entry => {
      const key = JSON.stringify(raw)
      let schedule = this.parsed.get(key)
      if (schedule === undefined) {
        const result = scheduleSchema.safeParse(raw)
        schedule = result.success ? result.data : null
        if (!result.success) console.warn(`worfy: a schedule in ${this.file} could not be read and is left out\n${z.prettifyError(result.error)}`)
      }
      parsed.set(key, schedule)
      // Of two records with one id the first counts: the second has no history file of its own.
      if (schedule === null || ids.has(schedule.id)) return { raw, schedule: null }
      ids.add(schedule.id)
      return { raw, schedule }
    })
    this.parsed = parsed
    return { file, entries }
  }

  /** Every Schedule of this Machine, in the order they were made. */
  list(): Schedule[] {
    return this.read().entries.flatMap(({ schedule }) => (schedule === null ? [] : [schedule]))
  }

  /** The Schedule; an unknown id is an error. */
  get(id: string): Schedule {
    const schedule = this.list().find((each) => each.id === id)
    if (schedule === undefined) throw new Error(`No schedule with id ${id}`)
    return schedule
  }

  /** The state, counted at each call. Finished counts from the last date dealt with: a date that comes now is still to run. */
  stateOf(schedule: Schedule): ScheduleState {
    if (!consentHolds(schedule, schedule.model)) return 'Needs Accept'
    if (nextOccurrences(schedule.rule, schedule.handledUntil, 1).length === 0) return 'Finished'
    return schedule.paused === null ? 'Active' : 'Paused'
  }

  /** The next date still to come; null when the Schedule is not Active. One that passed unhandled is not the next one. */
  nextOf(schedule: Schedule): number | null {
    if (this.stateOf(schedule) !== 'Active') return null
    return nextOccurrences(schedule.rule, Math.max(schedule.handledUntil, this.now()), 1)[0] ?? null
  }

  /** Whether consent holds for what the file holds now (see consentHolds above). */
  consentHolds(id: string, model: string | null): boolean {
    return consentHolds(this.get(id), model)
  }

  /** The person accepted a new Schedule: what they saw, and consent to it, in one write. */
  create(fields: ScheduleFields, from: AcceptedFrom): Schedule {
    const { file, entries } = this.read()
    const accepted = scheduleFieldsSchema.parse(fields)
    refuseNoDates(accepted.rule)
    const now = this.now()
    const schedule = { ...accepted, id: randomUUID(), handledUntil: now, clickedAt: now, paused: null, consent: { fingerprint: fingerprintOf(accepted), acceptedAt: now, from } }
    const made = recordSchema.parse({ ...schedule, slug: freeSlug(accepted.name, this.namesakes(entries, schedule)) })
    this.refuseOverLimit(entries, undefined, made)
    this.write(file, [...entries, { raw: {}, schedule: made }], made.projectId)
    return made
  }

  /**
   * Save: changes fields without an Accept. Another text, Project, Vendor or model ends the consent: any change of the
   * four waits for a new Accept, one back to what was accepted too (Amendment of ADR-0114).
   */
  update(id: string, change: Partial<ScheduleFields>): Schedule {
    const parsed = scheduleFieldsSchema.partial().parse(change)
    // A field sent as undefined is a field not sent.
    const fields = Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)) as typeof parsed
    return this.change(id, (schedule) => {
      const saved = { ...schedule, ...fields }
      if (fingerprintOf(saved) !== fingerprintOf(schedule)) saved.consent = null
      if (JSON.stringify(saved.rule) === JSON.stringify(schedule.rule)) return saved
      refuseNoDates(saved.rule)
      const now = this.now()
      return { ...saved, handledUntil: now, clickedAt: now, takenBack: [] }
    })
  }

  /**
   * The person accepted these fields: they are written with the consent, so what is consented to is what was on their
   * screen. Consent is to the runs to come: no date before it is left to catch up. A pause stays until Resume.
   */
  accept(id: string, fields: ScheduleFields, from: AcceptedFrom): Schedule {
    const accepted = scheduleFieldsSchema.parse(fields)
    refuseNoDates(accepted.rule)
    const now = this.now()
    return this.change(id, (schedule) => ({ ...schedule, ...accepted, handledUntil: now, clickedAt: now, takenBack: [], consent: { fingerprint: fingerprintOf(accepted), acceptedAt: now, from } }))
  }

  /** The consent is gone, for good: an alias leads to another model now. */
  dropConsent(id: string): Schedule {
    return this.change(id, (schedule) => ({ ...schedule, consent: null }))
  }

  /** Pauses; a Schedule already paused keeps its reason. */
  pause(id: string, reason: PauseReason): Schedule {
    return this.change(id, (schedule) => ({ ...schedule, paused: schedule.paused ?? reason }))
  }

  /** Ends a pause; the dates that passed in it are not caught up, and the failed runs before it no longer count. */
  resume(id: string): Schedule {
    const now = this.now()
    return this.change(id, (schedule) => (schedule.paused === null ? schedule : { ...schedule, paused: null, handledUntil: now, clickedAt: now, takenBack: [], resumedAt: now }))
  }

  /**
   * The dates up to `until` are dealt with. Never moves back: takeBack does. `keep`: the mark it replaces stays in
   * `takenBack`, since the clock may have been put ahead after it (worfy-polish ticket 570).
   */
  markHandled(id: string, until: number, keep = false): Schedule {
    return this.change(id, (schedule) => (until <= schedule.handledUntil ? schedule : { ...schedule, handledUntil: until, ...(keep ? { takenBack: kept(schedule) } : {}) }))
  }

  /**
   * The Machine's clock was set back (worfy-polish ticket 528): the dates after `until` are still to come, and a Resume
   * after it was at `until`. The marks as they were stay in `takenBack`, for moveOn. Never moves forward.
   */
  takeBack(id: string, until: number): Schedule {
    return this.change(id, (schedule) => {
      const { handledUntil, resumedAt } = schedule
      if (handledUntil <= until) return schedule
      return {
        ...schedule,
        handledUntil: until,
        ...(resumedAt === undefined ? {} : { resumedAt: Math.min(resumedAt, until) }),
        takenBack: kept(schedule),
      }
    })
  }

  /**
   * The clock jumped ahead: the dates up to `until` need no run (ScheduleScheduler says why), and the last Resume was at
   * `resumedAt` at the earliest, or when a kept mark up to `until` says. The mark it replaces stays kept. Never moves back.
   */
  moveOn(id: string, until: number, resumedAt?: number): Schedule {
    return this.change(id, (schedule) => {
      if (until <= schedule.handledUntil) return schedule
      const passed = (schedule.takenBack ?? []).filter((mark) => mark.handledUntil <= until)
      const resumed = [schedule, ...passed, { resumedAt }].flatMap((each) => each.resumedAt ?? [])
      return { ...schedule, handledUntil: until, ...(resumed.length === 0 ? {} : { resumedAt: Math.max(...resumed) }), takenBack: kept(schedule) }
    })
  }

  /** Deletes the Schedule, with every record that has its id, and its history; worktrees and branches stay. */
  remove(id: string): void {
    const { projectId } = this.get(id)
    const { file, entries } = this.read()
    this.write(
      file,
      entries.filter(({ raw }) => !hasId(raw, id)),
      projectId,
    )
    removeFile(this.runsFile(id))
  }

  /** The runs of a Schedule, newest first. */
  history(id: string): ScheduledRun[] {
    const { runs } = this.runs(this.get(id).id)
    return runs.flatMap((raw) => scheduledRunSchema.safeParse(raw).data ?? []).reverse()
  }

  /**
   * Writes a line of history: a new one at the end, one with an id the history has in its place. A PR the line holds
   * stays when the new copy has none: a run writes its own copy of the line, made before the PR inbox saw the PR
   * (worfy-polish 218). The reason of an outcome is cut to what a line holds: a line refused for the length of an agent's
   * error would stay without its outcome.
   */
  putRun(id: string, run: ScheduledRun): void {
    const { id: schedule, projectId } = this.get(id)
    const file = this.runs(schedule)
    const parsed = scheduledRunSchema.parse({
      ...run,
      outcome: run.outcome === null ? null : clipped(run.outcome),
      ...(run.closing === undefined ? {} : { closing: { ...run.closing, outcome: clipped(run.closing.outcome) } }),
    })
    const at = file.runs.findIndex((raw) => hasId(raw, parsed.id))
    const before = at === -1 ? undefined : scheduledRunSchema.safeParse(file.runs[at]).data
    const line: ScheduledRun = { ...parsed, pr: parsed.pr ?? before?.pr ?? null }
    // Each repository of a run over several keeps its own.
    if (parsed.repositories !== undefined) {
      line.repositories = parsed.repositories.map((each) => ({ ...each, pr: each.pr ?? before?.repositories?.find(({ repository }) => repository === each.repository)?.pr ?? null }))
    }
    if (at === -1) file.runs.push(line)
    else file.runs[at] = line
    writeJsonFile(this.runsFile(schedule), runsFileSchema, { ...file, runs: file.runs.slice(-SCHEDULE_HISTORY_MAX) })
    this.emit('changed', projectId)
  }

  /** The lines of the history as they lie in the file: one that does not read is not shown and stays as it is. */
  private runs(id: string): z.output<typeof runsFileSchema> {
    const file = readJsonFile(this.runsFile(id), runsFileSchema) ?? { runs: [] }
    return { ...file, runs: file.runs.slice(-SCHEDULE_HISTORY_MAX) }
  }

  private change(id: string, next: (schedule: Schedule) => Schedule): Schedule {
    const { file, entries } = this.read()
    const before = entries.find(({ schedule }) => schedule?.id === id)?.schedule
    if (!before) throw new Error(`No schedule with id ${id}`)
    const changed = next(before)
    const moved = changed.name !== before.name || changed.projectId !== before.projectId
    // Checked before it is written: a record outside the schema would be gone at the next read.
    const after = recordSchema.parse(moved ? { ...changed, slug: freeSlug(changed.name, this.namesakes(entries, changed)) } : changed)
    this.refuseOverLimit(entries, before, after)
    this.write(
      file,
      entries.map((entry) => (entry.schedule === before ? { raw: entry.raw, schedule: after } : entry)),
      before.projectId,
      after.projectId,
    )
    return after
  }

  /** The slugs of the other Schedules of the Project; one with the same name is a refusal. */
  private namesakes(entries: readonly Entry[], { id, name, projectId }: Pick<Schedule, 'id' | 'name' | 'projectId'>): string[] {
    const others = entries.flatMap(({ schedule }) => (schedule !== null && schedule.id !== id && schedule.projectId === projectId ? [schedule] : []))
    if (others.some((other) => sameName(other.name, name))) throw new Error(`A schedule named "${name}" already exists in this project`)
    return others.map(({ slug }) => slug)
  }

  /** Refuses a change that makes the Schedule Active when the Machine has its 20 (Q12). */
  private refuseOverLimit(entries: readonly Entry[], before: Schedule | undefined, after: Schedule): void {
    if (this.stateOf(after) !== 'Active' || (before !== undefined && this.stateOf(before) === 'Active')) return
    const active = entries.filter(({ schedule }) => schedule !== null && schedule.id !== after.id && this.stateOf(schedule) === 'Active')
    if (active.length >= ACTIVE_SCHEDULES_MAX) throw new Error(ACTIVE_LIMIT_REFUSAL)
  }

  /** Writes the file and says whose Schedules changed. A record that does not read goes back as it was; one that does, over the keys it had. */
  private write(file: z.output<typeof schedulesFileSchema>, entries: readonly Entry[], ...projectIds: string[]): void {
    const schedules = entries.map(({ raw, schedule }) => (schedule === null ? raw : { ...(isObject(raw) ? raw : {}), ...schedule }))
    writeJsonFile(this.file, schedulesFileSchema, { ...file, schedules })
    for (const projectId of new Set(projectIds)) this.emit('changed', projectId)
  }
}

let shared: ScheduleStore | undefined

/** The app's store. */
export function scheduleStore(): ScheduleStore {
  shared ??= new ScheduleStore(join(dataRoot(), 'schedules'))
  return shared
}
