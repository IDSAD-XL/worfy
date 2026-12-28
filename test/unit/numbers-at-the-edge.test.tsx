// Numbers at the edge of their unit, and moments as a local date (worfy-polish ticket 534): the number is rounded
// first and its unit chosen after, by one function for tokens, one for a duration and one for how long ago.
import { describe, expect, it } from 'vitest'
import { formatTokens } from '../../src/renderer/session/context-map'
import { formatDuration, localDate, timeAgo, tokensShort } from '../../src/renderer/session/format'
import { resultAge } from '../../src/renderer/project-panel/results-tiles'
import { tokensText } from '../../src/renderer/work-track/store'
import { tokensFine } from '../../src/shared/usage/tokens-text'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'
import { inZone } from '../zone'

describe('tokens', () => {
  it('in whole thousands never read 1000K', () => {
    expect([0, 850, 999, 999.6, 1000, 12_400, 999_499, 999_500, 999_600, 1_000_000, 4_230_000].map(tokensShort)).toEqual(['0', '850', '999', '1K', '1K', '12K', '999K', '1.0M', '1.0M', '1.0M', '4.2M'])
    expect(tokensText(999_600)).toBe('1.0M')
  })

  it('to a tenth of a thousand never read 1000K', () => {
    expect([950, 999.6, 84_200, 200_000, 999_900, 999_960, 1_000_000, 1_234_567].map(tokensFine)).toEqual(['950', '1K', '84.2K', '200K', '999.9K', '1M', '1M', '1.2M'])
    expect(formatTokens(999_960)).toBe('1M')
    const compacted = sdkMessageToEvents({ type: 'system', subtype: 'compact_boundary', uuid: 'u-1', compact_metadata: { trigger: 'auto', pre_tokens: 999_960, post_tokens: 41_000 } })
    expect(JSON.stringify(compacted)).toContain('1M → 41K')
  })
})

describe('time', () => {
  it('a duration that rounds to a minute is a minute, never 60.0 s', () => {
    expect([0, 1_250, 59_940, 59_950, 59_960, 60_000, 119_600].map(formatDuration)).toEqual(['0.0 s', '1.3 s', '59.9 s', '1 m 0 s', '1 m 0 s', '1 m 0 s', '2 m 0 s'])
  })

  it('how long ago counts the units that have passed, for a Result and for the Trash alike', () => {
    const now = Date.parse('2026-12-28T12:00:00Z')
    const minutes = [-5, 0.9, 1, 59.9, 60, 90, 119, 23 * 60 + 59, 24 * 60, 47 * 60]
    const words = ['just now', 'just now', '1 min ago', '59 min ago', '1 h ago', '1 h ago', '1 h ago', '23 h ago', '1 d ago', '1 d ago']
    expect(minutes.map((each) => timeAgo(now - each * 60_000, now))).toEqual(words)
    expect(minutes.map((each) => resultAge(new Date(now - each * 60_000).toISOString(), now))).toEqual(words)
  })
})

describe('a date', () => {
  it('is the local one of the window, and a text that is no moment stays', () => {
    const at = '2026-12-05T22:30:00.000Z'
    expect(['Europe/Kyiv', 'UTC', 'America/Los_Angeles'].map((zone) => inZone(zone, () => localDate(at)))).toEqual(['2026-12-06', '2026-12-05', '2026-12-05'])
    expect(localDate('soon')).toBe('soon')
  })
})
