// What an Accept asks of a Project in the running app (acceptProject and placeOfProject of src/main/schedules/app.ts,
// worfy-polish ticket 343): the real wiring over real git. The list of Projects and the login shell's environment are
// stand-ins; the repositories a Profile names are test/contract/schedule-several-repositories.test.ts. And the Project's
// private skills in the same wiring (worfy-polish ticket 369): their names for an Accept, their folder for a run, both
// read by the Project's own folder; the Profile folder is a stand-in. And the reviews a run of the app starts (worfy-polish
// ticket 372): gh is a stand-in that notes the token it was called with.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScheduledRunDeps } from '../../src/main/schedules/run'
import type { ProfileFolder } from '../../src/main/workflow/profile'
import { NEEDS_COMMIT } from '../../src/shared/schedules/acceptance'
import { removeTestTree } from '../remove'

const world = vi.hoisted(() => ({ root: '', env: {} as NodeJS.ProcessEnv, profile: { dir: null, reason: 'no Profile' } as ProfileFolder, asked: [] as string[], account: null as string | null, deps: null as ScheduledRunDeps | null }))
vi.mock('electron', () => ({ app: { getPath: () => world.root, on: () => undefined, isPackaged: false }, BrowserWindow: { getAllWindows: () => [] }, Notification: {}, ipcMain: {}, powerSaveBlocker: {}, powerMonitor: {}, shell: {} }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: world.env }) }))
vi.mock('../../src/main/projects/store', async (original) => ({
  ...(await original<object>()),
  projectStore: () => ({ find: (id: string) => (id === 'shop-0001' ? { id, name: 'shop', path: join(world.root, 'shop') } : undefined) }),
}))

vi.mock('../../src/main/workflow/profile', async (original) => ({
  ...(await original<object>()),
  readProfileFolder: ({ root }: { root: string }) => (world.asked.push(root), Promise.resolve(world.profile)),
  readGithubAccount: () => Promise.resolve({ account: world.account, reason: null }),
}))
vi.mock('../../src/main/schedules/run', async (original) => ({
  ...(await original<object>()),
  ScheduledRuns: class {
    constructor(deps: ScheduledRunDeps) {
      world.deps = deps
    }
  },
}))

const { acceptProject, appScheduledRuns, placeOfProject } = await import('../../src/main/schedules/app')

// The app keeps the gh it found first for as long as it runs, so the stand-in has one folder for the whole file.
const ghFolder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-372-gh-')))
afterAll(() => removeTestTree(ghFolder))

beforeEach(() => {
  world.root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-343-')))
  world.env = { ...process.env, GIT_CONFIG_GLOBAL: join(world.root, 'global-config'), GIT_CONFIG_NOSYSTEM: '1' }
  mkdirSync(join(world.root, 'shop'))
  world.profile = { dir: null, reason: 'no Profile' }
  world.asked = []
})

afterEach(() => {
  removeTestTree(world.root)
})

const git = (...args: string[]): void => void execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: join(world.root, 'shop'), env: world.env, stdio: 'ignore' })

it('an Accept hears what main finds in the folder of the Project: no commit yet, then a repository a run can take', async () => {
  git('init', '-q')
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: false, error: NEEDS_COMMIT } })
  expect(await placeOfProject('shop-0001')).toEqual({ ok: false, error: NEEDS_COMMIT })
  git('commit', '-q', '--allow-empty', '-m', 'first')
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: true, repositories: [] } })
})

it("an Accept is told the names of the Project's private skills, and a run of the app gets their folder; both are read by the Project's folder", async () => {
  git('init', '-q')
  const skill = join(world.root, 'profile', 'state', 'human-review', '.claude', 'skills', 'human-review')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: human-review\ndescription: x\n---\n')
  world.profile = { dir: join(world.root, 'profile'), reason: null }
  // No run can work there yet: its skills are nobody's business.
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: false, error: NEEDS_COMMIT } })
  git('commit', '-q', '--allow-empty', '-m', 'first')
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: true, repositories: [], skills: ['human-review'] } })
  appScheduledRuns()
  const root = join(world.root, 'shop')
  world.asked = []
  expect(await world.deps?.skills?.(root)).toEqual({ folder: join(world.root, 'profile', 'state', 'human-review'), names: ['human-review'], failed: null })
  expect(world.asked).toEqual([root])
  // A Profile that cannot be read refuses no Accept.
  world.profile = { dir: null, reason: 'profile failed with exit code 1', failed: true }
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: true, repositories: [] } })
})

it("a review a run of the app starts is read on GitHub as the Project's account, in the repositories of the Project's folder (worfy-polish 372)", async () => {
  git('init', '-q')
  git('remote', 'add', 'origin', 'https://github.com/example-org/shop.git')
  world.profile = { dir: join(world.root, 'profile'), reason: null }
  world.account = 'team-account'
  // gh: prints a token for the account, and notes the token each other call came with.
  const gh = join(ghFolder, 'gh.mjs')
  const log = join(ghFolder, 'gh.log')
  writeFileSync(log, '')
  const answer = { data: { viewer: { login: 'team-account' }, repository: { nameWithOwner: 'example-org/shop', pullRequest: { state: 'OPEN', author: { login: 'colleague' }, headRefOid: 'a'.repeat(40) } } } }
  writeFileSync(
    gh,
    `#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs'\nconst args = process.argv.slice(2)\nif (args[0] === 'auth') process.stdout.write('token-of-' + args[3] + '\\n')\nelse {\n  appendFileSync(${JSON.stringify(log)}, (process.env.GH_TOKEN ?? 'none') + ' ' + args[0] + ' ' + args[1] + '\\n')\n  process.stdout.write(${JSON.stringify(JSON.stringify(answer))})\n}\n`,
  )
  chmodSync(gh, 0o755)
  vi.stubEnv('WORFY_GH', gh)
  try {
    appScheduledRuns()
    const root = join(world.root, 'shop')
    const lines: unknown[] = []
    const reviews = world.deps!.reviews!({ id: 'run-1', projectId: 'shop-0001', root, sessionId: () => 'session-1', earlier: () => [], changed: (reviews) => lines.push(reviews) }, [])
    expect(await reviews.start('example-org/shop#41')).toContain('The review draft of example-org/shop#41 is open in worfy.')
    expect(readFileSync(log, 'utf8')).toBe('token-of-team-account api graphql\n')
    expect(JSON.parse(readFileSync(join(world.root, 'profile', 'state', 'pr-review', 'example-org-shop-41.json'), 'utf8'))).toMatchObject({ startedOn: 'a'.repeat(40), agent: { run: 'run-1', state: 'writing' } })
    await expect(reviews.start('other-org/shop#1')).rejects.toThrow('not a repository of this Project')
    await reviews.end('stopped')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('a Project this Machine does not list has no place', async () => {
  expect(await acceptProject('elsewhere-0001')).toBeUndefined()
  await expect(placeOfProject('elsewhere-0001')).rejects.toThrow('Project not found')
})
