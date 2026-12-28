// The masked copies of attached files, `<data root>/attachments/masked/<uuid>/<name>` (SessionMasker.maskedFile), and when they
// go (worfy-polish ticket 571). A copy is of the Sessions whose agent got its path: an agent may read the file again as long as
// its conversation can go on. So their tables of the Masking store note it (PlaceholderTableSnapshot.copies), a fork's too, and
// it goes with the last of these tables, at a start of worfy.
//
// A copy no table notes may still be needed: worfy noted none before this ticket, and a store file set aside as damaged loses the
// notes. Such a copy goes once it is UNNOTED_MS old, the time Claude Code keeps a transcript by default. One a message
// that waits for a Session names stays in any case.
//
// Only what worfy made is deleted: a folder named by a uuid, no link, right in the folder of the copies, which lies in the data folder
// itself and is no link to another place, with one file in it. Anything else there is a person's, and the whole folder stays.
import { readdirSync, readFileSync } from 'node:fs'
import { lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { LIVE_SESSIONS_FILE } from '../../shared/agent/live-sessions'

/** How long a copy that no table notes is kept. */
export const UNNOTED_MS = 30 * 24 * 60 * 60_000

/** The folder of the copies in worfy's data folder `root`. */
export const maskedCopiesDir = (root: string): string => join(root, 'attachments', 'masked')

const COPY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** What Finder writes into a folder it shows. */
const OF_FINDER = '.DS_Store'

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? ''

/**
 * The live-sessions.json of every folder of `root`, as text: the messages that wait for a Session since the last run of worfy,
 * those of a Project off the list too. Throws when one cannot be read. Read at once: their records leave the files as the start goes on.
 */
export function waitingMessages(root: string): string {
  return readdirSync(root)
    .map((name) => {
      try {
        return readFileSync(join(root, name, LIVE_SESSIONS_FILE), 'utf8')
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes(codeOf(error))) return ''
        throw error
      }
    })
    .join('\n')
}

/** Deletes the copy in `folder` when it is one worfy made and nothing else lies there; one older than `olderThan` only. */
async function dropCopy(folder: string, olderThan: number): Promise<void> {
  const { mtimeMs, isDirectory } = await lstat(folder).then((info) => ({ mtimeMs: info.mtimeMs, isDirectory: info.isDirectory() }))
  if (!isDirectory || mtimeMs > olderThan) return
  try {
    // First, so that a junction by the GUID of a volume, which lstat takes for a folder, is never listed (src/main/storage/remove.ts).
    await rmdir(folder)
    return
  } catch (error) {
    if (!['ENOTEMPTY', 'EEXIST'].includes(codeOf(error))) throw error
  }
  const names = await readdir(folder)
  if (names.filter((name) => name !== OF_FINDER).length > 1) return
  const files = names.map((name) => join(folder, name))
  for (const file of files) if (!(await lstat(file)).isFile()) return
  for (const file of files) await unlink(file)
  await rmdir(folder)
}

/**
 * Deletes the copies in the data folder `root` that no Session has any more: `before` and `now` are those the tables noted before the
 * prune of the store and after it, `waiting` the messages that wait (waitingMessages). One that cannot be deleted is tried
 * again at a later start, as one that no table notes.
 */
export async function dropMaskedCopies(root: string, { before, now, waiting }: { before: ReadonlySet<string>; now: ReadonlySet<string>; waiting: string }): Promise<void> {
  const dir = maskedCopiesDir(root)
  let names: string[]
  try {
    if ((await realpath(dir)) !== maskedCopiesDir(await realpath(root))) return
    names = await readdir(dir)
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return
    throw error
  }
  for (const name of names) {
    if (!COPY.test(name) || now.has(name) || waiting.includes(name)) continue
    try {
      await dropCopy(join(dir, name), before.has(name) ? Infinity : Date.now() - UNNOTED_MS)
    } catch (error) {
      console.warn('[masking] could not delete the masked copy of an attached file; the next start tries again', error)
    }
  }
}
