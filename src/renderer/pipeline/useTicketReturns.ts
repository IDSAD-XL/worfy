// The number of returns of each Ticket of a Project (worfy-ticket-path ticket 04): how many times its path went back
// to an earlier Stage, from main's one reader of Tickets' lives (src/main/flight-recorder/ticket-path-reader.ts, the
// `ticketPath` domain). The Card's `↺N`, its height and the Pipeline board's `Rework ×N` read one Project alike, so the
// copy is shared: the first user opens the Project (`ticketPath.open`) once the renderer is idle, main reads its Tickets in work again every
// 5 minutes and sends each path it reads as `ticketPath.changed`; the last user to leave closes it. Nothing is asked
// by Ticket: `ticketPath.get` would read a Ticket outside the poll's gh budget. A Ticket whose path has not come yet,
// or could not be read, has no count, and its Card shows `↺` as the Stage says, as before.
//
// The counts stay in the window's memory after the last user leaves: main polls a Project opened again only once
// 5 minutes have passed since its last poll and sends nothing before, so a Project shown again keeps its `↺N` and its
// cards' heights until then. `open` and `close` of a Project go out one after another, each once main answered the
// one before: a `close` that came while main was still making its reader would find nothing to stop.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { TicketPathStateWire } from '../../shared/ipc/ticket-path'
import { invoke, subscribe } from '../ipc'

/** The returns of the Tickets of one Project by `<epic>/<num>` (ticketKeyOf of board.ts), the number unpadded. */
export type TicketReturns = Readonly<Record<string, number>>

const useReturnsStore = create<{ byProject: Readonly<Record<string, TicketReturns>> }>(() => ({ byProject: {} }))

const NONE: TicketReturns = {}

/** `<epic>/<NN>` of the reader as `<epic>/<num>`; null when it is not one. */
function keyOf(ticket: string): string | null {
  const at = ticket.lastIndexOf('/')
  const num = Number(ticket.slice(at + 1))
  return at > 0 && Number.isInteger(num) ? `${ticket.slice(0, at)}/${num}` : null
}

function onChanged(projectId: string, ticket: string, state: TicketPathStateWire): void {
  const key = keyOf(ticket)
  // A first read: whatever was known stays until it ends.
  if (key === null || state.state === 'reading') return
  useReturnsStore.setState(({ byProject }) => {
    const known = byProject[projectId]
    if (known === undefined) return {}
    // No returns are kept as none: `↺0` draws and measures as a path not read yet, so a poll of Tickets that never went
    // back re-lays no frame and re-renders no card (each count changes the Canvas's card context, epics.ts cardsKey).
    const read = state.state === 'read' ? state.path.returnCount : 0
    const count = read > 0 ? read : undefined
    if (known[key] === count) return {}
    const next = { ...known }
    if (count === undefined) delete next[key]
    else next[key] = count
    return { byProject: { ...byProject, [projectId]: next } }
  })
}

/**
 * The users of each Project, the stop of its `ticketPath.changed` listener and, until the renderer was idle, the cancel
 * of the `open` it has not sent yet.
 */
const users = new Map<string, { count: number; unsubscribe: () => void; pending: (() => void) | null }>()

/**
 * Runs `then` once the renderer is idle, at most IDLE_TIMEOUT_MS later; answers its cancel. The first read of a Project's
 * Tickets in work spawns git and gh in main for each of them, and its answers come to this window: started with the
 * first view, it competed with the Project's start (an Auberge-sized Project became interactive in 10 s, not 7.3).
 */
function whenIdle(then: () => void): () => void {
  const idle = (globalThis as { requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number }).requestIdleCallback
  if (typeof idle === 'function') {
    const id = idle(then, { timeout: IDLE_TIMEOUT_MS })
    return () => (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id)
  }
  const timer = setTimeout(then, 0)
  return () => clearTimeout(timer)
}

/** The longest a view waits for the renderer to be idle before it opens its Project. */
const IDLE_TIMEOUT_MS = 5000

function acquire(projectId: string): void {
  const held = users.get(projectId)
  if (held !== undefined) {
    held.count += 1
    return
  }
  let unsubscribe: () => void = () => undefined
  try {
    unsubscribe = subscribe('ticketPath.changed', (event) => {
      if (event.projectId === projectId) onChanged(projectId, event.ticket, event.state)
    })
  } catch (error) {
    console.error('ticketPath.changed: cannot subscribe', error)
  }
  const user = { count: 1, unsubscribe, pending: null as (() => void) | null }
  users.set(projectId, user)
  // The counts known from an earlier showing stay.
  useReturnsStore.setState(({ byProject }) => (byProject[projectId] === undefined ? { byProject: { ...byProject, [projectId]: NONE } } : {}))
  user.pending = whenIdle(() => {
    // A cancel that came too late to stop this call: the view is gone, or another took its place.
    if (users.get(projectId) !== user || user.pending === null) return
    user.pending = null
    send(projectId, 'ticketPath.open')
  })
}

function release(projectId: string): void {
  const held = users.get(projectId)
  if (held === undefined) return
  if (held.count > 1) {
    held.count -= 1
    return
  }
  users.delete(projectId)
  held.unsubscribe()
  // Gone before the renderer was idle: main was asked for nothing, so nothing is closed.
  if (held.pending !== null) {
    held.pending()
    held.pending = null
    return
  }
  send(projectId, 'ticketPath.close')
}

/** The last `open` or `close` of each Project sent to main, answered or not. */
const sent = new Map<string, Promise<unknown>>()

/** Sends `open` or `close` of the Project once main has answered the one sent before. */
function send(projectId: string, channel: 'ticketPath.open' | 'ticketPath.close'): void {
  const next = (sent.get(projectId) ?? Promise.resolve()).then(() =>
    invoke(channel, { projectId }).then((result) => {
      if (!result.ok) console.error(`${channel} ${projectId} failed:`, result.error)
    }),
  )
  sent.set(projectId, next)
}

/** The returns of the Project's Tickets whose paths main has read, kept current while the calling component is mounted. */
export function useTicketReturns(projectId: string | undefined): TicketReturns {
  useEffect(() => {
    if (projectId === undefined) return
    acquire(projectId)
    return () => release(projectId)
  }, [projectId])
  return useReturnsStore((store) => (projectId === undefined ? NONE : (store.byProject[projectId] ?? NONE)))
}

/** How a number of returns is said in words: «1 return», «3 returns». */
export const returnsText = (count: number): string => `${count} ${count === 1 ? 'return' : 'returns'}`
