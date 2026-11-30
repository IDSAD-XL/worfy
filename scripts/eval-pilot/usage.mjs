#!/usr/bin/env node
// node scripts/eval-pilot/usage.mjs
//
// Prints the plan's usage as JSON (the data behind `/usage`), or `null` when the SDK has no usage
// request: the weekly share the pilot runner (scripts/eval-pilot.mjs) stops at. It asks the way worfy's
// Limits probe does (src/main/vendors/claude/limits.ts, sdkUsageReader and usageOptions; that module
// is TypeScript of the app and cannot be imported here, so the few lines are repeated): a short-lived
// Claude Code process of the Agent SDK in streaming-input mode that never gets a user message, answers
// the usage control request and is closed. It spends no model tokens and keeps no transcript: no
// settings, no MCP servers, no tools, no API key (the plan's limits come with the sign-in of this
// machine), in a new empty folder that is removed after.
//
// Exit code: 0 — the answer printed; 1 — no answer within 30 s, or the SDK failed.
import { mkdtempSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { claudeBinary, cleanEnv, KEY_VARIABLES } from '../eval-run-env.mjs'
import { removeTree } from '../remove-tree.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** The SDK's name for the usage request, as USAGE_METHOD of src/main/vendors/claude/limits.ts. */
const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET'
const TIMEOUT_MS = 30_000

const fail = (message) => {
  process.stderr.write(`eval-pilot usage: ${message}\n`)
  process.exit(1)
}

const { query } = await import(pathToFileURL(createRequire(join(REPO, 'package.json')).resolve('@anthropic-ai/claude-agent-sdk')).href)
const executable = claudeBinary(REPO, fail)
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'eval-pilot-usage-')))
const env = { ...cleanEnv(), DISABLE_TELEMETRY: '1' }
for (const key of KEY_VARIABLES) delete env[key]
const silence = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) }
const handle = query({
  prompt: silence,
  options: {
    cwd,
    env,
    settingSources: [],
    mcpServers: {},
    strictMcpConfig: true,
    tools: [],
    permissionMode: 'dontAsk',
    persistSession: false,
    stderr: () => undefined,
    pathToClaudeCodeExecutable: executable,
  },
})
let timer
let problem = null
try {
  const method = handle[USAGE_METHOD]
  const answer =
    typeof method !== 'function'
      ? null
      : await Promise.race([
          method.call(handle, { skipBehaviors: true }),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`no answer within ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS)
          }),
        ])
  process.stdout.write(`${JSON.stringify(answer ?? null)}\n`)
} catch (error) {
  problem = error instanceof Error ? error.message : String(error)
} finally {
  clearTimeout(timer)
  try {
    handle.close()
  } catch {
    // closed already
  }
  removeTree(cwd)
}
if (problem) fail(problem)
process.exit(0)
