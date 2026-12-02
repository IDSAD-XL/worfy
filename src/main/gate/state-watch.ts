// The watch of the Gate's state folder (`<gate folder>/state`, src/main/gate/state.ts): its markers and verdict files
// change when a gate run ends, and the badges show them within a second (worfy-perf ticket 05).
import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

/**
 * Calls `changed` when something in the state folder changes. The function returned starts the watch when none runs, or
 * when the Gate's folder is another one now; it is called before each read of the state, so a folder made later, a watch
 * that failed and a switch to the plugin's Harness are picked up then, by the read that follows.
 */
export function gateStateWatch(gateDir: () => string, changed: () => void): { ensure(): void; close(): void } {
  let running: { folder: string; watcher: FSWatcher } | null = null
  const close = (): void => {
    running?.watcher.close()
    running = null
  }
  return {
    ensure() {
      const folder = join(gateDir(), 'state')
      if (running?.folder === folder) return
      close()
      try {
        const watcher = watch(folder, { persistent: false }, (event, name) => {
          // The folder itself went: its watch tells nothing of the next one.
          if (event === 'rename' && name === 'state' && running?.watcher === watcher) close()
          changed()
        })
        watcher.on('error', () => {
          if (running?.watcher === watcher) close()
        })
        running = { folder, watcher }
      } catch {
        // No folder yet: the next read tries again.
      }
    },
    close,
  }
}
