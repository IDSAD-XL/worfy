// The Waves "Run wave" sent by hand that are still under way (worfy-polish ticket 452): a second click on the same Epic
// would send the Orchestrator the same text again, as its Tickets stay open until the Orchestrator claims them.
//
// A Wave is under way while its text waits in the queue of the Project's Orchestrator, whichever Session that is now,
// and from its `prompt` on while a turn runs or background tasks live. It is over once the Orchestrator took another
// message with no background task left, and at a click that finds it neither queued nor at work; one taken out of the
// queue never began, so it holds nothing. Autopilot's Waves are not here: a click is refused while it runs.
// shortcut: a "continue" (Auto-continue, or typed by the person) of a Wave with no background tasks counts as another
// message, so the next click is not refused; tell the two apart when such a Wave is sent twice.
import type { SessionState, AgentEvent } from '../../shared/agent/events'
import type { Session } from '../agent/session'

/** What the launcher reads of the app to know whether a Wave is under way. */
export interface WaveDeps {
  /** The live Session of the Project's Orchestrator now; null when there is none. */
  session(projectId: string): Pick<Session, 'id' | 'state' | 'queued' | 'backgroundTasks'> | null
  /** Every event of every Session (SessionRegistry.observe). */
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void
}

interface SentWave {
  projectId: string
  epic: string
  /** The text as the queue and the `prompt` event have it, masked. */
  text: string
  /** Its turn began; false — it waits in the queue. */
  began: boolean
}

const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

export class SentWaves {
  private readonly waves = new Map<string, SentWave>()
  private stop: (() => void) | null = null

  constructor(private readonly deps: WaveDeps) {}

  /** The Wave of `epic` went to the Orchestrator: at once, or into its queue. */
  sent(projectId: string, epic: string, text: string, delivery: 'sent' | 'queued'): void {
    this.waves.set(JSON.stringify([projectId, epic]), { projectId, epic, text, began: delivery === 'sent' })
    this.stop ??= this.deps.observe((sessionId, event) => {
      if (event.type === 'prompt') this.prompted(sessionId, event.text)
    })
  }

  /** What the Wave of `epic` does now; null when none is under way, and a Wave found over is forgotten. */
  underWay(projectId: string, epic: string): 'queued' | 'running' | null {
    const key = JSON.stringify([projectId, epic])
    const wave = this.waves.get(key)
    if (wave === undefined) return null
    const session = this.deps.session(projectId)
    if (session !== null) {
      // Looked at first: a message whose turn never began goes back into the queue when the process dies.
      if (session.queued().items.some((item) => item.text === wave.text)) return 'queued'
      if (wave.began && (inTurn(session.state) || session.backgroundTasks().length > 0)) return 'running'
    }
    this.forget(key)
    return null
  }

  /** The Session `sessionId` took a message: a Wave of its Project begins with its own; another one ends it when nothing of it runs in the background. */
  private prompted(sessionId: string, text: string): void {
    for (const [key, wave] of this.waves) {
      const session = this.deps.session(wave.projectId)
      if (session?.id !== sessionId) continue
      if (wave.text === text) wave.began = true
      else if (wave.began && session.backgroundTasks().length === 0) this.forget(key)
    }
  }

  private forget(key: string): void {
    this.waves.delete(key)
    if (this.waves.size > 0) return
    this.stop?.()
    this.stop = null
  }
}
