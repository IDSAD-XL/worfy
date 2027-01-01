// "Nothing works" for "Restart when idle" (worfy-update ticket 04, spec R6, ADR-0089 point 5): no
// Session in a turn (`busy` or `needs_permission`), no Session with a background task or with a request that
// waits for the person (a background Subagent's outlives the turn, worfy-polish ticket 408), no scheduled
// run in flight and no Autopilot run at work. A scheduled run (worfy-polish ticket 396) is work from its
// date to its end, while no Session of it is in a turn too: its worktree is made, its Session starts or
// closes, its worktree is put away. Each of those steps has its limit, and the run its 2 hours; one that
// ended Needs you is over, and its Session counts as a person's. A run that waits for the Limits, the budget or the Start window is not at
// work (worfy-continuity ticket 08): the restart suspends it, and it goes on with its Wait after the
// start (ticket 06). A run with a Wave in work, one that waits to retry after an API error or for
// its Orchestrator, one that stops, and a stopped run that still waits for the background tasks of
// its Orchestrator are. Terminals do not count: worfy closes their processes on quit anyway. A move of a Project's
// workflow files is work until it ends (worfy-polish ticket 505): the exit of worfy ends the git it runs. So is an answer of
// the Assistant's chat, with a question of it that waits (worfy-polish ticket 556): it may be in the middle of a push.
// So is the open window of a check (worfy-guided-acceptance ticket 06): it goes with worfy, and the words typed in it.
//
// A Canvas that could not be written to the disk holds the restart as work does (worfy-polish ticket 472): nobody is
// there to agree to the loss of its last changes. The write is tried again by itself (src/main/layout/store.ts), and the
// restart comes after it. "Restart now" and the roll back ask the person instead (src/main/quit-grace.ts). While that
// question stands no restart comes by itself either: a Quit the person was asked about does not turn into one. It goes by
// itself once the last Canvas is saved (QuitGrace.canvasesChanged), so it holds no restart longer than the Canvas does.
//
// The watch looks again on each `state` and `background_tasks` event of a Session (the registry's
// observe). Autopilot tells no subscriber of its own, so it is looked at every 2 s
// (IDLE_POLL_MS), and the scheduled runs and the Assistant's chat with it; the look is a few reads in memory.
import type { AgentEvent, SessionState } from '../../shared/agent/events'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import type { LayoutUnsaved } from '../../shared/ipc/layout'
import { checkWindowOpen } from '../acceptance/check-window'
import { chatWorking } from '../assistant/session/chat-work'
import { movesInFlight } from '../projects/moves-in-flight'
import { scheduledRunsInFlight } from '../schedules/scheduler'

/** How often the watch looks at Autopilot, which sends no event it could follow. */
export const IDLE_POLL_MS = 2000

/** What the rule needs of a live Session. */
export interface IdleSession {
  state: SessionState
  /** The number of its live background tasks (Session.backgroundTasks()). */
  backgroundTasks: number
  /** The number of its open permission requests and questions (Session.openRequests()); absent: none. */
  openRequests?: number
  /**
   * A message in its queue goes by itself, without "Send queued": one that waits for the report of a background task
   * (Session.awaitsReport), 30 seconds at most. A restart would lose that report. Absent: none.
   */
  messageGoes?: boolean
}

/** What the rule needs of an Autopilot run that goes on (AutopilotState); a start under way, or a stopped run still waiting for its tasks, is `running`. */
export type IdleRun = Pick<AutopilotState, 'status' | 'waitingFor' | 'stopping'>

export interface IdleSources {
  sessions: () => readonly IdleSession[]
  /** Every Autopilot run that goes on; none when Autopilot has stopped. */
  autopilot: () => readonly IdleRun[]
  /** The Canvases whose last write failed (src/main/layout/unsaved.ts); absent: none. */
  unsaved?: () => readonly UnsavedCanvas[]
  /** Writes every Canvas with changes now: a write that is not tried yet may fail too. */
  saveCanvases?: () => void
  /** Whether the question about a Canvas that is not saved waits for the person (QuitGrace.asking); absent: no. */
  asking?: () => boolean
}

/** What the rule tells of a Canvas that could not be written. */
export type UnsavedCanvas = Pick<LayoutUnsaved, 'name' | 'reason'>

const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

/** The Waits that do not hold a restart (worfy-continuity ticket 08): the Limits, the budget's two, the Start window. */
const QUIET_WAITS: ReadonlySet<IdleRun['waitingFor']> = new Set(['limits', 'daily-share', 'five-hour', 'start-window'])

/** The run sits in a Wait the restart may cut: it is suspended with it and goes on with it after the start. */
const inQuietWait = (run: IdleRun): boolean => run.status === 'waiting' && !run.stopping && QUIET_WAITS.has(run.waitingFor)

/** Nothing works (spec R6), every Canvas is saved, and nobody is being asked about one that is not. */
export function idle({ sessions, autopilot, unsaved, asking }: IdleSources): boolean {
  if ((unsaved?.() ?? []).length > 0 || asking?.() === true) return false
  if (sessions().some((session) => inTurn(session.state) || session.backgroundTasks > 0 || (session.openRequests ?? 0) > 0 || session.messageGoes === true)) return false
  if (scheduledRunsInFlight() > 0 || movesInFlight() > 0 || chatWorking() || checkWindowOpen()) return false
  return autopilot().every(inQuietWait)
}

/** What the rule asks of Autopilot (src/main/autopilot/run.ts). */
export interface IdleAutopilot {
  anyRunning(): boolean
  running(projectId: string): boolean
  state(projectId: string): AutopilotState
}

/** A run at work that is not one of the Projects' runs: a start under way, or a stopped run still waiting for its tasks. */
const AT_WORK: IdleRun = { status: 'running', stopping: false }

/** The runs of `projectIds` that go on, as the rule reads them; none when Autopilot has stopped. */
export function autopilotRuns(autopilot: IdleAutopilot, projectIds: readonly string[]): IdleRun[] {
  if (!autopilot.anyRunning()) return []
  const runs: IdleRun[] = projectIds.filter((projectId) => autopilot.running(projectId)).map((projectId) => autopilot.state(projectId))
  // shortcut: while a Project's run goes on, a stopped run that still waits for its Orchestrator's tasks is seen
  // only through those tasks of its Session (IdleSession.backgroundTasks), not by itself; redo when Autopilot names
  // such runs.
  return runs.length > 0 ? runs : [AT_WORK]
}

/** Something that says whether nothing works now, and tells its subscribers when that changes. */
export interface IdleSignal {
  /** As last looked at: on the last event, or the last look at Autopilot (at most 2 s ago). */
  readonly idle: boolean
  /** Writes the Canvases, looks at the sources now, and tells the subscribers if that changed the answer. */
  recheck(): boolean
  /** Why no quiet comes though nothing works: a Canvas that is not saved, in words; null while something works, and in a quiet. */
  held(): string | null
  /** Answers the unsubscribe. */
  subscribe(listener: (idle: boolean) => void): () => void
}

export interface IdleWatchOptions {
  sources: IdleSources
  /** Every event of every Session (SessionRegistry.observe); answers the unsubscribe. */
  observe: (listener: (sessionId: string, event: AgentEvent) => void) => () => void
}

/** Follows `idle` while started; each listener hears each change once. */
export class IdleWatch implements IdleSignal {
  private value = false
  private readonly listeners = new Set<(idle: boolean) => void>()

  constructor(private readonly options: IdleWatchOptions) {}

  get idle(): boolean {
    return this.value
  }

  subscribe(listener: (idle: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  recheck(): boolean {
    try {
      this.options.sources.saveCanvases?.()
    } catch (error) {
      console.warn('[update] the Canvases could not be written before a restart', error)
    }
    this.update()
    return this.value
  }

  held(): string | null {
    const { sessions, autopilot, unsaved } = this.options.sources
    try {
      const canvas = unsaved?.()[0]
      return canvas !== undefined && idle({ sessions, autopilot }) ? `the Canvas of ${canvas.name} could not be saved: ${canvas.reason}` : null
    } catch {
      return null
    }
  }

  /** Looks now, then on each Session event that may change the answer and every 2 s; the function returned stops it. */
  start(): () => void {
    this.value = this.look()
    const unobserve = this.options.observe((_sessionId, event) => {
      if (event.type === 'state' || event.type === 'background_tasks') this.update()
    })
    const timer = setInterval(() => this.update(), IDLE_POLL_MS)
    return () => {
      clearInterval(timer)
      unobserve()
    }
  }

  private look(): boolean {
    try {
      return idle(this.options.sources)
    } catch (error) {
      // A source that fails says nothing about quiet: taken as work, so no restart comes of it.
      console.warn('[update] whether anything works could not be read', error)
      return false
    }
  }

  private update(): void {
    const next = this.look()
    if (next === this.value) return
    this.value = next
    for (const listener of [...this.listeners]) {
      try {
        listener(next)
      } catch (error) {
        console.warn('[update] a listener of the idle watch failed', error)
      }
    }
  }
}
