// The toast of a computer that runs out of memory (worfy-polish ticket 550): which Session uses it and with which
// programs, with "Interrupt" (its turn and its background tasks end) and "Open". main decides when it comes and goes
// (src/main/diagnostics/memory-watch.ts). One toast per warning per window load: closed by hand it stays closed until the
// next warning. A press of a button does not close it: only an Interrupt that goes on does.
//
// Interrupt asks before it ends background tasks, as every Interrupt of worfy does (session/useInterruptQuestion.tsx). The
// warning is of this computer and the question asks the window's Machine, so a window of a Linked machine's Project has
// Open alone: it loads this computer's Project, where the toast comes with both.
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import type { MemoryWarning } from '../../shared/memory'
import { memoryWarningText } from '../../shared/memory'
import { failureReason } from '../../shared/ipc/channels'
import { invoke, readableReason, subscribe, windowMachine } from '../ipc'
import { NOTHING_TO_INTERRUPT } from '../session/interrupt'
import { holdNote } from '../session/notification-target'
import { useInterruptQuestion } from '../session/useInterruptQuestion'
import { dismissToast, showToast, type ToastAction } from '../toast/toasts'

export const MEMORY_TOAST_KEY = 'memory-pressure'
/** Why an Interrupt of that toast ended nothing: beside the toast, which stands again. */
export const MEMORY_REFUSED_KEY = 'memory-pressure-refused'

/** The warning that stands in main; null: none, or main did not say yet. */
function useMemoryWarning(): MemoryWarning | null {
  const [warning, setWarning] = useState<MemoryWarning | null>(null)
  useEffect(() => {
    // The answer is of before this window loaded; an event heard since is newer.
    let heard = false
    const take = (next: MemoryWarning | null): void => {
      heard = true
      setWarning(next)
    }
    let forget = (): void => undefined
    try {
      forget = subscribe('memory.pressureChanged', take)
    } catch (error) {
      console.error('memory toast: cannot follow memory.pressureChanged', error)
    }
    void invoke('memory.pressure').then((result) => {
      if (!heard && result.ok) take(result.value)
    })
    return () => {
      heard = true
      forget()
    }
  }, [])
  return warning
}

/** Ends the work of the Session; answers why nothing ended, null when it did. */
async function interruptWork(sessionId: string, endTasks: number): Promise<string | null> {
  const result = await invoke('memory.interrupt', { sessionId, endTasks })
  if (!result.ok) return `Interrupt did not go through: ${readableReason(failureReason('memory.interrupt', result.error))}`
  return result.value.interrupted ? null : NOTHING_TO_INTERRUPT
}

/** Follows main's warnings in this window: their toast, and the question before its Interrupt. Mounted once (main.tsx). */
export function MemoryPressure(): ReactNode {
  const warning = useMemoryWarning()
  const { ask, question } = useInterruptQuestion(warning?.sessionId ?? null, warning !== null)
  const askFirst = useEffectEvent((act: (sessionId: string, endTasks: number) => void) => ask('Interrupt', act))

  useEffect(() => {
    if (warning === null) return
    let stands = true
    // A press closes the toast once its handler has run (pressToastAction): it stands again right after.
    const again = (): void => queueMicrotask(() => void (stands && show()))
    const interrupt = async (sessionId: string, endTasks: number): Promise<void> => {
      dismissToast(MEMORY_TOAST_KEY)
      const reason = await interruptWork(sessionId, endTasks)
      if (reason === null) return
      showToast({ kind: 'error', key: MEMORY_REFUSED_KEY, testId: MEMORY_REFUSED_KEY, text: reason })
      if (stands) show()
    }
    const open: ToastAction = {
      label: 'Open',
      run: () => {
        holdNote({ sessionId: warning.sessionId, projectRoot: null })
        again()
      },
    }
    const stop: ToastAction = {
      label: 'Interrupt',
      run: () => {
        askFirst((sessionId, endTasks) => void interrupt(sessionId, endTasks))
        again()
      },
    }
    const show = (): void =>
      void showToast({ kind: 'action', key: MEMORY_TOAST_KEY, testId: MEMORY_TOAST_KEY, text: memoryWarningText(warning), actions: windowMachine() === null ? [stop, open] : [open] })
    show()
    return () => {
      stands = false
      dismissToast(MEMORY_TOAST_KEY)
    }
  }, [warning])

  return question
}
