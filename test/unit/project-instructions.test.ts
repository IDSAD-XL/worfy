// The Instructions of a Project (worfy-project-panel ticket 06, spec «Context», story 37): the files the agents of the
// Project read — the CLAUDE.md of each repository, the personal CLAUDE.md of the Claude home, the AGENTS.md of each
// repository, the rules.md of the Profile and the rules the Harness plugin gives every Session — each with where it
// comes from and its size. Main builds the list (src/main/projects/instructions.ts) and the `projectInstructions`
// channels hand it to the window (src/main/ipc/project-instructions.ts); Open opens one of them, found again by its id.
// A file that is not there is not listed, and nothing is written: neither into the Project's folders nor into the
// Claude home. Every folder is a fixture; the real ~/.claude is never read.
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HarnessKind } from '../../src/main/harness/locate'
import { listInstructions, type InstructionPlaces } from '../../src/main/projects/instructions'
import { projectInstructionsHandlers } from '../../src/main/ipc/project-instructions'
import { sessionHarnessPlugin } from '../../src/main/vendors/claude/options'

let fixture: string

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(tmpdir(), 'worfy-project-instructions-')))
})

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true })
})

async function file(path: string, text: string): Promise<string> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
  return path
}

/** The Harness copy of this build, as Sessions load it (sessionHarnessPlugin): its four rules parts. */
async function bundled(): Promise<string> {
  const dir = join(fixture, 'bundled-harness')
  await file(join(dir, 'hooks', 'rules', 'common.md'), '# common\n')
  await file(join(dir, 'hooks', 'rules', 'shell-claude.md'), '## shell\n')
  await file(join(dir, 'hooks', 'rules', 'writing.md'), '# writing rules\n')
  await file(join(dir, 'hooks', 'rules', 'orchestrator.md'), '# orchestrator rules\n')
  return dir
}

/** The Harness of a machine of `kind`: the plugin folder Sessions load from it, and the Harness home. */
async function harnessOf(kind: HarnessKind): Promise<InstructionPlaces['harness']> {
  const dir = await bundled()
  return { pluginDir: sessionHarnessPlugin(kind, () => dir), harnessHome: join(fixture, 'harness') }
}

/** Every path under `root` with its kind, size and modification time: what a write anywhere would change. */
async function tree(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name)
      const info = await lstat(path)
      out.push(`${path} ${info.isDirectory() ? 'dir' : info.size} ${info.mtimeMs}`)
      if (info.isDirectory()) await walk(path)
    }
  }
  await walk(root)
  return out
}

/**
 * A Project of two repositories, a Claude home, a Profile, the user's own rules in the Harness home, and the Harness
 * plugin of this build. The installed plugin in the Harness home carries other rules: they are not the ones Sessions
 * load, and never listed.
 */
async function project(kind: HarnessKind = 'plugin'): Promise<InstructionPlaces> {
  const app = join(fixture, 'shop', 'app')
  const api = join(fixture, 'shop', 'api')
  await file(join(app, 'CLAUDE.md'), 'a'.repeat(1200))
  await file(join(app, 'AGENTS.md'), 'agents of app\n')
  // api has no CLAUDE.md: it is not listed. Its AGENTS.md is.
  await file(join(api, 'AGENTS.md'), 'agents\n')
  const claudeConfig = join(fixture, 'claude')
  await file(join(claudeConfig, 'CLAUDE.md'), 'personal\n')
  const profileDir = join(fixture, 'harness', 'projects', 'shop')
  await file(join(profileDir, 'rules.md'), '# rules\n')
  const harnessHome = join(fixture, 'harness')
  await file(join(harnessHome, 'plugin', 'hooks', 'rules', 'common.md'), '# the installed copy, older\n')
  await file(join(harnessHome, 'user', 'rules.md'), 'mine\n')
  return {
    repos: [
      { name: 'app', path: app },
      { name: 'api', path: api },
    ],
    claudeConfig,
    profileDir,
    harness: await harnessOf(kind),
  }
}

describe('listInstructions: the files the agents of a Project read', () => {
  it('lists the CLAUDE.md of each repository, the personal CLAUDE.md, AGENTS.md, the rules.md of the Profile and the rules of the Harness, each with where it comes from and its size', async () => {
    const places = await project()
    const list = await listInstructions(places)
    expect(list.map(({ kind, name, from, size }) => ({ kind, name, from, size }))).toEqual([
      { kind: 'repository', name: 'CLAUDE.md', from: 'Repository app', size: 1200 },
      { kind: 'personal', name: 'CLAUDE.md', from: 'Your Claude home', size: 9 },
      { kind: 'agents', name: 'AGENTS.md', from: 'Repository app', size: 14 },
      { kind: 'agents', name: 'AGENTS.md', from: 'Repository api', size: 7 },
      { kind: 'profile', name: 'rules.md', from: 'The Profile of the Project', size: 8 },
      { kind: 'harness', name: 'common.md', from: 'Harness rules for every agent', size: 9 },
      { kind: 'harness', name: 'shell-claude.md', from: 'Harness shell rules, Claude Code only', size: 9 },
      { kind: 'harness', name: 'writing.md', from: 'Harness writing rules, not for an implementer or a scout', size: 16 },
      { kind: 'harness', name: 'orchestrator.md', from: 'Harness rules for the Orchestrator', size: 21 },
      { kind: 'harness', name: 'rules.md', from: 'Your own Harness rules', size: 5 },
    ])
    expect(list.map((each) => each.path)).toEqual([
      join(fixture, 'shop', 'app', 'CLAUDE.md'),
      join(fixture, 'claude', 'CLAUDE.md'),
      join(fixture, 'shop', 'app', 'AGENTS.md'),
      join(fixture, 'shop', 'api', 'AGENTS.md'),
      join(fixture, 'harness', 'projects', 'shop', 'rules.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'common.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'shell-claude.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'writing.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'orchestrator.md'),
      join(fixture, 'harness', 'user', 'rules.md'),
    ])
    // Each id is its own: Open finds the file by it.
    expect(new Set(list.map((each) => each.id)).size).toBe(list.length)
  })

  it('makes up no file: none of them there, no Profile and no Harness plugin loaded — an empty list', async () => {
    const app = join(fixture, 'bare')
    await mkdir(app, { recursive: true })
    const claudeConfig = join(fixture, 'claude')
    expect(await listInstructions({ repos: [{ name: 'bare', path: app }], claudeConfig, profileDir: null, harness: { pluginDir: join(fixture, 'missing-plugin'), harnessHome: join(fixture, 'harness') } })).toEqual([])
  })

  it('a folder named CLAUDE.md is no file and is not listed', async () => {
    const app = join(fixture, 'app')
    await mkdir(join(app, 'CLAUDE.md'), { recursive: true })
    await file(join(app, 'AGENTS.md'), 'rules\n')
    const claudeConfig = join(fixture, 'claude')
    const list = await listInstructions({ repos: [{ name: 'app', path: app }], claudeConfig, profileDir: null, harness: { pluginDir: null, harnessHome: join(fixture, 'none') } })
    expect(list.map(({ name, size }) => ({ name, size }))).toEqual([{ name: 'AGENTS.md', size: 6 }])
  })

  // A link to a file needs a privilege on Windows, as in claude-memory-delete.test.ts.
  it.skipIf(process.platform === 'win32')('a link to a file is listed, with the size of the file', async () => {
    const app = join(fixture, 'app')
    await mkdir(app, { recursive: true })
    const shared = await file(join(fixture, 'shared', 'AGENTS.md'), 'shared rules\n')
    await symlink(shared, join(app, 'AGENTS.md'))
    const claudeConfig = join(fixture, 'claude')
    const list = await listInstructions({ repos: [{ name: 'app', path: app }], claudeConfig, profileDir: null, harness: { pluginDir: null, harnessHome: join(fixture, 'none') } })
    expect(list.map(({ name, size }) => ({ name, size }))).toEqual([{ name: 'AGENTS.md', size: 13 }])
  })

  it('no Harness installed: Sessions still load the copy of this build, and its rules are listed', async () => {
    const list = await listInstructions(await project('none'))
    expect(list.filter((each) => each.kind === 'harness').map((each) => each.path)).toEqual([
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'common.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'shell-claude.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'writing.md'),
      join(fixture, 'bundled-harness', 'hooks', 'rules', 'orchestrator.md'),
      join(fixture, 'harness', 'user', 'rules.md'),
    ])
  })

  it('the old Harness: Sessions load no plugin, so no Harness rules are listed, the user’s rules file of the Harness home included', async () => {
    const list = await listInstructions(await project('legacy'))
    expect(list.filter((each) => each.kind === 'harness')).toEqual([])
    expect(list.map((each) => each.kind)).toEqual(['repository', 'personal', 'agents', 'agents', 'profile'])
  })

  it('writes nothing: neither into the Project’s folders nor into the Claude home, the Profile or the Harness home', async () => {
    const places = await project()
    const before = await tree(fixture)
    await listInstructions(places)
    expect(await tree(fixture)).toEqual(before)
  })
})

describe('the projectInstructions channels', () => {
  const call = async (handlers: ReturnType<typeof projectInstructionsHandlers>, name: string, input: unknown): Promise<unknown> => {
    const handler = handlers.find((each) => each.channel.name === name)!
    return handler.channel.output.parse(await handler.handle(handler.channel.input.parse(input) as never, { event: {} as never }))
  }

  it('are local: the files are this Machine’s, a Linked machine never reaches them', () => {
    const handlers = projectInstructionsHandlers({ places: async () => project(), openFile: async () => '' })
    expect(handlers.map((each) => [each.channel.name, each.channel.access])).toEqual([
      ['projectInstructions.list', 'local'],
      ['projectInstructions.open', 'local'],
    ])
  })

  it('list: the Instructions of the Project main finds the places of', async () => {
    const places = await project()
    const asked: string[] = []
    const handlers = projectInstructionsHandlers({
      places: async (projectId) => {
        asked.push(projectId)
        return places
      },
      openFile: async () => '',
    })
    const { files } = (await call(handlers, 'projectInstructions.list', { projectId: 'p-shop' })) as { files: { name: string; from: string }[] }
    expect(asked).toEqual(['p-shop'])
    expect(files.map((each) => `${each.from}: ${each.name}`)).toEqual([
      'Repository app: CLAUDE.md',
      'Your Claude home: CLAUDE.md',
      'Repository app: AGENTS.md',
      'Repository api: AGENTS.md',
      'The Profile of the Project: rules.md',
      'Harness rules for every agent: common.md',
      'Harness shell rules, Claude Code only: shell-claude.md',
      'Harness writing rules, not for an implementer or a scout: writing.md',
      'Harness rules for the Orchestrator: orchestrator.md',
      'Your own Harness rules: rules.md',
    ])
  })

  it('open: opens the file of that id, found again by main, and writes nothing', async () => {
    const places = await project()
    const openFile = vi.fn(async (path: string) => (path === '' ? 'no path' : ''))
    const handlers = projectInstructionsHandlers({ places: async () => places, openFile })
    const { files } = (await call(handlers, 'projectInstructions.list', { projectId: 'p-shop' })) as { files: { id: string; kind: string; path: string }[] }
    const personal = files.find((each) => each.kind === 'personal')!
    const before = await tree(fixture)
    expect(await call(handlers, 'projectInstructions.open', { projectId: 'p-shop', id: personal.id })).toEqual({ path: join(fixture, 'claude', 'CLAUDE.md') })
    expect(openFile.mock.calls).toEqual([[join(fixture, 'claude', 'CLAUDE.md')]])
    expect(await tree(fixture)).toEqual(before)
  })

  /** The handlers over the fixture Project, the files main lists, and what Open answers for an id. */
  async function opener() {
    const places = await project()
    const openFile = vi.fn(async (path: string) => (path === '' ? 'no path' : ''))
    const handlers = projectInstructionsHandlers({ places: async () => places, openFile })
    const refused = async (id: string): Promise<string> => {
      const handler = handlers.find((each) => each.channel.name === 'projectInstructions.open')!
      return Promise.resolve(handler.handle({ projectId: 'p-shop', id } as never, { event: {} as never })).then(
        () => 'opened',
        (error: unknown) => String(error),
      )
    }
    const { files } = (await call(handlers, 'projectInstructions.list', { projectId: 'p-shop' })) as { files: { id: string; kind: string; path: string }[] }
    return { openFile, refused, files }
  }

  it('open: an id that is none of the list and a file gone since are refused, nothing opened', async () => {
    const { openFile, refused, files } = await opener()
    expect(await refused('/etc/passwd')).toMatch(/not one of the Instructions/)
    const profile = files.find((each) => each.kind === 'profile')!
    await rm(profile.path)
    expect(await refused(profile.id)).toMatch(/not one of the Instructions/)
    expect(openFile).not.toHaveBeenCalled()
  })

  // A link to a file needs a privilege on Windows, as in claude-memory-delete.test.ts.
  it.skipIf(process.platform === 'win32')('open: a link to something not Markdown is refused, nothing opened', async () => {
    const { openFile, refused, files } = await opener()
    // AGENTS.md of api now links to an app bundle: listed by its name, never handed to the system to open.
    const api = files.find((each) => each.path === join(fixture, 'shop', 'api', 'AGENTS.md'))!
    await rm(api.path)
    const bundle = await file(join(fixture, 'Tool.app'), '#!/bin/sh\n')
    await symlink(bundle, api.path)
    expect(await refused(api.id)).toMatch(/not a Markdown file/)
    expect(openFile).not.toHaveBeenCalled()
  })

  it('open: the system’s refusal to open the file comes back as the reason', async () => {
    const places = await project()
    const handlers = projectInstructionsHandlers({ places: async () => places, openFile: async () => 'no app opens it' })
    const { files } = (await call(handlers, 'projectInstructions.list', { projectId: 'p-shop' })) as { files: { id: string }[] }
    const handler = handlers.find((each) => each.channel.name === 'projectInstructions.open')!
    await expect(handler.handle({ projectId: 'p-shop', id: files[0]!.id } as never, { event: {} as never })).rejects.toThrow('no app opens it')
  })
})
