// The path of a Ticket (worfy-ticket-path ticket 01; src/shared/flight-recorder/ticket-path.ts): the
// Stages of any Ticket over time, from the same Stage spans Flight Recorder draws (stagesOf of spans.ts),
// for a Ticket of an Autopilot run and for one of a manual Wave alike, whole — not cut at the end of a
// Run. Each attempt has its time and its number; CI counts its runs and its red ones; each return has
// its count and its reason (a mark's name, the Gate's REJECTED or NARROW, a new commit whose reason is
// unknown); a time that is a commit's or a merge's is marked approximate. The facts are literals.
import { readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildTimeline, type RunFacts, type StageEvent, type StageEventFact } from '../../src/shared/flight-recorder/spans'
import { NEW_COMMIT_REASON, REASON_UNKNOWN, runTicketPath, stageRowOfSpans, stageRowOfTicket, ticketPath, type TicketPath } from '../../src/shared/flight-recorder/ticket-path'
import { DEFAULT_PIPELINE, type PipelineStage } from '../../src/shared/workflow/pipeline'

const T = (hhmm: string): string => `2026-12-04T${hhmm}:00.000Z`
const at = (hhmm: string): number => Date.parse(T(hhmm))

const ev = (hhmm: string, fields: StageEvent & { ticket?: string; source?: StageEventFact['source'] }): StageEventFact =>
  ({ ticket: 'e/01', at: T(hhmm), source: fields.event === 'status' ? 'journal' : 'github', ...fields }) as StageEventFact
const claimed = (hhmm: string) => ev(hhmm, { event: 'status', state: 'claimed' })
const done = (hhmm: string) => ev(hhmm, { event: 'status', state: 'done' })
const prOpened = (hhmm: string, sha = 's1') => ev(hhmm, { event: 'pr-opened', pr: 7, sha })
const push = (hhmm: string, sha: string) => ev(hhmm, { event: 'push', sha })
const ciStarted = (hhmm: string, sha: string | null = null) => ev(hhmm, { event: 'ci-started', name: 'ci', sha })
const ciFinished = (hhmm: string, conclusion: 'success' | 'failure' = 'success', sha: string | null = null) => ev(hhmm, { event: 'ci-finished', name: 'ci', sha, conclusion })
const mark = (hhmm: string, name: string, verdict: 'success' | 'failure', more: { gate?: 'VERIFIED' | 'REJECTED' | 'NARROW'; reason?: string } = {}) => ev(hhmm, { event: 'mark', mark: name, verdict, sha: null, ...more })
const merge = (hhmm: string) => ev(hhmm, { event: 'merge', pr: 7 })

const WINDOWS: readonly PipelineStage[] = [{ kind: 'queued' }, { kind: 'implementing' }, { kind: 'ci' }, { kind: 'agent-review' }, { kind: 'check', name: 'windows' }, { kind: 'gate-merge' }, { kind: 'closing' }, { kind: 'done' }]

// A Ticket sent back four times, once for each reason: the Gate's REJECTED, a red `check/windows`, the
// Gate's NARROW round and a commit with no reason seen; its first CI is red once and re-run.
const BUMPY: StageEventFact[] = [
  claimed('10:00'),
  prOpened('10:30', 's1'),
  ciStarted('10:30'),
  ciFinished('10:40', 'failure'),
  ciStarted('10:41'),
  ciFinished('10:50'),
  mark('11:00', 'review', 'failure', { gate: 'REJECTED', reason: 'REJECTED comment' }),
  push('11:20', 's2'),
  ciStarted('11:20'),
  ciFinished('11:30'),
  mark('11:40', 'review', 'success', { gate: 'VERIFIED' }),
  mark('11:50', 'check/windows', 'failure'),
  push('12:10', 's3'),
  ciStarted('12:10'),
  ciFinished('12:20'),
  mark('12:30', 'review', 'failure', { gate: 'NARROW', reason: 'NARROW comment' }),
  push('12:40', 's4'),
  ciStarted('12:40'),
  ciFinished('12:50'),
  mark('13:00', 'review', 'success'),
  mark('13:05', 'check/windows', 'success'),
  // Back to CI with no failure in sight: the reason is unknown.
  push('13:10', 's5'),
  ciStarted('13:10'),
  ciFinished('13:20'),
  mark('13:30', 'review', 'success'),
  mark('13:35', 'check/windows', 'success'),
  merge('13:50'),
  done('14:00'),
]

const bumpy = (): TicketPath => ticketPath({ ticket: 'e/01', events: BUMPY, pipeline: WINDOWS, now: T('15:00') })

describe('returns', () => {
  it('are counted, each with its reason: the Gate REJECTED, a mark, the Gate NARROW, a new commit whose reason is unknown', () => {
    const path = bumpy()
    expect(path.returns.map((item) => [item.fromLabel, item.toLabel, item.label, item.cause.kind, item.at])).toEqual([
      ['Agent review', 'Implementing', 'Gate REJECTED', 'gate', at('11:00')],
      ['Check «windows»', 'Implementing', 'check/windows', 'mark', at('11:50')],
      ['Agent review', 'Implementing', 'Gate NARROW', 'gate', at('12:30')],
      ['Gate & merge', 'CI', NEW_COMMIT_REASON, 'new-commit', at('13:10')],
    ])
    expect(NEW_COMMIT_REASON).toBe('new commit · reason unknown')
    expect([path.returnCount, path.unknownReturns]).toEqual([4, 1])
  })

  it('name a mark by its name: an agent’s `review` failure is `review`', () => {
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30'), ciStarted('10:30'), ciFinished('10:40'), mark('11:00', 'review', 'failure'), push('11:20', 's2')], pipeline: DEFAULT_PIPELINE, now: T('12:00') })
    expect(path.returns.map((item) => [item.label, item.cause])).toEqual([['review', { kind: 'mark', mark: 'review' }]])
    expect(path.unknownReturns).toBe(0)
  })

  it('are summed into one arc per pair «from → to», the most frequent first, with the count of each reason', () => {
    const path = bumpy()
    expect(path.arcs).toEqual([
      { from: 'agent-review', fromLabel: 'Agent review', to: 'implementing', toLabel: 'Implementing', count: 2, reasons: [{ label: 'Gate REJECTED', count: 1 }, { label: 'Gate NARROW', count: 1 }] },
      { from: 'check/windows', fromLabel: 'Check «windows»', to: 'implementing', toLabel: 'Implementing', count: 1, reasons: [{ label: 'check/windows', count: 1 }] },
      { from: 'gate-merge', fromLabel: 'Gate & merge', to: 'ci', toLabel: 'CI', count: 1, reasons: [{ label: NEW_COMMIT_REASON, count: 1 }] },
    ])
  })

  it('put the most frequent arc first, even when another return came earlier', () => {
    const path = ticketPath({
      ticket: 'e/01',
      events: [
        claimed('10:00'),
        prOpened('10:10'),
        ciStarted('10:10'),
        ciFinished('10:20'),
        mark('10:30', 'review', 'success'),
        mark('10:40', 'check/windows', 'failure'),
        push('10:50', 's2'),
        ciStarted('10:50'),
        ciFinished('11:00'),
        mark('11:10', 'review', 'failure', { gate: 'REJECTED' }),
        push('11:20', 's3'),
        ciStarted('11:20'),
        ciFinished('11:30'),
        mark('11:40', 'review', 'failure', { gate: 'REJECTED' }),
      ],
      pipeline: WINDOWS,
      now: T('12:00'),
    })
    expect(path.returns.map((item) => item.label)).toEqual(['check/windows', 'Gate REJECTED', 'Gate REJECTED'])
    expect(path.arcs.map((arc) => [arc.fromLabel, arc.toLabel, arc.count])).toEqual([
      ['Agent review', 'Implementing', 2],
      ['Check «windows»', 'Implementing', 1],
    ])
  })

  it('count a return from a Stage passed in no time: a review and a red check in the same second', () => {
    const path = ticketPath({
      ticket: 'e/01',
      events: [claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'success'), mark('10:30', 'check/windows', 'failure')],
      pipeline: WINDOWS,
      now: T('11:00'),
    })
    expect(path.returns.map((item) => [item.fromLabel, item.toLabel, item.label, item.at])).toEqual([['Check «windows»', 'Implementing', 'check/windows', at('10:30')]])
    expect(path.returnCount).toBe(1)
    // The Check passed in no time has no attempt of its own.
    expect(path.attempts.map((item) => item.label)).toEqual(['Implementing', 'CI', 'Agent review', 'Implementing'])
  })

  it('a repeated failure mark on the same head is one return, and red CI is no return at all', () => {
    const path = ticketPath({
      ticket: 'e/01',
      events: [claimed('10:00'), prOpened('10:30'), ciStarted('10:30'), ciFinished('10:40', 'failure'), ciStarted('10:41'), ciFinished('10:50'), mark('11:00', 'review', 'failure', { gate: 'REJECTED' }), mark('11:05', 'review', 'failure', { gate: 'REJECTED' })],
      pipeline: DEFAULT_PIPELINE,
      now: T('12:00'),
    })
    expect(path.returns.map((item) => item.label)).toEqual(['Gate REJECTED'])
  })

  it('carry only the names of Stages and reasons: no text of a verdict or a tool reaches the path', () => {
    const secret = 'REJECTED: rm -rf build --token abc123'
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30'), ciStarted('10:30'), ciFinished('10:40'), mark('11:00', 'review', 'failure', { gate: 'REJECTED', reason: secret })], pipeline: DEFAULT_PIPELINE, now: T('12:00') })
    expect(path.returns.map((item) => item.label)).toEqual(['Gate REJECTED'])
    expect(JSON.stringify(path)).not.toContain('abc123')
    expect(JSON.stringify(path)).not.toContain('rm -rf')
  })
})

describe('the attempts', () => {
  it('are the Stages over time, each with its time and its number #N', () => {
    const path = bumpy()
    expect(path.attempts.map((item) => [item.label, item.attempt, item.start, item.until])).toEqual([
      ['Implementing', 1, at('10:00'), at('10:30')],
      ['CI', 1, at('10:30'), at('10:50')],
      ['Agent review', 1, at('10:50'), at('11:00')],
      ['Implementing', 2, at('11:00'), at('11:20')],
      ['CI', 2, at('11:20'), at('11:30')],
      ['Agent review', 2, at('11:30'), at('11:40')],
      ['Check «windows»', 1, at('11:40'), at('11:50')],
      ['Implementing', 3, at('11:50'), at('12:10')],
      ['CI', 3, at('12:10'), at('12:20')],
      ['Agent review', 3, at('12:20'), at('12:30')],
      ['Implementing', 4, at('12:30'), at('12:40')],
      ['CI', 4, at('12:40'), at('12:50')],
      ['Agent review', 4, at('12:50'), at('13:00')],
      ['Check «windows»', 2, at('13:00'), at('13:05')],
      ['Gate & merge', 1, at('13:05'), at('13:10')],
      ['CI', 5, at('13:10'), at('13:20')],
      ['Agent review', 5, at('13:20'), at('13:30')],
      ['Check «windows»', 3, at('13:30'), at('13:35')],
      ['Gate & merge', 2, at('13:35'), at('13:50')],
      ['Closing', 1, at('13:50'), at('14:00')],
    ])
    expect(path.done).toBe(true)
  })

  it('in CI count the runs and the red ones, and only the runs of that head', () => {
    const path = bumpy()
    expect(path.attempts.filter((item) => item.stages.includes('ci')).map((item) => item.ci)).toEqual([
      { runs: 2, red: 1 },
      { runs: 1, red: 0 },
      { runs: 1, red: 0 },
      { runs: 1, red: 0 },
      { runs: 1, red: 0 },
    ])
    // Red CI fixed by a new commit is one CI attempt over two heads; a late check of the old head is not counted.
    const late = ticketPath({
      ticket: 'e/01',
      events: [
        claimed('10:00'),
        prOpened('10:30', 's1'),
        ciStarted('10:30', 's1'),
        ciFinished('10:35', 'failure', 's1'),
        push('10:40', 's2'),
        ciStarted('10:40', 's2'),
        ev('10:45', { event: 'ci-finished', name: 'e2e', sha: 's1', conclusion: 'failure' }),
      ],
      pipeline: DEFAULT_PIPELINE,
      now: T('11:00'),
    })
    expect(late.attempts.map((item) => [item.label, item.attempt, item.ci])).toEqual([
      ['Implementing', 1, null],
      ['CI', 1, { runs: 2, red: 1 }],
    ])
    expect(late.returnCount).toBe(0)
    expect(path.attempts.find((item) => !item.stages.includes('ci'))?.ci).toBeNull()
  })

  it('mark a time that is a commit’s or a merge’s as approximate', () => {
    const path = bumpy()
    const [implementing, ci, , implementing2] = path.attempts
    // The claim and the PR opening are exact; the commit pushed at 11:20 is the commit's time.
    expect([implementing?.startApprox, implementing?.endApprox, ci?.startApprox]).toEqual([false, false, false])
    expect([implementing2?.startApprox, implementing2?.endApprox]).toEqual([false, true])
    const closing = path.attempts.at(-1)
    expect([closing?.label, closing?.startApprox, closing?.endApprox]).toEqual(['Closing', true, false])
    // A status the history of the ticket file gives (git) is the commit's time too.
    const fromGit = ticketPath({ ticket: 'e/01', events: [ev('09:00', { event: 'status', state: 'open', source: 'git' }), ev('10:00', { event: 'status', state: 'claimed', source: 'git' }), prOpened('10:30'), ciStarted('10:30')], pipeline: DEFAULT_PIPELINE, now: T('11:00') })
    expect(fromGit.attempts.map((item) => [item.label, item.startApprox, item.endApprox])).toEqual([
      ['Queued', true, true],
      ['Implementing', true, false],
      ['CI', false, false],
    ])
  })
})

describe('the Stages in a row', () => {
  it('are the Pipeline Stages the Ticket reached, in order, each with its total time, attempts and CI runs', () => {
    const path = bumpy()
    expect(path.stages.map((item) => [item.id, item.label, item.time, item.attempts, item.ci])).toEqual([
      ['implementing', 'Implementing', 30 * 60_000 + 20 * 60_000 + 20 * 60_000 + 10 * 60_000, 4, null],
      ['ci', 'CI', 20 * 60_000 + 10 * 60_000 * 4, 5, { runs: 6, red: 1 }],
      ['agent-review', 'Agent review', 10 * 60_000 * 5, 5, null],
      ['check/windows', 'Check «windows»', 10 * 60_000 + 5 * 60_000 + 5 * 60_000, 3, null],
      ['gate-merge', 'Gate & merge', 5 * 60_000 + 15 * 60_000, 2, null],
      ['closing', 'Closing', 10 * 60_000, 1, null],
    ])
    // The new commits are commits' times: Implementing and CI are approximate; Agent review is not.
    expect(path.stages.map((item) => item.approx)).toEqual([true, true, false, false, true, true])
  })

  it('count a span no source separates in each Stage it covers, as approximate', () => {
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30'), mark('11:00', 'review', 'success')], pipeline: DEFAULT_PIPELINE, now: T('12:00') })
    expect(path.attempts.map((item) => [item.label, item.stages])).toEqual([
      ['Implementing + CI', ['implementing', 'ci']],
      ['Agent review', ['agent-review']],
      ['Gate & merge', ['gate-merge']],
    ])
    expect(path.stages.map((item) => [item.id, item.time, item.approx])).toEqual([
      ['implementing', 30 * 60_000, true],
      ['ci', 30 * 60_000, true],
      ['agent-review', 30 * 60_000, false],
      ['gate-merge', 60 * 60_000, false],
    ])
  })
})

describe('a Ticket of a manual Wave (no Run)', () => {
  it('has its path from its events alone, open up to now, and nothing of the Journal', () => {
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30'), ciStarted('10:30'), ciFinished('10:40'), mark('11:00', 'review', 'failure', { gate: 'REJECTED' })], pipeline: DEFAULT_PIPELINE, now: T('12:00') })
    expect(path.attempts.map((item) => [item.label, item.attempt, item.until, item.end])).toEqual([
      ['Implementing', 1, at('10:30'), at('10:30')],
      ['CI', 1, at('10:40'), at('10:40')],
      ['Agent review', 1, at('11:00'), at('11:00')],
      ['Implementing', 2, at('12:00'), null],
    ])
    expect([path.done, path.journal]).toEqual([false, null])
  })

  it('opened again after Done goes on: Done lasts until the new claim, the new PR and its CI are in the path, and it is not done', () => {
    const path = ticketPath({
      ticket: 'e/01',
      events: [
        claimed('10:00'),
        prOpened('10:10'),
        ciStarted('10:10'),
        ciFinished('10:20'),
        mark('10:30', 'review', 'success'),
        merge('10:35'),
        done('10:40'),
        claimed('12:00'),
        ev('12:30', { event: 'pr-opened', pr: 8, sha: 's9' }),
        ciStarted('12:35'),
      ],
      pipeline: DEFAULT_PIPELINE,
      now: T('13:00'),
    })
    expect(path.attempts.map((item) => [item.label, item.attempt, item.start, item.end])).toEqual([
      ['Implementing', 1, at('10:00'), at('10:10')],
      ['CI', 1, at('10:10'), at('10:20')],
      ['Agent review', 1, at('10:20'), at('10:30')],
      ['Gate & merge', 1, at('10:30'), at('10:35')],
      ['Closing', 1, at('10:35'), at('10:40')],
      ['Done', 1, at('10:40'), at('12:00')],
      ['Implementing', 2, at('12:00'), at('12:30')],
      ['CI', 2, at('12:30'), null],
    ])
    expect(path.attempts.at(-1)?.ci).toEqual({ runs: 1, red: 0 })
    expect(path.returns.map((item) => [item.fromLabel, item.toLabel, item.label])).toEqual([['Done', 'Implementing', 'Status: claimed']])
    expect(path.done).toBe(false)
  })

  it('keeps the Stage the Ticket entered at the very end of its span, though it lasted no time', () => {
    // The PR opened at `now`, with no CI seen: the Ticket moved on to Agent review and stands there for zero
    // time. That last Stage is still its own: the path does not end on the Stage before it.
    const path = ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30')], pipeline: DEFAULT_PIPELINE, now: T('10:30') })
    expect(path.attempts.map((item) => [item.label, item.attempt, item.start, item.end])).toEqual([
      ['Implementing + CI', 1, at('10:00'), at('10:30')],
      ['Agent review', 1, at('10:30'), null],
    ])
    expect([path.stages.at(-1)?.id, path.attempts.at(-1)?.stages]).toEqual(['agent-review', ['agent-review']])
  })

  it('with no events has no path', () => {
    const path = ticketPath({ ticket: 'e/01', events: [], pipeline: DEFAULT_PIPELINE, now: T('12:00') })
    expect([path.attempts, path.stages, path.returns, path.arcs, path.returnCount]).toEqual([[], [], [], [], 0])
  })
})

describe('a Ticket of a Run', () => {
  // The Run stopped at 12:00; the Ticket was merged by hand at 13:00 and closed at 13:10.
  const facts: RunFacts = {
    run: { id: 'run-1', startedAt: T('10:00'), stoppedAt: T('12:00'), live: false, outcome: 'ok' },
    now: T('15:00'),
    pipeline: DEFAULT_PIPELINE,
    waves: [{ number: 1, startedAt: T('10:00'), finishedAt: T('12:00'), tickets: ['e/01', 'e/02'] }],
    ticketEvents: [
      claimed('10:05'),
      prOpened('10:30'),
      ciStarted('10:30'),
      ciFinished('10:40'),
      mark('11:00', 'review', 'failure', { gate: 'REJECTED' }),
      push('11:30', 's2'),
      ciStarted('11:30'),
      ciFinished('11:40'),
      mark('11:50', 'review', 'success'),
      merge('13:00'),
      done('13:10'),
      ev('10:10', { event: 'status', state: 'claimed', ticket: 'e/02' }),
    ],
    work: [],
    retryCauses: [
      { ticket: 'e/01', kind: 'agent', at: T('11:00'), reason: 'session-error: the API answered 500', source: 'journal' },
      { ticket: 'e/02', kind: 'agent', at: T('11:00'), reason: 'ticket-continued: no-progress, 1 of 2', source: 'journal' },
    ],
    waits: [
      { id: 'w1', cause: 'limits', start: T('11:05'), end: T('11:15'), startSource: 'journal', endSource: 'journal' },
      { id: 'w2', cause: 'gate-queue', start: T('11:20'), end: T('11:25'), startSource: 'journal', endSource: 'journal', tickets: ['e/02'] },
    ],
    turns: [
      { id: 't1', start: T('10:01'), end: T('10:04'), tickets: ['e/01', 'e/02'], startSource: 'transcript', endSource: 'transcript' },
      { id: 't2', start: T('11:01'), end: T('11:02'), tickets: ['e/02'], startSource: 'transcript', endSource: 'transcript' },
    ],
    lost: [],
    orchestratorMarks: [],
  }

  it('has its whole path, not cut at the end of the Run, while Flight Recorder keeps the Run’s part', () => {
    const recorder = buildTimeline(facts).spans.filter((item) => item.kind === 'stage' && item.links.ticket === 'e/01')
    expect(recorder.at(-1)?.until).toBe(at('12:00'))
    const path = runTicketPath(facts, 'e/01')
    expect(path.attempts.map((item) => [item.label, item.attempt, item.start, item.until])).toEqual([
      ['Implementing', 1, at('10:05'), at('10:30')],
      ['CI', 1, at('10:30'), at('10:40')],
      ['Agent review', 1, at('10:40'), at('11:00')],
      ['Implementing', 2, at('11:00'), at('11:30')],
      ['CI', 2, at('11:30'), at('11:40')],
      ['Agent review', 2, at('11:40'), at('11:50')],
      ['Gate & merge', 1, at('11:50'), at('13:00')],
      ['Closing', 1, at('13:00'), at('13:10')],
    ])
    expect([path.done, path.returnCount]).toEqual([true, 1])
  })

  it('takes the Waits, the retry causes and the Orchestrator turns of its Ticket from the Journal', () => {
    const path = runTicketPath(facts, 'e/01')
    expect(path.journal).toEqual({
      run: 'run-1',
      waits: [{ cause: 'limits', reason: 'limits', start: at('11:05'), until: at('11:15') }],
      blocks: [],
      retries: [{ kind: 'agent', reason: 'session-error: the API answered 500', at: at('11:00') }],
      turns: [{ start: at('10:01'), until: at('10:04') }],
    })
  })

  it('of a Ticket the Run does not know is empty', () => {
    expect(runTicketPath(facts, 'e/99').attempts).toEqual([])
    expect(runTicketPath(facts, 'e/99').journal).toBeNull()
  })
})

// worfy-ticket-path ticket 02: Run history draws the row of Stages with arcs from the Stage spans it already
// has (stageRowOfSpans), not from the Ticket's events, which the screen does not get.
describe('the row of a Run’s Stage spans', () => {
  /** The Run's Stage spans of Ticket e/01, from `events` replayed in one Wave from 10:00 to 15:00. */
  function runSpans(events: readonly StageEventFact[], pipeline: readonly PipelineStage[] = WINDOWS) {
    const facts: RunFacts = {
      run: { id: 'run-2', startedAt: T('10:00'), stoppedAt: T('15:00'), live: false, outcome: 'ok' },
      now: T('15:00'),
      pipeline,
      waves: [{ number: 1, startedAt: T('10:00'), finishedAt: T('15:00'), tickets: ['e/01'] }],
      ticketEvents: events,
      work: [],
      retryCauses: [],
      waits: [],
      turns: [],
      lost: [],
      orchestratorMarks: [],
    }
    const spans = buildTimeline(facts).spans
    const ticket = spans.find((item) => item.kind === 'ticket' && item.links.ticket === 'e/01')!
    return { ticket, stages: spans.filter((item) => item.kind === 'stage' && item.parent === ticket.id) }
  }

  it('has the Stages, attempts, times and arcs of the path from the same events', () => {
    const { ticket, stages } = runSpans(BUMPY)
    const row = stageRowOfSpans(stages, ticket.outcome === 'ok')
    const path = bumpy()
    expect(row.stages.map((item) => [item.id, item.label, item.time, item.attempts])).toEqual(path.stages.map((item) => [item.id, item.label, item.time, item.attempts]))
    expect(row.arcs).toEqual(path.arcs)
    expect([row.returnCount, row.unknownReturns]).toEqual([4, 1])
    // The Ticket reached Done: no Stage is the one it stands on.
    expect(row.current).toBeNull()
  })

  it('of a Ticket that never went back has no arc, and its last Stage is the one it stands on', () => {
    const { ticket, stages } = runSpans([claimed('10:00'), prOpened('10:30'), ciStarted('10:30'), ciFinished('10:40')], DEFAULT_PIPELINE)
    const row = stageRowOfSpans(stages, ticket.outcome === 'ok')
    expect(row.stages.map((item) => [item.label, item.attempts])).toEqual([
      ['Implementing', 1],
      ['CI', 1],
      ['Agent review', 1],
    ])
    expect([row.arcs, row.returnCount, row.unknownReturns, row.current]).toEqual([[], 0, 0, 'agent-review'])
  })

  it('names a failure mark by its name, and a move back on the same head «reason unknown»', () => {
    // An agent's `review` failure sends it back to Implementing; a late red run of CI on the same head sends it
    // back from Agent review to CI with no new commit: the spans do not say why.
    const { stages } = runSpans(
      [claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'failure'), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:50'), ciFinished('11:00', 'failure')],
      DEFAULT_PIPELINE,
    )
    const row = stageRowOfSpans(stages, false)
    expect(row.arcs.map((arc) => [arc.fromLabel, arc.toLabel, arc.count, arc.reasons])).toEqual([
      ['Agent review', 'Implementing', 1, [{ label: 'review', count: 1 }]],
      ['Agent review', 'CI', 1, [{ label: REASON_UNKNOWN, count: 1 }]],
    ])
    expect(REASON_UNKNOWN).toBe('reason unknown')
    expect([row.returnCount, row.unknownReturns]).toEqual([2, 1])
    expect(row.current).toBe('ci')
  })

  it('names a `gate:` verdict commit by the Gate’s word, never by its text', () => {
    // As from-gate.ts reads a branch's reflog: the reason is the commit's subject after `gate: `.
    const gate = (hhmm: string, reason: string) => ({ ...mark(hhmm, 'review', 'failure', { reason }), source: 'git' as const })
    const { stages } = runSpans(
      [
        claimed('10:00'),
        prOpened('10:10'),
        ciStarted('10:10'),
        ciFinished('10:20'),
        gate('10:30', 'NARROW: REJECTED the parser drops a line'),
        push('10:40', 's2'),
        ciStarted('10:40'),
        ciFinished('10:50'),
        gate('11:00', 'REJECTED: tests are missing'),
      ],
      DEFAULT_PIPELINE,
    )
    const row = stageRowOfSpans(stages, false)
    expect(row.arcs.map((arc) => [arc.fromLabel, arc.toLabel, arc.reasons])).toEqual([['Agent review', 'Implementing', [{ label: 'Gate REJECTED', count: 2 }]]])
    expect(JSON.stringify(row)).not.toMatch(/parser|tests are missing/u)
  })

  it('marks a Stage approximate when its span covers Stages no source separates', () => {
    const { stages } = runSpans([claimed('10:00'), prOpened('10:30'), mark('11:00', 'review', 'success')], DEFAULT_PIPELINE)
    const row = stageRowOfSpans(stages, false)
    expect(row.stages.map((item) => [item.id, item.approx])).toEqual([
      ['implementing', true],
      ['ci', true],
      ['agent-review', false],
      ['gate-merge', false],
    ])
  })
})

// Review round 1 of ticket 02: the order of the Stages, the Gate's word of a `review` status, the target of an arc.
describe('the row of a Run’s Stage spans, round 1', () => {
  function runSpans(events: readonly StageEventFact[]) {
    const facts: RunFacts = {
      run: { id: 'run-3', startedAt: T('10:00'), stoppedAt: T('15:00'), live: false, outcome: 'ok' },
      now: T('15:00'),
      pipeline: DEFAULT_PIPELINE,
      waves: [{ number: 1, startedAt: T('10:00'), finishedAt: T('15:00'), tickets: ['e/01'] }],
      ticketEvents: events,
      work: [],
      retryCauses: [],
      waits: [],
      turns: [],
      lost: [],
      orchestratorMarks: [],
    }
    const spans = buildTimeline(facts).spans
    const ticket = spans.find((item) => item.kind === 'ticket' && item.links.ticket === 'e/01')!
    return { ticket, spans, stages: spans.filter((item) => item.kind === 'stage' && item.parent === ticket.id) }
  }
  /** A Ticket a resumed Run takes over in Agent review: its claim, PR and CI came before the Wave started at 10:00. */
  const BEFORE_THE_WAVE = [claimed('09:00'), prOpened('09:10'), ciStarted('09:10'), ciFinished('09:20')]

  it('keeps the Pipeline order for a Ticket a resumed Run picks up in Agent review: the Stage gone back to stands before', () => {
    const { ticket, spans } = runSpans([...BEFORE_THE_WAVE, mark('10:30', 'review', 'failure', { gate: 'REJECTED', reason: 'REJECTED comment' }), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:50')])
    const row = stageRowOfTicket(ticket, spans)
    expect(row.stages.map((item) => [item.id, item.attempts])).toEqual([
      ['implementing', 1],
      ['ci', 1],
      ['agent-review', 2],
    ])
    expect(row.arcs.map((arc) => [arc.from, arc.to, arc.reasons])).toEqual([['agent-review', 'implementing', [{ label: 'Gate REJECTED', count: 1 }]]])
  })

  it('names the Gate’s word of a `review` status on the head, as the path does', () => {
    // A `review` status that agrees with the Gate's last word (from-github.ts): a mark with `gate` and no reason.
    const events = [claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'failure', { gate: 'REJECTED' }), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:50')]
    const { ticket, spans, stages } = runSpans(events)
    expect(stages.find((item) => item.outcome === 'rejected')?.reason).toBe('Gate REJECTED')
    const row = stageRowOfTicket(ticket, spans)
    const path = ticketPath({ ticket: 'e/01', events, pipeline: DEFAULT_PIPELINE, now: T('15:00') })
    expect(row.arcs).toEqual(path.arcs)
    expect(row.arcs[0]?.reasons).toEqual([{ label: 'Gate REJECTED', count: 1 }])
  })

  it('lands an arc on the Stage gone back to, though the Ticket left it in the same second', () => {
    // A review failure and a push in the same second: Implementing #2 lasts no time and has no span.
    const { ticket, spans } = runSpans([claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'failure'), push('10:30', 's2'), ciStarted('10:30'), ciFinished('10:40')])
    const row = stageRowOfTicket(ticket, spans)
    expect(row.arcs.map((arc) => [arc.fromLabel, arc.toLabel, arc.count])).toEqual([['Agent review', 'Implementing', 1]])
    expect(row.stages.map((item) => [item.id, item.attempts])).toEqual([
      ['implementing', 1],
      ['ci', 2],
      ['agent-review', 2],
    ])
  })

  it('gives a Stage that only a return reached, for no time, its box: no time, one attempt per return', () => {
    const { ticket, spans } = runSpans([...BEFORE_THE_WAVE, mark('10:30', 'review', 'failure'), push('10:30', 's2'), ciStarted('10:30'), ciFinished('10:40')])
    const row = stageRowOfTicket(ticket, spans)
    expect(row.stages.map((item) => [item.id, item.label, item.time, item.attempts])).toEqual([
      ['implementing', 'Implementing', 0, 1],
      ['ci', 'CI', 10 * 60_000, 1],
      ['agent-review', 'Agent review', 30 * 60_000 + 4 * 60 * 60_000 + 20 * 60_000, 2],
    ])
    expect(row.arcs.map((arc) => [arc.from, arc.to])).toEqual([['agent-review', 'implementing']])
    // The spans carry no check event: no Stage of the row counts CI runs.
    expect(row.stages.map((item) => item.ci)).toEqual([null, null, null])
  })

  it('lands a move back by a new commit on the Stage its span names', () => {
    // Approved by the Gate, then a new commit: from Gate & merge back to CI.
    const { ticket, spans } = runSpans([claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'success'), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:50')])
    const row = stageRowOfTicket(ticket, spans)
    expect(row.arcs.map((arc) => [arc.from, arc.to, arc.reasons])).toEqual([['gate-merge', 'ci', [{ label: NEW_COMMIT_REASON, count: 1 }]]])
  })

  it('knows a Stage a move back names, though no span of the Run covers it, and puts it in the Pipeline’s place', () => {
    // A resumed Run picks the Ticket up in Agent review; a new commit sends it back to CI, which passes in no time.
    const events = [...BEFORE_THE_WAVE, mark('10:30', 'review', 'success'), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:40'), mark('11:00', 'review', 'success')]
    const { ticket, spans } = runSpans(events)
    expect(spans.some((item) => item.kind === 'stage' && item.stages.includes('ci'))).toBe(false)
    const row = stageRowOfTicket(ticket, spans)
    expect(row.arcs.map((arc) => [arc.from, arc.to, arc.toLabel])).toEqual([['gate-merge', 'ci', 'CI']])
    expect(row.stages.map((item) => [item.id, item.label, item.time, item.attempts])).toEqual([
      ['ci', 'CI', 0, 1],
      ['agent-review', 'Agent review', 30 * 60_000 + 20 * 60_000, 2],
      ['gate-merge', 'Gate & merge', 10 * 60_000 + 4 * 60 * 60_000, 2],
    ])
  })

  it('lands a move back whose span names no Stage on the first Stage of the span after it', () => {
    // A new commit from Gate & merge back to CI; stagesOf always writes `back to <Stage>`, so the span is changed here:
    // no reason on the move back, and the span after it covering CI and Agent review, as one with no CI event would.
    const { ticket, spans } = runSpans([claimed('10:00'), prOpened('10:10'), ciStarted('10:10'), ciFinished('10:20'), mark('10:30', 'review', 'success'), push('10:40', 's2'), ciStarted('10:40'), ciFinished('10:50')])
    const back = spans.find((item) => item.kind === 'stage' && item.outcome === 'stopped')!
    const after = spans.find((item) => item.kind === 'stage' && item.start === back.until)!
    expect(after.stages).toEqual(['ci'])
    const changed = spans.map((item) => (item === back ? { ...item, reason: null } : item === after ? { ...item, name: 'CI + Agent review', stages: ['ci', 'agent-review'] } : item))
    expect(stageRowOfTicket(ticket, changed).arcs.map((arc) => [arc.from, arc.to])).toEqual([['gate-merge', 'ci']])
  })
})

describe('the module', () => {
  it('imports neither Node nor the DOM', () => {
    const source = readFileSync(join(__dirname, '../../src/shared/flight-recorder/ticket-path.ts'), 'utf8')
    const imports = [...source.matchAll(/from '([^']+)'/gu)].map((match) => match[1])
    for (const name of imports) {
      expect(builtinModules.includes(name ?? '') || (name ?? '').startsWith('node:')).toBe(false)
      expect(name).not.toMatch(/react|electron/u)
    }
    expect(source).not.toMatch(/\b(?:document|window)\./u)
  })
})
