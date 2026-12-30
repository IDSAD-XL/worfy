// The first-run screen's checks and actions (src/main/first-run/, worfy-harness ticket 19). The tools
// are the stand-ins of test/fixtures/first-run-tools/, linked into a temporary folder that is the only
// one on the PATH of the "login shell" environment handed to the checks: a tool left out is not
// installed. HOME, the Claude home, the Harness home and the Project folder are temporary too, and
// the tools log their calls outside them, so a test can tell that the checks wrote nothing.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { arch as osArch, release as osRelease, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FirstRunActions, type Confirmation } from '../../src/main/first-run/actions'
import { askAccount, gitCheck, HARNESS_SCRIPT_HINTS, oldHarnessPresent, runChecks, runTool, type AccountQuery, type CheckDeps, type Probes, type ProjectProfile, type ToolRun } from '../../src/main/first-run/checks'
import { HarnessInstaller } from '../../src/main/harness/install'
import { claudeSignedIn } from '../../src/main/vendors/claude/account'
import { MODELS_ANSWER_FILE } from '../../src/main/harness/qmd'
import { UpdateService } from '../../src/main/ipc/update'
import { updateGitHub } from '../../src/main/update/github'
import { updateEnabled } from '../../src/main/update/stable-copy'
import { emptyUpdateState } from '../../src/main/update/state'
import { accountRows, claudeFirstAccountUse, type AccountCheckDeps } from '../../src/main/first-run/vendor-checks'
import { CODEX_MCP_OAUTH_FILE_STORE, codexMcpStoreIsFile, useCodexMcpFileStore, withCodexMcpFileStore } from '../../src/main/vendors/account-folders'
import { checkSchema, checkState, type Check, type CheckId, type CheckStatus, type FirstRunReport } from '../../src/shared/ipc/first-run'
import type { AccountSignInState } from '../../src/shared/ipc/vendors'
import type { VendorAccount } from '../../src/shared/vendors/account'
import type { HarnessStatus } from '../../src/shared/ipc/harness'
import type { UpdateSnapshot } from '../../src/shared/ipc/update'
import { NODE, NODE_DIR, nodeScript, OUT_OF_MEMORY, scriptsEnv } from '../harness-node'
import { removeTestTree } from '../remove'
import { shellStub } from '../shell-stub'
import { ms } from '../time-scale'

// The real runner of the Harness scripts, with the time limit each call asked for recorded: the
// limit of the Harness scripts row is otherwise seen only after a 15 s wait.
const runnerLimits = vi.hoisted(() => [] as (number | undefined)[])
vi.mock('../../src/main/workflow/profile', async (original) => {
  const real = await original<typeof import('../../src/main/workflow/profile')>()
  return {
    ...real,
    harnessScriptRunner: (...args: Parameters<typeof real.harnessScriptRunner>) => {
      runnerLimits.push(args[3])
      return real.harnessScriptRunner(...args)
    },
  }
})

const REPO = join(import.meta.dirname, '..', '..')
const TOOLS = join(REPO, 'test', 'fixtures', 'first-run-tools')
const WINDOWS = process.platform === 'win32'
/**
 * The Claude Code stand-in the installer runs by its path. On Windows the Node port: the installer
 * starts a `.mjs` under worfy's own Node (src/main/program.ts), and Windows cannot start the `#!/bin/sh` one.
 */
const CLAUDE = join(TOOLS, WINDOWS ? 'claude.mjs' : 'claude')
/** The Claude Code version "this build" carries, as the checks are told. */
const BUNDLED = '2.1.289'
const BUNDLED_HARNESS = '1.2.0+abc1234'
/** The dependency the fixture Harness copy declares (the Harness of this repository declares none since worfy-skills 03). */
const DEP = 'example-skills@claude-plugins-official'

/** What /usr/bin/git writes while the license of Xcode is not accepted. */
const XCODE_LICENSE = "You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' from within a Terminal window to review and agree to the Xcode and Apple SDKs license.\n"

let root: string
let bin: string
let home: string
let claudeHome: string
let harnessHome: string
let project: string
let bundle: string
let state: string
let log: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-first-run-')))
  bin = join(root, 'bin')
  home = join(root, 'home')
  claudeHome = join(home, '.claude')
  harnessHome = join(claudeHome, 'worfy-harness')
  project = join(root, 'alpha')
  bundle = join(root, 'bundle')
  state = join(root, 'state')
  log = join(root, 'calls.log')
  for (const dir of [bin, claudeHome, project, join(bundle, '.claude-plugin'), state]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(bundle, '.claude-plugin', 'plugin.json'), `{\n  "name": "worfy",\n  "version": "${BUNDLED_HARNESS}",\n  "dependencies": ["${DEP}"]\n}\n`)
  writeFileSync(join(project, 'README.md'), 'alpha\n')
})

afterEach(() => {
  removeTestTree(root)
})

/**
 * Puts the stand-in `name` into the folder `dir`. On macOS and Linux a link to the `#!/bin/sh` one.
 * On Windows a `<name>.cmd` that runs its Node port with the tests' node: the checks find a `.cmd` on
 * the PATH and start it through cmd.exe, as they do npm's claude.cmd (checks.ts, toolStart).
 */
function putTool(name: string, dir: string): void {
  if (WINDOWS) writeFileSync(join(dir, `${name}.cmd`), `@"${NODE}" "${join(TOOLS, `${name}.mjs`)}" %*\r\n`)
  else symlinkSync(join(TOOLS, name), join(dir, name))
}

/** The hint of a jq row on Windows, where jq is not needed. */
const JQ_OPTIONAL = 'Skill steps that call jq do not work without it; installing the Harness does not need it'

/** Puts these stand-ins on the PATH. */
function tools(...names: string[]): void {
  for (const name of names) putTool(name, bin)
}
const ALL_TOOLS = ['claude', 'gh', 'node', 'jq', 'git', 'npm']

function loginEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    // A login shell's environment on Windows has SystemRoot: node, cmd.exe and the Electron run as
    // node of the installer need it to start.
    ...(WINDOWS && process.env.SystemRoot !== undefined ? { SystemRoot: process.env.SystemRoot } : {}),
    PATH: bin,
    HOME: home,
    FIRST_RUN_TOOLS_LOG: log,
    FIRST_RUN_TOOLS_DIR: TOOLS,
    FIRST_RUN_TOOLS_STATE: state,
    FAKE_GH_ACCOUNT: 'alice',
    FAKE_CLAUDE_VERSION: BUNDLED,
    FAKE_NPM_BIN: bin,
    FAKE_NPM_PREFIX: join(root, 'npm-prefix'),
    ...extra,
  }
}

const installer = (env: Record<string, string>): HarnessInstaller =>
  new HarnessInstaller({ bundledDir: bundle, harnessHome, claude: CLAUDE, env: { ...env, CLAUDE_CONFIG_DIR: claudeHome }, canInstall: true, claudeHome })

function deps(env: Record<string, string>, overrides: Partial<CheckDeps> = {}): CheckDeps {
  return {
    env,
    scriptEnv: () => Promise.resolve(env),
    bundledClaudeCodeVersion: BUNDLED,
    accountInfo: () => Promise.resolve({ email: 'alice@example.com', subscriptionType: 'max', tokenSource: 'claude.ai' }),
    harness: () => installer(env).status(),
    legacyHarness: () =>
      oldHarnessPresent({ claudeHome, harnessHome, claudeJson: join(claudeHome, '.claude.json'), userHome: home, bridgeScript: null, offered: true, env }),
    homes: { harnessHome, claudeHome },
    projects: () => Promise.resolve([{ name: 'alpha', profile: null, collections: [] }]),
    // The Mac list and its `brew install` commands on any machine; the Windows rows are
    // test/unit/first-run-windows.test.ts (worfy-windows ticket 13).
    system: { platform: 'darwin', release: '24.6.0', arch: 'arm64' },
    // The tools still start as on this machine: on Windows a `.cmd` stand-in is found and run the
    // way toolStart does it there, not by its bare name as on the Mac the rows describe.
    ...(WINDOWS ? { probes: { run: (name: string, args: readonly string[], env: Record<string, string | undefined>, ms: number, cwd?: string) => runTool(name, args, env, ms, { cwd }) } } : {}),
    ...overrides,
  }
}

const statuses = (report: { checks: readonly { id: CheckId; status: CheckStatus }[] }): Record<string, CheckStatus> =>
  Object.fromEntries(report.checks.map((check) => [check.id, check.status]))
const checkOf = (report: FirstRunReport, id: CheckId) => {
  const found = report.checks.find((check) => check.id === id)
  if (found === undefined) throw new Error(`no check ${id}`)
  return found
}
const calls = (): string[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** The report of a run with every tool present and signed in: what each case below differs from. */
async function baseline(): Promise<Record<string, CheckStatus>> {
  const scratch = join(root, 'baseline-bin')
  mkdirSync(scratch)
  for (const name of ALL_TOOLS) putTool(name, scratch)
  const report = await runChecks(deps(loginEnv({ PATH: scratch, FIRST_RUN_TOOLS_LOG: join(root, 'baseline.log') })))
  return statuses(report)
}

describe('first-run checks', () => {
  /** The tools as on this machine, but `gh auth status` gives no answer in time (runTool). */
  const silentGh = (overrides: Partial<CheckDeps> = {}): Partial<CheckDeps> => ({
    ...overrides,
    probes: {
      run: (name, args, env, limit, cwd) =>
        args.at(-2) === 'auth' && args.at(-1) === 'status' ? Promise.resolve({ code: null, stdout: '', stderr: 'gh did not answer within 15 s', missing: false }) : runTool(name, args, env, limit, { cwd }),
    },
  })

  it('gh auth status gave no answer in time: GitHub accounts could not be checked, no sign-in asked for (worfy-polish 452)', async () => {
    tools(...ALL_TOOLS)
    const accounts = checkOf(await runChecks(deps(loginEnv(), silentGh())), 'gh-auth')
    expect(accounts).toMatchObject({ status: 'unknown', detail: "Couldn't check: gh did not answer within 15 s", hint: '', command: null, actions: [] })
  })

  it('lists every check of Q22 in its group', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv()))
    expect(report.checks.map((check) => [check.group, check.id])).toEqual([
      ['Claude Code', 'claude-login'],
      ['Claude Code', 'claude-version'],
      ['Command-line tools', 'git'],
      ['Command-line tools', 'git-identity'],
      ['Command-line tools', 'gh'],
      ['Command-line tools', 'node'],
      ['Command-line tools', 'jq'],
      ['GitHub', 'gh-auth'],
      ['Harness', 'harness'],
      ['Harness', 'harness-dependencies'],
      ['Harness', 'harness-scripts'],
      ['Harness', 'legacy-harness'],
      ['qmd', 'qmd'],
      ['qmd', 'qmd-models'],
      ['qmd', 'qmd-collections'],
    ])
    expect(statuses(report)).toMatchObject({ 'claude-login': 'ok', 'claude-version': 'ok', git: 'ok', 'git-identity': 'ok', gh: 'ok', node: 'ok', jq: 'ok', 'gh-auth': 'ok', 'legacy-harness': 'ok' })
    expect(checkOf(report, 'gh-auth').detail).toContain('alice')
  })

  // worfy-auth-check ticket 03: every row carries its level from src/shared/health/severity.ts.
  it('every row has its level; gh and gh-auth are critical only with a Project on GitHub', async () => {
    tools(...ALL_TOOLS)
    const levels = (report: FirstRunReport) => Object.fromEntries(report.checks.map((check) => [check.id, check.severity]))
    const without = levels(await runChecks(deps(loginEnv())))
    expect(without).toMatchObject({ 'claude-login': 'critical', git: 'critical', node: 'critical', harness: 'critical', 'harness-scripts': 'critical', gh: 'non-critical', 'gh-auth': 'non-critical', jq: 'non-critical', 'git-identity': 'non-critical', qmd: 'non-critical' })
    const onGithub = levels(await runChecks(deps(loginEnv(), { projects: () => Promise.resolve([{ name: 'alpha', profile: 'alpha', collections: ['alpha-docs'], github: true }]) })))
    expect(onGithub).toEqual({ ...without, gh: 'critical', 'gh-auth': 'critical' })
    // A list that cannot be read keeps gh critical.
    const unread = levels(await runChecks(deps(loginEnv(), { projects: () => Promise.reject(new Error('no profile')) })))
    expect([unread.gh, unread['gh-auth']]).toEqual(['critical', 'critical'])
  })

  // worfy-auth-check ticket 08: the Codex row comes from its own module, after the Machine's rows.
  it('adds the Vendor rows after the rows of the Machine; a source that rejects adds none', async () => {
    tools(...ALL_TOOLS)
    const codex: Check = { id: 'codex-login', group: 'Codex', title: 'Codex sign-in', status: 'warn', severity: 'non-critical', detail: 'not signed in to Codex', hint: '', command: null, actions: [{ id: 'codex-sign-in', label: 'Sign in to Codex…' }], opensFirstRun: false }
    const withCodex = await runChecks(deps(loginEnv(), { vendorRows: () => Promise.resolve([codex]) }))
    expect(withCodex.checks.at(-1)).toEqual(codex)
    const plain = await runChecks(deps(loginEnv()))
    expect(withCodex.checks.slice(0, -1).map((check) => check.id)).toEqual(plain.checks.map((check) => check.id))
    const broken = await runChecks(deps(loginEnv(), { vendorRows: () => Promise.reject(new Error('no Codex')) }))
    expect(broken.checks.map((check) => check.id)).toEqual(plain.checks.map((check) => check.id))
  })

  it('reads the Projects once for the qmd collections and the levels', async () => {
    tools(...ALL_TOOLS)
    let reads = 0
    await runChecks(deps(loginEnv(), { projects: () => (reads++, Promise.resolve([{ name: 'alpha', profile: null, collections: [] }])) }))
    expect(reads).toBe(1)
  })

  it('without jq: jq fails with `brew install jq`, nothing else changes', async () => {
    const before = await baseline()
    tools('claude', 'gh', 'node', 'git', 'npm')
    const report = await runChecks(deps(loginEnv()))
    const jq = checkOf(report, 'jq')
    expect(jq.status).toBe('fail')
    expect(jq.command).toBe('brew install jq')
    expect(statuses(report)).toEqual({ ...before, jq: 'fail' })
  })

  it('with node 20: node fails with `brew install node`, nothing else changes', async () => {
    const before = await baseline()
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_NODE_VERSION: '20.11.1' })))
    const node = checkOf(report, 'node')
    expect(node.status).toBe('fail')
    expect(node.detail).toContain('20.11.1')
    expect(node.command).toBe('brew install node')
    expect(statuses(report)).toEqual({ ...before, node: 'fail' })
  })

  // worfy-polish 452: a red "Reinstall it" of a git that is only slow, and First run open at the start for it.
  it.each(['git', 'gh', 'jq', 'node'] as const)('%s gave no answer in time: it could not be checked, nothing to reinstall, nothing else changes', async (silent) => {
    const before = await baseline()
    tools(...ALL_TOOLS)
    const report = await runChecks(
      deps(loginEnv(), {
        probes: {
          run: (name, args, env, limit, cwd) =>
            // A program that never answers in place of the tool, for its version only.
            name === silent && args[0] === '--version' ? runTool(NODE, ['-e', 'setInterval(() => {}, 1000)'], env, 1000) : runTool(name, args, env, limit, { cwd }),
        },
      }),
    )
    const row = checkOf(report, silent)
    expect(row).toMatchObject({ status: 'unknown', hint: '', command: null, actions: [] })
    expect(row.detail).toMatch(/^Couldn't check: .* did not answer within 1 s$/)
    expect(statuses(report)).toEqual({ ...before, [silent]: 'unknown' })
  })

  it('a git and a node that answer with an error still fail, with the command that installs them', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(
      deps(loginEnv(), {
        probes: {
          run: (name, args, env, limit, cwd) =>
            (name === 'git' || name === 'node') && args[0] === '--version'
              ? // No exit code either: a tool a signal ended is not one that gave no answer in time.
                Promise.resolve({ code: null, stdout: '', stderr: 'the library is broken', missing: false })
              : runTool(name, args, env, limit, { cwd }),
        },
      }),
    )
    expect(checkOf(report, 'git')).toMatchObject({ status: 'fail', detail: 'git --version failed: the library is broken', hint: 'Reinstall it', command: 'brew install git' })
    expect(checkOf(report, 'node')).toMatchObject({ status: 'fail', detail: 'node --version failed: the library is broken', hint: 'Reinstall it', command: 'brew install node' })
  })

  // worfy-polish ticket 525: /usr/bin/git of a Mac without the Command Line Tools is a stand-in; a reinstalled git does not help.
  it.each([
    'xcode-select: note: No developer tools were found, requesting install.\nSee `man xcode-select` for more details.',
    'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun',
  ])('the git of macOS without the Command Line Tools: they are what to install (%s)', async (stderr) => {
    tools(...ALL_TOOLS)
    const run: typeof runTool = (name, args, env, limit, options) =>
      name === 'git' && args[0] === '--version' ? Promise.resolve({ code: 1, stdout: '', stderr, missing: false }) : runTool(name, args, env, limit, options)
    const report = await runChecks(deps(loginEnv(), { probes: { run: (name, args, env, limit, cwd) => run(name, args, env, limit, { cwd }) } }))
    expect(checkOf(report, 'git')).toMatchObject({ status: 'fail', detail: 'git needs the Command Line Tools of macOS', command: 'xcode-select --install' })
  })

  /** /usr/bin/git of a Mac whose Xcode updated itself: every call answers this with exit code 69 (worfy-polish 593). */
  const REFUSED: ToolRun = { code: 69, stdout: '', stderr: XCODE_LICENSE, missing: false }

  it('git stopped by the license of Xcode: the cause and the command, what it accepts, and no "Reinstall it" (worfy-polish 593)', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv(), { probes: { run: (name, args, env, limit, cwd) => (name === 'git' ? Promise.resolve(REFUSED) : runTool(name, args, env, limit, { cwd })) } }))
    const git = checkOf(report, 'git')
    expect(git).toMatchObject({ status: 'fail', severity: 'critical', detail: 'git is stopped by the Xcode license', command: 'sudo xcodebuild -license accept' })
    expect(git.hint).toContain("accepts Apple's license")
    expect(checkOf(report, 'git-identity')).toMatchObject({ status: 'warn', detail: 'git is stopped by the Xcode license', command: null })
  })

  it('the license stops only the git worfy itself finds, not the one of the login shell: the row says it too (worfy-polish 593)', async () => {
    tools(...ALL_TOOLS)
    // worfy opened from Finder has the PATH of the system; a Homebrew git is on the PATH of the login shell alone.
    const ownEnv = { PATH: '/usr/bin:/bin' }
    const run: Probes['run'] = (name, args, env, limit, cwd) => (name === 'git' && env === ownEnv ? Promise.resolve(REFUSED) : runTool(name, args, env, limit, { cwd }))
    const login = loginEnv()
    expect(checkOf(await runChecks(deps(login, { ownEnv, probes: { run } })), 'git')).toMatchObject({ status: 'fail', command: 'sudo xcodebuild -license accept' })
    expect(await gitCheck(deps(login, { ownEnv, probes: { run } }), 'git')).toMatchObject({ id: 'git', status: 'fail', severity: 'critical', command: 'sudo xcodebuild -license accept' })
    expect(await gitCheck(deps(login, { ownEnv: login, probes: { run } }), 'git')).toMatchObject({ status: 'ok' })
    expect(await gitCheck(deps(login), 'git-identity')).toMatchObject({ id: 'git-identity', status: 'ok' })
  })

  it('git identity is read without the variables that name a repository (worfy-polish 593)', async () => {
    tools(...ALL_TOOLS)
    const seen: (string | undefined)[] = []
    const run: Probes['run'] = (name, args, env, limit, cwd) => {
      if (name === 'git' && args[0] === 'config') seen.push(env.GIT_DIR)
      return runTool(name, args, env, limit, { cwd })
    }
    await gitCheck(deps(loginEnv({ GIT_DIR: join(root, 'other', '.git') }), { probes: { run } }), 'git-identity')
    expect(seen).toEqual([undefined, undefined])
  })

  it('with node 22 or newer: node is ok', async () => {
    tools(...ALL_TOOLS)
    for (const version of ['22.0.0', '24.3.1']) {
      const report = await runChecks(deps(loginEnv({ FAKE_NODE_VERSION: version })))
      expect(checkOf(report, 'node').status).toBe('ok')
    }
  })

  it('with `claude --version` older than the bundled one: a warning with `claude update`, nothing else changes', async () => {
    const before = await baseline()
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_CLAUDE_VERSION: '2.1.100' })))
    const version = checkOf(report, 'claude-version')
    expect(version.status).toBe('warn')
    expect(version.command).toBe('claude update')
    expect(version.detail).toContain('2.1.100')
    expect(version.detail).toContain(BUNDLED)
    expect(statuses(report)).toEqual({ ...before, 'claude-version': 'warn' })
  })

  it('with the same or a newer `claude --version`: ok', async () => {
    tools(...ALL_TOOLS)
    for (const version of [BUNDLED, '2.1.290', '2.2.0', '3.0.0']) {
      const report = await runChecks(deps(loginEnv({ FAKE_CLAUDE_VERSION: version })))
      expect(checkOf(report, 'claude-version'), version).toMatchObject({ status: 'ok', command: null })
    }
  })

  it('without `claude` on the PATH: a warning, nothing else changes', async () => {
    const before = await baseline()
    tools('gh', 'node', 'jq', 'git', 'npm')
    const report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'claude-version').status).toBe('warn')
    expect(statuses(report)).toEqual({ ...before, 'claude-version': 'warn' })
  })

  it('with gh signed in nowhere: GitHub accounts fails with the `gh auth login` action, nothing else changes', async () => {
    const before = await baseline()
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_GH_ACCOUNT: '' })))
    const accounts = checkOf(report, 'gh-auth')
    expect(accounts.status).toBe('fail')
    expect(accounts.command).toBe('gh auth login')
    expect(accounts.actions.map((action) => action.id)).toEqual(['gh-login'])
    expect(statuses(report)).toEqual({ ...before, 'gh-auth': 'fail' })
  })

  it('git identity: both values set — ok with the name and the address', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_GIT_USER_NAME: 'Alice Doe', FAKE_GIT_USER_EMAIL: 'alice@example.com' })))
    expect(checkOf(report, 'git-identity')).toMatchObject({ status: 'ok', detail: 'Alice Doe <alice@example.com>', command: null })
  })

  it('git identity: user.email not set (git config --get exits 1) — a warning with both git config --global commands, nothing else changes', async () => {
    const before = await baseline()
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_GIT_USER_EMAIL: '' })))
    const identity = checkOf(report, 'git-identity')
    expect(identity.status).toBe('warn')
    expect(identity.detail).toBe('user.email not set')
    expect(identity.command).toContain('git config --global user.name ')
    expect(identity.command).toContain('git config --global user.email ')
    expect(statuses(report)).toEqual({ ...before, 'git-identity': 'warn' })
    // Neither value set: the row names both.
    const neither = await runChecks(deps(loginEnv({ FAKE_GIT_USER_NAME: '', FAKE_GIT_USER_EMAIL: '' })))
    expect(checkOf(neither, 'git-identity')).toMatchObject({ status: 'warn', detail: 'user.name and user.email not set' })
  })

  it('git identity is asked outside any repository: git config runs in the temporary folder, not in worfy\'s folder', async () => {
    tools(...ALL_TOOLS)
    const cwdLog = join(root, 'git-cwd.log')
    await runChecks(deps(loginEnv({ FAKE_GIT_CWD_LOG: cwdLog })))
    const folders = readFileSync(cwdLog, 'utf8').trim().split('\n')
    expect(folders).toEqual([realpathSync(tmpdir()), realpathSync(tmpdir())])
    expect(calls().filter((line) => line.startsWith('git config'))).toEqual(expect.arrayContaining(['git config --get user.name', 'git config --get user.email']))
  })

  it('git identity: git config fails with another exit code (a broken config file) — a warning with git\'s own words', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv({ FAKE_GIT_CONFIG_FAIL: 'fatal: bad config line 1 in file /home/.gitconfig' })))
    expect(checkOf(report, 'git-identity')).toMatchObject({
      status: 'warn',
      detail: 'git config failed: fatal: bad config line 1 in file /home/.gitconfig',
      hint: 'Check your git config, then set the commit author',
    })
    expect(checkOf(report, 'git-identity').command).toContain('git config --global user.email ')
  })

  it('git identity with the temporary folder gone: git is still asked, not reported missing', async () => {
    tools(...ALL_TOOLS)
    const gone = join(root, 'no-such-tmp')
    // os.tmpdir() reads TMPDIR on macOS and Linux, TEMP and TMP on Windows.
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, gone)
    try {
      const report = await runChecks(deps(loginEnv()))
      expect(checkOf(report, 'git-identity')).toMatchObject({ status: 'ok', detail: 'Alice <alice@example.com>' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('without git: git identity warns that git is not installed', async () => {
    tools('claude', 'gh', 'node', 'jq', 'npm')
    const report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'git-identity')).toMatchObject({ status: 'warn', detail: 'git is not installed' })
  })

  it('without git or gh: each fails with its own `brew install`', async () => {
    tools('claude', 'node', 'jq', 'npm')
    const report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'git')).toMatchObject({ status: 'fail', command: 'brew install git' })
    expect(checkOf(report, 'gh')).toMatchObject({ status: 'fail', command: 'brew install gh' })
  })

  it('without a Claude login: sign-in fails and says to run claude, then /login', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv(), { accountInfo: () => Promise.resolve({ apiProvider: 'firstParty', tokenSource: 'none' }) }))
    const login = checkOf(report, 'claude-login')
    expect(login.status).toBe('fail')
    expect(login.hint).toContain('/login')
    expect(login.command).toBe('claude')
  })

  // worfy-polish ticket 525: a new machine has neither, and the row beside this one said that `claude` is not there.
  it.each([
    { claude: false, project: false, hint: 'First install Claude Code (claude.com/claude-code), then run claude in a terminal and /login: you sign in yourself', command: null },
    { claude: false, project: true, hint: 'First install Claude Code (claude.com/claude-code), then run claude in a Terminal Node and /login: you sign in yourself', command: null },
    { claude: true, project: false, hint: 'Run claude in a terminal, then /login: you sign in yourself', command: 'claude' },
    { claude: true, project: true, hint: 'Run claude in a Terminal Node, then /login: you sign in yourself', command: 'claude' },
  ])('without a Claude login, `claude` in the terminal: $claude, a Project: $project', async ({ claude, project, hint, command }) => {
    tools(...ALL_TOOLS.filter((name) => claude || name !== 'claude'))
    const projects = project ? [{ name: 'alpha', profile: null, collections: [] }] : []
    const report = await runChecks(deps(loginEnv(), { accountInfo: () => Promise.resolve({ tokenSource: 'none' }), projects: () => Promise.resolve(projects) }))
    expect(checkOf(report, 'claude-login')).toMatchObject({ status: 'fail', hint, command })
  })

  it.each([
    { account: { subscriptionType: 'max' }, signedIn: true },
    { account: { email: 'alice@example.com', subscriptionType: 'pro', tokenSource: 'none' }, signedIn: true },
    { account: { tokenSource: 'claude.ai' }, signedIn: true },
    { account: { apiProvider: 'firstParty', tokenSource: 'none' }, signedIn: false },
    { account: {}, signedIn: false },
  ])('the Claude driver\'s sign-in rule: $account is signed in: $signedIn, and the sign-in row says so', async ({ account, signedIn }) => {
    expect(claudeSignedIn(account)).toBe(signedIn)
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv(), { accountInfo: () => Promise.resolve(account) }))
    expect(checkOf(report, 'claude-login').status).toBe(signedIn ? 'ok' : 'fail')
  })

  it('when Claude Code does not answer: sign-in fails with the error', async () => {
    tools(...ALL_TOOLS)
    const report = await runChecks(deps(loginEnv(), { accountInfo: () => Promise.reject(new Error('Claude Code exited with code 1')) }))
    expect(checkOf(report, 'claude-login')).toMatchObject({ status: 'fail' })
    expect(checkOf(report, 'claude-login').hint).toContain('Claude Code exited with code 1')
  })

  it('the Harness: not installed fails with Install, an older version fails with Update (worfy-update ticket 08), this build is ok', async () => {
    tools(...ALL_TOOLS)
    const env = loginEnv()
    let report = await runChecks(deps(env))
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'fail', actions: [{ id: 'harness-install', label: 'Install' }] })

    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), '{ "name": "worfy", "version": "1.0.0+0000000" }\n')
    writeFileSync(join(state, 'marketplace'), `${join(harnessHome, 'plugin')}\n`)
    writeFileSync(join(state, 'plugin-version'), '1.0.0+0000000\n')
    report = await runChecks(deps(env))
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'fail', actions: [{ id: 'harness-install', label: 'Update' }], opensFirstRun: false })
    expect(checkOf(report, 'harness').detail).toContain(BUNDLED_HARNESS)

    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    writeFileSync(join(state, 'plugin-version'), `${BUNDLED_HARNESS}\n`)
    writeFileSync(join(state, 'plugins'), `${DEP}\n`)
    report = await runChecks(deps(env))
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'ok', actions: [] })
  })

  // worfy-harness ticket 67: an older build never replaces a newer Harness, and the same semver from another commit has no order.
  it('the Harness of the same version from another commit warns with Replace and no arrow; a newer one fails with the refusal', async () => {
    tools(...ALL_TOOLS)
    const env = loginEnv()
    const installedAs = (version: string): void => {
      mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
      writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${version}" }\n`)
      writeFileSync(join(state, 'marketplace'), `${join(harnessHome, 'plugin')}\n`)
      writeFileSync(join(state, 'plugin-version'), `${version}\n`)
    }
    installedAs('1.2.0+def5678')
    let row = checkOf(await runChecks(deps(env)), 'harness')
    expect(row).toMatchObject({ status: 'warn', detail: `1.2.0+def5678, this build ${BUNDLED_HARNESS}`, actions: [{ id: 'harness-install', label: 'Replace' }] })
    expect(row.hint).toContain('Both are version 1.2.0 and come from different commits, so worfy cannot tell which is newer')
    expect(row.detail).not.toContain('→')

    installedAs('1.3.0+def5678')
    row = checkOf(await runChecks(deps(env)), 'harness')
    expect(row).toMatchObject({ status: 'fail', detail: 'error at copy', actions: [{ id: 'harness-install', label: 'Retry' }] })
    expect(row.hint).toContain(`the installed Harness 1.3.0+def5678 is newer than this build's ${BUNDLED_HARNESS}`)
    expect(row.hint).toContain(`remove ${join(harnessHome, 'plugin')}, then Install`)
  })

  it('the plugin dependencies: not checked without the Harness plugin, failed with Install… when worfy is installed without one, ok with its version when it is there', async () => {
    tools(...ALL_TOOLS)
    const env = loginEnv()
    let report = await runChecks(deps(env))
    // No plugin folder: `claude plugin list` did not run, so nothing is known — a warning without a button.
    expect(checkOf(report, 'harness-dependencies')).toMatchObject({ title: 'Plugin dependencies', status: 'warn', detail: 'checked when the Harness plugin is installed', command: null, actions: [] })
    expect(calls().filter((line) => line.startsWith('claude plugin'))).toEqual([])

    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    writeFileSync(join(state, 'marketplace'), `${join(harnessHome, 'plugin')}\n`)
    writeFileSync(join(state, 'plugin-version'), `${BUNDLED_HARNESS}\n`)
    report = await runChecks(deps(env))
    const missing = checkOf(report, 'harness-dependencies')
    expect(missing).toMatchObject({ status: 'fail', detail: 'not installed', command: null, actions: [{ id: 'harness-install', label: 'Install…' }] })
    expect(missing.hint).toContain(DEP)
    expect(missing.hint).toContain('anthropics/claude-plugins-official')
    // The plugin's own row says the same thing as an error of the install, with Retry.
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'fail', detail: 'error at dependency install', actions: [{ id: 'harness-install', label: 'Retry' }] })
    // Both rows come from one `claude plugin list`.
    expect(calls().filter((line) => line.startsWith('claude plugin'))).toEqual(['claude plugin list --json'])

    writeFileSync(join(state, 'plugins'), `${DEP}\n`)
    report = await runChecks(deps(env))
    expect(checkOf(report, 'harness-dependencies')).toMatchObject({ status: 'ok', detail: `${DEP} 1.0.0`, hint: '', actions: [] })
    expect(checkOf(report, 'harness').status).toBe('ok')
    expect(report.checks.filter((check) => check.group === 'Harness').map((check) => check.id)).toEqual(['harness', 'harness-dependencies', 'harness-scripts', 'legacy-harness'])
  })

  // worfy-harness ticket 37: the row runs `profile --help` the way the Epics read runs the Harness
  // scripts — its runner and the scripts' environment (`scriptEnv`), not the screen's (`env`).
  describe('the Harness scripts row', () => {
    /** The Harness of this repository as the installed plugin: its real `profile`. */
    const installPlugin = (): void => {
      mkdirSync(harnessHome, { recursive: true })
      symlinkSync(join(REPO, 'harness'), join(harnessHome, 'plugin'))
    }
    /**
     * A folder whose only entry is the real node, found on this process's PATH (NODE): `node`, or on
     * Windows `node.exe`, the only name worfy takes for the node of a Harness script there (nodeOnPath).
     */
    const realNode = (): string => {
      const dir = join(root, 'node-bin')
      if (!existsSync(dir)) {
        mkdirSync(dir)
        symlinkSync(NODE, join(dir, WINDOWS ? 'node.exe' : 'node'))
      }
      return dir
    }

    it('without a Harness: not red, checked once it is installed, nothing run', async () => {
      tools(...ALL_TOOLS)
      let asked = 0
      const report = await runChecks(deps(loginEnv(), { scriptEnv: () => ((asked += 1), Promise.resolve(loginEnv())) }))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ group: 'Harness', title: 'Harness scripts', status: 'warn', detail: 'checked when the Harness plugin is installed', command: null, actions: [] })
      expect(asked).toBe(0)
    })

    it("the screen's PATH has no node, the scripts' environment has: ok", async () => {
      tools('claude', 'gh', 'jq', 'git', 'npm')
      installPlugin()
      const scripts = scriptsEnv([realNode(), '/usr/bin', '/bin'], { HOME: home })
      const report = await runChecks(deps(loginEnv(), { scriptEnv: () => Promise.resolve(scripts) }))
      expect(checkOf(report, 'node').status).toBe('fail')
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'ok', detail: 'profile --help answered', hint: '', actions: [] })
    })

    it("the scripts' environment has no node: failed with that reason and what it means", async () => {
      tools(...ALL_TOOLS)
      installPlugin()
      const empty = join(root, 'empty-bin')
      mkdirSync(empty)
      const report = await runChecks(deps(loginEnv(), { scriptEnv: () => Promise.resolve({ PATH: empty, HOME: home }) }))
      const scripts = checkOf(report, 'harness-scripts')
      expect(scripts.status).toBe('fail')
      // worfy runs the script as `node <script>` and looks for node first (worfy-windows ticket 05).
      expect(scripts.detail).toBe('profile --help: node not found in PATH')
      expect(scripts.hint).toBe(HARNESS_SCRIPT_HINTS.node)
      expect(scripts.hint).toBe('worfy cannot run the Harness scripts, so it reads no Epics: they need node on the PATH of your login shell')
      expect(scripts.actions).toEqual([])
    })

    /**
     * The screen's environment, whose node stand-in passes every call but --version to the real node:
     * worfy runs the Harness scripts as `node <script>`, with the node on that PATH. On Windows worfy
     * takes only a node.exe for that, never the node.cmd stand-in, so the real node's folder follows
     * the stand-ins there: the screen's node row still finds the stand-in first.
     */
    // On Windows worfy starts a Harness script only with a node.exe, never the node.cmd stand-in, so
    // the stand-in needs no real node to hand calls to: the real node.exe comes after it on the PATH.
    const withNode = (): Record<string, string> => loginEnv(WINDOWS ? { PATH: `${bin};${realNode()}` } : { FAKE_NODE_REAL: NODE })

    /** The old Harness in <claude home>/bin: its epic-status and, when given, a `profile` with this text. */
    const oldHarness = (profile?: string, mode = 0o755): string => {
      const dir = join(claudeHome, 'bin')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'epic-status'), '#!/bin/sh\nexit 0\n')
      chmodSync(join(dir, 'epic-status'), 0o755)
      if (profile !== undefined) {
        writeFileSync(join(dir, 'profile'), profile)
        chmodSync(join(dir, 'profile'), mode)
      }
      return dir
    }

    it('an old Harness without a profile script: a warning naming its folder, nothing run', async () => {
      tools(...ALL_TOOLS)
      const dir = oldHarness()
      let asked = 0
      const report = await runChecks(deps(loginEnv(), { scriptEnv: () => ((asked += 1), Promise.resolve(loginEnv())) }))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'warn', detail: `no profile script in ${dir}`, hint: 'worfy runs the Harness scripts to read the Epics of a Project' })
      expect(asked).toBe(0)
    })

    it('a timeout: failed with its limit, and the hint says the machine is slow, not that node is missing', async () => {
      tools(...ALL_TOOLS)
      oldHarness(nodeScript('setTimeout(() => undefined, 5000)'))
      const report = await runChecks(deps(withNode(), { harnessScriptTimeoutMs: 300 }))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help did not answer within 0.3 s', hint: HARNESS_SCRIPT_HINTS.timeout })
    })

    it('node that cannot be run (exit code 126): the hint is about node on the PATH, as for 127', async () => {
      tools(...ALL_TOOLS)
      oldHarness(nodeScript("process.stderr.write('env: node: Permission denied\\n')\nprocess.exitCode = 126"))
      const report = await runChecks(deps(withNode()))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help: exit code 126: env: node: Permission denied', hint: HARNESS_SCRIPT_HINTS.node })
    })

    it('the time limit is 15 s, the Epics read\'s, unless the checks are given another', async () => {
      tools(...ALL_TOOLS)
      oldHarness(nodeScript('process.exitCode = 0'))
      runnerLimits.length = 0
      expect(checkOf(await runChecks(deps(withNode())), 'harness-scripts').status).toBe('ok')
      // A limit a cold start of node keeps within: on a fresh Windows runner the first node.exe
      // through a new link can take longer than the 0.3 s this case once gave.
      expect(checkOf(await runChecks(deps(withNode(), { harnessScriptTimeoutMs: 10_000 })), 'harness-scripts').status).toBe('ok')
      expect(runnerLimits).toEqual([15_000, 10_000])
    })

    // A crash by a signal was read as a timeout before review round 2 of PR #311.
    // Not on Windows, lifted by none: it has no signals to end a process by (process.kill with
    // SIGSEGV throws ENOSYS there), and a crash ends it with an exit code instead.
    it.skipIf(WINDOWS)('a script ended by a signal the runner did not send: the signal and the signal hint, not the time limit', async () => {
      tools(...ALL_TOOLS)
      // writeSync: a write to the stderr pipe is asynchronous on macOS, and the kill would come first.
      oldHarness(nodeScript("fs.writeSync(2, 'Segmentation fault\\n')\nprocess.kill(process.pid, 'SIGSEGV')"))
      const report = await runChecks(deps(withNode()))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help was ended by the signal SIGSEGV: Segmentation fault', hint: HARNESS_SCRIPT_HINTS.signal })
    })

    // Review round 3 of PR #311: node's crash report reached the row with the stack's addresses,
    // and the hint sent the user to install the plugin again for a script the system ended.
    it.skipIf(WINDOWS)('a real process.abort(), and one after an out-of-memory report: the signal and the FATAL ERROR line, no frame; the hint is not to install the plugin again', async () => {
      tools(...ALL_TOOLS)
      // A real abort, as the ticket asks: on macOS ReportCrash writes a report to the real ~/Library/Logs/DiagnosticReports, whatever HOME is.
      oldHarness(nodeScript('process.abort()'))
      expect(checkOf(await runChecks(deps(withNode())), 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help was ended by the signal SIGABRT', hint: HARNESS_SCRIPT_HINTS.signal })
      oldHarness(nodeScript(`fs.writeSync(2, ${JSON.stringify(OUT_OF_MEMORY)})\nprocess.abort()`))
      const row = checkOf(await runChecks(deps(withNode())), 'harness-scripts')
      expect(row).toMatchObject({ status: 'fail', detail: 'profile --help was ended by the signal SIGABRT: FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', hint: HARNESS_SCRIPT_HINTS.signal })
      expect(row.hint).not.toMatch(/install the Harness plugin again/)
    })

    // Review of PR #624: where an abort comes as exit code 134 and no signal (Windows), the hint is the signal's too.
    it('exit code 134 and no signal, after an out-of-memory report: the FATAL ERROR line and the signal hint', async () => {
      tools(...ALL_TOOLS)
      oldHarness(nodeScript(`fs.writeSync(2, ${JSON.stringify(OUT_OF_MEMORY)})\nprocess.exitCode = 134`))
      expect(checkOf(await runChecks(deps(withNode())), 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help: exit code 134: FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', hint: HARNESS_SCRIPT_HINTS.signal })
    })

    it("a crash of the script: its Error line, not node's version line; the hint is not about node", async () => {
      tools(...ALL_TOOLS)
      const crash = "/h/bin/profile.js:12\n    throw new TypeError('boom')\n    ^\n\nTypeError: boom\n    at main (/h/bin/profile.js:12:11) {\n  code: 'ERR_BOOM'\n}\n\nNode.js v24.19.0\n"
      oldHarness(nodeScript(`process.stderr.write(${JSON.stringify(crash)})\nprocess.exitCode = 1`))
      const report = await runChecks(deps(withNode()))
      expect(checkOf(report, 'harness-scripts')).toMatchObject({ status: 'fail', detail: 'profile --help: exit code 1: TypeError: boom', hint: HARNESS_SCRIPT_HINTS.crash })
    })

    // worfy-windows ticket 05: a Node script runs as `node <script>`, so its execute bit does not stop it any more.
    it('a Node script without the execute bit: answered', async () => {
      tools(...ALL_TOOLS)
      oldHarness(nodeScript('process.exitCode = 0'), 0o644)
      const scripts = checkOf(await runChecks(deps(withNode())), 'harness-scripts')
      expect(scripts).toMatchObject({ status: 'ok', detail: 'profile --help answered' })
    })

    // A `#!` line that names no node is an older Harness's script: on macOS and Linux started by
    // itself, as before; on Windows, which starts no such script, refused as not a Node script.
    it('a script that is there but cannot be started (its interpreter line names no file): failed, not "no profile script"', async () => {
      tools(...ALL_TOOLS)
      oldHarness('#!/nonexistent/interpreter\n')
      const scripts = checkOf(await runChecks(deps(withNode())), 'harness-scripts')
      expect(scripts).toMatchObject({ status: 'fail', hint: HARNESS_SCRIPT_HINTS.start })
      expect(scripts.detail).toMatch(/^profile could not be started: /)
      if (WINDOWS) expect(scripts.detail).toMatch(/is not a Node script/)
    })
  })

  it('the plugin dependencies in a run that may not install: failed without a button', async () => {
    tools(...ALL_TOOLS)
    const env = loginEnv()
    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    writeFileSync(join(state, 'plugin-version'), `${BUNDLED_HARNESS}\n`)
    const devRun = new HarnessInstaller({ bundledDir: bundle, harnessHome, claude: CLAUDE, env: { ...env, CLAUDE_CONFIG_DIR: claudeHome }, canInstall: false, claudeHome })
    const report = await runChecks(deps(env, { harness: () => devRun.status() }))
    expect(checkOf(report, 'harness-dependencies')).toMatchObject({ status: 'fail', actions: [] })
    expect(checkOf(report, 'harness-dependencies').hint).toContain('dev run')
  })

  it('the plugin dependencies when `claude plugin list` fails: not checked, and the error stays on the Harness plugin row', async () => {
    tools(...ALL_TOOLS)
    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    const report = await runChecks(deps(loginEnv({ FAKE_CLAUDE_FAIL: 'plugin list' })))
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'fail', detail: 'error at plugin list' })
    expect(checkOf(report, 'harness-dependencies')).toMatchObject({ status: 'warn', detail: 'not checked', actions: [] })
  })

  it('the old Harness in ~/.claude: a warning with the move form', async () => {
    tools(...ALL_TOOLS)
    mkdirSync(join(claudeHome, 'bin'), { recursive: true })
    writeFileSync(join(claudeHome, 'bin', 'epic-status'), '#!/bin/sh\n')
    const report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'legacy-harness')).toMatchObject({ status: 'warn', actions: [{ id: 'migration-form' }] })
  })

  it('qmd: missing warns with Install; the models wait for an answer with Download and Skip, and name the size', async () => {
    tools(...ALL_TOOLS)
    let report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', actions: [{ id: 'qmd-install' }] })
    expect(checkOf(report, 'qmd-models')).toMatchObject({ status: 'warn', actions: [{ id: 'qmd-models-skip' }] })
    expect(checkOf(report, 'qmd-models').detail).toContain('2.4 GiB')

    tools('qmd')
    report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'ok' })
    expect(checkOf(report, 'qmd-models').actions.map((action) => action.id)).toEqual(['qmd-models-download', 'qmd-models-skip'])

    mkdirSync(harnessHome, { recursive: true })
    writeFileSync(join(harnessHome, MODELS_ANSWER_FILE), 'skipped\n')
    report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'qmd-models')).toMatchObject({ status: 'ok', detail: 'skipped' })
  })

  it('qmd on a node older than 22.14: without qmd the row names the command that installs node, and an installed qmd warns too', async () => {
    tools(...ALL_TOOLS)
    const old = loginEnv({ FAKE_NODE_VERSION: '22.13.1' })
    let report = await runChecks(deps(old))
    expect(checkOf(report, 'node').status).toBe('ok')
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', detail: 'not installed', command: 'brew install node', actions: [] })
    expect(checkOf(report, 'qmd').hint).toContain('qmd needs node 22.14 or newer')
    // The machine the checks describe names the command.
    report = await runChecks(deps(old, { system: { platform: 'win32', release: '10.0.26300', arch: 'x64' } }))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', detail: 'not installed', command: 'winget install OpenJS.NodeJS.LTS' })

    tools('qmd')
    report = await runChecks(deps(old))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', command: 'brew install node' })
    expect(checkOf(report, 'qmd').hint).toContain('node is 22.13.1')
    expect(checkOf(report, 'qmd').hint).toContain('searches with grep')
  })

  it('a node of nvm at or above the limit with qmd beside it: the row does not say grep, and one below the limit changes nothing', async () => {
    const nvmNode = (version: string): void => {
      const bin = join(home, '.nvm', 'versions', 'node', version, 'bin')
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(bin, process.platform === 'win32' ? 'node.exe' : 'node'), '')
      writeFileSync(join(bin, 'qmd'), '')
    }
    tools(...ALL_TOOLS)
    const old = loginEnv({ FAKE_NODE_VERSION: '22.13.1' })
    nvmNode('v22.13.0')
    let report = await runChecks(deps(old))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', detail: 'not installed' })
    expect(checkOf(report, 'qmd').hint).toContain('searches with grep')

    nvmNode('v24.1.0')
    report = await runChecks(deps(old))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', detail: 'not on the PATH', command: expect.stringContaining('install') as string })
    expect(checkOf(report, 'qmd').hint).toContain('the qmd of nvm on node 24.1.0')
    expect(checkOf(report, 'qmd').hint).not.toContain('grep')

    report = await runChecks(deps(loginEnv()))
    expect(checkOf(report, 'qmd')).toMatchObject({ status: 'warn', detail: 'not on the PATH', actions: [{ id: 'qmd-install' }] })
    expect(checkOf(report, 'qmd').hint).not.toContain('grep')

    tools('qmd')
    report = await runChecks(deps(old))
    expect(checkOf(report, 'qmd').hint).toContain('node is 22.13.1')
    expect(checkOf(report, 'qmd').hint).toContain('the qmd of nvm on node 24.1.0')
    expect(checkOf(report, 'qmd').hint).not.toContain('grep')
  })

  it('qmd collections: a Project whose Profile names none warns with Set up; none connected is ok', async () => {
    tools(...ALL_TOOLS, 'qmd')
    mkdirSync(join(harnessHome, 'plugin', 'bin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', 'bin', 'qmd-collections'), '#!/bin/sh\n')
    let report = await runChecks(deps(loginEnv(), { projects: () => Promise.resolve([{ name: 'alpha', profile: 'alpha', collections: [] }]) }))
    expect(checkOf(report, 'qmd-collections')).toMatchObject({ status: 'warn', actions: [{ id: 'qmd-collections' }] })
    expect(checkOf(report, 'qmd-collections').detail).toContain('alpha')
    report = await runChecks(deps(loginEnv(), { projects: () => Promise.resolve([{ name: 'alpha', profile: 'alpha', collections: ['alpha-docs'] }]) }))
    expect(checkOf(report, 'qmd-collections').status).toBe('ok')
    report = await runChecks(deps(loginEnv(), { projects: () => Promise.resolve([]) }))
    expect(checkOf(report, 'qmd-collections').status).toBe('ok')
  })

  it('qmd collections: a collection whose folder is gone is named with the command, by the script of the Harness itself; one of an older Harness changes nothing', async () => {
    tools(...ALL_TOOLS, 'qmd')
    const script = join(harnessHome, 'plugin', 'bin', 'qmd-collections')
    mkdirSync(join(harnessHome, 'plugin', 'bin'), { recursive: true })
    const config = join(home, '.config', 'qmd')
    mkdirSync(config, { recursive: true })
    const disk = join(home, 'disk')
    writeFileSync(join(config, 'index.yml'), `collections:\n  disk:\n    path: ${JSON.stringify(disk)}\n    update: git pull\n`)
    // The node of this run, not the stand-in, starts the script.
    const env = loginEnv({ HOME: home, USERPROFILE: home, PATH: [NODE_DIR, bin].join(delimiter) })
    const none = { projects: () => Promise.resolve([]) }
    writeFileSync(script, nodeScript(`require(${JSON.stringify(join(REPO, 'harness', 'bin', 'qmd-collections'))})`))
    const row = checkOf(await runChecks(deps(env, none)), 'qmd-collections')
    expect(row).toMatchObject({ status: 'warn', detail: 'no connected Projects; no folder for disk', command: 'qmd collection remove disk' })
    expect(row.hint).toContain(`disk: its folder ${disk} is not there`)
    // Beside a Project without collections: its hint and its button stay.
    const both = checkOf(await runChecks(deps(env, { projects: () => Promise.resolve([{ name: 'alpha', profile: 'alpha', collections: [] }]) })), 'qmd-collections')
    expect(both).toMatchObject({ status: 'warn', detail: 'none for alpha; no folder for disk', actions: [{ id: 'qmd-collections' }] })
    expect(both.hint).toMatch(/^Set them up: .*\. disk: its folder /)
    // The usage error of an older Harness, and JSON of another form.
    for (const answer of ['console.error("usage: qmd-collections <project>"); process.exit(2)', 'console.log(JSON.stringify({ missing: [] }))']) {
      writeFileSync(script, nodeScript(answer))
      expect(checkOf(await runChecks(deps(env, none)), 'qmd-collections')).toMatchObject({ status: 'ok', command: null })
    }
  })

  it('write nothing: every file in HOME, the Claude home and the Project keeps its mtime, and no file comes or goes', async () => {
    tools(...ALL_TOOLS, 'qmd')
    // A plugin folder, so the Harness check runs `claude plugin list` too.
    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    writeFileSync(join(claudeHome, 'settings.json'), '{}\n')
    const snapshot = (): Record<string, number> => {
      const out: Record<string, number> = {}
      const walk = (dir: string): void => {
        out[dir] = statSync(dir).mtimeMs
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name)
          if (entry.isDirectory()) walk(path)
          else out[path] = statSync(path).mtimeMs
        }
      }
      walk(home)
      walk(project)
      return out
    }
    const before = snapshot()
    const env = loginEnv({ CLAUDE_CONFIG_DIR: claudeHome })
    await runChecks(deps(env))
    expect(snapshot()).toEqual(before)
    // The checks did run the tools, and `claude plugin list` among them.
    expect(calls()).toEqual(expect.arrayContaining(['claude --version', 'claude plugin list --json', 'gh auth status', 'node --version', 'jq --version', 'git --version', 'qmd --version']))
  })
})

// worfy-update ticket 08: the row "worfy version" of the group "worfy", and the Harness behind this
// build as a `fail` (spec, "Texts", "Health"; R9). The Harness state is given as the installer would
// answer it: no Claude Code runs for these rows.
describe('the worfy version row and the Harness behind this build (worfy-update ticket 08)', () => {
  const VERSION = '0.4.0+1111111'
  const NEWER = '0.4.0+2222222'
  const snapshot = (state: Partial<UpdateSnapshot> = {}): UpdateSnapshot => ({ ...emptyUpdateState(), enabled: true, checking: false, restartWhenIdle: false, ...state })
  const withUpdate = (state: Partial<UpdateSnapshot> = {}, harnessState: HarnessStatus['state'] = { kind: 'installed', version: BUNDLED_HARNESS, enabled: true }): CheckDeps =>
    deps(loginEnv(), {
      update: () => ({ snapshot: snapshot(state), version: VERSION }),
      harness: () => Promise.resolve({ state: harnessState, bundledVersion: BUNDLED_HARNESS, canInstall: true, pluginDir: join(harnessHome, 'plugin'), dependencies: [] }),
    })
  const updateRow = async (state: Partial<UpdateSnapshot>): Promise<Check> => checkOf(await runChecks(withUpdate(state)), 'worfy-update')

  it('without an Update: "worfy version" is OK with the running version, in the group "worfy" before the Harness', async () => {
    const report = await runChecks(withUpdate())
    expect(checkOf(report, 'worfy-update')).toEqual({ id: 'worfy-update', group: 'worfy', title: 'worfy version', status: 'ok', severity: 'non-critical', detail: `${VERSION}, up to date`, hint: '', command: null, actions: [], opensFirstRun: false })
    const ids = report.checks.map((check) => check.id)
    expect(ids.indexOf('worfy-update')).toBe(ids.indexOf('harness') - 1)
  })

  it('an Available update fails with its version; a quiet one (rolled back from) is OK', async () => {
    expect(await updateRow({ available: { sha: '2222222', version: NEWER, quiet: false } })).toMatchObject({
      status: 'fail',
      detail: `${NEWER} available`,
      hint: 'Update worfy from the version chip in the footer or Settings → General',
      command: null,
      actions: [],
    })
    expect(await updateRow({ available: { sha: '2222222', version: NEWER, quiet: true } })).toMatchObject({ status: 'ok', detail: `${VERSION}, up to date` })
  })

  it('names the versions by their build numbers where they are known (worfy-update ticket 14)', async () => {
    const numbered = (state: Partial<UpdateSnapshot>): CheckDeps => ({ ...withUpdate(state), update: () => ({ snapshot: snapshot(state), version: VERSION, number: 1187 }) })
    expect(checkOf(await runChecks(numbered({})), 'worfy-update')).toMatchObject({ status: 'ok', detail: '0.4.1187, up to date' })
    expect(checkOf(await runChecks(numbered({ available: { sha: '2222222', version: NEWER, quiet: false, number: 1191 } })), 'worfy-update')).toMatchObject({
      status: 'fail',
      detail: '0.4.1191 available',
    })
  })

  it('a failed build fails with the last line of build.log and "Show log"', async () => {
    const buildLog = join(root, 'build.log')
    writeFileSync(buildLog, `worfy Update ${NEWER} (2222222)\n\n$ pnpm install --frozen-lockfile\nERR_PNPM_OUTDATED_LOCKFILE\npnpm exited with 1\n\n`)
    const row = await updateRow({ available: { sha: '2222222', version: NEWER, quiet: false }, build: { phase: 'failed', sha: '2222222', version: NEWER, log: buildLog } })
    expect(row).toMatchObject({ status: 'fail', detail: 'update failed', hint: 'pnpm exited with 1', command: null, actions: [{ id: 'update-log', label: 'Show log' }] })
    // A log that is gone: the row still fails and still offers the button, whose own error then says so.
    expect(await updateRow({ build: { phase: 'failed', log: join(root, 'gone.log') } })).toMatchObject({ status: 'fail', detail: 'update failed', hint: '', actions: [{ id: 'update-log' }] })
  })

  it('a failed build with a reason of worfy itself says it; one that could not begin has no log to show (worfy-polish ticket 336)', async () => {
    const reason = 'ENOSPC: no space left on device'
    const log = join(root, 'build.log')
    writeFileSync(log, 'pnpm exited with 1\n')
    expect(await updateRow({ build: { phase: 'failed', reason } })).toMatchObject({ status: 'fail', detail: 'update failed', hint: reason, actions: [] })
    expect(await updateRow({ build: { phase: 'failed', reason, log } })).toMatchObject({ status: 'fail', detail: 'update failed', hint: reason, actions: [{ id: 'update-log', label: 'Show log' }] })
  })

  it('tools the build did not find: each named, with its install command', async () => {
    expect(await updateRow({ build: { phase: 'failed', missing: ['pnpm'] } })).toMatchObject({
      status: 'fail',
      detail: 'pnpm not found',
      hint: 'Updates need git, node and pnpm',
      command: 'npm install -g pnpm',
      actions: [],
    })
    const two = await updateRow({ build: { phase: 'failed', missing: ['git', 'pnpm'] } })
    expect(two).toMatchObject({ status: 'fail', detail: 'git, pnpm not found', command: 'brew install git; npm install -g pnpm' })
    expect((await updateRow({ build: { phase: 'failed', missing: ['node'] } })).command).toBe('brew install node')
  })

  // Review of PR #1129: a state file that does not read (EACCES) fails the row, which still does not open First run.
  it('an Update state that cannot be read: "worfy version" fails with the error and does not open First run; the Harness row goes by the installer', async () => {
    const denied = Object.assign(new Error(`EACCES: permission denied, open '${join(root, 'update', 'state.json')}'`), { code: 'EACCES' })
    const report = await runChecks(
      deps(loginEnv(), {
        update: () => {
          throw denied
        },
        harness: () => Promise.resolve({ state: { kind: 'installed', version: BUNDLED_HARNESS, enabled: true }, bundledVersion: BUNDLED_HARNESS, canInstall: true, pluginDir: join(harnessHome, 'plugin'), dependencies: [] }),
      }),
    )
    expect(checkOf(report, 'worfy-update')).toMatchObject({ status: 'fail', detail: 'the check failed', hint: denied.message, opensFirstRun: false })
    expect(checkOf(report, 'harness')).toMatchObject({ status: 'ok', detail: BUNDLED_HARNESS })
  })

  it('a dev build without WORFY_UPDATE=1 has no "worfy version" row; with it, the row is there', async () => {
    const service = (env: Record<string, string>) =>
      new UpdateService({
        enabled: updateEnabled({ packaged: false, execPath: '/Users/someone/worfy/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', env }),
        running: () => ({ commit: '1111111', version: VERSION }),
        // Never asked: no check runs in these cases.
        client: updateGitHub({ env: { WORFY_UPDATE_API: 'http://127.0.0.1:9' } }),
        stateFile: () => join(root, 'update', 'state.json'),
        broadcast: () => undefined,
      })
    const ids = async (env: Record<string, string>) => (await runChecks(deps(loginEnv(), { update: () => ({ snapshot: service(env).snapshot(), version: VERSION }) }))).checks.map((check) => check.id)
    expect(await ids({})).not.toContain('worfy-update')
    expect(await ids({ WORFY_UPDATE: '1' })).toContain('worfy-update')
    expect((await runChecks(deps(loginEnv()))).checks.map((check) => check.id)).not.toContain('worfy-update')
  })

  it('the Harness of an older version fails with "Update"; the same version from another commit warns with "Replace" until GitHub says it is behind', async () => {
    const harnessRow = async (state: HarnessStatus['state'], update: Partial<UpdateSnapshot> = {}) => checkOf(await runChecks(withUpdate(update, state)), 'harness')
    expect(await harnessRow({ kind: 'outdated', from: '1.1.0+0000000', to: BUNDLED_HARNESS, sameVersion: false })).toMatchObject({
      status: 'fail',
      detail: `1.1.0+0000000 → ${BUNDLED_HARNESS}`,
      hint: 'Update it to the Harness of this build',
      actions: [{ id: 'harness-install', label: 'Update' }],
      opensFirstRun: false,
    })
    const same = { kind: 'outdated', from: '1.2.0+fffffff', to: BUNDLED_HARNESS, sameVersion: true } as const
    const replace = await harnessRow(same)
    expect(replace).toMatchObject({ status: 'warn', detail: `1.2.0+fffffff, this build ${BUNDLED_HARNESS}`, actions: [{ id: 'harness-install', label: 'Replace' }] })
    expect(replace.opensFirstRun).toBeUndefined()
    expect(await harnessRow(same, { harnessBehind: { from: '1.2.0+fffffff', to: BUNDLED_HARNESS } })).toMatchObject({
      status: 'fail',
      detail: `1.2.0+fffffff → ${BUNDLED_HARNESS}`,
      hint: 'Update it to the Harness of this build',
      actions: [{ id: 'harness-install', label: 'Update' }],
      opensFirstRun: false,
    })
    // Review of PR #1129: GitHub's answer is about another installed Harness than this one (the
    // toolbar of ticket 06 reads it so too): Replace, as without it.
    expect(await harnessRow(same, { harnessBehind: { from: '1.2.0+eeeeeee', to: BUNDLED_HARNESS } })).toMatchObject({ status: 'warn', actions: [{ id: 'harness-install', label: 'Replace' }] })
    // Not installed fails as before, and opens First run.
    const missing = await harnessRow({ kind: 'not-installed' })
    expect(missing.status).toBe('fail')
    expect(missing.opensFirstRun).toBeUndefined()
  })
})

describe('first-run actions', () => {
  function actions(env: Record<string, string>, answers: boolean[], shown: Confirmation[] = [], projects: ProjectProfile[] = []): FirstRunActions {
    return new FirstRunActions({
      // The checks see the same Projects as the action, as in the app.
      checks: () => runChecks(deps(env, { projects: () => Promise.resolve(projects) })),
      confirm: (confirmation) => {
        shown.push(confirmation)
        return Promise.resolve(answers.shift() ?? false)
      },
      env: () => Promise.resolve(env),
      homes: { harnessHome, claudeHome },
      installHarness: (confirm) => installer(env).install(confirm),
      projects: () => Promise.resolve(projects),
      binDir: join(harnessHome, 'plugin', 'bin'),
    })
  }

  /**
   * The environment that runs the stand-in below. On Windows worfy starts a Harness script only as a Node
   * script with a node.exe, so the real node comes on the PATH after the stand-ins; the rows still find node.cmd first.
   */
  const collectionsEnv = (extra: Record<string, string> = {}): Record<string, string> => loginEnv({ ...(WINDOWS ? { PATH: `${bin};${NODE_DIR}` } : {}), ...extra })
  /** A stand-in for the Harness script bin/qmd-collections: logs its call and HARNESS_HOME; FAKE_COLLECTIONS_FAIL makes it fail, FAKE_COLLECTIONS_HANG never end for the Project of that name. */
  function collectionsScript(): string {
    const dir = join(harnessHome, 'plugin', 'bin')
    mkdirSync(dir, { recursive: true })
    const script = join(dir, 'qmd-collections')
    if (WINDOWS) {
      writeFileSync(
        script,
        nodeScript(
          [
            'const e = process.env',
            'require("fs").appendFileSync(e.FIRST_RUN_TOOLS_LOG, `qmd-collections ${process.argv.slice(2).join(" ")} home=${e.HARNESS_HOME}\\n`)',
            'if (e.FAKE_COLLECTIONS_HANG === process.argv[2]) return setInterval(() => {}, 1000)',
            'if (e.FAKE_COLLECTIONS_FAIL) { console.error(e.FAKE_COLLECTIONS_FAIL); process.exit(1) }',
            'console.log("qmd-collections: alpha-docs, alpha-tickets, alpha-memory")',
          ].join('\n'),
        ),
      )
      return script
    }
    shellStub(script, [
      'printf \'qmd-collections %s home=%s\\n\' "$*" "$HARNESS_HOME" >>"$FIRST_RUN_TOOLS_LOG"',
      'if [ "$FAKE_COLLECTIONS_HANG" = "$1" ]; then exec /bin/sleep 600; fi',
      'if [ -n "$FAKE_COLLECTIONS_FAIL" ]; then printf \'%s\\n\' "$FAKE_COLLECTIONS_FAIL" >&2; exit 1; fi',
      "printf 'qmd-collections: alpha-docs, alpha-tickets, alpha-memory\\n'",
    ])
    return script
  }
  const ALPHA: ProjectProfile = { name: 'alpha', profile: 'alpha', collections: [] }

  it('qmd collections: Cancel does not run the script; the dialog names it, the Project and the index', async () => {
    tools(...ALL_TOOLS, 'qmd')
    const script = collectionsScript()
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [false], shown, [ALPHA]).run('qmd-collections')
    expect(result.outcome).toBe('declined')
    expect(shown).toHaveLength(1)
    expect(shown[0]?.message).toContain('alpha')
    expect(shown[0]?.detail).toContain(`${script} alpha`)
    expect(shown[0]?.detail).toContain('index.yml')
    // The row itself asks the script what is missing, which writes nothing.
    expect(calls().filter((line) => line.startsWith('qmd-collections') && !line.startsWith('qmd-collections --missing'))).toEqual([])
  })

  it('qmd collections: Confirm runs the script for each Project without collections, then the checks run again', async () => {
    tools(...ALL_TOOLS, 'qmd')
    collectionsScript()
    const result = await actions(collectionsEnv(), [true], [], [ALPHA, { name: 'beta', profile: 'beta', collections: ['beta-docs'] }]).run('qmd-collections')
    expect(result.outcome).toBe('done')
    const log = calls()
    const ran = log.filter((line) => line.startsWith('qmd-collections') && !line.startsWith('qmd-collections --missing'))
    expect(ran).toEqual([`qmd-collections alpha home=${harnessHome}`])
    // The checks ran again after the script.
    expect(log.slice(log.indexOf(ran[0] ?? '') + 1)).toEqual(expect.arrayContaining(['node --version', 'qmd --version']))
  })

  it('qmd collections: a failing script makes the row fail with its output', async () => {
    tools(...ALL_TOOLS, 'qmd')
    collectionsScript()
    const result = await actions(collectionsEnv({ FAKE_COLLECTIONS_FAIL: 'qmd-collections: index.yml is not writable' }), [true], [], [ALPHA]).run('qmd-collections')
    expect(result.outcome).toBe('failed')
    expect(checkOf(result.report, 'qmd-collections').status).toBe('fail')
    expect(checkOf(result.report, 'qmd-collections').hint).toContain('index.yml is not writable')
  })

  it('qmd collections: a script worfy stops at its limit is named with the limit, and the next Project is set up', async () => {
    tools(...ALL_TOOLS, 'qmd')
    collectionsScript()
    // The limit is 30 min: the first timer of that length runs out at once, every other as it was set.
    const real = globalThis.setTimeout
    let shortened = false
    const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      const first = delay === 30 * 60_000 && !shortened
      if (first) shortened = true
      return real(run, first ? 1500 : delay, ...args)
    }) as typeof setTimeout)
    try {
      const result = await actions(collectionsEnv({ FAKE_COLLECTIONS_HANG: 'alpha' }), [true], [], [ALPHA, { name: 'beta', profile: 'beta', collections: [] }]).run('qmd-collections')
      expect(result.outcome).toBe('failed')
      expect(checkOf(result.report, 'qmd-collections').hint).toBe('The last attempt failed: alpha: qmd-collections did not end within 30 min, and worfy stopped it')
      expect(calls()).toContain(`qmd-collections beta home=${harnessHome}`)
    } finally {
      timers.mockRestore()
    }
  })

  it('runs nothing without "Confirm": a declined qmd install does not call npm', async () => {
    tools(...ALL_TOOLS)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [false], shown).run('qmd-install')
    expect(result.outcome).toBe('declined')
    expect(shown).toHaveLength(1)
    expect(calls().filter((line) => line.startsWith('npm install'))).toEqual([])
    expect(checkOf(result.report, 'qmd').status).toBe('warn')
  })

  it('names the command, the folder and the download before it runs, and runs the checks again after it', async () => {
    tools(...ALL_TOOLS)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('qmd-install')
    expect(shown[0]?.detail).toContain('npm install -g @tobilu/qmd@2.8.3')
    expect(shown[0]?.detail).toContain(join(root, 'npm-prefix'))
    expect(shown[0]?.detail).toMatch(/download/i)
    expect(result.outcome).toBe('done')
    const log = calls()
    const installed = log.indexOf('npm install -g @tobilu/qmd@2.8.3')
    expect(installed).toBeGreaterThanOrEqual(0)
    // The checks ran again after npm: qmd is found now.
    expect(log.slice(installed + 1)).toContain('qmd --version')
    expect(checkOf(result.report, 'qmd').status).toBe('ok')
  })

  // worfy-polish ticket 387: `npm config set prefix` to a folder that is not on the PATH.
  it("npm's global folder is not on the PATH: after Install the row is ok with the path there, and Download and Set up work with that qmd", async () => {
    tools(...ALL_TOOLS)
    collectionsScript()
    const prefix = join(root, 'npm-prefix')
    const commands = WINDOWS ? prefix : join(prefix, 'bin')
    mkdirSync(commands, { recursive: true })
    const runner = actions(collectionsEnv({ FAKE_NPM_BIN: commands }), [true, true, true], [], [ALPHA])
    const installed = await runner.run('qmd-install')
    expect(installed).toMatchObject({ outcome: 'done', message: null })
    expect(checkOf(installed.report, 'qmd')).toMatchObject({ status: 'ok', detail: `2.8.3 (${join(commands, WINDOWS ? 'qmd.cmd' : 'qmd')})`, actions: [] })
    expect(checkOf(installed.report, 'qmd').hint ?? '').not.toContain('grep')
    expect(checkOf(installed.report, 'qmd-models').actions.map((each) => each.id)).toEqual(['qmd-models-download', 'qmd-models-skip'])
    expect(checkOf(installed.report, 'qmd-collections').actions.map((each) => each.id)).toEqual(['qmd-collections'])
    expect((await runner.run('qmd-models-download')).outcome).toBe('done')
    expect(calls()).toContain('qmd pull')
    expect((await runner.run('qmd-collections')).outcome).toBe('done')
  })

  it('npm puts qmd where it is not found: the row fails and names the global folder of npm', async () => {
    tools(...ALL_TOOLS)
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    const result = await actions(loginEnv({ FAKE_NPM_BIN: elsewhere }), [true]).run('qmd-install')
    expect(result.outcome).toBe('failed')
    expect(result.message).toContain(WINDOWS ? join(root, 'npm-prefix') : join(root, 'npm-prefix', 'bin'))
    expect(checkOf(result.report, 'qmd')).toMatchObject({ status: 'fail', hint: `The last attempt failed: ${result.message ?? ''}`, actions: [{ id: 'qmd-install' }] })
  })

  it('a failed action makes its row fail with the error, until the next attempt', async () => {
    tools(...ALL_TOOLS)
    const env = loginEnv({ FAKE_NPM_FAIL: 'code EACCES: permission denied' })
    const runner = actions(env, [true, true])
    const result = await runner.run('qmd-install')
    expect(result.outcome).toBe('failed')
    expect(result.message).toContain('EACCES: permission denied')
    expect(checkOf(result.report, 'qmd')).toMatchObject({ status: 'fail' })
    expect(checkOf(result.report, 'qmd').hint).toContain('EACCES: permission denied')
    // Checking again keeps the failure in sight.
    expect(checkOf(await runner.report(), 'qmd').status).toBe('fail')
    // The next attempt replaces it: with npm working again the row is ok.
    delete env.FAKE_NPM_FAIL
    const retried = await runner.run('qmd-install')
    expect(retried.outcome).toBe('done')
    expect(checkOf(retried.report, 'qmd').status).toBe('ok')
  })

  it('the models: the dialog names the size, the folder and `qmd pull`; Skip writes "skipped" only after Confirm', async () => {
    tools(...ALL_TOOLS, 'qmd')
    const shown: Confirmation[] = []
    const runner = actions(loginEnv(), [false, false, true], shown)
    expect((await runner.run('qmd-models-download')).outcome).toBe('declined')
    expect(shown[0]?.message).toContain('2.4 GiB')
    expect(shown[0]?.detail).toContain('qmd pull')
    expect(shown[0]?.detail).toContain(join(home, '.cache', 'qmd', 'models'))
    expect(calls().filter((line) => line.startsWith('qmd pull'))).toEqual([])

    expect((await runner.run('qmd-models-skip')).outcome).toBe('declined')
    expect(() => readFileSync(join(harnessHome, MODELS_ANSWER_FILE))).toThrow()
    const skipped = await runner.run('qmd-models-skip')
    expect(skipped.outcome).toBe('done')
    expect(readFileSync(join(harnessHome, MODELS_ANSWER_FILE), 'utf8')).toBe('skipped\n')
    expect(checkOf(skipped.report, 'qmd-models')).toMatchObject({ status: 'ok', detail: 'skipped' })
  })

  it('a failed `qmd pull` makes the models row fail with its stderr', async () => {
    tools(...ALL_TOOLS, 'qmd')
    const result = await actions(loginEnv({ FAKE_QMD_PULL_FAIL: 'pull: network down' }), [true]).run('qmd-models-download')
    expect(result.outcome).toBe('failed')
    expect(checkOf(result.report, 'qmd-models')).toMatchObject({ status: 'fail' })
    expect(checkOf(result.report, 'qmd-models').hint).toContain('pull: network down')
  })

  it("the Harness of this repository (worfy-skills 03): Install on an empty stub runs no command for mattpocock-skills or the marketplace claude-plugins-official, and Plugin dependencies is none", async () => {
    // The build's copy: harness/.claude-plugin/plugin.json as it is, with the build version written in.
    const manifest = JSON.parse(readFileSync(join(REPO, 'harness', '.claude-plugin', 'plugin.json'), 'utf8')) as Record<string, unknown>
    writeFileSync(join(bundle, '.claude-plugin', 'plugin.json'), `${JSON.stringify({ ...manifest, version: BUNDLED_HARNESS }, null, 2)}\n`)
    tools(...ALL_TOOLS)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('harness-install')
    expect(result.outcome).toBe('done')
    const claudeCalls = calls().filter((line) => line.startsWith('claude plugin'))
    expect(claudeCalls.filter((line) => /mattpocock-skills|claude-plugins-official/.test(line))).toEqual([])
    expect(shown[0]?.detail ?? '').not.toMatch(/mattpocock-skills|claude-plugins-official/)
    expect(claudeCalls.filter((line) => !line.endsWith('list --json'))).toEqual([`claude plugin marketplace add ${join(harnessHome, 'plugin')}`, 'claude plugin install worfy@worfy-harness --scope user'])
    expect(checkOf(result.report, 'harness').status).toBe('ok')
    expect(checkOf(result.report, 'harness-dependencies')).toMatchObject({ title: 'Plugin dependencies', status: 'ok', detail: 'none' })
  })

  it('the Harness: Install shows one dialog with the installer plan — the dependency commands and the download, then the Harness commands — and after Confirm both rows are ok', async () => {
    tools(...ALL_TOOLS)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('harness-install')
    expect(shown).toHaveLength(1)
    expect(shown[0]?.message).toBe(`Install the worfy Harness ${BUNDLED_HARNESS}?`)
    expect(shown[0]?.detail).toContain(join(harnessHome, 'plugin'))
    expect(shown[0]?.detail).toContain('claude plugin marketplace add anthropics/claude-plugins-official')
    expect(shown[0]?.detail).toContain(`claude plugin install ${DEP} --scope user`)
    expect(shown[0]?.detail).toContain('claude plugin install worfy@worfy-harness --scope user')
    expect(shown[0]?.detail).toContain('downloads it from GitHub (anthropics/claude-plugins-official)')
    // A dependency is downloaded: the line that nothing is does not belong here.
    expect(shown[0]?.detail).not.toContain('Nothing is downloaded')
    expect(result.outcome).toBe('done')
    expect(checkOf(result.report, 'harness').status).toBe('ok')
    expect(checkOf(result.report, 'harness-dependencies')).toMatchObject({ status: 'ok', detail: `${DEP} 1.0.0` })
    expect(calls().filter((line) => line.startsWith('claude plugin') && !line.endsWith('list --json'))).toEqual([
      'claude plugin marketplace add anthropics/claude-plugins-official',
      `claude plugin install ${DEP} --scope user`,
      `claude plugin marketplace add ${join(harnessHome, 'plugin')}`,
      'claude plugin install worfy@worfy-harness --scope user',
    ])
  })

  it('Retry on a refused Harness (a newer one installed) asks nothing, writes nothing and shows the refusal again', async () => {
    tools(...ALL_TOOLS)
    const manifest = join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json')
    mkdirSync(dirname(manifest), { recursive: true })
    writeFileSync(manifest, '{ "name": "worfy", "version": "1.3.0+def5678" }\n')
    writeFileSync(join(state, 'marketplace'), `${join(harnessHome, 'plugin')}\n`)
    writeFileSync(join(state, 'plugin-version'), '1.3.0+def5678\n')
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('harness-install')
    expect(shown).toEqual([])
    expect(result.outcome).toBe('failed')
    expect(result.message).toContain('copy: ')
    expect(readFileSync(manifest, 'utf8')).toBe('{ "name": "worfy", "version": "1.3.0+def5678" }\n')
    expect(readFileSync(join(state, 'plugin-version'), 'utf8')).toBe('1.3.0+def5678\n')
    expect(calls().filter((line) => line.startsWith('claude plugin') && !line.endsWith('list --json'))).toEqual([])
    expect(checkOf(result.report, 'harness')).toMatchObject({ status: 'fail', detail: 'error at copy' })
  })

  it('the Harness with its dependency already installed: the dialog names no dependency and keeps "Nothing is downloaded"', async () => {
    tools(...ALL_TOOLS)
    writeFileSync(join(state, 'marketplaces'), 'claude-plugins-official\n')
    writeFileSync(join(state, 'plugins'), `${DEP}\n`)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('harness-install')
    expect(shown[0]?.detail).toContain('Nothing is downloaded: the copy comes from this build.')
    expect(shown[0]?.detail).not.toContain('claude-plugins-official')
    expect(result.outcome).toBe('done')
    expect(checkOf(result.report, 'harness-dependencies').status).toBe('ok')
  })

  it('Install… on the dependencies row (worfy installed without its dependency) asks with the dependency commands alone and makes both rows ok', async () => {
    tools(...ALL_TOOLS)
    mkdirSync(join(harnessHome, 'plugin', '.claude-plugin'), { recursive: true })
    writeFileSync(join(harnessHome, 'plugin', '.claude-plugin', 'plugin.json'), `{ "name": "worfy", "version": "${BUNDLED_HARNESS}" }\n`)
    writeFileSync(join(state, 'marketplace'), `${join(harnessHome, 'plugin')}\n`)
    writeFileSync(join(state, 'plugin-version'), `${BUNDLED_HARNESS}\n`)
    const shown: Confirmation[] = []
    const result = await actions(loginEnv(), [true], shown).run('harness-install')
    expect(shown).toHaveLength(1)
    expect(shown[0]?.message).toBe(`Install ${DEP} for the worfy Harness?`)
    expect(shown[0]?.detail).toContain(`claude plugin install ${DEP} --scope user`)
    expect(shown[0]?.detail).not.toContain('worfy@worfy-harness')
    expect(shown[0]?.detail).not.toContain('Nothing is downloaded')
    expect(result.outcome).toBe('done')
    expect(checkOf(result.report, 'harness').status).toBe('ok')
    expect(checkOf(result.report, 'harness-dependencies').status).toBe('ok')
  })

  it('a failed dependency install shows on the dependencies row, leaves no Harness copy, and the next attempt that works clears it', async () => {
    tools(...ALL_TOOLS)
    const failing = await actions(loginEnv({ FAKE_CLAUDE_FAIL: `plugin install ${DEP}` }), [true]).run('harness-install')
    expect(failing.outcome).toBe('failed')
    expect(failing.message).toContain('dependency install')
    const row = checkOf(failing.report, 'harness-dependencies')
    expect(row.status).toBe('fail')
    expect(row.hint).toContain('The last attempt failed: dependency install')
    expect(row.hint).toContain(`plugin install ${DEP} --scope user failed`)
    // The plugin's own row is as it was: not installed, with Install — nothing is half way.
    expect(checkOf(failing.report, 'harness')).toMatchObject({ status: 'fail', detail: 'not installed', actions: [{ id: 'harness-install', label: 'Install' }] })
    expect(checkOf(failing.report, 'harness').hint).not.toContain('The last attempt failed')
    expect(existsSync(join(harnessHome, 'plugin'))).toBe(false)
    expect(calls()).not.toContain('claude plugin install worfy@worfy-harness --scope user')

    // One runner keeps the failure until its next attempt.
    const answers = [true, true]
    let env = loginEnv({ FAKE_CLAUDE_FAIL: `plugin install ${DEP}` })
    const runner = new FirstRunActions({
      checks: () => runChecks(deps(env)),
      confirm: () => Promise.resolve(answers.shift() ?? false),
      env: () => Promise.resolve(env),
      homes: { harnessHome, claudeHome },
      installHarness: (confirm) => installer(env).install(confirm),
      projects: () => Promise.resolve([]),
      binDir: join(harnessHome, 'plugin', 'bin'),
    })
    expect(checkOf((await runner.run('harness-install')).report, 'harness-dependencies').status).toBe('fail')
    env = loginEnv()
    const retried = await runner.run('harness-install')
    expect(retried.outcome).toBe('done')
    expect(checkOf(retried.report, 'harness-dependencies')).toMatchObject({ status: 'ok', hint: '' })
    expect(checkOf(retried.report, 'harness').status).toBe('ok')
  })

  it('a declined Harness install writes nothing: claude ran only its two reads', async () => {
    tools(...ALL_TOOLS)
    const result = await actions(loginEnv(), [false]).run('harness-install')
    expect(result.outcome).toBe('declined')
    expect(readdirSync(claudeHome)).toEqual([])
    expect(readdirSync(state)).toEqual([])
    expect(calls().filter((line) => line.startsWith('claude plugin'))).toEqual(['claude plugin list --json', 'claude plugin marketplace list --json'])
  })

  it('gh-login: only confirmed by main, which names the Project and the command', async () => {
    tools(...ALL_TOOLS)
    const shown: Confirmation[] = []
    const runner = actions(loginEnv({ FAKE_GH_ACCOUNT: '' }), [false, true], shown)
    expect((await runner.run('gh-login', { projectName: 'alpha' })).outcome).toBe('declined')
    const confirmed = await runner.run('gh-login', { projectName: 'alpha' })
    expect(confirmed.outcome).toBe('confirmed')
    expect(shown[1]?.detail).toContain('gh auth login')
    expect(shown[1]?.detail).toContain('alpha')
    // main itself never runs gh auth login: the Terminal Node does, in front of the user.
    expect(calls().filter((line) => line.startsWith('gh auth login'))).toEqual([])
  })

  it('refuses a second action while one runs', async () => {
    tools(...ALL_TOOLS)
    let release: (answer: boolean) => void = () => undefined
    const runner = new FirstRunActions({
      checks: () => runChecks(deps(loginEnv())),
      confirm: () => new Promise((resolve) => (release = resolve)),
      env: () => Promise.resolve(loginEnv()),
      homes: { harnessHome, claudeHome },
      installHarness: (confirm) => installer(loginEnv()).install(confirm),
      projects: () => Promise.resolve([]),
      binDir: join(harnessHome, 'plugin', 'bin'),
    })
    const first = runner.run('qmd-models-skip')
    await expect(runner.run('qmd-install')).rejects.toThrow(/another action/)
    release(false)
    expect((await first).outcome).toBe('declined')
  })

  it('a failed action stays on its row only while the check of the row does not pass; once it passes, the failure is dropped', async () => {
    tools(...ALL_TOOLS, 'qmd')
    collectionsScript()
    let projects: ProjectProfile[] = [ALPHA]
    const env = collectionsEnv({ FAKE_COLLECTIONS_FAIL: 'qmd-collections: qmd-sync-main: No such file' })
    const runner = new FirstRunActions({
      checks: () => runChecks(deps(env, { projects: () => Promise.resolve(projects) })),
      confirm: () => Promise.resolve(true),
      env: () => Promise.resolve(env),
      homes: { harnessHome, claudeHome },
      installHarness: (confirm) => installer(env).install(confirm),
      projects: () => Promise.resolve(projects),
      binDir: join(harnessHome, 'plugin', 'bin'),
    })
    const failing = await runner.run('qmd-collections')
    expect(failing.outcome).toBe('failed')
    // The check does not pass yet (alpha names no collections): the row shows the action's error.
    expect(checkOf(failing.report, 'qmd-collections').status).toBe('fail')
    expect(checkOf(failing.report, 'qmd-collections').hint).toContain('The last attempt failed: ')
    expect(checkOf(failing.report, 'qmd-collections').hint).toContain('qmd-sync-main: No such file')
    // "Check again" while the check still does not pass: the same.
    const still = checkOf(await runner.report(), 'qmd-collections')
    expect(still.status).toBe('fail')
    expect(still.hint).toContain('qmd-sync-main: No such file')

    // The cause is fixed outside worfy: the Profile names its collections now, and the check passes.
    projects = [{ ...ALPHA, collections: ['alpha-docs'] }]
    const fixed = checkOf(await runner.report(), 'qmd-collections')
    expect(fixed.status).toBe('ok')
    expect(fixed.hint).not.toContain('The last attempt failed')

    // Dropped, not hidden: when the check stops passing again, the row shows the check's own result.
    projects = [ALPHA]
    const again = checkOf(await runner.report(), 'qmd-collections')
    expect(again).toMatchObject({ status: 'warn', actions: [{ id: 'qmd-collections' }] })
    expect(again.hint).not.toContain('The last attempt failed')
    expect(again.detail).toContain('alpha')
  })

  it('an action that fails while its check already passes still answers with its error; the row stays as the check found it', async () => {
    const harness: Check = { id: 'harness', group: 'Harness', title: 'Harness', status: 'ok', severity: 'critical', detail: BUNDLED_HARNESS, hint: '', command: null, actions: [] }
    const runner = new FirstRunActions({
      checks: () => Promise.resolve({ checks: [harness], checkedAt: new Date(0).toISOString() }),
      confirm: () => Promise.resolve(true),
      env: () => Promise.resolve(loginEnv()),
      homes: { harnessHome, claudeHome },
      installHarness: () => Promise.reject(new Error('no network')),
      projects: () => Promise.resolve([]),
      binDir: join(harnessHome, 'plugin', 'bin'),
    })
    const result = await runner.run('harness-install')
    expect(result.outcome).toBe('failed')
    expect(result.message).toBe('no network')
    expect(checkOf(result.report, 'harness')).toEqual(harness)
  })
})

describe('the first-run screen at start (src/main/ipc/first-run.ts)', () => {
  const MOCKED = ['electron', '../../src/main/harness/status-line-app', '../../src/main/agent/env', '../../src/main/ipc/harness', '../../src/main/ipc/workflow', '../../src/main/first-run/checks']
  let data: string
  /** What the app gave the last run of the checks. */
  let asked: CheckDeps | null = null

  beforeEach(() => {
    vi.resetModules()
    asked = null
    data = join(root, 'data')
    mkdirSync(data)
    vi.stubEnv('WORFY_DATA_DIR', data)
    vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
    vi.stubEnv('WORFY_HARNESS_HOME', harnessHome)
    vi.stubEnv('WORFY_FIRST_RUN_AUTO', '1')
  })

  afterEach(() => {
    for (const path of MOCKED) vi.doUnmock(path)
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  /**
   * The module's handlers, with the checks answering one Harness row of `harness()` status (or the
   * rows of `others()`, when given) and the Harness install failing with "no network".
   */
  async function handlers(harness: () => CheckStatus, others?: () => Check[]): Promise<{ startup: () => Promise<unknown>; run: (input: unknown) => Promise<unknown>; close: () => Promise<unknown> }> {
    const installer = { install: () => Promise.reject(new Error('no network')), status: () => Promise.reject(new Error('not read in this test')) }
    vi.doMock('electron', () => ({
      app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined, quit: () => undefined },
      BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
      dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
      powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
    }))
    vi.doMock('../../src/main/agent/env', async (original) => ({
      ...(await original<object>()),
      agentEnv: () => Promise.resolve({ env: loginEnv(), from: 'login-shell', error: null }),
    }))
    vi.doMock('../../src/main/ipc/harness', async (original) => ({
      ...(await original<object>()),
      appInstaller: () => installer,
    }))
    vi.doMock('../../src/main/ipc/workflow', () => ({ workflowHub: { retryFailedLayouts: () => Promise.resolve(0) } }))
    vi.doMock('../../src/main/first-run/checks', async (original) => ({
      ...(await original<object>()),
      runChecks: (given: CheckDeps): Promise<FirstRunReport> => {
        asked = given
        return Promise.resolve({
          checks: others?.() ?? [{ id: 'harness', group: 'Harness', title: 'Harness', status: harness(), severity: 'critical', detail: '', hint: '', command: null, actions: [] }],
          checkedAt: new Date(0).toISOString(),
        })
      },
    }))
    const module = (await import('../../src/main/ipc/first-run')).default as unknown as { channel: unknown; handle: (input: unknown, context: unknown) => Promise<unknown> }[]
    // The channels of this module load: the modules were loaded again after vi.resetModules().
    const { firstRunClose, firstRunRun, firstRunStartup } = await import('../../src/shared/ipc/first-run')
    const handle = (channel: unknown) => {
      const found = module.find((handler) => handler.channel === channel)
      if (found === undefined) throw new Error('no handler of the channel')
      return (input?: unknown) => found.handle(input, { event: { sender: {} } })
    }
    return { startup: handle(firstRunStartup), run: handle(firstRunRun), close: handle(firstRunClose) }
  }

  // worfy-onboarding ticket 08 (decision 8): the page of the three concepts is for a first start of
  // a new user only — no mark, and Getting started's user `new` (decision 7).
  it('no mark and no Project: the first time (firstTime true); the screen opens without running the checks', async () => {
    const app = await handlers(() => 'ok')
    expect(await app.startup()).toEqual({ show: true, firstTime: true, report: null })
  })

  it('no mark but a Project in the list: an existing user, not the first time; with the mark, not either', async () => {
    writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: 'alpha-0000000a', name: 'alpha', path: data }], activeId: 'alpha-0000000a' }))
    const app = await handlers(() => 'fail')
    expect(await app.startup()).toEqual({ show: true, firstTime: false, report: null })
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    expect(await app.startup()).toMatchObject({ show: true, firstTime: false })
  })

  it('a failed action whose check passes now does not open the screen by itself', async () => {
    // The screen was closed once with nothing failing.
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    let status: CheckStatus = 'warn'
    const app = await handlers(() => status)
    expect(await app.run({ action: 'harness-install' })).toMatchObject({ outcome: 'failed', message: 'no network' })

    // While the check does not pass, the failure is new since the screen was closed: it opens.
    const failing = (await app.startup()) as { show: boolean; report: FirstRunReport }
    expect(failing.show).toBe(true)
    expect(checkOf(failing.report, 'harness').hint).toContain('The last attempt failed: no network')

    // The cause is fixed outside worfy: nothing to fix, the screen stays closed.
    status = 'ok'
    const fixed = (await app.startup()) as { show: boolean; report: FirstRunReport }
    expect(fixed.show).toBe(false)
    expect(checkOf(fixed.report, 'harness')).toMatchObject({ status: 'ok', hint: '' })
  })

  // worfy-polish 452: "Couldn't check" of GitHub accounts does not stay until "Check again".
  it('GitHub accounts could not be checked: the screen stays closed, and the focus of a window asks gh again, over 5 minutes later', async () => {
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    vi.stubEnv('WORFY_GH', '')
    tools('gh')
    // HealthReports takes Date.now when it is made, so the clock is in place before the modules load.
    const real = Date.now
    let ahead = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead)
    try {
      const app = await handlers(() => 'ok', () => [{ id: 'gh-auth', group: 'GitHub', title: 'GitHub accounts', status: 'unknown', severity: 'non-critical', detail: "Couldn't check: gh did not answer within 15 s", hint: '', command: null, actions: [] }])
      expect(await app.startup()).toMatchObject({ show: false })
      const { healthReports, RECHECK_ON_FOCUS_MS } = await import('../../src/main/first-run/health-reports')
      const row = () => healthReports().current()?.checks.find((check) => check.id === 'gh-auth')
      await healthReports().focus()
      expect([row()?.status, calls()]).toEqual(['unknown', []])
      ahead = RECHECK_ON_FOCUS_MS + 1
      await healthReports().focus()
      expect(row()).toMatchObject({ status: 'ok', title: 'GitHub accounts', group: 'GitHub', detail: 'github.com: alice' })
      expect(calls()).toEqual(['gh auth status'])
    } finally {
      clock.mockRestore()
    }
  })

  it('a row the focus of a window made fail is one the closed screen showed: it does not open the screen at the next start (worfy-polish 452)', async () => {
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    vi.stubEnv('WORFY_GH', '')
    let status: CheckStatus = 'unknown'
    const real = Date.now
    let ahead = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead)
    try {
      const app = await handlers(() => 'ok', () => [{ id: 'gh-auth', group: 'GitHub', title: 'GitHub accounts', status, severity: 'critical', detail: '', hint: '', command: null, actions: [] }])
      expect(await app.startup()).toMatchObject({ show: false })
      const { healthReports, RECHECK_ON_FOCUS_MS } = await import('../../src/main/first-run/health-reports')
      ahead = RECHECK_ON_FOCUS_MS + 1
      // No gh on the PATH of this test: the row fails.
      await healthReports().focus()
      expect(healthReports().current()?.checks.map((check) => [check.id, check.status])).toEqual([['gh-auth', 'fail']])
      await app.close()
      status = 'fail'
      expect(await app.startup()).toMatchObject({ show: false })
    } finally {
      clock.mockRestore()
    }
  })

  it('the checks get every Claude Code account and the label of the first (worfy-polish 452)', async () => {
    const accounts = [{ settingsFile: join(root, 'work', 'settings.json'), account: 'work', label: 'Work' }]
    vi.doMock('../../src/main/harness/status-line-app', () => ({ limitsBridgeDeps: () => ({ settingsFile: join(claudeHome, 'settings.json'), bridge: null, source: null, platform: 'win32', label: 'Personal', accounts }) }))
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    await (await handlers(() => 'ok')).startup()
    expect(asked).toMatchObject({ limitsLabel: 'Personal', limitsAccounts: accounts })
  })

  // worfy-polish 452: the list of accounts was read once, when the actions were first used.
  it('"Set up…" of Limits from terminal takes the Claude Code accounts there are at the click, one added since the last action too', async () => {
    const bridge = join(root, 'statusline-bridge.mjs')
    writeFileSync(bridge, '// bridge\n')
    const work = join(root, 'work')
    mkdirSync(work)
    const limits = { settingsFile: join(claudeHome, 'settings.json'), bridge, source: null, platform: 'win32' as const, accounts: [] as { settingsFile: string; account: string; label: string }[] }
    vi.doMock('../../src/main/harness/status-line-app', () => ({ limitsBridgeDeps: () => ({ ...limits }) }))
    const app = await handlers(() => 'ok')
    const { dialog } = await import('electron')
    vi.spyOn(dialog, 'showMessageBox').mockResolvedValue({ response: 0, checkboxChecked: false })
    expect(await app.run({ action: 'limits-bridge' })).toMatchObject({ outcome: 'done' })
    limits.accounts = [{ settingsFile: join(work, 'settings.json'), account: 'work', label: 'Work' }]
    expect(await app.run({ action: 'limits-bridge' })).toMatchObject({ outcome: 'done' })
    expect(readFileSync(join(work, 'settings.json'), 'utf8')).toContain('--worfy-account work')
  })

  // worfy-polish 388: what is checked again while the checks run is newer than they are, at the start and after an action.
  describe('the Harness row checked again during the checks', () => {
    const harness = (status: CheckStatus, detail: string): Check => ({ id: 'harness', group: 'Harness', title: 'Harness', status, severity: 'critical', detail, hint: 'Update it', command: null, actions: [] })
    /** The handlers, with checks that read the row `old`; `meanwhile` runs once, while the checks after the action do. */
    async function world(meanwhile: () => void) {
      let next: (() => void) | null = null
      const app = await handlers(() => 'ok', () => {
        next?.()
        next = null
        return [harness('fail', 'old')]
      })
      const { healthReports } = await import('../../src/main/first-run/health-reports')
      return { app, health: healthReports(), arm: () => (next = meanwhile), row: () => healthReports().current()?.checks.find((check) => check.id === 'harness') }
    }

    it('the Harness installed while the checks of the start run: the report has the new answer', async () => {
      writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
      const w = await world(() => void w.health.recheckNow('harness', undefined, () => Promise.resolve(harness('ok', 'installed'))))
      w.arm()
      const started = (await w.app.startup()) as { show: boolean; report: FirstRunReport }
      expect(started.report.checks.map((check) => check.detail)).toEqual(['installed'])
      // The row the screen would show passes: nothing to open for (worfy-polish 466).
      expect(started.show).toBe(false)
    })

    it('a row that fails when it is checked again during the checks of the start opens the screen (worfy-polish 466)', async () => {
      writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
      const { healthReports } = await import('../../src/main/first-run/health-reports')
      const app = await handlers(() => 'ok', () => {
        void healthReports().recheckNow('harness', undefined, () => Promise.resolve(harness('fail', 'gone')))
        return [harness('ok', 'old')]
      })
      expect(await app.startup()).toMatchObject({ show: true, report: { checks: [{ detail: 'gone' }] } })
    })

    it('the Harness installed from the version popover during the checks after an action: the row keeps the new answer', async () => {
      const w = await world(() => void w.health.recheckNow('harness', undefined, () => Promise.resolve(harness('ok', 'installed'))))
      w.arm()
      const result = (await w.app.run({ action: 'harness-install' })) as { outcome: string; report: FirstRunReport }
      expect(result.outcome).toBe('failed')
      expect(checkOf(result.report, 'harness')).toMatchObject({ status: 'ok', detail: 'installed' })
      expect(w.row()).toMatchObject({ status: 'ok', detail: 'installed' })
    })

    it('a row checked again before those checks, while the action ran, gives way to them: the failure of the action shows', async () => {
      const w = await world(() => undefined)
      const { appInstaller } = await import('../../src/main/ipc/harness')
      vi.spyOn(appInstaller(), 'install').mockImplementation(async () => {
        await w.health.recheckNow('harness', undefined, () => Promise.resolve(harness('fail', 'after the install')))
        throw new Error('no network')
      })
      const result = (await w.app.run({ action: 'harness-install' })) as { report: FirstRunReport }
      expect(checkOf(result.report, 'harness')).toMatchObject({ status: 'fail', detail: 'old', hint: 'The last attempt failed: no network' })
    })

    it('"Sign in…" of the gh row checks nothing: it brings no old row back and clears no message', async () => {
      const w = await world(() => undefined)
      const { dialog } = await import('electron')
      vi.spyOn(dialog, 'showMessageBox').mockResolvedValue({ response: 0, checkboxChecked: false })
      await w.app.run({ action: 'harness-install' })
      await w.health.recheckNow('harness', undefined, () => Promise.resolve(harness('ok', 'installed')))
      w.health.reportFailure('codex-login', undefined, 'Codex is not signed in', 'Sign in to Codex')
      const result = (await w.app.run({ action: 'gh-login', projectName: 'alpha' })) as { outcome: string; report: FirstRunReport }
      expect(result.outcome).toBe('confirmed')
      expect(result.report.checks.map((check) => [check.id, check.detail])).toEqual([
        ['harness', 'installed'],
        ['codex-login', 'Codex is not signed in'],
      ])
    })
  })

  // worfy-update ticket 08, spec R9: the Update signals are a toast at the start, not this dialog.
  it('a new fail of "worfy version" or of the Harness behind this build does not open the screen; a new fail of git does', async () => {
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    // The rows as checks.ts makes them (the cases above): a failed "worfy version" and the Harness behind this build.
    const status = (state: HarnessStatus['state']): Promise<HarnessStatus> => Promise.resolve({ state, bundledVersion: BUNDLED_HARNESS, canInstall: true, pluginDir: join(harnessHome, 'plugin'), dependencies: [] })
    const real = await runChecks(
      deps(loginEnv(), {
        update: () => ({ snapshot: { ...emptyUpdateState(), enabled: true, checking: false, restartWhenIdle: false, available: { sha: '2222222', version: '0.4.0+2222222', quiet: false } }, version: '0.4.0+1111111' }),
        harness: () => status({ kind: 'outdated', from: '1.1.0+0000000', to: BUNDLED_HARNESS, sameVersion: false }),
      }),
    )
    const update = checkOf(real, 'worfy-update')
    const behind = checkOf(real, 'harness')
    expect([update.status, behind.status]).toEqual(['fail', 'fail'])
    let rows: Check[] = [update, behind]
    const app = await handlers(() => 'ok', () => rows)
    expect(await app.startup()).toMatchObject({ show: false })

    rows = [update, behind, { id: 'git', group: 'Command-line tools', title: 'git', status: 'fail', severity: 'critical', detail: 'not found', hint: '', command: null, actions: [] }]
    expect(await app.startup()).toMatchObject({ show: true })
  })

  // worfy-auth-check ticket 03, Q7: First run is for setting the Machine up; a later break of a
  // Project or one a feature reports is told by the Health check icon.
  it('a row of a Project and a row of a feature\'s message in fail do not open the screen at start; a new fail of git does', async () => {
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    const access: Check = { id: 'github-access', group: 'Projects', title: 'GitHub access', status: 'fail', severity: 'critical', project: { id: 'alpha-0000000a', name: 'alpha' }, detail: 'no access', hint: '', command: null, actions: [] }
    const git: Check = { id: 'git', group: 'Command-line tools', title: 'git', status: 'fail', severity: 'critical', detail: 'not found', hint: '', command: null, actions: [] }
    let rows: Check[] = [access]
    const app = await handlers(() => 'ok', () => rows)
    const { healthReports } = await import('../../src/main/first-run/health-reports')
    healthReports().reportFailure('linked-machine', undefined, 'The certificate of "studio" changed', 'Link it again by its code')
    const started = (await app.startup()) as { show: boolean; report: FirstRunReport }
    expect(started.show).toBe(false)
    expect(started.report.checks.map((check) => [check.id, check.status, check.opensFirstRun])).toEqual([
      ['github-access', 'fail', false],
      ['linked-machine', 'fail', false],
    ])
    // Closing writes neither of them into the mark.
    await app.close()
    expect(JSON.parse(readFileSync(join(data, 'first-run.json'), 'utf8'))).toMatchObject({ failing: [] })

    rows = [access, git]
    expect(await app.startup()).toMatchObject({ show: true })
  })

  it('a row checked over the network is not in the report the start decides by: it comes after, in the event', async () => {
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    const app = await handlers(() => 'ok')
    const { healthReports } = await import('../../src/main/first-run/health-reports')
    let answer: (rows: Check[]) => void = () => undefined
    let asked = 0
    healthReports().registerNetworkRows(
      () =>
        new Promise<Check[]>((resolve) => {
          asked += 1
          answer = resolve
        }),
    )
    const events: FirstRunReport[] = []
    healthReports().subscribe((report) => events.push(report))

    const started = (await app.startup()) as { show: boolean; report: FirstRunReport }
    // The start answered while the network row was still being checked.
    expect(asked).toBe(1)
    expect(started).toMatchObject({ show: false })
    expect(started.report.checks.map((check) => check.id)).toEqual(['harness'])

    // A fail the network brings, even one not marked, comes after and opens nothing.
    answer([{ id: 'gh-auth', group: 'GitHub', title: 'GitHub accounts', status: 'fail', severity: 'critical', detail: 'the token does not work', hint: '', command: null, actions: [] }])
    await vi.waitFor(() => expect(events.at(-1)?.checks.map((check) => [check.id, check.opensFirstRun])).toEqual([['harness', undefined], ['gh-auth', false]]))
    await app.close()
    expect(JSON.parse(readFileSync(join(data, 'first-run.json'), 'utf8'))).toMatchObject({ failing: [] })
  })

  // Review of PR #1129: the mark keeps only the fails that open the screen, so a lagging Harness
  // closed with the dialog does not hide its later not-installed or error from the start.
  it('closed while the Harness lags: the mark leaves it out, and the Harness not installed later opens the screen', async () => {
    const status = (state: HarnessStatus['state']): Promise<HarnessStatus> => Promise.resolve({ state, bundledVersion: BUNDLED_HARNESS, canInstall: true, pluginDir: join(harnessHome, 'plugin'), dependencies: [] })
    const rowsWith = async (state: HarnessStatus['state']): Promise<Check[]> => {
      const real = await runChecks(
        deps(loginEnv(), {
          update: () => ({ snapshot: { ...emptyUpdateState(), enabled: true, checking: false, restartWhenIdle: false, available: { sha: '2222222', version: '0.4.0+2222222', quiet: false } }, version: '0.4.0+1111111' }),
          harness: () => status(state),
        }),
      )
      return [checkOf(real, 'worfy-update'), checkOf(real, 'harness')]
    }
    const git: Check = { id: 'git', group: 'Command-line tools', title: 'git', status: 'fail', severity: 'critical', detail: 'not found', hint: '', command: null, actions: [] }
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    let rows: Check[] = [...(await rowsWith({ kind: 'outdated', from: '1.1.0+0000000', to: BUNDLED_HARNESS, sameVersion: false })), git]
    const app = await handlers(() => 'ok', () => rows)
    // git opens the screen; the user closes it with the Harness behind and worfy version failing.
    expect(await app.startup()).toMatchObject({ show: true })
    await app.close()
    expect(JSON.parse(readFileSync(join(data, 'first-run.json'), 'utf8'))).toMatchObject({ failing: ['git'] })

    rows = [...(await rowsWith({ kind: 'not-installed' })), git]
    expect(checkOf({ checks: rows, checkedAt: '' }, 'harness')).toMatchObject({ status: 'fail', detail: 'not installed' })
    expect(await app.startup()).toMatchObject({ show: true })
  })

  // mutation-2026-12-13-r4 ticket 09: only a fail that is new since the screen was closed opens it.
  it('a fail the user already saw and closed does not open the screen again; the same fail not in the mark does', async () => {
    const app = await handlers(() => 'fail')
    // The screen was closed with the Harness row in fail: the mark remembers it.
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: ['harness'] })}\n`)
    const seen = (await app.startup()) as { show: boolean; report: FirstRunReport }
    expect(checkOf(seen.report, 'harness')).toMatchObject({ status: 'fail' })
    expect(checkOf(seen.report, 'harness').opensFirstRun).not.toBe(false)
    expect(seen.show).toBe(false)

    // The same row, closed while nothing failed: the fail is new, and the screen opens.
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    expect(await app.startup()).toMatchObject({ show: true })
  })
})

describe('askAccount: the Claude Code query of the sign-in check', () => {
  const SIGNED_IN = { subscriptionType: 'max', email: 'alice@example.com' }
  /** A query whose answer the test gives when it wants; counts its closes. */
  function query(): AccountQuery & { closes: number; answer: (info: typeof SIGNED_IN) => void; fail: (error: Error) => void } {
    let resolve: (info: typeof SIGNED_IN) => void = () => undefined
    let reject: (error: Error) => void = () => undefined
    const answered = new Promise<typeof SIGNED_IN>((yes, no) => {
      resolve = yes
      reject = no
    })
    const handle = {
      closes: 0,
      accountInfo: () => answered,
      close: () => {
        handle.closes += 1
      },
      answer: (info: typeof SIGNED_IN) => resolve(info),
      fail: (error: Error) => reject(error),
    }
    return handle
  }
  const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('answers and closes the query once', async () => {
    const q = query()
    const asked = askAccount(() => Promise.resolve(q), 1000)
    q.answer(SIGNED_IN)
    expect(await asked).toEqual(SIGNED_IN)
    expect(q.closes).toBe(1)
  })

  it('a query that never answers is closed at the timeout, once; its late answer changes nothing', async () => {
    const q = query()
    await expect(askAccount(() => Promise.resolve(q), 30)).rejects.toThrow(/did not answer within/)
    expect(q.closes).toBe(1)
    q.answer(SIGNED_IN)
    await tick(10)
    expect(q.closes).toBe(1)
  })

  it('a late error after the timeout goes nowhere, and the query is not closed twice', async () => {
    const q = query()
    await expect(askAccount(() => Promise.resolve(q), 30)).rejects.toThrow(/did not answer within/)
    q.fail(new Error('Claude Code exited'))
    await tick(10)
    expect(q.closes).toBe(1)
  })

  it('an error of accountInfo() rejects with it and closes the query once', async () => {
    const q = query()
    const asked = askAccount(() => Promise.resolve(q), 1000)
    q.fail(new Error('Claude Code exited with code 1'))
    await expect(asked).rejects.toThrow('Claude Code exited with code 1')
    expect(q.closes).toBe(1)
  })

  it('a query that starts only after the timeout is closed as soon as it is there', async () => {
    const q = query()
    let started: (handle: AccountQuery) => void = () => undefined
    const asked = askAccount(() => new Promise<AccountQuery>((resolve) => (started = resolve)), 30)
    await expect(asked).rejects.toThrow(/did not answer within/)
    expect(q.closes).toBe(0)
    started(q)
    await tick(10)
    expect(q.closes).toBe(1)
  })
})

// worfy-harness-standalone ticket 07: harness/bin/machine-check, the check of the machine without the
// app, prints the rows of this screen for the tools it checks. Both run on the same stand-ins and the
// same environment, on this machine's system, and every line of the script must be the screen's: the
// title, the detail, the hint and the command. Two differences are the script's by design. Its tools
// are those of the shell it runs in, so its "not found on the PATH" has no "of the login shell". And
// Claude Code in the terminal: the app runs its own copy, so an old or missing one only warns there and
// its hint says worfy is not blocked; the Harness without the app runs on that terminal one, so the
// script fails the row with its own hint — the detail and the command stay the screen's.
describe('harness/bin/machine-check prints the lines of these checks', () => {
  const MACHINE_CHECK = join(REPO, 'harness', 'bin', 'machine-check')
  /** The oldest Claude Code machine-check takes: the one the GitHub channel of the Harness was checked on. */
  const OLDEST_CLAUDE = '2.1.332'
  const IDS: readonly CheckId[] = ['claude-version', 'git', 'git-bash', 'gh', 'node', 'jq', 'gh-auth']
  interface Line {
    status: string
    title: string
    detail: string
    hint: string
    command: string | null
  }

  /** The rows of machine-check's output: `<status> <title>: <detail>`, then an indented hint and `run: <command>`, up to the blank line. */
  function scriptRows(stdout: string): Line[] {
    const rows: Line[] = []
    for (const line of stdout.split(/\r?\n/u)) {
      if (line === '') break
      const head = /^(ok|warn|fail|unknown) +([^:]+): (.*)$/u.exec(line)
      if (head !== null) {
        rows.push({ status: head[1] ?? '', title: head[2] ?? '', detail: head[3] ?? '', hint: '', command: null })
        continue
      }
      const last = rows.at(-1)
      if (last === undefined) throw new Error(`a line before the first row: ${line}`)
      const text = line.trim()
      if (text.startsWith('run: ')) last.command = text.slice('run: '.length)
      else last.hint = text
    }
    return rows
  }

  /** What a scripted stand-in answers to one call. */
  interface Answer {
    stdout?: string
    stderr?: string
    code: number
  }
  type Answers = Record<string, Answer>

  /**
   * Puts the stand-in `name` on the PATH that answers each call from `answers`, keyed by its arguments
   * (`--version`, `auth status`); another call exits 2. A Node script, started by a `/bin/sh` file
   * (a `.cmd` one on Windows) with the tests' node, so it runs with the PATH left to the checks.
   */
  function scriptedTool(name: string, answers: Answers): void {
    const script = join(root, `${name}-scripted.mjs`)
    writeFileSync(
      script,
      [
        `const answer = ${JSON.stringify(answers)}[process.argv.slice(2).join(' ')]`,
        "if (answer === undefined) { process.stderr.write('scripted stand-in: unsupported\\n'); process.exitCode = 2 }",
        "else { process.stdout.write(answer.stdout ?? ''); process.stderr.write(answer.stderr ?? ''); process.exitCode = answer.code }",
        '',
      ].join('\n'),
    )
    if (WINDOWS) {
      writeFileSync(join(bin, `${name}.cmd`), `@"${NODE}" "${script}" %*\r\n`)
    } else {
      writeFileSync(join(bin, name), `#!/bin/sh\nexec "${NODE}" "${script}" "$@"\n`)
      chmodSync(join(bin, name), 0o755)
    }
  }

  const GH_VERSION: Answer = { stdout: 'gh version 2.62.0 (2024-11-14)\n', code: 0 }
  /** gh whose `auth status` prints `text` and exits `code`. */
  const ghStatus = (text: string, code: number): Answers => ({ '--version': GH_VERSION, 'auth status': { stdout: text, code } })

  const cases: { name: string; tools: string[]; env?: Record<string, string>; scripted?: Record<string, Answers> }[] = [
    { name: 'every tool, gh signed in', tools: ALL_TOOLS },
    { name: 'without jq', tools: ['claude', 'gh', 'node', 'git'] },
    { name: 'without gh', tools: ['claude', 'node', 'jq', 'git'] },
    { name: 'without git', tools: ['claude', 'gh', 'node', 'jq'] },
    { name: 'without node', tools: ['claude', 'gh', 'jq', 'git'] },
    { name: 'node 20', tools: ALL_TOOLS, env: { FAKE_NODE_VERSION: '20.11.0' } },
    { name: 'gh not signed in', tools: ALL_TOOLS, env: { FAKE_GH_ACCOUNT: '' } },
    { name: 'an older Claude Code', tools: ALL_TOOLS, env: { FAKE_CLAUDE_VERSION: '2.1.300' } },
    { name: 'without Claude Code', tools: ['gh', 'node', 'jq', 'git'] },
    {
      name: 'a working GH_TOKEN over a stored account',
      tools: ALL_TOOLS,
      scripted: {
        gh: ghStatus(
          'github.com\n  ✓ Logged in to github.com account alice (GH_TOKEN)\n  - Active account: true\n  ✓ Logged in to github.com account bob (keyring)\n  - Active account: false\n',
          0,
        ),
      },
    },
    {
      name: 'a GH_TOKEN that does not work, over a stored account',
      tools: ALL_TOOLS,
      scripted: {
        gh: ghStatus(
          'github.com\n  X Failed to log in to github.com using token (GH_TOKEN)\n  - Active account: true\n  - The token in GH_TOKEN is invalid.\n  ✓ Logged in to github.com account bob (keyring)\n  - Active account: false\n',
          1,
        ),
      },
    },
    { name: 'GitHub did not answer in time for GH_TOKEN', tools: ALL_TOOLS, scripted: { gh: ghStatus('github.com\n  X Timeout trying to log in to github.com using token (GH_TOKEN)\n  - Active account: true\n', 1) } },
    {
      name: "the token of gh's active account does not work",
      tools: ALL_TOOLS,
      scripted: { gh: ghStatus('github.com\n  X Failed to log in to github.com account alice (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n', 1) },
    },
    { name: "GitHub did not answer in time for gh's active account", tools: ALL_TOOLS, scripted: { gh: ghStatus('github.com\n  X Timeout trying to log in to github.com account alice (keyring)\n  - Active account: true\n', 1) } },
    { name: 'jq --version exits 3', tools: ALL_TOOLS, scripted: { jq: { '--version': { stderr: 'jq: error: cannot load its library\n', code: 3 } } } },
    { name: 'git without the Command Line Tools of macOS', tools: ALL_TOOLS, scripted: { git: { '--version': { stderr: 'xcode-select: note: No developer tools were found, requesting install.\n', code: 1 } } } },
    { name: 'git stopped by the license of Xcode', tools: ALL_TOOLS, scripted: { git: { '--version': { stderr: XCODE_LICENSE, code: 69 } } } },
    { name: 'node --version exits 3', tools: ALL_TOOLS, scripted: { node: { '--version': { stderr: 'node: bad option\n', code: 3 } } } },
    { name: 'claude --version prints no version', tools: ALL_TOOLS, scripted: { claude: { '--version': { stdout: 'Claude Code\n', code: 0 } } } },
    { name: 'claude --version exits 1', tools: ALL_TOOLS, scripted: { claude: { '--version': { stderr: 'claude: cannot start\n', code: 1 } } } },
  ]

  it.each(cases)('$name: the same lines as the screen', async ({ name, tools: names, env: extra, scripted = {} }) => {
    tools(...names.filter((each) => !(each in scripted)))
    for (const [each, answers] of Object.entries(scripted)) scriptedTool(each, answers)
    const env = loginEnv({ FAKE_CLAUDE_VERSION: OLDEST_CLAUDE, ...extra })
    const system = { platform: process.platform, release: osRelease(), arch: osArch() }
    const report = await runChecks(deps(env, { system, bundledClaudeCodeVersion: OLDEST_CLAUDE }))
    const screen = IDS.flatMap((id) => report.checks.filter((check) => check.id === id)).map(({ status, title, detail, hint, command }) => ({
      status,
      title,
      detail: detail.replace('not found on the PATH of the login shell', 'not found on the PATH'),
      hint,
      command,
    }))
    const run = spawnSync(NODE, [MACHINE_CHECK], { cwd: root, env, encoding: 'utf8', timeout: ms(60_000) })
    expect(run.stderr).toBe('')
    const script = scriptRows(run.stdout)
    expect(script.map((row) => row.title)).toEqual(screen.map((row) => row.title))
    for (const [index, row] of script.entries()) {
      const want = screen[index]
      if (want === undefined) throw new Error(`no row ${row.title} on the screen`)
      if (want.title === 'Claude Code in the terminal') {
        expect({ detail: row.detail, command: row.command }).toEqual({ detail: want.detail, command: want.command })
        expect(row.status).toBe(want.status === 'ok' ? 'ok' : 'fail')
      } else {
        expect(row).toEqual(want)
      }
    }
    expect(run.status).toBe(script.some((row) => row.status === 'fail' || row.status === 'unknown') ? 1 : 0)
    // A row that could not be checked makes the machine not ready, as a failed one does.
    if (name.includes('did not answer in time')) expect([script.find((row) => row.title === 'GitHub accounts')?.status, run.status]).toEqual(['unknown', 1])
  })

  it('gh auth status, git, gh, node and jq gave no answer in time: the same lines as the screen, no sign-in and no install asked for (worfy-polish 452)', async () => {
    tools(...ALL_TOOLS)
    // The 15 s of machine-check are not waited out: spawnSync answers its own timeout for those calls.
    const patch = join(root, 'silent-tools.cjs')
    writeFileSync(
      patch,
      [
        "const child = require('node:child_process')",
        'const real = child.spawnSync',
        // On Windows the command is one line for cmd.exe: "C:\\…\\git.cmd" --version.
        String.raw`const silent = /(?:^|[\\/"])(?:gh(?:\.cmd"?)? auth status|(?:git|gh|node|jq)(?:\.cmd"?)? --version)$/`,
        'child.spawnSync = (file, args, options) =>',
        "  silent.test([file, ...args].join(' ')) ? { error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, stdout: '', stderr: '' } : real(file, args, options)",
        '',
      ].join('\n'),
    )
    const run = spawnSync(NODE, ['--require', patch, MACHINE_CHECK], { cwd: root, env: loginEnv({ FAKE_CLAUDE_VERSION: OLDEST_CLAUDE }), encoding: 'utf8', timeout: ms(60_000) })
    expect(run.stderr).toBe('')
    const unknown = scriptRows(run.stdout).filter((row) => row.status !== 'ok' && row.title !== 'Git Bash')
    expect(unknown.at(-1)?.title).toBe('GitHub accounts')
    expect(unknown).toEqual(
      ['git', 'gh', 'node', 'jq', 'gh'].map((name, index) => ({
        status: WINDOWS && name === 'jq' ? 'warn' : 'unknown',
        title: unknown[index]?.title,
        detail: `Couldn't check: ${name} did not answer within 15 s`,
        hint: WINDOWS && name === 'jq' ? JQ_OPTIONAL : '',
        command: null,
      })),
    )
    expect(run.status).toBe(1)
  })

  it('on Windows a jq that gave no answer only warns: the machine is ready, as without jq (worfy-polish 452)', () => {
    // A Windows on any machine: its platform, the programs of C:\tools and their answers come from here.
    const patch = join(root, 'windows.cjs')
    writeFileSync(
      patch,
      [
        "Object.defineProperty(process, 'platform', { value: 'win32' })",
        "const fs = require('node:fs')",
        'const real = fs.existsSync',
        String.raw`fs.existsSync = (file) => String(file).startsWith('C:\\') || real(file)`,
        "const answers = { claude: process.env.FAKE_CLAUDE_VERSION, git: 'git version 2.45.1', gh: 'gh version 2.60.0', node: 'v24.0.0' }",
        "require('node:child_process').spawnSync = (file, args) => {",
        String.raw`  const line = [file, ...args].join(' ')`,
        String.raw`  const name = /(\w+)\.exe /.exec(line)?.[1]`,
        "  if (name === 'jq') return { error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, stdout: '', stderr: '' }",
        String.raw`  if (line.endsWith('auth status')) return { status: 0, stdout: 'github.com\n  ✓ Logged in to github.com account alice (keyring)\n  - Active account: true\n', stderr: '' }`,
        "  return { status: 0, stdout: answers[name] + '\\n', stderr: '' }",
        '}',
        '',
      ].join('\n'),
    )
    const env = { ...loginEnv({ FAKE_CLAUDE_VERSION: OLDEST_CLAUDE }), PATH: 'C:\\tools', PATHEXT: '.EXE', CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Git\\bin\\bash.exe' }
    const run = spawnSync(NODE, ['--require', patch, MACHINE_CHECK], { cwd: root, env, encoding: 'utf8', timeout: ms(60_000) })
    expect(run.stderr).toBe('')
    expect(scriptRows(run.stdout).filter((row) => row.status !== 'ok')).toEqual([{ status: 'warn', title: 'jq', detail: "Couldn't check: jq did not answer within 15 s", hint: JQ_OPTIONAL, command: null }])
    expect(run.status).toBe(0)
  })
})

// worfy-accounts ticket 10: a sign-in row per Vendor account, critical only while a Project in the list uses it, and
// «MCP sign-ins shared with other accounts» for each Codex folder that keeps them in the system keychain. Invented
// accounts of example.com in fixture folders; nothing signs in and no Vendor process starts.
describe('the Vendor account rows of Health check', () => {
  const account = (id: string, vendor: VendorAccount['vendor'], label: string | null, folder: string | null): VendorAccount => ({ id, vendor, label, folder, signIn: null, addedAt: folder === null ? null : '2026-12-09T08:00:00.000Z' })
  const signedIn = (email: string, plan: string | null = 'max'): AccountSignInState => ({ signedIn: true, signIn: { email, organization: 'Example Org' }, plan })
  const signedOut: AccountSignInState = { signedIn: false, signIn: null, plan: null }

  function accountDeps(accounts: VendorAccount[], used: string[], states: Record<string, AccountSignInState | Error>, firstCodexFolder = join(root, 'codex-first')): AccountCheckDeps {
    return {
      accounts: () => accounts,
      inUse: () => Promise.resolve(new Set(used)),
      signIn: (each) => {
        const state = states[each.id]
        if (state === undefined) return Promise.reject(new Error(`no fixture state for ${each.id}`))
        return state instanceof Error ? Promise.reject(state) : Promise.resolve(state)
      },
      firstCodexFolder: () => Promise.resolve(firstCodexFolder),
    }
  }

  it('with one account per Vendor there is no account row and the first sign-in stays critical', async () => {
    const rows = await accountRows(accountDeps([account('claude-first', 'claude', null, null), account('codex-first', 'codex', null, null)], [], {}))
    expect(rows).toEqual([])
    expect(await claudeFirstAccountUse(accountDeps([account('claude-first', 'claude', null, null)], [], {}))).toBeNull()
  })

  it('a row per added account: critical only while a Project in the list uses it; Sign in… opens its Terminal', async () => {
    const work = join(root, 'claude-work')
    const spare = join(root, 'claude-spare')
    const accounts = [account('claude-first', 'claude', 'Personal', null), account('work0001', 'claude', 'Work', work), account('spare001', 'claude', 'Spare', spare)]
    const rows = await accountRows(accountDeps(accounts, ['claude-first', 'work0001'], { work0001: signedOut, spare001: signedOut }))
    expect(rows.map((row) => [row.id, row.group, row.title, row.subject, row.status, row.severity])).toEqual([
      ['account-login', 'Claude Code', 'Sign-in · Work', { id: 'work0001', label: 'Work' }, 'fail', 'critical'],
      ['account-login', 'Claude Code', 'Sign-in · Spare', { id: 'spare001', label: 'Spare' }, 'fail', 'non-critical'],
    ])
    for (const row of rows) {
      expect(row.actions).toEqual([{ id: 'account-sign-in', label: 'Sign in…', account: row.subject?.id }])
      expect(row.opensFirstRun).toBe(false)
      expect(checkSchema.parse(row)).toEqual(row)
    }
  })

  it('a signed-in account is ok with its e-mail and plan; one that cannot be read is unknown, never critical', async () => {
    const accounts = [account('claude-first', 'claude', 'Personal', null), account('work0001', 'claude', 'Work', join(root, 'claude-work')), account('cdxwork1', 'codex', 'Work', join(root, 'codex-work'))]
    const rows = await accountRows(accountDeps(accounts, ['work0001', 'cdxwork1'], { work0001: signedIn('work@example.com'), cdxwork1: new Error('the app-server did not start') }))
    expect(rows.map((row) => [row.subject?.id, row.status, row.severity, row.detail])).toEqual([
      ['work0001', 'ok', 'critical', 'work@example.com · Example Org · max'],
      ['cdxwork1', 'unknown', 'non-critical', "Couldn't check: the app-server did not start"],
    ])
    expect(rows[1]?.group).toBe('Codex')
  })

  it('a Codex account is never critical (owner\'s decision Q11), even while a Project uses it', async () => {
    const accounts = [account('codex-first', 'codex', 'Personal', null), account('cdxwork1', 'codex', 'Work', join(root, 'codex-work'))]
    const rows = await accountRows(accountDeps(accounts, ['cdxwork1'], { cdxwork1: signedOut }))
    expect(rows.find((row) => row.id === 'account-login')).toMatchObject({ status: 'fail', severity: 'non-critical' })
  })

  it('the first Claude Code account: its label in the title, non-critical while no Project in the list uses it', async () => {
    tools(...ALL_TOOLS)
    const accounts = [account('claude-first', 'claude', 'Personal', null), account('work0001', 'claude', 'Work', join(root, 'claude-work'))]
    const unused = await claudeFirstAccountUse(accountDeps(accounts, ['work0001'], {}))
    expect(unused).toEqual({ label: 'Personal', inUse: false })
    const signedOutFirst = { accountInfo: () => Promise.resolve({ tokenSource: 'none' }) }
    const report = await runChecks(deps(loginEnv(), { ...signedOutFirst, claudeAccountUse: () => Promise.resolve(unused) }))
    expect(checkOf(report, 'claude-login')).toMatchObject({ title: 'Sign-in · Personal', status: 'fail', severity: 'non-critical' })
    const used = await runChecks(deps(loginEnv(), { ...signedOutFirst, claudeAccountUse: () => claudeFirstAccountUse(accountDeps(accounts, ['claude-first'], {})) }))
    expect(checkOf(used, 'claude-login')).toMatchObject({ title: 'Sign-in · Personal', severity: 'critical' })
  })

  it('MCP sign-ins: a row with Fix for each Codex folder without the file store, only while Codex has two accounts', async () => {
    const first = join(root, 'codex-first')
    const connected = join(root, 'codex-connected')
    const made = join(root, 'codex-made')
    for (const folder of [first, connected, made]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(first, 'config.toml'), 'model = "gpt-5"\n')
    writeFileSync(join(made, 'config.toml'), `${CODEX_MCP_OAUTH_FILE_STORE}\n`)
    const accounts = [account('codex-first', 'codex', 'Personal', null), account('cdxconn1', 'codex', 'Old', connected), account('cdxmade1', 'codex', 'New', made)]
    const states = { cdxconn1: signedIn('old@example.com', 'plus'), cdxmade1: signedIn('new@example.com', 'plus') }
    const rows = (await accountRows(accountDeps(accounts, [], states, first))).filter((row) => row.id === 'codex-mcp-login')
    expect(rows.map((row) => [row.group, row.subject, row.status, row.severity, row.actions])).toEqual([
      ['Codex', { id: 'codex-first', label: 'Personal' }, 'warn', 'non-critical', [{ id: 'codex-mcp-file', label: 'Fix', safe: true, account: 'codex-first' }]],
      ['Codex', { id: 'cdxconn1', label: 'Old' }, 'warn', 'non-critical', [{ id: 'codex-mcp-file', label: 'Fix', safe: true, account: 'cdxconn1' }]],
    ])
    for (const row of rows) expect(checkState(row)).toBe('fixable')
    // Exactly two Codex accounts already share the keychain.
    const two = (await accountRows(accountDeps(accounts.slice(0, 2), [], states, first))).filter((row) => row.id === 'codex-mcp-login')
    expect(two.map((row) => row.subject?.id)).toEqual(['codex-first', 'cdxconn1'])
    // One Codex account: nothing is shared with another, no row.
    expect(await accountRows(accountDeps([account('codex-first', 'codex', null, null)], [], {}, first))).toEqual([])
  })

  it('the Fix writes the line at the top level of config.toml and keeps every other line; a second run changes nothing', async () => {
    const folder = join(root, 'codex-fix')
    mkdirSync(folder)
    const before = 'model = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n'
    writeFileSync(join(folder, 'config.toml'), before)
    await useCodexMcpFileStore(folder)
    const after = readFileSync(join(folder, 'config.toml'), 'utf8')
    expect(after).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\n${before}`)
    expect(codexMcpStoreIsFile(after)).toBe(true)
    await useCodexMcpFileStore(folder)
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe(after)
    // Another value of the key is replaced in its place; the key inside a table is not the top level's.
    expect(withCodexMcpFileStore('mcp_oauth_credentials_store = "keyring"\nmodel = "x"\n')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "x"\n`)
    expect(codexMcpStoreIsFile('[profiles.work]\nmcp_oauth_credentials_store = "file"\n')).toBe(false)
    expect(readdirSync(folder)).toEqual(['config.toml'])
  })

  // worfy-polish ticket 357: a config.toml kept in a folder of dotfiles.
  it('the Fix of a config.toml that is a link writes the file it leads to; the link and the permissions stay', async (context) => {
    const folder = join(root, 'codex-linked')
    const dotfiles = join(root, 'dotfiles')
    mkdirSync(folder)
    mkdirSync(dotfiles)
    const real = join(dotfiles, 'codex.toml')
    writeFileSync(real, 'model = "gpt-5"\n')
    chmodSync(real, 0o600)
    const file = join(folder, 'config.toml')
    try {
      symlinkSync(real, file, 'file')
    } catch (error) {
      // On Windows a user without Developer Mode may not create symlinks.
      context.skip(`this user cannot create a symlink: ${error instanceof Error ? error.message : String(error)}`)
    }
    await useCodexMcpFileStore(folder)
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "gpt-5"\n`)
    // Windows has no such permission bits: every file reads as 0666 there.
    if (process.platform !== 'win32') expect(statSync(real).mode & 0o777).toBe(0o600)
    // No temporary file is left on either side.
    expect([readdirSync(folder), readdirSync(dotfiles)]).toEqual([['config.toml'], ['codex.toml']])
  })

  it('the Fix of a link that leads to no file is refused, and the link stays', async (context) => {
    const folder = join(root, 'codex-dangling')
    mkdirSync(folder)
    const file = join(folder, 'config.toml')
    try {
      symlinkSync(join(root, 'nothing-here.toml'), file, 'file')
    } catch (error) {
      context.skip(`this user cannot create a symlink: ${error instanceof Error ? error.message : String(error)}`)
    }
    await expect(useCodexMcpFileStore(folder)).rejects.toThrow('config.toml of the Codex folder is a link to a file that is not there')
    expect(lstatSync(file).isSymbolicLink()).toBe(true)
    expect(readdirSync(folder)).toEqual(['config.toml'])
  })

  it.skipIf(process.platform === 'win32')('the Fix keeps the permissions of a plain config.toml, whatever the umask', async () => {
    const folder = join(root, 'codex-mode')
    mkdirSync(folder)
    const file = join(folder, 'config.toml')
    for (const mode of [0o600, 0o666]) {
      writeFileSync(file, 'model = "gpt-5"\n')
      chmodSync(file, mode)
      await useCodexMcpFileStore(folder)
      expect(statSync(file).mode & 0o777).toBe(mode)
    }
  })

  it('the Fix writes a config.toml where there is none', async () => {
    const folder = join(root, 'codex-empty')
    mkdirSync(folder)
    await useCodexMcpFileStore(folder)
    expect(readFileSync(join(folder, 'config.toml'), 'utf8')).toBe(`${CODEX_MCP_OAUTH_FILE_STORE}\n`)
  })

  it.each([
    ['no such key', 'model = "x"\r\n\r\n[a]\r\n', `${CODEX_MCP_OAUTH_FILE_STORE}\r\nmodel = "x"\r\n\r\n[a]\r\n`],
    ['another value of the key', 'model = "x"\r\nmcp_oauth_credentials_store = "keyring"\r\n[a]\r\n', `model = "x"\r\n${CODEX_MCP_OAUTH_FILE_STORE}\r\n[a]\r\n`],
  ])('the Fix of a file with CRLF and %s keeps its line endings and sets the key once', (_name, before, after) => {
    expect(withCodexMcpFileStore(before)).toBe(after)
    expect(withCodexMcpFileStore(after)).toBe(after)
  })

  const BOM = '\uFEFF'
  it.each([
    ['no such key', 'model = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n', `${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "gpt-5"\n\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n`],
    ['another value of the key on its first line', 'mcp_oauth_credentials_store = "keyring"\nmodel = "x"\n', `${CODEX_MCP_OAUTH_FILE_STORE}\nmodel = "x"\n`],
    ['a table on its first line', '[profiles.work]\nmcp_oauth_credentials_store = "keyring"\n', `${CODEX_MCP_OAUTH_FILE_STORE}\n[profiles.work]\nmcp_oauth_credentials_store = "keyring"\n`],
    ['nothing else', '', `${CODEX_MCP_OAUTH_FILE_STORE}\n`],
    ['CRLF and no such key', 'model = "gpt-5"\r\n', `${CODEX_MCP_OAUTH_FILE_STORE}\r\nmodel = "gpt-5"\r\n`],
    ['CRLF and another value of the key', 'mcp_oauth_credentials_store = "keyring"\r\nmodel = "x"\r\n', `${CODEX_MCP_OAUTH_FILE_STORE}\r\nmodel = "x"\r\n`],
  ])('the Fix keeps the BOM of a file with %s first and single; a second run changes nothing', async (_name, before, after) => {
    const folder = join(root, 'codex-bom')
    mkdirSync(folder)
    const file = join(folder, 'config.toml')
    writeFileSync(file, `${BOM}${before}`)
    await useCodexMcpFileStore(folder)
    expect(readFileSync(file, 'utf8')).toBe(`${BOM}${after}`)
    expect(codexMcpStoreIsFile(readFileSync(file, 'utf8'))).toBe(true)
    await useCodexMcpFileStore(folder)
    expect(readFileSync(file, 'utf8')).toBe(`${BOM}${after}`)
  })
})
