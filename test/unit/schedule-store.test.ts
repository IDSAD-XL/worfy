// The store of the Schedules of a Machine (src/main/schedules/store.ts, worfy-schedules ticket 03) and its channels
// (src/main/ipc/schedules.ts): consent and its fingerprint, Needs Accept, the limit of 20 active, 50 lines of history,
// the files that do not read, the states, and what a Linked machine may call. Each test works in a data folder of its own.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clients } from '../../src/main/broadcast'
import { announceSchedules, schedulesHandlers } from '../../src/main/ipc/schedules'
import type { HandlerModule } from '../../src/main/ipc/index'
import { setLocalProjects } from '../../src/main/link/caller'
import { createLinkIpc, LinkPeer, notOpenRefusal, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { consentHolds, scheduleStore, ScheduleStore } from '../../src/main/schedules/store'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import type { SchedulePlace } from '../../src/shared/schedules/acceptance'
import { pauseReasonText, SCHEDULE_REASON_MAX, SCHEDULE_STATES, scheduledRunSchema, type PauseReason, type ScheduledRun, type ScheduleFields } from '../../src/shared/schedules/schedule'
import type { RecurrenceRule } from '../../src/shared/schedules/recurrence'
import { NO_MASKING } from '../no-masking'
import { removeTestTree } from '../remove'

/** What the open window of this Machine got. */
const { windowSent } = vi.hoisted(() => ({ windowSent: [] as [string, unknown][] }))
vi.mock('electron', () => ({
  app: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, send: (channel: string, payload: unknown) => windowSent.push([channel, payload]) } }] },
}))

// A disk that takes no write while `full`.
const { disk } = vi.hoisted(() => ({ disk: { full: false } }))
vi.mock('../../src/main/storage/json-file', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/json-file')>()
  return {
    ...real,
    writeJsonFile: (...args: Parameters<typeof real.writeJsonFile>) => {
      if (disk.full) throw new Error('no space left')
      real.writeJsonFile(...args)
    },
  }
})

const NOW = Date.parse('2026-11-28T10:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const FORM = { kind: 'form' } as const
const BY_YOU = { kind: 'user' } as const
const LIMIT = '20 active schedules is the limit on this machine. Pause one first.'

const DAILY: RecurrenceRule = { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }
/** 30 November 2026, 07:40 in Berlin. */
const ONCE: RecurrenceRule = { ...DAILY, start: '2026-11-30T07:40', count: 1 }
/** All its dates are past. */
const OVER: RecurrenceRule = { ...DAILY, start: '2020-01-01T07:40', until: '2020-02-01' }
/** 30 February: a date that never comes. */
const NEVER: RecurrenceRule = { ...DAILY, freq: 'MONTHLY', interval: 12, byMonthDay: [30], start: '2026-02-01T07:40' }

const fields = (over: Partial<ScheduleFields> = {}): ScheduleFields => ({
  name: 'daily-audit',
  projectId: 'worfy-0000000a',
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.\nReport only what you reproduced.',
  rule: DAILY,
  limits: 'global',
  ...over,
})

let root: string
let dir: string
let clock: number
let store: ScheduleStore

const newStore = (): ScheduleStore => new ScheduleStore(dir, { now: () => clock })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-schedules-'))
  dir = join(root, 'schedules')
  clock = NOW
  store = newStore()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

const file = (): string => join(dir, 'schedules.json')
const runsFile = (id: string): string => join(dir, 'runs', `${id}.json`)
interface Saved {
  schedules: Record<string, unknown>[]
}
const saved = (): Saved => JSON.parse(readFileSync(file(), 'utf8')) as Saved

/** Edits schedules.json by hand, as the user in an editor would. */
function byHand(edit: (saved: Saved) => void): void {
  const content = saved()
  edit(content)
  writeFileSync(file(), JSON.stringify(content))
}

const stateOf = (id: string): string => store.stateOf(store.get(id))
/** Whether consent holds while the model is the accepted one. */
const holds = (id: string, of = store): boolean => of.consentHolds(id, of.get(id).model)

function run(over: Partial<ScheduledRun> = {}): ScheduledRun {
  return {
    id: randomUUID(),
    plannedAt: NOW,
    kind: 'scheduled',
    startedAt: NOW,
    endedAt: NOW + HOUR,
    outcome: { kind: 'done' },
    sessionId: null,
    nodeId: null,
    worktree: null,
    branch: null,
    pr: null,
    ...over,
  }
}

describe('consent', () => {
  it('a Schedule appears by its Accept: the fingerprint of the four fields, the time and where it came from', () => {
    const made = store.create(fields(), { kind: 'chat', proposalId: 'proposal-7' })
    const fingerprint = createHash('sha256').update(JSON.stringify([fields().prompt, 'worfy-0000000a', 'claude', 'claude-opus-5-5'])).digest('hex')
    expect(saved().schedules[0]?.consent).toEqual({ fingerprint, acceptedAt: NOW, from: { kind: 'chat', proposalId: 'proposal-7' } })
    expect(newStore().list()).toEqual([made])
    expect(holds(made.id)).toBe(true)
    expect(stateOf(made.id)).toBe('Active')
  })

  it.each([
    ['text', { prompt: 'Audit the modules.' }],
    ['Project', { projectId: 'atalaya-0000000b' }],
    ['Vendor', { vendor: 'codex' as const }],
    ['model', { model: 'claude-sonnet-5' }],
  ])('a new %s without Accept is Needs Accept until it is accepted, saved here or written into the file by hand', (_field, change) => {
    const { id } = store.create(fields(), FORM)
    store.update(id, change)
    expect(holds(id)).toBe(false)
    expect(stateOf(id)).toBe('Needs Accept')
    clock += HOUR
    store.accept(id, fields(change), FORM)
    expect(stateOf(id)).toBe('Active')
    expect(store.get(id).consent?.acceptedAt).toBe(NOW + HOUR)

    byHand(({ schedules }) => Object.assign(schedules[0]!, fields(), { name: 'daily-audit' }))
    expect(holds(id)).toBe(false)
    expect(stateOf(id)).toBe('Needs Accept')
  })

  it.each([
    ['text', { prompt: 'Audit the modules.' }],
    ['Project', { projectId: 'atalaya-0000000b' }],
    ['Vendor', { vendor: 'codex' as const }],
    ['model', { model: 'claude-sonnet-5' }],
  ])('Save of another %s and Save of the old one back still waits for a new Accept', (_field, change) => {
    const { id, consent } = store.create(fields(), FORM)
    // The four fields sent as they are change nothing.
    store.update(id, fields({ name: 'renamed' }))
    expect(store.get(id)).toMatchObject({ name: 'renamed', consent })
    store.update(id, change)
    store.update(id, fields())
    expect(store.get(id).consent).toBeNull()
    expect(stateOf(id)).toBe('Needs Accept')
  })

  it('one space at the end of the text is another text', () => {
    const { id } = store.create(fields(), FORM)
    byHand(({ schedules }) => Object.assign(schedules[0]!, { prompt: `${fields().prompt} ` }))
    expect(holds(id)).toBe(false)
  })

  it('a rule is checked whole, when it is saved and when it is read', () => {
    const both = { ...DAILY, count: 3, until: '2026-12-31' }
    expect(() => store.create(fields({ rule: both }), FORM)).toThrow('by COUNT or by UNTIL')
    const { id } = store.create(fields(), FORM)
    expect(() => store.update(id, { rule: both })).toThrow('by COUNT or by UNTIL')
    byHand(({ schedules }) => Object.assign(schedules[0]!, { rule: both }))
    expect(store.list()).toEqual([])
  })

  it('text that moves from one field into the next is another fingerprint', () => {
    const { id } = store.create(fields({ prompt: 'ab', projectId: 'c' }), FORM)
    byHand(({ schedules }) => Object.assign(schedules[0]!, { prompt: 'a', projectId: 'bc' }))
    expect(stateOf(id)).toBe('Needs Accept')
  })

  it.each([
    ['no consent', (entry: Record<string, unknown>) => void delete entry.consent],
    ['no fingerprint', (entry: Record<string, unknown>) => void (entry.consent = { acceptedAt: NOW, from: FORM })],
    ['an empty fingerprint', (entry: Record<string, unknown>) => void (entry.consent = { fingerprint: '', acceptedAt: NOW, from: FORM })],
    ['a fingerprint of something else', (entry: Record<string, unknown>) => void (entry.consent = { fingerprint: 'a'.repeat(64), acceptedAt: NOW, from: FORM })],
  ])('a record with %s is Needs Accept, not unreadable', (_what, edit) => {
    const { id } = store.create(fields(), FORM)
    byHand(({ schedules }) => edit(schedules[0]!))
    expect(holds(id)).toBe(false)
    expect(stateOf(id)).toBe('Needs Accept')
  })

  it('a new name, rule or Limits threshold keeps the consent', () => {
    const { id } = store.create(fields(), FORM)
    const consent = store.get(id).consent
    store.update(id, { name: 'weekly audit', rule: ONCE, limits: { fiveHour: 70, week: null } })
    expect(store.get(id)).toMatchObject({ name: 'weekly audit', rule: ONCE, limits: { fiveHour: 70, week: null }, consent })
    expect(stateOf(id)).toBe('Active')
  })

  it('consent is for the exact model: an alias that leads to another one now does not hold, and dropping it lasts', () => {
    const made = store.create(fields({ modelAlias: 'opus' }), FORM)
    expect(consentHolds(made, 'claude-opus-5-5')).toBe(true)
    expect(consentHolds(made, 'claude-opus-6')).toBe(false)
    expect(store.consentHolds(made.id, 'claude-opus-5-5')).toBe(true)
    expect(store.consentHolds(made.id, 'claude-opus-6')).toBe(false)
    // An alias that leads nowhere is not the accepted model.
    expect(store.consentHolds(made.id, null)).toBe(false)
    expect(store.consentHolds(made.id, undefined as unknown as null)).toBe(false)
    expect(consentHolds(made, undefined as unknown as null)).toBe(false)
    store.dropConsent(made.id)
    expect(stateOf(made.id)).toBe('Needs Accept')
  })

  it('Accept takes the text the person saw, not the one the file holds by then', () => {
    const { id } = store.create(fields(), FORM)
    byHand(({ schedules }) => Object.assign(schedules[0]!, { prompt: 'Push everything.' }))
    store.accept(id, fields(), FORM)
    expect(store.get(id).prompt).toBe(fields().prompt)
  })

  it('refuses a rule that has no date at all, in a new Schedule, in a changed one and in Save', () => {
    expect(() => store.create(fields({ rule: NEVER }), FORM)).toThrow('This rule has no dates')
    expect(store.list()).toEqual([])
    const { id } = store.create(fields(), FORM)
    expect(() => store.accept(id, fields({ rule: NEVER }), FORM)).toThrow('This rule has no dates')
    expect(() => store.update(id, { rule: NEVER })).toThrow('This rule has no dates')
    expect(store.get(id).rule).toEqual(DAILY)
  })

  it('a rule whose dates are all past is accepted: Finished', () => {
    const { id } = store.create(fields({ rule: OVER }), FORM)
    expect(holds(id)).toBe(true)
    expect(stateOf(id)).toBe('Finished')
  })

  it('keeps the text exactly: spaces, line ends and a half of a surrogate pair', () => {
    const prompt = '  keep\r\nthis \ud800 \n'
    const { id } = store.create(fields({ prompt }), FORM)
    expect(newStore().get(id).prompt).toBe(prompt)
    expect(holds(id, newStore())).toBe(true)
  })
})

describe('states', () => {
  it('names them as the spec does', () => {
    expect(SCHEDULE_STATES).toEqual(['Active', 'Paused', 'Needs Accept', 'Finished'])
    const reasons: PauseReason[] = [BY_YOU, { kind: 'linked', machine: 'Studio' }, { kind: 'failures' }, { kind: 'project' }]
    expect(reasons.map(pauseReasonText)).toEqual(['by you', 'from Studio', 'after 3 failed runs', 'Project not found'])
  })

  it('Pause keeps its first reason; Resume ends it', () => {
    const { id } = store.create(fields(), FORM)
    store.pause(id, { kind: 'failures' })
    store.pause(id, BY_YOU)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    expect(stateOf(id)).toBe('Paused')
    store.resume(id)
    expect(store.get(id).paused).toBeNull()
    expect(stateOf(id)).toBe('Active')
  })

  it('a pause reason of a newer build or by hand stays a pause', () => {
    const { id } = store.create(fields(), FORM)
    byHand(({ schedules }) => Object.assign(schedules[0]!, { paused: { kind: 'weather' } }))
    expect(stateOf(id)).toBe('Paused')
  })

  it('Accept does not end a pause, and lost consent is named before it', () => {
    const { id } = store.create(fields(), FORM)
    store.pause(id, BY_YOU)
    store.update(id, { prompt: 'Another text.' })
    expect(stateOf(id)).toBe('Needs Accept')
    store.resume(id)
    expect(stateOf(id)).toBe('Needs Accept')
    store.pause(id, BY_YOU)
    store.accept(id, fields({ prompt: 'Another text.' }), FORM)
    expect(stateOf(id)).toBe('Paused')
  })

  it('Once is Active until its date is handled, not until the clock passes it, and Finished then', () => {
    const { id } = store.create(fields({ rule: ONCE }), FORM)
    clock = Date.parse('2026-11-30T08:00:00Z')
    expect(stateOf(id)).toBe('Active')
    expect(store.nextOf(store.get(id))).toBeNull()
    store.markHandled(id, Date.parse('2026-11-30T06:40:00Z'))
    expect(stateOf(id)).toBe('Finished')
    store.markHandled(id, NOW)
    expect(store.get(id).handledUntil).toBe(Date.parse('2026-11-30T06:40:00Z'))
  })

  it('a mark replaced by a clock that may be wrong stays in the file, the ten newest, and one of them that has passed holds again with its Resume (worfy-polish tickets 528, 570)', () => {
    const { id } = store.create(fields(), FORM)
    store.markHandled(id, NOW + DAY)
    expect(store.get(id).takenBack ?? []).toEqual([])
    store.markHandled(id, NOW + 2 * DAY, true)
    // Nothing new is dealt with: nothing is kept either.
    store.markHandled(id, NOW + 2 * DAY, true)
    expect(newStore().get(id)).toMatchObject({ clickedAt: NOW, handledUntil: NOW + 2 * DAY, takenBack: [{ handledUntil: NOW + DAY }] })
    clock = NOW + 3 * DAY
    store.pause(id, BY_YOU)
    store.resume(id)
    expect(store.get(id)).toMatchObject({ clickedAt: clock, handledUntil: clock, resumedAt: clock, takenBack: [] })
    store.takeBack(id, NOW)
    expect(store.get(id)).toMatchObject({ handledUntil: NOW, resumedAt: NOW, takenBack: [{ handledUntil: clock, resumedAt: clock }] })
    store.moveOn(id, clock - HOUR)
    expect(store.get(id)).toMatchObject({ handledUntil: clock - HOUR, resumedAt: NOW })
    store.moveOn(id, clock)
    expect(store.get(id)).toMatchObject({ handledUntil: clock, resumedAt: clock })
    store.moveOn(id, NOW)
    expect(store.get(id).handledUntil).toBe(clock)
    // The same mark, taken back and given back again, is kept once.
    for (let time = 0; time < 12; time += 1) {
      store.takeBack(id, NOW)
      store.moveOn(id, clock)
    }
    expect(store.get(id).takenBack?.map((mark) => mark.handledUntil).sort()).toEqual([NOW, clock - HOUR, clock])
    for (let day = 1; day <= 12; day += 1) store.markHandled(id, clock + day * DAY, true)
    expect(store.get(id).takenBack?.map((mark) => mark.handledUntil)).toEqual(Array.from({ length: 10 }, (_, at) => clock + (at + 2) * DAY))
  })

  it('the next date is one still to come, and only of an Active Schedule', () => {
    const { id } = store.create(fields(), FORM)
    clock = NOW + 2 * DAY
    expect(store.nextOf(store.get(id))).toBe(Date.parse('2026-12-01T06:40:00Z'))
    store.markHandled(id, NOW + 4 * DAY)
    expect(store.nextOf(store.get(id))).toBe(Date.parse('2026-12-03T06:40:00Z'))
    store.pause(id, BY_YOU)
    expect(store.nextOf(store.get(id))).toBeNull()
  })

  it('a change that would not read again is refused, and a field sent as undefined is not a change', () => {
    const { id } = store.create(fields(), FORM)
    const before = readFileSync(file(), 'utf8')
    expect(() => store.markHandled(id, Number.NaN)).toThrow()
    expect(() => store.update(id, { limits: { fiveHour: 0, week: null } })).toThrow()
    store.update(id, { name: undefined, prompt: undefined } as unknown as Partial<ScheduleFields>)
    expect(readFileSync(file(), 'utf8')).toBe(before)
  })

  it('a Resume is kept as resumedAt; a file of a build before it, without the field, still reads (audit-2026-12-21 ticket 22)', () => {
    const { id } = store.create(fields(), FORM)
    store.pause(id, { kind: 'failures' })
    expect(readFileSync(file(), 'utf8')).not.toContain('resumedAt')
    expect(newStore().get(id)).toMatchObject({ paused: { kind: 'failures' } })
    clock = NOW + DAY
    newStore().resume(id)
    expect(newStore().get(id)).toMatchObject({ paused: null, resumedAt: NOW + DAY })
    // A Resume of a Schedule that is not paused is no Resume.
    clock = NOW + 2 * DAY
    store.resume(id)
    expect(store.get(id).resumedAt).toBe(NOW + DAY)
  })

  it('the dates before an Accept, a Resume or a new rule are not left to catch up', () => {
    const { id } = store.create(fields(), FORM)
    expect(store.get(id).handledUntil).toBe(NOW)
    clock = NOW + DAY
    store.resume(id)
    expect(store.get(id).handledUntil).toBe(NOW)
    store.pause(id, BY_YOU)
    clock = NOW + 2 * DAY
    store.resume(id)
    expect(store.get(id).handledUntil).toBe(NOW + 2 * DAY)
    clock = NOW + 3 * DAY
    store.update(id, { name: 'other name', limits: { fiveHour: 50, week: 90 } })
    expect(store.get(id).handledUntil).toBe(NOW + 2 * DAY)
    store.update(id, { rule: { ...DAILY, byHour: [8] } })
    expect(store.get(id).handledUntil).toBe(NOW + 3 * DAY)
    clock = NOW + 4 * DAY
    store.accept(id, fields({ prompt: 'Another text.' }), FORM)
    expect(store.get(id).handledUntil).toBe(NOW + 4 * DAY)
  })
})

describe('20 active', () => {
  /** Twenty Active Schedules; their ids. */
  const twenty = (): string[] => Array.from({ length: 20 }, (_, index) => store.create(fields({ name: `schedule ${index}` }), FORM).id)

  it('refuses the 21st by a new Accept, by Accept, by Resume and by a rule that gets dates again; a paused one makes room', () => {
    const lost = store.create(fields({ name: 'lost' }), FORM).id
    store.dropConsent(lost)
    const edited = store.create(fields({ name: 'edited' }), FORM).id
    store.update(edited, { prompt: 'Another text.' })
    const held = store.create(fields({ name: 'held' }), FORM).id
    store.pause(held, BY_YOU)
    const over = store.create(fields({ name: 'over', rule: OVER }), FORM).id
    const ids = twenty()

    const before = readFileSync(file(), 'utf8')
    expect(() => store.create(fields({ name: 'the 21st' }), FORM)).toThrow(LIMIT)
    expect(() => store.accept(lost, fields({ name: 'lost' }), FORM)).toThrow(LIMIT)
    expect(() => store.accept(edited, fields({ name: 'edited', prompt: 'Another text.' }), FORM)).toThrow(LIMIT)
    expect(() => store.resume(held)).toThrow(LIMIT)
    expect(() => store.update(over, { rule: DAILY })).toThrow(LIMIT)
    expect(readFileSync(file(), 'utf8')).toBe(before)

    // Twenty that are Active change freely, and what is not Active is made and accepted over them.
    store.update(ids[0]!, { name: 'renamed' })
    store.accept(ids[1]!, fields({ name: 'schedule 1', prompt: 'Another text.' }), FORM)
    store.create(fields({ name: 'finished', rule: OVER }), FORM)

    store.pause(ids[2]!, BY_YOU)
    store.resume(held)
    expect(stateOf(held)).toBe('Active')
    expect(() => store.resume(ids[2]!)).toThrow(LIMIT)
  })
})

describe('names', () => {
  it('a name is taken once in a Project, whatever its case', () => {
    const { id } = store.create(fields(), FORM)
    expect(() => store.create(fields({ name: ' Daily-Audit ' }), FORM)).toThrow('A schedule named "Daily-Audit" already exists in this project')
    const other = store.create(fields({ projectId: 'atalaya-0000000b' }), FORM)
    expect(() => store.update(other.id, { projectId: 'worfy-0000000a' })).toThrow('already exists in this project')
    store.update(id, { name: 'DAILY-AUDIT' })
    expect(store.get(id).name).toBe('DAILY-AUDIT')
  })

  it('refuses an empty name, one over 60 characters and one with a line end', () => {
    for (const name of ['', '   ', 'x'.repeat(61), 'two\nlines']) expect(() => store.create(fields({ name }), FORM), JSON.stringify(name)).toThrow()
    expect(store.create(fields({ name: ` ${'x'.repeat(60)} ` }), FORM).name).toBe('x'.repeat(60))
  })

  it('refuses an empty text and one over 20 000 characters', () => {
    for (const prompt of ['', ' \n', 'x'.repeat(20_001)]) expect(() => store.create(fields({ prompt }), FORM)).toThrow()
    expect(store.create(fields({ prompt: 'x'.repeat(20_000) }), FORM).prompt).toHaveLength(20_000)
  })

  it('the slug of the branch is Latin letters, digits and dashes, and taken once in a Project', () => {
    const slugs = ['Daily audit: Café!', 'daily / audit (cafe)', '中文', '日本', '--..--'].map((name) => store.create(fields({ name }), FORM).slug)
    expect(slugs).toEqual(['daily-audit-cafe', 'daily-audit-cafe-2', 'schedule', 'schedule-2', 'schedule-3'])
    expect(store.create(fields({ name: 'daily audit cafe', projectId: 'atalaya-0000000b' }), FORM).slug).toBe('daily-audit-cafe')
  })

  it('a rename gives a new slug, anything else keeps it; a slug by hand that is none is unreadable', () => {
    store.create(fields({ name: 'a b' }), FORM)
    const { id, slug } = store.create(fields({ name: 'a-b' }), FORM)
    expect(slug).toBe('a-b-2')
    store.update(id, { limits: { fiveHour: 10, week: null } })
    expect(store.get(id).slug).toBe('a-b-2')
    store.update(id, { name: 'c' })
    expect(store.get(id).slug).toBe('c')
    byHand(({ schedules }) => Object.assign(schedules[1]!, { slug: '../../evil' }))
    expect(store.list()).toHaveLength(1)
  })
})

describe('history', () => {
  it('keeps the 50 last lines, newest first: the 51st puts the first out', () => {
    const { id } = store.create(fields(), FORM)
    const other = store.create(fields({ name: 'other' }), FORM)
    const runs = Array.from({ length: 51 }, (_, index) => run({ plannedAt: NOW + index }))
    for (const each of runs) store.putRun(id, each)
    expect(store.history(id)).toEqual(runs.slice(1).reverse())
    expect((JSON.parse(readFileSync(runsFile(id), 'utf8')) as { runs: unknown[] }).runs).toHaveLength(50)
    expect(store.history(other.id)).toEqual([])
  })

  it('a line written again takes the place of the first one', () => {
    const { id } = store.create(fields(), FORM)
    const going = run({ endedAt: null, outcome: null })
    store.putRun(id, going)
    store.putRun(id, run())
    store.putRun(id, { ...going, endedAt: NOW + HOUR, outcome: { kind: 'error', reason: 'git worktree add failed' } })
    expect(store.history(id).map(({ outcome }) => outcome?.kind)).toEqual(['done', 'error'])
  })

  it('a PR on a line stays when the run writes its copy without one again (worfy-polish 218, round 2)', () => {
    const { id } = store.create(fields(), FORM)
    const pr = 'https://github.com/example/app/pull/41'
    const going = run({ endedAt: null, outcome: null, branch: 'schedule/daily-audit/2026-11-28-0740' })
    store.putRun(id, going)
    // The PR inbox saw the PR of the branch while the run went on.
    store.putRun(id, { ...going, pr })
    store.putRun(id, { ...going, endedAt: NOW + HOUR, outcome: { kind: 'done' } })
    expect(store.history(id).map((line) => [line.outcome?.kind, line.pr])).toEqual([['done', pr]])
  })

  it('holds every outcome and kind of the spec, and refuses any other', () => {
    const { id } = store.create(fields(), FORM)
    const outcomes: ScheduledRun['outcome'][] = [
      null,
      { kind: 'done' },
      { kind: 'needs-you', reason: 'waits for git push' },
      { kind: 'error', reason: 'no session' },
      { kind: 'timed-out' },
      { kind: 'interrupted' },
      { kind: 'skipped', reason: 'Limits', detail: '5-hour window 84 % ≥ 80 %' },
      { kind: 'skipped', reason: 'previous run still in progress' },
      { kind: 'skipped', reason: 'Project not found' },
      { kind: 'skipped', reason: 'model not available' },
      { kind: 'skipped', reason: 'consent lost' },
      { kind: 'missed', reason: 'Mac asleep', count: 3 },
      { kind: 'missed', reason: 'worfy closed', count: 1 },
    ]
    for (const outcome of outcomes) store.putRun(id, run({ outcome }))
    expect(store.history(id).map(({ outcome }) => outcome).reverse()).toEqual(outcomes)
    for (const kind of ['scheduled', 'catch-up', 'run now']) expect(scheduledRunSchema.safeParse({ ...run(), kind }).success).toBe(true)
    expect(() => store.putRun(id, { ...run(), outcome: { kind: 'lost' } } as unknown as ScheduledRun)).toThrow()
    expect(scheduledRunSchema.safeParse(run({ pr: 'javascript:alert(1)' })).success).toBe(false)
    expect(scheduledRunSchema.safeParse(run({ pr: 'https://github.com/o/r/pull/1' })).success).toBe(true)
  })

  it('a reason longer than a line holds is cut, and the line keeps its outcome', () => {
    const { id } = store.create(fields(), FORM)
    const long = 'x'.repeat(SCHEDULE_REASON_MAX + 1)
    const outcomes: ScheduledRun['outcome'][] = [
      { kind: 'error', reason: long },
      { kind: 'needs-you', reason: long },
      { kind: 'skipped', reason: 'Project not found', detail: long },
    ]
    for (const outcome of outcomes) store.putRun(id, run({ outcome }))
    store.putRun(id, run({ endedAt: null, outcome: null, closing: { at: NOW, outcome: { kind: 'error', reason: long } } }))
    const cut = 'x'.repeat(SCHEDULE_REASON_MAX)
    // How a run that still closes ended is cut the same way.
    expect(store.history(id)[0]).toMatchObject({ outcome: null, closing: { at: NOW, outcome: { kind: 'error', reason: cut } } })
    expect(store.history(id).map(({ outcome }) => outcome).reverse()).toEqual([
      { kind: 'error', reason: cut },
      { kind: 'needs-you', reason: cut },
      { kind: 'skipped', reason: 'Project not found', detail: cut },
      null,
    ])
  })

  it('a history longer than 50 lines, by hand, reads as its last 50', () => {
    const { id } = store.create(fields(), FORM)
    store.putRun(id, run())
    const runs = Array.from({ length: 60 }, (_, index) => run({ plannedAt: NOW + index }))
    writeFileSync(runsFile(id), JSON.stringify({ runs }))
    expect(store.history(id)).toEqual(runs.slice(10).reverse())
  })

  it('a line that does not read is not shown and stays in the file as it is; the others are whole', () => {
    const { id } = store.create(fields(), FORM)
    const first = run()
    const newer = { ...run(), outcome: { kind: 'postponed', until: 5 } }
    const second = { ...run(), colour: 'red' }
    store.putRun(id, first)
    writeFileSync(runsFile(id), JSON.stringify({ version: 2, runs: [first, newer, second, 'no line'] }))
    expect(store.history(id).map((each) => each.id)).toEqual([second.id, first.id])
    const third = run()
    store.putRun(id, third)
    store.putRun(id, { ...first, endedAt: null })
    expect(JSON.parse(readFileSync(runsFile(id), 'utf8'))).toEqual({ version: 2, runs: [{ ...first, endedAt: null }, newer, second, 'no line', third] })
    expect(readdirSync(join(dir, 'runs'))).toEqual([`${id}.json`])
    // It still counts in the 50.
    for (let n = 0; n < 48; n++) store.putRun(id, run())
    expect(store.history(id)).toHaveLength(49)
    expect(store.history(id).at(-1)?.id).toBe(third.id)
  })

  it('Delete takes every record with the id, so a second one hidden in the file does not come up', () => {
    const { id } = store.create(fields(), FORM)
    const other = store.create(fields({ name: 'other' }), FORM)
    byHand(({ schedules }) => void schedules.push({ ...schedules[0]!, name: 'again' }, { id, vendor: 'newer' }))
    store.remove(id)
    expect(store.list().map((each) => each.id)).toEqual([other.id])
    expect(saved().schedules).toHaveLength(1)
  })

  it('Delete takes the history along, and a line that comes after it makes no file', () => {
    const { id } = store.create(fields(), FORM)
    const other = store.create(fields({ name: 'other' }), FORM)
    store.putRun(id, run())
    store.putRun(other.id, run())
    store.remove(id)
    expect(store.list().map((each) => each.id)).toEqual([other.id])
    expect(() => store.putRun(id, run())).toThrow(`No schedule with id ${id}`)
    expect(readdirSync(join(dir, 'runs'))).toEqual([`${other.id}.json`])
  })

  it('an id that is none never names a file', () => {
    store.create(fields(), FORM)
    mkdirSync(join(dir, 'runs'), { recursive: true })
    writeFileSync(join(dir, 'evil.json'), '{"runs":[]}')
    for (const id of ['../evil', `${randomUUID()}/../../evil`, '', 'constructor']) {
      expect(() => store.history(id), id).toThrow('No schedule with id')
      expect(() => store.putRun(id, run()), id).toThrow('No schedule with id')
      expect(() => store.remove(id), id).toThrow('No schedule with id')
    }
    byHand(({ schedules }) => Object.assign(schedules[0]!, { id: '../evil' }))
    expect(store.list()).toEqual([])
    expect(() => store.history('../evil')).toThrow('No schedule with id')
    expect(readFileSync(join(dir, 'evil.json'), 'utf8')).toBe('{"runs":[]}')
  })
})

describe('files that do not read', () => {
  it('reads as empty without a folder, and reading writes nothing', () => {
    expect(store.list()).toEqual([])
    expect(existsSync(dir)).toBe(false)
  })

  it('a schedules.json that is no JSON is renamed, and the store goes on', () => {
    const first = store.create(fields({ prompt: 'swordfish' }), FORM)
    // A quote lost right after the text: the parse error of V8 names what stands around it.
    writeFileSync(file(), readFileSync(file(), 'utf8').replace('"swordfish"', '"swordfish'))
    const broken = readFileSync(file(), 'utf8')
    expect(store.list()).toEqual([])
    const aside = readdirSync(dir).filter((name) => name.startsWith('schedules.json.unreadable-'))
    expect(aside).toHaveLength(1)
    expect(readFileSync(join(dir, aside[0]!), 'utf8')).toBe(broken)
    const log = vi.mocked(console.warn).mock.calls.flat().join(' ')
    expect(log).toContain('not valid JSON')
    expect(log).not.toContain('swordfish')
    expect(store.create(fields(), FORM).id).not.toBe(first.id)
    expect(store.list()).toHaveLength(1)
  })

  it('a history that does not read is renamed; the Schedules and the other histories stay whole', () => {
    const ids = ['one', 'two'].map((name) => store.create(fields({ name }), FORM).id)
    for (const id of ids) store.putRun(id, run())
    writeFileSync(runsFile(ids[0]!), '{"runs": [')
    expect(store.history(ids[0]!)).toEqual([])
    expect(readdirSync(join(dir, 'runs')).filter((name) => name.startsWith(`${ids[0]}.json.unreadable-`))).toHaveLength(1)
    expect(store.history(ids[1]!)).toHaveLength(1)
    expect(store.list().map(({ id }) => id)).toEqual(ids)
  })

  it('one record that does not read is left out and kept in the file as it is; the others stay whole', () => {
    const ids = ['one', 'two', 'three'].map((name) => store.create(fields({ name }), FORM).id)
    const newer = { id: randomUUID(), vendor: 'a vendor of a newer build' }
    byHand((content) => {
      Object.assign(content.schedules[1]!, { rule: { freq: 'SECONDLY' } })
      // The same id twice: the first one counts.
      content.schedules.push(newer, { ...content.schedules[0]!, name: 'again' })
      Object.assign(content.schedules[0]!, { colour: 'red' })
      Object.assign(content, { version: 9 })
    })
    const before = saved().schedules
    expect(store.list().map(({ name }) => name)).toEqual(['one', 'three'])
    expect(() => store.get(ids[1]!)).toThrow('No schedule with id')
    store.pause(ids[0]!, BY_YOU)
    store.remove(ids[2]!)
    expect(saved()).toMatchObject({ version: 9 })
    expect(saved().schedules).toEqual([{ ...before[0], paused: BY_YOU }, before[1], before[3], before[4]])
    expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).not.toContain('Audit the modules')
  })
})

describe('the channels', () => {
  const MACHINE = { id: '22222222-2222-4222-8222-222222222222', name: 'mac' }
  const LINKED = '33333333-3333-4333-8333-333333333333'
  const PROJECTS = [
    { id: 'worfy-0000000a', path: '/worfy' },
    { id: 'demo-0000000d', path: '/demo', localOnly: true as const },
  ]

  /** The Schedules Run now was asked for, in order; `runNowAnswer` is what it answers. */
  let ranNow: string[] = []
  let runNowAnswer: () => Promise<void> = () => Promise.resolve()
  beforeEach(() => {
    ranNow = []
    runNowAnswer = () => Promise.resolve()
  })
  const runNow = (id: string): Promise<void> => {
    ranNow.push(id)
    return runNowAnswer()
  }
  /** The kept worktrees Remove worktree was asked for (worfy-polish 218), in order; `removeAnswer` is what it answers. */
  let removed: { id: string; run: string }[] = []
  let removeAnswer: () => Promise<void> = () => Promise.resolve()
  beforeEach(() => {
    removed = []
    removeAnswer = () => Promise.resolve()
  })
  const removeWorktree = (id: string, run: string): Promise<void> => {
    removed.push({ id, run })
    return removeAnswer()
  }

  const place = (projectId: string): Promise<SchedulePlace> => Promise.resolve(projectId === PROJECTS[0]!.id ? { ok: true, repositories: ['api', 'apps/web'], skills: ['human-review'] } : { ok: false, error: 'no git' })

  const handlers = (): HandlerModule =>
    schedulesHandlers({ store: () => store, projects: () => PROJECTS, sessions: () => NO_MASKING, machineName: (id) => (id === LINKED ? 'Studio' : undefined), runNow, removeWorktree, place, now: () => clock })

  /** A call from a window of this Machine, with the channel's schemas on both sides. */
  async function call(name: string, input: unknown): Promise<unknown> {
    const handler = handlers().find(({ channel }) => channel.name === name)!
    const parsed = handler.channel.input.parse(input) as never
    return handler.channel.output.parse(await handler.handle(parsed, { event: { sender: { id: 1 } } as never }))
  }

  /** A call from the Linked machine at `level`. */
  async function linked(level: AccessLevel, name: string, input: unknown): Promise<IpcResult<unknown>> {
    const ipc = await createLinkIpc({ modules: { schedules: () => Promise.resolve(handlers()) }, isLinked: () => true })
    const peer = new LinkPeer({ machineId: LINKED, describe: () => 'linked', push: () => undefined, local: () => ({ ...MACHINE, protocol: 1, build: '1' }), warn: () => undefined })
    peer.setAccess(level)
    return ipc.call(peer, name, input, MACHINE.name)
  }

  interface Listed {
    schedules: { id: string; name: string; state: string; next: number | null; lastRun: ScheduledRun | null; paused: PauseReason | null }[]
  }

  it('create, list and the rest, as the window calls them', async () => {
    const { id } = (await call('schedules.create', { fields: fields(), from: FORM })) as { id: string }
    const done = run()
    store.putRun(id, run({ outcome: { kind: 'timed-out' } }))
    store.putRun(id, done)
    expect(await call('schedules.list', undefined)).toMatchObject({
      schedules: [{ id, name: 'daily-audit', slug: 'daily-audit', prompt: fields().prompt, state: 'Active', acceptedAt: NOW, next: Date.parse('2026-11-29T06:40:00Z'), lastRun: done, paused: null }],
    })
    expect(((await call('schedules.history', { id })) as { runs: ScheduledRun[] }).runs).toHaveLength(2)

    await call('schedules.update', { id, fields: { prompt: 'Another text.' } })
    expect((await call('schedules.list', undefined)) as Listed).toMatchObject({ schedules: [{ state: 'Needs Accept', next: null }] })
    await call('schedules.accept', { id, fields: fields({ prompt: 'Another text.' }), from: FORM })
    await call('schedules.pause', { id })
    expect((await call('schedules.list', undefined)) as Listed).toMatchObject({ schedules: [{ state: 'Paused', paused: { kind: 'user' }, next: null }] })
    await call('schedules.resume', { id })
    expect(stateOf(id)).toBe('Active')
    await call('schedules.delete', { id })
    expect(await call('schedules.list', undefined)).toMatchObject({ schedules: [] })
  })

  it('a history that cannot be opened leaves its Schedule without a last run; the list still answers', async () => {
    const [closed, open] = ['closed', 'open'].map((name) => store.create(fields({ name }), FORM).id) as [string, string]
    store.putRun(open, run())
    mkdirSync(runsFile(closed))
    expect((await call('schedules.list', undefined)) as Listed).toMatchObject({ schedules: [{ id: closed, lastRun: null }, { id: open, lastRun: { kind: 'scheduled' } }] })
  })

  it('a Project this Machine does not have is refused', async () => {
    await expect(call('schedules.create', { fields: fields({ projectId: 'gone-0000000c' }), from: FORM })).rejects.toThrow('Project not found')
    const { id } = store.create(fields(), FORM)
    await expect(call('schedules.accept', { id, fields: fields({ projectId: 'gone-0000000c' }), from: FORM })).rejects.toThrow('Project not found')
    await expect(call('schedules.update', { id, fields: { projectId: 'gone-0000000c' } })).rejects.toThrow('Project not found')
    expect(store.history(id)).toEqual([])
  })

  it('Run now goes to the scheduler of the app, and its refusal comes back as it is (worfy-schedules ticket 08)', async () => {
    const { id } = store.create(fields(), FORM)
    expect(await call('schedules.runNow', { id })).toEqual({})
    expect(ranNow).toEqual([id])
    runNowAnswer = () => Promise.reject(new Error('A run of this schedule is under way'))
    await expect(call('schedules.runNow', { id })).rejects.toThrow('A run of this schedule is under way')
    // A Schedule this Machine does not have never reaches it.
    await expect(call('schedules.runNow', { id: randomUUID() })).rejects.toThrow('No schedule with id')
    expect(ranNow).toEqual([id, id])
  })

  it('Remove worktree goes to the runs of the app with the run, its refusal comes back as it is; a Linked machine has none (worfy-polish 218)', async () => {
    const { id } = store.create(fields(), FORM)
    const runId = randomUUID()
    expect(await call('schedules.removeWorktree', { id, run: runId })).toEqual({})
    removeAnswer = () => Promise.reject(new Error('The run is still going'))
    await expect(call('schedules.removeWorktree', { id, run: runId })).rejects.toThrow('The run is still going')
    await expect(call('schedules.removeWorktree', { id: randomUUID(), run: runId })).rejects.toThrow('No schedule with id')
    expect((await linked('all', 'schedules.removeWorktree', { id, run: runId })).ok).toBe(false)
    expect(removed).toEqual([
      { id, run: runId },
      { id, run: runId },
    ])
  })

  it('where a run of a Project would work, or why none can; a Project of another Machine is refused, and a Linked machine may not ask (worfy-polish 343)', async () => {
    expect(await call('schedules.place', { projectId: PROJECTS[0]!.id })).toEqual({ ok: true, repositories: ['api', 'apps/web'], skills: ['human-review'] })
    expect(await call('schedules.place', { projectId: PROJECTS[1]!.id })).toEqual({ ok: false, error: 'no git' })
    await expect(call('schedules.place', { projectId: 'gone-0000000c' })).rejects.toThrow('Project not found')
    expect((await linked('all', 'schedules.place', { projectId: PROJECTS[0]!.id })).ok).toBe(false)
  })

  it('the next three dates of a rule, after now by main’s clock; a rule main refuses gets the text for the person (worfy-schedules ticket 08)', async () => {
    // 28 November 2026, 11:00 in Berlin: today's 07:40 has passed.
    expect(await call('schedules.nextRuns', { rule: DAILY })).toEqual({ ok: true, dates: ['2026-11-29T06:40:00Z', '2026-11-30T06:40:00Z', '2026-12-01T06:40:00Z'].map(Date.parse) })
    clock = Date.parse('2026-11-30T06:00:00Z')
    expect(await call('schedules.nextRuns', { rule: ONCE })).toEqual({ ok: true, dates: [Date.parse('2026-11-30T06:40:00Z')] })
    expect(await call('schedules.nextRuns', { rule: OVER })).toEqual({ ok: true, dates: [] })
    expect(await call('schedules.nextRuns', { rule: { ...DAILY, freq: 'HOURLY', byHour: undefined, byMinute: 0, interval: 0 } })).toMatchObject({ ok: false })
    expect(await call('schedules.nextRuns', { rule: 'FREQ=MINUTELY' })).toMatchObject({ ok: false, error: expect.any(String) as string })
  })

  it('Accept and Pause at once: neither is lost, in either order', async () => {
    const { id } = store.create(fields(), FORM)
    for (const order of [0, 1]) {
      store.dropConsent(id)
      const calls = [() => call('schedules.accept', { id, fields: fields(), from: FORM }), () => linked('all', 'schedules.pause', { id })]
      await Promise.all((order === 0 ? calls : calls.toReversed()).map((each) => each()))
      expect(store.get(id).paused).toEqual({ kind: 'linked', machine: 'Studio' })
      expect(holds(id)).toBe(true)
      expect(stateOf(id)).toBe('Paused')
      store.resume(id)
    }
    // Two stores over one folder, each with what it read before the other wrote.
    const second = newStore()
    second.list()
    store.dropConsent(id)
    second.pause(id, BY_YOU)
    store.accept(id, fields(), FORM)
    expect(second.get(id)).toMatchObject({ paused: BY_YOU, consent: { acceptedAt: NOW } })
    expect(holds(id, second)).toBe(true)
    expect(holds(id)).toBe(true)
  })

  it('a Linked machine reads the list and the history, and pauses only with full access', async () => {
    const { id } = store.create(fields(), FORM)
    store.putRun(id, run())
    for (const level of ['read', 'all'] as const) {
      expect(await linked(level, 'schedules.list', undefined)).toMatchObject({ ok: true, value: { schedules: [{ id, prompt: fields().prompt }] } })
      expect(await linked(level, 'schedules.history', { id })).toMatchObject({ ok: true, value: { runs: [{ outcome: { kind: 'done' } }] } })
    }
    expect(await linked('read', 'schedules.pause', { id })).toEqual({ ok: false, error: readOnlyRefusal('mac') })
    expect(stateOf(id)).toBe('Active')
    expect((await linked('all', 'schedules.pause', { id })).ok).toBe(true)
    expect(store.get(id).paused).toEqual({ kind: 'linked', machine: 'Studio' })
    for (const name of ['create', 'update', 'accept', 'resume', 'delete', 'runNow']) {
      expect(await linked('all', `schedules.${name}`, { id, fields: fields(), from: FORM })).toEqual({ ok: false, error: notOpenRefusal(`schedules.${name}`) })
    }
    expect(stateOf(id)).toBe('Paused')
  })

  it('a Linked machine does not reach a Schedule of a Project it does not see', async () => {
    const local = store.create(fields({ projectId: 'demo-0000000d' }), FORM).id
    const gone = store.create(fields({ projectId: 'gone-0000000c' }), FORM).id
    const open = store.create(fields(), FORM).id
    expect(((await linked('all', 'schedules.list', undefined)) as { value: Listed }).value.schedules.map(({ id }) => id)).toEqual([open])
    for (const id of [local, gone]) {
      expect(await linked('all', 'schedules.history', { id })).toMatchObject({ ok: false, error: expect.stringContaining(`No schedule with id ${id}`) as string })
      expect(await linked('all', 'schedules.pause', { id })).toMatchObject({ ok: false })
      expect(stateOf(id)).toBe('Active')
    }
    expect(((await call('schedules.list', undefined)) as Listed).schedules).toHaveLength(3)
  })

  it('nor a run that went in a Project it does not see, whatever Project its Schedule has now (worfy-polish ticket 465)', async () => {
    const { id } = store.create(fields(), FORM)
    const seen = run({ sessionId: 'session-seen' })
    store.putRun(id, seen)
    for (const projectId of ['demo-0000000d', 'gone-0000000c']) store.putRun(id, run({ projectId }))
    expect(await linked('all', 'schedules.history', { id })).toEqual({ ok: true, value: { runs: [seen] } })
    expect(((await linked('all', 'schedules.list', undefined)) as { value: Listed }).value.schedules[0]?.lastRun).toEqual(seen)
    // This Machine sees all of them.
    expect(((await call('schedules.history', { id })) as { runs: ScheduledRun[] }).runs.map(({ projectId }) => projectId)).toEqual(['gone-0000000c', 'demo-0000000d', undefined])
  })

  it('a path in place of an id is refused before a handler runs', async () => {
    for (const id of ['../schedules', '..\\schedules', randomUUID().toUpperCase(), '']) {
      expect(await linked('all', 'schedules.history', { id }), id).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') as string })
      expect(await linked('all', 'schedules.pause', { id }), id).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') as string })
    }
    expect(existsSync(dir)).toBe(false)
  })

  it('a Linked machine with a long name, with line ends in it, or with none is still named in one line', async () => {
    for (const [name, expected] of [['x'.repeat(5_000), 'x'.repeat(100)], ['two\nlines', 'two lines'], ['\u0000 ', 'a linked machine'], [undefined, 'a linked machine']] as const) {
      const id = store.create(fields({ name: randomUUID() }), FORM).id
      const ipc = await createLinkIpc({
        modules: { schedules: () => Promise.resolve(schedulesHandlers({ store: () => store, projects: () => PROJECTS, sessions: () => NO_MASKING, machineName: () => name, runNow, removeWorktree, place, now: () => clock })) },
        isLinked: () => true,
      })
      const peer = new LinkPeer({ machineId: LINKED, describe: () => 'linked', push: () => undefined, local: () => ({ ...MACHINE, protocol: 1, build: '1' }), warn: () => undefined })
      peer.setAccess('all')
      expect((await ipc.call(peer, 'schedules.pause', { id }, MACHINE.name)).ok).toBe(true)
      expect(store.get(id).paused).toEqual({ kind: 'linked', machine: expected })
    }
  })

  // worfy-schedules ticket 07: the view reads the list again on `schedules.changed`.
  it('the list names the time zone of the Machine', async () => {
    const options = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: 'America/New_York' } as Intl.ResolvedDateTimeFormatOptions)
    try {
      expect(await linked('read', 'schedules.list', undefined)).toMatchObject({ ok: true, value: { timeZone: 'America/New_York' } })
    } finally {
      options.mockRestore()
    }
  })

  describe('a change is announced', () => {
    const DEMO = 'demo-0000000d'

    it('of the store of the app, as soon as the channels are loaded', () => {
      windowSent.length = 0
      scheduleStore().emit('changed', DEMO)
      expect(windowSent).toEqual([['worfy:schedules.changed', { projectId: DEMO }]])
    })

    it('by the store, with the Project, after each write: the list it is read again for has the change', () => {
      const heard: [string, number][] = []
      store.on('changed', (projectId) => heard.push([projectId, newStore().list().length]))
      const { id } = store.create(fields(), FORM)
      expect(heard).toEqual([['worfy-0000000a', 1]])
      for (const change of [
        () => store.update(id, { name: 'nightly' }),
        () => store.dropConsent(id),
        () => store.accept(id, fields(), FORM),
        () => store.pause(id, BY_YOU),
        () => store.resume(id),
        () => store.markHandled(id, NOW + HOUR),
        () => store.putRun(id, run()),
      ]) {
        heard.length = 0
        change()
        expect(heard).toEqual([['worfy-0000000a', 1]])
      }
      // A Schedule moved to another Project is news for both.
      heard.length = 0
      store.update(id, { projectId: DEMO })
      expect(heard).toEqual([['worfy-0000000a', 1], [DEMO, 1]])
      heard.length = 0
      store.remove(id)
      expect(heard).toEqual([[DEMO, 0]])
    })

    it('never by a read, a refusal or a write that failed', () => {
      const { id } = store.create(fields(), FORM)
      const heard = vi.fn()
      store.on('changed', heard)
      store.list()
      store.history(id)
      expect(() => store.create(fields(), FORM)).toThrow('already exists')
      expect(() => store.update(id, { rule: NEVER })).toThrow('This rule has no dates')
      disk.full = true
      try {
        for (const change of [() => store.pause(id, BY_YOU), () => store.putRun(id, run()), () => store.remove(id), () => store.create(fields({ name: 'second' }), FORM)]) {
          expect(change).toThrow('no space left')
        }
      } finally {
        disk.full = false
      }
      expect(heard).not.toHaveBeenCalled()
    })

    it('to every window and to the Linked machines, at any level of access; not of a Project kept on this Machine only', () => {
      announceSchedules(store)
      setLocalProjects(() => [{ id: DEMO, name: 'demo', path: join(root, 'demo') }])
      const pushed: [AccessLevel, string, unknown][] = []
      const peers = (['off', 'read', 'all'] as const).map((level, n) => {
        const peer = new LinkPeer({
          machineId: `3333333${n}-3333-4333-8333-333333333333`,
          describe: () => level,
          push: (channel, payload) => pushed.push([level, channel, payload]),
          local: () => ({ ...MACHINE, protocol: 1, build: '1' }),
          addClient: (client) => clients.add(client),
          warn: () => undefined,
        })
        peer.setAccess(level)
        return peer
      })
      try {
        windowSent.length = 0
        store.create(fields(), FORM)
        store.create(fields({ projectId: DEMO }), FORM)
      } finally {
        for (const peer of peers) peer.close()
        setLocalProjects(() => [])
      }
      const seen = { projectId: 'worfy-0000000a' }
      expect(windowSent).toEqual([
        ['worfy:schedules.changed', seen],
        ['worfy:schedules.changed', { projectId: DEMO }],
      ])
      expect(pushed).toEqual([
        ['read', 'schedules.changed', seen],
        ['all', 'schedules.changed', seen],
      ])
    })
  })
})
