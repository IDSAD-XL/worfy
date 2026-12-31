// What waits for the person over all computers, in one order, and how they go through it one after another. The one that waits
// longest stands first; of what is asked at an unknown time the order of worfy holds. Pure: no React, no clock.
//
// What is reviewed and accepted, and the Asks that did not come because there are too many, are only numbers of a Project: they
// stand in rows of their own and say where the person finds them.
import { askWord } from '../../../src/shared/home/words'
import type { ComputerView } from '../link/computers'
import { type Homes, NO_HOME } from './home'
import { replyWord } from './need-words'
import { placeOf, type Replies, replyIn } from './needs'
import { askTone, awayWord, emptyWords, isOld, isSent, type ListRow } from './projects'

export interface QueueRow extends ListRow {
  computer: string
  project: string
  /** The id of the Ask; null for a number of things that are on the computer. */
  ask: string | null
  /** Whether the person still has to answer. False: they have, here or there, or the answer is on its way. */
  open: boolean
}
export interface Queue {
  rows: QueueRow[]
  /** What waits on the computers themselves. */
  there: QueueRow[]
  /** The number of the tab: what waits in all Projects, as worfy counts it. */
  waits: number
}

const NOTHING: Replies = new Map()

/** A Project by its name, with that of its computer when more than one is linked: two of them may have the same Project. */
export const whose = (project: string, { name }: ComputerView, computers: readonly ComputerView[]): string => (computers.length > 1 ? `${project} on ${name}` : project)

export function queueOf(homes: Homes, computers: readonly ComputerView[], replies: Replies = NOTHING): Queue {
  const rows: QueueRow[] = []
  const there: QueueRow[] = []
  /** The keys of the Tickets whose answer was sent and that do not show it yet: worfy counts them no more. */
  const sent = new Set<string>()
  let waits = 0
  for (const computer of computers) {
    const home = homes.get(computer.id) ?? NO_HOME
    const pale = isOld(computer, home)
    const away = awayWord(computer)
    // Why the list is old says more than where it is.
    const old = away !== '' ? `, ${away}` : pale && home.problem !== '' ? `, an old list of ${computer.name}` : ''
    for (const { id, name, asks, asksMore, counts } of home.projects ?? []) {
      waits += counts.waits
      const whole = whose(name, computer, computers)
      const where = old === '' ? whole : `${name}${old}`
      for (const ask of asks) {
        const reply = replyIn(replies, placeOf(computer.id, id, ask))
        const said = reply === undefined ? null : replyWord(reply)
        const key = `${computer.id} ${id} ${ask.id}`
        if (isSent(ask)) sent.add(key)
        rows.push({
          key,
          computer: computer.id,
          project: id,
          ask: ask.id,
          title: ask.title,
          tone: said?.tone ?? askTone(ask),
          word: `${said?.word ?? askWord(ask)}, ${where}`,
          line: ask.text,
          at: ask.since,
          count: 0,
          pale,
          open: reply === undefined ? !isSent(ask) : reply.state === 'failed' || reply.state === 'unknown',
        })
      }
      const numbers = [[asksMore, 'more to answer'], [counts.review, 'to review'], [counts.accept, 'to accept']] as const
      for (const [count, word] of numbers) {
        if (count === 0) continue
        there.push({ key: `${computer.id} ${id} ${word}`, computer: computer.id, project: id, ask: null, title: whole, tone: 'waits', word: `${count} ${word}${old}`, line: 'Open on the computer', at: null, count, pale, open: false })
      }
    }
  }
  const rank = ({ key, at }: QueueRow): number => (sent.has(key) ? 2 : at === null ? 1 : 0)
  return { rows: rows.sort((a, b) => rank(a) - rank(b) || (a.at ?? 0) - (b.at ?? 0)), there, waits }
}

/** What the list says when nothing waits, or when the phone does not know it. */
export function quietWords(homes: Homes, computers: readonly ComputerView[]): string {
  const read = computers.filter(({ id }) => (homes.get(id)?.projects ?? null) !== null)
  if (read.length === 0) return emptyWords(homes, computers, '')
  const fresh = read.filter((computer) => !isOld(computer, homes.get(computer.id)!))
  const names = (some: readonly ComputerView[]): string => some.map(({ name }) => name).join(' and ')
  if (fresh.length === 0) return `Nothing waited for you when the phone last heard ${names(read)}.`
  return fresh.length === computers.length ? 'Nothing waits for you.' : `Nothing waits for you on ${names(fresh)}.`
}

/**
 * The keys of what the person goes through, in the order they met it. What comes meanwhile goes to the end; what waits no more is
 * left out, except the one that is `here`: it stays until the person goes on.
 */
export function roundOf(before: readonly string[], rows: readonly QueueRow[], here: string): string[] {
  const now = new Set(rows.map(({ key }) => key))
  const known = new Set(before)
  return [...before.filter((key) => key === here || now.has(key)), ...rows.map(({ key }) => key).filter((key) => !known.has(key))]
}

/** Where the person is in a `round`: «2 of 4» of what still has to be answered, the next one after it, and how many are left beside it. */
export function standing(round: readonly string[], rows: readonly QueueRow[], here: string): { title: string; next: QueueRow | null; left: number } {
  const open = new Map(rows.filter((row) => row.open).map((row) => [row.key, row]))
  const at = round.indexOf(here)
  const others = [...round.slice(at + 1), ...round.slice(0, Math.max(0, at))].filter((key) => open.has(key))
  const place = round.filter((key) => open.has(key)).indexOf(here)
  return { title: place < 0 ? 'Waits for you' : `${place + 1} of ${open.size}`, next: open.get(others[0] ?? '') ?? null, left: others.length }
}
