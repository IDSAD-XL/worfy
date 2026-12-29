// The writer of the Assistant's Summary over stand-ins (worfy-polish ticket 370, src/main/assistant/summary/install.ts):
// Sessions whose events the test sends, with the app's own Masking (masked-sessions.ts), items, a workflow hub, Autopilot,
// Schedules, and a model that answers when the test says so. No request goes to a real model. The clock and the timers are
// vitest's fake ones.
import { join } from 'node:path'
import type { AgentEvent, OpenRequestEvent, SessionState } from '../src/shared/agent/events'
import type { TicketAnswerSent } from '../src/shared/asks/asks'
import type { AttentionItem } from '../src/shared/assistant/attention'
import type { UsageCallInput } from '../src/shared/assistant/budget'
import type { AutopilotState } from '../src/shared/ipc/autopilot'
import type { Schedule, ScheduledRun } from '../src/shared/schedules/schedule'
import { ticketKey, type Epic, type Ticket, type WorkflowDelta, type WorkflowModel } from '../src/shared/workflow/types'
import type { WakeVerdict } from '../src/main/assistant/budget/wake-gate'
import { installSummary } from '../src/main/assistant/summary/install'
import type { KeptSummary, SummaryTeller } from '../src/main/assistant/summary/teller'
import type { SummaryRequest, SummarySpend } from '../src/main/vendors/claude/assistant-summary'
import { maskedSessions, type MaskedStandIn } from './masked-sessions'

export const SHOP = { id: 'p-shop', name: 'shop-api', path: '/work/shop-api' }
export const MOBILE = { id: 'p-mobile', name: 'mobile-app', path: '/work/mobile-app' }

/** What the reason of a failed read of a Ticket says: no log and no request may have it. */
export const TICKET_READ_SECRET = 'words of the file'

/** One request the model got; it stays out until the test answers it. */
export interface Asked extends SummaryRequest {
  signal: AbortSignal
  /** The records of the digest. */
  records: Record<string, unknown>[]
  answer(text: string): Promise<void>
  fail(error?: Error): Promise<void>
}

export interface SummaryWorld {
  teller: SummaryTeller
  masked: MaskedStandIn
  asked: Asked[]
  calls: UsageCallInput[]
  logged: string[]
  kept: { value: KeptSummary | undefined }
  /** The Assistant moved here with this text: the file of the section was written over. */
  moved(text: KeptSummary | undefined): void
  items: AttentionItem[]
  schedules: Schedule[]
  runs: ScheduledRun[]
  answers: TicketAnswerSent[]
  /** The Ticket files by `<epic>/<num>`; one that is not here cannot be read. A promise is a slow disk. */
  ticketTexts: Map<string, string | Promise<string>>
  /** Each read of a Ticket file: the Project's folder, the Ticket, the branch its status came from. */
  ticketReads: string[]
  on: boolean
  verdict: WakeVerdict
  /** What the gate says to the button; the verdict of the rest when undefined. */
  handVerdict: WakeVerdict | undefined
  /** The next run of every Schedule. */
  next: number | null
  /** How many times the view was told to have changed. */
  told: number
  session(id: string, project?: { path: string }): void
  /** The requests of each Session that are open now, as the Session itself says (Session.openRequests). */
  open: Map<string, OpenRequestEvent[]>
  event(id: string, event: AgentEvent): void
  /** What waits changed. */
  changed(): void
  workflow(root: string, read: { epics?: Partial<Epic>[]; tickets?: Partial<Ticket>[] }): void
  autopilot(state: Partial<AutopilotState> & { projectId: string }): void
  scheduleChanged(): void
  stop(): void
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

export const SPEND: SummarySpend = { model: 'claude-haiku-5-5', usage: { inputTokens: 900, outputTokens: 60, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.0004 }

export function summaryWorld(root: string, kept?: KeptSummary): SummaryWorld {
  const masked = maskedSessions(join(root, 'masking'))
  const live = new Map<string, { sessionId: string; cwd: string; state: SessionState }>()
  const sinks = new Set<(id: string, event: AgentEvent) => void>()
  const listeners = new Set<() => void>()
  const states = new Set<(state: AutopilotState) => void>()
  const schedulesChanged = new Set<() => void>()
  const readers = new Map<string, (delta: WorkflowDelta) => void>()
  const model = (path: string): WorkflowModel => ({ root: path, epics: [], tickets: [], error: null, branchErrors: [] })
  let revision = 0
  let id = 0
  const w = { masked, asked: [], calls: [], logged: [], kept: { value: kept }, items: [], schedules: [], runs: [], answers: [], ticketTexts: new Map(), ticketReads: [], on: true, verdict: { ok: true }, handVerdict: undefined, open: new Map(), next: null, told: 0 } as unknown as SummaryWorld
  const { teller, stop } = installSummary({
    now: () => Date.now(),
    on: () => w.on,
    projects: () => [SHOP, MOBILE],
    sessions: {
      ...masked.sessions,
      find: (sessionId: string) => {
        const found = masked.sessions.find(sessionId)
        return found && Object.assign(found, { openRequests: () => w.open.get(sessionId) ?? [] })
      },
      observe: (sink: (id: string, event: AgentEvent) => void) => {
        sinks.add(sink)
        return () => sinks.delete(sink)
      },
      list: () => [...live.values()],
    } as unknown as Parameters<typeof installSummary>[0]['sessions'],
    items: () => w.items,
    changes: [
      (listener) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    ],
    hub: {
      open: (path: string, subscriber: { send(delta: WorkflowDelta): void }) => {
        readers.set(path, (delta) => subscriber.send(delta))
        return Promise.resolve(model(path))
      },
      close: (path: string) => {
        readers.delete(path)
        return Promise.resolve()
      },
    } as unknown as Parameters<typeof installSummary>[0]['hub'],
    autopilot: {
      follow: (listener) => {
        states.add(listener)
        return () => void states.delete(listener)
      },
      state: () => Promise.resolve(null),
    },
    schedules: {
      follow: (listener) => {
        schedulesChanged.add(listener)
        return () => void schedulesChanged.delete(listener)
      },
      list: () => w.schedules,
      nextOf: () => w.next,
      history: () => w.runs,
    },
    ticketAnswers: () => w.answers,
    ticketText: (path, ticket) => {
      const key = ticketKey(ticket)
      w.ticketReads.push(`${path} ${key} ${ticket.fromBranch ?? '-'}`)
      const text = w.ticketTexts.get(key)
      return text === undefined ? Promise.reject(new Error(`cannot read ${key}: ${TICKET_READ_SECRET}`)) : Promise.resolve(text)
    },
    ask: ({ instructions, digest }, signal, spent) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          spent({ ...SPEND, usage: { ...SPEND.usage, inputTokens: 0, outputTokens: 0 }, costUsd: 0 })
          reject(new Error('the request was stopped'))
        })
        w.asked.push({
          instructions,
          digest,
          signal,
          records: digest.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>),
          answer: (text) => {
            spent(SPEND)
            resolve(text)
            return settle()
          },
          fail: (error = new Error('overloaded')) => {
            spent(SPEND)
            reject(error)
            return settle()
          },
        })
      }),
    gate: (byHand) => (byHand ? (w.handVerdict ?? w.verdict) : w.verdict),
    ledger: { noteCall: (call) => void w.calls.push(call) },
    language: () => 'Russian',
    store: {
      kept: () => w.kept.value,
      keep: (text) => void (w.kept.value = text),
      onReload: (listener) => {
        w.moved = (text) => {
          w.kept.value = text
          listener()
        }
        return () => void (w.moved = () => undefined)
      },
    },
    changed: () => void (w.told += 1),
    newId: () => `text-${++id}`,
    log: (message, error) => void w.logged.push(error === undefined ? message : `${message} ${String(error)}`),
  })
  return Object.assign(w, {
    teller,
    session: (sessionId: string, project: { path: string } = SHOP) => {
      masked.add(sessionId, project.path)
      live.set(sessionId, { sessionId, cwd: project.path, state: 'idle' })
      w.event(sessionId, { type: 'init', cwd: project.path } as AgentEvent)
    },
    event: (sessionId: string, event: AgentEvent) => {
      for (const sink of sinks) sink(sessionId, event)
    },
    changed: () => {
      for (const listener of listeners) listener()
    },
    workflow: (path: string, { epics = [], tickets = [] }: { epics?: Partial<Epic>[]; tickets?: Partial<Ticket>[] }) => {
      readers.get(path)?.({ root: path, epics: epics as Epic[], tickets: tickets as Ticket[], removedEpics: [], removedTickets: [], error: null, branchErrors: [] })
    },
    autopilot: (state: Partial<AutopilotState> & { projectId: string }) => {
      for (const listener of states) listener({ epic: null, status: 'running', wave: 1, stopping: false, reason: null, revision: ++revision, ...state } as AutopilotState)
    },
    scheduleChanged: () => {
      for (const listener of schedulesChanged) listener()
    },
    stop,
  })
}

/** What the agent of a Session sends when it asks the person one question. */
export const asks = (requestId: string, question: string): AgentEvent => ({ type: 'question_request', requestId, toolUseId: null, questions: [{ question, header: 'Choice', multiSelect: false, options: [] }] }) as unknown as AgentEvent
export const answers = (requestId: string, question: string, answer: string): AgentEvent => ({ type: 'question_resolved', requestId, outcome: 'answered', answers: { [question]: answer } }) as AgentEvent
export const prompt = (text: string): AgentEvent => ({ type: 'prompt', text }) as AgentEvent
export const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm', parentToolUseId: null, synthetic: false }) as AgentEvent
/** The state alone: how a turn the agent begins by itself starts, with no message before it. */
export const turns = (state: SessionState): AgentEvent => ({ type: 'state', state, error: null })
export const ends = (): AgentEvent => ({ type: 'result', isError: false, interrupted: false, error: null }) as unknown as AgentEvent

export function waits(over: Partial<AttentionItem> & { id: string }): AttentionItem {
  const at = Date.now()
  return { source: 'pr-inbox', projectId: SHOP.id, subject: { kind: 'pr', id: 'o/r#7', label: 'o/r#7 Round prices' }, kind: 'needs-review', text: 'Needs my review: o/r#7 Round prices', startedAt: at, updatedAt: at, revision: 'r', state: 'new', duty: 'waits-for-user', events: 1, ...over }
}
