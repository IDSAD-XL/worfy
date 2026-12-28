// An old turn of a Session read from its files (worfy-agent-turn ticket 04), where the transcript index runs: in its
// worker thread in the app (protocol.ts), so the main thread parses no file of a turn (ADR-0116, point 7). The window
// gets the finished model of the turn (src/shared/agent-turn/model.ts), not the events.
//
// - The place of the turn in the Session's transcript is found by halving the file by time, as the Flight Recorder finds
//   a Wave's prompt (startNear, src/main/flight-recorder/wave-prompts.ts), from DISORDER_MS before the turn's start; a
//   turn named by the record of its message (`uuid`) is looked for through the whole file first, for its time.
// - The records from the turn's start are read on until the person's next message starts the next turn. A background
//   Subagent of the turn that had not ended by then is read on further, only in the task-notifications, until each one
//   ended or the file ends: one that ended after the next message is marked so by the model (`afterTurnEnd`).
// - Each Subagent of the turn gives its steps: the turns of its own transcript (`subagents/agent-<id>.jsonl`, or in a
//   workflow run's folder), read whole.
// - The journal of states of the Session (src/main/agent/session-states.ts, worfy-agent-turn ticket 02), in the folder
//   main names, goes into the turn (turnJournalOf, ticket 07): its waits for the person apart from the calls they held,
//   the numbers of each section, the start of a compaction, and when the Session's process was gone: a wait, a call or a
//   Subagent with no end of its own ends there. A Subagent's steps get none: the journal is the Session's.
// - What a window gets of a call is its main argument and the first line of its result, cut (turnForWindow), not its
//   input: the turn of a long Session is thousands of calls.
//
// Nothing here writes anywhere (ADR 0005). It loads no Electron module: the worker bundles it.
import { dirname, join } from 'node:path'
import { agentTurns, type AgentTurn, type TurnJournal } from '../../../shared/agent-turn/model'
import { turnEventsOf } from '../../../shared/agent-turn/transcript'
import type { AgentEvent } from '../../../shared/agent/events'
import type { AgentTurnAnswer, AgentTurnRead, TurnQuestion } from '../../../shared/ipc/claude-home'
import { parseTranscriptLine, timedEvent, type TranscriptEntry } from '../../../shared/transcript/parse'
import { journalWaits, processGaps, readSessionStates } from '../../agent/session-states'
import { readNewLines, type TailCursor } from '../../claude-home/tail'
import { DISORDER_MS, startNear } from '../../flight-recorder/wave-prompts'
import { listDir, statOf, type Tail } from '../../work-track/transcripts'
import { AGENT_ID, MAX_WORKFLOW_RUNS, transcriptSessionId, WORKFLOWS } from './agents'

/** How many bytes of a transcript one read takes. */
export const TURN_CHUNK_BYTES = 1024 * 1024
/** How long a call's main argument and the first line of its result are in a turn a window gets. */
export const TURN_ARGUMENT_MAX = 500
/** How long the person's message is in a turn a window gets. */
export const TURN_PROMPT_MAX = 2000

/** What reads an old turn of a Claude Code Session: the transcript index's port in the app (appTurnIndex), or this thread. */
export interface AgentTurnPort {
  /**
   * The turn `question` names of the Session whose transcript is at `path`; with `journal`, the folder of the journals
   * of states (sessionStatesFolder), the Session's journal there goes into it. `live`: the app runs the Session now, so
   * a wait at the end of its journal may still go on; not said — it does not.
   */
  agentTurn(path: string, question: TurnQuestion, journal?: string | null, live?: boolean): Promise<AgentTurnAnswer>
}

export interface TurnReadOptions {
  /** The read of a file on from a cursor; readNewLines by default (a test counts what it reads). */
  tail?: Tail
  /** The folder of the journals of states: the Session's journal there goes into the turn. None: the turn has no journal. */
  journal?: string | null
  /** The app runs the Session now: a wait at the end of its journal goes on. Not said: it does not. */
  live?: boolean
}

/**
 * What the journal of states of the Session whose transcript is at `path` tells its turns (worfy-agent-turn ticket 07):
 * its waits for the person, each ended as Work track ends it (journalWaits), the numbers of its `result`s, its `status`
 * compacting and the stretches it had no process in; none when it has no lines — a Session from before the journal, or one worfy did not run. Read in this thread, as the
 * turn is: the main thread parses none of it.
 */
export async function turnJournalOf(path: string, folder: string, live = false): Promise<TurnJournal | undefined> {
  const lines = await readSessionStates(transcriptSessionId(path), folder).catch(() => [])
  const first = lines[0]
  if (first === undefined) return undefined
  const results: TurnJournal['results'][number][] = []
  const compacting: number[] = []
  for (const line of lines) {
    if (line.kind === 'result') {
      const { usage } = line
      const tokens = { input: usage.inputTokens, output: usage.outputTokens, cacheCreation: usage.cacheCreationInputTokens, cacheRead: usage.cacheReadInputTokens }
      results.push({ at: line.at, durationMs: line.durationMs, numTurns: line.numTurns, tokens, costUsd: line.costUsd })
    } else if (line.kind === 'status' && line.status === 'compacting') {
      compacting.push(line.at)
    }
  }
  const waits = journalWaits(lines, live).map(({ start, end, toolUseId }) => ({ start, end, toolUseId }))
  return { since: first.at, waits, results, compacting, gone: processGaps(lines) }
}

/** No such turn, or no such Session. */
export const NO_TURN: AgentTurnAnswer = { found: false, vendor: 'claude', turn: null, next: null, subagents: [] }

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** `turn` as a window gets it: its calls with no input, their main argument and the first line of their result cut, and the person's message cut. */
export function turnForWindow(turn: AgentTurn): AgentTurnRead {
  return {
    ...turn,
    prompt: turn.prompt === null ? null : cut(turn.prompt, TURN_PROMPT_MAX),
    sections: turn.sections.map((section) => ({
      ...section,
      calls: section.calls.map((call) => ({
        id: call.id,
        name: call.name,
        argument: cut(call.argument, TURN_ARGUMENT_MAX),
        messageId: call.messageId,
        start: call.start,
        end: call.end,
        isError: call.isError,
        resultLine: call.resultLine === null ? null : cut(call.resultLine, TURN_ARGUMENT_MAX),
      })),
    })),
  }
}

/** Whether an event may be the person's message that starts a turn (the model decides which is). */
const mayStartTurn = (event: AgentEvent): boolean => event.type === 'prompt' || event.type === 'command' || event.type === 'notice'

/** The index of the first turn that starts with a message of the person at or after `at`; -1 when none does. */
const turnFrom = (turns: readonly AgentTurn[], at: number): number => turns.findIndex((turn) => turn.prompt !== null && turn.start !== null && turn.start >= at)

/** Each line of `path` from `cursor` to its end, chunk by chunk; stops when `take` says so. */
async function eachLine(path: string, cursor: TailCursor | undefined, tail: Tail, take: (lines: readonly string[]) => boolean): Promise<TailCursor | undefined> {
  let at = cursor
  for (;;) {
    const chunk = await tail(path, at, { maxBytes: TURN_CHUNK_BYTES })
    if (chunk.reset) return at
    at = chunk.cursor
    if (take(chunk.lines) || !chunk.more) return at
  }
}

/** When the record `uuid` of the transcript at `path` was written; null when there is no such record. */
async function timeOfRecord(path: string, uuid: string, tail: Tail): Promise<number | null> {
  const needle = `"uuid":${JSON.stringify(uuid)}`
  let found: number | null = null
  await eachLine(path, undefined, tail, (lines) => {
    for (const line of lines) {
      if (!line.includes(needle)) continue
      const entry = parseTranscriptLine(line).find((each) => each.uuid === uuid)
      const at = entry?.timestamp === undefined ? Number.NaN : Date.parse(entry.timestamp)
      if (Number.isFinite(at)) {
        found = at
        return true
      }
    }
    return false
  })
  return found
}

/** The time of an entry; null without one. */
function entryTime(entry: TranscriptEntry): number | null {
  const at = entry.timestamp === undefined ? Number.NaN : Date.parse(entry.timestamp)
  return Number.isFinite(at) ? at : null
}

/**
 * The turn of the Session whose transcript is at `path` that `question` names, with the steps of its Subagents. Reads
 * from the turn's place in the file to the next message of the person, and past it only the ends of its Subagents.
 */
export async function readAgentTurn(path: string, question: TurnQuestion, options: TurnReadOptions = {}): Promise<AgentTurnAnswer> {
  const tail = options.tail ?? readNewLines
  const at = 'at' in question ? question.at : await timeOfRecord(path, question.uuid, tail)
  if (at === null) return NO_TURN
  const start = await startNear(path, at - DISORDER_MS)
  if (start === null) return NO_TURN

  // The records from the turn's start to the next turn's, whole.
  const entries: TranscriptEntry[] = []
  let events: AgentEvent[] = []
  let turns: AgentTurn[] = []
  let index = -1
  const cursor = await eachLine(path, start, tail, (lines) => {
    for (const line of lines) {
      for (const entry of parseTranscriptLine(line)) {
        // The records before the turn's start: the slack of the halving.
        if (entries.length === 0 && (entryTime(entry) ?? -Infinity) < at) continue
        entries.push(entry)
      }
    }
    events = turnEventsOf(entries)
    turns = agentTurns(events)
    index = turnFrom(turns, at)
    return index !== -1 && index + 1 < turns.length
  })
  if (index === -1) return NO_TURN
  const turnStart = turns[index]!.start
  const next = turns[index + 1]?.start ?? null
  // Cut at the next message: what follows it is read only for the ends of the turn's Subagents.
  let kept = events
  let rest: AgentEvent[] = []
  if (next !== null) {
    const from = events.findIndex((event) => event.at === turnStart && mayStartTurn(event))
    const boundary = events.findIndex((event, at) => at > from && event.at === next && mayStartTurn(event))
    if (boundary !== -1) {
      kept = events.slice(0, boundary + 1)
      rest = events.slice(boundary + 1)
    }
  }
  const open = new Set(agentTurns(kept)[index]?.subagents.filter((subagent) => subagent.end === null).map((subagent) => subagent.taskId))
  const ends = next === null ? [] : await subagentEnds(path, cursor, tail, rest, open)
  const journal = options.journal === undefined || options.journal === null ? undefined : await turnJournalOf(path, options.journal, options.live)
  const turn = agentTurns([...kept, ...ends], journal === undefined ? {} : { journal })[index]
  if (turn === undefined) return NO_TURN
  const subagents = await Promise.all(
    turn.subagents.map(async ({ taskId }) => {
      const file = await subagentFile(path, taskId)
      return { taskId, agentId: file === null ? null : taskId, turns: file === null ? null : await subagentTurns(file, tail) }
    }),
  )
  return { found: true, vendor: 'claude', turn: turnForWindow(turn), next, subagents }
}

/**
 * The `finished` events of the Subagents `open`: in `rest` (what was read past the next message), then in the
 * task-notifications of the file from `cursor`, until each one ended or the file ends.
 */
async function subagentEnds(path: string, cursor: TailCursor | undefined, tail: Tail, rest: readonly AgentEvent[], open: Set<string>): Promise<AgentEvent[]> {
  const ends: AgentEvent[] = []
  const take = (event: AgentEvent): void => {
    if (event.type !== 'subagent' || event.phase !== 'finished' || !open.has(event.taskId)) return
    open.delete(event.taskId)
    ends.push(event)
  }
  rest.forEach(take)
  if (open.size === 0 || cursor === undefined) return ends
  await eachLine(path, cursor, tail, (lines) => {
    for (const line of lines) {
      if (!line.includes('task-notification')) continue
      for (const entry of parseTranscriptLine(line)) if (!entry.sidechain) take(timedEvent(entry))
    }
    return open.size === 0
  })
  return ends
}

/** The transcript of the Subagent `agentId` of the Session whose transcript is at `path`: in its `subagents/`, or in a workflow run's folder there; null when it has none. */
async function subagentFile(path: string, agentId: string): Promise<string | null> {
  if (!AGENT_ID.test(agentId)) return null
  const folder = join(dirname(path), transcriptSessionId(path), 'subagents')
  const name = `agent-${agentId}.jsonl`
  if ((await statOf(join(folder, name)))?.isFile === true) return join(folder, name)
  const runs = (await listDir(join(folder, WORKFLOWS))).filter((run) => run.startsWith('wf_')).slice(0, MAX_WORKFLOW_RUNS)
  for (const run of runs) {
    const file = join(folder, WORKFLOWS, run, name)
    if ((await statOf(file))?.isFile === true) return file
  }
  return null
}

/** The turns of a Subagent's own transcript, every record of which is its own: its steps. */
async function subagentTurns(file: string, tail: Tail): Promise<AgentTurnRead[]> {
  const entries: TranscriptEntry[] = []
  await eachLine(file, undefined, tail, (lines) => {
    for (const line of lines) entries.push(...parseTranscriptLine(line))
    return false
  })
  return agentTurns(entries.map(timedEvent)).map(turnForWindow)
}

/** The read in this thread: a test's. The app asks the transcript index's worker thread (src/main/ipc/claude-home.ts). */
export const localTurnIndex: AgentTurnPort = { agentTurn: (path, question, journal, live = false) => readAgentTurn(path, question, { journal, live }) }
