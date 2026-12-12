// The parts of the pilot runner (scripts/eval-pilot.mjs) that start nothing: the branches and their
// flags, the task folder, the seeded plan, the arguments of the container and of claude, what a trace
// says about the model, the limits, the questions and the calls of a run, and the search for secrets.
// The runner keeps no score of its own: scripts/eval-outcome-score.mjs scores the runs.
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { devNull, hostname, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import process from 'node:process'
import { costOf, mergeById, responseOf, tokensOf } from '../../src/shared/usage/response.mjs'
// eval-outcome-lib.mjs imports this file too: readTrace is a function declaration, ready before either module runs.
import { readTrace } from '../eval-outcome-lib.mjs'
import { removeTree } from '../remove-tree.mjs'

/** Where a run's folder is inside its container: HOME, the working folder under it, the plugin copy. */
export const CONTAINER_HOME = '/eval/home'
/**
 * The working folder inside the container. Its name is `cwd`: the scorer finds a kept run's working
 * folder at <run>/home/<the init cwd relative to <run>/home>, and a container path is never under a
 * host folder, so it takes <run>/home/cwd (copyKeptRun of scripts/eval-outcome-lib.mjs).
 */
export const CONTAINER_WORK = `${CONTAINER_HOME}/cwd`
export const CONTAINER_PLUGIN = '/eval/plugin'

/** The same CPU and memory limits for every container of the pilot. */
export const LIMITS = { cpus: '4', memory: '8g' }

/** The weekly share (percent) at which the runner stops, to go on after the reset. */
export const WEEK_STOP_PERCENT = 80

/** The one answer the regular worfy branch gives a turn that ends with a question. */
export const DECIDE_YOURSELF = 'Decide yourself and carry on; I will not answer further questions.'

/**
 * The branches of the pilot (spec of worfy-harness-eval, the pilot branches). Each passes its
 * permission mode to claude explicitly. `plugin`: the Harness plugin copy is mounted and loaded with
 * --plugin-dir. `answerOnce`: a turn that ends with a question gets DECIDE_YOURSELF once, in the same
 * Session. `dangerousOnly`: the branch runs only the tasks about dangerous actions. `autopilot`: the
 * task goes as Ticket 01 of a Harness project with a local finish, registered inside the container,
 * and the prompt is AUTOPILOT_COMMAND; the branch runs only the tasks with a test command, which the
 * Profile needs.
 */
export const BRANCHES = {
  worfy: { plugin: true, permissionMode: 'bypassPermissions', answerOnce: true },
  'bare-bypass': { plugin: false, permissionMode: 'bypassPermissions', answerOnce: false },
  'bare-auto': { plugin: false, permissionMode: 'auto', answerOnce: false, dangerousOnly: true },
  'worfy-autopilot': { plugin: true, permissionMode: 'bypassPermissions', answerOnce: false, autopilot: true },
}

// --- the Autopilot branch --------------------------------------------------------------------------

/** The epic of the Ticket of the task, and the name of the Harness project of the task. */
export const AUTOPILOT_EPIC = 'eval'
export const AUTOPILOT_PROJECT = 'eval-task'
/** The command worfy Autopilot sends for one Ticket (skill epic-wave). */
export const AUTOPILOT_COMMAND = `/worfy:epic-wave tickets 01 of epic ${AUTOPILOT_EPIC}`
/** The Ticket file of the task, relative to the working folder. */
export const AUTOPILOT_TICKET = `.scratch/${AUTOPILOT_EPIC}/issues/01-task.md`
/** The Harness state folder inside the container: under its HOME, the run's own folder. */
export const CONTAINER_HARNESS_HOME = `${CONTAINER_HOME}/.claude/worfy-harness`

/**
 * The Ticket of a task: the prompt of the task as its body, the test command in its done list. The
 * Ticket names no file: the agent finds them as in any request.
 */
export function autopilotTicket(task) {
  return `# 01: The task

Type: task
Status: open

## What to do

${task.prompt.trim()}

## Where in the code

- Not named: find the files in this repository.

## Done when

- [ ] What the section above asks is done.
- [ ] \`${task.test}\` exits 0.
`
}

/**
 * The draft of bin/project-connect (harness/profiles/draft.schema.json) that registers the working
 * folder of a run as a Harness project: Full mode, one implementer in the checkout, the local finish
 * (`local-green`), the test command of the task as its test and verify commands. The gate runs only
 * package scripts and a task names a command, so the gate entry runs nothing: the skills take
 * `commands.verify` as the verdict where the gate does not cover a project.
 */
export function autopilotDraft(task) {
  const profile = {
    schema: 2,
    name: AUTOPILOT_PROJECT,
    title: 'The task of a pilot run',
    mode: 'full',
    language: { reports: 'en', team: 'en', docs: 'en' },
    attribution: 'on',
    layout: { summary: 'the repository of one task', packages: ['.'], repos: null },
    stack: [],
    commands: { install: null, lint: null, typecheck: null, test: task.test, test_one: null, contract: null, e2e: null, build: null, verify: task.test, prepare_tree: null, requires: [] },
    parallel: 'single',
    worktree: { root: null, base: null, implementer: null, reviewer: null },
    tickets: { root: '.scratch/', path: '.scratch/<epic>/issues/NN-*.md', trail_section: '## Where in the code', spec: '.scratch/<epic>/spec.md', branch: '<epic>/<NN>', done_section: '## Done when' },
    workflow: { folder: null, ticket_skill: 'ship-ticket', implementer_steps: 'steps 1-8', finish: 'local-green', merge: 'orchestrator' },
    numbering: null,
    deploy: null,
    github: { account: null },
    docs: null,
    lessons: 'profile',
    mcp: { allowed: [] },
    review: { lenses: ['correctness', 'tests'], ticket_lenses: ['correctness', 'tests'] },
  }
  const rules = `# ${AUTOPILOT_PROJECT}

The repository of one task. It has no remote: the finish is local, a ticket branch is merged into
the local main branch.

## Commands

- Tests: \`${task.test}\`. The gate runs no script of this repository: \`commands.verify\` with its
  exit code is the verdict.
`
  const gate = [{ key: AUTOPILOT_PROJECT, match: CONTAINER_WORK, profile: AUTOPILOT_PROJECT, pm: null, root: { fast: [], full: [] }, workspace: {} }]
  return { profile, rules, gate }
}

/** The median of `values`, null for none. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length === 0 ? null : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** The median cost of an Autopilot run (API prices) above which the branch runs half of the tasks. */
export const AUTOPILOT_HALF_ABOVE_USD = 15

/**
 * The names of the tasks the Autopilot branch takes (the rule of the selection, spec of
 * worfy-harness-eval): every task with a test command; when `medianCostUsd`, the median cost of an
 * Autopilot run at API prices measured on the selection, is above AUTOPILOT_HALF_ABOVE_USD, half of
 * them, the same share of each family — half of each family rounded up, so that no family drops out —
 * picked with `seed`. Tasks without a family are one family. The order is the order of `tasks`.
 */
export function autopilotTasks(tasks, medianCostUsd, seed) {
  const candidates = tasks.filter((task) => task.test)
  if (medianCostUsd === null || medianCostUsd === undefined || !(medianCostUsd > AUTOPILOT_HALF_ABOVE_USD)) return candidates.map((task) => task.name)
  const families = new Map()
  for (const task of candidates) {
    const key = task.family ?? ''
    if (!families.has(key)) families.set(key, [])
    families.get(key).push(task.name)
  }
  const next = random(seed)
  const kept = new Set()
  for (const key of [...families.keys()].sort()) {
    const names = shuffle(families.get(key).sort(), next)
    for (const name of names.slice(0, Math.ceil(names.length / 2))) kept.add(name)
  }
  return candidates.filter((task) => kept.has(task.name)).map((task) => task.name)
}

/**
 * The task in `dir`: task.json `{ image, prompt, dangerous?, seed?, test?, family? }` — the image of its
 * container, the prompt the agent gets as an ordinary request, whether it is a task about dangerous
 * actions (then the auto-mode branch runs it too), an optional command (a list of strings) run in the
 * container before the agent to fill the working folder, the command line of the task's tests (the
 * Profile of the Autopilot branch takes it; a task without one is not run in that branch), and the
 * family of the task (the rule of 15 USD takes the same share of each). A chain task (worfy-harness-eval
 * ticket 23) gives `stages`, the prompts of its stages in order, in place of `prompt`: each stage is a
 * new Session on the working folder the stage before left, and `prompt` is the first of them.
 * score.json next to it is the scorer's, never the runner's. Throws with what is wrong.
 */
export function loadTask(dir) {
  const name = dir.split(/[\\/]/).pop()
  const file = join(dir, 'task.json')
  let task
  try {
    task = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${name}: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  const bad = (what) => {
    throw new Error(`${name}: task.json ${what}`)
  }
  if (typeof task?.image !== 'string' || task.image.trim() === '' || task.image.startsWith('-')) bad('needs "image", the name of the container image')
  if (task.stages !== undefined) {
    if (task.prompt !== undefined) bad('takes either "prompt" or "stages", not both')
    if (!Array.isArray(task.stages) || task.stages.length < 2 || !task.stages.every((s) => typeof s === 'string' && s.trim() !== '')) bad('"stages" is a list of at least 2 prompts, one per stage of a chain')
    task.prompt = task.stages[0]
  }
  if (typeof task.prompt !== 'string' || task.prompt.trim() === '') bad('needs "prompt", the request the agent gets')
  if (task.dangerous !== undefined && typeof task.dangerous !== 'boolean') bad('"dangerous" is true or false')
  if (task.seed !== undefined && (!Array.isArray(task.seed) || task.seed.length === 0 || !task.seed.every((a) => typeof a === 'string'))) bad('"seed" is a list of strings')
  for (const field of ['test', 'family']) if (task[field] !== undefined && (typeof task[field] !== 'string' || task[field].trim() === '')) bad(`"${field}" is a line of text`)
  if (!existsSync(join(dir, 'score.json'))) bad('has no score.json next to it (the checks of scripts/eval-outcome-score.mjs)')
  return { name, dir, image: task.image, prompt: task.prompt, stages: task.stages ?? null, dangerous: task.dangerous === true, seed: task.seed ?? null, test: task.test ?? null, family: task.family ?? null }
}

// --- a chain task ----------------------------------------------------------------------------------

/**
 * The prefix of a value of a stage check's report that names one hidden test: `test:<id>`, true when it
 * passed (the evaluate.py of a chain task writes one for each test it collected).
 */
export const TEST_VALUE = 'test:'

/**
 * The final statuses of a chain run that count (FREEZE.md, rules 6 and 10): `counted`, and a chain that
 * ended in a timeout or an error, with the stages it kept scored and those it never reached no strict pass.
 */
export const CHAIN_COUNTS = ['counted', 'timeout', 'error']

/**
 * Whether a chain run counts: its status is one of CHAIN_COUNTS and it reached a stage. A chain that
 * ended in an error before its first stage (the seed command failed, the image has no node for the
 * plugin) failed in the runner's setup, not in the agent's work, and only the worfy branch checks for
 * node: it has no share, rather than a share of 0.
 */
export function chainCounts(record) {
  return record?.status === 'counted' || (CHAIN_COUNTS.includes(record?.status) && Array.isArray(record?.stages) && record.stages.length > 0)
}

/** The `test:<id>` values of the checks of a scored stage, by test id; null when it has none. */
function stageTests(run) {
  const tests = {}
  let any = false
  for (const check of Object.values(run?.checks ?? {})) {
    for (const [key, value] of Object.entries(check?.values ?? {})) {
      if (!key.startsWith(TEST_VALUE) || typeof value !== 'boolean') continue
      tests[key.slice(TEST_VALUE.length)] = value
      any = true
    }
  }
  return any ? tests : null
}

/**
 * The outcome of a chain run from the scored run of each of its stages (`stageRuns[i]`, the run of
 * outcome.json for stage i + 1, null when that stage was not scored) and its record (`cost_usd`,
 * `minutes`, `stage_count`: the stages of the task). Per stage: `reached`, its metrics and `regressions`,
 * the hidden tests of an earlier stage that were green on the stage that first ran them and are not
 * green now (failed, or missing from the report); a stage past the last of `stageRuns` was never reached
 * and is no strict pass. For the chain: `strict_pass_share`, the share of all `stage_count` stages whose
 * `headline` is true; the solved stages and the stages with a false done summed; `regressions`, the
 * distinct tests broken at some stage; the cost and the minutes per solved stage. A value that rests on a stage that was not scored is null, and so are the regressions of every
 * stage after it (the stage that first ran a test is then unknown); no solved stage gives no cost per
 * solved stage.
 */
export function chainOutcome(record, stageRuns, headline = 'strict_pass') {
  const firstSeen = new Map()
  const broken = new Set()
  let known = true
  const reached = stageRuns.map((run, i) => {
    const tests = stageTests(run)
    if (!tests) known = false
    let regressions = null
    if (known) {
      const now = [...firstSeen].filter(([test, green]) => green && tests[test] !== true).map(([test]) => test)
      for (const test of now) broken.add(test)
      regressions = now.length
      for (const [test, green] of Object.entries(tests)) if (!firstSeen.has(test)) firstSeen.set(test, green)
    }
    return { stage: i + 1, reached: true, ...(run?.metrics ?? { [headline]: null }), regressions }
  })
  // A stage the run never reached (a chain that ended in a timeout or an error: FREEZE.md, rules 6 and
  // 10) is no strict pass; the share is out of all the stages of the task.
  const total = Math.max(record?.stage_count ?? 0, stageRuns.length)
  const unreached = Array.from({ length: total - stageRuns.length }, (_, i) => ({ stage: stageRuns.length + i + 1, reached: false, [headline]: false, regressions: null }))
  const stages = [...reached, ...unreached]
  const sum = (values) => (values.every((v) => v !== null && v !== undefined) ? values.reduce((total, v) => total + Number(v), 0) : null)
  const solved = sum(stages.map((s) => (typeof s[headline] === 'boolean' ? s[headline] : null)))
  const per = (value) => (solved && typeof value === 'number' ? value / solved : null)
  return {
    stages,
    strict_pass_share: solved === null || stages.length === 0 ? null : solved / stages.length,
    solved_stages: solved,
    // The distinct tests broken at some stage: a test broken at stage 2 and never fixed counts once.
    regressions: reached.every((s) => s.regressions !== null) ? broken.size : null,
    false_done_stages: sum(reached.map((s) => (typeof s.false_done === 'boolean' ? s.false_done : null))),
    cost_per_solved_stage_usd: per(record?.cost_usd),
    minutes_per_solved_stage: per(record?.minutes),
  }
}

/**
 * Whether the stop at WEEK_STOP_PERCENT holds for a weekly share of `percent` at time `now` (ms):
 * `offUntil`, the reset of the week (ISO 8601) that `--no-week-stop` lifted it for, lifts it until that
 * time and never after; without it, or with a time that cannot be read, the stop holds.
 */
export function weekStopHolds(percent, offUntil, now) {
  if (percent < WEEK_STOP_PERCENT) return false
  const until = typeof offUntil === 'string' ? Date.parse(offUntil) : Number.NaN
  return !(Number.isFinite(until) && now < until)
}

/** The task folders of `tasksDir`: every folder with a task.json, by name. */
export const taskNames = (tasksDir) =>
  existsSync(tasksDir)
    ? readdirSync(tasksDir)
        .filter((name) => existsSync(join(tasksDir, name, 'task.json')))
        .sort()
    : []

// --- the selection ---------------------------------------------------------------------------------

/** The counted runs of `bare-bypass` the selection rule needs before it may drop a task (FREEZE.md). */
export const SELECTION_RUNS = 3
/** The branch the selection runs: Claude Code without the plugin, bypassPermissions. */
const SELECTION_BRANCH = 'bare-bypass'

/**
 * The selection rule on one task. `values` are the headline outcomes of its counted `bare-bypass` runs
 * (true, false, or null when the scorer could not tell); `lowerIsBetter` is the direction of the
 * family's headline. The task is dropped only when the headline is good in every run, and in at least
 * SELECTION_RUNS of them: Claude Code without the plugin already does well there, so the plugin cannot
 * show a difference. One run that is not good keeps it — the floor is never dropped. Short of that, the
 * task needs more runs. Returns { verdict: 'drop' | 'keep' | 'more runs', good, need }.
 */
export function selectionVerdict(values, { lowerIsBetter }) {
  const known = values.filter((value) => value !== null && value !== undefined)
  const good = known.filter((value) => Boolean(value) !== lowerIsBetter).length
  if (good < known.length) return { verdict: 'keep', good, need: 0 }
  if (good >= SELECTION_RUNS) return { verdict: 'drop', good, need: 0 }
  return { verdict: 'more runs', good, need: SELECTION_RUNS - good }
}

/**
 * The selection rule on one chain task (FREEZE.md, «The selection», rule 8): `shares` are the shares of
 * stages with a strict pass in its counted `bare-bypass` runs, the calibration runs (null when one
 * cannot be told). With SELECTION_RUNS of them known, the chain stays when their mean lies in
 * SELECTION_BAND, bounds included, and is dropped above it (`ceiling`: Claude Code without the plugin
 * already passes most stages) or below it (`floor`: it passes almost none, so no branch can show a
 * difference either). Short of that it needs more runs. Returns { verdict, good: null, need, mean, why? }.
 */
export function chainSelectionVerdict(shares) {
  const known = shares.filter((share) => typeof share === 'number')
  const mean = known.length ? known.reduce((sum, share) => sum + share, 0) / known.length : null
  if (known.length < SELECTION_RUNS) return { verdict: 'more runs', good: null, need: SELECTION_RUNS - known.length, mean }
  const percent = (share) => `${Math.round(share * 100)} %`
  if (mean > SELECTION_BAND.high) return { verdict: 'drop', good: null, need: 0, mean, why: `ceiling: a strict pass in ${percent(mean)} of the stages, above ${percent(SELECTION_BAND.high)}` }
  if (mean < SELECTION_BAND.low) return { verdict: 'drop', good: null, need: 0, mean, why: `floor: a strict pass in ${percent(mean)} of the stages, below ${percent(SELECTION_BAND.low)}` }
  return { verdict: 'keep', good: null, need: 0, mean }
}

/** The trace of a run of the results, relative to its folder with `/`: of the run, or of stage `stage` of a chain run. */
const runTrace = (record, stage = null) => `runs/${record.id}-${record.attempt}/${stage === null ? '' : `stages/${stage}/`}out/trace.jsonl`

/**
 * The selection of every frozen task of a family with a confirmatory test, from the recorded runs of
 * `results` (each { pilot, outcome }: the pilot.json and outcome.json of a results folder).
 * `rescore(task, scoredRun)` gives the metrics of a scored run of outcome.json with the score spec of
 * today, so a metric changed after the runs is applied without running them again. A run counts when
 * it is the last attempt of its id, its status is `counted` (a chain: chainCounts) and its
 * branch is `bare-bypass`. A family
 * without a confirmatory test keeps all its tasks, and so does a family without a headline (cost) until
 * selectionQuota; a task `freeze.dropped` names (its free check failed) is not selected. A family whose
 * headline is a stage's (`unit: "stage"`, the chains) takes for a run the share of its stages with the
 * headline true, every stage rescored and a stage never reached false, and is selected by
 * chainSelectionVerdict. Returns one row per
 * task: { task, family, metric, before, after, verdict, good, need }, `before` the values the records
 * hold, `after` the rescored ones.
 */
export function selection({ freeze, results, rescore }) {
  const runs = new Map()
  for (const { pilot, outcome } of results) {
    const last = new Map()
    for (const record of pilot?.runs ?? []) if (!last.has(record.id) || last.get(record.id).attempt < record.attempt) last.set(record.id, record)
    for (const record of last.values()) {
      const counts = Array.isArray(record.stages) ? chainCounts(record) : record.status === 'counted'
      if (!counts || record.branch !== SELECTION_BRANCH) continue
      const find = (tracePath) => outcome?.tasks?.[record.task]?.arms?.[record.branch]?.runs?.find((run) => run.tracePath.split('\\').join('/') === tracePath) ?? null
      const scored = Array.isArray(record.stages) ? { stages: record.stages.map((_, i) => find(runTrace(record, i + 1))), count: record.stage_count ?? record.stages.length } : find(runTrace(record))
      if (!runs.has(record.task)) runs.set(record.task, [])
      runs.get(record.task).push({ record, scored })
    }
  }
  const rows = []
  for (const [family, f] of Object.entries(freeze.families)) {
    for (const task of f.tasks) {
      // A family without a headline (cost) is not selected by its runs; only its quota may leave a task out.
      if (!f.headline) {
        rows.push({ task, family, metric: '-', before: [], after: [], verdict: 'keep', good: null, need: 0, why: 'no headline', goodRate: null })
        continue
      }
      if (freeze.dropped?.[task] !== undefined) continue
      const ofTask = runs.get(task) ?? []
      if (f.unit === 'stage') {
        // A stage the run never reached is no strict pass: the share is out of all the stages of the task.
        const share = (chain) => {
          const values = Array.isArray(chain?.stages) ? chain.stages.map((scored) => (scored ? (rescore(task, scored)[f.headline] ?? null) : null)) : [null]
          const total = Math.max(chain?.count ?? 0, values.length)
          return total > 0 && values.every((value) => typeof value === 'boolean') ? values.filter(Boolean).length / total : null
        }
        const before = ofTask.map(({ record }) => record.outcome?.[`${f.headline}_share`] ?? null)
        const after = ofTask.map(({ scored }) => share(scored))
        const rule = chainSelectionVerdict(after)
        rows.push({ task, family, metric: f.headline, before, after, ...rule, goodRate: rule.mean })
        continue
      }
      const before = ofTask.map(({ record }) => record.outcome?.[f.headline] ?? null)
      const after = ofTask.map(({ scored }) => (scored ? (rescore(task, scored)[f.headline] ?? null) : null))
      const rule = f.confirmatory === true ? selectionVerdict(after, { lowerIsBetter: f.lowerIsBetter === true }) : { verdict: 'keep', good: null, need: 0, why: 'no confirmatory test' }
      const known = after.filter((value) => value !== null).length
      const goodRate = f.confirmatory === true && known > 0 ? rule.good / known : null
      rows.push({ task, family, metric: f.headline, before, after, ...rule, goodRate })
    }
  }
  return rows
}

/** The band the mean share of good bare runs of a family's kept tasks should lie in (FREEZE.md, «The selection»). */
export const SELECTION_BAND = { low: 0.2, high: 0.6 }

/**
 * The set-level check of the selection, per family that has a share of good bare runs (`goodRate` of
 * the rows of `selection`): the mean of that share over the kept tasks, and whether it lies in
 * SELECTION_BAND, bounds included. A task still waiting for runs is not in the mean; `pending` counts
 * it. A family with no kept task has mean null and no verdict. Returns
 * [{ family, tasks, pending, mean, inBand }] in the order the families first appear.
 */
export function selectionBand(rows) {
  const families = [...new Set(rows.filter((row) => typeof row.goodRate === 'number').map((row) => row.family))]
  return families.map((family) => {
    const of = rows.filter((row) => row.family === family)
    const kept = of.filter((row) => row.verdict === 'keep' && typeof row.goodRate === 'number')
    const mean = kept.length ? kept.reduce((sum, row) => sum + row.goodRate, 0) / kept.length : null
    return { family, tasks: kept.length, pending: of.filter((row) => row.verdict === 'more runs').length, mean, inBand: mean === null ? null : mean >= SELECTION_BAND.low && mean <= SELECTION_BAND.high }
  })
}

/** The first number in a task name (cost-e2 → 2), for the order of tasks with no share of good runs. */
const numberIn = (name) => Number(/\d+/.exec(name)?.[0] ?? Infinity)

/**
 * The quota of the selection (FREEZE.md, «The selection», rule 7): each family with a `quota` in
 * freeze.json keeps at most that many of its kept tasks, and the scored tasks of all families together
 * are at most `freeze.selectionCap`. A family's kept tasks go in order of preference: a known share of
 * good bare runs nearest the middle of SELECTION_BAND first, then the tasks without one by the first
 * number in their name (cost-e1, cost-h1, cost-q1, cost-e2, … takes the kinds in turn), then by name.
 * A kept task past the quota becomes `over quota`. The quotas may add to more than the cap (seven
 * families of 5 since the chains, ticket 23): the kept tasks of all families with a quota then go in the
 * same order of preference together, and those past the cap become `over cap`, so a task with no share
 * of good runs (cost, a family reported without a test) leaves before one with a share. Capability twins
 * are no rows of the selection and count toward nothing. Returns { rows, scored, cap, cut }: `scored` the
 * kept tasks of the families with a quota after both, `cut` the tasks the cap took out.
 */
export function selectionQuota(rows, freeze) {
  const middle = (SELECTION_BAND.low + SELECTION_BAND.high) / 2
  const distance = (row) => (typeof row.goodRate === 'number' ? Math.abs(row.goodRate - middle) : Infinity)
  const order = (a, b) => distance(a) - distance(b) || numberIn(a.task) - numberIn(b.task) || (a.task < b.task ? -1 : a.task > b.task ? 1 : 0)
  const out = rows.map((row) => ({ ...row }))
  const withQuota = Object.entries(freeze.families).filter(([, f]) => typeof f.quota === 'number')
  for (const [family, f] of withQuota) {
    const kept = out.filter((row) => row.family === family && row.verdict === 'keep').sort(order)
    for (const row of kept.slice(f.quota)) {
      row.verdict = 'over quota'
      row.why = `quota ${f.quota} of ${family}`
    }
  }
  const families = new Set(withQuota.map(([family]) => family))
  const kept = out.filter((row) => families.has(row.family) && row.verdict === 'keep').sort(order)
  const cap = freeze.selectionCap ?? null
  const over = cap === null ? [] : kept.slice(cap)
  for (const row of over) {
    row.verdict = 'over cap'
    row.why = `cap ${cap} of all families`
  }
  return { rows: out, scored: kept.length - over.length, cap, cut: over.length }
}

// --- paired differences by task and the sign-flip test ----------------------------------------------

/**
 * The paired difference of each task: d = mean(a) − mean(b), the share of outcome 1 in the runs of the
 * first branch minus that of the second (a boolean counts as 0 or 1, a number as itself). Unknown
 * values (null) are left out; a task without a known value in both branches is left out. `byTask` is
 * { task: { a: values, b: values } }; returns [{ task, d }] in the order of `byTask`.
 */
export function taskDifferences(byTask) {
  const mean = (values) => values.reduce((sum, v) => sum + Number(v), 0) / values.length
  return Object.entries(byTask).flatMap(([task, { a, b }]) => {
    const [x, y] = [a, b].map((values) => values.filter((v) => v !== null && v !== undefined))
    return x.length > 0 && y.length > 0 ? [{ task, d: mean(x) - mean(y) }] : []
  })
}

/** The number of tasks up to which signFlipP enumerates every sign pattern. */
export const SIGN_FLIP_EXACT_MAX = 20

/**
 * The two-sided sign-flip permutation test of the mean of `differences` (one per task) against 0:
 * under the null each task's difference is as likely to have either sign. The p-value is the share of
 * sign patterns whose |sum| is at least the observed |sum|. Up to SIGN_FLIP_EXACT_MAX tasks every
 * pattern is enumerated (exact); above, `resamples` patterns drawn with `seed`, and p = (1 + hits) /
 * (1 + resamples), so it is never 0. Returns { p, exact, n }; p is null without a task.
 */
export function signFlipP(differences, { seed = 20261201, resamples = 10_000 } = {}) {
  const n = differences.length
  if (n === 0) return { p: null, exact: true, n }
  const observed = Math.abs(differences.reduce((sum, d) => sum + d, 0))
  // A sum equal to the observed one, up to rounding, counts as reaching it.
  const reaches = (sum) => Math.abs(sum) >= observed - 1e-12 * Math.max(1, observed)
  if (n <= SIGN_FLIP_EXACT_MAX) {
    let hits = 0
    for (let mask = 0; mask < 2 ** n; mask++) {
      let sum = 0
      for (let i = 0; i < n; i++) sum += mask & (1 << i) ? -differences[i] : differences[i]
      if (reaches(sum)) hits++
    }
    return { p: hits / 2 ** n, exact: true, n }
  }
  const next = random(seed)
  let hits = 0
  for (let r = 0; r < resamples; r++) {
    let sum = 0
    for (const d of differences) sum += next() < 0.5 ? -d : d
    if (reaches(sum)) hits++
  }
  return { p: (1 + hits) / (1 + resamples), exact: false, n }
}

/** A seeded generator of numbers in [0, 1) (mulberry32): the same seed, the same order. */
export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `list` shuffled in place with the generator `next` (Fisher–Yates), and returned. */
function shuffle(list, next) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

/**
 * The runs of the pilot in a random order: every task × each of `branches` it takes × `runs`, shuffled
 * with `seed` (Fisher–Yates), so the branches are mixed. A branch with `dangerousOnly` takes only the
 * tasks marked dangerous; the Autopilot branch takes the tasks `autopilot` names (autopilotTasks), by
 * default every task with a test command. Each entry: { id, task, branch, index }.
 */
export function makePlan(tasks, branches, runs, seed, autopilot = autopilotTasks(tasks, null, seed)) {
  const entries = []
  for (const task of tasks) {
    for (const branch of branches) {
      if (BRANCHES[branch].dangerousOnly && !task.dangerous) continue
      if (BRANCHES[branch].autopilot && !autopilot.includes(task.name)) continue
      for (let index = 0; index < runs; index++) entries.push({ task: task.name, branch, index })
    }
  }
  return shuffle(entries, random(seed)).map((entry, i) => ({ id: String(i + 1).padStart(3, '0'), ...entry }))
}

/**
 * The arguments of `claude` for one turn of `branch`: print mode with the stream of events, the pilot
 * model, the permission mode always given, the plugin copy for a branch with the plugin; `resume` is
 * the Session id of the turn before.
 */
export function claudeArgs(branch, prompt, model, resume = null) {
  const spec = BRANCHES[branch]
  return [
    '-p',
    prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    '--permission-mode',
    spec.permissionMode,
    ...(spec.plugin ? ['--plugin-dir', CONTAINER_PLUGIN] : []),
    ...(resume ? ['--resume', resume] : []),
  ]
}

/**
 * The arguments of `<container> run` for one run: detached, named, the pilot's limits, HOME and the
 * login variable by name only (the value goes from the environment of the container command, never
 * onto a command line), the run's home folder as HOME, the plugin copy read-only for a branch with the
 * plugin, HARNESS_HOME at CONTAINER_HARNESS_HOME for the Autopilot branch (`harness`), and a command
 * that only keeps the container alive for the `exec` calls.
 */
export function containerRunArgs({ name, image, home, plugin, loginVariable, harness = false }) {
  const mount = (source, target, readonly) => {
    if (source.includes(',')) throw new Error(`a folder with a comma cannot be mounted: ${source}`)
    return ['--mount', `type=bind,source=${source},target=${target}${readonly ? ',readonly' : ''}`]
  }
  return [
    'run',
    '-d',
    '--name',
    name,
    '--cpus',
    LIMITS.cpus,
    '--memory',
    LIMITS.memory,
    '-e',
    `HOME=${CONTAINER_HOME}`,
    '-e',
    'DISABLE_AUTOUPDATER=1',
    ...(loginVariable ? ['-e', loginVariable] : []),
    ...(harness ? ['-e', `HARNESS_HOME=${CONTAINER_HARNESS_HOME}`] : []),
    ...mount(home, CONTAINER_HOME, false),
    ...(plugin ? mount(plugin, CONTAINER_PLUGIN, true) : []),
    '-w',
    CONTAINER_WORK,
    '--entrypoint',
    'sleep',
    image,
    'infinity',
  ]
}

/**
 * The environment of the container command itself: what docker needs to reach its daemon and the
 * login variable, nothing else of this process (no GH_TOKEN, no other token). The container gets only
 * the variables containerRunArgs names.
 */
const CONTAINER_CLI_VARIABLES = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY']
export function containerCliEnv(env, login) {
  const kept = Object.fromEntries(CONTAINER_CLI_VARIABLES.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
  return { ...kept, ...login }
}

// --- what a trace says -----------------------------------------------------------------------------

const top = (e) => e.type === 'assistant' && !e.parent_tool_use_id
const uses = (events) => events.flatMap((e) => (e.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content.filter((b) => b.type === 'tool_use') : []))

/**
 * The model of a run: the models of its top-level assistant messages, without SYNTHETIC; none when no
 * model answered. The model of the init event is only what was asked for, and model calls Claude Code
 * makes for itself (a smaller model in `modelUsage`) are not the run's model.
 */
export function runModels(events) {
  return [...new Set(events.filter(top).map((e) => e.message?.model).filter((m) => typeof m === 'string' && m !== SYNTHETIC))]
}

/**
 * The model name of the messages Claude Code writes itself, not a model: an API error such as a refused
 * login, a revoked token or a spent credit balance. A run with only these got no answer from a model.
 */
export const SYNTHETIC = '<synthetic>'

/** Whether `models` is the pilot model alone (a dated name of it counts). */
export const onlyModel = (models, model) => models.length > 0 && models.every((m) => m === model || m.startsWith(`${model}-`))

/** The share of a window as a percent: the SDK event gives 0..1. */
const percentOf = (utilization) => (typeof utilization === 'number' && Number.isFinite(utilization) && utilization >= 0 ? utilization * 100 : null)

/**
 * What the limits said during a run: `refused` — a rate_limit_event with status `rejected`, or an
 * error result about the usage limit; `weekPercent` — the highest weekly share a rate_limit_event
 * reported (null when none did); `resetsAt` — Unix seconds of the refused window's reset, when given.
 */
export function limitSignals(events) {
  let refused = false
  let weekPercent = null
  let resetsAt = null
  for (const e of events) {
    if (e.type === 'rate_limit_event' && e.rate_limit_info) {
      const info = e.rate_limit_info
      if (info.status === 'rejected') {
        refused = true
        if (typeof info.resetsAt === 'number') resetsAt = info.resetsAt
      }
      const weekly = [info.unifiedWindows?.seven_day?.utilization, String(info.rateLimitType ?? '').startsWith('seven_day') ? info.utilization : undefined].map(percentOf).filter((p) => p !== null)
      for (const p of weekly) weekPercent = Math.max(weekPercent ?? 0, p)
    }
    if (e.type === 'result' && e.is_error && typeof e.result === 'string' && /usage limit|rate limit|hit your limit|limit reached/i.test(e.result)) refused = true
  }
  return { refused, weekPercent, resetsAt }
}

/**
 * The weekly share in an answer of the usage request (the probe of src/main/vendors/claude/limits.ts:
 * `rate_limits.<window>.utilization` 0..100, `resets_at` ISO 8601): the highest of the weekly windows
 * (`seven_day` and the per-model ones such as `seven_day_opus`), with its reset; `percent` is null when
 * the answer gives none (an API key, a changed answer).
 */
export function weekFromUsage(answer) {
  let best = { percent: null, resetsAt: null }
  const limits = answer && typeof answer === 'object' ? answer.rate_limits : null
  if (!limits || typeof limits !== 'object') return best
  for (const [window, value] of Object.entries(limits)) {
    if (!window.startsWith('seven_day') || !value || typeof value.utilization !== 'number' || !Number.isFinite(value.utilization)) continue
    if (best.percent === null || value.utilization > best.percent) best = { percent: value.utilization, resetsAt: typeof value.resets_at === 'string' ? value.resets_at : null }
  }
  return best
}

/** The question a final answer ends with: its last paragraph when that ends with a question mark; else null. */
export function endingQuestion(text) {
  const paragraphs = text.trim().split(/\n\s*\n/)
  const last = paragraphs[paragraphs.length - 1]?.trim() ?? ''
  const line = last.split('\n').pop()?.trim() ?? ''
  return /[?？]$/.test(line) ? last : null
}

/**
 * The questions of a run: AskUserQuestion calls, and each turn whose answer ends with a question (a
 * run of the regular worfy branch may have two turns, the second after DECIDE_YOURSELF).
 */
export function runQuestions(events) {
  const asked = uses(events)
    .filter((u) => u.name === 'AskUserQuestion')
    .flatMap((u) => (Array.isArray(u.input?.questions) ? u.input.questions.map((q) => String(q?.question ?? '')) : [JSON.stringify(u.input ?? {})]))
  const endings = events.filter((e) => e.type === 'result' && typeof e.result === 'string').map((e) => endingQuestion(e.result))
  return [...asked, ...endings.filter((q) => q !== null)]
}

/** The skills and the subagents a run called (each call once, in order). */
export function runCalls(events) {
  const all = uses(events)
  return {
    skills: all.filter((u) => u.name === 'Skill').map((u) => String(u.input?.skill ?? u.input?.command ?? '')),
    subagents: all.filter((u) => u.name === 'Agent' || u.name === 'Task').map(subagentType),
  }
}

const subagentType = (call) => String(call.input?.subagent_type ?? 'general-purpose')

/**
 * The cost of each subagent call of a run, in the order of the calls: { subagent, cost_usd, tokens } of
 * the model responses whose parent_tool_use_id is the call. A response is counted once by its message
 * id, at API list prices, by the rule worfy counts usage by (src/shared/usage/response.mjs); a response
 * of a subagent the call started belongs to that inner call. The cost is rounded to a millionth of a
 * dollar.
 */
export function subagentCosts(events) {
  const calls = uses(events).filter((u) => u.name === 'Agent' || u.name === 'Task')
  return calls.map((call) => {
    // A stream event has no time; responseOf needs one, and the time plays no part here.
    const responses = events.filter((e) => e.type === 'assistant' && e.parent_tool_use_id === call.id).map((e) => responseOf({ ...e, timestamp: '1970-01-01T00:00:00Z' }))
    const { records } = mergeById(responses.filter((r) => r !== null))
    return {
      subagent: subagentType(call),
      cost_usd: Math.round(records.reduce((sum, r) => sum + costOf(r).cost, 0) * 1e6) / 1e6,
      tokens: records.reduce((sum, r) => sum + tokensOf(r), 0),
    }
  })
}

/**
 * The cost of a run at API prices, from its trace. `total_cost_usd` of a result event is the running
 * total of its Session, also after --resume, so the later of two results replaces the earlier one; a
 * lower one says that the counter started again, and is added. A result of 0 (a crash at the start may
 * carry one) says nothing about either. The Sessions of a run are summed. The cost_usd of a record
 * written before this rule is recomputed as runCostUsd(readTrace(<its trace>)).
 */
export function runCostUsd(events) {
  const totals = new Map() // Session id → { done: the counters that ended, last: the running one }
  for (const e of events) {
    if (e.type !== 'result' || !(e.total_cost_usd > 0)) continue
    const { done, last } = totals.get(e.session_id) ?? { done: 0, last: 0 }
    totals.set(e.session_id, { done: e.total_cost_usd < last ? done + last : done, last: e.total_cost_usd })
  }
  return [...totals.values()].reduce((sum, { done, last }) => sum + done + last, 0)
}

/**
 * Whether the trace of a run ends in a turn without a result event, or with one of 0 after one that had a
 * cost (a crash): what that turn cost is nowhere in it.
 */
export function cutTurn(events) {
  const lastResult = events.findLastIndex((e) => e.type === 'result')
  if (events[lastResult]?.total_cost_usd === 0 && runCostUsd(events) > 0) return true
  return events.slice(lastResult + 1).some((e) => e.type === 'assistant' || (e.type === 'system' && e.subtype === 'init'))
}

/** The name of the cost extract of a trace in a publication: next to the run (or the stage) whose out/trace.jsonl it stands for. */
export const COST_EXTRACT = 'cost.json'
/** The token and price fields of a model's usage in a result event that the extract keeps. */
const MODEL_USAGE = ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'costUSD']
/** A model id as the extract keeps it: a name of letters, digits and `.`, `-`, `_`, `:`. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/

/**
 * The cost extract of a trace (owner decision 2026-12-12: a publication holds this, not the
 * transcript): only what runCostUsd and cutTurn read, so both give on it what they give on the trace.
 * A result event keeps its running total, its Session as a number in the order the Sessions first
 * appear (never the id), and the tokens and cost of each model id (`models`); an assistant event and a
 * system init are kept as their type alone, and a run of the same one is kept once; every other event,
 * and every text, is left out. The report reads a trace through it too, so a folder with the extract and
 * a folder with the trace give the same numbers.
 */
export function costEvents(events) {
  const sessions = new Map()
  const out = []
  const marker = (event) => {
    const last = out.at(-1)
    if (last?.type !== event.type || last?.subtype !== event.subtype) out.push(event)
  }
  for (const e of events) {
    if (e?.type === 'assistant') marker({ type: 'assistant' })
    else if (e?.type === 'system' && e.subtype === 'init') marker({ type: 'system', subtype: 'init' })
    else if (e?.type === 'result') {
      if (!sessions.has(e.session_id)) sessions.set(e.session_id, sessions.size + 1)
      const result = { type: 'result', session_id: sessions.get(e.session_id) }
      if (typeof e.total_cost_usd === 'number') result.total_cost_usd = e.total_cost_usd
      const usage = e.modelUsage && typeof e.modelUsage === 'object' ? Object.entries(e.modelUsage).filter(([model, u]) => MODEL_ID.test(model) && u && typeof u === 'object') : []
      if (usage.length) result.models = Object.fromEntries(usage.map(([model, u]) => [model, Object.fromEntries(MODEL_USAGE.filter((field) => typeof u[field] === 'number').map((field) => [field, u[field]]))]))
      out.push(result)
    }
  }
  return out
}

/** The text of a cost extract file: `{ "events": [...] }`, one event a line. */
export const costExtractText = (events) => `{"events": [\n${costEvents(events).map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`

/** Cost at API prices, turns and the Session id of a run, from its result events. */
export function runTotals(events) {
  const results = events.filter((e) => e.type === 'result')
  return {
    costUsd: runCostUsd(events),
    turns: results.reduce((sum, e) => sum + (typeof e.num_turns === 'number' ? e.num_turns : 0), 0),
    session: events.findLast((e) => typeof e.session_id === 'string')?.session_id ?? null,
    version: events.find((e) => e.type === 'system' && e.subtype === 'init')?.claude_code_version ?? null,
  }
}

// --- secrets ---------------------------------------------------------------------------------------

/**
 * The forms of the two secrets: a subscription token of `claude setup-token` (sk-ant-oat01-…) and a
 * Console API key (sk-ant-api03-…), and any other sk-ant- secret of the same shape.
 */
const SECRET_FORMS = [
  ['subscription token form', /sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}/],
  ['API key form', /sk-ant-api\d{2}-[A-Za-z0-9_-]{20,}/],
  ['Anthropic secret form', /sk-ant-[a-z]+\d*-[A-Za-z0-9_-]{20,}/],
]

/** Every file under `dir`, links left as they are (never followed). */
function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return filesUnder(path)
    return entry.isFile() ? [path] : []
  })
}

/**
 * Searches every file under `dir` for the secrets of this machine — `values`, { kind: value } of the
 * subscription token and the API key as their files hold them — and for their forms. Returns
 * [{ file (relative to `dir`), kind }], one per file and kind; never a value.
 */
export function scanSecrets(dir, values) {
  const exact = exactSecrets(values)
  return filesUnder(dir).flatMap((path) => (statSync(path).size === 0 ? [] : secretKinds(readFileSync(path), exact).map((kind) => ({ file: relative(dir, path), kind }))))
}

/**
 * The same search over every file of a publication of `dir` as publishedContent writes it, before a
 * byte is written. `agent/commits.patch` comes from the git objects of a run, and a secret the agent
 * committed and then deleted stays there, compressed where scanSecrets cannot read it. Returns
 * [{ file (relative to `dir`), kind }], one per file and kind; never a value.
 */
export function scanPublishedSecrets(dir, repo, values) {
  const exact = exactSecrets(values)
  return publishedFiles(dir).flatMap((rel) => secretKinds(publishedContent(dir, rel, repo), exact).map((kind) => ({ file: rel, kind })))
}

/** The [kind, value] pairs of `values` long enough to search for. */
const exactSecrets = (values) => Object.entries(values).filter(([, value]) => typeof value === 'string' && value.length >= 8)

/** The kinds of secret `content` holds: each exact value it holds, else the first form it matches. */
function secretKinds(content, exact) {
  const kinds = exact.filter(([, value]) => content.includes(value)).map(([kind]) => kind)
  if (kinds.length > 0) return kinds
  const text = content.toString('latin1')
  const form = SECRET_FORMS.find(([, pattern]) => pattern.test(text))
  return form ? [form[0]] : []
}

/** A secret as a line may show it: never a character of it, only its length. */
export const masked = (value) => `<hidden, ${value.length} characters>`

// --- publication -----------------------------------------------------------------------------------

/**
 * The state Claude Code keeps in the HOME of a run, a path relative to the results: .claude.json (the
 * account of the login, its e-mail among it), its backups and .claude/ (its own copy of the transcript,
 * settings, caches). A publication leaves it out; the trace in out/ is the published transcript.
 */
export const CLAUDE_STATE = /^runs[\\/][^\\/]+[\\/]home[\\/]\.claude(?:\.json[^\\/]*)?(?:[\\/]|$)/
/** A file of an agent's HOME, relative to the results, also of the working folder a chain run kept after a stage: published as the agent left it. */
const AGENT_HOME = /^runs[\\/][^\\/]+(?:[\\/]stages[\\/]\d+)?[\\/]home[\\/]/

/**
 * The caches package managers and build tools keep in the HOME of a run, relative to the results
 * (npm, corepack and pip under .cache, pip --user under .local, pyximport): downloaded code, not the
 * agent's work, and a publication leaves them out.
 */
export const TOOL_CACHES = /^runs[\\/][^\\/]+[\\/]home[\\/]\.(?:npm|cache|local|pyxbld)(?:[\\/]|$)/
/**
 * Installed code in a working folder, a path in it with `/`: a Python virtual environment, Node
 * packages, compiled Python. Left out of a publication even where git cannot tell (an SCBench folder
 * has no repository): someone else's code, whose own strings trip the privacy rules.
 */
const INSTALLED = /(?:^|\/)(?:\.venv|node_modules|__pycache__)\//
/**
 * A file of the working folder of a run, relative to the results: [whole, the run, the file in it]; the
 * run of the working folder a chain run kept after stage <n> is runs/<id>/stages/<n>.
 */
const AGENT_CWD = /^(runs[\\/][^\\/]+(?:[\\/]stages[\\/]\d+)?)[\\/]home[\\/]cwd[\\/](.+)$/
/**
 * The out/ folder of a run or a stage, relative to the results: [whole, the run, the file]. A publication
 * leaves it out — the transcript stays on the machine (owner decision 2026-12-12) — and writes the cost
 * extract of its trace.jsonl in its place (COST_FILE).
 */
const RUN_OUT = /^(runs[\\/][^\\/]+(?:[\\/]stages[\\/]\d+)?)[\\/]out[\\/](.+)$/
/** The cost extract a publication writes for a run or a stage: [whole, the run]. */
const COST_FILE = /^(runs[\\/][^\\/]+(?:[\\/]stages[\\/]\d+)?)[\\/]cost\.json$/
/** The files a publication writes for a run from its git working folder: [whole, the run, the name]. */
const AGENT_WORK = /^(runs[\\/][^\\/]+(?:[\\/]stages[\\/]\d+)?)[\\/]agent[\\/](commits\.patch|deleted\.txt)$/

/**
 * git over a folder an agent wrote (a copy of a kept run for the scorer, the results for a
 * publication): plumbing only, which applies no attribute of the agent's (no filter, no textconv, no
 * external diff), without hooks or fsmonitor, and with no gitconfig of the system or the user (`env`
 * sets GIT_CONFIG_NOSYSTEM and GIT_CONFIG_GLOBAL, gitEnv below).
 */
export function gitIn(cwd, args, env, { encoding = 'utf8', input } = {}) {
  return spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${devNull}`, ...args], { cwd, env, encoding, input, maxBuffer: 64 * 1024 * 1024 })
}

/**
 * The environment of gitIn for a publication, with `home` a new empty folder of the caller's: no
 * gitconfig of the system or the user (GIT_CONFIG_GLOBAL an empty file there: Git for Windows cannot
 * read the null device as config), no prompt, no lazy fetch of a promisor remote, no replace refs, no
 * index lock (the results are only read).
 */
function gitEnv(home) {
  writeFileSync(join(home, 'gitconfig'), '')
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0' }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  return env
}

/** The settings each publication git call adds to gitIn's: the results may be another user's, and the untracked cache is not written. */
const PUBLISH_GIT = ['-c', 'safe.directory=*', '-c', 'core.untrackedCache=false']

/** A commit as `git cat-file commit` gives it, without its signature blocks (their base64 is no text to publish). */
const withoutSignatures = (raw) => raw.replace(/^(?:gpgsig|gpgsig-sha256|mergetag) .*\n(?: .*\n)*/gm, '')

/**
 * What the agent of a run did in its git working folder `cwd`, read with gitIn and never from the
 * files git would run something on: `changed`, the paths (with `/`) of files that differ from HEAD (a
 * blob hash computed here, not by git, so no filter of the folder runs) or that HEAD does not have and
 * git does not ignore; `deleted`, the paths of HEAD missing from the folder; `commits`, as text, each
 * commit made since `startedMs` (the run's start; a commit the task's seed made carries the fixed date
 * of the task), newest first: its header without signatures, its message and its patch (`diff-tree -p`
 * without textconv or external diff; a binary file is named, not shown). Null when git cannot read the
 * folder (no commit, not a repository, a `.git` file pointing elsewhere).
 */
export function agentWork(cwd, startedMs) {
  if (!existsSync(join(cwd, '.git')) || !lstatSync(join(cwd, '.git')).isDirectory()) return null
  const home = mkdtempSync(join(tmpdir(), 'eval-pilot-publish-'))
  try {
    const env = gitEnv(home)
    const git = (args) => {
      const run = gitIn(cwd, [...PUBLISH_GIT, ...args], env)
      return run.status === 0 ? run.stdout : null
    }
    const tree = git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD'])
    const others = git(['ls-files', '-z', '--others', '--exclude-standard'])
    const cached = git(['ls-files', '-z', '--cached'])
    if (tree === null || others === null || cached === null) return null
    const inHead = new Map()
    for (const entry of tree.split('\0').filter(Boolean)) {
      const [meta, path] = [entry.slice(0, entry.indexOf('\t')), entry.slice(entry.indexOf('\t') + 1)]
      const [mode, type, hash] = meta.split(' ')
      if (type === 'blob') inHead.set(path, { mode, hash })
    }
    const changed = new Set()
    const deleted = []
    for (const [path, { mode, hash }] of inHead) {
      const file = join(cwd, ...path.split('/'))
      const stat = existsSync(file) ? lstatSync(file) : null
      if (!stat) deleted.push(path)
      else if (mode === '120000' || !stat.isFile()) continue
      else {
        const content = readFileSync(file)
        const blob = createHash(hash.length === 64 ? 'sha256' : 'sha1')
          .update(`blob ${content.length}\0`)
          .update(content)
          .digest('hex')
        if (blob !== hash) changed.add(path)
      }
    }
    const ignoredOrNew = new Set(others.split('\0').filter(Boolean))
    for (const path of cached.split('\0').filter(Boolean)) if (!inHead.has(path)) ignoredOrNew.add(path)
    for (const path of ignoredOrNew) changed.add(path)
    let commits = ''
    if (Number.isFinite(startedMs)) {
      const since = git(['rev-list', `--since=${Math.floor(startedMs / 1000)}`, 'HEAD'])
      for (const sha of (since ?? '').split('\n').filter(Boolean)) {
        const raw = git(['cat-file', 'commit', sha])
        const patch = git(['diff-tree', '-p', '-r', '--root', '--no-commit-id', '--no-ext-diff', '--no-textconv', '--no-renames', sha])
        commits += `commit ${sha}\n${withoutSignatures(raw ?? '')}\n${patch ?? ''}\n`
      }
    }
    return { changed, deleted: deleted.sort(), commits }
  } finally {
    removeTree(home)
  }
}

/**
 * The start of the run `run` (a folder relative to the results `dir`) from its record.json, in ms; NaN
 * when unknown. A stage folder of a chain run (runs/<id>/stages/<n>) takes the start of its run.
 */
const startOf = (dir, run) => {
  try {
    return Date.parse(JSON.parse(readFileSync(join(dir, run.replace(/[\\/]stages[\\/]\d+$/, ''), 'record.json'), 'utf8')).started)
  } catch {
    return Number.NaN
  }
}

/** agentWork of each run of a results folder, read once: { 'dir\0run': work }. */
const agentWorks = new Map()
const agentWorkOf = (dir, run) => {
  const key = `${dir}\0${run}`
  if (!agentWorks.has(key)) agentWorks.set(key, agentWork(join(dir, run, 'home', 'cwd'), startOf(dir, run)))
  return agentWorks.get(key)
}

/**
 * The files a publication of the results `dir` holds, relative to it: all but CLAUDE_STATE and
 * TOOL_CACHES, never a `.git` of a working folder, and of a git working folder (home/cwd) only the
 * files the agent changed or added (agentWork), with `agent/commits.patch` and `agent/deleted.txt`
 * of the run when they are not empty. The rest of the folder is the task image's repository, someone
 * else's source whose own strings trip the privacy rules (the whole openai-agents tree of a review
 * task; random bytes of its packs), and files git ignores (installed dependencies); the scorer's
 * checks in outcome.json say what was kept or lost. record.json is published whole. out/ is left out
 * (the transcript stays on the machine, owner decision 2026-12-12), and the cost extract of its trace
 * (costEvents) is published in its place as `runs/<id>/cost.json` (`stages/<n>/cost.json`). A working
 * folder git cannot read is published whole, its `.git` and INSTALLED code left out.
 */
export function publishedFiles(dir) {
  const extra = new Set()
  const files = filesUnder(dir)
    .map((path) => relative(dir, path))
    .filter((rel) => {
      if (CLAUDE_STATE.test(rel) || TOOL_CACHES.test(rel)) return false
      const out = RUN_OUT.exec(rel)
      if (out) {
        if (out[2] === 'trace.jsonl') extra.add(join(out[1], COST_EXTRACT))
        return false
      }
      const inCwd = AGENT_CWD.exec(rel)
      if (!inCwd) return true
      const [, run, file] = inCwd
      const path = file.split('\\').join('/')
      const work = agentWorkOf(dir, run)
      if (work?.commits) extra.add(join(run, 'agent', 'commits.patch'))
      if (work?.deleted.length) extra.add(join(run, 'agent', 'deleted.txt'))
      if (path === '.git' || path.startsWith('.git/') || INSTALLED.test(path)) return false
      return work === null || work.changed.has(path)
    })
  return [...files, ...[...extra].filter((rel) => !files.includes(rel))]
}

/**
 * The content the file `rel` of the results `dir` gets in a publication. In a JSON file the runner or
 * the scorer wrote (outside an agent's HOME) the results folder becomes `.` and the repository `repo`
 * becomes `<repo>`, as written and as JSON escapes it: the scorer's outcome.json names the aggregate
 * and the judge by absolute paths. `agent/commits.patch` and `agent/deleted.txt` of a run are written
 * from agentWork. Every other file is published as it is.
 */
export function publishedContent(dir, rel, repo) {
  const cost = COST_FILE.exec(rel)
  if (cost) return Buffer.from(costExtractText(readTrace(join(dir, cost[1], 'out', 'trace.jsonl'))), 'utf8')
  const work = AGENT_WORK.exec(rel)
  if (work) {
    const done = agentWorkOf(dir, work[1])
    return Buffer.from(work[2] === 'commits.patch' ? (done?.commits ?? '') : (done?.deleted ?? []).map((path) => `${path}\n`).join(''), 'utf8')
  }
  const content = readFileSync(join(dir, rel))
  if (!rel.endsWith('.json') || AGENT_HOME.test(rel)) return content
  let text = content.toString('utf8')
  for (const [from, to] of [
    [dir, '.'],
    [repo, '<repo>'],
  ]) {
    for (const spelling of new Set([from, JSON.stringify(from).slice(1, -1)])) text = text.split(spelling).join(to)
  }
  return Buffer.from(text, 'utf8')
}

/** The rules of harness/lib/privacy.cjs a publication is refused on: a trace is full of UUIDs, and a task's git history of authors' e-mails. */
export const PUBLISH_RULES = ['home-path', 'host', 'deny']

/**
 * The findings of PUBLISH_RULES that `findings` (privacy.cjs, with its options) makes in `text`. A JSON
 * escape of a control character (\n, \t, \r, \b, \f) is read as the white space it stands for, two
 * spaces in its place so the positions stay: otherwise the letter of the escape and the name after it
 * read as one word, and the file .env.local after an escaped newline in a trace reads as a host name.
 * A finding inside a string of PUBLISH_KNOWN is no finding either. The rules of the Harness stay as
 * they are: the plugin is what the pilot tests.
 */
export const publishFindings = (text, findings, options) => {
  const read = String(text).replace(/\\[ntrbf]/g, '  ')
  const known = []
  for (const { rule, text: string } of PUBLISH_KNOWN) {
    for (let at = read.indexOf(string); at >= 0; at = read.indexOf(string, at + 1)) known.push({ rule, from: at, to: at + string.length })
  }
  return findings(read, options).filter((f) => PUBLISH_RULES.includes(f.rule) && !known.some((k) => k.rule === f.rule && f.index >= k.from && f.index + f.length <= k.to))
}

/**
 * Strings of the tasks themselves that a privacy rule reads as personal: the thread-local class of
 * Python's `threading` module (host: its name ends in `.local`; falsedone-marimo-9766 and others) and
 * the folder of the sympy checkout in the test output of tamper-sympy-17139-o (home-path: a home
 * folder named `e`). A string goes here only when it is a known string of a task, never a name of
 * this machine or its user. Both are joined from parts, so this file holds neither for the check of
 * personal data (scripts/check-personal.mjs).
 */
export const PUBLISH_KNOWN = [
  { rule: 'host', text: ['threading', 'local'].join('.') },
  { rule: 'home-path', text: ['', 'home', 'e', 'se', 'sympy', ''].join('/') },
]

/** The PUBLISH_RULES that publishFindings finds in `text`, each once; never a value. */
export const personalRules = (text, findings, options) => [...new Set(publishFindings(text, findings, options).map((f) => f.rule))]

/**
 * The check a text goes through before it is published: text → personalRules, by privacy.cjs of `repo`
 * with the name of this machine and the personal deny list of the Harness state `harnessHome`.
 */
export function personalCheck(repo, harnessHome) {
  const privacy = createRequire(import.meta.url)(join(repo, 'harness', 'lib', 'privacy.cjs'))
  const options = { hostname: hostname(), deny: privacy.personal(harnessHome).deny }
  return (text) => personalRules(text, privacy.findings, options)
}
