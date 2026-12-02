// Deleting an entry of Claude memory (previewDelete and deleteMemoryFile of src/main/claude-home/memory-write.ts;
// worfy-memory ticket 05, spec Seam 2): its own lines leave MEMORY.md first, then the file goes to the Trash; what is not
// surely the entry's own line stays and is counted. Nothing is touched when the entry, the index or what the user
// confirmed is not what it was. A change in the middle is made through wrapped fs calls. The Trash is a stand-in that
// moves the file to another folder; every case runs on a fixture folder, the real ~/.claude is never read or written.
import { writeFileSync } from 'node:fs'
import { access, chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const race = vi.hoisted(() => ({
  /** Run once each: after the temporary file is written, after a file of this name is read, after the listing. */
  beforeCommit: null as null | (() => Promise<void>),
  afterRead: null as null | { file: string; run: () => Promise<void> },
  afterListing: null as null | (() => Promise<void>),
  /** Runs right after a rename of the module. */
  afterRename: null as null | (() => void),
  /** The last steps of the module, in order: a check of a file, the rename, the Trash, and a turn after a check. */
  steps: [] as string[],
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  const once = async (key: 'beforeCommit' | 'afterListing'): Promise<void> => {
    const hook = race[key]
    race[key] = null
    await hook?.()
  }
  const open = (async (path: unknown, ...rest: unknown[]) => {
    const handle = await (fs.open as (...args: unknown[]) => Promise<Awaited<ReturnType<typeof fs.open>>>)(path, ...rest)
    if (String(path).endsWith('.tmp')) {
      const close = handle.close.bind(handle)
      handle.close = async () => {
        await close()
        await once('beforeCommit')
      }
    }
    return handle
  }) as typeof fs.open
  const readFile = (async (path: unknown, ...rest: unknown[]) => {
    const read = await (fs.readFile as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
    const hook = race.afterRead
    if (hook !== null && String(path).endsWith(hook.file)) {
      race.afterRead = null
      await hook.run()
    }
    return read
  }) as typeof fs.readFile
  const readdir = (async (...args: unknown[]) => {
    const listing = await (fs.readdir as (...args: unknown[]) => Promise<unknown>)(...args)
    await once('afterListing')
    return listing
  }) as typeof fs.readdir
  return { ...fs, default: { ...fs, open, readFile, readdir }, open, readFile, readdir }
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
    race.afterRename?.()
  }) as typeof fs.renameSync
  return { ...fs, default: { ...fs, lstatSync, renameSync }, lstatSync, renameSync }
})

const { deleteMemoryFile, previewDelete } = await import('../../src/main/claude-home/memory-write')

const A = '---\nname: a\ntype: user\n---\nBody of a.\n'

let fixture: string
let dir: string
let bin: string
let trashed: string[]
let trashRefuses: boolean

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-delete-')))
  dir = join(fixture, 'memory')
  bin = join(fixture, 'trash')
  await mkdir(dir)
  await mkdir(bin)
  trashed = []
  trashRefuses = false
  race.steps.length = 0
})

afterEach(async () => {
  race.beforeCommit = null
  race.afterRead = null
  race.afterListing = null
  race.afterRename = null
  await rm(fixture, { recursive: true, force: true })
})

async function trash(path: string): Promise<void> {
  race.steps.push('trash')
  trashed.push(path)
  if (trashRefuses) throw new Error('the Trash is not available')
  await rename(path, join(bin, basename(path)))
}

async function put(files: Record<string, string | Buffer>): Promise<void> {
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
}

async function stamp(file: string): Promise<{ mtimeMs: number; size: number }> {
  const { mtimeMs, size } = await stat(join(dir, file))
  return { mtimeMs, size }
}

const bytes = (file: string): Promise<Buffer> => readFile(join(dir, file))
const text = (file: string): Promise<string> => readFile(join(dir, file), 'utf8')
const names = async (): Promise<string[]> => (await readdir(dir)).sort()

/** What the preview says now; the case asks the delete with it. */
async function preview(file = 'a.md') {
  const expected = await stamp(file)
  const answer = await previewDelete(dir, file, expected)
  if (answer.outcome !== 'ready') throw new Error(`no preview: ${answer.outcome}`)
  return { expected, confirmed: { lines: answer.lines, index: answer.index }, answer }
}

async function remove(file = 'a.md') {
  const { expected, confirmed } = await preview(file)
  return deleteMemoryFile(dir, file, expected, confirmed, trash)
}

describe('deleting an entry', () => {
  it('takes its line out of MEMORY.md and moves the file to the Trash, and touches no other file or line', async () => {
    await put({ 'a.md': A, 'ba.md': A, 'MEMORY.md': '# Memory\n\n- [ba](ba.md) — hook of ba\n- [a](a.md) — hook of a\n- [c](c.md) — c\n' })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(await text('MEMORY.md')).toBe('# Memory\n\n- [ba](ba.md) — hook of ba\n- [c](c.md) — c\n')
    expect(await names()).toEqual(['MEMORY.md', 'ba.md'])
    expect(trashed).toEqual([join(dir, 'a.md')])
    expect(await readFile(join(bin, 'a.md'), 'utf8')).toBe(A)
  })

  it('previews the full path, the lines that go and the mentions that stay, and writes nothing', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md) — hook\r\n- [b](b.md), see [a](a.md)\r\n' })
    const before = await stamp('MEMORY.md')
    expect((await preview()).answer).toEqual({ outcome: 'ready', path: join(dir, 'a.md'), lines: ['- [a](a.md) — hook'], mentions: 1, index: before })
    expect(await stamp('MEMORY.md')).toEqual(before)
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
    expect(trashed).toEqual([])
  })

  it('a memory folder that is a link: the Trash gets the path the check was made on, in the folder it leads to', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    const link = join(fixture, 'link')
    await symlink(dir, link, 'junction')
    const expected = await stamp('a.md')
    const answer = await previewDelete(link, 'a.md', expected)
    if (answer.outcome !== 'ready') throw new Error(answer.outcome)
    expect(answer.path).toBe(join(dir, 'a.md'))
    expect(await deleteMemoryFile(link, 'a.md', expected, answer, trash)).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(trashed).toEqual([join(dir, 'a.md')])
    expect(await names()).toEqual(['MEMORY.md'])
  })

  it('a folder without an index: the file goes, and no index is made', async () => {
    await put({ 'a.md': A })
    expect((await preview()).answer).toMatchObject({ lines: [], mentions: 0, index: null })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 0 })
    expect(await names()).toEqual([])
  })
})

describe('the entry’s own line of MEMORY.md', () => {
  it.each([
    ['a dash', '- [a](a.md)'],
    ['an asterisk', '* [a](a.md) hook'],
    ['a number', '1. [a](a.md) — hook'],
    ['two spaces before', '  - [a](a.md)'],
    ['./', '- [a](./a.md)'],
    ['an anchor', '- [a](a.md#why)'],
    ['angle brackets', '- [a](<a.md>)'],
    ['a title', '- [a](a.md "the title") hook'],
    ['another name in the text', '- [Not its name](a.md) — HANDOFF.md, <wt>/.scratch, 10:30'],
  ])('goes: a list item with %s', async (_case, line) => {
    await put({ 'a.md': A, 'b.md': A, 'MEMORY.md': `- [b](b.md)\n${line}\n- [c](c.md)\n` })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n- [c](c.md)\n')
  })

  it('goes: an escaped Cyrillic name', async () => {
    const file = 'а.md'
    await put({ [file]: A, 'MEMORY.md': '- [x](%D0%B0.md)\n- [b](b.md)\n' })
    expect(await remove(file)).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
  })

  it.each([
    ['prose that begins with the link', '[a](a.md) is the rule.'],
    ['prose that mentions it', 'The rule is in [a](a.md).'],
    ['a list item that does not begin with the link', '- see [a](a.md)'],
    ['a bold link', '- **[a](a.md)**'],
    ['a checkbox', '- [ ] [a](a.md)'],
    ['a second link to an entry', '- [a](a.md), [b](b.md)'],
    ['a second link to an entry that has its own line', '- [a](a.md), see [c](c.md)'],
    ['a second link to itself', '- [a](a.md), again [a](a.md#two)'],
    ['a link of another entry first', '- [c](c.md), see [a](a.md)'],
    ['a second link with a space in its target, which no rule reads', '- [a](a.md) and [b](<b c.md>)'],
    ['a reference link', '- [a](a.md) and [b][two]'],
    ['a shortcut reference', '- [a](a.md) and [b]'],
    ['a wiki link', '- [a](a.md) and [[b]]'],
    ['an autolink', '- [a](a.md) <https://example.com>'],
    ['an autolink of another kind', '- [a](a.md) <tel:123>'],
    ['a bare address', '- [a](a.md) https://example.com/x'],
    ['a www address', '- [a](a.md) www.example.com'],
    ['a mail address', '- [a](a.md) someone@example.com'],
    ['an HTML link', '- [a](a.md) <a href="b.md">b</a>'],
    ['an image', '- ![a](a.md)'],
    ['a wiki link to it', '- [[a]]'],
    ['a reference definition of it', '[a]: a.md'],
    ['its bare name', '- a.md — the rule'],
    ['a heading', '## [a](a.md)'],
    ['a table row', '| [a](a.md) |'],
    ['a code block by four spaces', '    - [a](a.md)'],
    ['code', '- `[a](a.md)`'],
    ['another letter case', '- [x](A.md)'],
    ['a lone CR in the text of the link', '- [a\r](a.md)'],
    ['a lone CR in the line', '- [a](a.md)\rplain'],
  ])('stays, and is counted as a mention: %s', async (_case, line) => {
    const index = `- [c](c.md)\n\n${line}\n\n# End\n`
    await put({ 'a.md': A, 'b.md': A, 'c.md': A, 'MEMORY.md': index })
    const before = await stamp('MEMORY.md')
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 1 })
    expect(await text('MEMORY.md')).toBe(index)
    expect(await stamp('MEMORY.md')).toEqual(before)
    expect(await names()).toEqual(['MEMORY.md', 'b.md', 'c.md'])
  })

  it.each([
    ['a longer name that ends the same', '- [x](ba.md)'],
    ['a longer name that starts the same', '- [x](a.md.md)'],
    ['a file of a folder', '- [x](sub/a.md)'],
    ['a web address', '- [x](https://example.com/a.md)'],
    ['a longer wiki name', '- [[ab]]'],
  ])('stays, and is no mention: %s', async (_case, line) => {
    await put({ 'a.md': A, 'MEMORY.md': `${line}\n` })
    const before = await stamp('MEMORY.md')
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 0 })
    expect(await stamp('MEMORY.md')).toEqual(before)
  })

  it('stays, and is counted as a mention: the absolute path of the file, and its name with escaped underscores', async () => {
    const index = `- [x](${dir}/my_rule.md)\n- see my\\_rule.md\n`
    await put({ 'my_rule.md': A, 'MEMORY.md': `${index}- [x](${dir}-other/my_rule.md)\n` })
    expect(await remove('my_rule.md')).toEqual({ outcome: 'deleted', removed: 0, mentions: 2 })
    expect((await text('MEMORY.md')).startsWith(index)).toBe(true)
  })

  it('stays inside a code fence, and goes after the fence is closed', async () => {
    const fence = '```\n- [a](a.md)\n~~~\n```\n'
    await put({ 'a.md': A, 'MEMORY.md': `${fence}- [a](a.md)\n` })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 1, mentions: 1 })
    expect(await text('MEMORY.md')).toBe(fence)
  })

  it.each([
    ['an indented line', '- [a](a.md)\n  more of a\n- [c](c.md)\n'],
    ['a line without an indent', '- [a](a.md)\nmore of a\n\n- [c](c.md)\n'],
    ['a paragraph after a blank line', '- [a](a.md)\n\n  more of a\n- [c](c.md)\n'],
    ['a nested item', '- [a](a.md)\n  - nested\n- [c](c.md)\n'],
    ['a nested item by a tab', '- [a](a.md)\n\t- nested\n- [c](c.md)\n'],
    ['a rule line, which would underline the text above', '- [a](a.md)\n---\n'],
  ])('stays when the item goes on with %s: nothing sticks to the item above', async (_case, index) => {
    await put({ 'a.md': A, 'MEMORY.md': `- [b](b.md)\n${index}` })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 1 })
    expect(await text('MEMORY.md')).toBe(`- [b](b.md)\n${index}`)
  })

  it.each([
    ['CRLF', '- [b](b.md)\r\n- [a](a.md)\r\n- [c](c.md)\r\n', '- [b](b.md)\r\n- [c](c.md)\r\n', 1],
    ['CRLF and LF mixed', '\r\n- [b](b.md)\n- [a](a.md)\r\n\n- [c](c.md)', '\r\n- [b](b.md)\n\n- [c](c.md)', 1],
    ['no newline at the end, the line last', '- [b](b.md)\n- [a](a.md)', '- [b](b.md)\n', 1],
    ['no newline at the end, another line last', '- [a](a.md)\n- [b](b.md)', '- [b](b.md)', 1],
    ['duplicate lines', '- [a](a.md)\n- [b](b.md)\n- [a](a.md)\n- [again](a.md) other text\n', '- [b](b.md)\n', 3],
    ['one line alone', '- [a](a.md)\n', '', 1],
    ['a heading next', '- [a](a.md)\n# Next\n', '# Next\n', 1],
    ['a nested line of another item before', '- [b](b.md)\n  - [a](a.md)\n  - more of b\n', '- [b](b.md)\n  - more of b\n', 1],
  ])('an index with %s', async (_case, before, after, removed) => {
    await put({ 'a.md': A, 'b.md': A, 'c.md': A, 'MEMORY.md': before })
    expect(await remove()).toEqual({ outcome: 'deleted', removed, mentions: 0 })
    expect(await text('MEMORY.md')).toBe(after)
  })

  it('an index of CR only is left alone', async () => {
    for (const index of ['- [a](a.md)\r- [b](b.md)\r', '- [a](a.md)\rplain text\r', '- [a](a.md)\r']) {
      await put({ 'a.md': A, 'MEMORY.md': index })
      expect(await remove(), JSON.stringify(index)).toMatchObject({ outcome: 'deleted', removed: 0 })
      expect(await text('MEMORY.md')).toBe(index)
    }
  })

  it('keeps every other byte of the index, a byte that is no UTF-8 too', async () => {
    const rest = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('- [b](b.md) '), Buffer.from([0xff, 0xfe]), Buffer.from('\n')])
    await put({ 'a.md': A, 'MEMORY.md': Buffer.concat([rest, Buffer.from('- [a](a.md)\n')]) })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(await bytes('MEMORY.md')).toEqual(rest)
  })

  it('an index past 256 KB keeps its tail', async () => {
    const tail = `${'- filler\n'.repeat(40_000)}- [b](b.md)\n`
    await put({ 'a.md': A, 'MEMORY.md': `${tail}- [a](a.md)\n${tail}` })
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect((await text('MEMORY.md')) === tail + tail).toBe(true)
  })
})

describe('a delete of what is not what the user confirmed', () => {
  const INDEX = '- [a](a.md)\n- [b](b.md)\n'

  /** The delete answers `changed`, and nothing was touched by it. */
  async function untouched(answer: unknown, files: Record<string, string>): Promise<void> {
    expect(answer).toEqual({ outcome: 'changed' })
    expect(trashed).toEqual([])
    expect(await names()).toEqual(Object.keys(files).sort())
    for (const [file, content] of Object.entries(files)) expect(await text(file), file).toBe(content)
  }

  it('a stale time or size of the entry', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    const { expected, confirmed } = await preview()
    await untouched(await deleteMemoryFile(dir, 'a.md', { ...expected, mtimeMs: expected.mtimeMs - 1 }, confirmed, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    await untouched(await deleteMemoryFile(dir, 'a.md', { ...expected, size: expected.size - 1 }, confirmed, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    expect(await previewDelete(dir, 'a.md', { ...expected, size: 1 })).toEqual({ outcome: 'changed' })
  })

  it('an index changed after the preview, by its time alone, by its size, gone, or made', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    const { expected, confirmed } = await preview()
    const index = confirmed.index!
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, { ...confirmed, index: { ...index, mtimeMs: index.mtimeMs + 1 } }, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, { ...confirmed, index: { ...index, size: index.size + 1 } }, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, { lines: confirmed.lines, index: null }, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    await rm(join(dir, 'MEMORY.md'))
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A })
  })

  it('other lines of the index than the confirmed ones, under the same time and size', async () => {
    const time = new Date('2026-11-30T10:00:00.000Z')
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md) — one\n' })
    await utimes(join(dir, 'MEMORY.md'), time, time)
    const { expected, confirmed } = await preview()
    await put({ 'MEMORY.md': '- [a](a.md) — two\n' })
    await utimes(join(dir, 'MEMORY.md'), time, time)
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A, 'MEMORY.md': '- [a](a.md) — two\n' })
  })

  it('the entry changed while the new index was written', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    const { expected, confirmed } = await preview()
    race.beforeCommit = () => writeFile(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': 'Claude Code wrote this meanwhile.\n', 'MEMORY.md': INDEX })
  })

  it('the index changed while the new one was written', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    const { expected, confirmed } = await preview()
    race.beforeCommit = () => writeFile(join(dir, 'MEMORY.md'), `${INDEX}- [new](new.md)\n`)
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A, 'MEMORY.md': `${INDEX}- [new](new.md)\n` })
  })

  it('the index changed right after it was read, under the same time and size: its state is that of before the read', async () => {
    const changed = INDEX.replaceAll('b', 'z')
    const time = new Date('2026-11-30T10:00:00.000Z')
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    await utimes(join(dir, 'MEMORY.md'), time, time)
    const { expected, confirmed } = await preview()
    const { ctimeMs } = await stat(join(dir, 'MEMORY.md'))
    race.afterRead = {
      file: 'MEMORY.md',
      run: async () => {
        // Until the change time differs: a file system may keep it in steps of some milliseconds.
        do {
          await writeFile(join(dir, 'MEMORY.md'), changed)
          await utimes(join(dir, 'MEMORY.md'), time, time)
        } while ((await stat(join(dir, 'MEMORY.md'))).ctimeMs === ctimeMs)
      },
    }
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A, 'MEMORY.md': changed })
  })

  it('the index gone between the listing and its check', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    const { expected, confirmed } = await preview()
    race.afterListing = () => rm(join(dir, 'MEMORY.md'))
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A })
    await put({ 'MEMORY.md': INDEX })
    race.afterListing = () => rm(join(dir, 'MEMORY.md'))
    expect(await previewDelete(dir, 'a.md', expected)).toEqual({ outcome: 'changed' })
  })

  it.skipIf(process.platform === 'win32')('the index replaced by a link after the listing', async () => {
    await put({ 'a.md': A, 'MEMORY.md': INDEX })
    await writeFile(join(fixture, 'index.md'), INDEX)
    const { expected, confirmed } = await preview()
    race.afterListing = async () => {
      await rm(join(dir, 'MEMORY.md'))
      await symlink(join(fixture, 'index.md'), join(dir, 'MEMORY.md'))
    }
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': A, 'MEMORY.md': INDEX })
    expect(await readFile(join(fixture, 'index.md'), 'utf8')).toBe(INDEX)
  })

  it('the entry changed while an index without its line was read', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [b](b.md)\n' })
    const { expected, confirmed } = await preview()
    race.afterRead = { file: 'MEMORY.md', run: () => writeFile(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n') }
    await untouched(await deleteMemoryFile(dir, 'a.md', expected, confirmed, trash), { 'a.md': 'Claude Code wrote this meanwhile.\n', 'MEMORY.md': '- [b](b.md)\n' })
  })
})

describe('a delete that cannot be done', () => {
  it('an index that cannot be written stops it: the file stays', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    const { expected, confirmed } = await preview()
    await chmod(join(dir, 'MEMORY.md'), 0o444)
    await expect(deleteMemoryFile(dir, 'a.md', expected, confirmed, trash)).rejects.toThrow(/MEMORY\.md cannot be written/)
    await expect(previewDelete(dir, 'a.md', expected)).rejects.toThrow(/MEMORY\.md cannot be written/)
    await chmod(join(dir, 'MEMORY.md'), 0o644)
    expect(await text('MEMORY.md')).toBe('- [a](a.md)\n')
    expect(await names()).toEqual(['MEMORY.md', 'a.md'])
    expect(trashed).toEqual([])
  })

  it('a read-only index without the line of the file does not stop it', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [b](b.md)\n' })
    await chmod(join(dir, 'MEMORY.md'), 0o444)
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 0 })
    await chmod(join(dir, 'MEMORY.md'), 0o644)
  })

  it.skipIf(process.platform === 'win32')('an index that is a link is never written, and the file stays', async () => {
    await put({ 'a.md': A })
    await writeFile(join(fixture, 'index.md'), '- [a](a.md)\n')
    await symlink(join(fixture, 'index.md'), join(dir, 'MEMORY.md'))
    await expect(previewDelete(dir, 'a.md', await stamp('a.md'))).rejects.toThrow(/MEMORY\.md is not a regular file/)
    await expect(deleteMemoryFile(dir, 'a.md', await stamp('a.md'), { lines: [], index: null }, trash)).rejects.toThrow(/MEMORY\.md is not a regular file/)
    expect(await text('a.md')).toBe(A)
    expect(await readFile(join(fixture, 'index.md'), 'utf8')).toBe('- [a](a.md)\n')
  })

  it('a file the Trash refuses after its line went is told as kept, with the reason, and is not unlinked; a second delete finishes it', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n- [b](b.md)\n' })
    trashRefuses = true
    expect(await remove()).toEqual({ outcome: 'kept', removed: 1, reason: 'the Trash is not available' })
    expect(await text('a.md')).toBe(A)
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
    trashRefuses = false
    expect(await remove()).toEqual({ outcome: 'deleted', removed: 0, mentions: 0 })
  })

  it('a file the Trash refuses that had no line: nothing is deleted, and the reason is told', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [b](b.md)\n' })
    trashRefuses = true
    await expect(remove()).rejects.toThrow(/could not be moved to the Trash, nothing was deleted: the Trash is not available/)
    await access(join(dir, 'a.md'))
    expect(await text('MEMORY.md')).toBe('- [b](b.md)\n')
  })

  it('a file changed right after its line went is kept, with the reason', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    race.afterRename = () => writeFileSync(join(dir, 'a.md'), 'Claude Code wrote this meanwhile.\n')
    expect(await remove()).toEqual({ outcome: 'kept', removed: 1, reason: expect.stringContaining('changed') })
    expect(await text('a.md')).toBe('Claude Code wrote this meanwhile.\n')
    expect(trashed).toEqual([])
  })
})

describe('the last check and the step after it', () => {
  it('are one synchronous run: no turn between the check and the rename of the index, nor between the check and the Trash', async () => {
    await put({ 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    expect(await remove()).toMatchObject({ outcome: 'deleted' })
    const before = (step: string): string | undefined => race.steps[race.steps.indexOf(step) - 1]
    expect(before('rename')).toBe('check')
    expect(before('trash')).toBe('check')
  })
})
