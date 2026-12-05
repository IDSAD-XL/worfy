// The script of the CI job harness-standalone (.github/workflows/ci.yml), the Harness without the app:
// harness/bin/tests/fixtures/standalone-project/check.sh installs the plugin into a fresh Claude Code
// folder, connects the practice project, runs gate fast and epic-status there. The CI job runs it with
// the real Claude Code on Linux, macOS and Windows; here a stand-in `claude` does what
// `claude plugin marketplace add` and `claude plugin install` leave behind (the entry of
// installed_plugins.json, pointing at a copy of the folder it was given inside the Claude Code folder),
// so the test needs no Claude Code and no network. Checked: the script is green on the practice
// project as it is, and red, with the step named, when the install fails or points back at the
// checkout, when gate fast is red or exits 0 without its green line, and when epic-status fails or
// exits 0 without the line of the practice epic — the job is red then too.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gitBash } from '../git-bash'
import { removeTestTree } from '../remove'

const REPO = join(__dirname, '..', '..')
const HARNESS = join(REPO, 'harness')
const FIXTURE = join(HARNESS, 'bin', 'tests', 'fixtures', 'standalone-project')

// The stand-in of `claude plugin …`: `marketplace add <folder>` keeps the folder in the Claude Code
// folder, `install worfy@worfy-harness` copies it to plugins/cache/ there, as Claude Code does (without
// the tests and evals, which check.sh does not run from the copy), and writes the entry the script
// reads. STANDIN_FAIL=install makes the install fail, as a refused install does;
// STANDIN_INSTALL=checkout writes the entry with the folder itself, not a copy.
const STANDIN = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path")
const dir = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2).join(" ")
fs.mkdirSync(path.join(dir, "plugins"), { recursive: true })
const kept = path.join(dir, "plugins", "standin-marketplace")
if (args.startsWith("plugin marketplace add ")) {
  const folder = process.argv[5]
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, ".claude-plugin", "marketplace.json"), "utf8"))
  if (manifest.name !== "worfy-harness") process.exit(1)
  fs.writeFileSync(kept, folder)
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

/** Runs check.sh of `fixture` against the Harness of this repository, in a fresh work folder. */
function check(fixture: string, env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const work = join(folder, `work-${++runs}`)
  const result = spawnSync(gitBash(), [join(fixture, 'check.sh').split('\\').join('/'), HARNESS.split('\\').join('/'), work.split('\\').join('/')], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE: standin.split('\\').join('/'), ...env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('harness/bin/tests/fixtures/standalone-project/check.sh: the Harness without the app', () => {
  it('installs the plugin, connects the practice project without a question, and gets gate fast green and the line of its epic', () => {
    const result = check(FIXTURE)
    expect(result.stderr).not.toContain('harness-standalone:')
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toContain('[gate] green (fast)')
    expect(result.stdout).toMatch(/ · demo 0\/1 · main · ticket 01 — A sum function/)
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
