// The Subagent trees of Sessions in the renderer (ticket 15). A tree is built by the pure
// src/shared/transcript/subagents.ts from two sources:
//
// - what main reads under ~/.claude (`claudeHome.subagents`): the Agent calls in the Session's
//   transcript and its `subagents/` folder. Subscribed to while a view of the Session is on screen
//   (`claudeHome.watchSubagents`, ../push.ts): main sends it when a file of the Session or of its
//   Subagents changed. Read once more when the last running Subagent ends by the live events;
// - the events of a live Session of worfy (session/store.ts), for the fake agent and for the
//   moments before Claude Code has written the files. An event carries no time, so the time the
//   store took it stands in for its start or end.
//
// A Session whose Vendor keeps no `subagents/` folder (a Codex Session, worfy-multi-vendor ticket 34) gets
// its tree built in main (`tree` of the answer), read from the Vendor's own process: no file event comes
// for it. Main reads it again every 5 s while a Subagent of it runs, and here it is asked for when the Project's
// history shows the Session changed (its `modifiedAt`; main asks Codex for that list every
// CODEX_SESSIONS_POLL_MS). So is a Session main did not find yet: a Codex Session started in worfy is
// found once the Project's list names it.
//
// Several views read one Session — its Node's tree on the Canvas, the rail of the Session view —
// so each (Project, Session) is asked for once and kept while anyone reads it.
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { subagentsAtWork } from '../../shared/agent/background-work'
import type { AgentEvent } from '../../shared/agent/events'
import { agentStatusLines, statusTracker, type AgentStatus, type AgentStatusLine } from '../../shared/chat/agent-status'
import type { SessionLog } from '../../shared/chat/session-log'
import { shownReason } from '../../shared/ipc/channels'
import { patchedSubagents, type HiddenSubagents } from '../../shared/ipc/claude-home'
import { buildSubagentTree, flattenSubagents, subagentSignals, type SubagentFile, type SubagentInfo, type SubagentSignal } from '../../shared/transcript/subagents'
import { invoke, subscribe } from '../ipc'
import { pushedChannel } from '../push'
import { dropSubagentSteps, useSessionLogs, useSessions, type SessionLogs } from '../session/store'
import { dismissToast, showToast, toasts } from '../toast/toasts'
import { useClaudeHome } from './useClaudeHome'

export interface SessionFiles {
  signals: readonly SubagentSignal[]
  files: readonly SubagentFile[]
  found: boolean
  /** When the Session's running process started, when main knows it (ADR-0085). */
  processStartedAt?: number | undefined
  /** The tree itself, built in main for a Vendor that keeps no `subagents/` folder (ticket 34). */
  tree?: readonly SubagentInfo[] | undefined
}

interface SubagentsStore {
  /** By `<root>\0<sessionId>`. */
  bySession: Readonly<Record<string, SessionFiles>>
}

const EMPTY_TREE: readonly SubagentInfo[] = []
const NO_SESSIONS: readonly string[] = []
const keyOf = (root: string, sessionId: string): string => `${root}\0${sessionId}`

export const useSubagentsStore = create<SubagentsStore>(() => ({ bySession: {} }))

// ── live events ─────────────────────────────────────────────────────────────

/** What a live Subagent event tells, by its id: the same thing told again keeps the time it was first told at. */
function eventKey(event: AgentEvent): string | null {
  if (event.type === 'tool_use') return `call:${event.id}`
  if (event.type === 'tool_result') return `result:${event.toolUseId}`
  if (event.type === 'subagent') return `${event.phase}:${event.taskId}`
  return null
}

const relevantOf = (events: readonly AgentEvent[]): AgentEvent[] =>
  events.filter((event) => event.type === 'subagent' || event.type === 'tool_use' || event.type === 'tool_result')

/** The Subagent signals of a live Session's events, each at the time the store gave its event when it came (`at`). */
export function liveSignals(events: readonly AgentEvent[], now = Date.now()): SubagentSignal[] {
  const seenAt = new Map<string, number>()
  return subagentSignals(
    relevantOf(events).map((event) => {
      const key = eventKey(event)
      const at = (key === null ? undefined : seenAt.get(key)) ?? event.at ?? now
      if (key !== null) seenAt.set(key, at)
      return { event, at }
    }),
  )
}

// ── files from main ─────────────────────────────────────────────────────────

interface Reader {
  users: number
  /** Whether the Session's tree, live events included, has a running Subagent (noteRunning). */
  live: boolean
  /** The Session's `modifiedAt` in the Project's history when last looked at (noteHistory). */
  modifiedAt: number | undefined
}

const readers = new Map<string, Reader>()
let changesSubscribed = false

function setFiles(key: string, files: SessionFiles): void {
  useSubagentsStore.setState(({ bySession }) => ({ bySession: { ...bySession, [key]: files } }))
}

const pushed = pushedChannel(
  { watch: 'claudeHome.watchSubagents', unwatch: 'claudeHome.unwatchSubagents', pushed: 'claudeHome.subagentsPushed', ask: 'claudeHome.subagents' },
  ({ projectRoot, sessionId }) => keyOf(projectRoot, sessionId),
  ({ projectRoot, sessionId }, result, changed) => {
    if (result.ok && changed) setFiles(keyOf(projectRoot, sessionId), result.value)
  },
  // Main sends a window only the Subagents that changed, the others by their index in the answer before (worfy-polish ticket 216).
  { polled: ({ projectRoot, sessionId }) => runs(projectRoot, sessionId), patched: patchedSubagents },
)

const anyRunning = (tree: readonly SubagentInfo[]): boolean => tree.some((info) => info.status === 'running' || anyRunning(info.children))

/** Whether a Subagent of the Session runs, by its files or by the live events. */
function runs(root: string, sessionId: string): boolean {
  const key = keyOf(root, sessionId)
  const files = useSubagentsStore.getState().bySession[key]
  return readers.get(key)?.live === true || (files !== undefined && anyRunning(files.tree ?? buildSubagentTree(files)))
}

/** Main hears of a changed transcript itself; this is for a Session it does not push (../push.ts). */
function onChanged({ projectRoot, transcripts }: { projectRoot: string; transcripts: string[] }): void {
  for (const sessionId of transcripts) pushed.changed({ projectRoot, sessionId })
}

function acquire(root: string, sessionId: string): void {
  if (!changesSubscribed) {
    changesSubscribed = true
    try {
      subscribe('claudeHome.changed', onChanged)
    } catch (error) {
      changesSubscribed = false
      console.error('claudeHome.changed: cannot subscribe', error)
    }
  }
  const key = keyOf(root, sessionId)
  const reader = readers.get(key)
  if (reader) {
    reader.users += 1
    return
  }
  readers.set(key, { users: 1, live: false, modifiedAt: undefined })
  pushed.open({ projectRoot: root, sessionId })
}

/**
 * The Project's history changed: a Session whose tree main builds from its Vendor's process is asked again
 * when its `modifiedAt` there changed since it was last looked at, and a Session main did not find also when
 * the history names it for the first time (main may know it by now).
 */
function noteHistory(root: string, history: readonly { sessionId: string; modifiedAt: number }[]): void {
  for (const { sessionId, modifiedAt } of history) {
    const key = keyOf(root, sessionId)
    const reader = readers.get(key)
    if (reader === undefined || reader.modifiedAt === modifiedAt) continue
    const seenBefore = reader.modifiedAt !== undefined
    reader.modifiedAt = modifiedAt
    const files = useSubagentsStore.getState().bySession[key]
    if (files !== undefined && (!files.found || (seenBefore && files.tree !== undefined))) pushed.refresh({ projectRoot: root, sessionId })
  }
}

/** The hooks tell whether a Session's tree, live events included, has a running Subagent. */
function noteRunning(root: string, sessionId: string, running: boolean): void {
  const reader = readers.get(keyOf(root, sessionId))
  if (reader === undefined || reader.live === running) return
  reader.live = running
  // One that just ended writes its files, and the event of one may be lost.
  if (!running) pushed.refresh({ projectRoot: root, sessionId })
}

function release(root: string, sessionId: string): void {
  const key = keyOf(root, sessionId)
  const reader = readers.get(key)
  if (reader === undefined) return
  reader.users -= 1
  if (reader.users > 0) return
  pushed.close({ projectRoot: root, sessionId })
  readers.delete(key)
  trees.delete(key)
  useSubagentsStore.setState(({ bySession }) => {
    const rest = { ...bySession }
    delete rest[key]
    return { bySession: rest }
  })
}

// ── hooks ───────────────────────────────────────────────────────────────────

/** The tree of one Session from its files and, for a Session of worfy, its live events. */
export function treeOf(files: SessionFiles | undefined, events: readonly AgentEvent[] | undefined): readonly SubagentInfo[] {
  if (files?.tree !== undefined) return files.tree.length === 0 ? EMPTY_TREE : files.tree
  const live = events && events.length > 0 ? liveSignals(events) : []
  if ((files === undefined || (files.signals.length === 0 && files.files.length === 0)) && live.length === 0) return EMPTY_TREE
  return buildSubagentTree({ signals: [...(files?.signals ?? []), ...live], files: files?.files ?? [], processStartedAt: files?.processStartedAt })
}

interface BuiltTree {
  files: SessionFiles | undefined
  events: readonly AgentEvent[] | undefined
  relevant: readonly AgentEvent[]
  tree: readonly SubagentInfo[]
}

/** The last tree of each Session and what it was built from: text streaming in does not rebuild it. */
const trees = new Map<string, BuiltTree>()
const sameEvents = (a: readonly AgentEvent[], b: readonly AgentEvent[]): boolean => a.length === b.length && a.every((event, index) => event === b[index])

function cachedTree(key: string, files: SessionFiles | undefined, events: readonly AgentEvent[] | undefined): readonly SubagentInfo[] {
  const last = trees.get(key)
  // Another Session's log changed, not this one's: nothing of it is read again.
  if (last && last.files === files && last.events === events) return last.tree
  const relevant = events ? relevantOf(events) : []
  const tree = last && last.files === files && sameEvents(last.relevant, relevant) ? last.tree : treeOf(files, events)
  trees.set(key, { files, events, relevant, tree })
  return tree
}

/** When each Subagent of a live Session last started, by the ids its steps may name it by. */
function lastStarts(events: readonly AgentEvent[]): ReadonlyMap<string, number> {
  const starts = new Map<string, number>()
  for (const event of events) {
    if (event.type !== 'subagent' || event.phase !== 'started' || event.at === undefined) continue
    for (const id of [event.toolUseId, event.taskId]) if (id !== null) starts.set(id, event.at)
  }
  return starts
}

/**
 * Whether the end the tree has of a Subagent is of a task before the one that started at `startedAt`: Codex names a Subagent
 * by its thread whatever the number of its tasks, and the tree may have been read before the last (worfy-polish ticket 613).
 */
const endedBefore = ({ startedAt: first, durationMs }: SubagentInfo, startedAt: number | undefined): boolean =>
  startedAt !== undefined && first !== null && durationMs !== null && first + durationMs < startedAt

/**
 * The Subagent trees of several Sessions of the Project at `root`, by Session id, kept current
 * while the calling component is mounted. The same object while nothing changed.
 */
export function useSubagentTrees(root: string | undefined, sessionIds: readonly string[]): ReadonlyMap<string, readonly SubagentInfo[]> {
  const { history } = useClaudeHome(root)
  const ids = sessionIds.join('\n')
  useEffect(() => {
    if (root === undefined || ids === '') return
    const list = ids.split('\n')
    for (const sessionId of list) acquire(root, sessionId)
    return () => {
      // Released after the next run of this effect has taken its own list: React runs the cleanup
      // and the next effect in one go, so a Session in both lists keeps its reader, its files and
      // its tree instead of dropping them and being read again.
      queueMicrotask(() => {
        for (const sessionId of list) release(root, sessionId)
      })
    }
  }, [root, ids])
  const bySession = useSubagentsStore((store) => store.bySession)
  // Only these Sessions' logs are read, and the Map stays the same while every tree of it does.
  const trees = useSessions(
    root === undefined ? NO_SESSIONS : sessionIds,
    useShallow((logs: SessionLogs) => {
      const trees = new Map<string, readonly SubagentInfo[]>()
      if (root === undefined) return trees
      // The files as they are now: another reader of the Session may have them before this one renders with them.
      const files = useSubagentsStore.getState().bySession
      for (const sessionId of ids === '' ? [] : ids.split('\n')) {
        const key = keyOf(root, sessionId)
        const tree = cachedTree(key, files[key], logs[sessionId]?.events)
        if (tree.length > 0) trees.set(sessionId, tree)
      }
      return trees
    }),
  )
  // After the effect above, so a Session new to the list has its reader by now.
  useEffect(() => {
    if (root === undefined || ids === '') return
    for (const sessionId of ids.split('\n')) noteRunning(root, sessionId, anyRunning(trees.get(sessionId) ?? EMPTY_TREE))
  }, [root, ids, trees])
  // The steps a Session's store keeps of a Subagent its tree says ended go (worfy-agent-activity ticket 05): a live
  // Codex Session sends no event at the end of a Subagent's own Subagent, so only its tree tells.
  useEffect(() => {
    for (const [sessionId, tree] of trees) {
      const log = useSessionLogs.getState().logs[sessionId]
      if (log?.steps === undefined) continue
      const startedAt = lastStarts(log.events)
      const ended = flattenSubagents(tree).flatMap((info) => {
        const key = info.status === 'running' ? null : subagentLineKey(info)
        return key === null || endedBefore(info, startedAt.get(key)) ? [] : [key]
      })
      if (ended.length > 0) dropSubagentSteps(sessionId, ended)
    }
  }, [trees])
  useEffect(() => {
    if (root !== undefined && ids !== '') noteHistory(root, history)
  }, [root, ids, history, bySession])
  return trees
}

/** The Subagent tree of one Session. */
export function useSubagentTree(root: string | undefined, sessionId: string | null | undefined): readonly SubagentInfo[] {
  const ids = useMemo(() => (sessionId ? [sessionId] : []), [sessionId])
  const trees = useSubagentTrees(root, ids)
  return (sessionId ? trees.get(sessionId) : undefined) ?? EMPTY_TREE
}

/**
 * The Subagents at work in a Session whose tree is built in main (a Codex Session's), those of its running turn too, which
 * are no background tasks.
 * As a view that reads the tree has it, the Canvas and the tabs of the Session view among them; none before one did.
 */
export function vendorSubagentsAtWork(sessionId: string, { bySession }: SubagentsStore = useSubagentsStore.getState()): readonly SubagentInfo[] {
  const key = Object.keys(bySession).find((each) => each.endsWith(`\0${sessionId}`))
  return subagentsAtWork((key === undefined ? undefined : bySession[key]?.tree) ?? EMPTY_TREE)
}

/** The same, kept current while the calling component is mounted. */
export const useVendorSubagentsAtWork = (sessionId: string): readonly SubagentInfo[] => useSubagentsStore(useShallow((store) => vendorSubagentsAtWork(sessionId, store)))

// ── the status line of a working Subagent ───────────────────────────────────

// What a working Subagent does now (worfy-agent-activity ticket 04): the lines of agent-status.ts, from the live events
// of the Session, as the spike of ticket 01 chose. A Claude Code Subagent's steps are the events whose `parentToolUseId`
// is its Agent call — the tree's `toolUseId` — in the background too; a Codex Subagent's are its thread's items, which
// main gives with the thread's id — the tree's `agentId` — as `parentToolUseId` (src/main/vendors/codex/items.ts,
// follow). A Session worfy does not hold has no live events, and so no lines: its Subagents look as they did. A Linked
// machine gets the same events on `agent.event` and draws the same lines; the answer of `claudeHome.subagents` carries
// none. A line shows only while its Subagent's tree says it runs.

const NO_LINES: ReadonlyMap<string, AgentStatusLine> = new Map()

interface SessionLines {
  track: (events: readonly AgentEvent[], first?: number) => AgentStatus
  status: AgentStatus | null
  steps: SessionLog['steps']
  lines: ReadonlyMap<string, AgentStatusLine>
}

/**
 * The lines of each live Session read so far, by Session id: its tracker takes in only the events that came since. A
 * Session with no log, or whose last event closed it, keeps none.
 */
const linesBySession = new Map<string, SessionLines>()

// The tracker of a Session whose log went away goes with it: it holds events of that log.
useSessionLogs.subscribe(({ logs }) => {
  for (const sessionId of linesBySession.keys()) if (logs[sessionId] === undefined) linesBySession.delete(sessionId)
})

/** How many Sessions keep a tracker of their lines now; for tests. */
export const trackedLineSessions = (): number => linesBySession.size

const sameLine = (a: AgentStatusLine, b: AgentStatusLine): boolean => a.key === b.key && a.text === b.text && a.since === b.since

/** The Session closed and nothing came after: none of its Subagents works any more (agent-status.ts ends them all). */
const closed = (events: readonly AgentEvent[]): boolean => {
  const last = events.at(-1)
  return last?.type === 'state' && last.state === 'closed'
}

/**
 * The status lines of the working Subagents of a live Session, by the id of their thread of steps (subagentLineKey). A
 * line that did not change keeps its object, and the map stays the same while none changed: a Node that reads one
 * line draws again only when that line changes. A closed Session lets its tracker go; one resumed after that starts a
 * new tracker from its first event.
 */
export function subagentLinesOf(sessionId: string, log: Pick<SessionLog, 'events' | 'first' | 'steps'> | undefined): ReadonlyMap<string, AgentStatusLine> {
  // The store drops every Subagent's steps when the Session closes: steps kept after that came after it.
  const steps = log?.steps !== undefined && Object.keys(log.steps).length > 0
  if (log === undefined || (!steps && (log.events.length === 0 || closed(log.events)))) {
    linesBySession.delete(sessionId)
    return NO_LINES
  }
  let kept = linesBySession.get(sessionId)
  if (kept === undefined) {
    kept = { track: statusTracker(), status: null, steps: undefined, lines: NO_LINES }
    linesBySession.set(sessionId, kept)
  }
  // A Subagent's steps are kept apart from the main thread (session-log.ts, `steps`): its line comes from them.
  const status = kept.track(log.events, log.first)
  if (status === kept.status && log.steps === kept.steps) return kept.lines
  kept.status = status
  kept.steps = log.steps
  const fresh = agentStatusLines(status, log.steps).subagents
  let changed = fresh.size !== kept.lines.size
  const lines = new Map<string, AgentStatusLine>()
  for (const [id, line] of fresh) {
    const before = kept.lines.get(id)
    const same = before !== undefined && sameLine(before, line)
    lines.set(id, same ? before : line)
    if (!same) changed = true
  }
  if (changed) kept.lines = lines.size === 0 ? NO_LINES : lines
  return kept.lines
}

/** The id a Subagent's steps name it by: its Agent call's (Claude Code), else its own (a Codex Subagent's thread). */
export const subagentLineKey = (info: Pick<SubagentInfo, 'toolUseId' | 'agentId'>): string | null => info.toolUseId ?? info.agentId

/** What the Subagent `info` of the Session `sessionId` does now; null when it does not run or its Session sent no step. */
export function useSubagentLine(sessionId: string | null | undefined, info: Pick<SubagentInfo, 'toolUseId' | 'agentId' | 'status'>): AgentStatusLine | null {
  const id = info.status === 'running' ? (sessionId ?? null) : null
  const key = subagentLineKey(info)
  const ids = useMemo(() => (id === null ? [] : [id]), [id])
  return useSessions(ids, (logs) => (id === null || key === null ? null : (subagentLinesOf(id, logs[id]).get(key) ?? null)))
}

/** The status lines of the working Subagents of the Session `sessionId`, by subagentLineKey; none for no Session. */
export function useSubagentLines(sessionId: string | null | undefined): ReadonlyMap<string, AgentStatusLine> {
  const id = sessionId ?? null
  const ids = useMemo(() => (id === null ? [] : [id]), [id])
  return useSessions(ids, (logs) => (id === null ? NO_LINES : subagentLinesOf(id, logs[id])))
}

// ── how a Subagent's time is shown ──────────────────────────────────────────

/** "45s", "6m 05s", "1h 02m". */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** The tooltip of an `interrupted` Subagent's status (ADR-0085). */
export const INTERRUPTED_TOOLTIP = "The Session's process restarted after this agent's last record: it was stopped from outside, not by a failure"

/** A Subagent's status with how long it has run (`running 1m 05s`) or ran (`done 2m 55s`, `Interrupted 4m 10s`). */
export function statusLabel(agent: Pick<SubagentInfo, 'status' | 'startedAt' | 'durationMs'>, now: number): string {
  const label = agent.status === 'interrupted' ? 'Interrupted' : agent.status
  if (agent.status === 'running') return agent.startedAt === null ? label : `${label} ${formatElapsed(now - agent.startedAt)}`
  return agent.durationMs === null ? label : `${label} ${formatElapsed(agent.durationMs)}`
}

/** Now, redrawn every second while `ticking`: a running Subagent's time goes on. */
export function useTick(ticking: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

// ── hidden Subagents ────────────────────────────────────────────────────────

// The entries the user hid with «Hide» (worfy-polish ticket 45, ADR-0085), kept by main in the
// Project's data folder. Read once per Project while the window runs; each Hide and «Show hidden
// Subagents» answers the whole list again.

interface HiddenStore {
  /** By Project id. */
  byProject: Readonly<Record<string, HiddenSubagents['sessions']>>
}

const NOTHING_HIDDEN: HiddenSubagents['sessions'] = {}
const NO_IDS: ReadonlySet<string> = new Set()
export const useHiddenSubagentsStore = create<HiddenStore>(() => ({ byProject: {} }))
const asked = new Set<string>()
/** How many Hide and Show answers each Project has had: a first read asked before one of them is older than it. */
const changes = new Map<string, number>()

function setHidden(projectId: string, sessions: HiddenSubagents['sessions']): void {
  useHiddenSubagentsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [projectId]: sessions } }))
}

/** A Hide or Show answer: the whole list as main has it after the change. */
function changedHidden(projectId: string, sessions: HiddenSubagents['sessions']): void {
  changes.set(projectId, (changes.get(projectId) ?? 0) + 1)
  setHidden(projectId, sessions)
}

function loadHidden(projectId: string): void {
  if (asked.has(projectId)) return
  asked.add(projectId)
  const before = changes.get(projectId) ?? 0
  void invoke('claudeHome.hiddenSubagents', { projectId }).then((result) => {
    if (result.ok) {
      // A Hide answered while this read was under way already gave a newer list.
      if ((changes.get(projectId) ?? 0) === before) setHidden(projectId, result.value.sessions)
    } else {
      asked.delete(projectId)
      console.error(`claudeHome.hiddenSubagents ${projectId} failed:`, result.error)
    }
  })
}

/** The hidden Subagent entries of a Project, by Session id; none until main has answered. */
export function useHiddenSubagents(projectId: string | undefined): HiddenSubagents['sessions'] {
  useEffect(() => {
    if (projectId !== undefined) loadHidden(projectId)
  }, [projectId])
  return useHiddenSubagentsStore((store) => (projectId === undefined ? NOTHING_HIDDEN : (store.byProject[projectId] ?? NOTHING_HIDDEN)))
}

/** Hides entries of a Session (any status); the list then comes from main's answer. */
export async function hideSubagents(projectId: string, sessionId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const result = await invoke('claudeHome.hideSubagents', { projectId, sessionId, ids: [...ids] })
  const key = `subagents-hide:${sessionId}`
  if (result.ok) {
    // What was refused before is hidden now, also one by one or with others that have finished since.
    const hidden = new Set(result.value.sessions[sessionId])
    const refused = toasts.getState().toasts.find(({ id }) => id === key)?.about
    if (refused?.split('\n').every((id) => hidden.has(id)) === true) dismissToast(key)
    changedHidden(projectId, result.value.sessions)
  } else showToast({ kind: 'error', key, about: ids.join('\n'), projectId, text: `Could not hide the Subagents: ${shownReason('claudeHome.hideSubagents', result.error)}` })
}

/** «Show hidden Subagents»: every hidden entry of the Session shows again. */
export async function showHiddenSubagents(projectId: string, sessionId: string): Promise<void> {
  const result = await invoke('claudeHome.showSubagents', { projectId, sessionId })
  const key = `subagents-show:${sessionId}`
  if (result.ok) {
    dismissToast(key)
    changedHidden(projectId, result.value.sessions)
  } else showToast({ kind: 'error', key, projectId, text: `Could not show the hidden Subagents: ${shownReason('claudeHome.showSubagents', result.error)}` })
}

/** The hidden ids of one Session as a set. */
export const hiddenIdsOf = (hidden: HiddenSubagents['sessions'], sessionId: string | null | undefined): ReadonlySet<string> => {
  const ids = sessionId ? hidden[sessionId] : undefined
  return ids === undefined || ids.length === 0 ? NO_IDS : new Set(ids)
}

/**
 * The tree without the hidden entries. A hidden entry's own Subagents take its place under its
 * parent: hiding a finished entry never hides a running one under it. The same tree when nothing
 * of it is hidden.
 */
export function withoutHidden(tree: readonly SubagentInfo[], hidden: ReadonlySet<string>): readonly SubagentInfo[] {
  if (hidden.size === 0 || !flattenSubagents(tree).some((info) => hidden.has(info.id))) return tree
  const level = (list: readonly SubagentInfo[], depth: number): SubagentInfo[] =>
    list.flatMap((info) => (hidden.has(info.id) ? level(info.children, depth) : [{ ...info, depth, children: level(info.children, depth + 1) }]))
  return level(tree, 1)
}

/** The ids of every entry of `list` and below it that has ended — done, error or interrupted — for «Hide finished». */
export const finishedIds = (list: readonly SubagentInfo[]): string[] => flattenSubagents(list).flatMap((info) => (info.status === 'running' ? [] : [info.id]))

/** Folded with the done ones: ended without a failure (ADR-0085). */
export const folds = (info: Pick<SubagentInfo, 'status'>): boolean => info.status === 'done' || info.status === 'interrupted'

/** What a fold of finished Subagents says: `3 done`, `3 done · 2 interrupted`, `2 interrupted`. */
export function foldLabel(list: readonly Pick<SubagentInfo, 'status'>[]): string {
  const done = list.filter((info) => info.status === 'done').length
  const interrupted = list.filter((info) => info.status === 'interrupted').length
  return [done > 0 || interrupted === 0 ? `${done} done` : null, interrupted > 0 ? `${interrupted} interrupted` : null].filter((part) => part !== null).join(' · ')
}
