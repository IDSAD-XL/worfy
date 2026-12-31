// What the app says of a linked computer: the table of states of the spec, word for word where it gives the words.
import { describe, expect, it } from 'vitest'
import type { ComputerView } from '../src/link/computers'
import { adviceFor, timeOf, wordsFor } from '../src/link/words'

const NOW = new Date(2026, 11, 31, 16, 0).getTime()
const SEEN = new Date(2026, 11, 31, 14, 5).getTime()
const view: ComputerView = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Studio Mac', state: 'on', slow: false, why: '', access: 'all', sleeping: false, lastSeen: SEEN,
  address: '192.0.2.20:51234', build: '1.0.0', nearby: false, epoch: 1,
}

describe('the words of a state', () => {
  it.each([
    [{ access: 'off' }, 'Access is off. On Studio Mac: Settings \u2192 Machines', 'Access is off'],
    [{ access: 'read' }, 'Read only. Full access is set on Studio Mac', 'Connected, read only'],
    [{ access: 'all' }, 'Connected', 'Connected'],
    [{ access: null }, 'Connected', 'Connected'],
    [{ state: 'connecting' }, 'Connecting\u2026', 'Connecting\u2026'],
    [{ state: 'away' }, 'Studio Mac is not reachable, last seen 14:05', 'Not reachable, last seen 14:05'],
    [{ state: 'away', lastSeen: null }, 'Studio Mac is not reachable', 'Not reachable'],
    [{ state: 'away', sleeping: true }, 'Studio Mac sleeps, last seen 14:05', 'Sleeps, last seen 14:05'],
    [{ state: 'away', why: 'Update the app: Studio Mac has a newer worfy than this app knows' }, 'Update the app: Studio Mac has a newer worfy than this app knows', 'Update the app: Studio Mac has a newer worfy than this app knows'],
  ] satisfies [Partial<ComputerView>, string, string][])('%j', (state, long, short) => {
    expect(wordsFor({ ...view, ...state }, NOW)).toMatchObject({ long, short })
  })

  it('names the day of an older time', () => {
    expect(timeOf(new Date(2026, 11, 31, 0, 1).getTime(), NOW)).toBe('00:01')
    expect(timeOf(new Date(2026, 11, 30, 23, 59).getTime(), NOW)).toBe('yesterday at 23:59')
    expect(timeOf(new Date(2026, 11, 3, 9, 5).getTime(), NOW)).toBe('3 December at 09:05')
    expect(timeOf(new Date(2025, 11, 31, 9, 5).getTime(), new Date(2026, 0, 1, 8, 0).getTime())).toBe('yesterday at 09:05')
  })

  it('asks for Tailscale only when the computer is not in this network, and not of one that sleeps or is too old', () => {
    const away = { ...view, state: 'away' as const }
    expect(adviceFor(away)).toMatch(/^Is Tailscale on\?/)
    expect(adviceFor({ ...away, nearby: true })).not.toContain('Tailscale')
    for (const other of [view, { ...away, sleeping: true }, { ...away, why: 'Update worfy on Studio Mac: it is older than this app' }]) expect(adviceFor(other)).toBe('')
  })
})
