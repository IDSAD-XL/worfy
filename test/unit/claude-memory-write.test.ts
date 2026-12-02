// Saving and deleting an entry of Claude memory (src/main/claude-home/memory-write.ts; worfy-memory ticket 05, spec
// Seam 2): a save with a stale time or size is refused and the file is byte for byte as it was; a delete removes the
// file and its own line of MEMORY.md, the line first; only a regular `*.md` file directly in the folder is ever
// written or deleted. A change between the check and the write is made through a wrapped `open`: the hook runs when the
// temporary file is closed. Every case runs on a fixture folder: the real ~/.claude is never read or written.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chmod, link, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const race = vi.hoisted(() => ({
  /** Runs once, after the temporary file is written and before the last check. */
  beforeCommit: null as null | (() => Promise<void>),
  /** Runs right after a rename of the module. */
  afterRename: null as null | (() => void),
  unlinkFails: false,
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
  return { ...fs, default: { ...fs, open }, open }
})

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  const unlinkSync = ((path: string) => {
    if (race.unlinkFails) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })
    fs.unlinkSync(path)
  }) as typeof fs.unlinkSync
  const renameSync = ((from: string, to: string) => {
    fs.renameSync(from, to)
    race.afterRename?.()
  }) as typeof fs.renameSync
  return { ...fs, default: { ...fs, unlinkSync, renameSync }, unlinkSync, renameSync }
})

const { MEMORY_READ_CAP, readClaudeMemory } = await import('../../src/main/claude-home/memory')
const { deleteMemoryFile, saveMemoryFile } = await import('../../src/main/claude-home/memory-write')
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
  race.afterRename = null
  race.unlinkFails = false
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
    await expect(deleteMemoryFile(dir, 'a.md', await stamp('a.md'))).rejects.toThrow(/a\.md cannot be written/)
    await chmod(join(dir, 'a.md'), 0o644)
    expect(await text('a.md')).toBe(A)
  })
})

describe('what may be written or deleted: only a regular *.md file directly in the folder', () => {
  const refused = async (file: string, expected = { mtimeMs: 1, size: 1 }): Promise<void> => {
    await expect(saveMemoryFile(dir, file, expected, 'Mine.\n'), `save ${file}`).rejects.toThrow(/not an entry of the memory folder/)
    await expect(deleteMemoryFile(dir, file, expected), `delete ${file}`).rejects.toThrow(/not an entry of the memory folder/)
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
    expect(await deleteMemoryFile(dir, 'A.md', await stamp('a.md'))).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe(A)
  })
})

describe('deleting an entry', () => {
  const remove = async (file: string) => deleteMemoryFile(dir, file, await stamp(file))

  it('removes the file and its line of MEMORY.md, and no other file or line', async () => {
    await put({ 'a.md': A, 'ba.md': A, 'MEMORY.md': '# Memory\n\n- [ba](ba.md) — hook of ba\n- [a](a.md) — hook of a\n- [c](c.md) — c\n' })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await text('MEMORY.md')).toBe('# Memory\n\n- [ba](ba.md) — hook of ba\n- [c](c.md) — c\n')
    expect(await names()).toEqual(['MEMORY.md', 'ba.md'])
  })

  it.each([
    ['a longer name that ends the same', '- [x](ba.md)\n'],
    ['a longer name that starts the same', '- [x](a.md.md)\n'],
    ['a file of a folder', '- [x](sub/a.md)\n'],
    ['a web address', '- [x](https://example.com/a.md)\n'],
    ['another file, with the name in the text', '- [a.md](b.md) a.md\n'],
    ['another letter case', '- [x](A.md)\n'],
  ])('keeps a line whose link is %s, and does not write the index', async (_case, line) => {
    await put({ 'a.md': A, 'MEMORY.md': line })
    const before = await stamp('MEMORY.md')
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await text('MEMORY.md')).toBe(line)
    expect(await stamp('MEMORY.md')).toEqual(before)
    expect(await names()).toEqual(['MEMORY.md'])
  })

  it.each([
    ['./', '- [a](./a.md)\n', 'a.md'],
    ['an anchor', '- [a](a.md#why)\n', 'a.md'],
    ['angle brackets', '- [a](<a.md>)\n', 'a.md'],
    ['an escaped Cyrillic name', '- [а](%D0%B0.md)\n', 'а.md'],
  ])('removes a line whose link is written with %s', async (_case, line, file) => {
    await put({ [file]: A, 'MEMORY.md': `${line}- [b](b.md)\n` })
    expect(await remove(file)).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
  })

  it.each([
    ['CRLF', '- [b](b.md)\r\n- [a](a.md)\r\n- [c](c.md)\r\n', '- [b](b.md)\r\n- [c](c.md)\r\n'],
    ['CRLF and LF mixed', '\r\n- [b](b.md)\n- [a](a.md)\r\n\n- [c](c.md)', '\r\n- [b](b.md)\n\n- [c](c.md)'],
    ['no newline at the end, the line last', '- [b](b.md)\n- [a](a.md)', '- [b](b.md)\n'],
    ['no newline at the end, another line last', '- [a](a.md)\n- [b](b.md)', '- [b](b.md)'],
    ['duplicate lines', '- [a](a.md)\n- [b](b.md)\n- [a](a.md)\n- [again](a.md) other text\n', '- [b](b.md)\n'],
    ['one line alone', '- [a](a.md)\n', ''],
  ])('an index with %s', async (_case, before, after) => {
    await put({ 'a.md': A, 'b.md': A, 'c.md': A, 'MEMORY.md': before })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await text('MEMORY.md')).toBe(after)
  })

  it('keeps every other byte of the index, a byte that is no UTF-8 too', async () => {
    const rest = Buffer.concat([Buffer.from('﻿- [b](b.md) '), Buffer.from([0xff, 0xfe]), Buffer.from('\n')])
    await put({ 'a.md': A, 'MEMORY.md': Buffer.concat([rest, Buffer.from('- [a](a.md)\n')]) })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await bytes('MEMORY.md')).toEqual(rest)
  })

  it('an index past 256 KB keeps its tail', async () => {
    const tail = `${'- filler\n'.repeat(40_000)}- [b](b.md)\n`
    await put({ 'a.md': A, 'MEMORY.md': `${tail}- [a](a.md)\n${tail}` })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect((await text('MEMORY.md')) === tail + tail).toBe(true)
  })

  it('keeps the line of another entry that only mentions the file, and counts it', async () => {
    await put({ 'a.md': A, 'b.md': A, 'MEMORY.md': '- [b](b.md) — see also [a](a.md)\n- [a](a.md)\n' })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 1 })
    expect(await text('MEMORY.md')).toBe('- [b](b.md) — see also [a](a.md)\n')
  })

  it('keeps a line that is also the only line of another entry of the folder; a link to no entry does not hold it', async () => {
    await put({ 'a.md': A, 'b.md': A, 'MEMORY.md': '- [a](a.md), [b](b.md)\n- [a](a.md) and [gone](gone.md)\n' })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 1 })
    expect(await text('MEMORY.md')).toBe('- [a](a.md), [b](b.md)\n')
  })

  it('removes a line that mentions another entry which has a line of its own', async () => {
    await put({ 'a.md': A, 'b.md': A, 'MEMORY.md': '- [a](a.md), see [b](b.md)\n- [b](b.md)\n' })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
  })

  it('a folder without an index: the file is deleted, and no index is made', async () => {
    await put({ 'a.md': A })
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    expect(await names()).toEqual([])
  })

  it('refuses a stale time or size as «changed»: neither the file nor the index is touched', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    const old = await stamp('a.md')
    const index = await stamp('MEMORY.md')
    expect(await deleteMemoryFile(dir, 'a.md', { ...old, mtimeMs: old.mtimeMs - 1 })).toEqual({ outcome: 'changed' })
    expect(await deleteMemoryFile(dir, 'a.md', { ...old, size: old.size - 1 })).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe(A)
    expect(await stamp('MEMORY.md')).toEqual(index)
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
  })

  it('the entry changed while the new index was written: neither is touched', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    race.beforeCommit = () => writeFile(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    expect(await remove('a.md')).toEqual({ outcome: 'changed' })
    expect(await text('a.md')).toBe('Claude Code wrote this meanwhile.\n')
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n')
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
  })

  it('the index changed meanwhile: the index keeps that change, and the file stays', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    race.beforeCommit = () => writeFile(join(dir, 'MEMORY.md'), '- [a](a.md)\n- [new](new.md)\n')
    expect(await remove('a.md')).toEqual({ outcome: 'index-changed' })
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n- [new](new.md)\n')
    expect(await text('a.md')).toBe(A)
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
  })

  it('an index that cannot be written stops the delete: the file stays', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    await chmod(join(dir, 'MEMORY.md'), 0o444)
    await expect(remove('a.md')).rejects.toThrow(/MEMORY\.md cannot be written/)
    await chmod(join(dir, 'MEMORY.md'), 0o644)
    expect(await text('a.md')).toBe(A)
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n')
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
  })

  it('a read-only index without the line of the file does not stop the delete', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [b](b.md)\n' })
    await chmod(join(dir, 'MEMORY.md'), 0o444)
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
    await chmod(join(dir, 'MEMORY.md'), 0o644)
  })

  it.skipIf(process.platform === 'win32')('an index that is a link is never written, and the file stays', async () => {
    await put({ 'a.md': A })
    await writeFile(join(fixture, 'index.md'), '- [a](a.md)\n')
    await symlink(join(fixture, 'index.md'), join(dir, 'MEMORY.md'))
    await expect(remove('a.md')).rejects.toThrow(/MEMORY\.md is not a regular file/)
    expect(await text('a.md')).toBe(A)
    expect(await readFile(join(fixture, 'index.md'), 'utf8')).toBe('- [a](a.md)\n')
  })

  it('a file that cannot be deleted after its line went is told as kept, with the reason; a second delete finishes it', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n- [b](b.md)\n' })
    race.unlinkFails = true
    expect(await remove('a.md')).toEqual({ outcome: 'kept', reason: expect.stringContaining('EBUSY') })
    expect(await text('a.md')).toBe(A)
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
    race.unlinkFails = false
    expect(await remove('a.md')).toEqual({ outcome: 'deleted', mentions: 0 })
  })

  it('a file changed right after its line went is kept, with the reason', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    race.afterRename = () => writeFileSync(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    expect(await remove('a.md')).toEqual({ outcome: 'kept', reason: expect.stringContaining('changed') })
    expect(await text('a.md')).toBe('Claude Code wrote this meanwhile.\n')
  })

  it('a file that cannot be deleted and had no line: the delete fails, nothing changed', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [b](b.md)\n' })
    race.unlinkFails = true
    await expect(remove('a.md')).rejects.toThrow(/EBUSY/)
    expect(await text('a.md')).toBe(A)
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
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
