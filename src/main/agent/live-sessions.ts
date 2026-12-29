// Writes `live-sessions.json` of each Project (worfy-continuity ticket 03; the format and its reader:
// src/shared/agent/live-sessions.ts): the Sessions that have a turn running or messages in their queue, so that a
// start after a quit, an Update or a crash knows what was cut off (ticket 05 reads it).
//
// The module follows the registry the way Auto-continue does (orchestrator-continue.ts): every event of every
// Session (SessionRegistry.observe) and every action of a person on one (observeInput). Which Session is whose
// comes from the views of the Orchestrators and of the Session Nodes (`orchestrator`, `node`); which Run owns a
// Project's Orchestrator, from Autopilot's state (`autopilot`): an unattended Orchestrator Session belongs to the
// Run of its Project. A Session is followed under its current id: on `renamed` (a resumed Session leaves its
// temporary `pending-…` id at its first init) its state and its owner move to the new id, and a view that comes
// late with the old id is read as the new one. The record is keyed by the Node, which the rename does not change.
//
// A message shown as sent whose turn the agent has not begun (Session.unconfirmed, audit-2026-12-21 ticket 14) stands in
// the record's queue, before the rest, and holds it: the file may be older than the process that got the message, and
// a start after a crash must not send it a second time. Such a record is in no turn: there is none to continue.
//
// The record names the calls whose permission request is open (WaitingCalls, worfy-polish ticket 504): a start after a
// crash knows that they never began. The file must never say so of a call that began, so the agent gets the "yes" only
// once no file has the call any more (beforeYes): written without it, or, when the disk refuses, removed and written
// again. Both are tried for some ten seconds, as another program (an antivirus, an indexer) may hold the file.
//
// What an Autopilot run queued (SendOptions.run) is in no record: after a restart the run goes on by its Journal and
// sends its own again, and the queue of its Orchestrator goes back to the person (continuity.ts, worfy-polish ticket 298).
//
// The person's queue that Start now puts aside for the time of a run is in no Session: orchestrator.ts tells of it
// (setAside, worfy-polish ticket 302). It is written as a queue that waits, the record `hold` leaves of an Orchestrator
// that works again: a start gives it back held once no run has a claim on the Orchestrator, and so does the build before
// this one. A Node has one such record at most, so it stands in the held one, behind its messages. worfy's own messages
// in it (SendOptions.own: the "continue" of an Update, Auto-continue) are left out: after a restart they would look like
// the person's.
//
// main is the only writer. Each change of a record is written at once, through a temporary file in the same folder
// renamed over the target, so a crash mid-write leaves the old file or the new one, never half of one. One write
// of a Project runs at a time: changes made meanwhile are written together after it, the latest state last. A
// record goes when its Session is idle with an empty queue, or closed. The time of the last event alone changes a
// record at most once in TOUCH_MS: a streaming turn does not write the file at every delta.
//
// The records the run before left in a Project's file are read once, before the first write of it (before, worfy-polish
// ticket 332), and continuity.ts takes them from here: whichever Session works first — an Orchestrator a person writes to,
// a Run that goes on — the restart loses none. Until continuity.ts has decided on a record it is written with the rest,
// as it was, with the continuations counted since: a crash in the middle of the restore leaves it for the next start.
// When its Node works meanwhile, one record holds both (withUndecided), and the turn cut off is not continued any more:
// a later start must not tell it to go on from there (worked). Decided, it goes: at once when its Session went on
// (release), else with the next write (decided). The record of a Session Node with the chip «Interrupted by restart»
// stays, over any number of restarts, until node-sessions.ts has given what it held or a person dropped it (keep, release).
// What a person wrote in the Session of a scheduled run under way is kept in the same file, in its `runs` (worfy-polish
// ticket 478): in the write in which the run gives the Session to the person it becomes a record like any other, so no
// crash leaves the message in both or in neither. What the run before left there waits (runQueue) until the run that goes
// on, or the person's Session of its Node, has it (releaseRun; src/main/schedules/run-queue.ts); continuity.ts never sees it.
// Until a Session of this run of the app has a record in a Project, the file of that Project is not written. A record
// continuity.ts holds for the pause of its Project
// (hold, worfy-polish ticket 183) is written with the rest, marked, until the pause is lifted or its Node has a turn or
// a queue again: a second restart during the pause loses nothing. Of an Orchestrator that works again its queue stays,
// held, in a record apart, until the lift gives it back. When the app quits, `stop` comes before the registry
// closes the Sessions, so the closing does not empty the file: it keeps the Sessions cut off by the quit.
//
// The file is never written over what this build could not read (read, worfy-polish ticket 521). One that is damaged or of
// another version is set aside, and one with a single record that does not read is kept in a copy, both as every state file
// is (json-file.ts); the other records go on. A file the system refuses is not known: nothing is written there until it was
// read. That read, and a write the disk refused, are tried again by themselves (tryAgain), with no further change.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { attachmentLines, messageText } from '../../shared/agent/attachments'
import type { AgentEvent, QueueSnapshot, SessionState } from '../../shared/agent/events'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, liveSessionsFileSchema, liveSessionsIn, liveSessionsListsSchema, type LiveQueuedMessage, type LiveSession, type LiveSessionsFile } from '../../shared/agent/live-sessions'
import type { OrchestratorView } from '../../shared/ipc/orchestrator'
import type { SessionNodeView } from '../../shared/ipc/sessions'
import { sessionAccountFields, type SessionAccount } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'
import { isRunSession, isRunSessionGiven } from '../schedules/run-sessions'
import { copyAside, readAgain, readJsonFile } from '../storage/json-file'
import { interruptIn, waveMark, type QueueEntry } from './queue'
import type { EventSink, InputListener, Session } from './session'
import type { YesEnd } from './session/types'
import { WaitingCalls } from './waiting-calls'

/** How often the time of the last event alone rewrites a record. */
export const TOUCH_MS = 30_000

/** How long an automatic continuation counts against the cap of ticket 05. */
export const CONTINUED_WINDOW_MS = 60 * 60_000

/**
 * The pauses before each new try of a write the disk refuses while a "yes" waits for it (beforeYes), ten seconds in all;
 * from the pause REMOVE_FROM on a file that cannot be written is removed. Without a "yes" (tryAgain) the last one repeats.
 */
export const YES_PAUSES_MS = [100, 200, 400, 800, 1_500, 3_000, 4_000] as const
const REMOVE_FROM = 1
/** How many of these pauses readSoon waits for a file: three seconds. */
const READ_SOON_TRIES = 5

/** Waits `ms`, or until `over` aborts. */
function pause(ms: number, over: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (over.aborted) return done()
    const end = (): void => {
      clearTimeout(timer)
      over.removeEventListener('abort', end)
      done()
    }
    const timer = setTimeout(end, ms)
    over.addEventListener('abort', end, { once: true })
  })
}

/**
 * Whether a message of before the restart waits for the Session of a Node. `continue`: its Node has it, or gets it from the
 * start or the lift of the pause; `next start`: its file was read too late for this start (late); `not read`: the file cannot
 * be read, so one may wait.
 */
export type MessageWaits = false | 'continue' | 'next start' | 'not read'

/** The file operations of a write; tests pass ones that fail or wait. */
export interface LiveSessionsFs {
  mkdir(dir: string): Promise<unknown>
  writeFile(file: string, text: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  rm(file: string): Promise<void>
}

const NODE_FS: LiveSessionsFs = {
  mkdir: (dir) => mkdir(dir, { recursive: true }),
  writeFile: (file, text) => writeFile(file, text),
  rename: (from, to) => rename(from, to),
  rm: (file) => rm(file, { force: true }),
}

export interface LiveSessionsDeps {
  /** Gets every event of every Session (SessionRegistry.observe); answers the unsubscribe. */
  observe(sink: EventSink): () => void
  /** Gets every action of a person on a live Session (SessionRegistry.observeInput); answers the unsubscribe. */
  observeInput(listener: InputListener): () => void
  /** The live Session `sessionId` (SessionRegistry.get); null when it is gone. */
  session(sessionId: string): (Pick<Session, 'sdkId' | 'unattended'> & Partial<Pick<Session, 'unconfirmed'>> & { readonly account?: SessionAccount | null }) | null
  /** The Project's data folder; throws for a Project that is not in the list. */
  dirOf(projectId: string): string
  /** The clock, in milliseconds; tests pass a fixed one. */
  now?(): number
  fs?: LiveSessionsFs
  /**
   * Whether a scheduled run drives the Session now (worfy-schedules ticket 06): it gets no record, so continuity.ts never
   * continues it after a restart as a person's Session (attended, without the run's policy); the run itself does
   * (ScheduledRuns.afterRestart), and what a person wrote in it stands in `runs`. The runs' own list (run-sessions.ts) when absent. A Session Node's unattended
   * Session gets no record either, marked or not yet (ticket 16), until its run gives it to a person (worfy-polish 476).
   */
  scheduled?(sessionId: string): boolean
}

/** The person's queue an Orchestrator keeps aside while a run has it (Orchestrators.takeNow); no items: none any more. */
export interface SetAside {
  projectId: string
  nodeId: string
  vendor: VendorId
  account: SessionAccount | null
  /** The saved session of the Orchestrator's Node; null without one. */
  sessionId: string | null
  /** Oldest first. */
  items: readonly QueueEntry[]
  /** An Interrupt held it, or one of the queues it was put together of. */
  interrupted?: true | undefined
}

/** What a view says of the Session behind a Node. */
interface Owner {
  projectId: string
  nodeId: string
  kind: LiveSession['kind']
  vendor: VendorId
}

/** What the events have told of a Session. */
interface Track {
  state: Exclude<SessionState, 'closed'>
  queue: QueueSnapshot
  lastEventAt: number
  /** It got a message or began a turn. */
  worked: boolean
  /** The calls that wait for a person's permission. */
  waiting: WaitingCalls
}

/** The file of one Project: what it should hold, what it holds, what a write puts there now, the write under way. */
interface Slot {
  wanted: string | null
  written: string | null
  underWay: string | null
  writing: Promise<void> | null
  /** How many a "yes" wait for this file: they make the tries of a write that failed. */
  yes: number
  /** Why the last write failed; the log says it once for one reason. */
  problem: string | null
}

/** What the log tells one failure from another by: an error's own text names a new temporary file each time. */
const reasonOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? String(error)

const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

/** A message as the record keeps it, from its text as the queue shows it (messageText). */
function recorded(message: Pick<QueueEntry, 'text' | 'wave' | 'gateQueue'>): LiveQueuedMessage {
  const lines = attachmentLines(message.text)
  return { text: lines.typed, files: lines.files, images: lines.images, ...waveMark(message) }
}

/** `record` with its queue alone, held: its turn is not continued. Null without a queue. */
const queueAlone = (record: LiveSession): LiveSession | null => (record.queue.items.length === 0 ? null : { ...record, state: 'idle', queue: { ...record.queue, held: true } })

/** `items` held; after an Interrupt when one held any of the queues of `from` they come out of. */
export const heldQueue = (items: LiveQueuedMessage[], from: readonly LiveSession[]): LiveSession['queue'] => ({ items, held: true, ...interruptIn(from.map(({ queue }) => queue)) })

/**
 * `now`, the records of this run of the app, with `left`, those of the run before that no decision was made on yet. A Node
 * in one of the two lists only keeps its records as they are. One that works again keeps what a start after a crash
 * needs, in one record of a turn: its own turn, else the one the restart cut off, and the older queue before its own.
 * With another session than the one cut off it has only the queue of before, held, as a Session that goes on there has.
 * While a Run has the Orchestrator, or takes it (its queue put aside), the queue waits in a record apart, as `hold`
 * leaves one, and the turn cut off is not continued.
 */
export function withUndecided(left: readonly LiveSession[], now: readonly LiveSession[]): LiveSession[] {
  const nodes = [...new Set(left.map((record) => record.nodeId))]
  const joined = nodes.flatMap((nodeId): LiveSession[] => {
    const of = (records: readonly LiveSession[]): LiveSession[] => records.filter((record) => record.nodeId === nodeId)
    const waits = (record: LiveSession): boolean => record.paused === true
    // What waited since a restart before is older than the rest.
    const before = [...of(left).filter(waits), ...of(left).filter((record) => !waits(record))]
    const own = of(now).find((record) => !waits(record))
    const aside = of(now).find(waits)
    const [oldest] = before
    if (oldest === undefined || (own === undefined && aside === undefined)) return before
    const waited = [...before, ...(aside === undefined ? [] : [aside])]
    const items = waited.flatMap((record) => record.queue.items)
    if (own === undefined || own.runId !== null) {
      const queue: LiveSession = { ...(aside ?? oldest), runId: null, state: 'idle', paused: true, queue: heldQueue(items, waited) }
      return [...(own === undefined ? [] : [own]), ...(items.length === 0 ? [] : [queue])]
    }
    const goesOn = (record: LiveSession): boolean => record.runId === null && (own.vendorSessionId === null || record.vendorSessionId === null || record.vendorSessionId === own.vendorSessionId)
    const turn = inTurn(own.state) ? undefined : before.find((record) => goesOn(record) && inTurn(record.state))
    const held = own.queue.held || aside !== undefined || before.some((record) => record.queue.items.length > 0 && (record.queue.held || !goesOn(record)))
    return [
      {
        ...own,
        vendorSessionId: own.vendorSessionId ?? oldest.vendorSessionId,
        // The turn cut off keeps its age.
        ...(turn === undefined ? {} : { state: turn.state, lastEventAt: turn.lastEventAt, ...(turn.paused === undefined ? {} : { paused: turn.paused }), ...(turn.waitingCalls === undefined ? {} : { waitingCalls: turn.waitingCalls }) }),
        queue: held && items.length + own.queue.items.length > 0 ? heldQueue([...items, ...own.queue.items], [...waited, own]) : { items: [...items, ...own.queue.items], held: false },
        continuedAt: [...new Set([...before.flatMap((record) => record.continuedAt), ...own.continuedAt])],
      },
    ]
  })
  return [...now.filter((record) => !nodes.includes(record.nodeId)), ...joined]
}

/** The events after which a record may be different, besides its time. */
const CHANGES = new Set<AgentEvent['type']>(['state', 'queue', 'init', 'renamed'])

let temporaryCounter = 0

/** Writes `text` to `file` through a temporary file in its folder renamed over it; the temporary file never stays. */
export async function writeAtomically(fs: LiveSessionsFs, file: string, text: string): Promise<void> {
  const dir = dirname(file)
  await fs.mkdir(dir)
  const temporary = join(dir, `.${LIVE_SESSIONS_FILE}.${process.pid}.${temporaryCounter++}.tmp`)
  try {
    await fs.writeFile(temporary, text)
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary).catch(() => undefined)
    throw error
  }
}

/** The watcher that keeps `live-sessions.json` of every Project. */
export class LiveSessions {
  private readonly tracks = new Map<string, Track>()
  private readonly owners = new Map<string, Owner>()
  /** The Session id each Node's view named last, as followed through renames. */
  private readonly nodeSessions = new Map<string, string>()
  /** Each temporary id a Session left, with the id it took. */
  private readonly renamed = new Map<string, string>()
  /** The Run that owns each Project's Orchestrator, while one runs. */
  private readonly runs = new Map<string, string>()
  private readonly continued = new Map<string, number[]>()
  /** The Nodes whose Session got a message or began a turn in this run of the app. */
  private readonly workedNodes = new Set<string>()
  /** The records a paused Project's lift will continue, by Project and Node (hold). */
  private readonly held = new Map<string, Map<string, LiveSession>>()
  /** The person's queue each Project's Orchestrator keeps aside while a run has it, as its record (setAside). */
  private readonly aside = new Map<string, LiveSession>()
  /** The records the run before left in each Project's file, those without a decision yet (before). */
  private readonly left = new Map<string, LiveSession[]>()
  /** The queues of scheduled runs the run before left there, those that nobody has yet (runQueue). */
  private readonly leftRuns = new Map<string, LiveSession[]>()
  /** The Projects whose file the system refuses to read, with the reason: nothing is written there (read). */
  private readonly unread = new Map<string, string>()
  /** Those whose file was read only after a refusal: what waits there may have missed the start, which gives it to its Node. */
  private readonly late = new Set<string>()
  /** The one wait of each Project for a file the system refuses (readSoon). */
  private readonly readWaits = new Map<string, Promise<void>>()
  private readonly slots = new Map<string, Slot>()
  /** The tries under way of what a Project's disk refused, one row of them a Project (tryAgain). */
  private readonly trying = new Map<string, symbol>()
  private readonly cleanups: (() => void)[] = []
  private readonly now: () => number
  private readonly fs: LiveSessionsFs
  private readonly stopping = new AbortController()

  constructor(private readonly deps: LiveSessionsDeps) {
    this.now = deps.now ?? Date.now
    this.fs = deps.fs ?? NODE_FS
    this.cleanups.push(
      deps.observe((sessionId, event) => this.onEvent(sessionId, event)),
      deps.observeInput((session) => this.onInput(session.id)),
    )
  }

  /** Takes a view of a Project's Orchestrator. */
  orchestrator(view: OrchestratorView): void {
    this.own(view.sessionId, { projectId: view.projectId, nodeId: view.nodeId, kind: 'orchestrator', vendor: view.vendor ?? 'claude' })
  }

  /** Takes a view of a Session Node. */
  node(view: SessionNodeView): void {
    this.own(view.sessionId, { projectId: view.projectId, nodeId: view.nodeId, kind: 'session-node', vendor: view.vendor })
  }

  /** Takes Autopilot's state of a Project: while a run goes on, its Journal's id owns the unattended Orchestrator. */
  autopilot(state: { projectId: string; status: 'running' | 'waiting' | 'stopped'; run?: string | undefined }): void {
    if (state.status !== 'stopped' && state.run !== undefined) this.runs.set(state.projectId, state.run)
    else this.runs.delete(state.projectId)
    this.schedule(state.projectId)
  }

  /** worfy continued the Session of Node `nodeId` by itself at `at` (ticket 05): counted for an hour. */
  noteContinued(nodeId: string, at: number = this.now()): void {
    this.continued.set(nodeId, [...this.continuedOf(nodeId), at])
    // Written before its Session starts: a start that crashes worfy counts against the cap.
    this.recount(nodeId)
  }

  /** The Session of Node `nodeId`, counted at `at` (noteContinued), did not start: it does not count against the cap. */
  notContinued(nodeId: string, at: number): void {
    this.continued.set(nodeId, this.continuedOf(nodeId).filter((each) => each !== at))
    this.recount(nodeId)
  }

  private recount(nodeId: string): void {
    const owner = [...this.owners.values()].find((each) => each.nodeId === nodeId)
    if (owner !== undefined) this.schedule(owner.projectId)
    for (const [projectId, left] of this.left) {
      if (!left.some((record) => record.nodeId === nodeId)) continue
      this.left.set(projectId, left.map((record) => (record.nodeId === nodeId ? { ...record, continuedAt: this.continuedOf(nodeId) } : record)))
      this.schedule(projectId, true)
    }
  }

  /**
   * The records the run before left in the Project's file and continuity.ts has not decided on yet: read from the file
   * the first time, before anything is written there. None for a Project that is not in the list, nor while the system
   * refuses the file.
   */
  before(projectId: string): readonly LiveSession[] {
    this.read(projectId)
    return this.left.get(projectId) ?? []
  }

  /** The Project's file; null for a Project that is not in the list. */
  private fileOf(projectId: string): string | null {
    try {
      return join(this.deps.dirOf(projectId), LIVE_SESSIONS_FILE)
    } catch {
      return null
    }
  }

  /**
   * Reads what the run before left in the Project's file, once. What this build cannot read is on the disk under another
   * name before it is taken as read, as the next write replaces the file; a refusal of the system, of that copy too, leaves
   * the Project unread.
   */
  private read(projectId: string): void {
    if (this.left.has(projectId)) return
    const file = this.fileOf(projectId)
    if (file === null) return
    const load = (): ReturnType<typeof liveSessionsIn> & { aside: string | null } => {
      const found = liveSessionsIn(readJsonFile(file, liveSessionsListsSchema) ?? { version: LIVE_SESSIONS_VERSION, sessions: [] })
      return { ...found, aside: found.refused.length === 0 ? null : copyAside(file) }
    }
    let found: ReturnType<typeof load>
    try {
      // main waits for it once: each event of a Session asks again.
      found = readAgain(load, { wait: !this.unread.has(projectId) })
    } catch (error) {
      const problem = reasonOf(error)
      if (this.unread.get(projectId) !== problem) console.warn(`[agent] ${LIVE_SESSIONS_FILE} of ${projectId} could not be read; no Session of it is continued, and it is not written until it can be read`, error)
      this.unread.set(projectId, problem)
      if (!this.trying.has(projectId)) void this.tryAgain(projectId)
      return
    }
    this.left.set(projectId, found.sessions)
    this.leftRuns.set(projectId, found.runs)
    const late = this.unread.delete(projectId)
    if (late) this.late.add(projectId)
    if (found.aside !== null)
      console.warn(`[agent] ${found.refused.length} of the records in ${LIVE_SESSIONS_FILE} of ${projectId} could not be read and are left out; the file with them is kept as ${found.aside}: ${found.refused.join('; ')}`)
    // Written without them now: the next start would make one more copy. After a refusal, what this run recorded meanwhile
    // waits for the first read that goes through, also one a question made: nothing else may write it before the quit.
    if (late || found.aside !== null) this.schedule(projectId, found.aside !== null)
  }

  /** Whether the system refuses the Project's file, so what the run before left there is not known. */
  notRead(projectId: string): boolean {
    this.read(projectId)
    return this.unread.has(projectId)
  }

  /**
   * notRead for a decision that can wait: asks again for three seconds in all, once a Project, so that several runs of one
   * wait together. `quit` once this watcher is stopped, whose last read is no reason to begin anything.
   */
  async readSoon(projectId: string): Promise<'read' | 'not read' | 'quit'> {
    if (this.stopped) return 'quit'
    if (!this.notRead(projectId)) return 'read'
    const waited = this.readWaits.get(projectId) ?? this.waitForRead(projectId)
    this.readWaits.set(projectId, waited)
    await waited
    if (this.stopped) return 'quit'
    return this.notRead(projectId) ? 'not read' : 'read'
  }

  private async waitForRead(projectId: string): Promise<void> {
    for (const ms of YES_PAUSES_MS.slice(0, READ_SOON_TRIES)) {
      await pause(ms, this.stopping.signal)
      if (this.stopped || !this.notRead(projectId)) return
    }
  }

  /** Throws while the file cannot be read: "nothing waits" would let a worktree or a Node go that a message needs. */
  private known(projectId: string): void {
    if (this.notRead(projectId)) throw new Error(`${LIVE_SESSIONS_FILE} of ${projectId} cannot be read: which Nodes wait is not known`)
  }

  /**
   * The Sessions of scheduled runs of the Project with a message of a person the run before left, which nobody has yet.
   * Throws while the file cannot be read (known), as runQueue does.
   */
  runQueues(projectId: string): readonly LiveSession[] {
    this.known(projectId)
    return this.runsLeft(projectId)
  }

  /** The one of Session Node `nodeId`; null without one. */
  runQueue(projectId: string, nodeId: string): LiveSession | null {
    return this.runQueues(projectId).find((record) => record.nodeId === nodeId) ?? null
  }

  /** runQueues for this watcher itself: none while the file is not read, when nothing is written either. */
  private runsLeft(projectId: string): readonly LiveSession[] {
    this.read(projectId)
    return this.leftRuns.get(projectId) ?? []
  }

  /** The queue a scheduled run left on Node `nodeId` is in a Session now, or its Node is gone. */
  releaseRun(projectId: string, nodeId: string): void {
    const left = this.runsLeft(projectId)
    const rest = left.filter((record) => record.nodeId !== nodeId)
    if (rest.length === left.length) return
    this.leftRuns.set(projectId, rest)
    this.schedule(projectId, true)
  }

  /**
   * continuity.ts decided on what the run before left of Node `nodeId`, and its Session does not go on by itself: the
   * record goes with the next write. Until then the file keeps it, as a start with nothing else to write may read it again.
   */
  decided(projectId: string, nodeId: string): void {
    const left = this.left.get(projectId)
    if (left !== undefined) this.left.set(projectId, left.filter((record) => record.nodeId !== nodeId))
  }

  /**
   * What the run before left of Session Node `nodeId` waits for its Continue (the chip «Interrupted by restart»), over
   * restarts too, and for no pause any more. `turnTold`: its Session may have got the message of the restart, or has
   * worked since, so only the queue waits, held.
   */
  keep(projectId: string, nodeId: string, turnTold = false): void {
    const left = this.before(projectId)
    const held = this.held.get(projectId)?.get(nodeId)
    const record = held ?? left.find((each) => each.nodeId === nodeId)
    if (record === undefined) return
    const { paused, ...unpaused } = record
    // Kept so already.
    if (!turnTold && held === undefined && paused === undefined) return
    const kept = turnTold ? queueAlone(unpaused) : unpaused
    this.held.get(projectId)?.delete(nodeId)
    this.left.set(projectId, [...left.filter((each) => each.nodeId !== nodeId), ...(kept === null ? [] : [kept])])
    this.schedule(projectId, true)
  }

  /**
   * The Nodes whose record of the run before still waits: for continuity.ts or a scheduled run to decide on it, for the
   * lift of a pause, or for Continue. The automatic archive leaves them on the Canvas (src/main/layout/archive.ts). Throws
   * while the file cannot be read, so that it archives nothing then: a start drops the record of an archived Node.
   */
  waitingNodes(projectId: string): ReadonlySet<string> {
    this.known(projectId)
    return new Set([...[...this.before(projectId), ...this.runsLeft(projectId)].map((record) => record.nodeId), ...(this.held.get(projectId)?.keys() ?? [])])
  }

  /** Whether a message the run before left in a queue still waits for the Session of Node `nodeId`, by the records of waitingNodes. */
  messageWaits(projectId: string, nodeId: string): MessageWaits {
    if (this.notRead(projectId)) return 'not read'
    const waiting = [...this.before(projectId), ...this.runsLeft(projectId), ...(this.held.get(projectId)?.values() ?? [])]
    if (!waiting.some((record) => record.nodeId === nodeId && record.queue.items.length > 0)) return false
    return this.late.has(projectId) ? 'next start' : 'continue'
  }

  /** When the Session the run before left on Node `nodeId` was last active, by its record that still waits (`run`: a scheduled run's); null without one. */
  leftAt(projectId: string, nodeId: string, run: boolean): number | null {
    const records = run ? this.runsLeft(projectId) : [...(this.held.get(projectId)?.values() ?? []), ...this.before(projectId)]
    return records.find((record) => record.nodeId === nodeId)?.lastEventAt ?? null
  }

  /** Whether the Session of Node `nodeId` got a message or began a turn since this start of the app, whoever started it. */
  worked(nodeId: string): boolean {
    return this.workedNodes.has(nodeId)
  }

  /** Keeps a record of the run before in the Project's file: its Session waits for the lift of the Project's pause. */
  hold(projectId: string, record: LiveSession): void {
    this.before(projectId)
    this.decided(projectId, record.nodeId)
    const held = this.held.get(projectId) ?? new Map<string, LiveSession>()
    this.held.set(projectId, held)
    held.set(record.nodeId, { ...record, paused: true })
    this.schedule(projectId)
  }

  /** The Session of Node `nodeId` waits no more, for the lift or for a decision: it goes on, or has what it waited for. */
  release(projectId: string, nodeId: string): void {
    const undecided = this.left.get(projectId)?.some((record) => record.nodeId === nodeId) === true
    this.decided(projectId, nodeId)
    if (this.held.get(projectId)?.delete(nodeId) === true || undecided) this.schedule(projectId, true)
  }

  /** The person's queue Start now put aside is this one from now on, or was given back: no items. */
  setAside({ projectId, nodeId, vendor, account, sessionId, items, interrupted }: SetAside): void {
    const persons = items.filter((item) => item.own !== true)
    if (persons.length === 0) this.aside.delete(projectId)
    else {
      this.aside.set(projectId, {
        nodeId,
        kind: 'orchestrator',
        vendor,
        ...sessionAccountFields(account),
        vendorSessionId: sessionId,
        state: 'idle',
        queue: { items: persons.map((item) => recorded({ ...item, text: messageText(item.text, item.attachments) })), held: true, ...interruptIn([{ items: persons, interrupted }]) },
        runId: null,
        lastEventAt: this.now(),
        continuedAt: [],
        paused: true,
      })
    }
    this.schedule(projectId)
  }

  private get stopped(): boolean {
    return this.stopping.signal.aborted
  }

  /**
   * Stops following the registry: no change is recorded after it; a write under way still ends, and one that failed is
   * tried once more, so that a file removed for a "yes" (beforeYes) is there for the next start.
   */
  stop(): void {
    // The last chance to read a file, and to add the records of this run to what it holds.
    for (const projectId of [...this.unread.keys()]) {
      this.unread.delete(projectId)
      this.schedule(projectId)
    }
    this.stopping.abort()
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    for (const [projectId, slot] of this.slots) if (slot.wanted !== slot.written) slot.writing ??= this.drain(projectId, slot)
  }

  /** Settles once no write of any Project is under way. */
  async settled(): Promise<void> {
    for (;;) {
      const writing = [...this.slots.values()].flatMap((slot) => (slot.writing === null ? [] : [slot.writing]))
      if (writing.length === 0) return
      await Promise.all(writing)
    }
  }

  /**
   * The person's "yes" to the call `toolUseId`, whose `permission_resolved` this watcher has had: null when no file names the
   * call as one that waits, so the agent may get the answer at once; else a promise that says `go` once no file does, and
   * `failed` when one still does after YES_PAUSES_MS. `cancel` once the record is stopped, as the quit stops the agents, or
   * `over` aborts: both end the wait, at the end of a write under way. Never rejects.
   */
  beforeYes(toolUseId: string | null, over: AbortSignal): Promise<YesEnd> | null {
    if (this.stopped) return Promise.resolve('cancel')
    if (toolUseId === null) return null
    const named = JSON.stringify(toolUseId)
    const slots = [...this.slots].filter(([, slot]) => [slot.written, slot.underWay].some((text) => text?.includes(named)))
    if (slots.length === 0) return null
    const ended = AbortSignal.any([over, this.stopping.signal])
    const forgotten = Promise.all(slots.map(([projectId, slot]) => this.forgotten(projectId, slot, named, ended)))
    return forgotten.then((all) => (ended.aborted ? 'cancel' : all.every(Boolean) ? 'go' : 'failed'))
  }

  /** Whether the Project's file no longer has `named`: a write that fails is tried again, then the file removed too. */
  private async forgotten(projectId: string, slot: Slot, named: string, over: AbortSignal): Promise<boolean> {
    slot.yes += 1
    try {
      for (let tried = 0; ; tried++) {
        if (slot.writing !== null) await slot.writing
        if (slot.written?.includes(named) !== true) return true
        const ms = YES_PAUSES_MS[tried]
        if (ms === undefined) {
          console.error(`[agent] a permission was not passed on: ${LIVE_SESSIONS_FILE} of ${projectId} can be neither written nor removed, and it says the call never began`)
          return false
        }
        await pause(ms, over)
        if (over.aborted) return false
        slot.writing ??= this.drain(projectId, slot, tried >= REMOVE_FROM)
      }
    } finally {
      slot.yes -= 1
      // Removed and not written yet, or still as it was: that goes on beside the "yes", from the first pause on.
      if (slot.yes === 0 && slot.wanted !== slot.written) void this.tryAgain(projectId)
    }
  }

  /**
   * Tries again, with pauses, what the disk refused of a Project, until it is done or worfy quits: to read its file, or to
   * write it. Until then a crash would lose the records the file does not hold. A new row of tries takes the place of the one before.
   */
  private async tryAgain(projectId: string): Promise<void> {
    const row = Symbol(projectId)
    this.trying.set(projectId, row)
    for (let tried = 0; ; tried++) {
      await pause(YES_PAUSES_MS[tried] ?? YES_PAUSES_MS[YES_PAUSES_MS.length - 1]!, this.stopping.signal)
      if (this.stopped || this.trying.get(projectId) !== row) return
      if (this.unread.has(projectId)) this.schedule(projectId)
      const slot = this.slots.get(projectId)
      if (slot !== undefined && slot.yes === 0 && slot.wanted !== slot.written) await (slot.writing ??= this.drain(projectId, slot))
      const waits = this.unread.has(projectId) || (slot !== undefined && slot.yes === 0 && slot.wanted !== slot.written)
      // A Project taken out of the list has no file any more.
      if (waits && this.fileOf(projectId) !== null) continue
      if (this.trying.get(projectId) === row) this.trying.delete(projectId)
      return
    }
  }

  private own(given: string | null, owner: Owner): void {
    const sessionId = given === null ? null : this.current(given)
    const before = this.nodeSessions.get(owner.nodeId)
    if (before !== undefined && before !== sessionId) this.owners.delete(before)
    if (sessionId === null) this.nodeSessions.delete(owner.nodeId)
    else {
      this.nodeSessions.set(owner.nodeId, sessionId)
      this.owners.set(sessionId, owner)
      this.noteWorked(sessionId)
    }
    this.schedule(owner.projectId)
  }

  /** The id the Session known as `sessionId` has now, after its renames. */
  private current(sessionId: string): string {
    let id = sessionId
    for (let next = this.renamed.get(id); next !== undefined; next = this.renamed.get(id)) id = next
    return id
  }

  private onEvent(sessionId: string, event: AgentEvent): void {
    if (this.stopped) return
    if (event.type === 'renamed') this.rename(event.from, sessionId)
    const now = this.now()
    if (event.type === 'state' && event.state === 'closed') {
      this.tracks.delete(sessionId)
      const owner = this.owners.get(sessionId)
      this.owners.delete(sessionId)
      if (owner !== undefined) this.schedule(owner.projectId)
      return
    }
    let track = this.tracks.get(sessionId)
    if (track === undefined) {
      track = { state: 'starting', queue: { items: [], paused: false }, lastEventAt: now, worked: false, waiting: new WaitingCalls() }
      this.tracks.set(sessionId, track)
    }
    if (event.type === 'state' && event.state !== 'closed') track.state = event.state
    if (event.type === 'queue') track.queue = { items: event.items, paused: event.paused, ...(event.interrupted === undefined ? {} : { interrupted: event.interrupted }) }
    if (event.type === 'prompt' || (event.type === 'state' && event.state === 'busy')) {
      track.worked = true
      this.noteWorked(sessionId)
    }
    const waits = track.waiting.take(event)
    if (!waits && !CHANGES.has(event.type) && now - track.lastEventAt < TOUCH_MS) return
    track.lastEventAt = now
    this.scheduleOf(sessionId)
  }

  /** Its Node is known by the view, which may come after the event. */
  private noteWorked(sessionId: string): void {
    const owner = this.owners.get(sessionId)
    if (owner !== undefined && this.tracks.get(sessionId)?.worked === true) this.workedNodes.add(owner.nodeId)
  }

  private onInput(sessionId: string): void {
    if (this.stopped) return
    const track = this.tracks.get(sessionId)
    if (track === undefined) return
    track.lastEventAt = this.now()
    this.scheduleOf(sessionId)
  }

  private rename(from: string, to: string): void {
    this.renamed.set(from, to)
    const track = this.tracks.get(from)
    if (track !== undefined) {
      this.tracks.delete(from)
      this.tracks.set(to, track)
    }
    const owner = this.owners.get(from)
    if (owner !== undefined) {
      this.owners.delete(from)
      this.owners.set(to, owner)
      if (this.nodeSessions.get(owner.nodeId) === from) this.nodeSessions.set(owner.nodeId, to)
    }
  }

  private scheduleOf(sessionId: string): void {
    const owner = this.owners.get(sessionId)
    if (owner !== undefined) this.schedule(owner.projectId)
  }

  private continuedOf(nodeId: string): number[] {
    const since = this.now() - CONTINUED_WINDOW_MS
    return (this.continued.get(nodeId) ?? []).filter((at) => at > since)
  }

  /**
   * The records of the Project's Sessions that have a turn or a queue, by Node, those that wait (waiting) and those without
   * a decision (before); and apart, the Sessions of scheduled runs a person wrote in (runQueues).
   */
  private records(projectId: string): { sessions: LiveSession[]; runs: LiveSession[] } {
    const records: LiveSession[] = []
    const runs = [...this.runsLeft(projectId)]
    const held = this.held.get(projectId)
    for (const [sessionId, owner] of this.owners) {
      if (owner.projectId !== projectId) continue
      const track = this.tracks.get(sessionId)
      if (track === undefined || (!inTurn(track.state) && track.queue.items.length === 0)) continue
      const session = this.deps.session(sessionId)
      // An unattended Session on a Session Node is a scheduled run's from its first event, before the run can mark it
      // (the registry tells this watcher before the run's own sink): never a person's record, or a restart would continue
      // it as one, and its write would replace the file of the launch before (worfy-schedules ticket 16). One the run
      // gave to a person is theirs, also while its agent has not answered that (worfy-polish ticket 476).
      const ofRun = (this.deps.scheduled ?? isRunSession)(sessionId) || (owner.kind === 'session-node' && session?.unattended === true && !isRunSessionGiven(sessionId))
      if (ofRun && track.queue.items.length === 0) continue
      if (!ofRun) this.workedAgain(held, owner)
      const unconfirmed = session?.unconfirmed?.() ?? []
      const run = owner.kind === 'orchestrator' && session?.unattended === true ? (this.runs.get(projectId) ?? null) : null
      const into = ofRun ? runs : records
      const waitingCalls = track.waiting.ids()
      into.push({
        nodeId: owner.nodeId,
        kind: owner.kind,
        vendor: owner.vendor,
        // The account the live Session runs under (worfy-accounts ticket 06), as its record keeps it.
        ...sessionAccountFields(session?.account),
        vendorSessionId: session?.sdkId ?? null,
        state: unconfirmed.length > 0 ? 'starting' : track.state,
        queue: {
          items: [...unconfirmed, ...track.queue.items.filter((item) => item.run === undefined)].map(recorded),
          held: track.queue.paused || unconfirmed.length > 0,
          ...(track.queue.interrupted === undefined ? {} : { interrupted: track.queue.interrupted }),
        },
        runId: run,
        lastEventAt: track.lastEventAt,
        continuedAt: this.continuedOf(owner.nodeId),
        ...(waitingCalls.length === 0 ? {} : { waitingCalls }),
      })
    }
    records.push(...this.waiting(projectId))
    // The record of a Run stays as it is: the Run goes on, not continuity.ts.
    const left = this.before(projectId).flatMap((record) => (record.runId !== null || !this.workedNodes.has(record.nodeId) ? [record] : (queueAlone(record) ?? [])))
    const byNode = (a: LiveSession, b: LiveSession): number => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0)
    return { sessions: withUndecided(left, records).sort(byNode), runs: runs.sort(byNode) }
  }

  /** The held records and the queue put aside, one record a Node: what waited since a restart is older than what Start now put aside. */
  private waiting(projectId: string): LiveSession[] {
    const held = [...(this.held.get(projectId)?.values() ?? [])]
    const aside = this.aside.get(projectId)
    if (aside === undefined) return held
    const before = held.find((record) => record.nodeId === aside.nodeId)
    if (before === undefined) {
      // A run starts a new session with each Wave: the one its process runs now is the one to be gone at the next start.
      const now = this.nodeSessions.get(aside.nodeId)
      const running = now === undefined ? null : (this.deps.session(now)?.sdkId ?? null)
      return [...held, { ...aside, vendorSessionId: running ?? aside.vendorSessionId }]
    }
    return held.map((record) => (record === before ? { ...record, queue: heldQueue([...record.queue.items, ...aside.queue.items], [record, aside]) } : record))
  }

  /**
   * The Node of a held record works again, started by hand: of an Orchestrator only its queue waits on, held, in a record
   * apart — the message of the restart is not its to get any more —; of a Session Node nothing, its Continue gave it all.
   */
  private workedAgain(held: Map<string, LiveSession> | undefined, owner: Owner): void {
    const record = held?.get(owner.nodeId)
    if (held === undefined || record === undefined) return
    if (owner.kind !== 'orchestrator' || record.queue.items.length === 0) held.delete(owner.nodeId)
    else held.set(owner.nodeId, { ...record, state: 'idle', queue: { ...record.queue, held: true } })
  }

  /** Writes the Project's file when it should hold something else; `always`: also when this run has no record of its own yet. */
  private schedule(projectId: string, always = false): void {
    if (this.stopped) return
    const slot = this.slots.get(projectId) ?? { wanted: null, written: null, underWay: null, writing: null, yes: 0, problem: null }
    this.slots.set(projectId, slot)
    const { sessions, runs } = this.records(projectId)
    // What the file holds is not known: a write would lose it.
    if (!this.left.has(projectId)) return
    // The file of the run before stays until this run has a record to write there, or one there is over: a turn made and
    // ended while the file was not read takes the old record of its Node away.
    const left = [...this.before(projectId), ...this.runsLeft(projectId)]
    const now = [...sessions, ...runs]
    if (!always && slot.wanted === null && now.length === left.length && now.every((record) => left.includes(record))) return
    const file: LiveSessionsFile = { version: LIVE_SESSIONS_VERSION, sessions, ...(runs.length === 0 ? {} : { runs }) }
    const parsed = liveSessionsFileSchema.safeParse(file)
    if (!parsed.success) {
      console.warn(`[agent] ${LIVE_SESSIONS_FILE} of ${projectId} not written: the records do not match its format`, parsed.error)
      return
    }
    slot.wanted = `${JSON.stringify(parsed.data, null, 2)}\n`
    slot.writing ??= this.drain(projectId, slot)
  }

  /**
   * Writes what the Project's file should hold until it holds it; one write at a time. `remove`: a file that cannot be
   * written is removed, then written once more; here, so that no write runs beside the removal.
   */
  private async drain(projectId: string, slot: Slot, remove = false): Promise<void> {
    // Never settles before `slot.writing` is set, even when the folder cannot be found.
    await Promise.resolve()
    try {
      await this.write(projectId, slot).catch(async (error: unknown) => {
        if (!remove) throw error
        await this.fs.rm(join(this.deps.dirOf(projectId), LIVE_SESSIONS_FILE))
        slot.written = null
        await this.write(projectId, slot)
      })
    } catch (error) {
      const problem = reasonOf(error)
      if (slot.problem !== problem) console.warn(`[agent] ${LIVE_SESSIONS_FILE} of ${projectId} could not be written`, error)
      slot.problem = problem
      if (slot.yes === 0 && !this.stopped && !this.trying.has(projectId)) void this.tryAgain(projectId)
    } finally {
      slot.underWay = null
      slot.writing = null
    }
  }

  private async write(projectId: string, slot: Slot): Promise<void> {
    while (slot.wanted !== null && slot.wanted !== slot.written) {
      const text = slot.wanted
      slot.underWay = text
      await writeAtomically(this.fs, join(this.deps.dirOf(projectId), LIVE_SESSIONS_FILE), text)
      slot.written = text
      slot.problem = null
    }
  }
}
