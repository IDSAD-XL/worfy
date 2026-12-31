// The renderer's copy of each Project's Layout. main owns it (src/main/layout/store.ts): the
// renderer only asks for it, listens to `layout.changed` and sends operations. One subscription
// serves every Canvas.
import { createContext, useContext, useEffect, useState } from 'react'
import { create } from 'zustand'
import { shownReason } from '../../shared/ipc/channels'
import type { LayoutChangeEvent } from '../../shared/ipc/layout'
import { EMPTY_LAYOUT, type Layout, type LayoutNode, type LayoutOpInput, type LayoutState } from '../../shared/layout/types'
import { readSessionNodeData, readWorfySessionNodeData, SESSION_KIND, worfySessionTitle } from '../claude-home/session-nodes'
import { claudeHomeNow } from '../claude-home/useClaudeHome'
import { invoke, showSubscribeError, subscribe } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'
import { dropGonePolls } from '../polls/poll-store'
import { projectsNow } from '../projects/useProjects'
import { dropGoneDrafts } from '../session/drafts'
import { dropGoneQuotes } from '../session/quote-store'
import { dropGoneSideQuestions } from '../session/side-questions'
import { holdTakeover, mainNowOf, noteLayoutChange, type LayoutChannel, type SendAnswer } from './history'
import type { LayoutOps } from './layout-ops'
import { dropGoneRequestDrafts } from './nodes/terminal-request-draft'
import { screenId } from './screen'

export type { LayoutOps } from './layout-ops'

interface LayoutsStore {
  byProject: Readonly<Record<string, LayoutState>>
}

const useLayoutsStore = create<LayoutsStore>(() => ({ byProject: {} }))

/**
 * Takes a Layout from main unless a newer one of the same Project is already here: an answer to
 * an operation and the broadcast of a later one can arrive in either order.
 */
export function acceptLayoutState(state: LayoutState): void {
  const current = useLayoutsStore.getState().byProject[state.projectId]
  if (current && state.revision < current.revision) return
  useLayoutsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [state.projectId]: state } }))
  // A Node gone from the Layout or archived takes its message drafts, its comments on quotes and its
  // side questions along (session/drafts.ts, session/quote-store.ts, session/side-questions.ts); a
  // Terminal gone from it takes the words of its Command request panel (nodes/terminal-request-draft.ts).
  dropGoneDrafts(state.projectId, current?.layout, state.layout)
  dropGoneQuotes(state.projectId, current?.layout, state.layout)
  // What is filled in of its polls goes with a Node that is gone, not with an archived one (polls/poll-store.ts).
  dropGonePolls(state.projectId, current?.layout, state.layout)
  dropGoneSideQuestions(state.projectId, current?.layout, state.layout)
  dropGoneRequestDrafts(state.projectId, current?.layout, state.layout)
}

/**
 * What the renderer does with every `layout.changed`: the undo history hears who made the change
 * (history.ts, worfy-link ticket 07), then the Layout is taken unless a newer one is here.
 */
export function acceptLayoutChange(change: LayoutChangeEvent): void {
  noteLayoutChange(change)
  acceptLayoutState({ projectId: change.projectId, layout: change.layout, revision: change.revision })
}

let subscribed = false

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('layout.changed', acceptLayoutChange)
  } catch (error) {
    showSubscribeError('layout.changed', error)
  }
}

export interface UseLayout {
  state: LayoutState | undefined
  /** Why the Layout could not be loaded. */
  error: string | undefined
  /** Asks main once more: `error` goes until it answers. */
  readAgain: () => void
}

/** The Project's Layout; `state` is undefined until main has answered once. */
export function useLayout(projectId: string): UseLayout {
  const state = useLayoutsStore((store) => store.byProject[projectId])
  const [error, setError] = useState<{ projectId: string; message: string }>()
  // Each readAgain asks again; the effect's own run is the first ask.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    ensureSubscribed()
    let active = true
    void invoke('layout.get', { projectId }).then((result) => {
      if (!active) return
      if (result.ok) acceptLayoutState(result.value)
      else {
        console.error('layout.get failed:', result.error)
        setError({ projectId, message: shownReason('layout.get', result.error) })
      }
    })
    return () => {
      active = false
    }
  }, [projectId, attempt])

  const readAgain = () => {
    setError(undefined)
    setAttempt((count) => count + 1)
  }
  return { state, error: error?.projectId === projectId ? error.message : undefined, readAgain }
}

/** Sends one operation; resolves to the reason when main refused it, without the channel's name. */
export async function applyLayoutOp(projectId: string, op: LayoutOpInput): Promise<string | undefined> {
  const answer = await sendLayoutOp(projectId, op)
  return typeof answer === 'string' ? answer : undefined
}

/**
 * Sends one operation, with the screen it comes from when it is a recorded gesture or its undo
 * (screen.ts); resolves to the reason when main refused it, else to the Layout's revision after it.
 * The reason goes to a person, so it is without the channel's name; the console has main's whole answer.
 * On the screen of a Linked machine that shares its Projects read-only (worfy-link ticket 25) nothing
 * is sent: the answer is the read-only hint, which main would refuse with anyway.
 */
export async function sendLayoutOp(projectId: string, op: LayoutOpInput, screen?: string): Promise<SendAnswer> {
  const readOnly = readOnlyNow()
  if (readOnly !== null) return readOnly
  const result = await invoke('layout.apply', screen === undefined ? { projectId, op } : { projectId, op, screen })
  if (result.ok) {
    acceptLayoutState(result.value)
    return { revision: result.value.revision }
  }
  console.error(`layout.apply ${op.op} failed:`, result.error)
  return shownReason('layout.apply', result.error)
}

/** What the Canvas adds to a screen channel: its own answer to a refusal, and its Layout before main's first answer. */
interface ScreenChannelOptions {
  /** Called when main refuses an operation, before the refusal goes back to the history. */
  onRefused?: () => void
  /** The Layout until main has answered; an empty one when absent. */
  fallback?: () => Layout
}

/**
 * The channel of this screen's recorded gestures, on the Canvas (Canvas.tsx) and outside it
 * (canvas/show-node.ts, canvas/archive-now.ts): sent with this screen's id, so another screen's
 * history knows the change is not its own (history.ts, worfy-link ticket 07); the Layout is main's
 * latest answer, which sendLayoutOp() stores before it resolves, so the next operation of a gesture,
 * and an undo, see what the previous one did.
 */
export function screenChannel(projectId: string, { onRefused, fallback }: ScreenChannelOptions = {}): LayoutChannel {
  return {
    send: (op) =>
      sendLayoutOp(projectId, op, screenId()).then((answer) => {
        if (typeof answer === 'string') onRefused?.()
        return answer
      }),
    layout: () => currentLayout(projectId) ?? fallback?.() ?? EMPTY_LAYOUT,
    mainNow: () => mainNowOf(projectId),
    hold: (nodeId, sessionId) => holdTakeover(projectId, nodeId, sessionId),
    titleOf: (node) => sessionTitle(projectId, node),
  }
}

const pathOf = (projectId: string): string | undefined => projectsNow()?.projects.find(({ id }) => id === projectId)?.path

/** The title a Session Node shows (nodes/SessionNode.tsx); null for a Node of another kind. */
function sessionTitle(projectId: string, node: LayoutNode): string | null {
  const session = readWorfySessionNodeData(node.data) ?? readSessionNodeData(node.data)
  if (node.kind !== SESSION_KIND || session === null || pathOf(projectId) === undefined) return null
  return sessionName(projectId, node) ?? worfySessionTitle(session.sessionId, [])
}

/** The name in that title, which the Trash keeps; null where the title is "New session" or the id of a Session without a name. */
export function sessionName(projectId: string, node: LayoutNode): string | null {
  const root = pathOf(projectId)
  if (node.kind !== SESSION_KIND || root === undefined) return null
  const { live, history } = claudeHomeNow(root)
  const own = readWorfySessionNodeData(node.data)
  if (own !== null) return history.find(({ sessionId }) => sessionId === own.sessionId)?.title ?? null
  const outside = readSessionNodeData(node.data)
  if (outside === null) return null
  const same = ({ sessionId }: { sessionId: string }): boolean => sessionId === outside.sessionId
  return live?.find(same)?.name ?? history.find(same)?.title ?? outside.name ?? null
}

/** The Layout of a Project as main last sent it, or undefined before main has answered. */
export function currentLayout(projectId: string): Layout | undefined {
  return useLayoutsStore.getState().byProject[projectId]?.layout
}

export const LayoutOpsContext = createContext<LayoutOps>({
  apply: (op) => {
    const refusal = `layout operation ${op.op} sent outside a Canvas`
    console.error(refusal)
    return Promise.resolve(refusal)
  },
})

export function useLayoutOps(): LayoutOps {
  return useContext(LayoutOpsContext)
}
