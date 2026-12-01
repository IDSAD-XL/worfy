// How the transcript index hears of a change in `<Claude home>/projects/` (worfy-polish ticket 193): one recursive
// fs.watch of the folder, in the index's worker thread — FSEvents on macOS and ReadDirectoryChangesW on Windows (one
// stream for the whole tree, no descriptor per file), the recursive mode Node builds on inotify on Linux. The registry's
// chokidar watch (src/main/claude-home/registry.ts) sees two levels only and lives while a window listens: a Subagent's
// file, four levels down, is not in it.
import { watch } from 'node:fs'
import { join } from 'node:path'

/**
 * Starts telling of the changes under `root`: `changed` gets the path of what changed (a file, or a folder whose names
 * changed), or null when the system names none; `failed` gets the error that stopped the watch. Throws when it cannot
 * start (no such folder).
 */
export type Watch = (root: string, changed: (path: string | null) => void, failed: (error: Error) => void) => { close(): void }

/** fs.watch of the whole tree; it keeps no event loop running on its own. */
export const watchRecursive: Watch = (root, changed, failed) => {
  const watcher = watch(root, { recursive: true, persistent: false }, (_event, name) => changed(name === null ? null : join(root, name.toString())))
  watcher.on('error', failed)
  return { close: () => watcher.close() }
}
