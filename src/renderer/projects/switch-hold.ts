// One change of the screen for a change of Project (worfy-polish ticket 506). A Project the window has shown before is
// on screen in the first frame, from what the window kept of it (../kept-copies.ts). For one it opens for the first
// time there is nothing to show yet, so the Project before it stays on screen while the parts of the new one are read
// (ProjectPreparer.tsx), HOLD_MS at most; the switcher and the Projects section show the chosen one at once.
//
// Meanwhile a click or a key would go to a Project the person has left: nothing takes them but the places where a
// Project is picked (`data-project-picker`), so another pick takes the place of this one.
import { create } from 'zustand'
import type { ProjectView } from '../../shared/ipc/projects'
import { isListed, onListed } from '../kept-copies'

/**
 * How long the Project before stays at most. By the measure of the change (test/e2e/project-switch.spec.ts) with a
 * Project of the size of worfy's own repository: its Epics come 0.6–0.7 s after the click, the slowest of its parts.
 */
export const HOLD_MS = 800

/** The Project that is being prepared; it stays here a moment longer than the hold, until its views have what it read. */
const useComing = create<{ project: ProjectView | null }>(() => ({ project: null }))

/** The Project chosen and not on screen yet; null when the one on screen is the chosen one. */
export const useComingProject = (): ProjectView | null => useComing((store) => store.project)

/** The hold that goes on: the Project it is for, how it ends, and who waits for the end. */
let hold: { id: string; change: () => void; timer: ReturnType<typeof setTimeout>; waiters: (() => void)[] } | null = null
/** Whether something on the page reads the parts of the coming Project: without it nothing is held. */
let preparing = false
/** The Projects this window has shown. */
const shown = new Set<string>()
onListed(() => {
  for (const id of shown) if (!isListed(id)) shown.delete(id)
})

const INPUT = ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'keydown', 'beforeinput', 'paste', 'drop'] as const

function refuseInput(event: Event): void {
  if (hold === null) return
  const picks = event.target instanceof Element && event.target.closest('[data-project-picker]') !== null
  // A shortcut goes to the whole window, wherever the focus is.
  if (picks && !(event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey))) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** The parts of the coming Project are read from now on; answers the function that ends it. */
export function startPreparing(): () => void {
  preparing = true
  for (const type of INPUT) window.addEventListener(type, refuseInput, true)
  return () => {
    preparing = false
    for (const type of INPUT) window.removeEventListener(type, refuseInput, true)
    endHold()
  }
}

/** Forgets the hold without the change: another Project was picked, or the one on screen again. */
function dropHold(): (() => void)[] {
  if (hold === null) return []
  clearTimeout(hold.timer)
  const { waiters } = hold
  hold = null
  return waiters
}

/** The parts of the coming Project are there, or time is up: it takes the screen. */
export function endHold(): void {
  const change = hold?.change
  const waiters = dropHold()
  change?.()
  for (const waiter of waiters) waiter()
  // After its views have taken over what was read for it: they share it (../kept-copies.ts).
  setTimeout(() => {
    if (hold === null) useComing.setState({ project: null })
  }, 0)
}

/**
 * Project `next` is the active one now, and `before` is on screen. True: `before` stays, and `change` puts `next` on
 * screen later. False: `next` goes on screen now.
 */
export function holdSwitch(before: string | null, next: ProjectView | undefined, change: () => void): boolean {
  if (next !== undefined && hold?.id === next.id && before !== null && isListed(before)) {
    hold.change = change
    return true
  }
  const waiters = dropHold()
  if (next === undefined || before === null || before === next.id || !isListed(before) || shown.has(next.id) || !preparing) {
    if (next !== undefined) shown.add(next.id)
    useComing.setState({ project: null })
    for (const waiter of waiters) waiter()
    return false
  }
  hold = { id: next.id, change, waiters, timer: setTimeout(endHold, HOLD_MS) }
  shown.add(next.id)
  useComing.setState({ project: next })
  return true
}

/** Resolves once the active Project is the one on screen. */
export function onScreen(): Promise<void> {
  return new Promise((resolve) => {
    if (hold === null) resolve()
    else hold.waiters.push(resolve)
  })
}
