import { windowMachine } from '../../ipc'
import { useMachineName } from '../../machines/useMachines'

// How the texts of the Modes menu name the Machine of the Project (worfy-polish ticket 283). A window that
// shows a Linked machine gets its reasons from that Machine's worfy, which calls itself "this Machine"; to the
// person at the window "this Machine" is the one in front of them.

/** The name of the Linked machine this window shows; null in a window on this Machine. */
export function useProjectMachine(): string | null {
  const machine = windowMachine()
  const name = useMachineName(machine)
  return machine === null ? null : (name ?? 'the Machine of the Project')
}

/** `reason` as the worfy of the Project wrote it, naming its Machine `machine` as this window does; null — this Machine. */
export function reasonFrom(reason: string, machine: string | null): string {
  if (machine === null) return reason
  // A function, not a string: a name may hold a `$&`.
  return reason.replace(/\bthis (Machine|Harness)\b/gu, (_, what) => (what === 'Machine' ? machine : `the Harness of ${machine}`))
}
