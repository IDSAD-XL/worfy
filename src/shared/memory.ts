// worfy's own memory (worfy-ui ticket 20): what main reads from app.getAppMetrics() every few
// seconds while a window shows it (src/main/diagnostics/memory.ts), and how the version popover writes it
// (src/renderer/memory/AppMemory.tsx). Only the processes of Electron itself count: main, the
// windows' renderers, GPU and utility. The children of the terminals (claude CLI under node-pty)
// are not in app.getAppMetrics() and are not counted.
import { z } from 'zod'

/** The part of Electron's ProcessMetric used here: the process type and its working set in KB. */
export interface ProcessMemoryMetric {
  type: string
  memory: { workingSetSize: number }
}

const kb = z.number().nonnegative()

/** One sample: the total and the split by process kind, in KB, and when it was taken (ms). */
export const memoryUsageSchema = z.object({
  totalKb: kb,
  byKind: z.object({
    /** The main process (Electron's 'Browser'). */
    main: kb,
    /** The renderers of the windows (Electron's 'Tab'). */
    windows: kb,
    gpu: kb,
    /** Every other process: utility, network, zygote and the like. */
    other: kb,
  }),
  sampledAt: z.number(),
})
export type MemoryUsage = z.output<typeof memoryUsageSchema>
type MemoryKind = keyof MemoryUsage['byKind']

function kindOf(type: string): MemoryKind {
  if (type === 'Browser') return 'main'
  if (type === 'Tab') return 'windows'
  if (type === 'GPU') return 'gpu'
  return 'other'
}

/** A size in KB as a number fit to add: one that is not finite or below zero counts as 0. */
const sizeOf = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0)

/** The sum of app.getAppMetrics() by process kind, taken at `now`. */
export function sumAppMetrics(metrics: readonly ProcessMemoryMetric[], now: number): MemoryUsage {
  const byKind = { main: 0, windows: 0, gpu: 0, other: 0 }
  for (const metric of metrics) byKind[kindOf(metric.type)] += sizeOf(metric.memory.workingSetSize)
  return { totalKb: byKind.main + byKind.windows + byKind.gpu + byKind.other, byKind, sampledAt: now }
}

/** "412 MB" below 1024 MB, "1.3 GB" from there; a size that is not a valid number is "0 MB". */
export function formatMemory(sizeKb: number): string {
  const mb = Math.round(sizeOf(sizeKb) / 1024)
  if (mb < 1024) return `${mb} MB`
  return `${(sizeOf(sizeKb) / 1024 / 1024).toFixed(1)} GB`
}

/** The tooltip of the version popover's figure: what is counted, then the split by kind. */
export function memoryTooltip(usage: MemoryUsage): string {
  const { main, windows, gpu, other } = usage.byKind
  return [
    "Memory used by worfy's own processes (not counting terminal sessions)",
    `Main ${formatMemory(main)} · Windows ${formatMemory(windows)} · GPU ${formatMemory(gpu)} · Other ${formatMemory(other)}`,
  ].join('\n')
}

/** What the computer's memory ran short with (src/main/diagnostics/memory-watch.ts): the one Session that uses the most of it. */
export const memoryWarningSchema = z.object({
  /** One per warning: a window tells each once. */
  id: z.string().min(1),
  sessionId: z.string().min(1),
  /** The Session in words: "The Orchestrator of demo", "A Session of demo". */
  who: z.string().min(1),
  availableKb: kb,
  totalKb: kb,
  /** What the processes of the Session use, its agent and every program under it. */
  usedKb: kb,
  /** The programs that use the most of it, the largest first; names alone, never their arguments. */
  programs: z.array(z.object({ name: z.string().min(1), count: z.number().int().positive() })),
})
export type MemoryWarning = z.output<typeof memoryWarningSchema>

/** "tsc ×24, eslint ×12". */
const programsText = (programs: MemoryWarning['programs']): string => programs.map(({ name, count }) => (count === 1 ? name : `${name} ×${count}`)).join(', ')

/** Which Session uses how much, and with what: the body of the system notification, a sentence of the toast. */
export function memoryUserText(warning: MemoryWarning): string {
  const programs = programsText(warning.programs)
  return `${warning.who} uses ${formatMemory(warning.usedKb)}${programs === '' ? '' : ` (${programs})`}.`
}

/** The text of the toast: it shows three lines (toast.css), so the numbers and the Session come first. */
export const memoryWarningText = (warning: MemoryWarning): string =>
  `Memory is running out: ${formatMemory(warning.availableKb)} of ${formatMemory(warning.totalKb)} free. ${memoryUserText(warning)}`
