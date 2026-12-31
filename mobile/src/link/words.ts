// How a linked computer is, in words: the table of states of the spec (.scratch/worfy-mobile/spec.md). Every screen takes them
// from here, so that a computer is called the same everywhere.
import type { Forgotten } from '../data/seen'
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

/** Of an address where the certificate is another one. */
export const strangerAt = (name: string): string => `Something else answers at the address of ${name}. The phone told it nothing`

/** For two seconds after a loss everything stays as it was: most drops are over by then. */
export const seemsOn = ({ state, justLost, slow, sleeping }: ComputerView): boolean => state === 'on' || (state === 'connecting' && justLost && !slow && !sleeping)

export function wordsFor(view: ComputerView, now = Date.now()): ComputerWords {
  const { name, state, access, why } = view
  const last = view.lastSeen === null ? '' : `last seen ${timeOf(view.lastSeen, now)}`
  const seen = last === '' ? '' : `, ${last}`
  if (seemsOn(view)) {
    if (access === 'off') return { dot: 'blocked', short: 'Access is off', long: `Access is off. On ${name}: Settings \u2192 Machines` }
    if (access === 'read') return { dot: 'ready', short: 'Connected, read only', long: `Read only. Full access is set on ${name}` }
    return { dot: 'ready', short: 'Connected', long: 'Connected' }
  }
  if (why !== '') return { dot: 'blocked', short: why, long: why }
  if (view.sleeping) return { dot: 'muted', short: `Sleeps${seen}`, long: `${name} sleeps${seen}` }
  if (state === 'connecting' && view.slow) return { dot: 'working', short: 'Connecting\u2026', long: 'Connecting\u2026' }
  if (state === 'connecting') {
    const words = last === '' ? 'Linked' : `L${last.slice(1)}`
    return { dot: 'muted', short: words, long: words }
  }
  return { dot: 'blocked', short: `Not reachable${seen}`, long: `${name} is not reachable${seen}` }
}

/** What a person can look at when a computer is not there; empty when that would not help, as with one that is too old. */
export function adviceFor({ name, state, sleeping, why, nearby }: ComputerView): string {
  if (state !== 'away' || (why === '' ? sleeping : why !== strangerAt(name))) return ''
  return nearby
    ? 'The phone sees it in this network. Is worfy open there?'
    : 'Is Tailscale on? Away from home the phone finds the computer through it. When worfy is opened again it may have another port: Link a machine on the computer shows the address, and Change address below takes it.'
}

/** After Forget: what is left, and where. */
export function forgottenWords({ name, left }: Pick<Forgotten, 'name' | 'left'>): { title: string; note: string } {
  return left === 'here'
    ? { title: `${name} is not forgotten yet`, note: 'The phone could not delete its key. Open the app again and forget it once more.' }
    : { title: `${name} is forgotten`, note: `${name} was not told. It keeps this phone in its list until you remove it there: Settings \u2192 Machines.` }
}
