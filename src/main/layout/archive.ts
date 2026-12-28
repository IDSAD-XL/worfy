// The automatic archive of finished Sessions (ADR-0076): main takes Session Nodes whose Session is
// over off the Canvas, into the `archived` field of their Layout Node (src/shared/layout/types.ts).
// Nothing is deleted: the Node stays in the Layout with its place, and its transcript is not touched.
//
// - The rule is archiveCandidates(), a pure function (ADR-0076, points 1–2). A Session whose
//   transcript tells no time — Claude Code deletes transcripts past its cleanup period — is idle
//   since its Node's `touchedAt`; a run of the timer starts that clock with a `touch` without a
//   screen when the Node has none (sessionsWithoutClock; ADR-0076, Amendments).
// - A run during which `git worktree list` failed archives nothing and starts no clock: a worktree
//   outside the root then drops out of the live Sessions (and maybe of the transcripts), and a
//   Session running there would look finished (ADR-0076, Amendments).
// - A Codex Session is idle since its thread last changed, which Codex tells (AutoArchiveDeps.codexHistory,
//   src/main/vendors/codex/thread-times.ts), asked only by a run that has a Codex Node to decide on. While Codex does not
//   answer, the run leaves its Nodes and starts no clock for them; the Nodes of Claude Code go on, and the next tick asks
//   again. A thread Codex answered without counts as a Session without a transcript (worfy-polish ticket 411).
// - AutoArchiver runs a Project of this Machine when main first reads its Layout, and then every
//   ARCHIVE_TICK_MS with the others (point 3; ADR-0076, Amendments). main does it, not a window: two screens of one Project archive once (ADR-0053), and
//   a Project watched only by a read-only Linked machine is archived too (ADR-0066). One run of a
//   Project is one `archive` operation with a new batch id, sent without a screen, so no screen's
//   undo history records it (ADR-0016).
// - A Session that came back to life (`claude --resume`) is restored by main, also without a
//   screen (point 6): whenever main sees the Project's live Sessions — on its own runs and on every
//   read of a registry watcher (src/main/ipc/claude-home.ts, liveSessionListeners). Codex tells no live Sessions: an
//   archived Codex Node comes back once its thread changed after the archive, by the lists main reads anyway — those
//   the windows poll (codexSessionsListeners) and its own runs' (seeCodex); no Codex is started to look for one.
// - A run takes only a Project whose Layout main already holds — a window, a Linked machine or main
//   itself read it. A Project nobody opened since the start keeps its layout.json unread, as before
//   the archive; its first run comes the moment main reads it (LayoutStore.onFirstRead), so a
//   Project opened at start is archived at start.
// - A tick runs only a Project whose run can end otherwise than its last one (worfy-perf ticket 11): its
//   Layout or settings changed; a Session of its Nodes came to life or ended; its worktrees or transcript
//   folders changed (archiveStamps); the Bindings or the workflow changed while a Binding decides; or one
//   of its Nodes became due by age alone (nextDue) — and any Project at least every ARCHIVE_FULL_MS. A
//   transcript that grew only makes its Node due later, so a run at the old time finds that out.
// - The threshold comes from archiveSettings(), over the Setting of Settings → Canvas of this
//   Machine (`sessionArchive`, worfy-canvas ticket 08, point 7), read at every run; 24 h by default
//   (point 10, worfy-canvas ticket 10).
// - Every batch of a run is announced to the windows (onArchiveBatch, `layout.archived`); their
//   toast «Archived N finished sessions» has Undo, which brings back that batch alone, without a
//   screen (restoreBatch, `layout.restoreBatch`; point 8). A window whose page did not listen yet
//   asks for the latest batches once it does (recentBatches, `layout.recentBatches`).
// - «Archive finished sessions now» (point 9) asks main for the candidates of one Project
//   (AutoArchiver.candidatesNow, channel `layout.archiveCandidates`) by the same rule, with 24 h
//   under «Never»; the screen archives them itself, as one step of its undo history. «Archive all» of the sidebar's
//   group Finished asks the same way with `all` (AutoArchiver.allNow, worfy-polish ticket 553): no threshold, a Product
//   Session too, but not a Node whose queue still waits after a restart.
// - Every `archive` that comes over IPC — that command, Archive on a Session Node, a redo, the undo of a Restore — goes
//   through archiveFromScreen(): main drops the Nodes the rule never takes as they are at the write
//   (Keep, pinned, a live Session), so no screen archives a kept or running Session (points 2 and 6).
// - A Product Session's Node (isProductSessionNode) leaves the Canvas only by the user: the rule never
//   takes it — not the timer at any threshold, not the ticket-done rule, not «Archive finished sessions
//   now» — and starts no clock for it. Archive on its Node (src/renderer/canvas/archive-node.ts,
//   archiveSessionNode) and the undo of a Restore archive it through archiveFromScreen, and Restore
//   brings it back (worfy-product-session ticket 37; ADR-0076, Amendments).
// - A Session Node on which a restart of worfy left something — a turn cut off or a queue that waits for a decision or
//   for Continue (live-sessions.json, src/main/agent/continuity.ts) — is not finished, however old its transcript: the
//   rule passes it by, at the first read of the Layout already, and «Archive finished sessions now» does not offer it. Its
//   own Archive takes it, and the next start then drops the record (worfy-polish ticket 332).
import { resolve } from 'node:path'
import type { AgentSignals, BindingTarget, BindingWorkflow } from '../../shared/binding/resolve'
import { resolveBinding } from '../../shared/binding/resolve'
import type { ManualBinding } from '../../shared/ipc/bindings'
import { isLaunchBinding } from '../../shared/ipc/bindings'
import { isProductSessionNode, SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import type { ArchiveBatchEvent, ArchiveCandidate } from '../../shared/ipc/layout'
import { stillInBatch } from '../../shared/layout/derived'
import { isArchived, type LayoutNode, type LayoutOp, type LayoutState } from '../../shared/layout/types'
import type { SessionArchive, SessionArchiveAfter } from '../../shared/settings/app-settings'
import { ClaudeHomeRegistry, isProjectFolder, keptGitWorktrees, processState, type RegistryFolders, type RegistryOptions } from '../claude-home/registry'
import { namesWorktrees, worktreesStamp } from '../claude-home/worktree-lists'
import { appNow } from '../clock'
import { samePath } from '../harness/status-line'
import { labelled } from '../perf/watchdog'
import type { LayoutStore } from './store'

/** How often the archive runs after the run at start (ADR-0076, point 3). */
export const ARCHIVE_TICK_MS = 10 * 60_000

/**
 * At most how long a tick passes a Project by: what its stamps do not tell is seen after this time. Not longer than
 * TICKET_DONE_GRACE_MS: a transcript that grew may say another Ticket, and the run after the grace reads it.
 */
export const ARCHIVE_FULL_MS = 60 * 60_000

/** How long after its last record a Session of a done Ticket stays (ADR-0076, point 1). */
export const TICKET_DONE_GRACE_MS = 60 * 60_000

/** The Machine's settings of the archive (ADR-0076, point 7). */
export interface ArchiveSettings {
  /** Idle time after which a finished Session is archived, in ms; null — «Never»: nothing is archived. */
  idleMs: number | null
  /** «…and when their Ticket is done»: also archive a finished Session of a done Ticket after TICKET_DONE_GRACE_MS. */
  ticketDone: boolean
}

/** «Never»: the archive is off. */
export const ARCHIVE_NEVER: ArchiveSettings = { idleMs: null, ticketDone: false }

const HOUR_MS = 60 * 60_000

/** The idle time of each threshold of Settings → Canvas; null — «Never». */
const IDLE_MS: Readonly<Record<SessionArchiveAfter, number | null>> = { never: null, '6h': 6 * HOUR_MS, '24h': 24 * HOUR_MS, '3d': 72 * HOUR_MS, '7d': 168 * HOUR_MS }

/** The archive settings of this Machine, from its Setting (sessionArchiveOf); they apply to its Projects (ADR-0076, point 7). */
export function archiveSettings(setting: SessionArchive): ArchiveSettings {
  return { idleMs: IDLE_MS[setting.after], ticketDone: setting.ticketDone }
}

/** The idle time «Archive finished sessions now» takes while the Setting is «Never» (worfy-canvas ticket 08). */
export const ARCHIVE_NOW_IDLE_MS = 24 * HOUR_MS

/** The settings of «Archive finished sessions now»: the Machine's, with ARCHIVE_NOW_IDLE_MS under «Never». */
export function archiveNowSettings(settings: ArchiveSettings): ArchiveSettings {
  return settings.idleMs === null ? { ...settings, idleMs: ARCHIVE_NOW_IDLE_MS } : settings
}

/**
 * How often the timer runs: ARCHIVE_TICK_MS, or WORFY_ARCHIVE_TICK_MS when it is a whole number of
 * ms above zero — the e2e tests speed the timer up with it.
 */
export function archiveTickMs(env: NodeJS.ProcessEnv): number {
  const given = env.WORFY_ARCHIVE_TICK_MS
  return given !== undefined && /^[1-9]\d*$/.test(given) ? Number(given) : ARCHIVE_TICK_MS
}

/** A Session in the registry of live Sessions; any status counts, `unknown` too. */
export interface LiveSessionLike {
  sessionId: string
  status: string
}

/** A transcript of the Project: its Session and the ISO time of its last record. */
export interface HistoryLike {
  sessionId: string
  lastAt?: string | undefined
}

export type { ArchiveCandidate }

/** The Session a Session Node shows, or null when it names none (a Session worfy starts, before Claude Code reported it). */
const sessionOf = (node: LayoutNode): string | null => {
  const id = node.data.sessionId
  return typeof id === 'string' && id !== '' ? id : null
}

/** A Session Node of a Codex Session: its last record is in Codex's history, not under the Claude home. */
const isCodexNode = (node: LayoutNode): boolean => node.data.vendor === 'codex'

/** A Session Node that passed the cheap checks of the rule, and how long its Session has been idle. */
interface IdleSession {
  node: LayoutNode
  sessionId: string
  idle: number
}

/** A Session Node the rule may take before any time is looked at, with the Session it names. */
interface FinishedSession {
  node: LayoutNode
  sessionId: string
  /** The time of the last record of its transcript in ms, or undefined when there is none or it tells none. */
  lastAt: number | undefined
}

/**
 * The Session Nodes of kind `session`, not archived, not pinned, without Keep, not a Product
 * Session's, naming a Session that is not live. Every entry of `live` is live, whatever its status
 * — `unknown` too (not known — not closed, ADR-0031). A Product Session stays until the user
 * archives it (worfy-product-session ticket 37; ADR-0076, Amendments).
 */
function finishedSessions(nodes: readonly LayoutNode[], live: readonly LiveSessionLike[], history: readonly HistoryLike[]): FinishedSession[] {
  const alive = new Set(live.map((session) => session.sessionId))
  const lastAt = new Map(history.map((session) => [session.sessionId, session.lastAt === undefined ? Number.NaN : Date.parse(session.lastAt)]))
  return nodes.flatMap((node): FinishedSession[] => {
    if (node.kind !== SESSION_NODE_KIND || isArchived(node) || node.pinned || node.keep === true || isProductSessionNode(node)) return []
    const sessionId = sessionOf(node)
    if (sessionId === null || alive.has(sessionId)) return []
    const last = lastAt.get(sessionId)
    return [{ node, sessionId, lastAt: last === undefined || Number.isNaN(last) ? undefined : last }]
  })
}

/**
 * The Session Nodes the rule may take, before any threshold: the finished ones not touched less
 * than `threshold` ago, with their idle time counted from the last record of their transcript or,
 * when the transcript tells no time (Claude Code deleted it past its cleanup period, or it has no
 * record yet), from the Node's `touchedAt` (ADR-0076, Amendments). A Node with neither is left.
 */
function idleSessions(nodes: readonly LayoutNode[], live: readonly LiveSessionLike[], history: readonly HistoryLike[], now: number, threshold: number): IdleSession[] {
  return finishedSessions(nodes, live, history).flatMap(({ node, sessionId, lastAt }): IdleSession[] => {
    if (node.touchedAt != null && now - node.touchedAt < threshold) return []
    const since = lastAt ?? node.touchedAt ?? undefined
    return since === undefined ? [] : [{ node, sessionId, idle: now - since }]
  })
}

/**
 * The ids of the Session Nodes the rule could take but has no time for: their transcript tells
 * none and they have no `touchedAt`. A run of the timer starts their clock with a `touch` without a
 * screen (AutoArchiver.run), so such a Node is archived one threshold after the archive first saw
 * it, unless its Session comes back (ADR-0076, Amendments).
 */
export function sessionsWithoutClock(nodes: readonly LayoutNode[], live: readonly LiveSessionLike[], history: readonly HistoryLike[]): string[] {
  return finishedSessions(nodes, live, history)
    .filter(({ node, lastAt }) => lastAt === undefined && node.touchedAt == null)
    .map(({ node }) => node.id)
}

/**
 * The Session Nodes to archive now, in the order of the Layout (ADR-0076, points 1–2).
 *
 * A candidate passes the cheap checks of idleSessions() and either idled past `settings.idleMs`
 * since the last record of its transcript (`idle`), or, when `settings.ticketDone`, is bound to a
 * Ticket the workflow model says is done and had its last record over TICKET_DONE_GRACE_MS ago
 * (`ticket-done`). The Orchestrator is another kind, so the rule does not see it; a Product
 * Session's Node is never a candidate. «Never» (`idleMs` null) gives nothing.
 */
export function archiveCandidates(
  nodes: readonly LayoutNode[],
  live: readonly LiveSessionLike[],
  history: readonly HistoryLike[],
  workflow: BindingWorkflow | undefined,
  bindings: ReadonlyMap<string, BindingTarget | null>,
  now: number,
  settings: ArchiveSettings,
): ArchiveCandidate[] {
  const threshold = settings.idleMs
  if (threshold === null) return []
  const done = (target: BindingTarget | null | undefined): boolean =>
    target?.kind === 'ticket' && workflow !== undefined && workflow.tickets.some((ticket) => ticket.epic === target.epic && ticket.num === target.num && ticket.state === 'done')
  return idleSessions(nodes, live, history, now, threshold).flatMap(({ node, sessionId, idle }): ArchiveCandidate[] => {
    if (idle > threshold) return [{ id: node.id, sessionId, rule: 'idle' }]
    if (settings.ticketDone && idle > TICKET_DONE_GRACE_MS && done(bindings.get(sessionId))) return [{ id: node.id, sessionId, rule: 'ticket-done' }]
    return []
  })
}

/**
 * The Sessions whose Binding can decide whether they are archived now: those only the ticket-done
 * rule could take — past the grace but not past the idle threshold. Reading a Binding costs a
 * transcript lookup (git and a folder walk), so it is asked for these alone.
 */
export function bindingsNeeded(nodes: readonly LayoutNode[], live: readonly LiveSessionLike[], history: readonly HistoryLike[], now: number, settings: ArchiveSettings): string[] {
  const threshold = settings.idleMs
  if (threshold === null || !settings.ticketDone) return []
  return idleSessions(nodes, live, history, now, threshold)
    .filter(({ idle }) => idle > TICKET_DONE_GRACE_MS && idle <= threshold)
    .map(({ sessionId }) => sessionId)
}

/**
 * When the rule can next take a Node, or start a clock, by the passing of time alone: the earliest time one of the
 * Nodes that stay crosses a threshold of archiveCandidates(). Infinity when none does, and under «Never». A Node the
 * ticket-done rule could take now, with no Binding in `bindings` (the Bindings the run read), is due at once; one
 * with a Binding waits for a change of it or of the workflow until the idle threshold.
 */
export function nextDue(nodes: readonly LayoutNode[], live: readonly LiveSessionLike[], history: readonly HistoryLike[], bindings: ReadonlyMap<string, unknown>, settings: ArchiveSettings): number {
  const threshold = settings.idleMs
  if (threshold === null) return Number.POSITIVE_INFINITY
  return finishedSessions(nodes, live, history).reduce((earliest, { node, sessionId, lastAt }) => {
    const since = lastAt ?? node.touchedAt ?? undefined
    if (since === undefined) return Number.NEGATIVE_INFINITY // its clock is yet to be started
    const untouched = node.touchedAt == null ? Number.NEGATIVE_INFINITY : node.touchedAt + threshold
    const byIdle = Math.max(since + threshold + 1, untouched)
    const byTicket = settings.ticketDone && !bindings.has(sessionId) ? Math.max(since + TICKET_DONE_GRACE_MS + 1, untouched) : byIdle
    return Math.min(earliest, byIdle, byTicket)
  }, Number.POSITIVE_INFINITY)
}

/** The archive's registry, with the count of failed worktree lists. */
export type ArchiveRegistry = ClaudeHomeRegistry & {
  /** How many times listing a Project's git worktrees failed (an error or git's timeout) so far. */
  worktreeFailures(): number
}

/**
 * The registry of live Sessions the archive reads: a process whose state cannot be told (`ps` or
 * PowerShell did not answer) counts as running, so its Session is never taken for finished
 * (ADR-0031), as for the Subagent tree (src/main/claude-home/subagents.ts). A worktree list that
 * fails (`listWorktrees` throws; `git worktree list` by default) reads as no worktrees, as in the
 * other registries, and is counted, so a run knows its reads may have missed a worktree.
 */
export function archiveRegistry(
  options: RegistryFolders & { processState?: typeof processState; listWorktrees?: RegistryOptions['listWorktrees'] },
): ArchiveRegistry {
  const state = options.processState ?? processState
  const list = options.listWorktrees ?? keptGitWorktrees
  let failures = 0
  const folders: RegistryFolders = options.homes === undefined ? { home: options.home } : { homes: options.homes }
  const registry = new ClaudeHomeRegistry({
    ...folders,
    listWorktrees: async (root) => {
      try {
        return await list(root)
      } catch {
        failures += 1
        return []
      }
    },
    isAlive: async (pid, procStart) => (await state(pid, procStart)) !== 'gone',
  })
  return Object.assign(registry, { worktreeFailures: () => failures })
}

/** A Project of this Machine as the archive needs it. */
export interface ArchiveProject {
  id: string
  path: string
}

/** What a run of a Project reads outside its Layout, the settings and the clock, as it is now. */
export interface ArchiveStamp {
  /** Equal while the live Sessions of its Nodes, its worktrees and its transcript folders are as they were; null: cannot be told. */
  sessions: string | null
  /** Equal while the stored Bindings and the workflow are as they were; null: cannot be told, or not asked. */
  bindings: string | null
  /** The Sessions of its Nodes that are live. */
  live: ReadonlySet<string>
}

/** The stamps of one tick: that of a Project whose Session Nodes name `sessionIds`; `bindings` only when they can decide. */
export type StampOf = (project: ArchiveProject, sessionIds: ReadonlySet<string>, bindings: boolean) => Promise<ArchiveStamp>

/** What archiveStamps() reads. */
export interface ArchiveStampSources {
  registry: Pick<ArchiveRegistry, 'liveAll' | 'transcriptFolders' | 'roots' | 'worktreeFailures'>
  /** The Project's stored Bindings, held in memory (src/main/layout/bindings.ts). */
  stored(projectId: string): readonly ManualBinding[]
  /** The workflow of the Project as main holds it now; null when main does not watch it. Starts and reads nothing. */
  heldWorkflow(project: ArchiveProject): Promise<BindingWorkflow | undefined | null>
  /** worktreesStamp(); a test's. */
  worktrees?: (root: string) => Promise<string | null>
}

/**
 * The stamps a tick compares. Once per tick: the folder of live Sessions, with the state of their processes, and the
 * times of the transcript folders. Per Project: the few files its worktrees follow from (worktreesStamp), what main
 * holds in memory of its Bindings and workflow, and its Sessions among the live ones; no transcript is asked about.
 * git runs only when the worktrees changed.
 */
export function archiveStamps({ registry, stored, heldWorkflow, worktrees = worktreesStamp }: ArchiveStampSources): () => Promise<StampOf> {
  type Roots = ReadonlyMap<string, { stamp: string; roots: string[] }>
  /** What the tick before asked about; a Project it did not ask about is dropped. */
  let known: Roots = new Map()
  /** The Project's root and worktrees, listed again when `stamp` changed; null when git failed, or listed none of a repository that has some. */
  const rootsOf = async (last: Roots, path: string, stamp: string): Promise<string[] | null> => {
    const kept = last.get(path)
    if (kept?.stamp === stamp) return kept.roots
    const failures = registry.worktreeFailures()
    const roots = await registry.roots({ path, local: true })
    return registry.worktreeFailures() !== failures || (roots.length === 1 && namesWorktrees(stamp)) ? null : roots
  }
  return async () => {
    const last = known
    const now = new Map<string, { stamp: string; roots: string[] }>()
    known = now
    const [live, folders] = await Promise.all([registry.liveAll(), registry.transcriptFolders()])
    folders.sort((a, b) => (a.name < b.name ? -1 : 1))
    return async (project, sessionIds, bindings) => {
      const worktreeStamp = await worktrees(project.path)
      const roots = worktreeStamp === null ? null : await rootsOf(last, project.path, worktreeStamp)
      if (worktreeStamp !== null && roots !== null) now.set(project.path, { stamp: worktreeStamp, roots })
      const own = live.filter(({ sessionId }) => sessionIds.has(sessionId))
      const workflow = bindings ? await heldWorkflow(project) : null
      return {
        sessions: roots === null ? null : JSON.stringify([worktreeStamp, own.map(({ sessionId, cwd }) => [sessionId, cwd]), folders.filter(({ name }) => isProjectFolder(name, roots))]),
        bindings: workflow === null ? null : JSON.stringify([stored(project.id), workflow]),
        live: new Set(own.map(({ sessionId }) => sessionId)),
      }
    }
  }
}

/** What the archive reads and writes; the app passes the real ones (src/main/index.ts), tests their own. */
export interface AutoArchiveDeps {
  store: Pick<LayoutStore, 'get' | 'peek' | 'apply' | 'onFirstRead'> & Partial<Pick<LayoutStore, 'askBrowsersFor'>>
  /** The Projects of this Machine. */
  projects(): readonly ArchiveProject[]
  /** The Project's live Sessions, from the registry under the Claude home. */
  live(project: ArchiveProject): Promise<readonly LiveSessionLike[]>
  /** The Project's transcripts, with the time of their last record. */
  history(project: ArchiveProject): Promise<readonly HistoryLike[]>
  /**
   * The Codex threads of this Machine, of any folder, with the time each last changed; null when Codex did not answer.
   * Asked only for a Project with a Codex Node to decide on. Without it the rule takes no Codex Node.
   */
  codexHistory?(): Promise<readonly HistoryLike[] | null>
  /** Ids of the Sessions worfy itself runs now: live, whatever the registry says. */
  running(): ReadonlySet<string>
  /**
   * The Session Nodes of the Project on which a restart of worfy left something that waits for a person
   * (LiveSessions.waitingNodes); without it, none. Not among `running`: a live Session cannot be archived by
   * hand, and brings its archived Node back.
   */
  waiting?(projectId: string): ReadonlySet<string>
  /** Whether what a restart left on that Node holds messages of a person (LiveSessions.messageWaits); without it, never. */
  messageWaits?(projectId: string, nodeId: string): boolean
  /** The workflow model as a Binding needs it; asked only while the ticket-done rule is on. */
  workflow(project: ArchiveProject): Promise<BindingWorkflow | undefined>
  /** The Binding target of each of these Sessions; asked only while the ticket-done rule is on. */
  bindings(project: ArchiveProject, sessionIds: readonly string[], workflow: BindingWorkflow | undefined): Promise<ReadonlyMap<string, BindingTarget | null>>
  settings(projectId: string): ArchiveSettings
  /** The clock, in ms; main's (appNow, src/main/clock.ts) by default. */
  now?: () => number
  /** A new batch id. */
  batchId(): string
  /**
   * How many times listing a Project's git worktrees failed so far (ArchiveRegistry). A run during
   * which it grows does not count a Session without a transcript time from its touchedAt.
   */
  worktreeFailures(): number
  /** The stamps of one tick (archiveStamps); without them a tick runs every Project. */
  stamps?: () => Promise<StampOf>
}

/** Whether a person may archive the Node: a Session Node on the Canvas, without Keep or a pin, whose Session is not among the `alive` ones. */
function archivedByHand(node: LayoutNode, alive: ReadonlySet<string>): boolean {
  if (node.kind !== SESSION_NODE_KIND || isArchived(node) || node.pinned || node.keep === true) return false
  const sessionId = sessionOf(node)
  return sessionId !== null && !alive.has(sessionId)
}

/** The Project's archived Session Nodes. */
const archivedSessionNodes = (nodes: readonly LayoutNode[]): LayoutNode[] => nodes.filter((node) => node.kind === SESSION_NODE_KIND && isArchived(node))

const sameRoot = (a: string, b: string): boolean => samePath(process.platform, resolve(a), resolve(b))

/** What a run reads before the rule: the transcripts, and the workflow model and Bindings when the ticket-done rule needs them. */
interface RuleReads {
  history: readonly HistoryLike[]
  /** Codex answered: its threads are in `history`. When it was silent, or not asked, the run leaves its Nodes. */
  codexTold: boolean
  workflow: BindingWorkflow | undefined
  bindings: ReadonlyMap<string, BindingTarget | null>
  /** The worktree list did not fail during the reads; when it did, the run archives nothing and starts no clock. */
  worktreesListed: boolean
}

/** What a run of a Project found and left: the run of the next tick would end the same while it holds. */
interface Walked {
  /** When the run began. */
  at: number
  stamp: Pick<ArchiveStamp, 'sessions' | 'bindings'>
  /** What the run read in memory, as a string: the Project's path, the settings, the Sessions worfy runs, the Nodes that wait. */
  held: string
  /** The revision of the Layout the run left. */
  revision: number
  /** nextDue() on that Layout. */
  due: number
  /** A Binding the run read may decide once it or the workflow changes. */
  bindings: boolean
}

/** What a run did. */
interface Run {
  archived: number
  /** The rest of Walked; null when the run passed the Project by or could not read what it needs. */
  left: Pick<Walked, 'revision' | 'due' | 'bindings'> | null
}

/** The Sessions the Project's Session Nodes name, archived ones included. */
function namedSessions(nodes: readonly LayoutNode[]): Set<string> {
  const ids = nodes.filter((node) => node.kind === SESSION_NODE_KIND).map(sessionOf)
  return new Set(ids.filter((id) => id !== null))
}

/** Runs the archive of every Project of this Machine and brings resumed Sessions back. */
export class AutoArchiver {
  /** The latest live Sessions main saw, by Project id: its own reads and the registry watchers'. */
  private readonly latestLive = new Map<string, readonly LiveSessionLike[]>()
  /** How many times each Project's live Sessions were seen: tells a read that a watcher reported while it went on. */
  private readonly seen = new Map<string, number>()
  /** The last run of a tick of each Project, by Project id. */
  private readonly walked = new Map<string, Walked>()

  private readonly now: () => number

  constructor(private readonly deps: AutoArchiveDeps) {
    this.now = deps.now ?? appNow
  }

  /**
   * A tick: runs every Project of this Machine whose run can end otherwise than its last one, one
   * after another; a Project that fails is logged and the rest go on.
   */
  async runAll(): Promise<void> {
    // A Project whose Layout main first reads while the stamps are taken is run by that read (start).
    const all = this.deps.projects()
    const projects = all.filter((project) => this.deps.store.peek(project.id) !== undefined)
    const ids = new Set(all.map(({ id }) => id))
    for (const id of this.walked.keys()) if (!ids.has(id)) this.walked.delete(id)
    // Taken by the first Project whose rule is on. Under «Never» a run reads the live Sessions of a Project with archived
    // Nodes and nothing else, so it is run as it is (ADR-0076, point 7).
    let stamps: Promise<StampOf | null> | undefined
    const taken = this.deps.stamps
    const stampsOnce = taken === undefined ? null : (): Promise<StampOf | null> => (stamps ??= taken().catch(this.untold))
    for (const project of projects) {
      try {
        await this.tick(project, stampsOnce)
      } catch (error) {
        console.error(`[archive] the archive of ${project.id} failed`, error)
      }
    }
  }

  /** One Project of a tick: run, unless its last run still holds. */
  private async tick(project: ArchiveProject, stamps: (() => Promise<StampOf | null>) | null): Promise<void> {
    const nodesNow = (): readonly LayoutNode[] => this.deps.store.peek(project.id)?.layout.nodes ?? []
    const stampOf = stamps !== null && this.deps.settings(project.id).idleMs !== null ? await stamps() : null
    if (stampOf === null) {
      this.walked.delete(project.id)
      await this.run(project)
      return
    }
    // All of it before the run: what changes while the run reads is another stamp at the next tick.
    const at = this.now()
    const named = namedSessions(nodesNow())
    const running = [...this.deps.running()].filter((id) => named.has(id)).sort()
    const waiting = [...(this.deps.waiting?.(project.id) ?? [])].sort()
    const held = JSON.stringify([project.path, this.deps.settings(project.id), running, waiting])
    const last = this.walked.get(project.id)
    const stamp = (await stampOf(project, named, last?.bindings === true).catch(this.untold)) ?? { sessions: null, bindings: null, live: new Set() }
    if (last !== undefined && this.holds(last, { at, held, stamp }, this.deps.store.peek(project.id)?.revision)) return
    this.walked.delete(project.id)
    const { left } = await this.walk(project)
    // A Session the run took for live that the stamp does not know may end before the next tick and leave no trace there.
    const now = namedSessions(nodesNow())
    const known = this.liveOf(project.id).every(({ sessionId }) => !now.has(sessionId) || stamp.live.has(sessionId) || running.includes(sessionId))
    if (left !== null && known) this.walked.set(project.id, { at, held, stamp: { sessions: stamp.sessions, bindings: stamp.bindings }, ...left })
  }

  /** Stamps that could not be taken: what they tell of is run. */
  private readonly untold = (error: unknown): null => {
    console.error('[archive] what changed since the last tick cannot be told', error)
    return null
  }

  /** Whether a run now would end as `last` did: nothing it read changed, and no Node became due by age. */
  private holds(last: Walked, now: Pick<Walked, 'at' | 'held' | 'stamp'>, revision: number | undefined): boolean {
    if (now.at < last.at || now.at - last.at >= ARCHIVE_FULL_MS || this.now() >= last.due) return false
    if (revision !== last.revision || now.held !== last.held) return false
    if (now.stamp.sessions === null || now.stamp.sessions !== last.stamp.sessions) return false
    return !last.bindings || (now.stamp.bindings !== null && now.stamp.bindings === last.stamp.bindings)
  }

  /**
   * One run of one Project: reads what the rule needs, then, with no wait between the last read and
   * the write, applies one `archive` with a new batch. The live Sessions are read last and
   * joined with what the registry watchers reported meanwhile, and the rule runs again on the
   * Layout as it is at the write, so a Session that came back to life or a Node the user moved
   * while the reads went on is left — and a run that overlaps another finds the Nodes that one
   * archived already archived. Then it starts the clock of the Session Nodes without one
   * (sessionsWithoutClock), each with a `touch` without a screen. Returns how many Nodes it archived.
   */
  async run(project: ArchiveProject): Promise<number> {
    return (await this.walk(project)).archived
  }

  private async walk(project: ArchiveProject): Promise<Run> {
    // A Layout nobody opened since the start stays unread, as before the archive: no layout.json
    // read, registry, git or ps for it. Reading every Layout at start would also run the fixes of
    // a first read (overlaps, src/main/layout/upgrade.ts) before any window asked for it.
    const held = this.deps.store.peek(project.id)
    if (held === undefined) return { archived: 0, left: null }
    const settings = this.deps.settings(project.id)
    if (settings.idleMs === null) {
      // «Never» turns the archive off (ADR-0076, point 7): no registry, git or ps. Only Nodes
      // archived before still come back when their Session is resumed.
      if (archivedSessionNodes(held.layout.nodes).length > 0) await this.readLive(project)
      return { archived: 0, left: this.left(project.id, [], new Map(), settings) }
    }
    const reads = await this.read(project, settings)
    // From here to the write nothing waits but the question to the Browsers' pages, after which the
    // candidates are read again: the Layout and the live Sessions are the latest main knows.
    let found = this.candidatesOf(project.id, reads, settings)
    if (found.length > 0 && this.deps.store.askBrowsersFor !== undefined) {
      // The pages of their Sessions' Browsers are asked for unsaved changes first (ADR-0078,
      // Amendments 2026-10-22); then the candidates are read again, as the Layout may have changed
      // meanwhile. A Node found only now waits for the next run: its Browsers were not asked.
      const asked = new Set(found.map(({ id }) => id))
      await this.deps.store.askBrowsersFor(project.id, [...asked])
      found = this.candidatesOf(project.id, reads, settings).filter(({ id }) => asked.has(id))
    }
    if (found.length > 0) {
      const batch = this.deps.batchId()
      this.deps.store.apply(project.id, { op: 'archive', batch, nodes: found.map(({ id, rule }) => ({ id, rule })) }, null)
      announceBatch({ projectId: project.id, batch, count: found.length }, this.now())
    }
    // shortcut: one `touch` (and one layout.changed) per Node, only on the first run after an old Layout
    // is read; redo as one operation if a Layout with hundreds of such Nodes makes that run slow.
    const clockless = reads.worktreesListed ? sessionsWithoutClock(this.ruleNodes(project.id, reads.codexTold), this.liveOf(project.id), reads.history) : []
    for (const id of clockless) this.deps.store.apply(project.id, { op: 'touch', id }, null)
    return { archived: found.length, left: reads.worktreesListed ? this.left(project.id, reads.history, reads.bindings, settings) : null }
  }

  /** What a run leaves for the ticks after it, on the Layout as it is now. */
  private left(projectId: string, history: readonly HistoryLike[], bindings: ReadonlyMap<string, unknown>, settings: ArchiveSettings): Run['left'] {
    const { revision } = this.deps.store.get(projectId)
    return { revision, due: nextDue(this.ruleNodes(projectId), this.liveOf(projectId), history, bindings, settings), bindings: bindings.size > 0 }
  }

  /**
   * An `archive` a screen sent over IPC («Archive finished sessions now», Archive on a Session Node,
   * a redo, the undo of a Restore): the live Sessions are read again, then, with no wait before the write, the Nodes the
   * rule never takes are dropped — not a Session Node, already archived, pinned, with Keep, or
   * naming a Session that is live now (by the registry or run by worfy). The touch rule does not
   * apply: the user asks for these Nodes — a Product Session's too, which the rule itself never
   * offers (finishedSessions). Throws when none is left, and changes nothing then.
   */
  async archiveFromScreen(projectId: string, op: Extract<LayoutOp, { op: 'archive' }>, screen: string | null): Promise<LayoutState> {
    const project = this.deps.projects().find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`${projectId} is not a Project of this Machine`)
    await this.readLive(project)
    // From here to the write nothing waits: Keep, pins and the live Sessions are the latest main knows.
    const alive = new Set(this.liveOf(projectId).map((session) => session.sessionId))
    const nodes = new Map(this.deps.store.get(projectId).layout.nodes.map((node) => [node.id, node]))
    const taken = op.nodes.filter(({ id }) => {
      const node = nodes.get(id)
      return node !== undefined && archivedByHand(node, alive)
    })
    if (taken.length === 0) throw new Error('nothing to archive: the Sessions are kept, pinned, archived already or running')
    return this.deps.store.apply(projectId, { ...op, nodes: taken }, screen)
  }

  /**
   * The candidates of «Archive finished sessions now» in one Project of this Machine (ADR-0076,
   * point 9): the same reads and rule as a run, with archiveNowSettings(); nothing is archived here
   * — the screen sends the `archive` itself, as a step of its undo history.
   */
  async candidatesNow(projectId: string): Promise<ArchiveCandidate[]> {
    const project = this.deps.projects().find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`${projectId} is not a Project of this Machine`)
    const settings = archiveNowSettings(this.deps.settings(project.id))
    return this.candidatesOf(project.id, await this.read(project, settings), settings)
  }

  /**
   * The Nodes «Archive all» of the sidebar takes in one Project of this Machine (worfy-polish ticket 553): every one a
   * person may archive by hand, however fresh and a Product Session's too, but for a Node whose queue still waits after a
   * restart: those messages would be lost to one press that names no Session. Nothing when the worktrees could not be
   * listed: a Session running in one would look finished.
   */
  async allNow(projectId: string): Promise<ArchiveCandidate[]> {
    const project = this.deps.projects().find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`${projectId} is not a Project of this Machine`)
    const failures = this.deps.worktreeFailures()
    await this.readLive(project)
    if (this.deps.worktreeFailures() !== failures) return []
    const alive = new Set(this.liveOf(projectId).map((session) => session.sessionId))
    return this.deps.store.get(projectId).layout.nodes.flatMap((node): ArchiveCandidate[] => {
      const sessionId = sessionOf(node)
      if (sessionId === null || !archivedByHand(node, alive) || this.deps.messageWaits?.(projectId, node.id) === true) return []
      return [{ id: node.id, sessionId, rule: 'idle' }]
    })
  }

  /**
   * Reads what the rule needs, the live Sessions last; the caller runs the rule (candidatesOf) with
   * no wait after it, on the Layout as it is then.
   */
  private async read(project: ArchiveProject, settings: ArchiveSettings): Promise<RuleReads> {
    const failures = this.deps.worktreeFailures()
    const [claude, threads] = await Promise.all([this.deps.history(project), this.codexThreads(project.id, settings)])
    const codexTold = threads !== null
    if (codexTold) this.seeCodex(project, threads)
    const history = [...claude, ...(threads ?? [])]
    let workflow: BindingWorkflow | undefined
    let bindings: ReadonlyMap<string, BindingTarget | null> = new Map()
    // Which Bindings to read is decided on the live Sessions main saw before this run, not on the
    // fresh read below, which has to stay last so nothing waits between it and the write. A Session
    // that died since was live then: its Binding is not read, and the ticket-done rule takes it on a
    // later run. A Session that came back to life is read for nothing: the rule leaves it anyway.
    const needed = bindingsNeeded(this.ruleNodes(project.id, codexTold), this.liveOf(project.id), history, this.now(), settings)
    if (needed.length > 0) {
      workflow = await this.deps.workflow(project)
      bindings = await this.deps.bindings(project, needed, workflow)
    }
    await this.readLive(project)
    return { history, codexTold, workflow, bindings, worktreesListed: this.deps.worktreeFailures() === failures }
  }

  /** What Codex says of its threads; null when it is silent, or not asked: no Codex Node is to decide on. */
  private async codexThreads(projectId: string, { idleMs }: ArchiveSettings): Promise<readonly HistoryLike[] | null> {
    const now = this.now()
    const due = finishedSessions(this.ruleNodes(projectId), this.liveOf(projectId), []).some(({ node }) => isCodexNode(node) && (node.touchedAt == null || (idleMs !== null && now - node.touchedAt >= idleMs)))
    if (!due) return null
    try {
      return (await this.deps.codexHistory?.()) ?? null
    } catch (error) {
      console.error('[archive] the Codex history could not be read', error)
      return null
    }
  }

  /**
   * The rule on the Project's Layout and live Sessions as main knows them now; nothing when the
   * worktree list failed during the reads, since a Session live in a worktree may be missing from them.
   */
  private candidatesOf(projectId: string, { history, codexTold, workflow, bindings, worktreesListed }: RuleReads, settings: ArchiveSettings): ArchiveCandidate[] {
    if (!worktreesListed) return []
    return archiveCandidates(this.ruleNodes(projectId, codexTold), this.liveOf(projectId), history, workflow, bindings, this.now(), settings)
  }

  /**
   * The Nodes the rule looks at: those of the Layout as it is now, without the ones that wait for a person after a
   * restart, and without the Codex ones when Codex told the run nothing of them.
   */
  private ruleNodes(projectId: string, codexTold = true): LayoutNode[] {
    const { nodes } = this.deps.store.get(projectId).layout
    const waiting = this.deps.waiting?.(projectId)
    return nodes.filter((node) => waiting?.has(node.id) !== true && (codexTold || !isCodexNode(node)))
  }

  /** What a registry watcher read (liveSessionListeners): the root names a Project of this Machine, or nothing happens. */
  noteLive(projectRoot: string, live: readonly LiveSessionLike[]): void {
    const project = this.deps.projects().find((each) => sameRoot(each.path, projectRoot))
    if (project !== undefined) this.seeLive(project, live)
  }

  /**
   * Reads the Project's live Sessions. A registry watcher that reported while the read went on may
   * know of a Session that came to life after the read looked: both are kept then, a Session live
   * by either counts as live (not known — not closed).
   */
  private async readLive(project: ArchiveProject): Promise<void> {
    const before = this.seen.get(project.id) ?? 0
    const live = await this.deps.live(project)
    const meanwhile = (this.seen.get(project.id) ?? 0) !== before
    this.seeLive(project, meanwhile ? [...(this.latestLive.get(project.id) ?? []), ...live] : live)
  }

  /** The live Sessions of a Project as main last saw them, with the Sessions worfy runs. */
  private liveOf(projectId: string): LiveSessionLike[] {
    const running = [...this.deps.running()].map((sessionId) => ({ sessionId, status: 'busy' }))
    return [...(this.latestLive.get(projectId) ?? []), ...running]
  }

  /** Keeps the Project's live Sessions and restores its archived Nodes whose Session is live again (ADR-0076, point 6). */
  private seeLive(project: ArchiveProject, live: readonly LiveSessionLike[]): void {
    this.latestLive.set(project.id, live)
    this.seen.set(project.id, (this.seen.get(project.id) ?? 0) + 1)
    const alive = new Set(this.liveOf(project.id).map((session) => session.sessionId))
    const back = archivedSessionNodes(this.deps.store.get(project.id).layout.nodes)
      .filter((node) => {
        const id = sessionOf(node)
        return id !== null && alive.has(id)
      })
      .map((node) => node.id)
    if (back.length > 0) this.deps.store.apply(project.id, { op: 'restore', ids: back }, null)
  }

  /** What Codex listed for a window (codexSessionsListeners): the root names a Project of this Machine, or nothing happens. */
  noteCodex(projectRoot: string, threads: readonly HistoryLike[]): void {
    const project = this.deps.projects().find((each) => sameRoot(each.path, projectRoot))
    if (project !== undefined) this.seeCodex(project, threads)
  }

  /** Restores the archived Codex Nodes whose thread changed after they were archived: the Session was resumed, or never ended. */
  private seeCodex(project: ArchiveProject, threads: readonly HistoryLike[]): void {
    const lastAt = new Map(threads.map((thread) => [thread.sessionId, Date.parse(thread.lastAt ?? '')]))
    const back = archivedSessionNodes(this.deps.store.peek(project.id)?.layout.nodes ?? [])
      .filter((node) => isCodexNode(node) && (lastAt.get(sessionOf(node) ?? '') ?? Number.NaN) > (node.archived?.at ?? Number.POSITIVE_INFINITY))
      .map((node) => node.id)
    if (back.length > 0) this.deps.store.apply(project.id, { op: 'restore', ids: back }, null)
  }

  /** Runs now and then every `everyMs`, until the returned function is called. */
  start(everyMs: number = ARCHIVE_TICK_MS): () => void {
    // A Project is run the moment main first reads its Layout — a window opened it, a Linked machine
    // asked for it, or main read it itself (the Canvas's MCP tools, docs, the trash, the Nodes'
    // Sessions; ADR-0076, Amendments) — so its overdue Sessions go now, not a tick later.
    // Overlapping with a tick is safe: the rule runs again at the write.
    const stopReads = this.deps.store.onFirstRead((projectId) => {
      const project = this.deps.projects().find((each) => each.id === projectId)
      if (project === undefined) return
      this.run(project).catch((error: unknown) => console.error(`[archive] the archive of ${projectId} failed`, error))
    })
    // A tick while the previous runs still read (a slow registry, a short tick) is skipped.
    let busy = false
    const tick = async (): Promise<void> => {
      if (busy) return
      busy = true
      try {
        await this.runAll()
      } finally {
        busy = false
      }
    }
    void tick()
    const timer = setInterval(labelled('timer:archive.tick', () => void tick()), everyMs)
    return () => {
      clearInterval(timer)
      stopReads()
    }
  }
}

/** Who hears of each batch of a run: src/main/ipc/layout.ts sends it to the windows as `layout.archived`. */
const batchListeners = new Set<(event: ArchiveBatchEvent) => void>()

/** Calls `listener` after each batch any archiver's run writes, for as long as main runs. */
export function onArchiveBatch(listener: (event: ArchiveBatchEvent) => void): void {
  batchListeners.add(listener)
}

/**
 * How long main keeps a batch for a window that was not listening when it was announced. The run at
 * main's first read of the active Project's Layout starts as the first window is created, and its
 * batch can come before that window's page subscribes: an Electron IPC message with no listener in
 * the page is dropped (measured 2026-10-24: under load the batch came 50–180 ms before the page's
 * subscription in 3 of 24 runs, and those windows showed no toast). The page asks for it once it
 * listens (`layout.recentBatches`). Past this time a reload or a new window shows no toast of an
 * old batch, as PendingOpens drops an old note (src/main/notify-pending.ts).
 */
export const RECENT_BATCH_MS = 30_000

/** The latest batch of each Project and when it was announced, by Project id. */
const latestBatches = new Map<string, { event: ArchiveBatchEvent; at: number }>()

/**
 * The batches a window that has just begun to listen may have missed: the latest of each Project,
 * announced less than RECENT_BATCH_MS before `now`, while some of its Nodes are still archived in it.
 * The count is of the Nodes still archived, as many as its Undo brings back. A batch past
 * RECENT_BATCH_MS is forgotten.
 */
export function recentBatches(store: Pick<LayoutStore, 'peek'>, now: number): ArchiveBatchEvent[] {
  const found: ArchiveBatchEvent[] = []
  for (const [projectId, { event, at }] of latestBatches) {
    if (now - at >= RECENT_BATCH_MS) {
      latestBatches.delete(projectId)
      continue
    }
    const left = stillInBatch(store.peek(projectId)?.layout.nodes ?? [], event.batch).length
    if (left > 0) found.push({ ...event, count: left })
  }
  return found
}

/** Tells every listener of a batch; one that throws is logged, the rest still hear. Keeps it for recentBatches(). */
function announceBatch(event: ArchiveBatchEvent, at: number): void {
  latestBatches.set(event.projectId, { event, at })
  for (const listener of batchListeners) {
    try {
      listener(event)
    } catch (error) {
      console.error(`[archive] a listener of batch ${event.batch} failed`, error)
    }
  }
}

/**
 * The Undo of a batch's toast (ADR-0076, point 8): brings back the Nodes still archived in
 * `batch`, as one `restore` without a screen, so no screen's ⌘Z records it and none undoes it. A
 * Node of the batch the user restored since is not archived, and one archived again since has
 * another batch: neither is named, so neither moves. The restore touches the Nodes it brings back,
 * so the next run of the timer leaves them for a threshold. Nothing left: the Layout as it is.
 */
export function restoreBatch(store: Pick<LayoutStore, 'get' | 'apply'>, projectId: string, batch: string): LayoutState {
  const state = store.get(projectId)
  const ids = stillInBatch(state.layout.nodes, batch)
  return ids.length === 0 ? state : store.apply(projectId, { op: 'restore', ids }, null)
}

/** The archiver of the running app, set by its start (src/main/index.ts); null before it and after it stops. */
let appArchiver: AutoArchiver | null = null

/** The archiver «Archive finished sessions now» asks (src/main/ipc/layout.ts). */
export function runningArchiver(): AutoArchiver | null {
  return appArchiver
}

/** Starts `archiver` as the app's: it runs now and every `everyMs`. Returns the function that stops it. */
export function startAppArchiver(archiver: AutoArchiver, everyMs: number): () => void {
  appArchiver = archiver
  const stop = archiver.start(everyMs)
  return () => {
    stop()
    if (appArchiver === archiver) appArchiver = null
  }
}

/** What sessionBindings() reads: the stored Bindings and the signals of a Session's transcript. */
export interface SessionBindingSources {
  /** The Project's stored Bindings (src/main/layout/bindings.ts): manual and launch. */
  stored(projectId: string): readonly ManualBinding[]
  /** The path of a Session's transcript among the Project's folders, or null. */
  transcriptPath(projectRoot: string, sessionId: string): Promise<string | null>
  /** The Binding signals of the transcript at `path` (src/main/claude-home/binding-signals.ts). */
  signals(path: string): Promise<AgentSignals>
  /**
   * The Binding signals of a Session with no Claude transcript, from the history of the Vendor that
   * has it (src/main/ipc/bindings.ts, VendorBindingSignals); null when none has it. None by default.
   */
  vendorSignals?(projectRoot: string, sessionId: string): Promise<AgentSignals | null>
}

/**
 * The Binding target of each Session, resolved as the renderer resolves it
 * (src/renderer/binding/store.ts): the manual Binding, else the launch one, else the signals of
 * its transcript (or of its Vendor's history). A Session that is not bound maps to null.
 */
export async function sessionBindings(
  project: ArchiveProject,
  sessionIds: readonly string[],
  workflow: BindingWorkflow | undefined,
  sources: SessionBindingSources,
): Promise<Map<string, BindingTarget | null>> {
  const stored = sources.stored(project.id).filter((binding) => (binding.agentId ?? null) === null)
  const of = (launch: boolean) => new Map(stored.filter((binding) => isLaunchBinding(binding) === launch).map((binding) => [binding.sessionId, binding.target]))
  const manual = of(false)
  const launch = of(true)
  const found = new Map<string, BindingTarget | null>()
  for (const sessionId of sessionIds) {
    let signals: AgentSignals | null = null
    if (!manual.has(sessionId) && !launch.has(sessionId)) {
      const path = await sources.transcriptPath(project.path, sessionId)
      signals = path !== null ? await sources.signals(path) : ((await sources.vendorSignals?.(project.path, sessionId)) ?? null)
    }
    found.set(sessionId, resolveBinding({ manual: manual.get(sessionId), launch: launch.get(sessionId), signals }, workflow)?.target ?? null)
  }
  return found
}
