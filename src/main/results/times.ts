// The times of the Results that come from the main branch's history (ADR-0120, point 3; worfy-results ticket 03): the
// commit that added each Evidence file and story file under the Tickets root, and each version a prototype file of a
// Product Session topic had there, with the commit that made it so. Two `git log` runs, each a process of its own,
// never a read in the main thread: the list asks for them only when the main branch moved and a window wants the list
// (src/main/results/sources.ts keeps the answer by commit). Nothing here writes.
import { createHash } from 'node:crypto'
import { runGit, type MainRef, type RefGitRunner } from '../workflow/main-ref'

export interface CommitTimes {
  /** When each file under the Tickets root was last added to the main branch, ms, by its path below that root. */
  added: Map<string, number>
  /** Each blob a prototype file had on the main branch, with the time of the newest commit that made it so; by `<topic>/<file>`. */
  versions: Map<string, Map<string, number>>
}

/** The id git gives a file of `bytes`: the SHA-1 of `blob <size>\0` and the bytes. */
export function gitBlobId(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${String(bytes.length)}\0`).update(bytes).digest('hex')
}

/** `folder` as the start of a glob pathspec: its own glob characters are names, not patterns. */
const globOf = (folder: string): string => (folder === '' ? '' : `${folder.replace(/[*?[\]\\]/gu, '\\$&')}/`)

/** The answer of `git log --format=@%ct --name-only` as path → time of its newest commit, for the paths under `prefix`. */
export function parseAdded(out: string, prefix: string): Map<string, number> {
  const from = prefix === '' ? '' : `${prefix}/`
  const added = new Map<string, number>()
  let at: number | null = null
  for (const line of out.split(/\r?\n/u)) {
    if (line.startsWith('@')) at = Number(line.slice(1)) * 1000
    // The newest addition comes first: a file added, removed and added again keeps the last time.
    else if (line !== '' && line.startsWith(from) && at !== null && Number.isFinite(at) && !added.has(line.slice(from.length))) added.set(line.slice(from.length), at)
  }
  return added
}

const RAW = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*\t(.+)$/u
const NO_BLOB = /^0+$/u

/** The answer of `git log --format=@%ct --raw --no-abbrev` as `<topic>/<file>` → blob → time of the newest commit that made the file that blob. */
export function parseVersions(out: string, prefix: string): Map<string, Map<string, number>> {
  const from = prefix === '' ? '' : `${prefix}/`
  const versions = new Map<string, Map<string, number>>()
  let at: number | null = null
  for (const line of out.split(/\r?\n/u)) {
    if (line.startsWith('@')) {
      at = Number(line.slice(1)) * 1000
      continue
    }
    const raw = RAW.exec(line)
    if (raw === null || at === null || !Number.isFinite(at) || NO_BLOB.test(raw[1]!) || !raw[2]!.startsWith(from)) continue
    const file = raw[2]!.slice(from.length)
    const blobs = versions.get(file) ?? new Map<string, number>()
    if (!blobs.has(raw[1]!)) blobs.set(raw[1]!, at)
    versions.set(file, blobs)
  }
  return versions
}

/**
 * The times of the main branch commit `ref.sha`: the additions under its Tickets root, and the versions of the
 * prototypes in `productRel` (the Product Session folder relative to the top of the repository; null when it is not in
 * this repository). A `git log` that fails answers nothing for its part: the list then takes the time of the commit
 * read (fileTime) and the time on disk (prototypeTime).
 */
export async function readCommitTimes(ref: Pick<MainRef, 'top' | 'sha' | 'ticketsRel'>, productRel: string | null, git: RefGitRunner = runGit): Promise<CommitTimes> {
  const tickets = globOf(ref.ticketsRel)
  const addedRun = git(ref.top, [
    '-c',
    'core.quotePath=false',
    'log',
    '--diff-filter=A',
    '--no-renames',
    '--format=@%ct',
    '--name-only',
    ref.sha,
    '--',
    `:(glob)${tickets}*/evidence/**`,
    `:(glob)${tickets}*/stories/*.md`,
    `:(glob)${tickets}*/story.md`,
  ]).catch((error: unknown) => {
    console.warn('[results] the additions of the main branch could not be read', error)
    return ''
  })
  const product = productRel === null ? null : globOf(productRel)
  const versionsRun =
    product === null
      ? Promise.resolve('')
      : git(ref.top, ['-c', 'core.quotePath=false', 'log', '--no-renames', '--format=@%ct', '--raw', '--no-abbrev', ref.sha, '--', `:(glob)${product}*/*.html`, `:(glob)${product}*/*.htm`]).catch(
          (error: unknown) => {
            console.warn('[results] the versions of the prototypes could not be read', error)
            return ''
          },
        )
  const [added, versions] = await Promise.all([addedRun, versionsRun])
  return { added: parseAdded(added, ref.ticketsRel), versions: productRel === null ? new Map() : parseVersions(versions, productRel) }
}
