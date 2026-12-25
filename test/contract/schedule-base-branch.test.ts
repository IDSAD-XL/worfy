// The branch a scheduled run in a Project of one repository starts from (worfy-polish ticket 430; the Amendment of ADR-0118
// of 2026-12-25), with real git: `worktree.base` of the Profile, here `develop`, in place of the default branch `main`.
// The runs, the store and the approval policy are the real ones; the Session is a stand-in that the test ends.
// - The run starts from the branch as origin has it now; without the network from the one of the clone. Nothing named: the
//   default branch, as before. A Schedule accepted before the ticket needs nothing new.
// - A branch the server does not have, and a Profile that cannot be read, are an Error: no run on another branch.
// - A push to that branch is refused at once, as one to the default branch is, after a restart of worfy too.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openScheduleApproval } from '../../src/main/schedules/approval'
import { gitRun, gitWorktrees, ScheduledRuns, type RunSession, type RunSessionStart, type RunStarted } from '../../src/main/schedules/run'
import { consentHolds, ScheduleStore } from '../../src/main/schedules/store'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Schedule } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'

/** 07:40 in Berlin on 4 December 2026: 06:40 UTC. */
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)

let scratch: string
let origin: string
let project: string
let store: ScheduleStore
let schedule: Schedule
/** What the Profile names. */
let named: () => Promise<string | null>
let starts: RunSessionStart[]

class FakeSession implements RunSession {
  readonly nodeId = 'node-1'
  listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  sessionId = (): string => 'session-1'
  observe = (listener: (sessionId: string, event: AgentEvent) => void): (() => void) => {
    this.listener = listener
    return () => (this.listener = null)
  }
  giveBack = (): Promise<void> => Promise.resolve()
  close = (): Promise<void> => Promise.resolve()
  interrupt = (): Promise<void> => Promise.resolve()
}

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'global-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_PARAMETERS: '', XDG_CONFIG_HOME: undefined })
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const commit = (cwd: string, file: string): string => {
  writeFileSync(join(cwd, file), 'x\n')
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', file)
  return git(cwd, 'rev-parse', 'HEAD')
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-430-')))
  origin = join(scratch, 'origin')
  project = join(scratch, 'shop')
  mkdirSync(join(scratch, 'data'))
  writeFileSync(join(scratch, 'global-config'), '[user]\n\tname = demo\n\temail = demo@example.invalid\n')
  mkdirSync(origin)
  git(origin, 'init', '-q', '-b', 'main')
  commit(origin, 'a.txt')
  git(origin, 'branch', 'develop')
  git(scratch, 'clone', '-q', origin, project)
  // Both branches move on after the clone: the base of a run is what a fetch brings.
  commit(origin, 'on-main.txt')
  git(origin, 'checkout', '-q', 'develop')
  commit(origin, 'on-develop.txt')
  git(origin, 'checkout', '-q', 'main')
  store = new ScheduleStore(join(scratch, 'data', 'schedules'), { now: () => PLANNED - 60_000 })
  schedule = store.create(
    {
      name: 'Nightly audit',
      projectId: 'shop-0001',
      vendor: 'claude',
      model: 'claude-opus-5-6',
      modelAlias: null,
      prompt: 'Audit.',
      rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' },
      limits: 'global',
    },
    { kind: 'form' },
  )
  named = () => Promise.resolve('develop')
  starts = []
})

afterEach(() => {
  removeTestTree(scratch)
})

const runs = (): ScheduledRuns =>
  new ScheduledRuns({
    store,
    project: () => ({ name: 'shop', root: project }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: (each, model) => consentHolds(each, model),
    mayStart: () => ({ ok: true }),
    worktrees: gitWorktrees({ git: gitRun(gitEnv()), noHooks: join(scratch, 'data', 'no-hooks'), log: () => undefined }),
    baseBranch: () => named(),
    worktreeInUse: () => Promise.resolve(null),
    approval: ({ projectId: _projectId, ...run }) =>
      openScheduleApproval({
        ...run,
        dataDir: join(scratch, 'data'),
        harnessHome: null,
        shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() },
        gitEnv: gitEnv(),
        sessions: { list: () => [] },
        mode: () => 'on',
      }),
    startSession: (start) => {
      starts.push(start)
      return Promise.resolve(new FakeSession())
    },
    attention: { raise: () => undefined, resolve: () => undefined },
    notify: () => undefined,
    now: () => PLANNED,
    log: () => undefined,
  })

const start = (): Promise<RunStarted> => runs().start(schedule.id, 'scheduled', PLANNED)
const tip = (branch: string): string => git(origin, 'rev-parse', `refs/heads/${branch}`)
/** What the hook on a push is told of a push of the run to `branch`. */
const push = async (launch: SessionLaunch | undefined, cwd: string, branch: string): Promise<string | undefined> => {
  const approval = launch?.approval
  return (await approval?.judgePush?.({ tool: 'Bash', input: { command: `git push origin HEAD:${branch}` } }, { cwd, scratchpad: null, sessionId: 'session-1', started: approval.environment() }))?.answer
}

describe('a run in a Project whose Profile names worktree.base', () => {
  it('starts from that branch as origin has it now, and its line says which', async () => {
    const { line } = await start()
    expect(line).toMatchObject({ outcome: null, base: tip('develop'), baseBranch: 'develop' })
    expect(line.offline).toBeUndefined()
    expect(existsSync(join(line.worktree ?? '', 'on-develop.txt'))).toBe(true)
    expect(store.history(schedule.id)[0]).toEqual(line)
    expect(starts).toHaveLength(1)
  })

  it('a Schedule accepted before this version does the same: its record is as it was, and its consent holds', async () => {
    const file = join(scratch, 'data', 'schedules', 'schedules.json')
    const before = readFileSync(file, 'utf8')
    expect(before).not.toMatch(/baseBranch|develop/u)
    store = new ScheduleStore(join(scratch, 'data', 'schedules'), { now: () => PLANNED - 60_000 })
    expect(store.stateOf(store.get(schedule.id))).toBe('Active')
    expect((await start()).line).toMatchObject({ outcome: null, base: tip('develop') })
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('a Profile that names none leaves the default branch, and the line names none', async () => {
    named = () => Promise.resolve(null)
    const { line } = await start()
    expect(line).toMatchObject({ outcome: null, base: tip('main') })
    expect(line.baseBranch).toBeUndefined()
  })

  it('a branch the server does not have is an Error with its name, though the clone has one and the server another default', async () => {
    git(project, 'branch', 'gone', 'origin/main')
    git(project, 'update-ref', 'refs/remotes/origin/gone', 'origin/main')
    named = () => Promise.resolve('gone')
    const { line } = await start()
    expect(line.outcome).toEqual({ kind: 'error', reason: 'The worktree could not be made: origin has no branch gone, which worktree.base of the Profile names' })
    expect(line.worktree).toBeNull()
    expect(git(project, 'for-each-ref', 'refs/heads/schedule/')).toBe('')
    expect(starts).toEqual([])
  })

  it('a Profile that could not be read is an Error with the reason: no run on a branch it may not name', async () => {
    named = () => Promise.reject(new Error('profile.json is broken'))
    expect((await start()).line.outcome).toEqual({ kind: 'error', reason: 'The worktree could not be made: profile.json is broken' })
    expect(starts).toEqual([])
  })

  it('without the network starts from that branch of the clone: the local one, else the last one fetched', async () => {
    git(project, 'remote', 'set-url', 'origin', join(scratch, 'nowhere'))
    const fetched = git(project, 'rev-parse', 'refs/remotes/origin/develop')
    expect((await start()).line).toMatchObject({ outcome: null, offline: true, base: fetched, baseBranch: 'develop' })
    git(project, 'checkout', '-q', 'develop')
    const local = commit(project, 'local.txt')
    git(project, 'checkout', '-q', 'main')
    expect((await start()).line).toMatchObject({ outcome: null, offline: true, base: local })
    named = () => Promise.resolve('never-fetched')
    expect((await start()).line.outcome).toMatchObject({ kind: 'error', reason: expect.stringContaining('never-fetched') as unknown })
  })

  it('a clone of the single branch main gets the branch from the server, not an old local one of its name', async () => {
    git(project, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
    git(project, 'update-ref', '-d', 'refs/remotes/origin/develop')
    git(project, 'branch', 'develop', 'main')
    expect((await start()).line).toMatchObject({ outcome: null, base: tip('develop') })
    expect(git(project, 'rev-parse', 'develop')).toBe(git(project, 'rev-parse', 'main'))
  })

  it('refuses a push to that branch at once, as one to the default branch, after a restart too; any other waits for the owner', async () => {
    const { line } = await start()
    const cwd = line.worktree ?? ''
    const answers = async (launch: SessionLaunch | undefined): Promise<(string | undefined)[]> => Promise.all(['develop', 'main', 'release'].map((branch) => push(launch, cwd, branch)))
    expect(await answers(starts[0]?.launch)).toEqual(['refuse', 'refuse', 'ask'])
    // worfy restarts: another process, which has only the line. The Profile may be unreadable by then.
    named = () => Promise.reject(new Error('asked again'))
    let launch: SessionLaunch | undefined
    const continued = await runs().afterRestart(schedule.id, store.history(schedule.id)[0]!, (given) => {
      launch = given
      return Promise.resolve(new FakeSession())
    })
    expect(continued.line.outcome).toBeNull()
    expect(await answers(launch)).toEqual(['refuse', 'refuse', 'ask'])
  })
})
