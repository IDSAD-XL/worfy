// What every client of the app hears of a live Session (audit-2026-12-21 ticket 11): the one sink of `agent.event` for
// the Sessions of `agent.start` (src/main/ipc/agent.ts), of Session Nodes (app-node-sessions.ts) and of the
// Orchestrators (app-orchestrators.ts), and the same way out for a side answer.
//
// A window of this Machine gets the event as the agent gave it. A Linked machine — a client without a window
// (isRemoteCall) — gets it masked by the Session's table and the Project's detectors, as it gets the history
// (HistoryMasker, src/main/agent/session/masking.ts): the output of a tool holds what the agent read itself, which
// Masking never saw. Nothing is masked while no Linked machine listens. When the masking of an event fails, the event
// does not go to a Linked machine, the log says so, and every window still gets it.
//
// A `delta` is a piece of a text still being written, and a value may be cut between two of them, so no piece is masked
// alone (LinkedBlocks): a Linked machine gets the text by whole lines, masked from the start of the block, the last line
// held back. The `text` or `thinking` event that ends the block carries all of it.
import type { AgentEvent, OpenRequestEvent } from '../../shared/agent/events'
import type { QuestionPick } from '../../shared/agent/questions'
import { agentEvent } from '../../shared/ipc/agent'
import type { EventName, IpcContract } from '../../shared/ipc/channels'
import { PlaceholderTable } from '../../shared/masking/placeholders'
import { emit, type EventTarget } from '../ipc/index'
import { isRemoteCall } from '../link/caller'
import { sharedRegistry } from './app-registry'
import type { EventSink, Session, SessionRegistry } from './session'
import { EVENT_SHAPE, historyMaskers, type HistoryMasker, type HistoryMasking, type HistoryShape, type SessionMasking } from './session/masking'

/** Sends one event to every client of the app; tests pass their own clients. */
export type Broadcast = (send: (target: EventTarget) => void) => void

/** What the live Sessions of a registry are masked with. */
export type MaskedSessions = Pick<SessionRegistry, 'get' | 'vendorOf' | 'masking'>

const record = (keep: readonly string[], nested: Readonly<Record<string, HistoryShape>> = {}): HistoryShape => ({ keep: new Set(keep), nested })
/** The shape of an event only a live Session sends: what EVENT_SHAPE keeps, and `keep` and `nested` of its own. */
const live = (keep: readonly string[], nested: Readonly<Record<string, HistoryShape>> = {}): HistoryShape => record([...EVENT_SHAPE.keep, ...keep], { ...EVENT_SHAPE.nested, ...nested })

const SETTINGS_SHAPE = record(['model', 'effort', 'permissionMode'])
const QUEUED_SHAPE = record(['id'])
/** The rows of a Session's MCP servers (mcpServerRowSchema). */
const MCP_ROWS_SHAPE = record(['status', 'source', 'integrationId'])
/** The shape of the answers of `agent.mcp` and of the actions on a server: the rows, and the Vendor's error. */
export const MCP_ANSWER_SHAPE = record([], { servers: MCP_ROWS_SHAPE })
/** The shape of a text, or of a record whose every field is one: a side answer, an error. */
export const TEXT_SHAPE = record([])
/** The shape of what `agent.controls` answers. */
export const CONTROLS_SHAPE = record([], { settings: SETTINGS_SHAPE, queue: record([], { items: QUEUED_SHAPE }) })

/**
 * What stays of the events only a live Session sends: the ids a Linked machine answers with, and worfy's own words,
 * which the event's schema would refuse as placeholders. Every other text of them is masked, as in EVENT_SHAPE.
 */
const LIVE_SHAPES: Partial<Record<AgentEvent['type'], HistoryShape>> = {
  queue: live([], { items: QUEUED_SHAPE }),
  settings: live([], { settings: SETTINGS_SHAPE }),
  context: live([], { usage: record([], { breakdown: record([], { parts: record(['part']) }) }) }),
  cache: live(['lifetime']),
  mcp: live([], { servers: MCP_ROWS_SHAPE }),
  permission_request: live([], { options: record(['id', 'kind']) }),
  permission_resolved: live(['decision']),
  question_resolved: live(['outcome']),
  refused_dialog: live(['dialog']),
  auto_approval: live(['mode', 'outcome', 'rule', 'answer']),
  init: live(['sdkSessionId']),
  renamed: live(['from']),
  limits: live([], { windows: record(['vendor', 'provider', 'id', 'state']), status: record(['state', 'windowId']) }),
  limit_reached: live(['windowId', 'reason']),
}

const shapeOf = (event: AgentEvent): HistoryShape => LIVE_SHAPES[event.type] ?? EVENT_SHAPE

/** Whether the Sessions of the registry have Masking at all: the app's do, a test's registry may have none. */
const masks = (sessions: MaskedSessions): sessions is MaskedSessions & { masking: SessionMasking } => sessions.masking !== null

/** What a text of a live Session is masked with for a Linked machine: its masker, and the values its table holds now. */
interface LinkedMasking {
  masker: HistoryMasker
  values: readonly string[]
}

/** The LinkedMasking of a live Session, by the settings and the table as they are now. */
function linkedMasking(sessions: MaskedSessions & { masking: SessionMasking }, session: Session): LinkedMasking {
  const vendor = sessions.vendorOf(session)
  if (vendor === undefined) throw new Error('the Vendor of the Session is not known')
  const own = session.inputMasking()
  // Until a Codex thread has its id, the Session's table waits in memory: it is read there, and nothing is saved.
  const waiting: HistoryMasking['store'] = { table: () => PlaceholderTable.restore({ values: own?.masker.values(null) ?? {}, foreign: [] }), saveTable: () => undefined }
  const id = own?.id ?? null
  const store = id === null ? waiting : sessions.masking.store
  const named = { vendor, id: id ?? '' }
  const masker = historyMaskers({ settings: sessions.masking.settings, store }, session.cwd)(named)
  return { masker, values: Object.values(store.table(named).snapshot().values) }
}

/** `value` of `session`, a record of `shape`, as a Linked machine gets it: masked, and the values found saved in the Session's table. */
export function maskedForLinked<T>(sessions: MaskedSessions, session: Session, value: T, shape: HistoryShape): T {
  if (!masks(sessions)) return value
  const { masker } = linkedMasking(sessions, session)
  const masked = masker.masked(value, shape)
  masker.save()
  return masked
}

/** The open requests of `session` as a Linked machine gets them. */
export const requestsForLinked = (sessions: MaskedSessions, session: Session): OpenRequestEvent[] =>
  session.openRequests().map((request) => maskedForLinked(sessions, session, request, shapeOf(request)))

/**
 * What the agent calls `name`, one of the `real` names as a Linked machine was shown them masked. A name it was not shown
 * stays, for the Session to refuse. Refused here when two names look alike masked (a word of the Project's list in
 * another case): nothing says which one the person meant.
 */
function fromLinked(sessions: MaskedSessions, session: Session, name: string, real: readonly string[]): string {
  const [found, ...others] = new Set(real.filter((each) => maskedForLinked(sessions, session, each, TEXT_SHAPE) === name))
  if (others.length > 0) throw new Error(`${name} names more than one thing of this Session once masked: choose it in worfy on the Machine of the Session`)
  return found ?? name
}

/**
 * The answers a Linked machine gave to the question request `requestId` with the labels the agent offered: it picked among
 * masked ones (requestsForLinked), and the Session takes only its own.
 */
export function picksFromLinked(sessions: MaskedSessions, session: Session, requestId: string, picks: readonly QuestionPick[]): QuestionPick[] {
  const request = session.openRequests().find((each) => each.requestId === requestId)
  if (request?.type !== 'question_request') return [...picks]
  return picks.map((pick, index) => {
    const labels = request.questions[index]?.options.map((option) => option.label) ?? []
    return { ...pick, selected: pick.selected.map((label) => fromLinked(sessions, session, label, labels)) }
  })
}

/** The names of the MCP servers a Linked machine asked an action for, as the Session has them: it was shown them masked (MCP_ANSWER_SHAPE). */
export async function serversFromLinked(sessions: MaskedSessions, session: Session, names: readonly string[]): Promise<string[]> {
  const real = ((await session.mcp()) ?? []).map((row) => row.name)
  return names.map((name) => fromLinked(sessions, session, name, real))
}

/**
 * Sends one event to every client: `payload` to a window, and what `linked` makes of it to a Linked machine, asked once
 * however many listen. Null: nothing goes to a Linked machine. A failure there is logged, and stops no other client.
 */
export function sendToClients<C extends IpcContract[EventName]>(clients: Broadcast, channel: C, payload: Parameters<typeof emit<C>>[2], linked: () => typeof payload | null): void {
  let made: { payload: typeof payload | null } | undefined
  clients((target) => {
    if (!isRemoteCall({ sender: target })) {
      emit(target, channel, payload)
      return
    }
    try {
      if (made === undefined) {
        // Set first: what failed once is not tried again for the next Linked machine.
        made = { payload: null }
        made = { payload: linked() }
      }
      if (made.payload !== null) emit(target, channel, made.payload)
    } catch (error) {
      console.warn(`[masking] an event of ${channel.name} was not sent to a Linked machine`, error)
    }
  })
}

type DeltaEvent = Extract<AgentEvent, { type: 'delta' }>

/** A text the agent is writing: all of it so far, how much of it was masked last, and what of that went out. */
interface Block {
  text: string
  read: number
  sent: string
}

/** Whether a value over several lines may have begun in `text`: its first line stands there. */
function longValueBegan(text: string, values: readonly string[]): boolean {
  return values.some((value) => {
    const lines = value.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    return lines.length > 1 && text.includes(lines[0]!)
  })
}

/**
 * The texts being written in the Sessions of one sink. They are gathered whether a Linked machine listens or not: one
 * that connects in the middle of a value must not get the rest of it as plain text.
 */
class LinkedBlocks {
  private readonly bySession = new Map<string, Map<string, Block>>()

  private key(parentToolUseId: string | null, kind: DeltaEvent['kind']): string {
    return JSON.stringify([parentToolUseId, kind])
  }

  /** Takes each event in its order, before it is sent. */
  take(sessionId: string, event: AgentEvent): void {
    if (event.type === 'delta') {
      let blocks = this.bySession.get(sessionId)
      if (blocks === undefined) this.bySession.set(sessionId, (blocks = new Map()))
      const key = this.key(event.parentToolUseId, event.kind)
      const block = blocks.get(key)
      if (block === undefined) blocks.set(key, { text: event.text, read: 0, sent: '' })
      else block.text += event.text
    } else if (event.type === 'thinking' || (event.type === 'text' && !event.synthetic)) {
      // The block is whole, and this event carries it. A text Claude Code wrote itself ends no block.
      this.bySession.get(sessionId)?.delete(this.key(event.parentToolUseId, event.type))
    } else if (event.type === 'result') {
      // The Session's own turn ended; a Subagent in the background writes on. A message is no such end: it may come while
      // the agent writes, and the rest of a value would go out alone.
      this.drop(sessionId, null)
    } else if (event.type === 'subagent' && event.phase === 'finished' && event.toolUseId !== null) {
      this.drop(sessionId, event.toolUseId)
    } else if (event.type === 'state' && (event.state === 'closed' || event.state === 'error')) {
      this.bySession.delete(sessionId)
    }
  }

  /** Lets go what the Session (null) or its Subagent was writing: no event will end it. */
  private drop(sessionId: string, parentToolUseId: string | null): void {
    for (const kind of ['text', 'thinking'] as const) this.bySession.get(sessionId)?.delete(this.key(parentToolUseId, kind))
  }

  /**
   * `event` with the masked text that may go out now; null while there is none. That is the block's whole lines but the
   * last one: a value of the Project's word list may go on over a line's end. Once a longer value may have begun, or a
   * later line changed how an earlier one is masked, the rest of the block waits for its `text` event.
   *
   * shortcut: each new line masks the block from its start, redo when a block of many thousand lines holds main up.
   */
  next(sessionId: string, event: DeltaEvent, masking: () => LinkedMasking): DeltaEvent | null {
    const block = this.bySession.get(sessionId)?.get(this.key(event.parentToolUseId, event.kind))
    if (block === undefined) return null
    const whole = block.text.slice(0, block.text.lastIndexOf('\n') + 1)
    if (whole.length === block.read) return null
    block.read = whole.length
    const { masker, values } = masking()
    if (longValueBegan(whole, values)) return null
    // Not saved: a key still being written would leave one value in the table for each of its lines.
    const masked = masker.text(whole)
    const settled = masked.slice(0, masked.lastIndexOf('\n', masked.length - 2) + 1)
    if (settled.length <= block.sent.length || !settled.startsWith(block.sent)) return null
    const text = settled.slice(block.sent.length)
    block.sent = settled
    return { ...event, text }
  }
}

/** A Session's events, each sent to every client `clients` reaches; to a Linked machine masked (see the top of the file). */
export function everyClientSink(clients: Broadcast, sessions: () => MaskedSessions = sharedRegistry): EventSink {
  const blocks = new LinkedBlocks()
  const linked = (sessionId: string, event: AgentEvent): AgentEvent | null => {
    const registry = sessions()
    const session = registry.get(sessionId)
    if (event.type !== 'delta') return maskedForLinked(registry, session, event, shapeOf(event))
    return masks(registry) ? blocks.next(sessionId, event, () => linkedMasking(registry, session)) : event
  }
  return (sessionId, event) => {
    blocks.take(sessionId, event)
    sendToClients(clients, agentEvent, { sessionId, event }, () => {
      const masked = linked(sessionId, event)
      return masked === null ? null : { sessionId, event: masked }
    })
  }
}
