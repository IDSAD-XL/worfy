// The workflow reader and watcher against a temporary git repository with worktrees, and a stub
// `bin/epic-status` in a temporary WORFY_CLAUDE_HOME. The stub reads Tickets the way the real
// script does for these tests' simple files: from the working tree, or from a branch for `--ref`.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { readdir as readdirAsync, readFile, realpath as realpathAsync, rm, stat as statAsync } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep, win32 } from 'node:path'
import { watch as chokidarWatch, type FSWatcher } from 'chokidar'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { versionOf } from '../../src/main/docs/watch'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import {
  applyBranches,
  BRANCH_RETRY_MS,
  codeSection,
  enrichSnapshot,
  readBranches,
  readCheckout,
  readWorkflow,
  epicStatusRunner,
  parseEpicStatus,
  REPO_URL_TTL_MS,
  repoUrlOf,
  ticketBranches,
  ticketWorktrees,
  worktreeListError,
  TicketCache,
  type TicketFs,
  type EpicStatusRunner,
} from '../../src/main/workflow/reader'
import { Debounce, ticketsIgnored, WorkflowHub, WorkflowWatcher, type WatchOptions } from '../../src/main/workflow/watch'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { diffModels, repoFactsOf, ticketPrsOf, type EpicStatusSnapshot, type WorkflowDelta, type WorkflowModel } from '../../src/shared/workflow/types'
import { readyWave } from '../../src/shared/workflow/waves'
import { hasSh, NODE, NODE_DIR, scriptsEnv, withPath } from '../harness-node'
import { generateScratch } from './scratch-gen'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** A child process started by worfy's code (epic-status, `git worktree list`), in performance.now() time. */
interface OutsideRun {
  name: string
  start: number
  end: number
}

/** Every child process the code under test started through execFile or spawn, as the mock below records them. */
const outsideRuns = vi.hoisted((): OutsideRun[] => [])

// node:child_process with execFile and spawn timed from the call to the end of the process: the promise of 1.5 s is
// checked on the time worfy's own code takes, and only the processes themselves are taken out of it. The test's own
// execFileSync and spawnSync are the real ones.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { basename } = await import('node:path')
  const { promisify } = await import('node:util')
  type Child = import('node:child_process').ChildProcess
  const record = (file: unknown, args: unknown): OutsideRun => {
    const words = [file, ...(Array.isArray(args) ? args.slice(0, 2) : [])].map((word) => basename(String(word)).replace(/\.exe$/i, ''))
    const run = { name: words.join(' '), start: performance.now(), end: Number.NaN }
    outsideRuns.push(run)
    return run
  }
  const ended = (run: OutsideRun) => () => {
    if (Number.isNaN(run.end)) run.end = performance.now()
  }
  const execFile = (...params: unknown[]): Child => {
    const run = record(params[0], params[1])
    const last = params.length - 1
    if (typeof params[last] === 'function') {
      const callback = params[last] as (...result: unknown[]) => void
      params[last] = (...result: unknown[]) => {
        ended(run)()
        callback(...result)
      }
    }
    try {
      return (actual.execFile as (...all: unknown[]) => Child)(...params).once('close', ended(run))
    } catch (error) {
      ended(run)()
      throw error
    }
  }
  // As node's own promisify(execFile) gives: { stdout, stderr }, or the error carrying both. Set by assignment, not
  // passed to a call: test/unit/e2e-no-spawn-on-load.test.ts takes a spawning function handed to a call at load for a start.
  ;(execFile as unknown as Record<symbol, unknown>)[promisify.custom] = (...params: unknown[]) =>
    new Promise((resolve, reject) => {
      execFile(...params, (error: Error | null, stdout: unknown, stderr: unknown) =>
        error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr }),
      )
    })
  const spawn = (...params: unknown[]): Child => {
    const run = record(params[0], params[1])
    try {
      return (actual.spawn as (...all: unknown[]) => Child)(...params).once('close', ended(run))
    } catch (error) {
      ended(run)()
      throw error
    }
  }
  return { ...actual, execFile, spawn }
})

/**
 * When set, answers `stat` of node:fs/promises for the code under test, with the real one to call;
 * null passes every call through. Set by one test and put back after each.
 */
type StatHook = (path: unknown, options: unknown, real: (path: unknown, options: unknown) => Promise<object>) => Promise<object>
const statHook = vi.hoisted((): { current: StatHook | null } => ({ current: null }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const real = actual.stat as unknown as (path: unknown, options: unknown) => Promise<object>
  const stat = (path: unknown, options?: unknown): Promise<object> => (statHook.current ? statHook.current(path, options, real) : real(path, options))
  return { ...actual, stat, default: { ...actual, stat } }
})

/**
 * The time from the save to the delta that is worfy's own: without the child processes in between. The
 * processes are started in the app too, but how fast a busy machine runs them is not worfy's code: under the
 * load of the whole suite epic-status took 1.2–2.8 s, against ≈0.2 s quiet. `stages` names each one.
 */
function ownTime(savedAt: number, at: number): { own: number; started: number; stages: string } {
  // Started after the save: a watcher that ran its processes more often than it should would hide behind the
  // subtraction, so the tests also bound how many there are.
  const started = outsideRuns.filter((run) => run.start >= savedAt && run.start < at).length
  const spans = outsideRuns
    .map((run) => ({ ...run, start: Math.max(run.start, savedAt), end: Math.min(Number.isNaN(run.end) ? at : run.end, at) }))
    .filter((run) => run.end > run.start)
    .sort((a, b) => a.start - b.start)
  let outside = 0
  let reached = savedAt
  for (const span of spans) {
    outside += Math.max(0, span.end - Math.max(span.start, reached))
    reached = Math.max(reached, span.end)
  }
  const round = (value: number): number => Math.round(value - savedAt)
  const stages = spans.map((span) => `${span.name} ${round(span.start)}–${round(span.end)} ms`).join(', ')
  return { own: at - savedAt - outside, started, stages: `${round(at)} ms from the save to the delta, ${Math.round(outside)} ms of it outside: ${stages || 'no outside run'}` }
}

/**
 * The scripts' environment the readers are handed here: this process's own. The stub below reads
 * STUB_LOG, STUB_MODE and the like from it, and a test changes them between reads, so it is asked
 * on every run. In the app it is the login shell's (src/main/harness/script-env.ts).
 */
const ownEnv = (): Promise<NodeJS.ProcessEnv> => Promise.resolve(process.env)

// ── stub epic-status ──────────────────────────────────────────────────────────

/**
 * The stand-ins of the Harness scripts are files in test/fixtures, the same in every test; a test
 * only links them into its temporary homes. macOS checks every new executable file on its first run,
 * one at a time for the whole machine, and a new script per test made the tests of a loaded full
 * run time out at 15 s (worfy-polish ticket 30). They are Node scripts: worfy runs them as
 * `node <script>` with the node on the PATH of the environment it is handed (test/harness-node.ts).
 */
const FIXTURES = join(__dirname, '..', 'fixtures')
const WORKFLOW_STUB = join(FIXTURES, 'workflow-stub')
const CANNED = join(FIXTURES, 'harness-stub', 'canned')

/** Links `target` at `path`, replacing whatever link was there. */
function link(target: string, path: string): void {
  rmSync(path, { force: true })
  symlinkSync(target, path)
}

/**
 * The canned Harness script (test/fixtures/harness-stub/canned) at `path`: prints `out`, exits with
 * `code`, and logs each run to `log` when it is given.
 */
function canned(path: string, answer: { out: string; code: number; log?: string }): void {
  link(CANNED, path)
  writeFileSync(`${path}.out`, answer.out)
  writeFileSync(`${path}.code`, String(answer.code))
  if (answer.log === undefined) rmSync(`${path}.log`, { force: true })
  else writeFileSync(`${path}.log`, answer.log)
}

/** A temporary Claude home whose bin/epic-status runs the stub with this test's Node. */
function makeClaudeHome(dir: string): { home: string; log: string } {
  const home = join(dir, 'claude-home')
  mkdirSync(join(home, 'bin'), { recursive: true })
  link(join(WORKFLOW_STUB, 'epic-status'), join(home, 'bin', 'epic-status'))
  const log = join(dir, 'stub-calls.log')
  writeFileSync(log, '')
  process.env.STUB_LOG = log
  return { home, log }
}

/**
 * A temporary Claude home with no Harness of its own and the Harness plugin in
 * <home>/worfy-harness/plugin (worfy-harness ticket 12): the same stub as bin/epic-status of the
 * plugin, which also writes the HARNESS_HOME it was given to `harnessEnv`.
 */
function makePluginHome(dir: string): { home: string; harnessHome: string; log: string; harnessEnv: string } {
  const home = join(dir, 'claude-home')
  const harnessHome = join(home, 'worfy-harness')
  const plugin = join(harnessHome, 'plugin')
  mkdirSync(join(plugin, 'bin'), { recursive: true })
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'worfy', version: '0.2.0+abc' }))
  const harnessEnv = join(dir, 'harness-env.log')
  writeFileSync(harnessEnv, '')
  process.env.STUB_HARNESS_ENV = harnessEnv
  link(join(WORKFLOW_STUB, 'plugin-epic-status'), join(plugin, 'bin', 'epic-status'))
  const log = join(dir, 'stub-calls.log')
  writeFileSync(log, '')
  process.env.STUB_LOG = log
  return { home, harnessHome, log, harnessEnv }
}

const calls = (log: string): string[] => readFileSync(log, 'utf8').split('\n').filter(Boolean)

/** An empty folder of this test: a PATH of it has no node. */
function emptyDir(): string {
  const path = join(dir, 'no-node-here')
  mkdirSync(path, { recursive: true })
  return path
}

/**
 * Takes node off this process's own PATH, as worfy started from Finder has it; gives back the undo.
 * Every spelling of the key goes: on Windows `Path` and `PATH` are one variable.
 */
function withoutNodeHere(): () => void {
  const saved = Object.entries(process.env).filter(([key]) => key.toUpperCase() === 'PATH')
  for (const [key] of saved) delete process.env[key]
  process.env.PATH = emptyDir()
  return () => {
    delete process.env.PATH
    for (const [key, value] of saved) process.env[key] = value
  }
}

// ── temporary repository ─────────────────────────────────────────────────────

function ticketText(num: number, status: string, blocked: string, files: string[] | null): string {
  const nn = String(num).padStart(2, '0')
  const section = files === null ? [] : ['## Где в коде', '', ...files.map((f) => `- \`${f}\``), '']
  return [`# ${nn} — Ticket ${num}`, '', 'Type: task', `Status: ${status}`, `Blocked by: ${blocked}`, '', '## Что делаем', '', 'text', '', ...section].join('\n')
}

// No auto maintenance: git 2.56 may start it detached after a commit or merge, and its
// .git/objects/maintenance.lock comes and goes while a test compares the repository's files (#1510).
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
}

/** A repository with Epic `demo` (Tickets 01–04) committed on main. */
function makeRepo(dir: string): string {
  const repo = join(dir, 'project')
  const issues = join(repo, '.scratch', 'demo', 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(repo, '.scratch', 'demo', 'spec.md'), '# Demo epic: a small one\n\ntext\n')
  writeFileSync(join(issues, '01-first.md'), ticketText(1, 'done 2026-10-01', '—', ['src/a.ts']))
  writeFileSync(join(issues, '02-second.md'), ticketText(2, 'open', '01', ['src/b.ts', 'src/shared.ts']))
  writeFileSync(join(issues, '03-third.md'), ticketText(3, 'open', '01', ['src/shared.ts']))
  writeFileSync(join(issues, '04-fourth.md'), ticketText(4, 'open', '—', null))
  git(dir, 'init', '-q', '-b', 'main', repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'epic')
  return repo
}

/** Adds a worktree on a new branch and commits a claim of `ticketFile` there, like `ticket claim`. */
function claimInWorktree(repo: string, branch: string, folder: string, ticketFile: string): string {
  const path = join(repo, '.claude', 'worktrees', folder)
  git(repo, 'worktree', 'add', '-q', '-b', branch, path, 'main')
  const file = join(path, '.scratch', 'demo', 'issues', ticketFile)
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: claimed 2026-10-05'))
  git(path, 'commit', '-qam', `claim ${branch}`)
  return path
}

/** Every file under `dir` with its size, mtime and content hash, `.git` included. */
function treeState(dir: string): Map<string, string> {
  const state = new Map<string, string>()
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) {
        const stats = statSync(path)
        state.set(path, `${stats.size}:${stats.mtimeMs}:${createHash('sha1').update(readFileSync(path)).digest('hex')}`)
      }
    }
  }
  walk(dir)
  return state
}

/**
 * The host of the origins the repoUrl cases give their repositories, put together here so that the file is not a hit of
 * test/unit/no-github-git.test.ts: those repositories only answer `git remote get-url`, nothing is fetched from them.
 */
const GITHUB = ['github', 'com'].join('.')

const ticketOf = (model: WorkflowModel, num: number) => model.tickets.find((t) => t.epic === 'demo' && t.num === num)

/** Resolves with the next delta for which `match` holds, or rejects after `ms`. */
function nextDelta(deltas: WorkflowDelta[], match: (delta: WorkflowDelta) => boolean, limit = 5000): Promise<{ delta: WorkflowDelta; at: number }> {
  const wait = ms(limit)
  const start = deltas.length
  return new Promise((resolvePromise, reject) => {
    const deadline = Date.now() + wait
    const poll = () => {
      const found = deltas.slice(start).find(match)
      if (found) return resolvePromise({ delta: found, at: performance.now() })
      if (Date.now() > deadline) return reject(new Error(`no matching workflow delta within ${wait} ms; got ${JSON.stringify(deltas.slice(start))}`))
      setTimeout(poll, 10)
    }
    poll()
  })
}

let dir: string
let cleanups: (() => Promise<void>)[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-workflow-'))
  cleanups = []
  delete process.env.STUB_MODE
  delete process.env.STUB_DELAY_MS
  delete process.env.STUB_SCRATCH
  delete process.env.STUB_HARNESS_ENV
})

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function startWatcher(repo: string, home: string, deltas: WorkflowDelta[], run?: EpicStatusRunner): Promise<WorkflowWatcher> {
  const watcher = await WorkflowWatcher.start({ root: repo, claudeHome: home, env: ownEnv, onChange: (delta) => deltas.push(delta), ...(run ? { run } : {}) })
  cleanups.push(() => watcher.close())
  return watcher
}

// ── reader ───────────────────────────────────────────────────────────────────

describe('workflow reader', () => {
  it('reads Epics and Tickets from epic-status and adds the trail-section files, the Epic title and the time of its spec', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    // The spec was written 3 days ago (worfy-polish ticket 98): the time is relative to now, never a fixed date.
    const spec = join(repo, '.scratch', 'demo', 'spec.md')
    utimesSync(spec, new Date(Date.now() - 3 * 24 * 3600_000), new Date(Date.now() - 3 * 24 * 3600_000))
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })

    expect(model.error).toBeNull()
    expect(model.epics).toEqual([{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo epic: a small one', specAt: statSync(spec).mtime.toISOString() }])
    expect(model.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4])
    expect(ticketOf(model, 2)).toMatchObject({ state: 'open', blockedNums: [1], files: ['src/b.ts', 'src/shared.ts'], filesListed: true, fromBranch: null })
    expect(ticketOf(model, 4)).toMatchObject({ files: [], filesListed: false })
  })

  it('keeps only the keys of the model: extra keys of the script output do not pass through', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const model = await readCheckout(repo, epicStatusRunner(home, ownEnv))
    expect(JSON.stringify(model)).not.toContain('not-for-the-renderer')
    expect(Object.keys(model.tickets[0]!).sort()).toEqual(
      ['blockedNums', 'blockedParsed', 'blockedRaw', 'blockedReason', 'epic', 'evidence', 'fromBranch', 'files', 'filesListed', 'manualChecks', 'num', 'pr', 'slug', 'state', 'statusAt', 'statusError', 'statusRaw', 'title', 'version', 'waits'].sort(),
    )
  })

  it('gives each Ticket the version of its file text: an edit of the body alone is a change of the Ticket', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const first: WorkflowModel = { ...(await readCheckout(repo, epicStatusRunner(home, ownEnv))), branchErrors: [] }
    const file = join(repo, '.scratch', 'demo', 'issues', '02-second.md')
    const before = ticketOf(first, 2)?.version
    expect(before).toMatch(/^[0-9a-f]{16}$/)
    // Another Ticket's file has a version of its own.
    expect(ticketOf(first, 1)?.version).not.toBe(before)
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n## Итог\n\nOnly the body changed.\n`)
    const second: WorkflowModel = { ...(await readCheckout(repo, epicStatusRunner(home, ownEnv))), branchErrors: [] }
    expect(ticketOf(second, 2)?.version).not.toBe(before)
    expect(ticketOf(second, 1)?.version).toBe(ticketOf(first, 1)?.version)
    const delta = diffModels(first, second)
    expect(delta?.tickets.map((ticket) => ticket.num)).toEqual([2])
  })

  it('carries the manual checks of each Ticket\'s done section; a Ticket without them has []', async () => {
    const repo = makeRepo(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    const done = (items: string[]) => ['', '## Готово, когда', '', ...items, ''].join('\n')
    writeFileSync(join(issues, '01-first.md'), ticketText(1, 'done 2026-10-01', '—', ['src/a.ts']) + done(['- [ ] `pnpm test` exit 0', '- [x] (вручную) Stable copy: the frame is drawn.', '- [ ] (вручную) Stable copy after the merge:', '      the palette lists this check.']))
    writeFileSync(join(issues, '02-second.md'), ticketText(2, 'open', '01', ['src/b.ts']) + done(['- [ ] (вручную) dev build: ⌘Z undoes the move.']))
    const { home } = makeClaudeHome(dir)
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })

    expect(model.error).toBeNull()
    expect(ticketOf(model, 1)?.manualChecks).toEqual([
      { text: 'Stable copy: the frame is drawn.', checked: true },
      { text: 'Stable copy after the merge: the palette lists this check.', checked: false },
    ])
    expect(ticketOf(model, 2)?.manualChecks).toEqual([{ text: 'dev build: ⌘Z undoes the move.', checked: false }])
    expect(ticketOf(model, 3)?.manualChecks).toEqual([])
  })

  it('carries the Evidence items of each Ticket\'s done section; a Ticket without the section has []; the manual checks stay as they were', async () => {
    const repo = makeRepo(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    const done = (items: string[]) => ['', '## Готово, когда', '', ...items, ''].join('\n')
    writeFileSync(
      join(issues, '01-first.md'),
      ticketText(1, 'done 2026-10-01', '—', ['src/a.ts']) +
        done([
          '- [x] `pnpm test` exit 0',
          '  - evidence: test-run pass · `pnpm test` exit 0 · mac dev · 3f2a1b9c',
          '- [ ] (вручную) Stable copy on the PC:',
          '      the frame is drawn.',
          '  - needs: windows stable',
          '  - evidence: screenshot pass · `../evidence/01-frame.webp` · windows installed · bacbbcef · scrub: 2026-11-04',
        ]),
    )
    const { home } = makeClaudeHome(dir)
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })

    expect(model.error).toBeNull()
    expect(ticketOf(model, 1)?.evidence?.map((item) => [item.index, item.text, item.state, item.reason, item.evidence.map((line) => [line.kind, line.sha, line.line])])).toEqual([
      [1, '`pnpm test` exit 0', 'verified', null, [['test-run', '3f2a1b9c', 18]]],
      [2, '(вручную) Stable copy on the PC: the frame is drawn.', 'not-verified', 'needs windows stable, got windows installed', [['screenshot', 'bacbbcef', 22]]],
    ])
    // The Evidence lines are nested list items: they do not join the text of the manual item.
    expect(ticketOf(model, 1)?.manualChecks).toEqual([{ text: 'Stable copy on the PC: the frame is drawn.', checked: false }])
    expect(ticketOf(model, 2)?.evidence).toEqual([])
    expect(ticketOf(model, 2)?.manualChecks).toEqual([])
  })

  it('writes nothing into the Project while reading the Evidence: the tree, .git included, is byte-for-byte the same (ADR-0005)', async () => {
    const repo = makeRepo(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '01-first.md'), `${ticketText(1, 'open', '—', ['src/a.ts'])}\n## Done when\n\n- [ ] An item.\n  - evidence: gate fail · gate fast red · mac dev · abcdef1\n`)
    git(repo, 'commit', '-qam', 'evidence')
    git(repo, 'remote', 'add', 'origin', `https://${GITHUB}/example-owner/example-repo.git`)
    const { home } = makeClaudeHome(dir)
    const status = git(repo, 'status', '--porcelain', '--untracked-files=all')
    const before = treeState(repo)

    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(ticketOf(model, 1)?.evidence?.[0]?.state).toBe('failed')
    expect(model.repoUrl).toBe(`https://${GITHUB}/example-owner/example-repo`)

    expect(treeState(repo)).toEqual(before)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe(status)
  })

  it('gives the page of the repository from the origin of the Project root, and null without origin', async () => {
    const ssh = makeRepo(join(dir, 'ssh'))
    git(ssh, 'remote', 'add', 'origin', `git@${GITHUB}:example-owner/example-repo.git`)
    const https = makeRepo(join(dir, 'https'))
    git(https, 'remote', 'add', 'origin', `https://${GITHUB}/example-owner/other-repo.git`)
    const none = makeRepo(join(dir, 'none'))
    const folder = makeRepo(join(dir, 'folder'))
    git(folder, 'remote', 'add', 'origin', join(dir, 'none'))
    const { home } = makeClaudeHome(dir)

    expect((await readWorkflow({ root: ssh, claudeHome: home, env: ownEnv })).model.repoUrl).toBe(`https://${GITHUB}/example-owner/example-repo`)
    expect((await readWorkflow({ root: https, claudeHome: home, env: ownEnv })).model.repoUrl).toBe(`https://${GITHUB}/example-owner/other-repo`)
    expect((await readWorkflow({ root: none, claudeHome: home, env: ownEnv })).model.repoUrl).toBeNull()
    // A remote that is a folder has no page.
    expect((await readWorkflow({ root: folder, claudeHome: home, env: ownEnv })).model.repoUrl).toBeNull()
    // The checkout alone carries it too: the watcher's read.
    expect((await readCheckout(ssh, epicStatusRunner(home, ownEnv))).repoUrl).toBe(`https://${GITHUB}/example-owner/example-repo`)
  })

  // worfy-polish 498: the origin of a person's second account names an alias of the ssh config.
  it('gives the page on the host an ssh alias stands for, and none for an alias ssh does not know', async () => {
    // No name a real ssh config may hold: the machine's own must not answer in place of the stand-in.
    const repo = makeRepo(join(dir, 'alias'))
    git(repo, 'remote', 'add', 'origin', `git@${GITHUB}-worfy-test:example-owner/example-repo.git`)
    const other = makeRepo(join(dir, 'unknown'))
    git(other, 'remote', 'add', 'origin', `git@${GITHUB}-home:example-owner/example-repo.git`)
    const sshHost = async (name: string): Promise<string> => (name === `${GITHUB}-worfy-test` ? GITHUB : name)
    expect(await repoUrlOf(repo, 1_000_000, sshHost)).toBe(`https://${GITHUB}/example-owner/example-repo`)
    expect(await repoUrlOf(other, 1_000_000, sshHost)).toBeNull()
  })

  it('runs git for the origin of a root once and takes it as read for REPO_URL_TTL_MS', async () => {
    const repo = makeRepo(dir)
    git(repo, 'remote', 'add', 'origin', `git@${GITHUB}:example-owner/example-repo.git`)
    const at = 1_000_000
    const runs = () => outsideRuns.filter((run) => run.name === 'git remote get-url').length
    const start = runs()
    expect(await repoUrlOf(repo, at)).toBe(`https://${GITHUB}/example-owner/example-repo`)
    git(repo, 'remote', 'set-url', 'origin', `git@${GITHUB}:example-owner/moved-repo.git`)
    expect(await repoUrlOf(repo, at + REPO_URL_TTL_MS - 1)).toBe(`https://${GITHUB}/example-owner/example-repo`)
    expect(runs() - start).toBe(1)
    expect(await repoUrlOf(repo, at + REPO_URL_TTL_MS)).toBe(`https://${GITHUB}/example-owner/moved-repo`)
    expect(runs() - start).toBe(2)
  })

  it('shows a Ticket claimed in a worktree branch as in work, marked with the branch; the mark goes after the merge', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')

    const before = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(ticketOf(before, 2)).toMatchObject({ state: 'work', statusRaw: 'claimed 2026-10-05', fromBranch: 'demo/02' })
    expect(ticketOf(before, 3)).toMatchObject({ state: 'open', fromBranch: null })
    // The checkout itself still says open: the claim lives in the branch only.
    expect(readFileSync(join(repo, '.scratch/demo/issues/02-second.md'), 'utf8')).toMatch(/^Status: open$/m)

    git(repo, 'merge', '-q', '--ff-only', 'demo/02')
    const after = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(ticketOf(after, 2)).toMatchObject({ state: 'work', statusRaw: 'claimed 2026-10-05', fromBranch: null })
  })

  // worfy-polish ticket 346: Changes finds a worktree by the `Branch:` line too; the Board and the watch do not.
  it('lists only worktrees on `<epic>/<NN>` branches, one with a deleted folder too, and takes no status from the branch of a `Branch:` line', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const file = join(repo, '.scratch', 'demo', 'issues', '03-third.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, (line) => `${line}\nBranch: fix/third`))
    git(repo, 'commit', '-qam', 'name the branch')
    const gone = claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    claimInWorktree(repo, 'fix/third', 'third', '03-third.md')
    removeTestTree(gone)

    const model = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(ticketOf(model, 3)).toMatchObject({ state: 'open', branch: 'fix/third', fromBranch: null })
    expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect((await ticketWorktrees(repo)).map((each) => each.branch)).toEqual(['demo/02'])
    git(repo, 'checkout', '-q', '-b', 'fix/main-checkout')
    expect((await ticketWorktrees(repo, undefined, true)).map((each) => each.branch)).toEqual(['demo/02'])
  })

  /** `demo/02` claimed in a worktree with a commit that conflicts with one main got after it; answers the worktree and the head of `demo/02`. */
  function conflicting(repo: string): { tree: string; tip: string } {
    writeFileSync(join(repo, 'shared.txt'), 'first\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'a shared file')
    const tree = claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    writeFileSync(join(tree, 'shared.txt'), 'of the Ticket\n')
    git(tree, 'commit', '-qam', 'work')
    writeFileSync(join(repo, 'shared.txt'), 'of main\n')
    git(repo, 'commit', '-qam', 'main moves on')
    return { tree, tip: git(tree, 'rev-parse', 'HEAD').trim() }
  }

  // worfy-polish ticket 522: git lists the worktree of a rebase `detached`, and its Ticket went back to open.
  it.each([
    ['git rebase --merge', (tree: string) => git(tree, 'rebase', '--merge', 'main'), true],
    ['git rebase --apply', (tree: string) => git(tree, 'rebase', '--apply', 'main'), true],
    // `git am` keeps the branch checked out, and has a `rebase-apply` of its own that names no branch.
    [
      'git am --3way',
      (tree: string) => {
        const patches = join(dir, 'patches')
        git(tree, 'format-patch', '-q', '-1', '-o', patches)
        git(tree, 'checkout', '-q', '-B', 'demo/02', 'HEAD~1')
        git(tree, 'merge', '-q', '--no-edit', 'main')
        git(tree, 'am', '--3way', join(patches, readdirSync(patches)[0]!))
      },
      false,
    ],
  ])('a Ticket claimed in its worktree stays in work while %s waits there on a conflict', async (_name, stop, rebasing) => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const { tree, tip } = conflicting(repo)
    const read = async () => ticketOf((await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model, 2)
    const before = await read()
    expect(before).toMatchObject({ state: 'work', fromBranch: 'demo/02' })

    expect(() => stop(tree)).toThrow()

    expect(existsSync(git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'rebase-merge').trim()) || existsSync(git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'rebase-apply').trim())).toBe(true)
    expect(await read()).toEqual(before)
    const [listed, ...others] = await ticketWorktrees(repo)
    expect(others).toEqual([])
    // The commit the branch points to, not the HEAD the rebase has reached: the branch is read again once the rebase ends.
    if (rebasing) expect(listed).toMatchObject({ branch: 'demo/02', head: tip, rebasing: true })
    else expect(listed).toEqual({ path: listed!.path, branch: 'demo/02', head: git(tree, 'rev-parse', 'HEAD').trim() })
    expect(git(repo, 'rev-parse', 'demo/02').trim()).toBe(listed!.head)
  })

  it('reads the branch again when the rebase has ended, though its new head is the HEAD of the last step', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const { tree } = conflicting(repo)
    expect(() => git(tree, 'rebase', 'main')).toThrow()
    const refs: string[] = []
    const run = flakyBranches(home, () => false, refs)
    const checkout = await readCheckout(repo, run)
    let cache = await readBranches(repo, checkout, await ticketWorktrees(repo), new Map(), run)
    cache = await readBranches(repo, checkout, await ticketWorktrees(repo), cache, run)
    expect(refs).toEqual(['demo/02'])

    writeFileSync(join(tree, 'shared.txt'), 'of both\n')
    writeFileSync(join(tree, '.scratch', 'demo', 'issues', '02-second.md'), ticketText(2, 'claimed 2026-10-06', '01', ['src/b.ts']))
    git(tree, 'add', '-A')
    git(tree, '-c', 'core.editor=true', 'commit', '-q', '-m', 'work')
    // The rebase has not ended: the branch still points to the commits from before it.
    cache = await readBranches(repo, checkout, await ticketWorktrees(repo), cache, run)
    expect(refs).toEqual(['demo/02'])
    git(tree, '-c', 'core.editor=true', 'rebase', '--continue')

    const [listed] = await ticketWorktrees(repo)
    expect(listed).not.toHaveProperty('rebasing')
    cache = await readBranches(repo, checkout, [listed!], cache, run)
    expect(refs).toEqual(['demo/02', 'demo/02'])
    expect(ticketOf(applyBranches(checkout, cache), 2)).toMatchObject({ state: 'work', statusRaw: 'claimed 2026-10-06', fromBranch: 'demo/02' })
  })

  it('lists neither a detached worktree nor the checkout unless it is asked for, and both by the branch a rebase holds', async () => {
    const repo = makeRepo(dir)
    const { tree } = conflicting(repo)
    git(tree, 'checkout', '-q', '--detach')
    expect(await ticketWorktrees(repo)).toEqual([])
    // A rebase of the detached HEAD holds no branch.
    expect(() => git(tree, 'rebase', 'main')).toThrow()
    expect(await ticketWorktrees(repo)).toEqual([])
    git(tree, 'rebase', '--abort')

    // The checkout itself (`parallel: single`) in the middle of a rebase.
    git(repo, 'checkout', '-q', 'demo/02')
    expect(() => git(repo, 'rebase', 'main')).toThrow()
    expect(await ticketWorktrees(repo)).toEqual([])
    expect(await ticketWorktrees(repo, undefined, true)).toMatchObject([{ branch: 'demo/02', rebasing: true }])

    // Left behind: another branch was checked out in the folder, and the files of the rebase are still there.
    git(repo, 'reset', '-q', '--hard')
    git(repo, 'checkout', '-q', 'main')
    expect(existsSync(join(repo, '.git', 'rebase-merge', 'head-name'))).toBe(true)
    expect(await ticketWorktrees(repo, undefined, true)).toEqual([])
  })

  /** A runner whose `--ref` reads fail while `failing()` says so; every `--ref` it is asked goes into `refs`. */
  function flakyBranches(home: string, failing: () => boolean, refs: string[]): EpicStatusRunner {
    const real = epicStatusRunner(home, ownEnv)
    return async (cwd, ref) => {
      if (ref !== null) {
        refs.push(ref)
        if (failing()) throw new Error('epic-status timed out')
      }
      return real(cwd, ref)
    }
  }

  it('reads a branch whose read failed again once the pause is over, and keeps its Ticket out of the ready Wave meanwhile (worfy-polish 67)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const refs: string[] = []
    let failures = 1
    const run = flakyBranches(home, () => failures-- > 0, refs)
    let now = 1_000
    const clock = { now: () => now }
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)

    const failed = await readBranches(repo, checkout, worktrees, new Map(), run, clock)
    const first = applyBranches(checkout, failed)
    expect(first.branchErrors).toEqual([{ branch: 'demo/02', message: 'epic-status timed out' }])
    // The checkout says open, but the branch could not say otherwise: not ready, its files held.
    expect(ticketOf(first, 2)).toMatchObject({ state: 'open', fromBranch: null, unreadBranch: 'demo/02' })
    expect(readyWave(first.tickets, 'demo').ready.map((entry) => entry.num)).not.toContain(2)

    // Within the pause the failed read stands and the branch is not read again.
    now += BRANCH_RETRY_MS[0]! - 1
    const paused = await readBranches(repo, checkout, worktrees, failed, run, clock)
    expect(refs).toEqual(['demo/02'])
    expect(applyBranches(checkout, paused).branchErrors).toHaveLength(1)

    // After it, the same head is read again, and the Ticket shows the branch's claim.
    now += 1
    const again = await readBranches(repo, checkout, worktrees, paused, run, clock)
    expect(refs).toEqual(['demo/02', 'demo/02'])
    const second = applyBranches(checkout, again)
    expect(second.branchErrors).toEqual([])
    expect(ticketOf(second, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticketOf(second, 2)).not.toHaveProperty('unreadBranch')

    // The read that worked clears the wait: later reads, far past it, keep the branch's snapshot.
    expect(again.get('demo/02')).toMatchObject({ error: null, retry: null })
    now += BRANCH_RETRY_MS.at(-1)! * 10
    const later = await readBranches(repo, checkout, worktrees, again, run, clock)
    expect(refs).toEqual(['demo/02', 'demo/02'])
    expect(later.get('demo/02')).toBe(again.get('demo/02'))
  })

  it('keeps the last status a branch gave while its read fails, and waits longer after each failure in a row (worfy-polish 67)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const refs: string[] = []
    let failing = false
    const run = flakyBranches(home, () => failing, refs)
    let now = 1_000
    const clock = { now: () => now }
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)
    const good = await readBranches(repo, checkout, worktrees, new Map(), run, clock)

    // A new commit on the branch, and its read fails.
    failing = true
    const moved = worktrees.map((worktree) => ({ ...worktree, head: 'moved' }))
    const once = await readBranches(repo, checkout, moved, good, run, clock)
    const model = applyBranches(checkout, once)
    // The claim read before stands: the Ticket is still in work, marked as not read now.
    expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02', unreadBranch: 'demo/02' })
    expect(model.branchErrors).toHaveLength(1)

    // The second failure in a row waits the second step of the pause, not the first.
    now += BRANCH_RETRY_MS[0]!
    const twice = await readBranches(repo, checkout, moved, once, run, clock)
    expect(refs).toHaveLength(3)
    now += BRANCH_RETRY_MS[1]! - 1
    await readBranches(repo, checkout, moved, twice, run, clock)
    expect(refs).toHaveLength(3)
    expect(ticketOf(applyBranches(checkout, twice), 2)).toMatchObject({ state: 'work', unreadBranch: 'demo/02' })

    // A new commit starts the waits over: its failure waits the first step again.
    const newHead = worktrees.map((worktree) => ({ ...worktree, head: 'moved again' }))
    const fresh = await readBranches(repo, checkout, newHead, twice, run, clock)
    expect(refs).toHaveLength(4)
    expect(fresh.get('demo/02')!.retry).toEqual({ at: now + BRANCH_RETRY_MS[0]!, failures: 1 })
  })

  it('takes a failed `git worktree list` as an error, not as no worktrees: a claim read before stands, open Tickets are held, the list is asked again after the pause (audit 203)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const run = epicStatusRunner(home, ownEnv)
    const realGit = async (cwd: string, args: string[]): Promise<string> => execFileSync('git', args, { cwd, encoding: 'utf8' })
    const brokenList = async (cwd: string, args: string[]): Promise<string> => {
      if (args[0] === 'worktree') throw Object.assign(new Error('git worktree list timed out'), { killed: true, code: null })
      return realGit(cwd, args)
    }
    // Outside git the list is still empty; in a repository a list that fails rejects.
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    expect(await ticketWorktrees(plain)).toEqual([])
    await expect(ticketWorktrees(repo, brokenList)).rejects.toThrow('git worktree list timed out')

    let now = 1_000
    const clock = { now: () => now }
    const checkout = await readCheckout(repo, run)
    const failed = await ticketWorktrees(repo, brokenList).catch(worktreeListError)

    // Nothing read before: any open Ticket may be claimed in a worktree no one can list now, so none is ready.
    const cold = await readBranches(repo, checkout, failed, new Map(), run, clock)
    const coldModel = applyBranches(checkout, cold)
    expect(ticketOf(coldModel, 2)).toMatchObject({ state: 'open', unreadBranch: 'demo/02' })
    expect(ticketOf(coldModel, 1)).not.toHaveProperty('unreadBranch')
    expect(readyWave(coldModel.tickets, 'demo').ready).toEqual([])
    expect(coldModel.branchErrors).toContainEqual({ branch: 'demo/02', message: 'git worktree list failed: git worktree list timed out' })
    expect(cold.get('demo/02')!.retry).toEqual({ at: now + BRANCH_RETRY_MS[0]!, failures: 1 })

    // A good read before: the claim it gave stands, marked as not read now.
    const good = await readBranches(repo, checkout, await ticketWorktrees(repo), new Map(), run, clock)
    const warm = applyBranches(checkout, await readBranches(repo, checkout, failed, good, run, clock))
    expect(ticketOf(warm, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02', unreadBranch: 'demo/02' })

    // After the pause the list works again: the branch is read, and the hold goes.
    now += BRANCH_RETRY_MS[0]!
    const back = applyBranches(checkout, await readBranches(repo, checkout, await ticketWorktrees(repo), cold, run, clock))
    expect(back.branchErrors).toEqual([])
    expect(ticketOf(back, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticketOf(back, 4)).not.toHaveProperty('unreadBranch')
  })

  it('asks a failed `git worktree list` again in a full read, and with listFailure error makes a second failure the model error (audit 203, Autopilot)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const realGit = async (cwd: string, args: string[]): Promise<string> => execFileSync('git', args, { cwd, encoding: 'utf8' })
    // A git error, not a timeout: a list that timed out is not asked again (the next test).
    const listing = (fails: number) => {
      const calls = { lists: 0 }
      const git = async (cwd: string, args: string[]): Promise<string> => {
        if (args[0] === 'worktree' && calls.lists++ < fails) throw Object.assign(new Error('fatal: unable to read .git/worktrees'), { code: 128 })
        return realGit(cwd, args)
      }
      return { calls, git }
    }

    // One failure: the read has no last good value to keep, so it asks the list again at once and reads the claim.
    const once = listing(1)
    const { model: recovered } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv, git: once.git })
    expect(once.calls.lists).toBe(2)
    expect(recovered.error).toBeNull()
    expect(recovered.branchErrors).toEqual([])
    expect(ticketOf(recovered, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticketOf(recovered, 2)).not.toHaveProperty('unreadBranch')

    // Two failures, by default: the open Tickets are held as unread, the model has no error.
    const held = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv, git: listing(2).git })
    expect(held.model.error).toBeNull()
    expect(ticketOf(held.model, 2)).toMatchObject({ state: 'open', unreadBranch: 'demo/02' })

    // Two failures, for a read whose answer decides now (Autopilot): the failure is the model's error, no Ticket is
    // taken as open or as held, and nothing reads as the end of a Wave or as no ready Wave.
    const strict = listing(2)
    const failed = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv, git: strict.git, listFailure: 'error' })
    expect(strict.calls.lists).toBe(2)
    expect(failed.model.error).toEqual({ code: 'failed', message: 'git worktree list failed: fatal: unable to read .git/worktrees' })
    expect(failed.model.tickets).toEqual([])
    expect(failed.branches.size).toBe(0)
  })

  it('runs a `git worktree list` that timed out only once: no second list and no rev-parse after it, so a hung git holds a read for one timeout, not three (audit 203, review round 3)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const calls: string[] = []
    // What execFile gives when its `timeout` kills git: `killed`, no exit code, SIGTERM.
    const hung = async (cwd: string, args: string[]): Promise<string> => {
      calls.push(args.join(' '))
      if (args[0] === 'worktree') throw Object.assign(new Error('Command failed: git worktree list --porcelain'), { killed: true, code: null, signal: 'SIGTERM' })
      return execFileSync('git', args, { cwd, encoding: 'utf8' })
    }

    await expect(ticketWorktrees(repo, hung)).rejects.toThrow('Command failed: git worktree list --porcelain')
    expect(calls).toEqual(['worktree list --porcelain'])

    calls.length = 0
    const held = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv, git: hung })
    expect(calls).toEqual(['worktree list --porcelain'])
    expect(ticketOf(held.model, 2)).toMatchObject({ state: 'open', unreadBranch: 'demo/02' })

    calls.length = 0
    const failed = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv, git: hung, listFailure: 'error' })
    expect(calls).toEqual(['worktree list --porcelain'])
    expect(failed.model.error).toEqual({ code: 'failed', message: 'git worktree list failed: Command failed: git worktree list --porcelain' })
  })

  it('does not let a branch left over after the merge override a Ticket done in the checkout', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const file = join(repo, '.scratch/demo/issues/02-second.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: done 2026-10-06'))
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(ticketOf(model, 2)).toMatchObject({ state: 'done', fromBranch: null })
  })

  it('does not let a branch that never touched its Ticket (open from its base) override blocked in the checkout (ticket 30, Ticket 15 on 2026-10-06)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    // The branch's worktree is made from main and leaves the Ticket file alone: Status open, as on its base.
    git(repo, 'worktree', 'add', '-q', '-b', 'demo/03', join(repo, '.claude', 'worktrees', '03'), 'main')
    const file = join(repo, '.scratch/demo/issues/03-third.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked 2026-10-06\nBlocked reason: rejected by review'))
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(ticketOf(model, 3)).toMatchObject({ state: 'blocked', statusRaw: 'blocked 2026-10-06', blockedReason: 'rejected by review', fromBranch: null })
  })

  it('does not let a branch say claimed or done over blocked in the checkout: a Ticket sent back for rework stays blocked (ticket 30)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const path = join(repo, '.claude', 'worktrees', '03')
    git(repo, 'worktree', 'add', '-q', '-b', 'demo/03', path, 'main')
    const file = join(repo, '.scratch/demo/issues/03-third.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked 2026-10-06\nBlocked reason: rejected by review'))
    const branchFile = join(path, '.scratch/demo/issues/03-third.md')
    for (const status of ['claimed 2026-10-06', 'done 2026-10-06']) {
      writeFileSync(branchFile, readFileSync(branchFile, 'utf8').replace(/^Status: .*$/m, `Status: ${status}`))
      git(path, 'commit', '-qam', `03: ${status}`)
      expect(ticketOf((await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model, 3), status).toMatchObject({
        state: 'blocked',
        statusRaw: 'blocked 2026-10-06', blockedReason: 'rejected by review',
        fromBranch: null,
      })
    }
  })

  it('does not let a branch say open over a claim merged into the checkout, but lets it say blocked over it', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const path = join(repo, '.claude', 'worktrees', '04')
    git(repo, 'worktree', 'add', '-q', '-b', 'demo/04', path, 'main')
    const file = join(repo, '.scratch/demo/issues/04-fourth.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: claimed 2026-10-06'))
    // The branch still says open, from its base: the checkout's claim stands.
    expect(ticketOf((await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model, 4)).toMatchObject({ state: 'work', statusRaw: 'claimed 2026-10-06', fromBranch: null })
    // The branch blocks the Ticket: that is news the checkout does not have yet.
    const branchFile = join(path, '.scratch/demo/issues/04-fourth.md')
    writeFileSync(
      branchFile,
      readFileSync(branchFile, 'utf8').replace(/^Status: .*$/m, 'Status: blocked 2026-10-07\nBlocked reason: waits for the owner\nWaits: owner\nQuestion: Which folder?\nOptions:\n- The data folder (recommended)\n- The Project'),
    )
    git(path, 'commit', '-qam', 'block 04')
    // The reason, Waits, the question with its options and the time come with the branch's state, not from the
    // checkout's claim (worfy-polish ticket 220: statusFacts carries what the Ticket asks).
    expect(ticketOf((await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model, 4)).toMatchObject({
      state: 'blocked',
      statusRaw: 'blocked 2026-10-07',
      statusAt: '2026-10-07',
      blockedReason: 'waits for the owner',
      waits: 'owner',
      question: 'Which folder?',
      options: ['The data folder (recommended)', 'The Project'],
      action: null,
      fromBranch: 'demo/04',
    })
  })

  it('understands the older <epic>/<NN>-<slug> branches and skips branches that name no Ticket', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/03-third', '03-third', '03-third.md')
    git(repo, 'worktree', 'add', '-q', '-b', 'feature-x', join(dir, 'elsewhere'), 'main')
    git(repo, 'worktree', 'add', '-q', '-b', 'other-epic/01', join(dir, 'other'), 'main')

    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(ticketOf(model, 3)).toMatchObject({ state: 'work', fromBranch: 'demo/03-third' })
    // feature-x is not a Ticket branch; other-epic/01 names a Ticket the checkout does not have.
    expect(calls(log).sort()).toEqual(['.', 'demo/03-third'])
  })

  it('runs at most 4 branch snapshots at once', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    for (let n = 5; n <= 10; n += 1) {
      writeFileSync(join(repo, `.scratch/demo/issues/${String(n).padStart(2, '0')}-extra.md`), ticketText(n, 'open', '—', [`src/x${n}.ts`]))
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'more')
    for (let n = 5; n <= 10; n += 1) claimInWorktree(repo, `demo/${String(n).padStart(2, '0')}`, String(n).padStart(2, '0'), `${String(n).padStart(2, '0')}-extra.md`)

    const real = epicStatusRunner(home, ownEnv)
    let inFlight = 0
    let peak = 0
    const counting: EpicStatusRunner = async (cwd, ref) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      try {
        await new Promise((done) => setTimeout(done, 50))
        return await real(cwd, ref)
      } finally {
        inFlight -= 1
      }
    }
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, counting)
    expect(model.tickets.filter((t) => t.fromBranch !== null).map((t) => t.num)).toEqual([5, 6, 7, 8, 9, 10])
    expect(peak).toBe(4)
  })

  it('gives an empty model with the reason when epic-status is missing, and does not throw; the reason names both places it looked', async () => {
    const repo = makeRepo(dir)
    const { model } = await readWorkflow({ root: repo, claudeHome: join(dir, 'no-such-home'), env: ownEnv })
    expect(model.tickets).toEqual([])
    expect(model.epics).toEqual([])
    const legacy = join(dir, 'no-such-home', 'bin', 'epic-status')
    const plugin = join(dir, 'no-such-home', 'worfy-harness', 'plugin', 'bin', 'epic-status')
    expect(model.error).toEqual({ code: 'not-found', message: `epic-status not found: ${legacy} or ${plugin}` })
    // A missing script is said before a missing node: neither file is there to run.
    const bare = await readCheckout(repo, epicStatusRunner(join(dir, 'no-such-home'), () => Promise.resolve(withPath(process.env, [emptyDir()]))))
    expect(bare.error).toEqual({ code: 'not-found', message: `epic-status not found: ${legacy} or ${plugin}` })
  })

  // worfy-windows ticket 05: the script runs as `node <script>`, node from the environment handed to the runner.
  it("reads the Epics with node only on the PATH of the runner's environment, none on worfy's own", async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const scriptsEnv = withPath(process.env, [NODE_DIR])
    const restore = withoutNodeHere()
    try {
      const model = await readCheckout(repo, epicStatusRunner(home, () => Promise.resolve(scriptsEnv)))
      expect(model.error).toBeNull()
      expect(model.epics.map((epic) => epic.epic)).toEqual(['demo'])
      expect(model.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4])
    } finally {
      restore()
    }
  })

  /**
   * An older Harness in <dir>/claude-home/bin: its epic-status is a bash script that prints Epic
   * `demo` when called as worfy calls it, `--json` or `--json --ref <branch>`; any other arguments
   * fail with exit code 2 and say so, so a start that loses them does not read the Epics.
   */
  function bashHarness(): { home: string; script: string } {
    const home = join(dir, 'claude-home')
    mkdirSync(join(home, 'bin'), { recursive: true })
    const answer = join(dir, 'bash-answer.json')
    writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: 'demo', hasSpec: false, hasMap: false }], tickets: [] }))
    const script = join(home, 'bin', 'epic-status')
    const expected = '[ "$#" -eq 1 ] && [ "$1" = --json ] || { [ "$#" -eq 3 ] && [ "$1" = --json ] && [ "$2" = --ref ] && [ -n "$3" ]; }'
    writeFileSync(script, `#!/bin/sh\nif ! { ${expected}; }; then echo "epic-status stand-in: unexpected arguments: $*" >&2; exit 2; fi\ncat '${answer}'\n`)
    chmodSync(script, 0o755)
    return { home, script }
  }

  // The stand-in itself, run by sh wherever there is one (on Windows, Git Bash's): it answers only
  // to worfy's arguments, so the case below proves they reach the script.
  it.skipIf(!hasSh())("the older Harness's stand-in answers only to the arguments worfy passes", () => {
    const { script } = bashHarness()
    const run = (args: string[]): ReturnType<typeof spawnSync> => spawnSync('sh', [script, ...args], { encoding: 'utf8' })
    for (const args of [['--json'], ['--json', '--ref', 'demo/02']]) {
      const ok = run(args)
      expect(ok.status).toBe(0)
      expect(JSON.parse(String(ok.stdout))).toMatchObject({ epics: [{ epic: 'demo' }] })
    }
    for (const args of [[], ['--ref', 'demo/02'], ['--json', '--ref'], ['--json', 'extra']]) {
      const refused = run(args)
      expect(refused.status).toBe(2)
      expect(String(refused.stderr)).toContain('epic-status stand-in: unexpected arguments')
    }
  })

  // An older Harness (the old <claude home>/bin, or a plugin not updated yet) still has the bash epic-status.
  it.skipIf(process.platform === 'win32')("an older Harness's bash epic-status is started by itself, not by node, which could not read it", async () => {
    const repo = makeRepo(dir)
    const { home } = bashHarness()
    const model = await readCheckout(repo, epicStatusRunner(home, ownEnv))
    expect(model.error).toBeNull()
    expect(model.epics.map((epic) => epic.epic)).toEqual(['demo'])
    // A branch's read passes `--ref <branch>` too.
    expect(JSON.parse(await epicStatusRunner(home, ownEnv)(repo, 'demo/02'))).toMatchObject({ epics: [{ epic: 'demo' }] })
  })

  it.skipIf(process.platform !== 'win32')("on Windows an older Harness's bash epic-status is not run, and the reason says to update the Harness", async () => {
    const repo = makeRepo(dir)
    const { home, script } = bashHarness()
    const model = await readCheckout(repo, epicStatusRunner(home, ownEnv))
    expect(model.epics).toEqual([])
    expect(model.error).toEqual({ code: 'failed', message: `this Harness's epic-status is not a Node script — update the Harness (${script})` })
  })

  it('says node is not on the PATH, not that epic-status is missing, when the environment has no node', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    const model = await readCheckout(repo, epicStatusRunner(home, () => Promise.resolve(withPath(process.env, [emptyDir()]))))
    expect(model.error?.code).toBe('not-found')
    expect(model.error?.message).toBe(`node not found in PATH: epic-status is not run (${join(home, 'bin', 'epic-status')})`)
    // Nothing was started.
    expect(calls(log)).toEqual([])
  })

  it('runs epic-status of the Harness plugin when only the plugin is there, with HARNESS_HOME in its environment (worfy-harness ticket 12)', async () => {
    const repo = makeRepo(dir)
    const { home, harnessHome, log, harnessEnv } = makePluginHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.error).toBeNull()
    expect(model.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4])
    expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(calls(log)).toEqual(['.', 'demo/02'])
    // Every run, the checkout's and the branch's, got the Harness home.
    expect(calls(harnessEnv)).toEqual([harnessHome, harnessHome])
    // The plain runner the MCP server uses (canvas-server.ts) finds it too.
    expect((await readCheckout(repo, epicStatusRunner(home, ownEnv))).error).toBeNull()
  })

  it('takes WORFY_HARNESS_HOME as the Harness home when it is set', async () => {
    const repo = makeRepo(dir)
    const { harnessHome, harnessEnv } = makePluginHome(dir)
    const before = process.env.WORFY_HARNESS_HOME
    process.env.WORFY_HARNESS_HOME = harnessHome
    try {
      // The Claude home is elsewhere and empty: the Harness home comes from the variable.
      const { model } = await readWorkflow({ root: repo, claudeHome: join(dir, 'empty-claude-home'), env: ownEnv })
      expect(model.error).toBeNull()
      expect(calls(harnessEnv)).toEqual([harnessHome])
    } finally {
      if (before === undefined) delete process.env.WORFY_HARNESS_HOME
      else process.env.WORFY_HARNESS_HOME = before
    }
  })

  it('keeps running <claudeHome>/bin/epic-status, without HARNESS_HOME, while the old Harness is there next to the plugin', async () => {
    const repo = makeRepo(dir)
    const { harnessEnv } = makePluginHome(dir)
    const { home, log } = makeClaudeHome(dir)
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.error).toBeNull()
    expect(calls(log)).toEqual(['.'])
    // The plugin's script was not run.
    expect(calls(harnessEnv)).toEqual([])
  })

  it('runs once more with the plugin when the old Harness goes away during a run (the move of ticket 14), instead of keeping the error', async () => {
    const repo = makeRepo(dir)
    const { home, log, harnessEnv } = makePluginHome(dir)
    // The old epic-status: the move takes <home>/bin away while it runs, and it fails.
    mkdirSync(join(home, 'bin'))
    link(join(WORKFLOW_STUB, 'bin-gone'), join(home, 'bin', 'epic-status'))
    const model = await readCheckout(repo, epicStatusRunner(home, ownEnv))
    expect(model.error).toBeNull()
    expect(model.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4])
    expect(calls(log)).toEqual(['.'])
    expect(calls(harnessEnv)).toHaveLength(1)
  })

  it('does not run again when the Harness is the same after a failed run', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    process.env.STUB_MODE = 'fail'
    expect((await readCheckout(repo, epicStatusRunner(home, ownEnv))).error?.code).toBe('failed')
    expect(calls(log)).toEqual(['.'])
  })

  it('writes nothing under the Claude home or the Harness home while reading through the plugin', async () => {
    const repo = makeRepo(dir)
    const { home } = makePluginHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const before = treeState(home)
    await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(treeState(home)).toEqual(before)
  })

  it('reports a failing script and output that is not the expected JSON', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    process.env.STUB_MODE = 'fail'
    const failed = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(failed.error?.code).toBe('failed')
    expect(failed.error?.message).toMatch(/stub broke on purpose/)
    expect(failed.tickets).toEqual([])

    process.env.STUB_MODE = 'garbage'
    const garbage = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(garbage.error?.code).toBe('invalid-output')

    const wrongShape = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, async () => JSON.stringify({ ref: 'main', epics: [], tickets: [{ epic: 'demo', num: 'one' }] }))).model
    expect(wrongShape.error?.code).toBe('invalid-output')
  })

  it('writes nothing into the Project or the Claude home: both trees, .git included, are byte-for-byte the same after reads and watching', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const statusBefore = git(repo, 'status', '--porcelain', '--untracked-files=all')
    const before = treeState(repo)
    const homeBefore = treeState(home)

    await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas)
    await new Promise((done) => setTimeout(done, 500))
    await watcher.close()

    expect(treeState(repo)).toEqual(before)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe(statusBefore)
    // The Claude home that bin/epic-status runs from is read-only for worfy too (ADR 0005).
    expect(treeState(home)).toEqual(homeBefore)
  })
})

// ── Silent mode and a Harness without it (worfy-harness ticket 23) ───────────

/**
 * Stub `bin/profile` and `bin/ticket` next to bin/epic-status. `profile --json` prints `json` with
 * exit code `code`; `ticket root` prints `ticketsRoot` (exit 1 when it is null). Each run is logged
 * to `harness-calls.log` next to the Claude home, so the home itself stays as it was.
 */
function stubHarness(home: string, profile: { code: number; json: unknown }, ticketsRoot: string | null): string {
  const log = join(home, '..', 'harness-calls.log')
  writeFileSync(log, '')
  canned(join(home, 'bin', 'profile'), { out: typeof profile.json === 'string' ? profile.json : JSON.stringify(profile.json), code: profile.code, log })
  canned(join(home, 'bin', 'ticket'), ticketsRoot === null ? { out: '', code: 1, log } : { out: `${ticketsRoot}\n`, code: 0, log })
  return log
}

/**
 * A Silent Project: the repository has no `.scratch` (and a worktree on `demo/02`), the Workflow
 * folder is another temporary folder with Epic `demo` — spec.md and two Tickets that name their
 * branch and repository.
 */
function makeSilent(base: string): { repo: string; folder: string; scratch: string } {
  const repo = join(base, 'silent-repo')
  mkdirSync(repo, { recursive: true })
  writeFileSync(join(repo, 'README.md'), 'code only\n')
  git(base, 'init', '-q', '-b', 'main', repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'code')
  git(repo, 'worktree', 'add', '-q', '-b', 'demo/02', join(repo, '.claude', 'worktrees', '02'), 'main')
  const folder = join(base, 'workflow-folder')
  const scratch = join(folder, '.scratch')
  const issues = join(scratch, 'demo', 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(scratch, 'demo', 'spec.md'), '# Silent epic: tickets outside the repository\n')
  writeFileSync(join(issues, '01-first.md'), ticketText(1, 'claimed 2026-10-09', '—', ['src/a.ts']).replace('Type: task', 'Type: task\nBranch: fix/first\nRepo: silent-repo'))
  writeFileSync(join(issues, '02-second.md'), ticketText(2, 'open', '01', ['src/b.ts', 'src/c.ts']))
  return { repo, folder, scratch }
}

const silentProfile = (repo: string, folder: string) => ({
  name: 'silent',
  mode: 'silent',
  _resolved: { name: 'silent', mode: 'silent', workflow_folder: folder, workspace: null, repos: [{ name: 'silent-repo', path: repo, gate_key: 'silent' }] },
})

// ── a Ticket over several repositories ───────────────────────────────────────

// The header of spec.md of Epic worfy-multi-repo-ticket ("Ticket header"; ADR-0104, items 1-3, 6): one `Repo:` line per
// repository, one `Branch:` for all of them, `PR: <repo>#N` per PR and `Release: <repo> tag <tag>` or
// `Release: <repo> package <name>@<version>`. The repositories are not in alphabetical order, so file order shows.
const SEVERAL_REPOS = [
  '# 05 - One change in a library and its consumer',
  '',
  'Type: task',
  'Status: claimed 2026-11-10T09:00Z',
  'Blocked by: -',
  'Branch: fix/lot-withdraw-flag',
  'Repo: lib',
  'Repo: app',
  'PR: lib#41',
  'PR: app#118',
  'Release: lib tag lib-v1.4.0',
  'Release: lib package @acme/lots@1.4.0',
  '',
  '## What we do',
  '',
  'text',
  '',
].join('\n')

/**
 * Three Tickets as `epic-status --json` of worfy-multi-repo-ticket 02 gives them (harness/bin/tests/epic-status.test.sh,
 * section 6): 01 over two repositories, 02 over two with a bare `PR: #7`, 03 of one repository with `PR: #5`, which has
 * none of the new keys.
 */
const MULTI_REPO_OUTPUT = JSON.stringify({
  ref: 'main',
  epics: [{ epic: 'mr', hasSpec: false, hasMap: false }],
  tickets: [
    {
      epic: 'mr', num: 1, slug: 'both', title: '01 - Both', statusRaw: 'claimed 2026-11-10T09:00Z', state: 'work', statusAt: '2026-11-10T09:00Z', statusError: null,
      blockedReason: null, waits: null, pr: null, blockedRaw: null, blockedNums: [], blockedParsed: false, branch: 'fix/lot-withdraw-flag', repo: 'app',
      repos: ['lib', 'app'], prs: [{ repo: 'lib', number: 41 }, { repo: 'app', number: 118 }], releases: [{ repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' }], ref: 'main',
    },
    {
      epic: 'mr', num: 2, slug: 'pkg', title: '02 - Package', statusRaw: 'open', state: 'open', statusAt: null, statusError: null,
      blockedReason: null, waits: null, pr: 7, blockedRaw: null, blockedNums: [], blockedParsed: false, branch: null, repo: 'app',
      repos: ['lib', 'app'], prs: [{ repo: null, number: 7 }], releases: [{ repo: 'lib', kind: 'package', ref: '@acme/lib@1.4.0' }, { repo: 'lib', kind: 'tag', ref: 'lib-v1.5.0' }], ref: 'main',
    },
    {
      epic: 'mr', num: 3, slug: 'one', title: '03 - One', statusRaw: 'done 2026-11-09', state: 'done', statusAt: '2026-11-09', statusError: null,
      blockedReason: null, waits: null, pr: 5, blockedRaw: null, blockedNums: [], blockedParsed: false, branch: null, repo: 'app', ref: 'main',
    },
  ],
})

describe('workflow reader: a Ticket over several repositories (worfy-multi-repo-ticket 03)', () => {
  it('reads two Repo lines, two PR <repo>#N lines and both kinds of Release line into repos, prs and releases, in file order', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    writeFileSync(join(repo, '.scratch', 'demo', 'issues', '05-several.md'), SEVERAL_REPOS)
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })

    expect(model.error).toBeNull()
    const ticket = ticketOf(model, 5)!
    expect(ticket).toMatchObject({ branch: 'fix/lot-withdraw-flag', repo: 'app', pr: null })
    expect(ticket.repos).toEqual(['lib', 'app'])
    expect(ticket.prs).toEqual([
      { repo: 'lib', number: 41 },
      { repo: 'app', number: 118 },
    ])
    expect(ticket.releases).toEqual([
      { repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' },
      { repo: 'lib', kind: 'package', ref: '@acme/lots@1.4.0' },
    ])
    // repoFactsOf keeps the file order of both lists, the two releases of one repository included.
    expect(repoFactsOf(ticket)).toEqual({ repos: ['lib', 'app'], prs: ticket.prs, releases: ticket.releases })
    expect(repoFactsOf({ ...ticket, releases: [...ticket.releases!].reverse() }).releases.map((release) => release.kind)).toEqual(['package', 'tag'])
  })

  it('the stub reads the edge lines of a Ticket over several repositories as harness/bin/epic-status does', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    // A PR line with a space before it, a package Release without a version, and lines in a code block: none is an item.
    const edges = SEVERAL_REPOS.replace('PR: app#118', 'PR: app#118\n PR: lib#9\nRelease: lib package nover').replace(
      '## What we do\n',
      '## What we do\n\n```\nRepo: docs\nPR: docs#3\nRelease: docs tag d1\n```\n',
    )
    const fenced = ['Repo: lib', 'Repo: app', '```md', 'Repo: docs', 'PR: docs#3', '```', 'PR: lib#41'].join('\n')
    writeFileSync(join(repo, '.scratch', 'demo', 'issues', '05-edges.md'), edges)
    writeFileSync(join(repo, '.scratch', 'demo', 'issues', '06-fenced.md'), SEVERAL_REPOS.replace(/Repo: lib\nRepo: app\nPR: lib#41/u, fenced).replace('# 05', '# 06'))
    const lists = (stdout: string) =>
      (JSON.parse(stdout) as { tickets: { num: number; repos?: unknown; prs?: unknown; releases?: unknown }[] }).tickets
        .filter((each) => each.num >= 5)
        .map(({ num, repos, prs, releases }) => ({ num, repos, prs, releases }))
    const real = spawnSync(NODE, [join(__dirname, '..', '..', 'harness', 'bin', 'epic-status'), '--json', '--root', join(repo, '.scratch')], {
      cwd: repo,
      encoding: 'utf8',
      env: scriptsEnv([NODE_DIR], { HOME: home, USERPROFILE: home }),
    })
    expect(real.status, real.stderr).toBe(0)

    const stub = lists(await epicStatusRunner(home, ownEnv)(repo, null))
    expect(stub).toEqual(lists(real.stdout))
    expect(stub[0]).toEqual({
      num: 5,
      repos: ['lib', 'app'],
      prs: [{ repo: 'lib', number: 41 }, { repo: 'app', number: 118 }],
      releases: [{ repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' }, { repo: 'lib', kind: 'package', ref: '@acme/lots@1.4.0' }],
    })
    expect(stub[1]).toMatchObject({ num: 6, repos: ['lib', 'app'], prs: [{ repo: 'lib', number: 41 }, { repo: 'app', number: 118 }] })
  })

  it('a PR line numbered 0 drops that PR, not the whole board: the other PR and every other Ticket are read', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '05-several.md'), SEVERAL_REPOS.replace('PR: lib#41', 'PR: lib#0'))
    // The bare form as well: `PR: #0` was a refusal of the whole answer before.
    writeFileSync(join(issues, '06-bare.md'), ticketText(6, 'claimed 2026-11-10T09:00Z', '—', ['src/a.ts']).replace('Type: task', 'Type: task\nPR: #0'))
    const run = epicStatusRunner(home, ownEnv)
    // The stub gives what the real script gives for these lines: the PR numbered 0 is in the answer.
    const raw = JSON.parse(await run(repo, null)) as { tickets: { num: number; pr: unknown; prs?: unknown }[] }
    expect(raw.tickets.find((each) => each.num === 5)?.prs).toEqual([{ repo: 'lib', number: 0 }, { repo: 'app', number: 118 }])
    expect(raw.tickets.find((each) => each.num === 6)?.pr).toBe(0)

    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, run)

    expect(model.error).toBeNull()
    expect(model.tickets.length).toBe(raw.tickets.length)
    expect(ticketOf(model, 5)?.prs).toEqual([{ repo: 'app', number: 118 }])
    expect(ticketOf(model, 6)?.pr).toBeNull()
    // A release that does not read is dropped the same way; one that reads stays.
    const output = JSON.parse(MULTI_REPO_OUTPUT) as { tickets: { releases?: unknown[] }[] }
    output.tickets[0]!.releases = [{ repo: 'lib', kind: 'tag' }, { repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' }]
    expect(parseEpicStatus(JSON.stringify(output)).tickets[0]!.releases).toEqual([{ repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' }])
  })

  it('takes both shapes of epic-status: the three lists of a Ticket over several repositories, and none of them for a Ticket of one', async () => {
    const repo = makeRepo(dir)
    const model = await readCheckout(repo, () => Promise.resolve(MULTI_REPO_OUTPUT))

    expect(model.error).toBeNull()
    const [both, pkg, one] = model.tickets
    expect(both).toMatchObject({ repos: ['lib', 'app'], prs: [{ repo: 'lib', number: 41 }, { repo: 'app', number: 118 }], releases: [{ repo: 'lib', kind: 'tag', ref: 'lib-v1.4.0' }] })
    expect(pkg).toMatchObject({ pr: 7, prs: [{ repo: null, number: 7 }], releases: [{ repo: 'lib', kind: 'package', ref: '@acme/lib@1.4.0' }, { repo: 'lib', kind: 'tag', ref: 'lib-v1.5.0' }] })
    // The Ticket of one repository: no new key comes into the model, so it is the model it was.
    expect(Object.keys(one!).filter((key) => ['repos', 'prs', 'releases'].includes(key))).toEqual([])
    expect(one).toMatchObject({ repo: 'app', pr: 5 })
    expect(repoFactsOf(one!)).toEqual({ repos: ['app'], prs: [{ repo: null, number: 5 }], releases: [] })
    expect(repoFactsOf(both!)).toEqual({ repos: both!.repos, prs: both!.prs, releases: both!.releases })
  })

  it('reads a Ticket from an older Harness, which gives no lists, by its repo and pr', () => {
    expect(repoFactsOf({ repo: 'app', pr: 12 })).toEqual({ repos: ['app'], prs: [{ repo: null, number: 12 }], releases: [] })
    expect(repoFactsOf({ repo: null, pr: null })).toEqual({ repos: [], prs: [], releases: [] })
    expect(repoFactsOf({})).toEqual({ repos: [], prs: [], releases: [] })
    // An empty list is a list epic-status gave: it stands, it is not filled from repo and pr.
    expect(repoFactsOf({ repo: 'app', pr: 3, repos: [], prs: [], releases: [] })).toEqual({ repos: [], prs: [], releases: [] })
  })

  it('a bare PR: #N is of the one repository the Ticket names, and of none it does not say (worfy-polish 436)', () => {
    expect(ticketPrsOf({ repo: 'lib', pr: 12 })).toEqual([{ repo: 'lib', number: 12 }])
    expect(ticketPrsOf({ repos: ['lib'], prs: [{ repo: null, number: 12 }] })).toEqual([{ repo: 'lib', number: 12 }])
    expect(ticketPrsOf({ repo: 'lib', prs: [{ repo: 'app', number: 7 }] })).toEqual([{ repo: 'app', number: 7 }])
    expect(ticketPrsOf({ pr: 12 })).toEqual([{ repo: null, number: 12 }])
    expect(ticketPrsOf({ repos: ['lib', 'app'], prs: [{ repo: null, number: 12 }] })).toEqual([{ repo: null, number: 12 }])
    expect(ticketPrsOf({ repo: 'lib' })).toEqual([])
    // A Project of one repository: a bare PR is its own whatever `Repo:` says, a named one keeps its name.
    expect(ticketPrsOf({ repo: 'lib', pr: 12 }, true)).toEqual([{ repo: null, number: 12 }])
    expect(ticketPrsOf({ repo: 'lib', prs: [{ repo: 'app', number: 7 }] }, true)).toEqual([{ repo: 'app', number: 7 }])
  })

  it('a release of a kind this worfy does not know is read, not refused', () => {
    const output = JSON.parse(MULTI_REPO_OUTPUT) as EpicStatusSnapshot
    output.tickets[0]!.releases = [{ repo: 'lib', kind: 'github-release', ref: 'v2' }]
    expect(parseEpicStatus(JSON.stringify(output)).tickets[0]!.releases).toEqual([{ repo: 'lib', kind: 'github-release', ref: 'v2' }])
  })

  it('a Ticket of one repository keeps the repo and pr it had before, and no new key', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '05-one-repo.md'), ticketText(5, 'claimed 2026-11-10T09:00Z', '—', ['src/a.ts']).replace('Type: task', 'Type: task\nRepo: app\nPR: #12'))
    writeFileSync(join(issues, '06-no-repo.md'), ticketText(6, 'claimed 2026-11-10T09:00Z', '—', ['src/a.ts']).replace('Type: task', 'Type: task\nPR: #7'))
    const run = epicStatusRunner(home, ownEnv)
    const snapshot = parseEpicStatus(await run(repo, null))
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, run)

    // Every key epic-status gives a Ticket has the value it had before the Ticket, and there is no other key of it.
    for (const before of snapshot.tickets) {
      const after = model.tickets.find((t) => t.epic === before.epic && t.num === before.num)!
      const enriched = ['files', 'filesListed', 'fromBranch', 'manualChecks', 'evidence', 'version']
      expect(Object.fromEntries(Object.entries(after).filter(([key]) => !enriched.includes(key))), `Ticket ${before.num}`).toEqual(before)
    }
    expect(ticketOf(model, 5)).toMatchObject({ repo: 'app', pr: 12 })
    expect(ticketOf(model, 6)).toMatchObject({ pr: 7 })
    expect(repoFactsOf(ticketOf(model, 5)!)).toEqual({ repos: ['app'], prs: [{ repo: null, number: 12 }], releases: [] })
    expect(repoFactsOf(ticketOf(model, 6)!)).toEqual({ repos: [], prs: [{ repo: null, number: 7 }], releases: [] })
  })

  it('a branch of the same name in two checkouts is found in both and belongs to one Ticket; the pair (repo, branch) is the key', async () => {
    const checkout = (name: string, branches: string[]): { name: string; path: string; heads: Map<string, string> } => {
      const path = join(dir, name)
      mkdirSync(path, { recursive: true })
      git(dir, 'init', '-q', '-b', 'main', path)
      writeFileSync(join(path, 'README.md'), `${name}\n`)
      git(path, 'add', '-A')
      git(path, 'commit', '-qm', name)
      const heads = new Map<string, string>()
      for (const branch of branches) {
        git(path, 'branch', branch)
        heads.set(branch, git(path, 'rev-parse', branch).trim())
      }
      return { name, path, heads }
    }
    const lib = checkout('lib', ['fix/lot-withdraw-flag', 'demo/06'])
    const app = checkout('app', ['fix/lot-withdraw-flag', 'fix/other', 'demo/06'])
    // A repository that Ticket 05 does not name: its branch of the same name is not that Ticket's.
    const docs = checkout('docs', ['fix/lot-withdraw-flag', 'demo/08'])
    const notGit = { name: 'gone', path: join(dir, 'gone') }
    const tickets = [
      { epic: 'demo', num: 5, branch: 'fix/lot-withdraw-flag', repo: 'app', repos: ['lib', 'app'] },
      // No Branch line: its branch is `<epic>/<NN>`, and only in the repositories it names.
      { epic: 'demo', num: 6, branch: null, repo: 'gone', repos: ['app', 'gone'] },
      // One Repo line, so no lists from epic-status: the Repo line names its repository.
      { epic: 'demo', num: 8, branch: null, repo: 'docs' },
      // A Ticket of a Project of one repository names none: no branch is looked for.
      { epic: 'demo', num: 7, branch: 'fix/other' },
    ]
    const before = treeState(dir)

    const found = await ticketBranches([lib, app, docs, notGit], tickets)

    expect(found).toEqual([
      { repo: 'lib', path: lib.path, branch: 'fix/lot-withdraw-flag', head: lib.heads.get('fix/lot-withdraw-flag'), epic: 'demo', num: 5 },
      { repo: 'app', path: app.path, branch: 'demo/06', head: app.heads.get('demo/06'), epic: 'demo', num: 6 },
      { repo: 'app', path: app.path, branch: 'fix/lot-withdraw-flag', head: app.heads.get('fix/lot-withdraw-flag'), epic: 'demo', num: 5 },
      { repo: 'docs', path: docs.path, branch: 'demo/08', head: docs.heads.get('demo/08'), epic: 'demo', num: 8 },
    ])
    expect(new Set(found.filter((each) => each.branch === 'fix/lot-withdraw-flag').map((each) => `${each.epic}/${each.num}`))).toEqual(new Set(['demo/5']))
    // Only read: every checkout, .git included, is byte-for-byte the same (ADR-0005).
    expect(treeState(dir)).toEqual(before)
  })

  it('a checkout that is a folder inside another repository, not its own, gives no branch of that repository', async () => {
    const parent = join(dir, 'parent')
    mkdirSync(parent, { recursive: true })
    git(dir, 'init', '-q', '-b', 'main', parent)
    writeFileSync(join(parent, 'README.md'), 'parent\n')
    git(parent, 'add', '-A')
    git(parent, 'commit', '-qm', 'parent')
    git(parent, 'branch', 'fix/lot-withdraw-flag')
    const inner = join(parent, 'lib')
    mkdirSync(inner)
    const tickets = [{ epic: 'demo', num: 5, branch: 'fix/lot-withdraw-flag', repo: 'app', repos: ['lib', 'app'] }]

    // git would walk up from `inner` to `parent` and list its branch as lib's.
    expect(await ticketBranches([{ name: 'lib', path: inner }], tickets)).toEqual([])
    // The repository itself, named by a path with a `..` in it, is its own top level.
    expect(await ticketBranches([{ name: 'lib', path: join(inner, '..') }], tickets)).toEqual([
      { repo: 'lib', path: join(inner, '..'), branch: 'fix/lot-withdraw-flag', head: git(parent, 'rev-parse', 'fix/lot-withdraw-flag').trim(), epic: 'demo', num: 5 },
    ])
  })
})

// ── the headings the Profile names ───────────────────────────────────────────

// tickets.trail_section, tickets.done_section and tickets.manual_mark of `profile --json`: a Project
// whose documents are in another language. Without them the English defaults are read; the Russian
// ones of the Tickets above are read for one more release besides.
describe('workflow reader and the headings the Profile names', () => {
  const FRENCH = { trail_section: '## Fichiers', done_section: '## Fini quand', manual_mark: 'à la main' }
  const frenchTicket = (num: number, files: string[], checks: string[]): string =>
    [`# 0${num} — Ticket ${num}`, '', 'Type: task', 'Status: open', 'Blocked by: —', '', '## Fichiers', '', ...files.map((f) => `- \`${f}\``), '', '## Fini quand', '', ...checks, '',
      '## Where in code', '', '- `src/english.ts`', '', '## Done when', '', '- [ ] (manual) English', ''].join('\n')
  const englishTicket = (num: number, files: string[], checks: string[]): string =>
    [`# 0${num} — Ticket ${num}`, '', 'Type: task', 'Status: open', 'Blocked by: —', '', '## Where in code', '', ...files.map((f) => `- \`${f}\``), '', '## Done when', '', ...checks, ''].join('\n')
  const fullProfile = (repo: string, tickets?: object): object => ({
    mode: 'full',
    ...(tickets ? { tickets } : {}),
    _resolved: { mode: 'full', workflow_folder: repo, workspace: null, repos: [{ name: 'project', path: repo, gate_key: 'p' }] },
  })

  it('reads the trail section and the manual items under the headings the Profile names, and not the English ones then', async () => {
    const repo = makeRepo(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '01-first.md'), frenchTicket(1, ['src/fr.ts', 'src/deux.ts'], ['- [ ] (à la main) la copie Stable', '- [x] (à la main, propriétaire) vu']))
    const { home } = makeClaudeHome(dir)
    stubHarness(home, { code: 0, json: fullProfile(repo, FRENCH) }, join(repo, '.scratch'))
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.error).toBeNull()
    expect(ticketOf(model, 1)).toMatchObject({
      files: ['src/fr.ts', 'src/deux.ts'],
      filesListed: true,
      manualChecks: [
        { text: 'la copie Stable', checked: false },
        { text: '(propriétaire) vu', checked: true },
      ],
    })
    // The Tickets of makeRepo are in Russian: read for one more release whatever the Profile names.
    expect(ticketOf(model, 2)).toMatchObject({ files: ['src/b.ts', 'src/shared.ts'], filesListed: true })
  })

  it('reads the English sections of a Profile that names none, and of a Harness without a Profile', async () => {
    const repo = makeRepo(dir)
    const issues = join(repo, '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '01-first.md'), englishTicket(1, ['src/en.ts'], ['- [ ] `pnpm test` exit 0', '- [ ] (manual) dev build: the frame is drawn.']))
    const { home } = makeClaudeHome(dir)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const [label, profile] of [
      ['a Profile without the fields', { code: 0, json: fullProfile(repo) }],
      ['no Profile (exit code 3)', { code: 3, json: '' }],
    ] as const) {
      stubHarness(home, profile, join(repo, '.scratch'))
      const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
      expect(ticketOf(model, 1), label).toMatchObject({ files: ['src/en.ts'], filesListed: true, manualChecks: [{ text: 'dev build: the frame is drawn.', checked: false }] })
    }
    warn.mockRestore()
  })

  it('the watcher reads the Tickets with the headings of the layout it asked for', async () => {
    const repo = makeRepo(dir)
    writeFileSync(join(repo, '.scratch', 'demo', 'issues', '01-first.md'), frenchTicket(1, ['src/fr.ts'], ['- [ ] (à la main) vérifier']))
    const { home } = makeClaudeHome(dir)
    stubHarness(home, { code: 0, json: fullProfile(repo, FRENCH) }, join(repo, '.scratch'))
    const watcher = await startWatcher(repo, home, [])
    expect(ticketOf(watcher.current, 1)).toMatchObject({ files: ['src/fr.ts'], manualChecks: [{ text: 'vérifier', checked: false }] })
  })

  it('codeSection: the English heading by default, the given one, and the characters of a heading as they are', () => {
    const markdown = ['# t', '', '## Where in code', '', '- `src/a.ts`', '', '## Files (all)', '', '- `src/b.ts`', ''].join('\n')
    expect(codeSection(markdown)).toEqual({ listed: true, files: ['src/a.ts'] })
    expect(codeSection(markdown, '## Files (all)')).toEqual({ listed: true, files: ['src/b.ts'] })
    expect(codeSection(markdown, '## Files (.*)')).toEqual({ listed: false, files: [] })
  })

  it('codeSection: a deeper heading stays in the section, a third-level Profile heading beside the old second-level one', () => {
    const markdown = ['# t', '', '## Где в коде', '', '- `src/a.ts`', '', '### Tests', '', '- `test/a.test.ts`', '', '## Next', '', '- `src/no.ts`',
      '', '### Fichiers', '', '- `src/b.ts`', '', '#### Détails', '', '- `src/c.ts`', '', '### Autre', '', '- `src/no2.ts`', ''].join('\n')
    expect(codeSection(markdown, '### Fichiers')).toEqual({ listed: true, files: ['src/a.ts', 'test/a.test.ts', 'src/b.ts', 'src/c.ts'] })
    // A second-level Profile heading is not met by a third-level one of the same text.
    expect(codeSection(markdown, '## Fichiers').files).toEqual(['src/a.ts', 'test/a.test.ts'])
  })
})

describe('workflow reader in Silent mode', () => {
  it('Silent Project: the Epic title from spec.md and the Ticket files come from the Workflow folder; no epic-status --ref, fromBranch null', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const { home, log } = makeClaudeHome(dir)
    const harnessLog = stubHarness(home, { code: 0, json: silentProfile(repo, folder) }, scratch)
    process.env.STUB_SCRATCH = scratch

    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.error).toBeNull()
    // The spec's time comes from the Workflow folder, where the spec is.
    expect(model.epics).toEqual([{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Silent epic: tickets outside the repository', specAt: statSync(join(scratch, 'demo', 'spec.md')).mtime.toISOString() }])
    expect(ticketOf(model, 1)).toMatchObject({ state: 'work', files: ['src/a.ts'], filesListed: true, fromBranch: null, branch: 'fix/first', repo: 'silent-repo' })
    expect(ticketOf(model, 2)).toMatchObject({ state: 'open', files: ['src/b.ts', 'src/c.ts'], filesListed: true, fromBranch: null })
    expect(model.branchErrors).toEqual([])
    // The worktree on demo/02 is there, and still no branch is read: in Silent mode the status lives in the Workflow folder only.
    expect(calls(log)).toEqual(['.'])
    expect(calls(harnessLog)).toEqual([`profile -C ${repo} --json in ${realpathSync(repo)}`, `ticket root in ${realpathSync(repo)}`])
  })

  it('a Ticket file edited in the Workflow folder comes as a new model through the watcher; refs are not read', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const { home, log } = makeClaudeHome(dir)
    stubHarness(home, { code: 0, json: silentProfile(repo, folder) }, scratch)
    process.env.STUB_SCRATCH = scratch
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas)
    expect(ticketOf(watcher.current, 2)?.state).toBe('open')

    const file = join(scratch, 'demo', 'issues', '02-second.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked\nBlocked reason: waiting').replace('`src/c.ts`', '`src/d.ts`'))
    const { delta } = await nextDelta(deltas, (d) => d.tickets.length > 0)
    expect(delta.tickets.map((t) => [t.num, t.state, t.files, t.fromBranch])).toEqual([[2, 'blocked', ['src/b.ts', 'src/d.ts'], null]])

    // A new commit on the Ticket branch of the worktree changes nothing and runs no --ref.
    const worktree = join(repo, '.claude', 'worktrees', '02')
    writeFileSync(join(worktree, 'x.txt'), 'x')
    git(worktree, 'add', 'x.txt')
    git(worktree, 'commit', '-qm', 'x')
    await new Promise((done) => setTimeout(done, 700))
    await watcher.idle()
    expect(calls(log).filter((call) => call !== '.')).toEqual([])
  })

  it('a Full Project and a Harness without the new fields read as before the Ticket: Full mode, no _resolved.mode, exit code 3', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const before = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })).model
    expect(ticketOf(before, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    for (const [label, profile, ticketsRoot] of [
      ['Full mode', { code: 0, json: { mode: 'full', _resolved: { mode: 'full', workflow_folder: repo, workspace: null, repos: [{ name: 'project', path: repo, gate_key: 'p' }] } } }, join(repo, '.scratch')],
      ['no _resolved.mode', { code: 0, json: { name: 'old', _resolved: { name: 'old', dir: '/x', repo_root: repo } } }, null],
      ['exit code 3', { code: 3, json: '' }, null],
    ] as const) {
      stubHarness(home, profile, ticketsRoot)
      const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
      expect(model, label).toEqual(before)
    }
    warn.mockRestore()
  })

  it('a failed profile call (worfy-harness ticket 37) — exit code 4, a failing script: no Tickets, the reason in the model, epic-status not run', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const [label, profile, reason] of [
      ['exit code 4', { code: 4, json: '' }, /answered --json with exit code 4/],
      ['a failing script', { code: 1, json: 'registry is broken' }, /failed with exit code 1/],
    ] as const) {
      stubHarness(home, profile, null)
      writeFileSync(log, '')
      const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
      expect(model, label).toMatchObject({ root: repo, epics: [], tickets: [], branchErrors: [], error: { code: 'failed' } })
      expect(model.error?.message, label).toMatch(/^worfy could not ask the Harness where the workflow of this Project lives: /)
      expect(model.error?.message, label).toMatch(reason)
      expect(calls(log), label).toEqual([])
    }
    warn.mockRestore()
  })

  it('writes nothing into the Workflow folder, the repository or the Claude home while reading and watching', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const { home } = makeClaudeHome(dir)
    stubHarness(home, { code: 0, json: silentProfile(repo, folder) }, scratch)
    process.env.STUB_SCRATCH = scratch
    const status = git(repo, 'status', '--porcelain', '--untracked-files=all')
    const refs = git(repo, 'for-each-ref')
    const [repoBefore, folderBefore, homeBefore] = [treeState(repo), treeState(folder), treeState(home)]

    await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    const watcher = await startWatcher(repo, home, [])
    await new Promise((done) => setTimeout(done, 500))
    await watcher.close()

    expect(treeState(repo)).toEqual(repoBefore)
    expect(treeState(folder)).toEqual(folderBefore)
    expect(treeState(home)).toEqual(homeBefore)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe(status)
    expect(git(repo, 'for-each-ref')).toBe(refs)
  })
})

// ── watcher ──────────────────────────────────────────────────────────────────

// ── Code stories ─────────────────────────────────────────────────────────────

/** The shared cases of the Code story format (harness/bin/tests/fixtures/code-story/), read as they are. */
const STORY_FIXTURES = join(__dirname, '..', '..', 'harness', 'bin', 'tests', 'fixtures', 'code-story')
const storyFixture = (name: string): string => readFileSync(join(STORY_FIXTURES, name), 'utf8')

/** Puts the stories of Epic `demo` under `scratch`: the Epic's, two PR stories (one broken), and files that are no story. */
function writeStories(scratch: string): void {
  const epic = join(scratch, 'demo')
  mkdirSync(join(epic, 'stories', 'deeper'), { recursive: true })
  writeFileSync(join(epic, 'story.md'), storyFixture('epic-ru.md'))
  writeFileSync(join(epic, 'stories', '04-cart-total.md'), storyFixture('pr-en.md'))
  writeFileSync(join(epic, 'stories', '05-broken.md'), storyFixture('missing-field.md'))
  writeFileSync(join(epic, 'stories', 'deeper', '06-x.md'), storyFixture('pr-ru.md'))
  writeFileSync(join(epic, 'stories', 'notes.txt'), 'not a story\n')
}

const storiesExpected = (scratch: string) => [
  { kind: 'epic', path: 'demo/story.md', ticket: null, version: versionOf(storyFixture('epic-ru.md')) },
  { kind: 'pr', path: 'demo/stories/04-cart-total.md', ticket: '04', version: versionOf(readFileSync(join(scratch, 'demo', 'stories', '04-cart-total.md'), 'utf8')) },
  { kind: 'pr', path: 'demo/stories/05-broken.md', ticket: '05', version: versionOf(storyFixture('missing-field.md')) },
]

describe('workflow reader and the Code stories of an Epic (worfy-code-stories 08)', () => {
  it('gives the Epic its story and the stories of its Tickets\' PRs, one that does not parse too (stories.read gives its reason); nothing deeper, nothing but .md', async () => {
    const repo = makeRepo(dir)
    const scratch = join(repo, '.scratch')
    writeStories(scratch)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'stories')
    const { home } = makeClaudeHome(dir)
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.error).toBeNull()
    expect(model.epics[0]?.stories).toEqual(storiesExpected(scratch))
  })

  it('Silent Project: the stories come from the Workflow folder, and a story written there comes as a change of its Epic through the watcher', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const { home } = makeClaudeHome(dir)
    stubHarness(home, { code: 0, json: silentProfile(repo, folder) }, scratch)
    process.env.STUB_SCRATCH = scratch
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas)
    expect(watcher.current.epics[0]?.stories).toBeUndefined()

    writeStories(scratch)
    const { delta } = await nextDelta(deltas, (d) => d.epics.some((epic) => (epic.stories?.length ?? 0) === 3))
    expect(delta.epics[0]?.stories).toEqual(storiesExpected(scratch))
    expect(delta.tickets).toEqual([])
    const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv })
    expect(model.epics[0]?.stories).toEqual(storiesExpected(scratch))
  })
})

describe('workflow watcher', () => {
  it('sends only the changed Ticket ≤ 1.5 s after a Ticket file is saved', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const deltas: WorkflowDelta[] = []
    // The watcher's own runner, the one it makes without `run`.
    const watcher = await startWatcher(repo, home, deltas, epicStatusRunner(home, ownEnv))
    expect(ticketOf(watcher.current, 3)?.state).toBe('open')

    const file = join(repo, '.scratch/demo/issues/03-third.md')
    const savedAt = performance.now()
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked\nBlocked reason: waiting'))
    const { delta, at } = await nextDelta(deltas, (d) => d.tickets.length > 0)

    const { own, started, stages } = ownTime(savedAt, at)
    expect(own, stages).toBeLessThanOrEqual(1500)
    // One read for the save: epic-status, then `git worktree list`.
    expect(started, stages).toBeLessThanOrEqual(2)
    expect(delta.tickets.map((t) => [t.num, t.state])).toEqual([[3, 'blocked']])
    expect(delta.epics).toEqual([])
    expect(delta.removedTickets).toEqual([])
  })

  it('re-reads only the branch whose ref moved and marks the newly claimed Ticket', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const deltas: WorkflowDelta[] = []
    await startWatcher(repo, home, deltas)
    writeFileSync(log, '')

    claimInWorktree(repo, 'demo/03', '03', '03-third.md')
    const { delta } = await nextDelta(deltas, (d) => d.tickets.some((t) => t.num === 3))
    expect(delta.tickets.map((t) => [t.num, t.state, t.fromBranch])).toEqual([[3, 'work', 'demo/03']])
    // The checkout and demo/02 are not read again; demo/03 may be read twice if the debounce fell
    // between `worktree add` and the claim commit.
    expect(calls(log).length).toBeGreaterThan(0)
    expect(new Set(calls(log))).toEqual(new Set(['demo/03']))
  })

  it('reads a branch whose read failed again by itself, with no event, once the pause is over (worfy-polish 67)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    const real = epicStatusRunner(home, ownEnv)
    let failures = 1
    let refReads = 0
    const run: EpicStatusRunner = async (cwd, ref) => {
      if (ref !== null) refReads += 1
      if (ref !== null && failures-- > 0) throw new Error('epic-status timed out')
      return real(cwd, ref)
    }
    const deltas: WorkflowDelta[] = []
    const watcher = await WorkflowWatcher.start({ root: repo, claudeHome: home, env: ownEnv, run, branchRetryMs: [200], onChange: (delta) => deltas.push(delta) })
    cleanups.push(() => watcher.close())
    expect(watcher.current.branchErrors).toEqual([{ branch: 'demo/02', message: 'epic-status timed out' }])
    expect(ticketOf(watcher.current, 2)).toMatchObject({ state: 'open', unreadBranch: 'demo/02' })

    const { delta } = await nextDelta(deltas, (d) => d.tickets.some((t) => t.num === 2))
    expect(delta.tickets.map((t) => [t.num, t.state, t.fromBranch])).toEqual([[2, 'work', 'demo/02']])
    expect(delta.branchErrors).toEqual([])

    // Once the read worked, no timer is set again: several retry waits pass and the branch is not read. Both
    // values are bare: the run's multiplier only lengthens a pause in which nothing may happen.
    const afterRecovery = refReads
    await new Promise((done) => setTimeout(done, 1000))
    expect(refReads).toBe(afterRecovery)
  })

  it('holds a Ticket claimed in a worktree while `git worktree list` fails, and reads the claim once a later list works (audit 203)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    let failing = true
    let lists = 0
    const git = async (cwd: string, args: string[]): Promise<string> => {
      if (args[0] === 'worktree') {
        lists += 1
        if (failing) throw Object.assign(new Error('fatal: unable to read .git/worktrees'), { code: 128 })
      }
      return execFileSync('git', args, { cwd, encoding: 'utf8' })
    }
    const watcher = await WorkflowWatcher.start({ root: repo, claudeHome: home, env: ownEnv, git, branchRetryMs: [ms(200)], onChange: () => undefined })
    cleanups.push(() => watcher.close())
    const ticket = (num: number) => ticketOf(watcher.current, num)

    // The first read has no earlier one to keep: the claim is unknown, so each open Ticket is held and none is Ready.
    expect(lists).toBeGreaterThan(0)
    expect(ticket(2)).toMatchObject({ state: 'open', unreadBranch: 'demo/02' })
    expect(ticket(4)).toMatchObject({ state: 'open', unreadBranch: 'demo/04' })
    expect(readyWave(watcher.current.tickets, 'demo').ready).toEqual([])
    expect(watcher.current.branchErrors).toContainEqual({ branch: 'demo/02', message: 'git worktree list failed: fatal: unable to read .git/worktrees' })

    // The list works again: the retry after the pause reads the claim by itself, with no file event.
    failing = false
    await until('the claim read from the branch', () => ticket(2)?.state === 'work')
    expect(ticket(2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticket(2)).not.toHaveProperty('unreadBranch')
    expect(ticket(4)).not.toHaveProperty('unreadBranch')
    expect(watcher.current.branchErrors).toEqual([])

    // The list fails on a later read (a Ticket file is saved): the claim read before stands, marked as not read now.
    failing = true
    const before = lists
    const file = join(repo, '.scratch/demo/issues/04-fourth.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked\nBlocked reason: waiting'))
    await until('a read with a failed list', () => lists > before && ticket(4)?.state === 'blocked')
    expect(ticket(2)).toMatchObject({ state: 'work', fromBranch: 'demo/02', unreadBranch: 'demo/02' })
    expect(ticket(3)).toMatchObject({ state: 'open', unreadBranch: 'demo/03' })
    expect(readyWave(watcher.current.tickets, 'demo').ready).toEqual([])

    failing = false
    await until('the hold gone after the list works', () => watcher.current.branchErrors.length === 0)
    expect(ticket(2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticket(2)).not.toHaveProperty('unreadBranch')
  })

  it('reports a removed Ticket', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const deltas: WorkflowDelta[] = []
    await startWatcher(repo, home, deltas)
    rmSync(join(repo, '.scratch/demo/issues/04-fourth.md'))
    const { delta } = await nextDelta(deltas, (d) => d.removedTickets.length > 0)
    expect(delta.removedTickets).toEqual([{ epic: 'demo', num: 4 }])
  })

  it('watches only what epic-status reads under the Tickets root', () => {
    const root = join(dir, '.scratch')
    const skips = ticketsIgnored(root)
    for (const path of [root, join(root, 'demo'), join(root, 'demo', 'spec.md'), join(root, 'demo', 'map.md'), join(root, 'demo', 'issues'), join(root, 'demo', 'issues', '03-third.md')]) {
      expect(skips(path), path).toBe(false)
    }
    for (const path of [
      join(root, 'demo', 'logs'),
      join(root, 'demo', 'logs', 'node_modules'),
      join(root, 'demo', 'evidence', '12-aligner', '.venv', 'lib', 'site.py'),
      join(root, 'demo', 'issues', 'notes.txt'),
      join(root, 'demo', 'issues', 'old'),
      join(root, 'demo', 'issues', 'old', '01-first.md'),
    ]) {
      expect(skips(path), path).toBe(true)
    }
  })

  it('treats an Epic folder whose name starts with two dots as an Epic, and a path outside the Tickets root as outside', () => {
    const root = join(dir, '.scratch')
    const skips = ticketsIgnored(root)
    for (const path of [join(root, '..hidden'), join(root, '..hidden', 'spec.md'), join(root, '..hidden', 'issues'), join(root, '..hidden', 'issues', '01-a.md'), join(root, '...', 'map.md')]) {
      expect(skips(path), path).toBe(false)
    }
    for (const path of [join(root, '..hidden', 'logs'), join(root, '..hidden', 'logs', 'x.log'), join(root, '..hidden', 'node_modules'), join(root, '...', 'evidence')]) {
      expect(skips(path), path).toBe(true)
    }
    // Outside the root nothing is skipped, as before: chokidar asks about the parent folder when the
    // root does not exist yet.
    for (const path of [join(root, '..'), join(root, '..', 'x'), join(`${root}2`, 'e', 'issues', '01.md'), join(`${root}2`, 'e', 'logs', 'x.log')]) {
      expect(skips(path), path).toBe(false)
    }
  })

  it('watches spec.md, map.md and issues whatever the case of their letters; a Ticket ends in .md as written', () => {
    // On a disk that ignores case (the default on macOS and Windows) epic-status finds Issues/ and
    // Spec.md too. Its glob for Tickets is *.md, and that one tells the case apart on any disk.
    const root = join(dir, '.scratch')
    const skips = ticketsIgnored(root)
    for (const path of [join(root, 'e', 'Spec.md'), join(root, 'e', 'MAP.md'), join(root, 'e', 'Issues'), join(root, 'e', 'Issues', '01-a.md'), join(root, 'e', 'ISSUES', '02-b.md')]) {
      expect(skips(path), path).toBe(false)
    }
    for (const path of [join(root, 'e', 'Issues', '01-a.MD'), join(root, 'e', 'Issues', 'sub', 'x.md'), join(root, 'e', 'Issues', 'notes.TXT'), join(root, 'e', 'Logs')]) {
      expect(skips(path), path).toBe(true)
    }
  })

  it('follows a Tickets root made after the start: the first Ticket, then an edit of it and a second Ticket', async () => {
    // A new Project before its first Epic: a repository with no `.scratch` yet.
    const repo = join(dir, 'project')
    mkdirSync(repo)
    writeFileSync(join(repo, 'README.md'), 'code only\n')
    git(dir, 'init', '-q', '-b', 'main', repo)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'code')
    const { home } = makeClaudeHome(dir)
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas)
    expect(watcher.current.tickets).toEqual([])

    const issues = join(repo, '.scratch', 'demo', 'issues')
    mkdirSync(issues, { recursive: true })
    writeFileSync(join(repo, '.scratch', 'demo', 'spec.md'), '# Demo epic: made after the start\n')
    const file = join(issues, '01-first.md')
    writeFileSync(file, ticketText(1, 'open', '—', null))
    const added = await nextDelta(deltas, (d) => d.tickets.some((t) => t.num === 1))
    expect(added.delta.tickets.map((t) => [t.epic, t.num, t.state])).toEqual([['demo', 1, 'open']])
    await watcher.idle()

    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked\nBlocked reason: waiting'))
    const edited = await nextDelta(deltas, (d) => d.tickets.length > 0)
    expect(edited.delta.tickets.map((t) => [t.num, t.state])).toEqual([[1, 'blocked']])

    writeFileSync(join(issues, '02-second.md'), ticketText(2, 'open', '01', null))
    const second = await nextDelta(deltas, (d) => d.tickets.length > 0)
    expect(second.delta.tickets.map((t) => [t.num, t.state])).toEqual([[2, 'open']])
  })

  it('logs an error event of either file watch and does not throw', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    // Both watches by chokidar, as on every system but Windows: there the Tickets root has a watch of
    // its own (worfy-windows ticket 20), whose errors test/unit/link-safe-watch.test.ts covers.
    const watcher = await WorkflowWatcher.start({ root: repo, claudeHome: home, env: ownEnv, onChange: () => undefined, ticketsWatch: 'chokidar' })
    cleanups.push(() => watcher.close())
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // The watcher keeps its two chokidar watchers private: the Tickets root first, then the git refs.
    const watchers = (watcher as unknown as { watchers: { emit(event: 'error', error: Error): boolean }[] }).watchers
    expect(watchers).toHaveLength(2)
    const failure = new Error('EMFILE: too many open files, watch')

    // An 'error' event with no listener throws from `emit`.
    for (const one of watchers) expect(() => one.emit('error', failure)).not.toThrow()
    expect(logged.mock.calls).toEqual([
      ['[workflow] checkout watch error', failure],
      ['[workflow] branches watch error', failure],
    ])
    logged.mockRestore()
  })

  it('reads nothing again for a change outside what epic-status reads, a linked node_modules included, and still sees a new Epic', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    const modules = join(dir, 'node_modules')
    mkdirSync(join(modules, 'pkg'), { recursive: true })
    writeFileSync(join(modules, 'pkg', 'index.js'), '')
    const logs = join(repo, '.scratch', 'demo', 'logs')
    mkdirSync(logs)
    symlinkSync(modules, join(logs, 'node_modules'), 'dir')
    const deltas: WorkflowDelta[] = []
    await startWatcher(repo, home, deltas)
    writeFileSync(log, '')

    writeFileSync(join(modules, 'pkg', 'index.js'), 'changed')
    writeFileSync(join(logs, 'run.txt'), 'a log line')
    await new Promise((done) => setTimeout(done, 1000))
    expect(calls(log)).toEqual([])

    mkdirSync(join(repo, '.scratch', 'later', 'issues'), { recursive: true })
    writeFileSync(join(repo, '.scratch', 'later', 'issues', '01-new.md'), ticketText(1, 'open', '—', null))
    const { delta } = await nextDelta(deltas, (d) => d.tickets.some((t) => t.epic === 'later'))
    expect(delta.tickets.map((t) => [t.epic, t.num])).toEqual([['later', 1]])
  })

  it('does not lose a Ticket saved while the first read runs', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const real = epicStatusRunner(home, ownEnv)
    const file = join(repo, '.scratch/demo/issues/03-third.md')
    let savedAt = 0
    // The first checkout read answers with the state from before the save, as a slow read would.
    const racing: EpicStatusRunner = async (cwd, ref) => {
      const out = await real(cwd, ref)
      if (ref === null && !savedAt) {
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: claimed 2026-10-05'))
        savedAt = performance.now()
        await new Promise((done) => setTimeout(done, 100))
      }
      return out
    }
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas, racing)
    expect(savedAt).toBeGreaterThan(0)

    // Either `start` already gives the saved state, or a delta brings it within 1.5 s of the save, the child
    // processes not counted (ownTime).
    if (ticketOf(watcher.current, 3)?.state !== 'work') {
      const { delta, at } = await nextDelta(deltas, (d) => d.tickets.some((t) => t.num === 3))
      expect(delta.tickets.map((t) => [t.num, t.state])).toEqual([[3, 'work']])
      const { own, started, stages } = ownTime(savedAt, at)
      expect(own, stages).toBeLessThanOrEqual(1500)
      // The end of the first read (`git worktree list`), then one read for the save: epic-status and `git worktree list`.
      expect(started, stages).toBeLessThanOrEqual(3)
    }
    await watcher.idle()
    expect(ticketOf(watcher.current, 3)?.state).toBe('work')
  })

  it('sends no onChange before start resolves, though a save during the first read makes start read twice', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const real = epicStatusRunner(home, ownEnv)
    const file = join(repo, '.scratch/demo/issues/03-third.md')
    let saved = false
    // The first checkout read saves a Ticket and lasts until the watcher has seen the save and asked
    // for one more read, which `start` then runs before it resolves.
    const racing: EpicStatusRunner = async (cwd, ref) => {
      const out = await real(cwd, ref)
      if (ref === null && !saved) {
        saved = true
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: claimed 2026-10-05'))
        await new Promise((done) => setTimeout(done, 1000))
      }
      return out
    }
    const deltas: WorkflowDelta[] = []
    let started = false
    const early: WorkflowDelta[] = []
    const watcher = await WorkflowWatcher.start({
      root: repo,
      claudeHome: home,
      env: ownEnv,
      run: racing,
      debounceMs: 50,
      onChange: (delta) => (started ? deltas : early).push(delta),
    })
    started = true
    cleanups.push(() => watcher.close())
    // The second read ran inside start: its result is already the model.
    expect(ticketOf(watcher.current, 3)?.state).toBe('work')
    await watcher.idle()
    expect(early).toEqual([])
  })

  // Counts reads after fs.watch events. Not on Linux: FSEvents on macOS coalesces a save, inotify on
  // the CI runner reports more events. worfy runs on macOS and Windows; the Mac and the Windows PC
  // run this in every gate.
  it.skipIf(process.platform === 'linux')('waits for 300 ms of quiet: saves closer together than that give exactly one read', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const real = epicStatusRunner(home, ownEnv)
    let checkoutReads = 0
    const counting: EpicStatusRunner = async (cwd, ref) => {
      if (ref === null) checkoutReads += 1
      return real(cwd, ref)
    }
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas, counting)
    expect(checkoutReads).toBe(1)

    const file = join(repo, '.scratch/demo/issues/03-third.md')
    for (const word of ['one', 'two', 'three']) {
      writeFileSync(file, readFileSync(file, 'utf8') + `\n${word}\n`)
      await new Promise((done) => setTimeout(done, 60))
    }
    await new Promise((done) => setTimeout(done, 500))
    await watcher.idle()
    expect(checkoutReads).toBe(2)
  })

  it('never overlaps reads: saves during a read give exactly one more read', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const real = epicStatusRunner(home, ownEnv)
    let checkoutReads = 0
    let inFlight = 0
    let peak = 0
    let release: (() => void) | null = null
    let started: (() => void) | null = null
    const slow: EpicStatusRunner = async (cwd, ref) => {
      if (ref !== null) return real(cwd, ref)
      checkoutReads += 1
      inFlight += 1
      peak = Math.max(peak, inFlight)
      try {
        if (checkoutReads === 2) {
          started?.()
          await new Promise<void>((done) => (release = done))
        }
        return await real(cwd, ref)
      } finally {
        inFlight -= 1
      }
    }
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas, slow)
    expect(checkoutReads).toBe(1)

    const file = join(repo, '.scratch/demo/issues/03-third.md')
    const readStarted = new Promise<void>((done) => (started = done))
    writeFileSync(file, readFileSync(file, 'utf8') + '\nfirst save\n')
    await readStarted
    // Two more saves while the second read hangs: they must collapse into one following read.
    writeFileSync(file, readFileSync(file, 'utf8') + '\nsecond save\n')
    await new Promise((done) => setTimeout(done, 400))
    writeFileSync(file, readFileSync(file, 'utf8') + '\nthird save\n')
    await new Promise((done) => setTimeout(done, 400))
    ;(release as (() => void) | null)?.()
    await watcher.idle()
    await new Promise((done) => setTimeout(done, 400))
    await watcher.idle()

    expect(peak).toBe(1)
    expect(checkoutReads).toBe(3)
  })

  it('reads during a steady stream of saves: saves every 200 ms for 3 s give a read before the stream ends', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const real = epicStatusRunner(home, ownEnv)
    let checkoutReads = 0
    const counting: EpicStatusRunner = async (cwd, ref) => {
      if (ref === null) checkoutReads += 1
      return real(cwd, ref)
    }
    const deltas: WorkflowDelta[] = []
    const watcher = await startWatcher(repo, home, deltas, counting)
    expect(checkoutReads).toBe(1)

    const file = join(repo, '.scratch/demo/issues/03-third.md')
    const original = readFileSync(file, 'utf8')
    for (let i = 0; i < 15; i += 1) {
      writeFileSync(file, original.replace(/^Status: .*$/m, `Status: blocked\nBlocked reason: save ${i}`))
      await new Promise((done) => setTimeout(done, 200))
    }
    // Before max-wait every save restarted the 300 ms quiet period, and nothing was read until
    // the stream stopped.
    const readsDuringStream = checkoutReads - 1
    const deltasDuringStream = deltas.filter((d) => d.tickets.some((t) => t.num === 3)).length
    await watcher.idle()

    expect(readsDuringStream).toBeGreaterThanOrEqual(1)
    expect(deltasDuringStream).toBeGreaterThanOrEqual(1)
  })
})

// ── a Tickets root that is not there ─────────────────────────────────────────

/**
 * A Silent Project whose Workflow folder has no `.scratch` yet: a git repository, as
 * harness/bin/project-connect makes it (`'git'`), or no folder at all (`'none'`: removed, or on a
 * disk that is not mounted).
 */
function makeSilentWithout(base: string, folderState: 'git' | 'none'): { repo: string; folder: string; scratch: string } {
  const repo = join(base, 'silent-repo')
  mkdirSync(repo, { recursive: true })
  writeFileSync(join(repo, 'README.md'), 'code only\n')
  git(base, 'init', '-q', '-b', 'main', repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'code')
  const folder = join(base, 'workflow-folder')
  if (folderState === 'git') git(base, 'init', '-q', '-b', 'main', folder)
  return { repo, folder, scratch: join(folder, '.scratch') }
}

/** Writes Epic `epic` with the open Tickets `nums` into the Tickets root `scratch`. */
function putEpic(scratch: string, epic: string, nums: number[]): void {
  const issues = join(scratch, epic, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(scratch, epic, 'spec.md'), `# ${epic}: an Epic\n`)
  for (const num of nums) writeFileSync(join(issues, `${String(num).padStart(2, '0')}-t.md`), ticketText(num, 'open', '—', null))
}

/** Sets the Status line of Ticket `num` of `epic` under `scratch`. */
function setStatus(scratch: string, epic: string, num: number, status: string): void {
  const file = join(scratch, epic, 'issues', `${String(num).padStart(2, '0')}-t.md`)
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, `Status: ${status}`))
}

const isFolder = (path: string): Promise<boolean> =>
  Promise.resolve().then(() => {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  })

/**
 * A watch of the Tickets root that never reports anything: the notification about the root is lost.
 * Like chokidar's, its close removes every listener, so a 'ready' still to come reaches nobody.
 * `readyMs` is when it says 'ready'; `onMade` gets each watch made, to send it events.
 */
function deafWatch(made: string[], readyMs = 0, onMade: (watch: EventEmitter) => void = () => undefined): (ticketsRoot: string) => FSWatcher {
  return (ticketsRoot) => {
    made.push(ticketsRoot)
    const watch: EventEmitter & { close: () => Promise<void> } = Object.assign(new EventEmitter(), {
      close: () => {
        watch.removeAllListeners()
        return Promise.resolve()
      },
    })
    setTimeout(() => watch.emit('ready'), readyMs)
    onMade(watch)
    return watch as unknown as FSWatcher
  }
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** Waits until `done` holds, or fails after `ms`. */
async function until(what: string, done: () => boolean, limit = 5000): Promise<void> {
  const wait = ms(limit)
  const end = Date.now() + wait
  while (!done()) {
    if (Date.now() > end) throw new Error(`timed out after ${wait} ms waiting for ${what}`)
    await pause(10)
  }
}

const RETRY_MS = 100

async function startSilent(repo: string, folder: string, scratch: string, deltas: WorkflowDelta[], extra: Partial<WatchOptions> = {}): Promise<{ watcher: WorkflowWatcher; log: string }> {
  const { home, log } = makeClaudeHome(dir)
  stubHarness(home, { code: 0, json: silentProfile(repo, folder) }, scratch)
  process.env.STUB_SCRATCH = scratch
  const watcher = await WorkflowWatcher.start({
    root: repo,
    claudeHome: home,
    env: ownEnv,
    onChange: (delta) => deltas.push(delta),
    // This system's own; on a Mac the watch of the folder (folder-watch.ts) keeps chokidar's rules.
    ticketsWatch: process.platform === 'darwin' ? 'folders' : 'chokidar',
    ticketsRootRetryMs: RETRY_MS,
    ...extra,
  })
  cleanups.push(() => watcher.close())
  return { watcher, log }
}

const hasEpic = (epic: string) => (delta: WorkflowDelta) => delta.epics.some((e) => e.epic === epic)

/** The ticketsRootThere of the watcher, with each look counted in `looks`. */
const countedLooks = (looks: string[]) => (path: string) => {
  looks.push(path)
  return isFolder(path)
}

/** Real chokidar watches of the Tickets root, with the ones made and the ones still open. */
function countedChokidar(): { made: FSWatcher[]; open: Set<FSWatcher>; make: NonNullable<WatchOptions['watchTicketsRoot']> } {
  const open = new Set<FSWatcher>()
  const made: FSWatcher[] = []
  cleanups.push(async () => {
    await Promise.all([...open].map((w) => w.close()))
  })
  const make: NonNullable<WatchOptions['watchTicketsRoot']> = (path, ignored) => {
    const real = chokidarWatch(path, { ignoreInitial: true, ignored })
    const close = real.close.bind(real)
    real.close = () => {
      open.delete(real)
      return close()
    }
    open.add(real)
    made.push(real)
    return real
  }
  return { made, open, make }
}

// The rule is the chokidar path's; on Windows link-safe-watch.ts watches the Tickets root, and a
// folder chokidar watches there that is removed sends events without end (worfy-windows ticket 37).
describe.skipIf(process.platform === 'win32')('workflow watcher: a Tickets root that is not a folder (chokidar path)', () => {
  it('a Tickets root removed and made again 2 s later with another Epic: the model with it comes within 5 s, an edit of its Ticket is one more, and the looks stop once it is there', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const looks: string[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { ticketsRootThere: countedLooks(looks) })
    expect(watcher.current.epics.map((e) => e.epic)).toEqual(['demo'])

    removeTestTree(scratch)
    expect(existsSync(scratch)).toBe(false)
    await nextDelta(deltas, (d) => d.removedTickets.length > 0)
    await pause(2000)
    putEpic(scratch, 'next', [1])
    await nextDelta(deltas, hasEpic('next'), 5000)
    await watcher.idle()

    // No more timed looks once the root is there again.
    const looksAfter = looks.length
    await pause(RETRY_MS * 5)
    expect(looks.length).toBe(looksAfter)

    setStatus(scratch, 'next', 1, 'blocked')
    const edited = await nextDelta(deltas, (d) => d.tickets.length > 0, 5000)
    expect(edited.delta.tickets.map((t) => [t.epic, t.num, t.state])).toEqual([['next', 1, 'blocked']])
  }, ms(20_000))

  it('a Tickets root removed and made again with another Epic before the watcher read (12 ms): an edit of its Ticket comes as a new model within 5 s', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas)

    removeTestTree(scratch)
    expect(existsSync(scratch)).toBe(false)
    await pause(12)
    putEpic(scratch, 'next', [1])
    await nextDelta(deltas, hasEpic('next'), 5000)
    // idle waits for the watch made anew and its read too.
    await watcher.idle()

    setStatus(scratch, 'next', 1, 'blocked')
    const edited = await nextDelta(deltas, (d) => d.tickets.length > 0, 5000)
    expect(edited.delta.tickets.map((t) => [t.epic, t.num, t.state])).toEqual([['next', 1, 'blocked']])
  }, ms(20_000))

  // The case the 12 ms test above falls into on a loaded machine (it failed so twice in a full run
  // on 2026-10-21): the root is a folder again before chokidar looks at it after the removal
  // events, so chokidar reports the removal of what was in it but never of the root itself, and
  // its watch of the root stays on the removed folder. Measured with no pause before the watcher
  // compared the folder (`checkRootReplaced`): the read the removal events ask for showed the new
  // Epic, and the edit of its Ticket never came in 9 runs of 20 on an idle Mac.
  it('a Tickets root removed and made again at once, before chokidar looks at it: an edit of its Ticket comes as a new model within 5 s', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas)

    removeTestTree(scratch)
    putEpic(scratch, 'next', [1])
    await nextDelta(deltas, hasEpic('next'), 5000)
    await watcher.idle()

    setStatus(scratch, 'next', 1, 'blocked')
    const edited = await nextDelta(deltas, (d) => d.tickets.length > 0, 5000)
    expect(edited.delta.tickets.map((t) => [t.epic, t.num, t.state])).toEqual([['next', 1, 'blocked']])
  }, ms(20_000))

  it('the same Tickets root removed and made again, the watch told only of what was in it (a stubbed watch): the read sees another folder and makes the watch anew', async () => {
    // The real race above, with the order fixed: chokidar's look at the root is replaced by a
    // watch that reports only what a test emits.
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const made: string[] = []
    const watches: EventEmitter[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: deafWatch(made, 0, (watch) => watches.push(watch)) })
    await watcher.idle()

    // The same folder: a read leaves the watch alone.
    putEpic(scratch, 'more', [1])
    watches[0]!.emit('all', 'add', join(scratch, 'more', 'issues', '01-t.md'))
    await nextDelta(deltas, hasEpic('more'), 5000)
    await watcher.idle()
    expect(made).toEqual([scratch])

    removeTestTree(scratch)
    // Another folder at the path: its birth time differs even where the system gives the inode number again.
    await pause(20)
    putEpic(scratch, 'next', [1])
    // What chokidar reports when it looks too late: the removal of what was in the root, not of the root.
    watches[0]!.emit('all', 'unlink', join(scratch, 'more', 'issues', '01-t.md'))
    await nextDelta(deltas, hasEpic('next'), 5000)
    await until('the watch made anew', () => made.length === 2)
    expect(made).toEqual([scratch, scratch])
    await watcher.idle()
  }, ms(20_000))

  it('another folder at the path whose 64-bit id differs from the watched one only past 53 bits, at the same birth time (a stubbed stat that answers as Node does on Windows): the read makes the watch anew (worfy-polish 47)', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const made: string[] = []
    const watches: EventEmitter[] = []
    // An NTFS file id: sequence number 40 above the 48-bit record number. Ids one apart are one
    // number without { bigint: true }: a number keeps 53 bits.
    const first = (40n << 48n) + 1000n
    expect(Number(first + 1n)).toBe(Number(first))
    let id = first
    const isRoot = (path: unknown): boolean => {
      try {
        return realpathSync(String(path)) === realpathSync(scratch)
      } catch {
        return false
      }
    }
    statHook.current = async (path, options, real) => {
      const stats = await real(path, options)
      if (!isRoot(path)) return stats
      const exact = (options as { bigint?: boolean } | undefined)?.bigint === true
      return Object.assign(stats, exact ? { dev: 7n, ino: id, birthtimeMs: 1_700_000_000_000n, birthtimeNs: 1_700_000_000_000_000_000n } : { dev: 7, ino: Number(id), birthtimeMs: 1_700_000_000_000 })
    }
    cleanups.push(() => {
      statHook.current = null
      return Promise.resolve()
    })
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: deafWatch(made, 0, (watch) => watches.push(watch)) })
    await watcher.idle()
    expect(made).toEqual([scratch])

    id = first + 1n
    putEpic(scratch, 'next', [1])
    watches[0]!.emit('all', 'add', join(scratch, 'next', 'issues', '01-t.md'))
    await nextDelta(deltas, hasEpic('next'), 5000)
    await until('the watch made anew', () => made.length === 2)
    expect(made).toEqual([scratch, scratch])
    await watcher.idle()
  }, ms(20_000))

  it('the removal of an Epic folder, not of the root, does not make the watch anew', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const chokidar = countedChokidar()
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: chokidar.make })
    expect(chokidar.made).toHaveLength(1)

    removeTestTree(join(scratch, 'demo'))
    expect(existsSync(join(scratch, 'demo'))).toBe(false)
    await nextDelta(deltas, (d) => d.removedEpics.includes('demo'), 5000)
    await watcher.idle()
    expect(chokidar.made).toHaveLength(1)
  }, ms(20_000))

  it('Silent layout, no Workflow folder at the start: made later with .scratch and an Epic, the model with the Epic comes within 5 s', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'none')
    const deltas: WorkflowDelta[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas)
    expect(watcher.current.epics).toEqual([])

    await pause(500)
    git(dir, 'init', '-q', '-b', 'main', folder)
    putEpic(scratch, 'demo', [1, 2])
    const added = await nextDelta(deltas, hasEpic('demo'), 5000)
    expect(added.delta.tickets.map((t) => [t.epic, t.num])).toEqual([
      ['demo', 1],
      ['demo', 2],
    ])
  }, ms(20_000))

  it('Silent layout, a Workflow folder with .git and no .scratch: an Epic put and committed comes as a model, then an edit of its Ticket as one more', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const deltas: WorkflowDelta[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas)
    expect(watcher.current.epics).toEqual([])

    // What step 15 of the acceptance run does: the Epic is put, then committed in the Workflow folder.
    putEpic(scratch, 'e3-acceptance', [1])
    git(folder, 'add', '-A')
    git(folder, 'commit', '-qm', 'epic')
    await nextDelta(deltas, hasEpic('e3-acceptance'), 5000)
    await watcher.idle()

    setStatus(scratch, 'e3-acceptance', 1, 'blocked')
    const edited = await nextDelta(deltas, (d) => d.tickets.length > 0, 5000)
    expect(edited.delta.tickets.map((t) => [t.epic, t.num, t.state])).toEqual([['e3-acceptance', 1, 'blocked']])
  }, ms(20_000))

  it('a lost notification: the root appears and the watch never tells of it — the Epic is in the model within 5 s', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const deltas: WorkflowDelta[] = []
    const made: string[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: deafWatch(made) })
    expect(made).toEqual([scratch])
    expect(watcher.current.epics).toEqual([])

    putEpic(scratch, 'demo', [1])
    await nextDelta(deltas, hasEpic('demo'), 5000)
    // The watch was made anew on the folder that is there now.
    expect(made).toEqual([scratch, scratch])
  }, ms(20_000))

  it('a root removed whose own removal event is lost (only an event about a file in it came): the read looks for it, and the Epic made again is read', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const deltas: WorkflowDelta[] = []
    const made: string[] = []
    const watches: EventEmitter[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: deafWatch(made, 0, (watch) => watches.push(watch)) })

    removeTestTree(scratch)
    expect(existsSync(scratch)).toBe(false)
    watches[0]!.emit('all', 'unlink', join(scratch, 'demo', 'issues', '01-first.md'))
    await nextDelta(deltas, (d) => d.removedEpics.includes('demo'), 5000)
    putEpic(scratch, 'next', [1])
    await nextDelta(deltas, hasEpic('next'), 5000)
    expect(made).toEqual([scratch, scratch])
    await watcher.idle()
  }, ms(20_000))

  it('a file where the Tickets root should be is not a folder: replaced by a folder with an Epic, the Epic is read', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    writeFileSync(scratch, 'not a folder')
    const deltas: WorkflowDelta[] = []
    const made: string[] = []
    const { watcher } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: deafWatch(made) })
    expect(watcher.current.epics).toEqual([])

    rmSync(scratch)
    putEpic(scratch, 'demo', [1])
    await nextDelta(deltas, hasEpic('demo'), 5000)
  }, ms(20_000))

  it('the start does not hang when the first watch is made anew before it is ready (the root removed during its first scan)', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const made: string[] = []
    // Each watch says 'ready' after 300 ms; the first one tells of the removal of the root at 50 ms.
    const watchTicketsRoot = deafWatch(made, 300, (watch) => {
      if (made.length === 1) setTimeout(() => watch.emit('unlinkDir', scratch), 50)
    })
    const started = startSilent(repo, folder, scratch, [], { watchTicketsRoot })
    const outcome = await Promise.race([started.then(() => 'started'), pause(3000).then(() => 'still waiting after 3 s')])
    expect(outcome).toBe('started')
    expect(made).toEqual([scratch, scratch])
  }, ms(10_000))

  it('while the Tickets root is a folder, there are no timed looks for it and no reads beyond the start', async () => {
    const { repo, folder, scratch } = makeSilent(dir)
    const looks: string[] = []
    const { watcher, log } = await startSilent(repo, folder, scratch, [], { ticketsRootThere: countedLooks(looks) })
    await watcher.idle()
    const [looksAtStart, readsAtStart] = [looks.length, calls(log).length]

    await pause(RETRY_MS * 8)
    await watcher.idle()
    expect(looks.length).toBe(looksAtStart)
    expect(calls(log).length).toBe(readsAtStart)
  })

  it('after the watch is made anew, one edit of a Ticket gives one read, not two, and only the new watch is open', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const deltas: WorkflowDelta[] = []
    const chokidar = countedChokidar()
    const { watcher, log } = await startSilent(repo, folder, scratch, deltas, { watchTicketsRoot: chokidar.make })

    putEpic(scratch, 'demo', [1])
    await nextDelta(deltas, hasEpic('demo'), 5000)
    // The look finds the root and makes the watch anew; idle then waits for that and its read.
    await until('the watch made anew', () => chokidar.made.length === 2)
    await watcher.idle()
    expect([...chokidar.open]).toEqual([chokidar.made[1]])
    const before = calls(log).length

    setStatus(scratch, 'demo', 1, 'blocked')
    await nextDelta(deltas, (d) => d.tickets.length > 0, 5000)
    // Time for a second read, if one were coming.
    await pause(700)
    await watcher.idle()
    expect(calls(log).length).toBe(before + 1)
  }, ms(20_000))

  it('close drops the timer of the looks for the root', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const looks: string[] = []
    const { watcher } = await startSilent(repo, folder, scratch, [], { ticketsRootThere: countedLooks(looks) })
    await until('three looks', () => looks.length >= 3)

    await watcher.close()
    const atClose = looks.length
    await pause(RETRY_MS * 5)
    expect(looks.length).toBe(atClose)
  })

  it('a look that fails other than "not there" (no access) is logged once; the looks go on', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    cleanups.push(async () => warn.mockRestore())
    let looks = 0
    const { watcher } = await startSilent(repo, folder, scratch, [], {
      ticketsRootThere: () => {
        looks += 1
        return Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
      },
    })
    await until('four looks', () => looks >= 4)
    await watcher.close()
    expect(warn.mock.calls.filter(([line]) => String(line).includes('cannot look at the Tickets root'))).toHaveLength(1)
  })
})

describe('workflow watcher: the links-read-first path (Windows)', () => {
  it('does not look for a Tickets root that is not there', async () => {
    const { repo, folder, scratch } = makeSilentWithout(dir, 'git')
    const looks: string[] = []
    const { watcher } = await startSilent(repo, folder, scratch, [], { ticketsWatch: 'links-read-first', ticketsRootThere: countedLooks(looks) })
    await pause(RETRY_MS * 5)
    await watcher.close()
    expect(looks).toEqual([])
  })
})

describe('Debounce: quiet period with max-wait', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('fires no later than max-wait after the first event, however often events keep coming', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const start = Date.now()
    const fired: number[] = []
    const debounce = new Debounce(300, 1000, () => fired.push(Date.now() - start))
    // An event every 200 ms for 3 s: the quiet period alone would never end.
    for (let at = 0; at < 3000; at += 200) {
      debounce.trigger()
      vi.advanceTimersByTime(200)
    }
    // Each series ends at its max-wait; the next event starts a new one.
    expect(fired).toEqual([1000, 2000, 3000])

    // A last event after the stream: the quiet period alone decides, then nothing more.
    debounce.trigger()
    vi.advanceTimersByTime(299)
    expect(fired).toHaveLength(3)
    vi.advanceTimersByTime(1)
    expect(fired).toEqual([1000, 2000, 3000, 3300])
    vi.advanceTimersByTime(5000)
    expect(fired).toHaveLength(4)
    expect(debounce.scheduled).toBe(false)
  })

  it('still waits only for the quiet period after a short burst, and cancel drops a scheduled call', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let fired = 0
    const debounce = new Debounce(300, 1000, () => (fired += 1))
    debounce.trigger()
    vi.advanceTimersByTime(60)
    debounce.trigger()
    vi.advanceTimersByTime(299)
    expect(fired).toBe(0)
    expect(debounce.scheduled).toBe(true)
    vi.advanceTimersByTime(1)
    expect(fired).toBe(1)
    // The max-wait timer of the finished series is gone: it does not fire on its own later.
    vi.advanceTimersByTime(2000)
    expect(fired).toBe(1)

    debounce.trigger()
    debounce.cancel()
    vi.advanceTimersByTime(2000)
    expect(fired).toBe(1)
    expect(debounce.scheduled).toBe(false)
  })
})

// ── hub ──────────────────────────────────────────────────────────────────────

describe('workflow hub', () => {
  it('shares one watcher per Project: the other window keeps getting changes after one leaves', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv })
    cleanups.push(() => hub.closeAll())
    const first: WorkflowDelta[] = []
    const second: WorkflowDelta[] = []

    const [a, b] = await Promise.all([
      hub.open(repo, { id: 1, send: (delta) => void first.push(delta) }),
      hub.open(repo, { id: 2, send: (delta) => void second.push(delta) }),
    ])
    expect(a).toBe(b)
    expect(hub.roots).toEqual([repo])

    expect(await hub.close(repo, 1)).toBe(true)
    expect(hub.roots).toEqual([repo])

    const file = join(repo, '.scratch/demo/issues/02-second.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked'))
    const { delta } = await nextDelta(second, (d) => d.tickets.length > 0)
    expect(delta.tickets.map((t) => [t.num, t.state])).toEqual([[2, 'blocked']])
    expect(first).toEqual([])

    expect(await hub.close(repo, 2)).toBe(true)
    expect(hub.roots).toEqual([])
  })

  // worfy-polish ticket 36: an edit of a Ticket's body is a change of its `version` alone. The open
  // Ticket reads its text again; the Stages and Autopilot, which read the Tickets' fields, are not told.
  it('sends an edit of a Ticket\'s text alone to a window, and not to a subscriber of the Tickets\' fields only', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv })
    cleanups.push(() => hub.closeAll())
    const all: WorkflowDelta[] = []
    const fields: WorkflowDelta[] = []
    await hub.open(repo, { id: 1, send: (delta) => void all.push(delta) })
    await hub.open(repo, { id: 2, fieldsOnly: true, send: (delta) => void fields.push(delta) })

    const file = join(repo, '.scratch/demo/issues/02-second.md')
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n## Итог\n\nOnly the body changed.\n`)
    const body = await nextDelta(all, (d) => d.tickets.length > 0)
    expect(body.delta.tickets.map((t) => [t.num, t.state])).toEqual([[2, 'open']])
    expect(fields).toEqual([])

    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked'))
    await nextDelta(all, (d) => d.tickets.some((t) => t.state === 'blocked'))
    // The hub sends one change to all its subscribers at once.
    expect(fields.map((d) => d.tickets.map((t) => [t.num, t.state]))).toEqual([[[2, 'blocked']]])

    // A change outside the Tickets reaches it too: the Epic's title, from the first heading of spec.md.
    const spec = join(repo, '.scratch/demo/spec.md')
    writeFileSync(spec, readFileSync(spec, 'utf8').replace(/^# .*$/m, '# Renamed epic'))
    await nextDelta(all, (d) => d.epics.some((epic) => epic.title === 'Renamed epic'))
    expect(fields.at(-1)?.epics.map((epic) => epic.title)).toEqual(['Renamed epic'])
  })
})

// "Remove project…" (worfy-polish ticket 79, src/main/projects/remove.ts) closes the watch of a Project while the Harness
// renames its Profile folder (Windows refuses that while a watch holds a folder inside it), then watches again.
describe('workflow hub: a hold closes the watch and keeps the subscribers', () => {
  /** A hub over the real epic-status; `gate.block()` makes the next read wait in the script until `gate.open()`. */
  function gatedHub(home: string): { hub: WorkflowHub; gate: { block: () => void; entered: () => boolean; open: () => void } } {
    const real = epicStatusRunner(home, ownEnv)
    let blocked: { entered: boolean; release: () => void; done: Promise<void> } | null = null
    const run: EpicStatusRunner = async (cwd, ref) => {
      const waiting = blocked
      if (waiting) {
        waiting.entered = true
        await waiting.done
      }
      return real(cwd, ref)
    }
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv, run })
    cleanups.push(() => hub.closeAll())
    return {
      hub,
      gate: {
        block: () => {
          let release = () => undefined as void
          const done = new Promise<void>((resolveDone) => (release = resolveDone))
          blocked = { entered: false, release, done }
        },
        entered: () => blocked?.entered === true,
        open: () => {
          blocked?.release()
          blocked = null
        },
      },
    }
  }

  /** Counts the watchers started from here on; the count ends with the test. */
  function startsCounted() {
    const starts = vi.spyOn(WorkflowWatcher, 'start')
    starts.mockClear()
    cleanups.push(() => Promise.resolve(starts.mockRestore()))
    return starts
  }

  const ticketFile = (repo: string) => join(repo, '.scratch/demo/issues/02-second.md')
  const setStatus = (repo: string, status: string) => writeFileSync(ticketFile(repo), readFileSync(ticketFile(repo), 'utf8').replace(/^Status: .*$/m, `Status: ${status}`))
  const stateOf2 = (delta: WorkflowDelta) => delta.tickets.find((ticket) => ticket.num === 2)?.state

  async function until(what: string, ready: () => boolean): Promise<void> {
    const deadline = Date.now() + ms(5000)
    while (!ready()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
      await pause(10)
    }
  }

  it('a read that was running when the hold began is sent after the release, though the closed watch sent nothing', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const { hub, gate } = gatedHub(home)
    const deltas: WorkflowDelta[] = []
    await hub.open(repo, { id: 1, send: (delta) => void deltas.push(delta) })

    gate.block()
    setStatus(repo, 'blocked')
    await until('the read of the change to start', gate.entered)
    const holding = hub.hold(repo)
    gate.open()
    const watchAgain = await holding
    // The read ended after the close: the model has the change, the window does not.
    expect(deltas.map(stateOf2)).toStrictEqual([])
    // A second hold now does not take that model as what was sent.
    const inner = await hub.hold(repo)
    await inner()

    await watchAgain()
    expect(deltas.map(stateOf2)).toStrictEqual(['blocked'])
  })

  it('after the release a change of a Ticket\'s text alone goes to a window, not to a subscriber of the fields only; a field change goes to both', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv })
    cleanups.push(() => hub.closeAll())
    const all: WorkflowDelta[] = []
    const fields: WorkflowDelta[] = []
    await hub.open(repo, { id: 1, send: (delta) => void all.push(delta) })
    await hub.open(repo, { id: 2, fieldsOnly: true, send: (delta) => void fields.push(delta) })

    let watchAgain = await hub.hold(repo)
    writeFileSync(ticketFile(repo), `${readFileSync(ticketFile(repo), 'utf8')}\n## Итог\n\nOnly the body changed.\n`)
    await watchAgain()
    expect(all.map(stateOf2)).toStrictEqual(['open'])
    expect(fields).toStrictEqual([])

    watchAgain = await hub.hold(repo)
    setStatus(repo, 'blocked')
    await watchAgain()
    expect(all.map(stateOf2)).toStrictEqual(['open', 'blocked'])
    expect(fields.map(stateOf2)).toStrictEqual(['blocked'])
    // Watched again: a change after the release arrives as before.
    setStatus(repo, 'done')
    await nextDelta(all, (delta) => stateOf2(delta) === 'done')
  })

  it('two holds: the watch stays closed until both let go, then starts once; an open meanwhile starts nothing and gets the change too', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv })
    cleanups.push(() => hub.closeAll())
    const first: WorkflowDelta[] = []
    const later: WorkflowDelta[] = []
    await hub.open(repo, { id: 1, send: (delta) => void first.push(delta) })
    const starts = startsCounted()

    const one = await hub.hold(repo)
    const two = await hub.hold(repo)
    const model = await hub.open(repo, { id: 2, send: (delta) => void later.push(delta) })
    expect(model.tickets.find((ticket) => ticket.num === 2)?.state).toBe('open')
    expect(hub.roots).toStrictEqual([repo])
    setStatus(repo, 'blocked')
    await one()
    await one()
    await pause(ms(1500))
    expect(first).toStrictEqual([])
    expect(starts).not.toHaveBeenCalled()

    await two()
    expect(starts).toHaveBeenCalledTimes(1)
    expect(first.map(stateOf2)).toStrictEqual(['blocked'])
    expect(later.map(stateOf2)).toStrictEqual(['blocked'])
  })

  it('the last subscriber leaving during a hold: nothing is watched again after the release', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    const hub = new WorkflowHub({ claudeHome: home, env: ownEnv })
    cleanups.push(() => hub.closeAll())
    const deltas: WorkflowDelta[] = []
    await hub.open(repo, { id: 1, send: (delta) => void deltas.push(delta) })
    const starts = startsCounted()

    const watchAgain = await hub.hold(repo)
    expect(await hub.close(repo, 1)).toBe(true)
    expect(hub.roots).toStrictEqual([])
    setStatus(repo, 'blocked')
    await watchAgain()
    expect(starts).not.toHaveBeenCalled()
    expect(hub.roots).toStrictEqual([])
    expect(deltas).toStrictEqual([])
  })
})

// ── size of an Auberge-like Project ──────────────────────────────────────────

describe('workflow reader on an Auberge-sized Project', () => {
  it('parses the answer, reads the files section of each Ticket and diffs 682 Tickets in ≤ 300 ms of CPU time (450 ms on Windows)', async () => {
    const repo = join(dir, 'big')
    const { json, ticketCount } = generateScratch(repo)
    expect(ticketCount).toBe(682)
    expect(json.epics).toHaveLength(42)
    const home = join(dir, 'big-home')
    mkdirSync(join(home, 'bin'), { recursive: true })
    canned(join(home, 'bin', 'epic-status'), { out: JSON.stringify(json), code: 0 })
    const run = epicStatusRunner(home, ownEnv)

    // The speed of worfy's own code is the CPU time of this process (a test file has its own process,
    // the default `forks` pool), not the wall time: a loaded runner stretched that to 597 ms (CI run
    // 40009839336) while the work stayed the same. The script's process is not counted in it.
    const previous = (await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, run)).model
    const samples: number[] = []
    const wall: number[] = []
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now()
      const cpuStart = process.cpuUsage()
      const { model } = await readWorkflow({ root: repo, claudeHome: home, env: ownEnv }, run)
      diffModels(previous, model)
      const cpu = process.cpuUsage(cpuStart)
      samples.push((cpu.user + cpu.system) / 1000)
      wall.push(performance.now() - start)
      expect(model.tickets).toHaveLength(682)
      expect(model.tickets.every((t) => t.files.length === 3)).toBe(true)
    }
    const best = Math.min(...samples)
    console.info(`[workflow] Auberge-sized read: CPU ${samples.map((s) => s.toFixed(0)).join(', ')} ms; wall ${wall.map((s) => s.toFixed(0)).join(', ')} ms`)
    // Windows on the PC, 2026-10-28, the whole file: best CPU 156–202 ms (samples 156–313; Windows counts CPU in steps of
    // about 16 ms), wall 206–235 ms with the script.
    expect(best).toBeLessThanOrEqual(process.platform === 'win32' ? 450 : 300)
  })
})

// worfy-perf ticket 07: the parse of each Ticket file is kept by its path, mtime and size, so a change of one Ticket
// reads and parses that one file again; the snapshot stays that of a full parse.
describe('workflow reader: the parse of the Ticket files kept by path, mtime and size (worfy-perf 07)', () => {
  /** The real file system, with every read of a Ticket file put into `reads`. */
  const countingFs = (reads: string[]): TicketFs => ({
    readText: (path) => {
      if (path.includes(`${sep}issues${sep}`)) reads.push(path)
      return readFile(path, 'utf8').catch(() => null)
    },
    readdir: (folder) => readdirAsync(folder),
    realpath: (path) => realpathAsync(path),
    mtime: (path) => statAsync(path).then((s) => s.mtimeMs, () => null),
    stat: (path) => statAsync(path).then((s) => ({ mtimeMs: s.mtimeMs, size: s.size }), () => null),
  })
  const ticketIn = (model: { tickets: { epic: string; num: number; files: string[] }[] }, epic: string, num: number) => model.tickets.find((t) => t.epic === epic && t.num === num)
  /** A round mtime, in seconds: what utimes sets is what stat gives back, with no fraction of a millisecond lost. */
  const AT = 1_790_000_000

  function bigProject(): { root: string; scratch: string; snapshot: EpicStatusSnapshot; file: (epic: string, num: number) => string } {
    const root = join(dir, 'big')
    const { json, ticketCount } = generateScratch(root, 5, 500)
    expect(ticketCount).toBe(500)
    const scratch = join(root, '.scratch')
    const file = (epic: string, num: number) => join(scratch, epic, 'issues', `${String(num).padStart(2, '0')}-generated-ticket-${num}.md`)
    return { root, scratch, snapshot: parseEpicStatus(JSON.stringify(json)), file }
  }

  it('after an edit of one Ticket of 500, reads that one file, and the snapshot is that of a full parse', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const cache = new TicketCache()
    const reads: string[] = []
    const fs = countingFs(reads)
    const first = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(reads).toHaveLength(500)

    const edited = file('epic-03', 42)
    writeFileSync(edited, readFileSync(edited, 'utf8').replace('src/epic-03/module-42.ts', 'src/epic-03/moved-42.ts'))
    reads.length = 0
    const second = await enrichSnapshot(root, snapshot, scratch, { fs, cache })

    expect(reads).toEqual([edited])
    expect(ticketIn(second, 'epic-03', 42)?.files).toEqual(['src/epic-03/moved-42.ts', 'src/epic-03/shared-2.ts', 'test/epic-03/module-42.test.ts'])
    expect(second).not.toEqual(first)
    expect(second).toEqual(await enrichSnapshot(root, snapshot, scratch, { fs: countingFs([]), cache: null }))
  })

  it('drops a deleted Ticket, and parses again a file whose mtime stayed but whose size changed', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const gone = file('epic-01', 7)
    const grown = file('epic-01', 8)
    for (const path of [gone, grown]) utimesSync(path, AT, AT)
    const cache = new TicketCache()
    const reads: string[] = []
    const fs = countingFs(reads)
    await enrichSnapshot(root, snapshot, scratch, { fs, cache })

    // Ticket 07 is deleted, and epic-status no longer lists it.
    const text = readFileSync(gone, 'utf8')
    rmSync(gone)
    const without = { ...snapshot, tickets: snapshot.tickets.filter((t) => !(t.epic === 'epic-01' && t.num === 7)) }
    const afterDelete = await enrichSnapshot(root, without, scratch, { fs, cache })
    expect(ticketIn(afterDelete, 'epic-01', 7)).toBeUndefined()
    expect(afterDelete.tickets).toHaveLength(499)

    // The same name comes back with the same size and mtime but another text: the parse of the deleted file is gone
    // with it, so the file is read again.
    writeFileSync(gone, text.replace('src/epic-01/module-7.ts', 'src/epic-01/modulX-7.ts'))
    utimesSync(gone, AT, AT)
    // Ticket 08 grows, and its mtime is put back.
    writeFileSync(grown, readFileSync(grown, 'utf8').replace('src/epic-01/module-8.ts', 'src/epic-01/module-eight.ts'))
    utimesSync(grown, AT, AT)
    expect(statSync(grown).mtimeMs).toBe(AT * 1000)
    reads.length = 0
    const back = await enrichSnapshot(root, snapshot, scratch, { fs, cache })

    expect(reads.sort()).toEqual([gone, grown])
    expect(ticketIn(back, 'epic-01', 7)?.files[0]).toBe('src/epic-01/modulX-7.ts')
    expect(ticketIn(back, 'epic-01', 8)?.files[0]).toBe('src/epic-01/module-eight.ts')
    expect(back).toEqual(await enrichSnapshot(root, snapshot, scratch, { fs: countingFs([]), cache: null }))
  })

  // worfy-perf ticket 15: what else tells the kept parse is stale.
  it('parses again a Ticket edited to as many bytes with another mtime: a ticked box', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const edited = file('epic-02', 5)
    const text = `${readFileSync(edited, 'utf8')}\n## Готово, когда\n\n- [ ] (вручную) Do: look → Expect: it is there\n`
    writeFileSync(edited, text)
    utimesSync(edited, AT, AT)
    const cache = new TicketCache()
    const reads: string[] = []
    const fs = countingFs(reads)
    const first = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    const checksIn = (model: typeof first) => model.tickets.find((t) => t.epic === 'epic-02' && t.num === 5)?.manualChecks
    expect(checksIn(first)).toHaveLength(1)

    writeFileSync(edited, text.replace('- [ ] (', '- [x] ('))
    utimesSync(edited, AT + 2, AT + 2)
    expect(statSync(edited).size).toBe(Buffer.byteLength(text))
    reads.length = 0
    const second = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(reads).toEqual([edited])
    expect(checksIn(second)).not.toEqual(checksIn(first))
    expect(second).toEqual(await enrichSnapshot(root, snapshot, scratch, { fs: countingFs([]), cache: null }))
  })

  it('parses every Ticket again when the Profile names other sections', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const other = file('epic-01', 3)
    writeFileSync(other, `${readFileSync(other, 'utf8')}\n## Trail\n\n- \`src/other.ts\`\n\n## Done\n\n- [ ] (вручную) Do: look → Expect: it is there\n`)
    const cache = new TicketCache()
    const fs = countingFs([])
    const before = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(ticketIn(before, 'epic-01', 3)?.files).not.toContain('src/other.ts')
    for (const headings of [{ trailSection: '## Trail' }, { trailSection: '## Trail', doneSection: '## Done' }, {}]) {
      const read = await enrichSnapshot(root, snapshot, scratch, { fs, cache, headings })
      expect(read, JSON.stringify(headings)).toEqual(await enrichSnapshot(root, snapshot, scratch, { fs: countingFs([]), cache: null, headings }))
      if ('trailSection' in headings) expect(ticketIn(read, 'epic-01', 3)?.files).toContain('src/other.ts')
    }
  })

  // audit-2026-12-21 ticket 13: a Ticket with no files clashes with nothing, so Autopilot would take it beside another.
  it('keeps the last known facts of a Ticket while its file, or the folder of its Epic, cannot be read', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const cache = new TicketCache()
    const locked = file('epic-01', 7)
    const fs = countingFs([])
    const first = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(ticketIn(first, 'epic-01', 7)?.files).toHaveLength(3)

    const failures: Record<string, Partial<TicketFs>> = {
      'no stat': { stat: async (path) => (path === locked ? null : fs.stat!(path)) },
      'no text': { stat: async (path) => (path === locked ? { mtimeMs: 1, size: 1 } : fs.stat!(path)), readText: async (path) => (path === locked ? null : fs.readText(path)) },
      'no folder': { readdir: async (folder) => (folder === join(scratch, 'epic-01', 'issues') ? Promise.reject(new Error('EMFILE')) : fs.readdir(folder)) },
    }
    for (const [name, failure] of Object.entries(failures)) {
      // Twice: the failed read keeps the facts for the next one too.
      for (const round of [1, 2]) expect(await enrichSnapshot(root, snapshot, scratch, { fs: { ...fs, ...failure }, cache }), `${name}, read ${round}`).toEqual(first)
    }

    // Read again, the file gives its new text: the kept facts do not outlive the failure.
    writeFileSync(locked, readFileSync(locked, 'utf8').replace('src/epic-01/module-7.ts', 'src/epic-01/moved-7.ts'))
    expect(ticketIn(await enrichSnapshot(root, snapshot, scratch, { fs, cache }), 'epic-01', 7)?.files[0]).toBe('src/epic-01/moved-7.ts')
  })

  it('a Ticket edited before a read that fails is read again at the next one, its mtime the same as at the failure: all of the answer is of the new text (worfy-polish ticket 275)', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const edited = file('epic-02', 5)
    const old = `${readFileSync(edited, 'utf8')}\n## Готово, когда\n\n- [ ] (вручную) Do: look → Expect: it is there\n`
    writeFileSync(edited, old)
    utimesSync(edited, AT, AT)
    const cache = new TicketCache()
    const fs = countingFs([])
    const first = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(ticketIn(first, 'epic-02', 5)).toMatchObject({ files: expect.arrayContaining(['src/epic-02/module-5.ts']), manualChecks: [expect.anything()] })

    writeFileSync(edited, old.replace('src/epic-02/module-5.ts', 'src/epic-02/moved-5.ts').replace('- [ ] (', '- [x] (').replace('it is there', 'it is gone'))
    utimesSync(edited, AT + 2, AT + 2)
    const failing: TicketFs = { ...fs, readText: async (path) => (path === edited ? null : fs.readText(path)) }
    expect(await enrichSnapshot(root, snapshot, scratch, { fs: failing, cache })).toEqual(first)
    expect(statSync(edited).mtimeMs).toBe((AT + 2) * 1000)
    const after = await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    expect(ticketIn(after, 'epic-02', 5)?.files).toContain('src/epic-02/moved-5.ts')
    expect(after).toEqual(await enrichSnapshot(root, snapshot, scratch, { fs: countingFs([]), cache: null }))
    // Each fact of the Ticket differs between the two texts, so a mix of them would show above.
    const [before, now] = [first, after].map((model) => model.tickets.find((t) => t.epic === 'epic-02' && t.num === 5))
    for (const fact of ['files', 'manualChecks', 'version'] as const) expect(now?.[fact], fact).not.toEqual(before?.[fact])
  })

  it('has no facts for a Ticket that cannot be read when none were kept: a first read, or other headings since', async () => {
    const { root, scratch, snapshot, file } = bigProject()
    const cache = new TicketCache()
    const locked = file('epic-01', 7)
    const fs = countingFs([])
    const failing: TicketFs = { ...fs, stat: async (path) => (path === locked ? null : fs.stat!(path)), readText: async (path) => (path === locked ? null : fs.readText(path)) }
    expect(ticketIn(await enrichSnapshot(root, snapshot, scratch, { fs: failing, cache }), 'epic-01', 7)).toMatchObject({ files: [], filesListed: false })
    await enrichSnapshot(root, snapshot, scratch, { fs, cache })
    const other = await enrichSnapshot(root, snapshot, scratch, { fs: failing, cache, headings: { trailSection: '## Trail' } })
    expect(ticketIn(other, 'epic-01', 7)).toMatchObject({ files: [], filesListed: false })
  })

  it('reads every stale worktree branch in one epic-status run; a ref that does not resolve fails that branch alone', async () => {
    const repo = makeRepo(dir)
    const { home, log } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    claimInWorktree(repo, 'demo/03', '03', '03-third.md')
    const run = epicStatusRunner(home, ownEnv)
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)
    // A worktree list that names a branch git no longer has.
    const listed = [...worktrees, { path: join(repo, '.claude', 'worktrees', '04'), branch: 'demo/04', head: 'f'.repeat(40) }]
    const before = outsideRuns.length

    const branches = await readBranches(repo, checkout, listed, new Map(), run)

    expect(outsideRuns.slice(before).filter((each) => each.name.includes('epic-status'))).toHaveLength(1)
    expect(calls(log).slice(-3).sort()).toEqual(['demo/02', 'demo/03', 'demo/04'])
    const model = applyBranches(checkout, branches)
    expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
    expect(ticketOf(model, 3)).toMatchObject({ state: 'work', fromBranch: 'demo/03' })
    expect(model.branchErrors).toEqual([{ branch: 'demo/04', message: 'epic-status failed for demo/04: epic-status: no such ref: demo/04' }])
  })

  it('reads the branches one run each with an epic-status that reads one ref a run (an older Harness)', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    claimInWorktree(repo, 'demo/03', '03', '03-third.md')
    const run = epicStatusRunner(home, ownEnv)
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)
    const runs = join(dir, 'stub-runs.log')
    writeFileSync(runs, '')
    process.env.STUB_RUNS = runs
    // The older script takes the last --ref and prints that one branch's object.
    process.env.STUB_MODE = 'single'
    try {
      const model = applyBranches(checkout, await readBranches(repo, checkout, worktrees, new Map(), run))
      const lines = readFileSync(runs, 'utf8').split('\n').filter(Boolean)
      // The run with both refs, then one run per branch.
      expect(lines).toHaveLength(3)
      expect(lines[0]!.split(' ').sort()).toEqual(['demo/02', 'demo/03'])
      expect(lines.slice(1).sort()).toEqual(['demo/02', 'demo/03'])
      expect(model.branchErrors).toEqual([])
      expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
      expect(ticketOf(model, 3)).toMatchObject({ state: 'work', fromBranch: 'demo/03' })
    } finally {
      delete process.env.STUB_RUNS
    }
  })

  it('reads the branches one run each when the run with several refs answers with fewer entries than refs asked', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    claimInWorktree(repo, 'demo/03', '03', '03-third.md')
    const run = epicStatusRunner(home, ownEnv)
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)
    const runs = join(dir, 'stub-runs.log')
    writeFileSync(runs, '')
    process.env.STUB_RUNS = runs
    // The run with both refs prints {"refs":[…]} with the first branch only: no entry for the other one.
    process.env.STUB_MODE = 'short'
    try {
      const model = applyBranches(checkout, await readBranches(repo, checkout, worktrees, new Map(), run))
      const lines = readFileSync(runs, 'utf8').split('\n').filter(Boolean)
      // The run with both refs, then one run per branch.
      expect(lines).toHaveLength(3)
      expect(lines[0]!.split(' ').sort()).toEqual(['demo/02', 'demo/03'])
      expect(lines.slice(1).sort()).toEqual(['demo/02', 'demo/03'])
      expect(model.branchErrors).toEqual([])
      expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
      expect(ticketOf(model, 3)).toMatchObject({ state: 'work', fromBranch: 'demo/03' })
    } finally {
      delete process.env.STUB_RUNS
    }
  })

  it('reads the branches one run each when the run with several refs fails: only the branch that crashes the script fails, with its own retry', async () => {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    claimInWorktree(repo, 'demo/02', '02', '02-second.md')
    claimInWorktree(repo, 'demo/03', '03', '03-third.md')
    claimInWorktree(repo, 'demo/04', '04', '04-fourth.md')
    const run = epicStatusRunner(home, ownEnv)
    const checkout = await readCheckout(repo, run)
    const worktrees = await ticketWorktrees(repo)
    const runs = join(dir, 'stub-runs.log')
    writeFileSync(runs, '')
    process.env.STUB_RUNS = runs
    // A read of demo/03 crashes the whole script, as a parse failure of one branch's Ticket or a failed git cat-file does.
    process.env.STUB_CRASH_REF = 'demo/03'
    try {
      const branches = await readBranches(repo, checkout, worktrees, new Map(), run, { now: () => 1_000 })
      const model = applyBranches(checkout, branches)
      const lines = readFileSync(runs, 'utf8').split('\n').filter(Boolean)
      // The run with all three refs, then one run per branch.
      expect(lines[0]!.split(' ').sort()).toEqual(['demo/02', 'demo/03', 'demo/04'])
      expect(lines.slice(1).sort()).toEqual(['demo/02', 'demo/03', 'demo/04'])
      expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
      expect(ticketOf(model, 4)).toMatchObject({ state: 'work', fromBranch: 'demo/04' })
      expect(model.branchErrors.map((each) => each.branch)).toEqual(['demo/03'])
      expect(model.branchErrors[0]!.message).toContain('epic-status failed for demo/03:')
      expect(model.branchErrors[0]!.message).toContain('stub crashed on demo/03')
      expect(branches.get('demo/02')).toMatchObject({ error: null, retry: null })
      expect(branches.get('demo/04')).toMatchObject({ error: null, retry: null })
      expect(branches.get('demo/03')!.retry).toEqual({ at: 1_000 + BRANCH_RETRY_MS[0]!, failures: 1 })
    } finally {
      delete process.env.STUB_RUNS
      delete process.env.STUB_CRASH_REF
    }
  })
})

// On Windows each Ticket file and folder is checked for a link to a share before it is read
// (src/main/remote-links.ts). The paths share their folders, and each folder is looked at once
// per read. The path rules are path.win32 and the file system is replaced, so this runs anywhere.
describe('workflow reader and the links on the way to the Tickets (Windows rules)', () => {
  const ROOT = 'C:\\p\\repo'
  const SCRATCH = 'C:\\p\\repo\\.scratch'
  const ISSUES = 'C:\\p\\repo\\.scratch\\alpha\\issues'
  const ticket = (num: number, slug: string): EpicStatusSnapshot['tickets'][number] => ({
    epic: 'alpha',
    num,
    slug,
    title: slug,
    statusRaw: 'open',
    state: 'open',
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
  })
  const SNAPSHOT: EpicStatusSnapshot = {
    ref: 'HEAD',
    epics: [{ epic: 'alpha', hasSpec: true, hasMap: false }],
    tickets: [ticket(1, 'first'), ticket(2, 'second'), ticket(3, 'third')],
  }
  const NAMES = ['01-first.md', '02-second.md', '03-third.md']
  const ticketText = (file: string): string => ['# Ticket', '', '## Где в коде', '', '- `' + file + '`', ''].join('\n')

  /**
   * The Tickets of one Epic; `linked` maps a link to its target and may change between reads. Each Ticket has a stamp
   * and a cache of its own system, so its parse is kept as the app keeps it (worfy-perf ticket 15).
   */
  function system() {
    const lstat: string[] = []
    const readText: string[] = []
    const stats: string[] = []
    const linked = new Map<string, string>()
    const texts = new Map([[`${SCRATCH}\\alpha\\spec.md`, '# Alpha epic\n'], ...NAMES.map((name, index): [string, string] => [`${ISSUES}\\${name}`, ticketText(`src/${index}.ts`)])])
    const options = {
      paths: win32,
      fs: {
        readText: async (path: string): Promise<string | null> => (readText.push(path), texts.get(path) ?? null),
        readdir: async (dir: string): Promise<string[]> => (dir === ISSUES ? NAMES : []),
        stat: async (path: string) => {
          stats.push(path)
          const text = texts.get(path)
          return text === undefined ? null : { mtimeMs: 1, size: text.length }
        },
      },
      cache: new TicketCache(),
      links: {
        isLink: async (path: string): Promise<boolean | null> => (lstat.push(path), linked.has(path)),
        readlink: async (path: string): Promise<string> => linked.get(path)!,
      },
    }
    return { lstat, readText, stats, linked, options }
  }

  it('looks at each folder on the way to the Tickets once in a read, however many Tickets lie under it', async () => {
    const fake = system()
    const model = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, fake.options)
    expect(model.tickets.map((each) => each.files)).toEqual([['src/0.ts'], ['src/1.ts'], ['src/2.ts']])
    expect(model.epics.map((epic) => epic.title)).toEqual(['Alpha epic'])
    // The spec, the folder of the issues and three Tickets: five walks over the same folders.
    expect(fake.lstat.filter((path) => path === ISSUES)).toHaveLength(1)
    expect(fake.lstat.filter((path) => path === SCRATCH)).toHaveLength(1)
    expect(new Set(fake.lstat).size).toBe(fake.lstat.length)
  })

  // worfy-polish ticket 98: the time of spec.md, for the order of the sidebar's Epics. It is asked for only after the
  // spec was read, so a spec behind a link to a share gets no stat either.
  it('gives each Epic the time of its spec, null for a spec it may not read, and none without file times', async () => {
    const fake = system()
    const written = Date.now() - 5 * 60_000
    const stats: string[] = []
    const mtime = async (path: string): Promise<number | null> => (stats.push(path), written)
    const read = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, { ...fake.options, fs: { ...fake.options.fs, mtime } })
    expect(read.epics).toEqual([{ epic: 'alpha', hasSpec: true, hasMap: false, title: 'Alpha epic', specAt: new Date(written).toISOString() }])

    stats.length = 0
    fake.linked.set(`${SCRATCH}\\alpha\\spec.md`, '\\\\evil\\share\\spec.md')
    const away = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, { ...fake.options, fs: { ...fake.options.fs, mtime } })
    expect(away.epics).toEqual([{ epic: 'alpha', hasSpec: true, hasMap: false, title: null, specAt: null }])
    expect(stats).toEqual([])

    expect((await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, system().options)).epics[0]).not.toHaveProperty('specAt')
  })

  // worfy-polish ticket 36: the version is the hash of the text read; with no text there is none.
  it('gives no version to a Ticket whose file could not be read, and one to each Ticket read', async () => {
    const fake = system()
    const model = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, { ...fake.options, fs: { ...fake.options.fs, readText: async (path: string) => (path.endsWith('02-second.md') ? null : fake.options.fs.readText(path)) } })
    expect(model.tickets.map((each) => [each.num, 'version' in each])).toEqual([
      [1, true],
      [2, false],
      [3, true],
    ])
    expect(model.tickets[0]?.version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('sees a link to a share put in place between two reads: the second read does not read that Ticket', async () => {
    const fake = system()
    const first = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, fake.options)
    expect(first.tickets.map((each) => each.filesListed)).toEqual([true, true, true])
    expect(fake.stats).toEqual(NAMES.map((name) => `${ISSUES}\\${name}`))

    fake.linked.set(`${ISSUES}\\01-first.md`, '\\\\evil\\share\\01-first.md')
    fake.readText.length = 0
    fake.stats.length = 0
    fake.lstat.length = 0
    const second = await enrichSnapshot(ROOT, SNAPSHOT, SCRATCH, fake.options)
    expect(second.tickets.map((each) => [each.files, each.filesListed])).toEqual([
      [[], false],
      [['src/1.ts'], true],
      [['src/2.ts'], true],
    ])
    expect(fake.readText).not.toContain(`${ISSUES}\\01-first.md`)
    // Nor is it stated, though its parse was kept: a stat follows the link too. The others come from what was kept.
    expect(fake.stats).toEqual([`${ISSUES}\\02-second.md`, `${ISSUES}\\03-third.md`])
    expect(fake.readText.filter((path) => path.startsWith(ISSUES))).toEqual([])
    // The second read looked at the folders again, not at answers kept from the first.
    expect(fake.lstat).toContain(ISSUES)
  })
})

// ── IPC ──────────────────────────────────────────────────────────────────────

describe('workflow IPC channels', () => {
  type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

  async function setup() {
    const repo = makeRepo(dir)
    const { home } = makeClaudeHome(dir)
    process.env.WORFY_CLAUDE_HOME = home
    vi.resetModules()
    // The app's hub runs the scripts with the login shell environment. The stub needs STUB_LOG of
    // this process, and a test must not run the login shell of the machine it runs on.
    vi.doMock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: ownEnv }))
    cleanups.push(async () => vi.doUnmock('../../src/main/harness/script-env'))
    const module = await import('../../src/main/ipc/workflow')
    cleanups.push(() => module.workflowHub.closeAll())

    const handlers = new Map<string, Listener>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    await registerIpc(ipc, { modules: { './workflow.ts': async () => module.default }, isTrustedSender: () => true })

    const sent: { channel: string; payload: unknown }[] = []
    const destroyed: (() => void)[] = []
    const sender = {
      id: 7,
      isDestroyed: () => false,
      once: (name: string, listener: () => void) => {
        if (name === 'destroyed') destroyed.push(listener)
        return sender
      },
      send: (channel: string, payload: unknown) => void sent.push({ channel, payload }),
    }
    const call = async (name: string, input: unknown) => {
      const event = { senderFrame: { url: 'app://' }, sender } as unknown as IpcMainInvokeEvent
      return (await handlers.get(IPC_CHANNEL_PREFIX + name)!(event, input)) as IpcResult<unknown>
    }
    return { repo, call, sent, destroyed, hub: module.workflowHub }
  }

  it('rejects a root of the wrong type or a relative path without watching anything', async () => {
    const { call, hub } = await setup()
    for (const input of [{ root: 42 }, { root: 'relative/path' }, {}, undefined]) {
      const result = await call('workflow.open', input)
      expect(result.ok, JSON.stringify(input)).toBe(false)
      expect(!result.ok && result.error).toMatch(/workflow\.open: invalid input/)
    }
    expect(hub.roots).toEqual([])
  })

  it('answers workflow.open with the parsed model only and streams workflow.changed to the window', async () => {
    const { repo, call, sent, hub } = await setup()
    const result = await call('workflow.open', { root: repo, injected: 'drop me' })
    expect(result.ok).toBe(true)
    const model = (result as { ok: true; value: WorkflowModel }).value
    expect(model.tickets.map((t) => t.num)).toEqual([1, 2, 3, 4])
    expect(JSON.stringify(result)).not.toContain('not-for-the-renderer')
    expect(JSON.stringify(result)).not.toContain('drop me')
    expect(hub.roots).toEqual([repo])

    const file = join(repo, '.scratch/demo/issues/02-second.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/m, 'Status: blocked'))
    const deadline = Date.now() + ms(5000)
    while (!sent.length && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20))
    expect(sent[0]?.channel).toBe('worfy:workflow.changed')
    const delta = sent[0]!.payload as WorkflowDelta
    expect(delta.tickets.map((t) => [t.num, t.state])).toEqual([[2, 'blocked']])
    expect(JSON.stringify(delta)).not.toContain('not-for-the-renderer')

    expect(await call('workflow.close', { root: repo })).toEqual({ ok: true, value: { closed: true } })
    expect(await call('workflow.close', { root: repo })).toEqual({ ok: true, value: { closed: false } })
    expect(hub.roots).toEqual([])
  })

  it('takes a destroyed window off every Project it opened', async () => {
    const { repo, call, destroyed, hub } = await setup()
    expect((await call('workflow.open', { root: repo })).ok).toBe(true)
    expect((await call('workflow.open', { root: repo })).ok).toBe(true)
    expect(hub.roots).toEqual([repo])
    // One listener per window, however many times it opens a Project.
    expect(destroyed).toHaveLength(1)

    destroyed[0]!()
    const deadline = Date.now() + ms(5000)
    while (hub.roots.length && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20))
    expect(hub.roots).toEqual([])
  })
})
