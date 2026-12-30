// The guard hook of the Harness reads what `env` runs as worfy's own guards do (worfy-polish ticket 614): the commands of
// one list (test/env-commands.ts) go through harness/hooks/guard.mjs, started as Claude Code starts it. No command of the
// list is run. The same list: test/unit/product-guard.test.ts, auto-approve-policy.test.ts, scheduled-rule-build.test.ts.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { behindEnv, ENV_RUNS, ENV_RUNS_ON_MAC, ENV_RUNS_PAST_UNKNOWN, ENV_UNREADABLE, ENV_UNREADABLE_OPTION, ENV_USUAL, ENV_USUAL_CHECKS, SUDO_RUNS } from '../env-commands'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { withoutSessionVariables } from '../session-variables'

const GUARD = join(import.meta.dirname, '..', '..', 'harness', 'hooks', 'guard.mjs')
let root: string

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-env-commands-')))
  for (const folder of ['home', 'harness', 'project']) mkdirSync(join(root, folder))
})

afterAll(() => removeTestTree(root))

/** Why the guard hook refuses `command` in a Session no person is at; null when it goes on. */
function guard(command: string): Promise<string | null> {
  const env = { ...withoutSessionVariables(process.env), HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), HARNESS_HOME: join(root, 'harness'), WORFY_UNATTENDED: '1', WORFY_MEMORY_GB: '48:40' }
  const child = spawn(scriptNode(), [GUARD], { env, windowsHide: true })
  let out = ''
  child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text))
  child.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: join(root, 'project'), permission_mode: 'bypassPermissions' }))
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`the guard exited with ${String(code)}`))
      if (out === '') return resolve(null)
      const { hookSpecificOutput: answer } = JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }
      expect(answer.permissionDecision).toBe('deny')
      resolve(answer.permissionDecisionReason)
    })
  })
}

describe('the guard hook reads a command behind env', () => {
  it.concurrent.each([...ENV_RUNS, ...ENV_RUNS_PAST_UNKNOWN, ...ENV_RUNS_ON_MAC, ...ENV_UNREADABLE_OPTION])('refuses what env runs: %j', async (line) => {
    // section 1, work that is lost; section 5, settings of the system and a protected file
    expect(await guard(behindEnv(line, 'git reset --hard'))).toContain('wipes both the index and the working tree')
    expect(await guard(behindEnv(line, 'launchctl load demo.plist'))).toContain('launchctl')
    // The files a script of `bash -c` writes are not read there, with env or without it.
    if (!line.includes('bash -c')) expect(await guard(behindEnv(line, 'tee .git/config'))).toContain('a hook or the config of a git repository')
  })

  it.concurrent.each(SUDO_RUNS)('sees the command behind sudo and any assignment: %j', async (line) => {
    expect(await guard(behindEnv(line, 'git reset --hard'))).toContain('wipes both the index and the working tree')
  })

  it.concurrent.each(ENV_UNREADABLE)('fails closed for a merge, a push or a mark in words it cannot read, and lets the rest go: %j', async (line) => {
    for (const command of ['gh pr merge 1 --admin', 'git push origin HEAD:main']) expect(await guard(behindEnv(line, command))).toContain('the words after env cannot be read')
    expect(await guard(behindEnv(line, 'node x.js'))).toBeNull()
  })

  it.concurrent.each([...ENV_USUAL, ...ENV_USUAL_CHECKS])('lets a usual command go: %j', async (command) => {
    expect(await guard(command)).toBeNull()
  })
})
