// The lines of a run over several repositories (worfy-polish ticket 342): the record, what an older line and an older
// worfy read of it, the PRs, each on its own repository, and what the Profile's answer means for a start. No git: the worktrees are only named (with real git:
// test/contract/schedule-several-repositories.test.ts).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { profileRepositories } from '../../src/main/schedules/repositories'
import { notePullRequests } from '../../src/main/schedules/run'
import { ScheduleStore } from '../../src/main/schedules/store'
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
