// What harness-migrate.test.ts and harness-migrate-boundaries.test.ts both need: the sandbox each
// test runs in, and the helpers that build a plan, choose its rows and read the result. It is not a
// test file. The tests were split in two for worfy-windows ticket 28: the gate warns about a file
// longer than 1000 lines.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, relative, sep } from 'node:path'
import { afterAll, afterEach, beforeEach } from 'vitest'
import type { HarnessState } from '../../src/shared/ipc/harness'
import type { MigrationChoice, MigrationPlan, MigrationSelection } from '../../src/shared/ipc/harness-migration'
import type { ApplyOptions } from '../../src/main/harness/migrate/apply'
import { copyLegacyFixture, SANDBOX_GIT_IDENTITY } from '../claude-home-legacy'
import { NO_GIT_MAINTENANCE } from '../git-env'
import { NODE } from '../harness-node'
import { removeTestTree } from '../remove'
import { shellStub } from '../shell-stub'
import { buildPlan, hookRecords, type PlanOptions } from '../../src/main/harness/migrate/plan'
import { ms } from '../time-scale'

export const REPO = join(__dirname, '..', '..')
const INSTALLED: HarnessState = { kind: 'installed', version: '0.2.0+aaaaaaa', enabled: true }

/** The body of the stand-in claude (test/shell-stub.ts): its arguments, a line a call, in $STUB_CLAUDE_LOG. */
const STUB = [`printf '%s\\n' "$*" >> "$STUB_CLAUDE_LOG"`, 'exit 0']

interface Sandbox {
  root: string
  home: string
  claudeHome: string
  harnessHome: string
  pluginDir: string
  claudeJson: string
  repos: { worfy: string; bazaar: string; acmeServer: string; acme: string }
  stubDir: string
  stubLog: string
  /** HOME, CLAUDE_CONFIG_DIR, HARNESS_HOME of the sandbox; git identity; GIT_CONFIG_NOSYSTEM. */
  env: NodeJS.ProcessEnv
}

// The sandbox of the test that is running. makeSandbox sets it; a file that imports it reads the
// value of that moment.
export let sandbox: Sandbox


/**
 * `timeout` (ms) ends a command that does not return: its status is then null, and the test fails instead of hanging.
 * `killSignal` is the signal sent then (SIGTERM by default); a command that handles SIGTERM itself needs SIGKILL.
 */
export function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string; timeout?: number; killSignal?: NodeJS.Signals } = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: 'utf8', cwd: options.cwd, env: options.env ?? sandbox.env, input: options.input ?? '', timeout: options.timeout, killSignal: options.killSignal })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

export function git(dir: string, ...args: string[]): string {
  const result = run('git', ['-C', dir, ...args])
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} in ${dir}: ${result.stderr}`)
  return result.stdout
}

/** The plugin as the installer leaves it: harness/ without its tests, with a version (test/contract/harness-install.test.ts). */
function installPlugin(target: string, withQmd: boolean): void {
  const source = join(REPO, 'harness')
  const tests = [join('bin', 'tests'), join('hooks', 'tests')]
  cpSync(source, target, {
    recursive: true,
    filter: (path) => {
      const rel = relative(source, path)
      return !path.endsWith(`${sep}.DS_Store`) && !tests.some((dir) => rel === dir || rel.startsWith(`${dir}${sep}`))
    },
  })
  const manifest = join(target, '.claude-plugin', 'plugin.json')
  const { name, ...rest } = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>
  writeFileSync(manifest, `${JSON.stringify({ name, version: '0.2.0+aaaaaaa', ...rest }, null, 2)}\n`)
  pluginQmd(target, withQmd)
}

/** harness/ declares qmd since worfy-harness ticket 17; without `withQmd` the plugin is one from before it. */
function pluginQmd(target: string, withQmd: boolean): void {
  if (withQmd) writeFileSync(join(target, '.mcp.json'), `${JSON.stringify({ mcpServers: { qmd: { command: '${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp' } } }, null, 2)}\n`)
  else rmSync(join(target, '.mcp.json'), { force: true })
}

/**
 * The sandbox of a test file: its folder, the same for every test of the file, and a copy of the
 * sandbox as it is built, kept next to it. The fixture writes the folder's path into files that its
 * repositories commit, so a copy is right only at the path it was built for: each test gets a fresh
 * copy at that path. Building it once saves each test its twelve git calls, about 1.7 s of the 2 s a
 * sandbox took on the Windows PC (ticket 46). A test never shares a sandbox: it writes in its own copy.
 */
let built: { root: string; copy: string } | undefined

function builtSandbox(): { root: string; copy: string } {
  if (built !== undefined) return built
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-migrate-')))
  const claudeHome = copyLegacyFixture(REPO, root)
  const s = describeSandbox(root, claudeHome)
  sandbox = s
  for (const dir of [claudeHome, s.repos.worfy, s.repos.bazaar, s.repos.acmeServer]) {
    git(dir, 'init', '-q')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'fixture')
  }
  installPlugin(s.pluginDir, false)
  const copy = `${root}-built`
  // Copied and removed, not renamed: on Windows a rename right after git wrote the files may meet
  // them still held (EPERM, EBUSY), and the removal waits that out.
  cpSync(root, copy, { recursive: true })
  removeTestTree(root)
  built = { root, copy }
  return built
}

export function makeSandbox({ qmdInPlugin = false }: { qmdInPlugin?: boolean } = {}): Sandbox {
  const { root, copy } = builtSandbox()
  if (existsSync(root)) throw new Error(`the sandbox ${root} of the last test is still there: remove it before making the next one`)
  cpSync(copy, root, { recursive: true })
  sandbox = describeSandbox(root, join(root, 'home', '.claude'))
  // Written per test, not copied: off Windows the stub is a link, and a copied link is not checked here.
  mkdirSync(sandbox.stubDir)
  shellStub(join(sandbox.stubDir, 'claude'), STUB)
  if (qmdInPlugin) pluginQmd(sandbox.pluginDir, true)
  return sandbox
}

/** The paths and the environment of a sandbox at `root`. */
function describeSandbox(root: string, claudeHome: string): Sandbox {
  const home = join(root, 'home')
  const harnessHome = join(claudeHome, 'worfy-harness')
  const pluginDir = join(harnessHome, 'plugin')
  const stubDir = join(root, 'stub-bin')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    // os.homedir() reads USERPROFILE on Windows: a Node script of the Harness must not reach the real home.
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: claudeHome,
    HARNESS_HOME: harnessHome,
    WORFY_CLAUDE_HOME: claudeHome,
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    LANG: process.env.LANG ?? 'C.UTF-8',
    GIT_CONFIG_NOSYSTEM: '1',
    // No git auto maintenance after the move's commits: its lock file in .git would show up in treeOf (test/git-env.ts).
    ...NO_GIT_MAINTENANCE,
    ...SANDBOX_GIT_IDENTITY,
  }
  const repos = {
    worfy: join(root, 'repos', 'worfy'),
    bazaar: join(root, 'repos', 'bazaar'),
    acme: join(root, 'repos', 'Acme'),
    acmeServer: join(root, 'repos', 'Acme', 'Acme-Browser-Server'),
  }
  return { root, home, claudeHome, harnessHome, pluginDir, claudeJson: join(claudeHome, '.claude.json'), repos, stubDir, stubLog: join(root, 'claude-calls.log'), env }
}

/**
 * The time a sandbox hook may take: the first one of a file builds the sandbox (a fixture copy, four
 * git repositories with twelve git calls, the plugin copy), the others copy it. On a clean GitHub
 * Windows runner a build went over the default 10 s in 6 of 57 tests (run 39250749583, whole run
 * 346 s); on the PC and on macOS it takes a few seconds.
 */
const SANDBOX_HOOK_MS = ms(60_000)

/** Makes a sandbox before each test of the file it is called in, and removes it after. */
export function useSandbox(): void {
  beforeEach(() => {
    makeSandbox()
  }, SANDBOX_HOOK_MS)

  // Not rmSync: the sandbox holds a git repository, whose objects are read-only files. Under the
  // Node of Electron 44 on Windows rmSync stops at such a file with EPERM, which failed the test and
  // left the folder behind (worfy-windows tickets 23 and 26).
  afterEach(() => {
    removeTestTree(sandbox.root)
  }, SANDBOX_HOOK_MS)

  afterAll(() => {
    if (built !== undefined) removeTestTree(built.copy)
    built = undefined
  }, SANDBOX_HOOK_MS)
}

/**
 * Files (hash and mode), links (the text of each) and folders of a tree: equal maps mean byte-equal trees. `.git` folders
 * and backups of a move are left out unless asked: a restore leaves its revert in the history.
 * Keys, and the `rel` that `skip` gets, are written with `/` on every system.
 */
export function treeOf(dir: string, { skip = (rel: string) => rel.split('/').includes('.git') || /(^|\/)worfy-harness\/backup-/.test(rel) } = {}): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      const rel = relative(dir, path).split(sep).join('/')
      if (skip(rel)) continue
      if (entry.isDirectory()) {
        out[`${rel}/`] = 'dir'
        walk(path)
      } else if (entry.isSymbolicLink()) out[rel] = `link to ${readlinkSync(path)}`
      else out[rel] = `${createHash('sha256').update(readFileSync(path)).digest('hex')} ${(statSync(path).mode & 0o777).toString(8)}`
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}
export const everything = { skip: () => false }

/**
 * The id of the form's row for the file `rel` of ~/.claude (written with `/`): the plan names it by
 * a path joined with the separator of the system (src/main/harness/migrate/plan.ts).
 */
export const fileId = (rel: string): string => `file:${join(...rel.split('/'))}`

/** A relative path of the system written with `/`, as git and treeOf write it. */
export const posix = (rel: string): string => rel.split(sep).join('/')

/**
 * The personal scripts of the fixture's bin/ (invented names), in the form PERSONAL_BIN of plan.ts
 * holds its list: the SHA-256 of each name in lower case. Every plan of these tests gets this list.
 */
export const FIXTURE_PERSONAL_BIN = ['notify-mcp', 'bazaar-staging-db-mcp', 'agent-clock'].map((name) => createHash('sha256').update(name).digest('hex'))

export function planOptions(extra: Partial<PlanOptions> = {}): PlanOptions {
  return {
    claudeHome: sandbox.claudeHome,
    harnessHome: sandbox.harnessHome,
    claudeJson: sandbox.claudeJson,
    userHome: sandbox.home,
    bridgeScript: null,
    offered: true,
    env: sandbox.env,
    pluginState: INSTALLED,
    personalBin: FIXTURE_PERSONAL_BIN,
    ...extra,
  }
}

export const plan = (extra: Partial<PlanOptions> = {}): MigrationPlan => buildPlan(planOptions(extra)).view

/** Every row id with a choice: `remove` where offered (or what `pick` says), `keep` elsewhere. */
export function selection(view: MigrationPlan, pick: (id: string) => MigrationChoice | undefined = () => undefined, fields: MigrationSelection['profiles'] = {}): MigrationSelection {
  const rows = [...view.rows, ...(view.claudeMd?.sections ?? []), ...view.profiles]
  const choices = Object.fromEntries(rows.map((row) => [row.id, pick(row.id) ?? (row.choices.includes('remove') ? 'remove' : 'keep')]))
  const profiles = Object.fromEntries(view.profiles.map((profile) => [profile.name, fields[profile.name] ?? profile.fields]))
  return { choices, profiles }
}

export function applyOptions(extra: Partial<ApplyOptions> = {}): ApplyOptions {
  const rest = omit(planOptions() as unknown as Record<string, unknown>, 'pluginState') as unknown as Omit<PlanOptions, 'pluginState'>
  return { ...rest, pluginStatus: () => Promise.resolve(INSTALLED), confirm: () => Promise.resolve(true), now: () => new Date('2026-10-08T10:20:30Z'), ...extra }
}

export const read = (path: string): string => readFileSync(path, 'utf8')
export const readJson = (path: string): Record<string, unknown> => JSON.parse(read(path)) as Record<string, unknown>
export const hookCommands = (settingsPath: string): string[] => hookRecords(readJson(settingsPath)).map((hook) => hook.command)
export const backupDir = (): string => join(sandbox.harnessHome, 'backup-2026-10-08-10-20-30')

/** `value` without `keys`. */
export function omit(value: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))
}

/** The `node` of PATH (`node.exe` on Windows), as a person would run restore.mjs. */
export const findNode = (): string => NODE

/**
 * A PATH with git and without claude, for restore.mjs: `/usr/bin` and `/bin`; on Windows, which has
 * neither, the folder of git.exe from this process's PATH (Git for Windows keeps no claude there).
 */
export function pathWithoutClaude(): string {
  if (process.platform !== 'win32') return ['/usr/bin', '/bin'].join(delimiter)
  const gitDir = (process.env.PATH ?? '').split(delimiter).find((dir) => dir !== '' && existsSync(join(dir, 'git.exe')))
  if (gitDir === undefined) throw new Error('no git.exe on the PATH of the tests')
  // spawnSync without a shell finds only .exe and .com on Windows.
  if (existsSync(join(gitDir, 'claude.exe')) || existsSync(join(gitDir, 'claude.com'))) throw new Error(`${gitDir} has a claude: restore.mjs would find it`)
  return gitDir
}
