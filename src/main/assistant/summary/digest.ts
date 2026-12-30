// What the text of Summary is written from (worfy-polish ticket 370): the facts of worfy as short records, the marks that
// say whether anything changed since a text was written, and the digest a request reads.
//
// - A record (SummaryEntry) is one thing: a Session, a question already answered, an item that waits, a Ticket in work, a
//   Run, a Schedule. Its `mark` holds what makes a text about it old: not the times, and not what an agent writes while
//   it still works, or every line of an agent would ask for a new text. `until`: when it leaves by its age alone — that
//   is no change of the state.
// - The digest is one JSON object per line. A text inside a JSON string cannot end it, so nothing a Session, a Ticket or a
//   stranger wrote can pose as another record or as the instructions, which go apart (instructions.ts). What other people
//   wrote — Slack, Jira, the title of a pull request — stands in `from_other_people`.
// - Its size is bounded: each text is cut (after the masking, never inside a placeholder), and records go in by their
//   weight — what waits and what was answered first, the urgent before the others — while they fit in DIGEST_MAX
//   characters. Each kind of record has an equal share first, so a flood of one, such as messages of Slack, never leaves
//   the others out.
// - Every text goes through the mask of its owner (masks.ts). A record of an owner without one is left out.
// - A Ticket says what the person gets by it: the first section of its file (ticket-text.ts, ticket 516), which install.ts
//   reads only for the Tickets that go into a digest. It takes room from other Tickets and the idle records alone, never
//   from what waits or any other record. The workflow model and the window never have it.
import { createHash } from 'node:crypto'
import { asksNothing, type AttentionItem } from '../../../shared/assistant/attention'
import { isUrgentItem, sourceLabelOf, SUMMARY_HOURS } from '../../../shared/assistant/window'
import type { AutopilotState } from '../../../shared/ipc/autopilot'
import { PR_INBOX_GROUP_TITLES, type PrInboxGroup } from '../../../shared/ipc/pr-inbox'
import { ticketKey, type Epic, type Ticket } from '../../../shared/workflow/types'
import { cutMasked } from '../../agent/session/masking'
import { AUTOPILOT_STOP_WORDS } from '../core/sources'
import type { SessionNote } from './sessions'

/** The most characters of a digest. */
export const DIGEST_MAX = 16_000
/** The most characters of a message or a question in it. */
export const DIGEST_TEXT_MAX = 400
/** The most characters of a title or a reason in it. */
export const DIGEST_LINE_MAX = 200
/** The most characters of what a Ticket is for. */
export const DIGEST_PURPOSE_MAX = 700
/** How far back what is over is told of, and how far ahead a Schedule's next run. */
export const LOOK_BACK_MS = SUMMARY_HOURS * 60 * 60_000

/** Whose text it is, which says what masks it: a Session's, a Project's, or no Project's. */
export type EntryOwner = { kind: 'session'; id: string; cwd: string | null; projectId: string } | { kind: 'project'; projectId: string } | { kind: 'machine' }

/** Masks a text of the record's owner and cuts it to `max`; null and blanks give undefined, so the field is left out. */
export type Say = (text: string | null | undefined, max?: number) => string | undefined

export interface SummaryEntry {
  /** Begins with the kind of the record and a colon: each kind has its share of the digest. */
  id: string
  owner: EntryOwner
  /** Lower goes into the digest first. */
  rank: number
  /** Goes before the others of its rank, however old it is. */
  urgent?: boolean
  /** Asks nothing of the person: it takes only the room the others leave, and makes no text by itself. */
  idle?: boolean
  at: number
  /** When it leaves by its age, ms; null while it holds. */
  until: number | null
  /** Null: nothing about it makes a text old by itself. */
  mark: unknown
  /** The Ticket the record tells of: its file says what it is for. */
  ticket?: { projectId: string; ticket: Ticket }
  /** `purpose`: what the Ticket's file says it is for (ticket-text.ts), when it was read. */
  record(say: Say, purpose?: string | null): Record<string, unknown>
}

export interface ScheduleNote {
  id: string
  projectId: string
  name: string
  /** Since when a run of it goes on. */
  running: number | null
  /** Its last run that ended. */
  ended: { at: number; outcome: string; reason: string | null } | null
  next: number | null
}

export interface SummaryFacts {
  now: number
  projects: readonly { id: string; name: string }[]
  sessions: readonly SessionNote[]
  /** What waits for the person, as Waits for you shows it. */
  items: readonly AttentionItem[]
  workflows: ReadonlyMap<string, { epics: readonly Epic[]; tickets: readonly Ticket[] }>
  autopilot: ReadonlyMap<string, AutopilotState>
  schedules: readonly ScheduleNote[]
  /** The name of the site of an item, when more than one is read (worfy-polish 564); never, when absent. */
  siteOf?(item: AttentionItem): string | null
  /** When the person's answer to a Ticket went to its Orchestrator, while the Ticket has not changed since. */
  answeredAt(projectId: string, ticket: Ticket): number | null
}

const RANK = { waits: 0, answered: 1, works: 2, ticket: 3, over: 4 } as const

const WAITS = 'waits for the person'
const ANSWERED = 'question the person has already answered'
const DECLINED = 'the person declined to answer'

/** What an item that asks nothing of the person is (asksNothing): said in the record, so no line of the text says it waits. */
function idleKind({ source, kind }: AttentionItem): string {
  if (source === 'limits') return 'state of the Limits that asks nothing of the person'
  if (source === 'workflow') return 'blocked ticket that asks nothing of the person'
  return kind === 'run-finished' ? 'finished autopilot run that asks nothing of the person' : 'autopilot run the person stopped, that asks nothing of the person'
}

/** The item kinds of a Session its own record tells already. */
const TOLD_BY_SESSION: ReadonlySet<string> = new Set(['question', 'permission', 'waiting', 'turn-end', 'error'])

const two = (value: number): string => String(value).padStart(2, '0')

/** `2026-12-24 03:10`, in the Machine's zone. */
export function clockText(at: number): string {
  const time = new Date(at)
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`
}

function sessionEntries(note: SessionNote, projectId: string, project: string, now: number): SummaryEntry[] {
  const owner: EntryOwner = { kind: 'session', id: note.id, cwd: note.cwd, projectId }
  const out: SummaryEntry[] = note.answered
    .filter((each) => each.at > now - LOOK_BACK_MS)
    .map((each) => ({
      // By the question, not its place in the list: an old one that leaves must not rename the others.
      id: `answered:${note.id}:${each.at}:${each.question}`,
      owner,
      rank: RANK.answered,
      at: each.at,
      until: each.at + LOOK_BACK_MS,
      mark: [each.question, each.answer, each.at],
      record: (say) => ({ kind: ANSWERED, project, question: say(each.question), answer: each.answer === null ? DECLINED : say(each.answer), answered_at: clockText(each.at) }),
    }))
  const waits = note.open.length > 0
  const works = note.state === 'works'
  const over = !waits && !works
  // Nothing was heard of it since worfy started, or it is long over.
  if (over && ((note.asked === null && note.said === null && note.saidLast === null) || note.at <= now - LOOK_BACK_MS)) return out
  const state = waits ? WAITS : works ? 'works now' : note.state === 'error' ? 'stopped with an error' : note.state === 'closed' ? 'finished and closed' : 'ended its turn'
  const asks = (kind: 'question' | 'permission', say: Say): (string | undefined)[] | undefined => {
    const own = note.open.filter((each) => each.kind === kind)
    return own.length === 0 ? undefined : own.map((each) => say(each.text))
  }
  out.push({
    id: `session:${note.id}`,
    owner,
    rank: waits ? RANK.waits : works ? RANK.works : RANK.over,
    at: note.at,
    until: over ? note.at + LOOK_BACK_MS : null,
    // What the agent writes counts once its turn is over.
    mark: [state, note.open, note.asked, over ? (note.said ?? note.saidLast) : null],
    record: (say) => ({
      kind: 'session',
      project,
      state,
      questions: asks('question', say),
      asks_permission_for: asks('permission', say),
      agent_said_before: say(note.saidBefore),
      then_the_agent_was_told: say(note.asked),
      that_turn_ended_with: say(note.saidLast),
      ...(note.byItself ? { then_the_agent_went_on: 'by itself, with no new message: most often work it had started in the background ended' } : {}),
      then_the_agent_said: say(note.said),
      then_the_person_answered: note.settled.length === 0 ? undefined : note.settled.map((each) => ({ question: say(each.question), answer: each.answer === null ? DECLINED : say(each.answer) })),
      since: clockText(note.at),
    }),
  })
  return out
}

function itemEntry(item: AttentionItem, project: string | undefined, answeredAt: number | null, site: string | null): SummaryEntry {
  const { projectId, subject, message } = item
  const owner: EntryOwner = projectId === null ? { kind: 'machine' } : subject.kind === 'session' ? { kind: 'session', id: subject.id, cwd: null, projectId } : { kind: 'project', projectId }
  const text = item.whole ?? item.text
  const urgent = isUrgentItem(item)
  const at = item.lastAt ?? item.startedAt
  const pr = item.source === 'pr-inbox'
  const idle = asksNothing(item)
  const said = (say: Say): Record<string, unknown> => {
    if (message !== undefined) return { from_other_people: { author: say(message.author, DIGEST_LINE_MAX), text: say(text) } }
    if (pr) return { what: PR_INBOX_GROUP_TITLES[item.kind as PrInboxGroup] ?? 'Needs you', from_other_people: { title: say(subject.label, DIGEST_LINE_MAX) } }
    return { text: say(text) }
  }
  return {
    id: `item-${item.source}:${item.id}`,
    owner,
    rank: idle ? RANK.over : answeredAt === null ? RANK.waits : RANK.answered,
    urgent,
    idle,
    at: answeredAt ?? at,
    until: null,
    mark: idle ? null : [item.kind, text, urgent, answeredAt !== null],
    record: (say) => ({
      kind: idle ? idleKind(item) : answeredAt === null ? WAITS : ANSWERED,
      project,
      // The name of a company, as any other text of the source.
      source: sourceLabelOf(item.source, say(site, DIGEST_LINE_MAX) ?? null),
      ...(urgent ? { urgent: true } : {}),
      ...said(say),
      ...(answeredAt === null ? { since: clockText(at) } : { answered_at: clockText(answeredAt) }),
    }),
  }
}

function ticketEntries(projectId: string, project: string, { epics, tickets }: { epics: readonly Epic[]; tickets: readonly Ticket[] }, now: number): SummaryEntry[] {
  const titles = new Map(epics.map((epic) => [epic.epic, epic.title]))
  const owner: EntryOwner = { kind: 'project', projectId }
  const out: SummaryEntry[] = []
  const active = new Set<string>()
  for (const ticket of tickets) {
    const at = Date.parse(ticket.statusAt ?? '')
    const works = ticket.state === 'work'
    if (!works && !(ticket.state === 'done' && at > now - LOOK_BACK_MS)) continue
    active.add(ticket.epic)
    out.push({
      id: `ticket:${projectId}:${ticketKey(ticket)}`,
      owner,
      rank: works ? RANK.ticket : RANK.over,
      at: Number.isNaN(at) ? 0 : at,
      until: works ? null : at + LOOK_BACK_MS,
      // Not the text of its file: an agent edits that while it works.
      mark: [ticket.state, ticket.title],
      ticket: { projectId, ticket },
      record: (say, purpose) => ({
        kind: 'ticket',
        project,
        number: `${say(ticket.epic, DIGEST_LINE_MAX) ?? ''} ${two(ticket.num)}`,
        about: say(ticket.title, DIGEST_LINE_MAX),
        what_it_is_for: say(purpose, DIGEST_PURPOSE_MAX),
        epic: say(titles.get(ticket.epic), DIGEST_LINE_MAX),
        state: works ? 'in work' : 'done',
        ...(Number.isNaN(at) ? {} : { since: clockText(at) }),
      }),
    })
  }
  for (const name of active) {
    const over = tickets.every((ticket) => ticket.epic !== name || ticket.state === 'done')
    out.push({
      id: `epic:${projectId}:${name}`,
      owner,
      rank: RANK.ticket,
      at: 0,
      until: null,
      // The records of its Tickets say what changed; one of them leaving by its age must not make the Epic news.
      mark: null,
      // No counts, and its short name only when it has no other: a small model repeats what it gets.
      record: (say) => ({ kind: 'epic', project, about: say(titles.get(name), DIGEST_LINE_MAX) ?? say(name, DIGEST_LINE_MAX), state: over ? 'all done' : 'goes on' }),
    })
  }
  return out
}

const WAITS_FOR: Readonly<Record<NonNullable<AutopilotState['waitingFor']>, string>> = {
  limits: 'the Limits to reset',
  'daily-share': "tomorrow's share of the budget",
  'five-hour': 'the 5-hour window to reset',
  'start-window': 'the hours it may start in',
  retry: 'a try again after an API error',
  orchestrator: 'the Orchestrator to be free',
}

function autopilotEntry(projectId: string, project: string, state: AutopilotState, itemRuns: ReadonlySet<string>, now: number): SummaryEntry | null {
  const made = (rank: number, at: number, until: number | null, words: string, more: Record<string, unknown> = {}): SummaryEntry => ({
    id: `autopilot:${projectId}`,
    owner: { kind: 'project', projectId },
    rank,
    at,
    until,
    mark: [state.epic, words],
    record: (say) => ({ kind: 'autopilot run', project, epic: say(state.epic, DIGEST_LINE_MAX), state: words, ...more }),
  })
  if (state.status !== 'stopped') {
    const words = state.stopping ? 'finishes its last Tickets and stops' : state.status === 'waiting' ? `waits for ${WAITS_FOR[state.rateLimited === true ? 'retry' : (state.waitingFor ?? 'limits')]}` : 'runs now'
    return made(RANK.works, now, null, words, { wave: state.wave })
  }
  if (state.cutOff !== undefined) {
    return state.cutOff.goesOn === true
      ? made(RANK.works, state.cutOff.at, null, 'was cut off by a restart and goes on by itself')
      : made(RANK.waits, state.cutOff.at, null, `${WAITS}: it was cut off by a restart, Resume or Discard`)
  }
  const { ended } = state
  // An item that waits may tell of the Run already.
  if (ended === undefined || ended.at <= now - LOOK_BACK_MS || (state.run !== undefined && itemRuns.has(state.run))) return null
  const why = state.reason === null ? '' : `: ${AUTOPILOT_STOP_WORDS[state.reason]}`
  return made(RANK.over, ended.at, ended.at + LOOK_BACK_MS, `stopped${why}`, { tickets_done: ended.done, tickets_blocked: ended.blocked, at: clockText(ended.at) })
}

function scheduleEntries(note: ScheduleNote, project: string, now: number): SummaryEntry[] {
  const made = (what: string, rank: number, at: number, until: number | null, mark: unknown, fields: (say: Say) => Record<string, unknown>): SummaryEntry => ({
    id: `schedule:${note.id}:${what}`,
    owner: { kind: 'project', projectId: note.projectId },
    rank,
    at,
    until,
    mark: [note.name, mark],
    record: (say) => ({ kind: 'schedule', project, name: say(note.name, DIGEST_LINE_MAX), ...fields(say) }),
  })
  const out: SummaryEntry[] = []
  const { running, ended, next } = note
  if (running !== null) out.push(made('running', RANK.works, running, null, running, () => ({ state: 'runs now', since: clockText(running) })))
  if (ended !== null && ended.at > now - LOOK_BACK_MS) {
    out.push(made('ended', RANK.over, ended.at, ended.at + LOOK_BACK_MS, [ended.at, ended.outcome], (say) => ({ state: `last run: ${ended.outcome}`, reason: say(ended.reason, DIGEST_LINE_MAX), at: clockText(ended.at) })))
  }
  // Its next run is told of, but a date that comes near is no news.
  if (next !== null && next > now && next < now + LOOK_BACK_MS) out.push({ ...made('next', RANK.over, 0, next, null, () => ({ state: 'runs next', at: clockText(next) })), mark: null })
  return out
}

/** Every record the facts give, the weightiest first, the urgent first among equals, then the newest. */
export function entriesOf(facts: SummaryFacts): SummaryEntry[] {
  const { now } = facts
  const names = new Map(facts.projects.map((project) => [project.id, project.name]))
  const out: SummaryEntry[] = []
  const noted = new Set<string>()
  for (const note of facts.sessions) {
    const project = note.projectId === null ? undefined : names.get(note.projectId)
    if (note.projectId === null || project === undefined) continue
    noted.add(note.id)
    out.push(...sessionEntries(note, note.projectId, project, now))
  }
  for (const item of facts.items) {
    const { projectId } = item
    // Of a Project not in the list: left out, or gone.
    if (projectId !== null && !names.has(projectId)) continue
    if (item.source === 'session' && noted.has(item.subject.id) && TOLD_BY_SESSION.has(item.kind)) continue
    const ticket = item.source === 'ticket-waits' && projectId !== null ? facts.workflows.get(projectId)?.tickets.find((each) => ticketKey(each) === item.subject.id) : undefined
    out.push(itemEntry(item, projectId === null ? undefined : names.get(projectId), ticket === undefined || projectId === null ? null : facts.answeredAt(projectId, ticket), facts.siteOf?.(item) ?? null))
  }
  const itemRuns = new Set(facts.items.flatMap((item) => (item.subject.kind === 'run' ? [item.subject.id] : [])))
  for (const [id, name] of names) {
    const model = facts.workflows.get(id)
    if (model !== undefined) out.push(...ticketEntries(id, name, model, now))
    const state = facts.autopilot.get(id)
    const entry = state === undefined ? null : autopilotEntry(id, name, state, itemRuns, now)
    if (entry !== null) out.push(entry)
  }
  for (const note of facts.schedules) {
    const project = names.get(note.projectId)
    if (project !== undefined) out.push(...scheduleEntries(note, project, now))
  }
  return out.sort((a, b) => a.rank - b.rank || Number(b.urgent ?? false) - Number(a.urgent ?? false) || b.at - a.at)
}

/** What a text was written about: the mark of each record, and when it leaves by its age. */
export interface SummaryMark {
  mark: string
  until: number | null
}

export function marksOf(entries: readonly SummaryEntry[]): SummaryMark[] {
  return entries.flatMap((entry) => (entry.mark === null ? [] : [{ mark: createHash('sha256').update(JSON.stringify([entry.id, entry.mark])).digest('hex').slice(0, 24), until: entry.until }]))
}

/** Whether what `then` was written about is not what is `now`: a record came or changed, or one left before its age. */
export function marksChanged(then: readonly SummaryMark[], now: readonly SummaryMark[], at: number): boolean {
  const before = new Set(then.map((each) => each.mark))
  const after = new Set(now.map((each) => each.mark))
  return now.some((each) => !before.has(each.mark)) || then.some((each) => !after.has(each.mark) && (each.until === null || each.until > at))
}

export type MaskOf = (owner: EntryOwner) => ((text: string) => string) | null

/** What the files of the Tickets say they are for, by the id of the record; null: nothing, or it could not be read. */
export type Purposes = ReadonlyMap<string, string | null>

/** The digest of `entries` for the model. `maskOf` answers null for an owner whose texts may not go. */
export function digestText(entries: readonly SummaryEntry[], now: number, maskOf: MaskOf, max = DIGEST_MAX, purposes: Purposes = new Map()): string {
  return digestOf(entries, now, maskOf, max, purposes).text
}

export interface Digest {
  text: string
  /** The records that are in it, in the order of `entries`. */
  told: SummaryEntry[]
}

interface MadeRecord {
  entry: SummaryEntry
  kind: string
  /** The line of the digest, and the same without what a Ticket is for. */
  line: string
  plain: string
}

/** The records that go into `room`: `first`, then its share for each kind, then the room that is left, by weight; the idle last. */
function fitting(made: readonly MadeRecord[], lineOf: (each: MadeRecord) => string, room: number, first: ReadonlySet<MadeRecord> = new Set()): Set<MadeRecord> {
  const chosen = new Set<MadeRecord>()
  const idle = made.filter((each) => each.entry.idle === true)
  const others = made.filter((each) => each.entry.idle !== true)
  const kinds = new Map(others.map((each) => [each.kind, 0]))
  let size = 0
  const take = (each: MadeRecord, bound: number): void => {
    const length = lineOf(each).length + 1
    const own = (kinds.get(each.kind) ?? 0) + length
    if (chosen.has(each) || own > bound || size + length > room) return
    chosen.add(each)
    kinds.set(each.kind, own)
    size += length
  }
  for (const each of first) take(each, room)
  for (const bound of [room / Math.max(1, kinds.size), room]) for (const each of others) take(each, bound)
  for (const each of idle) take(each, room)
  return chosen
}

export function digestOf(entries: readonly SummaryEntry[], now: number, maskOf: MaskOf, max: number, purposes: Purposes): Digest {
  const lines = [JSON.stringify({ kind: 'now', time: clockText(now), zone: Intl.DateTimeFormat().resolvedOptions().timeZone })]
  const rest = (count: number): string => JSON.stringify({ kind: 'left out', records: count, why: 'they do not fit here; the tab Waits for you shows everything that waits' })
  const room = max - (lines[0]!.length + 1 + rest(entries.length).length)
  const made: MadeRecord[] = []
  for (const entry of entries) {
    const mask = maskOf(entry.owner)
    if (mask === null) continue
    const say: Say = (text, cut = DIGEST_TEXT_MAX) => {
      if (text === null || text === undefined || text.trim() === '') return undefined
      const masked = mask(text).replace(/\s+/gu, ' ').trim()
      return masked.length > cut ? `${cutMasked(masked, cut - 1)}…` : masked
    }
    const lineOf = (purpose?: string | null): string => {
      const record = entry.record(say, purpose)
      // The name of a Project may hold a word it hides, as any other text of it.
      return JSON.stringify('project' in record ? { ...record, project: say(String(record['project'] ?? ''), DIGEST_LINE_MAX) } : record)
    }
    const plain = lineOf()
    const purpose = purposes.get(entry.id)
    made.push({ entry, kind: entry.id.slice(0, entry.id.indexOf(':')), plain, line: purpose == null ? plain : lineOf(purpose) })
  }
  // The texts of Tickets take only the room the Tickets have without them: no other record gives its place to one, but the idle.
  const plain = fitting(made, (each) => each.plain, room)
  const chosen = fitting(made, (each) => each.line, room, new Set([...plain].filter((each) => each.entry.ticket === undefined && each.entry.idle !== true)))
  const told = made.filter((each) => chosen.has(each))
  lines.push(...told.map((each) => each.line))
  if (told.length < made.length) lines.push(rest(made.length - told.length))
  return { text: lines.join('\n'), told: told.map((each) => each.entry) }
}
