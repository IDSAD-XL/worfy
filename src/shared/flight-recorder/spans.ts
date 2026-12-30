// The span model of Flight Recorder (the Model section of the worfy-flight-recorder spec; decision
// 03): what a Run's timeline is made of and how it is built from facts. Pure: no Node, no DOM, no
// input or output — the readers of the sources (tickets 13–16) turn the Journal, the transcripts,
// GitHub and the gate logs into `RunFacts`, and `buildTimeline` turns those into spans. Nothing is
// stored: the timeline is computed each time it is opened (decision 01, Q4).
//
// The tree: Run → Wave → Ticket → Stage by the Project's Pipeline → work (an agent, a CI run, a gate
// run, a script). A Ticket that went through several Waves is one row for the whole Run, with a part
// per Wave and the gap between them (`segments`); so a Ticket span hangs off the Run and names its
// Waves in `links.waves` (self time of a Wave subtracts the parts of its Tickets: summary.ts). Two
// lanes beside the tree hang off the Run as well: the Waits of the Run and the turns of the
// Orchestrator, which link to Tickets instead of being nested in them.
//
// The rules the model keeps, each with its decision:
// - a Stage is not stored (ADR-0067): the Stage of a Ticket at each event is `stageOf` of
//   src/shared/workflow/pipeline.ts over the facts known up to that event, the same rules the board
//   uses. Where a source has no event, the Stages passed at once are one span with the names of all
//   of them and the note «no boundary in sources» (decision 03, Q3);
// - a Wait is a span with a cause; a block is not a span but a mark on the Ticket's row that lasts
//   until it is cleared or the Run ends; a retry is a new span of the same kind, attempt `#N`, linked
//   to the span that caused it (decision 03, Q5);
// - a span with no end ends at the last event about it in any source, outcome `cut-off`, once the
//   Run is over; while the Run is live it stretches to now and has no outcome (decision 03, Q7;
//   decision 07);
// - a span the Journal knows of whose details are gone carries the label of the lost source; a step
//   the Journal is silent about too did not happen (decision 08, Q5);
// - a Wait, a retry and every outcome other than `ok` carry a reason, always;
// - what happened after the Run ended (a merge by hand the next day, a block cleared later) is not
//   part of the Run.
import { harnessName } from '../agent/subagent-type'
import { stageId, stageLabel, stageOf, type CheckFact, type MarkFact, type PipelineStage, type StageFacts } from '../workflow/pipeline'
import type { TicketState } from '../workflow/types'
import type { AgentSubkind, FactSource, LostFact, LostSource, OrchestratorMarkFact, RetryCauseFact, RunFacts, SpanKind, SpanOutcome, StageEventFact, WaitCause, WorkFact, WorkRef } from './facts'

// The facts and the vocabulary are facts.ts: the readers import them from there.
export * from './facts'

type Iso = string

// ── the model's own words ────────────────────────────────────────────────────

/** The note on a span of neighbouring Stages no source separates. */
export const NO_BOUNDARY_NOTE = 'no boundary in sources'
/** The reason of a span whose sources give none, where a reason is required. */
export const NO_REASON = 'no reason in sources'
/** The reason of a span cut off: it has no end in any source. */
export const NO_END_REASON = 'no end in sources'
/** The reason of a Ticket a Wave finished before it was done. */
export const WAVE_FINISHED_REASON = 'the Wave finished before the Ticket was done'
/** The reason of a Ticket opened again after its last Wave: done there, not done at the end of the Run. */
export const REOPENED_REASON = 'opened again after it was done'

// ── the spans ────────────────────────────────────────────────────────────────

/** A stretch of time in milliseconds since the epoch; a Ticket span has one per Wave. */
export interface Segment {
  start: number
  end: number
  /** The Wave of the part, for a Ticket and its Stages. */
  wave?: number
}

export interface SpanLinks {
  run: string
  /** The Wave of a Wave span; the Waves of a Ticket span. */
  wave?: number
  waves?: readonly number[]
  ticket?: string
  /** The Tickets an Orchestrator turn touched, the Tickets that stood in a Wait. */
  tickets?: readonly string[]
  session?: string
  agent?: string
  pr?: number
  sha?: string
  verdict?: string
}

export interface Span {
  id: string
  kind: SpanKind
  /** `agent` only. */
  subkind: AgentSubkind | null
  /** The tree, or one of the two lanes of the Run. */
  lane: 'tree' | 'wait' | 'orchestrator'
  parent: string | null
  name: string
  start: number
  /** null: not finished, the Run is live. */
  end: number | null
  /** Where the span stops on the timeline: its end, or now while the Run is live. */
  until: number
  /** The parts of the span: one for most, one per Wave for a Ticket and its Stages. */
  segments: readonly Segment[]
  outcome: SpanOutcome | null
  reason: string | null
  /** From 1; a retry is 2 and on. */
  attempt: number
  /** The span that caused this attempt. */
  retryOf: string | null
  links: SpanLinks
  startSource: FactSource | null
  endSource: FactSource | null
  /** The lost source of a span whose details are gone. */
  lost: LostSource | null
  /** NO_BOUNDARY_NOTE on a span of Stages no source separates; the source's note on work; why a Run was refused. */
  note: string | null
  /** `stage` only: the ids of the Pipeline Stages the span covers, in order. */
  stages: readonly string[]
  /** `wait` only. */
  waitCause: WaitCause | null
}

/** A block of a Ticket: its row is hatched from `at` to `until`. */
export interface BlockMark {
  ticket: string
  at: number
  until: number
  reason: string
  waits: string | null
  /** Whether the block was cleared within the Run (else it held to its end, or holds now). */
  cleared: boolean
  source: FactSource
}

export interface OrchestratorMark {
  kind: OrchestratorMarkFact['kind']
  at: number
  text: string
}

export interface Timeline {
  runId: string
  live: boolean
  now: number
  /** Every span, the Run first; a child names its parent. */
  spans: readonly Span[]
  blocks: readonly BlockMark[]
  orchestratorMarks: readonly OrchestratorMark[]
}

// ── helpers ──────────────────────────────────────────────────────────────────

function ms(iso: Iso): number {
  const value = Date.parse(iso)
  if (Number.isNaN(value)) throw new Error(`flight-recorder: not a time: ${JSON.stringify(iso)}`)
  return value
}

const optionalMs = (iso: Iso | null | undefined): number | null => (iso === null || iso === undefined ? null : ms(iso))

/** The subkind of an agent: by its Harness type (`worfy:implementer`), else by its name (`impl-12`; `impl_12` as a Codex agent path names it). */
export function agentSubkind(name: string, agentType?: string): AgentSubkind {
  const type = agentType === undefined ? null : harnessName(agentType)
  if (type === 'implementer') return 'implementer'
  if (type === 'reviewer' || type === 'verifier') return 'verifier'
  if (type !== null && agentType !== undefined) return 'other'
  if (/^impl(?:ementer)?[-_]/iu.test(name)) return 'implementer'
  if (/^(?:verify|verifier|review|reviewer)[-_]/iu.test(name)) return 'verifier'
  return 'other'
}

/** The parts of [start, end] inside `segments`. */
export function clip(start: number, end: number, segments: readonly Segment[]): Segment[] {
  const parts: Segment[] = []
  for (const segment of segments) {
    const from = Math.max(start, segment.start)
    const to = Math.min(end, segment.end)
    if (to > from) parts.push(segment.wave === undefined ? { start: from, end: to } : { start: from, end: to, wave: segment.wave })
  }
  return parts
}

interface Ending {
  end: number | null
  until: number
  outcome: SpanOutcome | null
  reason: string | null
}

/**
 * How a fact ends: closed — at its end with its outcome; open in a live Run — not finished, up to
 * now; open in a Run that is over — cut off at the last event about it, never before its start.
 */
function ending(start: number, end: number | null, lastSeen: number | null, live: boolean, now: number, outcome: SpanOutcome | undefined, reason: string | undefined): Ending {
  if (end !== null) {
    const result = outcome ?? 'ok'
    return { end, until: end, outcome: result, reason: reason ?? (result === 'ok' ? null : NO_REASON) }
  }
  if (live) return { end: null, until: Math.max(start, now), outcome: null, reason: reason ?? null }
  const cut = Math.max(start, lastSeen ?? start)
  return { end: cut, until: cut, outcome: 'cut-off', reason: reason ?? NO_END_REASON }
}

function span(fields: Partial<Span> & Pick<Span, 'id' | 'kind' | 'lane' | 'parent' | 'name' | 'start' | 'end' | 'until' | 'links'>): Span {
  return {
    subkind: null,
    segments: fields.until > fields.start ? [{ start: fields.start, end: fields.until }] : [],
    outcome: null,
    reason: null,
    attempt: 1,
    retryOf: null,
    startSource: null,
    endSource: null,
    lost: null,
    note: null,
    stages: [],
    waitCause: null,
    ...fields,
  }
}

const byTime = <T>(time: (item: T) => number) => (a: T, b: T) => time(a) - time(b)

const workId = (ref: WorkRef): string => `${ref.kind}:${ref.id}`

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

// ── the Stages of a Ticket ───────────────────────────────────────────────────

/** What is known of a Ticket's PR up to a moment of the replay. */
interface PullState {
  number: number
  state: 'OPEN' | 'MERGED'
  headSha: string | null
  checks: Map<string, CheckFact>
  approved: boolean
  mergedAt: string | null
}

const PLACEHOLDER_CHECK = '\u0000pending'

/** The status of `ticket-status` as epic-status reads the `Status:` line. */
const STATUS: Record<Extract<StageEventFact, { event: 'status' }>['state'], TicketState> = { claimed: 'work', blocked: 'blocked', done: 'done', open: 'open' }

const changesHead = (event: StageEventFact): boolean => event.event === 'push' || (event.event === 'pr-opened' && event.sha !== null)
const isCi = (event: StageEventFact): boolean => event.event === 'ci-started' || event.event === 'ci-finished'

/** The events that opened and closed a Stage span; null — the edge of the stretch replayed, or still open. */
export interface StageBound {
  opened: StageEventFact | null
  closed: StageEventFact | null
}

/** A move of a Ticket back to an earlier Stage, and the event that made it. */
export interface StageReturn {
  at: number
  /** The id of the Stage it left. */
  from: string
  /** The id of the Stage it went back to. */
  to: string
  event: StageEventFact
}

export interface StageRun {
  stages: Span[]
  /** The opening and closing event of each span of `stages`, in the same order. */
  bounds: StageBound[]
  /** Every move back, a Stage left in no time too. */
  returns: StageReturn[]
  pr: number | null
  sha: string | null
}

/**
 * The stretch the Stages of a Ticket are replayed in: the Ticket's row of a Run, or the whole life of a
 * Ticket (ticket-path.ts). Its end, outcome and reason end the Stage the Ticket stands on last.
 */
export type StageWindow = Pick<Span, 'id' | 'name' | 'start' | 'end' | 'until' | 'outcome' | 'reason' | 'endSource' | 'segments'>

export interface TicketContext {
  runId: string
  pipeline: readonly PipelineStage[]
}

/**
 * The Stage spans of one Ticket: its events replayed in time order, the Stage after each one being
 * `stageOf` over the facts known so far (ADR-0067: the board's rules). A move forward closes the
 * open span over every Stage passed (more than one — the note «no boundary in sources»); a move
 * back closes it `rejected` (a failure mark on the head) or `stopped` (a new commit) and opens the
 * earlier Stage again, attempt `#N`; Done closes the last one. The last open span ends with the Ticket.
 * A later status other than `done` opens a Ticket on Done again: the span of Done ends there, and the
 * replay goes on without the old PR, head and marks (a Ticket reworked after its acceptance).
 *
 * Until the first check of a new head is seen, a PR whose head has CI events later counts one
 * pending check: `stageOf` passes CI on an open PR with no checks, which in history is only the
 * minute before the first check appears.
 *
 * `ticket-status` is written only when a status changes during the Run: a Ticket a resumed Run takes
 * over in work has no `claimed`. Before the first `status` event, any other event of the Ticket (a
 * PR, a check, a mark, a merge) means it was claimed already.
 *
 * Flight Recorder replays a Ticket's row of a Run; the path of a Ticket (ticket-path.ts) replays its
 * whole life, of a Run or not (worfy-ticket-path 01).
 */
export function stagesOf(ticket: StageWindow, events: readonly StageEventFact[], context: TicketContext): StageRun {
  const { pipeline } = context
  const last = pipeline.length - 1
  const sorted = [...events].sort(byTime((event) => ms(event.at)))

  let status: TicketState = 'open'
  let statusAt: string | null = null
  let statusSeen = false
  let pr: PullState | null = null
  let branchHead: string | null = null
  const marks: MarkFact[] = []

  const facts = (): StageFacts => ({
    mode: 'full',
    status,
    statusAt,
    blockedReason: null,
    waits: null,
    headSha: branchHead,
    pr: pr === null ? null : { number: pr.number, state: pr.state, headSha: pr.headSha, checks: [...pr.checks.values()], reviewDecision: pr.approved ? 'APPROVED' : null, mergedAt: pr.mergedAt, mergeCommit: null },
    marks,
    deploys: [],
    lock: null,
  })
  const head = (): string | null => (pr?.state === 'OPEN' ? pr.headSha : null) ?? branchHead
  /** Whether CI events follow a head change at `index`, before the next head change. */
  const ciFollows = (index: number): boolean => {
    for (const next of sorted.slice(index + 1)) {
      if (changesHead(next)) return false
      if (isCi(next)) return true
    }
    return false
  }
  const newHead = (sha: string | null, index: number) => {
    if (sha !== null) branchHead = sha
    if (pr !== null && pr.state === 'OPEN') {
      pr.headSha = sha ?? pr.headSha
      pr.checks = new Map()
      if (ciFollows(index)) pr.checks.set(PLACEHOLDER_CHECK, { name: PLACEHOLDER_CHECK, state: 'pending', startedAt: null, completedAt: null })
    }
  }

  interface Raw {
    from: number
    through: number
    start: number
    end: number | null
    until: number
    outcome: SpanOutcome | null
    reason: string | null
    startSource: FactSource | null
    endSource: FactSource | null
    opened: StageEventFact | null
    closed: StageEventFact | null
    pr: number | null
    sha: string | null
  }
  const raws: Raw[] = []
  const returns: StageReturn[] = []
  let current = 0
  let openedAt = ticket.start
  let openedBy: StageEventFact | null = null

  for (const [index, event] of sorted.entries()) {
    const raw = ms(event.at)
    // The Ticket's row is the Run's: what comes after its end is outside it.
    if (raw > ticket.until) break
    // On Done only a later status other than `done` moves the Ticket: it was opened again.
    if (current === last && (event.event !== 'status' || event.state === 'done')) continue
    const at = Math.max(raw, openedAt)
    const before = { pr: pr?.number ?? null, sha: head() }
    if (event.event === 'status') statusSeen = true
    else if (!statusSeen && status === 'open') status = 'work'
    switch (event.event) {
      case 'status':
        // A Ticket opened again after Done starts a new stretch of life: its old PR, head and marks are behind it.
        if (status === 'done' && event.state !== 'done') {
          pr = null
          branchHead = null
          marks.length = 0
        }
        status = STATUS[event.state]
        statusAt = event.at
        break
      case 'pr-opened':
        pr = { number: event.pr, state: 'OPEN', headSha: null, checks: new Map(), approved: false, mergedAt: null }
        newHead(event.sha, index)
        break
      case 'push':
        newHead(event.sha, index)
        break
      case 'ci-started':
      case 'ci-finished': {
        if (pr === null || pr.state !== 'OPEN' || (event.sha !== null && pr.headSha !== null && event.sha !== pr.headSha)) break
        pr.checks.delete(PLACEHOLDER_CHECK)
        const state = event.event === 'ci-started' ? 'pending' : event.conclusion
        pr.checks.set(event.name, { name: event.name, state, startedAt: null, completedAt: null })
        break
      }
      case 'mark':
        marks.push({ kind: event.mark, verdict: event.verdict, sha: event.sha ?? head() ?? '', at: event.at })
        break
      case 'approved':
        if (pr !== null) pr.approved = true
        break
      case 'merge':
        if (pr === null) pr = { number: event.pr ?? 0, state: 'MERGED', headSha: event.sha ?? null, checks: new Map(), approved: false, mergedAt: event.at }
        else {
          pr.state = 'MERGED'
          pr.mergedAt = event.at
        }
        break
    }
    const stage = stageOf(facts(), pipeline)
    if (stage.index === current) continue
    const back = stage.index < current
    const failure = event.event === 'mark' && event.verdict === 'failure'
    raws.push({
      from: current,
      through: back ? current : stage.index - 1,
      start: openedAt,
      end: at,
      until: at,
      outcome: back ? (stage.rework && failure ? 'rejected' : 'stopped') : 'ok',
      // A failure mark that stands for the Gate's verdict (a `review` status agreeing with it) is named by the Gate's word.
      reason: back ? (stage.rework && failure ? (event.reason ?? (event.gate === 'REJECTED' || event.gate === 'NARROW' ? `Gate ${event.gate}` : `${event.mark}: failure`)) : `back to ${stageLabel(pipeline[stage.index] ?? pipeline[0] ?? { kind: 'queued' })}`) : null,
      startSource: openedBy?.source ?? null,
      endSource: event.source,
      opened: openedBy,
      closed: event,
      ...before,
    })
    if (back) returns.push({ at, from: stageId(pipeline[current] ?? { kind: 'queued' }), to: stage.stage, event })
    current = stage.index
    openedAt = at
    openedBy = event
  }
  if (current !== last) {
    raws.push({
      from: current,
      through: current,
      start: openedAt,
      end: ticket.end === null ? null : Math.max(ticket.end, openedAt),
      until: Math.max(ticket.until, openedAt),
      outcome: ticket.outcome,
      reason: ticket.reason,
      startSource: openedBy?.source ?? null,
      endSource: ticket.endSource,
      opened: openedBy,
      closed: null,
      pr: pr?.number ?? null,
      sha: head(),
    })
  }

  // A Stage passed in no time is no span, unless it is the one the Ticket stands on.
  const kept = raws.filter((item, index) => item.until > item.start || index === raws.length - 1)
  const seen = new Map<string, number>()
  const stages: Span[] = []
  const bounds: StageBound[] = []
  for (const item of kept) {
    bounds.push({ opened: item.opened, closed: item.closed })
    const covered = pipeline.slice(item.from, item.through + 1)
    const ids = covered.map(stageId)
    const attempt = 1 + Math.max(0, ...ids.map((id) => seen.get(id) ?? 0))
    for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1)
    // The cause of a Stage entered again: the last span that went back.
    const cause = attempt > 1 ? [...stages].reverse().find((earlier) => earlier.outcome === 'rejected' || earlier.outcome === 'stopped') : undefined
    const links: SpanLinks = { run: context.runId, ticket: ticket.name }
    if (item.pr !== null && item.pr !== 0) links.pr = item.pr
    if (item.sha !== null) links.sha = item.sha
    stages.push(
      span({
        id: `${ticket.id}/stage:${stages.length + 1}`,
        kind: 'stage',
        lane: 'tree',
        parent: ticket.id,
        name: covered.map(stageLabel).join(' + '),
        start: item.start,
        end: item.end,
        until: item.until,
        segments: clip(item.start, item.until, ticket.segments),
        outcome: item.outcome,
        reason: item.reason ?? (attempt > 1 ? (cause === undefined ? NO_REASON : `after ${cause.name}: ${cause.reason ?? NO_REASON}`) : null),
        attempt,
        retryOf: cause?.id ?? null,
        links,
        startSource: item.startSource,
        endSource: item.endSource,
        note: ids.length > 1 ? NO_BOUNDARY_NOTE : null,
        stages: ids,
      }),
    )
  }
  return { stages, bounds, returns, pr: pr === null || pr.number === 0 ? null : pr.number, sha: head() }
}

// ── the timeline ─────────────────────────────────────────────────────────────

/**
 * Since when the Ticket stands on `done` at `at`, by its statuses in time order: the first `done` after which no other
 * status came by then; null while it is not done. A Ticket opened again after `done` is not done, as in ticket-path.ts.
 */
function doneSince(statuses: readonly StageEventFact[], at: number): StageEventFact | null {
  let since: StageEventFact | null = null
  for (const event of statuses) {
    if (event.event !== 'status') continue
    if (ms(event.at) > at) break
    since = event.state === 'done' ? (since ?? event) : null
  }
  return since
}

interface TicketRow {
  ticket: Span
  stages: Span[]
}

/** Builds the timeline of a Run from its facts. */
export function buildTimeline(facts: RunFacts): Timeline {
  const { run } = facts
  const runId = run.id
  const live = run.live
  const now = ms(facts.now)
  const runStart = ms(run.startedAt)
  const runEnding: Ending = (() => {
    const stopped = optionalMs(run.stoppedAt)
    if (stopped !== null) {
      const outcome = run.outcome ?? 'stopped'
      return { end: stopped, until: stopped, outcome, reason: run.reason ?? (outcome === 'ok' ? null : NO_REASON) }
    }
    return ending(runStart, null, optionalMs(run.lastSeenAt), live, now, undefined, run.reason)
  })()
  const runSpan = span({
    id: 'run',
    kind: 'run',
    lane: 'tree',
    parent: null,
    name: runId,
    start: runStart,
    ...runEnding,
    links: { run: runId },
    startSource: 'journal',
    endSource: runEnding.end === null ? null : 'journal',
    note: run.note ?? null,
  })
  /** The end of the Run: nothing after it belongs to the Run. */
  const limit = runSpan.until
  const spans: Span[] = [runSpan]

  // Waves.
  const waves = [...facts.waves].sort((a, b) => a.number - b.number)
  const waveSpans = new Map<number, Span>()
  for (const wave of waves) {
    const start = ms(wave.startedAt)
    const end = ending(start, optionalMs(wave.finishedAt), optionalMs(wave.lastSeenAt) ?? runEnding.end, live, now, undefined, undefined)
    const waveSpan = span({
      id: `wave:${wave.number}`,
      kind: 'wave',
      lane: 'tree',
      parent: runSpan.id,
      name: wave.label ?? `Wave ${wave.number}`,
      start,
      ...end,
      links: { run: runId, wave: wave.number, ...(wave.session === undefined ? {} : { session: wave.session }) },
      startSource: 'journal',
      endSource: wave.finishedAt === null ? null : 'journal',
    })
    waveSpans.set(wave.number, waveSpan)
    spans.push(waveSpan)
  }

  // Ticket rows: one per Ticket the Journal knows of, a part per Wave.
  const ticketWaves = new Map<string, number[]>()
  for (const wave of waves) for (const ticket of wave.tickets) ticketWaves.set(ticket, [...(ticketWaves.get(ticket) ?? []), wave.number])
  const eventsOf = groupBy(
    facts.ticketEvents.filter((event) => ms(event.at) <= limit),
    (event) => event.ticket,
  )

  // Blocks: a `blocked` status up to the next status of the Ticket, the end of the Run, or now.
  const blocks: BlockMark[] = []
  for (const [ticket, events] of eventsOf) {
    if (!ticketWaves.has(ticket)) continue
    let open: BlockMark | null = null
    for (const event of events.flatMap((item) => (item.event === 'status' ? [item] : [])).sort(byTime((item) => ms(item.at)))) {
      const reason = event.reason ?? NO_REASON
      if (event.state === 'blocked' && open !== null && open.reason === reason) continue
      if (open !== null) Object.assign(open, { until: ms(event.at), cleared: true })
      open = null
      if (event.state !== 'blocked') continue
      open = { ticket, at: ms(event.at), until: limit, reason, waits: event.waits ?? null, cleared: false, source: event.source }
      blocks.push(open)
    }
  }
  blocks.sort((a, b) => a.at - b.at)

  const rows = new Map<string, TicketRow>()
  for (const [ticket, numbers] of ticketWaves) {
    const events = eventsOf.get(ticket) ?? []
    const statuses = events.filter((event) => event.event === 'status').sort(byTime((event) => ms(event.at)))
    // How the Ticket stands at the end of the Run (or now): opened again after `done`, it is not done.
    const doneEvent = doneSince(statuses, limit)
    const segments: Segment[] = []
    for (const number of numbers) {
      const wave = waveSpans.get(number)
      if (wave === undefined) continue
      const doneThen = doneSince(statuses, wave.until)
      // A Ticket done in an earlier Wave and named again has nothing to do in the later one, unless it is opened again by its end.
      if (doneThen !== null && doneSince(statuses, wave.start) === doneThen && segments.length > 0) continue
      const doneAt = doneThen === null ? null : ms(doneThen.at)
      segments.push({ start: wave.start, end: doneAt !== null && doneAt >= wave.start ? doneAt : wave.until, wave: number })
    }
    segments.sort((a, b) => a.start - b.start)
    const first = segments[0]
    const lastSegment = segments.at(-1)
    if (first === undefined || lastSegment === undefined) continue
    const lastWave = waveSpans.get(lastSegment.wave ?? -1)
    let ticketEnding: Ending
    if (doneEvent !== null) ticketEnding = { end: lastSegment.end, until: lastSegment.end, outcome: 'ok', reason: null }
    // A live Run: a Ticket not done is not finished, between Waves too (decision 07).
    else if (live) ticketEnding = { end: null, until: Math.max(now, lastSegment.end), outcome: null, reason: null }
    else {
      // Done when its last part ended, opened again after it: the Run left it as the later status says.
      const reopened = doneSince(statuses, lastSegment.end) !== null
      const openBlock = blocks.find((block) => block.ticket === ticket && !block.cleared && (reopened || block.at <= lastSegment.end))
      if (openBlock !== undefined) ticketEnding = { end: lastSegment.end, until: lastSegment.end, outcome: 'blocked', reason: openBlock.reason }
      else if (lastWave?.outcome === 'cut-off') ticketEnding = { end: lastSegment.end, until: lastSegment.end, outcome: 'cut-off', reason: NO_END_REASON }
      else ticketEnding = { end: lastSegment.end, until: lastSegment.end, outcome: 'stopped', reason: reopened ? REOPENED_REASON : WAVE_FINISHED_REASON }
    }
    const ticketSpan = span({
      id: `ticket:${ticket}`,
      kind: 'ticket',
      lane: 'tree',
      parent: runSpan.id,
      name: ticket,
      start: first.start,
      ...ticketEnding,
      segments,
      links: { run: runId, ticket, waves: segments.map((segment) => segment.wave ?? 0) },
      startSource: 'journal',
      endSource: ticketEnding.end === null ? null : (doneEvent?.source ?? 'journal'),
    })
    const staged = stagesOf(ticketSpan, events, { runId, pipeline: facts.pipeline })
    if (staged.pr !== null) ticketSpan.links.pr = staged.pr
    if (staged.sha !== null) ticketSpan.links.sha = staged.sha
    rows.set(ticket, { ticket: ticketSpan, stages: staged.stages })
    spans.push(ticketSpan, ...staged.stages)
  }

  /** The parent of work of a Ticket at `at`: the Stage open then, else the Ticket; the Run without a row. */
  const parentAt = (ticket: string | null, at: number): string => {
    const row = ticket === null ? undefined : rows.get(ticket)
    if (row === undefined) return runSpan.id
    const stage = row.stages.find((item) => at >= item.start && at < item.until) ?? row.stages.find((item) => at === item.start)
    return stage?.id ?? row.ticket.id
  }

  // Which Ticket a sha or a worktree belongs to: the Ticket's own events and work.
  const bySha = new Map<string, string>()
  const byWorktree = new Map<string, string>()
  for (const event of facts.ticketEvents) {
    const sha = 'sha' in event ? event.sha : undefined
    if (typeof sha === 'string') bySha.set(sha, event.ticket)
  }
  for (const fact of facts.work) {
    if (typeof fact.ticket !== 'string') continue
    if (fact.sha !== undefined) bySha.set(fact.sha, fact.ticket)
    if (fact.worktree !== undefined) byWorktree.set(fact.worktree, fact.ticket)
  }
  const factsById = new Map(facts.work.map((fact) => [workId(fact), fact]))
  /** The Ticket of a fact: named, else by sha, worktree or parent work; undefined — not this Run's. */
  const ticketOf = (fact: { ticket?: string | null; sha?: string; worktree?: string; parentWork?: WorkRef }, depth = 0): string | null | undefined => {
    if (fact.ticket !== undefined) return fact.ticket
    const found = (fact.sha === undefined ? undefined : bySha.get(fact.sha)) ?? (fact.worktree === undefined ? undefined : byWorktree.get(fact.worktree))
    if (found !== undefined) return found
    const parent = fact.parentWork === undefined ? undefined : factsById.get(workId(fact.parentWork))
    return parent === undefined || depth > 8 ? undefined : ticketOf(parent, depth + 1)
  }

  // Work: the Ticket of each fact; the Journal silent about the Ticket — no step. Work over before
  // its Ticket's row (or the Run) began is not this Run's: a gate run of an older worktree at the
  // same path, kept by the gate log for days.
  const endOf = (fact: WorkFact): number => optionalMs(fact.end) ?? optionalMs(fact.lastSeenAt) ?? ms(fact.start)
  const placed = facts.work
    .map((fact) => ({ fact, ticket: ticketOf(fact) }))
    .filter((item): item is { fact: WorkFact; ticket: string | null } => {
      if (item.ticket === undefined || ms(item.fact.start) > limit) return false
      const row = item.ticket === null ? undefined : rows.get(item.ticket)
      if (item.ticket !== null && row === undefined) return false
      return endOf(item.fact) >= (row?.ticket.start ?? runSpan.start)
    })
    .sort(byTime((item) => ms(item.fact.start)))

  // Retry causes of the Journal: each on the first work of its kind (and Ticket) at or after it.
  const causeOf = new Map<string, RetryCauseFact>()
  for (const cause of [...facts.retryCauses].sort(byTime((item) => ms(item.at)))) {
    const target = placed.find(({ fact, ticket }) => fact.kind === cause.kind && (cause.ticket === null || ticket === cause.ticket) && ms(fact.start) >= ms(cause.at) && !causeOf.has(workId(fact)))
    if (target !== undefined) causeOf.set(workId(target.fact), cause)
  }

  const workSpans = new Map<string, Span>()
  const ticketOfSpan = new Map<string, string | null>()
  for (const { fact, ticket } of placed) {
    const id = workId(fact)
    const start = ms(fact.start)
    const end = ending(start, optionalMs(fact.end), optionalMs(fact.lastSeenAt), live, now, fact.outcome, fact.reason)
    const links: SpanLinks = { run: runId }
    if (ticket !== null) links.ticket = ticket
    if (fact.session !== undefined) links.session = fact.session
    if (fact.agent !== undefined) links.agent = fact.agent
    if (fact.pr !== undefined) links.pr = fact.pr
    if (fact.sha !== undefined) links.sha = fact.sha
    if (fact.verdict !== undefined) links.verdict = fact.verdict
    const parentWork = fact.parentWork === undefined ? undefined : workSpans.get(workId(fact.parentWork))
    const subkind = fact.kind === 'agent' ? agentSubkind(fact.name, fact.agentType) : null

    // The attempt: one more than the attempt before it — the work the source names, else the last
    // one of the same Ticket, kind and name, else (for a retry the Journal names) of the same kind.
    const earlier = [...workSpans.values()].filter((other) => other.kind === fact.kind && ticketOfSpan.get(other.id) === ticket && other.start <= start)
    const given = fact.retryOf === undefined ? undefined : workSpans.get(workId(fact.retryOf))
    const sameName = earlier.filter((other) => other.name === fact.name).at(-1)
    const journalCause = causeOf.get(id)
    const sameKind = journalCause === undefined ? undefined : earlier.filter((other) => other.subkind === subkind).at(-1)
    const previous = given ?? sameName ?? sameKind
    const attempt = previous === undefined ? 1 : previous.attempt + 1

    let retryOf: string | null = null
    let reason = end.reason
    if (previous !== undefined) {
      // The cause: the source's, else the last work of the Ticket that failed or was rejected
      // after the previous attempt began and before this one (a REJECTED verifier, a failed CI run).
      const failedBefore = [...workSpans.values()]
        .filter((other) => ticketOfSpan.get(other.id) === ticket && (other.outcome === 'failed' || other.outcome === 'rejected') && other.until <= start && other.start >= previous.start)
        .sort((a, b) => b.until - a.until)[0]
      const cause = given ?? failedBefore ?? previous
      retryOf = cause.id
      if (fact.reason === undefined && (end.outcome === 'ok' || end.outcome === null)) {
        reason = journalCause?.reason ?? `after ${cause.name}${cause.outcome === 'ok' || cause.outcome === null ? '' : ` ${cause.outcome}`}`
      }
    }

    const work = span({
      id,
      kind: fact.kind,
      subkind,
      lane: 'tree',
      parent: parentWork?.id ?? parentAt(ticket, start),
      name: fact.name,
      start,
      ...end,
      reason,
      attempt,
      retryOf,
      links,
      note: fact.note ?? null,
      startSource: fact.startSource,
      endSource: end.end === null ? null : (fact.endSource ?? (fact.end === null ? null : fact.startSource)),
    })
    workSpans.set(id, work)
    ticketOfSpan.set(id, ticket)
    spans.push(work)
  }

  // The lane of Waits.
  for (const wait of [...facts.waits].sort(byTime((fact) => ms(fact.start)))) {
    const start = ms(wait.start)
    if (start > limit) continue
    const end = ending(start, optionalMs(wait.end), optionalMs(wait.lastSeenAt), live, now, undefined, undefined)
    // The Tickets of the Waves open at its start, else of the Wave that waited for it.
    const openWaves = waves.filter((wave) => {
      const waveSpan = waveSpans.get(wave.number)
      return waveSpan !== undefined && waveSpan.start <= start && start <= waveSpan.until
    })
    const nextWave = waves.find((wave) => (waveSpans.get(wave.number)?.start ?? -1) >= start)
    const tickets = wait.tickets ?? (openWaves.length > 0 ? openWaves : nextWave === undefined ? [] : [nextWave]).flatMap((wave) => wave.tickets)
    spans.push(
      span({
        id: `wait:${wait.id}`,
        kind: 'wait',
        lane: 'wait',
        parent: runSpan.id,
        name: wait.cause,
        start,
        ...end,
        // A Wait always has its cause for a reason; a cut-off one keeps the cause too.
        reason: wait.detail === undefined ? wait.cause : `${wait.cause}: ${wait.detail}`,
        waitCause: wait.cause,
        links: { run: runId, tickets: [...new Set(tickets)] },
        startSource: wait.startSource,
        endSource: end.end === null ? null : (wait.endSource ?? (wait.end === null ? null : wait.startSource)),
      }),
    )
  }

  // The lane of the Orchestrator.
  for (const turn of [...facts.turns].sort(byTime((fact) => ms(fact.start)))) {
    const start = ms(turn.start)
    if (start > limit) continue
    const end = ending(start, optionalMs(turn.end), optionalMs(turn.lastSeenAt), live, now, undefined, undefined)
    spans.push(
      span({
        id: `turn:${turn.id}`,
        kind: 'orchestrator-turn',
        lane: 'orchestrator',
        parent: runSpan.id,
        name: 'Orchestrator',
        start,
        ...end,
        links: { run: runId, tickets: [...turn.tickets], ...(turn.session === undefined ? {} : { session: turn.session }) },
        startSource: turn.startSource,
        endSource: end.end === null ? null : (turn.endSource ?? (turn.end === null ? null : turn.startSource)),
      }),
    )
  }

  // Spans whose details are gone: only where the Journal knows of the step.
  let lostCount = 0
  const addLost = (fact: LostFact, owner: Span, ticket: string | null) => {
    const start = optionalMs(fact.start) ?? owner.start
    const until = optionalMs(fact.end) ?? owner.until
    const timed = fact.start !== undefined || fact.end !== undefined
    lostCount += 1
    spans.push(
      span({
        id: `lost:${lostCount}`,
        kind: fact.kind,
        subkind: fact.kind === 'agent' ? agentSubkind(fact.name) : null,
        lane: fact.kind === 'orchestrator-turn' ? 'orchestrator' : 'tree',
        parent: fact.kind === 'orchestrator-turn' ? runSpan.id : timed ? parentAt(ticket, start) : owner.id,
        name: fact.name,
        start,
        // It ends with what it covers: in a stopped Run it never reads as running.
        end: fact.end !== undefined ? until : (owner.end ?? (live ? null : until)),
        until,
        ...(timed ? {} : { segments: owner.segments }),
        links: ticket === null ? { run: runId } : { run: runId, ticket },
        lost: fact.source,
        ...(fact.note === undefined ? {} : { note: fact.note }),
      }),
    )
  }
  for (const fact of facts.lost) {
    if (fact.kind === 'orchestrator-turn') {
      addLost(fact, runSpan, null)
      continue
    }
    const ticket = ticketOf(fact)
    if (ticket === undefined) continue
    if (ticket !== null) {
      const row = rows.get(ticket)
      if (row !== undefined) addLost(fact, row.ticket, ticket)
      continue
    }
    // No Ticket: the source is gone for the whole Run — every Ticket with no span of that kind.
    for (const [name, row] of rows) {
      if (spans.some((item) => item.kind === fact.kind && item.links.ticket === name)) continue
      addLost(fact, row.ticket, name)
    }
  }

  const orchestratorMarks = facts.orchestratorMarks
    .map((mark) => ({ kind: mark.kind, at: ms(mark.at), text: mark.text }))
    .filter((mark) => mark.at <= limit)
    .sort((a, b) => a.at - b.at)

  return { runId, live, now, spans, blocks, orchestratorMarks }
}

/** The children of a span: the spans that name it their parent. */
export const childrenOf = (timeline: Timeline, parent: Span): Span[] => timeline.spans.filter((item) => item.parent === parent.id)

/** How long a span lasted: the sum of its parts. */
export const duration = (item: Span): number => item.segments.reduce((total, segment) => total + (segment.end - segment.start), 0)
