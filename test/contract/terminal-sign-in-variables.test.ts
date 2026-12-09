// The Terminal of a Vendor account's sign-in on a real shell (worfy-accounts ticket 04; review of PR #2814, round 1): a
// login shell whose profile exports CLAUDE_CONFIG_DIR itself — the user's own first account (spec, advisor's decision
// 1) — still runs the typed command in the account's folder, because the typed line carries the variable. The command
// is a stand-in `claude` that only prints the folder it was given: no real Claude Code runs, and nobody signs in.
// A folder with a space and a single quote checks the quoting. POSIX only: on Windows the typed form is PowerShell's,
// checked as text in test/unit/terminal-run.test.ts.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { spawnShellPty, TerminalRegistry, type TerminalSink } from '../../src/main/terminal/pty'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const roots: string[] = []
const registries: TerminalRegistry[] = []
afterEach(async () => {
  for (const registry of registries.splice(0)) await registry.closeAll()
  for (const root of roots.splice(0)) removeTestTree(root)
})

/** A home whose .profile puts only the stand-in on PATH and points CLAUDE_CONFIG_DIR at the first account's folder. */
function home() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-sign-in-shell-'))
  roots.push(root)
  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "fake claude: config dir [$CLAUDE_CONFIG_DIR]"\n')
  chmodSync(join(bin, 'claude'), 0o755)
  const first = join(root, '.claude')
  // As a user's profile does it: the first account's folder, set after worfy's environment is in.
  writeFileSync(join(root, '.profile'), `PATH='${bin}:/usr/bin:/bin'; export PATH\nCLAUDE_CONFIG_DIR='${first}'; export CLAUDE_CONFIG_DIR\n`)
  return { root, first }
}

/** Opens a login /bin/sh in `cwd` with `command` and `env`, and answers the output so far whenever asked. */
async function open(root: string, command: string, env: Record<string, string>) {
  let output = ''
  const sink: TerminalSink = { output: (data) => void (output += data), exit: () => undefined, started: () => undefined }
  const registry = new TerminalRegistry({ env: () => Promise.resolve({ SHELL: '/bin/sh', HOME: root, PATH: '/usr/bin:/bin' }), spawn: spawnShellPty })
  registries.push(registry)
  await registry.open('sign-in', { cwd: root, cols: 120, rows: 30, command, env }, {}, sink)
  return () => output
}

describe.skipIf(process.platform === 'win32')('the Terminal of a sign-in on a real login shell', () => {
  it('a profile that exports CLAUDE_CONFIG_DIR does not win: the command runs in the account folder', async () => {
    const { root, first } = home()
    const work = join(root, '.claude-work')
    mkdirSync(work)
    const output = await open(root, 'claude', { CLAUDE_CONFIG_DIR: work })
    await expect.poll(output, { timeout: ms(5_000) }).toContain(`fake claude: config dir [${work}]`)
    expect(output()).not.toContain(`fake claude: config dir [${first}]`)
  })

  it("a folder with a space and a single quote reaches the command as one word, unchanged", async () => {
    const { root } = home()
    const odd = join(root, "it's my .claude-work")
    mkdirSync(odd)
    const output = await open(root, 'claude', { CLAUDE_CONFIG_DIR: odd })
    await expect.poll(output, { timeout: ms(5_000) }).toContain(`fake claude: config dir [${odd}]`)
  })
})
