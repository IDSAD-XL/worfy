// Whether two paths name one folder of a scheduled run (worfy-polish ticket 342): the one comparison for what git lists and
// what worfy stores. git prints the real path of a worktree, and on macOS makes and prints its name with the accents
// composed (core.precomposeUnicode), while worfy keeps the path as the Project and its Profile spell it: `.claude` may be
// a link, and a letter with an accent two characters. Both sides are taken by their real path here, and nothing stored is
// changed by it.
import { realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'

/** Without case on macOS and Windows, and on macOS with the accents composed: only to tell a folder the same, never to take one. */
export function sameSpelling(a: string, b: string): boolean {
  const key = (path: string): string => (process.platform === 'linux' ? path : process.platform === 'darwin' ? path.normalize('NFC').toLowerCase() : path.toLowerCase())
  return key(a) === key(b)
}

/** Where `path` leads: the real path of the part of it that is there, with the rest as written. */
async function realOf(path: string): Promise<string> {
  const gone: string[] = []
  for (let at = resolve(path); ; at = dirname(at)) {
    const real = await realpath(at).catch(() => null)
    if (real !== null) return join(real, ...gone)
    if (dirname(at) === at) return resolve(path)
    gone.unshift(basename(at))
  }
}

/** Whether `a` and `b` lead to one folder, there or gone. */
export async function sameFolder(a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([realOf(a), realOf(b)])
  return sameSpelling(first, second)
}

/** Whether `path` lies below `folder` with no link on the way from it; the links that lead to `folder` are taken as given. */
export async function straightBelow(folder: string, path: string): Promise<boolean> {
  const [above, below] = await Promise.all([realOf(folder), realOf(path)])
  return sameSpelling(below, join(above, relative(resolve(folder), resolve(path))))
}
