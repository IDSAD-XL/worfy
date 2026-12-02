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

/** What the main process asks of Subagents and Bindings: the transcript index's port, or localAgentIndex. */
export interface AgentIndexPort {
  subagents(path: string, known: string | null): Promise<Versioned<SubagentTree>>
  bindingSignals(path: string, known: string | null): Promise<Versioned<SessionSignals>>
  /** The Binding signals of one transcript; the empty signals while it does not exist. */
  bindingFile(path: string, subagent: boolean): Promise<AgentSignals>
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
  private readonly threads = new Map<string, ThreadRecord>()
  private readonly agents = new Map<string, AgentRecord>()
  private readonly journals = new Map<string, JournalRecord>()
  private readonly metas = new Map<string, MetaRecord>()
  private readonly listings = new Map<string, Listing>()
  private readonly answers = new Map<string, { fingerprint: string; version: string; answer: unknown }>()
  /** Tells the versions of this instance from those of another (a worker started again). */
  private readonly epoch = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  private gen = 0
  private versions = 0
  private read = 0

  constructor(options: AgentFilesOptions = {}) {
    this.fs = options.fs ?? plainAgentFs
    this.tail = options.tail ?? readNewLines
    this.readMeta = options.readMeta ?? ((path) => readFile(path, 'utf8'))
  }

  /** Bytes read so far from transcripts and journals (meta files aside): asking again costs what was appended. */
  get bytesRead(): number {
    return this.read
  }

  /** The Subagent tree's part of the Session whose transcript is at `path`; no answer when `known` is current. */
  async subagents(path: string, known: string | null): Promise<Versioned<SubagentTree>> {
    this.fs.begin?.()
    const slice = slicer()
    const folder = subagentsFolder(path)
    const thread = await this.thread(path, slice)
    const used: Kept[] = [thread]
    const own = await this.agentFiles(folder, used, slice)
    const runs = await this.listing(join(folder, WORKFLOWS))
    used.push(runs)
    const runIds = runs.names.filter((name) => WORKFLOW_RUN_ID.test(name)).sort().slice(0, MAX_WORKFLOW_RUNS)
    const ofRuns: (() => SubagentFile[])[] = []
    for (const runId of runIds) ofRuns.push(await this.runFiles(join(folder, WORKFLOWS, runId), runId, used, slice))
    return this.versioned(`tree\0${path}`, used, known, () => ({ signals: thread.signals.slice(), files: [...own.map((file) => file()).flat(), ...ofRuns.flatMap((run) => run())] }))
  }

  /** The Binding signals of the Session whose transcript is at `path` and of its Subagents; no answer when `known` is current. */
  async bindingSignals(path: string, known: string | null): Promise<Versioned<SessionSignals>> {
    this.fs.begin?.()
    const slice = slicer()
    const folder = subagentsFolder(path)
    const thread = await this.thread(path, slice)
    const listing = await this.listing(folder)
    const used: Kept[] = [thread, listing]
    const agentIds = listing.names.flatMap((name) => {
      const match = AGENT_FILE.exec(name)
      return match?.[2] === 'jsonl' ? [match[1]!] : []
    })
    agentIds.sort()
    const records = await inParallel(agentIds, AT_ONCE, async (agentId) => {
      const record = await this.agent(join(folder, `agent-${agentId}.jsonl`), agentId, slice)
      await slice()
      return record
    })
    used.push(...records)
    return this.versioned(`bindings\0${path}`, used, known, () => ({
      session: thread.binding.signals,
      subagents: records.flatMap((record) => (isFile(record) ? [{ agentId: record.agentId, signals: record.binding.signals }] : [])),
    }))
  }

  /** The Binding signals of one transcript, a Subagent's or a Session's; the empty signals while it does not exist. */
  async bindingFile(path: string, subagent: boolean): Promise<AgentSignals> {
    this.fs.begin?.()
    const slice = slicer()
    if (!subagent) return (await this.thread(path, slice)).binding.signals
    const agentId = AGENT_FILE.exec(lastPathSegment(path))?.[1] ?? transcriptSessionId(path)
    return (await this.agent(path, agentId, slice)).binding.signals
  }

  /** The answer of `key` made of `used`: the one kept while none of them changed, a new version otherwise. */
  private versioned<T>(key: string, used: readonly Kept[], known: string | null, make: () => T): Versioned<T> {
    let newest = 0
    for (const record of used) newest = Math.max(newest, record.gen)
    // The records are listed in the order of the folders' names: their number and the newest of them change with any change.
    const fingerprint = `${used.length}:${newest}`
    let kept = this.answers.get(key)
    if (kept === undefined || kept.fingerprint !== fingerprint) {
      kept = { fingerprint, version: `${this.epoch}.${++this.versions}`, answer: make() }
      this.answers.set(key, kept)
    }
    return { version: kept.version, answer: kept.version === known ? null : (kept.answer as T) }
  }

  /** The names of `dir`, kept; a change of them is a change of the listing. */
  private async listing(dir: string): Promise<Listing> {
    let listing = this.listings.get(dir)
    if (listing === undefined) {
      listing = { gen: 0, busy: Promise.resolve(), joined: undefined, names: [] }
      this.listings.set(dir, listing)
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
  private async agentFiles(folder: string, used: Kept[], slice: () => Promise<void>): Promise<(() => SubagentFile[])[]> {
    const listing = await this.listing(folder)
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
      const meta = has.meta ? await this.meta(join(folder, `agent-${agentId}.meta.json`)) : null
      const transcript = has.transcript ? await this.agent(join(folder, `agent-${agentId}.jsonl`), agentId, slice) : null
      await slice()
      return { agentId, meta, transcript }
    })
    for (const { meta, transcript } of read) {
      if (meta !== null) used.push(meta)
      if (transcript !== null) used.push(transcript)
    }
    return read.map(({ agentId, meta, transcript }) => () => {
      const hasMeta = meta !== null && isFile(meta)
      if (transcript === null || !isFile(transcript)) return hasMeta ? [emptySubagentFile(agentId, meta.meta)] : []
      const file: SubagentFile = { ...transcript.file, meta: emptySubagentFile(agentId, hasMeta ? meta.meta : null).meta }
      // When it last changed — the later of its mtime and its last record's time — tells a quiet Subagent (worfy-stuck-agents ticket 04).
      const changedAt = Math.max(Math.floor(transcript.stamp!.mtimeMs), file.lastAt ?? Number.NEGATIVE_INFINITY)
      return [Number.isFinite(changedAt) ? { ...file, changedAt } : file]
    })
  }

  /** The agents of one workflow run: their files, and the run's journal (an agent it names may have no file yet). */
  private async runFiles(dir: string, runId: string, used: Kept[], slice: () => Promise<void>): Promise<() => SubagentFile[]> {
    const journal = await this.journal(join(dir, JOURNAL), slice)
    used.push(journal)
    const files = await this.agentFiles(dir, used, slice)
    return () => {
      const made = files.flatMap((file) => file())
      const seen = new Set(made.map((file) => file.agentId))
      for (const agentId of journal.agents.keys()) if (!seen.has(agentId) && AGENT_ID.test(agentId)) made.push(emptySubagentFile(agentId, null))
      return made.map((file) => workflowAgentFile(file, runId, journal.agents.get(file.agentId)))
    }
  }

  /** The record of a Session's own transcript, read up to its end. */
  private thread(path: string, slice: () => Promise<void>): Promise<ThreadRecord> {
    let record = this.threads.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, calls: new Set(), signals: [], binding: emptySignalState() }
      this.threads.set(path, record)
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
  private agent(path: string, agentId: string, slice: () => Promise<void>): Promise<AgentRecord> {
    let record = this.agents.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, agentId, file: emptySubagentFile(agentId, null, true), binding: emptySignalState() }
      this.agents.set(path, record)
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
  private journal(path: string, slice: () => Promise<void>): Promise<JournalRecord> {
    let record = this.journals.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), cursor: undefined, unread: false, stamp: undefined, agents: new Map() }
      this.journals.set(path, record)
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
  private meta(path: string): Promise<MetaRecord> {
    let record = this.metas.get(path)
    if (record === undefined) {
      record = { gen: 0, busy: Promise.resolve(), stamp: undefined, unread: false, meta: null }
      this.metas.set(path, record)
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

/** The folder of the Subagents of the Session whose transcript is at `path`. */
const subagentsFolder = (path: string): string => join(dirname(path), transcriptSessionId(path), 'subagents')

/** A port over `files` in this thread: a reader made without the app's worker, and tests. */
export function localAgentIndex(files: AgentFiles = new AgentFiles()): AgentIndexPort {
  return {
    subagents: (path, known) => files.subagents(path, known),
    bindingSignals: (path, known) => files.bindingSignals(path, known),
    bindingFile: (path, subagent) => files.bindingFile(path, subagent),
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
  }
}

/**
 * The answers of a versioned question as the asker keeps them: the one it has while the version holds, so an answer
 * with nothing changed is the same object, not a copy.
 */
export class KnownAnswers<T> {
  private readonly known = new Map<string, { version: string; answer: T }>()

  async get(key: string, ask: (known: string | null) => Promise<Versioned<T>>): Promise<T> {
    const known = this.known.get(key)
    let reply = await ask(known?.version ?? null)
    if (reply.answer === null && reply.version !== known?.version) reply = await ask(null)
    if (reply.answer === null) return known!.answer
    this.known.set(key, { version: reply.version, answer: reply.answer })
    return reply.answer
  }
}
