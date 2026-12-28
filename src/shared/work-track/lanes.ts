// The lanes of Work track (the spec's Model section; owner decision 9). Pure: facts in, lanes out.
//
// «by Session», the default: the lane «Autopilot Runs» on top holds the Runs and the Waves (a Wave
// started by hand too: its marker is a Wave all the same); then a lane per Session in the order of its
// first work in the period, its turns on it and its Subagents folded under it — a count and a thin
// strip — until the Session is expanded, then a lane per Subagent, nested under the Subagent that
// started it; the lane «Gate runs» last. «by Epic»: a lane per Epic holding the work (Waves, turns,
// Subagents) of that Epic, the longest first, «—» for work with no Epic last, then «Gate runs».
// PRs, CI runs and Ticket status changes are on no lane (offLaneSpans): merged PRs are diamonds on the axis;
// CI runs and status changes are marks on two narrow rows under it (markRows, ticket 13), each row hatched
// where its source — GitHub, the git log — holds nothing.
//
// The facts of worfy's journals of Session states (source `session-state`, worfy-agent-turn ticket 10) — a Wait for a
// person's answer and an error of a Session — are on that Session's lane, apart from its turns (`waits`, `errors`): the
// screen hatches the one and marks the other over the turns. They are not work: no Epic lane holds them and the hours
// leave them out, and the lane of Runs keeps to the Waits of the Run journals. A Session with only them in the period
// still gets its lane.
//
// Every span is cut to the period; a fact with no end lasts until `now`. The Epic of a fact with
// none is the Epic of its parent chain (a Subagent inside a Wave takes the Wave's); with none there
// either it is «—», never a guess (spec, risk 3).
import { knownTimeZone } from '../assistant/schedule/work-hours'
import { intervalUnionLength } from '../flight-recorder/summary'
import { momentOfWall, offsetAt } from '../schedules/recurrence'
import type { Period, SessionInfo, SourceGap, WorkFact, WorkFactKind, WorkSource, WorkTrackInput } from './facts'

/** The name of the missing Epic. */
export const NO_EPIC = '—'
export const RUNS_LANE_TITLE = 'Autopilot Runs'
export const GATE_LANE_TITLE = 'Gate runs'
export const CI_ROW_TITLE = 'CI runs'
export const STATUS_ROW_TITLE = 'Ticket status'

/** The kinds that are work: the hours count them, the Epic lanes hold them (Runs are their Waves). */
export const WORK_KINDS: ReadonlySet<WorkFactKind> = new Set<WorkFactKind>(['wave', 'turn', 'subagent'])

/** The lane «Autopilot Runs»: the Runs, their Waves and the Waits `restart` of a continued Run (worfy-continuity ticket 09). */
const RUNS_KINDS: ReadonlySet<WorkFactKind> = new Set<WorkFactKind>(['run', 'wave', 'wait'])
const OFF_LANE_KINDS: ReadonlySet<WorkFactKind> = new Set<WorkFactKind>(['pr', 'ci', 'ticket-status'])
const RUNS_SOURCES: ReadonlySet<WorkSource> = new Set<WorkSource>(['journal', 'wave-marker'])
/** The source of the waits and errors of a Session (its journal of states): they go on its lane. */
const STATES_SOURCE: WorkSource = 'session-state'

/** A fact placed in the period: times in milliseconds since the epoch, cut to the period. */
export interface WorkSpan extends Omit<WorkFact, 'start' | 'end' | 'epic'> {
  start: number
  end: number
  /** No end in the sources: it lasts until `now`. */
  open: boolean
  /** Cut at the start or the end of the period. */
  clippedStart: boolean
  clippedEnd: boolean
  /** The Epic of the fact or of its parent chain; `null` — none («—»). */
  epic: string | null
}

/** A «no data» stretch on a lane, cut to the period. */
export interface LaneGap {
  source: WorkSource
  start: number
  end: number
  why: string
}

export type LaneKind = 'runs' | 'session' | 'subagent' | 'epic' | 'gate'

export interface Lane {
  id: string
  kind: LaneKind
  title: string
  /** 0 for a lane of the track, 1 and deeper for a Subagent under its Session. */
  depth: number
  spans: WorkSpan[]
  /** The Session of a Session lane: the marks `hidden`, `archived` and the Vendor. */
  session?: SessionInfo
  /** How many Subagent lanes a Session has under it, at every depth. */
  subagents: number
  expanded: boolean
  /** The Subagent lanes, when expanded. */
  children: Lane[]
  /** The Subagent spans of a folded Session, drawn as a strip on its lane. */
  strip: WorkSpan[]
  /** The Waits of a Session for a person's answer, from its journal of states; none on other lanes. */
  waits: WorkSpan[]
  /** The errors of a Session, from its journal of states: moments. */
  errors: WorkSpan[]
  gaps: LaneGap[]
}

/** A narrow row of marks under the axis: the CI runs, or the Ticket status changes. */
export interface MarkRow {
  id: 'ci' | 'ticket-status'
  title: string
  /** The one source of its marks, whose gaps hatch it. */
  source: WorkSource
  marks: WorkSpan[]
  gaps: LaneGap[]
}

export interface LaneOptions {
  /** The Sessions whose Subagents are unfolded (▸ on the screen); none by default. */
  expanded?: ReadonlySet<string>
}

// ── the period ───────────────────────────────────────────────────────────────

/** The zone the period is counted in; undefined: this Machine's own, for a period that names none or one unknown here. */
const zoneOf = ({ timeZone }: Period): string | undefined => (timeZone !== undefined && knownTimeZone(timeZone) ? timeZone : undefined)

/** The midnight of `zone` that is `months` and `days` after the day of `time`, through daylight saving changes. */
function midnightAfter(time: number, { months = 0, days = 0 }: { months?: number; days?: number }, zone: string | undefined): number {
  if (zone === undefined) {
    const date = new Date(time)
    return new Date(date.getFullYear(), date.getMonth() + months, date.getDate() + days).getTime()
  }
  // The wall clock of the zone, written as if it were UTC.
  const wall = new Date(time + offsetAt(zone, time))
  return momentOfWall(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + months, wall.getUTCDate() + days), zone)
}

/** The start and the end (exclusive) of the period, in milliseconds. */
export function periodBounds(period: Period): { start: number; end: number } {
  const start = Date.parse(period.start)
  const length = period.kind === 'day' ? { days: 1 } : period.kind === 'week' ? { days: 7 } : { months: 1 }
  return { start, end: midnightAfter(start, length, zoneOf(period)) }
}

/** What tells one period from another, for what is kept by period: two windows in different zones may start a Day at one moment and end it at two. */
export const periodKey = ({ kind, start, timeZone }: Period): string => [kind, start, timeZone ?? ''].join('\n')

/** The midnights of the period's zone its days start at. */
export function periodDays(period: Period): number[] {
  const { start, end } = periodBounds(period)
  const zone = zoneOf(period)
  const days: number[] = []
  for (let day = start; day < end; day = midnightAfter(day, { days: 1 }, zone)) days.push(day)
  return days
}

// ── the spans ────────────────────────────────────────────────────────────────

function epicResolver(facts: readonly WorkFact[]): (fact: WorkFact) => string | null {
  const byId = new Map(facts.map((fact) => [fact.id, fact]))
  return (fact) => {
    const seen = new Set<string>()
    for (let at: WorkFact | undefined = fact; at && !seen.has(at.id); at = at.parent === undefined ? undefined : byId.get(at.parent)) {
      if (at.epic) return at.epic
      seen.add(at.id)
    }
    return null
  }
}

/** The facts in the period as spans, by start, the longer first on a tie (a Run before its first Wave). */
export function buildSpans(input: WorkTrackInput): WorkSpan[] {
  const bounds = periodBounds(input.period)
  const now = Date.parse(input.now)
  const epicOf = epicResolver(input.facts)
  const spans: WorkSpan[] = []
  for (const fact of input.facts) {
    const start = Date.parse(fact.start)
    const end = fact.end === null ? Math.max(start, now) : Date.parse(fact.end)
    const inPeriod = end === start ? start >= bounds.start && start < bounds.end : end > bounds.start && start < bounds.end
    if (!inPeriod) continue
    spans.push({
      ...fact,
      start: Math.max(start, bounds.start),
      end: Math.min(end, bounds.end),
      open: fact.end === null,
      clippedStart: start < bounds.start,
      clippedEnd: end > bounds.end,
      epic: epicOf(fact),
    })
  }
  return spans.sort((a, b) => a.start - b.start || b.end - a.end)
}

/** The PRs, CI runs and Ticket status changes of the period: no lane holds them. */
export function offLaneSpans(input: WorkTrackInput): WorkSpan[] {
  return buildSpans(input).filter((span) => OFF_LANE_KINDS.has(span.kind))
}

function laneGaps(gaps: readonly SourceGap[], bounds: { start: number; end: number }, takes: (gap: SourceGap) => boolean): LaneGap[] {
  const result: LaneGap[] = []
  for (const gap of gaps) {
    if (!takes(gap)) continue
    const start = Math.max(Date.parse(gap.start), bounds.start)
    const end = Math.min(Date.parse(gap.end), bounds.end)
    if (end > start) result.push({ source: gap.source, start, end, why: gap.why })
  }
  return result.sort((a, b) => a.start - b.start)
}

/** The rows of CI runs (hatched by GitHub's gaps) and of Ticket status changes (by the git log's). */
export function markRows(input: WorkTrackInput): MarkRow[] {
  const bounds = periodBounds(input.period)
  const spans = offLaneSpans(input)
  const row = (id: MarkRow['id'], title: string, source: WorkSource): MarkRow => ({
    id,
    title,
    source,
    marks: spans.filter((span) => span.kind === id),
    gaps: laneGaps(input.gaps, bounds, (gap) => gap.source === source),
  })
  return [row('ci', CI_ROW_TITLE, 'github'), row('ticket-status', STATUS_ROW_TITLE, 'git')]
}

/** Marks of a row that the track draws as one: they would lie on one another at its scale. */
export interface MarkGroup {
  /** In the order of their starts; one mark is a group of one. */
  marks: WorkSpan[]
  start: number
  end: number
  /** The mark whose colour the group takes and whose panel a click opens: the worst outcome, the latest of those. */
  lead: WorkSpan
}

/** The width of a mark on the screen, in pixels (work-track.css): a CI run at least this long, a status change a dot. */
export const MARK_PX: Readonly<Record<MarkRow['id'], number>> = { ci: 4, 'ticket-status': 8 }
/** The width the grouping takes for a track not measured yet (and in a test DOM). */
export const UNMEASURED_TRACK_PX = 1000

/**
 * The drawn width of the mark of a group of `count` marks, its counter inside, in pixels: Lanes.tsx sets it as the
 * mark's least width, so the grouping and the screen agree. A CI group starts at its first run; a status group is
 * centred on its first change, as a dot is.
 */
export function groupPx(count: number): number {
  return Math.max(14, 6 + 6 * String(count).length)
}

/** How bad a mark's outcome is, for the colour of its group: a red CI run, a blocked Ticket above all. */
function badness(row: MarkRow['id'], span: WorkSpan): number {
  if (row === 'ticket-status') return span.outcome === 'blocked' ? 1 : 0
  switch (span.outcome) {
    case 'ok':
      return 0
    case null:
      return 1
    case 'failed':
    case 'rejected':
      return 3
    default:
      return 2
  }
}

/**
 * The marks of `row` in groups (worfy-polish ticket 149) on a track `widthPx` wide over `bounds`, by what the screen
 * draws: a CI run from its start to its end, at least MARK_PX wide; a status change a dot MARK_PX wide centred on its
 * time; a group its counter (groupPx), from its first run, or centred on its first change. A mark whose left edge is
 * left of the right edge of the group before it joins that group, so marks that would hide one another, or the
 * counter, are drawn once with their count, in the colour of the worst of them.
 */
export function markGroups(row: MarkRow, bounds: { start: number; end: number }, widthPx: number): MarkGroup[] {
  const width = widthPx > 0 ? widthPx : UNMEASURED_TRACK_PX
  const px = (time: number): number => ((Math.min(Math.max(time, bounds.start), bounds.end) - bounds.start) / (bounds.end - bounds.start)) * width
  const dot = row.id === 'ticket-status'
  /** The left and right edges of a drawn mark `size` wide at `start` (a dot: centred), reaching at least to `end`. */
  const edges = (start: number, end: number, size: number): [number, number] => {
    const left = dot ? px(start) - size / 2 : px(start)
    return [left, Math.max(px(end), left + size)]
  }
  const groups: { group: MarkGroup; right: number }[] = []
  for (const span of [...row.marks].sort((a, b) => a.start - b.start)) {
    const [left, right] = edges(span.start, span.end, MARK_PX[row.id])
    const last = groups.at(-1)
    if (last !== undefined && left < last.right) {
      const { group } = last
      group.marks.push(span)
      group.end = Math.max(group.end, span.end)
      if (badness(row.id, span) >= badness(row.id, group.lead)) group.lead = span
      last.right = Math.max(last.right, right, edges(group.start, group.end, groupPx(group.marks.length))[1])
    } else {
      groups.push({ group: { marks: [span], start: span.start, end: span.end, lead: span }, right })
    }
  }
  return groups.map(({ group }) => group)
}

function lane(id: string, kind: LaneKind, title: string, spans: WorkSpan[], over: Partial<Lane> = {}): Lane {
  return { id, kind, title, depth: 0, spans, subagents: 0, expanded: false, children: [], strip: [], waits: [], errors: [], gaps: [], ...over }
}

/** What a Session lane is called when the Canvas and the Vendor history do not know the Session. */
function unknownSession(id: string): SessionInfo {
  return { id, name: id ? `Session ${id.slice(0, 4)}` : NO_EPIC, vendor: 'claude', hidden: false, archived: false }
}

/** The Subagent lanes of a Session: one per title under the same parent, nested under the Subagent that started it. */
function subagentLanes(sessionId: string, subagents: readonly WorkSpan[]): Lane[] {
  const byId = new Map(subagents.map((span) => [span.id, span]))
  const keys = new Map<string, { key: string; parentKey: string | null; depth: number }>()
  const place = (span: WorkSpan, seen: Set<string>): { key: string; parentKey: string | null; depth: number } => {
    const known = keys.get(span.id)
    if (known) return known
    seen.add(span.id)
    const parent = span.parent === undefined ? undefined : byId.get(span.parent)
    const above = parent && !seen.has(parent.id) ? place(parent, seen) : null
    const placed = { key: `${above?.key ?? ''}/${span.title}`, parentKey: above?.key ?? null, depth: (above?.depth ?? 0) + 1 }
    keys.set(span.id, placed)
    return placed
  }
  const lanes = new Map<string, { lane: Lane; parentKey: string | null }>()
  for (const span of subagents) {
    const { key, parentKey, depth } = place(span, new Set())
    const found = lanes.get(key)
    if (found) found.lane.spans.push(span)
    else lanes.set(key, { lane: lane(`subagent:${sessionId}${key}`, 'subagent', span.title, [span], { depth }), parentKey })
  }
  const top: Lane[] = []
  for (const { lane: child, parentKey } of lanes.values()) {
    const parent = parentKey === null ? undefined : lanes.get(parentKey)
    ;(parent ? parent.lane.children : top).push(child)
  }
  return top
}

/** The lanes «by Session»: Autopilot Runs, the Sessions by their first work, Gate runs. */
export function lanesBySession(input: WorkTrackInput, options: LaneOptions = {}): Lane[] {
  const bounds = periodBounds(input.period)
  const spans = buildSpans(input)
  const infos = new Map(input.sessions.map((session) => [session.id, session]))

  const bySession = new Map<string, { first: number; turns: WorkSpan[]; subagents: WorkSpan[]; waits: WorkSpan[]; errors: WorkSpan[] }>()
  const entry = (id: string, at: number) => {
    const found = bySession.get(id)
    if (found) {
      found.first = Math.min(found.first, at)
      return found
    }
    const created = { first: at, turns: [] as WorkSpan[], subagents: [] as WorkSpan[], waits: [] as WorkSpan[], errors: [] as WorkSpan[] }
    bySession.set(id, created)
    return created
  }
  for (const span of spans) {
    if (span.source === STATES_SOURCE) {
      if (span.session === null) continue
      if (span.kind === 'wait') entry(span.session, span.start).waits.push(span)
      else if (span.kind === 'error') entry(span.session, span.start).errors.push(span)
    } else if (span.kind === 'turn') entry(span.session ?? '', span.start).turns.push(span)
    else if (span.kind === 'subagent') entry(span.session ?? '', span.start).subagents.push(span)
  }
  // A Session whose own transcript is gone still gets its lane, hatched.
  for (const gap of input.gaps) {
    if (gap.session === undefined) continue
    const start = Math.max(Date.parse(gap.start), bounds.start)
    if (Math.min(Date.parse(gap.end), bounds.end) > start) entry(gap.session, start)
  }

  const sessionLanes = [...bySession.entries()]
    .sort(([idA, a], [idB, b]) => a.first - b.first || idA.localeCompare(idB))
    .map(([id, { turns, subagents, waits, errors }]) => {
      const session = infos.get(id) ?? unknownSession(id)
      const source: WorkSource = session.vendor === 'codex' ? 'codex' : 'transcript'
      const expanded = options.expanded?.has(id) ?? false
      const children = subagentLanes(id, subagents)
      return lane(`session:${id}`, 'session', session.name, turns, {
        session,
        subagents: countLanes(children),
        expanded,
        children: expanded ? children : [],
        strip: expanded ? [] : subagents,
        waits,
        errors,
        gaps: laneGaps(input.gaps, bounds, (gap) => gap.source === source && (gap.session === undefined || gap.session === id)),
      })
    })

  return [
    lane('runs', 'runs', RUNS_LANE_TITLE, spans.filter((span) => RUNS_KINDS.has(span.kind) && span.source !== STATES_SOURCE), {
      gaps: laneGaps(input.gaps, bounds, (gap) => RUNS_SOURCES.has(gap.source)),
    }),
    ...sessionLanes,
    gateLane(input, spans, bounds),
  ]
}

function countLanes(lanes: readonly Lane[]): number {
  return lanes.reduce((sum, child) => sum + 1 + countLanes(child.children), 0)
}

function gateLane(input: WorkTrackInput, spans: readonly WorkSpan[], bounds: { start: number; end: number }): Lane {
  return lane('gate', 'gate', GATE_LANE_TITLE, spans.filter((span) => span.kind === 'gate'), {
    gaps: laneGaps(input.gaps, bounds, (gap) => gap.source === 'gate-log'),
  })
}

/** The lanes «by Epic»: an Epic per lane, the longest first, «—» last, then Gate runs. */
export function lanesByEpic(input: WorkTrackInput): Lane[] {
  const bounds = periodBounds(input.period)
  const spans = buildSpans(input)
  const byEpic = new Map<string, WorkSpan[]>()
  for (const span of spans) {
    if (!WORK_KINDS.has(span.kind)) continue
    const epic = span.epic ?? NO_EPIC
    byEpic.set(epic, [...(byEpic.get(epic) ?? []), span])
  }
  const hours = (list: readonly WorkSpan[]): number => intervalUnionLength(list.map((span) => [span.start, span.end] as const))
  const epics = [...byEpic.entries()].sort(([a, listA], [b, listB]) => {
    if (a === NO_EPIC || b === NO_EPIC) return a === NO_EPIC ? 1 : -1
    return hours(listB) - hours(listA) || a.localeCompare(b)
  })
  return [...epics.map(([epic, list]) => lane(`epic:${epic}`, 'epic', epic, list)), gateLane(input, spans, bounds)]
}
