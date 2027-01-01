// The sources of the hub of Asks (worfy-project-panel ticket 04; hub.ts) over the parts of the app (app.ts gives the
// app's own; a test gives stand-ins): what main already has, read for one Project at a build, and the events that tell
// the hub a Project's part changed. Nothing here polls, runs gh or git, or asks a model; each source is followed the
// way the attention core follows it (src/main/assistant/core/install.ts).
//
// - Sessions: the app's SessionRegistry — its open questions and permission requests (Session.openRequests), its state
//   `error` with the text of the `state` event that set it. Its question, permission, state and rename events tell.
//   A Session's title is the one its Node shows (worfy-mobile ticket 02), for a phone has no Layout and no history to
//   look it up in: the name the Node keeps, else, for a Session worfy runs, the title of its history (session-titles.ts),
//   read beside the build; a new title tells.
// - Tickets: the workflow model of every Project of the list, followed through the workflow hub as the notifications
//   of waits do (followWorkflows, src/main/workflow/waits-notify.ts), fields only. While they cannot be read
//   (`epic-status` failed or timed out) those of the last good read stay (worfy-polish ticket 428): an Ask that went and
//   came back would lose what the owner typed into it.
// - Acceptance: the Ready to check group of the app's Acceptance service, which follows the same models.
// - Pull requests: the Project's PR inbox as its reader last read it.
// - Autopilot: the newest Run of the Project, from its journal (read once, then kept by the lines worfy appends), so a
//   failure lives through a restart; the Run a restart cut off and the Tickets left over calls without a result, from
//   the app's Autopilot state. A journal line tells, and so does each state the Autopilot publishes
//   (src/main/autopilot/state-listeners.ts): a Run a restart cut off writes no line.
// - Schedules: the app's Schedule store and the newest line of each one's history, read once and kept until its
//   `changed` event, which tells: the store reads its files at each call.
//
// - Session Nodes (worfy-project-panel ticket 08): the app's NodeSessions — the closed view of a Node a restart cut off
//   that worfy did not continue (its `restart`, src/main/agent/continuity.ts), and which live Session is a Product
//   Session's; whether that Node is archived. A change of what the hub reads of a view (its state, kind, Session id or
//   `restart` — askNodeChanges; not the text a Session streams), and an archive, a restore or a new name in the layout, tell.
// - A Product Session's turn (ticket 08; Q51): folded from its events as they come — the owner's messages, its last
//   answer, the end of its turn, and the topic of its last successful `mind_map_*` call that names one (as its Mind map
//   pane picks it, worfy-polish ticket 173) — and its live background tasks at the build. Its events and changes of its
//   background tasks tell.
// - The round of questions any other Session waits with (worfy-live-blocks ticket 06; session-polls.ts): the titles of the
//   last round it asked, as long as its chat shows that as an open poll, until the person says something. What the person
//   has in its queue is read at the build. Its other events build nothing.
//
// One source that cannot be read hides nothing of the others (worfy-polish ticket 518): its own Asks are missing, or stay as
// they were where the source says so above, the log has the reason, and the next build reads it again. So it is with a journal
// that cannot be read and may be the newest Run's: the newest of the others is shown and not kept. As nothing may tell once the
// file can be read, one more build is asked for JOURNAL_AGAIN_MS later; after that one the next change of the Project brings it.
//
// A Session's request event in main carries no time, so an Ask's time is when the hub first saw the request (or the
// error of a Session already in `error`), kept while it stays open: a build for another reason gives the same list.
import { codexRequestWords, isMcpCallTitle } from '../../shared/agent/codex-request'
import { personsQueued, type AgentEvent, type OpenRequestEvent, type SessionState } from '../../shared/agent/events'
import { askSessionTitle, productWaits, type AskSourceRequest, type AskSourceRun, type AskSourceSchedule, type AskSourceSession, type AskSourceAutopilot } from '../../shared/asks/asks'
import type { SessionNodeView } from '../../shared/ipc/sessions'
import { MIND_MAP_TOOL_NAMES, mindMapToolUseName } from '../../shared/product/tools'
import { AUTOPILOT_STOP_REASONS, type AutopilotStopReason } from '../../shared/autopilot/cycle'
import type { JournalEvent } from '../../shared/autopilot/journal'
import type { AcceptanceState } from '../../shared/ipc/acceptance'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import type { AcceptanceRow } from '../../shared/ipc/acceptance'
import { projectOfRun } from '../../shared/schedules/schedule'
import { visible } from '../../shared/visible'
import type { SessionRegistry } from '../agent/session'
import { projectOfPath } from '../assistant/core/sources'
import type { PrInboxSource } from '../notify'
import type { ScheduleStore } from '../schedules/store'
import { followWorkflows, type WaitsHub } from '../workflow/waits-notify'
import type { WorkflowHub } from '../workflow/watch'
import type { AsksHubSources, AsksProject, ProjectAskSources } from './hub'
import { SessionPolls, type PollHistory } from './session-polls'
import { SessionTitles, titleAgainMs, type ReadSessionTitle, type SavedSession } from './session-titles'

/** The words of a Session in `error` whose `state` event the hub did not see (it was in error before the hub started). */
const SESSION_ERROR = 'The Session stopped with an error'

/** The Session events that may change its Asks. */
const SESSION_EVENTS: ReadonlySet<string> = new Set(['question_request', 'permission_request', 'question_resolved', 'permission_resolved', 'state', 'renamed', 'init'])

/** The events of a Product Session that may change whether it waits for the owner. */
const PRODUCT_EVENTS: ReadonlySet<string> = new Set(['prompt', 'text', 'tool_use', 'tool_result', 'result', 'subagent', 'background_tasks_changed'])

/** The calls that name the topic a Product Session works on, as Claude Code names the tools. */
const TOPIC_TOOLS: ReadonlySet<string> = new Set(MIND_MAP_TOOL_NAMES.map((name) => mindMapToolUseName(name)))

/** The topic of a Product Session that has named none yet. */
export const NO_TOPIC = 'No topic yet'

/** What the hub folded of a Product Session's events: all of ProductTurn but what is read at a build. */
interface ProductFold {
  topic: string | null
  lastMessage: string
  turnEndedAt: number | null
  ownerMessageAt: number | null
  /** The topic of each call that names one, until its result. */
  calls: ReadonlyMap<string, string>
}

const NO_FOLD: ProductFold = { topic: null, lastMessage: '', turnEndedAt: null, ownerMessageAt: null, calls: new Map() }

/** A Product Session's fold after one more of its events. */
function productAfter(fold: ProductFold, event: AgentEvent, now: number): ProductFold {
  const at = event.at ?? now
  switch (event.type) {
    case 'prompt':
      // The owner wrote: a turn begins.
      return { ...fold, ownerMessageAt: at, turnEndedAt: null }
    case 'text':
      return event.parentToolUseId === null && !event.synthetic && event.text.trim() !== '' ? { ...fold, lastMessage: event.text } : fold
    case 'tool_use': {
      const topic = typeof event.input === 'object' && event.input !== null ? (event.input as { topic?: unknown }).topic : undefined
      if (event.parentToolUseId !== null || !TOPIC_TOOLS.has(event.name) || typeof topic !== 'string' || topic === '') return fold
      return { ...fold, calls: new Map(fold.calls).set(event.id, topic) }
    }
    case 'tool_result': {
      const topic = fold.calls.get(event.toolUseId)
      if (topic === undefined) return fold
      const calls = new Map(fold.calls)
      calls.delete(event.toolUseId)
      return { ...fold, calls, topic: event.isError ? fold.topic : topic }
    }
    case 'result':
      return { ...fold, turnEndedAt: at, lastMessage: event.text !== null && event.text.trim() !== '' ? event.text : fold.lastMessage }
    default:
      return fold
  }
}

/** A Session Node's view as the hub reads it (src/main/agent/node-sessions.ts). */
export type AskNodeView = Pick<SessionNodeView, 'nodeId' | 'kind' | 'sessionId' | 'sdkSessionId' | 'state' | 'restart'>

/** What the hub reads of a published view: its Node's Project, and the fields of AskNodeView. */
export type AskViewChange = AskNodeView & Pick<SessionNodeView, 'projectId'>

/**
 * The filter of published Session Node views: NodeSessions publishes a view at every event of a Node's Session (its
 * `version` grows), but the hub reads only its state, kind, Session id and `restart`. `view` tells `listener` the Node's
 * Project only when one of those changed since the Node's last view; `forget` drops a Node that is gone, so a Node of
 * the same id later tells again.
 */
export function askNodeChanges(listener: (projectId: string) => void): { view: (view: AskViewChange) => void; forget: (nodeId: string) => void } {
  const last = new Map<string, string>()
  return {
    view: (view) => {
      const key = JSON.stringify([view.state, view.kind ?? null, view.sessionId, view.restart?.at ?? null, view.restart?.reason ?? null])
      if (last.get(view.nodeId) === key) return
      last.set(view.nodeId, key)
      listener(view.projectId)
    },
    forget: (nodeId) => void last.delete(nodeId),
  }
}

/** The app's Session Nodes, for the Sessions a restart cut off and the Product Sessions. */
export interface AskNodeParts {
  /** The views of the Project's Nodes whose Session runs, or ran (or was cut off) in this run of the app. */
  list(projectId: string): readonly AskNodeView[]
  /** Whether the Node is archived. */
  archived(projectId: string, nodeId: string): boolean
  /** The name of the Session's Node, or the Orchestrator's; null when neither is there. */
  name(projectId: string, sessionId: string): string | null
  /** What the Session's Node saves of it, for the title of its history; null before it saves an id. Absent: no title is looked for. */
  saved?(projectId: string, sessionId: string): SavedSession | null
  /** Calls the listener with the Project of each change of what the hub reads of a view (askNodeChanges) and of each archive, restore or new name; answers the unsubscribe. */
  onChange(listener: (projectId: string) => void): () => void
}

const STOP_REASONS: ReadonlySet<string> = new Set(AUTOPILOT_STOP_REASONS)

/** What an open request of a Session asks, in words: the question now, the command or action whole, or what Codex asks for besides (codexRequestWords). */
export function requestOf(event: OpenRequestEvent, now: number): AskSourceRequest {
  const at = event.at ?? now
  if (event.type === 'question_request') return { requestId: event.requestId, type: 'question', at, text: event.questions[0]?.question ?? '' }
  const input = event.input as { command?: unknown } | null
  const command = typeof input?.command === 'string' ? input.command : null
  const asked = { requestId: event.requestId, type: 'permission' as const, at }
  const said = codexRequestWords(event.toolName, event.input)
  const text = command ?? event.title ?? event.description ?? event.toolName
  if (said !== null) return { ...asked, text, words: said.words }
  if (command === null && isMcpCallTitle(event.title)) return { ...asked, text, words: (mask) => visible(mask(text)) }
  return command === null ? { ...asked, text } : { ...asked, text, tool: event.toolName }
}

/**
 * A Run after one more line of its journal: `run-stopped` stops it, `run-continued` (after a restart) takes the stop
 * back; any other line leaves it. A stop reason of a newer worfy is no failure this one knows: no stop.
 */
export function runAfter(run: AskSourceRun, line: JournalEvent): AskSourceRun {
  if (line.kind === 'run-continued') return { ...run, stop: null }
  if (line.kind !== 'run-stopped') return run
  const stop = STOP_REASONS.has(line.reason) ? { reason: line.reason as AutopilotStopReason, at: Date.parse(line.at), detail: line.message ?? null } : null
  return { ...run, stop }
}

/** The Run of a journal: its id, its first Epic and its stop; null for a journal without a line. */
export function runOf(events: readonly JournalEvent[]): AskSourceRun | null {
  const first = events.find((event) => event.kind === 'run-started') ?? events[0]
  if (first === undefined) return null
  return events.reduce(runAfter, { id: first.run, epic: first.epic, stop: null })
}

/** The parts of the Autopilot state an Ask is made from; a cut-off Run that goes on by itself asks nobody (worfy-polish ticket 287). */
export function autopilotParts(state: AutopilotState | null): Pick<AskSourceAutopilot, 'cutOff' | 'unknownSideEffects'> {
  if (state === null) return { cutOff: null, unknownSideEffects: [] }
  const cutOff = state.cutOff !== undefined && state.cutOff.goesOn !== true && state.run !== undefined && state.run !== null && state.epic !== null ? { runId: state.run, epic: state.epic, at: state.cutOff.at, after: state.cutOff.after } : null
  return { cutOff, unknownSideEffects: (state.unknownSideEffects ?? []).map(({ epic, ticket, actions }) => ({ epic, ticket, actions, at: null })) }
}

export interface AppAskParts {
  projects: () => readonly (AsksProject & { readonly localOnly?: true })[]
  dataDir: (projectId: string) => string
  onProjectsChange: (listener: () => void) => () => void
  sessions: Pick<SessionRegistry, 'list' | 'find' | 'observe'>
  workflow: WaitsHub & Pick<WorkflowHub, 'model'>
  prInbox: PrInboxSource
  /** The app's Acceptance service, loaded at the first need. */
  acceptance: () => Promise<{ subscribe(id: string, send: (state: AcceptanceState) => void): Promise<AcceptanceState>; unsubscribe(id: string): boolean }>
  /** The Autopilot state of a Project; null while the app has made no Autopilot. */
  autopilot: (projectId: string) => Promise<AutopilotState | null>
  /** Calls the listener with the Project of each change of the Autopilot state; answers the unsubscribe. */
  onAutopilotChange: (listener: (projectId: string) => void) => () => void
  /** `newest` calls `leftOut` when a journal that may be of a newer Run could not be read. */
  journal: { onLine(listener: (event: JournalEvent) => void): () => void; newest(projectId: string, leftOut: () => void): Promise<JournalEvent[] | null> }
  schedules: Pick<ScheduleStore, 'list' | 'stateOf' | 'history' | 'on' | 'off'>
  /** The app's Session Nodes; absent: no Session cut off by a restart and no Product Session is an Ask. */
  nodes?: AskNodeParts
  /** Where the history of a live Session is; null for one whose chat shows no polls (a Product Session). Absent: no round of questions is an Ask. */
  pollHistory?: (sessionId: string) => PollHistory | null
  /** The titles of the Sessions whose Nodes keep no name (session-titles.ts); absent: such a Session is named by its id. `againMs`: titleAgainMs by default. */
  titles?: { read: ReadSessionTitle; againMs?: (vendor: string) => number }
  now: () => number
  log?: (message: string, error: unknown) => void
}

const SUBSCRIBER_ID = 'asks'

/** How long after a journal could not be read one more build is asked for: a file held by another process is free by then. */
export const JOURNAL_AGAIN_MS = 5000

/** The hub's sources over the parts of the app (or a test's). */
export function askSources(parts: AppAskParts): AsksHubSources {
  const log = parts.log ?? ((message: string, error: unknown) => console.warn(message, error))
  /** The Project of a Session's cwd; cleared with the Project list, a cwd's own at each `init` of a Session in it. */
  const projectOfCwd = new Map<string, string | null>()
  /** The Project of each Session seen, for an event that comes when it has left the registry. */
  const projectOfSession = new Map<string, string | null>()
  /** The text and time of each Session's `error`. */
  const errors = new Map<string, { text: string; at: number }>()
  /** When each open request of a Session was first seen, by Session and request id. */
  const firstSeen = new Map<string, Map<string, number>>()
  /** The Tickets of each Project as last read well. */
  const tickets = new Map<string, ProjectAskSources['tickets']>()
  /** The Schedules of each Project as last read, until the store says a Schedule of it changed. */
  const schedules = new Map<string, AskSourceSchedule[]>()
  /** Every Schedule of the store as last read; null after any change. */
  let allSchedules: ReturnType<AppAskParts['schedules']['list']> | null = null
  /** The newest Run of each Project read so far; undefined until its journal is read. */
  const runs = new Map<string, AskSourceRun | null>()
  /** The one more build asked for a Project whose newest journal could not be read, until it can: its timer, also once it went off. */
  const journalAgain = new Map<string, ReturnType<typeof setTimeout>>()
  /** Tells the hub that a Project's part may have changed; null while nobody listens. */
  let tellHub: ((projectId: string) => void) | null = null
  /**
   * What was heard of each Product Session's turn while listening.
   * shortcut: a turn that ended before the hub listened (no window had asked for Asks since worfy started) gives no
   * Ask until its next turn ends, redo when Asks must cover that — fold the end of the turn from its transcript at the first read.
   */
  const turns = new Map<string, ProductFold>()
  let ready: AcceptanceRow[] = []
  /** The rounds of questions the other Sessions wait with. */
  const polls = new SessionPolls({
    history: (sessionId) => (isProduct(sessionId) ? null : (parts.pollHistory?.(sessionId) ?? null)),
    changed: (sessionId) => {
      const projectId = projectOfSession.get(sessionId) ?? projectOfLive(sessionId)
      if (projectId !== null) tellHub?.(projectId)
    },
    now: parts.now,
    log,
  })
  /** The titles of the Sessions with an Ask whose Nodes keep no name. */
  const titles = new SessionTitles({
    read: (projectId, session) => {
      const root = parts.projects().find((project) => project.id === projectId)?.path
      return parts.titles === undefined || root === undefined ? Promise.resolve(null) : parts.titles.read(root, session)
    },
    againMs: parts.titles?.againMs ?? titleAgainMs,
    changed: (projectId) => tellHub?.(projectId),
    log,
  })
  /** Whether the sources are listened to: only then does an event clear what a read keeps. */
  let listening = false
  /** What `read` answers; `otherwise` when that source cannot be read, which the log and `failed` hear: the other sources still give their Asks. */
  const orElse = async <T,>(what: string, read: () => T | Promise<T>, otherwise: T, failed?: () => void): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      log(`[asks] ${what} could not be read`, error)
      failed?.()
      return otherwise
    }
  }
  /** Drops what reads kept: nothing would tell when it goes stale. */
  const forget = (): void => {
    errors.clear()
    firstSeen.clear()
    tickets.clear()
    schedules.clear()
    allSchedules = null
    runs.clear()
    for (const timer of journalAgain.values()) clearTimeout(timer)
    journalAgain.clear()
    turns.clear()
    polls.clear()
    titles.clear()
  }

  /** The Product Session Node whose live Session is `sessionId`, in Project `projectId`; undefined for any other Session. */
  const productNode = (projectId: string, sessionId: string): AskNodeView | undefined => parts.nodes?.list(projectId).find((view) => view.kind === 'product' && view.sessionId === sessionId)

  const isProduct = (sessionId: string): boolean => {
    const projectId = projectOfSession.get(sessionId) ?? projectOfLive(sessionId)
    return projectId !== null && productNode(projectId, sessionId) !== undefined
  }

  /** Whether a Session's Node is archived; not, when the layout cannot be read: a Session is not hidden by a file. */
  const isArchived = (projectId: string, nodeId: string): boolean => {
    try {
      return parts.nodes?.archived(projectId, nodeId) ?? false
    } catch (error) {
      log(`[asks] the layout of ${projectId} could not be read`, error)
      return false
    }
  }

  /** The title a Session's Node shows, in its Ask: its own name, else the last title known of its history; by its id without either, or when the layout cannot be read. */
  const titleOf = (projectId: string, sessionId: string): string => {
    let name: string | null = null
    try {
      name = parts.nodes?.name(projectId, sessionId) ?? null
      // Not when nobody listens: a title found later would reach nobody.
      const saved = name === null && listening && parts.titles !== undefined ? (parts.nodes?.saved?.(projectId, sessionId) ?? null) : null
      if (saved !== null) name = titles.of(projectId, sessionId, saved)
    } catch (error) {
      log(`[asks] the layout of ${projectId} could not be read`, error)
    }
    return askSessionTitle(sessionId, name)
  }

  /**
   * A Product Session's turn now: what its events told, and its background tasks, Subagents apart, at this moment. Any
   * state but `idle` is a turn that goes on: the one with the report of a Subagent begins without a `prompt`, so the
   * events alone still tell of the turn before it (worfy-polish ticket 543).
   */
  const turnOf = (projectId: string, node: AskNodeView, state: SessionState): AskSourceSession['product'] => {
    const fold = turns.get(node.sessionId) ?? NO_FOLD
    const tasks = parts.sessions.find(node.sessionId)?.backgroundTasks() ?? []
    const subagents = tasks.filter((task) => task.taskType === 'local_agent').length
    return {
      topic: fold.topic ?? NO_TOPIC,
      lastMessage: fold.lastMessage,
      turnEndedAt: state === 'idle' ? fold.turnEndedAt : null,
      subagents,
      background: tasks.length - subagents,
      ownerMessageAt: fold.ownerMessageAt,
      archived: isArchived(projectId, node.nodeId),
    }
  }

  /**
   * The round of questions any other Session waits with: the open poll of its chat, whatever the Session does since. A
   * message of the person in its queue counts as said. Null without one, before the end of the turn that asked it, and
   * once its Node is archived.
   */
  const pollOf = (projectId: string, sessionId: string, state: SessionState): AskSourceSession['poll'] => {
    // Read again at the next event when nobody listens: nothing would tell of what is found. A Session that starts has no id
    // of its transcript yet.
    if (state !== 'starting' && listening) polls.see(sessionId, state === 'busy' || state === 'needs_permission')
    const round = polls.of(sessionId, personsQueued(parts.sessions.find(sessionId)?.queued() ?? null).map(({ text }) => text))
    if (round === null || round.turnEndedAt === null) return null
    // The Orchestrator has no Session Node, and is in no archive.
    const node = parts.nodes?.list(projectId).find((view) => view.sessionId === sessionId)
    return node !== undefined && isArchived(projectId, node.nodeId) ? null : { questions: round.questions, since: round.turnEndedAt }
  }

  /**
   * The Session Nodes of the Project a restart cut off and worfy did not continue: closed, with their `restart`. Not one
   * the archive took off the Canvas (worfy-polish ticket 332); one a person hid asks as any other.
   */
  const cutOffOf = (projectId: string, live: ReadonlySet<string>): AskSourceSession[] =>
    (parts.nodes?.list(projectId) ?? []).flatMap((view) =>
      view.state === 'closed' && view.restart !== undefined && !live.has(view.sessionId) && !isArchived(projectId, view.nodeId) ? [{ id: view.sessionId, title: titleOf(projectId, view.sessionId), requests: [], error: null, restart: view.restart, product: null, poll: null }] : [],
    )

  const projectOf = (cwd: string): string | null => {
    if (!projectOfCwd.has(cwd)) projectOfCwd.set(cwd, projectOfPath(parts.projects(), cwd))
    return projectOfCwd.get(cwd) ?? null
  }

  /** The Project of a Session the registry holds, by its cwd; null for one it does not. */
  const projectOfLive = (sessionId: string): string | null => {
    const info = parts.sessions.list().find((each) => each.sessionId === sessionId)
    return info === undefined ? null : projectOf(info.cwd)
  }

  const sessionsOf = (project: AsksProject): AskSourceSession[] => {
    const now = parts.now()
    const infos = parts.sessions.list().filter((info) => info.state !== 'closed' && projectOf(info.cwd) === project.id)
    const live = infos.map((info): AskSourceSession => {
      // A request event of main carries no `at` (only the renderer stamps one): its time is when it was first seen,
      // kept while it stays open, so a build for another reason gives the same Ask (and sends nothing).
      const seen = firstSeen.get(info.sessionId) ?? new Map<string, number>()
      const open = new Map<string, number>()
      const requests = (parts.sessions.find(info.sessionId)?.openRequests() ?? []).map((event) => {
        const at = event.at ?? seen.get(event.requestId) ?? now
        open.set(event.requestId, at)
        return requestOf({ ...event, at }, now)
      })
      if (open.size > 0) firstSeen.set(info.sessionId, open)
      else firstSeen.delete(info.sessionId)
      let error: AskSourceSession['error'] = null
      if (info.state === 'error') {
        // In `error` before the hub heard its `state` event: the error's time is when the hub first saw it.
        error = errors.get(info.sessionId) ?? { text: SESSION_ERROR, at: now }
        errors.set(info.sessionId, error)
      } else errors.delete(info.sessionId)
      const node = productNode(project.id, info.sessionId)
      const product = node === undefined ? null : turnOf(project.id, node, info.state)
      const poll = node === undefined ? pollOf(project.id, info.sessionId, info.state) : null
      // The name is looked up for a Session with an Ask only: most have none, and a build comes with each turn.
      const asks = requests.length > 0 || error !== null || poll !== null || (product !== null && productWaits(product))
      return { id: info.sessionId, title: asks ? titleOf(project.id, info.sessionId) : info.sessionId, requests, error, restart: null, product, poll }
    })
    const cutOff = cutOffOf(project.id, new Set(infos.map((info) => info.sessionId)))
    titles.keep(project.id, new Set([...live, ...cutOff].map(({ id }) => id)))
    return [...live, ...cutOff]
  }

  /** One more build of the Project, once until its journals can be read: a file that never can is no reason to poll. */
  const readJournalAgain = (projectId: string): void => {
    if (tellHub === null || journalAgain.has(projectId)) return
    const timer = setTimeout(() => tellHub?.(projectId), JOURNAL_AGAIN_MS)
    timer.unref?.()
    journalAgain.set(projectId, timer)
  }

  /** `unsure`: told when a newer run than the answered one may have ended. */
  const lastRun = async (projectId: string, unsure: () => void): Promise<AskSourceRun | null> => {
    if (!runs.has(projectId)) {
      const refused: true[] = []
      const events = await parts.journal.newest(projectId, () => refused.push(true))
      // A line heard while the file was read is newer than what the file said.
      if (!runs.has(projectId)) {
        const run = events === null ? null : runOf(events)
        if (refused.length > 0) {
          readJournalAgain(projectId)
          unsure()
          return run
        }
        runs.set(projectId, run)
      }
      clearTimeout(journalAgain.get(projectId))
      journalAgain.delete(projectId)
    }
    return runs.get(projectId) ?? null
  }

  /**
   * The Schedules of a Project. The store reads its files at each call, so they are read once and kept until its
   * `changed` event (every write of a Schedule or of its history emits one): a build for another reason reads no file.
   */
  const schedulesOf = (projectId: string): AskSourceSchedule[] => {
    const kept = schedules.get(projectId)
    if (kept !== undefined) return kept
    allSchedules ??= parts.schedules.list()
    const read = allSchedules
      .filter((schedule) => schedule.projectId === projectId)
      .map((schedule) => {
        let lastRun: AskSourceSchedule['lastRun'] = null
        try {
          const run = parts.schedules.history(schedule.id)[0] ?? null
          // How a run in another Project ended is not told here: a Linked machine may see this Project and not that one.
          lastRun = run === null || projectOfRun(schedule, run) === projectId ? run : { ...run, outcome: null }
        } catch (error) {
          log(`[asks] the history of ${schedule.id} could not be read`, error)
        }
        return { id: schedule.id, name: schedule.name, state: parts.schedules.stateOf(schedule), paused: schedule.paused, acceptedAt: schedule.consent?.acceptedAt ?? null, lastRun }
      })
    schedules.set(projectId, read)
    return read
  }

  const pullRequestsOf = (projectId: string): ProjectAskSources['pullRequests'] => {
    try {
      const snapshot = parts.prInbox.snapshot(projectId)
      return snapshot.enabled ? snapshot.groups : null
    } catch {
      // A Project removed between the list and this read.
      return null
    }
  }

  return {
    projects: () => parts.projects(),
    dataDir: parts.dataDir,
    log,
    read: async (project) => {
      const { id } = project
      let unread = false
      const failed = (): void => void (unread = true)
      const [model, run, state, planned] = await Promise.all([
        orElse(`the Tickets of ${id}`, () => parts.workflow.model(project.path), null),
        orElse(`the journal of ${id}`, () => lastRun(id, failed), null, failed),
        orElse(`the state of Autopilot of ${id}`, () => parts.autopilot(id), null, failed),
        orElse(`the Schedules of ${id}`, () => schedulesOf(id), [], failed),
      ])
      if (model !== null && model.error == null) tickets.set(project.id, model.tickets)
      const read = {
        sessions: sessionsOf(project),
        autopilot: { last: run, ...autopilotParts(state) },
        tickets: tickets.get(project.id) ?? [],
        pullRequests: pullRequestsOf(project.id),
        readyToCheck: ready.filter((row) => row.ticket.projectId === project.id),
        schedules: planned,
        // Those of the last good read stand for Tickets that cannot be read now; one whose branch could not be read has the status
        // of the checkout, so what its branch says it waits for is missing.
        unread: unread || !(tickets.get(project.id)?.every((ticket) => ticket.unreadBranch === undefined) ?? false),
      }
      // A read with no listener (the hub's list or markSent with no window): no event would clear what it kept.
      if (!listening) forget()
      return read
    },
    listen: (changed) => {
      let stopped = false
      listening = true
      const ofRoot = (root: string): string | null => parts.projects().find((project) => project.path === root)?.id ?? null
      const tell = (projectId: string | null): void => {
        if (!stopped && projectId !== null) changed(projectId)
      }
      tellHub = tell
      const onSession = (sessionId: string, event: Parameters<Parameters<AppAskParts['sessions']['observe']>[0]>[1]): void => {
        const asked = polls.hear(sessionId, event)
        if (PRODUCT_EVENTS.has(event.type)) {
          // Folded for a Product Session only: the text and calls of every other Session build nothing. Its Node's views,
          // published at each of these events too, tell only a change of its state (askNodeChanges).
          const projectId = projectOfSession.get(sessionId) ?? projectOfLive(sessionId)
          if (projectId === null) return
          if (productNode(projectId, sessionId) === undefined) {
            if (asked) tell(projectId)
            return
          }
          turns.set(sessionId, productAfter(turns.get(sessionId) ?? NO_FOLD, event, parts.now()))
          tell(projectId)
          return
        }
        if (!SESSION_EVENTS.has(event.type) && !asked) return
        if (event.type === 'state') {
          if (event.state === 'error') errors.set(sessionId, { text: event.error ?? SESSION_ERROR, at: event.at ?? parts.now() })
          else errors.delete(sessionId)
        }
        if (event.type === 'renamed') {
          const error = errors.get(event.from)
          if (error !== undefined) errors.set(sessionId, error)
          errors.delete(event.from)
          const seen = firstSeen.get(event.from)
          if (seen !== undefined) firstSeen.set(sessionId, seen)
          firstSeen.delete(event.from)
          projectOfSession.set(sessionId, projectOfSession.get(event.from) ?? null)
          projectOfSession.delete(event.from)
          const turn = turns.get(event.from)
          if (turn !== undefined) turns.set(sessionId, turn)
          turns.delete(event.from)
        }
        const info = parts.sessions.list().find((each) => each.sessionId === sessionId)
        // The folder may be another repository's since it was last looked up (projectOfFolder): its former Project loses the Ask.
        let former: string | null = null
        if (info !== undefined && event.type === 'init') {
          former = projectOfCwd.get(info.cwd) ?? null
          projectOfCwd.delete(info.cwd)
        }
        if (info !== undefined) projectOfSession.set(sessionId, projectOf(info.cwd))
        const projectId = projectOfSession.get(sessionId)
        if (event.type === 'state' && event.state === 'closed') {
          projectOfSession.delete(sessionId)
          errors.delete(sessionId)
          firstSeen.delete(sessionId)
          turns.delete(sessionId)
        }
        // A Session never seen in the registry: whichever Project it was of may have lost an Ask.
        if (projectId === undefined) {
          if (!stopped) changed(null)
        } else tell(projectId)
        if (former !== projectId) tell(former)
      }

      const onLine = (line: JournalEvent): void => {
        if (line.kind === 'run-started') runs.set(line.project, runOf([line]))
        else if (line.kind === 'run-stopped' || line.kind === 'run-continued') {
          const run = runs.get(line.project)
          // A line of a Run the hub does not hold: the journal is read again at the next build.
          if (run !== undefined && run !== null && run.id === line.run) runs.set(line.project, runAfter(run, line))
          else runs.delete(line.project)
        }
        // Any line may come with a change of the Autopilot state (a cut-off Run, a Ticket left over side effects).
        tell(line.project)
      }

      const onAcceptance = (state: AcceptanceState): void => {
        const next = state.groups.find((group) => group.group === 'ready')?.rows ?? []
        const before = new Map<string, string>()
        const after = new Map<string, string>()
        for (const [rows, into] of [
          [ready, before],
          [next, after],
        ] as const) {
          for (const row of rows) into.set(row.ticket.projectId, `${into.get(row.ticket.projectId) ?? ''}${JSON.stringify(row)}\n`)
        }
        ready = next
        for (const projectId of new Set([...before.keys(), ...after.keys()])) if (before.get(projectId) !== after.get(projectId)) tell(projectId)
      }
      let acceptance: Awaited<ReturnType<AppAskParts['acceptance']>> | null = null
      parts
        .acceptance()
        .then(async (service) => {
          if (stopped) return
          acceptance = service
          const now = await service.subscribe(SUBSCRIBER_ID, onAcceptance)
          if (!stopped) onAcceptance(now)
        })
        .catch((error: unknown) => log('[asks] the Acceptance service could not be followed', error))

      const onSchedules = (projectId: string): void => {
        schedules.delete(projectId)
        allSchedules = null
        tell(projectId)
      }
      parts.schedules.on('changed', onSchedules)

      const stops = [
        parts.sessions.observe(onSession),
        followWorkflows(parts.workflow, parts.projects, { id: SUBSCRIBER_ID, fieldsOnly: true }, { read: (root) => tell(ofRoot(root)), forget: () => undefined }, undefined, log),
        parts.prInbox.onChange((projectId) => tell(projectId)),
        parts.journal.onLine(onLine),
        // A Run cut off by a restart (or let go of) changes the state without a journal line.
        parts.onAutopilotChange((projectId) => tell(projectId)),
        // A Node a restart cut off, one that starts again, a Product Session's Node archived or restored.
        parts.nodes?.onChange((projectId) => tell(projectId)) ?? (() => undefined),
        parts.onProjectsChange(() => {
          projectOfCwd.clear()
          if (!stopped) changed(null)
        }),
      ]
      return () => {
        stopped = true
        listening = false
        tellHub = null
        for (const stop of stops) stop()
        parts.schedules.off('changed', onSchedules)
        acceptance?.unsubscribe(SUBSCRIBER_ID)
        ready = []
        // Nothing is heard while stopped: the next start reads the Schedules, the journal and the Sessions again.
        forget()
      }
    },
  }
}

