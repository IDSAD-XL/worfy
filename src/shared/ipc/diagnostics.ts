// The `diagnostics` domain (worfy-perf ticket 03, worfy-polish ticket 226): the blocks of the main thread longer than
// 200 ms that the watchdog wrote to its log (src/main/perf/watchdog.ts) and the long frames of the renderer that
// src/renderer/perf/long-frames.ts sends, counted by day and the newest of both for Settings → Diagnostics; the log's
// folder opened in Finder; and a CPU profile of main and of the window's renderer. Handled in
// src/main/ipc/diagnostics.ts. Not the `memory` domain (src/shared/ipc/memory.ts), which is the RAM of worfy's processes.
//
// Every channel is `local`: the logs and the profiles are of this Machine's own app, and a Linked machine never reaches
// them. The window sends no path; main knows the folder itself.
import { z } from 'zod'
import { invokeChannel } from './channels'

/** A frame of the renderer at least this long is written to the renderer's log (ticket 226). */
export const LONG_FRAME_MS = 100

/** How long the CPU profile of main and the renderer records, unless stopped earlier. */
export const CPU_PROFILE_MS = 30_000

/** How many of the newest lines of both logs Settings → Diagnostics shows. */
export const RECENT_LINES = 10

export const blockDaySchema = z.object({
  /** The local date, YYYY-MM-DD. */
  day: z.string(),
  /** How many blocks (main) or long frames (renderer) the day had. */
  blocks: z.number().int().nonnegative(),
  /** The three most frequent task labels of the day, most frequent first. */
  labels: z.array(z.object({ label: z.string(), blocks: z.number().int().positive() })).max(3),
})
export type BlockDay = z.infer<typeof blockDaySchema>

/** One line of either log, as Settings → Diagnostics shows it: a label and a length, never a path. */
export const recentLineSchema = z.object({
  /** Which process held its thread. */
  source: z.enum(['main', 'renderer']),
  /** When it began, ms since the epoch. */
  at: z.number(),
  ms: z.number().int().nonnegative(),
  label: z.string(),
})
export type RecentLine = z.infer<typeof recentLineSchema>

/**
 * The days of the last 14 that had a block of main (`days`) or a long frame of the renderer (`rendererDays`), the
 * newest first, days without any left out; and the newest lines of both logs, the newest first.
 */
export const diagnosticsBlocks = invokeChannel(
  'diagnostics.blocks',
  z.void(),
  z.object({ days: z.array(blockDaySchema), rendererDays: z.array(blockDaySchema), recent: z.array(recentLineSchema).max(RECENT_LINES) }),
  'local',
)

/** Opens the log's folder in Finder (made first when no block was written yet). */
export const diagnosticsOpenFolder = invokeChannel('diagnostics.openFolder', z.void(), z.void(), 'local')

/** One long frame of the renderer: when it began (ms since the epoch), its length and the label of what ran in it. */
export const longFrameSchema = z.object({
  at: z.number().finite(),
  ms: z.number().int().min(LONG_FRAME_MS).max(10 * 60_000),
  label: z.string().min(1).max(200),
})
export type LongFrame = z.infer<typeof longFrameSchema>

/** The long frames the window saw since its last send; main appends them to <data folder>/diagnostics/renderer-frames.log. */
export const diagnosticsRendererLog = invokeChannel('diagnostics.rendererLog', z.object({ frames: z.array(longFrameSchema).min(1).max(50) }), z.void(), 'local')

/** An error of the window, for worfy's log (worfy-insights ticket 01); `component` is the one React names. */
export const windowErrorSchema = z.strictObject({
  kind: z.enum(['react', 'error', 'rejection']),
  message: z.string().max(1_000),
  stack: z.string().max(8_000),
  component: z.string().max(200).optional(),
})
export type WindowError = z.infer<typeof windowErrorSchema>

/** Main appends it to <data folder>/diagnostics/app.log, at most 20 a minute from one window, the rest as one count. */
export const diagnosticsWindowError = invokeChannel('diagnostics.windowError', windowErrorSchema, z.void(), 'local')

/**
 * Records a CPU profile of main and of the calling window's renderer for CPU_PROFILE_MS and writes two `.cpuprofile`
 * files into the log's folder; answers how many it wrote. A call while one records stops that one now: both calls
 * answer its result.
 */
export const diagnosticsCpuProfile = invokeChannel('diagnostics.cpuProfile', z.void(), z.object({ saved: z.number().int().nonnegative() }), 'local')

declare module './channels' {
  interface IpcContract {
    'diagnostics.blocks': typeof diagnosticsBlocks
    'diagnostics.openFolder': typeof diagnosticsOpenFolder
    'diagnostics.rendererLog': typeof diagnosticsRendererLog
    'diagnostics.windowError': typeof diagnosticsWindowError
    'diagnostics.cpuProfile': typeof diagnosticsCpuProfile
  }
}
