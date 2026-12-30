// The closed list of actions in the running app (worfy-assistant ticket 08): the closed list over the app's attention core,
// duties, Sessions, Limits and journal file, the Limits waits of the Sessions on the Canvas, and main's automatic pass.
//
// The Assistant starts it with the escalation of its wake loop (WakeLoop.escalate; src/main/assistant/session/app.ts);
// `worfy-app` (ticket 09) and the window (ticket 14) call appClosedList().act() — the one door, with `by: 'assistant'` and
// `by: 'user'`.
//
// On the other Machine of a pair with one Assistant it runs without one (`forPair`; worfy-assistant-home ticket 04,
// ../home/serve.ts): an escalation is then a line of the journal, which the home reads. One runs at a time: when the
// Assistant moves here, its own takes the place of that one, whichever of the two hears of the move first.
import { limitsOfModel, limitsOfWindows, modelsWaiting, type LimitsState, type ModelWait } from '../../../shared/agent/limits'
import { listsWindows } from '../../../shared/autopilot/budget-window'
import type { VendorId } from '../../../shared/vendors/vendor'
import { sharedOrchestratorContinue } from '../../agent/app-orchestrators'
import { sharedRegistry } from '../../agent/app-registry'
import { appAccountLimits } from '../../agent/limits'
import { appAccountOfCwd } from '../../agent/project-limits'
import type { Session } from '../../agent/session'
import { appNow } from '../../clock'
import { projectStore } from '../../projects/store'
import { dataRoot } from '../../storage/paths'
import { appAttentionCore } from '../core/app'
import { ScopeReads } from '../core/scope-reads'
import { appDuties } from '../duties/app'
import type { PowerEvents } from '../schedule/scheduler'
import { onResume } from '../wake/loop'
import { runClosedListAuto } from './auto'
import { ClosedList, type ActionTarget } from './closed-list'
import { actionJournalFile, actionJournalPath } from './journal'
import { LimitsWaits } from './limits-waits'

interface Running {
  list: ClosedList
  waits: LimitsWaits
  forPair: boolean
  stop(): void
}

let running: Running | null = null

/** The closed list of the running app; null until startClosedList (and while the attention core is not running). */
export function appClosedList(): ClosedList | null {
  return running?.list ?? null
}

/** The Limits waits of the Sessions on the Canvas, for the window (ticket 14); null until startClosedList. */
export function appLimitsWaits(): LimitsWaits | null {
  return running?.waits ?? null
}

const liveSession = <T>(sessionId: string, take: (session: ReturnType<ReturnType<typeof sharedRegistry>['get']>) => T): T | null => {
  try {
    return take(sharedRegistry().get(sessionId))
  } catch {
    return null
  }
}

/**
 * Starts the closed list over the app (the attention core must run: startAttentionCore) and main's automatic pass;
 * `escalate` wakes the model of the Assistant for an item the closed list did not help with; `forPair`: for the
 * Assistant of the other Machine. Answers the stop; null while the core is not running, or another one runs already.
 */
export function startClosedList(options: { escalate?: (itemId: string) => void; power: PowerEvents; forPair?: true }): (() => void) | null {
  const core = appAttentionCore()
  if (core === null) return null
  const forPair = options.forPair === true
  if (running !== null) {
    if (forPair || !running.forPair) return null
    running.stop()
  }
  const projects = projectStore()
  const registry = sharedRegistry()
  const vendorOf = (session: Session): VendorId => registry.vendorOf(session) ?? 'claude'
  // The Limits of the account a Session runs under (worfy-polish ticket 583); of its Project's, by the folder it runs in, when it records none.
  const accountOf = (session: Session): string | null => session.account?.account ?? appAccountOfCwd(session.info().cwd, vendorOf(session))
  const sessionLimits = (sessionId?: string) => appAccountLimits().of(sessionId === undefined ? null : liveSession(sessionId, accountOf))
  // What the next turn of a Session goes by: the windows of its own Vendor, for Claude those its model uses (worfy-polish ticket 610).
  const turnLimits = (sessionId: string): LimitsState => {
    const limits = sessionLimits(sessionId)
    const { vendor, model } = liveSession(sessionId, (session) => ({ vendor: vendorOf(session), model: session.model })) ?? { vendor: 'claude', model: null }
    return listsWindows(vendor) ? limitsOfWindows(limits.windowsOf(vendor) ?? []) : limitsOfModel(limits.snapshot(), model)
  }
  // None for a Session on Codex: its model is of no family of Claude's, and Codex tells of no window of one model.
  const modelsWait = (sessionId: string): ModelWait[] => modelsWaiting(sessionLimits(sessionId).snapshot(), liveSession(sessionId, (session) => session.model), appNow())
  const continuer = sharedOrchestratorContinue()
  const observe = registry.observe.bind(registry)
  // The closed list counts nothing as shown: only what the user saw does (worfy-assistant ticket 14, assistant.shown).
  const reads = new ScopeReads()
  const shown = () => appDuties().look(reads.all(core, [null, ...projects.list().map((project) => project.id)]), { countShown: false }).shown
  const waits = new LimitsWaits({
    observe,
    isOrchestrator: (sessionId) => projects.list().some((project) => continuer.sessionOf(project.id) === sessionId),
    session: (sessionId) => liveSession(sessionId, (session) => session),
    vendor: (sessionId) => liveSession(sessionId, vendorOf) ?? 'claude',
    limits: (sessionId) => sessionLimits(sessionId).snapshot(),
    now: appNow,
  })
  const list = new ClosedList({
    now: appNow,
    shown,
    orchestratorOf: (projectId) => continuer.sessionOf(projectId),
    session: (sessionId) => liveSession<ActionTarget>(sessionId, (session) => session),
    limits: turnLimits,
    modelsWait,
    continuing: (projectId) => continuer.wait(projectId) !== null,
    paused: (projectId) => projects.paused(projectId),
    waits,
    journal: actionJournalFile(actionJournalPath(dataRoot()), appNow),
    ...(options.escalate === undefined ? {} : { escalate: options.escalate }),
  })
  // The proposals to continue a Session and to wake an Orchestrator show the message that would be sent.
  appDuties().useWaits((sessionId) => waits.wait(sessionId), (sessionId) => list.wakeText(sessionId))
  const loop = runClosedListAuto({
    list,
    shown,
    observe,
    now: appNow,
    changes: [
      (listener) => core.subscribe(listener),
      (listener) => appAccountLimits().subscribe(() => listener()),
      (listener) => waits.observeWaits(listener),
      // The lift of a Project's pause: what was refused while it lasted is looked at again at once.
      (listener) => projects.onChange(() => listener()),
      onResume(options.power),
    ],
  })
  const stop = (): void => {
    // Another one took its place already.
    if (running !== own) return
    loop.stop()
    waits.stop()
    appDuties().useWaits(null)
    running = null
  }
  const own: Running = { list, waits, forPair, stop }
  running = own
  return stop
}
