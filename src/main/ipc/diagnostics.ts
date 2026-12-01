// Handlers of the `diagnostics` domain (src/shared/ipc/diagnostics.ts; worfy-perf ticket 03): the main-thread blocks
// of the watchdog's log (src/main/perf/watchdog.ts) counted by day for Settings → Diagnostics, and the log's folder in
// Finder. Reading only, and the folder is the one main knows, <data folder>/diagnostics: no path comes from the window.
import { mkdir } from 'node:fs/promises'
import { diagnosticsBlocks, diagnosticsOpenFolder } from '../../shared/ipc/diagnostics'
import { readBlockDays } from '../perf/watchdog'
import { diagnosticsDir } from '../storage/paths'
import { defineHandler, type HandlerModule } from './index'

export interface DiagnosticsDeps {
  /** The folder of the log; diagnosticsDir() by default. */
  dir(): string
  now(): number
  /** Opens a folder in the file manager; answers an error message, '' on success (Electron's shell.openPath). */
  openFolder(path: string): Promise<string>
}

export function diagnosticsHandlers(deps: DiagnosticsDeps): HandlerModule {
  return [
    defineHandler(diagnosticsBlocks, async () => ({ days: await readBlockDays(deps.dir(), deps.now()) })),
    defineHandler(diagnosticsOpenFolder, async () => {
      const dir = deps.dir()
      await mkdir(dir, { recursive: true })
      const problem = await deps.openFolder(dir)
      if (problem !== '') throw new Error(problem)
    }),
  ] satisfies HandlerModule
}

/** The handlers over the app's dependencies; loading this module starts nothing. */
export default diagnosticsHandlers({
  dir: () => diagnosticsDir(),
  now: Date.now,
  openFolder: async (path) => (await import('electron')).shell.openPath(path),
})
