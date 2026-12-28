// The steps of an agent's work as one line of icons (worfy-polish ticket 559): what a step is, how steps join under one
// icon, what fits in a line, and the words of it. It knows nothing of a Session: the Session view makes the steps from its
// transcript (session/work-rows.ts, session/Transcript.tsx), any other chat from its own. WorkStrip.tsx draws them.
// Pure functions, so a test reads the rules without a render.
import type { ReactNode } from 'react'

/** What a step was: one icon for each (step-icons.tsx). */
export type StepKind = 'read' | 'edit' | 'terminal' | 'search' | 'web' | 'skill' | 'mcp' | 'thinking' | 'hook' | 'added' | 'other'

export interface WorkStep {
  /** Stays the same while the step goes on: an opened step stays open by it. */
  id: string
  kind: StepKind
  /** The tool's, hook's or block's name: `Bash`, `PreToolUse hook`, `Thinking`. */
  name: string
  /** Its argument on one line: the command, the file; '' for none. */
  detail: string
  /** `running`: it goes on now, in a live line or after it (a command in the background); its time waits for its end. */
  state: 'done' | 'running' | 'error'
  /** How long it took, ms; null when it is not known. */
  ms: number | null
  /** The start of a failed step's error, on one line. */
  error?: string | undefined
  /** One more word for the tooltip (`auto-approved`). */
  note?: string | undefined
  /**
   * The calls of this line a hook ran for, by their ids: they share a frame (frameSteps). Several when it ran for one of them
   * and nobody knows which. `before`: it ran before the call. Undefined: a call, a hook of none, one whose call is not known.
   */
  hookOf?: { calls: readonly string[]; before: boolean } | undefined
  /** The step opened under the line. `alone`: it is the one step opened, and shows its content at once. */
  draw: (alone: boolean) => ReactNode
}

/** Steps in a row under one icon: of one kind, all failed or none. */
export interface StepGroup {
  /** The id of its first step. */
  id: string
  kind: StepKind
  failed: boolean
  steps: readonly WorkStep[]
}

const TOOL_KINDS: Readonly<Record<string, StepKind>> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  fileChange: 'edit',
  Bash: 'terminal',
  BashOutput: 'terminal',
  KillShell: 'terminal',
  PowerShell: 'terminal',
  Monitor: 'terminal',
  commandExecution: 'terminal',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  ToolSearch: 'search',
  WebSearch: 'web',
  WebFetch: 'web',
  webSearch: 'web',
  imageView: 'read',
  Skill: 'skill',
}

/** The kind of a tool call by the tool's name, Claude Code's or Codex's. */
export function toolKind(name: string): StepKind {
  if (name.startsWith('mcp__')) return 'mcp'
  return Object.hasOwn(TOOL_KINDS, name) ? TOOL_KINDS[name]! : 'other'
}

/** Each run of steps of one kind as one icon; a failed step never hides among those that went well. `own`: steps that join only each other. */
export function groupSteps(steps: readonly WorkStep[], own?: ReadonlySet<WorkStep>): StepGroup[] {
  const groups: (StepGroup & { steps: WorkStep[] })[] = []
  for (const step of steps) {
    const failed = step.state === 'error'
    const last = groups.at(-1)
    if (last !== undefined && last.kind === step.kind && last.failed === failed && own?.has(step) === own?.has(last.steps[0]!)) last.steps.push(step)
    else groups.push({ id: step.id, kind: step.kind, failed, steps: [step] })
  }
  return groups
}

// ── a call and its hooks in one frame (worfy-polish ticket 579) ──────────────

/** What stands together in the line: a call, or calls of a kind in a row, with their hooks in a frame; else one icon alone. */
export interface StepFrame {
  /** The id of its first call: the same when a hook comes. */
  id: string
  framed: boolean
  /** Its icons in order: the hooks that ran before the call, the call, those that ran after it. */
  groups: readonly StepGroup[]
}

/** A call (or a step of another kind) with the hooks that ran for it; `from`, `to`: where these steps are in the line. */
interface Unit {
  calls: WorkStep[]
  before: WorkStep[]
  after: WorkStep[]
  from: number
  to: number
}

const plain = (groups: readonly StepGroup[]): StepFrame[] => groups.map((group) => ({ id: group.id, framed: false, groups: [group] }))
const hooked = ({ before, after }: Unit): boolean => before.length + after.length > 0

/** `into` with all of `unit`, which comes after it. */
function join(into: Unit, unit: Unit): void {
  into.calls.push(...unit.calls)
  into.before.push(...unit.before)
  into.after.push(...unit.after)
  into.to = Math.max(into.to, unit.to)
}

/** Each step with the hooks that ran for it. A hook whose calls are not all here, or do not stand together, is a step alone. */
function unitsOf(steps: readonly WorkStep[]): Unit[] {
  const units: Unit[] = []
  const here = new Set<string>()
  steps.forEach((step, at) => {
    here.add(step.id)
    const ids = new Set(step.hookOf?.calls)
    const known = ids.size > 0 && [...ids].every((id) => here.has(id))
    const first = known ? units.findLastIndex((unit) => unit.calls.some(({ id }) => ids.has(id))) : -1
    let start = first
    let found = 0
    for (; start >= 0 && units[start]!.calls.some(({ id }) => ids.has(id)); start -= 1) found += units[start]!.calls.filter(({ id }) => ids.has(id)).length
    if (first < 0 || found < ids.size) {
      units.push({ calls: [step], before: [], after: [], from: at, to: at })
      return
    }
    const owner = units[start + 1]!
    for (const unit of units.splice(start + 2, first - start - 1)) join(owner, unit)
    ;(step.hookOf!.before ? owner.before : owner.after).push(step)
    owner.to = at
  })
  return units
}

/** `unit` as it stands in the line: in a frame with its hooks, alone without one. */
const frameOf = ({ calls, before, after }: Unit): StepFrame[] =>
  before.length + after.length === 0 ? plain(groupSteps(calls)) : [{ id: calls[0]!.id, framed: true, groups: [...groupSteps(before), ...groupSteps(calls), ...groupSteps(after)] }]

/**
 * The line as its frames. Calls of a kind in a row share one, with the hooks of all of them; a call without a hook of its own
 * stands beside it, also when that takes one more icon. Where hooks before and after their calls would take more room than
 * the same icons without frames (a call with many hooks, calls made at once whose hooks came in a heap), those calls stand
 * in one frame with one icon for their hooks.
 */
export function frameSteps(steps: readonly WorkStep[]): StepFrame[] {
  const units: Unit[] = []
  /** What all calls of the last unit are; undefined when they differ. */
  let kind: string | undefined
  for (const unit of unitsOf(steps)) {
    const [group, ...others] = groupSteps(unit.calls)
    const own = others.length > 0 ? undefined : `${group!.kind} ${group!.failed} ${hooked(unit)}`
    if (own !== undefined && own === kind) join(units.at(-1)!, unit)
    else units.push(unit)
    kind = own
  }
  const frames: StepFrame[] = []
  for (let at = 0; at < units.length; ) {
    // Units whose steps came mixed are measured together.
    const mixed = [units[at++]!]
    let to = mixed[0]!.to
    for (; at < units.length && units[at]!.from < to; at += 1) {
      mixed.push(units[at]!)
      to = Math.max(to, units[at]!.to)
    }
    const apart = mixed.flatMap(frameOf)
    const owners = mixed.filter(hooked)
    const came = steps.slice(mixed[0]!.from, to + 1)
    if (iconsWidth(apart) <= iconsWidth(plain(groupSteps(came, new Set(owners.flatMap(({ calls }) => calls)))))) {
      frames.push(...apart)
      continue
    }
    const first = mixed.indexOf(owners[0]!)
    const hooks = new Set(owners.flatMap(({ before, after }) => [...before, ...after]))
    const inOrder = came.filter((step) => hooks.has(step))
    const calls = owners.flatMap((unit) => unit.calls)
    frames.push(
      ...mixed.slice(0, first).flatMap(frameOf),
      { id: calls[0]!.id, framed: true, groups: [...groupSteps(calls), ...[false, true].flatMap((failed) => groupSteps(inOrder.filter((step) => (step.state === 'error') === failed)))] },
      ...mixed.slice(first).filter((unit) => !hooked(unit)).flatMap(frameOf),
    )
  }
  // Icons alone that stand side by side now join as ever.
  return frames.reduce<StepFrame[]>((line, frame) => {
    const last = line.at(-1)
    const [group] = frame.groups
    const [before] = last?.groups ?? []
    if (last === undefined || last.framed || frame.framed || before!.kind !== group!.kind || before!.failed !== group!.failed) line.push(frame)
    else line[line.length - 1] = { ...last, groups: [{ ...before!, steps: [...before!.steps, ...group!.steps] }] }
    return line
  }, [])
}

// ── what fits ───────────────────────────────────────────────────────────────

/** The width of an icon's button, px, and of each character of the text beside it (11 px monospace digits). */
const ICON_WIDTH = 22
/** A hook's in a frame: two of them beside a call take what the call and one icon for both did. */
const QUIET_WIDTH = 18
/** What a frame adds around its icons: its border, padding and margin (work-strip.css, .w-work__frame[data-framed]). */
export const FRAME_WIDTH = 8
const CHARACTER_WIDTH = 7
/** Icons drawn at most, however wide the line: past it a glance tells nothing more. */
export const MOST_ICONS = 48

/** `×5` beside an icon that stands for five steps; '' for one. */
export const countText = (steps: number): string => (steps === 1 ? '' : `×${steps}`)

/** The width of a group's button: set on it, so what fits is known without measuring each. `quiet`: a hook's in a frame. */
export const groupWidth = (steps: number, quiet = false): number => (quiet ? QUIET_WIDTH : ICON_WIDTH) + countText(steps).length * CHARACTER_WIDTH

/** The width of icon `group` of `frame`. */
export const iconWidth = (group: StepGroup, frame: StepFrame): number => groupWidth(group.steps.length, frame.framed && group.kind === 'hook')

const iconsWidth = (frames: readonly StepFrame[]): number => frames.reduce((sum, frame) => sum + frame.groups.reduce((all, group) => all + iconWidth(group, frame), 0), 0)

/** The width of `+38` before the icons. */
export const moreWidth = (hidden: number): number => (String(hidden).length + 1) * CHARACTER_WIDTH + 8

/**
 * The first icon drawn, counted over all of `frames`, in `room` px: the latest always is, older ones while they fit, with
 * room for `+N` that stands for the rest. A frame goes whole; only the last one, when it alone is too long, loses its first
 * icons. `room` null: not measured, everything up to MOST_ICONS.
 */
export function firstShown(frames: readonly StepFrame[], room: number | null): number {
  const icons = frames.flatMap((frame) => frame.groups.map((group, at) => ({ frame, steps: group.steps.length, width: iconWidth(group, frame) + (frame.framed && at === frame.groups.length - 1 ? FRAME_WIDTH : 0) })))
  const total = icons.reduce((sum, { width }) => sum + width, 0)
  const least = Math.max(0, icons.length - MOST_ICONS)
  let first = least
  if (room !== null && (least > 0 || total > room)) {
    let left = room - moreWidth(icons.reduce((sum, { steps }) => sum + steps, 0))
    first = icons.length
    while (first > least && (first === icons.length || icons[first - 1]!.width <= left)) left -= icons[(first -= 1)]!.width
  }
  const cut = icons[first]?.frame
  if (first > 0 && cut !== frames.at(-1)) while (icons[first - 1]!.frame === cut && icons[first]!.frame === cut) first += 1
  return first
}

// ── words ───────────────────────────────────────────────────────────────────

const KIND_WORDS: Record<StepKind, string> = {
  read: 'read',
  edit: 'edit',
  terminal: 'terminal',
  search: 'search',
  web: 'web',
  skill: 'skill',
  mcp: 'MCP',
  thinking: 'thinking',
  hook: 'hook',
  added: 'added by Claude Code',
  other: 'other tool',
}

export const stepsWord = (count: number): string => (count === 1 ? '1 step' : `${count} steps`)

/** How long the work took: `12 s`, `1 min 20 s`, `1 h 5 min`; null below a second. */
export function workTime(ms: number | null): string | null {
  if (ms === null || ms < 1000) return null
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return seconds % 60 === 0 ? `${minutes} min` : `${minutes} min ${seconds % 60} s`
  return minutes % 60 === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** The whole line in words, for a screen reader: `14 steps: 5 terminal, 3 read, 1 hook, 1 failed`. */
export function stripName(steps: readonly WorkStep[]): string {
  const counts = new Map<StepKind, number>()
  let failed = 0
  for (const step of steps) {
    counts.set(step.kind, (counts.get(step.kind) ?? 0) + 1)
    if (step.state === 'error') failed += 1
  }
  const parts = [...counts].map(([kind, count]) => `${count} ${KIND_WORDS[kind]}`)
  if (failed > 0) parts.push(`${failed} failed`)
  return parts.length === 0 ? stepsWord(steps.length) : `${stepsWord(steps.length)}: ${parts.join(', ')}`
}

/** An icon's name: the step's own, or how many of a kind it stands for. */
export function groupName(group: StepGroup): string {
  const [first] = group.steps
  const name = group.steps.length === 1 && first !== undefined ? first.name : `${group.steps.length} ${KIND_WORDS[group.kind]} steps`
  return group.failed ? `${name}, failed` : name
}

/** A frame's name: `Bash with 2 hooks`, `3 terminal steps with 3 hooks`. */
export function frameName({ groups }: StepFrame): string {
  const calls = groups.filter((group) => group.kind !== 'hook')
  const hooks = groups.reduce((sum, group) => sum + (group.kind === 'hook' ? group.steps.length : 0), 0)
  return `${calls.map(groupName).join(', ')} with ${hooks === 1 ? '1 hook' : `${hooks} hooks`}`
}

const HINT_LINES = 6
const HINT_DETAIL = 120

function stepLine(step: WorkStep): string {
  const detail = step.detail.length > HINT_DETAIL ? `${step.detail.slice(0, HINT_DETAIL - 1)}…` : step.detail
  const facts = [step.state === 'running' ? 'running' : workTime(step.ms), step.state === 'error' ? 'failed' : null, step.note ?? null]
  return [detail === '' ? step.name : `${step.name}: ${detail}`, ...facts.filter((fact) => fact !== null)].join(' · ')
}

/** The tooltip of an icon: a line for each step — its name, its argument, how long it took — the latest when there are many. */
export function groupHint(group: StepGroup): string {
  const hidden = group.steps.length - HINT_LINES
  const lines = (hidden > 1 ? group.steps.slice(-HINT_LINES) : group.steps).map(stepLine)
  return hidden > 1 ? [`${hidden} earlier`, ...lines].join('\n') : lines.join('\n')
}
