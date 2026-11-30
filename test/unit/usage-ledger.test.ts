// The usage ledger (src/shared/usage/ledger.ts; worfy-limits-ledger ticket 03): the responses of a period cut by Epic,
// Ticket, Session, role, round, model and Vendor, with the period's total. A response belongs to the fact it falls in
// by Session and time: an agent or a turn of a Run (Flight Recorder), else a Subagent or a turn of Work track, else the
// Binding on the Canvas. The Orchestrator is a row of its Epic, never shared out among Tickets; the verifier and the
// Assistant are roles of their own; a doubtful Ticket is «No Ticket»; the other folders of the Machine are one row with
// no names. The facts and responses are literals: no transcript is read, no model is called.
import { readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import type { RunFacts, WorkFact as RunWork } from '../../src/shared/flight-recorder/facts'
import type { WorkFact as TrackFact } from '../../src/shared/work-track/facts'
import { costOf } from '../../src/shared/usage/response.mjs'
import {
  buildLedger,
  NO_TICKET,
  OTHER_PROJECTS,
  type Ledger,
  type LedgerInput,
  type LedgerResponse,
  type LedgerRow,
} from '../../src/shared/usage/ledger'

const T = (hhmm: string): string => `2026-11-20T${hhmm}:00.000Z`
const at = (hhmm: string): number => Date.parse(T(hhmm))

const period = { start: at('09:00'), end: at('18:00') }

/** A response of `tokens` uncached input tokens: a row's tokens tell which responses went into it. */
function response(session: string, subagent: string | null, hhmm: string, tokens: number, more: Partial<LedgerResponse> = {}): LedgerResponse {
  return { session, subagent, ts: at(hhmm), model: 'claude-opus-5-5', fast: false, input: tokens, output: 0, cacheRead: 0, write5m: 0, write1h: 0, ...more }
}

const agent = (id: string, from: string, to: string, more: Partial<RunWork> = {}): RunWork => ({
  id,
  kind: 'agent',
  ticket: 'e/01',
  name: 'impl-01',
  agentType: 'worfy:implementer',
  session: 'orch',
  agent: id.split('#')[0]!,
  start: T(from),
  end: T(to),
  startSource: 'transcript',
  endSource: 'transcript',
  ...more,
})

/** A Run of Epic `e`: one Wave of e/01 and e/02 sent to the Orchestrator Session `orch`. */
function run(over: Partial<RunFacts> = {}): RunFacts {
  return {
    run: { id: 'run-1', startedAt: T('10:00'), stoppedAt: T('14:00'), live: false, outcome: 'ok' },
    now: T('14:00'),
    pipeline: DEFAULT_PIPELINE,
    waves: [{ number: 1, startedAt: T('10:00'), finishedAt: T('14:00'), tickets: ['e/01', 'e/02'], session: 'orch' }],
    ticketEvents: [
      { ticket: 'e/01', at: T('10:05'), source: 'journal', event: 'status', state: 'claimed' },
      { ticket: 'e/02', at: T('10:05'), source: 'journal', event: 'status', state: 'claimed' },
    ],
    work: [],
    retryCauses: [],
    waits: [],
    turns: [{ id: 'orch:1', start: T('10:00'), end: T('13:00'), tickets: ['e/01'], session: 'orch', startSource: 'transcript', endSource: 'transcript' }],
    lost: [],
    orchestratorMarks: [],
    ...over,
  }
}

/** A Subagent of Work track in Session `m`, the id as the reader writes it. */
const subagent = (agentId: string, title: string, from: string, to: string, more: Partial<TrackFact> = {}): TrackFact => ({
  id: `subagent:m:${agentId}`,
  kind: 'subagent',
  start: T(from),
  end: T(to),
  outcome: 'ok',
  session: 'm',
  source: 'transcript',
  title,
  ...more,
})

const turn = (session: string, from: string, to: string, more: Partial<TrackFact> = {}): TrackFact => ({
  id: `turn:${session}:${from}`,
  kind: 'turn',
  start: T(from),
  end: T(to),
  outcome: 'ok',
  session,
  source: 'transcript',
  title: session,
  ...more,
})

const ledger = (input: Partial<LedgerInput>): Ledger => buildLedger({ period, responses: [], ...input })

/** The tokens of each row of a slice, by key. */
const tokensBy = (rows: readonly LedgerRow[]): Record<string, number> => Object.fromEntries(rows.map((row) => [row.key, row.tokens]))
const row = (rows: readonly LedgerRow[], key: string): LedgerRow => {
  const found = rows.find((item) => item.key === key)
  if (found === undefined) throw new Error(`no row ${key} in ${JSON.stringify(rows.map((item) => item.key))}`)
  return found
}

// ── a Run: roles, the Orchestrator's row, rounds ─────────────────────────────

const runWork: RunWork[] = [
  agent('a-impl#1', '10:10', '10:40'),
  agent('a-ver#1', '10:45', '11:00', { name: 'verify-01', agentType: 'worfy:reviewer', outcome: 'rejected', reason: 'REJECTED: missing test' }),
  agent('a-rev#1', '10:45', '11:00', { name: 'review-01-correctness', agentType: 'worfy:reviewer' }),
  agent('a-impl#2', '11:05', '11:30'),
  agent('a-scout#1', '10:10', '10:20', { ticket: 'e/02', name: 'scout-02', agentType: 'worfy:scout' }),
  agent('b-impl#1', '10:10', '10:30', { ticket: 'e/02', name: 'impl-02' }),
  agent('b-impl#2', '11:00', '11:20', { ticket: 'e/02', name: 'impl-02' }),
  agent('a-sk#1', '11:35', '11:40', { name: 'sceptic-01-a', agentType: 'general-purpose' }),
  agent('a-run#1', '12:00', '12:10', { ticket: null, name: 'helper', agentType: 'general-purpose' }),
]
const runResponses = [
  response('orch', null, '10:02', 1),
  response('orch', null, '12:00', 2),
  response('orch', 'a-impl', '10:20', 10),
  response('orch', 'a-ver', '10:50', 40),
  response('orch', 'a-rev', '10:55', 80),
  response('orch', 'a-impl', '11:10', 20),
  response('orch', 'a-scout', '10:15', 100),
  response('orch', 'b-impl', '10:20', 200),
  response('orch', 'b-impl', '11:10', 400),
  response('orch', 'a-sk', '11:37', 800),
  response('orch', 'a-run', '12:05', 1600),
]
const inRun = (): Ledger => ledger({ runs: [run({ work: runWork, retryCauses: [{ ticket: 'e/02', kind: 'agent', at: T('10:50'), reason: 'narrow round', source: 'journal' }] })], responses: runResponses })

describe('usage ledger: a Run', () => {
  it('give each role its row: the verifier apart from the reviewers, a sceptic with the reviewers', () => {
    expect(tokensBy(inRun().roles)).toEqual({ orchestrator: 3, implementer: 630, verifier: 40, reviewer: 880, scout: 100, subagent: 1600 })
    expect(row(inRun().roles, 'verifier').label).toBe('Verifier')
  })

  it('keep the Orchestrator a row of its Epic: none of its weight goes to the Tickets of the Wave', () => {
    const result = inRun()
    expect(tokensBy(result.tickets)).toEqual({ 'orchestrator:e': 3, 'e/01': 950, 'e/02': 700, [NO_TICKET.key]: 1600 })
    expect(row(result.tickets, 'orchestrator:e').label).toBe('Orchestrator · e')
    // Work of the Run as a whole has no Ticket but has the Run's Epic.
    expect(tokensBy(result.epics)).toEqual({ e: 3253 })
  })

  it('count attempt 1 a first pass and attempt 2 a rework with its cause; the Orchestrator by no round', () => {
    expect(tokensBy(inRun().rounds)).toEqual({ first: 2830, 'rework:rejected': 20, 'rework:narrow-round': 400, none: 3 })
    expect(row(inRun().rounds, 'rework:rejected').label).toBe('Rework · rejected')
  })

  it('give a response no fact holds by its Session and time to nobody: «No Ticket», another Subagent', () => {
    // a-impl answered after its stretch ended, and an agent of another Session has the same id.
    const result = ledger({ runs: [run({ work: runWork })], responses: [response('orch', 'a-impl', '10:50', 5), response('other', 'a-impl', '10:20', 7)] })
    expect(tokensBy(result.tickets)).toEqual({ [NO_TICKET.key]: 12 })
    expect(tokensBy(result.roles)).toEqual({ subagent: 12 })
  })
})

// ── outside a Run: Work track, the Canvas, the Orchestrator ──────────────────

describe('usage ledger: outside a Run', () => {
  const track: TrackFact[] = [
    subagent('c-impl#1', 'impl-04', '15:00', '15:20', { epic: 'f', ticket: '04' }),
    subagent('c-ver#1', 'verify-04', '15:25', '15:30', { epic: 'f', ticket: '04', outcome: 'rejected' }),
    subagent('c-impl#2', 'impl-04', '15:35', '15:50', { epic: 'f', ticket: '04' }),
    subagent('c-x#1', 'helper', '15:00', '15:10'),
    // A Ticket with no Epic, in its chain or its own: the reader was not sure.
    subagent('c-y#1', 'impl-05', '15:00', '15:10', { ticket: '05' }),
    turn('side', '14:55', '15:05', { epic: 'e', ticket: '03' }),
    turn('orch', '15:55', '16:10', { epic: 'e', ticket: '01' }),
  ]
  const responses = [
    response('m', 'c-impl', '15:10', 10),
    response('m', 'c-ver', '15:27', 20),
    response('m', 'c-impl', '15:40', 40),
    response('m', 'c-x', '15:05', 80),
    response('m', 'c-y', '15:05', 100),
    response('m', 'c-gone', '15:05', 200),
    response('side', null, '15:00', 400),
    response('loose', null, '15:30', 800),
    response('orch', null, '16:00', 1600),
    response('canvas', null, '17:00', 3200),
  ]
  const outside = (): Ledger =>
    ledger({ workTrack: track, responses, orchestrators: ['orch'], bindings: [{ session: 'canvas', subagent: null, target: { kind: 'ticket', epic: 'g', num: 7 } }] })

  it('take the Ticket of a Work track fact the reader is sure of, the Binding on the Canvas, else «No Ticket»', () => {
    expect(tokensBy(outside().tickets)).toEqual({ 'f/04': 70, 'e/03': 400, 'g/07': 3200, 'orchestrator:e': 1600, [NO_TICKET.key]: 1180 })
    expect(row(outside().tickets, NO_TICKET.key).label).toBe('No Ticket')
  })

  it('make the implementer of a Ticket after a REJECTED verdict a rework', () => {
    expect(tokensBy(outside().rounds)).toEqual({ first: 10, 'rework:rejected': 40, none: 6400 })
  })

  it('give a Session the Orchestrator role by the list of Orchestrators, and keep its Ticket off it', () => {
    expect(tokensBy(outside().roles)).toEqual({ implementer: 150, verifier: 20, subagent: 280, session: 4400, orchestrator: 1600 })
    expect(tokensBy(outside().epics)).toEqual({ f: 70, e: 2000, g: 3200, 'no-epic': 1180 })
  })

  it('prefer the Run to Work track for a response both hold', () => {
    const both = ledger({ runs: [run({ work: runWork })], workTrack: [turn('orch', '10:00', '10:30', { epic: 'x' })], responses: [response('orch', null, '10:02', 1)], orchestrators: [] })
    expect(tokensBy(both.epics)).toEqual({ e: 1 })
    expect(tokensBy(both.roles)).toEqual({ orchestrator: 1 })
  })
})

// ── the Assistant, other folders, models, Vendors, the period ────────────────

describe('usage ledger: the period', () => {
  const others = [response('secret-session-1', null, '12:00', 1000, { model: 'claude-sonnet-5-5' }), response('secret-session-2', 'secret-agent', '13:00', 2000)]
  const mixed = (): Ledger =>
    ledger({
      runs: [run({ work: runWork })],
      responses: [
        ...runResponses,
        response('thread-1', null, '12:30', 5000, { model: 'gpt-5.5-codex', vendor: 'codex' }),
        response('orch', null, '08:00', 7),
        response('orch', null, '18:00', 9),
      ],
      assistant: [
        { at: at('12:00'), model: 'claude-sonnet-5-5', usage: { inputTokens: 10_000, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.5 },
        { at: at('08:59'), model: 'claude-sonnet-5-5', usage: { inputTokens: 1, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.25 },
      ],
      otherProjects: others,
    })

  it('give the Assistant its own role, Session row and weight from its usage.json', () => {
    const result = mixed()
    expect(row(result.roles, 'assistant')).toMatchObject({ tokens: 10_000, weight: 0.5, label: 'Assistant' })
    expect(row(result.sessions, 'assistant').tokens).toBe(10_000)
  })

  it('show the other folders as one row in every slice, with no name of theirs', () => {
    const result = mixed()
    for (const slice of [result.epics, result.tickets, result.sessions, result.roles, result.rounds, result.models, result.vendors]) {
      expect(row(slice, OTHER_PROJECTS.key)).toMatchObject({ tokens: 3000, label: 'Other Projects on this Machine', responses: 2 })
    }
    expect(JSON.stringify(result)).not.toMatch(/secret/u)
  })

  it('cut by model and by Vendor; a Codex response has tokens but no weight', () => {
    const result = mixed()
    expect(tokensBy(result.vendors)).toEqual({ claude: 13_253, codex: 5000, [OTHER_PROJECTS.key]: 3000 })
    expect(row(result.vendors, 'codex')).toMatchObject({ label: 'Codex', weight: 0 })
    expect(tokensBy(result.models)).toEqual({ 'claude-opus-5-5': 3253, 'claude-sonnet-5-5': 10_000, 'gpt-5.5-codex': 5000, [OTHER_PROJECTS.key]: 3000 })
  })

  it('total the period, its end left out, and make every slice add up to the total', () => {
    const result = mixed()
    expect(result.total.tokens).toBe(3253 + 5000 + 10_000 + 3000)
    expect(result.total.responses).toBe(runResponses.length + 1 + 1 + 2)
    const weight = runResponses.reduce((sum, item) => sum + costOf(item).cost, 0) + 0.5 + others.reduce((sum, item) => sum + costOf(item).cost, 0)
    expect(result.total.weight).toBeCloseTo(weight, 12)
    for (const slice of [result.epics, result.tickets, result.sessions, result.roles, result.rounds, result.models, result.vendors]) {
      expect(slice.reduce((sum, item) => sum + item.tokens, 0)).toBe(result.total.tokens)
      expect(slice.reduce((sum, item) => sum + item.weight, 0)).toBeCloseTo(result.total.weight, 12)
      expect(slice.reduce((sum, item) => sum + item.responses, 0)).toBe(result.total.responses)
    }
  })

  it('give each row its tokens by kind, its weight and the share of its context read from the cache', () => {
    const result = ledger({ responses: [response('s', null, '10:00', 100, { output: 50, cacheRead: 300, write5m: 60, write1h: 40 })] })
    expect(row(result.sessions, 's')).toMatchObject({ input: 100, output: 50, cacheRead: 300, cacheWrite: 100, tokens: 550, cacheReadShare: 0.6, responses: 1 })
    expect(row(result.sessions, 's').weight).toBeCloseTo((100 * 4 + 50 * 20 + 300 * 0.2 + 60 * 5 + 40 * 8) / 1e6, 12)
    expect(ledger({ responses: [response('s', null, '10:00', 0, { output: 5 })] }).total.cacheReadShare).toBeNull()
    expect(ledger({}).total).toMatchObject({ tokens: 0, weight: 0, responses: 0, cacheReadShare: null })
  })

  it('import neither Node nor the DOM', () => {
    const text = readFileSync(join(import.meta.dirname, '../../src/shared/usage/ledger.ts'), 'utf8')
    const builtins = new Set(builtinModules)
    for (const [, source = ''] of text.matchAll(/^\s*(?:import|export)[^'"]*from\s*['"]([^'"]+)['"]/gmu)) {
      expect([source, source.startsWith('node:') || builtins.has(source.split('/')[0] ?? '') || source.startsWith('electron')]).toEqual([source, false])
    }
    expect(/\b(?:window|document|process|fetch)\s*[.(]/u.test(text)).toBe(false)
  })
})
