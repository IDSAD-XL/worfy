// The names of Claude Code's transcript folders and the path test of a Project's root, with no import but node:path:
// the transcript index of the Limits ledger runs in a worker thread (src/main/usage/transcript-index/) and loads this
// without the registry's watcher (chokidar) and process helpers. The registry (registry.ts) re-exports both.
import { posix, win32 } from 'node:path'

const MAX_DIR_NAME = 200

/** Claude Code's 32-bit string hash (`h = h * 31 + charCode`), as in the Agent SDK. */
function hash32(text: string): number {
  let h = 0
  for (let index = 0; index < text.length; index += 1) h = ((h << 5) - h + text.charCodeAt(index)) | 0
  return h
}

/**
 * The folder under projects/ where Claude Code keeps the transcripts of Sessions started in `cwd`, and the memory of
 * a repository rooted there. The path is taken in NFC first: Claude Code 2.1.332 keeps every path it names a folder
 * by in NFC (the start cwd is realpath, then NFC), so a decomposed letter (NFD, as macOS file names may be) is one
 * dash, as a composed one.
 */
export function projectDirName(cwd: string): string {
  const path = cwd.normalize('NFC')
  const name = path.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length <= MAX_DIR_NAME) return name
  return `${name.slice(0, MAX_DIR_NAME)}-${Math.abs(hash32(path)).toString(36)}`
}

/**
 * Is `path` the folder `root` or inside it? Both are resolved by the rules of `platform`. On Windows
 * the separator is `\` and the comparison ignores case, as the file system does by default
 * (worfy-windows ticket 08): a Session started in a subfolder of a Project belongs to it.
 */
export function isInsidePath(path: string, root: string, platform: NodeJS.Platform = process.platform): boolean {
  const paths = platform === 'win32' ? win32 : posix
  const fold = (text: string): string => (platform === 'win32' ? text.toLowerCase() : text)
  const inner = fold(paths.resolve(path))
  const outer = fold(paths.resolve(root))
  return inner === outer || inner.startsWith(outer.endsWith(paths.sep) ? outer : `${outer}${paths.sep}`)
}
