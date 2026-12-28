// The drives of a Windows Machine in "Add project" on it from another one (worfy-polish ticket 525): Up at the root of a
// drive leads to the list of drives, and from there into every one. The disk is a table, the path rules are win32's: no
// real path is read, on any system.
import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { browseFolder, DRIVES, type BrowseFs } from '../../src/main/projects/browse'
import { browseAnswerSchema } from '../../src/shared/ipc/projects'

/** A Windows computer with the home folder on C: and the repositories on D:. */
const DISK: Record<string, string[]> = {
  'C:\\': ['Users', 'Windows'],
  'C:\\Users': ['friend'],
  'C:\\Users\\friend': [],
  'C:\\Windows': [],
  'D:\\': ['work'],
  'D:\\work': ['shop'],
  'D:\\work\\shop': [],
}
/** `silent`: a drive that never answers, as a network drive that is away. */
const fsOf = (silent?: string): BrowseFs => ({
  list: async (folder) => {
    const names = DISK[folder]
    if (names === undefined) throw Object.assign(new Error('no such folder'), { code: 'ENOENT' })
    return names.map((name) => ({ name, kind: 'folder' as const }))
  },
  isFolder: (path) => (path === silent ? new Promise<boolean>(() => undefined) : Promise.resolve(DISK[path] !== undefined)),
  there: async (path) => path === 'D:\\work\\shop\\.git',
})
const windows = (path: string | null, silent?: string) => browseFolder(path, { path: win32, fs: fsOf(silent), home: () => 'C:\\Users\\friend', driveWaitMs: 20 })

describe('the drives of a Windows Machine', () => {
  it('Up, Home and the rows lead to a repository on another drive', async () => {
    const seen = new Set<string>()
    const next: (string | null)[] = [null]
    while (next.length > 0) {
      const answer = await windows(next.pop() ?? null)
      if (seen.has(answer.path)) continue
      seen.add(answer.path)
      if (answer.parent !== null) next.push(answer.parent)
      if (answer.ok) next.push(...answer.folders.map((folder) => folder.path))
    }
    expect([...seen]).toContain('D:\\work\\shop')
  })

  it('are listed by letter under one name, with nothing above them, and the answer passes the channel', async () => {
    expect((await windows('C:\\')).parent).toBe(DRIVES)
    const drives = await windows(DRIVES)
    expect(drives).toEqual({
      ok: true,
      path: DRIVES,
      parent: null,
      folders: [
        { name: 'C:', path: 'C:\\', hidden: false, gitRepo: false },
        { name: 'D:', path: 'D:\\', hidden: false, gitRepo: false },
      ],
      truncated: false,
      drives: true,
    })
    expect(browseAnswerSchema.parse(drives)).toEqual(drives)
  })

  it('a drive that cannot be read leads back to them', async () => {
    expect(await windows('E:\\')).toEqual({ ok: false, path: 'E:\\', parent: DRIVES, reason: 'E:\\ does not exist' })
  })

  it('a drive that does not answer is left out and does not hold the others', async () => {
    const drives = await windows(DRIVES, 'D:\\')
    expect(drives.ok && drives.folders.map((drive) => drive.name)).toEqual(['C:'])
  })

  it('there are none on another system: nothing is above /, and their name is no path', async () => {
    expect((await browseFolder('/', { path: posix, fs: { ...fsOf(), list: async () => [] } })).parent).toBeNull()
    await expect(browseFolder(DRIVES, { path: posix, fs: fsOf() })).rejects.toThrow('not an absolute path')
  })
})
