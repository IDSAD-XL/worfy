// The `projectInstructions` handlers as the app wires them (the default export of src/main/ipc/project-instructions.ts;
// worfy-project-panel ticket 06, review of PR #2633 round 1), in the manner of claude-memory-app.test.ts: the
// repositories come from the Project store and its layout, the personal CLAUDE.md from the folder Claude Code keeps its
// configuration in (CLAUDE_CONFIG_DIR, not the Claude home worfy reads the Harness from), the Profile folder from
// readProfileFolder with the Project's root, and the Harness rules from the plugin Sessions load (sessionHarnessPlugin:
// the copy of this build, also with no Harness installed). Open hands the resolved file to shell.openPath.
//
// The store, the layouts, Electron's shell, the copy of the build, the Harness found and `bin/profile` are stand-ins;
// every folder is a fixture, and HOME points into it, so the real ~/.claude is never read.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const parts = vi.hoisted(() => ({
  roots: new Map<string, string>(),
  repos: new Map<string, { name: string; path: string }[]>(),
  profileDir: null as string | null,
  profileRoots: [] as string[],
  bundled: '',
  harness: { kind: 'none' as 'none' | 'plugin' | 'legacy', harnessHome: '' },
  openPath: vi.fn<(path: string) => Promise<string>>(async () => ''),
}))

vi.mock('electron', () => ({ app: { isPackaged: false }, shell: { openPath: parts.openPath } }))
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
vi.mock('../../src/main/workflow/profile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/workflow/profile')>()),
  readProfileFolder: async ({ root }: { root: string }) => {
    parts.profileRoots.push(root)
    return parts.profileDir === null ? { dir: null, reason: 'no Profile' } : { dir: parts.profileDir, reason: null }
  },
}))
vi.mock('../../src/main/harness/script-env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/harness/script-env')>()),
  harnessScriptEnv: async () => ({}),
}))
vi.mock('../../src/main/harness/bundled', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/harness/bundled')>()),
  bundledHarnessDir: () => parts.bundled,
}))
vi.mock('../../src/main/harness/locate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/harness/locate')>()),
  currentHarness: () => ({ ...parts.harness, binDir: '', gateDir: '', checked: ['', ''] }),
}))

const { default: handlers } = await import('../../src/main/ipc/project-instructions')

let fixture: string

async function file(path: string, text: string): Promise<string> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
  return path
}

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-project-instructions-app-')))
  // Claude Code's configuration folder is not the Claude home: each has its own CLAUDE.md, and only the first is read.
  vi.stubEnv('HOME', join(fixture, 'home'))
  vi.stubEnv('USERPROFILE', join(fixture, 'home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', '')
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(fixture, 'claude-config'))
  await file(join(fixture, 'claude-config', 'CLAUDE.md'), 'the config folder\n')
  await file(join(fixture, 'home', '.claude', 'CLAUDE.md'), 'the Claude home, not read\n')
  const shop = join(fixture, 'shop')
  await file(join(shop, 'CLAUDE.md'), 'repository rules\n')
  parts.roots.clear()
  parts.repos.clear()
  parts.roots.set('p-shop', shop)
  parts.profileDir = join(fixture, 'harness', 'projects', 'shop')
  await file(join(parts.profileDir, 'rules.md'), '# profile rules\n')
  parts.profileRoots.length = 0
  parts.bundled = join(fixture, 'app', 'harness')
  await file(join(parts.bundled, 'hooks', 'rules', 'common.md'), '# common\n')
  await file(join(parts.bundled, 'hooks', 'rules', 'orchestrator.md'), '# orchestrator\n')
  parts.harness = { kind: 'none', harnessHome: join(fixture, 'harness') }
  // An installed plugin with older rules: Sessions do not load it.
  await file(join(fixture, 'harness', 'plugin', 'hooks', 'rules', 'common.md'), '# installed, older\n')
  await file(join(fixture, 'harness', 'user', 'rules.md'), 'mine\n')
  parts.openPath.mockClear()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(fixture, { recursive: true, force: true })
})

async function call(name: string, input: unknown): Promise<unknown> {
  const handler = handlers.find((each) => each.channel.name === name)!
  return handler.channel.output.parse(await handler.handle(handler.channel.input.parse(input) as never, { event: {} as never }))
}

type Listed = { files: { id: string; kind: string; from: string; path: string }[] }

describe('the projectInstructions handlers of the app', () => {
  it('list the repository, the personal CLAUDE.md of CLAUDE_CONFIG_DIR, the Profile’s rules.md and the rules of the plugin Sessions load', async () => {
    const { files } = (await call('projectInstructions.list', { projectId: 'p-shop' })) as Listed
    expect(files.map((each) => [each.kind, each.from, each.path])).toEqual([
      ['repository', 'Repository shop', join(fixture, 'shop', 'CLAUDE.md')],
      ['personal', 'Your Claude home', join(fixture, 'claude-config', 'CLAUDE.md')],
      ['profile', 'The Profile of the Project', join(fixture, 'harness', 'projects', 'shop', 'rules.md')],
      ['harness', 'Harness rules for every agent', join(fixture, 'app', 'harness', 'hooks', 'rules', 'common.md')],
      ['harness', 'Harness rules for the Orchestrator', join(fixture, 'app', 'harness', 'hooks', 'rules', 'orchestrator.md')],
      ['harness', 'Your own Harness rules', join(fixture, 'harness', 'user', 'rules.md')],
    ])
    // The Profile is asked for by the Project's root.
    expect(parts.profileRoots).toEqual([join(fixture, 'shop')])
  })

  it('the Harness plugin installed: still the rules of the copy Sessions load, not of the installed one', async () => {
    parts.harness = { kind: 'plugin', harnessHome: join(fixture, 'harness') }
    const { files } = (await call('projectInstructions.list', { projectId: 'p-shop' })) as Listed
    expect(files.filter((each) => each.kind === 'harness').map((each) => each.path)).toEqual([
      join(fixture, 'app', 'harness', 'hooks', 'rules', 'common.md'),
      join(fixture, 'app', 'harness', 'hooks', 'rules', 'orchestrator.md'),
      join(fixture, 'harness', 'user', 'rules.md'),
    ])
  })

  it('the old Harness: Sessions load no plugin, and no Harness rules are listed', async () => {
    parts.harness = { kind: 'legacy', harnessHome: join(fixture, 'harness') }
    const { files } = (await call('projectInstructions.list', { projectId: 'p-shop' })) as Listed
    expect(files.map((each) => each.kind)).toEqual(['repository', 'personal', 'profile'])
  })

  it('a Project without a Profile: no rules.md of a Profile', async () => {
    parts.profileDir = null
    const { files } = (await call('projectInstructions.list', { projectId: 'p-shop' })) as Listed
    expect(files.some((each) => each.kind === 'profile')).toBe(false)
  })

  it('Open hands the resolved file to shell.openPath', async () => {
    const { files } = (await call('projectInstructions.list', { projectId: 'p-shop' })) as Listed
    const profile = files.find((each) => each.kind === 'profile')!
    expect(await call('projectInstructions.open', { projectId: 'p-shop', id: profile.id })).toEqual({ path: join(fixture, 'harness', 'projects', 'shop', 'rules.md') })
    expect(parts.openPath.mock.calls).toEqual([[join(fixture, 'harness', 'projects', 'shop', 'rules.md')]])
  })
})
