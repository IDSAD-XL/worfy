// The `diagnostics` domain (worfy-perf ticket 03): the blocks of the main thread longer than 200 ms that the watchdog
// wrote to its log (src/main/perf/watchdog.ts), counted by day for Settings → Diagnostics, and the log's folder
// opened in Finder. Handled in src/main/ipc/diagnostics.ts. Not the `memory` domain (src/shared/ipc/memory.ts), which
// is the RAM of worfy's processes.
//
// Both channels are `local`: the log is of this Machine's own app, and a Linked machine never reaches it. The window
// sends nothing; main knows the folder itself.
import { z } from 'zod'
import { invokeChannel } from './channels'

export const blockDaySchema = z.object({
  /** The local date, YYYY-MM-DD. */
  day: z.string(),
  /** How many blocks over 200 ms the day had. */
  blocks: z.number().int().nonnegative(),
  /** The three most frequent task labels of the day, most frequent first. */
  labels: z.array(z.object({ label: z.string(), blocks: z.number().int().positive() })).max(3),
})
export type BlockDay = z.infer<typeof blockDaySchema>

/** The days of the last 14 that had a block, the newest first; days without blocks are left out. */
export const diagnosticsBlocks = invokeChannel('diagnostics.blocks', z.void(), z.object({ days: z.array(blockDaySchema) }), 'local')

/** Opens the log's folder in Finder (made first when no block was written yet). */
export const diagnosticsOpenFolder = invokeChannel('diagnostics.openFolder', z.void(), z.void(), 'local')

declare module './channels' {
  interface IpcContract {
    'diagnostics.blocks': typeof diagnosticsBlocks
    'diagnostics.openFolder': typeof diagnosticsOpenFolder
  }
}
