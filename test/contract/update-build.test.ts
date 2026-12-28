// The build of an Update in worfy's own clone (worfy-update ticket 03, ADR-0089 points 3, 5 and 6):
// a bare repository in a temporary folder stands in for GitHub, the stand-ins of
// test/fixtures/update/ for `pnpm install` and `pnpm package`. No network, no real build, no real
// Stable copy: the copy of a test is a folder in its temporary folder.
//
// And "Update automatically": the UpdateService over a fake GitHub client and a builder that only
// notes what it was asked to build.
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateStateSchema, type AvailableUpdate, type UpdateSnapshot } from '../../src/shared/ipc/update'
import { UpdateService } from '../../src/main/ipc/update'
import { autoBuildFor, installTarget } from '../../src/main/update/auto'
import { BUILD_PRIORITY, CLONE_LOCKS, dependencyHash, UpdateBuilder, updateRepo, UPDATE_REPO, type BuildPriority, type UpdateBuilds } from '../../src/main/update/build'
import type { UpdateGitHub } from '../../src/main/update/check'
import { startedNow } from '../../src/main/update/left-process'
import { changeUpdateState, emptyUpdateState, readUpdateState } from '../../src/main/update/state'
import { plainFs, writeAsar } from '../asar'
import { removeTestTree } from '../remove'
import { findScriptNode } from '../script-node'
import { ms } from '../time-scale'

/** The full disk of a test (worfy-polish ticket 336): while it says so, a write to a file it names fails as on a full volume. */
const disk = vi.hoisted(() => ({ full: (() => false) as (file: string) => boolean }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const orFull =
    <Args extends [unknown, ...unknown[]]>(write: (...args: Args) => void) =>
    (...args: Args): void => {
      if (typeof args[0] === 'string' && disk.full(args[0])) throw Object.assign(new Error(`ENOSPC: no space left on device, open '${args[0]}'`), { code: 'ENOSPC' })
      write(...args)
    }
  return { ...actual, writeFileSync: orFull(actual.writeFileSync), appendFileSync: orFull(actual.appendFileSync) }
})

vi.mock('electron', () => ({ app: {}, shell: { openPath: () => Promise.resolve('') }, BrowserWindow: { getAllWindows: () => [] } }))

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'update')
const WINDOWS = process.platform === 'win32'
/** The tests' node, asked for on first use: never while the file loads (test/unit/e2e-no-spawn-on-load.test.ts). */
let scriptNode: string | undefined
const node = (): string => (scriptNode ??= findScriptNode(process.env))
const SECRET = 'gh-secret-not-for-the-build'

let root: string
let origin: string
let work: string
let dir: string
let bin: string
let trace: string
let pids: string

/** git with an identity of its own, in `cwd`. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }).trim()
}

/** Commits `marker` as marker.txt in the work tree and pushes it to `branch` of the origin; answers the SHA. */
function commit(marker: string, branch = 'main'): string {
  writeFileSync(join(work, 'marker.txt'), `${marker}\n`)
  git(work, 'add', '-A')
  git(work, 'commit', '-qm', `commit ${marker}`)
  git(work, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
  return git(work, 'rev-parse', 'HEAD')
}

/** Puts a program named `name` into `folder` that runs `script` with the tests' node. */
function putProgram(folder: string, name: string, script: string): void {
  if (WINDOWS) {
    writeFileSync(join(folder, `${name}.cmd`), `@"${node()}" "${script}" %*\r\n`)
  } else {
    writeFileSync(join(folder, name), `#!/bin/sh\nexec "${node()}" "${script}" "$@"\n`)
    chmodSync(join(folder, name), 0o755)
  }
}

/** A program that only notes its call in `log`, for the case where none may run. */
function putRecorder(folder: string, name: string, log: string): void {
  if (WINDOWS) {
    writeFileSync(join(folder, `${name}.cmd`), `@echo ${name} %*>>"${log}"\r\n`)
  } else {
    writeFileSync(join(folder, name), `#!/bin/sh\necho "${name} $*" >>"${log}"\n`)
    chmodSync(join(folder, name), 0o755)
  }
}

const available = (sha: string, version = `0.9.0+${sha.slice(0, 7)}`): AvailableUpdate => ({ sha, version, quiet: false })

/**
 * The environment of worfy in a test: the pnpm stand-in first on the PATH, and both tokens set, in
 * capitals and in small letters (Windows reads a variable's name in any case).
 */
function processEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  return {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
    GH_TOKEN: SECRET,
    GITHUB_TOKEN: SECRET,
    gh_token: SECRET,
    github_token: SECRET,
    FAKE_UPDATE_TRACE: trace,
    FAKE_UPDATE_PIDS: pids,
    ...extra,
  }
}

const stateFile = (): string => join(dir, 'state.json')

interface BuilderOptions {
  build?: string
  /** The environment each build gets; asked for anew before each one. */
  env?: () => Record<string, string | undefined>
  /** Why the login shell was not read, as captureLoginShellEnv says it. */
  envError?: string
  /** Where the environment came from, as CapturedEnv says it; `fallback` when `envError` is given, else `login-shell`. */
  envFrom?: 'login-shell' | 'registry' | 'fallback'
  gitTimeoutMs?: number
  earlierStepWaitMs?: number
  onChange?: () => void
  /** The clock of the build's times (ticket 16). */
  now?: () => Date
  /** The priority calls of the steps (worfy-polish ticket 156); the real ones of node:os without it. */
  priority?: BuildPriority
}

function builder(options: BuilderOptions = {}): UpdateBuilder {
  return new UpdateBuilder({
    dir,
    repo: origin,
    build: options.build ?? join(FIXTURES, 'build-ok.mjs'),
    env: () =>
      Promise.resolve({
        env: options.env?.() ?? processEnv(),
        error: options.envError ?? null,
        from: options.envFrom ?? (options.envError === undefined ? 'login-shell' : 'fallback'),
      }),
    stateFile,
    ...(options.gitTimeoutMs === undefined ? {} : { gitTimeoutMs: options.gitTimeoutMs }),
    ...(options.earlierStepWaitMs === undefined ? {} : { earlierStepWaitMs: options.earlierStepWaitMs }),
    ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.priority === undefined ? {} : { priority: options.priority }),
  })
}

/** A clock that moves one second at each reading, from 2026-11-01T10:00:00Z. */
function tickingClock(): () => Date {
  let at = Date.parse('2026-11-01T10:00:00.000Z')
  return () => {
    const now = new Date(at)
    at += 1000
    return now
  }
}

/** A builder whose changes are kept: the build of the state file at each `update.changed` it sends. */
function followedBuilder(options: BuilderOptions = {}): { builds: UpdateBuilder; seen: ReturnType<typeof readUpdateState>['build'][] } {
  const seen: ReturnType<typeof readUpdateState>['build'][] = []
  const builds = builder({ now: tickingClock(), ...options, onChange: () => seen.push(readUpdateState(stateFile()).build) })
  return { builds, seen }
}

/** The pids hang.mjs wrote. */
const hangPids = (): number[] => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : [])

/** Whether a process with this pid runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Leaves node_modules/electron of the clone as an Electron download that did not finish leaves it
 * (worfy-update ticket 15): the package without dist and path.txt. Its install.js is the stand-in
 * electron-install.mjs; the real one would download Electron.
 */
function breakElectron(): void {
  const electron = join(dir, 'repo', 'node_modules', 'electron')
  removeTestTree(electron)
  mkdirSync(electron, { recursive: true })
  writeFileSync(join(electron, 'package.json'), '{ "name": "electron", "version": "0.0.0" }\n')
  // CommonJS, as the package's own install.js: the stand-in is an ES module, so it is imported.
  const stand = pathToFileURL(join(FIXTURES, 'electron-install.mjs')).href
  writeFileSync(join(electron, 'install.js'), `import(${JSON.stringify(stand)}).catch((error) => {\n  console.error(error)\n  process.exitCode = 1\n})\n`)
}

const traceLines = (): string[] => (existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n') : [])
const buildLog = (): string => readFileSync(join(dir, 'build.log'), 'utf8')
const expectedApp = (): string => join(dir, 'repo', 'dist', ...(WINDOWS ? ['win-unpacked'] : ['mac-arm64', 'worfy.app']))

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-update-build-')))
  origin = join(root, 'origin.git')
  work = join(root, 'work')
  dir = join(root, 'data', 'update')
  bin = join(root, 'bin')
  trace = join(root, 'trace.log')
  pids = join(root, 'pids.log')
  for (const folder of [work, bin]) mkdirSync(folder, { recursive: true })
  git(root, 'init', '-q', '--bare', origin)
  git(work, 'init', '-q')
  git(work, 'remote', 'add', 'origin', origin)
  writeFileSync(join(work, 'package.json'), '{ "name": "fixture", "version": "0.9.0" }\n')
  putProgram(bin, 'pnpm', join(FIXTURES, 'pnpm.mjs'))
})

afterEach(() => {
  // A process a failed test left running: it is not left for the next run.
  for (const pid of hangPids()) if (alive(pid)) process.kill(pid, 'SIGKILL')
  removeTestTree(root)
})

describe('the clone of Update', () => {
  it('is GitHub\'s worfy unless WORFY_UPDATE_REPO names another', () => {
    // The host is put together, so test/unit/no-github-git.test.ts does not take this file's local
    // clones for git against GitHub.
    expect(UPDATE_REPO).toBe(`https://${['github', 'com'].join('.')}/IDSAD-XL/worfy.git`)
    expect(updateRepo({})).toBe(UPDATE_REPO)
    expect(updateRepo({ WORFY_UPDATE_REPO: '' })).toBe(UPDATE_REPO)
    expect(updateRepo({ WORFY_UPDATE_REPO: origin })).toBe(origin)
  })
})

describe('UpdateBuilder', () => {
  it('clones on the first build and only fetches on the next, then is ready with the app it built', async () => {
    const first = commit('A')
    const builds = builder()
    builds.install(available(first))
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'building', sha: first })
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'ready', sha: first, version: `0.9.0+${first.slice(0, 7)}`, appPath: expectedApp(), log: join(dir, 'build.log') })
    expect(readFileSync(join(expectedApp(), 'marker.txt'), 'utf8')).toBe('A\n')
    expect(buildLog()).toContain(`$ git clone -c core.autocrlf=false -c core.eol=lf -c core.fsmonitor=false -- ${origin}`)

    const second = commit('B')
    builds.install(available(second))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: second, appPath: expectedApp() })
    expect(readFileSync(join(expectedApp(), 'marker.txt'), 'utf8')).toBe('B\n')
    // A new log for each build; the second one fetched into the clone it kept.
    expect(buildLog()).not.toContain('git clone')
    expect(buildLog()).toContain('$ git fetch --no-tags origin')
    expect(git(join(dir, 'repo'), 'rev-parse', 'HEAD')).toBe(second)
    // node_modules outlived the clean: the clone was not made again. package.json and the lockfile
    // are those of the first build, so the second one did not install again (worfy-polish ticket 156).
    expect(readFileSync(join(dir, 'repo', 'node_modules', '.installs'), 'utf8')).toBe('install\n')
    expect(traceLines()).toEqual(['install A', 'build A', 'build B'])
    expect(buildLog()).toContain('pnpm install skipped')
  })

  it('installs again when the lockfile or package.json changed, or node_modules is gone; the hash is kept only after a build that is ready (worfy-polish ticket 156)', async () => {
    const recorded = (): string | undefined => readUpdateState(stateFile()).dependencies?.hash
    const builds = builder()
    builds.install(available(commit('A')))
    await builds.settled()
    const first = recorded()
    expect(first).toBe(dependencyHash(join(dir, 'repo')))

    writeFileSync(join(work, 'pnpm-lock.yaml'), 'lockfileVersion: 2\n')
    builds.install(available(commit('B')))
    await builds.settled()
    expect(readUpdateState(stateFile()).build.phase).toBe('ready')
    expect(recorded()).not.toBe(first)

    writeFileSync(join(work, 'package.json'), '{ "name": "fixture", "version": "0.9.1" }\n')
    builds.install(available(commit('C')))
    await builds.settled()

    removeTestTree(join(dir, 'repo', 'node_modules'))
    builds.install(available(commit('D')))
    await builds.settled()
    expect(traceLines()).toEqual(['install A', 'build A', 'install B', 'build B', 'install C', 'build C', 'install D', 'build D'])
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: git(work, 'rev-parse', 'HEAD') })
  })

  it('installs again after a change of each file pnpm install depends on, the postinstall too, and not after a change of another file (worfy-polish ticket 156)', async () => {
    // Named here, not taken from DEPENDENCY_FILES: a file dropped from that list fails this test.
    const hashed = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'scripts/postinstall.mjs']
    mkdirSync(join(work, 'scripts'), { recursive: true })
    const builds = builder()
    builds.install(available(commit('A')))
    await builds.settled()
    const installs = (): number => readFileSync(join(dir, 'repo', 'node_modules', '.installs'), 'utf8').split('\n').filter(Boolean).length
    expect(installs()).toBe(1)
    let expected = 1
    for (const [at, name] of ['README.md', ...hashed].entries()) {
      // package.json stays JSON the stand-in can read: a field of its own changes it.
      writeFileSync(join(work, name), name === 'package.json' ? '{ "name": "fixture", "version": "0.9.0", "private": true }\n' : `changed ${name}\n`)
      builds.install(available(commit(`C${at}`)))
      await builds.settled()
      expect(readUpdateState(stateFile()).build.phase, name).toBe('ready')
      if (name !== 'README.md') expected += 1
      expect(installs(), name).toBe(expected)
    }
  })

  it('a build that fails after pnpm install keeps no hash: the next build installs again, though nothing changed (worfy-polish ticket 156)', async () => {
    const ok = builder()
    ok.install(available(commit('A')))
    await ok.settled()
    expect(readUpdateState(stateFile()).dependencies).toBeDefined()

    writeFileSync(join(work, 'pnpm-lock.yaml'), 'lockfileVersion: 2\n')
    const failing = builder({ build: join(FIXTURES, 'build-fail.mjs') })
    failing.install(available(commit('B')))
    await failing.settled()
    expect(readUpdateState(stateFile()).build.phase).toBe('failed')
    // Dropped before the install began: node_modules is the lockfile's of B, or half of it.
    expect(readUpdateState(stateFile()).dependencies).toBeUndefined()

    const again = builder()
    again.install(available(commit('C')))
    await again.settled()
    expect(traceLines()).toEqual(['install A', 'build A', 'install B', 'build B', 'install C', 'build C'])
  })

  it('runs every step below normal priority through the priority seam: the pid of each step it spawned (worfy-polish ticket 156)', async () => {
    const calls: { pid: number; value: number }[] = []
    const builds = builder({ priority: { get: () => 0, set: (pid, value) => void calls.push({ pid, value }) } })
    builds.install(available(commit('A')))
    await builds.settled()
    expect(readUpdateState(stateFile()).build.phase).toBe('ready')
    const steps = buildLog().split('\n').filter((line) => line.startsWith('$ ')).length
    expect(steps).toBeGreaterThan(3)
    if (WINDOWS) {
      // worfy itself, for the spawn of each step, and back.
      expect(calls).toHaveLength(steps * 2)
      expect(calls.every((call) => call.pid === 0)).toBe(true)
      expect(calls.filter((call) => call.value === BUILD_PRIORITY)).toHaveLength(steps)
    } else {
      expect(calls).toHaveLength(steps)
      expect(calls.every((call) => call.value === BUILD_PRIORITY && call.pid > 0)).toBe(true)
      expect(new Set(calls.map((call) => call.pid)).size).toBe(steps)
    }
  })

  it('a priority that cannot be lowered is noted in build.log, and the build goes on (worfy-polish ticket 156)', async () => {
    const builds = builder({
      priority: {
        get: () => 0,
        set: () => {
          throw new Error('EPERM: operation not permitted')
        },
      },
    })
    builds.install(available(commit('A')))
    await builds.settled()
    expect(readUpdateState(stateFile()).build.phase).toBe('ready')
    expect(buildLog()).toContain('could not lower the priority of git: EPERM: operation not permitted')
  })

  it('a failing build is `failed` with its output in build.log; the Stable copy of the test is left as it was', async () => {
    const stable = join(root, 'Applications', 'worfy-stable.app')
    mkdirSync(join(stable, 'Contents'), { recursive: true })
    writeFileSync(join(stable, 'Contents', 'Info.plist'), 'the copy that runs\n')
    const sha = commit('A')
    const builds = builder({ build: join(FIXTURES, 'build-fail.mjs'), env: () => processEnv({ WORFY_UPDATE_STABLE: stable }) })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'failed', sha, version: `0.9.0+${sha.slice(0, 7)}`, log: join(dir, 'build.log') })
    expect(buildLog()).toContain('fake build failed: electron-builder said no')
    expect(readdirSync(stable, { recursive: true }).sort()).toEqual(['Contents', join('Contents', 'Info.plist')])
    expect(readFileSync(join(stable, 'Contents', 'Info.plist'), 'utf8')).toBe('the copy that runs\n')
  })

  describe('the record of a failed build in worfy\'s log (worfy-insights ticket 01)', () => {
    /** The `[update] build failed` lines printed while `run` runs, each split into its lines. */
    async function failures(run: () => Promise<void>): Promise<string[][]> {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        await run()
        return error.mock.calls.map(([text]) => String(text)).filter((text) => text.startsWith('[update] build failed')).map((text) => text.split('\n'))
      } finally {
        error.mockRestore()
      }
    }

    it('names the step and its exit code, with the last 20 lines of its output and none of the step before', async () => {
      const script = join(root, 'fails-long.mjs')
      writeFileSync(script, "import process from 'node:process'\nfor (let n = 1; n <= 40; n += 1) process.stdout.write(`output ${n} ${'x'.repeat(n === 40 ? 900 : 0)}\\n`)\nprocess.exitCode = 7\n")
      const builds = builder({ build: script })
      const [record, ...more] = await failures(async () => {
        builds.install(available(commit('A')))
        await builds.settled()
      })
      expect(more).toEqual([])
      expect(record![0]).toBe('[update] build failed: package, exit 7')
      expect(record).toHaveLength(21)
      expect(record!.slice(1, 3)).toEqual(['output 22 ', 'output 23 '])
      expect(record!.at(-2)).toHaveLength(300)
      expect(record!.at(-1)).toBe('node exited with 7')
      const short = builder({ build: join(FIXTURES, 'build-fail.mjs') })
      const [second] = await failures(async () => {
        short.install(available(commit('B')))
        await short.settled()
      })
      expect(second).toEqual(['[update] build failed: package, exit 1', expect.stringMatching(/^\$ node /) as string, 'build: tokens=none', 'fake build failed: electron-builder said no', 'node exited with 1'])
    })

    it('a build that fails before its first command, or after one that ended well, says so', async () => {
      const bare = builder({ env: () => ({ ...processEnv(), PATH: join(root, 'nothing-here'), Path: join(root, 'nothing-here') }) })
      const [none] = await failures(async () => {
        bare.install(available(commit('A')))
        await bare.settled()
      })
      expect(none![0]).toBe('[update] build failed: start, exit none')
      expect(none!.at(-1)).toContain('not found on the PATH')
      const script = join(root, 'builds-nothing.mjs')
      writeFileSync(script, '')
      const empty = builder({ build: script })
      const [noApp] = await failures(async () => {
        empty.install(available(commit('B')))
        await empty.settled()
      })
      expect(noApp![0]).toBe('[update] build failed: package, exit 0')
      expect(noApp!.at(-1)).toContain('after the build')
    })

    it('a build the quit stopped is no failure, and neither is one that is ready', async () => {
      const builds = builder({ build: join(FIXTURES, 'build-hang.mjs') })
      expect(
        await failures(async () => {
          builds.install(available(commit('A')))
          await vi.waitFor(() => expect(traceLines()).toContain('build A'), { timeout: ms(10_000), interval: 50 })
          builds.stop()
          await builds.settled()
          const ok = builder()
          ok.install(available(commit('B')))
          await ok.settled()
          expect(readUpdateState(stateFile()).build.phase).toBe('ready')
        }),
      ).toEqual([])
    })
  })

  it('without pnpm on the PATH it is `failed` with `missing: [pnpm]`, and starts nothing', async () => {
    const only = join(root, 'only-git-and-node')
    const calls = join(root, 'calls.log')
    mkdirSync(only)
    putRecorder(only, 'git', calls)
    putRecorder(only, 'node', calls)
    const sha = commit('A')
    const env = { ...(WINDOWS && process.env.SystemRoot !== undefined ? { SystemRoot: process.env.SystemRoot } : {}), PATH: only, FAKE_UPDATE_TRACE: trace }
    const builds = builder({ env: () => env })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha, missing: ['pnpm'] })
    expect(buildLog()).toContain('pnpm')
    expect(existsSync(calls)).toBe(false)
    expect(existsSync(join(dir, 'repo'))).toBe(false)
    expect(traceLines()).toEqual([])
  })

  it('refuses a SHA that is not a commit of main of its own origin: nothing is installed or built', async () => {
    commit('A')
    const side = commit('S', 'side')
    const builds = builder()
    builds.install(available(side))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha: side })
    expect(buildLog()).toContain(`${side} is not a commit of main of ${origin}`)
    expect(traceLines()).toEqual([])
    expect(existsSync(join(dir, 'repo', 'dist'))).toBe(false)

    // A SHA the origin does not have at all, after a fetch into the clone that is there now.
    const unknown = 'f'.repeat(40)
    builds.install(available(unknown))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha: unknown })
    expect(buildLog()).toContain('$ git fetch --no-tags origin')
    expect(buildLog()).toContain(`${unknown} is not a commit of main of ${origin}`)
    expect(traceLines()).toEqual([])
  })

  it('builds the bytes of main: no line-ending conversion, though the global git config (Git for Windows: core.autocrlf=true) or the clone asks for one', async () => {
    const globalConfig = join(root, 'gitconfig-crlf')
    writeFileSync(globalConfig, '[core]\n\tautocrlf = true\n\teol = crlf\n')
    const env = (): Record<string, string | undefined> => processEnv({ GIT_CONFIG_GLOBAL: globalConfig })
    const first = commit('A')
    const builds = builder({ env })
    builds.install(available(first))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: first })
    expect(readFileSync(join(dir, 'repo', 'marker.txt'), 'utf8')).toBe('A\n')
    expect(readFileSync(join(expectedApp(), 'marker.txt'), 'utf8')).toBe('A\n')

    // A clone whose own config asks for the conversion: the next build sets it back before checkout.
    git(join(dir, 'repo'), 'config', 'core.autocrlf', 'true')
    const second = commit('B')
    builds.install(available(second))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: second })
    expect(readFileSync(join(dir, 'repo', 'marker.txt'), 'utf8')).toBe('B\n')
    expect(readFileSync(join(expectedApp(), 'marker.txt'), 'utf8')).toBe('B\n')
  })

  it('fetches from the origin it was given, whatever the clone had: the remote comes from the configuration only', async () => {
    const first = commit('A')
    const builds = builder()
    builds.install(available(first))
    await builds.settled()
    // Someone pointed the clone elsewhere; the next build points it back before it fetches.
    const other = join(root, 'other.git')
    git(root, 'init', '-q', '--bare', other)
    git(join(dir, 'repo'), 'remote', 'set-url', 'origin', other)
    const second = commit('B')
    builds.install(available(second))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: second })
    expect(git(join(dir, 'repo'), 'remote', 'get-url', 'origin')).toBe(origin)
  })

  it('no step gets GH_TOKEN or GITHUB_TOKEN, in capitals or small letters, though worfy has all four; build.log names no value', async () => {
    const sha = commit('A')
    const builds = builder()
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build.phase).toBe('ready')
    const log = buildLog()
    expect(log).toContain('install: tokens=none')
    expect(log).toContain('build: tokens=none')
    expect(log).not.toContain(SECRET)
  })

  it('builds one at a time: an Update that comes during a build waits for its end, and only the last one waiting is built', async () => {
    const a = commit('A')
    const b = commit('B')
    const c = commit('C')
    const changes: string[] = []
    const builds = builder({ onChange: () => changes.push(readUpdateState(stateFile()).build.phase) })
    builds.install(available(a))
    builds.install(available(a))
    builds.install(available(b))
    builds.install(available(c))
    expect(builds.building).toBe(true)
    await builds.settled()
    expect(builds.building).toBe(false)
    expect(traceLines()).toEqual(['install A', 'build A', 'build C'])
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: c })
    // Each step of a build sends a change of its own too (ticket 16): the phases, one per run of them.
    expect(changes.filter((phase, at) => phase !== changes[at - 1])).toEqual(['building', 'ready', 'building', 'ready'])
    expect(b).not.toBe(c)
  })

  it('a clone whose Electron download did not finish (node_modules/electron without dist and path.txt) runs node_modules/electron/install.js as its own step before pnpm package', async () => {
    const first = commit('A')
    const builds = builder()
    builds.install(available(first))
    await builds.settled()
    // A whole Electron: no such step.
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: first })
    expect(buildLog()).not.toContain('electron/install.js')

    // pnpm install leaves the package as it is ("Already up to date"), and git clean skips node_modules.
    // With the lockfile of the first build pnpm install does not even run (worfy-polish ticket 156):
    // the check of Electron still does.
    breakElectron()
    const second = commit('B')
    builds.install(available(second))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: second, appPath: expectedApp() })
    expect(traceLines()).toEqual(['install A', 'build A', 'electron-install B', 'build B'])
    expect(buildLog()).toContain('download after pnpm install did not finish')
    expect(buildLog()).toContain('$ node node_modules/electron/install.js')
    expect(buildLog()).toContain('fake electron downloaded')
    expect(existsSync(join(dir, 'repo', 'node_modules', 'electron', 'path.txt'))).toBe(true)

    // The next build finds it whole and does not download it again.
    const third = commit('C')
    builds.install(available(third))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha: third })
    expect(traceLines().slice(4)).toEqual(['build C'])
    expect(buildLog()).not.toContain('electron/install.js')
  })

  it('writes its step before each spawn and sends `update.changed` at each change: fetch, install, package, of 3 (ticket 16)', async () => {
    const sha = commit('A')
    const { builds, seen } = followedBuilder()
    builds.install(available(sha))
    await builds.settled()
    // The start of the build has no step yet ("Starting update…"); then one change per step, then the end.
    expect(seen.map((build) => [build.phase, build.step, build.steps])).toEqual([
      ['building', undefined, undefined],
      ['building', 'fetch', 3],
      ['building', 'install', 3],
      ['building', 'package', 3],
      ['ready', undefined, undefined],
    ])
    // startedAt is the build's start, kept by every step; stepStartedAt is each step's own.
    const started = seen[0]?.startedAt
    expect(started).toBe('2026-11-01T10:00:00.000Z')
    expect(seen.slice(1, 4).map((build) => build.startedAt)).toEqual([started, started, started])
    const stepTimes = seen.slice(1, 4).map((build) => build.stepStartedAt)
    expect(new Set(stepTimes).size).toBe(3)
    expect(stepTimes.every((at) => at !== undefined && at > (started as string))).toBe(true)
    // Main does not read the log for the steps: a log that cannot tell them apart changes nothing.
    expect(buildLog()).toContain('Ready.')
  })

  it('a clone whose Electron download did not finish has the step `electron` between install and package, and counts 4 steps from it (ticket 16)', async () => {
    const first = commit('A')
    const { builds, seen } = followedBuilder()
    builds.install(available(first))
    await builds.settled()
    breakElectron()
    seen.length = 0
    builds.install(available(commit('B')))
    await builds.settled()
    expect(seen.map((build) => [build.step, build.steps])).toEqual([
      [undefined, undefined],
      ['fetch', 3],
      ['install', 3],
      ['electron', 4],
      ['package', 4],
      [undefined, undefined],
    ])
  })

  it('a build that fails before its first spawn (no pnpm) never had a step; a failed step leaves no step in the failed state (ticket 16)', async () => {
    const sha = commit('A')
    const only = join(root, 'only-git-and-node')
    mkdirSync(only)
    putRecorder(only, 'git', join(root, 'calls.log'))
    putRecorder(only, 'node', join(root, 'calls.log'))
    const { builds, seen } = followedBuilder({ env: () => ({ ...(WINDOWS && process.env.SystemRoot !== undefined ? { SystemRoot: process.env.SystemRoot } : {}), PATH: only }) })
    builds.install(available(sha))
    await builds.settled()
    expect(seen.map((build) => [build.phase, build.step])).toEqual([
      ['building', undefined],
      ['failed', undefined],
    ])

    const failing = followedBuilder({ build: join(FIXTURES, 'build-fail.mjs') })
    failing.builds.install(available(sha))
    await failing.builds.settled()
    expect(failing.seen.at(-2)?.step).toBe('package')
    expect(failing.seen.at(-1)).toEqual({ phase: 'failed', sha, version: `0.9.0+${sha.slice(0, 7)}`, log: join(dir, 'build.log') })
  })

  it('the state of a build written before ticket 16 (no step, no times) still reads; one with them reads them back (ticket 16)', () => {
    mkdirSync(dir, { recursive: true })
    const sha = 'a'.repeat(40)
    writeFileSync(stateFile(), JSON.stringify({ build: { phase: 'building', sha, version: '0.9.0+aaaaaaa' } }))
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'building', sha, version: '0.9.0+aaaaaaa' })
    const now = '2026-11-01T10:00:00.000Z'
    writeFileSync(stateFile(), JSON.stringify({ build: { phase: 'building', sha, step: 'electron', steps: 4, startedAt: now, stepStartedAt: now } }))
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'building', sha, step: 'electron', steps: 4, startedAt: now, stepStartedAt: now })
  })

  it.each([
    ['ends with 0 and brings no Electron', 'nothing', 'node_modules/electron/install.js ended, and the Electron'],
    ['fails', 'fail', 'fake electron install failed'],
  ])('a download of Electron that %s is `failed` before pnpm package, with the reason in build.log', async (_, mode, reason) => {
    const first = commit('A')
    const builds = builder({ env: () => processEnv({ FAKE_ELECTRON_INSTALL: mode }) })
    builds.install(available(first))
    await builds.settled()
    breakElectron()
    const second = commit('B')
    builds.install(available(second))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'failed', sha: second, version: `0.9.0+${second.slice(0, 7)}`, log: join(dir, 'build.log') })
    expect(traceLines()).toEqual(['install A', 'build A', 'electron-install B'])
    expect(buildLog()).toContain(reason)
  })

  it('a clone without node_modules/electron after pnpm install is `failed` before pnpm package: there is no install.js to run', async () => {
    const sha = commit('A')
    const builds = builder({ env: () => processEnv({ FAKE_PNPM_ELECTRON: 'none' }) })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha })
    expect(traceLines()).toEqual(['install A'])
    expect(buildLog()).toContain('is not there after pnpm install')
  })

  it('an environment that does not come fails the build; it never stays `building`', async () => {
    const sha = commit('A')
    const builds = new UpdateBuilder({ dir, repo: origin, env: () => Promise.reject(new Error('the env capture threw')), stateFile })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    builds.install(available(sha))
    await builds.settled()
    quiet.mockRestore()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'failed', sha, version: `0.9.0+${sha.slice(0, 7)}`, log: join(dir, 'build.log'), reason: 'the env capture threw' })
  })

  it('stop() at quit ends the step that runs and builds nothing after it; the state is left `building` for recover()', async () => {
    const a = commit('A')
    const b = commit('B')
    const builds = builder({ build: join(FIXTURES, 'build-hang.mjs') })
    builds.install(available(a))
    builds.install(available(b))
    await vi.waitFor(() => expect(traceLines()).toContain('build A'), { timeout: ms(10_000), interval: 50 })
    builds.stop()
    // settled() waits for the step to close: the stand-in, which never ends by itself, was ended.
    await builds.settled()
    expect(builds.building).toBe(false)
    expect(traceLines()).toEqual(['install A', 'build A'])
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'building', sha: a })
    builds.install(available(b))
    expect(builds.building).toBe(false)
    builder().recover()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'idle' })
  })

  it('stop() ends the processes a step started too: nothing the build started outlives it (electron-builder under pnpm package)', async () => {
    const sha = commit('A')
    const builds = builder({ build: join(FIXTURES, 'build-grandchild.mjs') })
    builds.install(available(sha))
    await vi.waitFor(() => expect(hangPids()).toHaveLength(1), { timeout: ms(10_000), interval: 50 })
    const [grandchild] = hangPids() as [number]
    expect(alive(grandchild)).toBe(true)
    builds.stop()
    await builds.settled()
    await vi.waitFor(() => expect(alive(grandchild)).toBe(false), { timeout: ms(5_000), interval: 50 })
  })

  it('stop() while the environment is being read: no step starts after it', async () => {
    const sha = commit('A')
    let give: (() => void) | undefined
    const builds = new UpdateBuilder({
      dir,
      repo: origin,
      build: join(FIXTURES, 'build-ok.mjs'),
      env: () => new Promise((resolve) => (give = () => resolve({ env: processEnv(), error: null, from: 'login-shell' }))),
      stateFile,
    })
    builds.install(available(sha))
    await vi.waitFor(() => expect(give).toBeDefined())
    builds.stop()
    give?.()
    await builds.settled()
    expect(existsSync(join(dir, 'repo'))).toBe(false)
    expect(buildLog()).not.toContain('$ git')
    expect(traceLines()).toEqual([])
  })

  it('writes why the login shell was not read into build.log, and asks for the environment anew before each build: a pnpm installed after a failure is found', async () => {
    const sha = commit('A')
    let withPnpm = false
    // git and node are there (they only note a call, and none may come), pnpm is not.
    const bare = join(root, 'no-pnpm')
    const calls = join(root, 'calls.log')
    mkdirSync(bare)
    putRecorder(bare, 'git', calls)
    putRecorder(bare, 'node', calls)
    const builds = builder({
      envError: '/bin/zsh -ilc failed: did not answer within 10 s',
      env: () => processEnv({ PATH: withPnpm ? `${bin}${delimiter}${process.env.PATH ?? ''}` : bare }),
    })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha, missing: ['pnpm'] })
    expect(buildLog()).toContain('The environment of the login shell was not read; the build runs with a minimal one: /bin/zsh -ilc failed: did not answer within 10 s')
    expect(existsSync(calls)).toBe(false)

    // The user installed pnpm, then "Check now" and "Update worfy": the same SHA again.
    withPnpm = true
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha })
  })

  it('a note of a full environment (Windows: from the registry, Git Bash not found) is no fallback: build.log does not say the minimal one was used', async () => {
    const sha = commit('A')
    const builds = builder({ envError: 'Git Bash not found', envFrom: 'registry' })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha })
    expect(buildLog()).not.toContain('The environment of the login shell was not read')
    expect(buildLog()).not.toContain('Git Bash not found')
  })

  it('a git step that does not end within its limit is ended, and the build is `failed` with the reason', async () => {
    const hanging = join(root, 'hanging-git')
    mkdirSync(hanging)
    putProgram(hanging, 'git', join(FIXTURES, 'hang.mjs'))
    const sha = commit('A')
    const builds = builder({ gitTimeoutMs: 300, env: () => processEnv({ PATH: `${hanging}${delimiter}${bin}${delimiter}${process.env.PATH ?? ''}` }) })
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'failed', sha })
    expect(buildLog()).toContain('git did not end within 0.3 s and was stopped')
    expect(traceLines()).toEqual([])
    // The hanging git was ended with its step, whether or not it had started by then.
    await vi.waitFor(() => expect(hangPids().filter(alive)).toEqual([]), { timeout: ms(5_000), interval: 50 })
  })

  it('a build left `building` by a worfy that quit is idle again at the next start', () => {
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: 'a'.repeat(40), version: '0.9.0+aaaaaaa' } }), stateFile())
    builder().recover()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'idle' })
    changeUpdateState((state) => ({ ...state, build: { phase: 'failed', sha: 'a'.repeat(40) } }), stateFile())
    builder().recover()
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'failed', sha: 'a'.repeat(40) })
  })
})

describe('a build after one that was cut off (worfy-polish ticket 531)', () => {
  const clone = (): string => join(dir, 'repo')
  const lock = (name: string): string => join(clone(), '.git', ...name.split('/'))
  const release = (): string => join(root, 'release')
  const phase = (): string => readUpdateState(stateFile()).build.phase

  /** An environment whose git checks slow.txt out only once release() is there: a checkout that can be caught at work. */
  function slowCheckout(): () => Record<string, string | undefined> {
    const script = join(root, 'slow.sh')
    const config = join(root, 'gitconfig-slow')
    const slashes = (path: string): string => path.replaceAll('\\', '/')
    // It ends without its own file too: after a red test the folder goes before the next look at release().
    writeFileSync(script, `while [ ! -e '${slashes(release())}' ] && [ -e '${slashes(script)}' ]; do sleep 0.1; done\ncat\n`)
    writeFileSync(config, '')
    git(root, 'config', '--file', config, 'filter.slow.smudge', `sh '${slashes(script)}'`)
    return () => processEnv({ GIT_CONFIG_GLOBAL: config })
  }
  /** A commit whose checkout runs that filter. */
  function slowCommit(marker: string): string {
    writeFileSync(join(work, '.gitattributes'), 'slow.txt filter=slow\n')
    writeFileSync(join(work, 'slow.txt'), `${marker}\n`)
    return commit(marker)
  }
  /** Builds `sha` in a worfy of its own, to the end; answers the phase. */
  async function built(sha: string, options: BuilderOptions = {}): Promise<string> {
    const builds = builder(options)
    builds.recover()
    builds.install(available(sha))
    await builds.settled()
    return phase()
  }

  afterEach(() => writeFileSync(release(), ''))

  it.each([
    ['the checkout of a clone that was there', true],
    ['the first clone', false],
  ])('worfy quits during %s: git is killed and leaves index.lock, and the next builds pass', async (_, builtBefore) => {
    const env = slowCheckout()
    if (builtBefore) expect(await built(commit('A'))).toBe('ready')
    const sha = slowCommit('B')
    const quits = builder({ env })
    quits.install(available(sha))
    await vi.waitFor(() => expect(existsSync(lock('index.lock'))).toBe(true), { timeout: ms(15_000), interval: 5 })
    quits.stop()
    await quits.settled()
    expect(existsSync(lock('index.lock'))).toBe(true)
    // What the killed step was stays in the state for the next worfy.
    expect(readUpdateState(stateFile()).buildProcess?.pid).toBeGreaterThan(0)

    writeFileSync(release(), '')
    expect(await built(sha, { env })).toBe('ready')
    expect(buildLog()).toContain(`${lock('index.lock')} was left by a git that was stopped, and is removed`)
    expect(readFileSync(join(expectedApp(), 'marker.txt'), 'utf8')).toBe('B\n')
    expect(readUpdateState(stateFile()).buildProcess).toBeUndefined()
    expect(await built(commit('C'), { env })).toBe('ready')
    expect(buildLog()).not.toContain('was left by a git')
  })

  it('a step that still runs, of a worfy that fell over: its lock stays, nothing in the clone is touched, and the build says why it failed', async () => {
    const env = slowCheckout()
    expect(await built(commit('A'))).toBe('ready')
    const app = join(expectedApp(), 'marker.txt')
    const sha = slowCommit('B')
    // Not stopped: what it started goes on, as after a crash of worfy.
    const crashed = builder({ env })
    crashed.install(available(sha))
    await vi.waitFor(() => expect(existsSync(lock('index.lock'))).toBe(true), { timeout: ms(15_000), interval: 5 })
    const left = readUpdateState(stateFile()).buildProcess
    expect(left).toBeDefined()

    expect(await built(sha, { env, earlierStepWaitMs: 0 })).toBe('failed')
    expect(readUpdateState(stateFile()).build.reason).toBe(`a build that worfy left behind is still at work (process ${left?.pid}): try again once it has ended`)
    expect(existsSync(lock('index.lock'))).toBe(true)
    expect(existsSync(app)).toBe(true)
    expect(buildLog()).not.toContain('$ git')
    // The next build has to look at it too.
    expect(readUpdateState(stateFile()).buildProcess).toEqual(left)

    // The step ends well, for nobody touched its lock, and a build that waits for it goes on.
    const next = builder({ env, earlierStepWaitMs: ms(20_000) })
    next.recover()
    next.install(available(sha))
    writeFileSync(release(), '')
    await crashed.settled()
    await next.settled()
    expect(phase()).toBe('ready')
  })

  it.each([
    ['pnpm is not on the PATH', { env: () => processEnv({ PATH: join(root, 'nothing here') }) }],
    ['the environment does not come', { env: () => { throw new Error('no login shell') } }],
    ['the disk is full', { full: true }],
  ])('a step that still runs is not forgotten by a build that fails for another reason: %s', async (_, { env: broken, full }: { env?: () => Record<string, string | undefined>; full?: boolean }) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const env = slowCheckout()
    expect(await built(commit('A'))).toBe('ready')
    const app = join(expectedApp(), 'marker.txt')
    const sha = slowCommit('B')
    const crashed = builder({ env })
    crashed.install(available(sha))
    await vi.waitFor(() => expect(existsSync(lock('index.lock'))).toBe(true), { timeout: ms(15_000), interval: 5 })
    const left = readUpdateState(stateFile()).buildProcess
    expect(left).toBeDefined()
    try {
      // The disk has no room for the log of the build, and room again for the state after it.
      if (full === true) disk.full = (file) => basename(file) === 'build.log'
      expect(await built(sha, { earlierStepWaitMs: 0, ...(broken === undefined ? {} : { env: broken }) })).toBe('failed')
      disk.full = () => false
      expect(readUpdateState(stateFile()).buildProcess).toEqual(left)
      expect(existsSync(lock('index.lock'))).toBe(true)
      expect(existsSync(app)).toBe(true)

      // So the build after it, which could work, does not work beside the step.
      expect(await built(sha, { env, earlierStepWaitMs: 0 })).toBe('failed')
      expect(readUpdateState(stateFile()).build.reason).toContain(`still at work (process ${left?.pid})`)
      expect(existsSync(lock('index.lock'))).toBe(true)
    } finally {
      disk.full = () => false
      writeFileSync(release(), '')
      await crashed.settled()
      quiet.mockRestore()
    }
  })

  it('one worfy that refused a build for such a step builds once the step has ended, and leaves no process in the state', async () => {
    expect(await built(commit('A'))).toBe('ready')
    const other = spawn(node(), ['-e', 'setInterval(() => {}, 1000)'], { detached: !WINDOWS, stdio: 'ignore' })
    const ended = new Promise((resolve) => other.once('close', resolve))
    try {
      changeUpdateState((state) => ({ ...state, buildProcess: startedNow(other.pid as number) }), stateFile())
      const sha = commit('B')
      const builds = builder({ earlierStepWaitMs: 0 })
      builds.install(available(sha))
      await builds.settled()
      expect(phase()).toBe('failed')
      other.kill('SIGKILL')
      await ended
      builds.install(available(sha))
      await builds.settled()
      expect(phase()).toBe('ready')
      expect(readUpdateState(stateFile()).buildProcess).toBeUndefined()
      // And a build that fails is again one that clears up after itself.
      expect(await built(commit('C'), { build: join(FIXTURES, 'build-fail.mjs') })).toBe('failed')
      expect(existsSync(join(clone(), 'dist'))).toBe(false)
    } finally {
      other.kill('SIGKILL')
    }
  })

  it('a lock left on a tag stops no build: the fetch takes no tags', async () => {
    expect(await built(commit('A'))).toBe('ready')
    const sha = commit('B')
    git(work, 'tag', 'v2')
    git(work, 'push', '-q', 'origin', 'v2')
    mkdirSync(dirname(lock('refs/tags/v2.lock')), { recursive: true })
    writeFileSync(lock('refs/tags/v2.lock'), '')
    expect(await built(sha)).toBe('ready')
  })

  it('git starts no file watcher in the clone, though the person\'s own config asks for one', async () => {
    const config = join(root, 'gitconfig-watch')
    const watcher = join(root, 'watcher.sh')
    const asked = join(root, 'watcher-asked')
    writeFileSync(watcher, `echo asked >>'${asked.replaceAll('\\', '/')}'\nexit 1\n`)
    writeFileSync(config, '')
    git(root, 'config', '--file', config, 'core.fsmonitor', `sh '${watcher.replaceAll('\\', '/')}'`)
    const env = (): Record<string, string | undefined> => processEnv({ GIT_CONFIG_GLOBAL: config })
    expect(await built(commit('A'), { env })).toBe('ready')
    // A clone made before this setting.
    git(clone(), 'config', '--unset', 'core.fsmonitor')
    expect(await built(commit('B'), { env })).toBe('ready')
    expect(existsSync(asked)).toBe(false)
  })

  it('a clone whose HEAD cannot be read now is not made again: git says what is wrong', async () => {
    expect(await built(commit('A'))).toBe('ready')
    unlinkSync(lock('HEAD'))
    // A folder in its place gives an error other than "no such file" on every system.
    mkdirSync(lock('HEAD'))
    writeFileSync(join(clone(), '.git', 'kept'), '')
    expect(await built(commit('B'))).toBe('failed')
    expect(existsSync(join(clone(), '.git', 'kept'))).toBe(true)
    expect(buildLog()).not.toContain('$ git clone')
  })

  it('a pid of the state that another program has by now holds no build', async () => {
    expect(await built(commit('A'))).toBe('ready')
    const other = spawn(node(), ['-e', 'setInterval(() => {}, 1000)'], { detached: !WINDOWS, stdio: 'ignore' })
    try {
      const pid = other.pid as number
      changeUpdateState((state) => ({ ...state, buildProcess: { ...startedNow(pid), at: '2026-01-01T00:00:00.000Z' } }), stateFile())
      writeFileSync(lock('index.lock'), '')
      expect(await built(commit('B'), { earlierStepWaitMs: 0 })).toBe('ready')
    } finally {
      other.kill('SIGKILL')
    }
  })

  it.each([...CLONE_LOCKS])('%s left in the clone is removed before the first git step', async (name) => {
    expect(await built(commit('A'))).toBe('ready')
    mkdirSync(dirname(lock(name)), { recursive: true })
    writeFileSync(lock(name), '')
    expect(await built(commit('B'))).toBe('ready')
    expect(existsSync(lock(name))).toBe(false)
  })

  it.runIf(!WINDOWS)('a .git that is a link leads out of the clone of worfy: no lock behind it is removed', async () => {
    expect(await built(commit('A'))).toBe('ready')
    const outside = join(root, 'outside.git')
    git(root, 'clone', '-q', '--bare', origin, outside)
    git(outside, 'config', 'core.bare', 'false')
    removeTestTree(join(clone(), '.git'))
    symlinkSync(outside, join(clone(), '.git'))
    writeFileSync(join(outside, 'index.lock'), '')
    expect(await built(commit('B'))).toBe('failed')
    expect(existsSync(join(outside, 'index.lock'))).toBe(true)
  })

  it.each([
    ['no HEAD', () => unlinkSync(lock('HEAD'))],
    ['an empty HEAD', () => writeFileSync(lock('HEAD'), '')],
    ['no remote yet', () => writeFileSync(lock('config'), '[core]\n\trepositoryformatversion = 0\n')],
    ['no objects', () => removeTestTree(lock('objects'))],
    ['no refs', () => removeTestTree(lock('refs'))],
  ])('a first clone killed at its start (%s) is made again; a repository above the clone is not touched', async (_, cut) => {
    // The data folder inside a repository of the user, as a home folder kept in git is.
    git(root, 'init', '-q')
    git(root, 'remote', 'add', 'origin', 'https://example.com/the-user.git')
    expect(await built(commit('A'))).toBe('ready')
    cut()
    expect(await built(commit('B'))).toBe('ready')
    expect(buildLog()).toContain('$ git clone')
    expect(git(root, 'remote', 'get-url', 'origin')).toBe('https://example.com/the-user.git')
  })
})

describe('a build on a full disk (worfy-polish ticket 336)', () => {
  /** The files of Update in the data folder: the state, its temporary files and the log. */
  const inDir = (file: string): boolean => dirname(file) === dir
  const isState = (file: string): boolean => inDir(file) && basename(file).startsWith('.state.json.')
  /** The state file as it lies on the disk, without what this process keeps in memory. */
  const onDisk = (): ReturnType<typeof readUpdateState> => updateStateSchema.parse(JSON.parse(readFileSync(stateFile(), 'utf8')))
  const canPressUpdate = (sha: string): boolean => installTarget({ available: available(sha), build: readUpdateState(stateFile()).build }) !== null
  /** A build script that leaves half a dist and fails, after which the disk of the test is full of it. */
  const halfDist = (): string => {
    const script = join(root, 'half-dist.mjs')
    writeFileSync(script, "import { mkdirSync, writeFileSync } from 'node:fs'\nmkdirSync('dist', { recursive: true })\nwriteFileSync('dist/half', 'half')\nprocess.exitCode = 1\n")
    return script
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    disk.full = () => false
    vi.restoreAllMocks()
  })

  it('`failed` cannot be written: the state says it all the same, with the reason, and "Update worfy" can be pressed again', async () => {
    const sha = commit('A')
    const seen: string[] = []
    const builds = builder({
      build: halfDist(),
      onChange: () => seen.push(readUpdateState(stateFile()).build.phase),
    })
    // Full from the moment `pnpm package` left its half: the log has no room for how that step ended either.
    let filled = false
    disk.full = (file) => inDir(file) && (filled ||= existsSync(join(dir, 'repo', 'dist', 'half')))
    builds.install(available(sha))
    await builds.settled()
    expect(builds.building).toBe(false)
    expect(seen.at(-1)).toBe('failed')
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'failed', sha, version: `0.9.0+${sha.slice(0, 7)}`, log: join(dir, 'build.log'), reason: expect.stringContaining('ENOSPC: no space left on device') as unknown as string })
    expect(canPressUpdate(sha)).toBe(true)
    expect(onDisk().build.phase).toBe('building')

    // The next write of any field carries it into the file.
    disk.full = () => false
    changeUpdateState((state) => ({ ...state, idle: true }), stateFile())
    expect(onDisk()).toMatchObject({ idle: true, build: { phase: 'failed', sha } })
  })

  it('a failed build removes its dist before it writes `failed`', async () => {
    const sha = commit('A')
    const dist = join(dir, 'repo', 'dist')
    let atFailed: boolean | undefined
    const builds = builder({
      build: halfDist(),
      onChange: () => {
        if (readUpdateState(stateFile()).build.phase === 'failed') atFailed = existsSync(dist)
      },
    })
    // Full until the dist is gone: written after its removal, `failed` finds room.
    disk.full = (file) => isState(file) && existsSync(join(dist, 'half'))
    builds.install(available(sha))
    await builds.settled()
    expect(atFailed).toBe(false)
    expect(onDisk().build).toEqual({ phase: 'failed', sha, version: `0.9.0+${sha.slice(0, 7)}`, log: join(dir, 'build.log') })
  })

  // The build before it ends ready with an archive in its app, in the same process: whatever worfy's own look at that app
  // held open, Windows would refuse to remove for the next build (git clean) and for this removal.
  it('a failed build removes a dist with a packed app in it: its app.asar is no other volume', async () => {
    const dist = join(dir, 'repo', 'dist')
    const script = join(root, 'packed.mjs')
    const packed = join(root, 'packed.asar')
    writeAsar(packed)
    const app = expectedApp()
    writeFileSync(
      script,
      `import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'\nconst ready = readFileSync('marker.txt', 'utf8').trim() === 'A'\nconst app = ready ? ${JSON.stringify(app)} : 'dist/half'\nmkdirSync(app, { recursive: true })\ncopyFileSync(${JSON.stringify(packed)}, app + '/app.asar')\nprocess.exitCode = ready ? 0 : 1\n`,
    )
    let packedOnce = false
    disk.full = () => {
      packedOnce ||= plainFs.existsSync(join(dist, 'half', 'app.asar'))
      return false
    }
    const builds = builder({ build: script })
    builds.install(available(commit('A')))
    await builds.settled()
    expect(onDisk().build).toMatchObject({ phase: 'ready', appPath: app })
    expect(plainFs.existsSync(join(app, 'app.asar'))).toBe(true)
    builds.install(available(commit('B')))
    await builds.settled()
    expect(packedOnce).toBe(true)
    expect(plainFs.existsSync(dist)).toBe(false)
    expect(onDisk().build.phase).toBe('failed')
  })

  it('stopped while the dist of a failed build is removed: the build stays `building`, for the next start to make idle; on Windows the removal and `failed` come first', async () => {
    const sha = commit('A')
    const builds = builder({ build: halfDist() })
    // The line the step's end adds to the log: the removal of dist begins in the same turn, the stop comes in the next.
    let ended = false
    disk.full = (file) => {
      if (!ended && basename(file) === 'build.log' && existsSync(join(dir, 'repo', 'dist', 'half'))) {
        ended = true
        setImmediate(() => builds.stop())
      }
      return false
    }
    builds.install(available(sha))
    await builds.settled()
    expect(ended).toBe(true)
    expect(existsSync(join(dir, 'repo', 'dist'))).toBe(false)
    // On Windows removeTreeAsync is the walk of removeTree, which blocks: no stop can come before its end, and the build
    // has ended, `failed`, by the time this one does.
    expect(onDisk().build.phase).toBe(WINDOWS ? 'failed' : 'building')
  })

  it('a build that ended ready is ready, though the hash of its dependencies cannot be written', async () => {
    const sha = commit('A')
    const builds = builder()
    disk.full = (file) => isState(file) && existsSync(expectedApp())
    builds.install(available(sha))
    await builds.settled()
    expect(buildLog()).toContain('Ready.')
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha, appPath: expectedApp() })
    expect(existsSync(expectedApp())).toBe(true)
  })

  it('a build that ended ready is ready, though that cannot be written', async () => {
    const sha = commit('A')
    const builds = builder()
    disk.full = (file) => isState(file) && existsSync(join(dir, 'build.log')) && buildLog().includes('Ready.')
    builds.install(available(sha))
    await builds.settled()
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha, appPath: expectedApp() })
    expect(existsSync(expectedApp())).toBe(true)
  })

  it('full before the build, with another one ready: the press is refused with the reason, and the ready one stays ready', async () => {
    const first = commit('A')
    const { builds, seen } = followedBuilder()
    builds.install(available(first))
    await builds.settled()
    const ready = readUpdateState(stateFile()).build
    expect(ready).toMatchObject({ phase: 'ready', sha: first })

    const second = commit('B')
    seen.length = 0
    disk.full = inDir
    expect(() => builds.install(available(second))).toThrow('ENOSPC: no space left on device')
    await builds.settled()
    expect(seen).toEqual([])
    expect(readUpdateState(stateFile()).build).toEqual(ready)
    expect(existsSync(expectedApp())).toBe(true)

    // There is room again: the press builds.
    disk.full = () => false
    builds.install(available(second))
    await builds.settled()
    expect(onDisk().build).toMatchObject({ phase: 'ready', sha: second })
  })

  it('full before the build, with none ready: it is seen to begin and to fail, with the reason and no log of its own', async () => {
    const { builds, seen } = followedBuilder()
    const second = commit('B')
    mkdirSync(dir, { recursive: true })
    disk.full = inDir
    builds.install(available(second))
    // What `update.install` answers; the failure comes after that answer, so it is the last the window hears.
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'building', sha: second })
    for (let i = 0; i < 50; i++) await Promise.resolve()
    expect(seen.map((build) => build.phase)).toEqual(['building'])
    await builds.settled()
    expect(seen.map((build) => build.phase)).toEqual(['building', 'failed'])
    expect(seen.at(-1)).toEqual({ phase: 'failed', sha: second, version: `0.9.0+${second.slice(0, 7)}`, reason: expect.stringContaining('ENOSPC') as unknown as string })
    expect(canPressUpdate(second)).toBe(true)

    // There is room again: the press builds.
    disk.full = () => false
    builds.install(available(second))
    await builds.settled()
    expect(onDisk().build).toMatchObject({ phase: 'ready', sha: second })
    expect(readUpdateState(stateFile()).build).toEqual(onDisk().build)
  })

  it('after a restart of worfy the build left `building` is idle, though that cannot be written either', () => {
    const sha = 'a'.repeat(40)
    changeUpdateState((state) => ({ ...state, available: available(sha), build: { phase: 'building', sha, version: '0.9.0+aaaaaaa' } }), stateFile())
    disk.full = inDir
    builder().recover()
    expect(onDisk().build.phase).toBe('building')
    expect(readUpdateState(stateFile()).build).toEqual({ phase: 'idle' })
    expect(canPressUpdate(sha)).toBe(true)
    expect(autoBuildFor(readUpdateState(stateFile()), true)).toEqual(available(sha))
  })
})

const A = 'a1'.padEnd(40, '0')
const B = 'b2'.padEnd(40, '0')
const RUNNING = 'c3'.padEnd(40, '0')

describe('which Update is built', () => {
  const state = (build: ReturnType<typeof emptyUpdateState>['build'], update: AvailableUpdate | null = available(A)) => ({ ...emptyUpdateState(), available: update, build })

  it('automatically: a new Available update that is not quiet, with "Update automatically" on', () => {
    expect(autoBuildFor(state({ phase: 'idle' }), true)).toEqual(available(A))
    expect(autoBuildFor(state({ phase: 'idle' }), false)).toBeNull()
    expect(autoBuildFor(state({ phase: 'idle' }, { ...available(A), quiet: true }), true)).toBeNull()
    expect(autoBuildFor(state({ phase: 'idle' }, null), true)).toBeNull()
    // Built, building or failed on this SHA: not again by itself.
    for (const phase of ['ready', 'building', 'failed'] as const) expect(autoBuildFor(state({ phase, sha: A }), true), phase).toBeNull()
    // The next SHA after any of them.
    for (const phase of ['ready', 'building', 'failed'] as const) expect(autoBuildFor(state({ phase, sha: B }), true), phase).toEqual(available(A))
  })

  it('when asked (`update.install`): the Available update, again after a failure, but not one already built or building', () => {
    expect(installTarget(state({ phase: 'idle' }))).toEqual(available(A))
    expect(installTarget(state({ phase: 'failed', sha: A }))).toEqual(available(A))
    expect(installTarget(state({ phase: 'idle' }, { ...available(A), quiet: true }))).toEqual({ ...available(A), quiet: true })
    expect(installTarget(state({ phase: 'ready', sha: A }))).toBeNull()
    expect(installTarget(state({ phase: 'building', sha: A }))).toBeNull()
    expect(installTarget(state({ phase: 'ready', sha: B }))).toEqual(available(A))
    expect(installTarget(state({ phase: 'idle' }, null))).toBeNull()
  })
})

/**
 * A GitHub whose `main` is at `head`, green and ahead of RUNNING with a change of the app; the head's
 * commit time is `committedAt`, unknown without it. `reads` counts the reads of the head.
 */
function github(head: () => string, committedAt: () => string | undefined = () => undefined, reads: { head: number } = { head: 0 }): UpdateGitHub {
  return {
    headOfMain: () => {
      reads.head += 1
      const at = committedAt()
      return Promise.resolve({ ok: true, value: { sha: head(), ...(at === undefined ? {} : { committedAt: at }) } })
    },
    ciOk: () => Promise.resolve({ ok: true, value: 'success' }),
    compare: () => Promise.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/index.ts'], commits: [] } }),
    packageVersion: () => Promise.resolve({ ok: true, value: '0.9.0' }),
  }
}

describe('UpdateService and "Update automatically"', () => {
  let head = A
  let auto = true
  let asked: string[] = []
  let snapshots: UpdateSnapshot[] = []
  let opened: string[] = []
  /** The commit time of the head; unknown (no wait) unless a test sets it. */
  let committedAt: string | undefined
  let reads = { head: 0 }
  /** The service's clock, moved with the fake timers. */
  let clock = Date.parse('2026-11-26T04:00:00.000Z')

  beforeEach(() => {
    head = A
    auto = true
    asked = []
    snapshots = []
    opened = []
    committedAt = undefined
    reads = { head: 0 }
    clock = Date.parse('2026-11-26T04:00:00.000Z')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function service(options: { enabled?: boolean; quietMs?: number; builder?: UpdateBuilds } = {}): UpdateService {
    return new UpdateService({
      enabled: options.enabled ?? true,
      running: () => ({ commit: RUNNING, version: `0.8.0+${RUNNING.slice(0, 7)}` }),
      client: github(() => head, () => committedAt, reads),
      now: () => new Date(clock),
      ...(options.quietMs === undefined ? {} : { quietMs: options.quietMs }),
      stateFile,
      broadcast: (snapshot) => snapshots.push(snapshot),
      builder: options.builder ?? { install: (update) => asked.push(update.sha), building: false, recover: () => undefined, stop: () => undefined, logFile: join(dir, 'build.log') },
      autoUpdate: () => auto,
      openPath: (path) => {
        opened.push(path)
        return Promise.resolve('')
      },
    })
  }

  it('with "Update automatically" on, the check that finds an Available update starts its build', async () => {
    await service().check()
    expect(asked).toEqual([A])
  })

  /** Moves the clock and the fake timers by `ms`, then lets a check they started end. */
  async function advance(ms: number): Promise<void> {
    clock += ms
    await vi.advanceTimersByTimeAsync(ms)
    for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setImmediate(resolve))
  }

  const ago = (minutes: number): string => new Date(clock - minutes * 60_000).toISOString()

  describe('waits for a quiet main (worfy-polish ticket 156)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    })

    it('a head committed 5 minutes ago is not built by the check; a check of its own 15 minutes later builds it', async () => {
      committedAt = ago(5)
      const updates = service()
      await updates.check()
      expect(asked).toEqual([])
      expect(reads.head).toBe(1)
      await advance(15 * 60_000 - 1000)
      expect(reads.head).toBe(1)
      expect(asked).toEqual([])
      await advance(1000)
      expect(reads.head).toBe(2)
      expect(asked).toEqual([A])
    })

    it('a newer commit during the wait starts the wait again; only the newest head is built, once', async () => {
      committedAt = ago(5)
      const updates = service()
      await updates.check()
      await advance(10 * 60_000)
      head = B
      committedAt = ago(1)
      await advance(5 * 60_000)
      expect(reads.head).toBe(2)
      expect(asked).toEqual([])
      // B is 6 minutes old now: 14 more.
      await advance(14 * 60_000 - 1000)
      expect(asked).toEqual([])
      await advance(1000)
      expect(asked).toEqual([B])
      await advance(60 * 60_000)
      expect(asked).toEqual([B])
    })

    it('a check during the wait ("Check now", or the hourly one) replaces its timer: one timer, one check when it ends, one build', async () => {
      committedAt = ago(5)
      const updates = service()
      await updates.check()
      // The wait for A ends 15 minutes from now; 5 minutes in, "Check now" finds B, 1 minute old.
      await advance(5 * 60_000)
      head = B
      committedAt = ago(1)
      await updates.check()
      expect(reads.head).toBe(2)
      // The timer of A would have fired here: it is gone.
      await advance(10 * 60_000)
      expect(reads.head).toBe(2)
      expect(asked).toEqual([])
      // B is 20 minutes old 19 minutes after "Check now".
      await advance(9 * 60_000)
      expect(reads.head).toBe(3)
      expect(asked).toEqual([B])
      await advance(2 * 60 * 60_000)
      expect(reads.head).toBe(3)
      expect(asked).toEqual([B])
    })

    it('a wait longer than a timer can hold does not turn into a check every millisecond', async () => {
      committedAt = ago(0)
      await service({ quietMs: 2 ** 32 }).check()
      await advance(60_000)
      expect(reads.head).toBe(1)
      expect(asked).toEqual([])
    })

    it('a head older than the wait, or one whose commit time is not known, is built by the check at once', async () => {
      committedAt = ago(25)
      await service().check()
      expect(asked).toEqual([A])
      head = B
      committedAt = undefined
      await service().check()
      expect(asked).toEqual([A, B])
    })

    it('the wait is the service\'s `quietMs`: 0 builds at once', async () => {
      committedAt = ago(1)
      await service({ quietMs: 0 }).check()
      expect(asked).toEqual([A])
    })

    it('"Update worfy" builds the waiting head at once', async () => {
      committedAt = ago(1)
      const updates = service()
      await updates.check()
      expect(asked).toEqual([])
      await updates.install()
      expect(asked).toEqual([A])
    })

    it('with "Update automatically" off nothing waits: no check of its own comes', async () => {
      auto = false
      committedAt = ago(1)
      await service().check()
      await advance(60 * 60_000 - 20_000)
      expect(reads.head).toBe(1)
      expect(asked).toEqual([])
    })

    it('the stop of the schedule ends the wait too: no check after it', async () => {
      committedAt = ago(1)
      const updates = service()
      const stop = updates.start()
      await advance(10_000)
      expect(reads.head).toBe(1)
      stop()
      await advance(2 * 60 * 60_000)
      expect(reads.head).toBe(1)
      expect(asked).toEqual([])
    })
  })

  it('off, the check starts nothing', async () => {
    auto = false
    await service().check()
    expect(asked).toEqual([])
  })

  it('a quiet Update (the commit rolled back from) is not built by itself', async () => {
    changeUpdateState((state) => ({ ...state, rolledBackFrom: A }), stateFile())
    await service().checks.now(false)
    expect(readUpdateState(stateFile()).available).toMatchObject({ sha: A, quiet: true })
    expect(asked).toEqual([])
  })

  it('a build failed on A is not started again by itself; B is, and "Check now" then `update.install` retries A', async () => {
    changeUpdateState((state) => ({ ...state, build: { phase: 'failed', sha: A } }), stateFile())
    const updates = service()
    await updates.check()
    expect(asked).toEqual([])
    expect((await updates.install()).available?.sha).toBe(A)
    expect(asked).toEqual([A])
    head = B
    await updates.check()
    expect(asked).toEqual([A, B])
  })

  it('`update.install` with the Update built already does nothing and answers the snapshot', async () => {
    const updates = service()
    auto = false
    await updates.check()
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: A, appPath: '/x' } }), stateFile())
    const snapshot = await updates.install()
    expect(asked).toEqual([])
    expect(snapshot).toMatchObject({ enabled: true, build: { phase: 'ready', sha: A } })
  })

  it('`update.install` without an Available update refuses with the reason: nothing to build (ticket 16)', async () => {
    const updates = service()
    await expect(Promise.resolve().then(() => updates.install())).rejects.toThrow('there is no new version to build')
    expect(asked).toEqual([])
  })

  it('`update.install` while the same Update builds refuses with the reason; another Update waits for that build (ticket 16)', async () => {
    auto = false
    const updates = service()
    await updates.check()
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: A, version: '0.9.0+a100000' } }), stateFile())
    await expect(Promise.resolve().then(() => updates.install())).rejects.toThrow('this update is being built already')
    expect(asked).toEqual([])
    head = B
    await updates.check()
    expect((await updates.install()).available?.sha).toBe(B)
    expect(asked).toEqual([B])
  })

  it('a check whose build cannot begin ends as any check: the build that is ready stays (worfy-polish ticket 336)', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const updates = service({
      builder: {
        install: () => {
          throw new Error('ENOSPC: no space left on device')
        },
        building: false,
        recover: () => undefined,
        stop: () => undefined,
        logFile: join(dir, 'build.log'),
      },
    })
    expect((await updates.check()).available?.sha).toBe(A)
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
    // The press gets the reason as its answer.
    await expect(Promise.resolve().then(() => updates.install())).rejects.toThrow('ENOSPC: no space left on device')
  })

  it('once a restart began no build does: one would clean the dist the helper installs from after worfy quits (worfy-polish ticket 336)', async () => {
    const sha = commit('A')
    const builds = builder()
    builds.install(available(sha))
    await builds.settled()
    const updates = service({ builder: builds })
    updates.restartBegan(() => undefined)
    builds.install(available(commit('B')))
    expect(builds.building).toBe(false)
    expect(existsSync(expectedApp())).toBe(true)
    expect(readUpdateState(stateFile()).build).toMatchObject({ phase: 'ready', sha })
  })

  it('a restart that began shows in the snapshot as `restarting`, sent to the windows before worfy quits (ticket 16)', () => {
    const updates = service()
    const order: string[] = []
    expect(updates.snapshot().restarting).toBe(false)
    updates.restartBegan(() => order.push(`quit, ${snapshots.length} sent`))
    expect(order).toEqual(['quit, 1 sent'])
    expect(snapshots.at(-1)?.restarting).toBe(true)
    expect(updates.snapshot().restarting).toBe(true)
  })

  it('Update off (a dev build): `update.install` builds nothing and the check starts nothing', async () => {
    const updates = service({ enabled: false })
    await updates.check()
    expect((await updates.install()).enabled).toBe(false)
    expect(asked).toEqual([])
    expect(existsSync(stateFile())).toBe(false)
  })

  it('`update.showLog` opens build.log with the program of the system; without one it says so', async () => {
    const updates = service()
    await expect(updates.showLog()).rejects.toThrow('no build log')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'build.log'), 'log\n')
    await updates.showLog()
    expect(opened).toEqual([join(dir, 'build.log')])
  })
})
