/**
 * The keyboard focus of a control that goes away with what it did (worfy-polish ticket 530): Dismiss takes its item off
 * the list, Close its card, Pass its decision, and a button may turn inactive under the press. Chromium drops the focus
 * to the page then, where a screen reader reads nothing. The component that draws the place says where the focus goes.
 *
 * It is never taken from the person: not when it stands somewhere else by then, not when they pressed anything after it
 * was lost, and not when the last press was the mouse's — a click leaves the focus nowhere, as before, so the keys of
 * the Canvas and of the lists go on working.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'

export interface KeptFocus {
  /** The selector of the place whose controls are watched. */
  in: string
  /** The selector of the rows of its list, if it has one: the row that took the place of the one gone comes first. */
  rows?: string
  /** Where else the focus goes; `lost` is the control gone. Null leaves it nowhere: something else will take it. */
  or: (lost: HTMLElement) => HTMLElement | null | undefined
}

interface Held {
  control: HTMLElement
  /** The place of its row among `rows`, as it last stood; -1 outside them. */
  row: number
}

const nameOf = (control: HTMLElement): string => control.getAttribute('aria-label') ?? control.textContent.trim()
const canHold = (control: HTMLElement): boolean => control.isConnected && !control.matches(':disabled')

function rowOf(control: HTMLElement, rows: string | undefined): number {
  const row = rows === undefined ? null : control.closest(rows)
  return row === null ? -1 : [...document.querySelectorAll(rows!)].indexOf(row)
}

/** The control of the same name in the row that stands where the row gone stood, or in the last one; else its first. */
function inNextRow({ control, row }: Held, rows: string | undefined): HTMLElement | undefined {
  if (rows === undefined || row < 0) return undefined
  const all = [...document.querySelectorAll(rows)]
  const controls = [...((all[row] ?? all.at(-1))?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
  return controls.find((each) => nameOf(each) === nameOf(control)) ?? controls[0]
}

/** Call it in the component that draws `in`, above whatever goes away: it looks after each of that component's renders. */
export function useKeptFocus({ in: place, rows, or }: KeptFocus): void {
  const held = useRef<Held | null>(null)
  const byMouse = useRef(false)

  const onFocusIn = useEffectEvent(({ target }: FocusEvent) => {
    held.current = target instanceof HTMLElement && target.closest(place) !== null ? { control: target, row: rowOf(target, rows) } : null
  })
  useEffect(() => {
    const onPress = (event: Event): void => {
      byMouse.current = event.type === 'pointerdown'
      // Lost with nobody to take it, and the person went on: it is not brought back later.
      if (held.current !== null && !canHold(held.current.control)) held.current = null
    }
    const onFocusOut = (): void => {
      // Chromium tells of a control taken out before it is out: only after the render is it known whether the person left it.
      queueMicrotask(() => {
        const was = held.current?.control
        if (was !== undefined && canHold(was) && document.activeElement !== was) held.current = null
      })
    }
    // In the capture phase: nobody inside the page can keep them from here.
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('keydown', onPress, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('keydown', onPress, true)
    }
  }, [])

  useLayoutEffect(() => {
    const was = held.current
    if (was === null) return
    if (canHold(was.control)) {
      was.row = rowOf(was.control, rows)
      return
    }
    // Still held, so nothing else has taken the focus since: `onFocusIn` would have heard of it.
    held.current = null
    if (!byMouse.current) (inNextRow(was, rows) ?? or(was.control))?.focus()
  })
}
