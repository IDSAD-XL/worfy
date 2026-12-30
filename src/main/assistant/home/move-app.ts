// How two Linked machines come to share one Assistant, move it and part, in the running app (worfy-assistant-home ticket 05):
// move.ts over the app's agreement, link and window, and set.ts over what holds the Assistant's state. startHomeMove() runs
// after the section and before the switch of the Assistant (src/main/index.ts).
import type { AttentionItem } from '../../../shared/assistant/attention'
import { assistantOn } from '../../../shared/assistant/settings'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService } from '../../link/service'
import { appNow } from '../../clock'
import { projectStore } from '../../projects/store'
import { scheduleStore } from '../../schedules/store'
import { appSettingsStore } from '../../settings/store'
import { dataRoot } from '../../storage/paths'
import { appAttentionCore } from '../core/app'
import type { AttentionCore } from '../core/attention-core'
import { ScopeReads } from '../core/scope-reads'
import { appDuties } from '../duties/app'
import { appProposals } from '../proposals/book'
import { checkScheduler } from '../schedule/app'
import { appJiraSites } from '../sources/jira-sites-app'
import { appAssistantWindow } from '../window/app'
import { accessOfMachine } from './access'
import { assistantHomeMessage } from './agreement'
import { appAssistantHome, useMover } from './app'
import { appSelf } from './forward-app'
import { HomeMove, MoveProblem, type MoveLink } from './move'
import { cardsLeft, clearChat, dropForeign, keepBefore, leftOf, setOf, takeSet, type SetParts } from './set'

/** The attention core, which starts after this module. */
function core(): AttentionCore {
  const started = appAttentionCore()
  if (started === null) throw new MoveProblem(`worfy is still starting on ${appSelf().name}`)
  return started
}

const parts = (): SetParts => ({
  root: dataRoot(),
  settings: appSettingsStore(),
  duties: appDuties(),
  proposals: appProposals(),
  window: appAssistantWindow(),
  messages: core(),
  checks: checkScheduler(),
  jira: appJiraSites(),
  projects: () => projectStore().list(),
  projectOfSchedule: (id) => scheduleStore().list().find((schedule) => schedule.id === id)?.projectId ?? null,
})

const reads = new ScopeReads()

/** Every item of this Machine that can be read. A Snooze of one that cannot is not found again; the move goes on. */
const ownItems = (): AttentionItem[] => reads.all(core(), [null, ...projectStore().list().map((project) => project.id)])

/** The computers an Assistant can be shared with: it does not work on a phone (worfy-mobile ticket 02). */
function machines(): MoveLink[] {
  const service = appLinkService()
  if (service === undefined) return []
  const calls = new Map((appRemoteCalls()?.machines() ?? []).map((machine) => [machine.id, machine]))
  return service.linkedComputers().map(({ id, name }) => ({
    id,
    name,
    access: accessOfMachine(calls.get(id)),
    accepts: service.accepts(id, assistantHomeMessage),
    mayRead: service.settings.levelOf(id) !== 'off',
  }))
}

let shared: HomeMove | undefined

/** The move of the running app. */
export function appHomeMove(): HomeMove {
  shared ??= new HomeMove({
    self: appSelf,
    kind: process.platform === 'win32' ? 'PC' : 'Mac',
    machines,
    agreement: appAssistantHome(),
    works: () => assistantOn(appSettingsStore().get()),
    call: callOn,
    keepBefore: () => void keepBefore(parts(), appNow()),
    set: () => setOf(parts()),
    take: (set, from, to, left) => takeSet(parts(), set, { from, to, items: ownItems(), left }),
    left: (joins) => leftOf(parts(), joins),
    cardsLeft: () => cardsLeft(parts()),
    clearChat: () => clearChat(dataRoot()),
    // Looked at again whenever the pair or its connection changes: not at a start, before the core.
    dropMessages: () => appAttentionCore()?.dropMessages(),
    dropForeign: () => dropForeign(parts()),
    changed: () => appAssistantWindow().changed(),
  })
  return shared
}

/** Brings the Assistant here when it moves, and clears up after a pair; answers the function that stops it. */
export function startHomeMove(): () => void {
  const move = appHomeMove()
  useMover(move)
  const stop = appAssistantHome().onChange(() => {
    move.look()
    appAssistantWindow().changed()
  })
  move.look()
  return () => {
    stop()
    useMover(null)
  }
}
