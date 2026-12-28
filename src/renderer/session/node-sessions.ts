// main's view of each Session worfy runs on a Session Node (src/shared/ipc/sessions.ts,
// SessionNodeView) in the renderer, by Node: asked for once per Project with `sessions.views`, then
// followed on `sessions.changed`. One subscription serves every Node and the Session view. A view
// carries the Session's kind, `product` for a Product Session (worfy-product-session ticket 01).
import { useEffect } from 'react'
import { create } from 'zustand'
import type { SessionNodeView } from '../../shared/ipc/sessions'
import { invoke, subscribe } from '../ipc'

interface ViewsStore {
  /** The view of each Node; its `version` may be older than the Node's last one in `versions`. */
  byNode: Readonly<Record<string, SessionNodeView>>
  /** The version of the last view taken of each Node. */
  versions: Readonly<Record<string, number>>
  /** The Projects whose views main has answered for, or refused to. */
  answered: Readonly<Record<string, true>>
}

const useViewsStore = create<ViewsStore>(() => ({ byNode: {}, versions: {}, answered: {} }))

/** Equal plain data: the fields of a view are strings, numbers, null and plain objects of them. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

const sameButVersion = (a: SessionNodeView, b: SessionNodeView): boolean => same({ ...a, version: 0 }, { ...b, version: 0 })

/**
 * Takes a view unless a newer one of the same Node is already here: answers and events race. A view with nothing
 * changed but its version (worfy-polish ticket 214) only moves the Node's version, and the Node keeps its view object,
 * so the components that follow the views (every Ticket card, Session Node and the sidebar) do not draw again for it.
 * This main sends no such view (ticket 217); a Linked machine of an older build still sends one on every event of
 * the Session, every text delta too.
 */
export function acceptSessionNodeView(view: SessionNodeView): void {
  const { byNode, versions } = useViewsStore.getState()
  const known = versions[view.nodeId]
  if (known !== undefined && view.version <= known) return
  const current = byNode[view.nodeId]
  if (current !== undefined && sameButVersion(current, view)) useViewsStore.setState({ versions: { ...versions, [view.nodeId]: view.version } })
  else useViewsStore.setState({ byNode: { ...byNode, [view.nodeId]: view }, versions: { ...versions, [view.nodeId]: view.version } })
}

let subscribed = false
const asked = new Set<string>()

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('sessions.changed', acceptSessionNodeView)
  } catch (error) {
    subscribed = false
    console.error('sessions.changed: cannot subscribe', error)
  }
}

/**
 * Subscribes, then asks main once per Project for the views it already has (a reloaded window, or
 * one a notification opened: notification-target.ts).
 */
export function ensureProject(projectId: string): void {
  ensureSubscribed()
  if (asked.has(projectId)) return
  asked.add(projectId)
  void invoke('sessions.views', { projectId }).then((result) => {
    if (!result.ok) {
      asked.delete(projectId)
      console.error('sessions.views failed:', result.error)
    } else for (const view of result.value.views) acceptSessionNodeView(view)
    useViewsStore.setState(({ answered }) => ({ answered: { ...answered, [projectId]: true } }))
  })
}

/** Whether main has answered for the Project's views once: before that, no view says nothing of whether a Session runs. */
export function useViewsAnswered(projectId: string): boolean {
  return useViewsStore((store) => store.answered[projectId] === true)
}

/** main's view of the Session behind a Node; undefined while main has none (it never ran in this run of the app). */
export function useSessionNodeView(projectId: string | undefined, nodeId: string): SessionNodeView | undefined {
  useEffect(() => {
    if (projectId !== undefined) ensureProject(projectId)
  }, [projectId])
  return useViewsStore((store) => store.byNode[nodeId])
}

/** Whether a view is of a Session that runs now. */
export const isRunning = (view: SessionNodeView | undefined): view is SessionNodeView => view !== undefined && view.state !== 'closed'

/** Whether a view runs `sessionId`: by the id `agent.*` takes, or by its SDK session. */
const runs = (view: SessionNodeView, sessionId: string): boolean => view.sessionId === sessionId || view.sdkSessionId === sessionId

/**
 * main's view of the Session Node of the Project that runs `sessionId`, by either id; undefined
 * when none does (ticket 21: the "Needs permission" badge, opening a Session from a notification).
 */
export function useSessionNodeViewOf(projectId: string | undefined, sessionId: string): SessionNodeView | undefined {
  useEffect(() => {
    if (projectId !== undefined) ensureProject(projectId)
  }, [projectId])
  return useViewsStore((store) => Object.values(store.byNode).find((view) => view.projectId === projectId && runs(view, sessionId)))
}

/**
 * The Node of the Project that main's views give `sessionId`, by either id, a closed one too; undefined when none does.
 * A Session cut off before Claude Code gave it an id is named here only: its Node's data has none (worfy-polish ticket 276).
 */
export function viewedNodeOf(projectId: string, sessionId: string): string | undefined {
  return Object.values(useViewsStore.getState().byNode).find((view) => view.projectId === projectId && runs(view, sessionId))?.nodeId
}

/** Every view this window has, by Node; a new object on each change (notification-target.ts waits on it). */
export function useSessionNodeViews(): Readonly<Record<string, SessionNodeView>> {
  return useViewsStore((store) => store.byNode)
}

/** The same lookup outside React, over the views this window has now; any Project. */
export function sessionNodeViewOf(sessionId: string): SessionNodeView | undefined {
  return Object.values(useViewsStore.getState().byNode).find((view) => view.state !== 'closed' && runs(view, sessionId))
}
