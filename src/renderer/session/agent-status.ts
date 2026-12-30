import type { AgentEvent } from '../../shared/agent/events'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'

// The status line of an agent (worfy-agent-activity ticket 02): what a Session's main thread and each of its
// Subagents does now, and since when. A Subagent's events carry the id of the call that started it
// (`parentToolUseId`); each such id has a line of its own. The lines come from the Session's events only — the model
// is never asked — and one event at a time (nextAgentStatus): a new event moves the status one step, no list of
// events is walked again. The Product Session's line (advisor-status.ts) is the main thread's line of this module.

/** What an agent does now: the line, the step it belongs to, and when that step began (ms, null when unknown). */
export interface AgentStatusLine {
  /** Changes when a new step begins: the line's timer starts again then. */
  key: string
  text: string
  since: number | null
}

const THINKING = 'Thinking…'
const ANSWERING = 'Writing the answer'
/** The longest argument the line quotes; the chat column is narrow (worfy-product-session ticket 24). */
const ARGUMENT_MAX = 48

/**
 * The one place every line's text passes before it is shown. The masking of worfy-prompt-privacy plugs in here once
 * it is on main; until then the text goes as the rules of the line made it: a file by its name, an argument cut to
 * ARGUMENT_MAX characters.
 */
function shownText(text: string): string {
  return text
}

/** One line of an argument, cut to ARGUMENT_MAX characters with an ellipsis. */
function short(value: string): string {
  const line = (value.split('\n')[0] ?? '').trim()
  return line.length > ARGUMENT_MAX ? `${line.slice(0, ARGUMENT_MAX - 1)}…` : line
}

/** The file name of a path, POSIX or Windows, without a qmd `:line` suffix. */
function fileName(path: string): string {
  const name = path.replace(/:\d+(?::\d+)?$/u, '').split(/[/\\]/u).filter((part) => part !== '').pop() ?? path
  return short(name)
}

function field(input: unknown, key: string): string | null {
  if (typeof input !== 'object' || input === null) return null
  const value = (input as Record<string, unknown>)[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

const capitalized = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

/** A Subagent the Task / Agent tool started: the critic reviews, any other works on its description. */
function subagentStatus(input: unknown): string {
  const type = field(input, 'subagent_type')
  const label = type === null ? null : subagentTypeLabel(type)
  const description = field(input, 'description')
  const who = label === null ? 'A Subagent is working' : label === 'critic' ? 'Critic is reviewing' : `${capitalized(label)} is working`
  if (description === null) return who
  return label === 'critic' ? `${who}: ${short(description)}` : `${who} on: ${short(description)}`
}

const NODE_KIND_ARTICLE: Readonly<Record<string, string>> = { idea: 'an idea', question: 'a question', decision: 'a decision', objection: 'an objection' }

/**
 * The tools of the Mind map server (src/shared/product/tools.ts), of worfy's functions (src/main/mcp/calls-server.ts) and
 * of qmd, in plain English; null for any other.
 */
function mcpStatus(server: string, tool: string, input: unknown): string | null {
  switch (tool) {
    case 'mind_map_read': {
      const topic = field(input, 'topic')
      return topic === null ? 'Reading the Mind map topics' : `Reading the ${short(topic)} Mind map`
    }
    case 'mind_map_add':
      return `Adding ${NODE_KIND_ARTICLE[field(input, 'kind') ?? ''] ?? 'a node'} to the Mind map`
    case 'mind_map_update':
      return 'Changing a Mind map node'
    case 'mind_map_decide':
      return 'Recording a decision on the Mind map'
    case 'mind_map_remove':
      return 'Removing a Mind map node'
    case 'product_save':
      return 'Asking to save the work'
    case 'worfy_find':
      return 'Looking for a function of worfy'
    case 'worfy_call': {
      const channel = field(input, 'channel')
      return channel === null ? 'Using a function of worfy' : `worfy: ${short(channel)}`
    }
  }
  if (!server.includes('qmd')) return null
  if (tool === 'query' || tool === 'search') return 'Searching the docs'
  if (tool === 'get') {
    const file = field(input, 'file')
    return file === null ? 'Reading the docs' : `Reading ${fileName(file)}`
  }
  if (tool === 'multi_get') return 'Reading the docs'
  return 'Checking the docs index'
}

function host(url: string): string {
  try {
    return new URL(url).host || short(url)
  } catch {
    return short(url)
  }
}

/** The one file a Codex `fileChange` changes (src/main/vendors/codex/items.ts, toolUse); null for none or several. */
function changedFile(input: unknown): string | null {
  const changes = typeof input === 'object' && input !== null ? (input as { changes?: unknown }).changes : null
  return Array.isArray(changes) && changes.length === 1 ? field(changes[0], 'path') : null
}

/** The text of one step of an agent, as its line would show it (shownText): the steps of a Subagent in the transcript. */
export function stepText(name: string, input: unknown): string {
  return shownText(toolStatus(name, input))
}

/** The line of one tool call, Claude Code's or Codex's: the tool as a verb and its main argument made short. */
export function toolStatus(name: string, input: unknown): string {
  const file = field(input, 'file_path') ?? field(input, 'notebook_path')
  switch (name) {
    case 'Read':
      return file === null ? 'Reading a file' : `Reading ${fileName(file)}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file === null ? 'Editing a file' : `Editing ${fileName(file)}`
    case 'Write':
      return file === null ? 'Writing a file' : `Writing ${fileName(file)}`
    case 'Grep': {
      const pattern = field(input, 'pattern')
      return pattern === null ? 'Searching the files' : `Searching the files for “${short(pattern)}”`
    }
    case 'Glob': {
      const pattern = field(input, 'pattern')
      return pattern === null ? 'Looking for files' : `Looking for ${short(pattern)}`
    }
    case 'Bash':
    case 'commandExecution': {
      const description = field(input, 'description')
      if (description !== null) return short(description)
      const command = field(input, 'command')
      return command === null ? 'Running a command' : `Running ${short(command)}`
    }
    case 'WebSearch':
    case 'webSearch': {
      const query = field(input, 'query')
      return query === null ? 'Searching the web' : `Searching the web for “${short(query)}”`
    }
    case 'WebFetch': {
      const url = field(input, 'url')
      return url === null ? 'Reading a web page' : `Reading ${host(url)}`
    }
    case 'TodoWrite':
      return 'Updating the plan'
    case 'Skill': {
      const skill = field(input, 'skill')
      return skill === null ? 'Using a skill' : `Using the ${short(subagentTypeLabel(skill))} skill`
    }
    case 'Task':
    case 'Agent':
      return subagentStatus(input)
    case 'imageView': {
      const image = field(input, 'path')
      return image === null ? 'Looking at an image' : `Looking at ${fileName(image)}`
    }
    case 'AskUserQuestion':
      return 'Asking you a question'
    case 'ToolSearch':
      return 'Loading tools'
    case 'fileChange': {
      const changed = changedFile(input)
      return changed === null ? 'Editing files' : `Editing ${fileName(changed)}`
    }
  }
  if (name.startsWith('mcp__')) {
    const rest = name.slice('mcp__'.length)
    const cut = rest.indexOf('__')
    const server = cut < 0 ? rest : rest.slice(0, cut)
    const tool = cut < 0 ? rest : rest.slice(cut + 2)
    return mcpStatus(server, tool, input) ?? `Using ${short(tool)}`
  }
  return `Using ${short(name)}`
}

/** What an event says about a thread's step; null for the Session's housekeeping, which leaves the line alone. */
type Step = 'thinking' | 'answer' | 'call' | 'answered' | 'start' | 'end'

function stepOf(event: AgentEvent): Step | null {
  switch (event.type) {
    case 'thinking':
      return 'thinking'
    case 'delta':
      return event.kind === 'thinking' ? 'thinking' : 'answer'
    case 'text':
      return event.synthetic ? null : 'answer'
    case 'tool_use':
      return 'call'
    case 'tool_result':
      return 'answered'
    case 'prompt':
      return 'start'
    case 'notice':
      return event.kind === 'user' ? 'start' : null
    case 'result':
      return 'end'
    default:
      return null
  }
}

/** An event that moved a thread: its step, its time and its place in the Session's list of events. */
interface Mark {
  step: Step
  at: number | null
  index: number
}

interface Call {
  id: string
  name: string
  input: unknown
  at: number | null
}

/**
 * One thread of work — the main one or a Subagent's. `calls`: the calls of the latest run of calls and answers that
 * have not answered yet, oldest first; `first`: where the latest run of thinking or of the answer began (a run of
 * thinking right after the message or a call's answer begins there); `last`: the latest event that moved the thread.
 */
interface Thread {
  last: Mark
  first: Mark
  calls: readonly Call[]
}

/**
 * A permission request or a question that waits for the user; `toolUseId` names the call it is about. `beside`: the turn
 * goes on without the answer (worfy-polish ticket 413) — main said so of a Subagent in the background, or the request
 * was open before the turn began.
 */
interface Waiting {
  requestId: string
  toolUseId: string | null
  kind: 'permission' | 'question'
  at: number | null
  beside: boolean
}

const WAITING_TEXT = { permission: 'Waiting for your permission', question: 'Waiting for your answer' } as const
/** What the line of the work says after it of a request beside it. */
const BESIDE_TEXT = { permission: 'Subagent needs permission', question: 'Subagent waits for answer' } as const

/** The status of a Session's agents: its main thread, its Subagents by the id of their call, what waits for the user. */
export interface AgentStatus {
  main: Thread | null
  subagents: ReadonlyMap<string, Thread>
  waiting: readonly Waiting[]
  /** The calls of the Subagents that run in the background: their lines outlive the call's answer and the turn. */
  background: ReadonlySet<string>
  /** The Subagents whose line ended (their call answered, their task finished, the turn or the Session ended): steps kept of them draw none. */
  ended: ReadonlySet<string>
}

export const EMPTY_AGENT_STATUS: AgentStatus = { main: null, subagents: new Map(), waiting: [], background: new Set(), ended: new Set() }

/** The tools that start a Subagent: its line begins at the call. */
const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Task', 'Agent'])

const at = (event: AgentEvent): number | null => event.at ?? null

/** A thread after one more of its events. */
function advance(thread: Thread | null, event: AgentEvent, step: Step, index: number): Thread {
  const mark: Mark = { step, at: at(event), index }
  const previous = thread?.last.step ?? null
  const inCalls = previous === 'call' || previous === 'answered'
  switch (step) {
    case 'call': {
      const call = event.type === 'tool_use' ? [{ id: event.id, name: event.name, input: event.input, at: at(event) }] : []
      return { last: mark, first: mark, calls: [...(inCalls ? thread!.calls : []), ...call] }
    }
    case 'answered': {
      const id = event.type === 'tool_result' ? event.toolUseId : null
      return { last: mark, first: mark, calls: inCalls ? thread!.calls.filter((call) => call.id !== id) : [] }
    }
    case 'thinking':
    case 'answer': {
      // A run keeps its first part; thinking after the message or a call's answer is the step that event began.
      if (previous === step) return { last: mark, first: thread!.first, calls: [] }
      const joins = step === 'thinking' && (previous === 'start' || previous === 'answered')
      return { last: mark, first: joins ? thread!.last : mark, calls: [] }
    }
    default:
      return { last: mark, first: mark, calls: [] }
  }
}

function without<Value>(map: ReadonlyMap<string, Value>, keep: (key: string) => boolean): ReadonlyMap<string, Value> {
  const left = new Map([...map].filter(([key]) => keep(key)))
  return left.size === map.size ? map : left
}

/** The Subagents of `status` that `keep` keeps; the others' lines end (AgentStatus.ended). */
function ending(status: AgentStatus, subagents: ReadonlyMap<string, Thread>, keep: (key: string) => boolean): Pick<AgentStatus, 'subagents' | 'ended'> {
  const left = without(subagents, keep)
  if (left === subagents) return { subagents, ended: status.ended }
  return { subagents: left, ended: new Set([...status.ended, ...[...subagents.keys()].filter((key) => !keep(key))]) }
}

/**
 * What still waits once the turn ended: not what the main thread or a foreground Subagent asked, but a request of a
 * Subagent in the background (worfy-polish ticket 408). One of no call or of a call this list does not know stays, too: the steps of a
 * Subagent are kept apart (store.ts), and main resolves what it takes off by itself. No later turn waits for any of them.
 */
function waitingOn(status: AgentStatus): readonly Waiting[] {
  const over = new Set(callsOf(status.main))
  for (const [key, thread] of status.subagents) if (!status.background.has(key)) for (const call of callsOf(thread)) over.add(call)
  return status.waiting.filter((each) => each.toolUseId === null || !over.has(each.toolUseId)).map((each) => ({ ...each, beside: true }))
}

/** The status after one more event of the Session; `index` is the event's place in the Session's list of events. */
export function nextAgentStatus(status: AgentStatus, event: AgentEvent, index: number): AgentStatus {
  switch (event.type) {
    case 'permission_request':
    case 'question_request': {
      const kind = event.type === 'permission_request' ? 'permission' : 'question'
      const beside = event.background === true || status.main?.last.step === 'end'
      return { ...status, waiting: [...status.waiting, { requestId: event.requestId, toolUseId: event.toolUseId, kind, at: at(event), beside }] }
    }
    case 'permission_resolved':
    case 'question_resolved':
      return { ...status, waiting: status.waiting.filter((each) => each.requestId !== event.requestId) }
    case 'subagent': {
      const id = event.toolUseId
      if (id === null) return status
      if (event.phase === 'started') {
        // One set working again under the id it had (a Codex Subagent, its thread) has its line again.
        const ended = status.ended.has(id) ? new Set([...status.ended].filter((each) => each !== id)) : status.ended
        const background = event.isBackgrounded === true ? new Set([...status.background, id]) : status.background
        return ended === status.ended && background === status.background ? status : { ...status, background, ended }
      }
      const background = new Set(status.background)
      background.delete(id)
      // Its steps may outlive its call in the window (KEEP_EVENTS): its line ends all the same.
      return { ...status, subagents: without(status.subagents, (key) => key !== id), background, ended: status.ended.has(id) ? status.ended : new Set([...status.ended, id]) }
    }
    case 'state': {
      // A turn may end with no `result`: a crashed Session sends only `state: 'error'` (src/main/agent/session.ts,
      // fail). Idle ends the turn as `result` does; an error or a closed Session also ends the Subagents in the
      // background, since nothing of theirs comes any more.
      if (event.state !== 'idle' && event.state !== 'error' && event.state !== 'closed') return status
      const main = status.main === null ? null : advance(status.main, event, 'end', index)
      if (event.state === 'idle') return { ...status, main, ...ending(status, status.subagents, (key) => status.background.has(key)), waiting: waitingOn(status) }
      return { main, ...ending(status, status.subagents, () => false), waiting: [], background: new Set() }
    }
  }
  const step = stepOf(event)
  if (step === null) return status
  // What a Subagent does stays under its own line: the thread of the call that started it.
  const parent = 'parentToolUseId' in event ? event.parentToolUseId : null
  let main = status.main
  let subagents = status.subagents
  if (parent === null) main = advance(main, event, step, index)
  else subagents = new Map(subagents).set(parent, advance(subagents.get(parent) ?? null, event, step, index))
  if (event.type === 'tool_use' && SUBAGENT_TOOLS.has(event.name)) {
    // A Subagent's line begins with its call: «Thinking…» until its first step comes.
    const start: Mark = { step: 'start', at: at(event), index }
    subagents = new Map(subagents).set(event.id, { last: start, first: start, calls: [] })
  } else if (event.type === 'tool_result' && subagents.has(event.toolUseId) && !status.background.has(event.toolUseId)) {
    return { ...status, main, ...ending(status, subagents, (key) => key !== event.toolUseId) }
  } else if (step === 'end') {
    // The turn ended: its foreground Subagents ended with it, and nothing they or it asked waits any longer.
    return { ...status, main, ...ending(status, subagents, (key) => status.background.has(key)), waiting: waitingOn(status) }
  }
  return { ...status, main, subagents }
}

/** The status of a whole list of events, from the first. */
export function agentStatusOf(events: readonly AgentEvent[]): AgentStatus {
  return events.reduce(nextAgentStatus, EMPTY_AGENT_STATUS)
}

const keyOf = (kind: string, mark: Mark): string => (mark.at === null ? `${kind}#${mark.index}` : `${kind}@${mark.at}`)

function line(key: string, text: string, since: number | null): AgentStatusLine {
  return { key, text: shownText(text), since }
}

/**
 * A thread's line. A call that has not answered names the step (of calls made together, the latest that still runs);
 * after its answer the agent is «Thinking…» from that answer until the next event. Thinking is «Thinking…» from the
 * message or the answer it follows; the answer as it comes is «Writing the answer». A permission request or a question
 * about one of its calls, or of the main thread one about no call of a Subagent, wins while it waits. No line before
 * the first message and after the end of the turn.
 */
function threadLine(thread: Thread | null, waiting: Waiting | undefined): AgentStatusLine | null {
  if (waiting !== undefined) return line(`wait:${waiting.requestId}`, WAITING_TEXT[waiting.kind], waiting.at)
  if (thread === null) return null
  const { last, first } = thread
  switch (last.step) {
    case 'end':
      return null
    case 'call':
    case 'answered': {
      const call = thread.calls.at(-1)
      return call === undefined ? line(keyOf('thinking', last), THINKING, last.at) : line(`tool:${call.id}`, toolStatus(call.name, call.input), call.at)
    }
    case 'answer':
      return line(keyOf('answer', first), ANSWERING, first.at)
    default:
      return line(keyOf('thinking', first), THINKING, first.at)
  }
}

const callsOf = (thread: Thread | null): ReadonlySet<string> => new Set(thread?.calls.map((call) => call.id) ?? [])

/** The thread of a Subagent's kept steps, by the list (the store makes a new list for each step): each list is walked once. */
const threadsOfSteps = new WeakMap<readonly AgentEvent[], { base: Thread | null; thread: Thread | null }>()

/**
 * A Subagent's thread from its own kept events (store.ts, `steps`), after `base`, what the Session's events say of it:
 * its call's start, from which the first «Thinking…» counts. The list is short (KEEP_SUBAGENT_EVENTS); a step's place is
 * its place in the list, and a live event always has its time, which keys the line.
 */
function threadOfSteps(events: readonly AgentEvent[], base: Thread | null): Thread | null {
  const known = threadsOfSteps.get(events)
  if (known !== undefined && known.base === base) return known.thread
  let thread = base?.last.step === 'start' ? base : null
  events.forEach((event, index) => {
    const step = stepOf(event)
    if (step !== null) thread = advance(thread, event, step, index)
  })
  threadsOfSteps.set(events, { base, thread })
  return thread
}

/** The threads of the Subagents that run: those the Session's events started, and those with kept steps whose line did not end. */
function runningThreads(status: AgentStatus, steps: Readonly<Record<string, readonly AgentEvent[]>> | undefined): Map<string, Thread> {
  const threads = new Map<string, Thread>()
  for (const [id, thread] of status.subagents) {
    const own = steps?.[id]
    threads.set(id, (own === undefined ? null : threadOfSteps(own, thread)) ?? thread)
  }
  for (const id in steps) {
    if (threads.has(id) || status.ended.has(id)) continue
    const thread = threadOfSteps(steps[id]!, null)
    if (thread !== null) threads.set(id, thread)
  }
  return threads
}

/**
 * The line of the main thread (null: none now) and of each running Subagent, by the id of its call. `steps`: the
 * latest events of each Subagent, which a live Session's store keeps apart from its main thread (store.ts); a
 * Subagent's line comes from them when it has any, else from the Session's events.
 */
export function agentStatusLines(
  status: AgentStatus,
  steps?: Readonly<Record<string, readonly AgentEvent[]>>,
): { main: AgentStatusLine | null; subagents: ReadonlyMap<string, AgentStatusLine> } {
  const subagents = new Map<string, AgentStatusLine>()
  const claimed = new Set<string>()
  for (const [id, thread] of runningThreads(status, steps)) {
    const calls = callsOf(thread)
    const waiting = status.waiting.filter((each) => each.toolUseId !== null && calls.has(each.toolUseId))
    waiting.forEach((each) => claimed.add(each.requestId))
    const shown = threadLine(thread, waiting.at(-1))
    if (shown !== null) subagents.set(id, shown)
  }
  return { main: mainLine(status.main, status.waiting.filter((each) => !claimed.has(each.requestId))), subagents }
}

/** The main thread's line: a request the turn waits for wins; one beside the turn is named after the work, or alone when there is none. */
function mainLine(thread: Thread | null, waiting: readonly Waiting[]): AgentStatusLine | null {
  const work = threadLine(thread, waiting.filter((each) => !each.beside).at(-1))
  const beside = waiting.filter((each) => each.beside).at(-1)
  if (beside === undefined || work?.key.startsWith('wait:') === true) return work
  return work === null ? threadLine(null, beside) : { ...work, text: shownText(`${work.text} · ${BESIDE_TEXT[beside.kind]}`) }
}

/**
 * A status that follows a Session's list of events as the store changes it (src/renderer/session/store.ts): given the
 * list and `first`, how many of the Session's events were dropped before it (SessionLog.first), it finds the last
 * event it saw by its place in the whole Session, not in the list, so dropping the oldest events (KEEP_EVENTS) costs
 * nothing. Still there — it takes in only the events after it. Replaced by a `delta` the store joined to it (in the
 * same update a new event may follow) — it takes that place again from the status before it. Any other change
 * (another Session, earlier events loaded before the first) — it starts over from the first event. So a change of one
 * event costs it at most three reads of the list and one or two steps; positions in the whole Session index the steps.
 *
 * shortcut: it trusts that the events before the last one it saw did not change — true of the store's list (appended,
 * the last delta joined, the oldest dropped); redo if the store ever edits an event in the middle.
 */
export function statusTracker(): (events: readonly AgentEvent[], first?: number) => AgentStatus {
  /** `first` of the last list seen, and the place in the whole Session just past its last event. */
  let seenFirst = 0
  let end = 0
  let beforeLast: AgentEvent | undefined
  let lastSeen: AgentEvent | undefined
  // The status before the last event seen, and after it.
  let prior: AgentStatus = EMPTY_AGENT_STATUS
  let current: AgentStatus = EMPTY_AGENT_STATUS
  /** Takes in the list's events from `from` on, after `base`; the other three are as they stand just before `from`. */
  const take = (events: readonly AgentEvent[], first: number, from: number, base: AgentStatus, before: AgentStatus, last: AgentEvent | undefined, penultimate: AgentEvent | undefined): AgentStatus => {
    let status = base
    for (let index = from; index < events.length; index += 1) {
      const event = events[index]!
      before = status
      status = nextAgentStatus(status, event, first + index)
      penultimate = last
      last = event
    }
    seenFirst = first
    end = first + events.length
    prior = before
    current = status
    beforeLast = penultimate
    lastSeen = last
    return status
  }
  return (events, first = 0) => {
    const at = end - 1 - first
    if (end > 0 && first >= seenFirst && at >= 0 && at < events.length) {
      const now = events[at]
      if (now === lastSeen) return take(events, first, at + 1, current, prior, lastSeen, beforeLast)
      if (joinedDelta(lastSeen, now) && (at === 0 || events[at - 1] === beforeLast)) return take(events, first, at, prior, prior, beforeLast, undefined)
    }
    return take(events, first, 0, EMPTY_AGENT_STATUS, EMPTY_AGENT_STATUS, undefined, undefined)
  }
}

/** Whether `now` is the delta `seen` with more text joined to it by the store (store.ts, joined). */
function joinedDelta(seen: AgentEvent | undefined, now: AgentEvent | undefined): boolean {
  return seen?.type === 'delta' && now?.type === 'delta' && now.kind === seen.kind && now.parentToolUseId === seen.parentToolUseId && now.at === seen.at
}
