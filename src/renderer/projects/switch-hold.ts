// One change of the screen for a change of Project (worfy-polish ticket 506). A Project the window has shown before is
// on screen in the first frame, from what the window kept of it (../kept-copies.ts). For one it opens for the first
// time there is nothing to show yet, so the Project before it stays on screen while the parts of the new one are read
// (ProjectPreparer.tsx), HOLD_MS at most; the switcher and the Projects section show the chosen one at once.
//
// Meanwhile a click or a key would go to a Project the person has left: nothing takes them but the places where a
// Project is picked (`data-project-picker`), so another pick takes the place of this one. After SIGN_MS those places
// say that the chosen one is opening, and the pointer shows it over the views (`data-opening-project`, ../shell/shell.css).
import { create } from 'zustand'
import type { ProjectView } from '../../shared/ipc/projects'
import { isListed, onListed } from '../kept-copies'
import { HOLD_MS, SIGN_MS } from './hold-limit'

/** The Project that is being prepared; it stays here a moment longer than the hold, until its views have what it read. */
const useComing = create<{ project: ProjectView | null; said: boolean }>(() => ({ project: null, said: false }))

/** The Project chosen and not on screen yet; null when the one on screen is the chosen one. */
export const useComingProject = (): ProjectView | null => useComing((store) => store.project)

/** That Project once the window says that it is opening (SIGN_MS); null before. */
export const useOpeningProject = (): ProjectView | null => useComing((store) => (store.said ? store.project : null))

/** The hold that goes on: the Project it is for, how it ends, its limit and its sign, and who waits for the end. */
let hold: { id: string; change: () => void; timers: ReturnType<typeof setTimeout>[]; waiters: ((shown: boolean) => void)[] } | null = null
/** Whether something on the page reads the parts of the coming Project: without it nothing is held. */
let preparing = false
/** The Projects this window has shown; one that gave way to another pick before it took the screen is not among them. */
const shown = new Set<string>()
onListed(() => {
  for (const id of shown) if (!isListed(id)) shown.delete(id)
})

const INPUT = ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'keydown', 'beforeinput', 'paste', 'drop'] as const
/** What a place where a Project is picked takes of them: the pointer, and the keys that move in it and pick. */
const POINTER: ReadonlySet<string> = new Set(['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu'])
const PICK_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' ', 'Tab'])

const within = (event: Event, selector: string): boolean => event.target instanceof Element && event.target.closest(selector) !== null
const inPicker = (event: Event): boolean => within(event, '[data-project-picker]')

/** Whether a place where a Project is picked has a use of its own for this input. */
function isPick(event: Event): boolean {
  if (!inPicker(event)) return false
  if (!(event instanceof KeyboardEvent)) return POINTER.has(event.type)
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  return PICK_KEYS.has(event.key) || (event.key === 'Escape' && within(event, '[role="menu"]'))
}

function refuseInput(event: Event): void {
  if (hold === null || isPick(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** On `document`, bubble phase: a key the picker took goes no further, to the listeners on `window` of the views (theme/kit/Dialog.tsx does the same). */
function keepInPicker(event: KeyboardEvent): void {
  if (hold !== null && inPicker(event)) event.stopPropagation()
}

/** The parts of the coming Project are read from now on; answers the function that ends it. */
export function startPreparing(): () => void {
  preparing = true
  for (const type of INPUT) window.addEventListener(type, refuseInput, true)
  document.addEventListener('keydown', keepInPicker)
  return () => {
    preparing = false
    for (const type of INPUT) window.removeEventListener(type, refuseInput, true)
    document.removeEventListener('keydown', keepInPicker)
    endHold()
  }
}

/** Whether the Project before is still on screen while the chosen one is read. */
export const isHolding = (): boolean => hold !== null

/** A pick of a Project of this Machine, known from the click on: whether main made it the active one, and the pick after it. */
interface Pick {
  id: string
  accepted: Promise<boolean>
  next: Pick | null
}
let last: Pick | null = null
/** The picks main has not answered yet, in their order. */
const asked: Pick[] = []

/** The person picks Project `id` now; `accepted` is main's answer. */
export function startPick(id: string, accepted: Promise<boolean>): Pick {
  const pick: Pick = { id, accepted, next: null }
  if (last !== null) last.next = pick
  last = pick
  asked.push(pick)
  void accepted.then(() => asked.splice(asked.indexOf(pick), 1))
  return pick
}

/** Whether another Project was picked after `pick`. One main refused does not count: the Project of `pick` stays. */
export async function gaveWay(pick: Pick): Promise<boolean> {
  for (let later = pick.next; later !== null; later = later.next) if (later.id !== pick.id && (await later.accepted)) return true
  return false
}

/** Whether main is asked for another Project than `id` by the last pick it has not answered. */
export function isAskedForAnother(id: string): boolean {
  const pick = asked.at(-1)
  return pick !== undefined && pick.id !== id
}

/** Whether another Project than `id`, the one on screen, is the chosen one: what opens in `id` must choose it again. */
export const isLeaving = (id: string): boolean => isHolding() || isAskedForAnother(id)

/** Says that `project` is opening. */
function say(project: ProjectView): void {
  document.documentElement.dataset.openingProject = project.id
  useComing.setState({ project, said: true })
}

/** Forgets the hold without the change, and tells those who wait for it whether its Project takes the screen now. */
function dropHold(shown: boolean): void {
  if (hold === null) return
  for (const timer of hold.timers) clearTimeout(timer)
  delete document.documentElement.dataset.openingProject
  const { waiters } = hold
  hold = null
  for (const waiter of waiters) waiter(shown)
}

/** The parts of the coming Project are there, or time is up: it takes the screen. */
export function endHold(): void {
  const change = hold?.change
  if (hold !== null) shown.add(hold.id)
  dropHold(true)
  change?.()
  // After its views have taken over what was read for it: they share it (../kept-copies.ts).
  setTimeout(() => {
    if (hold === null) useComing.setState({ project: null, said: false })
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
  // Another pick after the sign: the sign goes on, with the other name.
  const said = hold !== null && useComing.getState().said
  dropHold(hold?.id === next?.id)
  if (next === undefined || before === null || before === next.id || !isListed(before) || shown.has(next.id) || !preparing) {
    if (next !== undefined) shown.add(next.id)
    useComing.setState({ project: null, said: false })
    return false
  }
  hold = { id: next.id, change, waiters: [], timers: [setTimeout(endHold, HOLD_MS)] }
  if (said) say(next)
  else {
    useComing.setState({ project: next, said: false })
    hold.timers.push(setTimeout(() => say(next), SIGN_MS))
  }
  return true
}

/** Resolves once the hold for Project `id` is over: whether it came on screen, false when it gave way to another pick. Null: no such hold. */
export function heldUntilShown(id: string): Promise<boolean> | null {
  const current = hold
  return current?.id === id ? new Promise((resolve) => current.waiters.push(resolve)) : null
}
