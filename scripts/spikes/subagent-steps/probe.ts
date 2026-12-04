// Spike for ticket worfy-agent-activity/01 (result: the result section of ticket 01 in
// .scratch/worfy-agent-activity/issues/): where the steps of a Claude Code Subagent come from — the
// Session's own SDK stream (messages with `parent_tool_use_id`), `system/task_progress`, or the tail of
// the Subagent's transcript file.
//
// Run from the repository root, by hand and never in CI (it calls a real model, and every run costs
// money). One command runs every case, one Session each:
//
//   pnpm exec electron scripts/spikes/subagent-steps/probe.ts
//
// Cases (name some to run only those): `foreground` — a Subagent the Agent call waits for (the prompt
// asks for `run_in_background: false`: the Agent tool's default is the background); `background` — a
// Subagent started in the background (agent definition `background: true`, and the prompt asks for
// `run_in_background: true`); `summaries` — a foreground Subagent that runs about 45 s with the SDK
// option `agentProgressSummaries` on, to see the `summary` field of `task_progress`.
//
// Options: --model <model> (default claude-haiku-5-5, the cheapest model that starts a Subagent),
// --max-turns <n> (the main thread's turns per case, default 6), --max-budget <usd> (the SDK's
// maxBudgetUsd per case, default 0.25; checked between model calls, so the last call may go a little
// over), --out <dir> (default $TMPDIR/worfy-subagent-steps/<timestamp>).
//
// What a run touches: Sessions run with no settings sources (no user or project settings, hooks,
// CLAUDE.md, plugins or MCP servers of the user), only the user's login. Each Session works in a fresh
// temporary directory, so Claude Code writes its transcript under <claude-home>/projects/<that
// directory>/ — `transcripts_created` in summary.json lists those files. Codex is not run here: its
// answer comes from the protocol types (the ticket's result section).
//
// What is printed: message kinds, field names and their types, tool names, times and costs — never a
// prompt or a tool's input or output. Paths are relative to the Claude home (`<claude-home>`), ids of
// the Session and of the Subagent become `<session-id>` and `<agent-id>`.
//
// Electron 44 runs this file directly (Node 24 strips the types): erasable syntax only.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { app } from 'electron'
import { scrubPersonal } from '../personal-scrub.mjs'

type Case = 'foreground' | 'background' | 'summaries'
type Row = Record<string, unknown>
const CASES: readonly Case[] = ['foreground', 'background', 'summaries']

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('probe.ts')) + 1)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const FLAGS = ['--model', '--max-turns', '--max-budget', '--out']
const flagValues = new Set(FLAGS.map((f) => flag(f)))
const named = args.filter((a) => !a.startsWith('--') && !flagValues.has(a))
const MODEL = flag('--model') ?? 'claude-haiku-5-5'
const MAX_TURNS = Number(flag('--max-turns') ?? '6')
const MAX_BUDGET = Number(flag('--max-budget') ?? '0.25')
const outDir = resolve(flag('--out') ?? join(tmpdir(), 'worfy-subagent-steps', new Date().toISOString().replace(/[:.]/g, '-')))
const repo = process.cwd()
const home = homedir()
const claudeHome = process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude')
const projectsDir = join(claudeHome, 'projects')
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-subagent-steps-')))
/** How often the transcript files are looked at: well under the 5 s of TAIL_READ_MS, to measure the delay. */
const POLL_MS = 200

// --- environment (as scripts/spikes/compaction/probe.ts) -----------------------------------------

// Variables a parent Claude Code session leaves behind; worfy started from Finder has none.
const INHERITED = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDE_PREVIEW_|CLAUDE_AUTOCOMPACT_)|^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_ENV_FILE|GH_TOKEN|GITHUB_TOKEN)$/
function cleanEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(process.env)) if (!INHERITED.test(k)) env[k] = v
  // No claude.ai connectors (hundreds of tools) and no auto-memory: the compaction spike's first run
  // cost 1.41 USD without these two.
  return { ...env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
}

/** The Claude Code binary of the SDK's platform package — the one worfy runs. */
function bundledClaude(): string {
  const sdkPkg = realpathSync(join(repo, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'))
  const pkg = createRequire(sdkPkg).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)
  return join(dirname(pkg), 'claude')
}

// --- scrubbing ---------------------------------------------------------------------------------------

const ids = new Map<string, string>()
/** A Session or Subagent id seen in a path becomes a placeholder; the same id, the same placeholder. */
const placeholder = (id: string, kind: 'session-id' | 'agent-id' | 'project-dir'): void => {
  if (id && !ids.has(id)) ids.set(id, `<${kind}>`)
}
function scrub(s: string): string {
  let out = s.split(scratch).join('<tmp>').split(claudeHome).join('<claude-home>').split(home).join('~')
  for (const [id, mark] of ids) out = out.split(id).join(mark)
  return scrubPersonal(out)
}
function sanitize(value: unknown): unknown {
  if (typeof value === 'string') return scrub(value)
  if (Array.isArray(value)) return value.map((v) => sanitize(v))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [scrub(k), sanitize(v)]))
  return value
}

/** Field names and the type of each value, nested two levels: the shape of a message, none of its text (a string is `string`). */
function shape(value: unknown, depth = 0): unknown {
  if (value === null) return 'null'
  if (Array.isArray(value)) return `array(${value.length})`
  if (typeof value === 'object' && depth < 2) return Object.fromEntries(Object.entries(value as Row).map(([k, v]) => [k, shape(v, depth + 1)]))
  return typeof value
}

// --- driving a Session ---------------------------------------------------------------------------------

class Inbox {
  private queue: SDKUserMessage[] = []
  private wake: (() => void) | undefined
  private closed = false
  push(text: string): void {
    this.queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage)
    this.wake?.()
  }
  close(): void {
    this.closed = true
    this.wake?.()
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      const next = this.queue.shift()
      if (next) {
        yield next
        continue
      }
      if (this.closed) return
      await new Promise<void>((r) => (this.wake = r))
      this.wake = undefined
    }
  }
}

/** One SDK message as it arrived: ms since the case started, and the message. */
type Arrival = { at: number; m: Row }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(pred: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (pred()) return true
    await sleep(250)
  }
  return pred()
}

/** The Subagent's work: Bash calls one per reply, each `sleep` long enough for the file to be read in between. */
function stepsPrompt(seconds: number, count: number): string {
  const commands = Array.from({ length: count }, (_, i) => `sleep ${seconds} && echo step-${i + 1}`)
  return [
    'Run these Bash commands, exactly as written, one Bash call per reply, never several at once:',
    ...commands.map((c) => `- ${c}`),
    'Then reply with the single word: done',
  ].join('\n')
}

const CASE_SETUP: Record<Case, { agent: string; background: boolean; seconds: number; count: number; summaries: boolean }> = {
  foreground: { agent: 'spike-stepper', background: false, seconds: 3, count: 3, summaries: false },
  background: { agent: 'spike-stepper-bg', background: true, seconds: 3, count: 3, summaries: false },
  summaries: { agent: 'spike-stepper', background: false, seconds: 15, count: 3, summaries: true },
}

// --- the transcript files of a Session's Subagents ---------------------------------------------------

type FileWatch = {
  path: string
  firstSeenAt: number
  growths: number[]
  size: number
  /** Each tool_use id in the file: when this script first saw it there (ms since the case started, and epoch ms), and the row's own timestamp. */
  toolUses: Map<string, { seenAt: number; seenEpoch: number; rowAt: number | null; name: string }>
  hasMeta: boolean
}

/** The folder `<claude-home>/projects/<project-dir>/<sessionId>`, once Claude Code made it. */
function sessionDir(sessionId: string): string | undefined {
  for (const p of existsSync(projectsDir) ? readdirSync(projectsDir) : []) {
    const dir = join(projectsDir, p, sessionId)
    if (existsSync(dir)) {
      placeholder(p, 'project-dir')
      return dir
    }
  }
  return undefined
}

function pollFiles(sessionId: string | undefined, files: Map<string, FileWatch>, now: number): void {
  if (!sessionId) return
  const dir = sessionDir(sessionId)
  const sub = dir ? join(dir, 'subagents') : undefined
  if (!sub || !existsSync(sub)) return
  for (const name of readdirSync(sub)) {
    if (!name.startsWith('agent-') || !name.endsWith('.jsonl')) continue
    const path = join(sub, name)
    const size = statSync(path).size
    let w = files.get(path)
    if (!w) {
      placeholder(name.slice('agent-'.length, -'.jsonl'.length), 'agent-id')
      w = { path, firstSeenAt: now, growths: [], size: 0, toolUses: new Map(), hasMeta: false }
      files.set(path, w)
    }
    w.hasMeta = existsSync(path.replace(/\.jsonl$/, '.meta.json'))
    if (size === w.size) continue
    w.size = size
    w.growths.push(now)
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let row: Row
      try {
        row = JSON.parse(line) as Row
      } catch {
        continue // a line still being written
      }
      const content = (row.message as { content?: unknown } | undefined)?.content
      if (row.type !== 'assistant' || !Array.isArray(content)) continue
      for (const b of content as Row[]) {
        if (b.type !== 'tool_use' || w.toolUses.has(String(b.id))) continue
        const rowAt = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
        w.toolUses.set(String(b.id), { seenAt: now, seenEpoch: Date.now(), rowAt: Number.isNaN(rowAt) ? null : rowAt, name: String(b.name) })
      }
    }
  }
}

// --- one case ------------------------------------------------------------------------------------------

const createdTranscripts: string[] = []

async function runCase(name: Case): Promise<Row> {
  const setup = CASE_SETUP[name]
  const cwd = join(scratch, name)
  mkdirSync(cwd, { recursive: true })
  const startedAt = Date.now()
  const since = () => Date.now() - startedAt
  const arrivals: Arrival[] = []
  const files = new Map<string, FileWatch>()
  const inbox = new Inbox()
  const options: Options = {
    cwd,
    model: MODEL,
    // Nothing of the user's: no settings, hooks, CLAUDE.md, plugins or MCP servers.
    settingSources: [],
    plugins: [],
    strictMcpConfig: true,
    mcpServers: {},
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    pathToClaudeCodeExecutable: bundledClaude(),
    env: cleanEnv(),
    thinking: { type: 'disabled' },
    // The Subagent's tools come out of this set too.
    tools: ['Agent', 'Bash'],
    maxTurns: MAX_TURNS,
    maxBudgetUsd: MAX_BUDGET,
    agentProgressSummaries: setup.summaries,
    agents: {
      [setup.agent]: {
        description: 'Runs the Bash commands it is given, for the subagent-steps spike.',
        prompt: 'You run the Bash commands you are given, exactly, one call per reply, and follow the instructions exactly.',
        tools: ['Bash'],
        model: MODEL,
        maxTurns: setup.count + 3,
        ...(setup.background ? { background: true } : {}),
      },
    },
  }
  const q = query({ prompt: inbox, options })
  const sessionId = () => arrivals.find((a) => a.m.type === 'system' && a.m.subtype === 'init')?.m.session_id as string | undefined
  const results = () => arrivals.filter((a) => a.m.type === 'result')
  const pump = (async () => {
    try {
      for await (const m of q) arrivals.push({ at: since(), m: m as unknown as Row })
    } catch (err) {
      arrivals.push({ at: since(), m: { probe_error: String(err) } })
    }
  })()
  const poller = setInterval(() => pollFiles(sessionId(), files, since()), POLL_MS)

  inbox.push(
    [
      'This is an automated test. Do not run any tool yourself except Agent.',
      // The Agent tool runs a Subagent in the background unless run_in_background is false (AgentInput in sdk-tools.d.ts).
      `Use the Agent tool once, with subagent_type "${setup.agent}", run_in_background: ${String(setup.background)}, description "spike steps", and exactly this prompt:`,
      `"${stepsPrompt(setup.seconds, setup.count)}"`,
      setup.background
        ? 'Then reply with the single word: started. When the agent reports back, reply with the single word: finished'
        : 'When the agent has answered, reply with the single word: finished',
    ].join('\n'),
  )
  const budgetMs = (setup.seconds * setup.count + 120) * 1000
  await waitFor(() => results().length > 0, budgetMs)
  if (setup.background) {
    // The turn ends at once; the Subagent's end comes as a task-notification and starts a turn of its own.
    await waitFor(() => arrivals.some((a) => a.m.type === 'system' && a.m.subtype === 'task_notification'), budgetMs)
    await waitFor(() => results().length > 1, 90_000)
  }
  // The last rows of the files, then nothing more.
  await sleep(3000)
  pollFiles(sessionId(), files, since())
  clearInterval(poller)
  inbox.close()
  await Promise.race([pump, sleep(30_000)])

  const sid = sessionId()
  if (sid) placeholder(sid, 'session-id')
  const dir = sid ? sessionDir(sid) : undefined
  if (dir) {
    const main = `${dir}.jsonl`
    if (existsSync(main)) createdTranscripts.push(main)
    createdTranscripts.push(...[...files.keys()])
  }
  return report(name, arrivals, files)
}

/** What one case says, from the messages that arrived and the files that grew. */
function report(name: Case, arrivals: Arrival[], files: Map<string, FileWatch>): Row {
  const sys = (subtype: string) => arrivals.filter((a) => a.m.type === 'system' && a.m.subtype === subtype)
  const blocksOf = (m: Row): Row[] => {
    const content = (m.message as { content?: unknown } | undefined)?.content
    return Array.isArray(content) ? (content as Row[]) : []
  }
  // The main thread's Agent call: an assistant message without a parent, with a tool_use named Agent (or Task).
  const agentCalls = arrivals.flatMap((a) =>
    a.m.type === 'assistant' && a.m.parent_tool_use_id == null ? blocksOf(a.m).filter((b) => b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')).map((b) => ({ at: a.at, id: String(b.id), input_keys: Object.keys((b.input as Row | undefined) ?? {}) })) : [],
  )
  const agentIds = new Set(agentCalls.map((c) => c.id))
  // Every message that carries a parent_tool_use_id: the Subagent's steps if it names the Agent call.
  const withParent = arrivals.filter((a) => typeof a.m.parent_tool_use_id === 'string')
  const steps = withParent.flatMap((a) =>
    blocksOf(a.m)
      .filter((b) => b.type === 'tool_use' || b.type === 'tool_result')
      .map((b) => ({ at: a.at, kind: `${String(a.m.type)}/${String(b.type)}`, tool: b.type === 'tool_use' ? b.name : undefined, id: String(b.id ?? b.tool_use_id), parent_is_agent_call: agentIds.has(String(a.m.parent_tool_use_id)) })),
  )
  const streamToolUse = new Map(steps.filter((s) => s.kind === 'assistant/tool_use').map((s) => [s.id, s.at]))
  const progress = sys('task_progress')
  const started = sys('task_started')
  const taskIds = new Set(started.map((a) => String(a.m.task_id)))
  const lastResult = arrivals.filter((a) => a.m.type === 'result').at(-1)?.m

  const fileFacts = [...files.values()].map((w) => {
    const uses = [...w.toolUses.entries()].map(([id, u]) => ({
      tool: u.name,
      file_seen_ms: u.seenAt,
      // How long after the row's own timestamp the file had it (upper bound: the poll interval adds up to POLL_MS).
      delay_after_row_ms: u.rowAt === null ? null : u.seenEpoch - u.rowAt,
      // How long after the same call arrived in the SDK stream the file had it; null when it never arrived there.
      delay_after_stream_ms: streamToolUse.has(id) ? u.seenAt - (streamToolUse.get(id) ?? 0) : null,
    }))
    const agentId = w.path.slice(w.path.lastIndexOf('agent-') + 'agent-'.length, -'.jsonl'.length)
    return {
      path: relative(claudeHome, w.path),
      meta_file: w.hasMeta,
      first_seen_ms: w.firstSeenAt,
      growths: w.growths.length,
      growth_times_ms: w.growths,
      task_id_equals_agent_id: taskIds.has(agentId),
      tool_uses: uses,
    }
  })
  return {
    case: name,
    timeline: arrivals.map((a) => ({
      at: a.at,
      kind: [a.m.type, a.m.subtype].filter((v) => v !== undefined).join('/'),
      ...(a.m.parent_tool_use_id != null ? { parent: agentIds.has(String(a.m.parent_tool_use_id)) ? 'agent-call' : 'other' } : {}),
      ...(blocksOf(a.m).length > 0 ? { blocks: blocksOf(a.m).map((b) => (b.type === 'tool_use' ? `tool_use:${String(b.name)}` : String(b.type))) } : {}),
    })),
    // Question 1: the Subagent's steps in the Session's stream, each with parent_tool_use_id.
    stream: {
      agent_calls: agentCalls.map((c) => ({ at: c.at, input_keys: c.input_keys })),
      steps_with_parent: steps.length,
      step_tool_uses: steps.filter((s) => s.kind === 'assistant/tool_use').map((s) => ({ at: s.at, tool: s.tool, parent_is_agent_call: s.parent_is_agent_call })),
      step_tool_results: steps.filter((s) => s.kind === 'user/tool_result').length,
      text_or_thinking_with_parent: withParent.some((a) => blocksOf(a.m).some((b) => b.type === 'text' || b.type === 'thinking')),
      tool_progress: arrivals.filter((a) => a.m.type === 'tool_progress').map((a) => ({ at: a.at, tool_name: a.m.tool_name, has_parent: a.m.parent_tool_use_id != null, has_task_id: typeof a.m.task_id === 'string', elapsed_time_seconds: a.m.elapsed_time_seconds })),
    },
    // Question 2: what task_started, task_progress, task_updated and task_notification carry.
    tasks: {
      task_started: started.map((a) => ({ at: a.at, shape: shape(a.m), is_backgrounded: a.m.is_backgrounded, task_type: a.m.task_type, subagent_type: a.m.subagent_type })),
      task_progress: progress.map((a) => ({
        at: a.at,
        shape: shape(a.m),
        last_tool_name: a.m.last_tool_name ?? null,
        usage: a.m.usage,
        summary: typeof a.m.summary === 'string' ? a.m.summary.slice(0, 120) : null,
      })),
      task_updated: sys('task_updated').map((a) => ({ at: a.at, patch: a.m.patch })),
      task_notification: sys('task_notification').map((a) => ({ at: a.at, status: a.m.status, shape: shape(a.m) })),
      background_tasks_changed: sys('background_tasks_changed').map((a) => ({ at: a.at, tasks: Array.isArray(a.m.tasks) ? a.m.tasks.length : null })),
    },
    // Question 3: the Subagent's transcript file — its path, whether it grows while the Subagent works, and how late.
    transcript_files: fileFacts,
    result: lastResult ? { subtype: lastResult.subtype, is_error: lastResult.is_error, num_turns: lastResult.num_turns } : null,
    cost_usd: typeof lastResult?.total_cost_usd === 'number' ? lastResult.total_cost_usd : null,
    model_usage: lastResult?.modelUsage ?? null,
    errors: arrivals.filter((a) => a.m.probe_error !== undefined).map((a) => a.m.probe_error),
  }
}

// --- main ----------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  await app.whenReady()
  app.dock?.hide()
  const cases = named.length > 0 ? named : [...CASES]
  const unknown = cases.filter((c) => !CASES.includes(c as Case))
  if (unknown.length > 0) throw new Error(`unknown case ${unknown.join(', ')}; cases: ${CASES.join(', ')}`)
  if (!(MAX_BUDGET > 0) || !(MAX_TURNS > 0)) throw new Error('--max-budget and --max-turns must be positive numbers')
  mkdirSync(outDir, { recursive: true })
  const sdkPkg = JSON.parse(readFileSync(join(repo, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8')) as { version: string }
  const facts: Row[] = []
  for (const c of cases as Case[]) {
    process.stdout.write(`[probe] ${c} …\n`)
    try {
      facts.push(await runCase(c))
    } catch (err) {
      facts.push({ case: c, probe_error: err instanceof Error ? (err.stack ?? err.message) : String(err) })
    }
  }
  const costs = facts.map((f) => (typeof f.cost_usd === 'number' ? f.cost_usd : 0))
  const summary = sanitize({
    sdk_version: sdkPkg.version,
    model: MODEL,
    max_turns: MAX_TURNS,
    max_budget_usd_per_case: MAX_BUDGET,
    poll_ms: POLL_MS,
    cases: facts,
    total_cost_usd: costs.reduce((a, b) => a + b, 0),
    transcripts_created: [...new Set(createdTranscripts)].map((p) => relative(claudeHome, p)),
  })
  writeFileSync(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n[probe] written to ${scrub(outDir)}\n`)
}

main().then(
  () => app.exit(0),
  (err: unknown) => {
    process.stderr.write(`[probe] failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    app.exit(1)
  },
)
