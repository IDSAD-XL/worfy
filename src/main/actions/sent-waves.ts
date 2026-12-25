// The Waves "Run wave" sent by hand that are still under way (worfy-polish ticket 452): a second click on the same Epic
// would send the Orchestrator the same text again, as its Tickets stay open until the Orchestrator claims them.
//
// A Wave is under way while its text waits in the queue of the Project's Orchestrator, whichever Session that is now,
// and from its `prompt` on while a turn runs or a background task started since then lives. A task that lived before the
// Wave began (a dev server, say) is not the Wave's and never counts. It is over once the Orchestrator took another
// message with no such task left, and at a click that finds it neither queued nor at work; one taken out of the queue
// never began, so it holds nothing. Autopilot's Waves are not here: a click is refused while it runs.
// shortcut: a "continue" (Auto-continue, or typed by the person) of a Wave with no background tasks counts as another
// message, so the next click is not refused; tell the two apart when such a Wave is sent twice. And a task the person
// asks for while tasks of the Wave live counts as the Wave's: the refusal names it.
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import type { SessionState, AgentEvent } from '../../shared/agent/events'
import type { Session } from '../agent/session'

/** What the launcher reads of the app to know whether a Wave is under way. */
export interface WaveDeps {
  /** The live Session of the Project's Orchestrator now; null when there is none. */
  session(projectId: string): Pick<Session, 'id' | 'state' | 'queued' | 'backgroundTasks'> | null
  /** Every event of every Session (SessionRegistry.observe). */
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void
}

/** What a Wave under way does: waits in the queue, has its turn, or (no turn runs) has these background tasks at work. */
export type WaveNow = 'queued' | 'running' | { tasks: readonly BackgroundTask[] }

interface SentWave {
  projectId: string
  epic: string
  /** The text as the queue and the `prompt` event have it, masked. */
  text: string
  /** The ids of the background tasks that lived when its turn began; null — it waits in the queue. */
  before: ReadonlySet<string> | null
}

const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

type Tasks = Pick<Session, 'backgroundTasks'>
const idsNow = (session: Tasks | null): ReadonlySet<string> => new Set(session?.backgroundTasks().map((task) => task.taskId))
/** The live background tasks started since the Wave's turn began. */
const tasksSince = (session: Tasks, before: ReadonlySet<string>): BackgroundTask[] => session.backgroundTasks().filter((task) => !before.has(task.taskId))

export class SentWaves {
  private readonly waves = new Map<string, SentWave>()
  private stop: (() => void) | null = null

  constructor(private readonly deps: WaveDeps) {}

  /** The Wave of `epic` went to the Orchestrator: at once, or into its queue. */
  sent(projectId: string, epic: string, text: string, delivery: 'sent' | 'queued'): void {
    this.waves.set(JSON.stringify([projectId, epic]), { projectId, epic, text, before: delivery === 'sent' ? idsNow(this.deps.session(projectId)) : null })
    this.stop ??= this.deps.observe((sessionId, event) => {
      if (event.type === 'prompt') this.prompted(sessionId, event.text)
    })
  }

  /** What the Wave of `epic` does now; null when none is under way, and a Wave found over is forgotten. */
  underWay(projectId: string, epic: string): WaveNow | null {
    const key = JSON.stringify([projectId, epic])
    const wave = this.waves.get(key)
    if (wave === undefined) return null
    const session = this.deps.session(projectId)
    if (session !== null) {
      // Looked at first: a message whose turn never began goes back into the queue when the process dies.
      if (session.queued().items.some((item) => item.text === wave.text)) return 'queued'
      if (wave.before !== null) {
        if (inTurn(session.state)) return 'running'
        const tasks = tasksSince(session, wave.before)
        if (tasks.length > 0) return { tasks }
      }
    }
    this.forget(key)
    return null
  }

  /** The Session `sessionId` took a message: a Wave of its Project begins with its own; another one ends it when no task of it lives. */
  private prompted(sessionId: string, text: string): void {
    for (const [key, wave] of this.waves) {
      const session = this.deps.session(wave.projectId)
      if (session?.id !== sessionId) continue
      if (wave.text === text) wave.before = idsNow(session)
      else if (wave.before !== null && tasksSince(session, wave.before).length === 0) this.forget(key)
    }
  }

  private forget(key: string): void {
    this.waves.delete(key)
    if (this.waves.size > 0) return
    this.stop?.()
    this.stop = null
  }
}
