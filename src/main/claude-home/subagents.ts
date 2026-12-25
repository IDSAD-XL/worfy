// The Subagents of a Session as Claude Code records them (ticket 15): the Agent calls in the
// Session's transcript, and `<sessionId>/subagents/agent-<agentId>.jsonl` with its
// `agent-<agentId>.meta.json` next to the transcript. The tree itself is built from these by the
// pure src/shared/transcript/subagents.ts, in the renderer, where a live Session's own events join
// them.
//
// The files are read where the transcript index runs (src/main/usage/transcript-index/agents.ts,
// worfy-perf ticket 04): in its worker thread in the app, so this side lists, states and reads no
// file of a Subagent for the tree. It asks with the version of the answer it has, and an answer
// with nothing changed is the one it kept, not a copy; an answer with some Subagents changed comes as a patch, and
// every other Subagent is the object it kept (worfy-polish ticket 216). Besides `subagents/` itself, only
// `subagents/workflows/wf_*/` is listed — the agents of workflow scripts and their run's
// `journal.jsonl` (ticket worfy-daily/17, ADR-0035) — and nothing deeper. Nothing here writes
// anywhere (ADR 0005).
//
// Whether the Session still runs is read from the Claude home's `sessions/<pid>.json` (as
// registry.ts reads it): a Session whose process is gone gets a `session-closed` signal, which
// ends every Subagent that never reported its end (ADR-0031).
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { readWorkflowJournal, WORKFLOW_RUN_ID, type SubagentFile, type SubagentSignal, type WorkflowAgent } from '../../shared/transcript/subagents'
import { AGENT_ID, KnownTrees, lazyAgentIndex, localAgentIndex, transcriptSessionId, WORKFLOWS, type AgentIndexPort } from '../usage/transcript-index/agents'
import { processState } from './registry'

export { transcriptSessionId }

/**
 * The transcript index of the app, in its worker thread (src/main/usage/transcript-index/app-index.ts), imported at
 * its first question: a test that loads a module wired to it starts no thread.
 */
export const appAgentIndex: AgentIndexPort = lazyAgentIndex(async () => (await import('../usage/transcript-index/app-index')).appTranscriptIndex())

export interface SessionSubagents {
  /** Signals of the Session's own thread (src/shared/transcript/subagents.ts). */
  signals: SubagentSignal[]
  /** One per Subagent that has a transcript or a meta file, by agentId. */
  files: SubagentFile[]
  /** When the Session's running process started, ms since the epoch; left out when not known (ADR-0085). */
  processStartedAt?: number
}

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')

/** The names in `dir`; empty when there is no such folder. */
async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

/** The run folders of a Session's workflow scripts (`subagents/workflows/wf_*`), by name. */
async function workflowRuns(folder: string, names: (dir: string) => Promise<string[]>): Promise<string[]> {
  return (await names(join(folder, WORKFLOWS))).filter((name) => WORKFLOW_RUN_ID.test(name)).sort()
}

/** The transcript of one Subagent, and the folder of its workflow run when a workflow script started it. */
export interface SubagentTranscript {
  agentId: string
  file: string
  run: string | null
}

/**
 * The transcripts of the Subagents of the Session whose transcript is at `sessionTranscript`: those in its `subagents/`,
 * then those of its workflow runs (`subagents/workflows/wf_<id>/`), each folder in name order. The one listing for
 * everything that asks what the Subagents of a Session did last (src/main/autopilot/held-tickets.ts, the quit,
 * src/main/agent/continuity.ts): an agent of a workflow script pushes and merges as any other (worfy-polish ticket 444).
 * Every run is listed, past the MAX_WORKFLOW_RUNS of the tree too: a push left out here would be made twice. `names`: the
 * names in a folder, none when it is not there.
 */
export async function subagentTranscripts(sessionTranscript: string, names: (dir: string) => Promise<string[]>): Promise<SubagentTranscript[]> {
  const folder = join(dirname(sessionTranscript), transcriptSessionId(sessionTranscript), 'subagents')
  const found: SubagentTranscript[] = []
  const list = async (dir: string, run: string | null): Promise<void> => {
    for (const name of (await names(dir)).sort()) {
      const agentId = /^agent-(.+)\.jsonl$/u.exec(name)?.[1]
      if (agentId !== undefined) found.push({ agentId, file: join(dir, name), run })
    }
  }
  await list(folder, null)
  for (const runId of await workflowRuns(folder, names)) await list(join(folder, WORKFLOWS, runId), join(folder, WORKFLOWS, runId))
  return found
}

/**
 * Asks whether an agent of a workflow script has ended: its transcript ends with no `end_turn` (ADR-0035), so the
 * `journal.jsonl` of its run says it. A journal that cannot be read (`lines` fails or answers null) ends none of its
 * agents, and neither is a Subagent of no run ended here: the transcript decides. Each journal is read once, so one is
 * made for each look.
 */
export function endedInWorkflow(lines: (path: string) => Promise<string[] | null>): (subagent: SubagentTranscript) => Promise<boolean> {
  const runs = new Map<string, Map<string, WorkflowAgent>>()
  return async ({ agentId, run }) => {
    if (run === null) return false
    const agents = runs.get(run) ?? readWorkflowJournal((await lines(join(run, 'journal.jsonl')).catch(() => null)) ?? [])
    runs.set(run, agents)
    return (agents.get(agentId)?.end ?? null) !== null
  }
}

export interface SubagentReaderOptions {
  /**
   * Whether a `sessions/<pid>.json` entry's process runs: `alive`, `gone`, or `unknown` when it
   * cannot be told (`ps` failed); defaults to processState() (registry.ts).
   */
  processState?: (pid: number, procStart: string | undefined) => Promise<'alive' | 'gone' | 'unknown'>
  /** Where the files are read: the app's transcript index (appAgentIndex), or this thread by default (localAgentIndex). */
  index?: AgentIndexPort
}

const CLOSED: SubagentSignal = { kind: 'session-closed' }

/**
 * Whether the Session `sessionId` runs, by the `sessions/` folder of the Claude home that holds
 * `transcript` (`<home>/projects/<folder>/<sessionId>.jsonl`): an object when an entry names it and
 * its process runs — with the numeric `startedAt` (ms since the epoch) of the earliest such process,
 * null when one of them has none or another entry cannot be told (ADR-0085) — false when none does. Null — not known, so not closed — when the transcript is
 * not under `projects/`, the home has no `sessions/` folder, an entry cannot be read (one being
 * rewritten may be the Session's own), or whether its process runs cannot be told.
 */
async function sessionRuns(
  transcript: string,
  sessionId: string,
  processOf: NonNullable<SubagentReaderOptions['processState']>,
): Promise<{ startedAt: number | null } | false | null> {
  const projects = dirname(dirname(transcript))
  if (basename(projects) !== 'projects') return null
  const dir = join(dirname(projects), 'sessions')
  let names: string[]
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile() && /^\d+\.json$/.test(entry.name)).map((entry) => entry.name)
  } catch {
    return null
  }
  let unknown = false
  /** The start of each live process of the Session; null for one without a numeric `startedAt`. */
  const starts: Array<number | null> = []
  for (const name of names) {
    let entry: unknown
    try {
      entry = JSON.parse(await readFile(join(dir, name), 'utf8'))
    } catch (error) {
      // Removed since the listing: that Session has ended. Anything else: it may be this one.
      if (!isMissing(error)) unknown = true
      continue
    }
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const { pid, sessionId: id, procStart, startedAt } = entry as Record<string, unknown>
    if (id !== sessionId || typeof pid !== 'number') continue
    const state = await processOf(pid, typeof procStart === 'string' ? procStart : undefined)
    if (state === 'alive') starts.push(typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : null)
    else if (state === 'unknown') unknown = true
  }
  if (starts.length > 0) {
    // Two live processes may name one Session (it was opened twice): a Subagent of the earlier one
    // may still run, so the earliest start counts. One not known could be earlier still.
    return { startedAt: unknown || starts.includes(null) ? null : Math.min(...(starts as number[])) }
  }
  return unknown ? null : false
}

/** Asks the index for the Subagent files of a Session, and adds whether its process runs. */
export class SubagentReader {
  private readonly processState: NonNullable<SubagentReaderOptions['processState']>
  private readonly index: AgentIndexPort
  private readonly trees = new KnownTrees()
  /** The signals with `session-closed` last, by the signals they extend: the same while the tree holds. */
  private readonly closed = new WeakMap<SubagentSignal[], SubagentSignal[]>()

  constructor(options: SubagentReaderOptions = {}) {
    this.processState = options.processState ?? processState
    this.index = options.index ?? localAgentIndex()
  }

  /**
   * The Subagent files of the Session whose transcript is at `path` and its own signals; a
   * `session-closed` signal last when its process is gone, and `processStartedAt` when it runs and
   * its start is known (ADR-0085).
   */
  async session(path: string): Promise<SessionSubagents> {
    const sessionId = transcriptSessionId(path)
    // Asked before the files are read: a Session found closed has written every end it will
    // report, so a Subagent that ended just before the process did is read as ended, not cut off.
    const runs = await sessionRuns(path, sessionId, this.processState)
    const { signals, files } = await this.trees.get(path, (known) => this.index.subagents(path, known))
    if (runs === false) {
      let closed = this.closed.get(signals)
      if (closed === undefined) this.closed.set(signals, (closed = [...signals, CLOSED]))
      return { signals: closed, files }
    }
    if (runs !== null && runs.startedAt !== null) return { signals, files, processStartedAt: runs.startedAt }
    return { signals, files }
  }
}

const isFileAt = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Where one Subagent's transcript is, next to its Session's transcript: in `subagents/`, or in one
 * of its workflow runs (`subagents/workflows/wf_<id>/`). Null for a bad id or no file.
 */
export async function subagentTranscriptPath(sessionTranscript: string, agentId: string): Promise<string | null> {
  if (!AGENT_ID.test(agentId)) return null
  const sessionId = transcriptSessionId(sessionTranscript)
  const folder = join(dirname(sessionTranscript), sessionId, 'subagents')
  const name = `agent-${agentId}.jsonl`
  if (await isFileAt(join(folder, name))) return join(folder, name)
  for (const runId of await workflowRuns(folder, namesIn)) {
    const path = join(folder, WORKFLOWS, runId, name)
    if (await isFileAt(path)) return path
  }
  return null
}
