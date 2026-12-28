// A scheduled run in a Project over several repositories (worfy-polish ticket 342; the Amendments of ADR-0118, item 7,
// ADR-0005 and ADR-0098 of 2026-12-23), with real git: a Project folder that is no repository and holds two, `api` and
// `apps/web`, each with an `origin` of its own next to it. The runs, their store and their approval policy are the real
// ones; the Session is a stand-in that the test ends.
// - One worktree and one branch in each repository, under the run's folder, which holds no `.git`; one name for all; a
//   name taken in one is taken for all; the base, the fetch and `offline` are each repository's own.
// - All or nothing: a repository that is refused or fails leaves nothing of the run, and nothing of anybody else goes.
// - After the run the clean worktrees go with their branches, the others stay; Remove worktree takes each that is left,
//   and one that refuses does not hide the rest.
// - What an Accept asks (schedulePlace, worfy-polish ticket 343) is what a run then finds: the same repositories, or a
//   reason that names the one that is missing.
// - A restart continues the run only with every worktree in place, and with its temporary files (worfy-polish 446).
// - A Session of a person in any of the run's folders keeps them all at its end (worfy-polish 446).
// - The Project's instructions reach the run's folder for Codex, which looks no further up without a `.git`.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openScheduleApproval, removeScheduleTemp, scheduleTempsDir, sweepScheduleTemps } from '../../src/main/schedules/approval'
import { ServerFailed } from '../../src/main/schedules/reach'
import { schedulePlace, severalWorktrees, type ListedRepositories } from '../../src/main/schedules/repositories'
import { gitRun, gitWorktrees, removeKeptWorktree, ScheduledRuns, type RunSession, type RunSessionStart, type RunStarted } from '../../src/main/schedules/run'
import type { AgentEvent } from '../../src/shared/agent/events'
import { INSIDE_ANOTHER, NEEDS_COMMIT, NEEDS_GIT, type SchedulePlace } from '../../src/shared/schedules/acceptance'
import { scheduledRunSchema, type Schedule, type ScheduledRun } from '../../src/shared/schedules/schedule'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'

/** 07:40 in Berlin on 4 December 2026: 06:40 UTC. */
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const SCHEDULE_ID = '0b5f2d1c-7a3e-4c8b-9d6f-1e2a3b4c5d6e'
const NAMED = 'schedule/nightly-audit/2026-12-04-0740'
const FOLDER = 'schedule-nightly-audit-20261204-0740'

let scratch: string
let project: string
let api: string
let web: string
/** What the Profile answers. */
let listed: ListedRepositories
/** The lines of the history as the store holds them, by their id. */
let lines: Map<string, ScheduledRun>
let paused: number
let starts: RunSessionStart[]
let session: FakeSession
let gitCalls: string[][]
/** The repositories whose fetch fails, and with what. */
let failing: Map<string, Error>
/** Whether worfy quits. */
let departing: boolean
/** The folders a live Session works in besides the run's own. */
let liveIn: string[]

class FakeSession implements RunSession {
  readonly nodeId = 'node-1'
  private listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  sessionId = (): string => 'session-1'
  observe = (listener: (sessionId: string, event: AgentEvent) => void): (() => void) => {
    this.listener = listener
    return () => (this.listener = null)
  }
  giveBack = (): Promise<void> => Promise.resolve()
  close = (): Promise<void> => Promise.resolve()
  interrupt = (): Promise<void> => Promise.resolve()
  /** The Session closes under the run, as worfy quits. */
  quit(): void {
    this.listener?.('session-1', { type: 'state', at: PLANNED, state: 'closed', error: null } as AgentEvent)
  }
  /** The turn ends, and the run with it. */
  end(): void {
    this.listener?.('session-1', { type: 'result', at: PLANNED, isError: false, error: null, interrupted: false } as AgentEvent)
  }
}

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'global-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_PARAMETERS: '', XDG_CONFIG_HOME: undefined })
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const commit = (cwd: string, file: string, text = 'x\n'): string => {
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', file)
  return git(cwd, 'rev-parse', 'HEAD')
}

/** A repository at `<project>/<place>` with an origin that has a commit the clone did not fetch yet. */
function repository(place: string, branch: string): string {
  const origin = join(scratch, `origin-${place.replaceAll('/', '-')}`)
  mkdirSync(origin)
  git(origin, 'init', '-q', '-b', branch)
  commit(origin, 'a.txt')
  const clone = join(project, ...place.split('/'))
  mkdirSync(dirname(clone), { recursive: true })
  git(scratch, 'clone', '-q', origin, clone)
  commit(origin, 'b.txt')
  return clone
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-342-')))
  project = join(scratch, 'shop')
  mkdirSync(project)
  mkdirSync(join(scratch, 'data'))
  writeFileSync(join(scratch, 'global-config'), '[user]\n\tname = demo\n\temail = demo@example.invalid\n')
  api = repository('api', 'main')
  web = repository('apps/web', 'develop')
  listed = { ok: true, paths: [api, web] }
  lines = new Map()
  paused = 0
  starts = []
  session = new FakeSession()
  gitCalls = []
  failing = new Map()
  departing = false
  liveIn = []
})

afterEach(() => {
  removeTestTree(scratch)
})

const schedule = (vendor: VendorId = 'claude'): Schedule =>
  ({
    id: SCHEDULE_ID,
    name: 'Nightly audit',
    projectId: 'shop-0001',
    vendor,
    model: 'a-model',
    modelAlias: null,
    prompt: 'Audit both.',
    rule: { timeZone: 'Europe/Berlin' },
    limits: 'global',
    slug: 'nightly-audit',
    handledUntil: PLANNED,
    paused: null,
    consent: { fingerprint: 'f', acceptedAt: 0, from: { kind: 'form' } },
  }) as unknown as Schedule

const worktrees = () => {
  const run = gitRun(gitEnv())
  return gitWorktrees({ git: (cwd, args) => (gitCalls.push([...args]), run(cwd, args)), noHooks: join(scratch, 'data', 'no-hooks'), log: () => undefined })
}
/** The store: every line goes through the schema, as the real one writes it. */
const store = {
  get: () => schedule(),
  history: () => [...lines.values()],
  putRun: (_id: string, run: ScheduledRun) => void lines.set(run.id, scheduledRunSchema.parse(run)),
  pause: () => (paused++, schedule()),
  dropConsent: () => schedule(),
}

function runs(vendor: VendorId = 'claude'): ScheduledRuns {
  const real = worktrees()
  const made: typeof real = {
    ...real,
    startOf: (root) => {
      const failure = failing.get(root)
      return failure === undefined ? real.startOf(root) : Promise.reject(failure)
    },
  }
  return new ScheduledRuns({
    store: { ...store, get: () => schedule(vendor) },
    project: () => ({ name: 'shop', root: project }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: () => true,
    mayStart: () => ({ ok: true }),
    worktrees: made,
    // The `worktree.base` of such a Project is no branch of each repository: each keeps its own default one (worfy-polish 430).
    baseBranch: () => Promise.resolve('main'),
    several: severalWorktrees({ git: made, listed: () => Promise.resolve(listed) }),
    worktreeInUse: () => Promise.resolve(null),
    approval: ({ root, worktree, run, repositories }) =>
      openScheduleApproval({
        root,
        worktree,
        run,
        ...(repositories === undefined ? {} : { repositories }),
        dataDir: join(scratch, 'data'),
        harnessHome: null,
        shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() },
        gitEnv: gitEnv(),
        sessions: { list: () => [] },
        mode: () => 'on',
      }),
    startSession: (start) => {
      starts.push(start)
      return Promise.resolve(session)
    },
    attention: { raise: () => undefined, resolve: () => undefined },
    notify: () => undefined,
    now: () => PLANNED,
    departing: () => departing,
    sessionLiveIn: (path) => liveIn.includes(path),
    removeTemp: (run) => removeScheduleTemp(join(scratch, 'data'), run),
    log: () => undefined,
  })
}

const start = (vendor?: VendorId): Promise<RunStarted> => runs(vendor).start(SCHEDULE_ID, 'scheduled', PLANNED)
const runFolder = (suffix = ''): string => join(project, '.claude', 'worktrees', `${FOLDER}${suffix}`)
const branchesOf = (root: string): string[] => git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split(/\r?\n/)
const worktreesOf = (root: string): number => git(root, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter((line) => line.startsWith('worktree ')).length
/** Nothing of a run is left: no folder, no branch, no worktree git lists. */
function nothingLeft(...roots: string[]): void {
  const folder = join(project, '.claude', 'worktrees')
  expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([])
  for (const root of roots) {
    expect(branchesOf(root).filter((name) => name.startsWith('schedule/')), root).toEqual([])
    expect(worktreesOf(root), root).toBe(1)
  }
}
/** Starts a run, lets the test work in its worktrees, and ends it; the last line. */
async function ran(work: (folder: string) => void = () => undefined, vendor?: VendorId): Promise<ScheduledRun> {
  const { line, ended } = await start(vendor)
  expect(line.outcome).toBeNull()
  work(line.worktree!)
  session.end()
  return ended
}

describe('what a quit and a person leave of a run (worfy-polish 446)', () => {
  /** A run worfy quits under, with a file in its folder for temporary files; that file. */
  async function quitWithDraft(): Promise<{ id: string; draft: string }> {
    const first = runs()
    const { line } = await first.start(SCHEDULE_ID, 'scheduled', PLANNED)
    const draft = join(scheduleTempsDir(join(scratch, 'data')), line.id, 'draft.json')
    writeFileSync(draft, '{"comments":[]}')
    departing = true
    session.quit()
    await vi.waitFor(() => expect(first.running(SCHEDULE_ID)).toBe(false))
    departing = false
    session = new FakeSession()
    // The next start of worfy, in its order: the sweep, then the run.
    await sweepScheduleTemps(join(scratch, 'data'), { list: () => [schedule()], history: store.history })
    return { id: line.id, draft }
  }

  it('the temporary files of a run that goes on after a quit are there, and go at its end', async () => {
    const { id, draft } = await quitWithDraft()
    const { line, ended } = await runs().afterRestart(SCHEDULE_ID, lines.get(id)!, () => Promise.resolve(session))
    expect(line.outcome).toBeNull()
    expect(readFileSync(draft, 'utf8')).toBe('{"comments":[]}')
    session.end()
    expect(await ended).toMatchObject({ outcome: { kind: 'done' } })
    expect(existsSync(dirname(draft))).toBe(false)
  })

  it('a run the start after ends as Interrupted leaves no temporary files', async () => {
    const { id, draft } = await quitWithDraft()
    expect((await runs().afterRestart(SCHEDULE_ID, lines.get(id)!, null)).line.outcome).toEqual({ kind: 'interrupted' })
    expect(existsSync(dirname(draft))).toBe(false)
  })

  it('a live Session of a person in one folder of the run keeps every clean worktree and branch', async () => {
    const { line, ended } = await start()
    liveIn = [join(runFolder(), 'api')]
    session.end()
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, worktree: runFolder(), branch: NAMED, repositories: line.repositories })
    for (const { worktree } of line.repositories!) expect(existsSync(join(worktree!, 'a.txt'))).toBe(true)
    expect(branchesOf(api)).toContain(NAMED)
    expect(branchesOf(web)).toContain(NAMED)
  })
})

describe('the worktrees of a run over several repositories', () => {
  it('one in each repository, under the same place in the run\'s folder, on one branch name, from each one\'s own default branch just fetched', async () => {
    const { line } = await start()
    expect(line).toMatchObject({ worktree: runFolder(), branch: NAMED, outcome: null, pr: null })
    // Of an older worfy, which knows the folder alone: without a base it neither continues the run nor removes a branch.
    expect(line.base).toBeUndefined()
    expect(line.offline).toBeUndefined()
    expect(line.repositories).toEqual([
      { repository: 'api', worktree: join(runFolder(), 'api'), branch: NAMED, base: git(join(scratch, 'origin-api'), 'rev-parse', 'HEAD'), pr: null },
      { repository: 'apps/web', worktree: join(runFolder(), 'apps', 'web'), branch: NAMED, base: git(join(scratch, 'origin-apps-web'), 'rev-parse', 'HEAD'), pr: null },
    ])
    for (const { worktree, base } of line.repositories!) {
      expect(git(worktree!, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(NAMED)
      expect(git(worktree!, 'rev-parse', 'HEAD')).toBe(base)
      expect(existsSync(join(worktree!, 'b.txt'))).toBe(true)
      // No upstream: a plain `git push` leads nowhere by itself.
      expect(() => git(worktree!, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow()
    }
    // The run's folder is a plain one: nothing git takes for a repository, in it or above it.
    expect(readdirSync(runFolder()).sort()).toEqual(['api', 'apps'])
    expect(() => git(runFolder(), 'rev-parse', '--git-dir')).toThrow()
    // The Session starts there, with the text as accepted; the checkouts of the Project stay where they were.
    expect(starts).toMatchObject([{ cwd: runFolder(), text: 'Audit both.' }])
    expect(git(api, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(git(web, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('develop')
    expect(lines.get(line.id)).toEqual(line)
  })

  it('the branch the Profile names is none of theirs: each starts from its own default branch, and the line names none (worfy-polish 430)', async () => {
    git(join(scratch, 'origin-apps-web'), 'branch', 'main', 'HEAD~1')
    const { line } = await start()
    expect(line.baseBranch).toBeUndefined()
    expect(line.repositories?.map(({ base }) => base)).toEqual(['origin-api', 'origin-apps-web'].map((origin) => git(join(scratch, origin), 'rev-parse', 'HEAD')))
  })

  it('a failure of the server of one is the server\'s, unless another repository fails by itself: that one is named (worfy-polish 430)', async () => {
    failing.set(web, new ServerFailed('develop could not be fetched from origin: 503'))
    expect((await start()).line.outcome).toEqual({ kind: 'error', reason: 'The worktrees could not be made: apps/web: develop could not be fetched from origin: 503', server: true })
    failing.set(api, new ServerFailed('main could not be fetched from origin: 503'))
    expect((await start()).line.outcome).toMatchObject({ server: true })
    failing.set(web, new Error('develop could not be fetched from origin: 403'))
    expect((await start()).line.outcome).toEqual({ kind: 'error', reason: 'The worktrees could not be made: apps/web: develop could not be fetched from origin: 403' })
  })

  it('a branch taken in one repository is taken for all, and stays as it was', async () => {
    git(web, 'branch', NAMED)
    const { line } = await start()
    expect(line).toMatchObject({ worktree: runFolder('-2'), branch: `${NAMED}-2` })
    expect(line.repositories?.map(({ branch }) => branch)).toEqual([`${NAMED}-2`, `${NAMED}-2`])
    expect(branchesOf(api)).toEqual(['main', `${NAMED}-2`])
    expect(branchesOf(web)).toEqual(['develop', NAMED, `${NAMED}-2`])
    expect(existsSync(runFolder())).toBe(false)
  })

  it('a folder of the name, and a worktree git still lists there, are taken too', async () => {
    mkdirSync(runFolder(), { recursive: true })
    git(api, 'worktree', 'add', '-q', '-b', 'other', join(runFolder('-2'), 'api'))
    removeTestTree(runFolder('-2'))
    const { line } = await start()
    expect(line).toMatchObject({ worktree: runFolder('-3'), branch: `${NAMED}-3` })
    expect(readdirSync(runFolder())).toEqual([])
    expect(existsSync(runFolder('-2'))).toBe(false)
    expect(branchesOf(api)).toEqual(['main', 'other', `${NAMED}-3`])
  })

  it('one without the network starts from its own local default branch, and only it is offline', async () => {
    const local = commit(web, 'local.txt')
    git(web, 'remote', 'set-url', 'origin', join(scratch, 'gone'))
    const { line } = await start()
    expect(line).toMatchObject({ outcome: null, offline: true })
    expect(line.repositories?.map(({ offline }) => offline)).toEqual([undefined, true])
    expect(line.repositories?.[1]?.base).toBe(local)
    expect(line.repositories?.[0]?.base).toBe(git(join(scratch, 'origin-api'), 'rev-parse', 'HEAD'))
  })

  it('one whose default branch the server renamed starts from the new one, and none is offline', async () => {
    const origin = join(scratch, 'origin-apps-web')
    git(origin, 'branch', '-m', 'develop', 'trunk')
    const newest = commit(origin, 'c.txt')
    const { line } = await start()
    expect(line.outcome).toBeNull()
    expect(line.offline).toBeUndefined()
    expect(line.repositories?.map(({ base, offline }) => ({ base, offline }))).toEqual([
      { base: git(join(scratch, 'origin-api'), 'rev-parse', 'HEAD'), offline: undefined },
      { base: newest, offline: undefined },
    ])
  })

  it('one whose origin is there and does not say what it has: no run, the line names it and its branch, and nothing is left', async () => {
    mkdirSync(join(scratch, 'empty'))
    git(web, 'remote', 'set-url', 'origin', join(scratch, 'empty'))
    const { line } = await start()
    expect(line.outcome).toEqual({ kind: 'error', reason: expect.stringMatching(/^The worktrees could not be made: apps\/web: .*\bdevelop\b/u) as unknown })
    expect(line).toMatchObject({ worktree: null, branch: null })
    expect(starts).toEqual([])
    nothingLeft(api)
  })

  it('one without git: no run, the line names it, and nothing is left', async () => {
    renameSync(join(web, '.git'), join(scratch, 'moved-git'))
    const { line } = await start()
    expect(line.outcome).toEqual({ kind: 'error', reason: expect.stringContaining('apps/web') as unknown })
    expect(line).toMatchObject({ worktree: null, branch: null })
    expect(line.repositories).toBeUndefined()
    expect(starts).toEqual([])
    nothingLeft(api)
    expect(existsSync(join(web, 'a.txt'))).toBe(true)
  })

  it('a worktree that fails in one repository takes those already made with it, their branches and the folder, and no one else\'s', async () => {
    // A filter the checkout must run, and which fails: as a Git LFS whose program is missing.
    const origin = join(scratch, 'origin-apps-web')
    commit(origin, '.gitattributes', 'a.txt filter=broken\n')
    git(web, 'config', 'filter.broken.smudge', 'false')
    git(web, 'config', 'filter.broken.required', 'true')
    git(api, 'branch', 'schedule/nightly-audit/2026-12-03-0740')
    const { line } = await start()
    expect(line.outcome).toEqual({ kind: 'error', reason: expect.stringMatching(/^The worktrees could not be made: apps\/web: /) as unknown })
    expect(line).toMatchObject({ worktree: null, branch: null })
    expect(starts).toEqual([])
    // The other repository had its worktree by then: made once, and gone.
    expect(gitCalls.filter((args) => args.includes('worktree') && args.includes('add'))).toHaveLength(2)
    expect(branchesOf(api)).toEqual(['main', 'schedule/nightly-audit/2026-12-03-0740'])
    expect(branchesOf(web)).toEqual(['develop'])
    for (const root of [api, web]) expect(worktreesOf(root)).toBe(1)
    expect(readdirSync(join(project, '.claude', 'worktrees'))).toEqual([])
  })

  it('a branch somebody makes between the look and the claim is never the run\'s: the next name, and theirs stays', async () => {
    const theirs = git(web, 'rev-parse', 'HEAD')
    const plain = gitRun(gitEnv())
    let made = false
    const racing = gitWorktrees({
      git: async (cwd, args) => {
        // Right before the run claims its branch in `apps/web`.
        if (!made && cwd === web && args.includes('update-ref')) {
          made = true
          git(web, 'branch', NAMED)
        }
        return plain(cwd, args)
      },
      noHooks: join(scratch, 'data', 'no-hooks'),
      log: () => undefined,
    })
    const several = severalWorktrees({ git: racing, listed: () => Promise.resolve(listed) })
    const found = await several.repositories(project)
    if (!found.ok) throw new Error(found.reason)
    const run = await several.make(project, found.repositories, { path: runFolder(), branch: NAMED }, 'claude')
    expect(made).toBe(true)
    expect(run.branch).toBe(`${NAMED}-2`)
    expect(git(web, 'rev-parse', NAMED)).toBe(theirs)
    expect(branchesOf(api)).toEqual(['main', `${NAMED}-2`])
    expect(existsSync(runFolder())).toBe(false)
  })

  // Links as junctions: Windows makes one without a privilege, the other systems ignore the kind.
  it('refuses a repository outside the Project folder, one through a link, a folder inside a repository, one inside another and one listed twice', async () => {
    const outside = join(scratch, 'outside')
    git(scratch, 'clone', '-q', join(scratch, 'origin-api'), outside)
    symlinkSync(outside, join(project, 'linked'), 'junction')
    symlinkSync(join(project, 'apps'), join(project, 'more'), 'junction')
    mkdirSync(join(api, 'pkg'))
    git(scratch, 'clone', '-q', join(scratch, 'origin-api'), join(api, 'nested'))
    git(api, 'worktree', 'add', '-q', '-b', 'second', join(project, 'api-second'))
    const refused: [string[], RegExp][] = [
      [[api, outside], /outside.*outside the Project folder/],
      [[api, join(project, '..', 'outside')], /outside the Project folder/],
      [[api, join(project, 'linked')], /linked.*link/],
      [[api, join(project, 'more', 'web')], /more\/web.*link/],
      [[join(api, 'pkg'), web], /api\/pkg.*not the top of a git repository/],
      [[api, join(api, 'nested')], /api\/nested.*inside api/],
      [[api, join(project, 'api-second')], /api-second.*same repository as api/],
      [[api, join(project, 'nowhere')], /nowhere/],
    ]
    for (const [paths, reason] of refused) {
      listed = { ok: true, paths }
      const { line } = await start()
      expect(line.outcome, String(reason)).toEqual({ kind: 'error', reason: expect.stringMatching(reason) as unknown })
      expect(line.worktree).toBeNull()
    }
    expect(existsSync(join(project, '.claude'))).toBe(false)
    expect(starts).toEqual([])
    // The same two, spelled through a link above the Project: that link is taken as given.
    symlinkSync(project, join(scratch, 'alias'), 'junction')
    listed = { ok: true, paths: [join(scratch, 'alias', 'api'), join(scratch, 'alias', 'apps', 'web')] }
    expect((await start()).line.repositories?.map(({ repository: name }) => name)).toEqual(['api', 'apps/web'])
  })

  it('without a list the Project is not found, with the reason; a list that could not be read is an Error with its reason', async () => {
    for (const none of [{ ok: false, none: true, reason: 'the folder has no Profile' }, { ok: true, paths: [] }] satisfies ListedRepositories[]) {
      listed = none
      const { line } = await start()
      expect(line.outcome).toEqual({ kind: 'skipped', reason: 'Project not found', detail: expect.stringMatching(none.ok ? /names no repositories/ : /the folder has no Profile/) as unknown })
    }
    expect(paused).toBe(2)
    listed = { ok: false, none: false, reason: 'profile failed with exit code 1' }
    expect((await start()).line.outcome).toEqual({ kind: 'error', reason: expect.stringContaining('profile failed with exit code 1') as unknown })
    // The Profile of a Project of one repository names its own folder: as before the ticket.
    listed = { ok: true, paths: [project] }
    expect((await start()).line.outcome).toEqual({ kind: 'skipped', reason: 'Project not found', detail: `${project} is not a git repository` })
    // One repository without a commit has the same answer, whatever its Profile says or fails with.
    git(project, 'init', '-q')
    for (const each of [{ ok: false, none: false, reason: 'no script' }, { ok: false, none: true, reason: 'no Profile' }] satisfies ListedRepositories[]) {
      listed = each
      expect((await start()).line.outcome).toEqual({ kind: 'skipped', reason: 'Project not found', detail: `${project} is not a git repository` })
    }
    expect(paused).toBe(5)
    paused -= 2
    // Only a Project that is gone or no repository pauses: a failed read passes.
    expect(paused).toBe(3)
    nothingLeft(api, web)
  })
})

describe('where a run would work, as an Accept asks (worfy-polish 343)', () => {
  const place = (root = project): Promise<SchedulePlace> => {
    const made = worktrees()
    return schedulePlace(made, severalWorktrees({ git: made, listed: () => Promise.resolve(listed) }), root)
  }

  it('every repository of the Project by its place, as the run then takes them; the look changes nothing', async () => {
    expect(await place()).toEqual({ ok: true, repositories: ['api', 'apps/web'] })
    nothingLeft(api, web)
    expect((await start()).line.repositories?.map(({ repository: name }) => name)).toEqual(['api', 'apps/web'])
    session.end()
  })

  it('a Project of one repository: its folder, whatever its Profile answers', async () => {
    listed = { ok: false, none: false, reason: 'must not be read' }
    expect(await place(api)).toEqual({ ok: true, repositories: [] })
  })

  it('one that is missing is named, and so is why a run fails there', async () => {
    mkdirSync(join(project, 'docs'))
    git(project, 'init', '-q', join(project, 'empty'))
    for (const [path, reason] of [
      ['docs', 'docs is not the top of a git repository'],
      ['empty', 'empty is not a git repository with a commit'],
      ['nowhere', `nowhere: ${join(project, 'nowhere')} is not there`],
    ] as const) {
      listed = { ok: true, paths: [api, join(project, path), web] }
      expect(await place()).toEqual({ ok: false, error: `A run cannot work in this project: ${reason}.` })
      expect((await start()).line.outcome).toEqual({ kind: 'error', reason: expect.stringContaining(reason) as unknown })
    }
    listed = { ok: false, none: false, reason: 'profile failed with exit code 1.' }
    expect(await place()).toEqual({ ok: false, error: 'A run cannot work in this project: profile failed with exit code 1.' })
  })

  it('no git and no repositories in the Profile: a git repository is what it needs; with one, its first commit', async () => {
    for (const none of [{ ok: false, none: true, reason: 'the folder has no Profile' }, { ok: true, paths: [] }] satisfies ListedRepositories[]) {
      listed = none
      expect(await place()).toEqual({ ok: false, error: NEEDS_GIT })
    }
    git(project, 'init', '-q')
    expect(await place()).toEqual({ ok: false, error: NEEDS_COMMIT })
    commit(project, 'first')
    expect(await place()).toEqual({ ok: true, repositories: [] })
  })

  it('a Project folder inside another repository is no repository of its own, though git answers a branch there', async () => {
    git(scratch, 'init', '-q', '-b', 'main')
    commit(scratch, 'dotfile')
    expect(git(project, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(await place()).toEqual({ ok: true, repositories: ['api', 'apps/web'] })
    listed = { ok: false, none: true, reason: 'the folder has no Profile' }
    expect(await place()).toEqual({ ok: false, error: INSIDE_ANOTHER })
    expect(await place(scratch)).toEqual({ ok: true, repositories: [] })
  })
})

describe('a Project folder that lies in another repository', () => {
  it('as in a home folder kept in git: the run works over the Project\'s own repositories, and the outer one gets no branch', async () => {
    git(scratch, 'init', '-q', '-b', 'main')
    commit(scratch, 'dotfile')
    const { line } = await start()
    expect(line.repositories?.map(({ repository: name }) => name)).toEqual(['api', 'apps/web'])
    expect(branchesOf(scratch)).toEqual(['main'])
    // What git finds from the run's folder is then the outer repository: a push there is not the run's.
    const approval = starts[0]!.launch.approval!
    const judge = (command: string) => approval.judge({ tool: 'Bash', input: { command } }, { cwd: runFolder(), scratchpad: null, sessionId: 's', started: {} })
    expect((await judge('git push')).outcome).toBe('hard-deny')
    expect((await judge('cd api && git push')).outcome).toBe('park')
    session.end()
  })
})

describe('the Project\'s instructions', () => {
  it('reach a Codex run as AGENTS.md in its folder, and go with it; Claude Code reads the Project\'s own above it', async () => {
    writeFileSync(join(project, 'AGENTS.md'), 'Read both.\n')
    writeFileSync(join(project, 'AGENTS.override.md'), 'Read me first.\n')
    const line = await ran((folder) => {
      expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('Read both.\n')
      expect(readFileSync(join(folder, 'AGENTS.override.md'), 'utf8')).toBe('Read me first.\n')
    }, 'codex')
    expect(line).toMatchObject({ outcome: { kind: 'done' }, worktree: null, branch: null })
    nothingLeft(api, web)
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toBe('Read both.\n')
    await ran((folder) => expect(readdirSync(folder).sort()).toEqual(['api', 'apps']))
  })

  it('a Project with a CLAUDE.md alone gives it to Codex as AGENTS.md; a copy the run changed stays with the folder', async () => {
    writeFileSync(join(project, 'CLAUDE.md'), 'The rules.\n')
    const line = await ran((folder) => {
      expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('The rules.\n')
      writeFileSync(join(folder, 'AGENTS.md'), 'My notes.\n')
    }, 'codex')
    expect(line).toMatchObject({ worktree: runFolder(), branch: null })
    expect(readdirSync(runFolder())).toEqual(['AGENTS.md'])
  })
})

describe('after the run', () => {
  const remove = (line: ScheduledRun, live: readonly string[] = []): Promise<ScheduledRun> =>
    removeKeptWorktree({ store, project: () => ({ name: 'shop', root: project }), worktrees: worktrees(), sessionLiveIn: (path) => live.includes(path), messageWaits: () => false, waitsFile: () => '' }, SCHEDULE_ID, line.id)

  it('both clean: the worktrees go with their branches, and the run\'s folder with them', async () => {
    const line = await ran()
    expect(line).toMatchObject({ outcome: { kind: 'done' }, worktree: null, branch: null })
    expect(line.repositories).toMatchObject([
      { repository: 'api', worktree: null, branch: null },
      { repository: 'apps/web', worktree: null, branch: null },
    ])
    nothingLeft(api, web)
    await expect(remove(line)).rejects.toThrow('The run left no worktree')
  })

  it('a policy that cannot be opened is an Error, and the clean worktrees go', async () => {
    writeFileSync(join(scratch, 'data', 'schedule-tmp'), 'in the way\n')
    const { line } = await start()
    expect(line).toMatchObject({ outcome: { kind: 'error', reason: expect.stringMatching(/^The approval policy could not be opened/) as unknown }, worktree: null, branch: null })
    expect(starts).toEqual([])
    nothingLeft(api, web)
  })

  it('one with a change stays with its branch, the clean one goes; Remove worktree takes the rest', async () => {
    const line = await ran((folder) => writeFileSync(join(folder, 'apps', 'web', 'a.txt'), 'changed\n'))
    expect(line).toMatchObject({ worktree: runFolder(), branch: NAMED })
    expect(line.repositories).toMatchObject([
      { worktree: null, branch: null },
      { worktree: join(runFolder(), 'apps', 'web'), branch: NAMED },
    ])
    expect(readdirSync(runFolder())).toEqual(['apps'])
    expect(branchesOf(api)).toEqual(['main'])
    const after = await remove(line)
    expect(after).toMatchObject({ worktree: null, branch: null })
    expect(lines.get(line.id)).toEqual(after)
    nothingLeft(api, web)
  })

  it('two presses of Remove worktree at once remove it once, and the line names no branch that is gone', async () => {
    const line = await ran((folder) => writeFileSync(join(folder, 'api', 'a.txt'), 'changed\n'))
    const [first, second] = await Promise.all([remove(line), remove(line)])
    expect(first).toMatchObject({ worktree: null, branch: null })
    expect(second).toEqual(first)
    expect(lines.get(line.id)).toEqual(first)
    nothingLeft(api, web)
    // Done, it is asked anew.
    await expect(remove(line)).rejects.toThrow('The run left no worktree')
  })

  it('one with a commit stays; Remove worktree takes the worktree and leaves its branch with the commit', async () => {
    let made = ''
    const line = await ran((folder) => (made = commit(join(folder, 'api'), 'work.txt')))
    expect(line.repositories).toMatchObject([{ worktree: join(runFolder(), 'api'), branch: NAMED }, { worktree: null, branch: null }])
    const after = await remove(line)
    expect(after).toMatchObject({ worktree: null, branch: NAMED })
    expect(after.repositories).toMatchObject([{ worktree: null, branch: NAMED }, { worktree: null, branch: null }])
    expect(git(api, 'rev-parse', NAMED)).toBe(made)
    expect(existsSync(runFolder())).toBe(false)
  })

  it('Remove worktree: one that refuses stays and is named, the others go', async () => {
    let lost = ''
    const line = await ran((folder) => {
      const at = join(folder, 'api')
      git(at, 'checkout', '-q', '--detach')
      lost = commit(at, 'work.txt')
      writeFileSync(join(folder, 'apps', 'web', 'new.txt'), 'x\n')
    })
    await expect(remove(line)).rejects.toThrow(/api: .*commits no branch holds/)
    const after = lines.get(line.id)!
    expect(after).toMatchObject({ worktree: runFolder(), branch: NAMED })
    expect(after.repositories).toMatchObject([{ worktree: join(runFolder(), 'api'), branch: NAMED }, { worktree: null, branch: null }])
    expect(git(join(runFolder(), 'api'), 'rev-parse', 'HEAD')).toBe(lost)
    expect(existsSync(join(runFolder(), 'apps'))).toBe(false)
    // Put on a branch, it goes too.
    git(join(runFolder(), 'api'), 'branch', 'kept')
    expect(await remove(after)).toMatchObject({ worktree: null, branch: null })
    expect(git(api, 'rev-parse', 'kept')).toBe(lost)
  })

  it('Remove worktree: a repository that is no longer in the Project is named once', async () => {
    const line = await ran((folder) => writeFileSync(join(folder, 'apps', 'web', 'new.txt'), 'x\n'))
    renameSync(web, join(scratch, 'moved'))
    const said = await remove(line).then(
      () => '',
      (error: unknown) => (error as Error).message,
    )
    expect(said).toContain(`apps/web: ${web} is not there`)
    expect(said.split('apps/web: ')).toHaveLength(2)
  })

  it('a file the run left beside the worktrees keeps the folder; Remove worktree takes it, but never a repository in it', async () => {
    const line = await ran((folder) => writeFileSync(join(folder, 'report.md'), 'x\n'))
    expect(line).toMatchObject({ worktree: runFolder(), branch: null })
    const own = join(runFolder(), 'tools', 'own')
    mkdirSync(own, { recursive: true })
    git(own, 'init', '-q')
    await expect(remove(line)).rejects.toThrow(/tools.own/)
    expect(existsSync(join(runFolder(), 'report.md'))).toBe(true)
    // A bare one too: it has no `.git`.
    removeTestTree(join(runFolder(), 'tools'))
    git(runFolder(), 'clone', '-q', '--bare', api, 'bare')
    await expect(remove(line)).rejects.toThrow(/bare/)
    removeTestTree(join(runFolder(), 'bare'))
    expect(await remove(line)).toMatchObject({ worktree: null, branch: null })
    expect(existsSync(runFolder())).toBe(false)
  })

  it('Remove worktree refuses while a Session works in the run\'s folder or in one of its worktrees, and touches no path the run did not make', async () => {
    const line = await ran((folder) => writeFileSync(join(folder, 'api', 'a.txt'), 'changed\n'))
    for (const live of [runFolder(), join(runFolder(), 'api')]) await expect(remove(line, [live])).rejects.toThrow('A Session still works')
    git(api, 'worktree', 'add', '-q', '-b', 'feature', join(project, '.claude', 'worktrees', 'feature'))
    const [first, second] = line.repositories!
    const forged = [
      { ...first!, worktree: join(project, '.claude', 'worktrees', 'feature') },
      { ...first!, branch: 'main' },
      { ...first!, repository: '../outside' },
    ]
    for (const each of forged) {
      lines.set(line.id, { ...line, repositories: [each, second!] })
      await expect(remove(line), JSON.stringify(each)).rejects.toThrow()
    }
    expect(branchesOf(api)).toEqual(['feature', 'main', NAMED])
    expect(existsSync(join(project, '.claude', 'worktrees', 'feature', 'a.txt'))).toBe(true)
    expect(readFileSync(join(runFolder(), 'api', 'a.txt'), 'utf8')).toBe('changed\n')
  })
})

describe('the spelling of the worktrees', () => {
  const remove = (line: ScheduledRun): Promise<ScheduledRun> =>
    removeKeptWorktree({ store, project: () => ({ name: 'shop', root: project }), worktrees: worktrees(), sessionLiveIn: () => false, messageWaits: () => false, waitsFile: () => '' }, SCHEDULE_ID, line.id)
  /** The checkout of the last repository fails: the worktrees of those before it are taken back. */
  const breakLast = (place: string, root: string): void => {
    commit(join(scratch, `origin-${place.replaceAll('/', '-')}`), '.gitattributes', 'a.txt filter=broken\n')
    git(root, 'config', 'filter.broken.smudge', 'false')
    git(root, 'config', 'filter.broken.required', 'true')
  }

  // A link as a junction: Windows makes one without a privilege, the other systems ignore the kind.
  it('a `.claude` that is a link: what a failed start made goes whole, and Remove worktree takes a kept one', async () => {
    mkdirSync(join(scratch, 'elsewhere'))
    symlinkSync(join(scratch, 'elsewhere'), join(project, '.claude'), 'junction')
    const kept = await ran((folder) => writeFileSync(join(folder, 'api', 'a.txt'), 'changed\n'))
    expect(kept.repositories).toMatchObject([{ worktree: join(runFolder(), 'api'), branch: NAMED }, { worktree: null, branch: null }])
    expect(await remove(kept)).toMatchObject({ worktree: null, branch: null })
    nothingLeft(api, web)
    breakLast('apps/web', web)
    expect((await start()).line).toMatchObject({ outcome: { kind: 'error', reason: expect.stringMatching(/^The worktrees could not be made: apps\/web: /) as unknown }, worktree: null })
    nothingLeft(api, web)
  })

  // A letter and a combining breve: git makes and lists the worktree with the two as one letter.
  it('a repository whose folder name has its accents apart: the same, on a file system that takes both spellings for one', async (context) => {
    const apart = '\u0438\u0306'
    const own = repository(apart, 'main')
    if (!existsSync(join(project, apart.normalize('NFC')))) context.skip()
    listed = { ok: true, paths: [own, web] }
    const kept = await ran((folder) => writeFileSync(join(folder, apart, 'a.txt'), 'changed\n'))
    // The line names the place as the Profile does.
    expect(kept.repositories).toMatchObject([{ repository: apart, worktree: join(runFolder(), apart), branch: NAMED }, { worktree: null, branch: null }])
    expect(await remove(kept)).toMatchObject({ worktree: null, branch: null })
    nothingLeft(own, web)
    breakLast('apps/web', web)
    expect((await start()).line.outcome).toMatchObject({ kind: 'error' })
    nothingLeft(own, web)
  })

  it('a branch never goes while the folder of its worktree is there', async () => {
    const { line } = await start()
    const [first] = line.repositories!
    const place = first!.worktree!
    // git forgot the worktree, its folder stayed.
    renameSync(place, `${place}-aside`)
    git(api, 'worktree', 'prune')
    renameSync(`${place}-aside`, place)
    const kept = { path: place, branch: NAMED, base: first!.base }
    expect(await worktrees().removeKept(api, kept)).toEqual({ branchRemoved: false })
    await expect(worktrees().undo(api, NAMED, first!.base, place)).rejects.toThrow(/stays/)
    expect(branchesOf(api)).toContain(NAMED)
    expect(existsSync(join(place, 'a.txt'))).toBe(true)
  })

  it('Remove worktree does not follow a link put in the place of a worktree or of a folder above it', async () => {
    const line = await ran((folder) => ['api', 'apps/web'].forEach((name) => writeFileSync(join(folder, ...name.split('/'), 'a.txt'), 'changed\n')))
    const theirs = join(scratch, 'theirs')
    git(web, 'worktree', 'add', '-q', '-b', 'feature', join(theirs, 'web'))
    renameSync(join(runFolder(), 'apps'), join(scratch, 'moved-apps'))
    symlinkSync(theirs, join(runFolder(), 'apps'), 'junction')
    await expect(remove(line)).rejects.toThrow(/apps\/web: .*link/)
    expect(existsSync(join(theirs, 'web', 'a.txt'))).toBe(true)
    // The link stays too, and with it the run's folder and its line: on Windows an rmdir would take a junction as the link it is.
    expect(lstatSync(join(runFolder(), 'apps')).isSymbolicLink()).toBe(true)
    expect(lines.get(line.id)).toMatchObject({ worktree: runFolder(), branch: NAMED })
    expect(branchesOf(web)).toEqual(['develop', 'feature', NAMED])
    // Nor one in the place of the run's folder.
    const whole = join(scratch, 'whole')
    git(web, 'worktree', 'add', '-q', '-b', 'more', join(whole, 'apps', 'web'))
    renameSync(runFolder(), join(scratch, 'moved-run'))
    symlinkSync(whole, runFolder(), 'junction')
    await expect(remove(lines.get(line.id)!)).rejects.toThrow(/is a link, not the worktree of the run/)
    expect(existsSync(join(whole, 'apps', 'web', 'a.txt'))).toBe(true)
  })
})

describe('the empty folders between the run\'s folder and its worktrees', () => {
  const remove = (line: ScheduledRun): Promise<ScheduledRun> =>
    removeKeptWorktree({ store, project: () => ({ name: 'shop', root: project }), worktrees: worktrees(), sessionLiveIn: () => false, messageWaits: () => false, waitsFile: () => '' }, SCHEDULE_ID, line.id)

  it('one behind a link is never removed: neither after the run nor by Remove worktree', async () => {
    const core = repository('libs/ui/core', 'main')
    listed = { ok: true, paths: [api, core] }
    const theirs = join(scratch, 'theirs')
    mkdirSync(join(theirs, 'ui'), { recursive: true })
    const line = await ran((folder) => {
      writeFileSync(join(folder, 'api', 'a.txt'), 'changed\n')
      renameSync(join(folder, 'libs'), join(scratch, 'moved-libs'))
      symlinkSync(theirs, join(folder, 'libs'), 'junction')
    })
    const both = (): void => {
      expect(existsSync(join(theirs, 'ui'))).toBe(true)
      expect(lstatSync(join(runFolder(), 'libs')).isSymbolicLink()).toBe(true)
    }
    both()
    await expect(remove(line)).rejects.toThrow(/libs\/ui\/core: .*link/)
    both()
  })
})

describe('a restart in the middle of the run', () => {
  it('a worfy of before the ticket, which reads the line without its list, neither continues the run nor removes anything of it', async () => {
    const { line } = await start()
    const before = { ...line }
    delete before.repositories
    let resumed = 0
    expect((await runs().afterRestart(SCHEDULE_ID, before, () => (resumed++, Promise.resolve(session)))).line.outcome).toEqual({ kind: 'interrupted' })
    expect(resumed).toBe(0)
    // Its Remove worktree: the folder in the Project folder, which is no repository.
    await expect(worktrees().removeKept(project, { path: before.worktree!, branch: before.branch, base: before.base ?? null })).rejects.toThrow()
    for (const root of [api, web]) expect(branchesOf(root)).toContain(NAMED)
    expect(existsSync(join(runFolder(), 'apps', 'web', 'a.txt'))).toBe(true)
  })

  it('continues it with every worktree in place, and cleans them after its end', async () => {
    const { line } = await start()
    const again = await runs().afterRestart(SCHEDULE_ID, line, () => Promise.resolve(session))
    expect(again.line).toMatchObject({ outcome: null, worktree: runFolder(), continuedAt: [PLANNED] })
    session.end()
    expect(await again.ended).toMatchObject({ outcome: { kind: 'done' }, worktree: null, branch: null })
    nothingLeft(api, web)
  })

  // worfy-polish 396: the run was over, and worfy went while git removed its worktrees.
  it('as its worktrees went: the start after takes the rest, the branches too, and nothing is left', async () => {
    const { line } = await start()
    git(api, 'worktree', 'remove', join(runFolder(), 'api'))
    const { line: last } = await runs().afterRestart(SCHEDULE_ID, { ...line, closing: { at: PLANNED, outcome: { kind: 'done' } } }, null)
    expect(last).toMatchObject({ outcome: { kind: 'done' }, worktree: null, branch: null })
    expect(last.repositories?.map(({ worktree, branch }) => [worktree, branch])).toEqual([[null, null], [null, null]])
    nothingLeft(api, web)
  })

  it('as the whole folder went and git still lists one: the folder stays on the line, and Remove worktree ends it', async () => {
    const { line } = await start()
    git(web, 'worktree', 'remove', join(runFolder(), 'apps', 'web'))
    removeTestTree(runFolder())
    const { line: last } = await runs().afterRestart(SCHEDULE_ID, { ...line, closing: { at: PLANNED, outcome: { kind: 'done' } } }, null)
    expect(last).toMatchObject({ worktree: runFolder(), branch: NAMED })
    expect(last.repositories?.map(({ worktree }) => worktree)).toEqual([join(runFolder(), 'api'), null])
    const removed = await removeKeptWorktree({ store, project: () => ({ name: 'shop', root: project }), worktrees: worktrees(), sessionLiveIn: () => false, messageWaits: () => false, waitsFile: () => '' }, SCHEDULE_ID, last.id)
    expect(removed).toMatchObject({ worktree: null, branch: null })
    nothingLeft(api, web)
  })

  it('without one of them it is Interrupted, and the other stays as it is', async () => {
    const { line } = await start()
    removeTestTree(join(runFolder(), 'apps', 'web'))
    let resumed = 0
    const resume = (): Promise<RunSession> => (resumed++, Promise.resolve(session))
    expect((await runs().afterRestart(SCHEDULE_ID, line, resume)).line).toMatchObject({ outcome: { kind: 'interrupted' }, worktree: runFolder(), branch: NAMED })
    // Nor with a line that no longer names one.
    const [first, second] = line.repositories!
    expect((await runs().afterRestart(SCHEDULE_ID, { ...line, repositories: [first!, { ...second!, worktree: null }] }, resume)).line.outcome).toEqual({ kind: 'interrupted' })
    expect(resumed).toBe(0)
    expect(existsSync(join(runFolder(), 'api', 'a.txt'))).toBe(true)
  })
})
