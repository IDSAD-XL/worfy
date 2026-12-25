// What an Accept asks of a Project in the running app (acceptProject and placeOfProject of src/main/schedules/app.ts,
// worfy-polish ticket 343): the real wiring over real git. The list of Projects and the login shell's environment are
// stand-ins; the repositories a Profile names are test/contract/schedule-several-repositories.test.ts. And the Project's
// private skills in the same wiring (worfy-polish ticket 369): their names for an Accept, their folder for a run, both
// read by the Project's own folder; the Profile folder is a stand-in. And the reviews a run of the app starts (worfy-polish
// ticket 372): gh is a stand-in that notes the token it was called with. And that the scheduler hears of a quit from the
// registry of the app's Sessions (worfy-polish ticket 403), that a start removes what old runs left in schedule-tmp, and that
// a run asks that registry who works in its folder (worfy-polish ticket 446).
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScheduledRunDeps } from '../../src/main/schedules/run'
import type { ProfileFolder } from '../../src/main/workflow/profile'
import { NEEDS_COMMIT } from '../../src/shared/schedules/acceptance'
import { removeTestTree } from '../remove'

const world = vi.hoisted(() => ({ root: '', env: {} as NodeJS.ProcessEnv, profile: { dir: null, reason: 'no Profile' } as ProfileFolder, asked: [] as string[], account: null as string | null, repos: [] as string[], deps: null as ScheduledRunDeps | null, recorded: 0 }))
vi.mock('electron', () => ({ app: { getPath: () => world.root, on: () => undefined, isPackaged: false }, BrowserWindow: { getAllWindows: () => [] }, Notification: {}, ipcMain: {}, powerSaveBlocker: {}, powerMonitor: {}, shell: {} }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: world.env }) }))
vi.mock('../../src/main/projects/store', async (original) => ({
  ...(await original<object>()),
  projectStore: () => ({ find: (id: string) => (id === 'shop-0001' ? { id, name: 'shop', path: join(world.root, 'shop') } : undefined) }),
}))

// The layout of a Project of several repositories, when a test names them.
vi.mock('../../src/main/workflow/folder', async (original) => {
  const real = await original<typeof import('../../src/main/workflow/folder')>()
  const get = async (root: string) => {
    const layout = await real.projectLayouts().get(root)
    return world.repos.length === 0 ? layout : { ...layout, repos: world.repos.map((path) => ({ name: basename(path), path })) }
  }
  return { ...real, projectLayouts: () => ({ get }) }
})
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
    recordUnwritten(): void {
      world.recorded += 1
    }
  },
}))

const { acceptProject, appScheduledRuns, placeOfProject, runScheduleNow, startSchedules } = await import('../../src/main/schedules/app')
const { sharedRegistry } = await import('../../src/main/agent/app-registry')
const { scheduleTempsDir } = await import('../../src/main/schedules/approval')
const { dataRoot } = await import('../../src/main/storage/paths')

// The app keeps the gh it found first for as long as it runs, so the stand-in has one folder for the whole file.
const ghFolder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-372-gh-')))
afterAll(() => removeTestTree(ghFolder))

beforeEach(() => {
  world.root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-343-')))
  world.env = { ...process.env, GIT_CONFIG_GLOBAL: join(world.root, 'global-config'), GIT_CONFIG_NOSYSTEM: '1' }
  mkdirSync(join(world.root, 'shop'))
  world.profile = { dir: null, reason: 'no Profile' }
  world.asked = []
  world.repos = []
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
  const answers = join(ghFolder, 'answer.json')
  const answerOf = (repo: string): unknown => ({ data: { viewer: { login: 'team-account' }, repository: { nameWithOwner: repo, pullRequest: { state: 'OPEN', author: { login: 'colleague' }, headRefOid: 'a'.repeat(40) } } } })
  writeFileSync(answers, JSON.stringify(answerOf('example-org/shop')))
  writeFileSync(
    gh,
    `#!/usr/bin/env node\nimport { appendFileSync, readFileSync } from 'node:fs'\nconst args = process.argv.slice(2)\nif (args[0] === 'auth') process.stdout.write('token-of-' + args[3] + '\\n')\nelse {\n  appendFileSync(${JSON.stringify(log)}, (process.env.GH_TOKEN ?? 'none') + ' ' + args[0] + ' ' + args[1] + '\\n')\n  process.stdout.write(readFileSync(${JSON.stringify(answers)}))\n}\n`,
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
    // A Project over several repositories: a run may review in each of them.
    const api = join(root, 'api')
    mkdirSync(api)
    execFileSync('git', ['init', '-q'], { cwd: api, env: world.env })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example-org/api.git'], { cwd: api, env: world.env })
    await expect(reviews.start('example-org/api#7')).rejects.toThrow('not a repository of this Project')
    world.repos = [root, api]
    writeFileSync(answers, JSON.stringify(answerOf('example-org/api')))
    expect(await reviews.start('example-org/api#7')).toContain('The review draft of example-org/api#7 is open in worfy.')
    await reviews.end('stopped')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('a Project this Machine does not list has no place', async () => {
  expect(await acceptProject('elsewhere-0001')).toBeUndefined()
  await expect(placeOfProject('elsewhere-0001')).rejects.toThrow('Project not found')
})

/** The folder for temporary files of a run of the app, in worfy's data folder of the test. */
const leftTemp = (run: string): string => {
  const folder = join(scheduleTempsDir(dataRoot()), run)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'draft'), 'x')
  return folder
}

it("the start of the Schedules removes the temporary files old runs left in worfy's data folder (worfy-polish 446)", async () => {
  const left = leftTemp('3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12')
  const stop = startSchedules({ on: () => undefined })
  try {
    await vi.waitFor(() => expect(existsSync(left)).toBe(false))
  } finally {
    stop()
  }
})

it("a run of the app removes its temporary files there, and asks the app's registry whether a live Session works in its folder (worfy-polish 446)", async () => {
  appScheduledRuns()
  const run = '9c0e7a44-1b2d-4c3e-9f5a-6b7c8d9e0f10'
  const left = leftTemp(run)
  await world.deps!.removeTemp(run)
  expect(existsSync(left)).toBe(false)
  const worktree = join(world.root, 'shop', '.claude', 'worktrees', 'schedule-x')
  const live = vi.spyOn(sharedRegistry(), 'list').mockReturnValue([{ sessionId: 's', cwd: worktree } as never])
  try {
    expect([world.deps!.sessionLiveIn(worktree), world.deps!.sessionLiveIn(join(world.root, 'shop'))]).toEqual([true, false])
  } finally {
    live.mockRestore()
  }
})

it('the scheduler of the app takes nothing once the registry of its Sessions departs: Run now says worfy quits (worfy-polish 403)', async () => {
  const going = vi.spyOn(sharedRegistry(), 'isDeparting').mockReturnValue(false)
  world.recorded = 0
  const stop = startSchedules({ on: () => undefined })
  try {
    await expect(runScheduleNow('no-such-schedule')).rejects.toThrow('No schedule with id')
    going.mockReturnValue(true)
    await expect(runScheduleNow('no-such-schedule')).rejects.toThrow('worfy is quitting')
    expect(world.recorded).toBe(0)
  } finally {
    stop()
    going.mockRestore()
  }
  // As it stops, the ends of runs that wait for the disk get their last try.
  expect(world.recorded).toBe(1)
})
