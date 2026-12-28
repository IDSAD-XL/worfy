// Before a gesture of the user ends the shell of a Terminal (worfy-polish ticket 562): its close button, the Delete of the
// selection, and the ⌘Z or ⇧⌘Z that takes its Node off the Canvas. The window asks main whether a command runs in it
// (terminal.running) and, when one does or main cannot tell, asks the person (overlays/CloseQuestion.tsx). At an empty
// prompt nothing is asked.
//
// Main has ANSWER_MS: a silent one, or a Linked machine whose worfy does not know the channel, counts as "cannot tell".
// Gestures on different Terminals do not disturb each other: each looks by itself, and their questions come one after the
// other. A newer gesture takes the place of the one before, which then does nothing, when both mean the same Terminal, or
// when a question is on the screen already.
import { create } from 'zustand'
import type { RunningCommand } from '../../shared/ipc/terminal'
import { invoke } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'

/** How long the window waits for main to say what runs. */
export const ANSWER_MS = 1000

/** What the user did that ends the shell, in the words of the question. */
export type CloseWay = 'close' | 'delete' | 'undo' | 'redo'

/** `gone`: every Terminal asked about left the Canvas while the question was open; it was closed on another screen. */
export type CloseAnswer = 'close' | 'keep' | 'gone'

export interface BusyTerminal extends RunningCommand {
  nodeId: string
}

export interface CloseQuestionView {
  projectId: string
  way: CloseWay
  /** The Terminals with a command, or of which worfy cannot tell; never empty. */
  busy: readonly BusyTerminal[]
  answer: (answer: CloseAnswer) => void
}

const useCloseQuestion = create<{ question: CloseQuestionView | null }>(() => ({ question: null }))
export const useCloseQuestionView = (): CloseQuestionView | null => useCloseQuestion((store) => store.question)

/** Whether a Canvas on the page draws the question: without it nothing is asked. */
let shown = false

/** A gesture whose question is not on the screen yet; `late`: it does nothing any more. */
interface Asking {
  projectId: string
  nodeIds: readonly string[]
  late: boolean
}
const asking = new Set<Asking>()

/** Resolves when the question on the screen leaves it. */
const questionLeft = (): Promise<void> =>
  new Promise((resolve) => {
    const stop = useCloseQuestion.subscribe(({ question }) => {
      if (question !== null) return
      stop()
      resolve()
    })
  })

/** The question is drawn on this page from now on; answers the function that ends it, with every Terminal kept. */
export function startAsking(): () => void {
  shown = true
  return () => {
    shown = false
    for (const each of asking) each.late = true
    useCloseQuestion.getState().question?.answer('keep')
  }
}

const UNKNOWN: RunningCommand = { state: 'unknown', command: null }

/** What runs in a Terminal by main's word, within ANSWER_MS. */
export function lookAt(projectId: string, nodeId: string): Promise<RunningCommand> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(UNKNOWN), ANSWER_MS)
    void invoke('terminal.running', { projectId, nodeId }).then((result) => {
      clearTimeout(timer)
      resolve(result.ok ? result.value : UNKNOWN)
    })
  })
}

/** Whether the shells of Terminals `nodeIds` may end: the person's answer, or `close` at once when nothing runs in them. */
export async function askToClose(projectId: string, nodeIds: readonly string[], way: CloseWay): Promise<CloseAnswer> {
  // A read-only screen closes nothing: the gesture itself says why.
  if (nodeIds.length === 0 || !shown || readOnlyNow() !== null) return 'close'
  useCloseQuestion.getState().question?.answer('keep')
  for (const each of asking) if (each.projectId === projectId && each.nodeIds.some((id) => nodeIds.includes(id))) each.late = true
  const mine: Asking = { projectId, nodeIds, late: false }
  asking.add(mine)
  try {
    const looks = await Promise.all(nodeIds.map(async (nodeId) => ({ nodeId, ...(await lookAt(projectId, nodeId)) })))
    const busy = looks.filter(({ state }) => state !== 'idle')
    // Looked at again after each wait: of two gestures that waited, the first shows its question.
    while (busy.length > 0 && useCloseQuestion.getState().question !== null) await questionLeft()
    if (mine.late) return 'keep'
    if (busy.length === 0) return 'close'
    return await new Promise((resolve) => {
      const answer = (given: CloseAnswer) => {
        if (useCloseQuestion.getState().question === question) useCloseQuestion.setState({ question: null })
        resolve(given)
      }
      const question: CloseQuestionView = { projectId, way, busy, answer }
      asking.delete(mine)
      useCloseQuestion.setState({ question })
    })
  } finally {
    asking.delete(mine)
  }
}
