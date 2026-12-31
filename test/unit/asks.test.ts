// The pure functions of the Project panel (worfy-project-panel ticket 02; ADR-0119, item 3; spec, the decisions on
// tests, Seam 1): the one rule of who a Ticket waits for, checked against the rules each place had before it; the
// Asks of a Project — every row of the spec's table and the order between them, the stops of a Run that ask, a Product
// Session that waits, «Sent» and «Not recorded yet» of an answer to a Ticket; the step of each Stage of the Pipeline.
import { describe, expect, it } from 'vitest'
import { acceptanceQueue, type QueueProject } from '../../src/shared/acceptance/queue'
import { ANSWER_RECORD_MS, answerSent, ASK_KINDS, ASK_TEXT_MAX, askListSchema, askSize, asksOf, needYouCount, STOP_REASON_WORDS, ticketForm, waitingTickets, type AskSources, type AskSourceSession, type ProductTurn } from '../../src/shared/asks/asks'
import { stepOf } from '../../src/shared/asks/stage-step'
import { whoWaits } from '../../src/shared/asks/who-waits'
import { ownersOwn } from '../../src/shared/autopilot/epic-queue'
import { AUTOPILOT_STOP_REASONS, type AutopilotStopReason } from '../../src/shared/autopilot/cycle'
import type { AcceptanceRow } from '../../src/shared/ipc/acceptance'
import { asksAnswerSent } from '../../src/shared/ipc/asks'
import { autopilotInclude, autopilotStateSchema } from '../../src/shared/ipc/autopilot'
import { waitsForPerson as pulseWaits } from '../../src/shared/ipc/project-pulse'
import type { ScheduledRun } from '../../src/shared/schedules/schedule'
import { STAGE_KINDS, stuckAfterMs, PEOPLE_STUCK_MS, AGENT_STUCK_MS, type StageKind } from '../../src/shared/workflow/pipeline'
import type { EvidenceItem, Ticket, TicketState } from '../../src/shared/workflow/types'
import { waitsForPerson as notifyWaits } from '../../src/main/workflow/waits-notify'

const NOW = Date.parse('2026-12-04T12:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN

const ticket = (num: number, state: TicketState, extra: Partial<Ticket> = {}): Ticket => ({
  epic: 'worfy-memory',
  num,
  slug: `t${num}`,
  title: `ticket ${num}`,
  statusRaw: state,
  state,
  statusAt: '2026-12-04T09:00Z',
  waits: null,
  blockedReason: null,
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  ...extra,
})

const manualItem = (index: number, extra: Partial<EvidenceItem> = {}): EvidenceItem => ({
  index,
  text: `item ${index}`,
  checked: false,
  manual: true,
  needs: null,
  evidence: [],
  errors: [],
  line: index,
  state: 'not-verified',
  reason: 'no evidence',
  ...extra,
})

const session = (id: string, extra: Partial<AskSourceSession> = {}): AskSourceSession => ({ id, title: `Session ${id}`, requests: [], error: null, restart: null, product: null, poll: null, ...extra })

const turn = (extra: Partial<ProductTurn> = {}): ProductTurn => ({
  topic: 'Pricing page',
  lastMessage: 'Three questions before I write the draft',
  turnEndedAt: NOW - 10 * MIN,
  subagents: 0,
  background: 0,
  ownerMessageAt: NOW - 20 * MIN,
  archived: false,
  ...extra,
})

const run = (reason: AutopilotStopReason | null, id = 'run-1'): NonNullable<AskSources['autopilot']>['last'] => ({
  id,
  epic: 'worfy-memory',
  stop: reason === null ? null : { reason, at: NOW - HOUR, detail: null },
})

const lastRun = (outcome: ScheduledRun['outcome']): ScheduledRun => ({
  id: '00000000-0000-4000-8000-000000000001',
  plannedAt: NOW - 3 * HOUR,
  kind: 'scheduled',
  startedAt: NOW - 3 * HOUR,
  endedAt: NOW - 2 * HOUR,
  outcome,
  sessionId: null,
  nodeId: null,
  worktree: null,
  branch: null,
  pr: null,
})

const readyRow = (index: number, sent: 'sent' | 'not-recorded' | null = null): AcceptanceRow => ({
  kind: 'item',
  ticket: { projectId: 'p', projectName: 'p', epic: 'worfy-memory', num: 7, title: 'ticket 7', state: 'done', pr: null, blockedReason: null },
  item: manualItem(index),
  prepared: [],
  sent: sent === null ? null : { verdict: 'pass', at: new Date(NOW - HOUR).toISOString(), state: sent },
  stable: null,
})

const sources = (extra: Partial<AskSources> = {}): AskSources => ({
  now: NOW,
  sessions: [],
  autopilot: null,
  dismissedRuns: [],
  tickets: [],
  ticketAnswers: [],
  pullRequests: null,
  readyToCheck: [],
  schedules: [],
  ...extra,
})

const autopilot = (extra: Partial<NonNullable<AskSources['autopilot']>> = {}): NonNullable<AskSources['autopilot']> => ({ last: null, cutOff: null, unknownSideEffects: [], ...extra })

const blockedOnOwner = (num: number, extra: Partial<Ticket> = {}): Ticket => ticket(num, 'blocked', { waits: 'owner', blockedReason: 'Which API key goes to staging?', ...extra })

// ── the rows of the table ────────────────────────────────────────────────────

describe('the Asks of a Project: one per row of the table', () => {
  const rows: { row: string; sources: AskSources; ask: Record<string, unknown> }[] = [
    {
      row: 'Answer — a question of a Session',
      sources: sources({ sessions: [session('s1', { requests: [{ requestId: 'q1', type: 'question', at: NOW - MIN, text: 'Which layout?' }] })] }),
      ask: { verb: 'Answer', kind: 'session-question', title: 'Session s1', text: 'Which layout?', since: NOW - MIN, target: { kind: 'session', sessionId: 's1', requestId: 'q1' }, answerHere: true },
    },
    {
      row: 'Answer — a Ticket of Waits for you',
      sources: sources({ tickets: [blockedOnOwner(4)] }),
      ask: { verb: 'Answer', kind: 'ticket', title: 'ticket 4', text: 'Which API key goes to staging?', since: Date.parse('2026-12-04T09:00Z'), target: { kind: 'ticket', epic: 'worfy-memory', num: 4 }, answerHere: true, sent: null },
    },
    {
      row: 'Answer — a Product Session that ended its turn',
      sources: sources({ sessions: [session('ps', { product: turn() })] }),
      ask: { verb: 'Answer', kind: 'product-session', title: 'Session ps', text: 'Pricing page: Three questions before I write the draft', since: NOW - 10 * MIN, target: { kind: 'session', sessionId: 'ps' }, answerHere: false },
    },
    {
      row: 'Allow — a permission request',
      sources: sources({ sessions: [session('s2', { requests: [{ requestId: 'p1', type: 'permission', at: NOW - MIN, text: 'git push origin main' }] })] }),
      ask: { verb: 'Allow', kind: 'permission', text: 'git push origin main', target: { kind: 'session', sessionId: 's2', requestId: 'p1' }, answerHere: true },
    },
    {
      row: 'Resume — a Run cut off by a restart',
      sources: sources({ autopilot: autopilot({ cutOff: { runId: 'r9', epic: 'worfy-memory', at: NOW - HOUR, after: 'update' } }) }),
      ask: { verb: 'Resume', kind: 'run-cut-off', title: 'worfy-memory', text: 'Cut off by an Update', since: NOW - HOUR, target: { kind: 'run', runId: 'r9', epic: 'worfy-memory' }, answerHere: true },
    },
    {
      row: 'Resume — a Run that ended in a failure',
      sources: sources({ autopilot: autopilot({ last: { id: 'r2', epic: 'worfy-memory', stop: { reason: 'main-red', at: NOW - HOUR, detail: 'ci-ok red on 4bb4c4f' } } }) }),
      ask: { verb: 'Resume', kind: 'run-failed', text: `${STOP_REASON_WORDS['main-red']}: ci-ok red on 4bb4c4f`, since: NOW - HOUR, target: { kind: 'run', runId: 'r2', epic: 'worfy-memory' }, answerHere: true },
    },
    {
      row: 'Resume — a Session in error',
      sources: sources({ sessions: [session('s3', { error: { text: 'API Error: 500', at: NOW - 5 * MIN } })] }),
      ask: { verb: 'Resume', kind: 'session-error', text: 'API Error: 500', since: NOW - 5 * MIN, target: { kind: 'session', sessionId: 's3' }, answerHere: true },
    },
    {
      row: 'Resume — a Session cut off by a restart',
      sources: sources({ sessions: [session('s4', { restart: { reason: 'cut off more than an hour ago', at: NOW - 2 * MIN } })] }),
      ask: { verb: 'Resume', kind: 'session-cut-off', text: 'cut off more than an hour ago', target: { kind: 'session', sessionId: 's4' }, answerHere: true },
    },
    {
      row: 'Resume — a Ticket with unknown side effects',
      sources: sources({ tickets: [ticket(5, 'work')], autopilot: autopilot({ unknownSideEffects: [{ epic: 'worfy-memory', ticket: 5, actions: ['gh pr merge 41', 'npm publish'], at: NOW - HOUR }] }) }),
      ask: { verb: 'Resume', kind: 'side-effects', title: 'ticket 5', text: 'Calls without a result: gh pr merge 41; npm publish', target: { kind: 'ticket', epic: 'worfy-memory', num: 5 }, answerHere: true },
    },
    {
      row: 'Resume — a Schedule paused after three failed runs',
      sources: sources({ schedules: [{ id: 'sc1', name: 'Nightly audit', state: 'Paused', paused: { kind: 'failures' }, acceptedAt: NOW - 24 * HOUR, lastRun: lastRun({ kind: 'error', reason: 'git fetch failed' }) }] }),
      ask: { verb: 'Resume', kind: 'schedule-paused', title: 'Nightly audit', text: 'git fetch failed', since: NOW - 2 * HOUR, target: { kind: 'view', view: 'schedules', scheduleId: 'sc1' }, answerHere: true },
    },
    {
      row: 'Review — the PRs that need the owner, one Ask',
      sources: sources({
        pullRequests: [
          { group: 'needs-review', rows: [{}, {}] },
          { group: 'needs-answer', rows: [{}] },
          { group: 'needs-fix', rows: [{}] },
          { group: 'waiting', rows: [{}, {}, {}] },
        ],
      }),
      ask: { verb: 'Review', kind: 'pull-requests', title: 'Pull requests', text: '4 PRs need you', since: null, target: { kind: 'view', view: 'pull-requests' }, answerHere: false },
    },
    {
      row: 'Review — a Schedule that needs Accept',
      sources: sources({ schedules: [{ id: 'sc2', name: 'Weekly notes', state: 'Needs Accept', paused: null, acceptedAt: NOW - 48 * HOUR, lastRun: null }] }),
      ask: { verb: 'Review', kind: 'schedule-accept', title: 'Weekly notes', text: 'Changed since the last Accept', target: { kind: 'view', view: 'schedules', scheduleId: 'sc2' }, answerHere: false },
    },
    {
      row: 'Accept — the group Ready to check, one Ask',
      sources: sources({ readyToCheck: [readyRow(1), readyRow(2), readyRow(3, 'sent'), readyRow(4, 'not-recorded')] }),
      ask: { verb: 'Accept', kind: 'checks', title: 'Acceptance', text: '3 checks are ready', since: null, target: { kind: 'view', view: 'acceptance' }, answerHere: false },
    },
  ]

  it('the table has 13 rows, one kind each', () => {
    expect(rows).toHaveLength(13)
    expect(ASK_KINDS).toHaveLength(13)
    expect(new Set(rows.map(({ sources }) => asksOf(sources)[0]?.kind))).toEqual(new Set(ASK_KINDS))
  })

  it.each(rows)('$row', ({ sources, ask }) => {
    const asks = asksOf(sources)
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject(ask)
    expect(askListSchema.parse({ projectId: 'p', revision: 1, asks }).asks).toEqual(asks)
  })

  it('one PR and one check say so in the singular', () => {
    expect(asksOf(sources({ pullRequests: [{ group: 'needs-fix', rows: [{}] }] }))[0]?.text).toBe('1 PR needs you')
    expect(asksOf(sources({ readyToCheck: [readyRow(1)] }))[0]?.text).toBe('1 check is ready')
  })

  it('no PR that needs the owner, no check ready, an inbox that is off: no Review and no Accept', () => {
    expect(asksOf(sources({ pullRequests: [{ group: 'waiting', rows: [{}] }], readyToCheck: [readyRow(1, 'sent')] }))).toEqual([])
    expect(asksOf(sources({ pullRequests: null }))).toEqual([])
  })

  it('a Schedule paused by the owner, or active, asks nothing; one never accepted says so', () => {
    const base = { acceptedAt: null, lastRun: null } as const
    expect(asksOf(sources({ schedules: [{ id: 'a', name: 'a', state: 'Paused', paused: { kind: 'user' }, ...base }, { id: 'b', name: 'b', state: 'Active', paused: null, ...base }] }))).toEqual([])
    expect(asksOf(sources({ schedules: [{ id: 'c', name: 'c', state: 'Needs Accept', paused: null, ...base }] }))[0]?.text).toBe('Not accepted yet')
    expect(asksOf(sources({ schedules: [{ id: 'd', name: 'd', state: 'Paused', paused: { kind: 'failures' }, acceptedAt: 1, lastRun: lastRun({ kind: 'timed-out' }) }] }))[0]?.text).toBe('Paused after 3 failed runs')
  })

  it('a text longer than 300 characters is cut with «…»', () => {
    const long = 'x'.repeat(ASK_TEXT_MAX + 50)
    const [ask] = asksOf(sources({ sessions: [session('s', { requests: [{ requestId: 'p', type: 'permission', at: NOW, text: long }] })] }))
    expect(ask?.text).toHaveLength(ASK_TEXT_MAX)
    expect(ask?.text.endsWith('…')).toBe(true)
  })

  it('Update first, Failed, In work and Older of Acceptance give no Ask; Waits for you and Ready to check do', () => {
    const old = '2026-11-01T10:00Z'
    const tickets = [
      ticket(1, 'done', { evidence: [manualItem(1)] }), // Ready to check
      ticket(2, 'done', { evidence: [manualItem(1)] }), // Update first (its Stable copy is out)
      ticket(3, 'work', { evidence: [manualItem(1, { state: 'failed' })] }), // Failed
      ticket(4, 'work', { evidence: [manualItem(1)] }), // In work
      ticket(5, 'done', { statusAt: old, evidence: [manualItem(1)] }), // Older
      blockedOnOwner(6), // Waits for you
      blockedOnOwner(8, { evidence: [manualItem(1)] }), // blocked on the owner with a check: Ready to check, not an Answer
    ]
    const project: QueueProject = { projectId: 'p', name: 'p', model: { tickets } }
    const groups = acceptanceQueue([project], { now: NOW, stable: (_, t) => (t.num === 2 ? { state: 'out', text: 'Not in your Stable copy yet', update: 'waits-ci' } : null) })
    const sizes = Object.fromEntries(groups.map((group) => [group.group, group.rows.length]))
    expect(sizes).toMatchObject({ ready: 2, update: 1, failed: 1, work: 1, older: 1, waits: 1 })
    const asks = asksOf(sources({ tickets, readyToCheck: groups.find((group) => group.group === 'ready')!.rows }))
    expect(asks.map((ask) => [ask.kind, ask.text])).toEqual([
      ['ticket', 'Which API key goes to staging?'],
      ['checks', '2 checks are ready'],
    ])
  })
})

describe('a Ticket with a question and a check (worfy-polish ticket 565)', () => {
  const both = blockedOnOwner(8, { question: 'Which key goes to staging?', evidence: [manualItem(1)] })
  /** The Asks of `tickets` with Ready to check as the Acceptance queue gives it. */
  const asksWith = (tickets: Ticket[], extra: Partial<AskSources> = {}, passSent = false) => {
    const sent = passSent ? ({ verdict: 'pass', at: new Date(NOW).toISOString(), state: 'sent' } as const) : null
    const groups = acceptanceQueue([{ projectId: 'p', name: 'p', model: { tickets } }], { now: NOW, sent: () => sent })
    return asksOf(sources({ tickets, readyToCheck: groups.find((group) => group.group === 'ready')!.rows, ...extra }))
  }
  const seen = (asks: ReturnType<typeof asksOf>) => asks.map((ask) => [ask.kind, ask.text, ask.sent?.state ?? null])

  it('gives the Answer and the line of the checks, each counted once', () => {
    const asks = asksWith([both])
    expect(seen(asks)).toEqual([
      ['ticket', 'Which key goes to staging?', null],
      ['checks', '1 check is ready', null],
    ])
    expect(needYouCount(asks)).toBe(2)
  })

  // worfy-mobile ticket 17: the phone says how many pull requests and checks wait at the computer.
  it('askSize: the one Ask of all pull requests and the one of all checks stand for as many as there are, any other for one', () => {
    const asks = asksWith([both], { pullRequests: [{ group: 'needs-fix', rows: Array.from({ length: 12 }, () => ({})) }] })
    expect(asks.map((ask) => [ask.kind, askSize(ask)])).toEqual([
      ['ticket', 1],
      ['pull-requests', 12],
      ['checks', 1],
    ])
  })

  it('an answer that was sent leaves the check, and a Pass that was sent leaves the question', () => {
    const answer = { epic: 'worfy-memory', num: 8, at: NOW - HOUR, state: 'blocked' as const, statusAt: both.statusAt ?? null, blockedReason: both.blockedReason ?? null, asked: both.question ?? null }
    const answered = asksWith([both], { ticketAnswers: [answer] })
    expect(seen(answered)).toEqual([
      ['ticket', 'Which key goes to staging?', 'sent'],
      ['checks', '1 check is ready', null],
    ])
    expect(needYouCount(answered)).toBe(1)
    const passed = asksWith([both], {}, true)
    expect(seen(passed)).toEqual([['ticket', 'Which key goes to staging?', null]])
    expect(needYouCount(passed)).toBe(1)
  })

  it('with the check alone, or the question alone, there is one line', () => {
    expect(seen(asksWith([blockedOnOwner(8, { action: 'Pass item 1 in Acceptance', evidence: [manualItem(1)] })]))).toEqual([['checks', '1 check is ready', null]])
    expect(seen(asksWith([blockedOnOwner(8, { question: 'Which key goes to staging?', evidence: [manualItem(1, { checked: true })] })]))).toEqual([['ticket', 'Which key goes to staging?', null]])
  })
})

// ── the order ────────────────────────────────────────────────────────────────

describe('the order of the Asks', () => {
  it('Allow and Answer of Sessions oldest first → Resume → Tickets and Product Session → Review → Accept', () => {
    const asks = asksOf(
      sources({
        readyToCheck: [readyRow(1)],
        schedules: [
          { id: 'acc', name: 'Weekly notes', state: 'Needs Accept', paused: null, acceptedAt: null, lastRun: null },
          { id: 'fail', name: 'Nightly audit', state: 'Paused', paused: { kind: 'failures' }, acceptedAt: 1, lastRun: lastRun({ kind: 'error', reason: 'no network' }) },
        ],
        pullRequests: [{ group: 'needs-review', rows: [{}] }],
        tickets: [blockedOnOwner(3), ticket(9, 'work')],
        autopilot: autopilot({
          last: { id: 'r1', epic: 'worfy-memory', stop: { reason: 'turn-error', at: NOW - HOUR, detail: null } },
          cutOff: { runId: 'r0', epic: 'worfy-memory', at: NOW - 3 * HOUR, after: 'quit' },
          unknownSideEffects: [{ epic: 'worfy-memory', ticket: 9, actions: ['gh pr merge 41'], at: null }],
        }),
        sessions: [
          session('product', { product: turn() }),
          session('late', { requests: [{ requestId: 'q-late', type: 'question', at: NOW - MIN, text: 'late question' }], error: { text: 'boom', at: NOW - MIN } }),
          session('early', { requests: [{ requestId: 'p-early', type: 'permission', at: NOW - 30 * MIN, text: 'rm -rf build' }], restart: { reason: 'cut off', at: NOW - MIN } }),
          session('middle', { requests: [{ requestId: 'q-mid', type: 'question', at: NOW - 10 * MIN, text: 'middle question' }] }),
        ],
      }),
    )
    expect(asks.map((ask) => ask.id)).toEqual([
      'session:early:request:p-early',
      'session:middle:request:q-mid',
      'session:late:request:q-late',
      'run:r0:cut-off',
      'run:r1:failed',
      'session:late:error',
      'session:early:restart',
      'ticket:worfy-memory/09:side-effects',
      'schedule:fail:paused',
      'ticket:worfy-memory/03:answer',
      'session:product:product',
      'pull-requests',
      'schedule:acc:accept',
      'acceptance',
    ])
    expect(asks.map((ask) => ask.verb)).toEqual(['Allow', 'Answer', 'Answer', 'Resume', 'Resume', 'Resume', 'Resume', 'Resume', 'Resume', 'Answer', 'Answer', 'Review', 'Review', 'Accept'])
  })

  it('within a kind, the oldest first, and one without a time last', () => {
    const asks = asksOf(
      sources({
        tickets: [blockedOnOwner(1, { statusAt: '2026-12-04T10:00Z' }), blockedOnOwner(2, { statusAt: null }), blockedOnOwner(3, { statusAt: '2026-12-04T08:00Z' })],
      }),
    )
    expect(asks.map((ask) => ask.target)).toEqual([3, 1, 2].map((num) => ({ kind: 'ticket', epic: 'worfy-memory', num })))
  })

  it('the ids stay the same in the next list', () => {
    const one = sources({ tickets: [blockedOnOwner(1)], sessions: [session('s', { requests: [{ requestId: 'q', type: 'question', at: NOW, text: 'q' }] })] })
    expect(asksOf({ ...one, now: NOW + HOUR }).map((ask) => ask.id)).toEqual(asksOf(one).map((ask) => ask.id))
  })
})

// ── the stops of a Run ───────────────────────────────────────────────────────

describe('which stops of a Run give a Resume Ask', () => {
  const FAILED: readonly AutopilotStopReason[] = [
    'no-progress',
    'wave-unfinished',
    'session-error',
    'turn-error',
    'session-closed',
    'send-failed',
    'workflow-error',
    'limits-timeout',
    'vendor-quota',
    'background-stalled',
    'window-too-short',
    'start-refused',
    'main-red',
    'turn-hung',
  ]

  it('there are 24 stop reasons', () => {
    expect(AUTOPILOT_STOP_REASONS).toHaveLength(24)
  })

  it.each([...AUTOPILOT_STOP_REASONS])('%s', (reason) => {
    const asks = asksOf(sources({ autopilot: autopilot({ last: run(reason) }) }))
    if (FAILED.includes(reason)) {
      expect(asks).toHaveLength(1)
      expect(asks[0]).toMatchObject({ verb: 'Resume', kind: 'run-failed', text: STOP_REASON_WORDS[reason] })
    } else expect(asks).toEqual([])
  })

  it('a wait that ended names the API beside the Limits: after 24 h of passing 429s no Limits were to reset (worfy-polish ticket 425)', () => {
    expect(asksOf(sources({ autopilot: autopilot({ last: run('limits-timeout') }) }))[0]?.text).toBe('The wait for the Limits or the API ended')
  })

  it('Stop, Force stop, Interrupt, Cancel, «every Ticket done» and «the owner’s Tickets are left» ask nothing', () => {
    for (const reason of ['user-stop', 'user-force-stop', 'interrupted', 'start-cancelled', 'tickets-done', 'waits-owner', 'blocked-tickets'] as const) {
      expect(asksOf(sources({ autopilot: autopilot({ last: run(reason) }) }))).toEqual([])
    }
  })

  it('the Ask goes with a new Run of the Project, or with Dismiss', () => {
    expect(asksOf(sources({ autopilot: autopilot({ last: run('main-red', 'r1') }) }))).toHaveLength(1)
    expect(asksOf(sources({ autopilot: autopilot({ last: run(null, 'r2') }) }))).toEqual([])
    expect(asksOf(sources({ autopilot: autopilot({ last: run('main-red', 'r1') }), dismissedRuns: ['r1'] }))).toEqual([])
    expect(asksOf(sources({ autopilot: autopilot({ last: run('main-red', 'r3') }), dismissedRuns: ['r1'] }))).toHaveLength(1)
  })
})

// ── the Product Session ──────────────────────────────────────────────────────

describe('a Product Session that waits', () => {
  const asks = (product: ProductTurn) => asksOf(sources({ sessions: [session('ps', { product })] }))

  it('asks once its turn ended with no Subagent and no background task at work', () => {
    expect(asks(turn())).toHaveLength(1)
    expect(asks(turn({ ownerMessageAt: null }))).toHaveLength(1)
  })

  it('asks nothing while a Subagent or a background task works, or while its turn goes on', () => {
    expect(asks(turn({ subagents: 1 }))).toEqual([])
    expect(asks(turn({ background: 2 }))).toEqual([])
    expect(asks(turn({ turnEndedAt: null }))).toEqual([])
  })

  it('a message of the owner after the turn takes the Ask away, and so does the archive of its Node', () => {
    expect(asks(turn({ ownerMessageAt: NOW - 5 * MIN }))).toEqual([])
    expect(asks(turn({ ownerMessageAt: NOW - 10 * MIN }))).toEqual([])
    expect(asks(turn({ archived: true }))).toEqual([])
  })

  it('without a last message the Ask says the topic alone', () => {
    expect(asks(turn({ lastMessage: '' }))[0]?.text).toBe('Pricing page')
  })

  // worfy-live-blocks ticket 02: the marks of the format would stand in place of the question.
  it('says a round of questions in words, not its Markdown', () => {
    const lastMessage = 'I read the plan.\n\n❓ **Q1** - **Storage**: Where to?\n\n➡️ S3.\n\n---\n\n❓ **Q2** - **Retries**: How many?\n\n➡️ Three.'
    expect(asks(turn({ lastMessage }))[0]?.text).toBe('Pricing page: 2 questions: Storage, Retries')
  })

  it('a Session that is not a Product Session never gives this Ask', () => {
    expect(asksOf(sources({ sessions: [session('plain')] }))).toEqual([])
  })
})

// ── a round of questions ─────────────────────────────────────────────────────

describe('any other Session that waits with a round of questions (worfy-live-blocks ticket 06)', () => {
  // When it waits with one, and when no more, is in test/contract/asks-hub.test.ts.
  const poll = { questions: [{ title: 'Storage' }, { title: 'Retries' }], since: NOW - 10 * MIN }
  const asks = (extra: Partial<AskSourceSession>) => asksOf(sources({ sessions: [session('s1', extra)] }))

  it('gives one Ask that opens the Session, of a kind an older worfy knows', () => {
    const [ask, ...more] = asks({ poll })
    expect(more).toEqual([])
    expect(ask).toEqual({ id: 'session:s1:poll', verb: 'Answer', kind: 'session-question', title: 'Session s1', text: '2 questions: Storage, Retries', since: NOW - 10 * MIN, target: { kind: 'session', sessionId: 's1' }, answerHere: false, sent: null })
    expect(askListSchema.safeParse({ projectId: 'p', revision: 1, asks: [ask] }).success).toBe(true)
    expect(asks({ poll: { ...poll, questions: [{ title: 'Storage' }] } })[0]?.text).toBe('1 question: Storage')
    expect(asks({ poll: null })).toEqual([])
  })

  it('a Product Session has its own Ask and no second one', () => {
    expect(asks({ poll, product: turn() }).map((ask) => ask.kind)).toEqual(['product-session'])
    // Nor when its own goes: it was read, archived or answered.
    expect(asks({ poll, product: turn({ archived: true }) })).toEqual([])
  })

  it('stands with the questions of Sessions, the oldest first', () => {
    const all = asksOf(sources({ tickets: [blockedOnOwner(3)], sessions: [session('late', { requests: [{ requestId: 'q', type: 'question', at: NOW - MIN, text: 'late' }] }), session('s1', { poll })] }))
    expect(all.map((ask) => ask.id)).toEqual(['session:s1:poll', 'session:late:request:q', 'ticket:worfy-memory/03:answer'])
  })
})

// ── «Sent» and «Not recorded yet» ────────────────────────────────────────────

describe('«Sent» and «Not recorded yet» of an answer to a Ticket', () => {
  const waiting = blockedOnOwner(4, { statusAt: '2026-12-04T09:00Z' })
  const sent = (at: number) => ({ epic: 'worfy-memory', num: 4, at, state: 'blocked' as const, statusAt: '2026-12-04T09:00Z', blockedReason: 'Which API key goes to staging?' })

  it('a sent answer reads «Sent» and is not counted', () => {
    const asks = asksOf(sources({ tickets: [waiting], ticketAnswers: [sent(NOW - HOUR)] }))
    expect(asks[0]?.sent).toEqual({ at: NOW - HOUR, state: 'sent' })
    expect(needYouCount(asks)).toBe(0)
    expect(needYouCount(asksOf(sources({ tickets: [waiting] })))).toBe(1)
  })

  it('a change of `Status:` or of `Blocked reason:` takes «Sent» off', () => {
    const reblocked = { ...waiting, statusAt: '2026-12-04T11:00Z' }
    const reason = { ...waiting, blockedReason: 'Which key for production?' }
    for (const now of [reblocked, reason]) {
      const asks = asksOf(sources({ tickets: [now], ticketAnswers: [sent(NOW - HOUR)] }))
      expect(asks[0]?.sent).toBeNull()
      expect(needYouCount(asks)).toBe(1)
    }
    expect(asksOf(sources({ tickets: [{ ...waiting, state: 'open', waits: null }], ticketAnswers: [sent(NOW - HOUR)] }))).toEqual([])
  })

  it('a new question, or a new step, takes «Sent» off with the same `Status:` and `Blocked reason:` (worfy-polish ticket 495)', () => {
    const question = 'Which store keeps the disputes?'
    const asked = { ...waiting, question }
    const answer = { ...sent(NOW - HOUR), asked: question }
    expect(asksOf(sources({ tickets: [asked], ticketAnswers: [answer] }))[0]?.sent).toEqual({ at: NOW - HOUR, state: 'sent' })
    for (const now of [{ ...waiting, question: 'Postgres of which version?' }, { ...waiting, action: 'Create the key in the console' }, waiting]) {
      const asks = asksOf(sources({ tickets: [now], ticketAnswers: [answer] }))
      expect(asks[0]?.sent).toBeNull()
      expect(needYouCount(asks)).toBe(1)
    }
    // An answer to a Ticket that asked nothing but its Blocked reason: a question added since is a new one.
    expect(asksOf(sources({ tickets: [asked], ticketAnswers: [{ ...sent(NOW - HOUR), asked: null }] }))[0]?.sent).toBeNull()
  })

  it('a record of before worfy-polish ticket 495 knows no question: only `Status:` and `Blocked reason:` take its «Sent» off', () => {
    for (const now of [waiting, { ...waiting, question: 'Postgres of which version?' }]) {
      expect(asksOf(sources({ tickets: [now], ticketAnswers: [sent(NOW - HOUR)] }))[0]?.sent).toEqual({ at: NOW - HOUR, state: 'sent' })
    }
  })

  it('24 hours without a change read «Not recorded yet», which counts again', () => {
    const just = asksOf(sources({ tickets: [waiting], ticketAnswers: [sent(NOW - ANSWER_RECORD_MS + 1)] }))
    expect(just[0]?.sent?.state).toBe('sent')
    const late = asksOf(sources({ tickets: [waiting], ticketAnswers: [sent(NOW - ANSWER_RECORD_MS)] }))
    expect(late[0]?.sent).toEqual({ at: NOW - ANSWER_RECORD_MS, state: 'not-recorded' })
    expect(needYouCount(late)).toBe(1)
  })

  it('an answer to another Ticket marks nothing', () => {
    const asks = asksOf(sources({ tickets: [waiting], ticketAnswers: [{ ...sent(NOW), num: 5 }] }))
    expect(asks[0]?.sent).toBeNull()
  })

  it('an answer to the Ticket of the same number in another Epic marks nothing', () => {
    const asks = asksOf(sources({ tickets: [waiting], ticketAnswers: [{ ...sent(NOW), epic: 'worfy-results' }] }))
    expect(asks[0]?.sent).toBeNull()
  })

  it('a change of the Status word alone takes «Sent» off', () => {
    expect(answerSent(sent(NOW), { state: 'open', statusAt: waiting.statusAt, blockedReason: waiting.blockedReason }, NOW)).toBeNull()
    expect(answerSent(sent(NOW), { state: 'blocked', statusAt: waiting.statusAt, blockedReason: waiting.blockedReason }, NOW)).toEqual({ at: NOW, state: 'sent' })
  })
})

// ── the three forms of a Ticket that waits (worfy-polish ticket 220) ─────────

describe('a Ticket that waits: Question, Action or Waiting', () => {
  const LONG = `Which of the two folders keeps the memory index ${'and its journal '.repeat(25)}?`

  it('Question: with Options: gives an Ask of form question, its text the question', () => {
    const asks = asksOf(sources({ tickets: [blockedOnOwner(4, { question: 'Which key goes to staging?', options: ['The test key (recommended)', 'The live key'] })] }))
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ verb: 'Answer', kind: 'ticket', form: 'question', text: 'Which key goes to staging?', answerHere: true })
    expect(askListSchema.parse({ projectId: 'p', revision: 1, asks }).asks).toEqual(asks)
    expect(ticketForm(blockedOnOwner(4, { question: 'Which key goes to staging?', options: [] }))).toBe('question')
  })

  it('Action: gives an Ask of form action, its text the step', () => {
    const asks = asksOf(sources({ tickets: [blockedOnOwner(5, { action: 'Open the Acceptance view and pass item 2' })] }))
    expect(asks[0]).toMatchObject({ kind: 'ticket', form: 'action', text: 'Open the Acceptance view and pass item 2' })
    expect(askListSchema.parse({ projectId: 'p', revision: 1, asks }).asks).toEqual(asks)
  })

  it('`Waits: owner` with neither is the old Answer: form legacy, its text the Blocked reason', () => {
    const asks = asksOf(sources({ tickets: [blockedOnOwner(6)] }))
    expect(asks[0]).toMatchObject({ kind: 'ticket', form: 'legacy', text: 'Which API key goes to staging?' })
    expect(ticketForm({ question: null, action: null })).toBe('legacy')
    expect(ticketForm({})).toBe('legacy')
  })

  it('a question longer than 300 characters is cut in the Ask, whole in the Ticket', () => {
    const [ask] = asksOf(sources({ tickets: [blockedOnOwner(4, { question: LONG, options: [] })] }))
    expect(ask?.text).toHaveLength(ASK_TEXT_MAX)
    expect(LONG.length).toBeGreaterThan(ASK_TEXT_MAX)
  })

  it('`blocked` without `Waits:` is no Ask and not counted: it is Waiting; blocked on someone else or not blocked is neither', () => {
    const release = ticket(7, 'blocked', { waits: null, blockedReason: 'Waits for the 0.5 release' })
    const blank = ticket(8, 'blocked', { waits: '  ', blockedReason: 'Postponed by the owner' })
    const team = ticket(9, 'blocked', { waits: 'team', blockedReason: 'Review' })
    const owner = blockedOnOwner(10, { action: 'Pass item 2' })
    const tickets = [release, blank, team, owner, ticket(11, 'open'), ticket(12, 'work')]
    const asks = asksOf(sources({ tickets }))
    expect(asks.map((ask) => ask.target)).toEqual([{ kind: 'ticket', epic: 'worfy-memory', num: 10 }])
    expect(needYouCount(asks)).toBe(1)
    expect(waitingTickets(tickets).map((each) => each.num)).toEqual([7, 8])
    expect(acceptanceQueue([{ projectId: 'p', name: 'p', model: { tickets: [release] } }], { now: NOW }).find((group) => group.group === 'waits')?.rows).toEqual([])
  })
})

// ── Stage → step ─────────────────────────────────────────────────────────────

describe('Stage → step', () => {
  const STEPS: Readonly<Record<StageKind, string | null>> = {
    queued: null,
    implementing: 'working',
    ci: 'pr',
    'agent-review': 'pr',
    'human-review': 'pr',
    check: 'pr',
    release: 'pr',
    'gate-merge': 'landing',
    'awaiting-merge': 'landing',
    deploy: 'landing',
    closing: 'landing',
    done: null,
  }

  it.each([...STAGE_KINDS])('%s', (kind) => {
    expect(stepOf(kind)).toBe(STEPS[kind])
  })
})

// ── who a Ticket waits for ───────────────────────────────────────────────────

describe('calls without a result of a Ticket that is closed (worfy-polish ticket 567)', () => {
  const asked = (its: Ticket): string[] =>
    asksOf(sources({ tickets: [its, ticket(6, 'work')], autopilot: autopilot({ unknownSideEffects: [5, 6].map((num) => ({ epic: 'worfy-memory', ticket: num, actions: ['gh pr merge 41'], at: null })) }) })).map((ask) => ask.id)
  const FIFTH = 'ticket:worfy-memory/05:side-effects'
  const SIXTH = 'ticket:worfy-memory/06:side-effects'

  it('are asked about no more, whatever the state of Autopilot still names', () => {
    expect(asked(ticket(5, 'done'))).toEqual([SIXTH])
    expect(asked(ticket(5, 'work', { donePending: 41 }))).toEqual([SIXTH])
  })

  it('are asked about while it is open, in work, blocked, or done only in a branch that is not merged', () => {
    for (const state of ['open', 'work', 'blocked'] as const) expect(asked(ticket(5, state))).toEqual([FIFTH, SIXTH])
    expect(asked(ticket(5, 'done', { fromBranch: 'worfy-memory/05' }))).toEqual([FIFTH, SIXTH])
  })
})

describe('Ticket 0 (worfy-polish ticket 543)', () => {
  it('a Ticket from a file `00-…` that waits for the owner, or was left over calls without a result, leaves the list whole', () => {
    const asks = asksOf(sources({ tickets: [blockedOnOwner(0), blockedOnOwner(4)], autopilot: { last: null, cutOff: null, unknownSideEffects: [{ epic: 'worfy-memory', ticket: 0, actions: ['gh pr merge 41'], at: null }] } }))
    const list = askListSchema.parse({ projectId: 'p', revision: 1, asks })
    expect(list.asks.map((each) => each.target)).toEqual([0, 0, 4].map((num) => ({ kind: 'ticket', epic: 'worfy-memory', num })))
  })

  it('the state of Autopilot carries it, and «Checked, include» and the answer to it take it', () => {
    const unknown = autopilotStateSchema.shape.unknownSideEffects
    expect(unknown.safeParse([{ epic: 'worfy-memory', ticket: 0, actions: ['gh pr merge 41'] }]).success).toBe(true)
    expect(autopilotInclude.input.safeParse({ projectId: 'p-0000000a', epic: 'worfy-memory', ticket: 0 }).success).toBe(true)
    expect(asksAnswerSent.input.safeParse({ projectId: 'p-0000000a', epic: 'worfy-memory', num: 0 }).success).toBe(true)
    expect(asksAnswerSent.input.safeParse({ projectId: 'p-0000000a', epic: 'worfy-memory', num: -1 }).success).toBe(false)
  })
})

describe('who a Ticket waits for: one rule', () => {
  it('reads `Waits:` and the Status', () => {
    expect(whoWaits({ waits: 'owner' })).toBe('owner')
    expect(whoWaits({ waits: 'Mac mini' })).toBe('machine')
    expect(whoWaits({ waits: 'team' })).toBe('team')
    expect(whoWaits({ waits: 'agent' })).toBe('agent')
    expect(whoWaits({ waits: null })).toBeNull()
    expect(whoWaits({ waits: '' })).toBeNull()
    expect(whoWaits({ blocked: true, waits: null })).toBe('team')
    expect(whoWaits({ blocked: true, waits: 'agent' })).toBe('team')
    expect(whoWaits({ blocked: true, waits: 'Mac mini' })).toBe('machine')
    expect(whoWaits({ kind: 'done', blocked: true, waits: 'owner' })).toBeNull()
    expect(whoWaits({ kind: 'queued', waits: 'owner' })).toBeNull()
  })

  it('reads the three words without regard to case or spaces, as Autopilot reads `owner`', () => {
    expect(whoWaits({ waits: ' Owner ' })).toBe('owner')
    expect(whoWaits({ waits: 'TEAM' })).toBe('team')
    expect(whoWaits({ waits: 'Agent' })).toBe('agent')
  })

  // The rules each place had before this Ticket, as main had them (2026-12-04), over the values the Harness writes.
  const before = {
    pulse: (t: { kind: string; blocked: unknown; waits: string | null }): boolean =>
      t.kind !== 'queued' && t.kind !== 'done' && (t.blocked !== null || (t.waits !== null && t.waits !== 'agent')),
    notify: (waits: string | null | undefined): boolean => waits !== null && waits !== undefined && waits !== '' && waits !== 'team' && waits !== 'agent',
    acceptance: (t: Pick<Ticket, 'state' | 'waits'>): boolean => t.state === 'blocked' && ownersOwn(t),
    stuck: (kind: StageKind, waits: string | null): number | null => {
      if (kind === 'done') return null
      if (['human-review', 'release', 'awaiting-merge'].includes(kind) || waits === 'owner' || waits === 'team') return PEOPLE_STUCK_MS
      return ['implementing', 'agent-review', 'ci', 'gate-merge'].includes(kind) ? AGENT_STUCK_MS : null
    },
  }
  const WAITS = [null, 'owner', 'team', 'agent', 'Mac mini'] as const
  const STATES: readonly TicketState[] = ['none', 'open', 'work', 'blocked', 'done']

  it('the Project card and the dot of the Pipeline count as before', () => {
    for (const kind of STAGE_KINDS)
      for (const blocked of [null, { reason: 'x' }])
        for (const waits of WAITS) expect(pulseWaits({ kind, blocked, waits }), `${kind} ${String(blocked)} ${waits}`).toBe(before.pulse({ kind, blocked, waits }))
  })

  it('the notifications and the attention core take the same persons as before', () => {
    for (const state of ['none', 'work', 'blocked'] as const) for (const waits of [...WAITS, undefined]) expect(notifyWaits({ state, waits }), `${state} ${String(waits)}`).toBe(before.notify(waits))
  })

  it('a `Waits:` line left in an open or a done Ticket names nobody for the notifications and the attention core (worfy-polish ticket 543)', () => {
    for (const state of ['open', 'done'] as const) for (const waits of WAITS) expect(notifyWaits({ state, waits }), `${state} ${waits}`).toBe(false)
  })

  it('Acceptance takes the same Tickets of Waits for you as before', () => {
    for (const state of STATES)
      for (const waits of WAITS) {
        const t = blockedOnOwner(1, { state, waits })
        const groups = acceptanceQueue([{ projectId: 'p', name: 'p', model: { tickets: [t] } }], { now: NOW })
        expect(groups.find((group) => group.group === 'waits')!.rows.length === 1, `${state} ${waits}`).toBe(before.acceptance(t))
      }
  })

  it('the stuck threshold of the Pipeline is as before', () => {
    for (const kind of STAGE_KINDS) for (const waits of WAITS) expect(stuckAfterMs({ kind, ...(kind === 'check' ? { name: 'windows' } : {}) }, waits), `${kind} ${waits}`).toBe(before.stuck(kind, waits))
  })

  it('each place keeps its own meaning: Needs you only the owner, the notifications a person, the dot anyone but an agent', () => {
    expect(asksOf(sources({ tickets: [ticket(1, 'blocked', { waits: 'Mac mini' }), ticket(2, 'blocked', { waits: 'team' }), ticket(3, 'blocked')] }))).toEqual([])
    expect(notifyWaits({ state: 'blocked', waits: 'Mac mini' })).toBe(true)
    expect(pulseWaits({ kind: 'human-review', blocked: null, waits: 'team' })).toBe(true)
    expect(pulseWaits({ kind: 'implementing', blocked: null, waits: 'agent' })).toBe(false)
  })
})
