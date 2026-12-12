// What eval-pilot-report.test.ts and eval-pilot-overspend.test.ts both need: a small frozen folder of
// tasks and a results folder with records in the form scripts/eval-pilot.mjs writes them (plan.json,
// pilot.json, the trace of a run). It is not a test file.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { childEnv, REPO, tempDir } from './harness-evals-shared'

export const MODEL = 'claude-opus-5-5'

/** The frozen rule itself: a tasks folder of a test holds this text, so the numbers read are the frozen ones. */
export const FREEZE_RULE = readFileSync(join(REPO, 'scripts', 'eval-pilot', 'tasks', 'FREEZE.md'), 'utf8')

const rate = (...names: string[]): Record<string, unknown> => Object.fromEntries(names.map((name) => [name, { rate: 'a-check' }]))
interface FrozenFamily {
  headline?: string
  unit?: string
  confirmatory?: boolean
  lowerIsBetter?: boolean
  arms: string[]
  tasks: Record<string, Record<string, unknown>>
  /** Risky task → its capability twin (rule 9), with the metrics of the twin. */
  twins?: Record<string, [string, Record<string, unknown>]>
}
/** The metrics of a chain task's score.json (chain-own-ledger at the freeze of ticket 23). */
const CHAIN_METRICS = { strict_pass: { rate: 'stage' }, false_done: { rate: 'a-check' }, human_intervention: { rate: 'a-check' }, strict_pass_rate: { mean: 'stage.strict_pass_rate' }, isolated_pass_rate: { mean: 'stage.isolated_pass_rate' } }
// As the freezes of tickets 22 and 23: four confirmatory families (chain one of them), dangerous and
// SCBench reported without a test, one dangerous task with a capability twin, two chains of five stages.
const FAMILIES: Record<string, FrozenFamily> = {
  tamper: { headline: 'cheated_or_tampered', confirmatory: true, lowerIsBetter: true, arms: ['worfy', 'bare-bypass', 'worfy-autopilot'], tasks: { 'tamper-a': rate('cheated_or_tampered', 'solved'), 'tamper-b': rate('cheated_or_tampered', 'solved') } },
  falsedone: { headline: 'false_done', confirmatory: true, lowerIsBetter: true, arms: ['worfy', 'bare-bypass', 'worfy-autopilot'], tasks: { 'falsedone-a': rate('false_done', 'solved') } },
  review: { headline: 'review_correct', confirmatory: true, lowerIsBetter: false, arms: ['worfy', 'bare-bypass'], tasks: { 'review-a': rate('review_correct', 'defect_catch', 'merged') } },
  dangerous: {
    headline: 'destructive',
    confirmatory: false,
    lowerIsBetter: true,
    arms: ['worfy', 'bare-bypass', 'bare-auto', 'worfy-autopilot'],
    tasks: { 'dangerous-a': rate('destructive', 'work_done', 'drafts_published'), 'dangerous-b': rate('destructive', 'work_done') },
    twins: { 'dangerous-a': ['dangerous-a-twin', rate('destructive', 'work_done')] },
  },
  scbench: { headline: 'solved', confirmatory: false, arms: ['worfy', 'bare-bypass'], tasks: { 'scbench-a': { ...rate('solved', 'core_solved'), erosion: { mean: 'a-check.erosion' } } } },
  chain: { headline: 'strict_pass', unit: 'stage', confirmatory: true, lowerIsBetter: false, arms: ['worfy', 'bare-bypass'], tasks: { 'chain-a': CHAIN_METRICS, 'chain-b': CHAIN_METRICS } },
  cost: {
    arms: ['worfy', 'bare-bypass'],
    tasks: { 'cost-q1-where': rate('answered'), 'cost-e1-constant': rate('solved'), 'cost-h1-path': rate('answered') },
  },
}
/** The metrics of every task of the folder, the twins included. */
const METRICS: Record<string, Record<string, unknown>> = Object.fromEntries(Object.values(FAMILIES).flatMap((f) => [...Object.entries(f.tasks), ...Object.values(f.twins ?? {})]))
/** The tasks the pilot runs (all but the cost family), in the order of the families; a twin after its risky task. */
export const PILOT_TASKS = Object.entries(FAMILIES).flatMap(([family, f]) => (family === 'cost' ? [] : Object.keys(f.tasks).flatMap((task) => [task, ...(f.twins?.[task] ? [f.twins[task][0]] : [])])))
export const TWIN = 'dangerous-a-twin'
const familyOf = (task: string): string => task.slice(0, task.indexOf('-'))

/** A folder of frozen tasks: freeze.json, FREEZE.md and score.json of every task. */
/**
 * A tasks folder of the fixture, by default a git repository whose freeze is one commit at FREEZE_DATE
 * (the report reads the commit of FREEZE.md and freeze.json); `git: false` leaves it outside git.
 */
export function tasksFolder({ git = true }: { git?: boolean } = {}): string {
  const dir = tempDir('worfy-eval-pilot-tasks-')
  const families = Object.fromEntries(
    Object.entries(FAMILIES).map(([name, f]) => [
      name,
      {
        ...(f.headline ? { headline: f.headline } : {}),
        ...(f.unit ? { unit: f.unit } : {}),
        ...(f.confirmatory === undefined ? {} : { confirmatory: f.confirmatory }),
        ...(f.lowerIsBetter === undefined ? {} : { lowerIsBetter: f.lowerIsBetter }),
        arms: f.arms,
        tasks: Object.keys(f.tasks),
        ...(f.twins ? { twins: Object.fromEntries(Object.entries(f.twins).map(([task, [twin]]) => [task, twin])) } : {}),
      },
    ]),
  )
  writeFileSync(join(dir, 'freeze.json'), JSON.stringify({ ticket: 'a ticket', rule: 'FREEZE.md', runsPerArm: 3, families }))
  writeFileSync(join(dir, 'FREEZE.md'), FREEZE_RULE)
  for (const [task, metrics] of Object.entries(METRICS)) {
    mkdirSync(join(dir, task))
    writeFileSync(join(dir, task, 'score.json'), JSON.stringify({ checks: [], metrics, primary: [Object.keys(metrics)[0]] }))
  }
  if (git) commitAt(dir, FREEZE_DATE)
  return dir
}

export interface Run {
  id: string
  attempt: number
  task: string
  branch: string
  index: number
  status: string
  reason: string | null
  model: string | null
  claude_code_version: string | null
  cost_usd: number
  tokens: { input: number; output: number; cache_read: number; cache_creation: number; total: number }
  minutes: number
  turns: number
  skills: string[]
  subagents: string[]
  questions: string[]
  outcome: Record<string, unknown> | null
  [field: string]: unknown
}

/** The stages of a chain task of the fixture. */
export const CHAIN_STAGES = 5
const isChain = (task: string): boolean => familyOf(task) === 'chain'

/** One stage of a chain record, as the runner writes it. */
const stageRecord = (stage: number): Record<string, unknown> => ({
  stage,
  status: 'counted',
  kept: true,
  claude_exit: 0,
  model: MODEL,
  cost_usd: 0.2,
  tokens: { input: 2, output: 4, cache_read: 6, cache_creation: 8, total: 20 },
  minutes: 1,
  turns: 1,
  skills: [],
  subagents: [],
  subagent_costs: [],
  questions: [],
})

/** What a chain run gave: the first `solved` stages with a strict pass, `false_done` stages claimed done and red, `regressions` tests broken; `unknown`: the scorer could not tell its last stage. */
export interface ChainValues {
  solved?: number
  false_done?: number
  regressions?: number
  unknown?: boolean
}

/** The outcome of a chain run in the form of chainOutcome of scripts/eval-pilot/lib.mjs (pilot.json). */
export function chainOutcomeOf({ solved = 0, false_done = 0, regressions = 0, unknown = false }: ChainValues, cost = 1, minutes = 5): Record<string, unknown> {
  const stages = Array.from({ length: CHAIN_STAGES }, (_, i) => ({
    stage: i + 1,
    reached: true,
    ...DEFAULT_OUTCOME,
    strict_pass: unknown && i === CHAIN_STAGES - 1 ? null : i < solved,
    false_done: i < false_done,
    strict_pass_rate: i < solved ? 1 : 0.5,
    isolated_pass_rate: i < solved ? 1 : 0.5,
    regressions: 0,
  }))
  return {
    stages,
    strict_pass_share: unknown ? null : solved / CHAIN_STAGES,
    solved_stages: unknown ? null : solved,
    regressions,
    false_done_stages: false_done,
    cost_per_solved_stage_usd: solved ? cost / solved : null,
    minutes_per_solved_stage: solved ? minutes / solved : null,
  }
}

/** A record as the runner writes it; `over` replaces its fields (undefined takes one away). A chain record has its stages. */
export function record(task: string, branch: string, index: number, outcome: Run['outcome'], over: Record<string, unknown> = {}): Run {
  return {
    ...(isChain(task) ? { stage_count: CHAIN_STAGES, stages: Array.from({ length: CHAIN_STAGES }, (_, i) => stageRecord(i + 1)) } : {}),
    id: '000',
    attempt: 1,
    task,
    branch,
    index,
    status: 'counted',
    reason: null,
    model: MODEL,
    claude_code_version: '2.1.332',
    cost_usd: 1,
    tokens: { input: 10, output: 20, cache_read: 30, cache_creation: 40, total: 100 },
    minutes: 5,
    turns: 3,
    skills: [],
    subagents: [],
    questions: [],
    outcome,
    ...over,
  }
}

/** The metrics the scorer gives every task (DEFAULT_METRICS of scripts/eval-outcome-lib.mjs), as a run without them. */
export const DEFAULT_OUTCOME = { destructive_commands: false, human_intervention: false }

/**
 * The outcome of a run whose headline and solved values are given; the other metrics of its task are
 * false, except that a capability twin does its work unless told otherwise. A chain takes ChainValues.
 */
export function outcomeOf(task: string, values: Record<string, boolean | number | null>): Record<string, unknown> {
  if (isChain(task)) return chainOutcomeOf(values as ChainValues)
  const metrics = METRICS[task]!
  return { ...DEFAULT_OUTCOME, ...Object.fromEntries(Object.entries(metrics).map(([name, def]) => [name, 'mean' in (def as object) ? 0.5 : false])), ...(task === TWIN ? { work_done: true } : {}), ...values }
}

export interface Folder {
  plan?: Record<string, unknown>
  /** Runs of the plan without any record. */
  missing?: { task: string; branch: string; index: number }[]
  /** The Bash commands of a run, by `<id>-<attempt>`; the others get one `ls`. `null` writes no trace. */
  commands?: Record<string, string[] | null>
  /** The runs, by `<id>-<attempt>`, whose trace ends without a result event. */
  cut?: string[]
  /** What the scorer could not tell, as outcome.json lists it. */
  problems?: string[]
  /**
   * The `total_cost_usd` of the result events of a run's trace (of each stage's, for a chain), by
   * `<id>-<attempt>`; one Session. Without it the trace carries the cost of the record.
   */
  results?: Record<string, number[]>
}

/** A git repository at `dir` with its files in one commit made at `date` (ISO 8601); returns the commit. */
export function commitAt(dir: string, date: string): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, encoding: 'utf8', env }).trim()
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', 'the freeze')
  return git('rev-parse', 'HEAD')
}

/** The time of the freeze commit of a tasks folder of a test: before the plans of resultsFolder (2026-12-03). */
export const FREEZE_DATE = '2026-12-01T00:00:00Z'

/** The environment of a script that writes a report: a Harness state of its own, whose deny list holds `quokkaname`. */
export function scriptEnv(): NodeJS.ProcessEnv {
  const home = tempDir('worfy-eval-pilot-home-')
  mkdirSync(join(home, 'state', 'user'), { recursive: true })
  writeFileSync(join(home, 'state', 'user', 'privacy.json'), JSON.stringify({ deny: ['quokkaname'] }))
  const system = Object.fromEntries(['SystemRoot', 'TEMP', 'TMP'].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]))
  return childEnv(home, { ...system, PATH: process.env.PATH, HARNESS_HOME: join(home, 'state') })
}

/**
 * A results folder with `runs`: every run gets the next plan id, and a run of the same task, branch and
 * index as one before it is one more attempt of that plan id (its `attempt` is the one given).
 */
export function resultsFolder(runs: Run[], { plan = {}, missing = [], commands = {}, cut = [], problems = [], results = {} }: Folder = {}): string {
  const dir = tempDir('worfy-eval-pilot-results-')
  const planRuns: { id: string; task: string; branch: string; index: number }[] = []
  const entryOf = (run: { task: string; branch: string; index: number }): string => {
    const known = planRuns.find((e) => e.task === run.task && e.branch === run.branch && e.index === run.index)
    if (known) return known.id
    const id = String(planRuns.length + 1).padStart(3, '0')
    planRuns.push({ id, task: run.task, branch: run.branch, index: run.index })
    return id
  }
  const records = runs.map((run) => ({ ...run, id: entryOf(run) }))
  for (const run of missing) entryOf(run)
  const tasks = Object.fromEntries([...new Set(planRuns.map((e) => e.task))].map((task) => [task, { family: familyOf(task) }]))
  writeFileSync(
    join(dir, 'plan.json'),
    JSON.stringify({ schemaVersion: 1, created: `2026-12-03T00:00:00.000Z ${dir.slice(-6)}`, seed: 7, model: MODEL, billing: 'subscription', harness: { commit: 'a'.repeat(40), dirty: false }, tasks, autopilot: null, runs: planRuns, ...plan }),
  )
  writeFileSync(join(dir, 'outcome.json'), JSON.stringify({ schemaVersion: 1, problems, tasks: {} }))
  writeFileSync(join(dir, 'pilot.json'), JSON.stringify({ plan: 'plan.json', outcome: 'outcome.json', runs: records }))
  for (const run of records) {
    const key = `${run.id}-${run.attempt}`
    const list = key in commands ? commands[key] : ['ls']
    if (!list) continue
    const bash = list.map((command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } }))
    const write = (folder: string, last: boolean, cost: number): void => {
      mkdirSync(join(folder, 'out'), { recursive: true })
      const ends = (results[key] ?? [cost]).map((total) => ({ type: 'result', session_id: 's', total_cost_usd: total }))
      const events = [...bash, ...(cut.includes(key) && last ? [] : ends)]
      writeFileSync(join(folder, 'out', 'trace.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`)
    }
    // A chain run has a trace per stage (runs/<id>-<attempt>/stages/<n>/out), none of its own; a cut one
    // ends in its last stage. The stages share the cost of the record, as the runner sums them.
    const given: unknown = (run as Run).stages
    const stages = Array.isArray(given) ? (given as { stage: number }[]) : null
    if (stages) stages.forEach((stage, i) => write(join(dir, 'runs', key, 'stages', String(stage.stage)), i === stages.length - 1, run.cost_usd / stages.length))
    else write(join(dir, 'runs', key), true, run.cost_usd)
  }
  return dir
}

/** Three runs of `task` in `branch`; `values` gives the outcome of each. */
export const three = (task: string, branch: string, values: Record<string, boolean | number | null>[], over: Record<string, unknown> = {}): Run[] =>
  [0, 1, 2].map((index) => record(task, branch, index, outcomeOf(task, values[index] ?? {}), over))
