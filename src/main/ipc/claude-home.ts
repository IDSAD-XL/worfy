// Handlers of the `claudeHome` domain (src/shared/ipc/claude-home.ts): Sessions of a Project read
// from the Claude home. Asking for a Project's Sessions also subscribes the asking client to
// `claudeHome.changed` for that Project; the subscription ends with `claudeHome.close` or with the
// client (src/main/clients.ts).
//
// The history and the transcripts also carry the Project's Codex threads (worfy-multi-vendor ticket 27,
// src/main/vendors/codex/sessions-on-canvas.ts): `claudeHome.sessions` adds them to the history, and
// `claudeHome.transcript` reads a Codex thread the Claude home has no transcript of, and
// `claudeHome.search` searches those threads too (ticket 28). `claudeHome.subagents` answers the Subagent
// tree of such a thread, read from Codex (ticket 34, src/main/vendors/codex/subagents.ts).
//
// The answers of `claudeHome.live` and `claudeHome.subagents` are also pushed to the clients that subscribe to them
// (worfy-perf ticket 05, src/main/push/scheduler.ts).
//
// `claudeHome.agentTurn` answers an old turn of a Session as the finished model the Sequence view draws (worfy-agent-turn
// ticket 04): a Claude Code Session's is read in the worker thread of the transcript index
// (src/main/usage/transcript-index/turns.ts), a Codex Session's from a short `codex app-server` at the person's ask
// only; `claudeHome.watchAgentTurn` pushes a Claude Code Session's turn again as its files grow, at most once a second.
//
// The live Sessions a watcher sees also go to liveSessionListeners (ticket 21: a notification when
// a Session from the registry finishes its turn, src/main/notify.ts): once when the watcher starts,
// and again after each change of the registry.
//
// The history a Linked machine reads is masked (worfy-prompt-privacy ticket 10, HistoryMasker in
// src/main/agent/session/masking.ts): the events of `claudeHome.transcript` (a Codex thread's too) and
// `claudeHome.subagentTranscript`, the texts of `claudeHome.subagents` and its push (an Agent tool's result, a
// Subagent's answer, a Codex tree), the titles of `claudeHome.sessions` and the names of the live Sessions in it and in
// `claudeHome.live` (worfy-polish ticket 290), the snippets and titles of `claudeHome.search`, and the text
// `claudeHome.transcriptFind` counts in. A window of this Machine reads it as it is: its chat shows the real values through the `local` table channel (ticket 08), and its Find counts in them (worfy-polish ticket 524). The texts of
// `claudeHome.subagents` come whole from the readers and are cut to their limits here, after masking for a Linked
// machine and as they are for a window.
import { resolve } from 'node:path'
import { imageRef } from '../agent/attachments'
import { briefAnswer } from '../agent/brief'
import { sessionStatesFolder } from '../agent/session-states'
import { inSteps, MaskedRecords } from '../agent/session/masked-records'
import { cutMasked, cutToLimits, EVENT_SHAPE, historyMaskers, type HistoryMasker, type HistoryMasking, type HistoryShape } from '../agent/session/masking'
import { historyTitles } from '../asks/session-titles'
import { HiddenSubagents } from '../claude-home/hidden-subagents'
import { ClaudeHomeRegistry, oneLineTitle, processGoneNow, rootPath, type ClaudeHomeChange, type ClaudeHomeWatch, type RegistryRoot } from '../claude-home/registry'
import { SEARCH_LIMITS, TranscriptSearch, type VendorThreads } from '../claude-home/search'
import { appAgentIndex, SubagentReader, subagentTranscriptPath } from '../claude-home/subagents'
import { readLinesBefore, readNewLines, type FileEnd, type TailCursor } from '../claude-home/tail'
import { FIND_LIMITS, findInTranscript } from '../claude-home/transcript-find'
import { ClientHolders, clientOf, type Client, type ClientId } from '../clients'
import { isRemoteCall, projectRootOf } from '../link/caller'
import { LINK_MAX_PAYLOAD } from '../link/messages'
import { projectStore } from '../projects/store'
import { pushHandlers } from '../push/handlers'
import { appPush, type PushScheduler } from '../push/scheduler'
import { followTranscripts, LIVE_TOPIC, touchSession, pushedTranscript, transcriptTopics } from '../push/transcripts'
import type { MaskedSession } from '../masking/store'
import { claudeHomeFolders } from '../storage/vendor-homes'
import { transcriptSessionId } from '../usage/transcript-index/agents'
import { localTurnIndex, NO_TURN, type AgentTurnPort } from '../usage/transcript-index/turns'
import { appCodexTurns, NO_CODEX_TURNS, type CodexTurnReader } from '../vendors/codex/history'
import { appCodexSessions, codexTranscriptAnswer, NO_CODEX_SESSIONS, type CodexSessions } from '../vendors/codex/sessions-on-canvas'
import { appCodexSubagents, NO_CODEX_SUBAGENTS, type CodexSubagents } from '../vendors/codex/subagents'
import {
  claudeHomeAgentTurn,
  claudeHomeAgentTurnPushed,
  claudeHomeCancelTranscript,
  claudeHomeChanged,
  claudeHomeClose,
  claudeHomeHiddenSubagents,
  claudeHomeHideSubagents,
  claudeHomeLive,
  claudeHomeLivePushed,
  claudeHomeSearch,
  claudeHomeSessions,
  claudeHomeShowSubagents,
  claudeHomeSubagents,
  claudeHomeSubagentsPushed,
  claudeHomeSubagentTranscript,
  claudeHomeTranscript,
  claudeHomeTranscriptFind,
  claudeHomeUnwatchAgentTurn,
  claudeHomeUnwatchLive,
  claudeHomeUnwatchSubagents,
  claudeHomeWatchAgentTurn,
  claudeHomeWatchLive,
  claudeHomeWatchSubagents,
  CODEX_ELSEWHERE_MAX,
  subagentsPatchOf,
  type AgentTurnAnswer,
  type SubagentsPatch,
  type TurnQuestion,
  type HistorySession,
  type LiveSession,
} from '../../shared/ipc/claude-home'
import type { AgentEvent } from '../../shared/agent/events'
import type { MaskedValues } from '../../shared/masking/shown'
import { findNeedle } from '../../shared/transcript/find'
import { forkableEvents, mainThreadEvents, parseTranscriptLine, timedEvent, type TranscriptEntry } from '../../shared/transcript/parse'
import { SHORT_MAX, SUMMARY_MAX, summaryLine, TEXT_MAX, type SubagentFile, type SubagentInfo, type SubagentSignal } from '../../shared/transcript/subagents'
import { isVendorId, UNNAMED_VENDOR, type VendorId } from '../../shared/vendors/vendor'
import { findVerdict } from '../../shared/workflow/verdict.mjs'
import { defineHandler, emit, type HandlerModule } from './index'

/** The client the subscriptions serve (src/main/clients.ts); tests pass a fake. */
export type Subscriber = Client

/** Who gets the live Sessions of a Project each time a watcher reads them. */
export type LiveSessionsListener = (projectRoot: string, live: readonly LiveSession[]) => void

/** The app's listeners of live Sessions (src/main/notify.ts adds one). */
export const liveSessionListeners = new Set<LiveSessionsListener>()

/** How long a change of the registry takes to be told: its watcher's poll and debounce (src/main/claude-home/registry.ts). */
const REGISTRY_LAG_MS = 400

/** What a watcher of the registry saw changed, for the subscriptions of `push`. */
export function touchChange(push: PushScheduler, change: ClaudeHomeChange): void {
  if (change.sessions) push.touch(LIVE_TOPIC, { lagMs: REGISTRY_LAG_MS })
  for (const sessionId of change.transcripts) touchSession(push, sessionId, REGISTRY_LAG_MS)
}

/** Keeps one watcher per (client, Project) and forwards its changes to that client. */
export class ClaudeHomeSubscriptions {
  private readonly watches = new Map<string, Promise<ClaudeHomeWatch | undefined>>()
  /** The client holding each id leaves its watchers when it is destroyed or another client takes its id. */
  private readonly holders = new ClientHolders((id) => void this.unsubscribeAll(id))

  constructor(
    private readonly registry: ClaudeHomeRegistry,
    private readonly listeners: ReadonlySet<LiveSessionsListener> = liveSessionListeners,
    private readonly push: PushScheduler = appPush,
  ) {}

  /**
   * Reads the Project's live Sessions for the listeners; nothing when there are none. They get
   * the resolved root in the spelling that names its folders, not a real path, so one Project is
   * one key for the notifications (src/main/notify.ts) whichever client watches it.
   */
  private reportLive(root: RegistryRoot): void {
    if (this.listeners.size === 0) return
    const projectRoot = rootPath(root)
    this.registry.live(root).then(
      (live) => {
        for (const listener of this.listeners) {
          try {
            listener(projectRoot, live)
          } catch (error) {
            console.warn('[claude-home] a live Sessions listener failed', error)
          }
        }
      },
      (error: unknown) => console.warn(`[claude-home] could not read the live Sessions of ${projectRoot}`, error),
    )
  }

  /**
   * Starts watching `projectRoot` for `subscriber` unless it already does or the client is gone.
   * `asSent` is the root as the client spelled it: its `claudeHome.changed` carries that spelling
   * and `unsubscribe` takes it, since the window looks the root up by its own string. On Windows
   * the window keeps git's `C:/…` while path.resolve gives `C:\…` (worfy-windows ticket 57).
   */
  async subscribe(subscriber: Subscriber, projectRoot: RegistryRoot, asSent = rootPath(projectRoot)): Promise<void> {
    // First: a new client under an old one's id takes the id over, ending the old one's watchers.
    // A destroyed client is not held: it never emits 'destroyed' again, its watcher would never be
    // closed, and a late call of an old client must not take the id back from a new one.
    if (!this.holders.hold(subscriber)) return
    // By the client's spelling: two spellings of one root get a watcher each, each event in its own.
    const key = `${subscriber.id}\0${asSent}`
    if (!this.watches.has(key)) {
      const started: Promise<ClaudeHomeWatch | undefined> = this.registry
        .watch(projectRoot, (change) => {
          if (change.sessions) this.reportLive(projectRoot)
          touchChange(this.push, change)
          if (subscriber.isDestroyed()) return
          try {
            emit(subscriber, claudeHomeChanged, { projectRoot: asSent, ...change })
          } catch (error) {
            console.error('[claude-home] could not send a change', error)
          }
        })
        .then(async (watch) => {
          await watch.ready
          this.reportLive(projectRoot)
          return watch
        })
        .catch((error: unknown) => {
          console.error(`[claude-home] could not watch ${rootPath(projectRoot)}`, error)
          // Only this watcher's entry: the key may hold a later subscription by now.
          if (this.watches.get(key) === started) this.watches.delete(key)
          return undefined
        })
      this.watches.set(key, started)
    }
    await this.watches.get(key)
  }

  /** Stops watching the root spelled `asSent` for one client; false when it was not watching. */
  async unsubscribe(subscriberId: ClientId, asSent: string): Promise<boolean> {
    const key = `${subscriberId}\0${asSent}`
    const watch = this.watches.get(key)
    if (watch === undefined) return false
    this.watches.delete(key)
    await (await watch)?.close()
    return true
  }

  /** Number of watchers open now; for tests. */
  get size(): number {
    return this.watches.size
  }

  async unsubscribeAll(subscriberId: ClientId): Promise<void> {
    const prefix = `${subscriberId}\0`
    const closing: Promise<void>[] = []
    for (const [key, watch] of this.watches) {
      if (!key.startsWith(prefix)) continue
      this.watches.delete(key)
      closing.push(watch.then((started) => started?.close()))
    }
    await Promise.all(closing)
  }

  async closeAll(): Promise<void> {
    await Promise.all(this.holders.ids().map((id) => this.unsubscribeAll(id)))
  }
}

/** How often a tree read from a Vendor's process is read again while a Subagent of it runs (ticket 34). */
const TREE_AGAIN_MS = 5_000

const anyRunning = (tree: readonly SubagentInfo[]): boolean => tree.some((info) => info.status === 'running' || anyRunning(info.children))

/** What `claudeHome.subagents` answers for a Session it found. */
export interface SubagentsAnswer {
  found: boolean
  signals: SubagentSignal[]
  files: SubagentFile[]
  truncated?: boolean
  /** When the Session's running process started (ADR-0085); kept when the answer is cut. */
  processStartedAt?: number
  /** The tree of a Codex Session, built in main (ticket 34); `signals` and `files` are empty then. */
  tree?: SubagentInfo[]
}

/**
 * The most an answer of `claudeHome.subagents` to a Linked machine may take: a link connection
 * carries LINK_MAX_PAYLOAD bytes in one message, and the frame around the answer takes a little of it.
 */
export const SUBAGENTS_LINK_BYTES = LINK_MAX_PAYLOAD - 64 * 1024

/**
 * Each longer text of a result or an answer is cut to these lengths in turn until the answer fits;
 * the last cut keeps only the line the tree shows of it (summaryLine, src/shared/transcript/subagents.ts).
 * An emptied text would stand in front of the one-line summary there, and the tree would lose it.
 */
const TEXT_CUTS = [1000, 200, 'summary line'] as const
type TextCut = (typeof TEXT_CUTS)[number]

function cutText<T extends string | null>(text: T, length: TextCut): T {
  if (text === null) return text
  // A text without such a line (only marks or spaces) keeps its first 200 characters rather than none.
  if (length === 'summary line') return (summaryLine(text) ?? text.slice(0, 200)) as T
  return (text.length <= length ? text : text.slice(0, length)) as T
}

function cutSignal(signal: SubagentSignal, length: TextCut): SubagentSignal {
  if (signal.kind === 'result') return { ...signal, text: cutText(signal.text, length) }
  if (signal.kind === 'finished') return { ...signal, result: cutText(signal.result, length) }
  return signal
}

function cutFile(file: SubagentFile, length: TextCut): SubagentFile {
  return {
    ...file,
    finalText: cutText(file.finalText, length),
    signals: file.signals.map((signal) => cutSignal(signal, length)),
    workflow: file.workflow === null ? null : { ...file.workflow, result: cutText(file.workflow.result, length) },
  }
}

/** The UTF-8 bytes of the JSON of each signal and file, by the object: one that did not change is not written again. */
const itemBytes = new WeakMap<object, number>()

/** The UTF-8 bytes of the JSON of `items` as an array: the bytes of each, and a comma between two. */
function listBytes(items: readonly object[]): number {
  let bytes = items.length === 0 ? 0 : items.length - 1
  for (const item of items) {
    let each = itemBytes.get(item)
    if (each === undefined) itemBytes.set(item, (each = Buffer.byteLength(JSON.stringify(item))))
    bytes += each
  }
  return bytes
}

/**
 * The UTF-8 bytes of the JSON of `answer`, as Buffer.byteLength(JSON.stringify(answer)) counts them: the rest of the
 * answer with empty lists, and the bytes of each list's items in their place (worfy-polish ticket 247).
 */
function bytesOf(answer: SubagentsAnswer): number {
  const { signals, files, ...rest } = answer
  return Buffer.byteLength(JSON.stringify({ ...rest, signals: [], files: [] })) + listBytes(signals) + listBytes(files)
}

/** Each signal and file cut to each length, by the object: what a read made of an item that did not change is reused. */
const cutItems = new Map<TextCut, WeakMap<object, object>>()

function cutOnce<T extends object>(item: T, length: TextCut, cut: (item: T, length: TextCut) => T): T {
  let ofLength = cutItems.get(length)
  if (ofLength === undefined) cutItems.set(length, (ofLength = new WeakMap()))
  let made = ofLength.get(item) as T | undefined
  if (made === undefined) ofLength.set(item, (made = cut(item, length)))
  return made
}

/**
 * The answer of `claudeHome.subagents`, made to fit in `maxBytes` (worfy-link ticket 33): a Session
 * with a large tree of Subagents gave an answer larger than a link connection carries, and the
 * Linked machine got an error instead of the tree. The texts of results and answers are cut first,
 * down to the one line the tree shows of each; every signal and file stays, so the tree
 * is whole.
 * `truncated` says the answer was shortened. An answer that fits is returned as it is.
 */
export function fitSubagentsAnswer(answer: SubagentsAnswer, maxBytes: number): SubagentsAnswer {
  const work = fitted(answer, maxBytes)
  for (;;) {
    const next = work.next()
    if (next.done === true) return next.value
  }
}

/** The work of fitSubagentsAnswer; it stands still after each signal and file, for a turn of the event loop between them (inSteps). */
function* fitted(answer: SubagentsAnswer, maxBytes: number): Generator<void, SubagentsAnswer> {
  /** Counts the bytes of each item, so that the sum of them all is one look at each. */
  function* measured(items: readonly object[]): Generator<void> {
    for (const item of items) {
      listBytes([item])
      yield
    }
  }
  function* cutTo<T extends object>(items: readonly T[], length: TextCut, by: (item: T, length: TextCut) => T): Generator<void, T[]> {
    const out: T[] = []
    for (const item of items) {
      out.push(cutOnce(item, length, by))
      yield
    }
    return out
  }
  const fits = function* (each: SubagentsAnswer): Generator<void, boolean> {
    yield* measured(each.signals)
    yield* measured(each.files)
    return bytesOf(each) <= maxBytes
  }
  if (yield* fits(answer)) return answer
  let cut: SubagentsAnswer = answer
  for (const length of TEXT_CUTS) {
    cut = { ...answer, signals: yield* cutTo(answer.signals, length, cutSignal), files: yield* cutTo(answer.files, length, cutFile), truncated: true }
    if (yield* fits(cut)) return cut
  }
  // shortcut: with only one line of each text left the oldest half of the signals and of the files is left out until the answer fits, so the oldest Subagents leave the tree; redo with pages of the answer when a Session of so many Subagents (tens of thousands) is seen.
  while (bytesOf(cut) > maxBytes && (cut.signals.length > 0 || cut.files.length > 0)) {
    cut = { ...cut, signals: cut.signals.slice(Math.ceil(cut.signals.length / 2)), files: cut.files.slice(Math.ceil(cut.files.length / 2)) }
  }
  return cut
}

/** How often the processes of the live Sessions shown are looked for: one that was killed changes no file. */
export const PROCESS_CHECK_MS = 2_000

/**
 * The live Sessions each subscription of `push` last answered: a Session that started, ended or was resumed has its
 * Subagents read again (they are cut off with its process, ADR-0085), and so has one whose process is gone. One timer
 * looks for the processes, while something is subscribed.
 */
export class LiveProcesses {
  private readonly shown = new Map<object, readonly LiveSession[]>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly push: PushScheduler,
    private readonly gone: (pid: number) => boolean = processGoneNow,
  ) {}

  /** Subscription `key` answers `live`. */
  note(key: object, live: readonly LiveSession[]): void {
    const idOf = ({ sessionId, pid, startedAt }: LiveSession): string => JSON.stringify([sessionId, pid, startedAt])
    const known = this.shown.get(key)
    this.shown.set(key, live)
    this.timer ??= setInterval(() => this.check(), PROCESS_CHECK_MS).unref()
    if (known === undefined) return
    const before = new Map(known.map((session) => [idOf(session), session.sessionId]))
    const after = new Map(live.map((session) => [idOf(session), session.sessionId]))
    for (const [id, sessionId] of before) if (!after.has(id)) touchSession(this.push, sessionId)
    for (const [id, sessionId] of after) if (!before.has(id)) touchSession(this.push, sessionId)
  }

  /** Subscription `key` ended. */
  forget(key: object): void {
    this.shown.delete(key)
    if (this.shown.size > 0 || this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  private check(): void {
    for (const [key, live] of this.shown) {
      const ended = live.filter(({ pid }) => this.gone(pid))
      if (ended.length === 0) continue
      this.shown.set(key, live.filter((session) => !ended.includes(session)))
      for (const { sessionId } of ended) touchSession(this.push, sessionId)
      this.push.touch(LIVE_TOPIC)
    }
  }
}

interface TranscriptRead {
  cursor?: TailCursor | undefined
  maxBytes?: number | undefined
  back?: { bytes: number; before?: TailCursor | undefined } | undefined
  /** Of a read of the end: where the file ended at the caller's last one. */
  known?: FileEnd | undefined
  signal?: AbortSignal | undefined
}

/**
 * The answer of `claudeHome.transcript` and `claudeHome.subagentTranscript` for the file at
 * `path`: forward from `cursor`, or the window `back` names, read from the end. `events` picks the
 * events a line's entries give; each keeps the offset of its line in `offsets`.
 */
async function readTranscript(path: string, read: TranscriptRead, events: (entries: TranscriptEntry[]) => AgentEvent[]) {
  const parse = (lines: readonly string[], lineOffsets: readonly number[]) => {
    const all: AgentEvent[] = []
    const offsets: number[] = []
    lines.forEach((line, at) => {
      // An image of a user message is named by the hash of its copy; its bytes stay here (worfy-ui ticket 28).
      // shortcut: the hash is computed again on each read, in main: about 1.7 ms per 3 MB image (30 such images, about 50 ms, measured 2026-10-25), redo with a cache by file and line offset when a read of a transcript with many large images holds main up noticeably.
      for (const each of events(parseTranscriptLine(line, { imageRef }))) {
        all.push(each)
        offsets.push(lineOffsets[at] ?? 0)
      }
    })
    return { events: all, offsets }
  }
  if (read.back !== undefined) {
    const chunk = await readLinesBefore(path, {
      windowBytes: read.back.bytes,
      ...(read.back.before ? { before: read.back.before } : read.known ? { known: read.known } : {}),
      ...(read.signal ? { signal: read.signal } : {}),
    })
    const end = read.back.before === undefined && chunk.end !== null ? { end: chunk.end } : {}
    return { found: true, ...parse(chunk.lines, chunk.offsets), cursor: chunk.cursor, reset: chunk.reset, more: false, earlier: chunk.start, ...end, ...(chunk.unchanged ? { unchanged: true } : {}) }
  }
  const chunk = await readNewLines(path, read.cursor, read.maxBytes === undefined ? {} : { maxBytes: read.maxBytes })
  return { found: true, ...parse(chunk.lines, chunk.offsets), cursor: chunk.cursor, reset: chunk.reset, more: chunk.more }
}

/** The Session `sessionId` of a Vendor a hit or a history entry names: an unknown name (a later worfy's) reads as Claude Code's. */
const sessionOf = (vendor: string | undefined, sessionId: string): MaskedSession => ({ vendor: vendor !== undefined && isVendorId(vendor) ? vendor : UNNAMED_VENDOR, id: sessionId })

/** `answer` with its events masked by the masker of `session`; as it is without `maskers` (a window's call). */
function maskedEvents<T extends { events: AgentEvent[] }>(maskers: ((session: MaskedSession) => HistoryMasker) | null, session: MaskedSession, answer: T): T {
  if (maskers === null) return answer
  const masker = maskers(session)
  const events = masker.masked(answer.events, EVENT_SHAPE)
  masker.save()
  return { ...answer, events }
}

/**
 * A Subagent signal (src/shared/transcript/subagents.ts): its kind, ids and type stay; a result, a description, a name,
 * a summary and the status a task-notification wrote are the agent's text, cut back to the signal schema's limits.
 */
const SIGNAL_SHAPE: HistoryShape = {
  keep: new Set(['kind', 'toolUseId', 'parentToolUseId', 'agentId', 'subagentType', 'model']),
  limits: { text: TEXT_MAX, result: TEXT_MAX, description: SHORT_MAX, name: SHORT_MAX, status: SHORT_MAX, summary: SHORT_MAX },
}

/** A Subagent's files: its last answer and its workflow run's result are text; `meta` keeps its ids and type. */
const FILE_SHAPE: HistoryShape = {
  keep: new Set(['agentId', 'model']),
  limits: { finalText: TEXT_MAX },
  nested: {
    meta: { keep: new Set(['agentType', 'model', 'toolUseId', 'parentAgentId', 'requestShape']), limits: { description: SHORT_MAX, name: SHORT_MAX } },
    signals: SIGNAL_SHAPE,
    workflow: { keep: new Set(['runId', 'label', 'phase', 'end']), limits: { result: TEXT_MAX } },
  },
}

/**
 * The line the tree shows of a text the reader keeps whole, made after masking: its first line without Markdown marks
 * (summaryLine), cut as summaryLine cuts it — to SUMMARY_MAX, its last character `…` — but never inside a placeholder;
 * null when it has no such line. A value whose spelling the line would change (`_` at its ends, a line break inside)
 * is masked whole first.
 */
const shownLine = (text: string): string | null => {
  const line = summaryLine(text, Infinity)
  return line === null ? null : line.length > SUMMARY_MAX ? `${cutMasked(line, SUMMARY_MAX - 1)}…` : line
}

/**
 * A Subagent of a tree read from a Vendor (Codex): a description, a name and a summary are text, the task and the
 * answer kept whole by the reader (src/main/vendors/codex/subagents.ts) — the summary is the answer's line after a
 * lead-in before its verdict; its children are the same.
 */
const INFO_SHAPE: HistoryShape = {
  keep: new Set(['id', 'agentId', 'toolUseId', 'parentAgentId', 'subagentType', 'model', 'status', 'verdict']),
  limits: { name: SHORT_MAX, description: shownLine, summary: (text) => shownLine(findVerdict(text)?.text ?? text) },
  nested: {
    get children(): HistoryShape {
      return INFO_SHAPE
    },
  },
}

/** The cut of each signal and file a reader gave, by the object and its shape (cutEach). */
const cuts = new WeakMap<HistoryShape, WeakMap<object, unknown>>()

/**
 * Each item of `items` cut to the limits of `shape`, as cutToLimits cuts the array: an item cut before is not cut again
 * (worfy-polish ticket 216). The reader gives a Subagent that did not change as the object it gave before
 * (src/main/claude-home/subagents.ts), so a read with one Subagent changed cuts that one, and its answer holds the same
 * objects as the last one everywhere else: the push scheduler compares it with the last one at the cost of a look at each.
 */
function cutEach<T extends object>(items: readonly T[], shape: HistoryShape): T[] {
  let ofShape = cuts.get(shape)
  if (ofShape === undefined) cuts.set(shape, (ofShape = new WeakMap()))
  const kept = ofShape
  return items.map((item) => {
    let cut = kept.get(item) as T | undefined
    if (cut === undefined) kept.set(item, (cut = cutToLimits(item, shape)))
    return cut
  })
}

/** `answer` of `claudeHome.subagents` for a window of this Machine: its texts cut to their limits. The readers keep them whole (src/shared/transcript/subagents.ts). */
function cutSubagents(answer: SubagentsAnswer): SubagentsAnswer {
  return {
    ...answer,
    signals: cutEach(answer.signals, SIGNAL_SHAPE),
    files: cutEach(answer.files, FILE_SHAPE),
    ...(answer.tree === undefined ? {} : { tree: cutToLimits(answer.tree, INFO_SHAPE) }),
  }
}

/**
 * `title` of the Session `sessionId` of `vendor` — kept whole by the history (wholeTitle) — masked by that Session's
 * masker, then cut as the lists show it (oneLineTitle); without `maskers` (a window of this Machine) only cut.
 */
function maskedTitle(maskers: ((session: MaskedSession) => HistoryMasker) | null, vendor: string | undefined, sessionId: string, title: string): string {
  if (maskers === null) return oneLineTitle(title, cutMasked)
  const masker = maskers(sessionOf(vendor, sessionId))
  const masked = masker.text(title)
  masker.save()
  return oneLineTitle(masked, cutMasked)
}

/**
 * Builds the handler list over a registry; the default export uses the real Claude home. A call
 * from a Linked machine names the root of a Project of `projects` or one of its worktrees
 * (src/main/link/caller.ts), and gets the history masked by `historyMasking` (worfy-prompt-privacy
 * ticket 10; null: as it is).
 */
export function claudeHomeHandlers(
  registry: ClaudeHomeRegistry,
  subscriptions = new ClaudeHomeSubscriptions(registry),
  subagents = new SubagentReader(),
  projects: () => readonly { readonly path: string }[] = () => projectStore().list(),
  search: TranscriptSearch | undefined = undefined,
  hidden = new HiddenSubagents((projectId) => projectStore().dataDir(projectStore().get(projectId).id)),
  codex: CodexSessions = NO_CODEX_SESSIONS,
  codexSubagents: CodexSubagents = NO_CODEX_SUBAGENTS,
  push: PushScheduler = appPush,
  historyMasking: () => Promise<HistoryMasking | null> = async () => null,
  turns: AgentTurnPort = localTurnIndex,
  codexTurns: CodexTurnReader = NO_CODEX_TURNS,
): HandlerModule {
  const notFound = { found: false, events: [], cursor: { offset: 0, fileId: null }, reset: false, more: false }
  /**
   * The maskers of the history of the Sessions of `root` for a call from a Linked machine; null for a window's. Each is
   * made after the read it masks, and masks and saves at once (HistoryMasker).
   */
  const maskersFor = async (event: { readonly sender?: unknown }, root: RegistryRoot): Promise<((session: MaskedSession) => HistoryMasker) | null> => {
    if (!isRemoteCall(event)) return null
    const masking = await historyMasking()
    return masking === null ? null : historyMaskers(masking, rootPath(root))
  }
  /**
   * The real values the chat of a window shows in place of the placeholders of Session `sessionId`, for its Find
   * (worfy-polish ticket 524); undefined for a Linked machine, which is shown none. A table that cannot be read shows
   * none in the chat either (agent.maskingTable).
   */
  const shownValues = async (event: { readonly sender?: unknown }, sessionId: string): Promise<MaskedValues | undefined> => {
    if (isRemoteCall(event)) return undefined
    const masking = await historyMasking()
    try {
      return masking?.store.values?.({ vendor: 'claude', id: sessionId })
    } catch {
      return undefined
    }
  }
  // The search reads the Codex threads the last list of the Project's Codex Sessions named, never asking for a list itself.
  const codexThreads: VendorThreads = { vendor: 'codex', cached: (root) => codex.cached(root), transcript: (root, id) => codex.transcript(root, id) }
  const finder = search ?? new TranscriptSearch(registry, SEARCH_LIMITS, [codexThreads])
  /**
   * The resolved root. For a call from a Linked machine, also the real path its check answers:
   * git runs there, so a link swapped in after the check does not lead it elsewhere, while the
   * Claude home folders are still found by the resolved spelling (RegistryRoot). A Linked machine
   * names a Project root or one of its worktrees, not any folder inside: a Claude home folder name
   * stands for several paths (src/main/link/caller.ts, projectRootOf), and its root is judged
   * strictly. A window's root is `local` (RegistryRoot).
   */
  const rootOf = async (projectRoot: string, event: { readonly sender?: unknown }): Promise<RegistryRoot> => {
    const root = resolve(projectRoot)
    if (!isRemoteCall(event)) return { path: root, local: true }
    const checked = await projectRootOf(event, root, projects, (at) => registry.worktrees(at), 'the Project root')
    return { path: root, gitAt: checked }
  }
  /**
   * The live Sessions of a terminal, for a Linked machine each with its name masked by its table, as its title in the
   * history is (worfy-polish ticket 290): the name is the person's, or one Claude Code made of the first prompt.
   */
  const liveFor = (maskers: ((session: MaskedSession) => HistoryMasker) | null, live: LiveSession[]): LiveSession[] => {
    if (maskers === null) return live
    return live.map((session) => {
      if (session.name === undefined) return session
      const masker = maskers(sessionOf('claude', session.sessionId))
      const name = masker.text(session.name)
      masker.save()
      return { ...session, name }
    })
  }
  const liveOf = async (projectRoot: string, event: { readonly sender?: unknown }): Promise<{ live: LiveSession[] }> => {
    const root = await rootOf(projectRoot, event)
    const maskers = await maskersFor(event, root)
    return { live: liveFor(maskers, await registry.live(root)) }
  }
  /** The masked Subagents of the Sessions Linked machines look at. */
  const maskedRecords = new MaskedRecords()
  /**
   * `answer` of `claudeHome.subagents` for a Linked machine, a computer and a phone alike: its texts masked by the table of
   * `session`, then cut to their limits, and the whole fitted to what a link connection carries (LINK_MAX_PAYLOAD). In steps,
   * and a Subagent that did not change is not masked again (MaskedRecords, worfy-polish ticket 619).
   */
  const subagentsForLinked = async (root: RegistryRoot, session: MaskedSession, answer: SubagentsAnswer): Promise<SubagentsAnswer> => {
    const masking = await historyMasking()
    if (masking === null) return inSteps(fitted(cutSubagents(answer), SUBAGENTS_LINK_BYTES))
    const lists = [
      { records: answer.signals, shape: SIGNAL_SHAPE },
      { records: answer.files, shape: FILE_SHAPE },
      { records: answer.tree ?? [], shape: INFO_SHAPE },
    ]
    const [signals, files, tree] = await maskedRecords.masked(session, rootPath(root), () => historyMaskers(masking, rootPath(root)), lists)
    // Each record has the fields it had.
    const masked: SubagentsAnswer = { ...answer, signals: signals as SubagentSignal[], files: files as SubagentFile[], ...(answer.tree === undefined ? {} : { tree: tree as SubagentInfo[] }) }
    return inSteps(fitted(masked, SUBAGENTS_LINK_BYTES))
  }
  const subagentsOf = async (root: RegistryRoot, sessionId: string, path: string | null, caller: { readonly sender?: unknown }): Promise<SubagentsAnswer> => {
    let vendor: VendorId = 'claude'
    let answer: SubagentsAnswer
    if (path !== null) answer = { found: true, ...(await subagents.session(path)) }
    else {
      // A Codex thread of the Project: only one the last list of its Codex Sessions named.
      const tree = await codexSubagents.tree(rootPath(root), sessionId)
      if (tree === null) return { found: false, signals: [], files: [] }
      vendor = 'codex'
      answer = { found: true, signals: [], files: [], tree }
    }
    return isRemoteCall(caller) ? subagentsForLinked(root, { vendor, id: sessionId }, answer) : cutSubagents(answer)
  }
  /** The reads under way that may be canceled, by client and name. */
  const reads = new Map<string, AbortController>()
  const readName = (event: { readonly sender?: unknown }, read: string): string => `${String(clientOf(event)?.id)}\0${read}`
  const processes = new LiveProcesses(push)
  const livePush = pushHandlers<{ projectRoot: string }, { live: LiveSession[] }>(push, {
    channel: claudeHomeWatchLive.name,
    source: ({ projectRoot }, caller) => {
      const key = {}
      let open = true
      return {
        topics: [LIVE_TOPIC],
        read: async () => {
          const answer = await liveOf(projectRoot, caller)
          if (open) processes.note(key, answer.live)
          return answer
        },
        allowed: () => rootOf(projectRoot, caller),
        closed: () => {
          open = false
          processes.forget(key)
        },
      }
    },
    send: (target, input, update) => emit(target, claudeHomeLivePushed, { ...input, ...update }),
  })
  const subagentsPush = pushHandlers<{ projectRoot: string; sessionId: string }, SubagentsAnswer, SubagentsPatch>(push, {
    channel: claudeHomeWatchSubagents.name,
    source: ({ projectRoot, sessionId }, caller) => {
      const transcript = pushedTranscript((root) => registry.transcriptPath(root, sessionId), () => registry.severalFolders())
      return {
        topics: transcriptTopics(sessionId),
        read: async (fresh) => {
          const root = await rootOf(projectRoot, caller)
          return subagentsOf(root, sessionId, await transcript.path(root, fresh), caller)
        },
        allowed: () => rootOf(projectRoot, caller),
        pace: ({ tree, processStartedAt }) => {
          // A tree read from a Vendor's process: no file tells of it, and each read starts the process. So it is read again
          // only while a Subagent of it runs, and when a window asks.
          if (tree !== undefined) return { safetyMs: Infinity, ...(anyRunning(tree) ? { againMs: TREE_AGAIN_MS } : {}) }
          // The process of the Session runs: a Subagent in the background writes while the Session's own transcript rests.
          return processStartedAt === undefined ? { safetyMs: transcript.safetyMs() } : {}
        },
      }
    },
    send: (target, input, update) => emit(target, claudeHomeSubagentsPushed, { ...input, ...update }),
    // A Subagent that did not change is the object the window was given before (cutEach): it goes as its index. So it is
    // for a Linked machine that takes patches (MaskedRecords, and fitSubagentsAnswer's cut by the object).
    patches: { of: subagentsPatchOf, send: (target, input, patch) => emit(target, claudeHomeSubagentsPushed, { ...input, ...patch }) },
  })
  /**
   * An old turn of a Session (worfy-agent-turn ticket 04): a Claude Code Session's read where the transcript index runs
   * (`turns`, its worker in the app), so this thread parses no file of it; a Codex Session's — only one the last list of
   * its Codex Sessions named — from a short `codex app-server`, only when `askCodex` (a window asked: at the opening of the
   * turn, and again while it is open and the thread changed).
   */
  const turnOf = async (root: RegistryRoot, sessionId: string, question: TurnQuestion, path: string | null, askCodex: boolean): Promise<AgentTurnAnswer> => {
    // The folder of the journals of states is named here: in the worker, dataRoot knows no build kind (setBuildKind runs in main).
    if (path !== null) return turns.agentTurn(path, question, sessionStatesFolder())
    if (!askCodex || !codex.cached(rootPath(root)).some((session) => session.id === sessionId)) return NO_TURN
    return codexTurns.turn(sessionId, question)
  }
  // The scheduler sends a key at most once a GAP_MS (src/main/push/scheduler.ts): a turn that runs is pushed at most once a second.
  const turnPush = pushHandlers<{ projectRoot: string; sessionId: string; turn: TurnQuestion }, AgentTurnAnswer>(push, {
    channel: claudeHomeWatchAgentTurn.name,
    source: ({ projectRoot, sessionId, turn }, caller) => {
      const transcript = pushedTranscript((root) => registry.transcriptPath(root, sessionId), () => registry.severalFolders())
      return {
        topics: transcriptTopics(sessionId),
        read: async (fresh) => {
          const root = await rootOf(projectRoot, caller)
          return turnOf(root, sessionId, turn, await transcript.path(root, fresh), false)
        },
        allowed: () => rootOf(projectRoot, caller),
        pace: () => ({ safetyMs: transcript.safetyMs() }),
      }
    },
    send: (target, input, update) => emit(target, claudeHomeAgentTurnPushed, { ...input, ...update }),
  })
  return [
    defineHandler(claudeHomeSessions, async ({ projectRoot }, { event }) => {
      const root = await rootOf(projectRoot, event)
      // Watch first, read second: a change made while the files are read still produces an event.
      const client = clientOf(event)
      if (client) await subscriptions.subscribe(client, root, projectRoot)
      // The Codex part never waits: its ask starts here, in the background, and the answer takes what
      // Codex had given by the time the Claude home was read (src/main/vendors/codex/sessions-on-canvas.ts).
      codex.sessions(rootPath(root))
      const maskers = await maskersFor(event, root)
      const claude = await registry.sessions(root)
      const codexAnswer = codex.sessions(rootPath(root))
      // A title is the first prompt when the Session has no other: for a Linked machine, masked by its Session's table.
      const titled = (history: HistorySession[]): HistorySession[] =>
        history.map((session) => (session.title === undefined ? session : { ...session, title: maskedTitle(maskers, session.vendor, session.sessionId, session.title) }))
      const live = liveFor(maskers, claude.live)
      const elsewhere = codexAnswer.loading ? null : ((await codex.elsewhere?.(rootPath(root))) ?? null)
      // It names a folder of this Machine: masked for a Linked machine by the settings of the Project, for it is of no Session.
      const said = elsewhere === null ? {} : { codexElsewhere: maskers === null ? elsewhere : cutMasked(maskers(sessionOf('codex', '')).text(elsewhere), CODEX_ELSEWHERE_MAX) }
      if (!codexAnswer.available && codexAnswer.sessions.length === 0) return { ...claude, live, history: titled(claude.history), ...said }
      const history = [...claude.history, ...codexAnswer.sessions].sort((a, b) => b.modifiedAt - a.modifiedAt || a.sessionId.localeCompare(b.sessionId))
      return { ...claude, live, history: titled(history), ...(codexAnswer.available ? { codex: true } : {}), ...(codexAnswer.loading ? { codexLoading: true } : {}), ...said }
    }),
    defineHandler(claudeHomeLive, ({ projectRoot }, { event }) => liveOf(projectRoot, event)),
    defineHandler(claudeHomeWatchLive, livePush.watch),
    defineHandler(claudeHomeUnwatchLive, livePush.unwatch),
    defineHandler(claudeHomeClose, async ({ projectRoot }, { event }) => {
      const client = clientOf(event)
      return { closed: client ? await subscriptions.unsubscribe(client.id, projectRoot) : false }
    }),
    defineHandler(claudeHomeTranscript, async ({ projectRoot, sessionId, brief, ...read }, { event }) => {
      const root = await rootOf(projectRoot, event)
      const maskers = await maskersFor(event, root)
      const path = await registry.transcriptPath(root, sessionId)
      if (path !== null) return briefAnswer(maskedEvents(maskers, { vendor: 'claude', id: sessionId }, await readTranscript(path, read, forkableEvents)), brief)
      // A Codex thread of the Project: only one the last list of its Codex Sessions named.
      const events = await codex.transcript(rootPath(root), sessionId)
      return events === null ? notFound : briefAnswer(maskedEvents(maskers, { vendor: 'codex', id: sessionId }, codexTranscriptAnswer(events, read)), brief)
    }),
    defineHandler(claudeHomeSubagents, async ({ projectRoot, sessionId }, { event }) => {
      const root = await rootOf(projectRoot, event)
      return subagentsOf(root, sessionId, await registry.transcriptPath(root, sessionId), event)
    }),
    defineHandler(claudeHomeWatchSubagents, subagentsPush.watch),
    defineHandler(claudeHomeUnwatchSubagents, subagentsPush.unwatch),
    defineHandler(claudeHomeAgentTurn, async ({ projectRoot, sessionId, turn }, { event }) => {
      const root = await rootOf(projectRoot, event)
      return turnOf(root, sessionId, turn, await registry.transcriptPath(root, sessionId), true)
    }),
    defineHandler(claudeHomeWatchAgentTurn, turnPush.watch),
    defineHandler(claudeHomeUnwatchAgentTurn, turnPush.unwatch),
    defineHandler(claudeHomeHiddenSubagents, ({ projectId }) => hidden.list(projectId)),
    defineHandler(claudeHomeHideSubagents, ({ projectId, sessionId, ids }) => hidden.hide(projectId, sessionId, ids)),
    defineHandler(claudeHomeShowSubagents, ({ projectId, sessionId }) => hidden.show(projectId, sessionId)),
    defineHandler(claudeHomeSubagentTranscript, async ({ projectRoot, sessionId, agentId, cursor, maxBytes, back, brief, known, read }, { event }) => {
      const name = read === undefined ? undefined : readName(event, read)
      const canceled = new AbortController()
      if (name !== undefined) reads.set(name, canceled)
      try {
        const root = await rootOf(projectRoot, event)
        const maskers = await maskersFor(event, root)
        const session = await registry.transcriptPath(root, sessionId)
        const path = session === null ? null : await subagentTranscriptPath(session, agentId)
        if (path === null) return notFound
        // A Subagent's records are masked by the table of the Session that started it.
        return briefAnswer(maskedEvents(maskers, { vendor: 'claude', id: sessionId }, await readTranscript(path, { cursor, maxBytes, back, known, signal: canceled.signal }, (entries) => entries.map(timedEvent))), brief)
      } finally {
        if (name !== undefined && reads.get(name) === canceled) reads.delete(name)
      }
    }),
    defineHandler(claudeHomeCancelTranscript, ({ read }, { event }) => {
      const canceled = reads.get(readName(event, read))
      canceled?.abort(new Error('the read was canceled'))
      return { canceled: canceled !== undefined }
    }),
    defineHandler(claudeHomeSearch, async ({ projectRoot, query }, { event }) => {
      const root = await rootOf(projectRoot, event)
      const maskers = await maskersFor(event, root)
      if (maskers === null) return finder.search(root, query)
      return finder.search(root, query, ({ vendor, sessionId }) => {
        const masker = maskers(sessionOf(vendor, sessionId))
        return { text: (text) => masker.text(text), done: () => masker.save() }
      })
    }),
    defineHandler(claudeHomeTranscriptFind, async ({ projectRoot, sessionId, agentId, query, before, from, asModel }, { event }) => {
      const root = await rootOf(projectRoot, event)
      const maskers = await maskersFor(event, root)
      const session = await registry.transcriptPath(root, sessionId)
      const path = session === null || agentId === undefined ? session : await subagentTranscriptPath(session, agentId)
      if (path === null) return { found: false, hits: [], total: 0, skipped: 0 }
      // The same events as the reads above: the Session's own thread, or every record of a Subagent's file.
      const events = agentId === undefined ? mainThreadEvents : (entries: TranscriptEntry[]) => entries.map(timedEvent)
      if (maskers === null) return findInTranscript(path, findNeedle(query), before, events, FIND_LIMITS, from, asModel === true ? undefined : await shownValues(event, sessionId))
      // For a Linked machine, in the masked text: a real value is counted nowhere. Each line that may hold the query is
      // masked with its own masker, made and saved at once: the find awaits between the slices it reads.
      // shortcut: a line is read only when its raw text may hold the query (findInTranscript), so a placeholder the
      // detectors give a value of the file is not counted where the view has not loaded; redo when Find of a
      // placeholder from a Linked machine has to count the whole history.
      const masked = (entries: TranscriptEntry[]): AgentEvent[] => maskedEvents(maskers, { vendor: 'claude', id: sessionId }, { events: events(entries) }).events
      return findInTranscript(path, findNeedle(query), before, masked, FIND_LIMITS, from)
    }),
  ]
}

const appRegistry = new ClaudeHomeRegistry({ homes: claudeHomeFolders })
followTranscripts(appPush)
const appCodex = appCodexSessions((root) => appRegistry.roots({ path: root, local: true }))

/** The title of a Session as the Canvas shows it, for its Ask (src/main/asks/app.ts). */
export const appSessionTitle = historyTitles(appRegistry, appCodex)

/** The Masking of the app's Sessions, for the history a Linked machine reads; imported on its first call. */
const appHistoryMasking = (): Promise<HistoryMasking> => import('../agent/app-registry').then(({ appSessionMasking }) => appSessionMasking())

/**
 * The old turns of Claude Code Sessions, read in the worker thread of the transcript index (worfy-agent-turn ticket 04),
 * imported at the first question so a test that loads this module starts none.
 */
const appTurnIndex: AgentTurnPort = {
  agentTurn: async (path, question, journal) => {
    const [{ appTranscriptIndex }, { madeRegistry }] = await Promise.all([import('../usage/transcript-index/app-index'), import('../agent/app-registry')])
    // The worker does not know which Sessions the app runs: a wait at the end of the journal of one goes on.
    return appTranscriptIndex().agentTurn(path, question, journal, madeRegistry()?.registry.find(transcriptSessionId(path)) !== undefined)
  },
}

// The Subagent files and the old turns are read in the worker thread of the transcript index (worfy-perf ticket 04).
export default claudeHomeHandlers(
  appRegistry,
  undefined,
  new SubagentReader({ index: appAgentIndex }),
  undefined,
  undefined,
  undefined,
  appCodex,
  appCodexSubagents(appCodex),
  undefined,
  appHistoryMasking,
  appTurnIndex,
  appCodexTurns,
) satisfies HandlerModule
