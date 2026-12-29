// The Assistant in the Projects of the other Machine of its pair, in the running app (worfy-assistant-home ticket 04):
// serve.ts over the app's agreement, link, duties and settings, the closed list of actions and assistant/served.json.
// startPairServing() runs after the attention core and before the switch of the Assistant (src/main/index.ts).
import { join } from 'node:path'
import type { ActionResult, ClosedAction } from '../../../shared/assistant/actions'
import { assistantOn } from '../../../shared/assistant/settings'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService, onAppLinkStart } from '../../link/service'
import { projectStore } from '../../projects/store'
import { appSettingsStore } from '../../settings/store'
import { readAgain, readJsonFile, writeJsonFile } from '../../storage/json-file'
import { dataRoot } from '../../storage/paths'
import { removeFile } from '../../storage/remove'
import { startClosedList } from '../actions/app'
import { appDuties } from '../duties/app'
import type { PowerEvents } from '../schedule/scheduler'
import { accessOfMachine, type PartnerAccess } from './access'
import { appAssistantHome } from './app'
import { isHomeHere } from './record'
import { actThere, PairServing, PartnerServe, scheduleInForce, servedFileSchema, type PairServingDeps, type PartnerCallDeps } from './serve'

/** The file under worfy's data root. */
export function servedPath(root: string): string {
  return join(root, 'assistant', 'served.json')
}

/** What `file` holds; an unreadable one is set aside by readJsonFile and reads as none. */
export function servedFile(file: string): PairServingDeps['store'] {
  return {
    read: () => readAgain(() => readJsonFile(file, servedFileSchema)) ?? null,
    write: (served) => (served === null ? removeFile(file) : writeJsonFile(file, servedFileSchema, served)),
  }
}

const partnerCalls: PartnerCallDeps = {
  record: () => appAssistantHome().record(),
  link: (id) => {
    const machine = appRemoteCalls()?.machines().find((each) => each.id === id)
    return { name: appLinkService()?.linkedMachines().find((each) => each.id === id)?.name ?? 'The other machine', access: accessOfMachine(machine), epoch: machine?.epoch ?? 0 }
  },
  call: callOn,
}

let power: PowerEvents | null = null
let shared: PairServing | undefined

/** The closed list of this Machine for the Assistant of the other one; it starts nothing before startPairServing(). */
export function appPairServing(): PairServing {
  shared ??= new PairServing({
    home: appAssistantHome(),
    works: () => assistantOn(appSettingsStore().get()),
    store: servedFile(servedPath(dataRoot())),
    start: () => (power === null ? null : startClosedList({ power, forPair: true })),
  })
  return shared
}

/** The Projects of this Machine that no Linked machine sees (the Demo project). */
export const appLocalProjects = (): ReadonlySet<string> => new Set(projectStore().list().flatMap((project) => (project.localOnly === true ? [project.id] : [])))

/** The other Machine of the pair, while the Assistant works here, and what the Assistant may do there now; null: none. */
export function appPartner(): { id: string; name: string; access: PartnerAccess } | null {
  const record = appAssistantHome().record()
  if (record === null || !isHomeHere(record)) return null
  const { name, access } = partnerCalls.link(record.partner)
  return { id: record.partner, name, access }
}

/** Has the other Machine of the pair do an action of its closed list (actThere). */
export function appActThere(action: ClosedAction, itemId: string): Promise<ActionResult> {
  return actThere(partnerCalls, action, itemId)
}

/** Serves the other Machine of the pair, whichever of the two is the home; `events`: Electron's powerMonitor. Answers the function that stops it. */
export function startPairServing(events: PowerEvents): () => void {
  power = events
  const serving = appPairServing()
  const settings = appSettingsStore()
  const duties = appDuties()
  const serve = new PartnerServe({
    ...partnerCalls,
    agreed: () => appAssistantHome().agreed(),
    settings: () => ({ duties: duties.shared(), assistantSchedule: scheduleInForce(settings.get()) }),
    localProjects: appLocalProjects,
  })
  const lookThere = (): void => serve.look()
  const look = (): void => {
    serving.look()
    serve.look()
  }
  let unfollow: (() => void) | null = null
  const follow = (): void => {
    unfollow?.()
    const calls = appRemoteCalls()
    calls?.on('changed', lookThere)
    unfollow = () => calls?.off('changed', lookThere)
    lookThere()
  }
  settings.on('changed', look)
  // The scope of a duty is read against the list of Projects.
  const stops = [appAssistantHome().onChange(look), duties.onSaved(lookThere), projectStore().onChange(lookThere), onAppLinkStart(follow)]
  serving.look()
  follow()
  return () => {
    for (const stop of stops) stop()
    settings.off('changed', look)
    unfollow?.()
    serve.stop()
    serving.stop()
    power = null
  }
}
