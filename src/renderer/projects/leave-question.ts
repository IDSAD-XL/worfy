// Before this window's Project goes off the screen (worfy-polish ticket 536): another Project opened from any place
// (openProject of useProjects.ts), the window moved to another Machine, the Project removed. Its Canvas goes, and the
// pages of its Browsers close with it, so main asks them first, as it does before a Browser sleeps or moves to another
// window (src/main/browser/live.ts, `leaving`). When one may lose something, LeaveQuestion.tsx asks the person.
//
// Without a Live Browser in the Project there is nothing to ask: the answer is null at once, and the change of the
// Project goes on in the same task. A page that hangs holds the change for LEAVE_ASK_MS of main and no longer; the
// question then says that it gave no answer.
//
// One question at a time: a newer pick of a Project, or another way out, takes the place of the one before, which then
// does not go on.
import { create } from 'zustand'
import type { LeavingBrowser } from '../../shared/ipc/browser'
import { hasLiveBrowser } from '../browser/lives'
import { invokeOn, windowMachine } from '../ipc'
import { isLeaving } from './switch-hold'

/** What closes the pages, in the words of the question. */
export type LeaveWay = 'open' | 'remove'

export interface LeaveQuestionView {
  way: LeaveWay
  browsers: readonly LeavingBrowser[]
  answer: (leave: boolean) => void
}

const useLeaveQuestion = create<{ question: LeaveQuestionView | null }>(() => ({ question: null }))
export const useLeaveQuestionView = (): LeaveQuestionView | null => useLeaveQuestion((store) => store.question)

/** Whether a window on the page shows the question: without it nothing is asked, as before. */
let shown = false
/** The way out asked about last; a later one makes the answer of an earlier one late. */
let turn = 0

/** The question is drawn on this page from now on; answers the function that ends it, with a stay. */
export function startAsking(): () => void {
  shown = true
  return () => {
    shown = false
    stay()
  }
}

/** Ends what is being asked now: its way out is not taken. */
export function stay(): void {
  turn += 1
  useLeaveQuestion.getState().question?.answer(false)
}

async function ask(way: LeaveWay, input: { projectId: string | null; to: string | null; here: boolean }): Promise<boolean> {
  const mine = turn
  const result = await invokeOn(null, 'browser.leaving', input)
  if (mine !== turn) return false
  // Main could not ask at all: the Project is not locked in for that.
  if (!result.ok) console.error('browser.leaving failed:', result.error)
  if (!result.ok || result.value.browsers.length === 0 || !shown) return true
  const { browsers } = result.value
  return new Promise((resolve) => {
    const answer = (leave: boolean) => {
      if (useLeaveQuestion.getState().question === question) useLeaveQuestion.setState({ question: null })
      resolve(leave)
    }
    const question: LeaveQuestionView = { way, browsers, answer }
    useLeaveQuestion.setState({ question })
  })
}

/**
 * Whether Project `to` of this Machine may open in place of `from`, the one on screen; `to` is null for the demo, which has
 * no id before it is made. The answer null: it may, and nobody is asked.
 */
export function mayOpen(from: string | null, to: string | null): Promise<boolean> | null {
  stay()
  // A window on a Linked machine draws no page of this Machine, but the change closes those of the windows that do.
  if (windowMachine() !== null) return ask('open', { projectId: null, to, here: false })
  // Leaving already: its pages were asked about when that began.
  if (from === null || from === to || isLeaving(from) || !hasLiveBrowser(from)) return null
  return ask('open', { projectId: from, to, here: false })
}

/** Whether this window may load another Machine in place of Project `from`: only the pages it draws close. */
export function mayLeaveMachine(from: string | null): Promise<boolean> | null {
  stay()
  if (windowMachine() !== null || from === null || isLeaving(from) || !hasLiveBrowser(from, true)) return null
  return ask('open', { projectId: from, to: null, here: true })
}

/** Whether Project `projectId` of this Machine may be removed. */
export function mayRemove(projectId: string): Promise<boolean> | null {
  stay()
  if (windowMachine() === null && !hasLiveBrowser(projectId)) return null
  return ask('remove', { projectId, to: null, here: false })
}
