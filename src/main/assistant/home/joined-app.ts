// The items of both Machines of the pair in the running app (worfy-assistant-home ticket 02): the snapshot of partner-items.ts
// over the app's link and assistant/partner-items.json, and the joined core and the joined list of Projects over the app's
// attention core and Projects. startAssistantWindow() (../window/app.ts) starts the reads.
import { join } from 'node:path'
import { sharedNodeSessions } from '../../agent/app-node-sessions'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService, onAppLinkStart } from '../../link/service'
import { projectStore } from '../../projects/store'
import { readAgain, readJsonFile, writeJsonFile } from '../../storage/json-file'
import { dataRoot } from '../../storage/paths'
import { removeFile } from '../../storage/remove'
import { appAttentionCore } from '../core/app'
import { ScopeReads } from '../core/scope-reads'
import type { WindowCore } from '../window/view'
import { shownAccess } from './access'
import { appAssistantHome } from './app'
import { joinedCore, joinedProjects, type JoinedProject } from './joined-core'
import type { HomeLinkState } from './forward'
import { followPartnerItems, partnerFileSchema, PartnerItems, type PartnerItemsDeps } from './partner-items'
import { isHomeHere } from './record'

/** The file under worfy's data root. */
export function partnerItemsPath(root: string): string {
  return join(root, 'assistant', 'partner-items.json')
}

/** The snapshot in `file`; an unreadable one is set aside by readJsonFile and reads as none. */
export function partnerItemsFile(file: string): PartnerItemsDeps['store'] {
  return {
    read: () => readAgain(() => readJsonFile(file, partnerFileSchema)) ?? null,
    write: (snapshot) => (snapshot === null ? removeFile(file) : writeJsonFile(file, partnerFileSchema, snapshot)),
  }
}

/** What the link knows of Machine `id`. */
export function appLinkTo(id: string): HomeLinkState {
  const machine = appRemoteCalls()?.machines().find((each) => each.id === id)
  return {
    name: appLinkService()?.linkedMachines().find((each) => each.id === id)?.name ?? 'The other machine',
    online: machine?.online ?? false,
    access: shownAccess(machine),
    epoch: machine?.epoch ?? 0,
    build: machine?.build,
  }
}

/** The Node of a live Session of a Project of this Machine; null when it has none on the Canvas. */
export const appNodeOf = (projectId: string, sessionId: string): string | null =>
  sharedNodeSessions().list(projectId).find((view) => view.sessionId === sessionId || view.sdkSessionId === sessionId)?.nodeId ?? null

let shared: PartnerItems | undefined

/** The items of the other Machine of the pair in the running app; creating it reads no disk. */
export function appPartnerItems(): PartnerItems {
  shared ??= new PartnerItems({
    partner: () => {
      const home = appAssistantHome()
      if (home.unread()) return undefined
      const record = home.record()
      return record !== null && isHomeHere(record) ? record.partner : null
    },
    link: (id) => {
      const { name, online, access, epoch } = appLinkTo(id)
      return { name, online, refuses: access === 'off', epoch }
    },
    call: callOn,
    store: partnerItemsFile(partnerItemsPath(dataRoot())),
  })
  return shared
}

/** The app's attention core with the items of the other Machine of the pair; null while the core does not run. */
export function appJoinedCore(): Required<WindowCore> | null {
  const own = appAttentionCore()
  return own === null ? null : joinedCore(own, appPartnerItems())
}

/** The Projects of this Machine and of the other one of the pair. */
export function appJoinedProjects(): JoinedProject[] {
  const partner = appAssistantHome().record()?.partner
  return joinedProjects(projectStore().list(), appPartnerItems(), partner !== undefined && appLinkTo(partner).access === 'all')
}

const reads = new ScopeReads()

/** Every item of both Machines, but for those of a Project whose file cannot be read now. */
export function appJoinedItems(core: Pick<WindowCore, 'items'>): ReturnType<WindowCore['items']>[number][] {
  return reads.all(core, [null, ...appJoinedProjects().map((project) => project.id)])
}

/** The scopes the last appJoinedItems() left out, for their file could not be read, and those the other Machine could not read. */
export const appJoinedLeftOut = (): (string | null)[] => [...reads.leftOut(), ...appPartnerItems().notRead()]

/** Whether it left out any of this Machine. The other one is read again by PartnerItems.look(), once a minute. */
export const appJoinedUnread = (): boolean => reads.leftOut().length > 0

/** Whether an item may be old, or missing from appJoinedItems() though it is there. */
export function appJoinedAway(core: Pick<Required<WindowCore>, 'away'>, id: string): boolean {
  return core.away(id) || reads.missed(id)
}

/** Whether the Assistant of the pair works on the other Machine, or it is not known yet whether it does. */
export function assistantWorksElsewhere(): boolean {
  const home = appAssistantHome()
  const record = home.record()
  return record === null ? home.unread() : !isHomeHere(record)
}

/** Keeps the items of the other Machine up to date over the app's link and with the pair; answers the function that stops it. */
export function startPartnerItems(): () => void {
  const items = appPartnerItems()
  let unfollow: (() => void) | null = null
  const follow = (): void => {
    unfollow?.()
    const calls = appRemoteCalls()
    unfollow = calls === undefined ? null : followPartnerItems(items, calls)
  }
  const stops = [onAppLinkStart(follow), appAssistantHome().onChange(() => items.look())]
  follow()
  items.look()
  return () => {
    for (const stop of stops) stop()
    unfollow?.()
    items.stop()
  }
}
