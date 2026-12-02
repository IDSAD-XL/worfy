// Saving an entry of Claude memory, and what may be written or deleted at all (src/main/claude-home/memory-write.ts;
// worfy-memory ticket 05, spec Seam 2): a save with a stale time or size is refused and the file is byte for byte as it
// was; only a regular `*.md` file directly in the folder is ever written or deleted (deleting itself:
// claude-memory-delete.test.ts). A change in the middle is made through wrapped fs calls: when the temporary file is
// closed, or right after the entry is read. Every case runs on a fixture folder: the real ~/.claude is never touched.
import { readdirSync, readFileSync } from 'node:fs'
import { chmod, link, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const race = vi.hoisted(() => ({
  /** Runs once, after the temporary file is written and before the last check. */
  beforeCommit: null as null | (() => Promise<void>),
  /** Runs once, right after the entry is read. */
  afterRead: null as null | (() => Promise<void>),
  /** The last steps of the module, in order: a check of a file, the rename, and a turn after a check. */
  steps: [] as string[],
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  const open = (async (path: unknown, ...rest: unknown[]) => {
    const handle = await (fs.open as (...args: unknown[]) => Promise<Awaited<ReturnType<typeof fs.open>>>)(path, ...rest)
    if (String(path).endsWith('.tmp')) {
      const close = handle.close.bind(handle)
      handle.close = async () => {
        await close()
        const hook = race.beforeCommit
        race.beforeCommit = null
        await hook?.()
      }
    }
    return handle
  }) as typeof fs.open
  const readFile = (async (path: unknown, ...rest: unknown[]) => {
    const read = await (fs.readFile as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
    const hook = race.afterRead
    race.afterRead = null
    await hook?.()
    return read
  }) as typeof fs.readFile
  return { ...fs, default: { ...fs, open, readFile }, open, readFile }
})

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  const lstatSync = ((...args: unknown[]) => {
    race.steps.push('check')
    queueMicrotask(() => race.steps.push('turn'))
    return (fs.lstatSync as (...args: unknown[]) => unknown)(...args)
  }) as typeof fs.lstatSync
  const renameSync = ((from: string, to: string) => {
    race.steps.push('rename')
    fs.renameSync(from, to)
  }) as typeof fs.renameSync
  return { ...fs, default: { ...fs, lstatSync, renameSync }, lstatSync, renameSync }
})

const { MEMORY_READ_CAP, readClaudeMemory } = await import('../../src/main/claude-home/memory')
const { deleteMemoryFile, previewDelete, saveMemoryFile } = await import('../../src/main/claude-home/memory-write')
const { projectDirName } = await import('../../src/main/claude-home/registry')

let fixture: string
let dir: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-write-')))
  dir = join(fixture, 'memory')
  await mkdir(dir)
})

afterEach(async () => {
  race.beforeCommit = null
  race.afterRead = null
  race.steps.length = 0
  await rm(fixture, { recursive: true, force: true })
})

const A = '---\nname: a\ntype: user\n---\nBody of a.\n'

async function put(files: Record<string, string | Buffer>): Promise<void> {
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
}

async function stamp(file: string, folder = dir): Promise<{ mtimeMs: number; size: number }> {
  const { mtimeMs, size } = await stat(join(folder, file))
  return { mtimeMs, size }
}

const bytes = (file: string): Promise<Buffer> => readFile(join(dir, file))
const text = (file: string): Promise<string> => readFile(join(dir, file), 'utf8')
const names = async (): Promise<string[]> => (await readdir(dir)).sort()

describe('saving an entry', () => {
  it('replaces the text when the file is as it was read, with the stamp the reader gives', async () => {
    const root = join(fixture, 'repo')
    const home = join(fixture, 'home')
    await mkdir(join(root, '.git'), { recursive: true })
    dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    await put({ 'a.md': A, 'b.md': 'B\n', 'MEMORY.md': '- [a](a.md)\n' })
    const [read] = await readClaudeMemory([root], { env: {}, home })
    const entry = read!.entries.find((each) => each.file === 'a.md')!
    expect(entry.size).toBe(Buffer.byteLength(A))
    expect(await saveMemoryFile(dir, 'a.md', { mtimeMs: entry.mtimeMs, size: entry.size }, 'New тело.\n')).toEqual({ outcome: 'saved' })
    expect(await text('a.md')).toBe('New тело.\n')
    expect(await text('b.md')).toBe('B\n')
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n')
    expect(await names()).toEqual(['MEMORY.md', 'a.md', 'b.md'])
  })

  it('refuses a stale modification time as «changed», and the file is not touched', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    await utimes(join(dir, 'a.md'), new Date(), new Date(old.mtimeMs + 5_000))
    const before = await stat(join(dir, 'a.md'))
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await bytes('a.md')).toEqual(Buffer.from(A))
    expect((await stat(join(dir, 'a.md'))).mtimeMs).toBe(before.mtimeMs)
    expect(await names()).toEqual(['a.md'])
  })

  it('refuses another size under the same modification time', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    expect(await saveMemoryFile(dir, 'a.md', { ...old, size: old.size + 1 }, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe(A)
  })

  it('checks again right before the write: a change made while the new text was written is kept', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    race.beforeCommit = () => writeFile(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe('Claude Code wrote this meanwhile.\n')
    expect(await names()).toEqual(['a.md'])
  })

  it('takes the state of the file before it reads it: a change right after the read is kept', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    race.afterRead = () => writeFile(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe('Claude Code wrote this meanwhile.\n')
  })

  it('renames in the same synchronous run as the last check: no turn between them', async () => {
    await put({ 'a.md': A })
    expect(await saveMemoryFile(dir, 'a.md', await stamp('a.md'), 'Mine.\n')).toEqual({ outcome: 'saved' })
    expect(race.steps[race.steps.indexOf('rename') - 1]).toBe('check')
  })

  it.each([
    ['in place', false],
    ['as another file', true],
  ])('notices a file rewritten meanwhile %s, under the same modification time and size', async (_case, another) => {
    await put({ 'a.md': A })
    // A whole second, so that utimes gives back exactly this time.
    const time = new Date('2026-11-30T10:00:00.000Z')
    await utimes(join(dir, 'a.md'), time, time)
    const old = await stamp('a.md')
    const { ctimeMs } = await stat(join(dir, 'a.md'))
    race.beforeCommit = async () => {
      // Until the change time differs: a file system may keep it in steps of some milliseconds.
      do {
        if (another) await rm(join(dir, 'a.md'))
        await writeFile(join(dir, 'a.md'), A.replace('Body', 'Text'))
        await utimes(join(dir, 'a.md'), time, time)
      } while ((await stat(join(dir, 'a.md'))).ctimeMs === ctimeMs)
    }
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await stamp('a.md')).toEqual(old)
    expect(await text('a.md')).toBe(A.replace('Body', 'Text'))
  })

  it.skipIf(process.platform === 'win32')('checks the folder again right before the write: one swapped for a link elsewhere is refused', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    const elsewhere = join(fixture, 'elsewhere')
    race.beforeCommit = async () => {
      await rename(dir, elsewhere)
      await symlink(elsewhere, dir)
    }
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await readFile(join(elsewhere, 'a.md'), 'utf8')).toBe(A)
    expect(await names()).toEqual(['a.md'])
  })

  it('answers «changed» for a file gone and for a folder gone, and makes neither', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    await rm(join(dir, 'a.md'))
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await names()).toEqual([])
    await rm(dir, { recursive: true })
    expect(await saveMemoryFile(dir, 'a.md', old, 'Mine.\n')).toEqual({ outcome: 'changed' })
    await expect(stat(dir)).rejects.toThrow(/ENOENT/)
  })

  it('keeps CRLF line endings and a byte order mark, which a text field does not carry', async () => {
    await put({ 'a.md': '﻿one\r\ntwo\r\n' })
    expect(await saveMemoryFile(dir, 'a.md', await stamp('a.md'), 'one\ntwo\nthree\n')).toEqual({ outcome: 'saved' })
    expect(await text('a.md')).toBe('﻿one\r\ntwo\r\nthree\r\n')
  })

  it.each([
    ['one character of a line', 'one\r\ntwo\nthree\r\n', 'one\ntwO\nthree\n', 'one\r\ntwO\nthree\r\n'],
    ['the first line', 'one\ntwo\r\nthree', 'One\ntwo\nthree', 'One\ntwo\r\nthree'],
    ['a line taken out', 'one\r\ntwo\nthree\r\nfour\n', 'one\nthree\nfour\n', 'one\r\nthree\r\nfour\n'],
    ['a line put in: the end of the line before it', 'one\ntwo\r\nthree\n', 'one\ntwo\nnew\nthree\n', 'one\ntwo\r\nnew\r\nthree\n'],
    ['lines at the end of a file without a newline', 'one\r\ntwo', 'one\ntwo\nthree\n', 'one\r\ntwo\r\nthree\r\n'],
    ['a file of CR only', 'one\rtwo\r', 'one\nTwo\n', 'one\rTwo\r'],
    ['a file of one line', 'one', 'one\ntwo', 'one\ntwo'],
    ['everything', 'one\r\ntwo\n', 'x\ny\nz', 'x\r\ny\nz'],
    ['nothing but the text field’s own ends', 'one\r\ntwo\nthree\r', 'one\ntwo\nthree\n', 'one\r\ntwo\nthree\r'],
  ])('keeps mixed line endings where the text did not change: %s', async (_case, before, sent, after) => {
    await put({ 'a.md': before })
    expect(await saveMemoryFile(dir, 'a.md', await stamp('a.md'), sent)).toEqual({ outcome: 'saved' })
    expect(await text('a.md')).toBe(after)
  })

  it('refuses a new text over 256 KB, in bytes, with its own reason', async () => {
    await put({ 'a.md': A })
    const old = await stamp('a.md')
    await expect(saveMemoryFile(dir, 'a.md', old, '\u0436'.repeat(MEMORY_READ_CAP / 2 + 1))).rejects.toThrow(/the new text of a\.md is over 256 KB \(257 KB\)/)
    expect(await text('a.md')).toBe(A)
    expect(await names()).toEqual(['a.md'])
    expect(await saveMemoryFile(dir, 'a.md', old, 'x'.repeat(MEMORY_READ_CAP))).toEqual({ outcome: 'saved' })
  })

  it('refuses a file past 256 KB, of which the section shows the beginning only, and one that is not UTF-8', async () => {
    const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])
    await put({ 'big.md': 'x'.repeat(MEMORY_READ_CAP + 1), 'latin.md': latin })
    await expect(saveMemoryFile(dir, 'big.md', await stamp('big.md'), 'x')).rejects.toThrow(/256 KB/)
    await expect(saveMemoryFile(dir, 'latin.md', await stamp('latin.md'), 'caf')).rejects.toThrow(/UTF-8/)
    expect((await bytes('big.md')).length).toBe(MEMORY_READ_CAP + 1)
    expect(await bytes('latin.md')).toEqual(latin)
  })

  it.skipIf(process.platform === 'win32')('keeps the mode of the file', async () => {
    await put({ 'a.md': A })
    await chmod(join(dir, 'a.md'), 0o666)
    expect(await saveMemoryFile(dir, 'a.md', await stamp('a.md'), 'Mine.\n')).toEqual({ outcome: 'saved' })
    expect((await stat(join(dir, 'a.md'))).mode & 0o777).toBe(0o666)
  })

  it('refuses a read-only file', async () => {
    await put({ 'a.md': A })
    await chmod(join(dir, 'a.md'), 0o444)
    await expect(saveMemoryFile(dir, 'a.md', await stamp('a.md'), 'Mine.\n')).rejects.toThrow(/a\.md cannot be written/)
    await expect(previewDelete(dir, 'a.md', await stamp('a.md'))).rejects.toThrow(/a\.md cannot be written/)
    await chmod(join(dir, 'a.md'), 0o644)
    expect(await text('a.md')).toBe(A)
  })
})

describe('what may be written or deleted: only a regular *.md file directly in the folder', () => {
  const refused = async (file: string, expected = { mtimeMs: 1, size: 1 }): Promise<void> => {
    await expect(saveMemoryFile(dir, file, expected, 'Mine.\n'), `save ${file}`).rejects.toThrow(/not an entry of the memory folder/)
    await expect(previewDelete(dir, file, expected), `preview ${file}`).rejects.toThrow(/not an entry of the memory folder/)
    await expect(deleteMemoryFile(dir, file, expected, { lines: [], index: null }, trash), `delete ${file}`).rejects.toThrow(/not an entry of the memory folder/)
  }
  const trash = async (path: string): Promise<void> => {
    throw new Error(`the Trash was asked for ${path}`)
  }

  it('refuses a path, absolute or with a separator or `..`, and a name that is not *.md', async () => {
    await put({ 'a.md': A, 'notes.txt': 'keep' })
    await mkdir(join(dir, 'sub'))
    await writeFile(join(dir, 'sub', 'b.md'), A)
    await writeFile(join(fixture, 'outside.md'), A)
    const real = await stamp('outside.md', fixture)
    for (const file of ['../outside.md', '..\\outside.md', join(fixture, 'outside.md')]) await refused(file, real)
    for (const file of ['sub/b.md', 'sub\\b.md', './a.md', '..', '.', '', 'notes.txt', 'a.md\0.md', 'C:a.md', 'a.md:stream.md']) await refused(file)
    expect(await text('a.md')).toBe(A)
    expect(await readFile(join(fixture, 'outside.md'), 'utf8')).toBe(A)
    expect(await names()).toEqual(['a.md', 'notes.txt', 'sub'])
  })

  it('refuses a file of another repository’s memory folder', async () => {
    const other = join(fixture, 'other-memory')
    await mkdir(other)
    await writeFile(join(other, 'a.md'), A)
    await refused('../other-memory/a.md', await stamp('a.md', other))
    expect(await readFile(join(other, 'a.md'), 'utf8')).toBe(A)
  })

  it('refuses MEMORY.md in any letter case: the index is not an entry', async () => {
    await put({ 'MEMORY.md': '- [a](a.md)\n' })
    for (const file of ['MEMORY.md', 'memory.md', 'Memory.MD']) await refused(file, await stamp('MEMORY.md'))
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n')
  })

  it('refuses a folder named like an entry', async () => {
    await mkdir(join(dir, 'folder.md'))
    await refused('folder.md', await stamp('folder.md'))
    expect(await names()).toEqual(['folder.md'])
  })

  it.skipIf(process.platform === 'win32')('refuses a symbolic link, out of the folder and inside it', async () => {
    await put({ 'a.md': A })
    await writeFile(join(fixture, 'outside.md'), A)
    await symlink(join(fixture, 'outside.md'), join(dir, 'out.md'))
    await symlink(join(dir, 'a.md'), join(dir, 'in.md'))
    await refused('out.md', await stamp('out.md'))
    await refused('in.md', await stamp('in.md'))
    expect(await readFile(join(fixture, 'outside.md'), 'utf8')).toBe(A)
    expect(await text('a.md')).toBe(A)
    expect(await names()).toEqual(['a.md', 'in.md', 'out.md'])
  })

  it('a hard link of an entry outside the folder keeps its text: the save replaces the name in the folder only', async () => {
    await put({ 'a.md': A })
    await link(join(dir, 'a.md'), join(fixture, 'twin.md'))
    expect(await saveMemoryFile(dir, 'a.md', await stamp('a.md'), 'Mine.\n')).toEqual({ outcome: 'saved' })
    expect(await readFile(join(fixture, 'twin.md'), 'utf8')).toBe(A)
  })

  it('a name of another letter case is never taken for the file', async () => {
    await put({ 'a.md': A })
    expect(await saveMemoryFile(dir, 'A.md', await stamp('a.md'), 'Mine.\n')).toEqual({ outcome: 'changed' })
    expect(await deleteMemoryFile(dir, 'A.md', await stamp('a.md'), { lines: [], index: null }, trash)).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe(A)
  })
})

describe('who writes Claude memory in worfy', () => {
  it('only the handlers of the Claude memory section import the writer', () => {
    const source = join(import.meta.dirname, '..', '..', 'src')
    const users = readdirSync(source, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && /(?:from|import\()\s*'[^']*\/memory-write'/.test(readFileSync(join(source, file), 'utf8')))
      .map((file) => file.replaceAll('\\', '/'))
    expect(users).toEqual(['main/ipc/claude-memory.ts'])
  })
})
