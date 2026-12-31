// The folders a test file makes in the temporary folder of the machine, and which of them it left there (worfy-polish
// ticket 620). In a few days 40 000 of them were left on one computer: by a test that never removed its folder, and more
// often by one that did, before a late write of the application made the folder again with one file in it.
//
// The folders are told by the calls that make them, not by a listing of the temporary folder before and after the file:
// the files of a run go side by side, and beside them runs of other checkouts, so a listing also shows theirs. A folder
// made by a process a test starts is not seen here.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export interface TempFolders {
  /** The folders made since the last call that are there now, each with the first files in it. */
  takeLeft(): string[]
  /** node:fs as it was. */
  stop(): void
}

/** At most this many files of a folder are named: enough to tell who wrote them. */
const FILES_NAMED = 3

/** Notes each folder this process makes right in the temporary folder with mkdtemp or mkdtempSync, whoever calls it. */
export function noteTempFolders(): TempFolders {
  // As they are now: a test may put its own in their place.
  const { existsSync, mkdtempSync, readdirSync } = fs
  const { mkdtemp } = fs.promises
  const temp = new Set([tmpdir(), fs.realpathSync(tmpdir()), fs.realpathSync.native(tmpdir())])
  const made: string[] = []
  const note = (folder: unknown): void => {
    if (typeof folder === 'string' && temp.has(dirname(folder))) made.push(folder)
  }
  fs.mkdtempSync = ((...args: Parameters<typeof mkdtempSync>) => {
    const folder = mkdtempSync(...args)
    note(folder)
    return folder
  }) as typeof mkdtempSync
  fs.promises.mkdtemp = (async (...args: Parameters<typeof mkdtemp>) => {
    const folder = await mkdtemp(...args)
    note(folder)
    return folder
  }) as typeof mkdtemp
  // The named imports of node:fs and node:fs/promises follow.
  syncBuiltinESMExports()
  const described = (folder: string): string => {
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory())
    const named = files.slice(0, FILES_NAMED).map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    if (files.length > named.length) named.push(`${files.length - named.length} more`)
    return `${folder} (${named.join(', ') || 'no files'})`
  }
  return {
    takeLeft: () => made.splice(0).filter((folder) => existsSync(folder)).map(described),
    stop: () => {
      fs.mkdtempSync = mkdtempSync
      fs.promises.mkdtemp = mkdtemp
      syncBuiltinESMExports()
    },
  }
}
