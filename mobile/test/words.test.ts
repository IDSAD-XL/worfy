// What the app says of a linked computer: the table of states of the spec, word for word where it gives the words.
import { describe, expect, it } from 'vitest'
import type { ComputerView } from '../src/link/computers'
import { NO_NETWORK, refusalOf } from '../src/link/pairing'
import { adviceFor, forgottenWords, seemsOn, strangerAt, timeOf, wordsFor } from '../src/link/words'

const NOW = new Date(2026, 11, 31, 16, 0).getTime()
const SEEN = new Date(2026, 11, 31, 14, 5).getTime()
const view: ComputerView = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Studio Mac', state: 'on', slow: false, justLost: false, why: '', access: 'all', sleeping: false, lastSeen: SEEN,
  address: '192.0.2.20:51234', build: '1.0.0', nearby: false, epoch: 1,
}
const OLDER = 'Update worfy on Studio Mac: it is older than this app'

describe('the words of a state', () => {
  it.each([
    [{ access: 'off' }, 'Access is off. On Studio Mac: Settings \u2192 Machines', 'Access is off'],
    [{ access: 'read' }, 'Read only. Full access is set on Studio Mac', 'Connected, read only'],
    [{ access: 'all' }, 'Connected', 'Connected'],
    [{ access: null }, 'Connected', 'Connected'],
    [{ state: 'connecting', slow: true }, 'Connecting\u2026', 'Connecting\u2026'],
    [{ state: 'connecting', slow: true, justLost: true }, 'Connecting\u2026', 'Connecting\u2026'],
    // For two seconds nothing changes for the person: what stood there stays, and at the start of the app it is the last time.
    [{ state: 'connecting', justLost: true, access: 'read' }, 'Read only. Full access is set on Studio Mac', 'Connected, read only'],
    [{ state: 'connecting' }, 'Last seen 14:05', 'Last seen 14:05'],
    [{ state: 'connecting', lastSeen: null }, 'Linked', 'Linked'],
    [{ state: 'away' }, 'Studio Mac is not reachable, last seen 14:05', 'Not reachable, last seen 14:05'],
    [{ state: 'away', lastSeen: null }, 'Studio Mac is not reachable', 'Not reachable'],
    [{ state: 'away', sleeping: true }, 'Studio Mac sleeps, last seen 14:05', 'Sleeps, last seen 14:05'],
    [{ state: 'connecting', sleeping: true, justLost: true }, 'Studio Mac sleeps, last seen 14:05', 'Sleeps, last seen 14:05'],
    [{ state: 'away', why: OLDER }, OLDER, OLDER],
    // A reason is news of the computer that is newer than its sleep.
    [{ state: 'away', why: OLDER, sleeping: true }, OLDER, OLDER],
  ] satisfies [Partial<ComputerView>, string, string][])('%j', (state, long, short) => {
    expect(wordsFor({ ...view, ...state }, NOW)).toMatchObject({ long, short })
  })

  it('names the day of an older time', () => {
    expect(timeOf(new Date(2026, 11, 31, 0, 1).getTime(), NOW)).toBe('00:01')
    expect(timeOf(new Date(2026, 11, 30, 23, 59).getTime(), NOW)).toBe('yesterday at 23:59')
    expect(timeOf(new Date(2026, 11, 3, 9, 5).getTime(), NOW)).toBe('3 December at 09:05')
    expect(timeOf(new Date(2025, 11, 31, 9, 5).getTime(), new Date(2026, 0, 1, 8, 0).getTime())).toBe('yesterday at 09:05')
  })

  it('asks for Tailscale only when it may help: nothing answers, or somebody else does', () => {
    const away = { ...view, state: 'away' as const }
    expect(adviceFor(away)).toMatch(/^Is Tailscale on\?/)
    expect(adviceFor({ ...away, why: strangerAt('Studio Mac') })).toMatch(/^Is Tailscale on\?/)
    expect(adviceFor({ ...away, nearby: true })).not.toContain('Tailscale')
    for (const other of [view, { ...away, sleeping: true }, { ...away, why: OLDER }, { ...away, why: NO_NETWORK }, { ...away, why: refusalOf(403, 'forbidden', 'Studio Mac') }]) expect(adviceFor(other)).toBe('')
  })

  it('keeps what stands on the page of a computer for as long as its words', () => {
    expect(seemsOn(view)).toBe(true)
    expect(seemsOn({ ...view, state: 'connecting', justLost: true })).toBe(true)
    for (const state of [{ slow: true, justLost: true }, { justLost: false }, { justLost: true, sleeping: true }]) expect(seemsOn({ ...view, state: 'connecting', ...state })).toBe(false)
    expect(seemsOn({ ...view, state: 'away' })).toBe(false)
  })
})

describe('the words of a refusal', () => {
  it.each([
    [400, 'worfy link protocol mismatch: this Machine (worfy 9.9.9) speaks link protocol 99', 'Update the app: Studio Mac has a newer worfy than this app knows'],
    [400, 'bad request', 'Studio Mac and this app do not understand each other. Update both'],
    [403, 'forbidden', 'Studio Mac takes no connection at this address. Type the one that Link a machine shows there. For an address of Tailscale, turn on Link through Tailscale there: Settings \u2192 Machines'],
    [404, 'not found', 'Studio Mac did not take the connection. Try again in a moment'],
    [500, '<html>', 'Studio Mac did not take the connection. Try again in a moment'],
  ])('%i %s', (status, body, words) => {
    expect(refusalOf(status, body, 'Studio Mac')).toBe(words)
  })

  it('begin with a capital letter also when the computer has no name yet', () => {
    expect(refusalOf(404, '')).toBe('The computer did not take the connection. Try again in a moment')
  })
})

it('says after Forget what is left, and where', () => {
  const one = { id: view.id, name: 'Studio Mac' }
  expect(forgottenWords({ ...one, left: 'there' })).toEqual({ title: 'Studio Mac is forgotten', note: 'Studio Mac was not told. It keeps this phone in its list until you remove it there: Settings \u2192 Machines.' })
  expect(forgottenWords({ ...one, left: 'here' })).toEqual({ title: 'Studio Mac is not forgotten yet', note: 'The phone could not delete its key. Open the app again and forget it once more.' })
})
