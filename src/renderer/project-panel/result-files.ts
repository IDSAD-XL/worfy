// The files of a Result in a window of a Linked machine (worfy-results ticket 13; ADR-0120, Amendment of 2026-12-06):
// a Card's or a prototype's picture and an Evidence file come from the Machine of the Project over the Link, at
// worfy-image://results.<machine label>/… (resultFileUrl, src/shared/images.ts), and main asks that Machine for them
// with `results.file`. No picture is taken here: a picture is taken on the Machine of the Project, for its own window.
import { machineLabel } from '../../shared/cards/bridge'
import { windowMachine } from '../ipc'

/**
 * The Linked machine this window shows, by its machine label: null — the window is this Machine's; undefined — a Linked
 * machine whose id gives no label, whose files are never asked for.
 */
export function linkedMachineLabel(): string | null | undefined {
  const machine = windowMachine()
  return machine === null ? null : (machineLabel(machine) ?? undefined)
}
