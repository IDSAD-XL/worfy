// The number of returns of each Ticket of a Project (worfy-ticket-path ticket 04): how many times its path went back
// to an earlier Stage, from main's one reader of Tickets' lives (src/main/flight-recorder/ticket-path-reader.ts, the
// `ticketPath` domain). The Card's `↺N`, its height and the Pipeline board's `Rework ×N` read one Project alike, so the
// copy is shared: the first user opens the Project (`ticketPath.open`), main reads its Tickets in work again every
// 5 minutes and sends each path it reads as `ticketPath.changed`; the last user to leave closes it. Nothing is asked
// by Ticket: `ticketPath.get` would read a Ticket outside the poll's gh budget. A Ticket whose path has not come yet,
// or could not be read, has no count, and its Card shows `↺` as the Stage says, as before.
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
    const count = state.state === 'read' ? state.path.returnCount : undefined
    if (known[key] === count) return {}
    const next = { ...known }
    if (count === undefined) delete next[key]
    else next[key] = count
    return { byProject: { ...byProject, [projectId]: next } }
  })
}

/** The users of each Project and the stop of its `ticketPath.changed` listener. */
const users = new Map<string, { count: number; unsubscribe: () => void }>()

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
  users.set(projectId, { count: 1, unsubscribe })
  useReturnsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [projectId]: NONE } }))
  void invoke('ticketPath.open', { projectId }).then((result) => {
    if (!result.ok) console.error(`ticketPath.open ${projectId} failed:`, result.error)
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
  useReturnsStore.setState(({ byProject }) => {
    const rest = { ...byProject }
    delete rest[projectId]
    return { byProject: rest }
  })
  void invoke('ticketPath.close', { projectId })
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
