// worfy-harness-standalone ticket 01 (ADR-0122): the root of this repository is a Claude Code
// marketplace, `worfy-harness`, whose one plugin `worfy` is the folder harness/. Someone without the
// app installs the Harness from GitHub with `claude plugin marketplace add IDSAD-XL/worfy`; a
// developer installs it from a clone with the clone's path. The manifest names no version, and
// neither does harness/.claude-plugin/plugin.json: Claude Code then versions the plugin by the
// commit SHA, so every commit reaches the users of the channel.
//
// The second part runs the Claude Code binary of the SDK, the way the clone install goes: a sandbox
// (HOME, CLAUDE_CONFIG_DIR and on Windows every home-like folder in a temporary folder, never the
// real ~/.claude), no network (a closed proxy port), only local commands. On this checkout it adds
// the marketplace, installs and uninstalls the plugin, removes the marketplace, finds no
// `worfy-harness` in the settings of Claude Code, and installs it again. On a small git repository
// with the same manifest it updates the plugin to the next commit.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const MARKETPLACE = 'worfy-harness'
const PLUGIN_ID = `worfy@${MARKETPLACE}`

const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>

interface MarketplaceEntry {
  name: string
  source: unknown
  version?: unknown
}

describe('the marketplace manifest at the root of the repository', () => {
  it('names the marketplace worfy-harness with one plugin, worfy, from harness/, and no version', () => {
    const manifest = readJson(join(REPO, '.claude-plugin', 'marketplace.json'))
    expect(manifest.name).toBe(MARKETPLACE)
    expect(manifest).not.toHaveProperty('version')
    expect(manifest.metadata ?? {}).not.toHaveProperty('version')
    const plugins = manifest.plugins as MarketplaceEntry[]
    expect(plugins.map(({ name, source }) => ({ name, source }))).toEqual([{ name: 'worfy', source: './harness' }])
    expect(plugins[0]).not.toHaveProperty('version')
    // The plugin the entry points at is the Harness itself.
    expect(readJson(join(REPO, 'harness', '.claude-plugin', 'plugin.json')).name).toBe('worfy')
  })

  it('leaves the source of the Harness without a version, so a Git install takes the commit SHA', () => {
    expect(readJson(join(REPO, 'harness', '.claude-plugin', 'plugin.json'))).not.toHaveProperty('version')
  })

  it("keeps the app's local marketplace as it was: the same name, the plugin worfy at its own folder, no version", () => {
    const local = readJson(join(REPO, 'harness', '.claude-plugin', 'marketplace.json'))
    expect(local.name).toBe(MARKETPLACE)
    expect(local).not.toHaveProperty('version')
    const plugins = local.plugins as MarketplaceEntry[]
    expect(plugins.map(({ name, source }) => ({ name, source }))).toEqual([{ name: 'worfy', source: './' }])
    expect(plugins[0]).not.toHaveProperty('version')
  })
})

/** The Claude Code binary of the SDK's platform package: claude.exe on Windows. */
function sdkClaude(): string {
  const sdk = realpathSync(join(REPO, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'))
  const dir = dirname(createRequire(sdk).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`))
  return join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude')
}

let root = ''
let home = ''
let claudeHome = ''

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-github-marketplace-')))
  home = join(root, 'home')
  claudeHome = join(home, '.claude')
  mkdirSync(claudeHome, { recursive: true })
})

afterEach(() => {
  removeTestTree(root)
})

/** A bare environment for the binary: no variables of a parent Claude Code session, no network (closed proxy port). */
function sandboxEnv(): Record<string, string> {
  const offline = { HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', DISABLE_AUTOUPDATER: '1' }
  if (process.platform !== 'win32') return { PATH: '/usr/bin:/bin', HOME: home, CLAUDE_CONFIG_DIR: claudeHome, ...offline }
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const temp = join(root, 'temp')
  for (const dir of [temp, join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true })
  return {
    SystemRoot: systemRoot,
    PATH: join(systemRoot, 'System32'),
    USERPROFILE: home,
    HOME: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    TEMP: temp,
    TMP: temp,
    CLAUDE_CONFIG_DIR: claudeHome,
    ...offline,
  }
}

interface Run {
  status: number | null
  stdout: string
  out: string
}

/** Runs the Claude Code binary of the SDK in the sandbox. */
function claude(...args: string[]): Run {
  const result = spawnSync(sdkClaude(), args, { env: sandboxEnv(), cwd: root, encoding: 'utf8', timeout: ms(60_000) })
  return { status: result.status, stdout: result.stdout, out: `${result.stdout}\n${result.stderr}` }
}

/** Runs it and expects exit code 0; a failure shows the command and its output. */
function claudeOk(...args: string[]): Run {
  const result = claude(...args)
  expect({ args, status: result.status, out: result.out }).toMatchObject({ args, status: 0 })
  return result
}

/** The entry of the plugin in `claude plugin list --json`. */
function listedPlugin(): { id: string; version: string; enabled: boolean } | undefined {
  const list = JSON.parse(claudeOk('plugin', 'list', '--json').stdout) as { id: string; version: string; enabled: boolean }[]
  return list.find(({ id }) => id === PLUGIN_ID)
}

/** Whether the version Claude Code lists is the commit: the SHA, shortened or whole. */
function isCommit(version: string | undefined, sha: string): boolean {
  return version !== undefined && version.length >= 7 && sha.startsWith(version)
}

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=worfy test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  expect({ args, status: result.status, stderr: result.stderr }).toMatchObject({ args, status: 0 })
  return result.stdout.trim()
}

/** Every file under the sandbox's Claude Code folder that holds the text, by its path inside that folder. */
function filesMentioning(text: string): string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (statSync(path).size < 1_000_000 && readFileSync(path, 'utf8').includes(text)) found.push(path.slice(claudeHome.length + 1))
    }
  }
  if (existsSync(claudeHome)) walk(claudeHome)
  return found
}

/** The settings of Claude Code and its records of known marketplaces and installed plugins. */
const SETTINGS_FILES = ['settings.json', join('plugins', 'known_marketplaces.json'), join('plugins', 'installed_plugins.json')]

describe('with the Claude Code binary of the SDK (a clone install, local commands only)', () => {
  it('installs worfy from this checkout versioned by its commit, uninstalls it with no worfy-harness left in the settings, and installs it again', () => {
    claudeOk('plugin', 'marketplace', 'add', REPO)
    claudeOk('plugin', 'install', PLUGIN_ID, '--scope', 'user')
    const head = git(REPO, 'rev-parse', 'HEAD')
    const installed = listedPlugin()
    expect(installed).toMatchObject({ id: PLUGIN_ID, enabled: true })
    expect({ version: installed?.version, isCommit: isCommit(installed?.version, head) }).toMatchObject({ isCommit: true })
    expect(readJson(join(claudeHome, 'settings.json')).enabledPlugins).toMatchObject({ [PLUGIN_ID]: true })

    claudeOk('plugin', 'uninstall', PLUGIN_ID, '--scope', 'user')
    claudeOk('plugin', 'marketplace', 'remove', MARKETPLACE)
    // The settings of Claude Code and its records of marketplaces and installed plugins name it no more.
    for (const file of SETTINGS_FILES) {
      const path = join(claudeHome, file)
      if (existsSync(path)) expect({ file, text: readFileSync(path, 'utf8') }).not.toMatchObject({ text: expect.stringContaining(MARKETPLACE) as unknown })
    }
    // What does name it: the plugin cache, which Claude Code clears itself; failed telemetry (no
    // network here); and the global state file, whose one mention is `declinedPlugins`, the record
    // that the user turned the plugin down, so that no project recommends it again.
    expect(filesMentioning(MARKETPLACE).filter((file) => !/^(plugins[/\\]cache|telemetry)[/\\]/.test(file))).toEqual(['.claude.json'])
    const state = readJson(join(claudeHome, '.claude.json'))
    expect(state.declinedPlugins).toEqual([PLUGIN_ID])
    expect(JSON.stringify({ ...state, declinedPlugins: [] })).not.toContain(MARKETPLACE)

    // That record does not stand in the way of installing it again.
    claudeOk('plugin', 'marketplace', 'add', REPO)
    claudeOk('plugin', 'install', PLUGIN_ID, '--scope', 'user')
    expect(listedPlugin()).toMatchObject({ id: PLUGIN_ID, enabled: true })
  }, ms(180_000))

  it('updates worfy to the next commit of a repository with the same manifest', () => {
    // A small repository shaped like this one: the root manifest of this checkout, byte for byte, and
    // a plugin harness/ with the plugin.json of this checkout and one file that changes.
    const repo = join(root, 'repo')
    mkdirSync(join(repo, '.claude-plugin'), { recursive: true })
    mkdirSync(join(repo, 'harness', '.claude-plugin'), { recursive: true })
    copyFileSync(join(REPO, '.claude-plugin', 'marketplace.json'), join(repo, '.claude-plugin', 'marketplace.json'))
    copyFileSync(join(REPO, 'harness', '.claude-plugin', 'plugin.json'), join(repo, 'harness', '.claude-plugin', 'plugin.json'))
    writeFileSync(join(repo, 'harness', 'README.md'), 'first\n')
    git(repo, 'init', '--quiet')
    git(repo, 'add', '.')
    git(repo, 'commit', '--quiet', '-m', 'first')
    const first = git(repo, 'rev-parse', 'HEAD')

    claudeOk('plugin', 'marketplace', 'add', repo)
    claudeOk('plugin', 'install', PLUGIN_ID, '--scope', 'user')
    const before = listedPlugin()
    expect({ version: before?.version, isCommit: isCommit(before?.version, first) }).toMatchObject({ isCommit: true })

    writeFileSync(join(repo, 'harness', 'README.md'), 'second\n')
    git(repo, 'commit', '--quiet', '-am', 'second')
    const second = git(repo, 'rev-parse', 'HEAD')
    claudeOk('plugin', 'marketplace', 'update', MARKETPLACE)
    claudeOk('plugin', 'update', PLUGIN_ID, '--scope', 'user')
    const after = listedPlugin()
    expect({ version: after?.version, isCommit: isCommit(after?.version, second) }).toMatchObject({ isCommit: true })
    expect(after).toMatchObject({ enabled: true })
  }, ms(180_000))
})
