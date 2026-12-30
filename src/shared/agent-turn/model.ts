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
// - Nothing outlives the process of the Session: a `state` `error` or `closed` of the stream, or `starting` of a new
//   process, ends each call and Subagent that still runs, the call with no result; in a file the journal of states says so.
// - A retry chain is a call that failed and the calls right after it of the same tool with the same main argument.
// - A Subagent belongs to the turn that started it, to its end; one that ends after the next message of the
//   person is marked `afterTurnEnd`. The model keeps no steps of a Subagent: live steps come from the list of the
//   Session's store (worfy-agent-activity ticket 05), so a call under another call (`parentToolUseId`) is no call of
//   the turn. The Bash task of a Subagent's step (`local_bash`) is no Subagent, and its end no report.
// - A compaction is the line Claude Code and Codex give for it (COMPACTED_PREFIX), from the `status` compacting
//   before it when there is one.
// - The journal of states (worfy-agent-turn ticket 02) is an input, never read here (TurnJournal; ticket 07): its waits
//   for the person go on the call they held, its `result`s give each section its numbers, its `status` compacting the
//   start of a compaction the file has only the line of. A turn that started before the journal did has none of them,
//   and is marked so (`journal` false).
// - The quiet stretches of the Agent are the events `quiet` of worfy-stuck-agents, live. A file has none, and the journal
//   writes no silence: there a quiet stretch is QUIET_MARK_MS or more inside a section with no record of the turn's own
//   thread, that overlaps no wait for the person, no Subagent of the turn and no compaction — only in a turn the journal
//   covers, since without it a long gap may be a wait for the person. Signs of life the file does not keep (hooks,
//   thinking frames, the output of a background task) can make such a stretch one the live mark would not have shown.
import type { AgentEvent } from '../agent/events'
import { QUIET_MARK_MS } from '../agent/quiet'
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
  /** When its result came, or the Session's process ended without one; null while it runs. */
  end: number | null
  /** Whether it failed; null without a result: with an `end`, it never got one. */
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

/** The tokens of a section, as the journal's `result` counts them. */
export interface TurnTokens {
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
}

/** The numbers of a section from the journal's `result` (worfy-agent-turn ticket 07): its length, turns of the model, tokens and cost. */
export interface SectionNumbers {
  durationMs: number
  numTurns: number
  tokens: TurnTokens
  /** The cost of the section alone: the rise of the Vendor's running total since the `result` before. */
  costUsd: number
}

/** What the journal of states of a Session tells a turn (worfy-agent-turn ticket 07), read by the caller. */
export interface TurnJournal {
  /** The time of its first line: a turn that started before it has no journal. */
  since: number
  waits: readonly TurnWait[]
  /** Each `result`, at the time main heard it. */
  results: readonly (SectionNumbers & { at: number })[]
  /** When each `status` compacting came. */
  compacting: readonly number[]
  /**
   * The stretches the Session had no process in, to the next one's start (null: none came). `crash`: worfy went down and
   * `from` is the journal's last line before, so the process may have worked on past it, up to `to` at the latest.
   */
  gone?: readonly { from: number; to: number | null; crash: boolean }[]
}

/** A stretch the Agent went quiet (an event `quiet`): from its last sign of life to the next one; null: still quiet. */
export interface TurnQuiet {
  start: number
  end: number | null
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
  /** Its numbers from the journal; null without one. */
  numbers: SectionNumbers | null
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
  /** The journal of states covers the turn: its waits and its sections' numbers are known. */
  journal: boolean
  quiet: TurnQuiet[]
}

export interface TurnOptions {
  /** The Session's Vendor: `claude` when not said. */
  vendor?: VendorId
  /** The waits of the journal of states, alone. */
  waits?: readonly TurnWait[]
  /** The journal of states of the Session. */
  journal?: TurnJournal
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
  // A `state` of the stream came before: what the events before the first one tell of may be an older process's.
  let stateSeen = false

  /** The process is gone at `at`: what still runs ends there. */
  const endOpen = (at: number | null): void => {
    if (at === null) return
    let ended = false
    const end = (item: { start: number | null; end: number | null }): void => {
      item.end = Math.max(at, item.start ?? at)
      ended = true
    }
    for (const call of calls.values()) if (call.end === null && call.isError === null) end(call)
    for (const { subagent, nested } of tasks.values()) if (!nested && subagent.end === null) end(subagent)
    if (ended) touch(at)
  }

  const startSection = (turn: OpenTurn, origin: SectionOrigin, at: number | null): OpenSection => {
    const section: OpenSection = { index: turn.sections.length, origin, start: at, end: at, calls: [], responses: [], parallel: [], retries: [], result: null, waits: [], numbers: null, closed: false }
    turn.sections.push(section)
    return section
  }
  const startTurn = (prompt: string | null, at: number | null, origin: SectionOrigin): OpenTurn => {
    const turn: OpenTurn = { index: turns.length, prompt, start: at, end: at, sections: [], subagents: [], compactions: [], waits: [], journal: false, quiet: [] }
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
  // The gaps of QUIET_MARK_MS or more between two records of a section, by turn: a file's quiet stretches (fileQuiet).
  const gaps = new Map<number, TurnQuiet[]>()
  // The times of the records of each turn, by its index: only for a journal that tells of a process that was gone.
  const records: number[][] = []
  const keepsRecords = (options.journal?.gone?.length ?? 0) > 0
  let toldQuiet = false
  const touch = (at: number | null): void => {
    if (at === null) return
    const turn = turns.at(-1)
    if (turn === undefined) return
    if (keepsRecords) (records[turn.index] ??= []).push(at)
    turn.end = Math.max(turn.end ?? at, at)
    const section = turn.sections.at(-1)
    if (section === undefined || section.closed) return
    if (section.end !== null && at - section.end >= QUIET_MARK_MS) gaps.set(turn.index, [...(gaps.get(turn.index) ?? []), { start: section.end, end: at }])
    section.end = Math.max(section.end ?? at, at)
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
        // The end of background tasks between two turns (Session.stopWork): no section of its own.
        if (event.beforeAgent === true && turns.at(-1)?.sections.at(-1)?.closed === true) break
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
      case 'state':
        if (event.state === 'error' || event.state === 'closed') endOpen(at)
        // A new process with no word of the end of the one before: a Restart, or — first in the stream — a Session resumed
        // over the history of a process gone long ago, whose last sign of life is the event before.
        else if (event.state === 'starting') endOpen(stateSeen ? at : (previous?.at ?? null))
        stateSeen = true
        break
      case 'quiet': {
        toldQuiet = true
        const quiet = turns.at(-1)?.quiet
        if (quiet === undefined) break
        const last = quiet.at(-1)
        const open = last !== undefined && last.end === null ? last : undefined
        if (event.quietSince === null) {
          if (open !== undefined) open.end = at ?? open.start
        } else if (open === undefined) quiet.push({ start: event.quietSince, end: null })
        // Told again within the stretch: the Session left a sleep of the machine out of the silence (session.ts).
        else open.start = event.quietSince
        break
      }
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
        // The call that spawned it may name no name, which its next event does.
        known.subagent.description ??= event.description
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
  if (options.journal?.gone !== undefined) endGone(turns, options.journal.gone, records)
  for (const { subagent, turn, nested } of tasks.values()) {
    if (nested) continue
    const endTurn = subagent.end === null ? lastTurn : turnAt(turns, subagent.end)
    subagent.afterTurnEnd = endTurn > turn
  }
  const { journal } = options
  placeWaits(turns, [...(options.waits ?? []), ...(journal?.waits ?? [])])
  if (journal !== undefined) placeJournal(turns, journal)
  const away = awayOf(turns, journal?.gone ?? [], records)
  if (!live && !toldQuiet) for (const turn of turns) if (turn.journal) turn.quiet.push(...fileQuiet(turn, gaps.get(turn.index) ?? [], away))
  return turns.map((turn, index) => ({
    ...turn,
    sections: turn.sections.map(({ closed, ...section }, at) => {
      // A call still open is open to the end of its section, or to now in the last section that runs.
      const runs = !closed && index === lastTurn && at === turn.sections.length - 1
      return { ...section, responses: responsesOf(section.calls), parallel: parallelOf(section.calls, runs ? Infinity : (section.end ?? -Infinity)), retries: retriesOf(section.calls) }
    }),
  }))
}

/**
 * Ends the calls with no result and the Subagents with no end where the journal says their process was gone: at its end,
 * or, after a crash, at the turn's last record before the next process.
 */
function endGone(turns: readonly OpenTurn[], gone: NonNullable<TurnJournal['gone']>, records: readonly (readonly number[])[]): void {
  for (const turn of turns) {
    const open = [...turn.sections.flatMap((section) => section.calls.filter((call) => call.isError === null)), ...turn.subagents].filter((item) => item.end === null)
    for (const item of open) {
      const { start } = item
      if (start === null) continue
      const gap = gone.find(({ from, to, crash }) => start <= (crash ? (to ?? from) : from))
      if (gap === undefined) continue
      item.end = Math.max(start, gap.crash ? lastSign(gap, records[turn.index] ?? []) : gap.from)
    }
  }
}

/** The last sign of life before a crash: the journal's last line, or a record after it, not later than the next process. */
const lastSign = ({ from, to }: { from: number; to: number | null }, records: readonly number[]): number =>
  records.reduce((last, at) => (at > last && at <= (to ?? from) ? at : last), from)

/**
 * The stretches the Session was not worked in. One worfy closed may go on in a terminal, which writes no journal: the
 * stretch ends where the next turn starts, though no process of worfy came. After a crash it starts at the last record.
 */
function awayOf(turns: readonly OpenTurn[], gone: NonNullable<TurnJournal['gone']>, records: readonly (readonly number[])[]): { start: number; end: number }[] {
  return gone.map((gap) => {
    if (gap.crash) return { start: lastSign(gap, records.flat()), end: gap.to ?? Infinity }
    const next = turns.find((turn) => turn.start !== null && turn.start > gap.from)?.start ?? Infinity
    return { start: gap.from, end: Math.min(gap.to ?? Infinity, next) }
  })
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

/**
 * The rest of the journal: whether it covers each turn, the numbers of each `result` on the section it ended (the last
 * one started by then — several in one add up), and the start of a compaction the file has only the line of: the last
 * `status` compacting before that line, after the turn's start and the compaction before it.
 */
function placeJournal(turns: readonly OpenTurn[], journal: TurnJournal): void {
  for (const turn of turns) turn.journal = turn.start !== null && journal.since <= turn.start
  for (const { at, ...numbers } of journal.results) {
    const turn = turns.findLast((each) => each.start !== null && each.start <= at)
    const section = turn?.sections.findLast((each) => each.start !== null && each.start <= at) ?? turn?.sections[0]
    if (section === undefined) continue
    const sum = section.numbers
    section.numbers =
      sum === null
        ? numbers
        : {
            durationMs: sum.durationMs + numbers.durationMs,
            numTurns: sum.numTurns + numbers.numTurns,
            tokens: { input: sum.tokens.input + numbers.tokens.input, output: sum.tokens.output + numbers.tokens.output, cacheCreation: sum.tokens.cacheCreation + numbers.tokens.cacheCreation, cacheRead: sum.tokens.cacheRead + numbers.tokens.cacheRead },
            costUsd: sum.costUsd + numbers.costUsd,
          }
  }
  for (const turn of turns) {
    let after = turn.start ?? -Infinity
    for (const compaction of turn.compactions) {
      if (compaction.end !== null && compaction.start === compaction.end) {
        const end = compaction.end
        const since = journal.compacting.findLast((at) => at >= after && at <= end)
        if (since !== undefined) compaction.start = since
      }
      after = compaction.end ?? after
    }
  }
}

/**
 * The gaps of a turn read from a file that are quiet: none overlaps a wait for the person, a Subagent of the turn, a
 * compaction or a stretch the Session had no process in.
 */
function fileQuiet(turn: OpenTurn, gaps: readonly TurnQuiet[], away: readonly { start: number; end: number }[]): TurnQuiet[] {
  const busy = [
    ...away,
    ...turn.waits.map((wait) => ({ start: wait.start, end: wait.end ?? Infinity })),
    ...turn.subagents.map((subagent) => ({ start: subagent.start ?? -Infinity, end: subagent.end ?? Infinity })),
    ...turn.compactions.map((compaction) => ({ start: compaction.start ?? compaction.end ?? Infinity, end: compaction.end ?? Infinity })),
  ]
  return gaps.filter((gap) => !busy.some((span) => span.start < (gap.end ?? Infinity) && gap.start < span.end))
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
