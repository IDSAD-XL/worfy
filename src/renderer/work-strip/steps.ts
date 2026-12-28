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

/** Each run of steps of one kind as one icon; a failed step never hides among those that went well. */
export function groupSteps(steps: readonly WorkStep[]): StepGroup[] {
  const groups: (StepGroup & { steps: WorkStep[] })[] = []
  for (const step of steps) {
    const failed = step.state === 'error'
    const last = groups.at(-1)
    if (last !== undefined && last.kind === step.kind && last.failed === failed) last.steps.push(step)
    else groups.push({ id: step.id, kind: step.kind, failed, steps: [step] })
  }
  return groups
}

// ── what fits ───────────────────────────────────────────────────────────────

/** The width of an icon's button, px, and of each character of the text beside it (11 px monospace digits). */
const ICON_WIDTH = 22
const CHARACTER_WIDTH = 7
/** Icons drawn at most, however wide the line: past it a glance tells nothing more. */
export const MOST_ICONS = 48

/** `×5` beside an icon that stands for five steps; '' for one. */
export const countText = (steps: number): string => (steps === 1 ? '' : `×${steps}`)

/** The width of a group's button: set on it, so what fits is known without measuring each. */
export const groupWidth = (steps: number): number => ICON_WIDTH + countText(steps).length * CHARACTER_WIDTH

/** The width of `+38` before the icons. */
export const moreWidth = (hidden: number): number => (String(hidden).length + 1) * CHARACTER_WIDTH + 8

/**
 * The first group drawn of `groups` in `room` px: the latest always is, older ones while they fit, with room for `+N` that
 * stands for the rest. `room` null: not measured, everything up to MOST_ICONS.
 */
export function firstShown(groups: readonly StepGroup[], room: number | null): number {
  const widths = groups.map((group) => groupWidth(group.steps.length))
  const total = widths.reduce((sum, width) => sum + width, 0)
  const least = Math.max(0, groups.length - MOST_ICONS)
  if (room === null || (least === 0 && total <= room)) return least
  const all = groups.reduce((sum, group) => sum + group.steps.length, 0)
  let left = room - moreWidth(all)
  let first = groups.length
  while (first > least && (first === groups.length || widths[first - 1]! <= left)) left -= widths[(first -= 1)]!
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
