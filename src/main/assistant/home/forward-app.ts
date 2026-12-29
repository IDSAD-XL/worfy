// The Assistant's screen of the pair in the running app (worfy-assistant-home ticket 03): HomeForward over the app's link and
// this Machine's own core, and Start in a Project of the other Machine. startAssistantWindow() (../window/app.ts) starts it.
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService, onAppLinkStart } from '../../link/service'
import { assistantHomeChanged, type SentScreen } from '../../../shared/ipc/assistant-home-view'
import { projectStore } from '../../projects/store'
import { appAttentionCore } from '../core/app'
import { ScopeReads } from '../core/scope-reads'
import { appHasNode } from '../window/app'
import { openTargetOf, NOT_THIS_MACHINE, type StartedThere } from '../window/view'
import { appAssistantHome, appMoving } from './app'
import { HomeForward } from './forward'
import { foreignOf } from '../../../shared/assistant/foreign'
import { appLinkTo, appNodeOf, appPartnerItems } from './joined-app'
import { isHomeHere } from './record'
import { nodeThere, startThere } from './start-there'

/** The Vendor of a prepared Session: Claude Code, whose skills the prepared texts name. */
export const PREPARED_VENDOR = 'claude'

/** This Machine, as the link names it; without the link there is no pair to name it to. */
export function appSelf(): { id: string; name: string; build: string } {
  return appLinkService()?.localMachine() ?? { id: '', name: 'This machine', build: '' }
}

let shared: HomeForward | undefined

/** A Project whose items cannot be read now costs only its own. */
const reads = new ScopeReads()

export function appHomeForward(): HomeForward {
  shared ??= new HomeForward({
    pair: () => {
      const record = appAssistantHome().record()
      return record === null ? null : { partner: record.partner, here: isHomeHere(record), moving: appMoving() }
    },
    self: appSelf,
    link: appLinkTo,
    call: callOn,
    items: () => {
      const core = appAttentionCore()
      return core === null ? [] : reads.all(core, [null, ...projectStore().list().map((project) => project.id)])
    },
    openOf: (item) => openTargetOf(item, appNodeOf),
    hasNode: (projectId, nodeId) => appHasNode(projectId, nodeId),
    knownAt: () => appPartnerItems().readAt(),
    notRead: () => appPartnerItems().notRead(),
  })
  return shared
}

/** Start in a Project of the other Machine of the pair, by its name here. */
export function appStartThere(projectId: string, text: string): Promise<StartedThere> {
  const there = foreignOf(projectId)
  if (there === null) return Promise.reject(new Error(`${NOT_THIS_MACHINE}: ${projectId} is not one`))
  return startThere({ link: () => appLinkTo(there.machine), call: (channel, input) => callOn(there.machine, channel, input), vendor: PREPARED_VENDOR }, there.id, text)
}

/** Whether a Node of the other Machine of the pair, by the name of its Project here, is still on its Canvas; rejects when that Machine does not say. */
export function appNodeThere(projectId: string, nodeId: string): Promise<boolean> {
  const there = foreignOf(projectId)
  if (there === null) return Promise.reject(new Error(`${NOT_THIS_MACHINE}: ${projectId} is not one`))
  return nodeThere({ link: () => appLinkTo(there.machine), call: (channel, input) => callOn(there.machine, channel, input) }, there.id, nodeId)
}

/** Keeps the screen up to date over the app's link and with the pair; answers the function that stops it. */
export function startHomeForward(): () => void {
  const forward = appHomeForward()
  const look = (): void => forward.look()
  const event = ({ machine, channel, payload }: { machine: string; channel: string; payload: unknown }): void => {
    if (channel === assistantHomeChanged.name) forward.changedThere(machine, payload as SentScreen)
  }
  let unfollow: (() => void) | null = null
  const follow = (): void => {
    unfollow?.()
    unfollow = null
    const calls = appRemoteCalls()
    if (calls !== undefined) {
      calls.on('changed', look)
      calls.on('event', event)
      unfollow = () => {
        calls.off('changed', look)
        calls.off('event', event)
      }
    }
    look()
  }
  const stops = [onAppLinkStart(follow), appAssistantHome().onChange(look)]
  follow()
  return () => {
    for (const stop of stops) stop()
    unfollow?.()
    forward.stop()
  }
}
