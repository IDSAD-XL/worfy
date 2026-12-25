import { invoke, invokeOn, subscribe, subscribeOn, windowMachine, type IpcClient } from '../../ipc'
import { useMachineName } from '../../machines/useMachines'
import { useReadOnly } from '../../projects/useProjects'

// How the texts of the Modes menu name the Machine of the Project (worfy-polish ticket 283). A window that
// shows a Linked machine gets its reasons from that Machine's worfy, which calls itself "this Machine"; to the
// person at the window "this Machine" is the one in front of them.

/** Where the Modes of a Project are read and written. */
export interface ModesPlace {
  /** The channels of its Machine; the same object from render to render. */
  ipc: IpcClient
  /** Why nothing can be changed there (useReadOnly); null when it can. */
  readOnly: string | null
  /** The name of the Linked machine; null — this Machine. */
  machine: string | null
}

const windowClient: IpcClient = { invoke, subscribe }
const thisMachineClient: IpcClient = {
  invoke: (channel, ...args) => invokeOn(null, channel, ...args),
  subscribe: (channel, handler) => subscribeOn(null, channel, handler),
}

/**
 * The place of a Project the window shows: its own Machine. `onThisMachine`: the Project is one of this Machine,
 * whichever Machine the window shows (an agent's ask in the Start Autopilot window, worfy-polish ticket 425).
 */
export function useModesPlace(onThisMachine: boolean): ModesPlace {
  const machine = onThisMachine ? null : windowMachine()
  const name = useMachineName(machine)
  const readOnly = useReadOnly(machine)
  return { ipc: onThisMachine ? thisMachineClient : windowClient, readOnly, machine: machine === null ? null : (name ?? 'the Machine of the Project') }
}

/** `reason` as the worfy of the Project wrote it, naming its Machine `machine` as this window does; null — this Machine. */
export function reasonFrom(reason: string, machine: string | null): string {
  if (machine === null) return reason
  // A function, not a string: a name may hold a `$&`.
  return reason.replace(/\bthis (Machine|Harness)\b/gu, (_, what) => (what === 'Machine' ? machine : `the Harness of ${machine}`))
}
