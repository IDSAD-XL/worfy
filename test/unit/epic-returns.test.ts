// The summary of an Epic's returns (src/shared/flight-recorder/epic-returns.ts; worfy-ticket-path ticket 06): every
// return of the paths of its Tickets counted by the pair «from → to», the most frequent first, with the reasons and the
// Tickets of each pair (variant A of the prototype); a return seen only as a new commit is counted apart, on its own
// line (owner 2026-12-04, question 2 of the spec). The paths are built by the model of ticket 01 from events.
import { describe, expect, it } from 'vitest'
import type { StageEventFact } from '../../src/shared/flight-recorder/facts'
import { epicReturns } from '../../src/shared/flight-recorder/epic-returns'
import { ticketPath, type PathReturn, type TicketPath } from '../../src/shared/flight-recorder/ticket-path'
import type { PipelineStage } from '../../src/shared/workflow/pipeline'

/** The Pipeline of the Project: a Windows Check after Agent review. */
const PIPELINE: readonly PipelineStage[] = ['queued', 'implementing', 'ci', 'agent-review', 'check', 'gate-merge', 'closing', 'done'].map((kind) => (kind === 'check' ? { kind, name: 'windows' } : { kind })) as PipelineStage[]

const sha = (n: number): string => n.toString(16).padStart(40, '0')
const at = (minutes: number): string => new Date(Date.parse('2026-12-01T09:00:00Z') + minutes * 60_000).toISOString()

/**
 * A Ticket's path: claimed, a PR opened, then for each step of `returns` a review mark on the head — a Gate verdict
 * (`REJECTED`, `NARROW`), or the review passed and the Windows Check failed (`check/windows`) — followed by a fixing
 * commit; `push` alone is a new commit on a head the review passed (no cause seen).
 */
function pathOf(ticket: string, returns: readonly ('REJECTED' | 'NARROW' | 'check/windows' | 'push')[]): TicketPath {
  const events: StageEventFact[] = [
    { ticket, at: at(0), source: 'git', event: 'status', state: 'claimed' },
    { ticket, at: at(10), source: 'github', event: 'pr-opened', pr: 7, sha: sha(1) },
  ]
  let minute = 10
  let head = 1
  for (const step of returns) {
    minute += 10
    if (step === 'REJECTED' || step === 'NARROW') events.push({ ticket, at: at(minute), source: 'github', event: 'mark', mark: 'review', verdict: 'failure', sha: sha(head), gate: step })
    else if (step === 'check/windows') {
      events.push({ ticket, at: at(minute), source: 'github', event: 'mark', mark: 'review', verdict: 'success', sha: sha(head) })
      minute += 5
      events.push({ ticket, at: at(minute), source: 'github', event: 'mark', mark: 'check/windows', verdict: 'failure', sha: sha(head) })
    }
    else events.push({ ticket, at: at(minute), source: 'github', event: 'mark', mark: 'review', verdict: 'success', sha: sha(head) })
    minute += 10
    head += 1
    events.push({ ticket, at: at(minute), source: 'github', event: 'push', sha: sha(head) })
  }
  return ticketPath({ ticket, events, pipeline: PIPELINE, now: at(minute + 60) })
}

describe('the summary of an Epic', () => {
  it('counts the returns by the pair «from → to», the most frequent first, with their reasons and Tickets', () => {
    const summary = epicReturns([pathOf('ep/01', ['check/windows']), pathOf('ep/02', ['REJECTED', 'REJECTED', 'NARROW']), pathOf('ep/03', ['REJECTED'])])

    const first = summary.pairs[0]!
    expect(`${first.fromLabel} → ${first.toLabel}`).toBe('Agent review → Implementing')
    expect(first.count).toBe(4)
    // The reasons of a pair, the most frequent first; the Tickets with how many of its returns each.
    expect(first.reasons).toEqual([
      { label: 'Gate REJECTED', count: 3 },
      { label: 'Gate NARROW', count: 1 },
    ])
    expect(first.tickets).toEqual([
      { ticket: 'ep/02', count: 3 },
      { ticket: 'ep/03', count: 1 },
    ])
    // Fewer returns come after; every count goes down the list.
    expect(summary.pairs.length).toBeGreaterThan(1)
    expect(summary.pairs.map((pair) => pair.count)).toEqual([...summary.pairs.map((pair) => pair.count)].sort((a, b) => b - a))
    expect(summary.pairs.slice(1).flatMap((pair) => pair.reasons.map((reason) => reason.label))).toContain('check/windows')
    expect(summary.tickets).toBe(3)
  })

  it('counts a return seen only as a new commit on its own line, never in the pairs', () => {
    const summary = epicReturns([pathOf('ep/04', ['push', 'push']), pathOf('ep/05', ['REJECTED', 'push'])])

    expect(summary.pairs.flatMap((pair) => pair.reasons.map((reason) => reason.label))).not.toContain('new commit · reason unknown')
    expect(summary.pairs.reduce((sum, pair) => sum + pair.count, 0)).toBe(1)
    expect(summary.unknown.count).toBe(3)
    expect(summary.unknown.tickets).toEqual([
      { ticket: 'ep/04', count: 2 },
      { ticket: 'ep/05', count: 1 },
    ])
    // Its pairs are still named, so the line says where those Tickets went back.
    expect(summary.unknown.pairs.map((pair) => `${pair.fromLabel} → ${pair.toLabel} ×${pair.count}`)).toEqual(['Check «windows» → Agent review ×3'])
    expect(summary.returns).toBe(4)
  })

  it('counts a return with no cause at all (a Run\'s Stage spans) on the unknown line too, never in the pairs', () => {
    const back = (cause: PathReturn['cause'], label: string): PathReturn => ({ at: 1, from: 'agent-review', fromLabel: 'Agent review', to: 'implementing', toLabel: 'Implementing', cause, label, approx: false })
    const summary = epicReturns([{ ticket: 'ep/10', returns: [back({ kind: 'unknown' }, 'reason unknown'), back({ kind: 'gate', verdict: 'REJECTED' }, 'Gate REJECTED')] }])

    expect(summary.pairs.map((pair) => pair.reasons)).toEqual([[{ label: 'Gate REJECTED', count: 1 }]])
    expect(summary.unknown.count).toBe(1)
    expect(summary.unknown.pairs.map((pair) => pair.reasons)).toEqual([[{ label: 'reason unknown', count: 1 }]])
    expect(summary.unknown.tickets).toEqual([{ ticket: 'ep/10', count: 1 }])
  })

  it('an Epic without returns has no pairs and an empty unknown line', () => {
    const summary = epicReturns([pathOf('ep/06', []), pathOf('ep/07', [])])
    expect(summary).toEqual({ tickets: 2, returns: 0, pairs: [], unknown: { count: 0, pairs: [], tickets: [] } })
  })

  it('pairs with as many returns keep the order they were first met in', () => {
    const summary = epicReturns([pathOf('ep/08', ['check/windows']), pathOf('ep/09', ['REJECTED'])])
    expect(summary.pairs.map((pair) => pair.reasons[0]?.label)).toEqual(['check/windows', 'Gate REJECTED'])
  })
})
