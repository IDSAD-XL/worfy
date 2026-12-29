// The text of Summary over its sources (worfy-polish ticket 370): the facts main already has in memory — the Sessions it
// hears (sessions.ts), the items that wait, the workflow models, Autopilot, the Schedules — put together for the digest
// (digest.ts, masks.ts), and every change of them told to the writer (teller.ts). app.ts connects it to the app. One thing
// is read from the disk, when a request is made: the files of the Tickets that go into it (ticket 516).
import { answerSent, type TicketAnswerSent } from '../../../shared/asks/asks'
import type { AttentionItem } from '../../../shared/assistant/attention'
import type { UsageCallInput } from '../../../shared/assistant/budget'
import type { AutopilotState } from '../../../shared/ipc/autopilot'
import { projectOfRun, type Schedule, type ScheduledRun } from '../../../shared/schedules/schedule'
import { ticketKey, type Epic, type Ticket, type WorkflowDelta, type WorkflowModel } from '../../../shared/workflow/types'
import { missedReasonWords } from '../../../shared/schedules/schedule'
import type { MaskedSessions } from '../../agent/client-events'
import type { SummaryAsk } from '../../vendors/claude/assistant-summary'
import { followWorkflows, type WaitsHub } from '../../workflow/waits-notify'
import type { WakeVerdict } from '../budget/wake-gate'
import { projectOfPath } from '../core/sources'
import { DIGEST_MAX, digestOf, entriesOf, type Digest, type Purposes, type ScheduleNote, type SummaryEntry, type SummaryFacts } from './digest'
import { summaryInstructions } from './instructions'
import { DigestMasks, projectReadable, withoutPlaceholders } from './masks'
import { SessionNotes, type NotedSessions } from './sessions'
import { SummaryTeller, type KeptSummary } from './teller'
import { ticketPurpose } from './ticket-text'

/** How often the state is looked at without a change: what leaves by its age, a Schedule's next run. */
export const SUMMARY_LOOK_MS = 60_000
/** The longest a request waits for the texts of its Tickets: the ones not read by then go without. */
export const TICKET_READ_MS = 5_000
/** How many Tickets are read at once. */
export const TICKETS_AT_ONCE = 4

type Follow<T extends unknown[]> = (listener: (...args: T) => void) => () => void

export interface SummarySources {
  now(): number
  /** Whether the Assistant runs, and what tells of a change of it. */
  on(): boolean
  projects(): readonly { id: string; name: string; path: string }[]
  sessions: NotedSessions & MaskedSessions
  /** What waits for the person, as Waits for you shows it. */
  items(): readonly AttentionItem[]
  /** The name of the site of an item, when more than one is read. */
  siteOf?(item: AttentionItem): string | null
  /** The changes that say no more than «look again»: the items, the duties, the switch of the Assistant. */
  changes: readonly Follow<[]>[]
  hub: WaitsHub
  autopilot: { follow: Follow<[AutopilotState]>; state(projectId: string): Promise<AutopilotState | null> }
  schedules: { follow: Follow<[]>; list(): readonly Schedule[]; nextOf(schedule: Schedule): number | null; history(id: string): readonly ScheduledRun[] }
  /** The answers to Tickets the person sent (src/main/asks/store.ts). */
  ticketAnswers(projectId: string): readonly TicketAnswerSent[]
  /** The file of a Ticket of the Project at `root`, from where its status came. Asked for only when a request is made. */
  ticketText(root: string, ticket: Ticket): Promise<string>
  ask: SummaryAsk
  gate(byHand: boolean): WakeVerdict
  ledger: { noteCall(call: UsageCallInput): void }
  /** The language of the text, in English: «Russian». */
  language(): string
  /** `onReload` tells that the kept text is another one, and answers the function that stops it. */
  store: { kept(): KeptSummary | undefined; keep(text: KeptSummary | undefined): void; onReload?(listener: () => void): () => void }
  /** Told after each change of the writer's view. */
  changed(): void
  newId(): string
  log?(message: string, error?: unknown): void
  lookMs?: number
}

interface Model {
  epics: Map<string, Epic>
  tickets: Map<string, Ticket>
}

function readModel(before: Model | undefined, read: WorkflowModel | WorkflowDelta): Model {
  const model: Model = 'removedTickets' in read && before !== undefined ? before : { epics: new Map(), tickets: new Map() }
  for (const epic of read.epics) model.epics.set(epic.epic, epic)
  for (const ticket of read.tickets) model.tickets.set(ticketKey(ticket), ticket)
  if ('removedTickets' in read) {
    for (const name of read.removedEpics) model.epics.delete(name)
    for (const gone of read.removedTickets) model.tickets.delete(ticketKey(gone))
  }
  return model
}

const RUN_OUTCOMES: Readonly<Record<string, string>> = { done: 'done', 'needs-you': 'needs the person', error: 'ended with an error', 'timed-out': 'stopped after 2 hours', interrupted: 'cut off by a restart', skipped: 'skipped', missed: 'missed' }

function scheduleNote(schedule: Schedule, runs: readonly ScheduledRun[], next: number | null): ScheduleNote {
  const running = runs.find((run) => run.startedAt !== null && run.endedAt === null && run.outcome === null)
  const last = runs.find((run) => run.outcome !== null)
  const reason = last?.outcome != null && projectOfRun(schedule, last) === schedule.projectId && 'reason' in last.outcome && typeof last.outcome.reason === 'string' ? last.outcome.reason : null
  return {
    id: schedule.id,
    projectId: schedule.projectId,
    name: schedule.name,
    running: running?.startedAt ?? null,
    ended: last?.outcome == null ? null : { at: last.endedAt ?? last.plannedAt, outcome: RUN_OUTCOMES[last.outcome.kind] ?? last.outcome.kind, reason: reason === null ? null : missedReasonWords(reason) },
    next,
  }
}

/**
 * The digest `plain` with what its Tickets are for. A text that came leaves room for fewer of them, so they are read a few at
 * a time, the weightiest first, until each one in the digest was asked for, one did not fit any more, or TICKET_READ_MS are
 * over. The rest go by their titles, as does a Ticket whose file cannot be read: why is not logged, for the reason may
 * name what is in it.
 */
async function withPurposes(plain: Digest, make: (purposes: Purposes) => Digest, read: (entry: SummaryEntry) => Promise<string | null>): Promise<string> {
  const purposes = new Map<string, string | null>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = false
  const wait = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      late = true
      resolve()
    }, TICKET_READ_MS)
  })
  let digest = plain
  while (!late) {
    const next = digest.told.filter((each) => each.ticket !== undefined && !purposes.has(each.id)).slice(0, TICKETS_AT_ONCE)
    if (next.length === 0) break
    await Promise.race([wait, Promise.all(next.map(async (each) => void purposes.set(each.id, await read(each).catch(() => null))))])
    digest = make(purposes)
    const out = next.filter((each) => purposes.get(each.id) != null && !digest.told.includes(each))
    if (out.length === 0) continue
    for (const each of out) purposes.set(each.id, null)
    digest = make(purposes)
    break
  }
  clearTimeout(timer)
  return digest.text
}

/** Starts the writer over `sources`; answers it and the function that stops it. */
export function installSummary(sources: SummarySources): { teller: SummaryTeller; stop: () => void } {
  const log = sources.log ?? ((message: string, error?: unknown) => (error === undefined ? console.warn(message) : console.warn(message, error)))
  const signal = (): void => teller.signal()
  const notes = new SessionNotes({ sessions: sources.sessions, projectOf: (cwd) => projectOfPath(sources.projects(), cwd), now: () => sources.now(), changed: signal })
  /** By the Project's folder, as the hub names it. */
  const models = new Map<string, Model>()
  const autopilot = new Map<string, AutopilotState>()
  let schedules: ScheduleNote[] | null = null

  const facts = (): SummaryFacts => {
    // A Project whose Masking settings cannot be read is not told of at all (masks.ts).
    const projects = sources.projects().filter((project) => projectReadable(sources.sessions, project.path))
    const now = sources.now()
    const answers = new Map<string, readonly TicketAnswerSent[]>()
    schedules ??= sources.schedules.list().map((schedule) => scheduleNote(schedule, sources.schedules.history(schedule.id), sources.schedules.nextOf(schedule)))
    return {
      now,
      projects,
      sessions: notes.list(),
      items: sources.items(),
      siteOf: (item) => sources.siteOf?.(item) ?? null,
      workflows: new Map(
        projects.flatMap(({ id, path }) => {
          const model = models.get(path)
          return model === undefined ? [] : [[id, { epics: [...model.epics.values()], tickets: [...model.tickets.values()] }] as const]
        }),
      ),
      autopilot,
      schedules,
      answeredAt: (projectId, ticket) => {
        let sent = answers.get(projectId)
        if (sent === undefined) answers.set(projectId, (sent = sources.ticketAnswers(projectId)))
        return answerSent(sent.find((each) => each.epic === ticket.epic && each.num === ticket.num), ticket, now)?.at ?? null
      },
    }
  }

  const teller: SummaryTeller = new SummaryTeller({
    now: () => sources.now(),
    on: () => sources.on(),
    entries: () => entriesOf(facts()),
    digest: (entries: readonly SummaryEntry[]) => {
      const paths = new Map(sources.projects().map((project) => [project.id, project.path]))
      const masks = new DigestMasks(sources.sessions, (id) => paths.get(id))
      const now = sources.now()
      const make = (purposes: Purposes): Digest => digestOf(entries, now, (owner) => masks.of(owner), DIGEST_MAX, purposes)
      const open = (answer: string): string => masks.open(answer)
      const plain = make(new Map())
      if (!plain.told.some((each) => each.ticket !== undefined)) return { text: plain.text, open }
      const read = async ({ ticket: of }: SummaryEntry): Promise<string | null> => {
        const path = of && paths.get(of.projectId)
        return path === undefined || of === undefined ? null : ticketPurpose(await sources.ticketText(path, of.ticket))
      }
      return withPurposes(plain, make, read).then((text) => ({ text, open }))
    },
    instructions: () => summaryInstructions(sources.language()),
    ask: sources.ask,
    gate: (byHand) => sources.gate(byHand),
    spent: ({ model, usage, costUsd }) => sources.ledger.noteCall({ kind: 'summary', source: null, wakeId: null, model, usage, costUsd }),
    kept: () => sources.store.kept(),
    keep: (text) => sources.store.keep(text),
    closed: withoutPlaceholders,
    newId: () => sources.newId(),
    changed: () => sources.changed(),
    log,
  })

  const takeState = (state: AutopilotState): void => {
    if ((autopilot.get(state.projectId)?.revision ?? -1) > state.revision) return
    autopilot.set(state.projectId, state)
    signal()
  }
  const again = (): void => {
    schedules = null
    signal()
  }
  const stops = [
    notes.start(),
    ...sources.changes.map((follow) => follow(signal)),
    followWorkflows(
      sources.hub,
      () => sources.projects(),
      { id: 'assistant-summary', fieldsOnly: true },
      {
        read: (root, read) => {
          models.set(root, readModel(models.get(root), read))
          signal()
        },
        forget: (root) => {
          models.delete(root)
          signal()
        },
      },
    ),
    sources.autopilot.follow(takeState),
    sources.schedules.follow(again),
    ...(sources.store.onReload === undefined ? [] : [sources.store.onReload(() => teller.reload())]),
  ]
  for (const project of sources.projects()) {
    sources.autopilot.state(project.id).then(
      (state) => (state === null ? undefined : takeState(state)),
      (error: unknown) => log('[assistant] the state of Autopilot could not be read for the Summary', error),
    )
  }
  const timer = setInterval(again, sources.lookMs ?? SUMMARY_LOOK_MS)
  timer.unref?.()
  return {
    teller,
    stop: () => {
      clearInterval(timer)
      for (const stop of stops) stop()
      teller.stop()
    },
  }
}
