// How a linked computer is, in words: the table of states of the spec (.scratch/worfy-mobile/spec.md). Every screen takes them
// from here, so that a computer is called the same everywhere.
import type { ComputerView } from './computers'

export interface ComputerWords {
  /** A colour of kit/theme.ts. */
  dot: 'ready' | 'working' | 'blocked' | 'muted'
  /** For a row that already has the name. */
  short: string
  /** A sentence of its own. */
  long: string
}

const clock = (at: Date): string => `${at.getHours()}`.padStart(2, '0') + ':' + `${at.getMinutes()}`.padStart(2, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "14:05", "yesterday at 14:05", "3 December at 14:05". */
export function timeOf(at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)]
  if (then.toDateString() === today.toDateString()) return clock(then)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  return `${then.toDateString() === yesterday.toDateString() ? 'yesterday' : `${then.getDate()} ${MONTHS[then.getMonth()]}`} at ${clock(then)}`
}

export function wordsFor(view: ComputerView, now = Date.now()): ComputerWords {
  const { name, state, access } = view
  const seen = view.lastSeen === null ? '' : `, last seen ${timeOf(view.lastSeen, now)}`
  if (state === 'on') {
    if (access === 'off') return { dot: 'blocked', short: 'Access is off', long: `Access is off. On ${name}: Settings \u2192 Machines` }
    if (access === 'read') return { dot: 'ready', short: 'Connected, read only', long: `Read only. Full access is set on ${name}` }
    return { dot: 'ready', short: 'Connected', long: 'Connected' }
  }
  if (view.sleeping) return { dot: 'muted', short: `Sleeps${seen}`, long: `${name} sleeps${seen}` }
  if (state === 'connecting') return { dot: 'working', short: 'Connecting\u2026', long: 'Connecting\u2026' }
  if (view.why !== '') return { dot: 'blocked', short: view.why, long: view.why }
  return { dot: 'blocked', short: `Not reachable${seen}`, long: `${name} is not reachable${seen}` }
}

/** What a person can look at when a computer is not there; empty when there is nothing to say. */
export function adviceFor({ state, sleeping, why, nearby }: ComputerView): string {
  if (state !== 'away' || sleeping || why.startsWith('Update')) return ''
  return nearby
    ? 'The phone sees it in this network. Is worfy open there?'
    : 'Is Tailscale on? Away from home the phone finds the computer through it. When worfy is opened again it may have another port: Link a machine on the computer shows the address, and Change address below takes it.'
}
