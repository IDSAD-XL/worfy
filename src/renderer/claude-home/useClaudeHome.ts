// The renderer's copy of each Project's Sessions as Claude Code records them under ~/.claude
// (src/shared/ipc/claude-home.ts): the live ones and the history, and the events of a Session's
// transcript file. Several views read one Project — the Session Nodes, the sidebar's Sessions
// section, a read-only Session view — so the copy is shared: the first user asks main for the
// Sessions (`claudeHome.sessions`, which also subscribes this window to `claudeHome.changed`), the
// last one to leave closes the subscription (`claudeHome.close`).
//
// The live list is subscribed to while a view uses the Project (`claudeHome.watchLive`, ../push.ts): main sends it when
// the registry of Sessions changes, and when the process of one is gone, which changes no file.
//
// The history (titles) is read once for a Session that appears in a live list and that no history
// read has covered yet, and then within TITLE_READ_MS after its transcript changed while it still has
// no title. The second read exists because Claude Code writes the registry file before the first
// prompt creates the transcript: the read made when the Session appears finds no transcript, so the
// title can only come from a later one. A Session that a `claudeHome.sessions` answer already
// listed as live counts as read: the history in that same answer covered it (ticket worfy-daily/09
// removed the second read that followed it).
//
// It is read once more when a Session leaves the live list: what it wrote last came after the reads above, and the
// sidebar's group «Finished» orders and dates its rows by it (worfy-polish ticket 553).
//
// Answers can arrive out of order (a slow history read, then a quick live one). Each request takes
// a number; an answer older than the one already shown for its part (live list or history) is
// dropped. This module only reads what main answers.
//
// The history also lists the Project's Codex threads (`vendor: 'codex'`, worfy-multi-vendor ticket 27).
// Codex keeps no file of its live Sessions, so while main says Codex answered (`codex` of the answer)
// the whole list is asked again every CODEX_SESSIONS_POLL_MS; without a Codex nothing polls, and a
// Codex that stops answering only stops the polling (main logs why), never shows an error. main's answer
// never waits for Codex; while its first ask of the Project runs (`codexLoading`) the list is asked again
// after CODEX_LOADING_RETRY_MS, so the threads show a moment after the window opens. No file event tells of such a
// thread's transcript either: an open one is read again, whole, when that list first names it or gives it another
// `modifiedAt` (reread.ts, worfy-polish ticket 529).
//
// The copy of a Project the window leaves stays, and so does the transcript it showed last, for the next visit, which
// reads both again (../kept-copies.ts). The Sessions are `unconfirmed` until the whole list has answered: a pushed live
// list says nothing of the history.
//
// One read goes past the shared copy: liveSessionsNow() asks main for the live list once, for a
// decision that cannot wait for the next poll, and neither reads nor updates the copy.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { AgentEvent } from '../../shared/agent/events'
import { CODEX_LOADING_RETRY_MS, CODEX_SESSIONS_POLL_MS, CODEX_THREAD_FILE, TRANSCRIPT_WINDOW_BYTES, type HistorySession, type LiveSession } from '../../shared/ipc/claude-home'
import type { InvokeOutput } from '../../shared/ipc/channels'
import { invoke, readableReason, showSubscribeError, subscribe } from '../ipc'
import { keepCopies } from '../kept-copies'
import { pushedChannel } from '../push'
import { dismissToast, showToast, toasts } from '../toast/toasts'
import { inShownOrder, rereadRule } from './reread'

/** How long after a change of an untitled Session's transcript its title is read. */
export const TITLE_READ_MS = 2000
/**
 * Events kept per transcript while the reader has not asked for older ones; older ones are
 * dropped first. Events brought by «Load earlier» stay: the reader asked for them (ticket 21).
 */
export const KEEP_EVENTS = 5000
/** Bytes asked for in one forward `claudeHome.transcript` call, after the window at the end. */
const CHUNK_BYTES = TRANSCRIPT_WINDOW_BYTES

export interface ClaudeHomeEntry {
  /** Undefined until main has answered once. */
  live: readonly LiveSession[] | undefined
  history: readonly HistorySession[]
  error: string | undefined
  /** Where a Codex thread the history lacks may be (`codexElsewhere` of `claudeHome.sessions`). */
  codexElsewhere?: string | undefined
  /**
   * Main's last answer about the history on this visit, a new object each time: why it refused, null when it gave the
   * history. Undefined until the first: a live list that came before it says nothing of the history. `error` is not
   * enough for that, a live list clears it.
   */
  historyAnswer?: { readonly refused: string | null } | undefined
  /** The history, and the live list until main sends one, are what an earlier visit left. */
  unconfirmed?: true
}

export interface TranscriptState {
  events: readonly AgentEvent[]
  /**
   * Position of `events[0]`, counted from the first event the view opened on: negative once
   * «Load earlier» put older events in front, higher once old events were dropped. Row keys come
   * from it (fold.ts), so a row keeps its key as events come and go at either end.
   */
  first: number
  /** False until the first read; then whether the file was found. */
  loaded: boolean
  found: boolean
  error: string | undefined
  /**
   * Byte offset where the line of `events[0]` starts: the end of the window «Load earlier» reads.
   * 0 when the events start at the beginning of the file; null before the first read or without a file.
   */
  earlier: number | null
  /** True while «Load earlier» reads. */
  loadingEarlier: boolean
  /** For the reader: the byte offset of the line each of `events` came from. */
  offsets: readonly number[]
  /** For the reader: true once «Load earlier» brought events, which KEEP_EVENTS then never drops. */
  pinned: boolean
  /**
   * Grows each time the file is opened again from its end (it was replaced or cut): byte offsets
   * from before belong to the old file. Find in the Session view (worfy-ui ticket 26) drops what main
   * answered about it then. Absent before the first read.
   */
  opening?: number
  /** What an earlier visit of the Project left: this one has not read the file yet. */
  kept?: true
}

interface ClaudeHomeStore {
  byRoot: Readonly<Record<string, ClaudeHomeEntry>>
  /** By `<root>\0<sessionId>`. */
  transcripts: Readonly<Record<string, TranscriptState>>
}

const useClaudeHomeStore = create<ClaudeHomeStore>(() => ({ byRoot: {}, transcripts: {} }))

const EMPTY: ClaudeHomeEntry = { live: undefined, history: [], error: undefined }
const EMPTY_TRANSCRIPT: TranscriptState = { events: [], first: 0, loaded: false, found: false, error: undefined, earlier: null, loadingEarlier: false, offsets: [], pinned: false }
/** The last `opening` given, over every transcript: each read of a file's end gets a new one. */
let openings = 0
const transcriptKey = (root: string, sessionId: string, agentId?: string): string => (agentId === undefined ? `${root}\0${sessionId}` : `${root}\0${sessionId}\0${agentId}`)
/** How often a Subagent's transcript is read again while it is shown: its file is not watched. */
export const SUBAGENT_POLL_MS = 2000

function setEntry(root: string, change: Partial<ClaudeHomeEntry>): void {
  useClaudeHomeStore.setState(({ byRoot }) => ({ byRoot: { ...byRoot, [root]: { ...(byRoot[root] ?? EMPTY), ...change } } }))
}

// ── live Sessions and history ───────────────────────────────────────────────

/** The reading of titles that waits, by root. */
const titleReads = new Map<string, ReturnType<typeof setTimeout>>()
/** The polls of the whole list of each root whose Codex answered. */
const codexPolls = new Map<string, ReturnType<typeof setInterval>>()
/** The one ask of each root whose Codex was still loading at the last answer. */
const codexRetries = new Map<string, ReturnType<typeof setTimeout>>()
/**
 * Live Sessions whose history was read since they appeared, by root: listed live by a
 * `claudeHome.sessions` answer, or given their one read by `takeLive`.
 */
const reread = new Map<string, Set<string>>()
/** Number of the latest `claudeHome.sessions` or `claudeHome.live` request, for every root. */
let lastRequest = 0
/** The newest request whose answer is shown, by root and part; older answers are dropped. */
const applied = new Map<string, { live: number; history: number }>()
const NONE_APPLIED = { live: 0, history: 0 }
/** Sessions without a title whose transcript changed since the history was read, by root. */
const untitled = new Map<string, Set<string>>()
interface TranscriptReader {
  /** Reads what was written since the last read: the window at the end of the file first. */
  follow: () => void
  /** Reads the window before the shown events and puts it in front of them. */
  earlier: () => Promise<void>
  /** The Project's history names the Session of a Vendor without files, changed at `modifiedAt`. */
  recorded: (modifiedAt: number) => void
  /** The view shows the Session by its own events from now on (`past`): what came before the first of them is read once more. */
  wentLive: () => void
}
/** Readers of each transcript, by transcriptKey. */
const readers = new Map<string, TranscriptReader>()
/** The transcripts whose Session the view shows by its own events (useSessionTranscript, `past`), by transcriptKey. */
const pastOnly = new Set<string>()
let subscribed = false

/** Asks for the whole list of `root` every CODEX_SESSIONS_POLL_MS while its Codex answers and the root is used. */
function scheduleCodexPoll(root: string, codex: boolean): void {
  const timer = codexPolls.get(root)
  if (codex && timer === undefined && copies.visit(root) !== undefined) codexPolls.set(root, setInterval(() => void refreshAll(root), CODEX_SESSIONS_POLL_MS))
  else if (!codex && timer !== undefined) {
    clearInterval(timer)
    codexPolls.delete(root)
  }
}

/** Asks for the whole list of `root` once more after CODEX_LOADING_RETRY_MS while main's Codex ask runs. */
function scheduleCodexRetry(root: string, loading: boolean): void {
  const timer = codexRetries.get(root)
  if (loading && timer === undefined && copies.visit(root) !== undefined) {
    codexRetries.set(
      root,
      setTimeout(() => {
        codexRetries.delete(root)
        void refreshAll(root)
      }, CODEX_LOADING_RETRY_MS),
    )
  } else if (!loading && timer !== undefined) {
    clearTimeout(timer)
    codexRetries.delete(root)
  }
}

function readFor(root: string): Set<string> {
  const read = reread.get(root) ?? new Set<string>()
  reread.set(root, read)
  return read
}

async function refreshAll(root: string): Promise<void> {
  const request = (lastRequest += 1)
  const visit = copies.visit(root)
  const result = await invoke('claudeHome.sessions', { projectRoot: root })
  if (visit === undefined || copies.visit(root) !== visit) return
  const shown = applied.get(root) ?? NONE_APPLIED
  if (request < shown.history) return // a newer answer is on screen
  if (result.ok) {
    const newerLive = request < shown.live
    applied.set(root, { live: newerLive ? shown.live : request, history: request })
    const read = readFor(root)
    for (const session of result.value.live) read.add(session.sessionId)
    setEntry(root, { ...(newerLive ? {} : { live: result.value.live }), history: result.value.history, historyAnswer: { refused: null }, codexElsewhere: result.value.codexElsewhere, error: undefined, unconfirmed: undefined })
    for (const { sessionId, vendor, modifiedAt } of result.value.history) if (vendor !== undefined) readers.get(transcriptKey(root, sessionId))?.recorded(modifiedAt)
    scheduleCodexPoll(root, result.value.codex === true)
    scheduleCodexRetry(root, result.value.codexLoading === true)
  } else {
    console.error(`claudeHome.sessions ${root} failed:`, result.error)
    applied.set(root, { ...shown, history: request })
    // What an earlier visit left does not hide that this one could not read; a live list main sent since is current.
    const old = useClaudeHomeStore.getState().byRoot[root]?.unconfirmed === true
    setEntry(root, { ...(old ? { history: [], unconfirmed: undefined, ...(shown.live === 0 ? { live: undefined } : {}) } : {}), historyAnswer: { refused: result.error }, error: result.error })
  }
}

/** A live Session that has neither a name in the registry nor a title in the history. */
function wantsTitle(root: string, sessionId: string): boolean {
  const entry = useClaudeHomeStore.getState().byRoot[root]
  if (entry?.live?.some((session) => session.sessionId === sessionId && session.name === undefined) !== true) return false
  return entry.history.find((session) => session.sessionId === sessionId)?.title === undefined
}

/**
 * A Session that may still need a title: no name in the registry, no title in the history. Unlike
 * `wantsTitle` it does not ask for the Session to be in the live list yet, so a transcript change
 * that arrives before the answer listing the Session as live is kept until that answer.
 */
function mayWantTitle(root: string, sessionId: string): boolean {
  const entry = useClaudeHomeStore.getState().byRoot[root]
  if (entry?.live?.some((session) => session.sessionId === sessionId && session.name !== undefined) === true) return false
  return entry?.history.find((session) => session.sessionId === sessionId)?.title === undefined
}

/** The key of the toast of a failed `claudeHome.live`, one for every Project root. */
const LIVE_ERROR = 'ipc:claudeHome.live'
/** The reason last shown for each root whose `claudeHome.live` failed; a success takes the root out. */
const liveErrors = new Map<string, string>()

/**
 * A failed `claudeHome.live` of `root`: an `error` toast, unless the same reason for the root is
 * already shown — a read that fails again neither announces it again nor brings back a closed toast.
 */
function liveFailed(root: string, error: string): void {
  const text = `Live Sessions not read: ${readableReason(error)}`
  if (liveErrors.get(root) === text) return
  liveErrors.set(root, text)
  showToast({ kind: 'error', key: LIVE_ERROR, text })
}

/**
 * A `claudeHome.live` of `root` that answered: the toast goes once no root fails any more. While
 * another root still fails, a toast that shows the reason of `root` shows that root's reason instead;
 * a toast the user closed stays closed.
 */
function liveAnswered(root: string): void {
  const answered = liveErrors.get(root)
  if (answered === undefined) return
  liveErrors.delete(root)
  const left = [...liveErrors.values()].at(-1)
  if (left === undefined) {
    dismissToast(LIVE_ERROR)
    return
  }
  const shown = toasts.getState().toasts.find((toast) => toast.id === LIVE_ERROR)?.text
  if (shown === answered && left !== answered) showToast({ kind: 'error', key: LIVE_ERROR, text: left })
}

const livePushes = pushedChannel(
  { watch: 'claudeHome.watchLive', unwatch: 'claudeHome.unwatchLive', pushed: 'claudeHome.livePushed', ask: 'claudeHome.live' },
  ({ projectRoot }) => projectRoot,
  ({ projectRoot }, result, _changed, asked) => {
    if (copies.visit(projectRoot) !== undefined) takeLive(projectRoot, result, asked)
  },
  {
    stamp: () => (lastRequest += 1),
    // The first list comes with the history (refreshAll).
    askFirst: false,
    polled: ({ projectRoot }) => (useClaudeHomeStore.getState().byRoot[projectRoot]?.live ?? []).length > 0,
  },
)

/** A `claudeHome.live` of `root`: pushed by main, or asked for of a Machine that does not push. */
function takeLive(root: string, result: { ok: true; value: { live: LiveSession[] } } | { ok: false; error: string }, asked: number | null): void {
  if (!result.ok) {
    liveFailed(root, result.error)
    return
  }
  liveAnswered(root)
  const shown = applied.get(root) ?? NONE_APPLIED
  if (asked !== null && shown.live !== Infinity && asked < shown.live) return // a newer live list is on screen
  // Once main pushes the live list, a list asked for with the history does not replace it: main sends every change of it.
  applied.set(root, { ...shown, live: asked ?? Infinity })
  const entry = useClaudeHomeStore.getState().byRoot[root] ?? EMPTY
  const known = new Set(entry.history.map((session) => session.sessionId))
  const read = readFor(root)
  setEntry(root, { live: result.value.live, error: undefined })
  // A Session that started since the history was read: read it once, for its title.
  const fresh = result.value.live.filter((session) => !known.has(session.sessionId) && !read.has(session.sessionId))
  for (const session of fresh) read.add(session.sessionId)
  // A Session whose transcript changed while it had no title: its first prompt may be there now.
  const changed = [...(untitled.get(root) ?? [])].filter((sessionId) => wantsTitle(root, sessionId))
  untitled.delete(root)
  const running = new Set(result.value.live.map((session) => session.sessionId))
  const ended = entry.live?.some((session) => !running.has(session.sessionId)) === true
  if (fresh.length > 0 || changed.length > 0 || ended) void refreshAll(root)
}

/** Reads the titles of the Sessions whose transcripts changed while they had none, TITLE_READ_MS after the first of them. */
function scheduleTitles(root: string): void {
  if (titleReads.has(root)) return
  titleReads.set(
    root,
    setTimeout(() => {
      titleReads.delete(root)
      const marked = untitled.get(root)
      if (marked === undefined) return
      const changed = [...marked].filter((sessionId) => wantsTitle(root, sessionId))
      // One not listed as live yet waits for the live list that names it (takeLive).
      for (const sessionId of marked) if (changed.includes(sessionId) || !mayWantTitle(root, sessionId)) marked.delete(sessionId)
      if (changed.length > 0) void refreshAll(root)
    }, TITLE_READ_MS),
  )
}

function onChanged(change: { projectRoot: string; sessions: boolean; transcripts: string[] }): void {
  const root = change.projectRoot
  if (copies.visit(root) === undefined) return
  // Main hears of the registry itself; this is for a Machine that does not push.
  if (change.sessions) livePushes.changed({ projectRoot: root })
  for (const sessionId of change.transcripts) {
    if (mayWantTitle(root, sessionId)) {
      untitled.set(root, (untitled.get(root) ?? new Set()).add(sessionId))
      scheduleTitles(root)
    }
    readers.get(transcriptKey(root, sessionId))?.follow()
  }
}

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('claudeHome.changed', onChanged)
  } catch (error) {
    subscribed = false
    showSubscribeError('claudeHome.changed', error)
  }
}

const copies = keepCopies({
  open(root) {
    ensureSubscribed()
    void refreshAll(root)
    livePushes.open({ projectRoot: root })
  },
  close(root) {
    reread.delete(root)
    applied.delete(root)
    untitled.delete(root)
    // Nobody shows this root any more: its failure is not news; the toast goes with the last one.
    liveAnswered(root)
    livePushes.close({ projectRoot: root })
    clearTimeout(titleReads.get(root))
    titleReads.delete(root)
    scheduleCodexPoll(root, false)
    scheduleCodexRetry(root, false)
    void invoke('claudeHome.close', { projectRoot: root })
  },
  keep(root) {
    if (useClaudeHomeStore.getState().byRoot[root]?.live === undefined) return false
    setEntry(root, { historyAnswer: undefined, error: undefined, unconfirmed: true })
    return true
  },
  drop: (root) =>
    useClaudeHomeStore.setState(({ byRoot }) => {
      const rest = { ...byRoot }
      delete rest[root]
      return { byRoot: rest }
    }),
})

/**
 * main's list of the live Sessions of `root` at this moment, read past the store and its polls, for
 * a decision that cannot wait for the next poll (the epic arrangement's first opening of the day,
 * canvas/arrangement-record.ts). Undefined when main could not read it; the reason goes to the log.
 */
export async function liveSessionsNow(root: string): Promise<readonly LiveSession[] | undefined> {
  try {
    const result = await invoke('claudeHome.live', { projectRoot: root })
    if (result.ok) return result.value.live
    console.error('claudeHome.live failed:', result.error)
  } catch (error) {
    console.error('claudeHome.live failed:', error)
  }
  return undefined
}

/**
 * Reads the live Sessions and the history of `root` again, for a view that needs Sessions that
 * ended or started since (the history popover, ticket 18). Does nothing while nothing uses `root`.
 */
export function refreshClaudeHome(root: string): void {
  if (copies.visit(root) !== undefined) void refreshAll(root)
}

/** The Sessions of the Project at `root`, kept current while the calling component is mounted. */
export function useClaudeHome(root: string | undefined): ClaudeHomeEntry {
  useEffect(() => {
    if (root === undefined) return
    return copies.hold(root)
  }, [root])
  return useClaudeHomeStore((store) => (root === undefined ? EMPTY : (store.byRoot[root] ?? EMPTY)))
}

/** useClaudeHome() outside React: the Sessions of the Project at `root` as this window knows them now. */
export function claudeHomeNow(root: string): ClaudeHomeEntry {
  return useClaudeHomeStore.getState().byRoot[root] ?? EMPTY
}

// ── one Session's transcript ────────────────────────────────────────────────

/** The `modifiedAt` this visit's history gives a Session of a Vendor without files; undefined while it names none. */
export function recordedAt(root: string, sessionId: string): number | undefined {
  const entry = useClaudeHomeStore.getState().byRoot[root]
  return entry === undefined || entry.unconfirmed === true ? undefined : vendorModifiedAt(entry.history, sessionId)
}

/** The same in `history`. */
export const vendorModifiedAt = (history: readonly HistorySession[], sessionId: string): number | undefined =>
  history.find((session) => session.sessionId === sessionId && session.vendor !== undefined)?.modifiedAt

/** Whether a call among `events` has no result. */
function openCall(events: readonly AgentEvent[]): boolean {
  const ended = new Set(events.flatMap((event) => (event.type === 'tool_result' ? [event.toolUseId] : [])))
  return events.some((event) => event.type === 'tool_use' && !ended.has(event.id))
}

function setTranscript(key: string, state: TranscriptState): void {
  useClaudeHomeStore.setState(({ transcripts }) => ({ transcripts: { ...transcripts, [key]: state } }))
}

/**
 * Drops the oldest events beyond KEEP_EVENTS, unless the reader asked for older ones. It drops
 * whole lines, and `earlier` moves to the first line kept, so «Load earlier» brings the dropped
 * events back with no gap. Without the lines (a main that sends no offsets) it keeps the newest
 * KEEP_EVENTS events and offers no «Load earlier». So it does when every event left is of one line: a Codex thread comes
 * whole, each event at the offset 0 (src/main/vendors/codex/sessions-on-canvas.ts).
 */
function capped(state: TranscriptState): TranscriptState {
  const over = state.events.length - KEEP_EVENTS
  if (state.pinned || over <= 0) return state
  let cut = over
  if ((state.offsets[cut] ?? -1) >= 0) while (cut < state.offsets.length && state.offsets[cut] === state.offsets[cut - 1]) cut += 1
  const whole = cut === state.offsets.length
  if (whole) cut = over
  const offset = whole ? undefined : state.offsets[cut]
  return {
    ...state,
    events: state.events.slice(cut),
    offsets: state.offsets.slice(cut),
    first: state.first + cut,
    earlier: offset === undefined || offset < 0 ? null : offset,
  }
}

/** The offsets of an answer's events; -1 for each when main sent none (the cap then cuts by events and hides «Load earlier»). */
const offsetsOf = (events: readonly AgentEvent[], offsets: readonly number[] | undefined): readonly number[] =>
  offsets !== undefined && offsets.length === events.length ? offsets : events.map(() => -1)

/** Events read forward from the start of a file (readFromStart): the newest ones, and how many before them were dropped. */
export interface HeldEvents {
  events: AgentEvent[]
  dropped: number
}

const NONE_HELD: HeldEvents = { events: [], dropped: 0 }

/**
 * `held` with `more` after it, cut to the newest KEEP_EVENTS: what readFromStart holds between
 * chunks, so a long file costs one chunk of memory above KEEP_EVENTS, not the whole file.
 */
export function keepNewest(held: HeldEvents, more: readonly AgentEvent[]): HeldEvents {
  const all = [...held.events, ...more]
  const over = Math.max(0, all.length - KEEP_EVENTS)
  return { events: over === 0 ? all : all.slice(over), dropped: held.dropped + over }
}

/** The current state of a transcript's view, outside React. */
function transcriptNow(key: string): TranscriptState {
  return useClaudeHomeStore.getState().transcripts[key] ?? EMPTY_TRANSCRIPT
}

type TranscriptAnswer = InvokeOutput<'claudeHome.transcript'>

type TranscriptRequest = {
  cursor?: { offset: number; fileId: string | null }
  maxBytes?: number
  back?: { bytes: number; before?: { offset: number; fileId: string | null } }
}

/**
 * Reads a transcript for the view (ticket 21). The first read takes the window of
 * TRANSCRIPT_WINDOW_BYTES at the end of the file and draws it with one state update; later reads
 * go forward from where it ended, until the end of the file, and draw what they found with one
 * update. A change that arrives during a read starts one more read after it, so none is lost and
 * reads never overlap. «Load earlier» reads the window before the shown events; a read of the
 * end of the file started meanwhile (the file was replaced) makes its answer stale.
 */
function transcriptReader(root: string, sessionId: string, agentId?: string): TranscriptReader {
  const key = transcriptKey(root, sessionId, agentId)
  const label = `${sessionId}${agentId === undefined ? '' : `/${agentId}`}`
  let cursor: { offset: number; fileId: string | null } | undefined
  let running = false
  let again = false
  /** Counts the reads of the end of the file: an older window from before one is not put in front. */
  let opened = 0
  /** For the thread of a Vendor without files, which is read whole each time: when to read it again, and what it had. */
  const rule = rereadRule(recordedAt(root, sessionId))
  let whole: readonly AgentEvent[] = []
  /** What the history said of it while a read ran. */
  let waiting: number | undefined
  /** The Session went live while a read ran. */
  let liveSince = false

  const ask = (request: TranscriptRequest) => {
    const input = { projectRoot: root, sessionId, ...request }
    return agentId === undefined ? invoke('claudeHome.transcript', input) : invoke('claudeHome.subagentTranscript', { ...input, agentId })
  }
  const closed = () => readers.get(key) !== reader
  const current = () => transcriptNow(key)
  const failed = (error: string) => {
    console.error(`claudeHome.transcript ${label} failed:`, error)
    setTranscript(key, { ...current(), loaded: true, error })
  }

  /** The window at the end of the file, drawn in place of whatever was shown. */
  const openEnd = async (): Promise<void> => {
    opened += 1
    const reread = whole.length > 0
    rule.reads()
    const result = await ask({ back: { bytes: TRANSCRIPT_WINDOW_BYTES } })
    if (closed()) return
    if (!result.ok) {
      // The first read of a visit: what an earlier one left does not hide that this one could not read.
      if (opened === 1) setTranscript(key, EMPTY_TRANSCRIPT)
      rule.failed()
      // A thread read again keeps what it shows: the next list of its Project reads it once more.
      if (reread) return console.error(`claudeHome.transcript ${label} (again) failed:`, result.error)
      return failed(result.error)
    }
    const { found } = result.value
    // A thread read whole has no place to follow from: each read of it is one of its end.
    const thread = found && result.value.cursor.fileId === CODEX_THREAD_FILE
    const events = thread ? inShownOrder(whole, result.value.events) : result.value.events
    whole = thread ? events : []
    if (found && result.value.earlier === undefined) return readFromStart(result.value)
    // Without a file the next read looks at the end again; with one, it follows from this window.
    cursor = found && !thread ? result.value.cursor : undefined
    const offsets = offsetsOf(events, result.value.offsets)
    setTranscript(key, { ...capped({ ...EMPTY_TRANSCRIPT, events, offsets, earlier: found ? (result.value.earlier ?? 0) : null }), loaded: true, found, opening: thread && reread ? current().opening : (openings += 1) })
  }

  /**
   * A main that does not know `back` (an older build on a Linked machine: LINK_PROTOCOL_VERSION
   * did not change) drops it, reads forward from the start of the file and answers without
   * `earlier`. Read on to the end the old way and draw the newest KEEP_EVENTS events once, with no
   * «Load earlier». Only the newest KEEP_EVENTS are held between chunks: a long file costs one
   * chunk of memory above them, not the whole file.
   */
  const readFromStart = async (first: TranscriptAnswer): Promise<void> => {
    let answer = first
    let held = keepNewest(NONE_HELD, first.events)
    for (let round = 0; answer.more && round < 1000; round += 1) {
      const result = await ask({ cursor: answer.cursor, maxBytes: CHUNK_BYTES })
      if (closed()) return
      if (!result.ok) return failed(result.error)
      answer = result.value
      if (!answer.found) {
        cursor = undefined
        setTranscript(key, { ...EMPTY_TRANSCRIPT, loaded: true })
        return
      }
      // A file replaced or cut under the read: what was held came from the old one.
      held = keepNewest(answer.reset ? NONE_HELD : held, answer.events)
    }
    cursor = answer.cursor
    const { events, dropped } = held
    // Rows stay counted from the start of the file: the first one shown follows the dropped ones.
    setTranscript(key, { ...EMPTY_TRANSCRIPT, events, offsets: events.map(() => -1), first: dropped, loaded: true, found: true, opening: (openings += 1) })
  }

  /** Everything written after `cursor`, read forward and drawn once. */
  const readOn = async (from: { offset: number; fileId: string | null }): Promise<void> => {
    let at = from
    const events: AgentEvent[] = []
    const offsets: number[] = []
    for (let round = 0; round < 1000; round += 1) {
      const result = await ask({ cursor: at, maxBytes: CHUNK_BYTES })
      if (closed()) return
      // «Load earlier» found the file replaced while this read ran, and cleared `cursor` to open it
      // again from its end: this read joins events that are gone, and setting `cursor` here would
      // undo that request. follow() opens the file next (it was asked again meanwhile).
      if (cursor === undefined) return
      if (!result.ok) return failed(result.error)
      const answer = result.value
      if (!answer.found) {
        cursor = undefined
        setTranscript(key, { ...current(), loaded: true, found: false, error: undefined })
        return
      }
      // Truncated or replaced: what was shown no longer matches the file. Open it again from its end.
      if (answer.reset) return openEnd()
      events.push(...answer.events)
      offsets.push(...offsetsOf(answer.events, answer.offsets))
      at = answer.cursor
      if (!answer.more) break
    }
    cursor = at
    const shown = current()
    if (events.length === 0 && shown.found && shown.loaded && shown.error === undefined) return
    setTranscript(key, { ...capped({ ...shown, events: [...shown.events, ...events], offsets: [...shown.offsets, ...offsets] }), loaded: true, found: true, error: undefined })
  }

  const follow = (): void => {
    if (running) {
      again = true
      return
    }
    running = true
    void (async () => {
      do {
        again = false
        await (cursor === undefined ? openEnd() : readOn(cursor))
      } while (again && !closed())
      running = false
      if (liveSince && !closed()) wentLive()
      const modifiedAt = waiting
      waiting = undefined
      if (modifiedAt !== undefined && !closed()) recorded(modifiedAt)
    })()
  }

  const recorded = (modifiedAt: number): void => {
    // What the read under way gets decides.
    if (running) {
      waiting = modifiedAt
      return
    }
    const { found, error } = current()
    // Codex gives a killed turn no end until another turn follows it: its call shows as running until then.
    if (found && pastOnly.has(key) && !openCall(whole)) return
    if (rule.due(modifiedAt, found ? 'found' : error === undefined ? 'missing' : 'failed')) follow()
  }

  const wentLive = (): void => {
    liveSince = running
    // A file is followed from where the last read ended; a thread is read only when asked.
    if (!running && whole.length > 0) follow()
  }

  /**
   * One window before the shown events. 'moved' when the shown events changed their start while it
   * was read (the cap dropped old ones as new ones came): the answer no longer joins them, and
   * `loadingEarlier` stays true for the next ask. `again`: the ask after a 'moved' one, whose
   * `loadingEarlier` is still set.
   */
  const earlierOnce = async (again: boolean): Promise<'done' | 'moved'> => {
    const shown = current()
    // What an earlier visit left is read again from its end first: a window before it would go with it.
    if (cursor === undefined && !again) return 'done'
    if (shown.earlier === null || shown.earlier === 0 || (shown.loadingEarlier && !again) || !shown.found) {
      if (again) setTranscript(key, { ...shown, loadingEarlier: false })
      return 'done'
    }
    const before = { offset: shown.earlier, fileId: cursor?.fileId ?? null }
    const generation = opened
    setTranscript(key, { ...shown, loadingEarlier: true })
    const result = await ask({ back: { bytes: TRANSCRIPT_WINDOW_BYTES, before } })
    if (closed()) return 'done'
    const now = current()
    // The file was opened again from its end meanwhile: its window replaced what this one would join.
    if (generation !== opened) {
      setTranscript(key, { ...now, loadingEarlier: false })
      return 'done'
    }
    if (now.earlier !== before.offset) return 'moved'
    if (!result.ok) {
      console.error(`claudeHome.transcript ${label} (earlier) failed:`, result.error)
      setTranscript(key, { ...now, loadingEarlier: false })
      showToast({ kind: 'error', text: `Earlier messages could not be read: ${readableReason(result.error)}` })
      return 'done'
    }
    const answer = result.value
    if (answer.reset || !answer.found || answer.earlier === undefined) {
      // The file was replaced, cut or removed under the shown events: open it again from its end.
      setTranscript(key, { ...now, loadingEarlier: false })
      cursor = undefined
      follow()
      return 'done'
    }
    setTranscript(key, {
      ...now,
      events: [...answer.events, ...now.events],
      offsets: [...offsetsOf(answer.events, answer.offsets), ...now.offsets],
      first: now.first - answer.events.length,
      earlier: answer.earlier,
      loadingEarlier: false,
      pinned: true,
    })
    return 'done'
  }

  /**
   * «Load earlier»: asks again from the new start when the shown events moved while it read.
   * `loadingEarlier` stays set from the first ask to the last: a view that keeps the reader's row
   * in place (Transcript) takes its clearing for the end of the read.
   */
  const earlier = async (): Promise<void> => {
    for (let attempt = 0; attempt < 5; attempt += 1) if ((await earlierOnce(attempt > 0)) === 'done') return
    if (!closed()) setTranscript(key, { ...current(), loadingEarlier: false })
  }

  const reader: TranscriptReader = { follow, earlier, recorded, wentLive }
  return reader
}

/**
 * Puts the window of the transcript before the shown events in front of them («Load earlier»,
 * ticket 21). Does nothing while no view shows the transcript, while a read of it runs, or once
 * the events start at the beginning of the file.
 */
export function loadEarlierTranscript(root: string, sessionId: string, agentId?: string): Promise<void> {
  return readers.get(transcriptKey(root, sessionId, agentId))?.earlier() ?? Promise.resolve()
}

/**
 * «Load earlier» until `grew()` says the view shows more, the start of the file is reached, or a
 * press moves nothing. The Session view shows the turns written since Resume from its live events
 * (joinPastAndLive), so a window that holds only those turns adds no row: it reads on.
 */
export async function loadEarlierUntil(root: string, sessionId: string, grew: () => boolean): Promise<void> {
  const key = transcriptKey(root, sessionId)
  for (let round = 0; round < 100; round += 1) {
    const before = transcriptNow(key).earlier
    await loadEarlierTranscript(root, sessionId)
    const after = transcriptNow(key).earlier
    if (grew() || after === null || after === 0 || after === before) return
  }
}

/** The state of a transcript's view now, outside React (for loadEarlierUntil's `grew`). */
export function sessionTranscriptNow(root: string, sessionId: string): TranscriptState {
  return transcriptNow(transcriptKey(root, sessionId))
}

/**
 * The state of a transcript's view now, outside React, a Subagent's too: find in the Session view
 * (worfy-ui ticket 26) loads windows until the one with the match it goes to.
 */
export function transcriptStateNow(root: string, sessionId: string, agentId?: string): TranscriptState {
  return transcriptNow(transcriptKey(root, sessionId, agentId))
}

/**
 * «Load earlier» for a view of a transcript read from its end (src/renderer/session/Transcript.tsx,
 * `earlier`): none before the first read and none once the shown events start at the beginning of
 * the file. `load` replaces the plain press (the Session view reads on past its live turns).
 */
export function earlierControl(
  state: TranscriptState,
  root: string | undefined,
  sessionId: string | undefined,
  agentId?: string,
  load?: () => void,
): { load: () => void; loading: boolean } | undefined {
  if (root === undefined || sessionId === undefined || state.earlier === null || state.earlier === 0) return undefined
  return { load: load ?? (() => void loadEarlierTranscript(root, sessionId, agentId)), loading: state.loadingEarlier }
}

/** What a chat has in place of its history: it is read now, `since` when, or it was not read (../session/ChatRead.tsx). */
export type HistoryRead = { state: 'reading'; since?: number } |{ state: 'failed'; reason: string; retry: () => void }

/**
 * The read of a history that has no event to show yet; none once it has one, and none once it was read and is empty: that
 * alone is a chat without messages (worfy-polish ticket 621). What an earlier visit left and is empty is not known to be so
 * now.
 */
export function historyRead(state: TranscriptState, root: string, sessionId: string, agentId?: string): HistoryRead | undefined {
  if (state.events.length > 0) return undefined
  if (state.error !== undefined) return { state: 'failed', reason: readableReason(state.error), retry: () => readTranscriptAgain(root, sessionId, agentId) }
  return state.loaded && state.kept !== true ? undefined : { state: 'reading' }
}

/** Reads a transcript that was not read once more; until it answers, a chat with no event of it is one being read. */
export function readTranscriptAgain(root: string, sessionId: string, agentId?: string): void {
  const key = transcriptKey(root, sessionId, agentId)
  const reader = readers.get(key)
  if (reader === undefined) return
  const state = transcriptNow(key)
  setTranscript(key, { ...state, error: undefined, loaded: state.events.length > 0 })
  reader.follow()
}

/** The root, the Session and the Subagent a transcriptKey names. */
const transcriptOf = (key: string): [string, string, string | undefined] => key.split('\0') as [string, string, string | undefined]
/** The polls of the Subagents' transcripts shown now, by transcriptKey: their files are not watched. */
const subagentPolls = new Map<string, ReturnType<typeof setInterval>>()

/** Of each Project the transcript shown last stays: the conversation a return shows. A Subagent's is read afresh. */
const transcriptCopies = keepCopies({
  projectOf: (key) => transcriptOf(key)[0],
  one: true,
  open(key) {
    const [root, sessionId, agentId] = transcriptOf(key)
    const reader = transcriptReader(root, sessionId, agentId)
    readers.set(key, reader)
    if (useClaudeHomeStore.getState().transcripts[key] === undefined) setTranscript(key, EMPTY_TRANSCRIPT)
    reader.follow()
    if (agentId !== undefined) subagentPolls.set(key, setInterval(reader.follow, SUBAGENT_POLL_MS))
  },
  close(key) {
    clearInterval(subagentPolls.get(key))
    subagentPolls.delete(key)
    readers.delete(key)
  },
  keep(key) {
    const state = transcriptNow(key)
    if (transcriptOf(key)[2] !== undefined || !state.found) return false
    setTranscript(key, { ...state, error: undefined, loadingEarlier: false, kept: true })
    return true
  },
  drop: (key) =>
    useClaudeHomeStore.setState(({ transcripts }) => {
      const rest = { ...transcripts }
      delete rest[key]
      return { transcripts: rest }
    }),
})

/**
 * The events of a Session's transcript file (the Session's own thread, src/shared/transcript/parse.ts),
 * followed while the calling component is mounted: new records show up as Claude Code writes them.
 * With `agentId`, the transcript of that Subagent of the Session instead (ticket 15). `past`: the view shows what comes
 * now by the Session's own events and takes only the turns before them from here, so a Codex thread that was found is read
 * once more when that begins, and then only while a call of it has no end.
 */
export function useSessionTranscript(root: string | undefined, sessionId: string | undefined, agentId?: string, past = false): TranscriptState {
  useEffect(() => {
    if (!past || root === undefined || sessionId === undefined) return
    const key = transcriptKey(root, sessionId, agentId)
    pastOnly.add(key)
    // On an open transcript alone: one that opens now is read anyway, below.
    readers.get(key)?.wentLive()
    return () => void pastOnly.delete(key)
  }, [root, sessionId, agentId, past])
  useEffect(() => {
    if (root === undefined || sessionId === undefined) return
    const leave = copies.hold(root)
    const leaveTranscript = transcriptCopies.hold(transcriptKey(root, sessionId, agentId))
    return () => {
      leaveTranscript()
      leave()
    }
  }, [root, sessionId, agentId])
  return useClaudeHomeStore((store) =>
    root === undefined || sessionId === undefined ? EMPTY_TRANSCRIPT : (store.transcripts[transcriptKey(root, sessionId, agentId)] ?? EMPTY_TRANSCRIPT),
  )
}
