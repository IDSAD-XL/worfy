// Handlers of the `diagnostics` domain (src/shared/ipc/diagnostics.ts; worfy-perf ticket 03, worfy-polish ticket 226):
// the main-thread blocks of the watchdog's log (src/main/perf/watchdog.ts) and the renderer's long frames counted by
// day, with the newest lines of both, for Settings → Diagnostics; the long frames a window sends, appended to their log;
// the logs' folder in Finder; and a CPU profile of main and of the calling window (src/main/perf/cpu-profile.ts). The
// folder is the one main knows, <data folder>/diagnostics: no path comes from the window.
import { mkdir } from 'node:fs/promises'
import { diagnosticsBlocks, diagnosticsCpuProfile, diagnosticsOpenFolder, diagnosticsRendererLog, RECENT_LINES, type RecentLine } from '../../shared/ipc/diagnostics'
import { CpuProfiler, debuggerTarget, inspectorTarget, type DebuggerLike, type ProfilerTarget } from '../perf/cpu-profile'
import { BLOCK_LOG_FILE, BlockLog, countBlockDays, newestBlocks, readBlockLog, RENDERER_LOG_FILE } from '../perf/watchdog'
import { diagnosticsDir } from '../storage/paths'
import { defineHandler, type HandlerModule } from './index'

export interface DiagnosticsDeps {
  /** The folder of the logs and profiles; diagnosticsDir() by default. */
  dir(): string
  now(): number
  /** Opens a folder in the file manager; answers an error message, '' on success (Electron's shell.openPath). */
  openFolder(path: string): Promise<string>
  /** Main's profiler target; a node:inspector Session in the app. */
  openMain(): ProfilerTarget
  /** The profiler target of the window that called; its webContents.debugger in the app. */
  openRenderer(contents: { debugger: DebuggerLike }): ProfilerTarget
  /** How long a CPU profile records; CPU_PROFILE_MS by default. */
  profileMs?: number
}

export function diagnosticsHandlers(deps: DiagnosticsDeps): HandlerModule {
  let rendererLog: BlockLog | undefined
  const profiler = new CpuProfiler({ dir: () => deps.dir(), openMain: () => deps.openMain(), wallNow: () => deps.now(), ms: deps.profileMs })
  return [
    defineHandler(diagnosticsBlocks, async () => {
      const dir = deps.dir()
      const now = deps.now()
      const [main, renderer] = await Promise.all([readBlockLog(dir, BLOCK_LOG_FILE), readBlockLog(dir, RENDERER_LOG_FILE)])
      const recent: RecentLine[] = [
        ...newestBlocks(main, now, RECENT_LINES).map((block) => ({ source: 'main' as const, ...block })),
        ...newestBlocks(renderer, now, RECENT_LINES).map((block) => ({ source: 'renderer' as const, ...block })),
      ]
      recent.sort((a, b) => b.at - a.at)
      return { days: countBlockDays(main, now), rendererDays: countBlockDays(renderer, now), recent: recent.slice(0, RECENT_LINES) }
    }),
    defineHandler(diagnosticsRendererLog, ({ frames }) => {
      rendererLog ??= new BlockLog({ dir: deps.dir(), file: RENDERER_LOG_FILE })
      for (const frame of frames) rendererLog.write(frame)
    }),
    defineHandler(diagnosticsCpuProfile, async (_input, { event }) => ({ saved: await profiler.record(() => deps.openRenderer(event.sender)) })),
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
  openMain: inspectorTarget,
  openRenderer: (contents) => debuggerTarget(contents.debugger),
})
