// A saved parse of a long Session or Subagent loads back (src/main/usage/transcript-index/parsers.ts): its lines were
// pushed as the arguments of one call, and 157,000 of them, a real Session of 383 MB, overflowed the stack.
import { describe, expect, it } from 'vitest'
import { agentGrowing, sessionGrowing } from '../../src/main/usage/transcript-index/parsers'

const LINES = 300_000
const saved = {
  calls: [],
  lines: Array.from({ length: LINES }, (_, index) => JSON.stringify({ type: 'user', timestamp: '2026-12-18T00:00:00.000Z', uuid: `u${index}` })),
}

describe('a long saved parse', () => {
  it('loads a Session of hundreds of thousands of lines and saves them all again', () => {
    const growing = sessionGrowing('S', { keep: true })
    const state = growing.load!(saved)
    expect(state).not.toBeNull()
    expect((growing.save!(state!) as { lines: string[] }).lines).toHaveLength(LINES)
  })

  it('loads a Subagent of hundreds of thousands of lines and saves them all again', () => {
    const growing = agentGrowing('S', 'A', { keep: true })
    const state = growing.load!(saved)
    expect(state).not.toBeNull()
    expect((growing.save!(state!) as { lines: string[] }).lines).toHaveLength(LINES)
  })
})
