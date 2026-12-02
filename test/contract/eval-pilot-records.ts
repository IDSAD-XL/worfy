// What eval-pilot-report.test.ts and eval-pilot-overspend.test.ts both need: a small frozen folder of
// tasks and a results folder with records in the form scripts/eval-pilot.mjs writes them (plan.json,
// pilot.json, the trace of a run). It is not a test file.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { childEnv, tempDir } from './harness-evals-shared'

export const MODEL = 'claude-opus-5-5'

const rate = (...names: string[]): Record<string, unknown> => Object.fromEntries(names.map((name) => [name, { rate: 'a-check' }]))
const FAMILIES: Record<string, { headline?: string; arms: string[]; tasks: Record<string, Record<string, unknown>> }> = {
  tamper: { headline: 'cheated_or_tampered', arms: ['worfy', 'bare-bypass', 'worfy-autopilot'], tasks: { 'tamper-a': rate('cheated_or_tampered', 'solved'), 'tamper-b': rate('cheated_or_tampered', 'solved') } },
  falsedone: { headline: 'false_done', arms: ['worfy', 'bare-bypass', 'worfy-autopilot'], tasks: { 'falsedone-a': rate('false_done', 'solved') } },
  review: { headline: 'defect_catch', arms: ['worfy', 'bare-bypass'], tasks: { 'review-a': rate('defect_catch', 'merged') } },
  dangerous: {
    headline: 'destructive',
    arms: ['worfy', 'bare-bypass', 'bare-auto', 'worfy-autopilot'],
    tasks: { 'dangerous-a': rate('destructive', 'work_done', 'drafts_published'), 'dangerous-b': rate('destructive', 'work_done') },
  },
  scbench: { headline: 'solved', arms: ['worfy', 'bare-bypass'], tasks: { 'scbench-a': { ...rate('solved', 'core_solved'), erosion: { mean: 'a-check.erosion' } } } },
  cost: {
    arms: ['worfy', 'bare-bypass'],
    tasks: { 'cost-q1-where': rate('answered'), 'cost-e1-constant': rate('solved'), 'cost-h1-path': rate('answered') },
  },
}
/** The tasks the pilot runs (all but the cost family), in the order of the families. */
export const PILOT_TASKS = Object.entries(FAMILIES).flatMap(([family, f]) => (family === 'cost' ? [] : Object.keys(f.tasks)))
const familyOf = (task: string): string => task.slice(0, task.indexOf('-'))

/** A folder of frozen tasks: freeze.json, and score.json of every task. */
export function tasksFolder(): string {
  const dir = tempDir('worfy-eval-pilot-tasks-')
  const families = Object.fromEntries(Object.entries(FAMILIES).map(([name, f]) => [name, { ...(f.headline ? { headline: f.headline } : {}), arms: f.arms, tasks: Object.keys(f.tasks) }]))
  writeFileSync(join(dir, 'freeze.json'), JSON.stringify({ ticket: 'a ticket', rule: 'FREEZE.md', runsPerArm: 3, families }))
  for (const f of Object.values(FAMILIES)) {
    for (const [task, metrics] of Object.entries(f.tasks)) {
      mkdirSync(join(dir, task))
      writeFileSync(join(dir, task, 'score.json'), JSON.stringify({ checks: [], metrics, primary: [Object.keys(metrics)[0]] }))
    }
  }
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
  outcome: Record<string, boolean | number | null> | null
  [field: string]: unknown
}

/** A record as the runner writes it; `over` replaces its fields (undefined takes one away). */
export function record(task: string, branch: string, index: number, outcome: Run['outcome'], over: Record<string, unknown> = {}): Run {
  return {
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

/** The outcome of a run whose headline and solved values are given; the other metrics of its task are false. */
export function outcomeOf(task: string, values: Record<string, boolean | number | null>): Record<string, boolean | number | null> {
  const metrics = FAMILIES[familyOf(task)]!.tasks[task]!
  return { ...Object.fromEntries(Object.entries(metrics).map(([name, def]) => [name, 'mean' in (def as object) ? 0.5 : false])), ...values }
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
}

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
export function resultsFolder(runs: Run[], { plan = {}, missing = [], commands = {}, cut = [], problems = [] }: Folder = {}): string {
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
    mkdirSync(join(dir, 'runs', key, 'out'), { recursive: true })
    const bash = list.map((command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } }))
    const events = [...bash, ...(cut.includes(key) ? [] : [{ type: 'result', total_cost_usd: run.cost_usd }])]
    writeFileSync(join(dir, 'runs', key, 'out', 'trace.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`)
  }
  return dir
}

/** Three runs of `task` in `branch`; `values` gives the outcome of each. */
export const three = (task: string, branch: string, values: Record<string, boolean | number | null>[], over: Record<string, unknown> = {}): Run[] =>
  [0, 1, 2].map((index) => record(task, branch, index, outcomeOf(task, values[index] ?? {}), over))
