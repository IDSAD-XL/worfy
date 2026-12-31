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
  turnLookup,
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

/** A Subagent of Work track, the id as the reader writes it (rawAgent of src/main/work-track/transcripts.ts). */
const subagent = (session: string, agentId: string, title: string, from: string, to: string, more: Partial<TrackFact> = {}): TrackFact => ({
  id: `subagent:${session}:${agentId}`,
  kind: 'subagent',
  start: T(from),
  end: T(to),
  outcome: 'ok',
  session,
  source: 'transcript',
  title,
  ...more,
})

/**
 * A Wave of a Run as Work track's service writes it: the Session it went to, its Epic, its Ticket only when it was
 * sent with one (src/main/work-track/service.ts, withWaveParents gives the Session's turns and Subagents it as parent).
 */
const wave = (id: string, session: string, epic: string, from: string, to: string, ticket?: string): TrackFact => ({
  id,
  kind: 'wave',
  start: T(from),
  end: T(to),
  outcome: 'ok',
  session,
  epic,
  ...(ticket === undefined ? {} : { ticket }),
  source: 'journal',
  title: 'Wave 1',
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

  it('make the Session of a Wave the Orchestrator only within the Run', () => {
    const after = ledger({ runs: [run({ work: runWork })], responses: [response('orch', null, '15:00', 3)] })
    expect(tokensBy(after.roles)).toEqual({ session: 3 })
  })
})

// ── outside a Run: Work track, the Canvas, the Orchestrator ──────────────────

describe('usage ledger: outside a Run', () => {
  // The facts as the readers give them: a Subagent or a turn has no Ticket or Epic of its own, only the Wave it ran in
  // as its parent (or the Subagent that started it).
  const track: TrackFact[] = [
    wave('wave:r1:1', 'm', 'f', '14:50', '15:55', '04'),
    subagent('m', 'c-impl#1', 'impl-04', '15:00', '15:20', { parent: 'wave:r1:1' }),
    subagent('m', 'c-ver#1', 'verify-04', '15:25', '15:30', { parent: 'wave:r1:1', outcome: 'rejected' }),
    subagent('m', 'c-impl#2', 'impl-04', '15:35', '15:50', { parent: 'wave:r1:1' }),
    subagent('m', 'c-sub#1', 'helper', '15:36', '15:40', { parent: 'subagent:m:c-impl#2' }),
    // A Wave of several Tickets: its Epic is sure, its Ticket is not.
    wave('wave:r2:1', 'm2', 'h', '14:50', '15:55'),
    subagent('m2', 'e-x#1', 'helper', '15:00', '15:10', { parent: 'wave:r2:1' }),
    // A REJECTED of another Ticket, before the first implementer of f/04: no rework for f/04.
    wave('wave:r3:1', 'm3', 'f', '14:50', '15:55', '05'),
    subagent('m3', 'd-ver#1', 'verify-05', '14:52', '14:55', { parent: 'wave:r3:1', outcome: 'rejected' }),
    subagent('n', 'c-x#1', 'helper', '15:00', '15:10'),
    wave('wave:r4:1', 'orch', 'e', '15:50', '16:20', '01'),
    turn('orch', '15:55', '16:10', { parent: 'wave:r4:1' }),
    // Subagents of a Session on the Canvas, bound to g/07 one by one.
    subagent('canvas', 'k-impl#1', 'impl-07', '16:30', '16:40'),
    subagent('canvas', 'k-ver#1', 'verify-07', '16:42', '16:45', { outcome: 'rejected' }),
    subagent('canvas', 'k-impl#2', 'impl-07', '16:50', '16:59'),
  ]
  const responses = [
    response('m', 'c-impl', '15:10', 10),
    response('m', 'c-ver', '15:27', 20),
    response('m', 'c-impl', '15:40', 40),
    response('m', 'c-sub', '15:38', 80),
    response('m2', 'e-x', '15:05', 100),
    response('n', 'c-x', '15:05', 200),
    response('m', 'c-gone', '15:05', 400),
    response('loose', null, '15:30', 800),
    response('orch', null, '16:00', 1600),
    response('orch2', null, '16:00', 3200),
    response('canvas', null, '17:00', 6400),
    response('canvas', 'k-impl', '16:35', 12_800),
    response('canvas', 'k-ver', '16:43', 25_600),
    response('canvas', 'k-impl', '16:55', 51_200),
  ]
  const g07 = { kind: 'ticket', epic: 'g', num: 7 } as const
  const outside = (): Ledger =>
    ledger({
      workTrack: track,
      responses,
      orchestrators: ['orch2'],
      bindings: [
        { session: 'canvas', subagent: null, target: g07 },
        { session: 'canvas', subagent: 'k-impl', target: g07 },
        { session: 'canvas', subagent: 'k-ver', target: g07 },
        // A Binding on an Orchestrator Session does not make it a Ticket's or an Epic's.
        { session: 'orch2', subagent: null, target: { kind: 'ticket', epic: 'g', num: 9 } },
      ],
    })

  it('take the Ticket of a Wave of one Ticket up the parent chain, the Binding on the Canvas, else «No Ticket»', () => {
    expect(tokensBy(outside().tickets)).toEqual({ 'f/04': 150, 'g/07': 96_000, 'orchestrator:e': 1600, orchestrator: 3200, [NO_TICKET.key]: 1500 })
    expect(row(outside().tickets, NO_TICKET.key).label).toBe('No Ticket')
  })

  it('make the implementer of a Ticket after a REJECTED verdict of that Ticket a rework, by the Wave or by the Binding', () => {
    expect(tokensBy(outside().rounds)).toEqual({ first: 12_810, 'rework:rejected': 51_240, none: 38_400 })
  })

  it('give a Session the Orchestrator role by its Wave or the list of Orchestrators, and keep a Ticket off it', () => {
    expect(tokensBy(outside().roles)).toEqual({ implementer: 64_050, verifier: 25_620, subagent: 780, session: 7200, orchestrator: 4800 })
    expect(tokensBy(outside().epics)).toEqual({ f: 150, g: 96_000, e: 1600, h: 100, 'no-epic': 4600 })
  })

  it('keep a bound implementer stretch begun before the REJECTED a first pass to its end', () => {
    const result = ledger({
      workTrack: [subagent('canvas', 'k-impl#1', 'impl-07', '16:30', '16:40'), subagent('canvas', 'k-ver#1', 'verify-07', '16:31', '16:33', { outcome: 'rejected' })],
      responses: [response('canvas', 'k-impl', '16:38', 5)],
      bindings: [
        { session: 'canvas', subagent: 'k-impl', target: g07 },
        { session: 'canvas', subagent: 'k-ver', target: g07 },
      ],
    })
    expect(tokensBy(result.rounds)).toEqual({ first: 5 })
  })

  it('count the three responses of the Wave «epic f, ticket 04» to f/04, the last a rework after REJECTED', () => {
    const result = ledger({ workTrack: track.slice(0, 4), responses: responses.slice(0, 3) })
    expect(tokensBy(result.tickets)).toEqual({ 'f/04': 70 })
    expect(tokensBy(result.rounds)).toEqual({ first: 10, 'rework:rejected': 40, none: 20 })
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

// worfy-polish ticket 193, review of #2482: a response found its turn by a pass over the Session's turns, and a Session
// of 60k turns had the ledger take 24 s in the transcript index's worker, past its 30 s deadline at the next poll.
describe('the turn of a response', () => {
  /** A random number generator with a seed: the same fixture on every run. */
  function random(seed: number): () => number {
    let state = seed
    return () => {
      state = (state * 1_103_515_245 + 12_345) % 2 ** 31
      return state / 2 ** 31
    }
  }
  const BASE = Date.parse('2026-11-20T09:00:00.000Z')
  const iso = (offset: number): string => new Date(BASE + offset * 1000).toISOString()
  /** A turn from `from` to `to` seconds after BASE; `to` null — still open. */
  const timed = (id: string, from: number, to: number | null): TrackFact => ({ id, kind: 'turn', start: iso(from), end: to === null ? null : iso(to), outcome: 'ok', session: 'S', source: 'transcript', title: 'S' })
  const linear = (turns: readonly TrackFact[], ts: number): TrackFact | undefined =>
    turns.find((item) => Date.parse(item.start) <= ts && (item.end === null || ts <= Date.parse(item.end)))

  it('is the first turn that holds its time, as a pass over the turns finds it, for turns in any order', () => {
    const next = random(193)
    for (let round = 0; round < 60; round++) {
      // Turns in time order, some touching (equal start and end), some overlapping, some open; every few rounds
      // shuffled, which the lookup must answer as well.
      const turns: TrackFact[] = []
      let at = Math.floor(next() * 20)
      const count = 1 + Math.floor(next() * 40)
      for (let index = 0; index < count; index++) {
        const length = Math.floor(next() * 4)
        const open = next() < 0.05
        turns.push(timed(`t${round}-${index}`, at, open ? null : at + length))
        at += next() < 0.2 ? 0 : next() < 0.3 ? length : length + 1 + Math.floor(next() * 3)
        if (next() < 0.1) at = Math.max(0, at - 2)
      }
      if (round % 5 === 4) turns.sort(() => next() - 0.5)
      const find = turnLookup(turns)
      // Every second from before the first turn to after the last, and on half a second.
      for (let second = -3; second <= at + 6; second++) {
        for (const ts of [BASE + second * 1000, BASE + second * 1000 + 500]) expect(find(ts)?.id, `round ${round} at ${second}`).toBe(linear(turns, ts)?.id)
      }
    }
    expect(turnLookup([])(BASE)).toBeUndefined()
    expect(turnLookup([timed('bad', 0, 5), { ...timed('nan', 1, 2), start: 'not a time' }])(BASE + 3000)?.id).toBe('bad')
  })

  it('takes well under the deadline of a question for a Session of 60k turns and 70k responses', () => {
    const turns = Array.from({ length: 60_000 }, (_, index) => timed(`turn-${index}`, index * 10, index * 10 + 6))
    const next = random(60)
    const responses: LedgerResponse[] = Array.from({ length: 70_000 }, () => ({ session: 'S', subagent: null, ts: BASE + Math.floor(next() * 600_000) * 1000, model: 'claude-opus-5-5', fast: false, input: 1, output: 0, cacheRead: 0, write5m: 0, write1h: 0 }))
    const began = performance.now()
    const built = buildLedger({ period: { start: BASE - 1000, end: BASE + 700_000_000 }, responses, workTrack: turns })
    const took = performance.now() - began
    expect(built.total.responses).toBe(70_000)
    // A bound of the app's own (the worker's 30 s deadline), not a test time limit: the pass over the turns took 24 s.
    expect(took).toBeLessThan(5_000)
  })
})

// worfy-polish ticket 619: the round of an implementer's response asked every REJECTED Subagent for its Ticket, and each
// of those looked its Binding up by a pass over all the Bindings. A Session of 3000 Subagents held the worker of the
// transcript index for more than ten minutes in one piece, past the deadline of every question it had.
describe('the round and the Binding of a response', () => {
  const minute = (offset: number): string => new Date(at('09:00') + offset * 60_000).toISOString()
  const bound = (session: string, agentId: string | null, num: number): NonNullable<LedgerInput['bindings']>[number] => ({ session, subagent: agentId, target: { kind: 'ticket', epic: 'e', num } })

  it('looks at each Binding once, whatever the number of responses and REJECTED Subagents', () => {
    const AGENTS = 300
    let looks = 0
    const bindings = Array.from({ length: AGENTS }, (_, n) => {
      const { subagent: agentId, target } = bound('S', `a${n}`, Math.floor(n / 2))
      return {
        get session() {
          looks++
          return 'S'
        },
        subagent: agentId,
        target,
      }
    })
    // An implementer and its verifier in turn; every verifier ends REJECTED.
    const workTrack = Array.from({ length: AGENTS }, (_, n) =>
      subagent('S', `a${n}`, n % 2 === 0 ? 'impl-01' : 'verify-01', '09:00', '09:00', { start: minute(n), end: minute(n + 1), outcome: n % 2 === 0 ? 'ok' : 'rejected' }),
    )
    const responses = Array.from({ length: AGENTS * 10 }, (_, n) => ({ ...response('S', `a${n % AGENTS}`, '09:00', 1), ts: Date.parse(minute(n % AGENTS)) + 1000 }))
    const built = ledger({ workTrack, bindings, responses })
    expect(built.total.responses).toBe(AGENTS * 10)
    expect(built.tickets).toHaveLength(AGENTS / 2)
    expect(looks).toBeLessThanOrEqual(AGENTS * 4)
  })

  it('says now and then that it goes on, also over responses it leaves out', () => {
    let steps = 0
    const responses = Array.from({ length: 10_000 }, (_, n) => ({ ...response('S', null, '10:00', 1), ts: n < 5000 ? 0 : at('10:00') }))
    expect(ledger({ responses, onStep: () => void steps++ }).total.responses).toBe(5000)
    expect(steps).toBeGreaterThanOrEqual(5)
    expect(steps).toBeLessThan(100)
  })

  it('takes the first of two Bindings of one agent, and a Session apart from its Subagents', () => {
    const built = ledger({ bindings: [bound('S', 'a', 1), bound('S', 'a', 2), bound('S', null, 3)], responses: [response('S', 'a', '10:00', 1), response('S', null, '10:00', 10), response('S', 'b', '10:00', 100)] })
    expect(tokensBy(built.tickets)).toEqual({ 'e/01': 1, 'e/03': 10, [NO_TICKET.key]: 100 })
  })

  it('counts a rework from the end of the first REJECTED of the Ticket on, whatever their order', () => {
    const built = ledger({
      workTrack: [
        subagent('S', 'before', 'impl-01', '10:00', '10:10'),
        subagent('S', 'after', 'impl-01', '11:00', '11:10'),
        subagent('S', 'other', 'impl-02', '11:00', '11:10'),
        subagent('S', 'late', 'verify-01', '12:00', '12:10', { outcome: 'rejected' }),
        subagent('S', 'first', 'verify-01', '10:50', '11:00', { outcome: 'rejected' }),
        subagent('S', 'broken', 'verify-02', '10:00', '10:10', { outcome: 'rejected', end: 'not a time' }),
      ],
      bindings: [bound('S', 'before', 1), bound('S', 'after', 1), bound('S', 'other', 2), bound('S', 'late', 1), bound('S', 'first', 1), bound('S', 'broken', 2)],
      responses: [response('S', 'before', '10:05', 1), response('S', 'after', '11:05', 10), response('S', 'other', '11:05', 100)],
    })
    expect(tokensBy(built.rounds)).toEqual({ first: 101, 'rework:rejected': 10 })
  })
})
