// Reading Claude memory while Claude Code changes the folder (worfy-memory ticket 04, a finding of the review of ticket
// 01): an entry deleted between the moment it is read and the moment its time is asked must not reject the whole read
// and leave the Claude memory section empty. The file system module is wrapped so that the first read of `vanishing.md`
// deletes the file right after it, whichever call reads it, and `MEMORY.md` is opened by nobody. Every case runs on a
// fixture folder.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  const gone = new Set<string>()
  /** Deletes `vanishing.md` the first time a call has read or opened it. */
  const vanish = async (path: unknown): Promise<void> => {
    const name = String(path)
    if (!name.endsWith('vanishing.md') || gone.has(name)) return
    gone.add(name)
    await fs.unlink(name)
  }
  const readFile = (async (path: Parameters<typeof fs.readFile>[0], ...rest: unknown[]) => {
    const text = await (fs.readFile as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
    await vanish(path)
    return text
  }) as typeof fs.readFile
  const open = (async (path: Parameters<typeof fs.open>[0], ...rest: unknown[]) => {
    if (String(path).endsWith('MEMORY.md')) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    const handle = await (fs.open as (...args: unknown[]) => Promise<Awaited<ReturnType<typeof fs.open>>>)(path, ...rest)
    await vanish(path)
    return handle
  }) as typeof fs.open
  return { ...fs, default: { ...fs, readFile, open }, readFile, open }
})

const { readClaudeMemory } = await import('../../src/main/claude-home/memory')
const { projectDirName } = await import('../../src/main/claude-home/registry')

let fixture: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-vanish-')))
})

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true })
})

describe('an entry that vanishes while the folder is read', () => {
  it('does not reject the read: the other entries are listed', async () => {
    const home = join(fixture, 'home')
    const root = join(fixture, 'repo')
    await mkdir(join(root, '.git'), { recursive: true })
    const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'kept.md'), '---\nname: kept\ntype: user\n---\nBody\n')
    await writeFile(join(dir, 'vanishing.md'), '---\nname: vanishing\ntype: user\n---\nBody\n')
    const [read] = await readClaudeMemory([root], { env: {}, home })
    expect(read!.exists).toBe(true)
    expect(read!.entries.map((each) => each.file)).toContain('kept.md')
  })
})

it('an index that is there and cannot be read is named with its error, and the entries are listed (worfy-polish ticket 586)', async () => {
  const home = join(fixture, 'home')
  const root = join(fixture, 'repo')
  await mkdir(join(root, '.git'), { recursive: true })
  const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'a.md'), '---\nname: a\ntype: user\n---\nBody\n')
  const read = async () => (await readClaudeMemory([root], { env: {}, home }))[0]!
  expect(await read()).not.toHaveProperty('indexUnreadable')
  await writeFile(join(dir, 'MEMORY.md'), '- [a](a.md)\n')
  expect(await read()).toMatchObject({ exists: true, index: null, indexUnreadable: 'EACCES', entries: [{ file: 'a.md' }] })
})
