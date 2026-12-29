// How two Linked machines come to share one Assistant, move it and part, in the running app (worfy-assistant-home ticket 05):
// move.ts over the app's agreement, link and window, and set.ts over what holds the Assistant's state. startHomeMove() runs
// after the section and before the switch of the Assistant (src/main/index.ts).
import type { AttentionItem } from '../../../shared/assistant/attention'
import { assistantOn } from '../../../shared/assistant/settings'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService } from '../../link/service'
import { appNow } from '../../clock'
import { projectStore } from '../../projects/store'
import { appSettingsStore } from '../../settings/store'
import { dataRoot } from '../../storage/paths'
import { appAttentionCore } from '../core/app'
import { appDuties } from '../duties/app'
import { appProposals } from '../proposals/book'
import { checkScheduler } from '../schedule/app'
import { appJiraSites } from '../sources/jira-sites-app'
import { appAssistantWindow } from '../window/app'
import { accessOfMachine } from './access'
import { assistantHomeMessage } from './agreement'
import { appAssistantHome, useTakeSet } from './app'
import { appSelf } from './forward-app'
import { HomeMove, type MoveLink } from './move'
import { clearChat, dropForeign, keepBefore, setOf, takeSet, type SetParts } from './set'

const parts = (): SetParts => ({
  root: dataRoot(),
  settings: appSettingsStore(),
  duties: appDuties(),
  proposals: appProposals(),
  window: appAssistantWindow(),
  checks: checkScheduler(),
  jira: appJiraSites(),
})

/** Every item of this Machine; throws while those of a Project cannot be read: what waits for one of them would not find it. */
function ownItems(): AttentionItem[] {
  const core = appAttentionCore()
  if (core === null) throw new Error('worfy is still starting here')
  return [null, ...projectStore().list().map((project) => project.id)].flatMap((scope) => core.items(scope))
}

function machines(): MoveLink[] {
  const service = appLinkService()
  if (service === undefined) return []
  const calls = new Map((appRemoteCalls()?.machines() ?? []).map((machine) => [machine.id, machine]))
  return service.linkedMachines().map(({ id, name }) => ({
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
    keepBefore: () => void keepBefore(dataRoot(), appSettingsStore().get(), appNow()),
    set: () => setOf(parts()),
    take: (set, from, to) => takeSet(parts(), set, { from, to, items: ownItems() }),
    clearChat: () => clearChat(dataRoot()),
    dropForeign: () => dropForeign(parts()),
    changed: () => appAssistantWindow().changed(),
  })
  return shared
}

/** Brings the Assistant here when it moves, and clears up after a pair; answers the function that stops it. */
export function startHomeMove(): () => void {
  const move = appHomeMove()
  useTakeSet((record, stands) => move.takeSet(record, stands))
  const stop = appAssistantHome().onChange(() => {
    move.look()
    appAssistantWindow().changed()
  })
  move.look()
  return () => {
    stop()
    useTakeSet(null)
  }
}
