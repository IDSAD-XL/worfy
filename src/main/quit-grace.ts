// The one coordinator of worfy's quit (worfy-continuity ticket 04, the spec's grace on quit and on Update). A quit,
// "Restart now" of Update and a shutdown of the system all go through it, in steps:
//
// 0. The question (worfy-polish ticket 472): a quit by a person, and "Restart now" and the roll back before their helper
//    starts (mayLeave), write every Canvas first. When one cannot be written, the window «Quitting worfy» names its
//    Project and the reason and asks; Cancel keeps worfy as it is, with nothing departed. A quit is the stronger one: it
//    takes the place of the question of a restart, which is not made then, and no restart takes the place of a quit's.
//    "Restart when idle" and the restart at a Wave boundary never ask: they wait until the Canvas is saved and no
//    question stands (src/main/update/idle.ts). A shutdown does not ask either, and ends a question that stands. So
//    does the write that saves the last of the Canvases (canvasesChanged, worfy-polish ticket 476): nothing is left to agree
//    to, and what the person asked for is not made without their yes. While it stands, the window lists the Canvases as
//    they are now, and a yes is to the list the person saw: with another Canvas unsaved by then the question stays, with
//    the new list (worfy-polish ticket 478). The same question names the chat of the Assistant while it answers or its own
//    question waits (chatWorks, worfy-polish ticket 556): what it does is no call of a Session, so the grace below would
//    not see it. Once the chat is done, and no Canvas is left either, the question ends as that write ends it.
// 1. Departing (depart): the registry sends nothing more — a message waits in its Session's queue, and the end
//    of a turn sends nothing from it — while the turns under way run on (SessionRegistry.depart). Every Autopilot
//    Run gets the cycle's `suspend`: it starts no Wave, and its waits (the Limits, a retry, the budget, the Start
//    window) stop without sending anything (Autopilot.suspendAll). Auto-continue of the Orchestrators' own turns
//    stops (OrchestratorContinue.stop).
// 2. The grace: while a Session has a call that may act outside the machine and has no result yet (externalActions of
//    continue-plan.ts with `done: false`), the quit waits for its result, GRACE_MS at most. A call of the Session's own
//    comes from the registry's events (OpenCalls); a call of one of its Subagents — whose events a background
//    Subagent never sends there — from the Subagent's own transcript (worfy-continuity ticket 07: unknownSideEffects
//    of ticket 16 over `<session>/subagents/agent-<id>.jsonl` and the folders of its workflow scripts' runs, read again
//    every SUBAGENT_LOOK_MS; only the files written since the app started, so a Subagent an earlier process left cut
//    off holds nothing, and not those of agents whose workflow run says they ended). A call that waits for a person's
//    permission has not started and holds nothing either, the Session's own or a Subagent's (WaitingCalls, worfy-polish
//    ticket 504): the window would stand over the very card that asks. Answered with a "yes" meanwhile, it is waited for
//    like the others; the call of the Subagent it was made in holds the quit all along. Every window shows «Quitting
//    worfy» meanwhile: the calls, the time left and Quit now, which ends the wait at once. Without such a call the
//    quit goes on at once, with no window.
// 3. The halt: no "yes" reaches an agent any more (SessionRegistry.refuseYes), so no call starts only to be cut off;
//    each stopped Run that still waited for its background tasks journals them as killed — before its
//    Session closes, which it would read as given back (Autopilot.recordKilled) — the record of live Sessions stops
//    (live-sessions.ts keeps what was under way for the start after), every Session's turn is interrupted (its end waited for QUIT_HALT_TURN_MS at most in the app) and the Session
//    closed, and its processes are waited for: EXIT_WAIT_MS, then SIGKILL and KILL_EXIT_MS more
//    (SessionRegistry.haltAll, ADR-0064).
// 4. The records: each Run writes `run-suspended` with the cause — `quit`, `update` or `shutdown` — and, after a
//    shutdown, which skips the halt, a stopped Run that still waited for its background tasks journals them as
//    killed (Autopilot.recordQuit). Then the
//    coordinator lets the quit go: on the next turn of the event loop (nextTurn) the app quits again, and every
//    `before-quit` and `will-quit` handler runs.
//
// A shutdown of the system (followShutdown: powerMonitor's `shutdown` on macOS and Linux, a window's `session-end`
// on Windows) does not wait: the system will not. It departs and writes the records, with no grace and no halt;
// a shutdown during the grace ends it the same way. The coordinator is registered first in `before-quit`
// (src/main/index.ts) and holds every quit until step 4 is done.
import { externalActions } from '../shared/agent/continue-plan'
import type { AgentEvent } from '../shared/agent/events'
import type { LiveSession } from '../shared/agent/live-sessions'
import { unknownSideEffects } from '../shared/agent/unknown-side-effects'
import type { SuspendCause } from '../shared/autopilot/journal'
import { QUIT_GRACE_CALLS_MAX, type QuitGraceView, type QuitQuestion } from '../shared/ipc/quit-grace'
import type { SessionInfo } from './agent/session/types'
import { WaitingCalls } from './agent/waiting-calls'
import { modifiedAtOf, readLinesOf, subagentsBeside, type HeldTicketsDeps } from './autopilot/held-tickets'
import { ClaudeHomeRegistry } from './claude-home/registry'
import { endedInWorkflow } from './claude-home/subagents'
import { claudeHomes } from './storage/vendor-homes'

/** How long the quit waits for the external calls without a result (spec Q2 (a), the 60 s of Codex's daemon). */
export const GRACE_MS = 60_000

/**
 * How long the halt waits for an interrupted turn to end before its Session is closed anyway (Session.halt). A Stop
 * waits HALT_TURN_MS (15 s); the quit has already waited for the external calls, the close ends the turn as surely,
 * and the swap helper of an Update waits two minutes for worfy in all (docs/features/updates.md).
 */
export const QUIT_HALT_TURN_MS = 2_000

/** How often the grace reads the Subagents' transcripts again: a file tells no event. */
export const SUBAGENT_LOOK_MS = 1_000

/** The clock of the grace: the wall clock in the app, the test's in tests. */
export interface QuitClock {
  now(): number
  setTimeout(fire: () => void, delay: number): unknown
  clearTimeout(handle: unknown): void
}

const WALL_CLOCK: QuitClock = {
  now: () => Date.now(),
  setTimeout: (fire, delay) => setTimeout(fire, delay),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * The next turn of the event loop, where the app may quit again. Electron runs the microtasks of a `before-quit` it
 * dispatches before it stores whether the app is quitting: a quit from one of them closes the windows, and the outer
 * quit, which was held, then stores "not quitting" over it. No `will-quit` comes, and worfy lives on without a window
 * (worfy-polish ticket 608). Always the real timer, never the clock of the grace.
 */
const nextTurn = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

/** A call of a Session's own that may act outside the machine and has no result yet. */
export interface OpenCall {
  sessionId: string
  toolUseId: string
  /** What it does, in short (ExternalAction.description). */
  description: string
}

/**
 * The calls of every Session's current turn, followed from the registry's events (SessionRegistry.observe), and
 * which of them may act outside the machine and have no result yet. A turn's calls go at its end (`result`), at
 * the next turn's `prompt`, when the Session closes and when its process is gone (state `error`: no result comes
 * any more); a Session renamed takes its calls along. A call that waits for a person's permission is not open: it has not
 * started (worfy-polish ticket 504).
 */
export class OpenCalls {
  private readonly turns = new Map<string, AgentEvent[]>()
  /** The calls of each Session, and of its Subagents, that wait for a person: they outlive a turn, as a Subagent does. */
  private readonly waiting = new Map<string, WaitingCalls>()
  private readonly listeners = new Set<() => void>()

  /** Every event of every Session: the sink SessionRegistry.observe takes. */
  readonly sink = (sessionId: string, event: AgentEvent): void => {
    switch (event.type) {
      case 'tool_use':
      case 'tool_result': {
        const turn = this.turns.get(sessionId) ?? []
        turn.push(event)
        this.turns.set(sessionId, turn)
        break
      }
      case 'renamed': {
        const waiting = this.waiting.get(event.from)
        if (waiting !== undefined) {
          this.waiting.delete(event.from)
          this.waiting.set(sessionId, waiting)
        }
        const turn = this.turns.get(event.from)
        if (turn === undefined) return
        this.turns.delete(event.from)
        this.turns.set(sessionId, turn)
        return
      }
      case 'permission_request':
      case 'permission_resolved': {
        const waiting = this.waiting.get(sessionId) ?? new WaitingCalls()
        this.waiting.set(sessionId, waiting)
        if (!waiting.take(event)) return
        break
      }
      case 'prompt':
      case 'result':
        if (!this.turns.delete(sessionId)) return
        break
      case 'state':
        if (event.state !== 'closed' && event.state !== 'error') return
        this.waiting.delete(sessionId)
        if (!this.turns.delete(sessionId)) return
        break
      default:
        return
    }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.warn('[quit] a listener of the open calls failed', error)
      }
    }
  }

  /** Whether the call `toolUseId` of the Session, or of a Subagent of it, waits for a person's permission: it has not started. */
  readonly waits = (sessionId: string, toolUseId: string): boolean => this.waiting.get(sessionId)?.has(toolUseId) === true

  /** The calls that started and have no result now, Session by Session, each in the order it was made. */
  open(): OpenCall[] {
    return [...this.turns].flatMap(([sessionId, events]) =>
      externalActions(events)
        .filter((action) => !action.done && !this.waits(sessionId, action.toolUseId))
        .map((action) => ({ sessionId, toolUseId: action.toolUseId, description: action.description })),
    )
  }

  /** Calls `listener` after every change of the calls; answers the unsubscribe. */
  observe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

/** What subagentOpenCalls reads: the live Sessions and the transcripts of their Subagents. */
export interface SubagentCallsDeps extends Pick<HeldTicketsDeps, 'readLines' | 'listFiles'> {
  /** The Sessions of the registry (SessionRegistry.list). */
  sessions(): readonly Pick<SessionInfo, 'sessionId' | 'sdkSessionId' | 'cwd'>[]
  /** The path of a Claude Code session's transcript among the folders of `root`, or null (ClaudeHomeRegistry.transcriptPath). */
  transcriptPath(root: string, sdkSessionId: string): Promise<string | null>
  /** When the app started, in ms: a Subagent's file written before then is of an earlier process. */
  since: number
  /** A file's modification time in ms, or null when it cannot be read; tests pass their own. */
  modifiedAt?(file: string): Promise<number | null>
}

/**
 * The calls of the Sessions' Subagents that may act outside the machine and have no result (worfy-continuity ticket
 * 07): unknownSideEffects of ticket 16 over each Subagent's own transcript written since `since`, Session by Session.
 * An agent of a workflow script that its run's journal ended runs no call any more, and its transcript is not read: a
 * run may have hundreds of them, and the grace looks once a second (worfy-polish ticket 444). A Session of another
 * Vendor, or one whose transcript is not found, has none here.
 */
export async function subagentOpenCalls(deps: SubagentCallsDeps): Promise<OpenCall[]> {
  const modifiedAt = deps.modifiedAt ?? modifiedAtOf
  const out: OpenCall[] = []
  for (const info of deps.sessions()) {
    if (info.sdkSessionId === null) continue
    const path = await deps.transcriptPath(info.cwd, info.sdkSessionId)
    if (path === null) continue
    const ended = endedInWorkflow(deps.readLines ?? readLinesOf)
    const subagents = await subagentsBeside(deps, path, async (subagent) => ((await modifiedAt(subagent.file)) ?? 0) >= deps.since && !(await ended(subagent)))
    if (subagents.length === 0) continue
    // unknownSideEffects reads only the Node of the record; the Session's own calls are OpenCalls'.
    const session: LiveSession = { nodeId: info.sessionId, kind: 'session-node', vendor: 'claude', vendorSessionId: info.sdkSessionId, state: 'busy', queue: { items: [], held: false }, runId: null, lastEventAt: 0, continuedAt: [] }
    const found = unknownSideEffects({ session, events: [], subagents, workflow: undefined })
    for (const subagent of found.subagents) for (const call of subagent.calls) out.push({ sessionId: info.sessionId, toolUseId: call.toolUseId, description: call.description })
  }
  return out
}

/** subagentOpenCalls over the app's Sessions (`sessions`) and Claude home, counting the files written from now on. */
export function appSubagentCalls(sessions: SubagentCallsDeps['sessions']): () => Promise<OpenCall[]> {
  const since = Date.now()
  let registry: ClaudeHomeRegistry | null = null
  return () => {
    registry ??= new ClaudeHomeRegistry({ homes: claudeHomes })
    const home = registry
    return subagentOpenCalls({ sessions, since, transcriptPath: (root, id) => home.transcriptPath({ path: root, local: true }, id) })
  }
}

/** Steps 1, 3 and 4 of the quit, as the app does them (quitSteps) or a test fakes them. */
export interface QuitSteps {
  /** Step 1: nothing more is sent, no Run starts a Wave, nothing is continued. Synchronous. */
  depart(): void
  /** Step 3: the turns interrupted, the Sessions closed, their processes exited or killed. */
  halt(): Promise<void>
  /** Step 4: the records of the quit with its cause. */
  record(cause: SuspendCause): Promise<void>
}

export interface QuitGraceDeps extends QuitSteps {
  /** The calls of the Sessions (OpenCalls). */
  calls: Pick<OpenCalls, 'open' | 'observe'> & Partial<Pick<OpenCalls, 'waits'>>
  /** The calls of their Subagents without a result (subagentOpenCalls); none unless given. */
  subagentCalls?(): Promise<OpenCall[]>
  /** Writes every Canvas now and answers those it could not, whose last changes a quit loses; none unless given. */
  unsaved?(): QuitQuestion['canvases']
  /** The Canvases whose last write failed, without a new one; none unless given. */
  stillUnsaved?(): QuitQuestion['canvases']
  /** Whether the chat of the Assistant is at work, which a quit cuts off (src/main/assistant/session/chat-work.ts); never unless given. */
  chatWorks?(): boolean
  /** Shows the window «Quitting worfy» in every window; null closes it. */
  show(view: QuitGraceView): void
  /** The coordinator lets the quit go: the app quits again (app.quit()), and beforeQuit no longer holds it. */
  quit(): void
  /** The wall clock unless given. */
  clock?: QuitClock
  /** GRACE_MS unless given. */
  graceMs?: number
}

type Stage = 'idle' | 'grace' | 'halting' | 'recording' | 'released'

/** The quit's coordinator; see the head of the file. */
export class QuitGrace {
  private stage: Stage = 'idle'
  private cause: SuspendCause = 'quit'
  /** A shutdown came: no grace and no halt from now on. */
  private shutdownNow = false
  /** Quit now came during the grace, maybe before its wait began. */
  private quitAsked = false
  /** Ends the grace's wait at once; null while none runs. */
  private endWait: (() => void) | null = null
  private viewValue: QuitGraceView = null
  /** The question that waits for the person; null while none does. */
  private question: { action: QuitQuestion['action']; canvases: QuitQuestion['canvases']; chat: boolean; settle: (lose: boolean) => void } | null = null
  /** A yes is being checked: the Canvases are written once more, and what changes meanwhile is not the end of the question. */
  private checking = false
  /** The person agreed to the loss, and the quit comes again. */
  private lossAgreed = false
  /** Settles once the coordinator has let the quit go. */
  private released: Promise<void> | null = null
  private readonly clock: QuitClock

  constructor(private readonly deps: QuitGraceDeps) {
    this.clock = deps.clock ?? WALL_CLOCK
  }

  /** The window's view now (`quitGrace.state`). */
  get view(): QuitGraceView {
    return this.viewValue
  }

  /**
   * The app's `before-quit`, registered first: a quit the coordinator has not let go is held (preventDefault)
   * and led through the steps, as a quit by a person (`quit`), after the question when a Canvas is not saved or the
   * Assistant's chat works. Once let go, the quit passes.
   */
  beforeQuit(event: { preventDefault(): void }): void {
    if (this.stage === 'released') return
    event.preventDefault()
    if (this.released !== null) return
    // Asked already: shown again, as its window may be closed or behind another one.
    if (this.question?.action === 'quit') return this.setView(this.viewValue)
    // The person was asked about a restart and quits instead: the restart is not made, and the quit asks for itself.
    this.answer(false)
    const asked = this.lossAgreed ? null : this.ask('quit')
    if (asked === null) return void this.leave('quit')
    void asked.then((lose) => {
      if (!lose || this.released !== null) return
      this.lossAgreed = true
      // As a new quit: the other listeners of `before-quit` stood back while the question was asked. It needs no
      // nextTurn, as it is held here again: only the quit of the last step goes through.
      this.deps.quit()
    })
  }

  /** Whether the question about what a quit would lose waits for the person: worfy does not quit yet. */
  get asking(): boolean {
    return this.question !== null
  }

  /**
   * Whether "Restart now" of an Update, or its roll back, may go on: true when it would lose nothing, else the person's
   * answer. No while a quit is under way or asks its own question: it does not turn into a restart.
   */
  mayLeave(action: 'restart' | 'rollback'): Promise<boolean> {
    if (this.released !== null || this.question !== null) return Promise.resolve(false)
    return this.ask(action) ?? Promise.resolve(true)
  }

  /**
   * The person's answer to the question; nothing without one. `seen`: the Projects of the list a yes was given to (absent:
   * the list now). A Canvas that is not among them and cannot be written keeps the question open, with the new list.
   */
  answer(lose: boolean, seen?: readonly string[]): void {
    const { question } = this
    if (question === null) return
    if (lose) {
      const known = new Set(seen ?? question.canvases.map(({ projectId }) => projectId))
      this.checking = true
      const canvases = this.unsaved()
      this.checking = false
      if (canvases.some(({ projectId }) => !known.has(projectId))) return this.follow(question, canvases)
    }
    this.question = null
    this.setView(null)
    question.settle(lose)
  }

  /**
   * A Canvas was written or could not be, or its Project left the list: the question lists what is unsaved now. With none
   * left it goes, as one nobody answered.
   */
  canvasesChanged(): void {
    this.lookAgain()
  }

  /** The Assistant's chat began to work, or is done: the question says so, and goes when nothing else is left to ask. */
  chatChanged(): void {
    this.lookAgain()
  }

  private lookAgain(): void {
    const { question } = this
    if (question === null || this.checking) return
    const canvases = this.deps.stillUnsaved?.() ?? []
    if (canvases.length === 0 && !this.chatWorks()) this.answer(false)
    else this.follow(question, canvases)
  }

  /** The question stands on, about `canvases` and the chat as it is now; the windows hear of it when that is something else. */
  private follow(question: NonNullable<QuitGrace['question']>, canvases: QuitQuestion['canvases']): void {
    const chat = this.chatWorks()
    if (chat === question.chat && JSON.stringify(canvases) === JSON.stringify(question.canvases)) return
    Object.assign(question, { canvases, chat })
    this.showQuestion(question)
  }

  private showQuestion({ action, canvases, chat }: NonNullable<QuitGrace['question']>): void {
    this.setView({ stage: 'asking', action, canvases, ...(chat ? { chat: true as const } : {}) })
  }

  /** Whether the Assistant's chat works; no when that cannot be told: it holds no quit. */
  private chatWorks(): boolean {
    try {
      return this.deps.chatWorks?.() === true
    } catch (error) {
      console.error('[quit] could not tell whether the chat of the Assistant works', error)
      return false
    }
  }

  /** Writes every Canvas and answers those it could not; none when that cannot be told: it holds no quit. */
  private unsaved(): QuitQuestion['canvases'] {
    try {
      return this.deps.unsaved?.() ?? []
    } catch (error) {
      console.error('[quit] could not tell whether every Canvas is saved', error)
      return []
    }
  }

  /** Asks about the Canvases that cannot be written and the Assistant's chat at work, while no question stands; null when there is neither. */
  private ask(action: QuitQuestion['action']): Promise<boolean> | null {
    const canvases = this.unsaved()
    const chat = this.chatWorks()
    if (canvases.length === 0 && !chat) return null
    let settle: (lose: boolean) => void = () => undefined
    const answer = new Promise<boolean>((done) => (settle = done))
    this.question = { action, canvases, chat, settle }
    this.showQuestion(this.question)
    return answer
  }

  /**
   * Leads the quit through the steps with `cause` ("Restart now" of Update: `update`); a quit already under way goes
   * on with its own cause. Settles once the coordinator has let the quit go.
   */
  leave(cause: SuspendCause): Promise<void> {
    if (this.released !== null) return this.released
    // A shutdown came before the person's answer; no restart does (mayLeave, src/main/update/idle.ts).
    this.answer(false)
    this.cause = cause
    this.released = this.steps()
    return this.released
  }

  /** Quit now: the grace ends at once — also while it still reads the Subagents' calls; nothing happens outside it. */
  quitNow(): void {
    if (this.stage === 'grace') this.quitAsked = true
    this.endWait?.()
  }

  /**
   * The system shuts down: the records, with cause `shutdown`, and the quit, without grace or halt. During the
   * grace it ends the grace; during the halt the halt still ends first; once the records are being written, their
   * cause stays.
   */
  shutdown(): Promise<void> {
    this.shutdownNow = true
    if (this.stage !== 'recording' && this.stage !== 'released') this.cause = 'shutdown'
    this.endWait?.()
    return this.leave('shutdown')
  }

  private async steps(): Promise<void> {
    this.stage = 'grace'
    try {
      this.deps.depart()
    } catch (error) {
      console.error('[quit] could not stop sending', error)
    }
    if (!this.shutdownNow) await this.grace()
    if (!this.shutdownNow) {
      this.stage = 'halting'
      if (this.viewValue?.stage === 'waiting') this.setView({ ...this.viewValue, stage: 'stopping', leftMs: 0 })
      try {
        await this.deps.halt()
      } catch (error) {
        console.error('[quit] could not stop the agents', error)
      }
    }
    this.stage = 'recording'
    try {
      await this.deps.record(this.cause)
    } catch (error) {
      console.error('[quit] could not write the records of the quit', error)
    }
    if (this.viewValue !== null) this.setView(null)
    await nextTurn()
    this.stage = 'released'
    this.deps.quit()
  }

  /** The Subagents' calls without a result; none when they cannot be read. */
  private async subagentCalls(): Promise<OpenCall[]> {
    try {
      return (await this.deps.subagentCalls?.()) ?? []
    } catch (error) {
      console.warn('[quit] could not read the calls of the Subagents', error)
      return []
    }
  }

  /** The calls the grace waits for now: the Sessions' own, and those of `subagents` that do not wait for a person. */
  private running(subagents: readonly OpenCall[]): OpenCall[] {
    const { calls } = this.deps
    return [...calls.open(), ...subagents.filter((call) => calls.waits?.(call.sessionId, call.toolUseId) !== true)]
  }

  /**
   * Step 2: waits while calls without a result are left — the Sessions' own and their Subagents', the latter read again
   * every SUBAGENT_LOOK_MS — graceMs at most or until Quit now; the window meanwhile.
   */
  private async grace(): Promise<void> {
    // Without a reader of the Subagents nothing is awaited: Quit now right after the quit still finds the wait.
    let subagents = this.deps.subagentCalls === undefined ? [] : await this.subagentCalls()
    // A shutdown or Quit now that came during the read ends the grace before its wait began.
    if (this.shutdownNow || this.quitAsked || this.running(subagents).length === 0) return
    await new Promise<void>((done) => {
      const until = this.clock.now() + (this.deps.graceMs ?? GRACE_MS)
      let unobserve: () => void = () => undefined
      let poll: unknown = null
      const finish = (): void => {
        if (this.endWait !== finish) return
        this.endWait = null
        unobserve()
        this.clock.clearTimeout(timer)
        if (poll !== null) this.clock.clearTimeout(poll)
        done()
      }
      const lookAgain = (): void => {
        poll = this.clock.setTimeout(() => {
          poll = null
          void this.subagentCalls().then((found) => {
            if (this.endWait !== finish) return
            subagents = found
            look()
            if (this.endWait === finish) lookAgain()
          })
        }, SUBAGENT_LOOK_MS)
      }
      const look = (): void => {
        if (this.endWait !== finish) return
        const calls = this.running(subagents)
        if (calls.length === 0) return finish()
        this.setView({
          stage: 'waiting',
          calls: calls.slice(0, QUIT_GRACE_CALLS_MAX).map((call) => ({ id: call.toolUseId, description: call.description })),
          total: calls.length,
          leftMs: Math.max(0, Math.round(until - this.clock.now())),
        })
      }
      this.endWait = finish
      const timer = this.clock.setTimeout(finish, Math.max(0, until - this.clock.now()))
      unobserve = this.deps.calls.observe(look)
      look()
      if (this.deps.subagentCalls !== undefined && this.endWait === finish) lookAgain()
    })
  }

  private setView(view: QuitGraceView): void {
    this.viewValue = view
    try {
      this.deps.show(view)
    } catch (error) {
      console.warn('[quit] could not show the window «Quitting worfy»', error)
    }
  }
}

/** The parts of the app the steps act on; each may be missing — a quit before it was made acts on nothing of it. */
export interface QuitParts {
  registry?: { depart(): void; refuseYes?(): void; haltAll(haltTurnMs?: number): Promise<void> } | null | undefined
  /** The record of live Sessions (live-sessions.ts): stopped before the halt, so that it keeps what was under way. */
  live?: { stop(): void; settled(): Promise<void> } | null | undefined
  autopilot?: { suspendAll(): void; recordKilled(): Promise<void>; recordQuit(cause: SuspendCause): Promise<void> } | null | undefined
  /** Auto-continue of the Orchestrators' own turns. */
  continuer?: { stop(): void } | null | undefined
  /** How long a turn's interrupt is waited for (Session.halt's HALT_TURN_MS unless given). */
  haltTurnMs?: number
}

/** Steps 1, 3 and 4 over the parts `parts()` answers when each step runs. */
export function quitSteps(parts: () => QuitParts): QuitSteps {
  return {
    depart: () => {
      const { registry, autopilot, continuer } = parts()
      registry?.depart()
      autopilot?.suspendAll()
      continuer?.stop()
    },
    halt: async () => {
      const { registry, live, autopilot, haltTurnMs } = parts()
      // First, and at once after the grace: a "yes" given later would start a command only to be cut off (worfy-polish ticket 504).
      registry?.refuseYes?.()
      // Before any Session closes: a stopped Run would read its Session's close as given back, not killed. A failure
      // here does not keep the Sessions from being halted.
      try {
        await autopilot?.recordKilled()
      } catch (error) {
        console.error('[quit] could not journal the background tasks as killed', error)
      }
      if (live !== null && live !== undefined) {
        live.stop()
        await live.settled()
      }
      await registry?.haltAll(haltTurnMs)
    },
    record: async (cause) => {
      await parts().autopilot?.recordQuit(cause)
    },
  }
}

/** What tells worfy the system shuts down; Electron's in the app, emitters in tests. */
export interface ShutdownSources {
  platform: NodeJS.Platform
  /**
   * Electron's powerMonitor: `shutdown` on macOS and Linux. Electron gives the listener an event whose
   * preventDefault delays the shutdown (its documentation; its typings leave the event out).
   */
  power: { on(event: 'shutdown', listener: (event?: { preventDefault(): void }) => void): unknown }
  /** Electron's app: each window as it is made, for its `session-end` on Windows. */
  windows: { on(event: 'browser-window-created', listener: (event: unknown, window: { on(event: 'session-end', listener: () => void): unknown }) => void): unknown }
}

/**
 * Calls `shutdown` when the system shuts down, restarts or the user logs off: on Windows a window's `session-end`
 * (Electron has no `shutdown` there), elsewhere powerMonitor's `shutdown`, whose preventDefault asks the system
 * for the moment the records take. Installed before the first window.
 */
export function followShutdown(sources: ShutdownSources, shutdown: () => void): void {
  if (sources.platform === 'win32') {
    sources.windows.on('browser-window-created', (_event, window) => {
      window.on('session-end', () => shutdown())
    })
    return
  }
  sources.power.on('shutdown', (event) => {
    event?.preventDefault()
    shutdown()
  })
}

let appGrace: QuitGrace | null = null

/** Sets the app's coordinator (src/main/index.ts); the `quitGrace` handlers and Update reach it through appQuitGrace(). */
export function setAppQuitGrace(grace: QuitGrace): void {
  appGrace = grace
}

/** The app's coordinator; null before index.ts has set it (tests). */
export function appQuitGrace(): QuitGrace | null {
  return appGrace
}
