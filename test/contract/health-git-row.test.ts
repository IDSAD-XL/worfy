// The rows `git` and `git identity` of Health while the license of Xcode stops git (worfy-polish ticket 593): the first
// reader of worfy that meets the refusal has the rows checked again, so does the first answer of git after it and each
// focus of a window meanwhile. git is a stand-in that answers with the words of macOS and exit code 69; the real git of
// Xcode and xcodebuild are never called.
import type { ChildProcess, ExecFileOptions } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Check } from '../../src/shared/ipc/first-run'
import { XCODE_LICENSE_COMMAND } from '../../src/shared/health/xcode-license'

const LICENSE = "You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' from within a Terminal window to review and agree to the Xcode and Apple SDKs license.\n"

const git = vi.hoisted(() => ({ answer: { code: 0, stdout: '', stderr: '' }, calls: 0 }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<object>()),
  execFile: (file: string, args: readonly string[], _options: ExecFileOptions, done: (error: Error | null, stdout: string, stderr: string) => void): ChildProcess => {
    if (file !== 'git') throw new Error(`${file} is not for this test`)
    git.calls += 1
    const { code, stdout, stderr } = git.answer
    // As Node words the failure of a program: the command line, then what it wrote.
    const error = code === 0 ? null : Object.assign(new Error(`Command failed: git ${args.join(' ')}\n${stderr}`), { code })
    queueMicrotask(() => done(error, stdout, stderr))
    return {} as ChildProcess
  },
}))

// The setup of the tests has loaded the fetch already, with the real child_process.
vi.resetModules()
const { followGitRows } = await import('../../src/main/first-run/git-row')
const { HealthReports } = await import('../../src/main/first-run/health-reports')
const { onXcodeLicense } = await import('../../src/main/git/xcode-license')
const { gitFetch } = await import('../../src/main/workflow/fetch')
const { runGit } = await import('../../src/main/workflow/main-ref')
const { ticketWorktrees } = await import('../../src/main/workflow/reader')

const WORKS = { code: 0, stdout: '', stderr: '' }
const REFUSES = { code: 69, stdout: '', stderr: LICENSE }

const rowOf = (id: 'git' | 'git-identity', stopped: boolean): Check => ({
  id,
  group: 'Command-line tools',
  title: id,
  status: !stopped ? 'ok' : id === 'git' ? 'fail' : 'warn',
  severity: id === 'git' ? 'critical' : 'non-critical',
  detail: '',
  hint: '',
  command: stopped && id === 'git' ? XCODE_LICENSE_COMMAND : null,
  actions: [],
})

let checked: string[]
let health: InstanceType<typeof HealthReports>
let focus: () => void
let stop: () => void
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const status = () => health.current()?.checks.map((check) => check.status)

beforeEach(() => {
  git.answer = WORKS
  checked = []
  health = new HealthReports()
  ;({ focus } = followGitRows(
    health,
    (id) => {
      checked.push(id)
      return Promise.resolve(rowOf(id, git.answer.code === 69))
    },
    (listener) => (stop = onXcodeLicense(listener)),
  ))
  health.setChecks({ checks: [rowOf('git', false), rowOf('git-identity', false)], checkedAt: '2026-12-30T10:00:00.000Z' }, health.begin())
})
afterEach(async () => {
  stop()
  // The note is of the whole process: the next test begins with a git that works.
  git.answer = WORKS
  await runGit('/project', ['status'])
})

/** The readers of worfy that ask git all the time. */
const READERS: Record<string, () => Promise<unknown>> = {
  'the main branch of a Project': () => runGit('/project', ['rev-parse', 'HEAD']),
  'the worktrees of a Project': () => ticketWorktrees('/project'),
  'the fetch of the main branch': () => gitFetch(() => Promise.resolve({}))('/project', 'main', new AbortController().signal),
}

describe('the git rows of Health and the license of Xcode', () => {
  it.each(Object.keys(READERS))('%s meets the refusal: the rows are checked once, and again once git answers', async (name) => {
    const read = READERS[name]!
    git.answer = REFUSES
    await read().catch(() => undefined)
    await read().catch(() => undefined)
    await settle()
    expect([status(), checked]).toEqual([['fail', 'warn'], ['git', 'git-identity']])
    git.answer = WORKS
    // The next question of a reader, which asks all the time (the fetch may run another git: the test below).
    await runGit('/project', ['rev-parse', 'HEAD'])
    await settle()
    expect([status(), checked.length]).toEqual([['ok', 'ok'], 4])
  })

  it('a fetch that works by another git of the terminal does not end the refusal: the readers hear when their own git answers', async () => {
    git.answer = REFUSES
    await runGit('/project', ['status']).catch(() => undefined)
    await settle()
    // The fetch runs by the PATH of the terminal: a git of Homebrew needs no license of Xcode.
    git.answer = WORKS
    await READERS['the fetch of the main branch']!()
    await settle()
    expect(checked).toHaveLength(2)
    // The person has accepted the license in a terminal of worfy: no focus comes, the next reader ends it.
    await runGit('/project', ['status'])
    await settle()
    expect([status(), checked.length]).toEqual([['ok', 'ok'], 4])
  })

  it('another failure of git, and its answers while nothing is wrong, check nothing', async () => {
    git.answer = { code: 128, stdout: '', stderr: 'fatal: not a git repository\n' }
    await runGit('/project', ['status']).catch(() => undefined)
    git.answer = WORKS
    await runGit('/project', ['status'])
    await settle()
    expect(checked).toEqual([])
  })

  it('another failure after the refusal is not taken for a git that works', async () => {
    git.answer = REFUSES
    await runGit('/project', ['status']).catch(() => undefined)
    await settle()
    git.answer = { code: 128, stdout: '', stderr: 'fatal: not a git repository\n' }
    await runGit('/project', ['status']).catch(() => undefined)
    await settle()
    expect(checked).toHaveLength(2)
  })

  it('the focus of a window checks the rows at once while the license stops git, and only then', async () => {
    focus()
    await settle()
    expect(checked).toEqual([])
    git.answer = REFUSES
    await runGit('/project', ['status']).catch(() => undefined)
    await settle()
    git.answer = WORKS
    focus()
    await settle()
    expect([status(), checked.length]).toEqual([['ok', 'ok'], 4])
    focus()
    await settle()
    expect(checked).toHaveLength(4)
  })
})
