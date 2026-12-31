// The usage ledger (Epic worfy-limits-ledger, ticket 03): the model responses of a period cut by Epic, Ticket, Session,
// role, round, model and Vendor, with the period's total. Each row holds tokens by kind, their weight in API dollars
// (response.mjs) and the share of its context read from the prompt cache. Pure: no Node, no DOM; nothing is stored.
//
// A response belongs to the fact it falls in by Session and time, first found wins:
// 1. a Run (Flight Recorder): the agent work whose Session and agent id are the response's and whose span holds its
//    time, or — for a response of a main Session — the Orchestrator Session of a Wave or a turn of the Run;
// 2. Work track: the Subagent or the turn of the same Session (and Subagent) that holds its time;
// 3. the Binding of the Session or Subagent on the Canvas.
// What none of them holds goes to «No Ticket»: a wrong Ticket moves weight between Tickets, «No Ticket» only shows it
// was not placed (the spec's risk «the Ticket of a response guessed wrong»).
//
// The Orchestrator is a row of its Epic in the Ticket slice, never shared out among the Tickets of a Wave, and is not
// cut by rounds. The Assistant's calls come from its usage.json, weighed by their `costUsd` (the same unit). The
// responses of the other folders of this Machine are one row «Other Projects on this Machine» in every slice, whatever
// their Session or model, so no name of theirs leaves the ledger and every slice adds up to the total. The caller does
// not pass the transcripts of the Assistant's own Sessions as responses: usage.json already counts them.
import { harnessName } from '../agent/subagent-type'
import type { UsageCall } from '../assistant/budget'
import { bindingTargetLabel, type BindingTarget } from '../binding/resolve'
import { buildTimeline, type RunFacts, type Span } from '../flight-recorder/spans'
import { VENDOR_LABELS, type VendorId } from '../vendors/vendor'
import type { WorkFact as TrackFact } from '../work-track/facts'
import { costOf, type UsageRecord } from './response.mjs'

// ── the input ────────────────────────────────────────────────────────────────

/** A model response the ledger counts: a UsageRecord of a reader, with the Vendor that ran it (Claude Code when absent). */
export interface LedgerResponse extends Pick<UsageRecord, 'session' | 'subagent' | 'ts' | 'model' | 'fast' | 'input' | 'output' | 'cacheRead' | 'write5m' | 'write1h'> {
  vendor?: VendorId
}

/** A call of the Assistant as its usage.json keeps it. */
export type AssistantCall = Pick<UsageCall, 'at' | 'model' | 'usage' | 'costUsd'>

/** The Binding of a Session (`subagent` null) or of one of its Subagents on the Canvas. */
export interface SessionBinding {
  session: string
  subagent: string | null
  target: BindingTarget
}

export interface LedgerInput {
  /** The period, ms since the epoch: from `start`, up to but not including `end`. */
  period: { start: number; end: number }
  /** The responses of this Project's transcripts, each counted once (mergeById). */
  responses: readonly LedgerResponse[]
  /** The facts of the Runs of the period. */
  runs?: readonly RunFacts[]
  /** The facts of Work track for the period. */
  workTrack?: readonly TrackFact[]
  /** The Sessions known as Orchestrators outside a Run (the Orchestrator Node of the Canvas). */
  orchestrators?: readonly string[]
  bindings?: readonly SessionBinding[]
  /** The calls of usage.json of the Assistant. */
  assistant?: readonly AssistantCall[]
  /** The responses of the other folders of this Machine: only their counts, time and model are read. */
  otherProjects?: readonly LedgerResponse[]
  /**
   * Only the responses placed on this Ticket (`<epic>/<NN>`): the ledger of one Ticket. The Assistant's calls, the
   * other folders and the Orchestrator are no Ticket's, so none of them is in it.
   */
  ticket?: string
  /** Called now and then while the responses are placed (STEP_RESPONSES), for a caller that says it works on. */
  onStep?: () => void
}

/** After how many responses onStep is called: the call costs nothing beside them, and a step lasts a few ms. */
const STEP_RESPONSES = 1024

/** Where a response belongs: its role, its Epic and its Ticket (`<epic>/<NN>`; null for «No Ticket» and the Orchestrator). */
export interface LedgerPlace {
  role: LedgerRole
  epic: string | null
  ticket: string | null
}

// ── the output ───────────────────────────────────────────────────────────────

export interface LedgerTotals {
  responses: number
  input: number
  output: number
  cacheRead: number
  /** Written to the cache, 5-minute and 1-hour lifetimes together. */
  cacheWrite: number
  tokens: number
  /** API dollars (response.mjs). Claude Code responses only: Codex has tokens and no weight in this Epic. */
  weight: number
  /** The part of the context read from the cache; null with no context. */
  cacheReadShare: number | null
}

export interface LedgerRow extends LedgerTotals {
  key: string
  /** The row's name on screen: a special row's English text, else its key (a Ticket, a Session id, a model). */
  label: string
}

export interface Ledger {
  total: LedgerTotals
  epics: readonly LedgerRow[]
  tickets: readonly LedgerRow[]
  sessions: readonly LedgerRow[]
  roles: readonly LedgerRow[]
  rounds: readonly LedgerRow[]
  models: readonly LedgerRow[]
  vendors: readonly LedgerRow[]
}

export const NO_TICKET = { key: 'no-ticket', label: 'No Ticket' } as const
export const NO_EPIC = { key: 'no-epic', label: 'No Epic' } as const
export const OTHER_PROJECTS = { key: 'other-projects', label: 'Other Projects on this Machine' } as const
const ASSISTANT_SESSION = { key: 'assistant', label: 'Assistant' } as const
const UNKNOWN_MODEL = { key: 'unknown', label: 'Unknown model' } as const

export const LEDGER_ROLES = ['orchestrator', 'session', 'implementer', 'verifier', 'reviewer', 'scout', 'assistant', 'subagent'] as const
export type LedgerRole = (typeof LEDGER_ROLES)[number]
export const ROLE_LABELS: Readonly<Record<LedgerRole, string>> = {
  orchestrator: 'Orchestrator',
  session: 'Other Session',
  implementer: 'Implementer',
  verifier: 'Verifier',
  reviewer: 'Reviewer',
  scout: 'Scout',
  assistant: 'Assistant',
  subagent: 'Other Subagent',
}

/**
 * The role of a Subagent by its Harness type, else its name. The verifier is a `worfy:reviewer` named `verify-<NN>`
 * (harness/skills/epic-wave/SKILL.md, the lens «implementer's report»); the other reviewers and the sceptics are
 * reviewers. A type the Harness does not know (`general-purpose`) leaves it to the name.
 */
export function roleOf(name: string, agentType?: string): LedgerRole {
  const type = agentType === undefined ? null : harnessName(agentType)
  const verifierName = /^verif(?:y|ier)[-_]/iu.test(name)
  if (type === 'implementer' || type === 'scout') return type
  if (type === 'verifier') return 'verifier'
  if (type === 'reviewer') return verifierName ? 'verifier' : 'reviewer'
  if (/^impl(?:ementer)?[-_]/iu.test(name)) return 'implementer'
  if (verifierName) return 'verifier'
  if (/^(?:review|reviewer|rv|sceptic|skeptic)[-_]/iu.test(name)) return 'reviewer'
  if (/^scout[-_]/iu.test(name)) return 'scout'
  return 'subagent'
}

// ── where a response belongs ─────────────────────────────────────────────────

/** A round: the first pass, a rework with its cause, or none (the Orchestrator, a Session, rounds unknown). */
type Round = { kind: 'first' } | { kind: 'rework'; cause: string } | { kind: 'none' }

interface Place {
  role: LedgerRole
  epic: string | null
  /** `<epic>/<NN>`; null — «No Ticket» (the Orchestrator's row is by `role`). */
  ticket: string | null
  round: Round
  /** The start of the Work track fact that holds the response: the round of an implementer placed by its Binding. */
  start?: number
}

const FIRST: Round = { kind: 'first' }
const NONE: Round = { kind: 'none' }
const REWORK_REJECTED: Round = { kind: 'rework', cause: 'rejected' }

const epicOf = (ticket: string): string => ticket.slice(0, ticket.lastIndexOf('/'))
const ms = (iso: string): number => Date.parse(iso)

/** The cause of a retry the Journal names (from-journal.ts): `narrow round…`, `ticket-continued: …`, `session-error…`. */
const JOURNAL_CAUSES: readonly [RegExp, string][] = [
  [/^narrow[- ]round/u, 'narrow-round'],
  [/^ticket-continued/u, 'ticket-continued'],
  [/^session-error/u, 'session-error'],
]

/** The round of a work span: attempt 1 is the first pass; a later one a rework, caused by the Journal, else by the span it retries. */
function roundOfSpan(span: Span, spans: ReadonlyMap<string, Span>): Round {
  if (span.attempt <= 1) return FIRST
  const journal = JOURNAL_CAUSES.find(([pattern]) => pattern.test(span.reason ?? ''))
  if (journal !== undefined) return { kind: 'rework', cause: journal[1] }
  const outcome = span.retryOf === null ? undefined : spans.get(span.retryOf)?.outcome
  return { kind: 'rework', cause: outcome === 'rejected' || outcome === 'stopped' || outcome === 'failed' ? outcome : 'retry' }
}

interface RunIndex {
  start: number
  until: number
  orchestrators: ReadonlySet<string>
  waves: readonly { start: number; until: number; epic: string | null }[]
  /** The agent work spans by agentKeyOf, each list in the order of the facts. */
  agents: ReadonlyMap<string, readonly { role: LedgerRole; span: Span }[]>
  spans: ReadonlyMap<string, Span>
}

function indexRun(facts: RunFacts): RunIndex {
  const timeline = buildTimeline(facts)
  const spans = new Map(timeline.spans.map((span) => [span.id, span]))
  const runSpan = timeline.spans[0]!
  const agents = new Map<string, { role: LedgerRole; span: Span }[]>()
  for (const fact of facts.work) {
    const span = spans.get(`${fact.kind}:${fact.id}`)
    if (fact.kind !== 'agent' || span === undefined || fact.session === undefined || fact.agent === undefined) continue
    push(agents, agentKeyOf(fact.session, fact.agent), { role: roleOf(fact.name, fact.agentType), span })
  }
  const orchestrators = new Set([...facts.waves.flatMap((wave) => (wave.session === undefined ? [] : [wave.session])), ...facts.turns.flatMap((turn) => (turn.session === undefined ? [] : [turn.session]))])
  const waves = facts.waves.map((wave) => {
    const ticket = wave.tickets[0]
    return { start: ms(wave.startedAt), until: wave.finishedAt === null ? runSpan.until : ms(wave.finishedAt), epic: ticket === undefined ? null : epicOf(ticket) }
  })
  return { start: runSpan.start, until: runSpan.until, orchestrators, waves, agents, spans }
}

/** The Epic of a Run at `ts`: of the Wave open then, else of the last Wave begun before it, else of the first. */
function runEpicAt(run: RunIndex, ts: number): string | null {
  const open = run.waves.find((wave) => wave.start <= ts && ts <= wave.until)
  const before = run.waves.filter((wave) => wave.start <= ts).at(-1)
  return (open ?? before ?? run.waves[0])?.epic ?? null
}

function placeInRun(run: RunIndex, response: LedgerResponse): Place | null {
  const { ts } = response
  if (ts < run.start || ts > run.until) return null
  if (response.subagent === null) {
    return run.orchestrators.has(response.session) ? { role: 'orchestrator', epic: runEpicAt(run, ts), ticket: null, round: NONE } : null
  }
  const found = run.agents.get(agentKeyOf(response.session, response.subagent))?.find((item) => item.span.start <= ts && ts <= item.span.until)
  if (found === undefined) return null
  const ticket = found.span.links.ticket ?? null
  return { role: found.role, epic: ticket === null ? runEpicAt(run, ts) : epicOf(ticket), ticket, round: roundOfSpan(found.span, run.spans) }
}

interface TrackIndex {
  byId: ReadonlyMap<string, TrackFact>
  /** Subagent facts by agentKeyOf. */
  subagents: ReadonlyMap<string, readonly TrackFact[]>
  /** The turn of a Session that holds a time (turnLookup), by Session. */
  turns: ReadonlyMap<string, (ts: number) => TrackFact | undefined>
  /** The Sessions of Waves: Orchestrators. */
  orchestrators: ReadonlySet<string>
  /** By Ticket, when the first Subagent of it ended with a REJECTED verdict (the reader's outcome `rejected`), ms. */
  rejectedAt: ReadonlyMap<string, number>
  /** The Bindings by agentKeyOf; the first of two of one agent. */
  bindings: ReadonlyMap<string, SessionBinding>
}

/** The key of a Session (`agent` null) or of one of its Subagents. */
const agentKeyOf = (session: string, agent: string | null): string => (agent === null ? session : `${session}\0${agent}`)

/**
 * The agent id of a Work track Subagent: its id is `subagent:<session>:<agent id>#<round>` (rawAgent of
 * src/main/work-track/transcripts.ts), the agent id of the Flight Recorder's fact.
 * shortcut: the agent id is read from the fact's id, since Work track's WorkFact has no field for it; when a reader
 * changes that id's form, add an `agent` field to Work track's WorkFact and read it here.
 */
function trackAgentOf(fact: TrackFact): string | null {
  const prefix = `subagent:${fact.session ?? ''}:`
  if (!fact.id.startsWith(prefix)) return null
  return fact.id.slice(prefix.length).replace(/#\d+$/u, '')
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key)
  if (list === undefined) map.set(key, [value])
  else list.push(value)
}

/** The first index of a sorted list whose value is at least `value`; the list's length when none is. */
function firstAtLeast(sorted: readonly number[], value: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle]! < value) low = middle + 1
    else high = middle
  }
  return low
}

/** The first index of a sorted list whose value is above `value`; the list's length when none is. */
function firstAbove(sorted: readonly number[], value: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle]! <= value) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * The first turn of the list, in its order, that holds a time (`holds`): what `turns.find((turn) => holds(turn, ts))`
 * gives, without a pass over the list for each response (a Session of 60k turns had the ledger take 24 s; review of
 * #2482). For turns in the order of their starts — as the readers give them — a binary search on the starts and on the
 * running maximum of the ends: the first turn whose end reaches the time is the first one that holds it, when its
 * start is not after it. Turns in another order, or with a time that does not parse, are searched one by one.
 */
export function turnLookup(turns: readonly TrackFact[]): (ts: number) => TrackFact | undefined {
  const starts = turns.map((turn) => ms(turn.start))
  const ends = turns.map((turn) => (turn.end === null ? Infinity : ms(turn.end)))
  const ordered = starts.every((start, index) => !Number.isNaN(start) && !Number.isNaN(ends[index]!) && (index === 0 || start >= starts[index - 1]!))
  if (!ordered) return (ts) => turns.find((turn) => holds(turn, ts))
  const reach: number[] = []
  for (const end of ends) reach.push(Math.max(end, reach.at(-1) ?? -Infinity))
  return (ts) => {
    // The turns that start at or before the time are those before `started`; the first whose end reaches it holds it.
    const started = firstAbove(starts, ts)
    const first = firstAtLeast(reach, ts)
    return first < started ? turns[first] : undefined
  }
}

/**
 * The facts and the Bindings by what a response is placed by. A response makes no pass over them: with the REJECTED
 * Subagents and the Bindings searched one by one, a Session of 3000 Subagents held the transcript index's worker for
 * more than ten minutes (worfy-polish ticket 619).
 */
function indexTrack(facts: readonly TrackFact[], bindings: readonly SessionBinding[]): TrackIndex {
  const subagents = new Map<string, TrackFact[]>()
  const turns = new Map<string, TrackFact[]>()
  const orchestrators = new Set<string>()
  for (const fact of facts) {
    if (fact.session === null) continue
    if (fact.kind === 'wave') orchestrators.add(fact.session)
    if (fact.kind === 'turn') push(turns, fact.session, fact)
    const agent = fact.kind === 'subagent' ? trackAgentOf(fact) : null
    if (agent !== null) push(subagents, agentKeyOf(fact.session, agent), fact)
  }
  const lookups = new Map([...turns].map(([session, list]) => [session, turnLookup(list)]))
  const bound = new Map<string, SessionBinding>()
  for (const binding of bindings) {
    const key = agentKeyOf(binding.session, binding.subagent)
    if (!bound.has(key)) bound.set(key, binding)
  }
  const rejectedAt = new Map<string, number>()
  const track: TrackIndex = { byId: new Map(facts.map((fact) => [fact.id, fact])), subagents, turns: lookups, orchestrators, rejectedAt, bindings: bound }
  for (const fact of facts) {
    if (fact.kind !== 'subagent' || fact.outcome !== 'rejected' || fact.end === null) continue
    const ticket = rejectedTicket(track, fact)
    const end = ms(fact.end)
    // An end that does not parse is before no response.
    if (ticket !== null && end < (rejectedAt.get(ticket) ?? Infinity)) rejectedAt.set(ticket, end)
  }
  return track
}

const holds = (fact: TrackFact, ts: number): boolean => ms(fact.start) <= ts && (fact.end === null || ts <= ms(fact.end))

/** The Epic of a fact: its own, else its parent chain's. */
function trackEpic(track: TrackIndex, fact: TrackFact): string | null {
  let current: TrackFact | undefined = fact
  for (let depth = 0; current !== undefined && depth < 16; depth++) {
    if (current.epic !== undefined) return current.epic
    current = current.parent === undefined ? undefined : track.byId.get(current.parent)
  }
  return null
}

/**
 * The Ticket of a fact, `<epic>/<NN>`: the first `ticket` up its parent chain, with the Epic of the fact that names it.
 * The readers put no Ticket on a turn or a Subagent; Work track's service puts one on a Wave sent with one Ticket
 * (src/main/work-track/service.ts) and makes that Wave the parent of the turns and Subagents of its Session.
 */
function trackTicket(track: TrackIndex, fact: TrackFact): string | null {
  let current: TrackFact | undefined = fact
  for (let depth = 0; current !== undefined && depth < 16; depth++) {
    if (current.ticket !== undefined) {
      const epic = trackEpic(track, current)
      return epic === null ? null : `${epic}/${current.ticket}`
    }
    current = current.parent === undefined ? undefined : track.byId.get(current.parent)
  }
  return null
}

const bindingOf = (track: TrackIndex, session: string, subagent: string | null): SessionBinding | undefined =>
  track.bindings.get(agentKeyOf(session, subagent))

const bindingTicket = (binding: SessionBinding | undefined): string | null => (binding?.target.kind === 'ticket' ? bindingTargetLabel(binding.target) : null)

/** The Ticket of a REJECTED Subagent: by its parent chain, else by its Binding. */
const rejectedTicket = (track: TrackIndex, fact: TrackFact): string | null =>
  trackTicket(track, fact) ?? (fact.session === null ? null : bindingTicket(bindingOf(track, fact.session, trackAgentOf(fact))))

/** Outside a Run only the implementer's rounds are known: a rework once a Subagent of its Ticket ended REJECTED before it began. */
function trackRound(track: TrackIndex, role: LedgerRole, ticket: string | null, start: number): Round {
  if (role !== 'implementer' || ticket === null) return NONE
  return (track.rejectedAt.get(ticket) ?? Infinity) <= start ? REWORK_REJECTED : FIRST
}

function placeInTrack(track: TrackIndex, response: LedgerResponse, orchestrator: boolean): Place | null {
  const { ts } = response
  if (response.subagent === null) {
    const fact = track.turns.get(response.session)?.(ts)
    if (fact === undefined) return null
    const epic = trackEpic(track, fact)
    if (orchestrator) return { role: 'orchestrator', epic, ticket: null, round: NONE }
    return { role: 'session', epic, ticket: trackTicket(track, fact), round: NONE }
  }
  const stretches = track.subagents.get(agentKeyOf(response.session, response.subagent)) ?? []
  const fact = stretches.find((item) => holds(item, ts))
  if (fact === undefined) return null
  const role = roleOf(fact.title)
  const ticket = trackTicket(track, fact)
  const start = ms(fact.start)
  return { role, epic: trackEpic(track, fact), ticket, round: trackRound(track, role, ticket, start), start }
}

function placeOf(response: LedgerResponse, runs: readonly RunIndex[], track: TrackIndex, orchestrators: ReadonlySet<string>): Place {
  for (const run of runs) {
    const place = placeInRun(run, response)
    if (place !== null) return place
  }
  const orchestrator = response.subagent === null && (orchestrators.has(response.session) || track.orchestrators.has(response.session))
  const place = placeInTrack(track, response, orchestrator)
  if (place !== null && (place.ticket !== null || place.role === 'orchestrator')) return place
  const role: LedgerRole = place?.role ?? (orchestrator ? 'orchestrator' : response.subagent === null ? 'session' : 'subagent')
  const base: Place = place ?? { role, epic: null, ticket: null, round: NONE }
  if (role === 'orchestrator') return base
  const binding = bindingOf(track, response.session, response.subagent)
  if (binding === undefined) return base
  const ticket = bindingTicket(binding)
  return { ...base, epic: binding.target.epic, ticket, round: trackRound(track, role, ticket, base.start ?? response.ts) }
}

// ── the slices ───────────────────────────────────────────────────────────────

/** The counts of one response or call, ready to add to a row. */
interface Counts {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  weight: number
}

const empty = (): LedgerTotals => ({ responses: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, weight: 0, cacheReadShare: null })

function add(totals: LedgerTotals, counts: Counts): void {
  totals.responses++
  totals.input += counts.input
  totals.output += counts.output
  totals.cacheRead += counts.cacheRead
  totals.cacheWrite += counts.cacheWrite
  totals.tokens += counts.input + counts.output + counts.cacheRead + counts.cacheWrite
  totals.weight += counts.weight
  const context = totals.input + totals.cacheRead + totals.cacheWrite
  totals.cacheReadShare = context > 0 ? totals.cacheRead / context : null
}

const countsOf = (response: LedgerResponse): Counts => ({
  input: response.input,
  output: response.output,
  cacheRead: response.cacheRead,
  cacheWrite: response.write5m + response.write1h,
  weight: (response.vendor ?? 'claude') === 'claude' ? costOf(response).cost : 0,
})

type Key = { key: string; label: string }
const plain = (key: string): Key => ({ key, label: key })

class Slice {
  private readonly rows = new Map<string, LedgerRow>()
  add(of: Key, counts: Counts): void {
    let row = this.rows.get(of.key)
    if (row === undefined) this.rows.set(of.key, (row = { key: of.key, label: of.label, ...empty() }))
    add(row, counts)
  }
  /** The rows, the heaviest first, then by tokens and key. */
  done(): LedgerRow[] {
    return [...this.rows.values()].sort((a, b) => b.weight - a.weight || b.tokens - a.tokens || a.key.localeCompare(b.key))
  }
}

const roundKey = (round: Round): Key =>
  round.kind === 'first' ? { key: 'first', label: 'First pass' } : round.kind === 'rework' ? { key: `rework:${round.cause}`, label: `Rework · ${round.cause}` } : { key: 'none', label: 'Not by round' }

/** The Orchestrator's row in the Ticket slice: one per Epic, never a Ticket's. */
const orchestratorRow = (epic: string | null): Key => (epic === null ? { key: 'orchestrator', label: 'Orchestrator' } : { key: `orchestrator:${epic}`, label: `Orchestrator · ${epic}` })

const modelKey = (model: string | null): Key => (model === null || model === '' ? UNKNOWN_MODEL : plain(model))
const vendorKey = (vendor: VendorId): Key => ({ key: vendor, label: VENDOR_LABELS[vendor] })

/** The facts a response is placed by: those of LedgerInput. */
export type LedgerFacts = Pick<LedgerInput, 'runs' | 'workTrack' | 'orchestrators' | 'bindings'>

function placer(facts: LedgerFacts): (response: LedgerResponse) => Place {
  const runs = (facts.runs ?? []).map(indexRun)
  const track = indexTrack(facts.workTrack ?? [], facts.bindings ?? [])
  const orchestrators = new Set(facts.orchestrators ?? [])
  return (response) => placeOf(response, runs, track, orchestrators)
}

/** Where each response belongs by the facts, as buildLedger places it: for a caller that keeps a Ticket's part of something else. */
export function ledgerPlacer(facts: LedgerFacts): (response: LedgerResponse) => LedgerPlace {
  const place = placer(facts)
  return (response) => {
    const { role, epic, ticket } = place(response)
    return { role, epic, ticket }
  }
}

/** The ledger of a period: every slice of the responses, the Assistant's calls and the other folders, and the total. */
export function buildLedger(input: LedgerInput): Ledger {
  const { start, end } = input.period
  const inPeriod = (ts: number): boolean => ts >= start && ts < end
  const placeOfResponse = placer(input)
  const ticketOnly = input.ticket

  const total = empty()
  const slices = { epics: new Slice(), tickets: new Slice(), sessions: new Slice(), roles: new Slice(), rounds: new Slice(), models: new Slice(), vendors: new Slice() }
  const addAll = (keys: Record<keyof typeof slices, Key>, counts: Counts): void => {
    add(total, counts)
    for (const name of Object.keys(slices) as (keyof typeof slices)[]) slices[name].add(keys[name], counts)
  }

  let placed = 0
  for (const response of input.responses) {
    if (++placed % STEP_RESPONSES === 0) input.onStep?.()
    if (!inPeriod(response.ts)) continue
    const place = placeOfResponse(response)
    if (ticketOnly !== undefined && place.ticket !== ticketOnly) continue
    const epic = place.epic === null ? NO_EPIC : plain(place.epic)
    const ticket = place.role === 'orchestrator' ? orchestratorRow(place.epic) : place.ticket === null ? NO_TICKET : plain(place.ticket)
    addAll(
      {
        epics: epic,
        tickets: ticket,
        sessions: plain(response.session),
        roles: { key: place.role, label: ROLE_LABELS[place.role] },
        rounds: roundKey(place.round),
        models: modelKey(response.model),
        vendors: vendorKey(response.vendor ?? 'claude'),
      },
      countsOf(response),
    )
  }

  for (const call of ticketOnly === undefined ? (input.assistant ?? []) : []) {
    if (!inPeriod(call.at)) continue
    const { usage } = call
    addAll(
      { epics: NO_EPIC, tickets: NO_TICKET, sessions: ASSISTANT_SESSION, roles: { key: 'assistant', label: ROLE_LABELS.assistant }, rounds: roundKey(NONE), models: modelKey(call.model), vendors: vendorKey('claude') },
      { input: usage.inputTokens, output: usage.outputTokens, cacheRead: usage.cacheReadInputTokens, cacheWrite: usage.cacheCreationInputTokens, weight: call.costUsd },
    )
  }

  for (const response of ticketOnly === undefined ? (input.otherProjects ?? []) : []) {
    if (!inPeriod(response.ts)) continue
    addAll({ epics: OTHER_PROJECTS, tickets: OTHER_PROJECTS, sessions: OTHER_PROJECTS, roles: OTHER_PROJECTS, rounds: OTHER_PROJECTS, models: OTHER_PROJECTS, vendors: OTHER_PROJECTS }, countsOf(response))
  }

  return {
    total,
    epics: slices.epics.done(),
    tickets: slices.tickets.done(),
    sessions: slices.sessions.done(),
    roles: slices.roles.done(),
    rounds: slices.rounds.done(),
    models: slices.models.done(),
    vendors: slices.vendors.done(),
  }
}
