// What a scheduled run writes to GitHub waits for a person on Claude Code and on Codex by one rule (worfy-polish ticket
// 373). The commands of one list go through the two hooks that hold a run: the PreToolUse guard of worfy on Claude Code
// (src/main/vendors/claude/push-guard.ts), which puts a write to the owner, and the guard hook of the Harness on Codex
// (harness/hooks/guard.mjs, started as Codex starts it), which refuses it. A command that one of them holds and the other
// lets through is red here. No command of the list is run.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { scheduledPushGuard } from '../../src/main/vendors/claude/push-guard'
import { removeTestTree } from '../remove'
import { SCHEDULED_BASH_READS, SCHEDULED_READS, SCHEDULED_WRITES } from '../scheduled-run-commands'
import { scriptNode } from '../script-node'
import { withoutSessionVariables } from '../session-variables'

const GUARD = join(import.meta.dirname, '..', '..', 'harness', 'hooks', 'guard.mjs')
let root: string

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-run-writes-')))
  for (const folder of ['home', 'harness', 'project']) mkdirSync(join(root, folder))
})

afterAll(() => removeTestTree(root))

/** Whether worfy's guard of a run on Claude Code puts `command` to the owner. */
async function asksOnClaude(command: string): Promise<boolean> {
  let asked = false
  const guard = scheduledPushGuard({
    active: () => true,
    judge: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
    park: () => {
      asked = true
      return Promise.resolve({ outcome: 'answered', option: 'deny', kind: 'deny' })
    },
  })
  const decision = await guard('Bash', { command }, '/nowhere', { toolUseId: 't', signal: new AbortController().signal })
  expect(decision.allow).toBe(!asked)
  return asked
}

/** What the guard hook answers to a shell command of a Codex Session: the reason of a refusal, null when the command goes on. */
const codexAnswer = (command: unknown, more?: NodeJS.ProcessEnv): Promise<string | null> => codexInput({ command }, more)

/** The same for the whole input of the tool. */
function codexInput(input: unknown, more: NodeJS.ProcessEnv = { WORFY_SCHEDULED_RUN: '1' }): Promise<string | null> {
  const env = { ...withoutSessionVariables(process.env), HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), HARNESS_HOME: join(root, 'harness'), ...more }
  const child = spawn(scriptNode(), [GUARD], { env, windowsHide: true })
  let out = ''
  child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text))
  child.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', turn_id: 'turn-1', tool_name: 'Bash', tool_input: input, cwd: join(root, 'project') }))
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

describe('a write to GitHub of a scheduled run, on Claude Code and on Codex', () => {
  it.concurrent.each(SCHEDULED_WRITES)('waits on both: %j (%s)', async (command, name) => {
    expect(await asksOnClaude(command)).toBe(true)
    const pushes = /^git |^gh pr (create|new)$/.test(name)
    expect(await codexAnswer(command)).toContain(`\`${name}\`: A scheduled run does not ${pushes ? 'push' : 'write to GitHub'}: it waits for a person`)
  })

  it.concurrent.each(process.platform === 'win32' ? SCHEDULED_READS : [...SCHEDULED_READS, ...SCHEDULED_BASH_READS])('goes on both: %j', async (command) => {
    expect(await asksOnClaude(command)).toBe(false)
    expect(await codexAnswer(command)).toBeNull()
  })

  it('a command the rule cannot read waits on both', async () => {
    const deep = '$('.repeat(40) + 'ls'
    expect(await asksOnClaude(deep)).toBe(true)
    expect(await codexAnswer(deep)).toContain('This is a command nested too deep to read')
    expect(await codexAnswer(['git', 'push'])).toContain('This is a command that could not be read')
  })

  it.each([undefined, null, {}, { command: null }, { command: [] }])('an input of the shell tool that holds no command waits in a run alone: %j', async (input) => {
    expect(await codexInput(input)).toContain('This is a command that could not be read')
    expect(await codexInput(input, {})).toBeNull()
  })

  it('an empty command writes nothing', async () => {
    expect(await codexAnswer(' ')).toBeNull()
  })

  it('a long command is answered before the hook runs out of time', async () => {
    expect(await codexAnswer('(('.repeat(60_000) + '\ngh pr comment 7 -b y')).toContain('`gh pr comment`')
  })

  it('a Codex Session of a person, and one of Autopilot, writes as before', async () => {
    expect(await codexAnswer('gh pr comment 7 -b y', {})).toBeNull()
    expect(await codexAnswer('gh pr comment 7 -b y', { WORFY_UNATTENDED: '1' })).toBeNull()
    expect(await codexAnswer('git push origin HEAD:topic', { WORFY_UNATTENDED: '1' })).toBeNull()
  })
})
