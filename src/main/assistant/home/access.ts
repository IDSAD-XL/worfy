// What the Assistant may do on the other Machine of its pair, by what the link knows of it (worfy-assistant-home tickets 03
// and 04; ADR-0129): the one place that reads LinkedMachineInfo for it.
import type { AccessLevel } from '../../../shared/ipc/link'
import type { LinkedMachineInfo } from '../../../shared/ipc/linked'

/** `unknown`: it is connected and has not said yet how it shares its Projects. */
export type PartnerAccess = 'full' | 'read-only' | 'off' | 'offline' | 'unknown'

export function accessOfMachine(machine: Pick<LinkedMachineInfo, 'online' | 'sharing' | 'readOnly'> | undefined): PartnerAccess {
  if (machine === undefined || !machine.online) return 'offline'
  if (machine.sharing === 'no') return 'off'
  if (machine.readOnly) return 'read-only'
  return machine.sharing === 'yes' ? 'full' : 'unknown'
}

/**
 * The access the section shows, and holds its buttons by: as the Machine last said, offline too. One that has not said it
 * yet counts as open, for it may never say it, and a call then tells; what goes there by itself waits for `full`.
 */
export function shownAccess(machine: Pick<LinkedMachineInfo, 'sharing' | 'readOnly'> | undefined): AccessLevel {
  const said = accessOfMachine(machine === undefined ? undefined : { ...machine, online: true })
  return said === 'off' ? 'off' : said === 'read-only' ? 'read' : 'all'
}
