// The path of a Ticket (worfy-ticket-path ticket 01): its Stages over time, where it went back and why.
// Built by the Stage spans of Flight Recorder (`stagesOf`, spans.ts) from the Ticket's events, so the
// board, Run history and the path follow the same rules (ADR-0067). Unlike a Run's timeline it is the
// Ticket's whole life: a Ticket of a manual Wave has one, and a Ticket of a Run is not cut at the Run's end.
// Pure: no Node, no DOM, nothing stored — the path is computed each time it is asked for (ADR-0092).
//
// - A return is a move to an earlier Stage. A failure mark on the head sends the Ticket back to
//   Implementing: its reason is the mark's name (`review`, `check/<name>`), or the Gate's word when the
//   mark stands for a verdict comment (REJECTED, NARROW). A new commit sends it back to CI: gh gives the
//   statuses of the head only, so the cause behind such a commit is not seen — «new commit · reason
//   unknown», counted apart. Red CI is no return: the Ticket stands on CI, and CI counts its runs and red ones.
// - A time that is a commit's or a merge's (a push, a merge, any fact of git history) is approximate.
// - Only the names of Stages and reasons: no text of a verdict, a tool or its arguments.
// - Waits, the causes of retries and the Orchestrator's turns exist only in the Journal: a Ticket of a
//   Run has them from there (`runTicketPath`), a Ticket of no Run has none.
import { STAGE_KINDS, stageId, stageLabel, type PipelineStage } from '../workflow/pipeline'
import type { GateWord, RunFacts, SpanOutcome, StageEventFact, WaitCause, WorkKind } from './facts'
import { buildTimeline, stagesOf, type Span, type StageWindow } from './spans'

type Iso = string

/** The reason of a return whose only trace is a new commit (owner 2026-12-04, question 2 of the spec). */
export const NEW_COMMIT_REASON = 'new commit · reason unknown'

/** The reason of a return a Run's Stage spans give no cause for: a move back on the same head (stageRowOfSpans). */
export const REASON_UNKNOWN = 'reason unknown'

/** The runs of CI within a stretch, and how many of them were red. */
export interface CiCount {
  runs: number
  red: number
}

/** One stay of the Ticket on a Stage (or on Stages no source separates), attempt `#N`. */
export interface PathAttempt {
  /** The Stage's name; joined Stages — `Implementing + CI`. */
  label: string
  /** The ids of the Pipeline Stages it covers, in order. */
  stages: readonly string[]
  start: number
  /** null: the Ticket stands there now. */
  end: number | null
  /** Its end, or now. */
  until: number
  attempt: number
  outcome: SpanOutcome | null
  /** The time is a commit's or a merge's: shown with «≈». */
  startApprox: boolean
  endApprox: boolean
  /** On CI only. */
  ci: CiCount | null
}

/** What sent a Ticket back. */
export type ReturnCause =
  | { kind: 'gate'; verdict: Exclude<GateWord, 'VERIFIED'> }
  | { kind: 'mark'; mark: string }
  | { kind: 'new-commit' }
  | { kind: 'other'; event: StageEventFact['event'] }
  /** Only from a Run's Stage spans: no failure mark and no new head behind the move back. */
  | { kind: 'unknown' }

export interface PathReturn {
  at: number
  /** The id of the Stage it left, and its name. */
  from: string
  fromLabel: string
  /** The id of the Stage it went back to, and its name. */
  to: string
  toLabel: string
  cause: ReturnCause
  /** The reason in words: `Gate REJECTED`, `check/windows`, NEW_COMMIT_REASON… */
  label: string
  approx: boolean
}

/** The returns from one Stage to another, summed: one arc of the path. */
export interface PathArc {
  from: string
  fromLabel: string
  to: string
  toLabel: string
  count: number
  /** Each reason with its count, the most frequent first. */
  reasons: { label: string; count: number }[]
}

/** A Pipeline Stage the Ticket reached, its attempts summed. */
export interface PathStage {
  id: string
  label: string
  /** Milliseconds on it, over every attempt. */
  time: number
  attempts: number
  /** A bound of an attempt is a commit's or a merge's, or the Stage shares a span with its neighbours. */
  approx: boolean
  /** On CI only. */
  ci: CiCount | null
}

/** What only the Journal of a Run knows about a Ticket. */
export interface PathJournal {
  run: string
  waits: { cause: WaitCause; reason: string; start: number; until: number }[]
  blocks: { reason: string; waits: string | null; at: number; until: number; cleared: boolean }[]
  retries: { kind: WorkKind; reason: string; at: number }[]
  turns: { start: number; until: number }[]
}

export interface TicketPath {
  ticket: string
  /** The Ticket reached Done. */
  done: boolean
  /** The stays on Stages over time. */
  attempts: PathAttempt[]
  /** The Pipeline Stages reached, in the Pipeline's order. */
  stages: PathStage[]
  returns: PathReturn[]
  /** One per pair «from → to», the most frequent first. */
  arcs: PathArc[]
  returnCount: number
  /** The returns whose reason is unknown (NEW_COMMIT_REASON, REASON_UNKNOWN), counted apart. */
  unknownReturns: number
  /** A Ticket of a Run: what its Journal says; null — no Run. */
  journal: PathJournal | null
}

/** The row of Stages with arcs a screen draws (worfy-ticket-path 02): the Stages, the arcs and their counts. */
export interface StageRow extends Pick<TicketPath, 'stages' | 'arcs' | 'returnCount' | 'unknownReturns'> {
  /** The id of the Stage the Ticket stands on last; null — it reached Done. */
  current: string | null
}

export interface TicketPathInput {
  ticket: string
  /** The Ticket's events from every source; events of other Tickets are left out. */
  events: readonly StageEventFact[]
  pipeline: readonly PipelineStage[]
  now: Iso
}

const ms = (iso: Iso): number => {
  const value = Date.parse(iso)
  if (Number.isNaN(value)) throw new Error(`ticket-path: not a time: ${JSON.stringify(iso)}`)
  return value
}

/** A time that is a commit's or a merge's: a push, a merge, any fact of git history. */
const approximate = (event: StageEventFact): boolean => event.event === 'push' || event.event === 'merge' || event.source === 'git'

const changesHead = (event: StageEventFact): event is Extract<StageEventFact, { event: 'push' | 'pr-opened' }> => event.event === 'push' || (event.event === 'pr-opened' && event.sha !== null)

function causeOf(event: StageEventFact): ReturnCause {
  if (event.event === 'mark') {
    if (event.verdict === 'failure' && (event.gate === 'REJECTED' || event.gate === 'NARROW')) return { kind: 'gate', verdict: event.gate }
    return { kind: 'mark', mark: event.verdict === 'failure' ? event.mark : `${event.mark}: ${event.verdict}` }
  }
  if (changesHead(event)) return { kind: 'new-commit' }
  return { kind: 'other', event: event.event }
}

function labelOf(cause: ReturnCause, event?: StageEventFact): string {
  switch (cause.kind) {
    case 'gate':
      return `Gate ${cause.verdict}`
    case 'mark':
      return cause.mark
    case 'new-commit':
      return NEW_COMMIT_REASON
    case 'other':
      return event?.event === 'status' ? `Status: ${event.state}` : cause.event
    case 'unknown':
      return REASON_UNKNOWN
  }
}

const isUnknown = (item: PathReturn): boolean => item.cause.kind === 'new-commit' || item.cause.kind === 'unknown'

/** Groups in the order first seen, then the most frequent first (a stable sort keeps ties in time order). */
function tally<T>(items: readonly T[], key: (item: T) => string): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return [...groups].map(([name, group]) => ({ key: name, items: group })).sort((a, b) => b.items.length - a.items.length)
}

/** One arc per pair «from → to», the most frequent first, each reason with its count. */
function arcsOf(returns: readonly PathReturn[]): PathArc[] {
  return tally(returns, (item) => `${item.from}\u0000${item.to}`).map(({ items }): PathArc => {
    const head = items[0] as PathReturn
    return { from: head.from, fromLabel: head.fromLabel, to: head.to, toLabel: head.toLabel, count: items.length, reasons: tally(items, (item) => item.label).map((group) => ({ label: group.key, count: group.items.length })) }
  })
}

/** The Stages of `order` the attempts reached, each with its attempts summed; CI with its runs when the attempts count them. */
function stagesInRow(order: readonly { id: string; label: string }[], attempts: readonly PathAttempt[]): PathStage[] {
  return order.flatMap(({ id, label }): PathStage[] => {
    const covering = attempts.filter((item) => item.stages.includes(id))
    if (covering.length === 0) return []
    const counted = covering.filter((item) => item.ci !== null)
    const ci = id === 'ci' && counted.length > 0 ? counted.reduce((sum, item) => ({ runs: sum.runs + (item.ci?.runs ?? 0), red: sum.red + (item.ci?.red ?? 0) }), { runs: 0, red: 0 }) : null
    return [
      {
        id,
        label,
        time: covering.reduce((sum, item) => sum + (item.until - item.start), 0),
        attempts: covering.length,
        approx: covering.some((item) => item.startApprox || item.endApprox || item.stages.length > 1),
        ci,
      },
    ]
  })
}

function empty(ticket: string, journal: PathJournal | null): TicketPath {
  return { ticket, done: false, attempts: [], stages: [], returns: [], arcs: [], returnCount: 0, unknownReturns: 0, journal }
}

function pathOf(input: TicketPathInput, journal: PathJournal | null): TicketPath {
  const { ticket, pipeline } = input
  const events = input.events.filter((event) => event.ticket === ticket).sort((a, b) => ms(a.at) - ms(b.at))
  const first = events[0]
  const last = events.at(-1)
  if (first === undefined || last === undefined) return empty(ticket, journal)

  // The whole life: from the first event, open up to now unless the Ticket reached Done.
  const start = ms(first.at)
  const until = Math.max(ms(input.now), ms(last.at))
  const window: StageWindow = { id: `path:${ticket}`, name: ticket, start, end: null, until, outcome: null, reason: null, endSource: null, segments: [{ start, end: until }] }
  const replay = stagesOf(window, events, { runId: '', pipeline })

  // CI counts the runs of the head the Ticket had then: a late check of an older head is not its.
  const heads = events.filter(changesHead).map((event) => ({ at: ms(event.at), sha: event.sha }))
  const headAt = (time: number): string | null => heads.filter((head) => head.at <= time).at(-1)?.sha ?? null
  const ciEvents = events.flatMap((event) => (event.event === 'ci-started' || event.event === 'ci-finished' ? [event] : []))
  const ciOf = (from: number, to: number): CiCount => {
    let runs = 0
    let red = 0
    const running = new Set<string>()
    for (const event of ciEvents) {
      const time = ms(event.at)
      if (time < from || time > to) continue
      const head = headAt(time)
      if (event.sha !== null && head !== null && event.sha !== head) continue
      const key = `${event.name}\u0000${event.sha ?? ''}`
      if (event.event === 'ci-started') {
        runs += 1
        running.add(key)
        continue
      }
      if (running.has(key)) running.delete(key)
      else runs += 1
      if (event.conclusion === 'failure') red += 1
    }
    return { runs, red }
  }

  const attempts = replay.stages.map((span, index): PathAttempt => {
    const bound = replay.bounds[index]
    const opened = bound?.opened ?? first
    const closed = bound?.closed ?? null
    return {
      label: span.name,
      stages: span.stages,
      start: span.start,
      end: span.end,
      until: span.until,
      attempt: span.attempt,
      outcome: span.outcome,
      startApprox: approximate(opened),
      endApprox: closed !== null && approximate(closed),
      ci: span.stages.includes('ci') ? ciOf(span.start, span.until) : null,
    }
  })

  const labelOfStage = (id: string): string => {
    const stage = pipeline.find((item) => stageId(item) === id)
    return stage === undefined ? id : stageLabel(stage)
  }
  const returns = replay.returns.map((item): PathReturn => {
    const cause = causeOf(item.event)
    return { at: item.at, from: item.from, fromLabel: labelOfStage(item.from), to: item.to, toLabel: labelOfStage(item.to), cause, label: labelOf(cause, item.event), approx: approximate(item.event) }
  })
  const arcs = arcsOf(returns)
  const stages = stagesInRow(
    pipeline.map((stage) => ({ id: stageId(stage), label: stageLabel(stage) })),
    attempts,
  )

  return {
    ticket,
    // Done by its last status: a Ticket opened again after Done is not done.
    done: events.flatMap((event) => (event.event === 'status' ? [event.state] : [])).at(-1) === 'done',
    attempts,
    stages,
    returns,
    arcs,
    returnCount: returns.length,
    unknownReturns: returns.filter(isUnknown).length,
    journal,
  }
}

/**
 * The cause of a move back as a Run's Stage span tells it (stagesOf, spans.ts): a span closed `rejected` was
 * closed by a failure mark, whose reason is the Gate's comment or commit (`REJECTED comment`, `NARROW comment`,
 * `REJECTED: …`) or `<mark>: failure`; any other move back is a new commit when the head changed, else unknown.
 */
function spanCauseOf(span: Span, next: Span): ReturnCause {
  if (span.outcome === 'rejected') {
    const reason = span.reason ?? ''
    // A `review` status that stands for the Gate's word (stagesOf names it `Gate <word>`).
    const word = /^Gate (REJECTED|NARROW)$/u.exec(reason)?.[1]
    if (word === 'REJECTED' || word === 'NARROW') return { kind: 'gate', verdict: word }
    if (/^(?:NARROW: )?REJECTED\b/u.test(reason)) return { kind: 'gate', verdict: 'REJECTED' }
    if (/^NARROW\b/u.test(reason)) return { kind: 'gate', verdict: 'NARROW' }
    const mark = /^(.+): failure$/u.exec(reason)?.[1]
    if (mark !== undefined) return { kind: 'mark', mark }
  }
  const before = span.links.sha
  const after = next.links.sha
  return before !== undefined && after !== undefined && before !== after ? { kind: 'new-commit' } : { kind: 'unknown' }
}

const IMPLEMENTING = stageId({ kind: 'implementing' })

/** The id of a Stage by its name: a name the row has seen, a kind's name, `Check «<name>»`; else the name itself. */
function idOfLabel(label: string, seen: ReadonlyMap<string, string>): string {
  for (const [id, name] of seen) if (name === label) return id
  const kind = STAGE_KINDS.find((item) => item !== 'check' && stageLabel({ kind: item }) === label)
  if (kind !== undefined) return stageId({ kind })
  const check = /^Check «(.+)»$/u.exec(label)?.[1]
  return check === undefined ? label : stageId({ kind: 'check', name: check })
}

/** The place of a Stage's kind in the catalogue (STAGE_KINDS); null for a check, whose place only its Pipeline knows. */
function kindRank(id: string): number | null {
  const rank = STAGE_KINDS.findIndex((kind) => kind !== 'check' && stageId({ kind }) === id)
  return rank === -1 ? null : rank
}

/**
 * The Stage a move back went to, as the span it closed says (stagesOf): a span `rejected` sends the Ticket back to
 * Implementing (only a failure mark there is rework), a span `stopped` names it, `back to <Stage>`. The next span may
 * start on a later Stage: the one gone back to may have lasted no time.
 */
function targetOf(span: Span, next: Span, seen: ReadonlyMap<string, string>): { id: string; label: string } {
  if (span.outcome === 'rejected') return { id: IMPLEMENTING, label: seen.get(IMPLEMENTING) ?? stageLabel({ kind: 'implementing' }) }
  const label = /^back to (.+)$/u.exec(span.reason ?? '')?.[1]
  if (label !== undefined) return { id: idOfLabel(label, seen), label }
  const id = next.stages[0] ?? ''
  return { id, label: seen.get(id) ?? id }
}

/**
 * The row of Stages with arcs of a Ticket of a Run, from the Stage spans of its row that Run history already has
 * (worfy-ticket-path 02): no event and no new read. `done` — the Ticket's row ended at Done. A return's reason is
 * what the span says of it (spanCauseOf), its target the Stage the span names (targetOf).
 *
 * The screen has no Pipeline, so the order of the Stages is found from the row: a Stage reached moving forward
 * stands after the one before it, a Stage reached by a return before the one the Ticket went back from and before any
 * Stage placed whose kind the catalogue puts after its own. A Ticket a resumed Run takes over in Agent review goes
 * back to Implementing: Implementing stands first, not after Agent review.
 * A Stage that only returns reached, for no time, has a box with no time and one attempt per return.
 */
export function stageRowOfSpans(spans: readonly Span[], done: boolean): StageRow {
  const stages = [...spans].filter((span) => span.kind === 'stage').sort((a, b) => a.start - b.start)
  const seen = new Map<string, string>()
  for (const span of stages) {
    const labels = span.name.split(' + ')
    span.stages.forEach((id, index) => {
      if (!seen.has(id)) seen.set(id, labels[index] ?? id)
    })
  }
  // The return that closed each span, if one did: a span `rejected` or `stopped` with a span after it.
  const closing = stages.map((span, index): PathReturn | null => {
    const next = stages[index + 1]
    const from = span.stages.at(-1)
    if (next === undefined || from === undefined || (span.outcome !== 'rejected' && span.outcome !== 'stopped')) return null
    const to = targetOf(span, next, seen)
    if (!seen.has(to.id)) seen.set(to.id, to.label)
    const cause = spanCauseOf(span, next)
    return { at: span.until, from, fromLabel: seen.get(from) ?? from, to: to.id, toLabel: to.label, cause, label: labelOf(cause), approx: span.endSource === 'git' }
  })
  const returns = closing.filter((item): item is PathReturn => item !== null)
  // The order: each Stage of a span after the one placed before it; the target of a return before the Stage left,
  // and before any Stage placed whose kind comes after its own in the catalogue (kindRank).
  const order: string[] = []
  const place = (id: string, at: number): number => {
    if (!order.includes(id)) order.splice(at, 0, id)
    return order.indexOf(id) + 1
  }
  const before = (to: string, from: string): number => {
    const rank = kindRank(to)
    const later = rank === null ? -1 : order.findIndex((id) => (kindRank(id) ?? -1) > rank)
    const left = order.indexOf(from)
    return later === -1 ? left : Math.min(later, left)
  }
  let anchor = 0
  stages.forEach((span, index) => {
    const back = index === 0 ? null : (closing[index - 1] ?? null)
    if (back !== null) anchor = place(back.to, before(back.to, back.from))
    for (const id of span.stages) anchor = place(id, anchor)
  })
  const attempts = stages.map(
    (span): PathAttempt => ({
      label: span.name,
      stages: span.stages,
      start: span.start,
      end: span.end,
      until: span.until,
      attempt: span.attempt,
      outcome: span.outcome,
      startApprox: span.startSource === 'git',
      endApprox: span.endSource === 'git',
      ci: null,
    }),
  )
  const covered = stagesInRow(
    order.map((id) => ({ id, label: seen.get(id) ?? id })),
    attempts,
  )
  return {
    stages: order.flatMap((id): PathStage[] => {
      const stage = covered.find((item) => item.id === id)
      if (stage !== undefined) return [stage]
      const entered = returns.filter((item) => item.to === id).length
      return entered === 0 ? [] : [{ id, label: seen.get(id) ?? id, time: 0, attempts: entered, approx: false, ci: null }]
    }),
    arcs: arcsOf(returns),
    returnCount: returns.length,
    unknownReturns: returns.filter(isUnknown).length,
    current: done ? null : (stages.at(-1)?.stages.at(-1) ?? null),
  }
}

/** The row of a Ticket span of a Run's timeline: its own Stage spans; done — its row ended at Done (outcome `ok`). */
export function stageRowOfTicket(ticket: Span, spans: readonly Span[]): StageRow {
  return stageRowOfSpans(
    spans.filter((span) => span.kind === 'stage' && span.parent === ticket.id),
    ticket.outcome === 'ok',
  )
}

/** The path of a Ticket from its events: a Ticket of a manual Wave, or of no Run at all. */
export function ticketPath(input: TicketPathInput): TicketPath {
  return pathOf(input, null)
}

/**
 * The path of a Ticket of a Run: from all of the Run's facts about it, not cut at the Run's end, with
 * the Waits, retry causes, blocks and Orchestrator turns of the Ticket from the Journal, as Flight
 * Recorder shows them. A Ticket the Run's Waves do not name has no Journal part.
 */
export function runTicketPath(facts: RunFacts, ticket: string): TicketPath {
  const input: TicketPathInput = { ticket, events: facts.ticketEvents, pipeline: facts.pipeline, now: facts.now }
  if (!facts.waves.some((wave) => wave.tickets.includes(ticket))) return pathOf(input, null)
  const timeline = buildTimeline(facts)
  const linked = (tickets: readonly string[] | undefined): boolean => tickets?.includes(ticket) ?? false
  const journal: PathJournal = {
    run: facts.run.id,
    waits: timeline.spans.flatMap((span) => (span.kind === 'wait' && span.waitCause !== null && linked(span.links.tickets) ? [{ cause: span.waitCause, reason: span.reason ?? span.waitCause, start: span.start, until: span.until }] : [])),
    blocks: timeline.blocks.filter((block) => block.ticket === ticket).map(({ reason, waits, at, until, cleared }) => ({ reason, waits, at, until, cleared })),
    retries: facts.retryCauses
      .filter((cause) => cause.ticket === ticket)
      .map((cause) => ({ kind: cause.kind, reason: cause.reason, at: ms(cause.at) }))
      .sort((a, b) => a.at - b.at),
    turns: timeline.spans.flatMap((span) => (span.kind === 'orchestrator-turn' && linked(span.links.tickets) ? [{ start: span.start, until: span.until }] : [])),
  }
  return pathOf(input, journal)
}
