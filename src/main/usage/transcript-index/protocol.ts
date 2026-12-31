// The messages between the main process and the worker thread of the transcript index (worker.ts, client.ts): a
// question with its id, its answer or its error with the same id. Plain data only: they are cloned across the thread,
// but for an answer, which goes serialized, in pieces when it is big, its bytes moved rather than cloned (pack.ts).
// The ledger's questions (ledger-view.ts) carry what the main process read and get the finished view back, so the
// records of the transcripts stay in the worker, a Run's too (RunReads, worfy-perf ticket 09); Work track's gets the facts with no records.
// The Flight Recorder's questions (run-timelines.ts, worfy-perf ticket 10) get the timeline of a Run, or what changed of it.
// A flush also carries a shared buffer, which the worker sets and wakes once the index is saved (Atomics), so the main
// process can wait for it while it quits. A refresh has no answer (changes.ts), nor has another list of the Claude Code
// folders of the Machine (`homes`, worfy-polish ticket 455): the questions after it are answered from those. The questions of Subagents and Bindings (worfy-perf ticket 04) carry the
// version of the answer the main process has, and get no answer back when it is current (agents.ts). The question of an
// old turn (worfy-agent-turn ticket 04) gets the finished model of the turn, read here from the Session's files (turns.ts).
import { join } from 'node:path'
import type { AgentSignals } from '../../../shared/binding/resolve'
import type { AgentTurnAnswer, TurnQuestion } from '../../../shared/ipc/claude-home'
import type { LedgerCacheView, LedgerView } from '../../../shared/ipc/ledger'
import { newestFirst } from '../../claude-home/newest-copy'
import { isInsidePath, projectDirName } from '../../claude-home/project-dir'
import { RunTimelines, type RunTimelinesPort } from '../../flight-recorder/run-timelines'
import { claudeHome } from '../../storage/paths'
import { listDir, statOf, type ClaudePart, type ProjectTranscriptsInput } from '../../work-track/transcripts'
import { ledgerCacheView, ledgerSessions, ledgerView, type LedgerCacheQuestion, type LedgerQuestion, type LedgerSession, type LedgerTranscripts, type RunSource } from '../ledger-view'
import type { OtherProjectsInput } from '../other-projects'
import { RunReads, type RunFs } from '../run-reads'
import { AgentFiles, plainAgentFs, type SessionSignals, type Versioned, type VersionedTree } from './agents'
import { TranscriptIndex, type OtherProjectsAnswer } from './index'
import { pack, type Packed } from './pack'
import { SavedIndex } from './store'
import { readAgentTurn } from './turns'

export interface IndexQuestions {
  projectTranscripts: { args: [input: ProjectTranscriptsInput, platform: NodeJS.Platform]; answer: ClaudePart }
  /** The Claude Code part for Work track: its facts, Sessions and gaps, with no responses (`usage` empty). */
  workTrackTranscripts: { args: [input: ProjectTranscriptsInput, platform: NodeJS.Platform]; answer: ClaudePart }
  otherProjects: { args: [input: OtherProjectsInput, platform: NodeJS.Platform]; answer: OtherProjectsAnswer }
  /**
   * A Run's transcripts read and kept for the questions of the ledger that name it (run-reads.ts): nothing comes back. A
   * question of its own for each Run, so a first read of many long ones has its deadline (client.ts) for each.
   */
  readRun: { args: [source: RunSource, platform: NodeJS.Platform]; answer: void }
  /** Whether the transcripts of a live Run hold something new, and its timeline (run-timelines.ts). */
  runGrew: { args: Parameters<RunTimelinesPort['runGrew']>; answer: Awaited<ReturnType<RunTimelinesPort['runGrew']>> }
  runTimeline: { args: Parameters<RunTimelinesPort['runTimeline']>; answer: Awaited<ReturnType<RunTimelinesPort['runTimeline']>> }
  runClose: { args: Parameters<RunTimelinesPort['runClose']>; answer: void }
  ledgerSessions: { args: [question: LedgerQuestion]; answer: LedgerSession[] }
  ledgerView: { args: [question: LedgerQuestion]; answer: LedgerView }
  ledgerCache: { args: [question: LedgerCacheQuestion]; answer: LedgerCacheView }
  /** The Subagent tree's part of the Session whose transcript is at `path`; none when `known` is its version, a patch when it is the one before. */
  subagents: { args: [path: string, known: string | null]; answer: VersionedTree }
  /** The Binding signals of that Session and its Subagents; none when `known` is their version. */
  bindingSignals: { args: [path: string, known: string | null]; answer: Versioned<SessionSignals> }
  /** The Binding signals of one transcript. */
  bindingFile: { args: [path: string, subagent: boolean]; answer: AgentSignals }
  /** Every git branch the transcript of a Session names. */
  sessionBranches: { args: [path: string]; answer: readonly string[] }
  /** An old turn of the Session whose transcript is at `path`, as the window gets it (turns.ts, worfy-agent-turn ticket 04), with its journal of states in the folder `journal` (ticket 07); `live`: the app runs the Session. */
  agentTurn: { args: [path: string, question: TurnQuestion, journal?: string | null, live?: boolean]; answer: AgentTurnAnswer }
}

export type IndexMethod = keyof IndexQuestions

export type IndexRequest = { [M in IndexMethod]: { id: number; method: M; args: IndexQuestions[M]['args'] } }[IndexMethod] | { id: number; method: 'flush'; done: SharedArrayBuffer } | { id: number; method: 'refresh'; path: string } | { id: number; method: 'homes'; homes: readonly string[] }

/**
 * The reply to a question: its answer packed (pack.ts, worfy-polish ticket 249), as the worker posts every answer; its
 * answer as it is, as a test's stand-in for the worker may post one; or its error.
 */
export type IndexReply = { id: number; ok: true; packed: Packed } | { id: number; ok: true; answer: unknown } | { id: number; ok: false; error: { message: string; code?: string } }

/** A note of the worker (worker.ts) that it works on; it has no `id`, as its answers do. */
export interface WorkingNote {
  working: true
}

/** What answers the questions of the files: the index itself (TranscriptIndex, or the saving one of store.ts). */
export interface IndexAnswers {
  projectTranscripts(...args: IndexQuestions['projectTranscripts']['args']): Promise<ClaudePart>
  otherProjects(...args: IndexQuestions['otherProjects']['args']): Promise<OtherProjectsAnswer>
  sessionFiles(root: string, sessions: readonly string[], platform: NodeJS.Platform): Promise<Record<string, string>>
  /** The app quits, and this thread ends with it: saves now what changed; none to save — nothing. */
  quit?(): void
}

/** Every question answered: a method of each. */
export type PortAnswers = { [M in IndexMethod]: (...args: IndexQuestions[M]['args']) => Promise<IndexQuestions[M]['answer']> }

/** The transcripts of the ledger's questions, from `index` and `runs` for the platform of the question. */
function ledgerTranscripts(index: IndexAnswers, runs: RunReads, homes: readonly string[], platform: NodeJS.Platform): LedgerTranscripts {
  return {
    claude: (input) => index.projectTranscripts(input, platform),
    others: (input) => index.otherProjects(input, platform),
    run: (source) => runs.read(source, platform),
    sessionFiles: (root, sessions) => index.sessionFiles(root, sessions, platform),
    runFile: (root, session) => runFile(homes, root, session),
  }
}

/**
 * The transcript of a Session of a Run of the Project, as readRunTranscripts finds it: the newest in the Claude Code folders
 * `homes`; the first folder's path when none has it.
 */
export async function runFile(homes: readonly string[], root: string, session: string): Promise<string> {
  const paths = homes.map((home) => join(home, 'projects', projectDirName(root), `${session}.jsonl`))
  return (await newestFirst(paths))[0] ?? paths[0] ?? ''
}

/**
 * The names and stamps of the files of Subagents and Runs as `index` keeps them by the events of the file system, for a
 * path under its `projects/`; anything else listed and stated at every question, as no event tells of it.
 */
export function indexedAgentFs(index: TranscriptIndex): RunFs {
  let { homes } = index
  let projects = homes.map((home) => join(home, 'projects'))
  const inside = (path: string): boolean => {
    if (index.homes !== homes) {
      homes = index.homes
      projects = homes.map((home) => join(home, 'projects'))
    }
    return projects.some((folder) => isInsidePath(path, folder))
  }
  return {
    begin: () => index.begin(),
    list: (dir) => (inside(dir) ? index.files.list(dir) : listDir(dir)),
    stat: (file) => (inside(file) ? index.files.stat(file) : statOf(file)),
    again: (path) => {
      if (inside(path)) index.mark(path)
    },
  }
}

/** The transcript index inside `index`, if it is one: the files of Subagents are listed and stated through it. */
function transcriptIndexOf(index: IndexAnswers): TranscriptIndex | null {
  if (index instanceof TranscriptIndex) return index
  if (index instanceof SavedIndex) return index.index
  return null
}

/** Has `index` list and state anew, at its next question, the files of the Session whose transcript is at `path`. */
export function refresh(index: IndexAnswers, path: string): void {
  transcriptIndexOf(index)?.forget(path)
}

/** Has `index` read these Claude Code folders from its next question on (TranscriptIndex.setHomes). */
export function setHomes(index: IndexAnswers, homes: readonly string[]): void {
  transcriptIndexOf(index)?.setHomes(homes)
}

/** Every question answered from the index: the files' by the index, the ledger's by ledger-view.ts over it, Subagents' and Bindings' by agents.ts. */
export function answersOf(index: IndexAnswers): PortAnswers {
  const transcripts = transcriptIndexOf(index)
  const fs = transcripts === null ? plainAgentFs : indexedAgentFs(transcripts)
  const agents = new AgentFiles({ fs })
  const one = [claudeHome()]
  const homes = (): readonly string[] => transcripts?.homes ?? one
  const runs = new RunReads({ env: {}, homes, fs })
  const timelines = new RunTimelines(runs)
  const ledger = (platform: NodeJS.Platform): LedgerTranscripts => ledgerTranscripts(index, runs, homes(), platform)
  return {
    subagents: (path, known) => agents.subagents(path, known),
    bindingSignals: (path, known) => agents.bindingSignals(path, known),
    bindingFile: (path, subagent) => agents.bindingFile(path, subagent),
    sessionBranches: (path) => agents.sessionBranches(path),
    agentTurn: (path, question, journal, live = false) => readAgentTurn(path, question, { journal, live }),
    projectTranscripts: (input, platform) => index.projectTranscripts(input, platform),
    workTrackTranscripts: async (input, platform) => ({ ...(await index.projectTranscripts(input, platform)), usage: [], earlier: [] }),
    otherProjects: (input, platform) => index.otherProjects(input, platform),
    readRun: async (source, platform) => void (await runs.read(source, platform)),
    runGrew: (run, platform) => timelines.runGrew(run, platform),
    runTimeline: (question, platform) => timelines.runTimeline(question, platform),
    runClose: (file) => timelines.runClose(file),
    ledgerSessions: (question) => ledgerSessions(question, ledger(question.platform)),
    ledgerView: (question) => {
      runs.over(question.over)
      return ledgerView(question, ledger(question.platform)).finally(() => runs.answered(question.runs.map((run) => run.source)))
    },
    ledgerCache: (question) => ledgerCacheView(question, ledger(question.platform)),
  }
}

/** An error as it crosses the thread: its message and its code (ENOENT, EISDIR) only. */
export function errorOf(error: unknown): { message: string; code?: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? { message, code } : { message }
}

/** The error again on the side that asked. */
export function errorFrom(error: { message: string; code?: string }): Error {
  return Object.assign(new Error(error.message), error.code === undefined ? {} : { code: error.code })
}

/**
 * Answers the questions that come through `port` with `index`, each reply with its question's id; an answer packed,
 * its buffers moved to the main process rather than copied (pack.ts).
 */
export function serve(port: { on(event: 'message', listener: (request: IndexRequest) => void): unknown; postMessage(reply: IndexReply, transfer: ArrayBuffer[]): void }, index: IndexAnswers): void {
  const answers = answersOf(index)
  port.on('message', (request) => {
    if (request.method === 'flush') {
      try {
        // Asked only by the app's quit (WorkerIndex.flushSync).
        index.quit?.()
      } finally {
        const flag = new Int32Array(request.done)
        Atomics.store(flag, 0, 1)
        Atomics.notify(flag, 0)
      }
      return
    }
    if (request.method === 'refresh') return refresh(index, request.path)
    if (request.method === 'homes') return setHomes(index, request.homes)
    const answer = ask(answers, request)
    answer
      .then((value) => {
        const { packed, transfer } = pack(value)
        port.postMessage({ id: request.id, ok: true, packed }, transfer)
      })
      .catch((error: unknown) => port.postMessage({ id: request.id, ok: false, error: errorOf(error) }, []))
  })
}

/** The answer of `answers` to a question. */
function ask(answers: PortAnswers, request: Exclude<IndexRequest, { method: 'flush' | 'refresh' | 'homes' }>): Promise<unknown> {
  switch (request.method) {
    case 'projectTranscripts':
      return answers.projectTranscripts(...request.args)
    case 'workTrackTranscripts':
      return answers.workTrackTranscripts(...request.args)
    case 'otherProjects':
      return answers.otherProjects(...request.args)
    case 'readRun':
      return answers.readRun(...request.args)
    case 'runGrew':
      return answers.runGrew(...request.args)
    case 'runTimeline':
      return answers.runTimeline(...request.args)
    case 'runClose':
      return answers.runClose(...request.args)
    case 'ledgerSessions':
      return answers.ledgerSessions(...request.args)
    case 'ledgerView':
      return answers.ledgerView(...request.args)
    case 'ledgerCache':
      return answers.ledgerCache(...request.args)
    case 'subagents':
      return answers.subagents(...request.args)
    case 'bindingSignals':
      return answers.bindingSignals(...request.args)
    case 'bindingFile':
      return answers.bindingFile(...request.args)
    case 'sessionBranches':
      return answers.sessionBranches(...request.args)
    case 'agentTurn':
      return answers.agentTurn(...request.args)
  }
}
