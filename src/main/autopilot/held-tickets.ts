// The Tickets a continued Run leaves to a person (worfy-continuity ticket 06, Q4 (a) of the Epic's spec): those of the
// cut-off Wave whose implementer has an external call without a result — a `git push` or a `gh pr merge` that may or
// may not have run. Read once, before the Run goes on and before its Orchestrator is started again: Claude Code adds
// its own "Tool call interrupted" result to a cut call only when the session is resumed (spike 01 of the Epic, its result, item 6).
//
// The reading is unknownSideEffects of ticket 16 (src/shared/agent/unknown-side-effects.ts) over the transcript of the
// Orchestrator's session the cut-off Wave went to (`session` of its `wave-started`): the events of its last turn — the
// Wave's — and the files of its Subagents, each bound to its Ticket as the canvas binds it. A Subagent bound to a Ticket
// of the Wave holds that Ticket; one bound to another Ticket is not the Wave's and holds none. A call of the
// Orchestrator itself, or of a Subagent bound to no Ticket, cannot be put on one Ticket: it holds every Ticket of the
// Wave. Only the Subagents that wrote since the Wave began count (worfy-polish ticket 421): the session may be older than
// the Wave, and a Subagent cut off in it before then did not work on the Wave's Tickets. One whose file's time cannot
// be read counts, and so does every one of a Wave whose start cannot be read. The exception is a Ticket a person started
// again in the same session after a Force stop: a new Wave began with it, so the call from before the stop does not hold it.
//
// Each held Ticket comes with worfy's summary of the calls that hold it (ExternalAction.description: `gh pr merge
// 41`), its own Subagents' first, then the Orchestrator's, each once: the mark, the toast and the journal's
// `unknown-side-effects` line name them (worfy-continuity ticket 07).
//
// What is not read holds nothing: a Vendor other than Claude Code (Codex keeps its history in its own threads, not read
// here), a Wave line without a session, a transcript that is gone. Reads only; writes nothing.
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AgentEvent } from '../../shared/agent/events'
import type { LiveSession } from '../../shared/agent/live-sessions'
import { unknownSideEffects, type InterruptedSubagent } from '../../shared/agent/unknown-side-effects'
import type { BindingWorkflow } from '../../shared/binding/resolve'
import { mainThreadEvents, parseTranscriptLines } from '../../shared/transcript/parse'

/** A Ticket of the cut-off Wave left to a person, and worfy's summary of each call without a result that holds it. */
export interface HeldTicket {
  ticket: number
  actions: string[]
}

/** The cut-off Wave of a Run, as its journal tells it (checkpoint.ts). */
export interface CutOffWave {
  /** The Project's repository root. */
  root: string
  /** The Run's id: the record handed to unknownSideEffects names it. */
  run: string
  epic: string
  /** The Vendor of the Run's Orchestrator. */
  vendor: string
  /** The SDK session the Wave went to (`session` of its `wave-started`); null when the line has none. */
  session: string | null
  /** When the Wave began, in ms (`at` of its `wave-started`, also after an earlier restart); null, or NaN, when it is not known. */
  startedAt: number | null
  /** The Tickets of the Wave still in work. */
  tickets: readonly number[]
  /** The workflow model as a Binding needs it; undefined when there is none. */
  workflow: BindingWorkflow | undefined
}

export interface HeldTicketsDeps {
  /** The path of a Claude Code session's transcript among the Project's folders, or null (ClaudeHomeRegistry.transcriptPath). */
  transcriptPath(root: string, sessionId: string): Promise<string | null>
  /** A file's lines, or null when it cannot be read; tests pass their own. */
  readLines?(path: string): Promise<string[] | null>
  /** A folder's file names, or none when it cannot be read; tests pass their own. */
  listFiles?(dir: string): Promise<string[]>
  /** A file's modification time in ms, or null when it cannot be read; tests pass their own. */
  modifiedAt?(file: string): Promise<number | null>
}

const readLinesOf = async (path: string): Promise<string[] | null> => {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter((line) => line.trim() !== '')
  } catch {
    return null
  }
}

const listFilesOf = async (dir: string): Promise<string[]> => {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

/** A file's modification time in ms, or null when it cannot be read. Also the quit's coordinator reads it (src/main/quit-grace.ts). */
export const modifiedAtOf = async (file: string): Promise<number | null> => {
  try {
    return (await stat(file)).mtimeMs
  } catch {
    return null
  }
}

/** A Subagent's own transcript: `agent-<id>.jsonl` in `<session>/subagents/` beside the session's file. */
const SUBAGENT_FILE = /^agent-(.+)\.jsonl$/u

/** The events of the last turn: from the last prompt on, the Wave's turn in a session that a new Wave started. */
function lastTurn(events: readonly AgentEvent[]): AgentEvent[] {
  const start = events.findLastIndex((event) => event.type === 'prompt')
  return start === -1 ? [...events] : events.slice(start)
}

/**
 * The Interrupted Subagents of a Claude Code session whose transcript is `path`: each `agent-<id>.jsonl` in
 * `<session>/subagents/` beside it, in name order, with its lines; one whose file cannot be read, or that `keep`
 * leaves out, is not among them. Also the quit's coordinator reads the live ones (src/main/quit-grace.ts).
 */
export async function subagentsBeside(
  deps: Pick<HeldTicketsDeps, 'readLines' | 'listFiles'>,
  path: string,
  sessionId: string,
  keep: (file: string) => Promise<boolean> = () => Promise.resolve(true),
): Promise<InterruptedSubagent[]> {
  const readLines = deps.readLines ?? readLinesOf
  const listFiles = deps.listFiles ?? listFilesOf
  const folder = join(dirname(path), sessionId, 'subagents')
  const subagents: InterruptedSubagent[] = []
  for (const name of (await listFiles(folder)).sort()) {
    const agentId = SUBAGENT_FILE.exec(name)?.[1]
    if (agentId === undefined) continue
    const file = join(folder, name)
    if (!(await keep(file))) continue
    const own = await readLines(file)
    if (own !== null) subagents.push({ agentId, lines: own })
  }
  return subagents
}

/** The Tickets of `cut` that wait for a person, in number order, each with its calls; none when nothing could be read. */
export async function heldTickets(deps: HeldTicketsDeps, cut: CutOffWave): Promise<HeldTicket[]> {
  if (cut.tickets.length === 0 || cut.session === null || cut.vendor !== 'claude') return []
  const readLines = deps.readLines ?? readLinesOf
  const path = await deps.transcriptPath(cut.root, cut.session)
  if (path === null) return []
  const lines = await readLines(path)
  if (lines === null) return []
  const modifiedAt = deps.modifiedAt ?? modifiedAtOf
  const { startedAt } = cut
  const subagents = await subagentsBeside(deps, path, cut.session, async (file) => {
    // A time that cannot be parsed (NaN) is not known either: no file is older than it.
    if (startedAt === null || Number.isNaN(startedAt)) return true
    const modified = await modifiedAt(file)
    return modified === null || modified >= startedAt
  })
  // The record unknownSideEffects reads only for its Node; the Run's Orchestrator is the one here.
  const session: LiveSession = {
    nodeId: 'orchestrator',
    kind: 'orchestrator',
    vendor: 'claude',
    vendorSessionId: cut.session,
    state: 'busy',
    queue: { items: [], held: false },
    runId: cut.run,
    lastEventAt: 0,
    continuedAt: [],
  }
  const found = unknownSideEffects({ session, events: lastTurn(mainThreadEvents(parseTranscriptLines(lines))), subagents, workflow: cut.workflow })
  const wave = new Set(cut.tickets)
  const own = new Map<number, string[]>()
  // The calls that hold every Ticket of the Wave: the Orchestrator's own, and those of a Subagent bound to no Ticket.
  const every = found.session.map((call) => call.description)
  for (const subagent of found.subagents) {
    const ticket = subagent.ticket
    const descriptions = subagent.calls.map((call) => call.description)
    if (ticket === null) every.push(...descriptions)
    // A Subagent of another Ticket is no implementer of this Wave (the session may be older than the Wave).
    else if (ticket.epic === cut.epic && wave.has(ticket.num)) own.set(ticket.num, [...(own.get(ticket.num) ?? []), ...descriptions])
  }
  const held = every.length > 0 ? [...wave] : [...own.keys()]
  return held
    .sort((a, b) => a - b)
    .map((ticket) => ({ ticket, actions: [...new Set([...(own.get(ticket) ?? []), ...every])] }))
}
