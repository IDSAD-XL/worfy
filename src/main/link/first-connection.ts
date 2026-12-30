// The first connection of the start of the app (worfy-polish ticket 287): the Autopilot Runs a restart cut off go on
// right after the first window, before the link has started, and would ask the Linked machines for their runs
// (autopilot-runs.ts) while none is connected. linkedMachinesMet() is what they wait for (Autopilot.followLink).
import { join } from 'node:path'
import { isPhone } from '../../shared/ipc/link'
import { dataRoot } from '../storage/paths'
import { appLinkProblem, appLinkService, onAppLinkStart } from './service'
import { LinkedMachineStore } from './store'

/** The part of the link service (service.ts, LinkService) the wait uses. */
export interface MeetingService {
  linkedComputers(): readonly { connected: boolean }[]
  on(event: 'connected' | 'unlinked', listener: () => void): unknown
  off(event: 'connected' | 'unlinked', listener: () => void): unknown
}

/** The app's link; tests pass their own. */
export interface MeetingLink {
  /** undefined before the link has started, or when it failed to. */
  service(): MeetingService | undefined
  /** Whether the start of the link failed: nobody will connect. */
  failed(): boolean
  /** Calls `listener` when the link has started or failed to; answers the unsubscribe. */
  onStart(listener: () => void): () => void
  /** Whether any computer is linked, by the file, which is there before the link has started. */
  anyLinked(): boolean
}

const appMeetingLink: MeetingLink = {
  service: appLinkService,
  failed: () => appLinkProblem() !== undefined,
  onStart: onAppLinkStart,
  anyLinked: () => new LinkedMachineStore(join(dataRoot(), 'link')).list().some(({ platform }) => !isPhone(platform)),
}

/**
 * Settles once every Linked machine is connected, after `limitMs` at most: one that is off or away holds nobody longer.
 * At once with no Linked machine, and when the link could not start. A phone counts for nothing here: it has no runs, and
 * is away more often than not (worfy-mobile ticket 02).
 */
export async function linkedMachinesMet(limitMs: number, link: MeetingLink = appMeetingLink): Promise<void> {
  if (!link.anyLinked()) return
  await new Promise<void>((resolve) => {
    let followed: MeetingService | undefined
    const done = (): void => {
      clearTimeout(timer)
      unsubscribe()
      followed?.off('connected', look)
      followed?.off('unlinked', look)
      resolve()
    }
    const look = (): void => {
      const service = link.service()
      if (service === undefined) {
        if (link.failed()) done()
        return
      }
      if (followed === undefined) {
        followed = service
        service.on('connected', look)
        service.on('unlinked', look)
      }
      if (service.linkedComputers().every((machine) => machine.connected)) done()
    }
    const timer = setTimeout(done, limitMs)
    const unsubscribe = link.onStart(look)
    look()
  })
}
