// The script of the CI job harness-standalone (.github/workflows/ci.yml), the Harness without the app:
// harness/bin/tests/fixtures/standalone-project/check.sh installs the plugin into a fresh Claude Code
// folder, connects the practice project, runs gate fast and epic-status there. The CI job runs it with
// the real Claude Code on Linux, macOS and Windows; here a stand-in `claude` does what
// `claude plugin marketplace add` and `claude plugin install` leave behind (the entry of
// installed_plugins.json, pointing at a copy of the folder it was given inside the Claude Code folder),
// so the test needs no Claude Code and no network. Checked: the script is green on the practice
// project as it is, through the manifest at the repository root (the GitHub channel, ADR-0122) and
// through the app's local marketplace in harness/, and red, with the step named, when the folder holds
// no marketplace manifest or its manifest points the plugin elsewhere, when the install fails or
// points back at the checkout, when gate fast is red or exits 0 without its green line, and when
// epic-status fails or exits 0 without the line of the practice epic — the job is red then too.
// One case runs the script with the Claude Code binary of the SDK instead of the stand-in, offline,
// through the root manifest: what the CI job does with the Claude Code it installs from npm.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gitBash } from '../git-bash'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const HARNESS = join(REPO, 'harness')
const FIXTURE = join(HARNESS, 'bin', 'tests', 'fixtures', 'standalone-project')

// The stand-in of `claude plugin …`: `marketplace add <folder>` reads the manifest of the folder and
// keeps the folder its plugin worfy points at (the "source" of its entry, relative to the folder: harness/
// for the repository root, the folder itself for harness/), `install worfy@worfy-harness` copies that
// folder to plugins/cache/ in the Claude Code folder, as Claude Code does (without the tests and evals,
// which check.sh does not run from the copy), and writes the entry the script reads.
// STANDIN_FAIL=install makes the install fail, as a refused install does; STANDIN_INSTALL=checkout writes
// the entry with the folder itself, not a copy.
const STANDIN = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path")
const dir = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2).join(" ")
fs.mkdirSync(path.join(dir, "plugins"), { recursive: true })
const kept = path.join(dir, "plugins", "standin-marketplace")
if (args.startsWith("plugin marketplace add ")) {
  const folder = process.argv[5]
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, ".claude-plugin", "marketplace.json"), "utf8"))
  const entry = (manifest.plugins || []).find((plugin) => plugin.name === "worfy")
  if (manifest.name !== "worfy-harness" || typeof entry?.source !== "string") process.exit(1)
  fs.writeFileSync(kept, path.resolve(folder, entry.source))
} else if (args === "plugin install worfy@worfy-harness" && process.env.STANDIN_FAIL !== "install") {
  const source = fs.readFileSync(kept, "utf8")
  let installPath = source
  if (process.env.STANDIN_INSTALL !== "checkout") {
    installPath = path.join(dir, "plugins", "cache", "worfy-harness", "worfy", "unknown")
    const skipped = ["evals", "evals-outcome", path.join("bin", "tests"), path.join("hooks", "tests")].map((part) => path.resolve(source, part))
    fs.cpSync(source, installPath, { recursive: true, filter: (from) => !skipped.includes(path.resolve(from)) })
  }
  fs.writeFileSync(path.join(dir, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "worfy@worfy-harness": [{ scope: "user", installPath, version: "unknown" }] } }))
} else {
  process.stderr.write("stand-in: refused " + args + "\\n")
  process.exit(1)
}
`

let folder = ''
let standin = ''
let runs = 0
beforeAll(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-harness-standalone-')))
  standin = join(folder, 'claude')
  writeFileSync(standin, STANDIN)
  chmodSync(standin, 0o755)
})
afterAll(() => {
  if (folder !== '') removeTestTree(folder)
})

/** A copy of the fixture folder, for a case that breaks it. */
function copyOfFixture(): string {
  const copy = join(folder, `fixture-${++runs}`)
  cpSync(FIXTURE, copy, { recursive: true })
  return copy
}

const slashes = (path: string): string => path.split('\\').join('/')

/**
 * Runs check.sh of `fixture` in a fresh work folder, installing through the marketplace of
 * `marketplace`: by default the repository root, as the CI job does (its manifest points at harness/).
 * `claude` is the claude command, by default the stand-in.
 */
function check(
  fixture: string,
  env: Record<string, string> = {},
  marketplace = REPO,
  claude = standin,
): { status: number | null; stdout: string; stderr: string; work: string } {
  const work = join(folder, `work-${++runs}`)
  const result = spawnSync(gitBash(), [slashes(join(fixture, 'check.sh')), slashes(marketplace), slashes(work)], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE: slashes(claude), ...env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, work }
}

describe('harness/bin/tests/fixtures/standalone-project/check.sh: the Harness without the app', () => {
  it.each([
    ['the repository root, through the root manifest (the GitHub channel, what the CI job passes)', REPO],
    ["harness/, through the app's local marketplace", HARNESS],
  ])('installs the plugin from %s, connects the practice project without a question, and gets gate fast green and the line of its epic', (_name, marketplace) => {
    const result = check(FIXTURE, {}, marketplace)
    expect(result.stderr).not.toContain('harness-standalone:')
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toContain('[gate] green (fast)')
    expect(result.stdout).toMatch(/ · demo 0\/1 · main · ticket 01 — A sum function/)
  })

  it('is red when the folder it is given holds no marketplace manifest', () => {
    const empty = join(folder, `no-marketplace-${++runs}`)
    mkdirSync(empty)
    const result = check(FIXTURE, {}, empty)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('holds no .claude-plugin/marketplace.json: not a marketplace folder')
  })

  it('is red when the manifest of the folder points the plugin worfy at a folder that is not the Harness', () => {
    // The root manifest with "source": "./" installs the whole folder, not harness/: the installed copy
    // then has hooks/gate.mjs only under harness/, not at its top.
    const wrong = join(folder, `wrong-source-${++runs}`)
    mkdirSync(join(wrong, '.claude-plugin'), { recursive: true })
    mkdirSync(join(wrong, 'harness', 'hooks'), { recursive: true })
    const manifest = JSON.parse(readFileSync(join(REPO, '.claude-plugin', 'marketplace.json'), 'utf8')) as { plugins: Array<{ source: string }> }
    for (const plugin of manifest.plugins) plugin.source = './'
    writeFileSync(join(wrong, '.claude-plugin', 'marketplace.json'), JSON.stringify(manifest))
    writeFileSync(join(wrong, 'harness', 'hooks', 'gate.mjs'), '')
    const result = check(FIXTURE, {}, wrong)
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/harness-standalone: the installed copy .* has no hooks\/gate\.mjs/)
  })

  it('is red when the plugin does not install', () => {
    const result = check(FIXTURE, { STANDIN_FAIL: 'install' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('harness-standalone: claude plugin install worfy@worfy-harness failed')
  })

  it('is red when the installed copy is not inside the fresh Claude Code folder: the checkout would stand in for the install', () => {
    const result = check(FIXTURE, { STANDIN_INSTALL: 'checkout' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('is not inside the Claude Code folder')
  })

  it('is red when gate fast exits 0 without its green line: an empty fast profile is «nothing ran»', () => {
    const fixture = copyOfFixture()
    const draft = JSON.parse(readFileSync(join(fixture, 'draft.json'), 'utf8')) as { gate: Array<{ root: { fast: string[] } }> }
    for (const entry of draft.gate) entry.root.fast = []
    writeFileSync(join(fixture, 'draft.json'), JSON.stringify(draft))
    const result = check(fixture)
    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('[gate] green (')
    expect(result.stderr).toContain('harness-standalone: gate fast: exit 0 without the line [gate] green (…)')
  })

  it('is red when gate fast is red: the test of the practice project fails', () => {
    const fixture = copyOfFixture()
    writeFileSync(join(fixture, 'project', 'sum.mjs'), 'export const sum = (a, b) => a - b\n')
    const result = check(fixture)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('[gate] red (fast)')
    expect(result.stderr).toContain('harness-standalone: gate fast: exit 2')
  })

  it('is red when epic-status does not know the practice epic', () => {
    const fixture = copyOfFixture()
    renameSync(join(fixture, 'project', '.scratch', 'demo'), join(fixture, 'project', '.scratch', 'other'))
    const result = check(fixture)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('harness-standalone: epic-status demo: exit 1')
  })

  it('is red when epic-status exits 0 without the line of the practice epic: a second ticket makes it demo 0/2', () => {
    const fixture = copyOfFixture()
    const issues = join(fixture, 'project', '.scratch', 'demo', 'issues')
    writeFileSync(join(issues, '02-second.md'), readFileSync(join(issues, '01-sum-function.md'), 'utf8').replace('# 01 — A sum function', '# 02 — A second ticket'))
    const result = check(fixture)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('demo 0/2')
    expect(result.stderr).toContain('harness-standalone: epic-status demo: no line of the practice epic (demo 0/1)')
  })
})

/** The Claude Code binary of the SDK's platform package: claude.exe on Windows. */
function sdkClaude(): string {
  const sdk = realpathSync(join(REPO, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'))
  const dir = dirname(createRequire(sdk).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`))
  return join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude')
}

describe('check.sh with the Claude Code binary of the SDK (local plugin commands only, no network)', () => {
  it('installs harness/ through the manifest at the repository root, as the CI job does, and the Harness works from that copy', () => {
    // No network: a closed proxy port. check.sh itself moves HOME, USERPROFILE and CLAUDE_CONFIG_DIR
    // into the work folder; on Windows the other home-like folders go to this test's folder too.
    const env: Record<string, string> = { HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' }
    if (process.platform === 'win32') {
      const local = join(folder, `windows-${++runs}`)
      for (const name of ['Roaming', 'Local', 'Temp']) mkdirSync(join(local, name), { recursive: true })
      Object.assign(env, { APPDATA: join(local, 'Roaming'), LOCALAPPDATA: join(local, 'Local'), TEMP: join(local, 'Temp'), TMP: join(local, 'Temp') })
    }
    const result = check(FIXTURE, env, REPO, sdkClaude())
    expect(result.stderr).not.toContain('harness-standalone:')
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toContain('[gate] green (fast)')
    expect(result.stdout).toMatch(/ · demo 0\/1 · main · ticket 01 — A sum function/)

    // The marketplace Claude Code knows is the repository root, and the copy it installed is harness/
    // (the plugin worfy at its top), not the whole repository.
    const claudeHome = join(result.work, 'home', '.claude')
    const known = JSON.parse(readFileSync(join(claudeHome, 'plugins', 'known_marketplaces.json'), 'utf8')) as Record<string, { source?: { path?: string } }>
    expect(realpathSync.native(known['worfy-harness']?.source?.path ?? '')).toBe(realpathSync.native(REPO))
    const installed = JSON.parse(readFileSync(join(claudeHome, 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins: Record<string, Array<{ installPath: string }>> }
    const copy = installed.plugins['worfy@worfy-harness']?.[0]?.installPath ?? ''
    expect(JSON.parse(readFileSync(join(copy, '.claude-plugin', 'plugin.json'), 'utf8'))).toMatchObject({ name: 'worfy' })
    expect(existsSync(join(copy, 'hooks', 'gate.mjs'))).toBe(true)
    expect(existsSync(join(copy, 'harness'))).toBe(false)
    expect(existsSync(join(copy, 'src'))).toBe(false)
  }, ms(180_000))
})
