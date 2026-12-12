// Where the time of a turn went (worfy-agent-turn ticket 07): the strip «Where time went» above the Sequence view — the
// tools, the model, the Subagents, the wait for the person and compaction — over the model of a turn
// (src/shared/agent-turn/model.ts), live or read from the files.
//
// Each moment of the turn goes to one part, the first of these that holds it:
// 1. a wait for the person (the journal of states): a `git push` that waited 25 minutes for a permission is 25 minutes
//    of waiting and its own 2 s of tools;
// 2. a compaction;
// 3. a call of the Agent: the tools, or the Subagents for a call that started a Subagent (a foreground one runs inside it);
// 4. a section with none of the above: the model;
// 5. a Subagent of the turn running while no section does: the turn waits for its report.
// What none holds — the Session idle between two sections with nothing running — is no part of the turn's time.
//
// Pure: no DOM, no IPC.

/** The parts of the strip, in the order it shows them. */
export const TIME_KINDS = ['tools', 'model', 'subagents', 'wait', 'compaction'] as const
export type TimeKind = (typeof TIME_KINDS)[number]

export interface TimeSpent {
  /** The sum of the parts, ms. */
  totalMs: number
  parts: { kind: TimeKind; ms: number }[]
}

interface Span {
  start: number | null
  end: number | null
}

/** What the strip reads of a turn: the model's AgentTurn and the turn a window gets alike. */
export interface TimedTurn extends Span {
  sections: readonly (Span & { calls: readonly (Span & { id: string })[] })[]
  subagents: readonly (Span & { toolUseId: string | null })[]
  compactions: readonly Span[]
  waits: readonly { start: number; end: number | null }[]
}

/**
 * The ms of the call's interval spent waiting for the person, by the waits that name it. What has no end yet — the call
 * running, a wait unanswered — ends at `now` (worfy-agent-turn ticket 06: the live turn); without it, a wait with no
 * end in a call with none counts nothing yet.
 */
export function waitedIn(call: Span & { id: string }, waits: readonly { start: number; end: number | null; toolUseId: string | null }[], now?: number): number {
  if (call.start === null) return 0
  const end = call.end ?? now ?? null
  let waited = 0
  for (const wait of waits) {
    if (wait.toolUseId !== call.id) continue
    const from = Math.max(wait.start, call.start)
    const to = wait.end === null ? end : end === null ? wait.end : Math.min(wait.end, end)
    if (to !== null && to > from) waited += to - from
  }
  return waited
}

/** The rank of what holds a moment: the higher wins. */
const RANK = { wait: 5, compaction: 4, tools: 3, subagentCall: 3, section: 2, subagent: 1 } as const
type Holder = keyof typeof RANK
const PART: Record<Holder, TimeKind> = { wait: 'wait', compaction: 'compaction', tools: 'tools', subagentCall: 'subagents', section: 'model', subagent: 'subagents' }

/**
 * Where the time of `turn` went. What has no end yet — a call running, a wait unanswered — ends at `now`, else at the
 * latest time the turn knows.
 */
export function timeSpent(turn: TimedTurn, now?: number): TimeSpent {
  const spans: { holder: Holder; start: number; end: number | null }[] = []
  const add = (holder: Holder, span: Span): void => {
    if (span.start !== null) spans.push({ holder, start: span.start, end: span.end })
  }
  const startedSubagent = new Set(turn.subagents.flatMap((subagent) => (subagent.toolUseId === null ? [] : [subagent.toolUseId])))
  for (const wait of turn.waits) add('wait', wait)
  for (const compaction of turn.compactions) add('compaction', compaction)
  for (const section of turn.sections) {
    add('section', section)
    for (const call of section.calls) add(startedSubagent.has(call.id) ? 'subagentCall' : 'tools', call)
  }
  for (const subagent of turn.subagents) add('subagent', subagent)

  let last = turn.end ?? -Infinity
  for (const span of spans) last = Math.max(last, span.start, span.end ?? -Infinity)
  const limit = now ?? last
  const ms = new Map<TimeKind, number>(TIME_KINDS.map((kind) => [kind, 0]))
  // A sweep over the edges of the spans: between two edges, the highest rank open holds the time.
  const edges: { at: number; holder: Holder; open: 1 | -1 }[] = []
  for (const span of spans) {
    const end = Math.min(span.end ?? limit, Math.max(limit, span.start))
    if (end <= span.start) continue
    edges.push({ at: span.start, holder: span.holder, open: 1 }, { at: end, holder: span.holder, open: -1 })
  }
  edges.sort((a, b) => a.at - b.at)
  const open = new Map<Holder, number>()
  let previous: number | null = null
  for (const edge of edges) {
    if (previous !== null && edge.at > previous) {
      let top: Holder | null = null
      for (const [holder, count] of open) if (count > 0 && (top === null || RANK[holder] > RANK[top])) top = holder
      if (top !== null) ms.set(PART[top], (ms.get(PART[top]) ?? 0) + edge.at - previous)
    }
    open.set(edge.holder, (open.get(edge.holder) ?? 0) + edge.open)
    previous = edge.at
  }
  const parts = TIME_KINDS.map((kind) => ({ kind, ms: ms.get(kind) ?? 0 }))
  return { totalMs: parts.reduce((sum, part) => sum + part.ms, 0), parts }
}
