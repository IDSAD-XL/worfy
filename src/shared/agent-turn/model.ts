// The model of a turn (worfy-agent-turn ticket 01): what a Session did from a message of the person to their next
// one, built from worfy's events (src/shared/agent/events.ts). One pure function for a live Session's events and a
// transcript file's (src/shared/agent-turn/transcript.ts), so the Sequence view draws both the same way.
//
// - A turn starts at a message of the person: a `prompt`, a `notice` of kind `user` that is no interruption, a
//   `command` typed — worfy's own rule, as Continuity's (src/main/agent/continuity.ts, startsTurn). Claude Code's
//   own marks in the file (`turnOrigin`, `turnPosition`, `promptId`) are an undocumented format: never read here,
//   only a test checks the model against them. Events before the first message make a turn with no prompt.
// - A section is a turn of Claude Code inside the turn: from the person's message, or from the report of a
//   background task (a `subagent` event `finished`), to its `result`. Live, a report starts a section only once the
//   section before it has its `result`: one that comes while Claude Code works is taken into that turn. A file has
//   no `result`: there a report is a record of its own, which Claude Code writes when it starts a turn with it.
//   Codex starts no turn at a Subagent's end — the agent waits for it — so a turn of Codex is one section.
// - A call runs from its `tool_use` to its `tool_result`. The calls of one answer of the model share its
//   `messageId`: they are grouped as one answer (`responses`), never called parallel for it. Parallel calls are
//   only those whose intervals «call → result» overlap; a call with no result yet is open to the end of its section.
// - A retry chain is a call that failed and the calls right after it of the same tool with the same main argument.
// - A Subagent belongs to the turn that started it, to its end; one that ends after the next message of the
//   person is marked `afterTurnEnd`. The model keeps no steps of a Subagent: live steps come from the list of the
//   Session's store (worfy-agent-activity ticket 05), so a call under another call (`parentToolUseId`) is no call of
//   the turn. The Bash task of a Subagent's step (`local_bash`) is no Subagent, and its end no report.
// - A compaction is the line Claude Code and Codex give for it (COMPACTED_PREFIX), from the `status` compacting
//   before it when there is one.
// - The waits for the person come from the journal of states (worfy-agent-turn ticket 02) as an input: the model
//   reads no file.
import type { AgentEvent } from '../agent/events'
import { INTERRUPT_NOTICE } from '../transcript/parse'
import type { VendorId } from '../vendors/vendor'

/** How the line of a compaction starts: Claude Code's (vendors/claude/events.ts, compactedText) and Codex's. */
export const COMPACTED_PREFIX = 'Context compacted'

/** One tool call of the turn's own thread. */
export interface TurnCall {
  id: string
  name: string
  input: unknown
  /** Its main argument (mainArgument): what a retry repeats. */
  argument: string
  /** The answer of the model it came in; null when the Vendor names none. */
  messageId: string | null
  start: number | null
  /** When its result came; null while it runs, or with no result. */
  end: number | null
  /** Whether it failed; null without a result. */
  isError: boolean | null
  /** The first line of its result; null without one. */
  resultLine: string | null
}

/** What started a section: the person's message, the report of a background task, or something else (a resumed Session). */
export type SectionOrigin = { kind: 'human' } | { kind: 'report'; taskId: string; toolUseId: string | null } | { kind: 'other' }

/** How a section's turn of Claude Code ended: its `result`, live only. */
export interface SectionResult {
  subtype: string
  isError: boolean
  durationMs: number
  interrupted: boolean
}

/** A wait for the person's answer (worfy-agent-turn ticket 02): its start, its end (null: still waiting) and the call it held. */
export interface TurnWait {
  start: number
  end: number | null
  toolUseId: string | null
}

/** One turn of Claude Code inside the turn. */
export interface TurnSection {
  index: number
  origin: SectionOrigin
  start: number | null
  /** Its `result`'s time, else the time of its last event. */
  end: number | null
  calls: TurnCall[]
  /** The answers of the model with calls, in order: the ids of their calls. */
  responses: { messageId: string; calls: string[] }[]
  /** The groups of two or more calls whose intervals overlap, by call id. */
  parallel: string[][]
  /** The retry chains, by call id: a failed call and its repeats. */
  retries: string[][]
  result: SectionResult | null
  waits: TurnWait[]
}

/** A Subagent the turn started. */
export interface TurnSubagent {
  taskId: string
  /** The call that started it. */
  toolUseId: string | null
  description: string | null
  subagentType: string | null
  /** The turn does not wait for it. */
  background: boolean
  start: number | null
  end: number | null
  status: string | null
  /** It ended — or still worked — after the next message of the person. */
  afterTurnEnd: boolean
}

/** A compaction of the context: from its start, when told, to its line. */
export interface TurnCompaction {
  start: number | null
  end: number | null
}

export interface AgentTurn {
  index: number
  /** The person's message; null for the events before the first one. */
  prompt: string | null
  start: number | null
  /** The time of its last event. */
  end: number | null
  sections: TurnSection[]
  subagents: TurnSubagent[]
  compactions: TurnCompaction[]
  waits: TurnWait[]
}

export interface TurnOptions {
  /** The Session's Vendor: `claude` when not said. */
  vendor?: VendorId
  /** The waits of the journal of states. */
  waits?: readonly TurnWait[]
}

/** The keys of a tool's input that name what it works on, in the order they are looked for. */
const ARGUMENT_KEYS = ['command', 'file_path', 'notebook_path', 'pattern', 'url', 'query', 'description', 'prompt', 'path', 'skill']

/** The main argument of a call: its command, file, pattern, address…; else its whole input as JSON. */
export function mainArgument(input: unknown): string {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    for (const key of ARGUMENT_KEYS) {
      const value = (input as Record<string, unknown>)[key]
      if (typeof value === 'string' && value.trim() !== '') return value
    }
  }
  return input === undefined ? '' : (JSON.stringify(input) ?? '')
}

interface OpenSection extends TurnSection {
  /** Its `result` came: the next report or `init` starts a new section. */
  closed: boolean
}

interface OpenTurn extends Omit<AgentTurn, 'sections'> {
  sections: OpenSection[]
}

interface Task {
  subagent: TurnSubagent
  turn: number
  /** Started by a call of another call: a Subagent's own, not the turn's. */
  nested: boolean
}

const firstLine = (text: string): string => text.split(/\r?\n/, 1)[0] ?? ''

/** Whether an event is a message the person gave the Session: a turn starts with it. */
function personMessage(event: AgentEvent): string | null {
  if (event.type === 'prompt') return event.text
  if (event.type === 'command') return event.args === '' ? event.name : `${event.name} ${event.args}`
  if (event.type === 'notice' && event.kind === 'user' && !INTERRUPT_NOTICE.test(event.text)) return event.text
  return null
}

/**
 * The section of a turn a moment `at` falls in: the last one started at or before it, else the first. The Sequence
 * view opened on a moment lights it (worfy-agent-turn ticket 08).
 */
export function sectionAt(turn: { sections: readonly { start: number | null }[] }, at: number): number {
  let found = 0
  turn.sections.forEach((section, index) => {
    if (section.start !== null && section.start <= at) found = index
  })
  return found
}

/** The turns of a Session's events, in order. */
export function agentTurns(events: readonly AgentEvent[], options: TurnOptions = {}): AgentTurn[] {
  const vendor = options.vendor ?? 'claude'
  // A live Session's turns of Claude Code end with `result`; a file has none.
  const live = events.some((event) => event.type === 'init' || event.type === 'result')
  const turns: OpenTurn[] = []
  const calls = new Map<string, TurnCall>()
  const steps = new Set<string>()
  const tasks = new Map<string, Task>()
  const bashTasks = new Set<string>()
  // The text of the last `prompt`: Claude Code echoes it as a `notice` of kind `user`, which is no new turn.
  let echo: string | null = null
  let compactingSince: number | null = null
  let previous: AgentEvent | undefined

  const startSection = (turn: OpenTurn, origin: SectionOrigin, at: number | null): OpenSection => {
    const section: OpenSection = { index: turn.sections.length, origin, start: at, end: at, calls: [], responses: [], parallel: [], retries: [], result: null, waits: [], closed: false }
    turn.sections.push(section)
    return section
  }
  const startTurn = (prompt: string | null, at: number | null, origin: SectionOrigin): OpenTurn => {
    const turn: OpenTurn = { index: turns.length, prompt, start: at, end: at, sections: [], subagents: [], compactions: [], waits: [] }
    turns.push(turn)
    startSection(turn, origin, at)
    return turn
  }
  const currentTurn = (at: number | null): OpenTurn => turns.at(-1) ?? startTurn(null, at, { kind: 'other' })
  /** The section an event of the turn's own work goes to: a new one when the one before has its `result`. */
  const currentSection = (at: number | null): OpenSection => {
    const turn = currentTurn(at)
    const section = turn.sections.at(-1) as OpenSection
    return section.closed ? startSection(turn, { kind: 'other' }, at) : section
  }
  const touch = (at: number | null): void => {
    if (at === null) return
    const turn = turns.at(-1)
    if (turn === undefined) return
    turn.end = Math.max(turn.end ?? at, at)
    const section = turn.sections.at(-1)
    if (section !== undefined && !section.closed) section.end = Math.max(section.end ?? at, at)
  }

  for (const event of events) {
    const at = event.at ?? null
    const said = personMessage(event)
    if (said !== null) {
      if (event.type === 'notice' && echo !== null && event.text === echo) {
        echo = null
      } else {
        echo = event.type === 'prompt' ? event.text : null
        startTurn(said, at, { kind: 'human' })
      }
      previous = event
      continue
    }
    switch (event.type) {
      case 'init': {
        const turn = currentTurn(at)
        if ((turn.sections.at(-1) as OpenSection).closed) startSection(turn, { kind: 'other' }, at)
        break
      }
      case 'result': {
        const section = currentSection(at)
        section.result = { subtype: event.subtype, isError: event.isError, durationMs: event.durationMs, interrupted: event.interrupted }
        touch(at)
        section.closed = true
        break
      }
      case 'status':
        if (event.status === 'compacting') compactingSince = at
        break
      case 'notice':
        if (event.kind === 'notification' && event.text.startsWith(COMPACTED_PREFIX)) {
          currentTurn(at).compactions.push({ start: compactingSince ?? at, end: at })
          compactingSince = null
          touch(at)
        }
        break
      case 'text':
      case 'thinking':
        if (event.parentToolUseId === null) {
          currentSection(at)
          touch(at)
        }
        break
      case 'tool_use': {
        if (event.parentToolUseId !== null) {
          steps.add(event.id)
          break
        }
        const call: TurnCall = {
          id: event.id,
          name: event.name,
          input: event.input,
          argument: mainArgument(event.input),
          messageId: event.messageId === undefined || event.messageId === '' ? null : event.messageId,
          start: at,
          end: null,
          isError: null,
          resultLine: null,
        }
        currentSection(at).calls.push(call)
        calls.set(event.id, call)
        touch(at)
        break
      }
      case 'tool_result': {
        const call = calls.get(event.toolUseId)
        if (call === undefined) break
        call.end = at
        call.isError = event.isError
        call.resultLine = firstLine(event.content)
        touch(at)
        break
      }
      case 'subagent':
        takeTask(event, at)
        break
      default:
        break
    }
    previous = event
  }

  function takeTask(event: Extract<AgentEvent, { type: 'subagent' }>, at: number | null): void {
    if (bashTasks.has(event.taskId) || event.ambient === true) return
    const known = tasks.get(event.taskId)
    if (event.phase === 'started') {
      const fromStep = event.toolUseId !== null && steps.has(event.toolUseId)
      if (event.taskType === 'local_bash') {
        // A Subagent's step: neither its start nor its end is the turn's. A background Bash of the Session's own thread is
        // its call, not a Subagent — a file has no start for it, its tool result names no agent — and its end is a report.
        if (event.toolUseId === null || !calls.has(event.toolUseId)) bashTasks.add(event.taskId)
        return
      }
      if (known !== undefined) {
        // Set working again (a Codex send_message to an agent that ended).
        known.subagent.end = null
        known.subagent.status = null
        return
      }
      const turn = currentTurn(at)
      const subagent: TurnSubagent = {
        taskId: event.taskId,
        toolUseId: event.toolUseId,
        description: event.description,
        subagentType: event.subagentType,
        background: event.isBackgrounded ?? true,
        start: at,
        end: null,
        status: null,
        afterTurnEnd: false,
      }
      tasks.set(event.taskId, { subagent, turn: turn.index, nested: fromStep })
      if (!fromStep) turn.subagents.push(subagent)
      touch(at)
      return
    }
    // A synchronous call ends its Subagent in the record that started it (src/shared/transcript/parse.ts): right
    // after its start, at the same time.
    const sameRecord = previous?.type === 'subagent' && previous.phase === 'started' && previous.taskId === event.taskId && (previous.at ?? null) === at
    if (known !== undefined) {
      if (known.nested) return
      if (sameRecord) known.subagent.background = false
      known.subagent.end = at
      known.subagent.status = event.status
      known.subagent.description ??= event.description
    }
    const report = !sameRecord && known?.subagent.background !== false && vendor !== 'codex'
    if (report) {
      const turn = currentTurn(at)
      const section = turn.sections.at(-1) as OpenSection
      if (!live || section.closed) startSection(turn, { kind: 'report', taskId: event.taskId, toolUseId: event.toolUseId }, at)
    }
    touch(at)
  }

  const lastTurn = turns.length - 1
  for (const { subagent, turn, nested } of tasks.values()) {
    if (nested) continue
    const endTurn = subagent.end === null ? lastTurn : turnAt(turns, subagent.end)
    subagent.afterTurnEnd = endTurn > turn
  }
  placeWaits(turns, options.waits ?? [])
  return turns.map((turn, index) => ({
    ...turn,
    sections: turn.sections.map(({ closed, ...section }, at) => {
      // A call still open is open to the end of its section, or to now in the last section that runs.
      const runs = !closed && index === lastTurn && at === turn.sections.length - 1
      return { ...section, responses: responsesOf(section.calls), parallel: parallelOf(section.calls, runs ? Infinity : (section.end ?? -Infinity)), retries: retriesOf(section.calls) }
    }),
  }))
}

/** The index of the last turn that started at or before `at`; 0 before the first. */
function turnAt(turns: readonly OpenTurn[], at: number): number {
  let found = 0
  for (const turn of turns) if (turn.start !== null && turn.start <= at) found = turn.index
  return found
}

/** Puts each wait on the section of the call it held, else on the section and turn its start falls in. */
function placeWaits(turns: readonly OpenTurn[], waits: readonly TurnWait[]): void {
  for (const wait of waits) {
    const held = wait.toolUseId === null ? undefined : findCall(turns, wait.toolUseId)
    if (held !== undefined) {
      held.turn.waits.push(wait)
      held.section.waits.push(wait)
      continue
    }
    const turn = turns.findLast((each) => each.start !== null && each.start <= wait.start)
    if (turn === undefined) continue
    turn.waits.push(wait)
    turn.sections.find((section) => section.start !== null && section.end !== null && section.start <= wait.start && wait.start <= section.end)?.waits.push(wait)
  }
}

function findCall(turns: readonly OpenTurn[], id: string): { turn: OpenTurn; section: OpenSection } | undefined {
  for (const turn of turns) for (const section of turn.sections) if (section.calls.some((call) => call.id === id)) return { turn, section }
  return undefined
}

function responsesOf(calls: readonly TurnCall[]): { messageId: string; calls: string[] }[] {
  const byAnswer = new Map<string, string[]>()
  for (const call of calls) if (call.messageId !== null) byAnswer.set(call.messageId, [...(byAnswer.get(call.messageId) ?? []), call.id])
  return [...byAnswer].map(([messageId, ids]) => ({ messageId, calls: ids }))
}

/** The groups of calls whose intervals overlap; `openEnd` is the end of a call with no result. */
function parallelOf(calls: readonly TurnCall[], openEnd: number): string[][] {
  const timed = calls.flatMap((call) => (call.start === null ? [] : [{ id: call.id, start: call.start, end: call.end ?? Math.max(openEnd, call.start) }]))
  timed.sort((a, b) => a.start - b.start)
  const groups: string[][] = []
  let group: string[] = []
  let groupEnd = -Infinity
  for (const call of timed) {
    if (call.start < groupEnd) {
      group.push(call.id)
    } else {
      if (group.length > 1) groups.push(group)
      group = [call.id]
    }
    groupEnd = Math.max(groupEnd, call.end)
  }
  if (group.length > 1) groups.push(group)
  return groups
}

/** The retry chains: a call that failed, and each next call of the same tool with the same main argument right after a failure. */
function retriesOf(calls: readonly TurnCall[]): string[][] {
  const chains: string[][] = []
  let chain: TurnCall[] = []
  for (const call of calls) {
    const last = chain.at(-1)
    if (last !== undefined && last.isError === true && last.name === call.name && last.argument === call.argument) {
      chain.push(call)
      continue
    }
    if (chain.length > 1) chains.push(chain.map((each) => each.id))
    chain = [call]
  }
  if (chain.length > 1) chains.push(chain.map((each) => each.id))
  return chains
}
