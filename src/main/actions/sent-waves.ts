// The Waves "Run wave" sent by hand that are still under way (worfy-polish ticket 452): a second click on the same Epic
// would send the Orchestrator the same text again, as its Tickets stay open until the Orchestrator claims them. The text
// of "Process gate queue" is held here the same way, under an empty name in place of the Epic (ticket 523), but only the
// background tasks begun in its own turn count: it goes beside a Wave whose agents start new ones after it.
//
// A Wave is under way while its text waits in the queue of the Project's Orchestrator, whichever Session that is now,
// and from its `prompt` on while a turn runs or a background task started since then lives. A task that lived before the
// Wave began (a dev server, say) is not the Wave's and never counts. It is over once the Orchestrator took another
// message with no such task left, and at a click that finds it neither queued nor at work; one taken out of the queue
// never began, so it holds nothing. Autopilot's Waves are not here: a click is refused while it runs.
// shortcut: a "continue" (Auto-continue, or typed by the person) of a Wave with no background tasks counts as another
// message, so the next click is not refused; tell the two apart when such a Wave is sent twice. And a task the person
// asks for while tasks of the Wave live counts as the Wave's: the refusal names it. A task the gate queue starts in a
// turn after its own, on the end of one of its tasks, is not known for its. The driver of Codex tells of no
// background tasks, so there a Wave ends with its turn.
//
// A Wave that waited in the queue when worfy restarted, or whose turn had not begun, comes back with the mark of its Epic
// alone (QueuedMessage.wave): nothing here remembers its click. The queue still refuses a second one, and its `prompt`
// makes it a Wave under way again, whose conversation gets the Binding (worfy-polish ticket 568). "Process gate queue" comes
// back the same way, by a mark of its own (QueuedMessage.gateQueue, ticket 581), with no Binding. The app makes the
// launcher with Autopilot at its start (src/main/index.ts), before any queue goes back.
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import type { SessionState, AgentEvent } from '../../shared/agent/events'
import type { QueuedMessage } from '../agent/queue'
import type { Session } from '../agent/session'

/** "Process gate queue" among the Waves sent by hand: it has no Epic, and no Epic has an empty name. */
export const GATE_QUEUE = ''

/** What the launcher reads of the app to know whether a Wave is under way. */
export interface WaveDeps {
  /** The live Session of the Project's Orchestrator now; null when there is none. */
  session(projectId: string): Pick<Session, 'id' | 'state' | 'queued' | 'backgroundTasks'> | null
  /** The Project whose Orchestrator the live Session `sessionId` is; undefined for any other Session. */
  projectOf(sessionId: string): string | undefined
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
  /** The ids of the background tasks that lived when its turn began and have not ended since; null — it waits in the queue. */
  before: ReadonlySet<string> | null
  /** Of a text that counts only the tasks begun in its own turn: their ids, and whether that turn runs. Null for a Wave. */
  own: { tasks: Set<string>; inTurn: boolean } | null
  /** The conversation its turn begins in gets the Binding, once. */
  binds: boolean
}

const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

/** The Epic whose Wave a message is by its mark, GATE_QUEUE for the text of "Process gate queue"; undefined for any other. */
const markedEpic = ({ wave, gateQueue }: Pick<QueuedMessage, 'wave' | 'gateQueue'>): string | undefined => (gateQueue === true ? GATE_QUEUE : wave)

type Tasks = Pick<Session, 'backgroundTasks'>
const idsNow = (session: Tasks | null): ReadonlySet<string> => new Set(session?.backgroundTasks().map((task) => task.taskId))
/** The live background tasks of the Wave, whose turn began when those of `before` lived. */
const tasksOf = (session: Tasks, { own }: SentWave, before: ReadonlySet<string>): BackgroundTask[] =>
  session.backgroundTasks().filter((task) => (own === null ? !before.has(task.taskId) : own.tasks.has(task.taskId)))

export class SentWaves {
  private readonly waves = new Map<string, SentWave>()

  /** `bind`: writes the Binding of the Wave of an Epic to the conversation its turn begins in. */
  constructor(
    private readonly deps: WaveDeps,
    private readonly bind: (projectId: string, epic: string, sdkSessionId: string) => void,
  ) {
    // From the start on: a queue of before a restart goes without a click.
    deps.observe((sessionId, event) => {
      if (event.type === 'prompt') {
        this.prompted(sessionId, event.text)
        const epic = markedEpic(event)
        if (epic !== undefined) this.returned(sessionId, event.text, epic)
      } else if (event.type === 'init') this.begun(sessionId, event.sdkSessionId)
      else if (event.type === 'background_tasks') this.tasksChanged(sessionId, event.tasks)
      else if (event.type === 'state' && !inTurn(event.state)) this.turnEnded(sessionId)
    })
  }

  /**
   * The Wave of `epic` went to the Orchestrator: at once, or into its queue. `ownTurn`: only the tasks begun in the turn
   * of this text count as its own. `binds`: the conversation its turn begins in gets the Binding, by the `init` after its
   * `prompt`: what waits in the queue may go after a `/clear` (worfy-polish ticket 539).
   */
  sent(projectId: string, epic: string, text: string, delivery: 'sent' | 'queued', { ownTurn = false, binds = false }: { ownTurn?: boolean; binds?: boolean } = {}): void {
    const wave: SentWave = { projectId, epic, text, before: null, own: ownTurn ? { tasks: new Set(), inTurn: false } : null, binds }
    if (delivery === 'sent') this.begins(wave, this.deps.session(projectId))
    this.waves.set(JSON.stringify([projectId, epic]), wave)
  }

  /** What the Wave of `epic` does now; null when none is under way, and a Wave found over is forgotten. */
  underWay(projectId: string, epic: string): WaveNow | null {
    const key = JSON.stringify([projectId, epic])
    const wave = this.waves.get(key)
    const session = this.deps.session(projectId)
    if (wave === undefined) return session?.queued().items.some((item) => markedEpic(item) === epic) === true ? 'queued' : null
    if (session !== null) {
      // Looked at first: a message whose turn never began goes back into the queue when the process dies.
      if (session.queued().items.some((item) => item.text === wave.text)) return 'queued'
      if (wave.before !== null) {
        const tasks = tasksOf(session, wave, wave.before)
        // Another turn of the Orchestrator is not that of a text whose own is over and that left no task.
        if (inTurn(session.state) && (wave.own === null || wave.own.inTurn || tasks.length > 0)) return 'running'
        if (tasks.length > 0) return { tasks }
      }
    }
    this.waves.delete(key)
    return null
  }

  /** The Session `sessionId` took a message: a Wave of its Project begins with its own; another one ends it when no task of it lives. */
  private prompted(sessionId: string, text: string): void {
    for (const [key, wave] of this.waves) {
      const session = this.deps.session(wave.projectId)
      if (session?.id !== sessionId) continue
      if (wave.own !== null) wave.own.inTurn = false
      // Back in the queue, as its process died before the turn: it waits again.
      if (wave.text !== text && session.queued().items.some((item) => item.text === wave.text)) {
        wave.before = null
        continue
      }
      // The same text typed by hand while tasks of the Wave live does not make them old.
      if (wave.before !== null && tasksOf(session, wave, wave.before).length > 0) continue
      if (wave.text === text) this.begins(wave, session)
      else if (wave.before !== null) this.waves.delete(key)
    }
  }

  /** The Session `sessionId` took a Wave of `epic`, or the text of the gate queue, known by its mark alone: worfy restarted since the click. */
  private returned(sessionId: string, text: string, epic: string): void {
    const projectId = this.deps.projectOf(sessionId)
    if (projectId === undefined || this.waves.has(JSON.stringify([projectId, epic]))) return
    this.sent(projectId, epic, text, 'sent', epic === GATE_QUEUE ? { ownTurn: true } : { binds: true })
  }

  /** The turn of the Wave begins in `session`. */
  private begins(wave: SentWave, session: Tasks | null): void {
    wave.before = idsNow(session)
    if (wave.own !== null) wave.own = { tasks: new Set(), inTurn: true }
  }

  private turnEnded(sessionId: string): void {
    for (const wave of this.waves.values()) if (wave.own !== null && this.deps.session(wave.projectId)?.id === sessionId) wave.own.inTurn = false
  }

  /** The Session `sessionId` began a turn in the conversation `sdkSessionId`: the Wave whose `prompt` it took runs there. */
  private begun(sessionId: string, sdkSessionId: string): void {
    for (const wave of this.waves.values()) {
      if (wave.before === null || !wave.binds || this.deps.session(wave.projectId)?.id !== sessionId) continue
      wave.binds = false
      this.bind(wave.projectId, wave.epic, sdkSessionId)
    }
  }

  /** A task from before the Wave that ended and works again, under the same id, works for the Wave. */
  private tasksChanged(sessionId: string, tasks: readonly BackgroundTask[]): void {
    const live = new Set(tasks.map((task) => task.taskId))
    for (const wave of this.waves.values()) {
      if (wave.before === null || this.deps.session(wave.projectId)?.id !== sessionId) continue
      const before = new Set([...wave.before].filter((id) => live.has(id)))
      wave.before = before
      if (wave.own?.inTurn === true) for (const id of live) if (!before.has(id)) wave.own.tasks.add(id)
    }
  }
}
