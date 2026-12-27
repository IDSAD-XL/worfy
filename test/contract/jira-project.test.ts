// The Jira files of a Project (worfy-jira ticket 01), over the real list of Projects (src/main/projects/store.ts): Start
// work writes nothing into the repository (ADR-0005), and "Remove from list" deletes `jira/`. A folder that Windows holds
// open is played by a removeTree that refuses its path.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpToolResult } from '../../src/main/vendors/mcp'
import { JiraLinks } from '../../src/main/jira/link'
import { ProjectStore } from '../../src/main/projects/store'
import { SITE, startFakeJira, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'

const mocks = vi.hoisted(() => ({ held: new Set<string>() }))
vi.mock('../../src/main/storage/remove', async (original) => {
  const real = await original<typeof import('../../src/main/storage/remove')>()
  return {
    ...real,
    removeTree: (path: string) => {
      if (mocks.held.has(path)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      real.removeTree(path)
    },
  }
})

const INTEGRATION = '00000000-0000-4000-8000-000000000001'

let root: string
let repo: string
let jira: FakeJira
let projects: ProjectStore

/** A list of Projects read anew from the disk, as after a restart. */
const reopened = (): ProjectStore =>
  new ProjectStore(
    join(root, 'data'),
    (args) => (args.includes('--show-toplevel') ? Promise.resolve(args[1] ?? '') : args.includes('--git-common-dir') ? Promise.resolve(join(args[1] ?? '', '.git')) : Promise.reject(new Error('not asked here'))),
    () => Promise.resolve(null),
  )

async function added(folder = repo): Promise<string> {
  const result = await projects.add(folder)
  if (result.status !== 'added') throw new Error(result.reason)
  return result.project.id
}

async function startWork(id: string): Promise<void> {
  const links = new JiraLinks({
    dataDir: (each) => (projects.find(each) === undefined ? undefined : projects.dataDir(each)),
    integrations: () => [{ id: INTEGRATION, service: 'atlassian', label: 'Jira', transport: { kind: 'http', url: jira.url }, auth: 'bearer', headerName: null, signIn: null, onIn: 'all' }],
    entries: () => [],
    // The answers of the fake without a connection: the way to it is jira-link.test.ts's.
    request: async (_id, tool, args) => ({ ok: true, result: (await jira.reply(tool, args)) as unknown as McpToolResult }),
    changed: () => undefined,
    now: () => new Date('2026-12-27T10:00:00.000Z'),
  })
  const screen = await links.startWork(id, '10056', `${SITE.url}/browse/ST-1`)
  expect(screen.state).toEqual({ kind: 'ready' })
}

const jiraDir = (id: string): string => join(root, 'data', id, 'jira')
const left = (): unknown => (JSON.parse(readFileSync(join(root, 'data', 'projects.json'), 'utf8')) as { jiraLeft?: unknown }).jiraLeft

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-project-')))
  repo = join(root, 'shop')
  mkdirSync(join(repo, '.git'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), 'shop\n')
  jira = await startFakeJira()
  projects = reopened()
  mocks.held.clear()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  mocks.held.clear()
  await jira.close()
  removeTestTree(root)
})

describe('the Jira files of a Project', () => {
  it('Start work writes into the data folder and nothing into the repository', async () => {
    const id = await added()
    await startWork(id)
    expect(readdirSync(repo, { recursive: true }).map(String).sort()).toEqual(['.git', 'README.md'])
    expect(readdirSync(jiraDir(id)).sort()).toEqual(['epics', 'settings.json'])
  })

  it('"Remove from list" deletes jira/ and leaves the rest of the data folder and the other Projects', async () => {
    const id = await added()
    const other = join(root, 'other')
    mkdirSync(join(other, '.git'), { recursive: true })
    const second = await added(other)
    await startWork(id)
    await startWork(second)
    projects.remove(id)
    expect(existsSync(jiraDir(id))).toBe(false)
    expect(existsSync(join(root, 'data', id, 'settings.json'))).toBe(true)
    expect(existsSync(join(jiraDir(second), 'epics', '10056', 'snapshot.json'))).toBe(true)
    expect(left()).toBeUndefined()
  })

  it('a folder held open: the Project leaves the list, and the next start deletes the folder', async () => {
    const id = await added()
    await startWork(id)
    mocks.held.add(jiraDir(id))
    projects.remove(id)
    expect(projects.list()).toEqual([])
    expect(existsSync(jiraDir(id))).toBe(true)
    expect(left()).toEqual([id])
    // Still held at the next start: remembered on.
    projects = reopened()
    expect(projects.list()).toEqual([])
    expect(existsSync(jiraDir(id))).toBe(true)
    mocks.held.clear()
    projects = reopened()
    expect(projects.list()).toEqual([])
    expect(existsSync(jiraDir(id))).toBe(false)
  })

  it('a Project added again starts without the old Jira files, and its new ones are never taken for left ones', async () => {
    const id = await added()
    await startWork(id)
    mocks.held.add(jiraDir(id))
    projects.remove(id)
    mocks.held.clear()
    expect(await added()).toBe(id)
    expect(existsSync(jiraDir(id))).toBe(false)
    expect(left()).toBeUndefined()
    await startWork(id)
    // Even a list that still names it: the Project is in the list.
    const list = join(root, 'data', 'projects.json')
    writeFileSync(list, JSON.stringify({ ...(JSON.parse(readFileSync(list, 'utf8')) as object), jiraLeft: [id] }))
    projects = reopened()
    expect(projects.list()).toHaveLength(1)
    expect(existsSync(join(jiraDir(id), 'epics', '10056', 'link.json'))).toBe(true)
  })
})
