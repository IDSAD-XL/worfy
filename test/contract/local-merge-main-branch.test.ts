// A Ticket without a PR merged into a main branch that is not `main` (worfy-polish ticket 500): `worktree.base` of the
// Profile names `master`, the Ticket is merged there by a local merge, and both readers of a Ticket's life see it — Run
// history (src/main/flight-recorder/service.ts) and the Ticket's path (src/main/flight-recorder/ticket-path-reader.ts).
// A Profile whose `worktree.base` is a branch of another remote, or that has none, is read by the branches there are (ticket 503).
// The repository is a real one in a temporary folder; gh is not asked, and nothing here reaches GitHub.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FlightRecorder, type RunProfile } from '../../src/main/flight-recorder/service'
import { TicketPathReader } from '../../src/main/flight-recorder/ticket-path-reader'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'

const T = (hhmm: string): string => `2026-12-01T${hhmm}:00.000Z`
const PROFILE: RunProfile = { name: 'shop', mode: 'full', finish: 'local-green', pipeline: DEFAULT_PIPELINE, account: null, accountReason: null, crossMachineGate: null, reason: null }

let dir: string
let repo: string
const git = (at: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', ...args], {
    cwd: repo,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-local-merge-')))
  vi.stubEnv('HOME', dir)
  vi.stubEnv('USERPROFILE', dir)
  vi.stubEnv('XDG_CONFIG_HOME', dir)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  repo = join(dir, 'project')
  mkdirSync(repo)
  git(T('09:00'), 'init', '-q', '-b', 'master')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git(T('09:00'), 'add', '-A')
  git(T('09:00'), 'commit', '-q', '-m', 'Code')
  git(T('10:05'), 'checkout', '-q', '-b', 'e/01')
  writeFileSync(join(repo, 'b.txt'), 'b\n')
  git(T('10:20'), 'add', '-A')
  git(T('10:20'), 'commit', '-q', '-m', 'feat: b')
  git(T('10:40'), 'commit', '-q', '--allow-empty', '-m', 'gate: VERIFIED')
  git(T('10:50'), 'checkout', '-q', 'master')
  git(T('11:00'), 'merge', '-q', '--ff-only', 'e/01')
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

const noGithub = (): Promise<string> => Promise.reject(new Error('gh is not asked for a Project without PRs'))

describe('a Ticket without a PR merged into `master`', () => {
  /** When the Stage «Gate & merge» of e/01 ended in Run history; null — it goes on, or never began. */
  const mergedInRun = async (profile: RunProfile): Promise<string | null> => {
    const data = join(dir, 'data')
    const run = makeRunId(new Date(T('10:00')), 'abcdef')
    const line = (at: string, kind: string, fields: Record<string, unknown> = {}): string => formatJournalLine({ at: T(at), run, project: 'p', epic: 'e', kind, ...fields } as JournalEvent)
    mkdirSync(join(data, 'autopilot'), { recursive: true })
    writeFileSync(
      join(data, 'autopilot', `${run}.jsonl`),
      [line('10:00', 'run-started'), line('10:01', 'wave-started', { wave: 1, tickets: ['01'] }), line('10:02', 'ticket-status', { ticket: '01', state: 'claimed' }), line('12:00', 'run-stopped', { reason: 'stopped' })].join(''),
    )
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: join(dir, 'claude') }, harnessHome: join(dir, 'harness'), projectRoot: () => repo, profile: () => Promise.resolve(profile), gh: noGithub, running: () => false })
    const { timeline } = await recorder.view('p', run)
    const stage = timeline.spans.find((span) => span.kind === 'stage' && span.name.includes('Gate & merge') && span.outcome === 'ok')
    return stage === undefined ? null : new Date(stage.until).toISOString()
  }

  /** When the merge took e/01 out of «Gate & merge» in the Ticket's path; null — it did not. */
  const mergedInPath = async (profile: RunProfile): Promise<string | null> => {
    const reader = new TicketPathReader({
      projectRoot: () => repo,
      profile: () => Promise.resolve(profile),
      gh: noGithub,
      tickets: () => Promise.resolve([]),
      harnessHome: join(dir, 'harness'),
      now: () => Date.parse(T('12:00')),
    })
    const state = await reader.read('p', { epic: 'e', num: 1, state: 'work', branch: null, statusAt: T('10:02') })
    if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
    const end = state.path.attempts.find((attempt) => attempt.stages.includes('gate-merge'))?.end ?? null
    return end === null ? null : new Date(end).toISOString()
  }

  it('Run history: the Stage «Gate & merge» ends with the merge into the main branch the Profile names', async () => {
    expect(await mergedInRun({ ...PROFILE, mainBranch: 'master' })).toBe(T('11:00'))
    // A branch this repository does not have.
    expect(await mergedInRun({ ...PROFILE, mainBranch: 'trunk' })).toBeNull()
  })

  it('the path of the Ticket ends «Gate & merge» with it too', async () => {
    expect(await mergedInPath({ ...PROFILE, mainBranch: 'master' })).toBe(T('11:00'))
    expect(await mergedInPath({ ...PROFILE, mainBranch: 'trunk' })).toBeNull()
  })

  it('a Profile that names no main branch: `main`, or `master` in a repository without it; one that names `main` means it (worfy-polish ticket 503)', async () => {
    expect(await mergedInRun(PROFILE)).toBe(T('11:00'))
    expect(await mergedInPath(PROFILE)).toBe(T('11:00'))
    // As the Harness preflight: `master` stands in only for a base nobody named.
    expect(await mergedInRun({ ...PROFILE, mainBranch: 'main' })).toBeNull()
    expect(await mergedInPath({ ...PROFILE, mainBranch: 'main' })).toBeNull()
    git(T('11:10'), 'branch', '-q', 'main', 'master~2')
    expect(await mergedInRun(PROFILE)).toBeNull()
  })

  it('the path reads the status changes of the Ticket from the branch the Profile names (worfy-polish ticket 509)', async () => {
    git(T('09:30'), 'checkout', '-q', '-b', 'trunk', 'master~2')
    mkdirSync(join(repo, '.scratch', 'e', 'issues'), { recursive: true })
    for (const [at, status] of [['09:40', 'open'], ['09:50', 'claimed']] as const) {
      writeFileSync(join(repo, '.scratch', 'e', 'issues', '01-one.md'), `# 01\n\nStatus: ${status}\n`)
      git(T(at), 'add', '-A')
      git(T(at), 'commit', '-q', '-m', `docs: 01 ${status}`)
    }
    git(T('09:55'), 'checkout', '-q', 'master')
    // The Tickets root is there, without the file.
    mkdirSync(join(repo, '.scratch'), { recursive: true })
    const reader = (mainBranch: string): TicketPathReader =>
      new TicketPathReader({ projectRoot: () => repo, profile: () => Promise.resolve({ ...PROFILE, mainBranch }), gh: noGithub, tickets: () => Promise.resolve([]), harnessHome: join(dir, 'harness'), now: () => Date.parse(T('12:00')) })
    const begins = async (mainBranch: string): Promise<string | null> => {
      const state = await reader(mainBranch).read('p', { epic: 'e', num: 1, state: 'work', branch: null, statusAt: T('10:02') })
      if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
      const start = state.path.attempts[0]?.start ?? null
      return start === null ? null : new Date(start).toISOString()
    }
    expect(await begins('trunk')).toBe(T('09:50'))
    // Merged locally, so the claim nobody has pushed counts.
    git(T('09:56'), 'remote', 'add', 'origin', join(dir, 'nowhere.git'))
    git(T('09:56'), 'update-ref', 'refs/remotes/origin/trunk', 'trunk~1')
    expect(await begins('trunk')).toBe(T('09:50'))
    // No claim there: the path begins with the first commit of the Ticket's branch.
    expect(await begins('master')).toBe(T('10:20'))
  })

  it('the Profile of the app gives `worktree.base` as it is written: its remote is told from a branch by the repository alone (worfy-polish ticket 509)', async () => {
    const profile = { name: 'shop', mode: 'full', finish: 'local-green', mainBranch: 'upstream/master', pipeline: DEFAULT_PIPELINE, pipelineReason: null }
    vi.doMock('../../src/main/workflow/profile', async (original) => ({
      ...(await original<object>()),
      readPipelineProfile: () => Promise.resolve({ ok: true, profile }),
      readGithubAccount: () => Promise.resolve({ account: null, reason: null }),
      accountUnreadReason: () => null,
    }))
    vi.doMock('../../src/main/github/gate-queue', async (original) => ({ ...(await original<object>()), readCrossMachineGate: () => Promise.resolve({ gate: null }) }))
    vi.doMock('../../src/main/harness/script-env', async (original) => ({ ...(await original<object>()), harnessScriptEnv: () => Promise.resolve({}) }))
    try {
      const { appProfile } = await import('../../src/main/ipc/runs')
      expect(await appProfile(repo)).toMatchObject({ name: 'shop', mainBranch: 'upstream/master' })
    } finally {
      vi.doUnmock('../../src/main/workflow/profile')
      vi.doUnmock('../../src/main/github/gate-queue')
      vi.doUnmock('../../src/main/harness/script-env')
    }
  })

  it('a main branch of another remote: the local branch of its name, unless one has the whole name (worfy-polish ticket 503)', async () => {
    const profile = { ...PROFILE, mainBranch: 'upstream/master' }
    // No such remote: `upstream/master` is a name like any other.
    expect(await mergedInRun(profile)).toBeNull()
    git(T('11:10'), 'remote', 'add', 'upstream', join(dir, 'nowhere.git'))
    expect(await mergedInRun(profile)).toBe(T('11:00'))
    expect(await mergedInPath(profile)).toBe(T('11:00'))
    git(T('11:10'), 'branch', '-q', 'upstream/master', 'master~2')
    expect(await mergedInRun(profile)).toBeNull()
  })
})
