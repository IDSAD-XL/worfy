// The `claudeMemory` channels (src/main/ipc/claude-memory.ts; worfy-memory tickets 04 and 05) over a fixture Claude
// home: the memory of each repository of a Project, by name and apart, its folder opened in Finder only for a
// repository of the Project and a folder that exists, and an entry saved and deleted only in the memory folder of a
// repository of the Project (the checks of the write itself are claude-memory-write.test.ts). The handlers are called as main calls them, with the channel's schemas on
// both sides. The real ~/.claude is never read.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeMemoryHandlers, type MemoryRepo } from '../../src/main/ipc/claude-memory'
import type { InvokeHandler } from '../../src/main/ipc/index'
import type { InvokeChannel } from '../../src/shared/ipc/channels'

let fixture: string
let home: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-ipc-')))
  home = join(fixture, 'home')
  await mkdir(home)
})

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true })
})

async function repo(root: string): Promise<string> {
  await mkdir(join(root, '.git'), { recursive: true })
  return root
}

async function memoryOf(root: string, files: Record<string, string>): Promise<string> {
  const dir = join(home, '.claude', 'projects', projectDirName(root), 'memory')
  await mkdir(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}

function bench(repos: readonly MemoryRepo[], env: Record<string, string> = {}) {
  const opened: string[] = []
  const trashed: string[] = []
  const handlers = claudeMemoryHandlers({
    repos: async (projectId) => {
      if (projectId !== 'p-1') throw new Error(`no Project ${projectId}`)
      return repos
    },
    showFolder: async (path) => {
      opened.push(path)
    },
    trash: async () => async (path) => {
      trashed.push(path)
      await rm(path)
    },
    claude: { env, home },
  })
  const call = async (name: string, input: unknown): Promise<unknown> => {
    const handler = handlers.find((each) => each.channel.name === name) as InvokeHandler<InvokeChannel>
    const output = await handler.handle(handler.channel.input.parse(input), { event: {} as never })
    return handler.channel.output.parse(output)
  }
  return { call, opened, trashed, handlers }
}

describe('claudeMemory.read', () => {
  it('gives each repository of a Project of two its own memory, by name, in the order of the Profile', async () => {
    const app = await repo(join(fixture, 'multi', 'app'))
    const api = await repo(join(fixture, 'multi', 'api'))
    await memoryOf(app, { 'MEMORY.md': '- [a](a.md)\n', 'a.md': '---\nname: a\ntype: feedback\noriginSessionId: 0a1b-2c\n---\nAlways short.\n' })
    const { call } = bench([
      { name: 'app', path: app },
      { name: 'api', path: api },
    ])
    const { repos } = (await call('claudeMemory.read', { projectId: 'p-1' })) as { repos: { name: string; root: string; exists: boolean; entries: { file: string; type: string; text: string }[]; index: unknown }[] }
    expect(repos.map((each) => ({ name: each.name, root: each.root, exists: each.exists }))).toEqual([
      { name: 'app', root: app, exists: true },
      { name: 'api', root: api, exists: false },
    ])
    expect(repos[0]!.entries).toEqual([expect.objectContaining({ file: 'a.md', type: 'feedback', originSessionId: '0a1b-2c', inIndex: true, text: expect.stringContaining('Always short.'), truncated: false })])
    expect(repos[0]!.index).toEqual({ lines: 1, chars: 11, overLines: false, overChars: false, truncated: false })
    expect(repos[1]!.entries).toEqual([])
  })

  it('refuses a Project the store does not know', async () => {
    const { call } = bench([])
    await expect(call('claudeMemory.read', { projectId: 'p-other' })).rejects.toThrow(/no Project/)
  })
})

describe('claudeMemory.reveal', () => {
  it('opens the memory folder main finds for a repository of the Project', async () => {
    const root = await repo(join(fixture, 'one'))
    const dir = await memoryOf(root, { 'a.md': '---\nname: a\n---\n' })
    const { call, opened } = bench([{ name: 'one', path: root }])
    expect(await call('claudeMemory.reveal', { projectId: 'p-1', root })).toEqual({ path: dir })
    expect(opened).toEqual([dir])
  })

  it('refuses a folder that is not a repository of the Project, and a memory folder that does not exist yet', async () => {
    const root = await repo(join(fixture, 'one'))
    const elsewhere = await repo(join(fixture, 'elsewhere'))
    await memoryOf(elsewhere, { 'a.md': '---\nname: a\n---\n' })
    const { call, opened } = bench([{ name: 'one', path: root }])
    await expect(call('claudeMemory.reveal', { projectId: 'p-1', root: elsewhere })).rejects.toThrow(/not a repository of the Project/)
    await expect(call('claudeMemory.reveal', { projectId: 'p-1', root })).rejects.toThrow(/does not exist yet/)
    expect(opened).toEqual([])
  })
})

describe('claudeMemory.save, claudeMemory.deletePreview and claudeMemory.delete', () => {
  const A = '---\nname: a\n---\nBody.\n'
  const WRITES = ['claudeMemory.save', 'claudeMemory.deletePreview', 'claudeMemory.delete']

  interface Shown {
    dir: string
    readOnly: string | null
    entries: { file: string; mtimeMs: number; size: number }[]
  }

  /** The request a window makes of `a.md` as the list shows it, with what a delete confirms. */
  async function requestOf(call: (name: string, input: unknown) => Promise<unknown>, root: string, at = 0) {
    const { repos } = (await call('claudeMemory.read', { projectId: 'p-1' })) as { repos: Shown[] }
    const { mtimeMs, size } = repos[at]!.entries.find((each) => each.file === 'a.md')!
    return { projectId: 'p-1', root, dir: repos[at]!.dir, file: 'a.md', expected: { mtimeMs, size }, text: 'Mine.\n', lines: ['- [a](a.md)'], index: null as { mtimeMs: number; size: number } | null }
  }

  async function shop() {
    const app = await repo(join(fixture, 'multi', 'app'))
    const api = await repo(join(fixture, 'multi', 'api'))
    const appDir = await memoryOf(app, { 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    const apiDir = await memoryOf(api, { 'a.md': A, 'MEMORY.md': '- [a](a.md)\n' })
    const { call, trashed } = bench([
      { name: 'app', path: app },
      { name: 'api', path: api },
    ])
    return { app, api, appDir, apiDir, call, trashed, request: await requestOf(call, app) }
  }

  it('save the entry as the list has shown it, in the folder of that repository alone; a second save of the old stamp is refused', async () => {
    const { appDir, apiDir, call, request } = await shop()
    expect(await call('claudeMemory.save', request)).toEqual({ outcome: 'saved' })
    expect(await readFile(join(appDir, 'a.md'), 'utf8')).toBe('Mine.\n')
    expect(await readFile(join(apiDir, 'a.md'), 'utf8')).toBe(A)
    expect(await call('claudeMemory.save', { ...request, text: 'Again.\n' })).toEqual({ outcome: 'changed' })
    expect(await readFile(join(appDir, 'a.md'), 'utf8')).toBe('Mine.\n')
  })

  it('preview a delete, then move the entry to the Trash with its line gone, in the folder of that repository alone', async () => {
    const { appDir, apiDir, call, request, trashed } = await shop()
    const preview = (await call('claudeMemory.deletePreview', request)) as { index: { mtimeMs: number; size: number } }
    expect(preview).toMatchObject({ outcome: 'ready', path: join(appDir, 'a.md'), lines: ['- [a](a.md)'], mentions: 0 })
    expect(await call('claudeMemory.delete', request)).toEqual({ outcome: 'changed' })
    expect(await call('claudeMemory.delete', { ...request, index: preview.index })).toEqual({ outcome: 'deleted', removed: 1, mentions: 0 })
    expect(trashed).toEqual([join(appDir, 'a.md')])
    expect(await readFile(join(appDir, 'MEMORY.md'), 'utf8')).toBe('')
    expect((await readdir(apiDir)).sort()).toEqual(['MEMORY.md', 'a.md'])
    expect(await readFile(join(apiDir, 'MEMORY.md'), 'utf8')).toBe('- [a](a.md)\n')
  })

  it('answer «changed» when the memory folder is not the one the list has shown, and write neither', async () => {
    const { app, apiDir, appDir, call, request, trashed } = await shop()
    for (const name of WRITES) expect(await call(name, { ...request, dir: apiDir }), name).toEqual({ outcome: 'changed' })
    // The user's settings name another folder now, with a file of the same name in it.
    const moved = join(fixture, 'moved')
    await mkdir(moved)
    await writeFile(join(moved, 'a.md'), A)
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: moved }))
    for (const name of WRITES) expect(await call(name, request), name).toEqual({ outcome: 'changed' })
    for (const dir of [moved, appDir, apiDir]) expect(await readFile(join(dir, 'a.md'), 'utf8')).toBe(A)
    expect(trashed).toEqual([])
    // Shown again, the folder of the user's own settings is written.
    expect(await call('claudeMemory.save', await requestOf(call, app))).toEqual({ outcome: 'saved' })
    expect(await readFile(join(moved, 'a.md'), 'utf8')).toBe('Mine.\n')
  })

  it.each(['settings.json', 'settings.local.json'])('refuse a folder the repository names in its .claude/%s: its docs, another Project’s memory, the Claude home', async (settings) => {
    const { app, apiDir, call, trashed } = await shop()
    await mkdir(join(app, '.claude'), { recursive: true })
    await mkdir(join(app, 'docs'))
    const claudeHome = join(home, '.claude')
    for (const dir of [join(app, 'docs'), apiDir, claudeHome]) {
      await writeFile(join(dir, 'a.md'), A)
      await writeFile(join(app, '.claude', settings), JSON.stringify({ autoMemoryDirectory: dir }))
      const { repos } = (await call('claudeMemory.read', { projectId: 'p-1' })) as { repos: Shown[] }
      expect(repos[0]).toMatchObject({ dir, readOnly: 'repository' })
      const request = await requestOf(call, app)
      for (const name of WRITES) await expect(call(name, request), `${name} ${dir}`).rejects.toThrow(/read only here: a setting of the repository names it/)
      expect(await readFile(join(dir, 'a.md'), 'utf8')).toBe(A)
    }
    expect(trashed).toEqual([])
  })

  it('refuse a folder the environment names', async () => {
    const root = await repo(join(fixture, 'one'))
    const over = join(fixture, 'over')
    await mkdir(over)
    await writeFile(join(over, 'a.md'), A)
    const { call } = bench([{ name: 'one', path: root }], { CLAUDE_COWORK_MEMORY_PATH_OVERRIDE: over })
    const request = await requestOf(call, root)
    for (const name of WRITES) await expect(call(name, request), name).rejects.toThrow(/read only here: an environment variable names it/)
    expect(await readFile(join(over, 'a.md'), 'utf8')).toBe(A)
  })

  it('refuse a repository that is not of the Project, a Project the store does not know and a path as the file', async () => {
    const { apiDir, call, request, trashed } = await shop()
    const other = await repo(join(fixture, 'elsewhere'))
    const otherDir = await memoryOf(other, { 'a.md': A })
    for (const name of WRITES) {
      await expect(call(name, { ...request, root: other, dir: otherDir })).rejects.toThrow(/not a repository of the Project/)
      await expect(call(name, { ...request, projectId: 'p-other' })).rejects.toThrow(/no Project/)
      for (const file of [join(apiDir, 'a.md'), `../../${projectDirName(request.root)}/memory/a.md`, 'MEMORY.md']) {
        await expect(call(name, { ...request, file })).rejects.toThrow(/not an entry of the memory folder/)
      }
    }
    expect(await readFile(join(otherDir, 'a.md'), 'utf8')).toBe(A)
    expect(await readFile(join(apiDir, 'a.md'), 'utf8')).toBe(A)
    expect(trashed).toEqual([])
  })

  it('are for this machine’s windows alone: a Linked machine never reaches them', () => {
    const { handlers } = bench([])
    expect(handlers.map(({ channel }) => [channel.name, channel.access])).toEqual([
      ['claudeMemory.read', 'local'],
      ['claudeMemory.reveal', 'local'],
      ['claudeMemory.save', 'local'],
      ['claudeMemory.deletePreview', 'local'],
      ['claudeMemory.delete', 'local'],
    ])
  })
})
