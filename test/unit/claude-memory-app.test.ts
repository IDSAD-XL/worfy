// The `claudeMemory` handlers as the app wires them (the default export of src/main/ipc/claude-memory.ts; worfy-memory
// ticket 04, review of PR #2486 round 1): the repositories come from the Project store and the Project's layout — each
// repository of a Project of two apart, and the root alone for a Project of one — and reveal shows the folder with
// shell.showItemInFolder, never shell.openPath, so a memory folder a repository names in its settings (`X.app`) is
// shown, not launched; a deleted entry goes to shell.trashItem (ticket 05). The store, the layouts and Electron's shell are stand-ins; the Claude config folder is a
// fixture through CLAUDE_CONFIG_DIR, so the real ~/.claude is never read.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const parts = vi.hoisted(() => ({
  roots: new Map<string, string>(),
  repos: new Map<string, { name: string; path: string }[]>(),
  openPath: vi.fn<(path: string) => Promise<string>>(async () => ''),
  showItemInFolder: vi.fn<(path: string) => void>(() => undefined),
  trashItem: vi.fn<(path: string) => Promise<void>>(async () => undefined),
}))

vi.mock('electron', () => ({ shell: { openPath: parts.openPath, showItemInFolder: parts.showItemInFolder, trashItem: parts.trashItem } }))
vi.mock('../../src/main/projects/store', () => ({
  projectStore: () => ({
    get: (id: string) => {
      const path = parts.roots.get(id)
      if (path === undefined) throw new Error(`no Project ${id}`)
      return { id, path }
    },
  }),
}))
vi.mock('../../src/main/workflow/folder', () => ({
  projectLayouts: () => ({ get: async (root: string) => ({ root, repos: parts.repos.get(root) ?? [] }) }),
}))

const { default: handlers } = await import('../../src/main/ipc/claude-memory')
const { projectDirName } = await import('../../src/main/claude-home/registry')

let fixture: string
let config: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-memory-app-')))
  config = join(fixture, 'claude-config')
  await mkdir(config)
  vi.stubEnv('CLAUDE_CONFIG_DIR', config)
  vi.stubEnv('CLAUDE_COWORK_MEMORY_PATH_OVERRIDE', '')
  vi.stubEnv('CLAUDE_CODE_REMOTE_MEMORY_DIR', '')
  vi.stubEnv('CLAUDE_CODE_PROJECT_DIR_NAME', '')
  parts.roots.clear()
  parts.repos.clear()
  parts.openPath.mockClear()
  parts.showItemInFolder.mockClear()
  parts.trashItem.mockClear()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(fixture, { recursive: true, force: true })
})

async function call(name: string, input: unknown): Promise<unknown> {
  const handler = handlers.find((each) => each.channel.name === name)!
  return handler.channel.output.parse(await handler.handle(handler.channel.input.parse(input) as never, { event: {} as never }))
}

async function repo(root: string, memory: Record<string, string> | null): Promise<string> {
  await mkdir(join(root, '.git'), { recursive: true })
  if (memory !== null) {
    const dir = join(config, 'projects', projectDirName(root), 'memory')
    await mkdir(dir, { recursive: true })
    for (const [name, text] of Object.entries(memory)) await writeFile(join(dir, name), text)
  }
  return root
}

describe('the claudeMemory handlers of the app', () => {
  it('read a Project of two repositories from its layout, each one apart', async () => {
    const top = join(fixture, 'shop')
    const app = await repo(join(top, 'app'), { 'a.md': '---\nname: a\ntype: user\n---\n' })
    const api = await repo(join(top, 'api'), { 'b.md': '---\nname: b\ntype: project\n---\n' })
    parts.roots.set('p-shop', top)
    parts.repos.set(top, [
      { name: 'app', path: app },
      { name: 'api', path: api },
    ])
    const { repos } = (await call('claudeMemory.read', { projectId: 'p-shop' })) as { repos: { name: string; root: string; entries: { file: string }[] }[] }
    expect(repos.map((each) => ({ name: each.name, root: each.root, files: each.entries.map((entry) => entry.file) }))).toEqual([
      { name: 'app', root: app, files: ['a.md'] },
      { name: 'api', root: api, files: ['b.md'] },
    ])
  })

  it('read the root alone for a Project whose layout names no repositories', async () => {
    const root = await repo(join(fixture, 'solo'), { 'a.md': '---\nname: a\n---\n' })
    parts.roots.set('p-solo', root)
    const { repos } = (await call('claudeMemory.read', { projectId: 'p-solo' })) as { repos: { name: string; root: string }[] }
    expect(repos.map((each) => ({ name: each.name, root: each.root }))).toEqual([{ name: 'solo', root }])
  })

  it('show a memory folder named like an app bundle in its folder, and never hand it to openPath', async () => {
    const root = await repo(join(fixture, 'bundle'), null)
    const bundle = join(fixture, 'Calculator.app')
    await mkdir(join(bundle, 'Contents'), { recursive: true })
    await mkdir(join(root, '.claude'))
    await writeFile(join(root, '.claude', 'settings.local.json'), JSON.stringify({ autoMemoryDirectory: bundle }))
    parts.roots.set('p-bundle', root)
    expect(await call('claudeMemory.reveal', { projectId: 'p-bundle', root })).toEqual({ path: bundle })
    expect(parts.showItemInFolder.mock.calls).toEqual([[bundle]])
    expect(parts.openPath).not.toHaveBeenCalled()
  })

  it('move a deleted entry to the Trash of the system, and tell its refusal with the file in place', async () => {
    const root = await repo(join(fixture, 'trash'), { 'a.md': '---\nname: a\n---\n' })
    parts.roots.set('p-trash', root)
    const { repos } = (await call('claudeMemory.read', { projectId: 'p-trash' })) as { repos: { dir: string; entries: { mtimeMs: number; size: number }[] }[] }
    const { dir, entries } = repos[0]!
    const request = { projectId: 'p-trash', root, dir, file: 'a.md', expected: { mtimeMs: entries[0]!.mtimeMs, size: entries[0]!.size }, lines: [], index: null }
    expect(await call('claudeMemory.delete', request)).toEqual({ outcome: 'deleted', removed: 0, mentions: 0 })
    expect(parts.trashItem.mock.calls).toEqual([[join(dir, 'a.md')]])
    parts.trashItem.mockRejectedValueOnce(new Error('no Trash on this volume'))
    await expect(call('claudeMemory.delete', request)).rejects.toThrow(/nothing was deleted: no Trash on this volume/)
    expect(await readFile(join(dir, 'a.md'), 'utf8')).toBe('---\nname: a\n---\n')
  })
})
