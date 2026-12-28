// The rows of the Sequence view of a turn (worfy-agent-turn ticket 05): the finished model of one turn
// (src/shared/agent-turn/model.ts) — read from the Session's files by the transcript index (ticket 04), or built from
// the events a Subagent's window already holds — laid out as a sequence diagram, variant A of the prototype
// (docs/product/affectui/prototype-agent-turn.html; its look only, not its code).
//
// - Lanes: You, Agent, each Subagent of the turn, each tool called in it, in the order they first act.
// - A section per turn of Claude Code: `Turn 1 · you`, `Turn 2 · report from Explore`. A folded section is its header
//   alone, with its length and its number of steps.
// - A call is a solid arrow from who called it (the Agent or a Subagent) to its tool. A short answer that went well
//   stays on the call's row (`✓ 0.4 s`); an error and a call of LONG_CALL_MS or more answer with a dashed arrow of
//   their own. A call that started a Subagent goes to the Subagent's lane.
// - Overlapping calls stand in a frame `parallel ×N`, a retry chain in a frame `retry ×N` (the model's groups).
// - FOLD_REPEATS_AT or more calls of one tool by the same caller in a row, each a short answer that went well, fold
//   into one row `Read ×14`, which opens on a click.
// - A Subagent's steps (the turns of its own transcript) go into the section their time falls in. What came after the
//   next message of the person (`next`) is marked so: a Subagent may end after it. A step with no result ends with its
//   Subagent, when it began by that end: one that began later is of a Subagent the Agent went on with, and runs.
// - A call that ended with no result (its agent's process stopped) answers with an arrow that says so.
// - A wait for the person is a dashed arrow from the Agent to You; a compaction a band across every lane (ticket 05).
//   The wait from the journal of states is apart from the call it held (ticket 07): the call answers in its own time,
//   the minutes it waited for the person are the wait's arrow, not the call's.
// - A quiet stretch of the Agent is a mark `quiet N min` on its lifeline; a section's header carries its numbers from
//   the journal: duration, tokens and cost.
//
// Pure: no DOM, no IPC.
import { waitedIn } from '../../shared/agent-turn/time'
import type { AgentTurnRead } from '../../shared/ipc/claude-home'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import { visible } from '../../shared/visible'

type SectionRead = AgentTurnRead['sections'][number]
type CallRead = SectionRead['calls'][number]
type WaitRead = AgentTurnRead['waits'][number]

/** From this long on, a call's answer is an arrow of its own, ms. */
export const LONG_CALL_MS = 10_000
/** This many calls of one tool in a row fold into one row. */
export const FOLD_REPEATS_AT = 3

export const YOU = 'you'
export const AGENT = 'agent'
export const subagentLane = (taskId: string): string => `sub:${taskId}`
export const toolLane = (name: string): string => `tool:${name}`

export interface Lane {
  id: string
  kind: 'you' | 'agent' | 'subagent' | 'tool'
  label: string
  /** A Subagent's lifeline runs from its start to its end (null: to the end of what is drawn). */
  start: number | null
  end: number | null
}

/** The steps of a Subagent of the turn: the turns of its own transcript; null when it has none (a Codex Subagent). */
export interface SubagentSteps {
  taskId: string
  turns: readonly AgentTurnRead[] | null
}

/** One call of the turn, the Agent's or a Subagent's. */
export interface Step {
  id: string
  name: string
  argument: string
  start: number | null
  end: number | null
  isError: boolean | null
  resultLine: string | null
  /** How long of it the call waited for the person, ms (the journal of states). */
  waited: number
  /** The lane of who called it. */
  by: string
  /** The lane it goes to: its tool's, or the Subagent's it started. */
  to: string
}

export interface FrameMark {
  kind: 'parallel' | 'retry'
  last: boolean
}

interface RowBase {
  key: string
  /** When it happened; null when the model has no time for it. */
  at: number | null
  /** It happened after the next message of the person. */
  after: boolean
}

export type SequenceRow = RowBase &
  (
    | { kind: 'section'; section: number; label: string; durationMs: number | null; steps: number; folded: boolean; numbers: SectionRead['numbers'] }
    | { kind: 'prompt'; text: string }
    | { kind: 'frame'; frame: 'parallel' | 'retry'; count: number }
    | { kind: 'call'; step: Step; compact: boolean; frame: FrameMark | null }
    | { kind: 'reply'; step: Step; frame: FrameMark | null }
    | { kind: 'repeat'; steps: Step[]; fold: string }
    | { kind: 'report'; from: string; label: string }
    | { kind: 'wait'; start: number; end: number | null }
    | { kind: 'compaction'; start: number | null; end: number | null }
    /** The Agent went quiet for `minutes` whole minutes from `at`. */
    | { kind: 'quiet'; minutes: number }
    /** The person's next message: what follows came after it. */
    | { kind: 'next' }
  )

export interface SequenceLayout {
  lanes: Lane[]
  rows: SequenceRow[]
  /** Every step by id, for the step panel. */
  steps: Map<string, Step>
}

export interface SequenceOptions {
  /** When the next turn starts; null after the last. */
  next: number | null
  /** The folded sections, by index. */
  folded?: ReadonlySet<number>
  /** The runs of repeats opened, by the key of their row. */
  opened?: ReadonlySet<string>
}

/** How long a call took; null while it runs or without times. */
export const stepDuration = (step: { start: number | null; end: number | null }): number | null => (step.start === null || step.end === null ? null : Math.max(0, step.end - step.start))

/** How long a call took of its own: its length less what it waited for the person; null while it runs or without times. */
export const ownDuration = (step: Step): number | null => {
  const took = stepDuration(step)
  return took === null ? null : Math.max(0, took - step.waited)
}

/** A short answer that went well: drawn on the call's row. */
export function compactAnswer(step: Step): boolean {
  const took = ownDuration(step)
  return step.isError === false && took !== null && took < LONG_CALL_MS
}

/** The name a Subagent of the turn is shown by. */
export function subagentName(subagent: AgentTurnRead['subagents'][number] | undefined): string {
  if (subagent === undefined) return 'Subagent'
  return subagentTypeLabel(subagent.subagentType) ?? subagent.description ?? 'Subagent'
}

/** One thing a section draws, before it becomes rows: alone, or a frame of calls. */
type Entry = { at: number | null; order: number } & (
  | { kind: 'step'; step: Step }
  | { kind: 'frame'; frame: 'parallel' | 'retry'; steps: Step[] }
  | { kind: 'wait'; wait: WaitRead }
  | { kind: 'compaction'; start: number | null; end: number | null }
  | { kind: 'quiet'; minutes: number }
)

/** The rows of `turn` and the lanes they run between. */
export function sequenceOf(turn: AgentTurnRead, subagents: readonly SubagentSteps[], options: SequenceOptions): SequenceLayout {
  const { next, folded = new Set<number>(), opened = new Set<string>() } = options
  const after = (at: number | null): boolean => next !== null && at !== null && at >= next
  const lanes: Lane[] = [
    { id: YOU, kind: 'you', label: 'You', start: null, end: null },
    { id: AGENT, kind: 'agent', label: 'Agent', start: null, end: null },
  ]
  const laneIds = new Set(lanes.map((lane) => lane.id))
  const addLane = (lane: Lane): void => {
    if (laneIds.has(lane.id)) return
    laneIds.add(lane.id)
    lanes.push(lane)
  }
  const byCall = new Map<string, string>()
  for (const subagent of turn.subagents) {
    addLane({ id: subagentLane(subagent.taskId), kind: 'subagent', label: subagentName(subagent), start: subagent.start, end: subagent.end })
    if (subagent.toolUseId !== null) byCall.set(subagent.toolUseId, subagentLane(subagent.taskId))
  }
  const subagentOf = new Map(turn.subagents.map((subagent) => [subagent.taskId, subagent]))

  const stepOf = (call: CallRead, by: string, waits: readonly WaitRead[] = []): Step => ({
    id: call.id,
    name: call.name,
    argument: call.argument,
    start: call.start,
    end: call.end,
    isError: call.isError,
    // The paths of a file change are the Vendor's as they came (src/main/vendors/codex/items.ts, changeLine).
    resultLine: call.name === 'fileChange' && call.resultLine !== null ? visible(call.resultLine) : call.resultLine,
    waited: waitedIn(call, waits),
    by,
    to: byCall.get(call.id) ?? toolLane(call.name),
  })

  // The steps of the Subagents, each in the section its start falls in.
  const sectionOfTime = (at: number | null): number => {
    if (at === null) return -1
    let found = -1
    turn.sections.forEach((section, index) => {
      if (section.start !== null && section.start <= at) found = index
    })
    return Math.max(found, 0)
  }
  const extra = new Map<number, Step[]>()
  for (const { taskId, turns } of subagents) {
    const ended = subagentOf.get(taskId)?.end ?? null
    for (const own of turns ?? []) {
      for (const section of own.sections) {
        for (const call of section.calls) {
          const cut = ended !== null && call.end === null && call.isError === null && (call.start ?? ended) <= ended
          const step = stepOf(cut ? { ...call, end: ended } : call, subagentLane(taskId))
          const at = sectionOfTime(step.start)
          const list = extra.get(at)
          if (list === undefined) extra.set(at, [step])
          else list.push(step)
        }
      }
    }
  }

  const steps = new Map<string, Step>()
  const rows: SequenceRow[] = []
  turn.sections.forEach((section, index) => {
    // A call in both: the retry chain wins, as it says more, and the call stands there alone; one left alone in the
    // parallel frame needs none.
    const inFrame = new Map<string, { kind: 'parallel' | 'retry'; ids: string[] }>()
    const retried = new Set(section.retries.flat())
    const parallel = section.parallel.map((ids) => ids.filter((id) => !retried.has(id))).filter((ids) => ids.length > 1)
    for (const ids of parallel) for (const id of ids) inFrame.set(id, { kind: 'parallel', ids })
    for (const ids of section.retries) for (const id of ids) inFrame.set(id, { kind: 'retry', ids })
    const own = section.calls.map((call) => stepOf(call, AGENT, section.waits))
    const byId = new Map(own.map((step) => [step.id, step]))
    const entries: Entry[] = []
    const framed = new Set<string>()
    let order = 0
    for (const step of own) {
      steps.set(step.id, step)
      if (framed.has(step.id)) continue
      const frame = inFrame.get(step.id)
      if (frame === undefined) {
        entries.push({ kind: 'step', step, at: step.start, order: (order += 1) })
        continue
      }
      const members = frame.ids.flatMap((id) => {
        const member = byId.get(id)
        return member === undefined ? [] : [member]
      })
      for (const member of members) framed.add(member.id)
      entries.push({ kind: 'frame', frame: frame.kind, steps: members, at: step.start, order: (order += 1) })
    }
    for (const step of extra.get(index) ?? []) {
      steps.set(step.id, step)
      entries.push({ kind: 'step', step, at: step.start, order: (order += 1) })
    }
    for (const wait of section.waits) entries.push({ kind: 'wait', wait, at: wait.start, order: (order += 1) })
    for (const compaction of turn.compactions) {
      if (sectionOfTime(compaction.start ?? compaction.end) === index) entries.push({ kind: 'compaction', start: compaction.start, end: compaction.end, at: compaction.start ?? compaction.end, order: (order += 1) })
    }
    for (const quiet of turn.quiet) {
      const minutes = Math.max(0, Math.floor(((quiet.end ?? turn.end ?? quiet.start) - quiet.start) / 60_000))
      if (sectionOfTime(quiet.start) === index) entries.push({ kind: 'quiet', minutes, at: quiet.start, order: (order += 1) })
    }
    // In time; what has no time stays after what came before it.
    const place = new Map<Entry, number>()
    let before = -Infinity
    for (const entry of entries) place.set(entry, (before = entry.at ?? before))
    entries.sort((a, b) => (place.get(a) === place.get(b) ? a.order - b.order : place.get(a)! - place.get(b)!))

    const count = entries.reduce((sum, entry) => sum + (entry.kind === 'step' ? 1 : entry.kind === 'frame' ? entry.steps.length : 0), 0)
    const took = section.numbers?.durationMs ?? section.result?.durationMs ?? (section.start !== null && section.end !== null ? section.end - section.start : null)
    const isFolded = folded.has(index)
    rows.push({ kind: 'section', key: `s${index}`, at: section.start, after: after(section.start), section: index, label: sectionLabel(turn, section), durationMs: took, steps: count, folded: isFolded, numbers: section.numbers })
    if (isFolded) return
    if (index === 0 && turn.prompt !== null) rows.push({ kind: 'prompt', key: `s${index}:prompt`, at: turn.start, after: false, text: turn.prompt })
    if (section.origin.kind === 'report') {
      const from = subagentLane(section.origin.taskId)
      addLane({ id: from, kind: 'subagent', label: 'Subagent', start: null, end: section.start })
      rows.push({ kind: 'report', key: `s${index}:report`, at: section.start, after: after(section.start), from, label: `report from ${subagentName(subagentOf.get(section.origin.taskId))}` })
    }
    pushEntries(rows, entries, `s${index}`, after, opened)
  })

  // Tool lanes in the order the rows first call them.
  for (const row of rows) {
    const called = row.kind === 'call' ? [row.step] : row.kind === 'repeat' ? row.steps : []
    for (const step of called) if (step.to.startsWith('tool:')) addLane({ id: step.to, kind: 'tool', label: step.name, start: null, end: null })
  }
  // The tools of folded sections too: the lanes stay where they are when a section folds.
  for (const step of steps.values()) if (step.to.startsWith('tool:')) addLane({ id: step.to, kind: 'tool', label: step.name, start: null, end: null })
  const firstAfter = rows.findIndex((row) => row.after)
  if (next !== null && firstAfter !== -1) rows.splice(firstAfter, 0, { kind: 'next', key: 'next', at: next, after: true })
  return { lanes, rows, steps }
}

/** `Turn 1 · you`, `Turn 2 · report from Explore`, `Turn 3`. */
function sectionLabel(turn: AgentTurnRead, section: SectionRead): string {
  const number = `Turn ${section.index + 1}`
  if (section.origin.kind === 'human') return `${number} · you`
  if (section.origin.kind === 'report') {
    const { taskId } = section.origin
    return `${number} · report from ${subagentName(turn.subagents.find((subagent) => subagent.taskId === taskId))}`
  }
  return number
}

/** The rows of a section's entries, with the runs of repeats folded. */
function pushEntries(rows: SequenceRow[], entries: readonly Entry[], prefix: string, after: (at: number | null) => boolean, opened: ReadonlySet<string>): void {
  const stepRows = (step: Step, frame: FrameMark | null): SequenceRow[] => {
    const compact = compactAnswer(step)
    const call: SequenceRow = { kind: 'call', key: `${prefix}:${step.id}`, at: step.start, after: after(step.start), step, compact, frame: compact || step.end === null ? frame : frame && { ...frame, last: false } }
    if (compact || step.end === null) return [call]
    return [call, { kind: 'reply', key: `${prefix}:${step.id}:reply`, at: step.end, after: after(step.end), step, frame }]
  }
  const repeats = (step: Step): boolean => compactAnswer(step) && step.to.startsWith('tool:')
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at]!
    if (entry.kind === 'frame') {
      rows.push({ kind: 'frame', key: `${prefix}:frame:${entry.steps[0]?.id ?? at}`, at: entry.at, after: after(entry.at), frame: entry.frame, count: entry.steps.length })
      entry.steps.forEach((step, index) => rows.push(...stepRows(step, { kind: entry.frame, last: index === entry.steps.length - 1 })))
      continue
    }
    if (entry.kind === 'wait') {
      rows.push({ kind: 'wait', key: `${prefix}:wait:${entry.wait.start}`, at: entry.at, after: after(entry.at), start: entry.wait.start, end: entry.wait.end })
      continue
    }
    if (entry.kind === 'compaction') {
      rows.push({ kind: 'compaction', key: `${prefix}:compaction:${entry.at ?? at}`, at: entry.at, after: after(entry.at), start: entry.start, end: entry.end })
      continue
    }
    if (entry.kind === 'quiet') {
      rows.push({ kind: 'quiet', key: `${prefix}:quiet:${entry.at ?? at}`, at: entry.at, after: after(entry.at), minutes: entry.minutes })
      continue
    }
    const { step } = entry
    // The run of the same tool by the same caller from here.
    let end = at
    while (end < entries.length) {
      const other = entries[end]!
      if (other.kind !== 'step' || !repeats(other.step) || other.step.by !== step.by || other.step.name !== step.name) break
      end += 1
    }
    const run = entries.slice(at, end).map((each) => (each as Extract<Entry, { kind: 'step' }>).step)
    const fold = `${prefix}:repeat:${step.id}`
    if (run.length < FOLD_REPEATS_AT) {
      rows.push(...stepRows(step, null))
      continue
    }
    if (opened.has(fold)) for (const each of run) rows.push(...stepRows(each, null))
    else rows.push({ kind: 'repeat', key: fold, at: step.start, after: after(step.start), steps: run, fold })
    at = end - 1
  }
}

/** Where a Subagent's lifeline runs, px from the diagram's top: solid from `from` to `solidTo`, dashed on to `to`. */
export interface Lifeline {
  lane: string
  from: number
  solidTo: number
  to: number
}

/**
 * The lifelines of the Subagents' lanes over `rows`, whose tops are `tops` (one more than the rows: the last is the
 * height of all). An end is the top of the first row other than a section's whose time is at or after its moment — the
 * end of all without one; the line goes on a row past its end. What came after the person's next message is dashed.
 *
 * Rows are in no time order (a Subagent's step lands in its section after the Agent's later calls), so a scan of every
 * row for each end took lanes × rows steps: with 60 Subagents over a turn of 5638 calls, redone on each scroll step, it
 * was most of the view's drawing time (worfy-polish ticket 236). The running latest time of the rows so far rises with
 * them, and its first step to a moment is that first row: lanes × log rows.
 */
export function lifelinesOf(lanes: readonly Lane[], rows: readonly SequenceRow[], tops: readonly number[], rowHeight: number): Lifeline[] {
  const total = tops[tops.length - 1] ?? 0
  const latest: number[] = []
  let reached = -Infinity
  for (const row of rows) {
    if (row.kind !== 'section' && row.at !== null && row.at > reached) reached = row.at
    latest.push(reached)
  }
  const yOf = (at: number | null, fallback: number): number => {
    if (at === null) return fallback
    let low = 0
    let high = latest.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (latest[middle]! >= at) high = middle
      else low = middle + 1
    }
    return low === latest.length ? total : tops[low]!
  }
  const afterRow = rows.findIndex((row) => row.after)
  const afterY = afterRow === -1 ? total : tops[afterRow]!
  return lanes
    .filter((lane) => lane.kind === 'subagent')
    .map((lane) => {
      const from = yOf(lane.start, 0)
      const to = lane.end === null ? total : Math.min(total, yOf(lane.end, total) + rowHeight)
      return { lane: lane.id, from, solidTo: Math.max(from, Math.min(to, afterY)), to }
    })
}

/** The parts of a call's argument as the row shows them: a file's folder dim and its name bold, a command's program bold. */
export type ArgumentParts = { kind: 'file'; dir: string; name: string } | { kind: 'command'; before: string; program: string; rest: string } | { kind: 'text'; text: string }

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'NotebookRead'])
const COMMAND_TOOLS = new Set(['Bash', 'BashOutput', 'commandExecution', 'PowerShell'])

/** How the argument of a call of `name` is drawn. */
export function argumentParts(name: string, argument: string): ArgumentParts {
  const text = argument.split(/\r?\n/, 1)[0] ?? ''
  if (FILE_TOOLS.has(name) || (!/\s/.test(text) && /^[~./]/.test(text) && text.includes('/'))) {
    // A path of Windows too: `C:\repo\src\a.ts`.
    const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
    return { kind: 'file', dir: cut === -1 ? '' : text.slice(0, cut + 1), name: cut === -1 ? text : text.slice(cut + 1) }
  }
  if (COMMAND_TOOLS.has(name)) {
    // The program after any `NAME=value` in front: `CI=1 pnpm test` → pnpm.
    const [, before = '', program = '', rest = ''] = /^(\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*)(\S*)(.*)$/.exec(text) ?? []
    return { kind: 'command', before, program, rest }
  }
  return { kind: 'text', text }
}
