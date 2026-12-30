// The lines of a run over several repositories (worfy-polish ticket 342): the record, what an older line and an older
// worfy read of it, the PRs, each on its own repository, and what the Profile's answer means for a start. No git: the worktrees are only named (with real git:
// test/contract/schedule-several-repositories.test.ts).
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { profileRepositories, readBaseBranch, readProfileRepositories } from '../../src/main/schedules/repositories'
import { githubOfRuns, notePullRequests } from '../../src/main/schedules/run'
import { ScheduleStore } from '../../src/main/schedules/store'
import { basePlaces } from '../../src/main/workflow/main-ref'
import { HarnessScriptStartError } from '../../src/main/workflow/profile'
import { scheduledRunSchema, type ScheduledRun, type ScheduleFields } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

const SHOP = 'shop-0000000a'
const RUN = '00000000-0000-4000-8000-000000000001'
const FOLDER = '/projects/shop/.claude/worktrees/schedule-audit-20261204-0740'
const BRANCH = 'schedule/audit/2026-12-04-0740'
const BASE = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const API_PR = 'https://github.com/example/api/pull/7'
const WEB_PR = 'https://github.com/example/web/pull/9'

/** A line as a build before the ticket wrote it. */
const old = {
  id: RUN,
  plannedAt: 1,
  kind: 'scheduled',
  startedAt: 1,
  endedAt: 2,
  outcome: { kind: 'done' },
  sessionId: 's',
  nodeId: 'n',
  worktree: FOLDER,
  branch: BRANCH,
  base: BASE,
  offline: true,
  pr: null,
} satisfies ScheduledRun

const several: ScheduledRun = {
  ...old,
  repositories: [
    { repository: 'api', worktree: `${FOLDER}/api`, branch: BRANCH, base: BASE, pr: null },
    { repository: 'apps/web', worktree: `${FOLDER}/apps/web`, branch: BRANCH, base: BASE, offline: true, pr: null },
  ],
}
delete several.base

let scratch: string
let store: ScheduleStore
let id: string

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worfy-342-lines-'))
  store = new ScheduleStore(scratch)
  const fields: ScheduleFields = {
    name: 'audit',
    projectId: SHOP,
    vendor: 'claude',
    model: 'a-model',
    modelAlias: null,
    prompt: 'Audit.',
    rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-12-01T07:40', timeZone: 'Europe/Berlin' },
    limits: 'global',
  }
  id = store.create(fields, { kind: 'form' }).id
})

afterEach(() => {
  removeTestTree(scratch)
})

const only = (): ScheduledRun => store.history(id)[0]!
/** The GitHub repositories of the Project's two. */
const github = (repository: string): string | null => ({ api: 'example/api', 'apps/web': 'Example/Web' })[repository] ?? null

describe('the record of a run over several repositories', () => {
  it('a line of a build before it reads as it was written, without a list', () => {
    expect(scheduledRunSchema.parse(old)).toEqual(old)
    store.putRun(id, old)
    expect(only()).toEqual(old)
  })

  it('reads back as written; a build before it reads the folder and the branch, and no base to act on', () => {
    store.putRun(id, several)
    expect(only()).toEqual(several)
    const read = scheduledRunSchema.omit({ repositories: true }).parse(several)
    expect(read).toMatchObject({ worktree: FOLDER, branch: BRANCH, offline: true })
    expect(read).not.toHaveProperty('repositories')
    expect(read.base).toBeUndefined()
  })

  it('the repositories of a run belong to the Project it went in (worfy-polish ticket 465)', async () => {
    store.putRun(id, { ...several, projectId: 'docs-0000000b' })
    const asked: string[] = []
    const remotes = (folders: readonly string[]): Promise<readonly string[]> => (asked.push(...folders), Promise.resolve([]))
    await githubOfRuns(store, { id: SHOP, root: scratch }, remotes)
    expect(asked).toEqual([])
    notePullRequests(store, SHOP, [{ headRefName: BRANCH, url: WEB_PR, repo: 'example/web' }], github)
    expect(only().pr).toBeNull()
    notePullRequests(store, 'docs-0000000b', [{ headRefName: BRANCH, url: WEB_PR, repo: 'example/web' }], github)
    expect(only().pr).toBe(WEB_PR)
  })

  it('a PR put on a repository meanwhile stays when the run writes the line again without it', () => {
    store.putRun(id, several)
    notePullRequests(store, SHOP, [{ headRefName: BRANCH, url: WEB_PR, repo: 'example/web' }], github)
    store.putRun(id, { ...several, endedAt: 3 })
    expect(only()).toMatchObject({ endedAt: 3, pr: WEB_PR })
    expect(only().repositories?.map(({ pr }) => pr)).toEqual([null, WEB_PR])
  })
})

describe('the PRs of a run over several repositories', () => {
  it('each goes on the repository it was opened in, though the branches share one name; the line keeps the first', () => {
    store.putRun(id, several)
    notePullRequests(store, SHOP, [{ headRefName: BRANCH, url: WEB_PR, repo: 'example/web' }], github)
    expect(only().repositories?.map(({ pr }) => pr)).toEqual([null, WEB_PR])
    expect(only().pr).toBe(WEB_PR)
    notePullRequests(store, SHOP, [{ headRefName: BRANCH, url: API_PR, repo: 'example/api' }], github)
    expect(only().repositories?.map(({ pr }) => pr)).toEqual([API_PR, WEB_PR])
    expect(only().pr).toBe(WEB_PR)
  })

  it('one of another repository, of an unknown one, on a branch that went or without https is not written', () => {
    store.putRun(id, { ...several, repositories: [{ ...several.repositories![0]!, worktree: null, branch: null }, several.repositories![1]!] })
    const before = only()
    notePullRequests(
      store,
      SHOP,
      [
        { headRefName: BRANCH, url: 'https://github.com/example/docs/pull/1', repo: 'example/docs' },
        { headRefName: BRANCH, url: API_PR, repo: 'example/api' },
        { headRefName: BRANCH, url: 'http://github.com/example/web/pull/9', repo: 'example/web' },
        { headRefName: 'schedule/audit/other', url: WEB_PR, repo: 'example/web' },
      ],
      github,
    )
    // Without the origins nothing tells whose the PR is.
    notePullRequests(store, SHOP, [{ headRefName: BRANCH, url: WEB_PR, repo: 'example/web' }])
    expect(only()).toEqual(before)
  })
})

describe('the GitHub repositories of the runs that wait for a PR (githubOfRuns)', () => {
  it('are asked for only those, by their folders in the Project; one that is gone or has no GitHub origin has none', async () => {
    const root = join(scratch, 'shop')
    for (const place of ['api', 'apps/web', 'docs', 'infra']) mkdirSync(join(root, ...place.split('/'), '.git'), { recursive: true })
    const [api, web] = several.repositories!
    store.putRun(id, {
      ...several,
      repositories: [api!, web!, { ...api!, repository: 'docs', pr: API_PR }, { ...api!, repository: 'infra', branch: null }, { ...api!, repository: 'gone' }],
    })
    const asked: string[] = []
    const names: Record<string, string[]> = { api: ['example/api'], [join('apps', 'web')]: [] }
    const of = await githubOfRuns(store, { id: SHOP, root }, (folders) => {
      asked.push(...folders)
      return Promise.resolve(folders.flatMap((folder) => names[relative(root, folder)] ?? []))
    })
    expect(asked).toEqual([join(root, 'api'), join(root, 'apps', 'web')])
    expect(['api', 'apps/web', 'docs', 'gone'].map(of)).toEqual(['example/api', null, null, null])
    // Another Project's lines are not its.
    asked.length = 0
    await githubOfRuns(store, { id: 'other-0000000b', root }, () => Promise.reject(new Error('asked')))
    expect(asked).toEqual([])
  })
})

describe('the script a run reads them with (readProfileRepositories)', () => {
  const answer = { code: 0, signal: null, stdout: JSON.stringify({ _resolved: { mode: 'full', workflow_folder: '/projects/shop', workspace: '/projects/shop', repos: [{ name: 'api', path: '/projects/shop/api' }] } }), stderr: '' }
  const read = (...results: (Partial<typeof answer> | Error)[]) => {
    const calls: unknown[] = []
    const listed = readProfileRepositories('/projects/shop', '/claude-home', (fresh) => Promise.resolve({ PATH: fresh ? 'fresh' : 'kept' }), (home, env) => (cwd, args) => {
      const result = results[calls.length]!
      calls.push([home, env['PATH'], cwd, args])
      return result instanceof Error ? Promise.reject(result) : Promise.resolve({ ...answer, ...result })
    })
    return listed.then((repositories) => ({ repositories, calls }))
  }

  it('is that of the Harness, in the Project folder, with the environment of the scripts, taken anew once when it has no node', async () => {
    const args = ['-C', '/projects/shop', '--json']
    expect(await read({ code: 127 }, {})).toEqual({
      repositories: { ok: true, paths: ['/projects/shop/api'] },
      calls: [['/claude-home', 'kept', '/projects/shop', args], ['/claude-home', 'fresh', '/projects/shop', args]],
    })
  })

  it('no script to run is a failed read, a folder in no Project is not', async () => {
    const missing = new HarnessScriptStartError('ENOENT', 'no Harness script at /claude-home/bin/profile')
    expect((await read(missing)).repositories).toEqual({ ok: false, none: false, reason: 'the profile script could not be run: no Harness script at /claude-home/bin/profile' })
    expect((await read({ code: 3 })).repositories).toMatchObject({ ok: false, none: true })
  })
})

describe('the branch a run in one repository starts from (basePlaces, readBaseBranch, worfy-polish 430)', () => {
  const answer = (worktree: unknown) => ({ code: 0, signal: null, stdout: JSON.stringify({ worktree, _resolved: { mode: 'full', workflow_folder: '/projects/shop', workspace: null, repos: [{ name: 'shop', path: '/projects/shop' }] } }), stderr: '' })
  const read = (...results: (Partial<ReturnType<typeof answer>> | Error)[]) => {
    const environments: unknown[] = []
    return {
      environments,
      branch: readBaseBranch('/projects/shop', '/claude-home', (fresh) => Promise.resolve({ PATH: fresh ? 'fresh' : 'kept' }), (_home, env) => () => {
        const result = results[environments.length]!
        environments.push(env['PATH'])
        return result instanceof Error ? Promise.reject(result) : Promise.resolve({ ...answer({}), ...result })
      }),
    }
  }

  it('it is what worktree.base says, as it is written', async () => {
    expect(await read(answer({ base: 'origin/develop' })).branch).toBe('origin/develop')
    expect(await read(answer({ base: ' upstream/dev ' })).branch).toBe('upstream/dev')
  })

  it.each<[string, string[]]>([
    ['origin/develop', ['origin develop']],
    ['develop', ['origin develop']],
    ['refs/heads/develop', ['origin develop']],
    ['refs/remotes/origin/release/2.0', ['origin release/2.0']],
    // Without a remote of that name it is a branch like any other.
    ['release/2.0', ['origin release/2.0']],
    ['upstream/dev', ['origin upstream/dev', 'upstream dev']],
    ['team/fork/dev', ['origin team/fork/dev', 'team/fork dev']],
    // Written in full there is one reading.
    ['refs/remotes/upstream/dev', ['upstream dev']],
    ['refs/heads/upstream/dev', ['origin upstream/dev']],
    ['origin/upstream/dev', ['origin upstream/dev']],
    ['upstream/', ['origin upstream/']],
  ])('worktree.base %s stands for %j, in this order', (base, places) => {
    expect(basePlaces(base, ['origin', 'team', 'team/fork', 'upstream']).map((place) => `${place?.remote} ${place?.branch}`)).toEqual(places)
  })

  it.each([[{}], [{ base: '' }], [{ base: null }], [{ base: 'origin/' }], [null]])('a Profile with the worktree %j names none', async (worktree) => {
    expect(await read(answer(worktree)).branch).toBeNull()
  })

  it('there is none without a Profile, and without a Harness', async () => {
    expect(await read({ code: 3 }).branch).toBeNull()
    expect(await read(new HarnessScriptStartError('ENOENT', 'no Harness script at /claude-home/bin/profile')).branch).toBeNull()
  })

  it('a Profile that could not be read is an error, never the default branch; the environment is taken anew once', async () => {
    await expect(read({ code: 1, stderr: 'profile: profile.json is broken' }).branch).rejects.toThrow(/could not be read: .*profile\.json is broken/u)
    const second = read({ code: 127 }, answer({ base: 'origin/develop' }))
    expect(await second.branch).toBe('origin/develop')
    expect(second.environments).toEqual(['kept', 'fresh'])
  })
})

describe('how src/main/schedules/app.ts wires a run over several repositories, read from its source', () => {
  const code = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'schedules', 'app.ts'), 'utf8').replace(/\s+/gu, ' ')

  it('the repositories are those of its Profile, by the environment of the scripts, taken anew when asked', () => {
    expect(code).toContain("const projectRepositories = (root: string): Promise<ListedRepositories> => readProfileRepositories(root, claudeHome(), (fresh) => harnessScriptEnv(fresh ? { fresh: 'always' } : {}))")
    expect(code).toContain('const appSeveral = (): ReturnType<typeof severalWorktrees> => severalWorktrees({ git: appWorktrees(), listed: projectRepositories })')
    expect(code).toContain('several: appSeveral(),')
  })

  it('a run in one repository gets the branch of its Profile, by the same environment (worfy-polish 430)', () => {
    expect(code).toContain("const projectBaseBranch = (root: string): Promise<string | null> => readBaseBranch(root, claudeHome(), (fresh) => harnessScriptEnv(fresh ? { fresh: 'always' } : {}))")
    expect(code).toContain('baseBranch: projectBaseBranch,')
  })

  it('an Accept looks at the Project by the same parts as a run (worfy-polish 343)', () => {
    expect(code).toContain('schedulePlace(appWorktrees(), appSeveral(), project.root)')
  })

  it('the policy gets them with the run, and a PR of the inbox the GitHub repositories of the runs', () => {
    expect(code).toContain('approval: async ({ projectId, ...run }) => openScheduleApproval({ ...run,')
    expect(code).toContain('await githubOfRuns(scheduleStore(), { id: projectId, root }, remoteRepos)')
    expect(code).toContain('notePullRequests(scheduleStore(), projectId, pulls, github, viewer)')
  })
})

describe('the repositories the Profile names (profileRepositories)', () => {
  type Answer = Awaited<ReturnType<Parameters<typeof profileRepositories>[0]>>
  const named = { ok: true, profile: { mode: 'full', workflowFolder: '/projects/shop', workspace: '/projects/shop', repos: [{ name: 'api', path: '/projects/shop/api' }] } } satisfies Answer
  const read = (...answers: Answer[]) => {
    const asked: boolean[] = []
    return { asked, list: () => profileRepositories((fresh) => (asked.push(fresh), Promise.resolve(answers[asked.length - 1]!))) }
  }

  it('are their folders; no Profile is told from a failed read', async () => {
    expect(await read(named).list()).toEqual({ ok: true, paths: ['/projects/shop/api'] })
    expect(await read({ ok: false, reason: 'exit code 3', miss: 'none' }).list()).toEqual({ ok: false, none: true, reason: 'exit code 3' })
    const failed = read({ ok: false, reason: 'exit code 1', miss: 'failed', environment: false })
    expect(await failed.list()).toEqual({ ok: false, none: false, reason: 'exit code 1' })
    expect(failed.asked).toEqual([false])
  })

  it('a failure of the environment is asked once more over a fresh one', async () => {
    const miss = { ok: false, reason: 'no node', miss: 'failed', environment: true } satisfies Answer
    const second = read(miss, named)
    expect(await second.list()).toEqual({ ok: true, paths: ['/projects/shop/api'] })
    expect(second.asked).toEqual([false, true])
    expect(await read(miss, miss).list()).toEqual({ ok: false, none: false, reason: 'no node' })
  })
})
