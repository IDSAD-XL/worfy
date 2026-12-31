// What waits over all computers, for the pages: queue.ts and asks.ts over the links of this app.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { HomeAsk } from '../../../src/shared/home/read'
import type { ComputerView } from '../link/computers'
import { nameOf, transport, useLinks } from '../link/use-computers'
import { createWays, readTicket, type TicketShown } from './asks'
import { askPlace, waitsOn } from './needs'
import { type Queue, queueOf } from './queue'
import { home, useHomes } from './use-home'
import { needs, useReplies } from './use-needs'

export const ways = createWays({ transport, home, nameOf })

// By each new list an answer that was given is over, or its thing waits anew.
home.subscribe(() => {
  for (const [computer, { projects, fresh }] of home.get()) {
    if (fresh) needs.listed(computer, (projects ?? []).flatMap(({ id, asks }) => asks.filter((ask) => waitsOn(ask).kind !== 'request').map((ask) => askPlace(computer, id, ask))))
  }
})

export function useQueue(): Queue {
  const homes = useHomes()
  const { computers } = useLinks()
  const replies = useReplies()
  return useMemo(() => queueOf(homes, computers, replies), [homes, computers, replies])
}

export interface TicketRead {
  /** undefined: not read yet. null: the computer does not find it. */
  shown: TicketShown | null | undefined
  problem: string
  again: () => void
}

/** The Ticket of `ask`, read when the page opens, with each new connection, when it asks another thing, and by `again`. */
export function useTicket(view: ComputerView, root: string, ask: HomeAsk): TicketRead {
  const { id, epoch } = view
  const on = view.state === 'on'
  const target = ask.known && ask.target.kind === 'ticket' ? ask.target : null
  const [epic, num] = [target?.epic ?? '', target?.num ?? 0]
  const [read, setRead] = useState<Pick<TicketRead, 'shown' | 'problem'>>({ shown: undefined, problem: '' })
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!on) return undefined
    let left = false
    readTicket(transport, id, root, epic, num).then(
      (shown) => left || setRead({ shown, problem: '' }),
      // What was read before stays readable.
      (error: unknown) => left || setRead(({ shown }) => ({ shown, problem: error instanceof Error ? error.message : String(error) })),
    )
    return () => {
      left = true
    }
  }, [on, epoch, id, root, epic, num, ask.text, times])
  return { ...read, again: useCallback(() => setTimes((before) => before + 1), []) }
}
