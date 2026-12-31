// Tells every view of the window which Machine it reads from, for the words of a long wait (theme/kit/loading.ts,
// worfy-polish ticket 621): the name of the Linked machine the window shows, none in a window on this Machine.
import type { ReactNode } from 'react'
import { windowMachine } from '../ipc'
import { LoadingFrom } from '../theme/kit/loading'
import { useMachineName } from './useMachines'

export function LoadingFromMachine({ children }: { children: ReactNode }) {
  const machine = windowMachine()
  const name = useMachineName(machine)
  return <LoadingFrom.Provider value={machine === null ? null : (name ?? 'the Linked machine')}>{children}</LoadingFrom.Provider>
}
