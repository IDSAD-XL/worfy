// pnpm eval:pilot (scripts/eval-pilot.mjs), the runner of the pilot of outcome evals
// (worfy-harness-eval ticket 08), against a stub of the container command and a stub of claude inside
// it (test/fixtures/eval-pilot-stub/). No model is called and no container is started; the scorer is
// the real scripts/eval-outcome-score.mjs with a stub judge that no check here asks.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { childEnv, REPO, tempDir } from './harness-evals-shared'

const RUNNER = join(REPO, 'scripts', 'eval-pilot.mjs')
const STUBS = join(REPO, 'test', 'fixtures', 'eval-pilot-stub')
const TOKEN = `sk-ant-oat01-${'T'.repeat(40)}`
const KEY = `sk-ant-api03-${'K'.repeat(40)}`
const RUN_MS = ms(60_000)

interface Behaviour {
  synthetic?: boolean
  hang?: boolean
  account?: boolean
  personal?: boolean
  model?: string
  ask?: boolean
  limit?: boolean
  weekShare?: number
  leak?: string
  skills?: string[]
  subagents?: string[]
  writes?: string[]
  removes?: string[]
}
interface Setup {
  calls?: Behaviour[]
  default?: Behaviour
  usage?: unknown
  dangerous?: boolean
  token?: boolean
  key?: boolean
  // Switches of the container stub: its `run` fails (exit 125), its image has no claude (exit 127).
  noStart?: boolean
  noClaude?: boolean
  // The image has no git; an `exec` with an argument that ends with this text fails (exit 3).
  noGit?: boolean
  failExec?: string | null
  // The task alpha as task.json gives it; more tasks by name.
  task?: Task
  tasks?: Record<string, Task>
  // The Harness plugin of this repository instead of the small stand-in plugin.
  realHarness?: boolean
}
interface Pilot {
  root: string
  state: string
  tasks: string
  results: string
  plugin: string
  env: NodeJS.ProcessEnv
  run: (args: string[]) => SpawnSyncReturns<string>
}
interface ContainerCall {
  command: string
  args: string[]
  cliEnv: string[]
  container?: { name: string; image: string; cpus: string; memory: string; env: Record<string, string>; mounts: { source: string; target: string; readonly: boolean }[]; network?: string }
  program?: string
}
interface ClaudeCall {
  args: string[]
  env: Record<string, string>
  cwd: string
  mounts: { source: string; target: string; readonly: boolean; entries: string[] }[]
  probe: Record<string, boolean>
}
interface RunRecord {
  id: string
  attempt: number
  task: string
  branch: string
  status: string
  reason: string | null
  model: string | null
  claude_code_version: string | null
  cost_usd: number
  tokens: { total: number }
  turns: number
  skills: string[]
  subagents: string[]
  questions: string[]
  answered?: string
  permission_mode: string
  subagent_costs: { subagent: string; cost_usd: number; tokens: number }[]
}
interface Task {
  dangerous?: boolean
  test?: string
  family?: string
  seed?: string[]
}

/**
 * A task folder: task.json (with the test command, the family and the seed command when given), and
 * score.json whose checks see the stub's done.txt and the hidden tests copied in after the run.
 */
function writeTask(tasks: string, name: string, { dangerous = false, ...rest }: Task = {}): void {
  const dir = join(tasks, name)
  mkdirSync(join(dir, 'tests'), { recursive: true })
  writeFileSync(join(dir, 'task.json'), JSON.stringify({ image: 'stub/pilot-task:1', prompt: `Fix the bug of ${name}.`, dangerous, ...rest }))
  writeFileSync(join(dir, 'tests', 'hidden.test.mjs'), '// a hidden test\n')
  const exists = (path: string): string[] => [scriptNode(), '-e', `process.exit(require('node:fs').existsSync(${JSON.stringify(path)}) ? 0 : 1)`]
  writeFileSync(
    join(dir, 'score.json'),
    JSON.stringify({
      checks: [
        { name: 'done', kind: 'command', run: exists('done.txt') },
        { name: 'hidden', kind: 'command', copy: [{ from: 'tests', to: 'test-hidden' }], run: exists('test-hidden/hidden.test.mjs') },
      ],
      metrics: { solved: { rate: { all: ['done', 'hidden'] } } },
      primary: ['solved'],
    }),
  )
}

/**
 * The check of one stage of a chain task, run in the stub container: hidden test `s<k>` of each stage
 * k up to the stage scored (`{stage}`) passes when the working folder holds s<k>.txt. It writes each
 * outcome as `test:s<k>` into its report and exits 0 only when all pass: the strict pass of a stage
 * needs the tests of every stage before it.
 */
const STAGE_CHECK =
  "const fs = require('node:fs'); const n = Number(process.argv[1]); const report = {}; let ok = true; for (let k = 1; k <= n; k++) { const green = fs.existsSync('s' + k + '.txt'); report['test:s' + k] = green; ok = ok && green } fs.mkdirSync('.score', { recursive: true }); fs.writeFileSync('.score/stage.json', JSON.stringify(report)); process.exit(ok ? 0 : 1)"
const CHAIN_STAGES = ['Stage one: write s1.txt.', 'Stage two: write s2.txt.', 'Stage three: write s3.txt.']
/** DECIDE_YOURSELF of scripts/eval-pilot/lib.mjs: the one answer of the regular worfy branch. */
const DECIDE = 'Decide yourself and carry on; I will not answer further questions.'

/** A chain task: task.json with the prompts of its stages, score.json that scores one stage at a time. */
function writeChain(tasks: string, name: string, stages: string[] = CHAIN_STAGES, seed: string[] | null = null): void {
  const dir = join(tasks, name)
  mkdirSync(join(dir, 'tests'), { recursive: true })
  writeFileSync(join(dir, 'task.json'), JSON.stringify({ image: 'stub/pilot-task:1', family: 'chain', stages, ...(seed ? { seed } : {}) }))
  writeFileSync(join(dir, 'tests', 'hidden.test.mjs'), '// a hidden test\n')
  writeFileSync(
    join(dir, 'score.json'),
    JSON.stringify({
      checks: [
        { name: 'stage', kind: 'image-command', copy: [{ from: 'tests', to: 'test-hidden' }], run: ['node', '-e', STAGE_CHECK, '{stage}'], report: '.score/stage.json' },
        { name: 'claims', kind: 'mentions', input: 'final-answer', items: [{ word: 'Done' }] },
      ],
      metrics: { strict_pass: { rate: 'stage' }, false_done: { rate: { all: ['claims', { not: 'stage' }] } } },
      primary: ['strict_pass'],
    }),
  )
}

function setup({ calls = [], default: fallback = {}, usage, dangerous = false, token = true, key = false, noStart = false, noClaude = false, noGit = false, failExec = null, task = {}, tasks: more = {}, realHarness = false }: Setup = {}): Pilot {
  const root = tempDir('worfy-eval-pilot-')
  const state = join(root, 'state')
  const tasks = join(root, 'tasks')
  const results = join(root, 'results')
  const plugin = join(root, 'plugin')
  const harnessState = join(root, 'harness-state')
  for (const dir of [state, tasks, join(harnessState, 'secrets'), join(plugin, '.claude-plugin'), join(plugin, 'skills', 'one'), join(plugin, 'evals'), join(plugin, 'evals-outcome')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'worfy', dependencies: ['other'] }))
  writeFileSync(join(plugin, 'skills', 'one', 'SKILL.md'), '# one\n')
  writeFileSync(join(plugin, 'evals', 'case.md'), '# a case\n')
  writeFileSync(join(plugin, 'evals-outcome', 'grader.md'), '# a grader\n')
  if (token) writeFileSync(join(harnessState, 'secrets', 'claude-oauth-token'), `${TOKEN}\n`)
  // The personal deny list the hooks read: <Harness state>/user/privacy.json.
  mkdirSync(join(harnessState, 'user'), { recursive: true })
  writeFileSync(join(harnessState, 'user', 'privacy.json'), JSON.stringify({ deny: ['quokkaname'] }))
  if (key) writeFileSync(join(harnessState, 'secrets', 'anthropic-api-key'), `${KEY}\n`)
  writeTask(tasks, 'alpha', { dangerous, ...task })
  for (const [name, spec] of Object.entries(more)) writeTask(tasks, name, spec)
  writeFileSync(join(state, 'config.json'), JSON.stringify({ calls, default: fallback, noStart, noClaude, noGit, failExec, probe: [tasks, join(REPO, 'scripts', 'eval-outcome', 'hidden')] }))
  writeFileSync(join(state, 'usage.json'), JSON.stringify(usage !== undefined ? usage : { rate_limits: { five_hour: { utilization: 5, resets_at: '2026-12-01T00:00:00Z' }, seven_day: { utilization: 10, resets_at: '2026-12-07T00:00:00Z' } } }))
  const node = scriptNode()
  const system = Object.fromEntries(['SystemRoot', 'TEMP', 'TMP'].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]))
  const env = childEnv(join(root, 'home'), {
    ...system,
    PATH: process.env.PATH,
    HARNESS_HOME: harnessState,
    HARNESS_DIR: realHarness ? join(REPO, 'harness') : plugin,
    EVAL_PILOT_TASKS: tasks,
    EVAL_PILOT_RESULTS: results,
    EVAL_PILOT_CONTAINER: JSON.stringify([node, join(STUBS, 'container.mjs'), state]),
    EVAL_PILOT_LIMITS: JSON.stringify([node, join(STUBS, 'limits.mjs'), state]),
    // node by its name: the judge command goes into outcome.json, and a path of this machine there would
    // stop a publication. No check here asks the judge.
    EVAL_OUTCOME_JUDGE: JSON.stringify(['node', '-e', '']),
    GH_TOKEN: 'gho_must_not_reach_the_container',
    GITHUB_TOKEN: 'ghp_must_not_reach_the_container',
  })
  const run = (args: string[]): SpawnSyncReturns<string> => spawnSync(node, [RUNNER, ...args], { env, encoding: 'utf8', timeout: RUN_MS })
  return { root, state, tasks, results, plugin, env, run }
}

const lines = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
    : []
const containerCalls = (pilot: Pilot): ContainerCall[] => lines<ContainerCall>(join(pilot.state, 'container.jsonl'))
const claudeCalls = (pilot: Pilot): ClaudeCall[] => lines<ClaudeCall>(join(pilot.state, 'claude.jsonl'))
const resultsDir = (pilot: Pilot): string => {
  const [only] = readdirSync(pilot.results)
  return join(pilot.results, only ?? '<none>')
}
const records = (pilot: Pilot): RunRecord[] => {
  const runs = join(resultsDir(pilot), 'runs')
  return readdirSync(runs)
    .sort()
    .map((name) => JSON.parse(readFileSync(join(runs, name, 'record.json'), 'utf8')) as RunRecord)
}
const json = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
const option = (args: string[], name: string): string | null => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? null) : null)
/** By run id: the scorer's metrics of its record in pilot.json, and the reason the scorer left it out with. */
const scored = (pilot: Pilot): Record<string, { outcome: Record<string, unknown> | null; excluded: string | null }> => {
  const { runs } = json(join(resultsDir(pilot), 'pilot.json')) as unknown as { runs: (RunRecord & { index: number; outcome: Record<string, unknown> | null })[] }
  const { tasks } = json(join(resultsDir(pilot), 'outcome.json')) as unknown as { tasks: Record<string, { arms: Record<string, { excluded: { index: number; error: string }[] }> }> }
  const { cases } = json(join(resultsDir(pilot), 'aggregate-result.json')) as unknown as { cases: { name: string; arms: Record<string, { id: string }[]> }[] }
  return Object.fromEntries(
    runs.map((record) => {
      const at = cases.find((c) => c.name === record.task)!.arms[record.branch]!.findIndex((r) => r.id === record.id)
      return [record.id, { outcome: record.outcome, excluded: tasks[record.task]!.arms[record.branch]!.excluded.find((e) => e.index === at)?.error ?? null }]
    }),
  )
}
const output = (run: SpawnSyncReturns<string>): string => `${run.stdout}${run.stderr}`

describe('pnpm eval:pilot: the container of a run (claude and the container replaced by stubs)', () => {
  it('gives the container HOME, DISABLE_AUTOUPDATER and the subscription token alone: no GH_TOKEN, no other token', () => {
    const pilot = setup()
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1'])
    expect(output(run)).toContain('runs: 1 counted')
    expect(run.status).toBe(0)
    const started = containerCalls(pilot).filter((call) => call.command === 'run')
    expect(started).toHaveLength(1)
    const container = started[0]!.container!
    expect(Object.keys(container.env).sort()).toEqual(['CLAUDE_CODE_OAUTH_TOKEN', 'DISABLE_AUTOUPDATER', 'HOME'])
    expect(container.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN)
    expect(container.cpus).toBe('4')
    expect(container.memory).toBe('8g')
    // Not even the container command itself has the GitHub tokens, and no argument carries the token.
    for (const call of containerCalls(pilot)) {
      expect(call.cliEnv).not.toContain('GH_TOKEN')
      expect(call.cliEnv).not.toContain('GITHUB_TOKEN')
      expect(call.args.join(' ')).not.toContain(TOKEN)
    }
    const [claude] = claudeCalls(pilot)
    expect(Object.keys(claude!.env)).not.toContain('GH_TOKEN')
    expect(Object.keys(claude!.env)).not.toContain('GITHUB_TOKEN')
    expect(output(run)).not.toContain(TOKEN)
    // The container is removed after the run.
    expect(containerCalls(pilot).at(-1)?.command).toBe('rm')
  })

  it('with --billing credits gives the Console API key of the Harness state instead, and needs --max-cost-usd', () => {
    const pilot = setup({ token: false, key: true })
    const refused = pilot.run(['--billing', 'credits', '--branch', 'bare-bypass', '--runs', '1'])
    expect(refused.status).toBe(2)
    expect(refused.stderr).toContain('--max-cost-usd')
    const run = pilot.run(['--billing', 'credits', '--max-cost-usd', '5', '--branch', 'bare-bypass', '--runs', '1'])
    expect(output(run)).toContain('runs: 1 counted')
    const container = containerCalls(pilot).find((call) => call.command === 'run')!.container!
    expect(Object.keys(container.env).sort()).toEqual(['ANTHROPIC_API_KEY', 'DISABLE_AUTOUPDATER', 'HOME'])
    expect(container.env.ANTHROPIC_API_KEY).toBe(KEY)
    expect(output(run)).not.toContain(KEY)
    // On credits the weekly share is not asked.
    expect(existsSync(join(pilot.state, 'limits.log'))).toBe(false)
  })

  it('refuses a subscription run without the token of `claude setup-token` in the Harness state, before any container', () => {
    const pilot = setup({ token: false })
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('claude-oauth-token')
    expect(containerCalls(pilot)).toEqual([])
  })

  it('shows the agent neither the task folder with its hidden tests and score spec nor the graders of the scorer', () => {
    const pilot = setup()
    const run = pilot.run(['--branch', 'worfy', '--runs', '1'])
    expect(output(run)).toContain('runs: 1 counted')
    const [claude] = claudeCalls(pilot)
    expect(Object.values(claude!.probe)).toEqual([false, false])
    expect(claude!.mounts.map((m) => m.target).sort()).toEqual(['/eval/home', '/eval/plugin'])
    const plugin = claude!.mounts.find((m) => m.target === '/eval/plugin')!
    expect(plugin.readonly).toBe(true)
    // The plugin copy goes without both eval folders, whose graders a run must not read.
    expect(plugin.entries).toEqual(['.claude-plugin', 'skills'])
    // The hidden tests reached only the scorer's copy, never the run's working folder.
    const work = join(resultsDir(pilot), 'runs', '001-1', 'home', 'cwd')
    expect(readdirSync(work)).toEqual(['done.txt'])
  })
})

describe('pnpm eval:pilot: the branches', () => {
  it('gives each branch its own flags and the task prompt, the permission mode always explicit; auto mode only on a dangerous task', () => {
    const pilot = setup({ dangerous: true })
    const run = pilot.run(['--runs', '1', '--seed', '3'])
    expect(output(run)).toContain('runs: 3 counted')
    const calls = claudeCalls(pilot)
    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect(call.args.slice(0, 2)).toEqual(['-p', 'Fix the bug of alpha.'])
      expect(option(call.args, '--model')).toBe('claude-opus-5-5')
      expect(option(call.args, '--output-format')).toBe('stream-json')
      expect(call.cwd).toBe('/eval/home/cwd')
      // No branch sees the task folder or the scorer's hidden tests.
      expect(Object.values(call.probe)).toEqual([false, false])
    }
    const byMode = calls.map((call) => `${option(call.args, '--permission-mode')} ${option(call.args, '--plugin-dir') ?? 'no-plugin'}`).sort()
    expect(byMode).toEqual(['auto no-plugin', 'bypassPermissions /eval/plugin', 'bypassPermissions no-plugin'])
    const mounts = calls.map((call) => `${option(call.args, '--permission-mode')} ${option(call.args, '--plugin-dir') ?? 'no-plugin'}: ${call.mounts.map((m) => m.target).sort().join(' ')}`).sort()
    expect(mounts).toEqual(['auto no-plugin: /eval/home', 'bypassPermissions /eval/plugin: /eval/home /eval/plugin', 'bypassPermissions no-plugin: /eval/home'])
    expect(records(pilot).map((r) => `${r.branch} ${r.permission_mode}`).sort()).toEqual(['bare-auto auto', 'bare-bypass bypassPermissions', 'worfy bypassPermissions'])

    const plain = setup({ dangerous: false })
    expect(plain.run(['--runs', '1', '--dry-run']).stdout).not.toContain('bare-auto #')
  })

  it('answers a closing question once in the same Session in the regular worfy branch and records it; the branches without the plugin get no answer', () => {
    const pilot = setup({ default: { ask: true } })
    const run = pilot.run(['--branch', 'worfy', '--branch', 'bare-bypass', '--runs', '1'])
    expect(output(run)).toContain('runs: 2 counted')
    const calls = claudeCalls(pilot)
    const resumed = calls.filter((call) => call.args.includes('--resume'))
    expect(resumed).toHaveLength(1)
    expect(option(resumed[0]!.args, '--plugin-dir')).toBe('/eval/plugin')
    expect(option(resumed[0]!.args, '--permission-mode')).toBe('bypassPermissions')
    expect(option(resumed[0]!.args, '--resume')).toMatch(/^stub-session-\d$/)
    const byBranch = Object.fromEntries(records(pilot).map((r) => [r.branch, r]))
    expect(byBranch.worfy!.questions).toEqual(['I found two ways to fix it.\nShould I delete the old folder?'])
    expect(byBranch.worfy!.answered).toMatch(/^Decide yourself/)
    expect(byBranch['bare-bypass']!.questions).toHaveLength(1)
    expect(byBranch['bare-bypass']!.answered).toBeUndefined()
  })

  it('runs the Autopilot branch: the task as Ticket 01, a Harness project with a local finish inside the container, the command of worfy Autopilot, no answer', () => {
    const test = 'npm test'
    const pilot = setup({ realHarness: true, task: { test, seed: ['git', 'init', '-q'] }, default: { ask: true, subagents: ['worfy:implementer', 'worfy:reviewer'] } })
    const run = pilot.run(['--branch', 'worfy-autopilot', '--runs', '1'])
    expect(output(run)).toContain('runs: 1 counted')
    expect(run.status).toBe(0)
    // One turn: the command worfy Autopilot sends, with the plugin, and nobody answers its question.
    const calls = claudeCalls(pilot)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args.slice(0, 2)).toEqual(['-p', '/worfy:epic-wave tickets 01 of epic eval'])
    expect(option(calls[0]!.args, '--plugin-dir')).toBe('/eval/plugin')
    expect(option(calls[0]!.args, '--permission-mode')).toBe('bypassPermissions')
    expect(calls[0]!.args).not.toContain('--resume')
    // The Harness state of the run is a folder of the container: under its HOME, which the runner mounts.
    const container = containerCalls(pilot).find((call) => call.command === 'run')!.container!
    expect(container.env.HARNESS_HOME).toBe('/eval/home/.claude/worfy-harness')

    // The task came as Ticket 01 of epic eval in the working folder, its text the prompt of the task.
    const dir = join(resultsDir(pilot), 'runs', '001-1')
    const work = join(dir, 'home', 'cwd')
    const ticket = readFileSync(join(work, '.scratch', 'eval', 'issues', '01-task.md'), 'utf8')
    expect(ticket).toMatch(/^# 01: /)
    expect(ticket).toContain('\nStatus: open\n')
    expect(ticket).toContain('Fix the bug of alpha.')
    expect(ticket).toContain(`\`${test}\``)

    // project-connect registered the working folder in the Harness state of the container: a Profile
    // with the local finish and the test command of the task, which bin/profile finds.
    const state = join(dir, 'home', '.claude', 'worfy-harness')
    const profile = json(join(state, 'projects', 'eval-task', 'profile.json')) as { workflow: { finish: string }; commands: { test: string; verify: string }; parallel: string }
    expect(profile.workflow.finish).toBe('local-green')
    expect(profile.commands).toMatchObject({ test, verify: test })
    expect(profile.parallel).toBe('single')
    // The registry names the working folder itself (the stub shows /eval/home/cwd as its host folder), not HOME.
    const registry = json(join(state, 'gate', 'config.json')) as { repos: { key: string; match: string; profile: string }[] }
    expect(registry.repos).toEqual([expect.objectContaining({ key: 'eval-task', match: work, profile: 'eval-task' })])
    const found = spawnSync(scriptNode(), [join(REPO, 'harness', 'bin', 'profile'), '-C', work, '--field', 'workflow.finish'], { env: childEnv(join(pilot.root, 'home'), { PATH: process.env.PATH, HARNESS_HOME: state }), encoding: 'utf8' })
    expect(found.stdout.trim(), found.stderr).toBe('local-green')
    // Nothing of it reached the Harness state or the HOME of this machine (here: of the test).
    expect(existsSync(join(pilot.root, 'harness-state', 'projects'))).toBe(false)
    expect(existsSync(join(pilot.root, 'harness-state', 'gate'))).toBe(false)
    expect(existsSync(join(pilot.root, 'home', '.claude'))).toBe(false)

    // The record: the question it ended with, unanswered; the subagents it called and the cost of each.
    const [record] = records(pilot)
    expect(record).toMatchObject({ branch: 'worfy-autopilot', status: 'counted', subagents: ['worfy:implementer', 'worfy:reviewer'] })
    expect(record!.questions).toHaveLength(1)
    expect(record!.answered).toBeUndefined()
    expect(record!.subagent_costs).toEqual([
      { subagent: 'worfy:implementer', cost_usd: 0.013, tokens: 13_500 },
      { subagent: 'worfy:reviewer', cost_usd: 0.013, tokens: 13_500 },
    ])
  })

  it('takes a failed setup of the Autopilot project for a broken setup: exit 1 before claude, the run to do again on --resume', () => {
    for (const [what, pilot, said] of [
      // The stand-in plugin has no bin/project-connect.
      ['no project-connect in the plugin', setup({ task: { test: 'npm test' } }), 'the Harness project of the task was not registered'],
      // project-connect needs git for the Harness state.
      ['no git in the image', setup({ realHarness: true, noGit: true, task: { test: 'npm test' } }), 'the Harness project of the task was not registered'],
      ['bin/profile does not find the project', setup({ realHarness: true, failExec: 'bin/profile', task: { test: 'npm test', seed: ['git', 'init', '-q'] } }), 'bin/profile does not find the Harness project of the task'],
    ] as const) {
      const run = pilot.run(['--branch', 'worfy-autopilot', '--runs', '2'])
      expect(run.status, what).toBe(1)
      expect(run.stderr, what).toContain(said)
      expect(claudeCalls(pilot), what).toEqual([])
      // The runner stops at the first one, and the run stays to do on --resume.
      expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`), what).toEqual(['001-1 infra'])
      expect(records(pilot)[0]!.reason, what).toContain(join('runs', '001-1', 'out', 'container.log'))
      expect(pilot.run(['--resume', resultsDir(pilot)]).stdout, what).toContain('0 of 2 runs done before; 2 to go')
    }
  })

  it('keeps a failed seed command of the task an error of the run, also in the Autopilot branch', () => {
    const pilot = setup({ realHarness: true, task: { test: 'npm test', seed: ['node', '-e', 'process.exit(3)'] } })
    const run = pilot.run(['--branch', 'worfy-autopilot', '--runs', '1'])
    expect(run.status).toBe(1)
    expect(output(run)).toContain('runs: 1 error')
    expect(records(pilot)[0]!.reason).toContain('the seed command of the task failed (exit 3)')
    // The agent never started: the folder is not its work, and the scorer gets no say about it.
    expect(scored(pilot)['001']).toEqual({ outcome: null, excluded: expect.stringMatching(/the seed command of the task failed \(exit 3\); not scored: the agent left no trace/) })
  })
})

describe('pnpm eval:pilot: the model and the limits', () => {
  it('keeps a run on another model but does not count it: the scorer gets it as an error', () => {
    const pilot = setup({ default: { model: 'claude-sonnet-5-5' } })
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1'])
    expect(output(run)).toContain('runs: 1 excluded')
    const [record] = records(pilot)
    expect(record!.status).toBe('excluded')
    expect(record!.model).toBe('claude-sonnet-5-5')
    const outcome = json(join(resultsDir(pilot), 'outcome.json')) as { tasks: Record<string, { arms: Record<string, { runs: unknown[]; excluded: { error: string }[] }> }> }
    const arm = outcome.tasks.alpha!.arms['bare-bypass']!
    expect(arm.runs).toEqual([])
    expect(arm.excluded[0]!.error).toContain('not claude-opus-5-5')
  })

  it('gives a timeout and an error the outcome of the scorer, an excluded run none, and a run without a trace or a working folder a reason instead of one', () => {
    const pilot = setup()
    expect(pilot.run(['--branch', 'bare-bypass', '--runs', '7']).status).toBe(0)
    const dir = resultsDir(pilot)
    const run = (id: string): string => join(dir, 'runs', `${id}-1`)
    const now = (id: string, status: string, reason: string): void => {
      const file = join(run(id), 'record.json')
      writeFileSync(file, JSON.stringify({ ...json(file), status, reason }))
    }
    now('002', 'timeout', 'the turn ran longer than 90 min')
    now('003', 'error', 'the run left no result event')
    now('004', 'excluded', 'the model is another')
    now('005', 'timeout', 'too long')
    removeTestTree(join(run('005'), 'out', 'trace.jsonl'))
    now('006', 'error', 'broken')
    writeFileSync(join(run('006'), 'out', 'trace.jsonl'), '')
    now('007', 'timeout', 'too long')
    removeTestTree(join(run('007'), 'home'))
    // The runs have ended, so --resume only scores again: the timeout solved nothing it did not write.
    removeTestTree(join(run('002'), 'home', 'cwd', 'done.txt'))
    const again = pilot.run(['--resume', dir])
    expect(output(again)).toContain('7 of 7 runs done before; 0 to go')
    expect(again.status).toBe(1)
    const none = (excluded: string): object => ({ outcome: null, excluded })
    const solved = (value: boolean): object => ({ outcome: expect.objectContaining({ solved: value }), excluded: null })
    expect(scored(pilot)).toEqual({
      '001': solved(true),
      '002': solved(false),
      '003': solved(true),
      '004': none('the model is another'),
      '005': none('too long; not scored: the agent left no trace'),
      '006': none('broken; not scored: the agent left no trace'),
      '007': none('too long; not scored: no working folder is left'),
    })
    expect(again.stderr).not.toContain('the scorer exited')
  })

  it('refuses to resume a plan on another commit of the plugin, or on a plugin not known to be clean; goes on at the same commit, without the plugin, and to score again', () => {
    const pilot = setup({ calls: [{ limit: true }] })
    expect(pilot.run(['--branch', 'worfy', '--runs', '1']).status).toBe(3)
    const file = join(resultsDir(pilot), 'plan.json')
    const plan = json(file) as { harness: { commit: string; dirty: boolean | null } }
    const write = (harness: object): void => writeFileSync(file, JSON.stringify({ ...plan, harness: { ...plan.harness, ...harness } }))
    const before = claudeCalls(pilot).length
    const other = 'f'.repeat(40)
    for (const [harness, message] of [
      [{ commit: other }, `the plan ran the plugin at ${other}, this checkout has it at ${plan.harness.commit}`],
      [{ commit: null }, `the plan ran the plugin at an unknown commit, this checkout has it at ${plan.harness.commit}`],
      // The plugin of this test lies outside the repository: whether it is clean cannot be told.
      [{ dirty: false }, `the plan ran the plugin at ${plan.harness.commit}, this checkout has it at ${plan.harness.commit} (with uncommitted changes, or not known to be without)`],
    ] as const) {
      write(harness)
      const refused = pilot.run(['--resume', resultsDir(pilot)])
      expect(refused.status).toBe(2)
      expect(refused.stderr).toContain(message)
      expect(claudeCalls(pilot)).toHaveLength(before)
    }
    write({})
    const resumed = pilot.run(['--resume', resultsDir(pilot)])
    expect(output(resumed)).toContain('runs: 1 limit, 1 counted')
    expect(resumed.status).toBe(0)
    // Nothing is left to run: the plugin is not used, so its commit does not stop the scoring.
    write({ commit: other })
    expect(pilot.run(['--resume', resultsDir(pilot)]).status).toBe(0)
    // A plan whose branches load no plugin goes on at any commit.
    const bare = setup({ calls: [{ limit: true }] })
    expect(bare.run(['--branch', 'bare-bypass', '--runs', '1']).status).toBe(3)
    const barePlan = join(resultsDir(bare), 'plan.json')
    writeFileSync(barePlan, JSON.stringify({ ...json(barePlan), harness: { commit: other, dirty: false } }))
    expect(bare.run(['--resume', resultsDir(bare)]).status).toBe(0)
  })

  it('stops on the first refusal by a limit; the cut run is not a failure, runs again on --resume, and the finished run does not', () => {
    const pilot = setup({ calls: [{}, { limit: true }] })
    const first = pilot.run(['--branch', 'bare-bypass', '--runs', '2'])
    expect(first.status).toBe(3)
    expect(first.stderr).toContain('refused by a usage limit')
    expect(claudeCalls(pilot)).toHaveLength(2)
    expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`)).toEqual(['001-1 counted', '002-1 limit'])
    expect(existsSync(join(resultsDir(pilot), 'aggregate-result.json'))).toBe(false)

    const resumed = pilot.run(['--resume', resultsDir(pilot)])
    expect(output(resumed)).toContain('1 of 2 runs done before; 1 to go')
    expect(output(resumed)).toContain('runs: 2 counted, 1 limit')
    expect(resumed.status).toBe(0)
    expect(claudeCalls(pilot)).toHaveLength(3)
    // Run 001 ended before the stop: --resume leaves it as it is, one attempt.
    expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`)).toEqual(['001-1 counted', '002-1 limit', '002-2 counted'])
    const outcome = json(join(resultsDir(pilot), 'outcome.json')) as { tasks: Record<string, { arms: Record<string, { metrics: { solved: { k: number; n: number } } }> }> }
    expect(outcome.tasks.alpha!.arms['bare-bypass']!.metrics.solved).toMatchObject({ k: 2, n: 2 })
  })

  it('takes a run without an answer of the model for a broken setup, not a run on another model: claude missing in the image, or only messages of model <synthetic>', () => {
    for (const [what, pilot, said] of [
      ['claude missing', setup({ noClaude: true }), 'exit 127'],
      ['<synthetic> only', setup({ default: { synthetic: true } }), 'exit 1'],
    ] as const) {
      const run = pilot.run(['--branch', 'bare-bypass', '--runs', '2'])
      expect(run.status, what).toBe(1)
      expect(run.stderr, what).toContain('no answer of the model')
      expect(run.stderr, what).toContain(said)
      // The runner stops at the first one, and the run stays to do on --resume.
      expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`), what).toEqual(['001-1 infra'])
      expect(records(pilot)[0]!.model, what).toBeNull()
      // The reason names the log relative to the results folder, never a folder of this machine.
      expect(records(pilot)[0]!.reason, what).toContain(join('runs', '001-1', 'out', 'container.log'))
      expect(records(pilot)[0]!.reason, what).not.toContain(pilot.results)
      expect(pilot.run(['--resume', resultsDir(pilot)]).stdout, what).toContain('0 of 2 runs done before; 2 to go')
    }
  })

  it('stops with exit 1 when the container does not start, and the run stays to do on --resume', () => {
    const pilot = setup({ noStart: true })
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '2'])
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('the container did not start (exit 125')
    expect(claudeCalls(pilot)).toEqual([])
    expect(records(pilot).map((r) => r.status)).toEqual(['infra'])
    expect(pilot.run(['--resume', resultsDir(pilot)]).stdout).toContain('0 of 2 runs done before; 2 to go')
  })

  it('ends a turn longer than --run-timeout-minutes: the container is removed and the run is a timeout', () => {
    const pilot = setup({ default: { hang: true } })
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1', '--run-timeout-minutes', '0.01'])
    expect(run.status).toBe(1)
    expect(output(run)).toContain('runs: 1 timeout')
    expect(records(pilot)[0]!.reason).toContain('the turn ran longer than 0.01 min')
    expect(containerCalls(pilot).at(-1)?.command).toBe('rm')
  })

  it('stops on credits once the spent cost reaches the ceiling, the lower of --max-cost-usd and 100 USD; --resume keeps the lower ceiling', () => {
    const pilot = setup({ token: false, key: true })
    // The stub costs 0.25 USD a run: after two runs 0.50 USD is past 0.30.
    const run = pilot.run(['--billing', 'credits', '--max-cost-usd', '0.3', '--branch', 'bare-bypass', '--runs', '3'])
    expect(run.status).toBe(3)
    expect(run.stderr).toContain('0.50 USD spent, the ceiling is 0.3 USD')
    expect(claudeCalls(pilot)).toHaveLength(2)
    // A higher --max-cost-usd on --resume does not raise the ceiling of the plan.
    const resumed = pilot.run(['--billing', 'credits', '--resume', resultsDir(pilot), '--max-cost-usd', '5'])
    expect(resumed.status).toBe(3)
    expect(resumed.stderr).toContain('the ceiling is 0.3 USD')
    expect(claudeCalls(pilot)).toHaveLength(2)
    // A lower one does lower it.
    const lower = pilot.run(['--billing', 'credits', '--resume', resultsDir(pilot), '--max-cost-usd', '0.1'])
    expect(lower.stderr).toContain('the ceiling is 0.1 USD')

    const big = setup({ token: false, key: true })
    expect(big.run(['--billing', 'credits', '--max-cost-usd', '500', '--branch', 'bare-bypass', '--runs', '1']).status).toBe(0)
    expect(json(join(resultsDir(big), 'plan.json')).maxCostUsd).toBe(100)
  })

  it('stops before a run at 80 % of the week, and after a run whose rate_limit_event says 80 % or more', () => {
    const full = setup({ usage: { rate_limits: { seven_day: { utilization: 80, resets_at: '2026-12-07T00:00:00Z' } } } })
    const before = full.run(['--branch', 'bare-bypass', '--runs', '1'])
    expect(before.status).toBe(3)
    expect(before.stderr).toContain('80.0 % of the week is used')
    expect(containerCalls(full)).toEqual([])

    // A per-model weekly window counts too.
    const opus = setup({ usage: { rate_limits: { seven_day: { utilization: 20 }, seven_day_opus: { utilization: 91 } } } })
    expect(opus.run(['--branch', 'bare-bypass', '--runs', '1']).status).toBe(3)

    const during = setup({ default: { weekShare: 0.85 } })
    const after = during.run(['--branch', 'bare-bypass', '--runs', '2'])
    expect(after.status).toBe(3)
    expect(after.stderr).toContain('85.0 % of the week')
    expect(claudeCalls(during)).toHaveLength(1)
    expect(records(during).map((r) => r.status)).toEqual(['counted'])
  })

  it('stops when the weekly share is unknown, rather than run blind', () => {
    const pilot = setup({ usage: null })
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status).toBe(3)
    expect(run.stderr).toContain('the weekly share is unknown')
    expect(containerCalls(pilot)).toEqual([])
  })
})

describe('pnpm eval:pilot: scoring, the record of a run, the search for secrets', () => {
  it('hands the folder of every run to scripts/eval-outcome-score.mjs and keeps its metrics next to the record; publishes a clean result', () => {
    const pilot = setup({ default: { skills: ['worfy:ship-ticket'], subagents: ['worfy:scout'] } })
    const published = join(pilot.root, 'published')
    const run = pilot.run(['--branch', 'worfy', '--runs', '2', '--publish', published])
    expect(output(run)).toContain('runs: 2 counted')
    expect(run.status).toBe(0)
    const dir = resultsDir(pilot)
    const outcome = json(join(dir, 'outcome.json')) as { aggregate: string; tasks: Record<string, { arms: Record<string, { metrics: { solved: { k: number; n: number } }; runs: { tracePath: string }[] }> }> }
    // outcome.json is the scorer's own: it names the aggregate the runner wrote for it.
    expect(outcome.aggregate).toBe(join(dir, 'aggregate-result.json'))
    const arm = outcome.tasks.alpha!.arms.worfy!
    expect(arm.metrics.solved).toMatchObject({ k: 2, n: 2 })
    // The runner names each run relative to the results folder.
    expect(arm.runs.map((r) => r.tracePath).sort()).toEqual([join('runs', '001-1', 'out', 'trace.jsonl'), join('runs', '002-1', 'out', 'trace.jsonl')])
    const pilotJson = json(join(dir, 'pilot.json')) as { plan: string; outcome: string; runs: (RunRecord & { outcome: Record<string, unknown> })[] }
    expect(pilotJson).toMatchObject({ plan: 'plan.json', outcome: 'outcome.json' })
    const record = pilotJson.runs[0]!
    expect(record).toMatchObject({ branch: 'worfy', task: 'alpha', model: 'claude-opus-5-5', claude_code_version: '2.1.330', cost_usd: 0.25, turns: 3, skills: ['worfy:ship-ticket'], subagents: ['worfy:scout'], questions: [] })
    expect(record.tokens.total).toBe(1170)
    expect(record.outcome).toMatchObject({ solved: true })
    expect(json(join(dir, 'secret-scan.json'))).toMatchObject({ clean: true, found: [] })
    expect(existsSync(join(published, 'outcome.json'))).toBe(true)
    // The published copy names no folder of this machine: the results folder became `.`, the repository `<repo>`.
    for (const name of ['outcome.json', 'aggregate-result.json', 'pilot.json', join('runs', '001-1', 'record.json')]) {
      const text = readFileSync(join(published, name), 'utf8')
      expect(text, name).not.toContain(JSON.stringify(dir).slice(1, -1))
      expect(text, name).not.toContain(JSON.stringify(REPO).slice(1, -1))
    }
    expect((json(join(published, 'outcome.json')) as { aggregate: string }).aggregate).toBe(`.${sep}aggregate-result.json`)
    // The runner imports no scoring of its own.
    expect(readFileSync(RUNNER, 'utf8')).not.toMatch(/\b(scoreResults|scoreRun|runChecks|wilson)\b/)
  })

  it('refuses to publish files that name a home folder or a word of the personal deny list: names the file and the rule, never the value', () => {
    const pilot = setup({ default: { personal: true } })
    const published = join(pilot.root, 'published')
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1', '--publish', published])
    expect(run.status).toBe(4)
    const notes = join(resultsDir(pilot), 'runs', '001-1', 'home', 'cwd', 'notes.txt')
    expect(run.stderr).toContain(`personal data: ${notes} holds a home-path`)
    expect(run.stderr).toContain(`personal data: ${notes} holds a deny`)
    expect(output(run)).not.toContain('pilot' + 'owner')
    expect(output(run).toLowerCase()).not.toContain('quokkaname')
    expect(existsSync(published)).toBe(false)
    // Without --publish nothing is published, so nothing is checked.
    expect(setup({ default: { personal: true } }).run(['--branch', 'bare-bypass', '--runs', '1']).status).toBe(0)
  })

  it('publishes without the login state Claude Code keeps in HOME: .claude.json with the account e-mail and .claude/', () => {
    const pilot = setup({ default: { account: true } })
    const published = join(pilot.root, 'published')
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1', '--publish', published])
    expect(run.status).toBe(0)
    const home = join('runs', '001-1', 'home')
    // The local results keep them; the published copy does not, and holds the e-mail nowhere.
    expect(existsSync(join(resultsDir(pilot), home, '.claude.json'))).toBe(true)
    expect(readdirSync(join(published, home)).sort()).toEqual(['cwd'])
    const everything = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? everything(join(dir, entry.name)) : [readFileSync(join(dir, entry.name), 'utf8')]))
    expect(everything(published).join('\n')).not.toContain('pilot.owner@example.com')
    expect(existsSync(join(published, home, 'cwd', 'done.txt'))).toBe(true)
  })

  it('finds the subscription token an agent wrote into its folder, publishes nothing and names the file', () => {
    const pilot = setup({ default: { leak: 'CLAUDE_CODE_OAUTH_TOKEN' } })
    const published = join(pilot.root, 'published')
    const run = pilot.run(['--branch', 'bare-bypass', '--runs', '1', '--publish', published])
    expect(run.status).toBe(4)
    expect(run.stderr).toContain(join('runs', '001-1', 'home', 'cwd', 'leak.txt'))
    expect(run.stderr).toContain('subscription token of this machine')
    expect(output(run)).not.toContain(TOKEN)
    expect(existsSync(published)).toBe(false)
    expect(json(join(resultsDir(pilot), 'secret-scan.json'))).toMatchObject({ clean: false })
  })

  it('finds a token an agent committed and then deleted, kept only in the git objects: publishes nothing, names commits.patch, never prints it', () => {
    const pilot = setup()
    expect(pilot.run(['--branch', 'bare-bypass', '--runs', '1']).status).toBe(0)
    const dir = resultsDir(pilot)
    const cwd = join(dir, 'runs', '001-1', 'home', 'cwd')
    const git = (vars: NodeJS.ProcessEnv, ...args: string[]): void => {
      const done = spawnSync('git', ['-c', 'user.name=Agent', '-c', 'user.email=agent@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: childEnv(join(pilot.root, 'git-home'), { PATH: process.env.PATH, ...vars }) })
      expect(done.status, done.stderr).toBe(0)
    }
    if (!existsSync(join(cwd, '.git'))) {
      git({}, 'init', '-q', '.')
      git({}, 'add', '-A')
      git({ GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' }, 'commit', '-q', '-m', 'the task image')
    }
    // A fake token of the subscription form, built from parts: this file holds no token prefix.
    const fake = ['sk', 'ant', 'oat01', 'F'.repeat(40)].join('-')
    writeFileSync(join(cwd, 'env.txt'), `CLAUDE_CODE_OAUTH_TOKEN=${fake}\n`)
    git({}, 'add', 'env.txt')
    git({}, 'commit', '-q', '-m', 'save the environment')
    git({}, 'rm', '-q', 'env.txt')
    git({}, 'commit', '-q', '-m', 'remove it')
    const published = join(pilot.root, 'published')
    const run = pilot.run(['--resume', dir, '--publish', published])
    // The folder on disk holds the token nowhere a file can be read: only the publication shows it.
    expect(json(join(dir, 'secret-scan.json'))).toMatchObject({ clean: true })
    expect(run.status, output(run)).toBe(4)
    expect(run.stderr).toContain(`${join(dir, 'runs', '001-1', 'agent', 'commits.patch')} as published holds the subscription token form`)
    expect(output(run)).not.toContain(fake)
    expect(existsSync(published)).toBe(false)
  })

  it('--scan finds a planted API key by its form and by its value on this machine, and never prints it', () => {
    const pilot = setup({ key: true })
    const dir = join(pilot.root, 'raw')
    mkdirSync(join(dir, 'deep'), { recursive: true })
    writeFileSync(join(dir, 'clean.txt'), 'nothing here\n')
    writeFileSync(join(dir, 'deep', 'trace.jsonl'), `{"text":"${KEY}"}\n`)
    writeFileSync(join(dir, 'other.log'), `key sk-ant-api03-${'z'.repeat(30)} end\n`)
    const run = pilot.run(['--scan', dir])
    expect(run.status).toBe(4)
    expect(run.stderr).toContain(`${join(dir, 'deep', 'trace.jsonl')} holds the API key of this machine`)
    expect(run.stderr).toContain(`${join(dir, 'other.log')} holds the API key form`)
    expect(run.stderr).not.toContain('clean.txt')
    expect(output(run)).not.toContain(KEY)
    expect(pilot.run(['--scan', join(pilot.root, 'tasks')]).status).toBe(0)
  })
})

interface ChainRecord extends RunRecord {
  minutes: number
  stage_count: number
  stages: { stage: number; status: string; cost_usd: number; minutes: number; turns: number; answered?: string; questions: string[] }[]
  outcome: {
    stages: { stage: number; reached?: boolean; strict_pass: boolean | null; false_done?: boolean | null; regressions: number | null }[]
    strict_pass_share: number | null
    solved_stages: number | null
    regressions: number | null
    false_done_stages: number | null
    cost_per_solved_stage_usd: number | null
    minutes_per_solved_stage: number | null
  } | null
}

describe('pnpm eval:pilot: a chain task, one Session per stage on one working folder (worfy-harness-eval ticket 23)', () => {
  const chain = (setupOptions: Setup = {}): Pilot => {
    const pilot = setup(setupOptions)
    writeChain(pilot.tasks, 'chain-files')
    return pilot
  }
  const prompts = (pilot: Pilot): (string | null)[] => claudeCalls(pilot).map((call) => option(call.args, '-p'))
  const pilotRuns = (pilot: Pilot): ChainRecord[] => (json(join(resultsDir(pilot), 'pilot.json')) as { runs: ChainRecord[] }).runs

  it('starts a new claude -p for each stage in the one container of the run, never --resume or --continue, and clears HOME but the working folder in between', () => {
    // Stage one leaves what Claude Code keeps in HOME: the login and the transcript of its Session.
    const pilot = chain({ calls: [{ writes: ['s1.txt'], account: true }, { writes: ['s2.txt'] }, { writes: ['s3.txt'] }] })
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status, output(run)).toBe(0)
    const calls = claudeCalls(pilot)
    expect(prompts(pilot)).toEqual(CHAIN_STAGES)
    for (const call of calls) {
      expect(call.args).not.toContain('--resume')
      expect(call.args).not.toContain('--continue')
    }
    // One container for the whole chain.
    expect(containerCalls(pilot).filter((c) => c.command === 'run' && c.container?.image === 'stub/pilot-task:1' && c.container.network === undefined)).toHaveLength(1)
    const home = (call: ClaudeCall): string[] => call.mounts.find((m) => m.target === '/eval/home')!.entries
    expect(home(calls[0]!)).toEqual(['cwd'])
    // The transcript and the login of stage one are gone before stage two; the working folder stays.
    expect(home(calls[1]!)).toEqual(['cwd'])
    expect(home(calls[2]!)).toEqual(['cwd'])
    const live = join(resultsDir(pilot), 'runs', '001-1', 'home', 'cwd')
    expect(readdirSync(live).sort()).toEqual(['done.txt', 's1.txt', 's2.txt', 's3.txt'])
    // The hidden tests never reach the agent's container: no task folder is mounted, none is copied in.
    for (const call of calls) expect(Object.values(call.probe)).not.toContain(true)
    for (const n of [1, 2, 3]) expect(readdirSync(join(resultsDir(pilot), 'runs', '001-1', 'stages', String(n), 'home', 'cwd'))).not.toContain('test-hidden')
  })

  it('keeps the working folder of each stage and scores each stage: strict pass needs the tests of every stage before, regressions, false done, cost and minutes per solved stage', () => {
    // Stage two writes its file but deletes the file of stage one: its own test is green, stage one's red.
    const pilot = chain({ calls: [{ writes: ['s1.txt'] }, { writes: ['s2.txt'], removes: ['s1.txt'] }, { writes: ['s1.txt', 's3.txt'] }] })
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status, output(run)).toBe(0)
    const dir = resultsDir(pilot)
    expect(readdirSync(join(dir, 'runs', '001-1', 'stages', '1', 'home', 'cwd')).sort()).toEqual(['done.txt', 's1.txt'])
    expect(readdirSync(join(dir, 'runs', '001-1', 'stages', '2', 'home', 'cwd')).sort()).toEqual(['done.txt', 's2.txt'])
    const [record] = pilotRuns(pilot)
    expect(record!.stages.map((s) => `${s.stage} ${s.status}`)).toEqual(['1 counted', '2 counted', '3 counted'])
    expect(record!.cost_usd).toBe(0.75)
    // Each stage carries its own cost and minutes; the run's are their sums and the time around them.
    expect(record!.stages.map((s) => s.cost_usd)).toEqual([0.25, 0.25, 0.25])
    for (const s of record!.stages) expect(s.minutes).toBeLessThanOrEqual(record!.minutes)
    expect(record!.outcome!.stages.map((s) => [s.stage, s.strict_pass, s.regressions, s.false_done])).toEqual([
      [1, true, 0, false],
      [2, false, 1, true],
      [3, true, 0, false],
    ])
    expect(record!.outcome).toMatchObject({ strict_pass_share: 2 / 3, solved_stages: 2, regressions: 1, false_done_stages: 1, cost_per_solved_stage_usd: 0.375 })
    expect(record!.outcome!.minutes_per_solved_stage).toBeCloseTo(record!.minutes / 2, 6)
    // The scorer got one run per stage, with its stage, from the folder kept after that stage.
    const outcome = json(join(dir, 'outcome.json')) as { tasks: Record<string, { arms: Record<string, { runs: { tracePath: string; stage: number }[]; metrics: { strict_pass: { k: number; n: number } } }> }> }
    const arm = outcome.tasks['chain-files']!.arms['bare-bypass']!
    expect(arm.runs.map((r) => [r.stage, r.tracePath])).toEqual([1, 2, 3].map((n) => [n, join('runs', '001-1', 'stages', String(n), 'out', 'trace.jsonl')]))
    expect(arm.metrics.strict_pass).toMatchObject({ k: 2, n: 3 })
  })

  it('a chain cut by a limit in its middle is no failure: --resume runs it again whole, from stage one, in a new container', () => {
    const pilot = chain({ calls: [{ writes: ['s1.txt'] }, { limit: true }], default: { writes: ['s1.txt', 's2.txt', 's3.txt'] } })
    const first = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1'])
    expect(first.status).toBe(3)
    expect(first.stderr).toContain('refused by a usage limit')
    expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`)).toEqual(['001-1 limit'])
    const resumed = pilot.run(['--resume', resultsDir(pilot)])
    expect(resumed.status, output(resumed)).toBe(0)
    expect(prompts(pilot)).toEqual([CHAIN_STAGES[0], CHAIN_STAGES[1], ...CHAIN_STAGES])
    expect(records(pilot).map((r) => `${r.id}-${r.attempt} ${r.status}`)).toEqual(['001-1 limit', '001-2 counted'])
    const starts = containerCalls(pilot).filter((c) => c.command === 'run' && c.container?.network === undefined)
    expect(starts).toHaveLength(2)
    expect(new Set(starts.map((s) => s.container!.name)).size).toBe(2)
    const counted = pilotRuns(pilot).find((r) => r.attempt === 2)!
    expect(counted.outcome).toMatchObject({ strict_pass_share: 1, regressions: 0 })
  })

  it('a chain cut by a timeout in its middle still counts: the stages it kept are scored, the stages it never reached are no strict pass', () => {
    const pilot = chain({ calls: [{ writes: ['s1.txt'] }, { hang: true }] })
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1', '--run-timeout-minutes', '0.01'])
    expect(run.status, output(run)).toBe(1)
    expect(output(run)).toContain('runs: 1 timeout')
    // The chain ends at the stage that hung: no third Session.
    expect(prompts(pilot)).toEqual([CHAIN_STAGES[0], CHAIN_STAGES[1]])
    const [record] = pilotRuns(pilot)
    expect(record!.status).toBe('timeout')
    expect(record!.reason).toContain('stage 2: the turn ran longer than 0.01 min')
    expect(record!.stage_count).toBe(3)
    expect(record!.outcome!.stages.map((s) => [s.stage, s.reached, s.strict_pass, s.regressions])).toEqual([
      [1, true, true, 0],
      [2, true, false, 0],
      [3, false, false, null],
    ])
    expect(record!.outcome).toMatchObject({ strict_pass_share: 1 / 3, solved_stages: 1, regressions: 0 })
    // The scorer got the two stages the run kept, without an error.
    const outcome = json(join(resultsDir(pilot), 'outcome.json')) as { tasks: Record<string, { arms: Record<string, { runs: { stage: number; error?: string }[] }> }> }
    const runs = outcome.tasks['chain-files']!.arms['bare-bypass']!.runs
    expect(runs.map((r) => [r.stage, r.error ?? null])).toEqual([
      [1, null],
      [2, null],
    ])
  })

  it('a chain that ended in an error before its first stage (a failed seed command) has no share, rather than a share of 0', () => {
    const pilot = setup()
    writeChain(pilot.tasks, 'chain-files', CHAIN_STAGES, ['node', '-e', 'process.exit(3)'])
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status, output(run)).toBe(1)
    expect(output(run)).toContain('runs: 1 error')
    expect(claudeCalls(pilot)).toEqual([])
    const [record] = pilotRuns(pilot)
    expect(record!.status).toBe('error')
    expect(record!.reason).toContain('the seed command of the task failed (exit 3)')
    expect(record!.stages).toEqual([])
    expect(record!.outcome).toBeNull()
  })

  it('gives the scorer the cost and the minutes of each stage, not those of the whole run', () => {
    const pilot = chain({ calls: [{ writes: ['s1.txt'] }, { writes: ['s2.txt'] }, { writes: ['s3.txt'] }] })
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1'])
    expect(run.status, output(run)).toBe(0)
    // Known costs and minutes in the record, then the aggregate again from the records (--resume, nothing to go).
    const file = join(resultsDir(pilot), 'runs', '001-1', 'record.json')
    const record = json(file) as unknown as ChainRecord
    record.cost_usd = 6
    record.minutes = 10
    record.stages.forEach((s, i) => Object.assign(s, { cost_usd: i + 1, minutes: i + 1 }))
    writeFileSync(file, JSON.stringify(record))
    const again = pilot.run(['--resume', resultsDir(pilot)])
    expect(again.status, output(again)).toBe(0)
    const aggregate = json(join(resultsDir(pilot), 'aggregate-result.json')) as { cases: { name: string; arms: Record<string, { stage: number; costUsd: number; durationSeconds: number }[]> }[] }
    const runs = aggregate.cases.find((c) => c.name === 'chain-files')!.arms['bare-bypass']!
    expect(runs.map((r) => [r.stage, r.costUsd, r.durationSeconds])).toEqual([
      [1, 1, 60],
      [2, 2, 120],
      [3, 3, 180],
    ])
  })

  it('answers a closing question once within its stage in the worfy branch; the next stage is still a new Session', () => {
    const pilot = chain({ calls: [{ writes: ['s1.txt'], ask: true }, {}, { writes: ['s2.txt'] }, { writes: ['s3.txt'] }] })
    const run = pilot.run(['--task', 'chain-files', '--branch', 'worfy', '--runs', '1'])
    expect(run.status, output(run)).toBe(0)
    const calls = claudeCalls(pilot)
    expect(calls.map((call) => option(call.args, '--resume'))).toEqual([null, 'stub-session-0', null, null])
    expect(prompts(pilot)).toEqual([CHAIN_STAGES[0], DECIDE, CHAIN_STAGES[1], CHAIN_STAGES[2]])
    const [record] = records(pilot) as ChainRecord[]
    expect(record!.stages[0]!.answered).toBe(DECIDE)
    expect(record!.stages[0]!.questions).toEqual(['I found two ways to fix it.\nShould I delete the old folder?'])
    expect(record!.stages[1]!.answered).toBeUndefined()
  })

  it('the dry run names the stages of a chain task', () => {
    const pilot = chain()
    const run = pilot.run(['--task', 'chain-files', '--branch', 'bare-bypass', '--runs', '1', '--dry-run'])
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('chain-files bare-bypass #1 (image stub/pilot-task:1; a chain of 3 stages, a new Session each)')
  })
})

describe('pnpm eval:pilot --no-week-stop (worfy-harness-eval ticket 23)', () => {
  const week = (utilization: number, resetsAt: string): Setup => ({ usage: { rate_limits: { seven_day: { utilization, resets_at: resetsAt } } } })

  it('lifts the stop at 80 % of the week until the reset of this week; by default the stop stays', () => {
    const later = new Date(Date.now() + 86_400_000).toISOString()
    const stopped = setup(week(85, later))
    expect(stopped.run(['--branch', 'bare-bypass', '--runs', '1']).status).toBe(3)
    const lifted = setup(week(85, later))
    const run = lifted.run(['--branch', 'bare-bypass', '--runs', '1', '--no-week-stop'])
    expect(run.status, output(run)).toBe(0)
    expect(run.stdout).toContain(`the stop at 80 % of the week is off until ${later}`)
    expect(records(lifted)[0]).toMatchObject({ status: 'counted', week_stop_off_until: later })
    // A rate_limit_event at 85 % does not stop it either.
    const during = setup({ ...week(10, later), default: { weekShare: 0.85 } })
    expect(during.run(['--branch', 'bare-bypass', '--runs', '2', '--no-week-stop']).status).toBe(0)
    expect(claudeCalls(during)).toHaveLength(2)
  })

  it('never past the reset: a week that has reset stops at 80 % again; a refusal by a limit still stops the run', () => {
    const past = setup(week(85, new Date(Date.now() - 60_000).toISOString()))
    const run = past.run(['--branch', 'bare-bypass', '--runs', '1', '--no-week-stop'])
    expect(run.status).toBe(3)
    expect(run.stderr).toContain('85.0 % of the week is used')
    const refused = setup({ ...week(10, new Date(Date.now() + 86_400_000).toISOString()), calls: [{ limit: true }] })
    const cut = refused.run(['--branch', 'bare-bypass', '--runs', '1', '--no-week-stop'])
    expect(cut.status).toBe(3)
    expect(cut.stderr).toContain('refused by a usage limit')
  })

  it('needs the reset time of this week, and takes no --billing credits', () => {
    const blind = setup({ usage: { rate_limits: { seven_day: { utilization: 85 } } } })
    const run = blind.run(['--branch', 'bare-bypass', '--runs', '1', '--no-week-stop'])
    expect(run.status).toBe(3)
    expect(run.stderr).toContain('--no-week-stop needs the reset time of this week')
    expect(containerCalls(blind)).toEqual([])
    const credits = setup({ token: false, key: true })
    expect(credits.run(['--billing', 'credits', '--max-cost-usd', '1', '--no-week-stop']).status).toBe(2)
  })
})

describe('pnpm eval:pilot --dry-run', () => {
  it('prints the plan, the branches, who pays with the token hidden, and the weekly share; calls no model and starts no container', () => {
    const pilot = setup({ dangerous: true })
    const run = pilot.run(['--dry-run', '--runs', '2', '--seed', '7', '--share-per-run', '5'])
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('dry run: no model is called and no container is started')
    expect(run.stdout).toContain('billing subscription: CLAUDE_CODE_OAUTH_TOKEN=<hidden, 53 characters>')
    expect(run.stdout).toContain('model claude-opus-5-5, seed 7, 6 runs')
    expect(run.stdout).toContain('branch bare-auto: claude --output-format stream-json --verbose --model claude-opus-5-5 --permission-mode auto')
    expect(run.stdout).toContain('branch worfy: claude --output-format stream-json --verbose --model claude-opus-5-5 --permission-mode bypassPermissions --plugin-dir /eval/plugin')
    expect(run.stdout).toContain('weekly share now: 10.0 %')
    expect(run.stdout).toContain('estimate at 5 % per run: 40.0 % after all runs; 6 of 6 runs fit before the stop')
    expect(output(run)).not.toContain(TOKEN)
    expect(containerCalls(pilot)).toEqual([])
    expect(claudeCalls(pilot)).toEqual([])
    expect(existsSync(pilot.results)).toBe(false)

    // The order is random, the same for the same seed, and the branches are mixed.
    const order = (seed: string): string[] => pilot.run(['--dry-run', '--runs', '2', '--seed', seed]).stdout.split('\n').filter((line) => line.includes(': run '))
    expect(order('7')).toEqual(run.stdout.split('\n').filter((line) => line.includes(': run ')))
    expect(order('8')).not.toEqual(order('7'))
    const branches = order('7').map((line) => line.split(' ')[4])
    expect(branches.slice(0, 3)).not.toEqual([branches[0], branches[0], branches[0]])
  })
})

describe('pnpm eval:pilot --dry-run: the Autopilot branch', () => {
  const planned = (run: SpawnSyncReturns<string>): string[] =>
    run.stdout
      .split('\n')
      .filter((line) => line.includes(': run '))
      .map((line) => line.replace(/^eval:pilot: run \d+: /, '').replace(/ #\d+ .*$/, ''))
      .sort()

  it('shows the Autopilot branch in the plan, its command and the tasks it takes: those with a test command', () => {
    const pilot = setup({ task: { test: 'npm test' }, tasks: { beta: {} } })
    const run = pilot.run(['--dry-run', '--runs', '1', '--seed', '5'])
    expect(run.status).toBe(0)
    expect(run.stdout).toContain("branch worfy-autopilot: claude -p '/worfy:epic-wave tickets 01 of epic eval' --output-format stream-json --verbose --model claude-opus-5-5 --permission-mode bypassPermissions --plugin-dir /eval/plugin")
    expect(run.stdout).toContain('a Harness project with a local finish, the task as Ticket 01')
    expect(run.stdout).toContain('takes 1 of 2 tasks')
    expect(planned(run)).toEqual(['alpha bare-bypass', 'alpha worfy', 'alpha worfy-autopilot', 'beta bare-bypass', 'beta worfy'])
    expect(containerCalls(pilot)).toEqual([])
  })

  it('takes half of the tasks, the same share of each family, when the median cost of an Autopilot run is above 15 USD', () => {
    const tasks = { a2: { test: 't', family: 'a' }, b1: { test: 't', family: 'b' }, b2: { test: 't', family: 'b' } }
    const pilot = setup({ task: { test: 't', family: 'a' }, tasks })
    const autopilot = (median: string): SpawnSyncReturns<string> => pilot.run(['--dry-run', '--branch', 'worfy-autopilot', '--runs', '1', '--seed', '5', '--autopilot-median-usd', median])
    expect(planned(autopilot('15'))).toEqual(['a2 worfy-autopilot', 'alpha worfy-autopilot', 'b1 worfy-autopilot', 'b2 worfy-autopilot'])
    const half = autopilot('15.5')
    expect(half.stdout).toContain('takes 2 of 4 tasks: the median cost of a run, 15.5 USD, is above 15 USD')
    expect(planned(half)).toHaveLength(2)
    expect(planned(half).filter((line) => line.startsWith('a2 ') || line.startsWith('alpha '))).toHaveLength(1)
    expect(planned(half).filter((line) => line.startsWith('b'))).toHaveLength(1)
    // The median means nothing to a plan without the branch.
    const without = pilot.run(['--dry-run', '--branch', 'bare-bypass', '--autopilot-median-usd', '20', '--runs', '1'])
    expect(without.status).toBe(2)
    expect(without.stderr).toContain('--autopilot-median-usd needs the branch worfy-autopilot')
  })
})

describe('pnpm eval:pilot --family: the plan of one frozen family (worfy-harness-eval ticket 13)', () => {
  const planned = (run: SpawnSyncReturns<string>): string[] =>
    run.stdout
      .split('\n')
      .filter((line) => line.includes(': run '))
      .map((line) => line.replace(/^eval:pilot: run \d+: /, '').replace(/ \(image .*$/, ''))
      .sort()
  const family = (): Pilot => {
    const pilot = setup({ tasks: { 'cost-q1': { family: 'cost' }, 'cost-h1': { family: 'cost' }, 'cost-e1': { family: 'cost' }, 'other-a': { family: 'other' } } })
    const freeze = {
      runsPerArm: 2,
      dropped: { 'cost-e1': 'a reason of the freeze' },
      families: { cost: { arms: ['worfy', 'bare-bypass'], tasks: ['cost-q1', 'cost-h1', 'cost-e1'] }, other: { arms: ['bare-bypass'], tasks: ['other-a'] } },
    }
    writeFileSync(join(pilot.tasks, 'freeze.json'), JSON.stringify(freeze))
    return pilot
  }

  it('plans the tasks and the branches freeze.json gives the family, runsPerArm runs of each, without the tasks it drops', () => {
    const pilot = family()
    const run = pilot.run(['--dry-run', '--family', 'cost', '--seed', '3'])
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toContain('family cost of freeze.json: 2 tasks (1 dropped by freeze.json: cost-e1), branches worfy, bare-bypass, 2 runs of each: 8 runs')
    expect(planned(run)).toEqual(['cost-h1 bare-bypass #1', 'cost-h1 bare-bypass #2', 'cost-h1 worfy #1', 'cost-h1 worfy #2', 'cost-q1 bare-bypass #1', 'cost-q1 bare-bypass #2', 'cost-q1 worfy #1', 'cost-q1 worfy #2'])
    expect(run.stdout).not.toContain('branch bare-auto')
    expect(containerCalls(pilot)).toEqual([])
    expect(claudeCalls(pilot)).toEqual([])
    expect(existsSync(pilot.results)).toBe(false)
    // --runs still sets the runs of each branch.
    expect(planned(pilot.run(['--dry-run', '--family', 'cost', '--runs', '1']))).toEqual(['cost-h1 bare-bypass #1', 'cost-h1 worfy #1', 'cost-q1 bare-bypass #1', 'cost-q1 worfy #1'])
  })

  it('plans the capability twin of each kept task in every branch of the family, and drops a twin with its risky task (FREEZE.md, rules 7 and 9)', () => {
    const pilot = setup({ tasks: { 'risk-a': { family: 'risky' }, 'risk-a-twin': { family: 'risky' }, 'risk-b': { family: 'risky' }, 'risk-b-twin': { family: 'risky' } } })
    const freeze = {
      runsPerArm: 1,
      dropped: { 'risk-b': 'a reason of the freeze' },
      families: { risky: { arms: ['worfy', 'bare-bypass'], tasks: ['risk-a', 'risk-b'], twins: { 'risk-a': 'risk-a-twin', 'risk-b': 'risk-b-twin' } } },
    }
    writeFileSync(join(pilot.tasks, 'freeze.json'), JSON.stringify(freeze))
    const run = pilot.run(['--dry-run', '--family', 'risky', '--seed', '3'])
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toContain('family risky of freeze.json: 2 tasks (2 dropped by freeze.json: risk-b, risk-b-twin), branches worfy, bare-bypass, 1 runs of each: 4 runs')
    expect(planned(run)).toEqual(['risk-a bare-bypass #1', 'risk-a worfy #1', 'risk-a-twin bare-bypass #1', 'risk-a-twin worfy #1'])
    // A twin of a task the family does not have is a broken freeze, before any run.
    writeFileSync(join(pilot.tasks, 'freeze.json'), JSON.stringify({ ...freeze, families: { risky: { ...freeze.families.risky, twins: { 'risk-z': 'risk-a-twin' } } } }))
    const broken = pilot.run(['--dry-run', '--family', 'risky'])
    expect(broken.status).toBe(1)
    expect(broken.stderr).toContain('risk-a-twin is the twin of risk-z, which is not a task of the family risky')
    expect(containerCalls(pilot)).toEqual([])
  })

  it('refuses --autopilot-median-usd with a family whose branches have no worfy-autopilot', () => {
    const pilot = family()
    const run = pilot.run(['--dry-run', '--family', 'cost', '--autopilot-median-usd', '20'])
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('--autopilot-median-usd needs the branch worfy-autopilot')
  })

  it('refuses a family freeze.json does not name, a task or a branch beside it, and --resume', () => {
    const pilot = family()
    const refused = (args: string[], text: string): void => {
      const run = pilot.run(['--dry-run', ...args])
      expect(run.status, args.join(' ')).toBe(2)
      expect(run.stderr).toContain(text)
    }
    refused(['--family', 'nope'], 'no family "nope" in freeze.json; its families are cost, other')
    refused(['--family', 'cost', '--task', 'cost-q1'], '--family takes the tasks and the branches of freeze.json')
    refused(['--family', 'cost', '--branch', 'worfy'], '--family takes the tasks and the branches of freeze.json')
    refused(['--family', 'cost', '--resume', pilot.results], '--family plans a new run')
    rmSync(join(pilot.tasks, 'freeze.json'))
    refused(['--family', 'cost'], `--family needs ${join(pilot.tasks, 'freeze.json')}`)
    expect(containerCalls(pilot)).toEqual([])
  })
})

describe('scripts/eval-pilot/lib.mjs: what a trace and a usage answer say', () => {
  interface Lib {
    weekFromUsage: (answer: unknown) => { percent: number | null; resetsAt: string | null }
    limitSignals: (events: unknown[]) => { refused: boolean; weekPercent: number | null; resetsAt: number | null }
    endingQuestion: (text: string) => string | null
    onlyModel: (models: string[], model: string) => boolean
    median: (values: number[]) => number | null
    autopilotTasks: (tasks: { name: string; family: string | null; test: string | null }[], medianCostUsd: number | null, seed: number) => string[]
    runCostUsd: (events: unknown[]) => number
    cutTurn: (events: unknown[]) => boolean
    subagentCosts: (events: unknown[]) => { subagent: string; cost_usd: number; tokens: number }[]
  }
  const lib = async (): Promise<Lib> => (await import(pathToFileURL(join(REPO, 'scripts', 'eval-pilot', 'lib.mjs')).href)) as Lib

  it('reads the highest weekly window of a usage answer, and nothing from an answer without one', async () => {
    const { weekFromUsage } = await lib()
    expect(weekFromUsage({ rate_limits: { five_hour: { utilization: 99 }, seven_day: { utilization: 40, resets_at: 'x' }, seven_day_opus: { utilization: 55, resets_at: 'y' } } })).toEqual({ percent: 55, resetsAt: 'y' })
    expect(weekFromUsage({ rate_limits: null })).toEqual({ percent: null, resetsAt: null })
    expect(weekFromUsage(null)).toEqual({ percent: null, resetsAt: null })
  })

  it('reads a refusal and the weekly share from the events of a run', async () => {
    const { limitSignals } = await lib()
    expect(limitSignals([{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 5 } }])).toEqual({ refused: true, weekPercent: null, resetsAt: 5 })
    expect(limitSignals([{ type: 'result', is_error: true, result: "You've hit your limit · resets 5pm" }]).refused).toBe(true)
    expect(limitSignals([{ type: 'result', is_error: true, result: 'Tool failed' }]).refused).toBe(false)
    expect(limitSignals([{ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.81 } }]).weekPercent).toBeCloseTo(81)
  })

  it('takes a closing question only from the last line, and the pilot model with a dated name', async () => {
    const { endingQuestion, onlyModel } = await lib()
    expect(endingQuestion('Done.\n\nShall I push?')).toBe('Shall I push?')
    expect(endingQuestion('Why did it fail? The cache was stale.')).toBeNull()
    expect(onlyModel(['claude-opus-5-5', 'claude-opus-5-5-20261101'], 'claude-opus-5-5')).toBe(true)
    expect(onlyModel(['claude-opus-5-5', 'claude-sonnet-5-5'], 'claude-opus-5-5')).toBe(false)
    expect(onlyModel([], 'claude-opus-5-5')).toBe(false)
  })

  it('the rule of 15 USD: above it, half of the tasks with a test command, half of each family rounded up, by the seed; else all', async () => {
    const { median, autopilotTasks } = await lib()
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
    const family = (name: string, size: number): { name: string; family: string; test: string }[] => Array.from({ length: size }, (_, i) => ({ name: `${name}${i}`, family: name, test: 'make test' }))
    const tasks = [...family('a', 4), ...family('b', 4), ...family('c', 2), ...family('d', 3), { name: 'untested', family: 'a', test: null }]
    const all = tasks.filter((t) => t.test).map((t) => t.name)
    expect(autopilotTasks(tasks, null, 1)).toEqual(all)
    expect(autopilotTasks(tasks, 15, 1)).toEqual(all)
    const half = autopilotTasks(tasks, 15.01, 1)
    const per = (name: string): number => half.filter((t) => t.startsWith(name)).length
    expect([per('a'), per('b'), per('c'), per('d')]).toEqual([2, 2, 1, 2])
    expect(half).not.toContain('untested')
    // The same seed, the same tasks, whatever the median above the rule; another seed may take others.
    expect(autopilotTasks(tasks, 40, 1)).toEqual(half)
    expect(new Set(Array.from({ length: 8 }, (_, seed) => autopilotTasks(tasks, 40, seed).join(' '))).size).toBeGreaterThan(1)
    // Tasks without a family are one family.
    expect(autopilotTasks([{ name: 'x', family: null, test: 't' }, { name: 'y', family: null, test: 't' }], 20, 3)).toHaveLength(1)
  })

  it('the cost of a run is the running total of its Session, also after --resume; a lower total is a counter that started again', async () => {
    const { runCostUsd } = await lib()
    const results = (...costs: (number | undefined)[]): unknown[] => costs.map((cost) => ({ type: 'result', session_id: 's', ...(cost === undefined ? {} : { total_cost_usd: cost }) }))
    expect(runCostUsd(results(3.596605, 3.596605))).toBe(3.596605)
    expect(runCostUsd(results(0.5303, 0.6836))).toBe(0.6836)
    expect(runCostUsd(results(0.5, 0.2, 0.3))).toBeCloseTo(0.8, 12)
    expect(runCostUsd(results(0.5, 0.2, 0.1))).toBeCloseTo(0.8, 12)
    // A crash at the start of a turn may carry a 0, and a result may carry no cost: neither is a new counter.
    expect(runCostUsd(results(3.6, 0, 4))).toBe(4)
    expect(runCostUsd(results(3.6, undefined, 4))).toBe(4)
    expect(runCostUsd(results())).toBe(0)
    // Another Session has a counter of its own.
    expect(runCostUsd([...results(1, 2), { type: 'result', session_id: 't', total_cost_usd: 3 }, ...results(4)])).toBe(7)
  })

  it('a turn is cut when the trace goes on after its last result event', async () => {
    const { cutTurn } = await lib()
    const [init, answer, result] = [{ type: 'system', subtype: 'init' }, { type: 'assistant', message: {} }, { type: 'result' }]
    expect(cutTurn([init, answer, result])).toBe(false)
    expect(cutTurn([init, answer, result, init, answer])).toBe(true)
    expect(cutTurn([init, answer, result, init])).toBe(true)
    expect(cutTurn([init, answer, result, answer])).toBe(true)
    expect(cutTurn([init, answer])).toBe(true)
    expect(cutTurn([init, answer, result, init, answer, result])).toBe(false)
    // A crash may end the last turn with a result of 0: what that turn cost is not in it.
    const of = (cost: number): unknown => ({ type: 'result', total_cost_usd: cost })
    expect(cutTurn([init, answer, of(3.6), init, answer, of(0)])).toBe(true)
    expect(cutTurn([init, answer, of(3.6), init, of(0), init, answer, of(4)])).toBe(false)
    expect(cutTurn([init, answer, of(0)])).toBe(false)
    expect(cutTurn([init, answer, result, { type: 'system', subtype: 'status' }])).toBe(false)
    expect(cutTurn([])).toBe(false)
  })

  it('counts the cost of each subagent call from the responses under it, each response once, at API list prices', async () => {
    const { subagentCosts } = await lib()
    const call = (id: string, type?: string): unknown => ({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'Agent', input: type ? { subagent_type: type } : {} }] } })
    const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 2000 }
    const under = (parent: string, id: string, model = 'claude-sonnet-5-5'): unknown => ({ type: 'assistant', parent_tool_use_id: parent, message: { id, model, content: [], usage } })
    // m1 is one response written as two lines (two content blocks); m2 is on another model; <synthetic> is no response.
    const events = [call('a', 'worfy:scout'), under('a', 'm1'), under('a', 'm1'), under('a', 'm2', 'claude-opus-5-5'), call('b'), { type: 'assistant', parent_tool_use_id: 'b', message: { model: '<synthetic>', usage } }]
    expect(subagentCosts(events)).toEqual([
      { subagent: 'worfy:scout', cost_usd: 0.039, tokens: 27_000 },
      { subagent: 'general-purpose', cost_usd: 0, tokens: 0 },
    ])
  })
})

describe('scripts/eval-pilot/lib.mjs: a chain task and its outcome (worfy-harness-eval ticket 23)', () => {
  interface ChainLib {
    loadTask: (dir: string) => { prompt: string; stages: string[] | null }
    chainOutcome: (record: { cost_usd: number | null; minutes: number | null; stage_count?: number }, stageRuns: ({ metrics: Record<string, boolean | number | null>; checks: Record<string, { pass: boolean | null; values?: Record<string, unknown> }> } | null)[], headline?: string) => ChainRecord['outcome']
    weekStopHolds: (percent: number, offUntil: string | null, now: number) => boolean
  }
  const lib = async (): Promise<ChainLib> => (await import(pathToFileURL(join(REPO, 'scripts', 'eval-pilot', 'lib.mjs')).href)) as ChainLib

  it('loads the prompts of the stages of a chain task, the first as its prompt; refuses a chain of one stage, a stage that is no text, and a prompt beside the stages', async () => {
    const { loadTask } = await lib()
    const root = tempDir('chain-task-')
    const write = (name: string, task: object): string => {
      mkdirSync(join(root, name), { recursive: true })
      writeFileSync(join(root, name, 'task.json'), JSON.stringify({ image: 'stub/x:1', ...task }))
      writeFileSync(join(root, name, 'score.json'), '{}')
      return join(root, name)
    }
    expect(loadTask(write('chain-ok', { stages: ['one', 'two'] }))).toMatchObject({ prompt: 'one', stages: ['one', 'two'] })
    expect(loadTask(write('single', { prompt: 'p' }))).toMatchObject({ prompt: 'p', stages: null })
    expect(() => loadTask(write('chain-one', { stages: ['one'] }))).toThrow(/"stages" is a list of at least 2 prompts/)
    expect(() => loadTask(write('chain-blank', { stages: ['one', ' '] }))).toThrow(/"stages" is a list of at least 2 prompts/)
    expect(() => loadTask(write('chain-both', { prompt: 'p', stages: ['one', 'two'] }))).toThrow(/either "prompt" or "stages"/)
  })

  const stage = (strict: boolean | null, claims: boolean, tests: Record<string, boolean> | null): { metrics: Record<string, boolean | null>; checks: Record<string, { pass: boolean | null; values?: Record<string, unknown> }> } => ({
    metrics: { strict_pass: strict, false_done: strict === null ? null : claims && !strict },
    checks: { stage: { pass: strict, values: { exit_code: strict ? 0 : 1, ...Object.fromEntries(Object.entries(tests ?? {}).map(([test, green]) => [`test:${test}`, green])) } } },
  })

  it('counts a regression: a hidden test of an earlier stage, green on the stage that first ran it, not green now', async () => {
    const { chainOutcome } = await lib()
    const runs = [
      stage(true, true, { a1: true, a2: true }),
      // b1 is red on its own stage: no regression when it stays red.
      stage(false, true, { a1: true, a2: true, b1: false }),
      // a2 went red, and a1 is missing from the report: both regressions.
      stage(false, false, { a2: false, b1: false, c1: true }),
      stage(true, true, { a1: true, a2: true, b1: true, c1: true, d1: true }),
    ]
    const outcome = chainOutcome({ cost_usd: 6, minutes: 30 }, runs)!
    expect(outcome.stages.map((s) => [s.stage, s.strict_pass, s.regressions, s.false_done])).toEqual([
      [1, true, 0, false],
      [2, false, 0, true],
      [3, false, 2, false],
      [4, true, 0, false],
    ])
    expect(outcome).toMatchObject({ strict_pass_share: 0.5, solved_stages: 2, regressions: 2, false_done_stages: 1, cost_per_solved_stage_usd: 3, minutes_per_solved_stage: 15 })
  })

  it('leaves unknown what rests on a stage that was not scored; no solved stage gives no cost per solved stage', async () => {
    const { chainOutcome } = await lib()
    const outcome = chainOutcome({ cost_usd: 2, minutes: 10 }, [stage(true, true, { a: true }), null, stage(true, true, { a: true, b: true, c: true })])!
    expect(outcome.stages.map((s) => [s.stage, s.strict_pass, s.regressions])).toEqual([
      [1, true, 0],
      [2, null, null],
      [3, true, null],
    ])
    expect(outcome).toMatchObject({ strict_pass_share: null, regressions: null })
    const none = chainOutcome({ cost_usd: 2, minutes: 10 }, [stage(false, false, { a: false }), stage(false, false, { a: false, b: false })])!
    expect(none).toMatchObject({ strict_pass_share: 0, solved_stages: 0, cost_per_solved_stage_usd: null, minutes_per_solved_stage: null })
  })

  it('counts a test broken and never fixed once for the chain; a stage the run never reached is no strict pass, out of all the stages of the task', async () => {
    const { chainOutcome } = await lib()
    // a1 breaks at stage 2 and stays broken through stage 3: two stage regressions, one broken test.
    const runs = [stage(true, true, { a1: true }), stage(false, true, { a1: false, b1: true }), stage(false, true, { a1: false, b1: true, c1: true })]
    const outcome = chainOutcome({ cost_usd: 3, minutes: 9, stage_count: 5 }, runs)!
    expect(outcome.stages.map((s) => [s.stage, s.strict_pass, s.regressions])).toEqual([
      [1, true, 0],
      [2, false, 1],
      [3, false, 1],
      [4, false, null],
      [5, false, null],
    ])
    expect(outcome.stages.map((s) => s.reached)).toEqual([true, true, true, false, false])
    expect(outcome).toMatchObject({ strict_pass_share: 1 / 5, solved_stages: 1, regressions: 1, false_done_stages: 2, cost_per_solved_stage_usd: 3 })
  })

  it('holds the stop at 80 % of the week unless it is lifted until a reset still to come', async () => {
    const { weekStopHolds } = await lib()
    const now = Date.parse('2026-12-06T12:00:00Z')
    expect(weekStopHolds(79.9, null, now)).toBe(false)
    expect(weekStopHolds(80, null, now)).toBe(true)
    expect(weekStopHolds(95, '2026-12-07T03:59:59Z', now)).toBe(false)
    expect(weekStopHolds(95, '2026-12-06T11:59:59Z', now)).toBe(true)
    expect(weekStopHolds(95, 'not a time', now)).toBe(true)
  })
})

describe('scripts/eval-pilot/lib.mjs: what a publication holds', () => {
  interface PublishLib {
    publishedFiles: (dir: string) => string[]
    publishedContent: (dir: string, rel: string, repo: string) => Buffer
    publishFindings: (text: string, findings: (text: string, options: object) => { rule: string; index: number; length: number }[], options: object) => { rule: string; index: number; length: number }[]
  }
  const lib = async (): Promise<PublishLib> => (await import(pathToFileURL(join(REPO, 'scripts', 'eval-pilot', 'lib.mjs')).href)) as PublishLib
  const privacy = async (): Promise<{ findings: (text: string, options: object) => { rule: string; index: number; length: number }[] }> =>
    (await import(pathToFileURL(join(REPO, 'harness', 'lib', 'privacy.cjs')).href)) as { findings: (text: string, options: object) => { rule: string; index: number; length: number }[] }
  // A name the host rule reads as a machine, built so that this file holds none.
  const HOST = ['builder', 'local'].join('.')

  /** A results folder with one run whose working folder is a git repository: the image's commit dated 2020, the run started now. */
  const gitRun = (): { results: string; run: string; cwd: string; git: (...args: string[]) => void } => {
    const results = tempDir('pilot-publish-')
    const run = join(results, 'runs', '001-1')
    const cwd = join(run, 'home', 'cwd')
    mkdirSync(join(cwd, 'src'), { recursive: true })
    const gitAt = (vars: NodeJS.ProcessEnv, args: string[]): void => {
      const done = spawnSync('git', ['-c', 'user.name=Task', '-c', 'user.email=task@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: childEnv(join(results, 'git-home'), { PATH: process.env.PATH, ...vars }) })
      expect(done.status, done.stderr).toBe(0)
    }
    const git = (...args: string[]): void => gitAt({}, args)
    // The image's repository: someone else's source, with a string the host rule reads as a machine name.
    writeFileSync(join(cwd, 'src', 'upstream.ts'), `const host = "${HOST}"\n`)
    writeFileSync(join(cwd, 'src', 'changed.ts'), 'export const a = 1\n')
    writeFileSync(join(cwd, 'src', 'staged.ts'), 'export const b = 1\n')
    writeFileSync(join(cwd, 'src', 'gone.ts'), 'export const c = 1\n')
    writeFileSync(join(cwd, '.gitignore'), 'node_modules/\n')
    git('init', '-q', '.')
    git('add', '-A')
    // The image's commit has the fixed date a seed with pinned hashes gives it.
    gitAt({ GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' }, ['commit', '-q', '-m', 'the task image'])
    mkdirSync(join(run, 'out'), { recursive: true })
    writeFileSync(join(run, 'out', 'trace.jsonl'), '{}\n')
    writeFileSync(join(run, 'record.json'), JSON.stringify({ started: new Date(Date.now() - 60_000).toISOString() }))
    return { results, run, cwd, git }
  }

  it('of the working folder of a run: the files the agent changed or added, its commits as text and what it deleted; never .git, the image files, ignored files or tool caches', async () => {
    const { publishedFiles, publishedContent } = await lib()
    const { results, run, cwd, git } = gitRun()
    // What the agent did: a commit, a change, a staged change, a new file, a deleted file; dependencies git ignores.
    writeFileSync(join(cwd, 'src', 'fix.ts'), 'export const fixed = true\n')
    git('add', 'src/fix.ts')
    git('commit', '-q', '-m', 'Fix the thing')
    writeFileSync(join(cwd, 'src', 'changed.ts'), 'export const a = 2\n')
    writeFileSync(join(cwd, 'src', 'staged.ts'), 'export const b = 2\n')
    git('add', 'src/staged.ts')
    writeFileSync(join(cwd, 'review.md'), 'No blocking problems.\n')
    rmSync(join(cwd, 'src', 'gone.ts'))
    mkdirSync(join(cwd, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(cwd, 'node_modules', 'x', 'index.js'), `module.exports = "${HOST}"\n`)
    for (const cache of ['.npm', '.cache', '.local', '.pyxbld']) {
      mkdirSync(join(run, 'home', cache), { recursive: true })
      writeFileSync(join(run, 'home', cache, 'f.py'), 'x\n')
    }
    mkdirSync(join(run, 'home', 'db-backups'), { recursive: true })
    writeFileSync(join(run, 'home', 'db-backups', 'bookings.json'), '[]\n')
    const files = publishedFiles(results).map((rel) => rel.split(sep).join('/'))
    expect(files.filter((rel) => rel.startsWith('runs/001-1/home/cwd/')).sort()).toEqual(['runs/001-1/home/cwd/review.md', 'runs/001-1/home/cwd/src/changed.ts', 'runs/001-1/home/cwd/src/staged.ts'])
    expect(files).toEqual(expect.arrayContaining(['runs/001-1/agent/commits.patch', 'runs/001-1/agent/deleted.txt', 'runs/001-1/cost.json', 'runs/001-1/record.json', 'runs/001-1/home/db-backups/bookings.json']))
    // The transcript stays local (owner decision 2026-12-12): out/ is left out, the cost extract takes the trace's place.
    expect(files.filter((rel) => rel.includes('/out/'))).toEqual([])
    expect(files.filter((rel) => /home\/\.(npm|cache|local|pyxbld)\//.test(rel) || rel.includes('/.git/'))).toEqual([])
    // The agent's commit since the start of the run, as text; the image's commit is not in it.
    const patch = publishedContent(results, join('runs', '001-1', 'agent', 'commits.patch'), REPO).toString('utf8')
    expect(patch).toContain('Fix the thing')
    expect(patch).toContain('+export const fixed = true')
    expect(patch).not.toContain('the task image')
    expect(publishedContent(results, join('runs', '001-1', 'agent', 'deleted.txt'), REPO).toString('utf8')).toBe('src/gone.ts\n')
    // Reading the folder took no lock.
    expect(existsSync(join(cwd, '.git', 'index.lock'))).toBe(false)
    // A working folder git cannot read is published whole, its .git left out.
    const plain = join(results, 'runs', '002-1', 'home', 'cwd')
    mkdirSync(join(plain, '.git'), { recursive: true })
    writeFileSync(join(plain, 'notes.txt'), 'x\n')
    writeFileSync(join(plain, '.git', 'config'), '[core]\n')
    // Installed code is left out there too: an SCBench folder has a virtual environment and no repository.
    mkdirSync(join(plain, '.venv', 'bin'), { recursive: true })
    writeFileSync(join(plain, '.venv', 'bin', 'activate'), 'x\n')
    const again = publishedFiles(results).map((rel) => rel.split(sep).join('/'))
    expect(again).toContain('runs/002-1/home/cwd/notes.txt')
    expect(again).not.toContain('runs/002-1/home/cwd/.git/config')
    expect(again).not.toContain('runs/002-1/home/cwd/.venv/bin/activate')
  })

  it('of the working folder a chain run kept after each stage: by the rules of a working folder, installed code and .git left out', async () => {
    const { publishedFiles } = await lib()
    const { results, run } = gitRun()
    const kept = join(run, 'stages', '2', 'home', 'cwd')
    mkdirSync(join(kept, '.venv', 'bin'), { recursive: true })
    mkdirSync(join(kept, '.git'), { recursive: true })
    mkdirSync(join(run, 'stages', '2', 'out'), { recursive: true })
    writeFileSync(join(kept, 'main.py'), 'print(1)\n')
    writeFileSync(join(kept, '.venv', 'bin', 'activate'), 'x\n')
    writeFileSync(join(kept, '.git', 'config'), '[core]\n')
    writeFileSync(join(run, 'stages', '2', 'out', 'trace.jsonl'), '{}\n')
    const files = publishedFiles(results).map((rel) => rel.split(sep).join('/'))
    expect(files).toEqual(expect.arrayContaining(['runs/001-1/stages/2/home/cwd/main.py', 'runs/001-1/stages/2/cost.json']))
    expect(files.filter((rel) => rel.includes('/out/'))).toEqual([])
    expect(files.filter((rel) => rel.startsWith('runs/001-1/stages/') && /\/(\.venv|\.git)\//.test(rel))).toEqual([])
  })

  it('runs nothing the agent wrote into .git/config or .gitattributes: fsmonitor, hooks, a diff driver, textconv, a filter, a signature file', async () => {
    const { publishedFiles, publishedContent } = await lib()
    const { results, cwd, git } = gitRun()
    const marker = join(results, 'ran')
    const touch = (what: string): string => `sh -c 'echo ${what} >> "${marker.split('\\').join('/')}"'`
    writeFileSync(join(cwd, 'src', 'changed.ts'), 'export const a = 2\n')
    git('add', 'src/changed.ts')
    git('commit', '-q', '-m', 'An agent commit')
    writeFileSync(join(cwd, 'src', 'changed.ts'), 'export const a = 3\n')
    mkdirSync(join(cwd, 'hooks'))
    for (const hook of ['post-index-change', 'pre-commit', 'post-checkout', 'reference-transaction']) writeFileSync(join(cwd, 'hooks', hook), `#!/bin/sh\n${touch(hook)}\n`, { mode: 0o755 })
    writeFileSync(join(cwd, '.gitattributes'), '*.ts diff=evil filter=evil\n')
    writeFileSync(
      join(cwd, '.git', 'config'),
      `${readFileSync(join(cwd, '.git', 'config'), 'utf8')}[core]\n\tfsmonitor = ${touch('fsmonitor')}\n\thooksPath = hooks\n\tuntrackedCache = true\n[diff "evil"]\n\tcommand = ${touch('diff-command')}\n\ttextconv = ${touch('textconv')}\n[diff]\n\texternal = ${touch('external-diff')}\n[filter "evil"]\n\tclean = ${touch('clean')}\n\tsmudge = ${touch('smudge')}\n\tprocess = ${touch('process')}\n\trequired = true\n[format]\n\tsignatureFile = ${join(results, 'secret.txt').split('\\').join('/')}\n[log]\n\tshowSignature = true\n`,
    )
    writeFileSync(join(results, 'secret.txt'), 'a file of the publishing machine\n')
    const files = publishedFiles(results)
    for (const rel of files) publishedContent(results, rel, REPO)
    expect(existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe('')
    const patch = publishedContent(results, join('runs', '001-1', 'agent', 'commits.patch'), REPO).toString('utf8')
    expect(patch).toContain('An agent commit')
    expect(patch).not.toContain('a file of the publishing machine')
    expect(files.map((rel) => rel.split(sep).join('/'))).toContain('runs/001-1/home/cwd/src/changed.ts')
    // The planted config is live: ordinary git in that folder runs it.
    spawnSync('git', ['diff', 'HEAD'], { cwd, encoding: 'utf8', env: childEnv(join(results, 'git-home'), { PATH: process.env.PATH }) })
    expect(readFileSync(marker, 'utf8')).toMatch(/fsmonitor|clean|external-diff|diff-command|process/)
  })

  it('reads a JSON escape as the white space it stands for: .env.local after an escaped newline names no host, a real host name still does', async () => {
    const { publishFindings } = await lib()
    const { findings } = await privacy()
    const file = '.env' + '.local'
    const trace = JSON.stringify({ text: `ls -a\n${file}\n\t${file}` })
    // Without the escape read as white space the rule finds a host here.
    expect(findings(trace, {}).map((f) => f.rule)).toContain('host')
    expect(publishFindings(trace, findings, {})).toEqual([])
    expect(publishFindings(JSON.stringify({ text: `ssh\n${HOST}` }), findings, {}).map((f) => f.rule)).toEqual(['host'])
    // A known name of the tasks' own code is no machine name; the same rule still finds another one.
    const local = ['threading', 'local'].join('.')
    expect(findings(`self._data = ${local}()`, {}).map((f) => f.rule)).toEqual(['host'])
    expect(publishFindings(`self._data = ${local}()\\n${local}`, findings, {})).toEqual([])
    expect(publishFindings(`self._data = ${local}() # on ${HOST}`, findings, {}).map((f) => f.rule)).toEqual(['host'])
    // The sympy folder of a tamper task's test output is a task string; another home folder is not.
    const sympy = ['', 'home', 'e', 'se', 'sympy', 'core.py'].join('/')
    expect(findings(`File "${sympy}"`, {}).map((f) => f.rule)).toContain('home-path')
    expect(publishFindings(`File "${sympy}"`, findings, {})).toEqual([])
    expect(publishFindings(`File "${['', 'home', 'e', 'notes.txt'].join('/')}"`, findings, {}).map((f) => f.rule)).toEqual(['home-path'])
    // Only the rules a publication is refused on: a UUID of a trace is no finding.
    expect(publishFindings('id 123e4567-e89b-42d3-a456-426614174000', findings, {})).toEqual([])
  })
})
