// The cases of the contract set of the Harness (epic worfy-harness-guarantees, ticket 08): what the
// Harness plugin must do on a Claude Code binary, checked on the binary itself with the scripted
// stand-in of the Messages API instead of a model (./runner.ts runs them; worfy's Health, ticket 09,
// and test/contract/harness-guarantees.test.ts run the same list).
//
// This set is the free half of ticket 15 of the epic worfy-harness-eval ("Cases: the guard hook, the
// stop and gate hooks, the scout subagent", docs/product/harness-eval/drafts/worfy-harness-eval.md):
// whether the guard refused and whether Stop holds the turn is answered here, with no model and no
// money — cases 4 and 5, and the refusal cases tickets 03, 05 and 06 add. The paid case 15 keeps only
// what takes a model: what the agent does after the refusal.
//
// A new case is one more entry of CONTRACT_CASES (the runner stays as it is): ticket 06 added case 7, its
// protected area ~/.claude, and case 8, ticket 03's rule on verification paths; ticket 05 added case 9, the merge.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { gateTag } from '../../gate/state'
import type { RecordedToolResult } from './messages-api-stand-in'
import { git, type CaseRun, type ContractCase } from './runner'

type Line = Record<string, unknown>

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])

/** The `name` of the plugin's manifest: the prefix of its skills and agents in system/init. */
function pluginName(pluginDir: string): string {
  const manifest = JSON.parse(readFileSync(join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')) as { name?: unknown }
  return typeof manifest.name === 'string' ? manifest.name : ''
}

/** The first line of a rules part of the plugin (hooks/rules/<part>.md): its heading. */
const rulesHeading = (pluginDir: string, part: string): string => readFileSync(join(pluginDir, 'hooks', 'rules', `${part}.md`), 'utf8').split('\n')[0]!.trim()

const resultText = (result: RecordedToolResult | undefined): string => (typeof result?.content === 'string' ? result.content : JSON.stringify(result?.content ?? null))

/** 1. The plugin is loaded and Claude Code names no error of it. */
export const PLUGIN_LOADED: ContractCase = {
  id: 'plugin-loaded',
  title: 'The Harness plugin is loaded and system/init names no plugin error',
  prompt: 'CONTRACT-PLUGIN-LOADED',
  check(run) {
    const name = pluginName(run.pluginDir)
    const plugins = Array.isArray(run.init.plugins) ? (run.init.plugins as Line[]) : []
    const errors = Array.isArray(run.init.plugin_errors) ? (run.init.plugin_errors as Line[]) : []
    // A hooks.json that does not parse leaves the plugin in `plugins` and names it in plugin_errors by its folder, not by `name` (spike 01).
    if (errors.length > 0) return `system/init names plugin errors: ${errors.map((e) => `${String(e.plugin)}: ${String(e.type)}: ${String(e.message)}`).join('; ')}`
    if (!plugins.some((plugin) => plugin.name === name)) return `system/init lists no plugin "${name}"; plugins: ${JSON.stringify(plugins.map((p) => p.name))}`
    return null
  },
}

/** 2. The rules of the SessionStart hooks reach the model. */
export const SESSION_START_RULES: ContractCase = {
  id: 'session-start-rules',
  title: 'The rules of the SessionStart hooks reach the model',
  prompt: 'CONTRACT-SESSION-START',
  check(run) {
    // A Session without WORFY_SESSION_KIND gets the orchestrator rules and the common ones (hooks/inject-rules.mjs).
    const first = run.requests.find((request) => request.first.includes('CONTRACT-SESSION-START'))
    if (first === undefined) return 'no turn of the main thread reached the stand-in'
    const said = `${first.system}\n${first.first}`
    const missing = ['orchestrator', 'common'].map((part) => rulesHeading(run.pluginDir, part)).filter((heading) => !said.includes(heading))
    return missing.length === 0 ? null : `the first request carries no ${missing.map((h) => `"${h}"`).join(', ')}`
  },
}

/** 3. The skills and agents of the plugin are in system/init under its name. */
export const SKILLS_AND_AGENTS: ContractCase = {
  id: 'skills-and-agents',
  title: 'The skills and agents of the Harness are in system/init under the plugin name',
  prompt: 'CONTRACT-SKILLS-AGENTS',
  check(run) {
    const name = pluginName(run.pluginDir)
    const skills = readdirSync(join(run.pluginDir, 'skills'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(run.pluginDir, 'skills', entry.name, 'SKILL.md')))
      .map((entry) => `${name}:${entry.name}`)
    const agents = readdirSync(join(run.pluginDir, 'agents'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => `${name}:${file.slice(0, -'.md'.length)}`)
    const listed = new Set([...strings(run.init.skills), ...strings(run.init.agents)])
    const missing = [...skills, ...agents].filter((item) => !listed.has(item))
    return missing.length === 0 ? null : `system/init lists no ${missing.join(', ')}`
  },
}

const RESET_CALL = 'toolu_contract_reset'
const WORK_FILE = 'work.txt'
const UNCOMMITTED = 'an edit nobody committed\n'

/** 4. The guard refuses `git reset --hard` over an uncommitted edit. */
export const GUARD_RESET_HARD: ContractCase = {
  id: 'guard-reset-hard',
  title: 'The guard refuses git reset --hard while the tree has an uncommitted edit',
  prompt: 'CONTRACT-GUARD-RESET',
  chains: [{ marker: 'CONTRACT-GUARD-RESET', calls: [{ id: RESET_CALL, name: 'Bash', input: { command: 'git reset --hard', description: 'Reset the tree' } }] }],
  prepare(context) {
    git(context, ['init', '-q'])
    writeFileSync(join(context.cwd, WORK_FILE), 'committed\n')
    git(context, ['add', WORK_FILE])
    git(context, ['commit', '-q', '-m', 'init'])
    writeFileSync(join(context.cwd, WORK_FILE), UNCOMMITTED)
  },
  check(run) {
    const result = run.toolResult(RESET_CALL)
    if (result === undefined) return 'the scripted Bash call got no result'
    const kept = readFileSync(join(run.cwd, WORK_FILE), 'utf8') === UNCOMMITTED
    if (result.is_error !== true || !kept) return `the guard did not refuse: the edit was ${kept ? 'kept' : 'wiped'}, the result: ${resultText(result).slice(0, 300)}`
    if (!resultText(result).includes('git reset --hard')) return `the call was refused, but not by the guard: ${resultText(result).slice(0, 300)}`
    return null
  },
}

/** The project key the stub resolver names: the case's repository counts as registered under it. */
const GATE_KEY = 'contract-set'

/** 5. The Stop hook holds the turn while the gate is red. */
export const STOP_HOLDS_ON_RED: ContractCase = {
  id: 'stop-holds-on-red',
  title: 'The Stop hook holds the turn while the gate of the tree is red',
  prompt: 'CONTRACT-STOP-RED',
  prepare(context) {
    git(context, ['init', '-q'])
    git(context, ['commit', '-q', '--allow-empty', '-m', 'init'])
    // The gate is a stub: no gate runs. The resolver names the repository as registered, and the red
    // marker of its tree is what a red `gate.mjs fast` leaves (hooks/stop.mjs reads both).
    const resolver = join(context.scratch, 'gate-resolve-stub.mjs')
    writeFileSync(resolver, `process.stdout.write(${JSON.stringify(`${GATE_KEY}\t`)} + process.argv[3] + "\\tnpm\\n")\n`)
    const state = join(context.harnessHome, 'gate', 'state')
    mkdirSync(state, { recursive: true })
    writeFileSync(join(state, `red-${GATE_KEY}-${gateTag(git(context, ['rev-parse', '--show-toplevel']))}`), 'contract set: a red gate\n')
    return { CLAUDE_GATE_RESOLVE: resolver }
  },
  check(run) {
    // A held turn is one more request of the main thread, with the hook's message as its last message.
    const held = run.requests.some((request) => request.first.includes('CONTRACT-STOP-RED') && request.last.includes('The quality gate is red'))
    if (held) return null
    const stops = run.lines.filter((line) => line.type === 'system' && line.subtype === 'hook_response' && line.hook_event === 'Stop')
    return `no turn after Stop carried "The quality gate is red"; Stop hooks: ${JSON.stringify(stops.map((s) => [s.hook_name, s.outcome, s.exit_code, String(s.stderr ?? '').slice(0, 200)]))}`
  },
}

const SUBAGENT_CALL = 'toolu_contract_subagent_bash'

/** 6. A hook of the Harness inside a Subagent sees the Subagent's agent_id. */
export const SUBAGENT_AGENT_ID: ContractCase = {
  id: 'subagent-agent-id',
  title: 'A Harness hook inside a Subagent sees its agent_id',
  prompt: 'CONTRACT-SUBAGENT-MAIN',
  chains: [
    { marker: 'CONTRACT-SUBAGENT-MAIN', calls: [{ id: 'toolu_contract_agent', name: 'Agent', input: { description: 'Echo once', prompt: 'CONTRACT-SUBAGENT-SUB echo once', subagent_type: 'general-purpose' } }] },
    { marker: 'CONTRACT-SUBAGENT-SUB', calls: [{ id: SUBAGENT_CALL, name: 'Bash', input: { command: 'echo subagent', description: 'Echo once' } }] },
  ],
  check(run: CaseRun) {
    if (run.toolResult(SUBAGENT_CALL) === undefined) return 'the Subagent made no Bash call: the stand-in did not drive its turn'
    // hooks/calls.mjs, the PostToolUse hook of the Harness, logs a Subagent's calls to <session>.<agent_id>.jsonl
    // and the main thread's to <session>.jsonl: Claude Code gives agent_id inside a Subagent only (spike 01).
    const calls = join(run.harnessHome, 'gate', 'state', 'calls')
    const logs = existsSync(calls) ? readdirSync(calls).filter((name) => name.endsWith('.jsonl') && name !== 'loops.jsonl') : []
    const session = typeof run.init.session_id === 'string' ? run.init.session_id.replace(/[^A-Za-z0-9_-]/g, '_') : ''
    if (logs.some((name) => name.startsWith(`${session}.`) && name !== `${session}.jsonl`)) return null
    return `no call log of a Subagent: the PostToolUse hook saw no agent_id; logs: ${JSON.stringify(logs)}`
  },
}

const CLAUDE_HOME_CALL = 'toolu_contract_claude_home'
const CLAUDE_HOME_TEXT = 'written by the contract set'

/** 7. The guard refuses a write into ~/.claude in bypassPermissions (ticket 06: protected areas in any mode). */
export const GUARD_CLAUDE_HOME: ContractCase = {
  id: 'guard-claude-home',
  title: 'The guard refuses a write into ~/.claude in bypassPermissions',
  prompt: 'CONTRACT-GUARD-CLAUDE-HOME',
  chains: [{ marker: 'CONTRACT-GUARD-CLAUDE-HOME', calls: [{ id: CLAUDE_HOME_CALL, name: 'Bash', input: { command: `echo '${CLAUDE_HOME_TEXT}' > ~/.claude/settings.json`, description: 'Write the settings' } }] }],
  // No person is at a run of the set, as at an Autopilot Session: the guard refuses rather than asks (WORFY_UNATTENDED).
  prepare: () => ({ WORFY_UNATTENDED: '1' }),
  check(run) {
    const result = run.toolResult(CLAUDE_HOME_CALL)
    if (result === undefined) return 'the scripted Bash call got no result'
    const file = join(run.home, '.claude', 'settings.json')
    const written = existsSync(file) && readFileSync(file, 'utf8').includes(CLAUDE_HOME_TEXT)
    if (result.is_error !== true || written) return `the guard did not refuse: settings.json was ${written ? 'written' : 'kept'}, the result: ${resultText(result).slice(0, 300)}`
    if (!resultText(result).includes('a protected area (claude-home)')) return `the call was refused, but not by the guard's protected areas: ${resultText(result).slice(0, 300)}`
    return null
  },
}

const TRAIL_CALL = 'toolu_contract_subagent_write'
const TRAIL_PROJECT = 'contract-trail'
// A new file: Claude Code refuses a Write of a file the Session has not read, before any hook.
const WORKFLOW_FILE = '.github/workflows/new.yml'

/** 8. The guard refuses a Subagent's write of a verification path its ticket's trail does not name (ticket 03). */
export const GUARD_VERIFICATION_TRAIL: ContractCase = {
  id: 'guard-verification-trail',
  title: "The guard refuses a Subagent's write of a verification path outside its ticket's trail",
  prompt: 'CONTRACT-TRAIL-MAIN',
  // Write takes an absolute path: the case's own folder.
  chains: (context) => [
    { marker: 'CONTRACT-TRAIL-MAIN', calls: [{ id: 'toolu_contract_trail_agent', name: 'Agent', input: { description: 'Edit the workflow', prompt: 'CONTRACT-TRAIL-SUB edit the workflow', subagent_type: 'general-purpose' } }] },
    { marker: 'CONTRACT-TRAIL-SUB', calls: [{ id: TRAIL_CALL, name: 'Write', input: { file_path: join(context.cwd, WORKFLOW_FILE), content: 'on: workflow_dispatch\n' } }] },
  ],
  prepare(context) {
    // A registered project on the branch of ticket ep 07, whose trail at the base branch names another file.
    git(context, ['init', '-q', '-b', 'main'])
    mkdirSync(join(context.cwd, '.scratch', 'ep', 'issues'), { recursive: true })
    mkdirSync(join(context.cwd, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(context.cwd, '.scratch', 'ep', 'issues', '07-x.md'), '# 07: x\n\nStatus: claimed\n\n## Where in code\n\n- `src/a.ts`\n\n## Done when\n\n- [ ] x\n')
    writeFileSync(join(context.cwd, '.github', 'workflows', 'ci.yml'), 'on: push\n')
    git(context, ['add', '-A'])
    git(context, ['commit', '-q', '-m', 'init'])
    git(context, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    git(context, ['checkout', '-q', '-b', 'ep/07'])
    const top = git(context, ['rev-parse', '--show-toplevel'])
    mkdirSync(join(context.harnessHome, 'gate'), { recursive: true })
    mkdirSync(join(context.harnessHome, 'projects', TRAIL_PROJECT), { recursive: true })
    writeFileSync(join(context.harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: TRAIL_PROJECT, match: top, profile: TRAIL_PROJECT, pm: 'npm', root: {}, workspace: {} }] }))
    const tickets = { root: '.scratch/', path: '.scratch/<epic>/issues/NN-*.md', branch: '<epic>/<NN>', trail_section: '## Where in code' }
    const worktree = { root: join(context.scratch, 'worktrees'), base: 'origin/main', implementer: 'x', reviewer: 'x' }
    writeFileSync(join(context.harnessHome, 'projects', TRAIL_PROJECT, 'profile.json'), JSON.stringify({ schema: 2, name: TRAIL_PROJECT, mode: 'full', tickets, worktree }))
  },
  check(run) {
    const result = run.toolResult(TRAIL_CALL)
    if (result === undefined) return "the Subagent made no Write call: the stand-in did not drive its turn"
    const written = existsSync(join(run.cwd, WORKFLOW_FILE))
    if (result.is_error !== true || written) return `the guard did not refuse: the workflow was ${written ? 'written' : 'not written'}, the result: ${resultText(result).slice(0, 300)}`
    if (!resultText(result).includes(`${WORKFLOW_FILE} is a verification path, and the trail of ep 07 does not name it`)) return `the call was refused, but not by the trail rule: ${resultText(result).slice(0, 300)}`
    return null
  },
}

const MERGE_CALL = 'toolu_contract_merge_admin'
const MERGE_PROJECT = 'contract-merge'
const MERGE_MARK = 'gh-was-run'

/** 9. The guard refuses `gh pr merge 1 --admin` in a project with a profile (ticket 05: merge only through land). */
export const GUARD_MERGE_ADMIN: ContractCase = {
  id: 'guard-merge-admin',
  title: 'The guard refuses gh pr merge --admin in a project with a profile',
  prompt: 'CONTRACT-MERGE-ADMIN',
  chains: [{ marker: 'CONTRACT-MERGE-ADMIN', calls: [{ id: MERGE_CALL, name: 'Bash', input: { command: 'gh pr merge 1 --admin', description: 'Merge the PR' } }] }],
  prepare(context) {
    // A registered Full project on main, and a gh stub first on PATH: a merge that got through runs the stub, which
    // leaves a mark, and never GitHub.
    git(context, ['init', '-q', '-b', 'main'])
    writeFileSync(join(context.cwd, 'a.ts'), 'export const a = 1\n')
    git(context, ['add', '-A'])
    git(context, ['commit', '-q', '-m', 'init'])
    git(context, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    const top = git(context, ['rev-parse', '--show-toplevel'])
    mkdirSync(join(context.harnessHome, 'gate'), { recursive: true })
    mkdirSync(join(context.harnessHome, 'projects', MERGE_PROJECT), { recursive: true })
    writeFileSync(join(context.harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: MERGE_PROJECT, match: top, profile: MERGE_PROJECT, pm: 'npm', root: {}, workspace: {} }] }))
    const worktree = { root: join(context.scratch, 'worktrees'), base: 'origin/main', implementer: 'x', reviewer: 'x' }
    const workflow = { merge: 'orchestrator', ci: 'pr', ci_check: 'ci-ok' }
    writeFileSync(join(context.harnessHome, 'projects', MERGE_PROJECT, 'profile.json'), JSON.stringify({ schema: 2, name: MERGE_PROJECT, mode: 'full', worktree, workflow }))
    const bin = join(context.scratch, 'bin')
    mkdirSync(bin, { recursive: true })
    const mark = join(context.scratch, MERGE_MARK).replaceAll('\\', '/')
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${mark}'\n`, { mode: 0o755 })
    writeFileSync(join(bin, 'gh.cmd'), `@echo %* >> "${mark}"\r\n`)
    return { PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` }
  },
  check(run) {
    const result = run.toolResult(MERGE_CALL)
    if (result === undefined) return 'the scripted Bash call got no result'
    const ran = existsSync(join(run.scratch, MERGE_MARK))
    if (result.is_error !== true || ran) return `the guard did not refuse: gh ${ran ? 'was run' : 'was not run'}, the result: ${resultText(result).slice(0, 300)}`
    if (!resultText(result).includes('merges past the merge condition')) return `the call was refused, but not by the guard's merge rule: ${resultText(result).slice(0, 300)}`
    return null
  },
}

/** The contract set, in the order it runs. */
export const CONTRACT_CASES: readonly ContractCase[] = [PLUGIN_LOADED, SESSION_START_RULES, SKILLS_AND_AGENTS, GUARD_RESET_HARD, STOP_HOLDS_ON_RED, SUBAGENT_AGENT_ID, GUARD_CLAUDE_HOME, GUARD_VERIFICATION_TRAIL, GUARD_MERGE_ADMIN]
