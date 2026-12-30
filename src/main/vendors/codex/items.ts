// Codex's notifications as worfy's events (worfy-multi-vendor ticket 20; spec of the epic, the neutral
// events and how Codex maps to them). A pure module: the Codex SessionHandle (session.ts) gives it every notification of
// its thread, in order, and sends on what comes out; those of the process's other threads (Subagents)
// only through follow(), which keeps their running tools for their approvals and gives only their steps,
// as calls under the Subagent's thread (worfy-agent-activity ticket 04), and their starts and ends (worfy-polish
// ticket 601, subagent-events.ts).
//
// - `item/agentMessage/delta` → `delta` (text); `item/reasoning/summaryTextDelta` → `delta` (thinking);
// - a completed `agentMessage` → `text`, and so a completed `exitedReviewMode` (the review of `/review`,
//   ticket 22): each is the turn's answer; a completed `reasoning` with a summary → `thinking`. Codex gives the review
//   again as an `agentMessage` right after (codex-messages/review.jsonl:31,33): the same text is shown once;
// - `/review` runs a turn inside its own: `turn/started` names the inner one, with the review's as its `rootTurnId`,
//   while the answer to `review/start`, the items and `turn/completed` name the review's (review.jsonl:1,9,35). worfy
//   knows the review by its own turn alone (turnOf);
// - `commandExecution`, `fileChange`, `mcpToolCall` and `collabAgentToolCall` (a call about the turn's
//   Subagents: spawn, wait, send…; worfy-retry ticket 08) → `tool_use` when they start and `tool_result`
//   when they complete (a tool that completes without having started gets both then). A `webSearch` and an `imageView`
//   are calls too, which only read (worfy-polish ticket 529). A call whose end Codex never sends, as of an MCP tool an
//   Interrupt cut off, ends with its turn: a `tool_result` that says so (`cutOff`, endCalls);
// - `turn/started` → `init` (the thread's id as the Vendor's session id); `turn/completed` → `result`,
//   an interrupted or failed turn with its text, and a status worfy does not know too: a turn/completed
//   is the end of its turn whatever it says, so the Session never stays busy after it (worfy-multi-vendor
//   ticket 47); `error` → a `result` with the error, after which the `turn/completed` of the same turn
//   gives nothing more; an `error` Codex retries by itself → `notice`;
// - a hook run (`hook/started`, `hook/completed`) → `hook`: a Stop hook while it runs, with outcome
//   `running` — under Codex the Harness's Stop hook runs the gate, which may take minutes after the answer
//   (harness/hooks/stop.mjs) — and a run that said something once it ends (not `completed`, or with
//   output), as a hook of Claude Code is shown; a silent end of a running Stop hook closes its row.
//   The `result`'s `terminalReason` is the error's `codexErrorInfo` key, with its HTTP status when Codex
//   gives one (`responseTooManyFailedAttempts:429`): turnFailureKind reads both (worfy-retry ticket 08);
// - `thread/tokenUsage/updated` → `context`; and, for a turn that started while worfy listened, the counts of
//   its latest model request as a UsageRecord of Vendor `codex`, given to the context's onUsage
//   (worfy-limits-ledger ticket 06) — also for a Subagent's thread, through follow(), with the model its
//   `subAgentActivity` item named. Right after `thread/resume` Codex tells the usage of an older turn again
//   (codex-messages/resume.jsonl:10), and a compaction tells one without counts (compact.jsonl:5): neither
//   is a new response, so neither gives a record;
// - a completed `contextCompaction` (Codex compacted the thread) → `notice` "Context compacted"
//   (worfy-continuity ticket 12);
// - `model/rerouted` → an `init` with the model the turn runs on, which its usage records name too (worfy-polish ticket 601);
//   it and `configWarning` → `notice` (worfy-polish ticket 529). A `warning` stays `unknown`: Codex 0.166.0
//   sends one about its own hook files at each start (codex-messages/turn.jsonl), which tells the person nothing;
// - a notification or an item of a kind worfy does not know → `unknown`, named by its method or
//   `item/<type>`. Those that only repeat what the events above already say give nothing.
//
// A text that came from Codex and goes into a `result` or a `notice` is bounded (boundedText): an
// error message of the app-server may carry a whole response body.
import type { AgentEvent, ContextUsage } from '../../../shared/agent/events'
import { codexConfigNotice, quotingNotice } from '../../../shared/agent/quoting-notices'
import type { UsageRecord } from '../../../shared/usage/response.mjs'
import type { ServerNotification } from './protocol/ts/ServerNotification'
import type { ErrorNotification } from './protocol/ts/v2/ErrorNotification'
import type { FileUpdateChange } from './protocol/ts/v2/FileUpdateChange'
import type { HookRunSummary } from './protocol/ts/v2/HookRunSummary'
import type { ItemStartedNotification } from './protocol/ts/v2/ItemStartedNotification'
import type { ModelReroutedNotification } from './protocol/ts/v2/ModelReroutedNotification'
import type { ThreadItem } from './protocol/ts/v2/ThreadItem'
import type { ThreadTokenUsage } from './protocol/ts/v2/ThreadTokenUsage'
import type { ThreadTokenUsageUpdatedNotification } from './protocol/ts/v2/ThreadTokenUsageUpdatedNotification'
import type { Turn } from './protocol/ts/v2/Turn'
import type { TurnError } from './protocol/ts/v2/TurnError'
import { LiveSubagents } from './subagent-events'

/** The Session view's line for a `contextCompaction` item: the Claude driver's line without the trigger and the tokens. */
export const CODEX_COMPACTED_TEXT = 'Context compacted'

/** How many characters of a Codex error a `result` or a `notice` keeps. */
export const ERROR_TEXT_LIMIT = 2_000

/** `text`, cut to `limit` characters with a note of how much was left out. */
export function boundedText(text: string, limit = ERROR_TEXT_LIMIT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)} … (${text.length - limit} more characters)`
}

/** What a turn's `init` says besides the thread: the model and preset it runs with. */
export interface CodexTurnContext {
  threadId(): string
  cwd(): string
  /** The version of Codex that runs the thread (`cliVersion`), when known. */
  version(): string | null
  model(): string
  /** The id of the permission preset the thread runs with. */
  preset(): string
  /** Gets the record of each model response of the thread and of its Subagents' threads, as it comes. */
  onUsage?(record: CodexUsageRecord): void
}

/** A model response of Codex: the counts of one request of a turn (worfy-limits-ledger ticket 06). */
export interface CodexUsageRecord extends UsageRecord {
  vendor: 'codex'
}

type Result = Extract<AgentEvent, { type: 'result' }>
type Usage = Result['usage']

const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }

/**
 * The items of a Subagent's thread that are its steps (the spike of worfy-agent-activity ticket 01). Not its
 * `collabAgentToolCall`: that is about its own Subagents, and the line of a step names what the Subagent does.
 */
const SUBAGENT_STEPS: ReadonlySet<ThreadItem['type']> = new Set(['commandExecution', 'fileChange', 'mcpToolCall'])

/** Notifications that only repeat what the events of other notifications say. */
const QUIET = new Set([
  'thread/started',
  // `systemError` included: the live 0.166.0 recording of a failed turn (codex-messages/turn-failed.jsonl)
  // sends it before the turn's `error` and `turn/completed`, and those end the turn with Codex's own words.
  'thread/status/changed',
  'item/commandExecution/outputDelta',
  'item/fileChange/outputDelta',
  'item/fileChange/patchUpdated',
  'item/reasoning/summaryPartAdded',
  'item/reasoning/textDelta',
  'item/mcpToolCall/progress',
  'serverRequest/resolved',
  'turn/diff/updated',
])

const textOf = (error: TurnError | null | undefined): string | null => {
  const message = typeof error?.message === 'string' && error.message.trim() !== '' ? error.message : null
  const details = typeof error?.additionalDetails === 'string' && error.additionalDetails.trim() !== '' ? error.additionalDetails : null
  if (message === null) return details
  return details === null ? message : `${message}\n${details}`
}

/**
 * The kind of a Codex error, as a `result` names its end: `usageLimitExceeded`, `httpConnectionFailed:503`, …
 * — the `codexErrorInfo` key, and `:<status>` when its fields carry an `httpStatusCode`.
 */
const errorKind = (error: TurnError | null | undefined): string | null => {
  const info = error?.codexErrorInfo
  if (typeof info === 'string') return info
  if (info === null || typeof info !== 'object') return null
  const key = Object.keys(info)[0]
  if (key === undefined) return null
  const fields = (info as Record<string, unknown>)[key]
  const status = fields !== null && typeof fields === 'object' ? (fields as { httpStatusCode?: unknown }).httpStatusCode : undefined
  return Number.isInteger(status) ? `${key}:${String(status)}` : key
}

/** The name Claude Code gives a hook event (`Stop`, `PreToolUse`) for Codex's (`stop`, `preToolUse`). */
const hookEventName = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * A hook run as worfy's `hook` event: named by its event and its run's id (which the end of a running row
 * matches), its output the entries Codex gave — those of the model's context on stdout, the rest on stderr.
 * Codex gives no exit code.
 */
function hookEvent(run: HookRunSummary, outcome: string): Extract<AgentEvent, { type: 'hook' }> {
  const entries = run.entries ?? []
  const lines = (context: boolean): string =>
    entries
      .filter((entry) => (entry.kind === 'context' || entry.kind === 'feedback') === context && entry.text.trim() !== '')
      .map((entry) => boundedText(entry.text))
      .join('\n')
  return { type: 'hook', hookEvent: hookEventName(String(run.eventName)), hookName: run.id, exitCode: null, outcome, stdout: lines(true), stderr: lines(false) }
}

/** How full the context window is after the turn's latest request; null when Codex did not give the window. */
export function contextUsageOf(usage: ThreadTokenUsage): ContextUsage | null {
  const window = usage.modelContextWindow
  if (typeof window !== 'number' || window <= 0) return null
  const totalTokens = usage.last.totalTokens
  // Codex tells no autocompact threshold over the protocol; a compaction comes as a contextCompaction item.
  return { percentage: Math.round((totalTokens / window) * 100), totalTokens, windowTokens: window, autoCompactThreshold: null, autoCompactEnabled: false }
}

/** The text of an MCP tool's result: its text parts, else the whole content as JSON. */
function mcpContent(item: Extract<ThreadItem, { type: 'mcpToolCall' }>): string {
  if (item.error !== null && item.error !== undefined) return item.error.message
  const content = item.result?.content ?? []
  const texts = content.flatMap((part) => {
    const record = part as { type?: unknown; text?: unknown } | null
    return record !== null && typeof record === 'object' && record.type === 'text' && typeof record.text === 'string' ? [record.text] : []
  })
  return texts.length === content.length ? texts.join('\n') : JSON.stringify(content)
}

/** What a web search did, a line each: what it searched for, or the page it opened. Codex tells it only at its end. */
function webSearchLines({ query, action }: Extract<ThreadItem, { type: 'webSearch' }>): string {
  const said = (value: string | null | undefined): string[] => (typeof value === 'string' && value !== '' ? [value] : [])
  const asked = said(query)
  if (action?.type === 'openPage') return (said(action.url).length > 0 ? said(action.url) : asked).join('\n')
  if (action?.type === 'findInPage') return [...said(action.pattern), ...said(action.url)].join('\n')
  if (action?.type !== 'search') return asked.join('\n')
  return [...new Set([...(action.queries ?? []).flatMap(said), ...said(action.query), ...asked])].join('\n')
}

/**
 * The skills whose instructions a command reads: Codex has no item and no notification of a skill the model takes, it reads
 * the skill's SKILL.md with a command, and says so in `commandActions`. The text of the command alone tells nothing: it may
 * only name the path (worfy-live-blocks ticket 07).
 */
function skillsRead({ commandActions }: Extract<ThreadItem, { type: 'commandExecution' }>): { skills?: string[] } {
  const skills = (commandActions ?? []).flatMap((action) => (action.type === 'read' ? (/[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/.exec(action.path)?.[1] ?? []) : []))
  return skills.length === 0 ? {} : { skills }
}

/** The `tool_use` of a tool item: its name and what it was given. */
export function toolUse(item: ThreadItem): Extract<AgentEvent, { type: 'tool_use' }> | null {
  switch (item.type) {
    case 'commandExecution':
      return { type: 'tool_use', id: item.id, name: 'commandExecution', input: { command: item.command, cwd: item.cwd }, parentToolUseId: null, ...skillsRead(item) }
    case 'fileChange':
      return { type: 'tool_use', id: item.id, name: 'fileChange', input: { changes: item.changes }, parentToolUseId: null }
    case 'mcpToolCall':
      return { type: 'tool_use', id: item.id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments, parentToolUseId: null }
    case 'collabAgentToolCall':
      // Not `Agent`: that name is Claude Code's, and the Subagent tree and the Flight Recorder read it as
      // Claude's. Any name outside continue-plan.ts LOCAL_TOOLS is an external action there.
      return { type: 'tool_use', id: item.id, name: 'collabAgentToolCall', input: { tool: item.tool, receiverThreadIds: item.receiverThreadIds, prompt: item.prompt }, parentToolUseId: null }
    case 'webSearch':
      return { type: 'tool_use', id: item.id, name: 'webSearch', input: { query: item.query }, parentToolUseId: null }
    case 'imageView':
      return { type: 'tool_use', id: item.id, name: 'imageView', input: { path: item.path }, parentToolUseId: null }
    default:
      return null
  }
}

/**
 * A path as it came, on one line: a line break in it is spelled `\u{A}`. The other hidden characters stay, and the window
 * spells them out (fold.ts): Masking must read the path before, and knows no word of Own words behind a `\u000A`, whose
 * last character is a letter to it (worfy-polish ticket 511).
 */
const onOneLine = (path: string): string => path.replace(/[\r\n]/gu, (character) => (character === '\n' ? '\\u{A}' : '\\u{D}'))

/** A change of a file as one line; an update that renames the file names both places. */
function changeLine({ path, kind }: FileUpdateChange): string {
  const movePath = kind.type === 'update' ? kind.move_path : null
  return `${kind.type} ${onOneLine(path)}${typeof movePath === 'string' ? ` → ${onOneLine(movePath)}` : ''}`
}

/** The `tool_result` of a completed tool item: its output, and whether it failed or was declined. */
export function toolResult(item: ThreadItem): Extract<AgentEvent, { type: 'tool_result' }> | null {
  switch (item.type) {
    case 'commandExecution':
      return {
        type: 'tool_result',
        toolUseId: item.id,
        content: item.aggregatedOutput ?? '',
        isError: item.status !== 'completed' || (typeof item.exitCode === 'number' && item.exitCode !== 0),
        parentToolUseId: null,
      }
    case 'fileChange':
      return {
        type: 'tool_result',
        toolUseId: item.id,
        content: (item.changes ?? []).map(changeLine).join('\n'),
        isError: item.status !== 'completed',
        parentToolUseId: null,
      }
    case 'mcpToolCall':
      return {
        type: 'tool_result',
        toolUseId: item.id,
        content: mcpContent(item),
        isError: item.status !== 'completed' || (item.error !== null && item.error !== undefined),
        parentToolUseId: null,
      }
    case 'collabAgentToolCall':
      return {
        type: 'tool_result',
        toolUseId: item.id,
        content: Object.entries(item.agentsStates ?? {})
          .map(([agent, state]) => `${agent}: ${state?.status ?? 'unknown'}${state?.message ? ` — ${state.message}` : ''}`)
          .join('\n'),
        isError: item.status !== 'completed',
        parentToolUseId: null,
      }
    case 'webSearch':
      return { type: 'tool_result', toolUseId: item.id, content: webSearchLines(item), isError: false, parentToolUseId: null }
    case 'imageView':
      return { type: 'tool_result', toolUseId: item.id, content: '', isError: false, parentToolUseId: null }
    default:
      return null
  }
}

/** What the chat shows in place of the output of a call that was cut off. */
export const CUT_OFF_TEXT = 'Cut off before it had a result: it may or may not have run.'

/** The end of a call of a turn that is over (`cutOff`), with the output Codex has of it: the chat does not show it as running for ever. */
export function cutOffResult(item: ThreadItem): Extract<AgentEvent, { type: 'tool_result' }>[] {
  const result = toolResult(item)
  return result === null ? [] : [{ ...result, content: result.content === '' ? CUT_OFF_TEXT : `${result.content.trimEnd()}\n${CUT_OFF_TEXT}`, isError: true, cutOff: true }]
}

/** The events of the notifications of one thread, in order; keeps what a later notification needs. */
export class CodexItems {
  /** Items that started and have not completed, by id: an approval names its item only by id. */
  private readonly started = new Map<string, { item: ThreadItem; threadId: string; turnId: string }>()
  /** The calls endCalls gave an end, until Codex sends its own, which then gives no second one. */
  private readonly cutOff = new Set<string>()
  /** The model Codex last said it runs a turn on in place of the one asked for: said once (rerouted). */
  private reroutedTo: string | null = null
  /** The model each turn Codex moved to another one runs on, by the turn: of the thread and of its Subagents'. */
  private readonly turnModels = new Map<string, string>()
  /** The Subagents of the thread: their starts and ends. */
  readonly subagents = new LiveSubagents()
  /** The text of the last agent message of each running turn: its `result` carries it. */
  private readonly answers = new Map<string, string>()
  /** The usage of the last request of each running turn. */
  private readonly usages = new Map<string, Usage>()
  /** Turns whose `result` was already given (by an `error`): their `turn/completed` gives none. */
  private readonly ended = new Set<string>()
  /** The turn of the `/review` that runs, until its `result`; null between reviews (reviewStarted). */
  private review: string | null = null
  /** The turns of the reviews so far: the inner turn of one that is over may still start late. */
  private readonly reviews = new Set<string>()
  /** The turn that started last with a root other than itself: it may be the inner one of a review not known yet. */
  private lastRooted: { id: string; root: string } | null = null
  /** The text of that review once Codex gave it: the agent message that repeats it is not shown again. */
  private reviewText: string | null = null
  /** The turns Codex ran inside a review, each with the review's own turn. */
  private readonly innerTurns = new Map<string, string>()
  /** The turn the last `result` ended. */
  private endedLast: string | null = null
  /** The turn `turn/started` named last, until its `result`: inside a review the inner one. */
  private runningTurn: string | null = null
  /** The hook runs shown as running (Stop), by their id: their end closes the row. */
  private readonly runningHooks = new Set<string>()
  /** The turns of this thread and its Subagents' that started while worfy listened: only their usage is a new response. */
  private readonly startedTurns = new Set<string>()
  /** The model of each Subagent's thread: resolved (`subAgentActivity`), else asked for by its spawn. */
  private readonly subagentModels = new Map<string, { model: string; resolved: boolean }>()

  constructor(private readonly context: CodexTurnContext) {}

  /** The turn the latest `result` ended, whichever notification gave it; null before any. */
  get lastEnded(): string | null {
    return this.endedLast
  }

  /** The turn a request names for the turn `id` of a notification: the review's for the turn Codex runs inside a review, else `id`. */
  turnOf(id: string): string {
    return this.innerTurns.get(id) ?? id
  }

  /**
   * The turn `id` is a review: the answer to `review/start` names it, and so does its `enteredReviewMode` item, whichever
   * comes first. A turn inside it that started before either is its inner turn too.
   */
  reviewStarted(id: string): void {
    this.reviews.add(id)
    if (this.lastRooted?.root === id) this.innerTurns.set(this.lastRooted.id, id)
    if (id === this.review || id === this.endedLast) return
    this.review = id
    this.reviewText = null
  }

  /**
   * Whether `turn`, which starts, was to run inside a review that is over: an Interrupt right after `/review` completes the
   * review before its inner turn starts, and nothing completes that one. It is kept as the review's.
   */
  lateInner({ id, rootTurnId }: Turn): boolean {
    if (typeof rootTurnId !== 'string' || rootTurnId === id || rootTurnId === this.review || !this.reviews.has(rootTurnId)) return false
    this.innerTurns.set(id, rootTurnId)
    return true
  }

  /** The item `id` while it runs. */
  item(id: string): ThreadItem | undefined {
    return this.started.get(id)?.item
  }

  /** The calls of MCP tools that run in the thread: the approval of one does not name its item (approvals.ts, mcpToolAsk). */
  mcpCalls(threadId: string): Extract<ThreadItem, { type: 'mcpToolCall' }>[] {
    return [...this.started.values()].flatMap(({ item, threadId: of }) => (item.type === 'mcpToolCall' && of === threadId ? [item] : []))
  }

  /**
   * A turn that ended, or a thread that closed, takes its calls along: Codex completes no item of an MCP call an Interrupt
   * cut off, and the same call later would find two (mcpToolAsk). Each gets its end here, as the history gives it
   * (history.ts), so the chat does not show it as running for ever (worfy-polish ticket 529). After a turn that completed
   * only the MCP calls end: a command it left in the background may still run and complete.
   */
  private endCalls(notification: ServerNotification): ThreadItem[] {
    let turn: string | null = null
    let all = true
    if (notification.method === 'turn/completed') {
      turn = notification.params.turn.id
      all = notification.params.turn.status === 'interrupted' || notification.params.turn.status === 'failed'
    } else if (notification.method === 'error' && !notification.params.willRetry) turn = notification.params.turnId
    else if (notification.method !== 'thread/closed') return []
    const { threadId } = notification.params
    const cut: ThreadItem[] = []
    for (const [id, each] of this.started) {
      if (each.threadId !== threadId || (turn !== null && this.turnOf(each.turnId) !== this.turnOf(turn))) continue
      if (!all && each.item.type !== 'mcpToolCall') continue
      this.started.delete(id)
      this.cutOff.add(id)
      cut.push(each.item)
    }
    return cut
  }

  /**
   * Whether the thread `threadId` waits for its Subagents: a `wait` of its own runs. Codex names no thread it waits for.
   * One an Interrupt cut off is over with its turn (endCalls).
   */
  waits(threadId: string): boolean {
    return [...this.started.values()].some(({ item }) => item.type === 'collabAgentToolCall' && item.tool === 'wait' && item.senderThreadId === threadId)
  }

  /**
   * A notification of another thread of the same process (a Subagent's): keeps its tool items while they
   * run, as take() does — that thread's approvals name their item only by id — and gives onUsage the
   * records of that Subagent's model responses. Its steps are its only events (worfy-agent-activity ticket
   * 04, by the spike of ticket 01): a command, a file change or an MCP call is a `tool_use` when it starts
   * and a `tool_result` when it completes, with the thread's id as `parentToolUseId` — the id its Subagent
   * Node knows it by (subagents.ts, `agentId`), as a Claude Code Subagent's steps carry its Agent call's id.
   * Its turns start and end the Subagent (LiveSubagents); its text gives nothing.
   */
  follow(notification: ServerNotification): AgentEvent[] {
    const { threadId } = notification.params as { threadId: string }
    return [...this.steps(notification), ...this.subagents.own(threadId, notification)]
  }

  private steps(notification: ServerNotification): AgentEvent[] {
    const cut = this.endCalls(notification)
    if (cut.length > 0) {
      const { threadId } = notification.params as { threadId: string }
      return cut.filter((item) => SUBAGENT_STEPS.has(item.type)).flatMap(cutOffResult).map((result) => ({ ...result, parentToolUseId: threadId }))
    }
    if (notification.method === 'turn/started') this.startedTurns.add(notification.params.turn.id)
    if (notification.method === 'model/rerouted') this.turnModels.set(notification.params.turnId, notification.params.toModel)
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
    if (notification.method === 'thread/tokenUsage/updated') {
      const thread = notification.params.threadId
      this.usage(notification.params, thread, this.subagentModels.get(thread)?.model ?? this.context.model())
    }
    if (notification.method === 'item/started') {
      const { item, threadId, turnId } = notification.params
      const use = toolUse(item)
      if (use === null) return []
      this.started.set(item.id, { item, threadId, turnId })
      return SUBAGENT_STEPS.has(item.type) ? [{ ...use, parentToolUseId: threadId }] : []
    }
    if (notification.method !== 'item/completed') return []
    const { item, threadId } = notification.params
    if (this.cutOff.delete(item.id)) return []
    const wasStarted = this.started.delete(item.id)
    const result = SUBAGENT_STEPS.has(item.type) ? toolResult(item) : null
    if (result === null) return []
    const use = wasStarted ? null : toolUse(item)
    return [...(use === null ? [] : [{ ...use, parentToolUseId: threadId }]), { ...result, parentToolUseId: threadId }]
  }

  take(notification: ServerNotification): AgentEvent[] {
    // Before the `result` of the turn they are of.
    const events = [...this.endCalls(notification).flatMap(cutOffResult), ...this.taken(notification)]
    if (notification.method === 'turn/started') this.subagents.turnStarted()
    return events.flatMap((event) => (event.type === 'result' ? [...this.subagents.turnEnded(event.interrupted), event] : [event]))
  }

  private taken(notification: ServerNotification): AgentEvent[] {
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
    switch (notification.method) {
      case 'turn/started': {
        const { id, rootTurnId } = notification.params.turn
        this.startedTurns.add(id)
        this.runningTurn = id
        if (typeof rootTurnId === 'string' && rootTurnId !== id) {
          this.lastRooted = { id, root: rootTurnId }
          if (rootTurnId === this.review) this.innerTurns.set(id, rootTurnId)
        }
        return [this.init(id)]
      }
      case 'turn/completed':
        return this.completed(notification.params.turn)
      case 'error':
        return this.error(notification.params)
      case 'model/rerouted':
        return this.rerouted(notification.params)
      case 'configWarning':
        return [quotingNotice(boundedText(codexConfigNotice(notification.params)))]
      case 'hook/started':
        return this.hookStarted(notification.params.run)
      case 'hook/completed':
        return this.hookCompleted(notification.params.run)
      case 'item/agentMessage/delta':
        return [{ type: 'delta', kind: 'text', text: notification.params.delta, parentToolUseId: null }]
      case 'item/reasoning/summaryTextDelta':
        return [{ type: 'delta', kind: 'thinking', text: notification.params.delta, parentToolUseId: null }]
      case 'item/started':
        return this.itemStarted(notification.params)
      case 'item/completed':
        return this.itemCompleted(notification.params.item, notification.params.turnId)
      case 'thread/tokenUsage/updated': {
        const { last } = notification.params.tokenUsage
        this.usages.set(notification.params.turnId, {
          inputTokens: last.inputTokens,
          outputTokens: last.outputTokens,
          cacheCreationInputTokens: last.cacheWriteInputTokens ?? 0,
          cacheReadInputTokens: last.cachedInputTokens,
        })
        this.usage(notification.params, null, this.context.model())
        return [{ type: 'context', usage: contextUsageOf(notification.params.tokenUsage) }]
      }
      default:
        return QUIET.has(notification.method) ? [] : [{ type: 'unknown', sdkType: notification.method }]
    }
  }

  /**
   * Gives onUsage the record of the latest request of a started turn: of the Subagent `subagent`, null for the
   * thread itself. Codex's `inputTokens` holds the whole prompt — `totalTokens` is `inputTokens` plus
   * `outputTokens` in every live recording — so `input` is what neither the cache read nor the cache write
   * holds. The id is the thread's with its running total, which every response raises: the same response
   * told twice keeps one id, and mergeById counts it once. A usage without counts (a compaction) is no
   * request of the model and gives none.
   */
  private usage(params: ThreadTokenUsageUpdatedNotification, subagent: string | null, model: string): void {
    if (this.context.onUsage === undefined || !this.startedTurns.has(params.turnId)) return
    const { last, total } = params.tokenUsage
    const write = last.cacheWriteInputTokens ?? 0
    if (last.inputTokens + last.cachedInputTokens + write + last.outputTokens === 0) return
    this.context.onUsage({
      vendor: 'codex',
      session: this.context.threadId(),
      subagent,
      id: `${params.threadId}:${String(total.totalTokens)}`,
      ts: Date.now(),
      model: this.turnModels.get(this.turnOf(params.turnId)) ?? model,
      fast: false,
      input: Math.max(0, last.inputTokens - last.cachedInputTokens - write),
      output: last.outputTokens,
      cacheRead: last.cachedInputTokens,
      write5m: write,
      write1h: 0,
      compacted: false,
      limitsRefused: false,
    })
  }

  /**
   * Keeps the model a Subagent runs: the one a `subAgentActivity` resolved (subagent.jsonl:48), else the one
   * its spawn asked for until then. A Subagent's own notifications never name it; with neither known, its
   * usage takes the parent's model.
   */
  private rememberModel(item: ThreadItem): void {
    if (item.type === 'subAgentActivity' && typeof item.model === 'string' && item.model !== '') {
      this.subagentModels.set(item.agentThreadId, { model: item.model, resolved: true })
      return
    }
    if (item.type !== 'collabAgentToolCall' || item.tool !== 'spawnAgent' || typeof item.model !== 'string' || item.model === '') return
    for (const thread of item.receiverThreadIds) if (this.subagentModels.get(thread)?.resolved !== true) this.subagentModels.set(thread, { model: item.model, resolved: false })
  }

  private init(turnId: string): AgentEvent {
    const { context } = this
    return {
      type: 'init',
      sdkSessionId: context.threadId(),
      model: this.turnModels.get(this.turnOf(turnId)) ?? context.model(),
      permissionMode: context.preset(),
      apiKeySource: 'none',
      cwd: context.cwd(),
      claudeCodeVersion: context.version(),
      slashCommands: [],
    }
  }

  /** A tool's start is its `tool_use`; any other item says what it is when it completes. */
  private itemStarted({ item, threadId, turnId }: ItemStartedNotification): AgentEvent[] {
    if (item.type === 'enteredReviewMode') this.reviewStarted(turnId)
    if (item.type === 'subAgentActivity') return this.subagents.item(item)
    const use = toolUse(item)
    if (use === null) return []
    this.started.set(item.id, { item, threadId, turnId })
    return [use]
  }

  private itemCompleted(item: ThreadItem, turnId: string): AgentEvent[] {
    if (this.cutOff.delete(item.id)) return []
    const wasStarted = this.started.delete(item.id)
    switch (item.type) {
      case 'agentMessage':
        this.answers.set(turnId, item.text)
        if (turnId === this.review && item.text === this.reviewText) return []
        return [{ type: 'text', text: item.text, messageId: item.id, parentToolUseId: null, synthetic: false }]
      case 'exitedReviewMode':
        // The review of `/review` (review/start): Codex gives its findings in this item, not in an agent message.
        this.answers.set(turnId, item.review)
        if (turnId === this.review) this.reviewText = item.review
        return [{ type: 'text', text: item.review, messageId: item.id, parentToolUseId: null, synthetic: false }]
      case 'reasoning': {
        const summary = (item.summary ?? []).filter((part) => part.trim() !== '').join('\n\n')
        return summary === '' ? [] : [{ type: 'thinking', text: summary, messageId: item.id, parentToolUseId: null }]
      }
      case 'userMessage':
        // The Session gave the message itself (`prompt`).
        return []
      case 'contextCompaction':
        // Codex compacted the thread, by /compact or by itself (worfy-continuity ticket 12): the Session view's line.
        // The item tells neither the trigger nor the tokens, so the line has neither.
        return [{ type: 'notice', kind: 'notification', text: CODEX_COMPACTED_TEXT }]
      case 'subAgentActivity':
        return this.subagents.item(item)
      default: {
        const result = toolResult(item)
        if (result === null) return [{ type: 'unknown', sdkType: `item/${item.type}` }]
        const use = wasStarted ? null : toolUse(item)
        return [...(use === null ? [] : [use]), result, ...this.subagents.item(item)]
      }
    }
  }

  /**
   * Codex runs a turn on another model than the one asked for: the notice comes once for each such model, not at every
   * request, and an `init` tells what runs the turn, once a turn. The next turn's own `init` names the model asked for again.
   */
  private rerouted({ turnId, fromModel, toModel }: ModelReroutedNotification): AgentEvent[] {
    const turn = this.turnOf(turnId)
    // Only while the turn runs: an `init` makes the Session busy, and no result would follow one that came late. A
    // /review runs in the turn inside it, the only one `turn/started` names. Not by startedTurns: a turn that ended stays
    // there, for the usage told after its end.
    const runs = this.runningTurn !== null && this.turnOf(this.runningTurn) === turn
    const init = runs && this.turnModels.get(turn) !== toModel
    this.turnModels.set(turn, toModel)
    const events = init ? [this.init(turnId)] : []
    if (toModel === this.reroutedTo) return events
    this.reroutedTo = toModel
    return [...events, { type: 'notice', kind: 'notification', text: boundedText(`Codex runs this on ${toModel} in place of ${fromModel}: its safety check moved the request to another model.`) }]
  }

  private error(params: ErrorNotification): AgentEvent[] {
    const message = textOf(params.error) ?? 'Codex reported an error.'
    if (params.willRetry) return [{ type: 'notice', kind: 'notification', text: boundedText(`Codex: ${message} It tries again.`) }]
    const turn = this.turnOf(params.turnId)
    if (this.ended.has(turn) || this.reviewOver(params.turnId)) return []
    this.ended.add(turn)
    return [this.result(turn, { subtype: 'error', error: message, terminalReason: errorKind(params.error) ?? 'error', interrupted: false, durationMs: 0 })]
  }

  /** Whether `id` is the inner turn of a review that already had its `result`: what comes late for it ends no other turn. */
  private reviewOver(id: string): boolean {
    return this.innerTurns.has(id) && this.innerTurns.get(id) !== this.review
  }

  private completed(turn: Turn): AgentEvent[] {
    const id = this.turnOf(turn.id)
    if (this.reviewOver(turn.id)) return []
    // The recorded Codex completes the review's own turn, never the inner one. Were the inner one to end first, the
    // review is over with it, and the `turn/completed` of its own turn gives nothing more.
    if (turn.id !== id) this.ended.add(id)
    else if (this.ended.delete(id)) return []
    const durationMs = typeof turn.durationMs === 'number' ? turn.durationMs : 0
    switch (turn.status) {
      case 'completed':
        return [this.result(id, { subtype: 'success', error: null, terminalReason: 'completed', interrupted: false, durationMs })]
      case 'interrupted':
        return [this.result(id, { subtype: 'interrupted', error: textOf(turn.error) ?? 'The turn was interrupted.', terminalReason: 'interrupted', interrupted: true, durationMs })]
      case 'failed':
        return [this.result(id, { subtype: 'error', error: textOf(turn.error) ?? 'The turn failed.', terminalReason: errorKind(turn.error) ?? 'failed', interrupted: false, durationMs })]
      default: {
        // A status worfy does not know (`inProgress`, or one of a later Codex): the turn ended all the same.
        // Its error, when it has one, says how; without one the answer stands, as of a completed turn.
        const status = String(turn.status)
        const error = textOf(turn.error)
        return [this.result(id, { subtype: error === null ? 'success' : 'error', error, terminalReason: errorKind(turn.error) ?? status, interrupted: false, durationMs })]
      }
    }
  }

  /**
   * A hook run that starts is a sign of life of the turn (`alive`, worfy-stuck-agents ticket 03), whichever
   * hook it is. A Stop hook is also shown while it runs: the turn waits for it after the answer.
   */
  private hookStarted(run: HookRunSummary): AgentEvent[] {
    const alive: AgentEvent = { type: 'alive', hook: { id: run.id, phase: 'running' } }
    if (run.eventName !== 'stop') return [alive]
    this.runningHooks.add(run.id)
    return [alive, hookEvent(run, 'running')]
  }

  /** A hook run that ended: a sign of life; shown when it said something, or to close the row of a running Stop hook. */
  private hookCompleted(run: HookRunSummary): AgentEvent[] {
    const alive: AgentEvent = { type: 'alive', hook: { id: run.id, phase: 'ended' } }
    const shown = this.runningHooks.delete(run.id)
    const output = (run.entries ?? []).some((entry) => entry.text.trim() !== '')
    if (run.status === 'completed' && !output && !shown) return [alive]
    return [alive, hookEvent(run, run.status)]
  }

  private result(turnId: string, end: { subtype: string; error: string | null; terminalReason: string; interrupted: boolean; durationMs: number }): Result {
    const text = end.error === null ? (this.answers.get(turnId) ?? null) : null
    const usage = this.usages.get(turnId) ?? NO_USAGE
    this.answers.delete(turnId)
    this.usages.delete(turnId)
    this.endedLast = turnId
    if (this.runningTurn !== null && this.turnOf(this.runningTurn) === turnId) this.runningTurn = null
    if (turnId === this.review) this.review = null
    return {
      type: 'result',
      subtype: end.subtype,
      isError: end.error !== null,
      error: end.error === null ? null : boundedText(end.error),
      text,
      costUsd: 0,
      durationMs: end.durationMs,
      numTurns: 1,
      usage: { ...usage },
      terminalReason: end.terminalReason,
      interrupted: end.interrupted,
    }
  }
}
