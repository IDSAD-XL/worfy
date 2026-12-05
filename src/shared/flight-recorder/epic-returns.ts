// The summary of an Epic's returns (worfy-ticket-path ticket 06; the spec, section Solution, item 4): every return of the
// paths of its Tickets (the model of ticket 01, ticket-path.ts), counted by the pair «from → to», the most frequent
// first, with the reasons and the Tickets of each pair — variant A of the prototype. A return whose only trace is a new
// commit (or that has no cause at all) is not put into the pairs: it is counted apart, on its own line, with the pairs it
// went along (owner 2026-12-04, question 2 of the spec). Names of Stages and reasons only, no model call.
import type { PathReturn, TicketPath } from './ticket-path'

/** How many returns of one kind: a reason, or a Ticket (`<epic>/<NN>`). */
export interface Counted {
  count: number
}

/** The returns of one pair «from → to». */
export interface ReturnPair extends Counted {
  from: string
  fromLabel: string
  to: string
  toLabel: string
  /** The reasons, the most frequent first. */
  reasons: (Counted & { label: string })[]
  /** The Tickets that went back this way, in the order of the paths given. */
  tickets: (Counted & { ticket: string })[]
}

export interface EpicReturns {
  /** The paths counted. */
  tickets: number
  /** Every return, those of the unknown line too. */
  returns: number
  /** The returns with a cause seen, by pair, the most frequent first. */
  pairs: ReturnPair[]
  /** The returns seen only as a new commit, or with no cause: one line, with their pairs and Tickets. */
  unknown: Counted & { pairs: ReturnPair[]; tickets: (Counted & { ticket: string })[] }
}

const isUnknown = (item: PathReturn): boolean => item.cause.kind === 'new-commit' || item.cause.kind === 'unknown'

/** Counts by key in the order first met, then the most frequent first (a stable sort keeps ties in that order). */
function tally<T>(items: readonly T[], key: (item: T) => string): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(key(item))
    if (group === undefined) groups.set(key(item), [item])
    else group.push(item)
  }
  return [...groups].map(([name, grouped]) => ({ key: name, items: grouped })).sort((a, b) => b.items.length - a.items.length)
}

type Return = PathReturn & { ticket: string }

function pairsOf(returns: readonly Return[]): ReturnPair[] {
  return tally(returns, (item) => `${item.from}\n${item.to}`).map(({ items }) => {
    const head = items[0]!
    return {
      from: head.from,
      fromLabel: head.fromLabel,
      to: head.to,
      toLabel: head.toLabel,
      count: items.length,
      reasons: tally(items, (item) => item.label).map((group) => ({ label: group.key, count: group.items.length })),
      tickets: ticketsOf(items),
    }
  })
}

/** The Tickets of these returns in the order they were given, not by count: the list reads as the Epic's numbers. */
function ticketsOf(returns: readonly Return[]): (Counted & { ticket: string })[] {
  const counts = new Map<string, number>()
  for (const item of returns) counts.set(item.ticket, (counts.get(item.ticket) ?? 0) + 1)
  return [...counts].map(([ticket, count]) => ({ ticket, count }))
}

/** The summary of the returns of these paths: the Tickets of one Epic. */
export function epicReturns(paths: readonly Pick<TicketPath, 'ticket' | 'returns'>[]): EpicReturns {
  const all: Return[] = paths.flatMap((path) => path.returns.map((item) => ({ ...item, ticket: path.ticket })))
  const unknown = all.filter(isUnknown)
  return {
    tickets: paths.length,
    returns: all.length,
    pairs: pairsOf(all.filter((item) => !isUnknown(item))),
    unknown: { count: unknown.length, pairs: pairsOf(unknown), tickets: ticketsOf(unknown) },
  }
}
