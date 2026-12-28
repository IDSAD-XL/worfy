// The toast of a computer that runs out of memory (worfy-polish ticket 550): which Session uses it and with which
// programs, with "Interrupt" (its turn and its background tasks end) and "Open". main decides when it comes and goes
// (src/main/diagnostics/memory-watch.ts). One toast per warning per window load: closed by hand it stays closed until
// the next warning. It is of this computer, so a window of a Linked machine's Project asks and tells its own main too.
import type { MemoryWarning } from '../../shared/memory'
import { memoryWarningText } from '../../shared/memory'
import { failureReason } from '../../shared/ipc/channels'
import { invoke, readableReason, subscribe } from '../ipc'
import { NOTHING_TO_INTERRUPT } from '../session/interrupt'
import { holdNote } from '../session/notification-target'
import { dismissToast, showToast } from '../toast/toasts'

export const MEMORY_TOAST_KEY = 'memory-pressure'

export interface MemoryToastDeps {
  /** Ends the work of the Session; answers why nothing ended, null when it did. */
  interrupt: (sessionId: string) => Promise<string | null>
  open: (sessionId: string) => void
}

/** What follows main's warnings; installMemoryPressureToast gives it the app's buttons, a test its own. */
export function createMemoryPressureToast({ interrupt, open }: MemoryToastDeps): (warning: MemoryWarning | null) => void {
  let told: string | null = null
  return (warning) => {
    if (warning === null) {
      dismissToast(MEMORY_TOAST_KEY)
      return
    }
    if (warning.id === told) return
    told = warning.id
    const { sessionId } = warning
    showToast({
      kind: 'action',
      key: MEMORY_TOAST_KEY,
      testId: MEMORY_TOAST_KEY,
      text: memoryWarningText(warning),
      actions: [
        {
          label: 'Interrupt',
          run: () =>
            void interrupt(sessionId).then((reason) => {
              if (reason !== null) showToast({ kind: 'error', key: MEMORY_TOAST_KEY, testId: MEMORY_TOAST_KEY, text: reason })
            }),
        },
        { label: 'Open', run: () => open(sessionId) },
      ],
    })
  }
}

async function interruptWork(sessionId: string): Promise<string | null> {
  const result = await invoke('memory.interrupt', { sessionId })
  if (!result.ok) return `Interrupt did not go through: ${readableReason(failureReason('memory.interrupt', result.error))}`
  return result.value.interrupted ? null : NOTHING_TO_INTERRUPT
}

let installed = false

/** Follows main's warnings in this window; once per window load (main.tsx, with the other toasts of the start). */
export function installMemoryPressureToast(): void {
  if (installed) return
  installed = true
  const follow = createMemoryPressureToast({ interrupt: interruptWork, open: (sessionId) => holdNote({ sessionId, projectRoot: null }) })
  let heard = false
  try {
    subscribe('memory.pressureChanged', (warning) => {
      heard = true
      follow(warning)
    })
  } catch (error) {
    console.error('memory toast: cannot follow memory.pressureChanged', error)
  }
  // The warning main had before this window loaded; an event heard since is newer.
  void invoke('memory.pressure').then((result) => {
    if (!heard && result.ok) follow(result.value)
  })
}
