// The Wave of a turn or a Subagent (src/main/work-track/wave-parents.ts): of the Session the Wave went to, begun in the
// Wave or just before its `wave-started`, which worfy writes just after it sent the prompt (worfy-polish ticket 449;
// 29 ms in the recorded night Run, test/fixtures/flight-recorder/night-run). Work track and the Limits ledger read it.
import { describe, expect, it } from 'vitest'
import { withWaveParents, type JournalWave } from '../../src/main/work-track/wave-parents'
import { PROMPT_LEAD_MS } from '../../src/shared/flight-recorder/from-transcript'
import type { WorkFact } from '../../src/shared/work-track/facts'

const NOW = '2026-03-04T12:00:00.000Z'
const STARTED = '2026-03-04T01:13:02.542Z'
const at = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString()

const wave = (number: number, start: string, end: string | null, session = 's1'): JournalWave => ({
  fact: { id: `wave:r:${number}`, kind: 'wave', start, end, outcome: end === null ? null : 'ok', session, epic: 'e', source: 'journal', title: `Wave ${number}` },
  epic: 'e',
  tickets: ['e/05'],
})
const turn = (start: string, over: Partial<WorkFact> = {}): WorkFact => ({ id: 'turn:1', kind: 'turn', start, end: null, outcome: null, session: 's1', source: 'transcript', title: 'Orchestrator', ...over })
const parentOf = (fact: WorkFact, waves: readonly JournalWave[]): string | undefined => withWaveParents([fact], waves, NOW)[0]?.parent

describe('the Wave a turn is part of', () => {
  const first = wave(1, STARTED, '2026-03-04T03:00:00.000Z')

  it('is the Wave whose prompt began it, written just before `wave-started`', () => {
    expect(parentOf(turn(at(STARTED, -29)), [first])).toBe('wave:r:1')
    expect(parentOf(turn(at(STARTED, -PROMPT_LEAD_MS)), [first])).toBe('wave:r:1')
    expect(parentOf(turn(at(STARTED, -PROMPT_LEAD_MS - 1)), [first])).toBeUndefined()
  })

  it('is the later of two Waves when it began just before the second one, whatever order the Waves come in', () => {
    const second = wave(2, at(first.fact.end!, 1_000), null)
    const prompt = turn(at(first.fact.end!, -10))
    expect(parentOf(prompt, [first, second])).toBe('wave:r:2')
    expect(parentOf(prompt, [second, first])).toBe('wave:r:2')
    // Long before the second one it is the first one's.
    expect(parentOf(turn(at(first.fact.end!, -60_000)), [first, second])).toBe('wave:r:1')
  })

  it('is none for a turn of another Session, after the Wave, or with an Epic or a parent of its own', () => {
    expect(parentOf(turn(at(STARTED, 1), { session: 's2' }), [first])).toBeUndefined()
    expect(parentOf(turn(at(first.fact.end!, 1)), [first])).toBeUndefined()
    expect(parentOf(turn(at(STARTED, 1), { epic: 'other' }), [first])).toBeUndefined()
    expect(parentOf(turn(at(STARTED, 1), { parent: 'turn:0' }), [first])).toBe('turn:0')
  })
})
