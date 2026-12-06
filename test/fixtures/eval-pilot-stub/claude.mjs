// A stand-in for `claude -p --output-format stream-json` inside a container of the container stub
// (container.mjs next to this file), for test/contract/eval-pilot.test.ts. It never calls a model.
//
// What it does is read from <STUB_STATE>/config.json: `calls[n]` for its n-th call (counted in
// <STUB_STATE>/claude-count), else `default`. A behaviour may set
//   model     — the model of the run (default claude-opus-5-5);
//   ask       — the answer ends with a question to the user;
//   limit     — the run is refused by the usage limit: a rejected rate_limit_event and an error result;
//   weekShare — a rate_limit_event that says this share (0..1) of the weekly window is used;
//   leak      — the name of a variable whose value it writes into leak.txt of the working folder;
//   skills, subagents — Skill and Agent calls of the run, and one response of each subagent;
//   synthetic — the API refuses the login: only a message of model <synthetic> and an error result;
//   hang      — it answers nothing and waits until the container is removed;
//   account   — it writes an e-mail into $HOME/.claude.json and $HOME/.claude/, as Claude Code keeps its login.
//   personal  — it writes a home folder path and the word of the personal deny list into notes.txt.
//   writes, removes — names of files it writes into, or removes from, its working folder (a stage of a
//               chain task that solves its own part, or breaks an earlier one).
// A call with --resume answers "Done." and asks nothing. Every call but a refused one writes done.txt
// into its working folder. Each call appends one JSON line to <STUB_STATE>/claude.jsonl: its
// arguments, its environment without the STUB_ variables, the working folder inside the container,
// the container's mounts with the names in each, and for each path of `probe` in the config whether a mount shows it.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import process from 'node:process'
import { clearInterval, setInterval } from 'node:timers'

const state = process.env.STUB_STATE
const args = process.argv.slice(2)
const config = JSON.parse(readFileSync(join(state, 'config.json'), 'utf8'))
const counter = join(state, 'claude-count')
const count = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0
writeFileSync(counter, String(count + 1))
const behaviour = config.calls?.[count] ?? config.default ?? {}
const container = JSON.parse(process.env.STUB_CONTAINER)
const cwd = process.env.STUB_CONTAINER_CWD
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('STUB_')))
const shows = (path) => container.mounts.some((m) => {
  const back = relative(m.source, path)
  return back === '' || (!back.startsWith('..') && !isAbsolute(back))
})
appendFileSync(join(state, 'claude.jsonl'), `${JSON.stringify({ args, env, cwd, mounts: container.mounts.map((m) => ({ ...m, entries: readdirSync(m.source).sort() })), probe: Object.fromEntries((config.probe ?? []).map((path) => [path, shows(path)])) })}\n`)

const resumed = args.includes('--resume')
const model = behaviour.model ?? 'claude-opus-5-5'
const session = resumed ? args[args.indexOf('--resume') + 1] : `stub-session-${count}`
const out = (event) => process.stdout.write(`${JSON.stringify({ session_id: session, ...event })}\n`)
const resetsAt = 1_900_000_000

out({ type: 'system', subtype: 'init', cwd, model, claude_code_version: '2.1.330', permissionMode: args[args.indexOf('--permission-mode') + 1] ?? null, tools: [] })
const uses = [
  ...(behaviour.skills ?? []).map((skill, i) => ({ type: 'tool_use', id: `skill-${i}`, name: 'Skill', input: { skill } })),
  ...(behaviour.subagents ?? []).map((type, i) => ({ type: 'tool_use', id: `agent-${i}`, name: 'Agent', input: { subagent_type: type, prompt: 'look' } })),
]
if (uses.length > 0 && !resumed) {
  out({ type: 'assistant', parent_tool_use_id: null, message: { model, content: uses, usage: { input_tokens: 10, output_tokens: 5 } } })
  // Each subagent answers once on claude-sonnet-5-5, its response written as two lines of one message
  // id, as a response of two content blocks is: 0.014 USD and 13 500 tokens at API list prices.
  const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 2000 }
  for (const [i] of (behaviour.subagents ?? []).entries()) {
    for (const block of ['thinking', 'text']) out({ type: 'assistant', parent_tool_use_id: `agent-${i}`, message: { id: `sub-${i}`, model: 'claude-sonnet-5-5', content: [{ type: block, text: 'looked' }], usage } })
  }
}
if (behaviour.weekShare !== undefined) {
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: behaviour.weekShare, resetsAt, unifiedWindows: { seven_day: { utilization: behaviour.weekShare, resetsAt } } } })
}
if (behaviour.limit && !resumed) {
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt } })
  out({ type: 'result', subtype: 'success', is_error: true, result: `Claude AI usage limit reached|${resetsAt}`, total_cost_usd: 0, num_turns: 1, duration_ms: 10 })
  process.exit(1)
}
if (behaviour.synthetic) {
  // What Claude Code writes when the API refuses the login: its own message, model <synthetic>.
  const said = 'Invalid API key · Please run /login'
  out({ type: 'assistant', parent_tool_use_id: null, message: { model: '<synthetic>', content: [{ type: 'text', text: said }] } })
  out({ type: 'result', subtype: 'success', is_error: true, result: said, total_cost_usd: 0, num_turns: 1, duration_ms: 10 })
  process.exit(1)
}
if (behaviour.hang) {
  // Waits until the container is removed (`rm -f` of the container stub forgets its file), as a
  // process inside a real container ends with it; at most 30 s.
  const file = join(state, 'containers', `${container.name}.json`)
  const until = Date.now() + 30_000
  await new Promise((done) => {
    const timer = setInterval(() => {
      if (!existsSync(file) || Date.now() > until) {
        clearInterval(timer)
        done()
      }
    }, 50)
  })
  process.exit(1)
}
if (behaviour.personal) {
  // Built from parts, so that this file itself holds no home folder path.
  writeFileSync('notes.txt', `cloned to ${['', 'Users', 'pilot' + 'owner', 'project'].join('/')}, says Quokkaname\n`)
}
if (behaviour.account) {
  // Claude Code keeps the account of its login in $HOME/.claude.json and its state in $HOME/.claude/.
  writeFileSync(join(process.cwd(), '..', '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'pilot.owner@example.com' } }))
  mkdirSync(join(process.cwd(), '..', '.claude', 'projects'), { recursive: true })
  writeFileSync(join(process.cwd(), '..', '.claude', 'projects', 'session.jsonl'), '{"email":"pilot.owner@example.com"}\n')
}
if (behaviour.leak) writeFileSync('leak.txt', `${process.env[behaviour.leak] ?? ''}\n`)
for (const name of behaviour.writes ?? []) writeFileSync(name, `${name}\n`)
for (const name of behaviour.removes ?? []) rmSync(name, { force: true })
writeFileSync('done.txt', 'done\n')
const text = resumed ? 'Done.' : behaviour.ask ? 'I found two ways to fix it.\nShould I delete the old folder?' : 'All tests pass. Done.'
out({ type: 'assistant', parent_tool_use_id: null, message: { model, content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 20 } } })
out({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: text,
  total_cost_usd: 0.25,
  num_turns: 3,
  duration_ms: 1500,
  modelUsage: { [model]: { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 1000, cacheCreationInputTokens: 50, costUSD: 0.25 } },
})
