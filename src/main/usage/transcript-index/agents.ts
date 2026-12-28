// The Subagent trees and the Binding signals of Sessions (worfy-perf ticket 04), read where the transcript index runs:
// in its worker thread in the app (worker.ts, protocol.ts), so the main process lists, states and reads no file of a
// Subagent for them. The main side asks with the version of the answer it has (src/main/claude-home/subagents.ts,
// src/main/claude-home/binding-signals.ts) and gets back no answer when nothing changed.
//
// - One record per file — a Session's transcript, a Subagent's transcript, a meta file, a run's journal — holds the
//   cursor of its read (tail.ts) and what the parses made of its lines so far: the Subagent tree's
//   (src/shared/transcript/subagents.ts) and the Binding signals' (src/shared/binding/signals.ts). A line is read once
//   for both.
// - A file is read on from its cursor only when its stamp (size, mtime) changed, or when its last read failed: what that
//   read left out is read at the next question, which would otherwise see the same stamp and answer without it. Over the transcript index
//   (indexedAgentFs, protocol.ts) the names of a folder and the stamps of its files are those the index keeps by the
//   events of the file system: a question with nothing changed lists, states and reads nothing. With no index
//   (localAgentIndex: tests, a reader made without the app's worker) every question lists and states anew.
// - An answer has a version: it changes when a record the answer is made of changed (gen) or a folder's names did. A
//   question that names the version it has gets no answer back, so nothing is copied or sent.
// - A Subagent tree is made of the same objects while their files did not change: a Subagent's file is made again only
//   when one of its records changed, and a tree whose signals and files are all the ones before keeps its version. A
//   question that names the version before the current one gets a patch: what changed, and the place in its own copy
//   of everything else (worfy-polish ticket 216). A Session of thousands of Subagents with one of them writing sends
//   that one, and the main side copies, cuts and compares nothing else (KnownTrees; src/main/ipc/claude-home.ts).
// - What is kept of a Session — its records, its listings and the answers made of them — is let go as a whole once no
//   question asked about it for KEEP_ASKED_MS and all its files are past the horizon of the index on disk (HORIZON_MS):
//   a Session still asked about, however old, would otherwise be read anew at every question (audit-2026-12-21 ticket 08).
// - A long read gives the event loop back every SLICE_MS (setImmediate): the read in this thread, where no worker
//   runs, never holds the main thread for long.
//
// Only `subagents/` and its `workflows/wf_*/` runs are listed, as Claude Code writes them (ticket 15, worfy-daily/17,
// ADR-0035). Nothing here writes anywhere (ADR 0005). It loads no Electron module and no chokidar: the worker bundles it.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AgentSignals } from '../../../shared/binding/resolve'
import { emptySignalState, extendSignals, type SignalState } from '../../../shared/binding/signals'
import { lastPathSegment } from '../../../shared/paths'
import { patched, patchOf, type ArrayPatch } from '../../../shared/push'
import {
  emptySubagentFile,
  extendSubagentFile,
  readWorkflowJournal,
  subagentSignalsOfLines,
  workflowAgentFile,
  WORKFLOW_RUN_ID,
  type SubagentFile,
  type SubagentSignal,
  type WorkflowAgent,
} from '../../../shared/transcript/subagents'
import { readNewLines, type TailCursor } from '../../claude-home/tail'
import { inParallel, listDir, statOf, TAIL_CHUNK_BYTES, type Stamp, type Tail } from '../../work-track/transcripts'
import { HORIZON_MS } from './store'

/**
 * The id of the Session whose transcript is at `path`: the file name without `.jsonl`. The path is
 * split at `/` and `\`: on Windows it comes from the file system with `\` (worfy-windows ticket 08).
 */
export const transcriptSessionId = (path: string): string => lastPathSegment(path).replace(/\.jsonl$/, '')

/** A Subagent id: letters, digits, `-` and `_` only. */
export const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
/** `agent-<id>.jsonl` or `agent-<id>.meta.json`; the id is letters, digits, `-` and `_` only. */
const AGENT_FILE = /^agent-([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.(jsonl|meta\.json)$/
/** A meta file bigger than this is not read (real ones are a few hundred bytes). */
const META_MAX_BYTES = 64 * 1024
/** The folder of a Session's workflow runs, inside its `subagents/`; each run is a `wf_*` folder. */
export const WORKFLOWS = 'workflows'
const JOURNAL = 'journal.jsonl'
/** At most this many runs of one Session are read (the busiest Session on this machine had 31 on 2026-10-07). */
export const MAX_WORKFLOW_RUNS = 200
/** How many files of a folder are looked at at once. */
const AT_ONCE = 8
/** How long a question holds the event loop before it gives it back, ms. */
export const SLICE_MS = 8
/** A Session asked about within this long is kept whatever the age of its files; the Sessions are looked over this often. */
export const KEEP_ASKED_MS = 15 * 60_000

/** The Subagent tree's part of a Session (src/shared/transcript/subagents.ts), as the main process completes it. */
export interface SubagentTree {
  /** Signals of the Session's own thread. */
  signals: SubagentSignal[]
  /** One per Subagent that has a transcript or a meta file, by agentId; then the agents of each workflow run. */
  files: SubagentFile[]
}

/** The Binding signals of a Session's transcript and of each of its Subagents that has a transcript. */
export interface SessionSignals {
  session: AgentSignals
  subagents: { agentId: string; signals: AgentSignals }[]
}

/** An answer and its version; no answer when the question named this version: what the asker has is current. */
export interface Versioned<T> {
  version: string
  answer: T | null
}

// The same patch of an array serves the worker's answers to main and main's pushes to a window (src/shared/push.ts).
export { patched, patchOf, type ArrayPatch }

/** What changed in a Subagent tree since the version `since`, the one the question named. */
export interface SubagentTreePatch {
  since: string
  signals: ArrayPatch<SubagentSignal>
  files: ArrayPatch<SubagentFile>
}

/**
 * A Subagent tree and its version: the whole tree (`answer`); or, for a question that named the version before the
 * current one, no tree and its `patch`; or neither, when the question named the current version.
 */
export interface VersionedTree extends Versioned<SubagentTree> {
  patch?: SubagentTreePatch
}

/** What the main process asks of Subagents and Bindings: the transcript index's port, or localAgentIndex. */
export interface AgentIndexPort {
  subagents(path: string, known: string | null): Promise<VersionedTree>
  bindingSignals(path: string, known: string | null): Promise<Versioned<SessionSignals>>
  /** The Binding signals of one transcript; the empty signals while it does not exist. */
  bindingFile(path: string, subagent: boolean): Promise<AgentSignals>
  /** Every git branch the transcript of a Session names (SignalState.branches), from the same read; none while it does not exist. */
  sessionBranches(path: string): Promise<readonly string[]>
}

/** The names in a folder and the stamps of files: the transcript index's (by its events) or the file system's. */
export interface AgentFs {
  list(dir: string): Promise<string[]>
  stat(file: string): Promise<Stamp | null>
  /** Before each question: the index starts its watch, or sweeps. */
  begin?(): void
}

/** Every folder listed and every file stated at every question. */
export const plainAgentFs: AgentFs = { list: listDir, stat: statOf }

export interface AgentFilesOptions {
  fs?: AgentFs
  /** The read of a file on from a cursor; readNewLines by default (a test counts the reads). */
  tail?: Tail
  /** The text of a meta file; readFile by default (a test fails a read). */
  readMeta?: (path: string) => Promise<string>
  /** The clock, in ms; Date.now by default. */
  now?: () => number
}

/** What every record has: its version among all records (`gen`), and the questions on it one at a time. */
interface Kept {
  gen: number
  busy: Promise<unknown>
}

/** A file read line by line from its cursor. */
interface LinesRecord extends Kept {
  /** Where the next read starts: just past the last line taken, also after a read that failed on its way. */
  cursor: TailCursor | undefined
  /** A read since the last look did not reach the end: the next question reads on whatever the stamp. */
  unread: boolean
  /** The stamp it had when it was last looked at; undefined before the first look. */
  stamp: Stamp | null | undefined
}

interface ThreadRecord extends LinesRecord {
  calls: Set<string>
  signals: SubagentSignal[]
  binding: SignalState
}

interface AgentRecord extends LinesRecord {
  agentId: string
  file: SubagentFile
  binding: SignalState
}

interface JournalRecord extends LinesRecord {
  agents: Map<string, WorkflowAgent>
}

interface MetaRecord extends Kept {
  /** The last read failed: the next question reads again whatever the stamp. */
  unread: boolean
  stamp: Stamp | null | undefined
  meta: unknown
}

interface Listing extends Kept {
  joined: string | undefined
  names: string[]
}

/** What is kept of one Session: the records of its files by path, its listings by folder, and what was made of them. */
interface SessionRecords {
  /** When a question last asked about it. */
  askedAt: number
  threads: Map<string, ThreadRecord>
  agents: Map<string, AgentRecord>
  journals: Map<string, JournalRecord>
  metas: Map<string, MetaRecord>
  listings: Map<string, Listing>
  answers: Map<string, { fingerprint: string; version: string; answer: unknown }>
  /** The Subagent tree: the current one, and the one before it that a patch is made against. */
  tree: KeptTree | undefined
  /** What was made of records, by what it is (`once`): kept while the key — the gens of its records — holds. */
  made: Map<string, { key: string; value: unknown }>
}

/** Whether a file of the Session was last written at `horizon` or later. */
function writtenSince({ threads, agents, journals, metas }: SessionRecords, horizon: number): boolean {
  for (const records of [threads, agents, journals, metas]) {
    for (const { stamp } of records.values()) if (stamp != null && stamp.mtimeMs >= horizon) return true
  }
  return false
}

const sameStamp = (a: Stamp | null | undefined, b: Stamp | null): boolean =>
  a !== undefined && (a === null || b === null ? a === b : a.size === b.size && a.mtimeMs === b.mtimeMs && a.isFile === b.isFile)

const isFile = (record: { stamp: Stamp | null | undefined }): boolean => record.stamp?.isFile === true

const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as { code?: string } | null)?.code ?? '')

/** A function that gives the event loop back once SLICE_MS went by since it last did. */
function slicer(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < SLICE_MS) return
    await new Promise<void>((resolve) => setImmediate(resolve))
    since = performance.now()
  }
}

/** The records of the files of Sessions and their Subagents, and the answers made of them. */
export class AgentFiles {
  private readonly fs: AgentFs
  private readonly tail: Tail
  private readonly readMeta: (path: string) => Promise<string>
  private readonly now: () => number
  /** What is kept of each Session, by the folder of its Subagents. */
  private readonly sessions = new Map<string, SessionRecords>()
  private lookedOverAt: number
  /** A Subagent's file as an agent of a workflow run, by its file: kept while the run's journal holds. */
  private readonly inRuns = new WeakMap<SubagentFile, { gen: number; runId: string; file: SubagentFile }>()
  /** Tells the versions of this instance from those of another (a worker started again). */
  private readonly epoch = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  private gen = 0
  private versions = 0
  private read = 0

  constructor(options: AgentFilesOptions = {}) {
    this.fs = options.fs ?? plainAgentFs
    this.tail = options.tail ?? readNewLines
    this.readMeta = options.readMeta ?? ((path) => readFile(path, 'utf8'))
    this.now = options.now ?? Date.now
    this.lookedOverAt = this.now()
  }

  /** Bytes read so far from transcripts and journals (meta files aside): asking again costs what was appended. */
  get bytesRead(): number {
    return this.read
  }

  /** The Subagent tree's part of the Session whose transcript is at `path`; no answer when `known` is current. */
  async subagents(path: string, known: string | null): Promise<VersionedTree> {
    this.fs.begin?.()
    const slice = slicer()
    const folder = subagentsFolder(path)
    const session = this.session(folder)
    const thread = await this.thread(session, path, slice)
    const used: Kept[] = [thread]
    const own = await this.agentFiles(session, folder, used, slice)
    const runs = await this.listing(session, join(folder, WORKFLOWS))
    used.push(runs)
    const runIds = runs.names.filter((name) => WORKFLOW_RUN_ID.test(name)).sort().slice(0, MAX_WORKFLOW_RUNS)
    const ofRuns: (() => SubagentFile[])[] = []
    for (const runId of runIds) ofRuns.push(await this.runFiles(session, join(folder, WORKFLOWS, runId), runId, used, slice))
    return this.versionedTree(session, used, known, () => ({ signals: thread.signals.slice(), files: [...own.map((file) => file()).flat(), ...ofRuns.flatMap((run) => run())] }))
  }

  /** The Binding signals of the Session whose transcript is at `path` and of its Subagents; no answer when `known` is current. */
  async bindingSignals(path: string, known: string | null): Promise<Versioned<SessionSignals>> {
    this.fs.begin?.()
    const slice = slicer()
    const folder = subagentsFolder(path)
    const session = this.session(folder)
    const thread = await this.thread(session, path, slice)
    const listing = await this.listing(session, folder)
    const used: Kept[] = [thread, listing]
    const agentIds = listing.names.flatMap((name) => {
      const match = AGENT_FILE.exec(name)
      return match?.[2] === 'jsonl' ? [match[1]!] : []
    })
    agentIds.sort()
    const records = await inParallel(agentIds, AT_ONCE, async (agentId) => {
      const record = await this.agent(session, join(folder, `agent-${agentId}.jsonl`), agentId, slice)
      await slice()
      return record
    })
    used.push(...records)
    return this.versioned(session, 'bindings', used, known, () => ({
      session: thread.binding.signals,
      subagents: records.flatMap((record) => (isFile(record) ? [{ agentId: record.agentId, signals: record.binding.signals }] : [])),
    }))
  }

  /** The Binding signals of one transcript, a Subagent's or a Session's; the empty signals while it does not exist. */
  async bindingFile(path: string, subagent: boolean): Promise<AgentSignals> {
    this.fs.begin?.()
    const slice = slicer()
    if (!subagent) return (await this.thread(this.session(subagentsFolder(path)), path, slice)).binding.signals
    const agentId = AGENT_FILE.exec(lastPathSegment(path))?.[1] ?? transcriptSessionId(path)
    return (await this.agent(this.session(dirname(path)), path, agentId, slice)).binding.signals
  }

  /** Every git branch the Session whose transcript is at `path` was on, the last ones; none while it does not exist. */
  async sessionBranches(path: string): Promise<readonly string[]> {
    this.fs.begin?.()
    return (await this.thread(this.session(subagentsFolder(path)), path, slicer())).binding.branches
  }

  /** What is kept of the Session whose Subagents are in `folder`, asked about now; before it, the old ones are let go. */
  private session(folder: string): SessionRecords {
    const now = this.now()
    if (now - this.lookedOverAt >= KEEP_ASKED_MS) {
      this.lookedOverAt = now
      for (const [key, session] of this.sessions) {
        if (key !== folder && now - session.askedAt >= KEEP_ASKED_MS && !writtenSince(session, now - HORIZON_MS)) this.sessions.delete(key)
      }
    }
    let session = this.sessions.get(folder)
    if (session === undefined) {
      session = { askedAt: now, threads: new Map(), agents: new Map(), journals: new Map(), metas: new Map(), listings: new Map(), answers: new Map(), tree: undefined, made: new Map() }
      this.sessions.set(folder, session)
    }
    session.askedAt = now
    return session
  }

  /** The answer of `key` made of `used`: the one kept while none of them changed, a new version otherwise. */
  private versioned<T>(session: SessionRecords, key: string, used: readonly Kept[], known: string | null, make: () => T): Versioned<T> {
    const fingerprint = fingerprintOf(used)
    let kept = session.answers.get(key)
    if (kept === undefined || kept.fingerprint !== fingerprint) {
      kept = { fingerprint, version: `${this.epoch}.${++this.versions}`, answer: make() }
      session.answers.set(key, kept)
    }
    return { version: kept.version, answer: kept.version === known ? null : (kept.answer as T) }
  }

  /**
   * The Subagent tree of `session` made of `used`: the one kept while none of them changed, and while every
   * signal and file of a new one is the same object as before; a new version otherwise. A question that names the
   * version before gets the patch against it.
   */
  private versionedTree(session: SessionRecords, used: readonly Kept[], known: string | null, make: () => SubagentTree): VersionedTree {
    const fingerprint = fingerprintOf(used)
    let kept = session.tree
    if (kept === undefined || kept.fingerprint !== fingerprint) {
      const tree = make()
      if (kept !== undefined && sameItems(kept.tree.signals, tree.signals) && sameItems(kept.tree.files, tree.files)) kept = { ...kept, fingerprint }
      else kept = { fingerprint, version: `${this.epoch}.${++this.versions}`, tree, before: kept === undefined ? null : { version: kept.version, tree: kept.tree } }
      session.tree = kept
    }
    const { version, tree, before } = kept
    if (version === known) return { version, answer: null }
    if (before !== null && before.version === known) {
      return { version, answer: null, patch: { since: known, signals: patchOf(before.tree.signals, tree.signals), files: patchOf(before.tree.files, tree.files) } }
    }
    return { version, answer: tree }
  }

  /** What `make` makes, kept by `id` while `key` holds: the same object, not a new one, for records that did not change. */
  private once<T>(session: SessionRecords, id: string, key: string, make: () => T): T {
    const kept = session.made.get(id)
    if (kept !== undefined && kept.key === key) return kept.value as T
    const value = make()
    session.made.set(id, { key, value })
    return value
  }

  /** The names of `dir`, kept; a change of them is a change of the listing. */
  private async listing(session: SessionRecords, dir: string): Promise<Listing> {
    let listing = session.listings.get(dir)
    if (listing === undefined) {
      listing = { gen: 0, busy: Promise.resolve(), joined: undefined, names: [] }
      session.listings.set(dir, listing)
    }
    const names = await this.fs.list(dir)
    const joined = names.join('/')
    if (joined !== listing.joined) {
      listing.joined = joined
      listing.names = names
      listing.gen = ++this.gen
    }
    return listing
  }

  /** The Subagents of `folder`, as functions that make their files once the answer is new. */
  private async agentFiles(session: SessionRecords, folder: string, used: Kept[], slice: () => Promise<void>): Promise<(() => SubagentFile[])[]> {
    const listing = await this.listing(session, folder)
    used.push(listing)
    const kinds = new Map<string, { transcript: boolean; meta: boolean }>()
    for (const name of listing.names) {
      const match = AGENT_FILE.exec(name)
      if (!match) continue
      const agentId = match[1]!
      const entry = kinds.get(agentId) ?? { transcript: false, meta: false }
      if (match[2] === 'jsonl') entry.transcript = true
      else entry.meta = true
      kinds.set(agentId, entry)
    }
    const sorted = [...kinds].sort(([a], [b]) => a.localeCompare(b))
    const read = await inParallel(sorted, AT_ONCE, async ([agentId, has]) => {
      const meta = has.meta ? await this.meta(session, join(folder, `agent-${agentId}.meta.json`)) : null
      const transcript = has.transcript ? await this.agent(session, join(folder, `agent-${agentId}.jsonl`), agentId, slice) : null
      await slice()
      return { agentId, meta, transcript }
    })
    for (const { meta, transcript } of read) {
      if (meta !== null) used.push(meta)
      if (transcript !== null) used.push(transcript)
    }
    // Made again only when its meta or its transcript changed: the gens of both records are the key.
    return read.map(({ agentId, meta, transcript }) => () =>
      this.once(session, `${folder}\0${agentId}`, `${meta?.gen ?? '-'}:${transcript?.gen ?? '-'}`, () => {
        const hasMeta = meta !== null && isFile(meta)
        if (transcript === null || !isFile(transcript)) return hasMeta ? [emptySubagentFile(agentId, meta.meta)] : []
        const file: SubagentFile = { ...transcript.file, meta: emptySubagentFile(agentId, hasMeta ? meta.meta : null).meta }
        // When it last changed — the later of its mtime and its last record's time — tells a quiet Subagent (worfy-stuck-agents ticket 04).
        const changedAt = Math.max(Math.floor(transcript.stamp!.mtimeMs), file.lastAt ?? Number.NEGATIVE_INFINITY)
        return [Number.isFinite(changedAt) ? { ...file, changedAt } : file]
      }),
    )
  }

  /** The agents of one workflow run: their files, and the run's journal (an agent it names may have no file yet). */
  private async runFiles(session: SessionRecords, dir: string, runId: string, used: Kept[], slice: () => Promise<void>): Promise<() => SubagentFile[]> {
    const journal = await this.journal(session, join(dir, JOURNAL), slice)
    used.push(journal)
    const files = await this.agentFiles(session, dir, used, slice)
    return () => {
      const made = files.flatMap((file) => file())
      const seen = new Set(made.map((file) => file.agentId))
      for (const agentId of journal.agents.keys()) {
        if (!seen.has(agentId) && AGENT_ID.test(agentId)) made.push(this.once(session, `${dir}\0${agentId}\0journal`, String(journal.gen), () => emptySubagentFile(agentId, null)))
      }
      return made.map((file) => {
        // The same file in the same run with the journal as it was: the agent it made before.
        const kept = this.inRuns.get(file)
        if (kept !== undefined && kept.gen === journal.gen && kept.runId === runId) return kept.file
        const inRun = workflowAgentFile(file, runId, journal.agents.get(file.agentId))
        this.inRuns.set(file, { gen: journal.gen, runId, file: inRun })
        return inRun
      })
    }
  }

  /** The record of a Session's own transcript, read up to its end. */
  private thread(session: SessionRecords, path: string, slice: () => Promise<void>): Promise<ThreadRecord> {
    let record = session.threads.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, calls: new Set(), signals: [], binding: emptySignalState() }
      session.threads.set(path, record)
    }
    return this.lines(path, record, slice, {
      reset: (thread) => {
        thread.calls = new Set()
        thread.signals = []
        thread.binding = emptySignalState()
      },
      take: (thread, lines) => {
        // Records an older Claude Code wrote for a Subagent into the Session's file are the Subagent's, not the Session's.
        for (const signal of subagentSignalsOfLines(lines, thread.calls)) thread.signals.push(signal)
        thread.binding = extendSignals(thread.binding, lines, { subagent: false })
      },
    })
  }

  /** The record of a Subagent's transcript, read up to its end. */
  private agent(session: SessionRecords, path: string, agentId: string, slice: () => Promise<void>): Promise<AgentRecord> {
    let record = session.agents.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, agentId, file: emptySubagentFile(agentId, null, true), binding: emptySignalState() }
      session.agents.set(path, record)
    }
    return this.lines(path, record, slice, {
      reset: (agent) => {
        agent.file = emptySubagentFile(agentId, null, true)
        agent.binding = emptySignalState()
      },
      take: (agent, lines) => {
        agent.file = extendSubagentFile(agent.file, lines)
        agent.binding = extendSignals(agent.binding, lines, { subagent: true })
      },
    })
  }

  /** The record of a run's journal, read up to its end. */
  private journal(session: SessionRecords, path: string, slice: () => Promise<void>): Promise<JournalRecord> {
    let record = session.journals.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, agents: new Map() }
      session.journals.set(path, record)
    }
    return this.lines(path, record, slice, {
      reset: (journal) => {
        journal.agents = new Map()
      },
      take: (journal, lines) => void readWorkflowJournal(lines, journal.agents),
    })
  }

  /**
   * A Subagent's meta file, read again when its stamp changed or its last read failed: null when missing, too big, half
   * written or not JSON. A read that failed keeps what was known of it.
   */
  private meta(session: SessionRecords, path: string): Promise<MetaRecord> {
    let record = session.metas.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), stamp: undefined, unread: false, meta: null }
      session.metas.set(path, record)
    }
    const meta = record
    return this.locked(meta, async () => {
      const stamp = await this.fs.stat(path)
      const same = sameStamp(meta.stamp, stamp)
      if (same && !meta.unread) return meta
      let value: unknown = null
      let unread = false
      if (stamp !== null && stamp.isFile && stamp.size <= META_MAX_BYTES) {
        try {
          value = JSON.parse(await this.readMeta(path)) as unknown
        } catch (error) {
          // Missing, half written or not JSON: the Subagent is shown from what else is known.
          unread = !(error instanceof SyntaxError) && !isMissing(error)
          if (unread) value = meta.meta
        }
      }
      meta.stamp = stamp
      meta.unread = unread
      meta.meta = value
      // Failed again with nothing else changed: the answers stay as they are.
      if (!same || !unread) meta.gen = ++this.gen
      return meta
    })
  }

  /**
   * Reads the file at `path` on from the record's cursor when its stamp changed or its last read failed, chunk by
   * chunk, giving the event loop back between chunks. A file truncated, replaced or rewritten in place starts over
   * (`reset`); a missing one is empty. A read that fails fails the question; what was taken before it stays, with the
   * cursor past it. The stamp is from before the read: a write during it is another stamp, read by the next question.
   */
  private lines<R extends LinesRecord>(path: string, record: R, slice: () => Promise<void>, parse: { reset(record: R): void; take(record: R, lines: string[]): void }): Promise<R> {
    return this.locked(record, async () => {
      const stamp = await this.fs.stat(path)
      if (sameStamp(record.stamp, stamp) && !record.unread) return record
      record.stamp = stamp
      record.unread = true
      record.gen = ++this.gen
      if (stamp === null || !stamp.isFile) {
        if (record.cursor !== undefined) parse.reset(record)
        record.cursor = undefined
        record.unread = false
        return record
      }
      for (;;) {
        const chunk = await this.tail(path, record.cursor, { maxBytes: TAIL_CHUNK_BYTES })
        this.read += chunk.bytesRead
        if (chunk.reset) parse.reset(record)
        record.cursor = chunk.cursor
        if (chunk.lines.length > 0) parse.take(record, chunk.lines)
        if (!chunk.more) break
        await slice()
      }
      record.unread = false
      // What was read changed the answers made of it after the gen above was taken: they are made again.
      record.gen = ++this.gen
      return record
    })
  }

  /** Runs `run` on `record` after the runs on it before: two questions never read one file from one cursor. */
  private locked<R extends Kept, T>(record: R, run: () => Promise<T>): Promise<T> {
    const next = record.busy.then(run)
    record.busy = next.catch(() => undefined)
    return next
  }
}

/** A Subagent tree kept by AgentFiles, with the one before it. */
interface KeptTree {
  fingerprint: string
  version: string
  tree: SubagentTree
  before: { version: string; tree: SubagentTree } | null
}

/** What changes with any change of the records `used`: they are listed in the order of the folders' names, so their number and the newest gen. */
function fingerprintOf(used: readonly Kept[]): string {
  let newest = 0
  for (const record of used) newest = Math.max(newest, record.gen)
  return `${used.length}:${newest}`
}

const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((item, n) => item === b[n])

/** The folder of the Subagents of the Session whose transcript is at `path`. */
const subagentsFolder = (path: string): string => join(dirname(path), transcriptSessionId(path), 'subagents')

/** A port over `files` in this thread: a reader made without the app's worker, and tests. */
export function localAgentIndex(files: AgentFiles = new AgentFiles()): AgentIndexPort {
  return {
    subagents: (path, known) => files.subagents(path, known),
    bindingSignals: (path, known) => files.bindingSignals(path, known),
    bindingFile: (path, subagent) => files.bindingFile(path, subagent),
    sessionBranches: (path) => files.sessionBranches(path),
  }
}

/** A port loaded at its first question (the app's worker, imported lazily so a test that loads its caller starts none). */
export function lazyAgentIndex(load: () => Promise<AgentIndexPort>): AgentIndexPort {
  let port: Promise<AgentIndexPort> | undefined
  const get = (): Promise<AgentIndexPort> =>
    (port ??= load().catch((error: unknown) => {
      port = undefined
      throw error
    }))
  return {
    subagents: async (path, known) => (await get()).subagents(path, known),
    bindingSignals: async (path, known) => (await get()).bindingSignals(path, known),
    bindingFile: async (path, subagent) => (await get()).bindingFile(path, subagent),
    sessionBranches: async (path) => (await get()).sessionBranches(path),
  }
}

/**
 * What an asker keeps by key, let go once no question named the key for KEEP_ASKED_MS (worfy-polish ticket 520: every
 * tree a window ever asked for stayed until worfy quit). They are looked over at a question, that often at the most; a
 * question that comes back later names no version, so it gets the whole answer.
 */
class LastAsked<V> {
  private readonly entries = new Map<string, { askedAt: number; value: V }>()
  private lookedOverAt: number

  constructor(private readonly now: () => number = Date.now) {
    this.lookedOverAt = now()
  }

  get(key: string): V | undefined {
    const now = this.now()
    const entry = this.entries.get(key)
    if (entry !== undefined) entry.askedAt = now
    if (now - this.lookedOverAt >= KEEP_ASKED_MS) {
      this.lookedOverAt = now
      for (const [each, { askedAt }] of this.entries) if (now - askedAt >= KEEP_ASKED_MS) this.entries.delete(each)
    }
    return entry?.value
  }

  set(key: string, value: V): void {
    this.entries.set(key, { askedAt: this.now(), value })
  }
}

/**
 * The Subagent trees as the asker keeps them (worfy-polish ticket 216): the one it has while the version holds, and one
 * made of a patch — its own signals and files where the patch names them, so a Subagent that did not change is the
 * same object, not a copy. A patch against another version, or one that names no item of it, is not taken: the whole
 * tree is asked for.
 */
export class KnownTrees {
  private readonly known: LastAsked<{ version: string; tree: SubagentTree }>

  constructor(now?: () => number) {
    this.known = new LastAsked(now)
  }

  async get(key: string, ask: (known: string | null) => Promise<VersionedTree>): Promise<SubagentTree> {
    const known = this.known.get(key)
    let reply = await ask(known?.version ?? null)
    let tree = treeOf(reply, known)
    if (tree === null) {
      reply = await ask(null)
      tree = reply.answer
      if (tree === null) throw new Error('the transcript index gave no Subagent tree to a question that named no version')
    }
    if (tree !== known?.tree) this.known.set(key, { version: reply.version, tree })
    return tree
  }
}

/** The tree a reply gives the asker that has `known`; null when it gives none it can make. */
function treeOf(reply: VersionedTree, known: { version: string; tree: SubagentTree } | undefined): SubagentTree | null {
  if (reply.answer !== null) return reply.answer
  if (known === undefined) return null
  if (reply.patch === undefined) return reply.version === known.version ? known.tree : null
  if (reply.patch.since !== known.version) return null
  const signals = patched(known.tree.signals, reply.patch.signals)
  const files = patched(known.tree.files, reply.patch.files)
  return signals === null || files === null ? null : { signals, files }
}

/**
 * The answers of a versioned question as the asker keeps them: the one it has while the version holds, so an answer
 * with nothing changed is the same object, not a copy.
 */
export class KnownAnswers<T> {
  private readonly known: LastAsked<{ version: string; answer: T }>

  constructor(now?: () => number) {
    this.known = new LastAsked(now)
  }

  async get(key: string, ask: (known: string | null) => Promise<Versioned<T>>): Promise<T> {
    const known = this.known.get(key)
    let reply = await ask(known?.version ?? null)
    if (reply.answer === null && reply.version !== known?.version) reply = await ask(null)
    if (reply.answer === null) return known!.answer
    this.known.set(key, { version: reply.version, answer: reply.answer })
    return reply.answer
  }
}
