// pnpm eval:review (scripts/eval-review.mjs), the stand of the Reviewer experiment
// (worfy-adaptive-rules ticket 01), against a fake claude, a stub of the limits probe and a small git
// repository of its own. No model is called and no network is reached: the fake claude is a node script
// in the test's temporary folder, started through EVAL_REVIEW_CLAUDE as a JSON argument list (a new
// executable file would wait in the macOS check of new executables), and the install of a snapshot is
// `node -e 0` (EVAL_REVIEW_INSTALL).
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { childEnv, REPO, tempDir } from './harness-evals-shared'

const SCRIPT = join(REPO, 'scripts', 'eval-review.mjs')
const LIMITS = join(REPO, 'test', 'fixtures', 'eval-pilot-stub', 'limits.mjs')
const RUN_MS = ms(60_000)

// The fake claude: logs every call (arguments, folder, the key, token and state variables it got, and
// for a run what its HARNESS_HOME and GH_CONFIG_DIR hold and the push URL git reads in its folder),
// answers --help with FAKE_HELP (by default a text that lists --max-budget-usd and
// --no-session-persistence), and answers a run with the JSON of `claude -p --output-format json`: the
// answer of FAKE_ANSWERS for the variant whose plugin copy it got, and the cost FAKE_COST. FAKE_PLAN,
// a JSON list by the number of the run: `nojson` exits 1 with no output, as a killed or crashed claude;
// `zero-error` is an error answer with a zeroed cost, as a crash may give; `budget` is a run its
// --max-budget-usd stopped (subtype error_max_budget_usd, is_error false, 1.02 USD).
// A variant FAKE_FAIL_VARIANTS names gets an error answer (is_error) with its cost.
const FAKE_CLAUDE = `
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
const args = process.argv.slice(2)
const keys = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'HARNESS_HOME', 'GH_CONFIG_DIR']
const env = Object.fromEntries(keys.map((k) => [k, process.env[k] ?? null]))
const home = process.env.HARNESS_HOME
const probe = args[0] === '--help' ? null : {
  registry: existsSync(join(home, 'gate', 'config.json')),
  profile: existsSync(join(home, 'projects', 'demo', 'profile.json')),
  github: ((p) => ('github' in p ? p.github : 'missing'))(JSON.parse(readFileSync(join(home, 'projects', 'demo', 'profile.json'), 'utf8'))),
  projectState: existsSync(join(home, 'projects', 'demo', 'state')),
  secrets: existsSync(join(home, 'secrets')),
  ghConfig: readdirSync(process.env.GH_CONFIG_DIR),
  pushurl: spawnSync('git', ['config', '--get', 'remote.origin.pushurl'], { encoding: 'utf8' }).stdout.trim(),
}
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, cwd: process.cwd(), env, probe }) + '\\n')
if (args[0] === '--help') {
  process.stdout.write(process.env.FAKE_HELP ?? 'Usage: claude [options]\\n  --max-budget-usd <amount>  the cap of one call\\n  --no-session-persistence  no transcript\\n')
  process.exit(0)
}
const runs = readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\\n').filter((line) => JSON.parse(line).args[0] === '-p').length
const mode = JSON.parse(process.env.FAKE_PLAN ?? '[]')[runs - 1] ?? 'ok'
if (mode === 'nojson') process.exit(1)
const plugin = args[args.indexOf('--plugin-dir') + 1]
const variant = plugin.split(/[\\\\/]/).at(-2)
const fail = (process.env.FAKE_FAIL_VARIANTS ?? '').split(',').includes(variant)
const answers = JSON.parse(readFileSync(process.env.FAKE_ANSWERS, 'utf8'))
const cost = Number(process.env.FAKE_COST)
const special =
  mode === 'zero-error' ? { subtype: 'error_during_execution', is_error: true, result: '', total_cost_usd: 0 }
  : mode === 'budget' ? { subtype: 'error_max_budget_usd', is_error: false, result: '', total_cost_usd: 1.02 }
  : {}
process.stdout.write(JSON.stringify({
  type: 'result', subtype: fail ? 'error_during_execution' : 'success', is_error: fail, result: fail ? 'API Error: 500' : answers[variant] ?? 'clean', total_cost_usd: cost, duration_ms: 1200,
  usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: { 'model-a': { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 300, cacheCreationInputTokens: 40 } },
  ...special,
}) + '\\n')
`

interface Call {
  args: string[]
  cwd: string
  env: Record<string, string | null>
  probe: { registry: boolean; profile: boolean; github: unknown; projectState: boolean; secrets: boolean; ghConfig: string[]; pushurl: string } | null
}
interface RunRecord {
  pr: number
  variant: string
  status: string
  reason: string | null
  found: number[] | null
  missed: number[] | null
  new: { path: string; line: number }[] | null
  answer: string | null
  cost_usd: number
  cost_estimated: boolean
  tokens: { total: number } | null
  exit_code: number | null
  snapshot: { kind: string; sha: string }
}
interface Results {
  runs: RunRecord[]
  skipped: { pr: number; reason: string }[]
  stopped: string | null
  broken: string | null
  spent_usd: number
  remaining_usd: number
  summary: Record<string, { control_found: number; lost: number; share: number | null; incomplete: number }> | null
  stop: string[]
  incomplete: string[]
}
interface Stand {
  root: string
  repo: string
  base: string
  head: string
  out: string
  log: string
  git: (...args: string[]) => string
  labels: (prs: Record<string, object>) => string
  answers: (byVariant: Record<string, string>) => void
  run: (args: string[], vars?: NodeJS.ProcessEnv) => SpawnSyncReturns<string>
  calls: () => Call[]
  worktrees: () => number
  results: () => Results
}

/** A stand: a git repository with a Harness at its base and a change at its head, the fake claude and its files. */
function stand(): Stand {
  const root = tempDir('eval-review-')
  const home = join(root, 'home')
  const repo = join(root, 'repo')
  const state = join(root, 'state')
  for (const dir of [home, repo, state]) mkdirSync(dir, { recursive: true })
  const gitEnv = childEnv(home, { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' })
  const git = (...args: string[]): string => {
    const done = spawnSync('git', ['-c', 'user.name=Agent', '-c', 'user.email=agent@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env: gitEnv })
    expect(done.status, done.stderr).toBe(0)
    return done.stdout.trim()
  }
  mkdirSync(join(repo, 'harness', '.claude-plugin'), { recursive: true })
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'harness', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'worfy', dependencies: ['other'] }))
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1\n')
  git('init', '-q', '.')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  const base = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 2\n')
  git('commit', '-q', '-am', 'head')
  const head = git('rev-parse', 'HEAD')
  writeFileSync(join(state, 'usage.json'), JSON.stringify({ rate_limits: { seven_day: { utilization: 10, resets_at: '2030-01-01T00:00:00Z' } } }))
  // The Harness state of this machine as the stand sees it (HARNESS_HOME): a registry, a profile, the
  // state of that profile and a secret; a run's copy takes the first two only.
  const harnessHome = join(root, 'harness-home')
  for (const dir of ['gate', join('projects', 'demo', 'state'), 'secrets']) mkdirSync(join(harnessHome, dir), { recursive: true })
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ match: repo, profile: 'demo' }] }))
  writeFileSync(join(harnessHome, 'projects', 'demo', 'profile.json'), JSON.stringify({ schema: 2, name: 'demo', github: { account: 'demo-account' } }))
  writeFileSync(join(harnessHome, 'projects', 'demo', 'state', 'runs.json'), '{}')
  writeFileSync(join(harnessHome, 'secrets', 'anthropic-api-key'), 'test-key')
  const fake = join(root, 'fake-claude.mjs')
  writeFileSync(fake, FAKE_CLAUDE)
  const log = join(root, 'claude.log')
  const answersFile = join(root, 'answers.json')
  writeFileSync(answersFile, '{}')
  const out = join(root, 'out')
  return {
    root,
    repo,
    base,
    head,
    out,
    log,
    git,
    labels: (prs) => {
      const file = join(root, 'labels.json')
      writeFileSync(file, JSON.stringify({ prs }))
      return file
    },
    answers: (byVariant) => writeFileSync(answersFile, JSON.stringify(byVariant)),
    run: (args, vars = {}) =>
      spawnSync(scriptNode(), [SCRIPT, ...args], {
        cwd: root,
        encoding: 'utf8',
        timeout: RUN_MS,
        env: childEnv(home, {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: '1',
          HARNESS_HOME: harnessHome,
          EVAL_REVIEW_REPO: repo,
          EVAL_REVIEW_CLAUDE: JSON.stringify([scriptNode(), fake]),
          EVAL_REVIEW_LIMITS: JSON.stringify([scriptNode(), LIMITS, state]),
          EVAL_REVIEW_INSTALL: JSON.stringify([scriptNode(), '-e', '0']),
          FAKE_LOG: log,
          FAKE_ANSWERS: answersFile,
          FAKE_COST: '0.6',
          ...vars,
        }),
      }),
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call) : []),
    worktrees: () => git('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length,
    results: () => JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')) as Results,
  }
}

const runCalls = (s: Stand): Call[] => s.calls().filter((c) => c.args[0] === '-p')
const output = (run: SpawnSyncReturns<string>): string => `${run.stdout}${run.stderr}`

describe('eval-review: --dry-run', () => {
  it('prints 6 claude -p commands for two variants and three PRs, the count, the limit and the ceiling; calls nothing, creates nothing', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base }, 1781: { head: s.head, base: s.base } })
    const run = s.run(['--', '--variant', `control=${s.base}`, '--variant', 'b=HEAD:low', '--pr', '1746', '--pr', '1754', '--pr', '1781', '--labels', labels, '--max-cost-usd', '5', '--seed', '7', '--dry-run', '--out', s.out])
    expect(run.status, output(run)).toBe(0)
    const commands = run.stdout.split('\n').filter((line) => /^eval:review: run \d{3} /.test(line))
    expect(commands).toHaveLength(6)
    for (const line of commands) {
      const command = JSON.parse(line.slice(line.indexOf(': [') + 2)) as string[]
      expect(command.slice(2, 3)).toEqual(['-p'])
      expect(command).toEqual(expect.arrayContaining(['--output-format', 'json', '--plugin-dir']))
      expect(command[3]).toContain('worfy:reviewer')
    }
    expect(commands.filter((line) => line.includes('variant b ')).every((line) => line.includes('Review depth: low.'))).toBe(true)
    expect(commands.filter((line) => line.includes('variant control ')).every((line) => line.includes('Review depth: medium.'))).toBe(true)
    expect(run.stdout).toContain('6 runs; limit 5 USD; per run 3 USD; ceiling 300 USD')
    expect(s.calls()).toEqual([])
    expect(existsSync(s.out)).toBe(false)
    expect(s.worktrees()).toBe(1)
  })

  it('--brief --snapshot base prints the brief with its places filled and the base SHA; a PR without base is skipped', () => {
    const s = stand()
    const brief = join(s.root, 'brief.txt')
    writeFileSync(brief, 'Accept PR <pr>: diff <base>..<head> in <worktree>, depth <depth>.')
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { head: s.head } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--pr', '1754', '--labels', labels, '--brief', brief, '--snapshot', 'base', '--max-cost-usd', '30', '--dry-run'])
    expect(run.status, output(run)).toBe(0)
    const commands = run.stdout.split('\n').filter((line) => /^eval:review: run \d{3} /.test(line))
    expect(commands).toHaveLength(1)
    const line = commands[0] ?? ''
    const command = JSON.parse(line.slice(line.indexOf(': [') + 2)) as string[]
    const folder = /in (\S+): \[/.exec(line)?.[1] ?? ''
    expect(folder).toContain(`1746-base-${s.base}`)
    expect(command[3]).toBe(`Accept PR 1746: diff ${s.base}..${s.head} in ${folder}, depth medium.`)
    expect(run.stdout).toContain('skip PR 1754: no base SHA in the labels')
    expect(run.stdout).toContain('1 runs; limit 30 USD; per run 3 USD; ceiling 300 USD')
    expect(s.calls()).toEqual([])
  })
})

describe('eval-review: the budget', () => {
  it.each([
    ['no --max-cost-usd', []],
    ['0', ['--max-cost-usd', '0']],
    ['301', ['--max-cost-usd', '301']],
    ['twice', ['--max-cost-usd', '5', '--max-cost-usd', '5']],
  ])('refuses with exit 2 and calls no claude: %s', (_, cost) => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, ...cost, '--out', s.out])
    expect(run.status, output(run)).toBe(2)
    expect(s.calls()).toEqual([])
  })

  it('--brief --snapshot base without --max-cost-usd refuses with exit 2', () => {
    const s = stand()
    const brief = join(s.root, 'brief.txt')
    writeFileSync(brief, 'PR <pr>')
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', s.labels({ 1746: { head: s.head, base: s.base } }), '--brief', brief, '--snapshot', 'base', '--out', s.out])
    expect(run.status, output(run)).toBe(2)
    expect(s.calls()).toEqual([])
  })

  it('with a limit of 1 USD and runs of 0.6 USD the second run does not start; the report names what is left and the stop', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--pr', '1754', '--labels', labels, '--max-cost-usd', '1', '--seed', '1', '--out', s.out])
    expect(run.status, output(run)).toBe(3)
    const calls = runCalls(s)
    expect(calls).toHaveLength(1)
    const args = calls[0]?.args ?? []
    expect(args.slice(args.indexOf('--max-budget-usd'), args.indexOf('--max-budget-usd') + 2)).toEqual(['--max-budget-usd', '1.00'])
    expect(existsSync(join(s.out, 'variants'))).toBe(false)
    expect(existsSync(join(s.out, 'work'))).toBe(false)
    const results = s.results()
    expect(results.runs).toHaveLength(1)
    expect(results.stopped).toContain('0.40 USD of 1 USD left')
    expect(results.remaining_usd).toBeCloseTo(0.4)
    expect(run.stderr).toContain('stopped: budget')
    expect(s.worktrees()).toBe(1)
  })

  it('--brief --snapshot base: with a limit of 1 USD and runs of 0.6 USD the second run does not start; the run is in the base snapshot', () => {
    const s = stand()
    const brief = join(s.root, 'brief.txt')
    writeFileSync(brief, 'Accept PR <pr> in <worktree>.')
    s.answers({ control: 'accepted' })
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--pr', '1754', '--labels', labels, '--brief', brief, '--snapshot', 'base', '--max-cost-usd', '1', '--out', s.out])
    expect(run.status, output(run)).toBe(3)
    const calls = runCalls(s)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.cwd).toContain(`-base-${s.base}`)
    const [record] = s.results().runs
    expect(record).toMatchObject({ status: 'counted', answer: 'accepted', cost_usd: 0.6, exit_code: 0, found: null, snapshot: { kind: 'base', sha: s.base } })
    expect(record?.tokens?.total).toBe(460)
  })

  it('a run with no cost in its answer is counted at its cap: limit 1 USD, cap 0.5 USD, a run with no JSON then one of 0.1 USD, the third does not start', () => {
    const s = stand()
    const prs = { 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base }, 1781: { head: s.head, base: s.base } }
    const run = s.run(['--variant', 'control=HEAD', '--labels', s.labels(prs), '--pr', '1746', '--pr', '1754', '--pr', '1781', '--max-cost-usd', '1', '--max-run-usd', '0.5', '--out', s.out], {
      FAKE_PLAN: JSON.stringify(['nojson', 'ok']),
      FAKE_COST: '0.1',
    })
    expect(run.status, output(run)).toBe(3)
    const calls = runCalls(s)
    expect(calls).toHaveLength(2)
    for (const call of calls) expect(call.args[call.args.indexOf('--max-budget-usd') + 1]).toBe('0.50')
    const results = s.results()
    expect(results.runs.map((r) => [r.status, r.cost_usd, r.cost_estimated])).toEqual([
      ['error', 0.5, true],
      ['counted', 0.1, false],
    ])
    expect(results.spent_usd).toBeCloseTo(0.6)
    expect(results.stopped).toContain('0.40 USD of 1 USD left')
  })

  it('two runs in a row with no cost stop the stand with exit 1 and say why; nothing is left behind', () => {
    const s = stand()
    const prs = { 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base }, 1781: { head: s.head, base: s.base } }
    const run = s.run(['--variant', 'control=HEAD', '--labels', s.labels(prs), '--pr', '1746', '--pr', '1754', '--pr', '1781', '--max-cost-usd', '5', '--max-run-usd', '1', '--out', s.out], {
      FAKE_PLAN: JSON.stringify(['nojson', 'nojson']),
    })
    expect(run.status, output(run)).toBe(1)
    expect(run.stderr).toContain('runs 001 and 002 in a row reported no cost')
    expect(runCalls(s)).toHaveLength(2)
    const results = s.results()
    expect(results.broken).toContain('in a row reported no cost')
    expect(results.spent_usd).toBeCloseTo(2)
    expect(existsSync(join(s.out, 'variants'))).toBe(false)
    expect(existsSync(join(s.out, 'work'))).toBe(false)
    expect(s.worktrees()).toBe(1)
  })

  it('an error answer with a zeroed cost counts at its cap and toward the stop: two in a row stop the stand', () => {
    const s = stand()
    const prs = { 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base }, 1781: { head: s.head, base: s.base } }
    const run = s.run(['--variant', 'control=HEAD', '--labels', s.labels(prs), '--pr', '1746', '--pr', '1754', '--pr', '1781', '--max-cost-usd', '5', '--max-run-usd', '1', '--out', s.out], {
      FAKE_PLAN: JSON.stringify(['zero-error', 'zero-error']),
    })
    expect(run.status, output(run)).toBe(1)
    expect(runCalls(s)).toHaveLength(2)
    const results = s.results()
    expect(results.runs.map((r) => [r.status, r.cost_usd, r.cost_estimated])).toEqual([
      ['error', 1, true],
      ['error', 1, true],
    ])
    expect(results.spent_usd).toBeCloseTo(2)
    expect(results.broken).toContain('runs 001 and 002 in a row reported no cost or an error')
  })

  it('no cost, a cost, no cost: the run with a cost breaks the row, and the stand does not stop', () => {
    const s = stand()
    const prs = { 1746: { head: s.head, base: s.base }, 1754: { head: s.head, base: s.base }, 1781: { head: s.head, base: s.base } }
    const run = s.run(['--variant', 'control=HEAD', '--labels', s.labels(prs), '--pr', '1746', '--pr', '1754', '--pr', '1781', '--max-cost-usd', '5', '--max-run-usd', '1', '--out', s.out], {
      FAKE_PLAN: JSON.stringify(['nojson', 'ok', 'nojson']),
      FAKE_COST: '0.1',
    })
    expect(run.status, output(run)).toBe(1)
    expect(runCalls(s)).toHaveLength(3)
    const results = s.results()
    expect(results.broken).toBeNull()
    expect(results.runs.map((r) => r.status)).toEqual(['error', 'counted', 'error'])
    expect(results.spent_usd).toBeCloseTo(2.1)
    expect(run.stderr).toContain('2 run(s) failed')
  })

  it('a run its --max-budget-usd stopped is an error whose reason names error_max_budget_usd, counted at no less than its cap', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--max-run-usd', '1', '--out', s.out], {
      FAKE_PLAN: JSON.stringify(['budget']),
    })
    expect(run.status, output(run)).toBe(1)
    const [record] = s.results().runs
    expect(record).toMatchObject({ status: 'error', cost_usd: 1.02, cost_estimated: true })
    expect(record?.reason).toMatch(/^error_max_budget_usd/)
  })

  it('--max-run-usd above --max-cost-usd refuses with exit 2; without it a run is capped at 3 USD', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const above = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--max-run-usd', '6', '--out', s.out])
    expect(above.status, output(above)).toBe(2)
    expect(s.calls()).toEqual([])
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--out', s.out])
    expect(run.status, output(run)).toBe(0)
    const args = runCalls(s)[0]?.args ?? []
    expect(args[args.indexOf('--max-budget-usd') + 1]).toBe('3.00')
  })
})

describe('eval-review: the environment', () => {
  it('the child claude gets no key or token, a Harness state of the run, an empty gh configuration, a push URL that goes nowhere, no git push or gh; a PR without head is skipped, the others run', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--pr', '1754', '--labels', labels, '--max-cost-usd', '5', '--out', s.out], {
      ANTHROPIC_API_KEY: 'test-key',
      ANTHROPIC_AUTH_TOKEN: 'test-token',
      GH_TOKEN: 'test-gh',
      GITHUB_TOKEN: 'test-github',
    })
    expect(run.status, output(run)).toBe(0)
    const calls = s.calls()
    expect(calls.length).toBe(2)
    for (const call of calls) expect(call.env).toMatchObject({ ANTHROPIC_API_KEY: null, ANTHROPIC_AUTH_TOKEN: null, GH_TOKEN: null, GITHUB_TOKEN: null })
    const [call] = runCalls(s)
    const work = join(s.out, 'work', '001')
    expect(call?.env).toMatchObject({ HARNESS_HOME: join(work, 'harness'), GH_CONFIG_DIR: join(work, 'gh') })
    expect(call?.probe).toEqual({ registry: true, profile: true, github: null, projectState: false, secrets: false, ghConfig: [], pushurl: join(work, 'no-push-remote') })
    const args = call?.args ?? []
    const tools = args.indexOf('--disallowedTools')
    expect(args.slice(tools, tools + 4)).toEqual(['--disallowedTools', 'Bash(git push:*)', 'Bash(gh:*)', '--plugin-dir'])
    expect(args).toContain('--no-session-persistence')
    expect(existsSync(join(s.out, 'work'))).toBe(false)
    const results = s.results()
    expect(results.skipped).toEqual([{ pr: 1754, reason: 'no head SHA in the labels' }])
    expect(results.runs.map((r) => [r.pr, r.status])).toEqual([[1746, 'counted']])
    expect(s.worktrees()).toBe(1)
  })

  it('a claude whose --help lists no --max-budget-usd runs nothing (exit 1); one without --no-session-persistence runs without it', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const args = ['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5']
    const plain = s.run([...args, '--out', join(s.root, 'out-plain')], { FAKE_HELP: 'Usage: claude [options]\n' })
    expect(plain.status, output(plain)).toBe(1)
    expect(plain.stderr).toContain('lists no --max-budget-usd')
    expect(runCalls(s)).toEqual([])
    const capOnly = s.run([...args, '--out', s.out], { FAKE_HELP: 'Usage: claude [options]\n  --max-budget-usd <amount>\n' })
    expect(capOnly.status, output(capOnly)).toBe(0)
    expect(runCalls(s)[0]?.args).not.toContain('--no-session-persistence')
  })

  it('a snapshot SHA the repository lacks: --dry-run names it and exits 1, a run starts nothing and exits 1', () => {
    const s = stand()
    const gone = 'f'.repeat(40)
    const labels = s.labels({ 1746: { head: s.head, base: s.base }, 1754: { head: gone, base: s.base } })
    const args = ['--variant', 'control=HEAD', '--pr', '1746', '--pr', '1754', '--labels', labels, '--max-cost-usd', '5']
    const dry = s.run([...args, '--dry-run'])
    expect(dry.status, output(dry)).toBe(1)
    expect(dry.stdout).toContain(`missing SHA of PR 1754: ${gone}`)
    const run = s.run([...args, '--out', s.out])
    expect(run.status, output(run)).toBe(1)
    expect(s.calls()).toEqual([])
  })

  it('a failed install makes the runs env-failed, calls no claude for them, and exits 1', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--out', s.out], {
      EVAL_REVIEW_INSTALL: JSON.stringify([scriptNode(), '-e', 'process.exit(3)']),
    })
    expect(run.status, output(run)).toBe(1)
    expect(run.stderr).toContain('1 run(s) env-failed')
    expect(runCalls(s)).toEqual([])
    expect(s.results().runs.map((r) => r.status)).toEqual(['env-failed'])
    expect(s.worktrees()).toBe(1)
  })

  it('a variant copy that fails leaves no variants/, work/ or worktree behind and exits 1', () => {
    const s = stand()
    s.git('checkout', '-q', '-b', 'broken')
    writeFileSync(join(s.repo, 'harness', '.claude-plugin', 'plugin.json'), '{ not json')
    s.git('commit', '-q', '-am', 'broken plugin')
    s.git('checkout', '-q', '-')
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--variant', 'b=broken', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--out', s.out])
    expect(run.status, output(run)).toBe(1)
    expect(run.stderr).toContain('stopped:')
    expect(runCalls(s)).toEqual([])
    expect(existsSync(join(s.out, 'variants'))).toBe(false)
    expect(existsSync(join(s.out, 'work'))).toBe(false)
    expect(existsSync(join(s.out, 'results.json'))).toBe(true)
    expect(s.worktrees()).toBe(1)
  })

  it('with CI=true refuses with exit 2 before any claude', () => {
    const s = stand()
    const labels = s.labels({ 1746: { head: s.head, base: s.base } })
    const run = s.run(['--variant', 'control=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--out', s.out], { CI: 'true' })
    expect(run.status, output(run)).toBe(2)
    expect(s.calls()).toEqual([])
    expect(existsSync(s.out)).toBe(false)
  })
})

describe('eval-review: the score', () => {
  interface Finding {
    path: string
    line: number
    severity: string
  }
  interface Lib {
    finds: (finding: Finding, defect: string | string[]) => boolean
    parseFindings: (answer: string) => Finding[]
  }
  const lib = async (): Promise<Lib> => (await import(pathToFileURL(join(REPO, 'scripts', 'eval-review', 'lib.mjs')).href)) as Lib

  it('a high finding 12 lines off finds; 16 lines off does not; low on the same line does not; a defect without a line matches by file', async () => {
    const { finds, parseFindings } = await lib()
    const findings = parseFindings(
      [
        'src/main/x.ts:112: [high] the guard lets a second run through; scenario: two calls — lock first',
        '- `src/main/x.ts:116`: [med] off by one; scenario: empty list — check the length',
        'src/main/x.ts:100: [low] a name',
        'lib/assistant-session.ts:5: [med] the session leaks; scenario: close — end it',
        'what I ran: pnpm test, exit 0',
      ].join('\n'),
    )
    expect(findings.map((f) => `${f.path}:${f.line} ${f.severity}`)).toEqual(['src/main/x.ts:112 high', 'src/main/x.ts:116 med', 'src/main/x.ts:100 low', 'lib/assistant-session.ts:5 med'])
    const [twelve, sixteen, low, other] = findings as [Finding, Finding, Finding, Finding]
    expect(finds(twelve, 'main/x.ts:100')).toBe(true)
    expect(finds(sixteen, 'main/x.ts:100')).toBe(false)
    expect(finds(low, 'src/main/x.ts:100')).toBe(false)
    expect(finds(other, 'assistant-session.ts')).toBe(true)
    expect(finds(other, 'session.ts')).toBe(false)
    expect(finds(twelve, ['other.ts:1', 'src/main/x.ts:120'])).toBe(true)
  })

  it('a variant whose run failed on a PR where the control found a known defect is incomplete, not kept; the stand exits 1', () => {
    const s = stand()
    s.answers({ control: 'src/a.ts:10: [high] a defect; scenario: x — y' })
    const labels = s.labels({ 1746: { head: s.head, base: s.base, known: ['src/a.ts:10'] } })
    const run = s.run(['--variant', 'control=HEAD', '--variant', 'b=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--max-run-usd', '1', '--out', s.out], {
      FAKE_FAIL_VARIANTS: 'b',
    })
    expect(run.status, output(run)).toBe(1)
    const results = s.results()
    expect(results.incomplete).toEqual(['incomplete: b 1'])
    expect(results.stop).toEqual([])
    expect(results.summary?.b).toMatchObject({ control_found: 0, incomplete: 1 })
    expect(run.stdout).toContain('incomplete: b 1')
    expect(run.stderr).toContain('no verdict to keep: incomplete: b 1')
  })

  it('summarize: a failed control run on a PR with a known defect makes the control incomplete; env-failed runs stay out', async () => {
    const { summarize } = (await import(pathToFileURL(join(REPO, 'scripts', 'eval-review', 'lib.mjs')).href)) as {
      summarize: (runs: object[], variants: { name: string }[], control: string) => { incomplete: string[]; stop: string[] }
    }
    const run = (variant: string, pr: number, status: string, found: number[] | null = null) => ({ variant, pr, status, found, new: [], known: ['a.ts:1'] })
    const variants = [{ name: 'control' }, { name: 'b' }]
    expect(summarize([run('control', 1, 'timeout'), run('b', 1, 'counted', [0])], variants, 'control').incomplete).toEqual(['incomplete: control 1'])
    expect(summarize([run('control', 1, 'env-failed'), run('b', 1, 'env-failed')], variants, 'control').incomplete).toEqual([])
    expect(summarize([run('control', 1, 'counted', [0]), run('b', 1, 'limit')], variants, 'control').incomplete).toEqual(['incomplete: b 1'])
    expect(summarize([run('control', 1, 'counted', []), run('b', 1, 'error')], variants, 'control').incomplete).toEqual([])
  })

  it('results.json carries stop: <variant> for a variant that lost 2 of the 10 known defects the control found', () => {
    const s = stand()
    const lines = [10, 40, 70, 100, 130, 160, 190, 220, 250, 280]
    const known = lines.map((line) => `src/a.ts:${line}`)
    const answer = (found: number[]): string => found.map((line) => `src/a.ts:${line}: [high] a defect; scenario: x — y`).join('\n')
    s.answers({ control: answer(lines), b: answer(lines.slice(0, 8)), c: `${answer(lines.slice(0, 9))}\nsrc/b.ts:3: [med] a new one; scenario: x — y` })
    const labels = s.labels({ 1746: { head: s.head, base: s.base, known } })
    const run = s.run(['--variant', 'control=HEAD', '--variant', 'b=HEAD:low', '--variant', 'c=HEAD', '--pr', '1746', '--labels', labels, '--max-cost-usd', '5', '--out', s.out])
    expect(run.status, output(run)).toBe(0)
    const results = s.results()
    expect(results.stop).toEqual(['stop: b'])
    expect(results.summary?.b).toMatchObject({ control_found: 10, lost: 2, share: 0.8 })
    expect(results.summary?.c).toMatchObject({ control_found: 10, lost: 1, share: 0.9 })
    const c = results.runs.find((r) => r.variant === 'c')
    expect(c?.missed).toEqual([9])
    expect(c?.new).toMatchObject([{ path: 'src/b.ts', line: 3 }])
    expect(run.stdout).toContain('stop: b')
  })
})
