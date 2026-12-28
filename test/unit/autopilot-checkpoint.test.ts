// The checkpoint of an Autopilot Run read from its journal (worfy-continuity ticket 02,
// src/shared/autopilot/checkpoint.ts): the fixtures of test/fixtures/autopilot-faults/ — a Run suspended in the
// middle of a Wave, in the Limits wait, in the Start window wait, killed without an end, killed with a torn last
// line, discarded, force-stopped — each with the state it holds and whether it is cut off; a Run over a queue
// with every kind the checkpoint reads; what a Project's journals leave resumable, in order.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { leftOvers, readCheckpoint, runCheckpoint, type RunCheckpoint } from '../../src/shared/autopilot/checkpoint'
import { formatJournalLine, parseJournal, type JournalEvent, type JournalEventFields, type TicketStatusState } from '../../src/shared/autopilot/journal'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'autopilot-faults')
const RUN = '2026-11-03T10-00-00-000Z-a1b2c3'

const fixture = (name: string, file = 'run-1.jsonl'): string => readFileSync(join(FIXTURES, name, file), 'utf8')
const read = (name: string, file?: string): RunCheckpoint => {
  const checkpoint = readCheckpoint(fixture(name, file))
  if (checkpoint === null) throw new Error(`no line of ${name} reads`)
  return checkpoint
}

/** What the Runs leave on each Epic, that of the last one first, without the claims they know: those are of autopilot-claims.test.ts. */
const allLeft = (runs: Parameters<typeof leftOvers>[0]) =>
  leftOvers(runs).map((each) => {
    const left = { ...each }
    delete left.claims
    return left
  })
/** What they leave on the Epic of the last one. */
const resumableAfter = (runs: Parameters<typeof leftOvers>[0]) => allLeft(runs)[0] ?? null

/** The checkpoint of every fixture of Wave 1 (01, 02): the same start, the same Wave. */
const WAVE_1 = {
  run: RUN,
  project: 'demo-000000a4',
  first: 'demo',
  epic: 'demo',
  epics: ['demo'],
  finished: [],
  tickets: null,
  vendor: 'claude',
  autoApproval: 'off',
  wave: 1,
  retry: null,
  ladder: [],
  others: [],
} as const

describe('runCheckpoint over the fixtures', () => {
  it('a Run suspended in the middle of a Wave: both Tickets in work, no wait, cut off after the quit', () => {
    expect(read('suspended-mid-wave')).toEqual({
      ...WAVE_1,
      mode: null,
      inWork: ['01', '02'],
      noWaveSince: false,
      waiting: null,
      stopping: null,
      stoppingLeft: null,
      edits: { add: [], remove: [] },
      stopped: null,
      cutOff: { after: 'quit', at: '2026-11-03T10:00:20.000Z' },
      unknownSideEffects: [],
      included: [],
      unheld: [],
      given: [],
      carried: [],
      held: [],
      resumable: [],
      // Its run-suspended does not say that the statuses were read then: the Wave may have claimed them anew.
      claims: [],
      skipped: 0,
    })
  })

  it('a Run suspended in the Limits wait: the wait and its until stay, cut off after the update', () => {
    expect(read('suspended-limits-wait')).toMatchObject({
      ...WAVE_1,
      inWork: ['01', '02'],
      waiting: { kind: 'limits', until: '2026-11-03T12:00:00.000Z' },
      stopped: null,
      cutOff: { after: 'update', at: '2026-11-03T10:00:30.000Z' },
      resumable: [],
    })
  })

  it('a Run suspended in the Start window wait between Waves: no Ticket in work, cut off after the shutdown', () => {
    expect(read('suspended-start-window')).toMatchObject({
      ...WAVE_1,
      mode: 'start-window',
      inWork: [],
      waiting: { kind: 'start-window', until: '2026-11-03T22:00:00.000Z' },
      stopped: null,
      cutOff: { after: 'shutdown', at: '2026-11-03T10:00:40.000Z' },
      resumable: [],
    })
  })

  it('a Run killed without an end: cut off by a crash at its last line', () => {
    expect(read('killed-no-end')).toMatchObject({
      ...WAVE_1,
      inWork: ['01', '02'],
      waiting: null,
      stopped: null,
      cutOff: { after: 'crash', at: '2026-11-03T10:00:06.000Z' },
      resumable: [],
      skipped: 0,
    })
  })

  it('a Run killed with a torn last line: the lines before it read, the torn one is counted', () => {
    expect(read('killed-torn-last')).toMatchObject({ ...WAVE_1, inWork: ['01', '02'], stopped: null, cutOff: { after: 'crash', at: '2026-11-03T10:00:06.000Z' }, resumable: [], skipped: 1 })
  })

  it('a Run discarded after it was cut off: not cut off any more, its Wave in work resumable as after a Force stop', () => {
    expect(read('discarded')).toMatchObject({
      ...WAVE_1,
      stopped: { reason: 'discarded', tickets: ['01', '02'], at: '2026-11-03T10:00:50.000Z' },
      cutOff: null,
      resumable: ['01', '02'],
    })
  })

  it('a Force stop: the Tickets of the interrupted Wave resumable', () => {
    expect(read('force-stopped')).toMatchObject({ ...WAVE_1, stopped: { reason: 'user-force-stop', tickets: ['01', '02'] }, cutOff: null, resumable: ['01', '02'] })
  })

  it('stops that leave nothing: turn-error, a graceful Stop', () => {
    expect(read('api-500')).toMatchObject({ stopped: { reason: 'turn-error', tickets: [] }, cutOff: null, resumable: [] })
    expect(read('api-500', 'run-2.jsonl')).toMatchObject({ wave: 0, stopped: { reason: 'user-stop' }, cutOff: null, resumable: [] })
  })

  it('reads nothing from a file without a readable line', () => {
    expect(readCheckpoint('')).toBeNull()
    expect(readCheckpoint('{"torn":')).toBeNull()
  })
})

// ── Lines made here ──────────────────────────────────────────────────────────

const QUEUE_RUN = '2026-11-04T08-00-00-000Z-0c0ffe'
let second = 0
/** A line of the queue run, a second after the one before, written and read back as the journal does. */
const line = (epic: string, fields: JournalEventFields): string =>
  formatJournalLine({ at: new Date(Date.UTC(2026, 10, 4, 8, 0, second++)).toISOString(), run: QUEUE_RUN, project: 'worfy-1a2b3c4d', epic, ...fields } as JournalEvent)
const events = (text: string): JournalEvent[] => parseJournal(text).events

describe('runCheckpoint, line by line', () => {
  it('reads the queue, the start, the Wave, the retry, the ladder and a continuation after a suspension', () => {
    second = 0
    const text = [
      line('alpha', { kind: 'run-started', epics: ['alpha', 'beta', 'gamma'], mode: 'budget-aware', vendor: 'codex', autoApproval: 'shadow', by: 'tool' }),
      line('alpha', { kind: 'wave-started', wave: 1, tickets: ['01'] }),
      line('alpha', { kind: 'wave-finished', wave: 1, tickets: ['01'] }),
      line('alpha', { kind: 'queue-changed', added: ['delta'], removed: ['gamma'] }),
      line('gamma', { kind: 'epic-finished', outcome: 'removed' }),
      line('alpha', { kind: 'epic-finished', outcome: 'no-tickets' }),
      line('beta', { kind: 'epic-started', index: 2, of: 3 }),
      line('beta', { kind: 'wave-started', wave: 1, tickets: ['03', '04', '05'] }),
      line('beta', { kind: 'ticket-status', ticket: '03', state: 'claimed' }),
      line('beta', { kind: 'ticket-status', ticket: '04', state: 'done' }),
      line('beta', { kind: 'ticket-status', ticket: '05', state: 'blocked' }),
      line('beta', { kind: 'ticket-status', ticket: '05', state: 'claimed' }),
      line('beta', { kind: 'wave-finished', wave: 1, tickets: ['03', '04', '05'] }),
      line('beta', { kind: 'ticket-continued', ticket: '03', attempt: 1, of: 2, cause: 'wave-unfinished' }),
      line('beta', { kind: 'wave-started', wave: 2, tickets: ['03', '06'], continuation: { attempt: 1, of: 2, cause: 'wave-unfinished' } }),
      line('beta', { kind: 'turn-retry', attempt: 1, of: 5, error: 'api-500', message: 'API Error: 500', until: '2026-11-04T08:05:00.000Z' }),
      line('beta', { kind: 'resumed' }),
      line('beta', { kind: 'turn-retry', attempt: 2, of: 5, error: 'api-500', message: 'API Error: 500', until: '2026-11-04T08:07:00.000Z' }),
      line('beta', { kind: 'run-suspended', cause: 'update', wave: 2, tickets: ['03', '06'], wait: { kind: 'retry', until: '2026-11-04T08:07:00.000Z' } }),
      line('beta', { kind: 'run-continued', after: 'update' }),
      line('beta', { kind: 'ticket-set-aside', ticket: '06', cause: 'no-progress', attempts: 2 }),
    ].join('')
    const checkpoint = runCheckpoint(events(text))
    expect(checkpoint).toEqual({
      run: QUEUE_RUN,
      project: 'worfy-1a2b3c4d',
      first: 'alpha',
      epic: 'beta',
      epics: ['alpha', 'beta', 'delta'],
      finished: [
        { epic: 'gamma', outcome: 'removed' },
        { epic: 'alpha', outcome: 'no-tickets' },
      ],
      tickets: null,
      mode: 'budget-aware',
      vendor: 'codex',
      autoApproval: 'shadow',
      wave: 2,
      inWork: ['03', '06'],
      noWaveSince: true,
      // The suspension does not end the wait for the retry: it goes on to its until after the restart.
      waiting: { kind: 'retry', until: '2026-11-04T08:07:00.000Z' },
      retry: { attempt: 2, of: 5 },
      ladder: [
        { epic: 'beta', ticket: '03', continued: 1, setAside: false },
        { epic: 'beta', ticket: '06', continued: 0, setAside: true },
      ],
      edits: { add: [], remove: [] },
      stopping: null,
      stoppingLeft: null,
      stopped: null,
      // Continued after the update, and killed since: no end, and no run-suspended after the run-continued.
      cutOff: { after: 'crash', at: '2026-11-04T08:00:20.000Z' },
      unknownSideEffects: [],
      included: [],
      unheld: [],
      given: [],
      carried: [],
      held: [],
      resumable: [],
      others: [],
      claims: [],
      skipped: 0,
    })
  })

  it('opens and closes the waits: limits-hit, budget-stop, a bare waiting-until, resumed; a quota hit opens none', () => {
    second = 0
    const start = line('alpha', { kind: 'run-started' })
    const wait = (lines: string[]) => runCheckpoint(events(start + lines.join('')))?.waiting
    expect(wait([line('alpha', { kind: 'limits-hit', window: null, resetsAt: null })])).toEqual({ kind: 'limits', until: null })
    expect(wait([line('alpha', { kind: 'limits-hit', window: null, resetsAt: null }), line('alpha', { kind: 'waiting-until', until: '2026-11-04T09:00:00.000Z' })])).toEqual({ kind: 'limits', until: '2026-11-04T09:00:00.000Z' })
    expect(wait([line('alpha', { kind: 'waiting-until', until: '2026-11-04T09:00:00.000Z' })])).toEqual({ kind: 'limits', until: '2026-11-04T09:00:00.000Z' })
    expect(wait([line('alpha', { kind: 'budget-stop', cause: 'five-hour', share: 0.1, used: 0.05, need: 0.02, until: '2026-11-04T10:00:00.000Z', text: 'The 5-hour window is full' })])).toEqual({ kind: 'budget', until: '2026-11-04T10:00:00.000Z' })
    expect(wait([line('alpha', { kind: 'waiting-until', until: '2026-11-04T09:00:00.000Z' }), line('alpha', { kind: 'resumed' })])).toBeNull()
    expect(wait([line('alpha', { kind: 'limits-hit', window: null, resetsAt: null, reason: 'quota', message: 'usageLimitExceeded' })])).toBeNull()
    expect(wait([line('alpha', { kind: 'turn-retry', attempt: 1, of: 5, error: 'api-500', message: 'x', until: '2026-11-04T09:00:00.000Z' }), line('alpha', { kind: 'retry-refused', reason: 'cap' })])).toBeNull()
  })

  it('a run-suspended that is not the last line still cuts the Run off; a run-stopped after it ends the Run', () => {
    second = 0
    const start = line('alpha', { kind: 'run-started' })
    const suspended = line('alpha', { kind: 'run-suspended', cause: 'quit', wave: 0, tickets: [], wait: null })
    const tasks = line('alpha', { kind: 'background-tasks', tasks: [] })
    expect(runCheckpoint(events(start + suspended + tasks))?.cutOff).toEqual({ after: 'quit', at: '2026-11-04T08:00:01.000Z' })
    expect(runCheckpoint(events(start + suspended + line('alpha', { kind: 'run-stopped', reason: 'discarded' })))?.cutOff).toBeNull()
    // A wait of a shape this build does not know reads as none; the line stays.
    const odd = JSON.stringify({ ...JSON.parse(suspended) as object, wait: { kind: 'restart', until: null } })
    expect(parseJournal(`${start}${odd}\n`).events.at(-1)).toMatchObject({ kind: 'run-suspended', wait: null })
  })
})

describe('what a person asked before the restart (worfy-polish ticket 315)', () => {
  const start = line('alpha', { kind: 'run-started', epics: ['alpha', 'beta'] })
  const stopping = line('alpha', { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01'], inWork: ['01'] })
  const suspended = line('alpha', { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01'], wait: null })
  const continued = line('alpha', { kind: 'run-continued', after: 'quit' })
  const stopped = line('alpha', { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01'] })
  const read = (...lines: string[]) => runCheckpoint(events(start + lines.join('')))

  it('a Stop is asked until the Run goes on: with a run-suspended after it, and after a crash without one', () => {
    expect(read()?.stopping).toBeNull()
    expect(read(stopping)).toMatchObject({ stopping: 'user-stop', stopped: null, cutOff: { after: 'crash' } })
    expect(read(stopping, suspended)).toMatchObject({ stopping: 'user-stop', stopped: null, cutOff: { after: 'quit' } })
    // The version before went on all the same: what cuts the Run off next is not the old Stop.
    expect(read(stopping, suspended, continued)).toMatchObject({ stopping: null, cutOff: { after: 'crash' } })
  })

  it('the Tickets the line of the Stop leaves to the next Run; none in a journal of a build before that field, nor once the Run went on (worfy-polish 499)', () => {
    const left = line('alpha', { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: [], inWork: [], left: ['01'] })
    expect(read(left)).toMatchObject({ stopping: 'user-stop', stoppingLeft: ['01'], resumable: [] })
    expect(read(stopping)?.stoppingLeft).toBeNull()
    expect(read(left, suspended, continued)).toMatchObject({ stopping: null, stoppingLeft: null })
  })

  it('a Ticket of that line whose status changed after it is not among them: it is done, or somebody has claimed it (worfy-polish 509)', () => {
    const left = line('alpha', { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: [], inWork: [], left: ['01', '02'] })
    const claimed = (ticket: string, statusAt: string) => line('alpha', { kind: 'ticket-status', ticket, state: 'claimed', statusAt })
    const before = claimed('01', '2026-11-05T10:00Z') + claimed('02', '2026-11-05T10:00Z')
    for (const after of [line('alpha', { kind: 'ticket-status', ticket: '01', state: 'done' }), claimed('01', '2026-11-05T10:30Z')]) expect(read(before, left, after), after).toMatchObject({ stopping: 'user-stop', stoppingLeft: ['02'] })
    expect(read(before, left)?.stoppingLeft).toEqual(['01', '02'])
    // None of them is left, which is not a line that names no list.
    const each = ['01', '02'].map((ticket) => claimed(ticket, '2026-11-05T10:30Z'))
    expect(read(before, left, ...each)?.stoppingLeft).toEqual([])
    expect(read(before, stopping, ...each)?.stoppingLeft).toBeNull()
  })

  it('a run-suspended after the run-stopped, as the version before wrote it at a quit during a Force stop: the Run has ended', () => {
    expect(read(stopped, suspended)).toMatchObject({ stopped: { reason: 'user-force-stop' }, cutOff: null, resumable: ['01'] })
    expect(read(stopped, suspended, continued)).toMatchObject({ stopped: null, cutOff: { after: 'crash' } })
  })

  it('the changes of the queue that wait: the last line says them all, until the queue changes; a continuation alone makes none', () => {
    const edited = (add: string[], remove: string[]) => line('alpha', { kind: 'queue-edited', add, remove })
    expect(read(edited(['gamma'], []), edited(['gamma'], ['beta']), suspended, continued)).toMatchObject({ epics: ['alpha', 'beta'], edits: { add: ['gamma'], remove: ['beta'] } })
    expect(read(edited(['gamma'], []), edited([], []))?.edits).toEqual({ add: [], remove: [] })
    expect(read(edited([], ['beta']), line('alpha', { kind: 'queue-changed', removed: ['beta'] }))).toMatchObject({ epics: ['alpha'], edits: { add: [], remove: [] } })
  })

  it('the next Epic began: an edit from before it is over, though the build that went on did not know its line', () => {
    const edited = line('alpha', { kind: 'queue-edited', add: [], remove: ['beta'] })
    const moved = line('alpha', { kind: 'epic-finished', outcome: 'done' }) + line('beta', { kind: 'epic-started', index: 2, of: 2 })
    expect(read(edited, suspended, continued, moved)).toMatchObject({ epic: 'beta', epics: ['alpha', 'beta'], edits: { add: [], remove: [] } })
  })

  it('the window of a wait for the Limits, as its waiting-until names it', () => {
    expect(read(line('alpha', { kind: 'waiting-until', until: '2026-11-04T09:00:00.000Z', window: 'seven_day' }))?.waiting).toMatchObject({ window: 'seven_day' })
  })

  it('a wait after a passing 429, which took a retry over: a wait of its own, with no window and never far (worfy-polish ticket 419)', () => {
    const retry = line('alpha', { kind: 'turn-retry', attempt: 1, of: 5, error: 'api-500', message: 'API Error: 500', until: '2026-11-04T08:05:00.000Z' })
    const passing = line('alpha', { kind: 'waiting-until', until: '2026-11-04T08:30:00.000Z', cause: 'rate-limited', message: 'Rate limited' })
    expect(read(retry, passing)?.waiting).toEqual({ kind: 'limits', until: '2026-11-04T08:30:00.000Z', rateLimited: true })
    expect(read(retry, passing, line('alpha', { kind: 'resumed' }))?.waiting).toBeNull()
  })

  it('a far wait for the Limits: by its line, and by its times in a journal of the version before', () => {
    const raw = (at: string, fields: Record<string, unknown>) => `${JSON.stringify({ at, run: QUEUE_RUN, project: 'worfy-1a2b3c4d', epic: 'alpha', ...fields })}\n`
    const hit = raw('2026-11-04T08:00:00.000Z', { kind: 'limits-hit', window: 'seven_day', resetsAt: null })
    const until = (at: string, far?: true, said = '2026-11-04T08:00:00.000Z') => hit + raw(said, { kind: 'waiting-until', until: at, ...(far === undefined ? {} : { far }) })
    expect(read(until('2026-11-05T08:00:00.000Z'))?.waiting).toEqual({ kind: 'limits', until: '2026-11-05T08:00:00.000Z' })
    expect(read(until('2026-11-05T08:00:00.001Z'))?.waiting).toEqual({ kind: 'limits', until: '2026-11-05T08:00:00.001Z', far: true })
    expect(read(until('2026-11-04T20:00:00.000Z', true), suspended, continued)?.waiting).toEqual({ kind: 'limits', until: '2026-11-04T20:00:00.000Z', far: true })
    // Still used up after the wait, it waits once more: the time counts from that line, not from the refusal hours before.
    expect(read(until('2026-11-05T09:00:00.000Z', undefined, '2026-11-04T18:00:00.000Z'))?.waiting).toEqual({ kind: 'limits', until: '2026-11-05T09:00:00.000Z' })
    // Only the Limits' wait can be far: the wait for the Start window is not given up.
    expect(read(hit, line('alpha', { kind: 'start-window', reason: 'outside', until: '2026-11-09T08:00:00.000Z', text: 'x' }), line('alpha', { kind: 'waiting-until', until: '2026-11-09T08:00:00.000Z' }))?.waiting).toEqual({ kind: 'start-window', until: '2026-11-09T08:00:00.000Z' })
  })
})

describe('a continuation that was refused (worfy-polish ticket 287)', () => {
  const start = line('demo', { kind: 'run-started' })
  const cutAt = '2026-11-03T05:00:00.000Z'
  const refused = line('demo', { kind: 'run-continued', after: 'quit' }) + line('demo', { kind: 'continue-refused', after: 'quit', cutAt, message: 'on Studio' })

  it('leaves the Run cut off at the time and by the cause of the line, also after a later line of a mark', () => {
    expect(runCheckpoint(events(start + refused))?.cutOff).toEqual({ after: 'quit', at: cutAt })
    expect(runCheckpoint(events(start + refused + line('demo', { kind: 'side-effects-checked', ticket: '01' })))?.cutOff).toEqual({ after: 'quit', at: cutAt })
  })

  it('is over once the Run goes on: a crash after that is a cut of its own; a Discard ends the Run', () => {
    const last = line('demo', { kind: 'run-continued', after: 'quit' })
    expect(runCheckpoint(events(start + refused + last))?.cutOff).toEqual({ after: 'crash', at: events(last)[0]!.at })
    expect(runCheckpoint(events(start + refused + line('demo', { kind: 'run-stopped', reason: 'discarded' })))?.cutOff).toBeNull()
  })
})

describe('a Run that went on after a restart and stopped before it sent a Wave (worfy-polish ticket 323)', () => {
  const wave = (n: number, tickets: string[]) => line('demo', { kind: 'wave-started', wave: n, tickets })
  const continued = [
    line('demo', { kind: 'run-started' }),
    wave(1, ['01', '02']),
    line('demo', { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null }),
    line('demo', { kind: 'run-continued', after: 'quit' }),
  ]
  const stopped = (reason: string, tickets?: string[]) => line('demo', { kind: 'run-stopped', reason, ...(tickets === undefined ? {} : { tickets }) })
  const read = (...lines: string[]) => runCheckpoint(events([...continued, ...lines].join('')))

  it('leaves the Tickets its run-stopped names, whatever ended it', () => {
    for (const reason of ['user-stop', 'start-cancelled', 'limits-timeout', 'turn-error', 'no-ready-wave']) {
      expect(read(stopped(reason, ['01', '02'])), reason).toMatchObject({ noWaveSince: true, cutOff: null, resumable: ['01', '02'] })
    }
    expect(resumableAfter([events([...continued, stopped('user-stop', ['01', '02'])].join(''))])).toEqual({ epic: 'demo', resumable: ['01', '02'] })
  })

  it('not the ones it stopped on, nor a marked one; a line of a build before the ticket names none', () => {
    for (const reason of ['blocked-tickets', 'waits-owner']) expect(read(stopped(reason, ['03']))?.resumable, reason).toEqual([])
    expect(read(line('demo', { kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] }), stopped('user-stop', ['01', '02']))?.resumable).toEqual(['02'])
    expect(read(stopped('user-stop'))?.resumable).toEqual([])
  })

  // A Stop names Tickets only when nobody works on them (run.ts, cutOffWave), so its names hold after a Wave too (worfy-polish 493).
  it('leaves none once it has sent a Wave or begun the next Epic, nor does a Run no restart cut off', () => {
    for (const end of [stopped('user-stop'), stopped('turn-error', ['01', '02'])]) expect(read(wave(2, ['01', '02']), end)).toMatchObject({ noWaveSince: false, resumable: [] })
    expect(read(line('beta', { kind: 'epic-started', index: 2, of: 2 }), line('beta', { kind: 'run-stopped', reason: 'user-stop', tickets: ['01'] }))).toMatchObject({ epic: 'beta', noWaveSince: false })
    for (const end of [stopped('user-stop'), stopped('turn-error', ['01', '02'])]) expect(runCheckpoint(events(continued[0]! + continued[1]! + end))).toMatchObject({ noWaveSince: false, resumable: [] })
  })
})

describe('a Run that stopped while a continuation waited to go (worfy-polish ticket 444)', () => {
  const start = line('demo', { kind: 'run-started' }) + line('demo', { kind: 'wave-started', wave: 1, tickets: ['01', '02'] })
  const asked = (cause: 'wave-unfinished' | 'no-progress') => line('demo', { kind: 'ticket-continued', ticket: '01', attempt: 1, of: 2, cause })
  const stopped = (reason: string) => line('demo', { kind: 'run-stopped', reason, tickets: ['01'] })
  const read = (...lines: string[]) => runCheckpoint(events(start + lines.join('')))

  it('leaves the Ticket its run-stopped names, whatever ended it; not the ones it stopped on', () => {
    for (const reason of ['user-stop', 'user-force-stop', 'session-error', 'session-closed', 'send-failed']) expect(read(asked('wave-unfinished'), stopped(reason))?.resumable, reason).toEqual(['01'])
    expect(read(asked('wave-unfinished'), stopped('blocked-tickets'))?.resumable).toEqual([])
  })

  it('a red main stopped the Run before it asked the continuation: leaves the Ticket its run-stopped names; a line of a build before ticket 484 names none', () => {
    expect(read(stopped('main-red'))).toMatchObject({ noWaveSince: false, resumable: ['01'] })
    expect(read(line('demo', { kind: 'run-stopped', reason: 'main-red' }))?.resumable).toEqual([])
  })

  it('a Stop clicked while the Run read that main is red: the same, but for a Ticket with unknown side effects; one that names none leaves none (worfy-polish ticket 493)', () => {
    expect(read(stopped('user-stop'))).toMatchObject({ noWaveSince: false, resumable: ['01'] })
    expect(read(line('demo', { kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] }), stopped('user-stop'))?.resumable).toEqual([])
    expect(read(line('demo', { kind: 'run-stopped', reason: 'user-stop' }))?.resumable).toEqual([])
  })

  it('no more once the continuation has gone, and never for a Wave that came back the same: its Tickets are open', () => {
    expect(read(asked('wave-unfinished'), line('demo', { kind: 'wave-started', wave: 2, tickets: ['01'] }), stopped('turn-error'))?.resumable).toEqual([])
    expect(read(asked('no-progress'), stopped('turn-error'))?.resumable).toEqual([])
  })
})

describe('the Tickets held for a live background task (worfy-polish tickets 503, 508)', () => {
  const wave = (n: number, tickets: string[], held?: string[]) => line('demo', { kind: 'wave-started', wave: n, tickets, ...(held === undefined ? {} : { held }) })
  const finished = (n: number, tickets: string[]) => line('demo', { kind: 'wave-finished', wave: n, tickets })
  const stopped = (held?: string[], reason = 'no-ready-wave') => line('demo', { kind: 'run-stopped', reason, ...(held === undefined ? {} : { held }) })
  const read = (...lines: string[]) => runCheckpoint(events(line('demo', { kind: 'run-started' }) + lines.join('')))

  it('are those of the last Wave: one that takes such a Ticket ends its hold', () => {
    expect(read(wave(1, ['02'], ['01', '03']), finished(1, ['02']), stopped())).toMatchObject({ held: ['01', '03'], resumable: ['01', '03'] })
    expect(read(wave(1, ['02'], ['01', '03']), finished(1, ['02']), wave(2, ['01'], ['03']), stopped())).toMatchObject({ held: ['03'], resumable: ['03'] })
    expect(read(wave(1, ['02'], ['01']), finished(1, ['02']), wave(2, ['01']), stopped())).toMatchObject({ held: [], resumable: [] })
  })

  it('are those of the run-stopped when it names them, with any reason; one without them leaves what the last Wave held', () => {
    expect(read(wave(1, ['01', '02']), stopped(['01']))).toMatchObject({ held: ['01'], resumable: ['01'] })
    expect(read(wave(1, ['01', '02']), line('demo', { kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['03'], held: ['01'] }))?.resumable).toEqual(['01'])
    expect(read(wave(1, ['02'], ['01', '03']), stopped(['03']))?.resumable).toEqual(['03'])
    expect(read(wave(1, ['02'], ['01']), stopped())?.resumable).toEqual(['01'])
  })

  it('are those of the run-stopping when the crash came before the run-stopped, or when that one is written without them (worfy-polish ticket 508)', () => {
    const stopping = (more: object) => line('demo', { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: [], inWork: [], ...more })
    expect(read(wave(1, ['01']), stopping({ held: ['01'] }))).toMatchObject({ stopping: 'user-stop', held: ['01'], resumable: [] })
    expect(read(wave(1, ['01']), stopping({ held: ['01'] }), stopped())).toMatchObject({ held: ['01'], resumable: ['01'] })
    expect(read(wave(1, ['02'], ['01']), stopping({}), stopped())?.resumable).toEqual(['01'])
  })

  it('a run-stopped whose `held` does not read stays the end of the Run', () => {
    expect(read(wave(1, ['01']), line('demo', { kind: 'run-stopped', reason: 'no-ready-wave', held: ['01'] }).replace('"held":["01"]', '"held":"x"'))).toMatchObject({ stopped: { reason: 'no-ready-wave' }, cutOff: null, skipped: 0, held: [] })
  })
})

describe('when a crashed Run was last alive (worfy-polish ticket 444)', () => {
  const journal = events(line('demo', { kind: 'run-started' }) + line('demo', { kind: 'waiting-until', until: '2026-11-04T08:00:00.000Z' }))
  const lineAt = journal.at(-1)!.at
  const after = new Date(Date.parse(lineAt) + 3 * 3_600_000).toISOString()
  const cutOff = (aliveAt: string | null, more: JournalEvent[] = []) => runCheckpoint([...journal, ...more], { aliveAt })?.cutOff

  it('the later of its last line and its mark', () => {
    expect(cutOff(after)).toEqual({ after: 'crash', at: after })
    expect(cutOff(new Date(Date.parse(lineAt) - 1).toISOString())).toEqual({ after: 'crash', at: lineAt })
    expect(cutOff(null)).toEqual({ after: 'crash', at: lineAt })
  })

  it('the mark says nothing of a Run that was suspended, or stopped', () => {
    const suspended = events(line('demo', { kind: 'run-suspended', cause: 'quit', wave: 0, tickets: [], wait: null }))
    expect(cutOff(after, suspended)).toEqual({ after: 'quit', at: suspended[0]!.at })
    expect(cutOff(after, events(line('demo', { kind: 'run-stopped', reason: 'user-stop' })))).toBeNull()
  })
})

describe('parseJournal and a later build', () => {
  it('skips a line of a kind it does not know and counts it, the lines around it read (risk 7)', () => {
    second = 0
    const start = line('alpha', { kind: 'run-started' })
    const later = JSON.stringify({ at: '2026-11-04T08:00:05.000Z', run: QUEUE_RUN, project: 'worfy-1a2b3c4d', epic: 'alpha', kind: 'run-teleported', where: 'mars' })
    const stopped = line('alpha', { kind: 'run-stopped', reason: 'user-stop' })
    const parsed = parseJournal(`${start}${later}\n${stopped}`)
    expect(parsed.skipped).toBe(1)
    expect(parsed.events.map((event) => event.kind)).toEqual(['run-started', 'run-stopped'])
    expect(readCheckpoint(`${start}${later}\n${stopped}`)).toMatchObject({ stopped: { reason: 'user-stop' }, cutOff: null, skipped: 1 })
  })
})

describe('resumableAfter: what a Project’s journals leave, oldest first', () => {
  const forceStop = fixture('force-stopped')
  /** A Run of `epic` that stops with `reason`, after a Wave of `wave` when given; `named` makes it a Run over named Tickets. */
  const runOf = (epic: string, reason: string, options: { wave?: string[]; named?: string[]; tickets?: string[] } = {}): JournalEvent[] => {
    second = 0
    return events(
      [
        line(epic, { kind: 'run-started', ...(options.named === undefined ? {} : { tickets: options.named }) }),
        ...(options.wave === undefined ? [] : [line(epic, { kind: 'wave-started', wave: 1, tickets: options.wave })]),
        line(epic, { kind: 'run-stopped', reason, ...(options.tickets === undefined ? {} : { tickets: options.tickets }) }),
      ].join(''),
    )
  }

  it('none without a Run; a Force stop leaves its Wave', () => {
    expect(resumableAfter([])).toBeNull()
    expect(resumableAfter([events(forceStop)])).toEqual({ epic: 'demo', resumable: ['01', '02'] })
  })

  it('a Run that sent no Wave keeps what it was given; one that sent a Wave and stopped otherwise leaves none', () => {
    expect(resumableAfter([events(forceStop), runOf('demo', 'start-cancelled')])).toEqual({ epic: 'demo', resumable: ['01', '02'] })
    expect(resumableAfter([events(forceStop), runOf('demo', 'no-ready-wave', { wave: ['01', '02'] })])).toEqual({ epic: 'demo', resumable: [] })
  })

  it('a Run of another Epic was given none of them', () => {
    expect(resumableAfter([events(forceStop), runOf('other', 'start-cancelled')])).toEqual({ epic: 'other', resumable: [] })
  })

  it('a Run over named Tickets carries the ones it does not name, and adds its own Force stop', () => {
    expect(resumableAfter([events(forceStop), runOf('demo', 'tickets-done', { wave: ['01'], named: ['01'] })])).toEqual({ epic: 'demo', resumable: ['02'] })
    expect(resumableAfter([events(forceStop), runOf('demo', 'user-force-stop', { wave: ['01'], named: ['01'], tickets: ['01'] })])).toEqual({ epic: 'demo', resumable: ['01', '02'] })
  })

  it('a cut-off Run that sent no Wave still has what it was given, for its continuation and for the Run after its Stop or Discard (worfy-polish 333)', () => {
    const before = leftOvers([events(forceStop)])
    second = 0
    const cutOff = [line('demo', { kind: 'run-started' }), line('demo', { kind: 'run-suspended', cause: 'quit', wave: 0, tickets: [], wait: null })]
    const again = [...cutOff, line('demo', { kind: 'run-continued', after: 'quit' })]
    for (const lines of [cutOff, again]) expect(runCheckpoint(events(lines.join('')), { before })).toMatchObject({ given: ['01', '02'], carried: [], inWork: [], resumable: [] })
    for (const reason of ['user-stop', 'start-cancelled', 'discarded']) {
      expect(resumableAfter([events(forceStop), events([...again, line('demo', { kind: 'run-stopped', reason })].join(''))]), reason).toEqual({ epic: 'demo', resumable: ['01', '02'] })
    }
    // Once a Wave went they are that Wave's, or a person's: never given a second time.
    const sent = [...again, line('demo', { kind: 'wave-started', wave: 1, tickets: ['01', '02'] }), line('demo', { kind: 'wave-finished', wave: 1, tickets: ['01', '02'] })]
    expect(runCheckpoint(events(sent.join('')), { before })).toMatchObject({ given: [], inWork: [] })
  })

  it('what a Run was given is of its first Epic: none on the next one, though its numbers are the same (worfy-polish 333)', () => {
    second = 0
    const next = [line('demo', { kind: 'run-started', epics: ['demo', 'other'] }), line('demo', { kind: 'epic-finished', outcome: 'done' }), line('other', { kind: 'epic-started', index: 2, of: 2 })]
    expect(runCheckpoint(events(next.join('')), { before: leftOvers([events(forceStop)]) })).toMatchObject({ epic: 'other', wave: 0, given: [] })
    const stopped = [...next, line('other', { kind: 'run-stopped', reason: 'user-stop' })]
    expect(resumableAfter([events(forceStop), events(stopped.join(''))])).toEqual({ epic: 'other', resumable: [] })
  })

  it('of what a Run over named Tickets was given, the ones it does not name are carried, also after its Wave (worfy-polish 333)', () => {
    const before = leftOvers([events(forceStop)])
    second = 0
    const named = [line('demo', { kind: 'run-started', tickets: ['01'] })]
    expect(runCheckpoint(events(named.join('')), { before })).toMatchObject({ given: ['01', '02'], carried: ['02'] })
    named.push(line('demo', { kind: 'wave-started', wave: 1, tickets: ['01'] }))
    expect(runCheckpoint(events(named.join('')), { before })).toMatchObject({ given: [], carried: ['02'], inWork: ['01'] })
  })

  it('a cut-off Run leaves none until it is discarded; Discard leaves its Wave in work', () => {
    expect(resumableAfter([events(forceStop), events(fixture('suspended-mid-wave'))])).toEqual({ epic: 'demo', resumable: [] })
    expect(resumableAfter([events(fixture('discarded'))])).toEqual({ epic: 'demo', resumable: ['01', '02'] })
  })

  it('a session-error during a Wave leaves its Wave, numbers in number order', () => {
    expect(resumableAfter([runOf('demo', 'session-error', { wave: ['10', '02'], tickets: ['10', '02'] })])).toEqual({ epic: 'demo', resumable: ['02', '10'] })
  })
})

describe('runCheckpoint and Unknown side effects (worfy-continuity ticket 07)', () => {
  const MERGE = ['gh pr merge 41']
  const mark = (ticket: string) => line('demo', { kind: 'unknown-side-effects', ticket, actions: MERGE })
  const checked = (ticket: string) => line('demo', { kind: 'side-effects-checked', ticket })
  /** A Run of Wave 1 (01, 02) cut off, continued with 01 left to a person, and its Wave 2 (02). */
  const continued = (): string[] => {
    second = 0
    return [
      line('demo', { kind: 'run-started' }),
      line('demo', { kind: 'wave-started', wave: 1, tickets: ['01', '02'] }),
      line('demo', { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null }),
      line('demo', { kind: 'run-continued', after: 'quit' }),
      mark('01'),
      line('demo', { kind: 'wave-started', wave: 2, tickets: ['02'] }),
    ]
  }

  it('a marked Ticket is not resumable, even when a run-stopped names it, until Checked, include', () => {
    const forced = [...continued(), line('demo', { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01', '02'] })]
    expect(runCheckpoint(events(forced.join('')))).toMatchObject({
      unknownSideEffects: [{ epic: 'demo', ticket: '01', actions: MERGE }],
      included: [],
      unheld: [],
      resumable: ['02'],
    })
    const included = runCheckpoint(events([...forced, checked('01')].join('')))
    expect(included).toMatchObject({ unknownSideEffects: [], included: [{ epic: 'demo', ticket: '01' }], resumable: ['01', '02'], cutOff: null })
  })

  it('Checked, include while the Run goes on: the next Wave that carries the Ticket takes it, and nothing is left after', () => {
    const lines = [...continued(), checked('01')]
    expect(runCheckpoint(events(lines.join('')))).toMatchObject({ unknownSideEffects: [], included: [{ epic: 'demo', ticket: '01' }], resumable: [] })
    const taken = [...lines, line('demo', { kind: 'wave-finished', wave: 2, tickets: ['02'] }), line('demo', { kind: 'wave-started', wave: 3, tickets: ['01'] }), line('demo', { kind: 'run-stopped', reason: 'no-ready-wave' })]
    expect(runCheckpoint(events(taken.join('')))).toMatchObject({ unknownSideEffects: [], included: [], resumable: [] })
  })

  it('a Run cut off again keeps its marks and its included Tickets for the continuation, and leaves nothing resumable', () => {
    const lines = [...continued(), checked('02'), mark('02'), line('demo', { kind: 'run-suspended', cause: 'update', wave: 2, tickets: ['02'], wait: null })]
    expect(runCheckpoint(events(lines.join('')))).toMatchObject({
      unknownSideEffects: [
        { epic: 'demo', ticket: '01', actions: MERGE },
        { epic: 'demo', ticket: '02', actions: MERGE },
      ],
      included: [],
      unheld: [],
      cutOff: { after: 'update' },
      resumable: [],
    })
    const pending = [...continued(), checked('01'), line('demo', { kind: 'run-suspended', cause: 'update', wave: 2, tickets: ['02'], wait: null })]
    expect(runCheckpoint(events(pending.join('')))).toMatchObject({ unknownSideEffects: [], included: [{ epic: 'demo', ticket: '01' }], resumable: [] })
  })

  it('an open mark goes to the next Run of the Epic, which may include it', () => {
    const first = events([...continued(), line('demo', { kind: 'run-stopped', reason: 'no-ready-wave' })].join(''))
    expect(resumableAfter([first])).toEqual({ epic: 'demo', resumable: [], marks: [{ ticket: '01', actions: MERGE }] })
    second = 100
    const next = events([line('demo', { kind: 'run-started' }), checked('01'), line('demo', { kind: 'run-stopped', reason: 'start-cancelled' })].join(''))
    expect(runCheckpoint(next, { before: leftOvers([first]) })).toMatchObject({ unknownSideEffects: [], included: [{ epic: 'demo', ticket: '01' }], resumable: ['01'] })
    // The next Run is told that a person gave it back.
    expect(resumableAfter([first, next])).toEqual({ epic: 'demo', resumable: ['01'], unheld: [{ ticket: '01', status: null }] })
    // And so is the one after, until a Wave takes the Ticket or its status changes; a Run that does not name it carries it.
    second = 300
    const given = { before: leftOvers([first, next]) }
    const started = line('demo', { kind: 'run-started' })
    expect(runCheckpoint(events(started), given)).toMatchObject({ given: ['01'], unheld: [{ ticket: '01', status: null }] })
    expect(runCheckpoint(events(started + line('demo', { kind: 'ticket-status', ticket: '01', state: 'claimed' })), given)).toMatchObject({ given: ['01'], unheld: [] })
    expect(runCheckpoint(events(started + line('demo', { kind: 'wave-started', wave: 1, tickets: ['01'] })), given)).toMatchObject({ given: [], unheld: [] })
    expect(runCheckpoint(events(line('demo', { kind: 'run-started', tickets: ['02'] }) + line('demo', { kind: 'wave-started', wave: 1, tickets: ['02'] })), given)).toMatchObject({ carried: ['01'], unheld: [{ ticket: '01', status: null }] })
    const stopped = events(started + line('demo', { kind: 'run-stopped', reason: 'start-cancelled' }))
    expect(resumableAfter([first, next, stopped])).toEqual({ epic: 'demo', resumable: ['01'], unheld: [{ ticket: '01', status: null }] })
    // In one Run: the status it was given back with goes along, and a claim after it is somebody's: it ends the word and the inclusion (worfy-polish 511).
    const claim = (statusAt: string) => line('demo', { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt })
    const head = [started, claim('2026-11-03T10:00Z'), line('demo', { kind: 'unknown-side-effects', ticket: '01', actions: MERGE }), checked('01')]
    const word = { ticket: '01', status: { state: 'claimed', statusAt: '2026-11-03T10:00Z' } }
    const included = [{ epic: 'demo', ticket: '01' }]
    expect(runCheckpoint(events(head.join('')))).toMatchObject({ included, unheld: [word] })
    expect(runCheckpoint(events([...head, claim('2026-11-03T11:00Z')].join('')))).toMatchObject({ included: [], unheld: [] })
    expect(runCheckpoint(events([...head, line('demo', { kind: 'unknown-side-effects', ticket: '01', actions: MERGE })].join('')))).toMatchObject({ included: [], unheld: [] })
    expect(runCheckpoint(events([...head, line('other', { kind: 'epic-started', index: 1, of: 2 })].join('')))).toMatchObject({ epic: 'other', unheld: [] })
    // The Ticket of that number of the next Epic has its own status, not known here.
    const nextEpic = [line('other', { kind: 'epic-started', index: 1, of: 2 }), line('other', { kind: 'unknown-side-effects', ticket: '01', actions: MERGE }), line('other', { kind: 'side-effects-checked', ticket: '01' })]
    expect(runCheckpoint(events([...head, ...nextEpic].join('')))).toMatchObject({ epic: 'other', unheld: [{ ticket: '01', status: null }] })
    const over = line('demo', { kind: 'run-stopped', reason: 'user-stop' })
    expect(resumableAfter([events([...head, over].join(''))])).toMatchObject({ resumable: ['01'], unheld: [word] })
    const reclaimed = resumableAfter([events([...head, claim('2026-11-03T11:00Z'), over].join(''))])
    expect(reclaimed).toEqual({ epic: 'demo', resumable: [] })
    // A Run of another Epic keeps the mark for the next Run of this one (worfy-polish 535).
    second = 200
    const other = events([line('other', { kind: 'run-started' }), line('other', { kind: 'run-stopped', reason: 'start-cancelled' })].join(''))
    const kept = { epic: 'demo', resumable: [], marks: [{ ticket: '01', actions: MERGE }] }
    expect(runCheckpoint(other, { before: leftOvers([first]) })).toMatchObject({ epic: 'other', resumable: [], unknownSideEffects: [{ epic: 'demo', ticket: '01', actions: MERGE }], others: [kept] })
    expect(allLeft([first, other])).toEqual([{ epic: 'other', resumable: [] }, kept])
  })
})

describe('the mark of Unknown side effects of a Ticket that is done (worfy-polish 567)', () => {
  const MERGE = ['gh pr merge 41']
  const status = (epic: string, state: TicketStatusState) => line(epic, { kind: 'ticket-status', ticket: '01', state })
  /** A Run of `demo` that left 01 to a person, with `lines` before its end. */
  const first = (...lines: string[]): JournalEvent[] => {
    second = 0
    return events([line('demo', { kind: 'run-started' }), line('demo', { kind: 'unknown-side-effects', ticket: '01', actions: MERGE }), ...lines, line('demo', { kind: 'run-stopped', reason: 'no-ready-wave' })].join(''))
  }
  const marked = (runs: JournalEvent[][]) => leftOvers(runs).flatMap((each) => (each.marks ?? []).map((mark) => `${each.epic}/${mark.ticket}`))

  it('goes by the line of the Run itself, of the next Run of the Epic and of a Run of another one', () => {
    expect(marked([first()])).toEqual(['demo/01'])
    expect(marked([first(status('demo', 'done'))])).toEqual([])
    for (const epic of ['demo', 'other']) {
      const runs = [first()]
      second = 100
      runs.push(events([line(epic, { kind: 'run-started' }), status('demo', 'done')].join('')))
      expect(marked(runs)).toEqual([])
    }
  })

  it('stays over a done that only a branch has, and goes by the one after the merge', () => {
    const inBranch = line('demo', { kind: 'ticket-status', ticket: '01', state: 'done', inBranch: true })
    expect(marked([first(inBranch)])).toEqual(['demo/01'])
    expect(marked([first(inBranch, status('demo', 'done'))])).toEqual([])
  })

  it('stays over any other status, and over the Ticket of that number of another Epic', () => {
    for (const state of ['open', 'claimed', 'blocked'] as const) expect(marked([first(status('demo', state))])).toEqual(['demo/01'])
    expect(marked([first(status('other', 'done'))])).toEqual(['demo/01'])
  })
})

describe('what the Runs leave on each Epic (worfy-polish 535)', () => {
  const left = (epic: string, resumable: string[]) => ({ epic, resumable })
  const OURS = '2026-11-04T07:00Z'
  /** A Run of `demo` discarded after a restart with 01 and 02 in work, claimed for its Wave. */
  const a = (): JournalEvent[] => {
    second = 0
    return events(
      [
        line('demo', { kind: 'run-started' }),
        line('demo', { kind: 'wave-started', wave: 1, tickets: ['01', '02'] }),
        line('demo', { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: OURS }),
        line('demo', { kind: 'ticket-status', ticket: '02', state: 'claimed', statusAt: OURS }),
        line('demo', { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null, read: true }),
        line('demo', { kind: 'run-stopped', reason: 'discarded', tickets: ['01', '02'] }),
      ].join(''),
    )
  }
  const b = (...lines: string[]): JournalEvent[] => {
    second = 100
    return events([line('other', { kind: 'run-started' }), ...lines].join(''))
  }
  const wave = (): string => line('other', { kind: 'wave-started', wave: 1, tickets: ['07'] })
  const forced = (): string => line('other', { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['07'] })

  it('a Run of another Epic, also one that ended before it began, takes none of them and leaves them as they were', () => {
    const whole = b(wave(), forced())
    expect(runCheckpoint(whole, { before: leftOvers([a()]) })).toMatchObject({ epic: 'other', given: [], resumable: ['07'] })
    expect(allLeft([a(), whole])).toEqual([left('other', ['07']), left('demo', ['01', '02'])])
    expect(allLeft([a(), b(line('other', { kind: 'run-stopped', reason: 'start-cancelled' }))])).toEqual([left('other', []), left('demo', ['01', '02'])])
    // Cut off by a restart, it leaves its own none yet.
    expect(allLeft([a(), b(wave())])).toEqual([left('other', []), left('demo', ['01', '02'])])
  })

  it('the next Run of the Epic gets them, and what it leaves takes their place', () => {
    const runs = [a(), b(wave(), forced())]
    second = 200
    const again = events([line('demo', { kind: 'run-started' }), line('demo', { kind: 'wave-started', wave: 1, tickets: ['01', '02'] })].join(''))
    expect(runCheckpoint(again.slice(0, 1), { before: leftOvers(runs) })).toMatchObject({ given: ['01', '02'], others: [{ epic: 'other', resumable: ['07'] }] })
    const done = events([line('demo', { kind: 'wave-finished', wave: 1, tickets: ['01', '02'] }), line('demo', { kind: 'run-stopped', reason: 'done' })].join(''))
    expect(allLeft([...runs, [...again, ...done]])).toEqual([left('demo', []), left('other', ['07'])])
  })

  it.each<[string, Pick<Extract<JournalEvent, { kind: 'ticket-status' }>, 'state' | 'statusAt'>, string[]]>([
    ['the claim of the Run', { state: 'claimed', statusAt: OURS }, ['01', '02']],
    ['another claim', { state: 'claimed', statusAt: '2026-11-04T09:00Z' }, ['02']],
    ['done', { state: 'done' }, ['02']],
    ['blocked', { state: 'blocked' }, ['02']],
    ['open again, by a branch that was read', { state: 'open' }, ['02']],
  ])('a line of the Epic in the journal of a Run of another one says whose the Ticket is: %s', (_what, status, tickets) => {
    const first = a()
    const second = b(line('demo', { kind: 'ticket-status', ticket: '01', ...status }), wave(), forced())
    expect(allLeft([first, second])).toEqual([left('other', ['07']), left('demo', tickets)])
  })

  it('a queue that reaches the Epic takes them along, and leaves there only what it did not finish', () => {
    second = 100
    const queue = [line('other', { kind: 'run-started', epics: ['other', 'demo'] }), wave(), line('other', { kind: 'epic-finished', outcome: 'done' }), line('demo', { kind: 'epic-started', index: 2, of: 2 })]
    const before = leftOvers([a()])
    expect(runCheckpoint(events(queue.join('')), { before })).toMatchObject({ epic: 'demo', wave: 0, given: ['01', '02'], others: [] })
    expect(allLeft([a(), events([...queue, line('demo', { kind: 'run-stopped', reason: 'user-stop' })].join(''))])).toEqual([left('demo', ['01', '02'])])
  })
})
