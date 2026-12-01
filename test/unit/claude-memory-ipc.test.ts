// The `claudeMemory` channels (src/main/ipc/claude-memory.ts; worfy-memory ticket 04) over a fixture Claude home: the
// memory of each repository of a Project, by name and apart, and its folder opened in Finder only for a repository of
// the Project and a folder that exists. The handlers are called as main calls them, with the channel's schemas on
// both sides. The real ~/.claude is never read.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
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

function bench(repos: readonly MemoryRepo[], openFailure = '') {
  const opened: string[] = []
  const handlers = claudeMemoryHandlers({
    repos: async (projectId) => {
      if (projectId !== 'p-1') throw new Error(`no Project ${projectId}`)
      return repos
    },
    openFolder: async (path) => {
      opened.push(path)
      return openFailure
    },
    claude: { env: {}, home },
  })
  const call = async (name: string, input: unknown): Promise<unknown> => {
    const handler = handlers.find((each) => each.channel.name === name) as InvokeHandler<InvokeChannel>
    const output = await handler.handle(handler.channel.input.parse(input), { event: {} as never })
    return handler.channel.output.parse(output)
  }
  return { call, opened }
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

  it('passes on the file manager’s failure', async () => {
    const root = await repo(join(fixture, 'one'))
    await memoryOf(root, {})
    const { call } = bench([{ name: 'one', path: root }], 'Failed to open path')
    await expect(call('claudeMemory.reveal', { projectId: 'p-1', root })).rejects.toThrow('Failed to open path')
  })
})
