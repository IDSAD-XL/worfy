// Where the Assistant works, in the running app (worfy-assistant-home ticket 01; ADR-0129): the agreement of agreement.ts
// over assistant/home.json in worfy's data folder, `assistant.on` of the app settings and the app's link.
// startAssistantHome() runs before the scheduler of checks and the switch of the Assistant (src/main/index.ts): what a
// crash left between the record and the switch is put right before either reads it. The link starts later than all of them.
import { join } from 'node:path'
import { assistantOn } from '../../../shared/assistant/settings'
import { appLinkService, onAppLinkStart, type LinkService } from '../../link/service'
import { appSettingsStore } from '../../settings/store'
import { readAgain, readJsonFile, writeJsonFile } from '../../storage/json-file'
import { dataRoot } from '../../storage/paths'
import { removeFile } from '../../storage/remove'
import { followHomeLink, HomeAgreement, type HomeAgreementDeps } from './agreement'
import { homeRecordSchema } from './record'

/** The file under worfy's data root. */
export function homeRecordPath(root: string): string {
  return join(root, 'assistant', 'home.json')
}

/** The record in `file`; an unreadable one is set aside by readJsonFile and reads as no pair. */
export function homeRecordFile(file: string): HomeAgreementDeps['store'] {
  return {
    read: () => readAgain(() => readJsonFile(file, homeRecordSchema)) ?? null,
    write: (record) => (record === null ? removeFile(file) : writeJsonFile(file, homeRecordSchema, record)),
  }
}

let shared: HomeAgreement | undefined

/** The agreement of the running app; creating it reads no disk, and it knows of no pair before startAssistantHome. */
export function appAssistantHome(): HomeAgreement {
  shared ??= new HomeAgreement({
    store: homeRecordFile(homeRecordPath(dataRoot())),
    // A change of nothing writes nothing, and throws while the settings cannot be read, where get() answers the defaults.
    works: () => assistantOn(appSettingsStore().set({})),
    setWorks: (on) => void appSettingsStore().set({ assistant: { on } }),
  })
  return shared
}

/** Brings the record and `assistant.on` in step, and follows the settings and the link from then on; answers the function that stops it. */
export function startAssistantHome(): () => void {
  const home = appAssistantHome()
  const settings = appSettingsStore()
  const changed = (): void => home.settingsChanged()
  // Before all that follow the settings: a switch turned on where the Assistant does not work is off again when they look,
  // and one of them that throws keeps no change from the record.
  settings.prependListener('changed', changed)
  home.start()
  let followed: LinkService | undefined
  let unfollow: (() => void) | null = null
  const follow = (): void => {
    const service = appLinkService()
    if (service === undefined || service === followed) return
    unfollow?.()
    followed = service
    unfollow = followHomeLink(home, service)
  }
  const stopStart = onAppLinkStart(follow)
  follow()
  return () => {
    stopStart()
    unfollow?.()
    settings.off('changed', changed)
    home.stop()
  }
}
