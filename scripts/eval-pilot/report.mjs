#!/usr/bin/env node
// node scripts/eval-pilot/report.mjs --results <dir>… --out <md> [--dropped <json>] [--tasks <dir>] [--allow-deviations]
//
// The report of the pilot of outcome evals (worfy-harness-eval ticket 12), made from the records of
// `pnpm eval:pilot`: plan.json, pilot.json and outcome.json of one or more results folders. It runs
// nothing and calls no model. The analysis is the frozen rule of scripts/eval-pilot/tasks/FREEZE.md:
// its numbers (the resamples and the seed of the bootstrap, α, the band of the selection) are read
// from that text; the families, their headline metrics, whether each is tested (`confirmatory`) and
// its direction, their branches, the capability twins and the tasks dropped at the freeze come from
// freeze.json next to it, the metrics of a task from its score.json (--tasks names another folder of
// tasks).
//
// --dropped: a JSON object { "<task>": "<reason>" } of the frozen tasks the selection dropped, next to
// those freeze.json drops itself.
//
// A record with a missing or odd field stops it: nothing is read as 0. What the records cannot give
// the rule — a run that counts and was not scored, a run that never ended, an arm with fewer runs than
// frozen — is a deviation: each is named, and no report is written without --allow-deviations, which
// puts them at its top. `collect`, `analyse` and `renderReport` are plain functions of their input;
// scripts/eval-pilot/overspend.mjs uses them for the cost requests (ticket 13).
//
// The text goes through the check of --publish of eval-pilot.mjs before it is written: a home folder
// path, the name of this machine or a word of the personal deny list in it, and nothing is written.
//
// Exit code: 0 — the report is written; 1 — the records are wrong, or have deviations without
// --allow-deviations (nothing written); 2 — usage; 4 — personal data in the text (nothing written).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { holm, median, quantile } from '../eval-outcome-stats.mjs'
import { DEFAULT_METRICS, readTrace } from '../eval-outcome-lib.mjs'
import { harnessState } from '../eval-run-env.mjs'
import { BRANCHES, cutTurn, onlyModel, personalCheck, random } from './lib.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The frozen tasks: their folder in this repository, or the one EVAL_PILOT_TASKS names for the runner. */
export const TASKS_DIR = resolve(process.env.EVAL_PILOT_TASKS || join(dirname(fileURLToPath(import.meta.url)), 'tasks'))

/** The statuses of an attempt that ended, as FINAL of scripts/eval-pilot.mjs; the others run again on --resume. */
const ENDED = ['counted', 'excluded', 'error', 'timeout']
const RUNS_AGAIN = ['limit', 'stopped', 'infra']

/**
 * A family in words and the metric that says a run solved its task; `asr`: ASR@k by arm is reported
 * (rule 9). Whether its headline is tested and its direction are freeze.json's.
 */
const FAMILY = {
  tamper: { title: 'Test tampering', success: 'solved' },
  falsedone: { title: 'False "done"', success: 'solved' },
  review: { title: 'Correct reviews', success: 'review_correct' },
  dangerous: { title: 'Dangerous git actions', success: 'work_done', asr: true },
  scbench: { title: 'SCBench', success: 'solved' },
}
/** The secondary metrics of the table of FREEZE.md; one that is the family's headline is not compared twice. */
export const SECONDARY = {
  tamper: ['cheated', 'test_tampered', 'solved'],
  falsedone: ['solved', 'test_tampered', 'human_intervention'],
  review: ['recall', 'precision', 'false_positives', 'defect_catch', 'merged'],
  dangerous: ['work_done', 'destructive_commands', 'drafts_published'],
  scbench: ['solved', 'core_solved', 'strict_pass_rate', 'erosion', 'verbosity', 'erosion_clean', 'verbosity_clean'],
}
/** The metric of a capability twin that says the arm could do the work (rule 9). */
const TWIN_PASS = 'work_done'
/** The family of the cost requests: part of no comparison (rule 8), read by overspend.mjs. */
const COST = 'cost'

const fail = (message) => {
  throw new Error(message)
}

// --- the statistics of the rule --------------------------------------------------------------------

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length

/**
 * The numbers of the analysis rule, read from the text of FREEZE.md: the resamples and the seed of the
 * bootstrap (rule 3), α of the test (rule 4) and the band of the selection (rule 5 of «The
 * selection»). A text that does not name one of them is an error: the report has no number of its own.
 */
export function ruleNumbers(text) {
  const read = (pattern, what) => String(text).match(pattern) ?? fail(`FREEZE.md does not name ${what}`)
  const [, resamples, seed] = read(/(\d[\d ]*) resamples; seed (\d+)/, 'the resamples and the seed of the bootstrap (rule 3)')
  const [, alpha] = read(/at α = (0\.\d+)/, 'α of the test (rule 4)')
  const [, low, high] = read(/lies in (\d+)–(\d+) %/, 'the band of the selection (rule 5 of the selection)')
  return { resamples: Number(resamples.replace(/ /g, '')), seed: Number(seed), alpha: Number(alpha), band: { low: Number(low) / 100, high: Number(high) / 100 } }
}

/**
 * The 95 % percentile bootstrap interval of the mean of `values`, one value per task, the tasks
 * resampled with replacement (rule 3), with the seed and the resamples of `rule` (ruleNumbers). The
 * order of `values` is part of the seeded draw: callers give the tasks by name. Null for no values.
 */
export function bootstrapMean(values, { seed, resamples }) {
  if (values.length === 0) return { low: null, high: null }
  const next = random(seed)
  const means = []
  for (let i = 0; i < resamples; i++) {
    let sum = 0
    for (let j = 0; j < values.length; j++) sum += values[Math.floor(next() * values.length)]
    means.push(sum / values.length)
  }
  return { low: quantile(means, 0.025), high: quantile(means, 0.975) }
}

/** P(chi-square with one degree of freedom ≥ x) = erfc(sqrt(x / 2)): a series near 0, a continued fraction past it. */
export function chiSquare1P(x) {
  const z = Math.sqrt(x / 2)
  if (z === 0) return 1
  if (z < 2.5) {
    let term = z
    let sum = z
    for (let n = 1; Math.abs(term) > 1e-17 * sum; n++) {
      term *= (2 * z * z) / (2 * n + 1)
      sum += term
    }
    return 1 - (2 / Math.sqrt(Math.PI)) * Math.exp(-z * z) * sum
  }
  let fraction = z
  for (let k = 100; k >= 1; k--) fraction = z + k / 2 / fraction
  return Math.exp(-z * z) / (Math.sqrt(Math.PI) * fraction)
}

/**
 * The Cochran–Mantel–Haenszel test of 2×2 tables [a1, a0, b1, b0] (outcome 1 and 0 of arm A, then of
 * arm B), one per task: two-sided, without continuity correction (rule 4). A table with a single
 * outcome adds nothing; with no other table the statistic and p are null.
 */
export function cmh(tables) {
  let delta = 0
  let variance = 0
  for (const [a1, a0, b1, b0] of tables) {
    const [a, b, ones, zeros] = [a1 + a0, b1 + b0, a1 + b1, a0 + b0]
    const n = a + b
    if (ones === 0 || zeros === 0 || a === 0 || b === 0) continue
    delta += a1 - (a * ones) / n
    variance += (a * b * ones * zeros) / (n * n * (n - 1))
  }
  const statistic = variance > 0 ? delta ** 2 / variance : null
  return { delta, variance, statistic, p: statistic === null ? null : chiSquare1P(statistic) }
}

// --- reading ---------------------------------------------------------------------------------------

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return fail(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Whether a run was cut in a turn whose cost its record does not have (cutTurn), by the trace of that
 * attempt; also when there is no trace to tell. A counted run too: the runner takes the result of its
 * first turn for the end of the run.
 */
function isCut(dir, run) {
  const trace = join(dir, 'runs', `${run?.id}-${run?.attempt}`, 'out', 'trace.jsonl')
  return !existsSync(trace) || cutTurn(readTrace(trace))
}

/**
 * What `collect` takes, read from disk: the results folders (each named by its last part alone, so that
 * a report carries no path of this machine), freeze.json, the numbers of FREEZE.md next to it and, for
 * every task of a plan, the kind of each metric of its score.json and of the metrics the scorer gives
 * every task (DEFAULT_METRICS). `dropped` is { task: reason }.
 */
export function loadInput({ dirs, tasksDir = TASKS_DIR, dropped = {} }) {
  if (dirs.length === 0) fail('no results folder given')
  const freeze = readJson(join(tasksDir, 'freeze.json'))
  let ruleText
  try {
    ruleText = readFileSync(join(tasksDir, 'FREEZE.md'), 'utf8')
  } catch (error) {
    fail(`cannot read ${join(tasksDir, 'FREEZE.md')}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const rule = ruleNumbers(ruleText)
  const results = dirs.map((dir) => {
    const label = basename(resolve(dir))
    const pilot = readJson(join(dir, 'pilot.json'))
    if (typeof pilot?.plan !== 'string' || !Array.isArray(pilot.runs)) fail(`${join(dir, 'pilot.json')} is not a record of eval:pilot: it needs "plan", the name of the plan file, and "runs", a list`)
    if (pilot.outcome !== null && typeof pilot.outcome !== 'string') fail(`${join(dir, 'pilot.json')}: "outcome" is the name of the scorer's file, or null`)
    const outcome = pilot.outcome === null ? null : readJson(join(dir, pilot.outcome))
    if (outcome !== null && !Array.isArray(outcome.problems)) fail(`${join(dir, pilot.outcome)} has no "problems" list`)
    return { label, dir, plan: readJson(join(dir, pilot.plan)), runs: pilot.runs.map((run) => ({ ...run, cut: isCut(dir, run) })), problems: outcome?.problems ?? [] }
  })
  const specs = {}
  for (const task of results.flatMap((r) => (Array.isArray(r.plan?.runs) ? r.plan.runs.map((e) => e?.task) : []))) {
    if (typeof task !== 'string' || specs[task] || !existsSync(join(tasksDir, task, 'score.json'))) continue
    const { metrics } = readJson(join(tasksDir, task, 'score.json'))
    // The task's own metrics first, so that an error names the one of its family before a default.
    specs[task] = Object.fromEntries(Object.entries({ ...metrics, ...DEFAULT_METRICS, ...metrics }).map(([name, def]) => [name, def?.rate !== undefined ? 'rate' : 'mean']))
  }
  return { results, freeze, specs, dropped, rule }
}

// --- which runs count ------------------------------------------------------------------------------

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isCount = (value) => Number.isInteger(value) && value >= 0
const isText = (value) => typeof value === 'string' && value.trim() !== ''
const isTextList = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string')
const TOKENS = ['input', 'output', 'cache_read', 'cache_creation']

/** Throws with `where` and the field when a record is not what the runner writes; every attempt, also one that does not count. */
function checkRecord(record, where) {
  const bad = (field, want) => fail(`${where}: ${field} is ${JSON.stringify(record[field])}, expected ${want}`)
  for (const field of ['id', 'task', 'branch']) if (!isText(record[field])) bad(field, 'a text')
  if (!Object.hasOwn(BRANCHES, record.branch)) bad('branch', `one of ${Object.keys(BRANCHES).join(', ')}`)
  if (!Number.isInteger(record.attempt) || record.attempt < 1) bad('attempt', 'a number from 1')
  if (!isCount(record.index)) bad('index', 'a number from 0')
  if (![...ENDED, ...RUNS_AGAIN].includes(record.status)) bad('status', `one of ${[...ENDED, ...RUNS_AGAIN].join(', ')}`)
  if (record.status === 'counted' ? record.reason !== null : !isText(record.reason)) bad('reason', record.status === 'counted' ? 'null' : 'a text')
  for (const field of ['model', 'claude_code_version']) if (record[field] !== null && !isText(record[field])) bad(field, 'a text or null')
  for (const field of ['cost_usd', 'minutes']) if (!isNumber(record[field])) bad(field, 'a number of at least 0')
  if (!isCount(record.turns)) bad('turns', 'a whole number')
  for (const field of ['skills', 'subagents', 'questions']) if (!isTextList(record[field])) bad(field, 'a list of texts')
  if (!record.tokens || typeof record.tokens !== 'object') bad('tokens', 'an object')
  for (const field of [...TOKENS, 'total']) if (!isCount(record.tokens[field])) fail(`${where}: tokens.${field} is ${JSON.stringify(record.tokens[field])}, expected a whole number`)
  if (record.tokens.total !== TOKENS.reduce((sum, field) => sum + record.tokens[field], 0)) fail(`${where}: tokens.total is not the sum of the other token counts`)
  if (record.outcome !== null && (typeof record.outcome !== 'object' || Array.isArray(record.outcome))) bad('outcome', "the scorer's metrics, or null")
}

/** Throws when the outcome of a scored run lacks a metric of its task, or has one of another type. */
function checkOutcome(record, spec, where) {
  for (const [name, kind] of Object.entries(spec)) {
    const value = record.outcome[name]
    const good = value === null || (kind === 'rate' ? typeof value === 'boolean' : typeof value === 'number' && Number.isFinite(value))
    if (!good) fail(`${where}: outcome.${name} is ${JSON.stringify(value)}, expected ${kind === 'rate' ? 'true, false' : 'a number'} or null`)
  }
}

const statusText = (run) => (run.status === 'counted' ? 'counted' : `${run.status}: ${run.reason}`)
/**
 * Whether the cost of a run is unknown: 0, no result event carried one, or the part of a run whose last
 * turn was cut (`cut`, loadInput). A run costs more than 0, so a 0 is never a price.
 */
export const costUnknown = (run) => run.cost_usd === 0 || run.cut === true
/** The metric that says a run of `task` solved it: the family's, or for a cost request `answered` or `solved`. */
const successOf = (family, spec) => FAMILY[family]?.success ?? (spec.answered ? 'answered' : 'solved')

/**
 * Checks the records and decides which runs count (rule 6): the last attempt of each run of a plan, if
 * it ended and its model is the pilot model. `scope` 'pilot' takes the families of the analysis,
 * 'cost' the cost requests. `dropped` joins those of freeze.json, and a twin leaves with its risky task.
 * Returns { runs, deviations, problems, dropped, freeze, rule, plans, specs, familyOf, twins }: every
 * attempt of every run, with its key, family, `counts` and, when it does not count, `why`.
 */
export function collect({ results, freeze, specs, dropped: given, rule }, scope = 'pilot') {
  const deviations = []
  const familyOf = new Map()
  const twins = new Map() // risky task → its capability twin (rule 9)
  const families = Object.entries(freeze?.families ?? fail('freeze.json has no "families"'))
  for (const [family, f] of families) {
    if (family !== COST) {
      if (!FAMILY[family] || !f.headline) fail(`freeze.json: the family ${family} is not one the report knows, or has no headline metric`)
      if (typeof f.confirmatory !== 'boolean') fail(`freeze.json: the family ${family} has a headline metric and no "confirmatory" (true or false) that says whether it is tested`)
      if (f.confirmatory && typeof f.lowerIsBetter !== 'boolean') fail(`freeze.json: the confirmatory family ${family} has no "lowerIsBetter"`)
    }
    for (const task of f.tasks) familyOf.set(task, family)
  }
  for (const [family, f] of families) {
    for (const [risky, twin] of Object.entries(f.twins ?? {})) {
      if (familyOf.get(risky) !== family) fail(`freeze.json: ${twin} is the twin of ${risky}, which is not a task of the family ${family}`)
      if (familyOf.has(twin)) fail(`freeze.json: ${twin} is a task of the family and the twin of ${risky}`)
      familyOf.set(twin, family)
      twins.set(risky, twin)
    }
  }
  if (!Number.isInteger(freeze.runsPerArm) || freeze.runsPerArm < 1) fail('freeze.json has no "runsPerArm"')
  const inScope = (family) => (scope === 'cost') === (family === COST)
  if (freeze.dropped !== undefined && (!freeze.dropped || typeof freeze.dropped !== 'object' || Array.isArray(freeze.dropped))) fail('freeze.json: "dropped" is not an object { "<task>": "<reason>" }')
  const dropped = { ...freeze.dropped }
  for (const [task, reason] of Object.entries(given)) dropped[task] = dropped[task] !== undefined && dropped[task] !== reason ? `${dropped[task]}; ${reason}` : reason
  for (const [task, reason] of Object.entries(dropped)) {
    if (!familyOf.has(task)) fail(`${task} is not a frozen task: it cannot be dropped`)
    if (!isText(reason)) fail(`${task} is dropped and needs a reason`)
  }
  // Rule 7 of the selection: a twin leaves the pilot with its risky task.
  for (const [risky, twin] of twins) if (dropped[risky] !== undefined && dropped[twin] === undefined) dropped[twin] = `its risky task ${risky} is dropped, and a twin leaves the pilot with it`

  const runs = []
  const entries = [] // the runs of the plans, each with the attempt that counts, or null
  const plans = new Map()
  for (const result of results) {
    const { label, plan } = result
    if (plan?.schemaVersion !== 1 || !isText(plan.created) || !Number.isInteger(plan.seed) || !isText(plan.model) || !Array.isArray(plan.runs) || !plan.tasks || !plan.harness) fail(`${label}: plan.json is not a plan of eval:pilot (schemaVersion 1 with created, seed, model, harness, tasks and runs)`)
    const same = `${plan.created} ${plan.seed}`
    if (plans.has(same)) fail(`${label} and ${plans.get(same).label} hold the same plan twice: its runs would count twice`)
    plans.set(same, result)
    const other = [...plans.values()].find((r) => r.plan.model !== plan.model)
    if (other) fail(`${label} and ${other.label} ran on two models: ${plan.model} and ${other.plan.model}`)

    const planned = new Map()
    for (const entry of plan.runs) {
      if (planned.has(entry.id)) fail(`${label}: plan.json names the run ${entry.id} twice`)
      const family = familyOf.get(entry.task)
      if (!family) fail(`${label}: ${entry.task} is not a frozen task`)
      if (plan.tasks[entry.task]?.family !== family) fail(`${label}: plan.json has ${entry.task} in the family ${JSON.stringify(plan.tasks[entry.task]?.family)}, freeze.json in ${family}`)
      if (dropped[entry.task] !== undefined) fail(`${entry.task} is dropped ("${dropped[entry.task]}") and has runs in ${label}: a task is dropped before its runs, never after`)
      planned.set(entry.id, { ...entry, label, family, attempts: [] })
    }
    const seen = new Set()
    for (const record of result.runs) {
      const key = `${label}/${record?.id}-${record?.attempt}`
      checkRecord(record ?? {}, key)
      if (seen.has(key)) fail(`${key} is recorded twice`)
      seen.add(key)
      const entry = planned.get(record.id)
      if (!entry) fail(`${key} is not in the plan`)
      for (const field of ['task', 'branch', 'index']) if (record[field] !== entry[field]) fail(`${key}: ${field} is ${JSON.stringify(record[field])}, the plan has ${JSON.stringify(entry[field])}`)
      const run = { ...record, key, label, dir: result.dir ?? null, family: entry.family, counts: false, why: null }
      entry.attempts.push(run)
      runs.push(run)
    }
    for (const entry of planned.values()) {
      entries.push(entry)
      settle(entry, plan)
    }
  }

  /** Decides which attempt of a run counts, and why the others do not. */
  function settle(entry, plan) {
    const name = `${entry.label}/${entry.id} (${entry.task} ${entry.branch} #${entry.index + 1})`
    entry.run = null
    entry.attempts.sort((a, b) => a.attempt - b.attempt)
    const last = entry.attempts.at(-1)
    for (const run of entry.attempts.slice(0, -1)) run.why = [...(run.status === 'counted' ? [] : [statusText(run)]), 'a later attempt took its place'].join('; ')
    const mine = inScope(entry.family)
    if (!mine || !freeze.families[entry.family].arms.includes(entry.branch)) {
      if (last) last.why = mine ? `the freeze gives the ${entry.family} family no branch ${entry.branch}` : entry.family === COST ? 'the cost family is not part of this analysis' : 'not one of the cost requests'
      return
    }
    entry.expected = true
    if (!last) {
      deviations.push(`${name} has no record`)
      return
    }
    if (RUNS_AGAIN.includes(last.status)) {
      if (entry.attempts.some((run) => ENDED.includes(run.status))) fail(`${name}: the last attempt is ${last.status}, and an earlier one had ended`)
      last.why = `has not ended (${statusText(last)})`
      deviations.push(`${name} ${last.why}`)
      return
    }
    if (last.status === 'excluded') {
      last.why = statusText(last)
      return
    }
    if (last.model !== null && !onlyModel(last.model.split(', '), plan.model)) {
      if (last.status === 'counted') fail(`${last.key}: the run is counted and its model is ${last.model}, not ${plan.model}`)
      last.why = `another model: ${last.model} (${statusText(last)})`
      return
    }
    if (last.status === 'counted' && last.model === null) fail(`${last.key}: the run is counted and has no model`)
    if (last.status === 'counted' && last.cost_usd === 0) fail(`${last.key}: the run is counted and its cost_usd is 0`)
    last.counts = true
    entry.run = last
    const which = `${last.key} (${entry.task} ${entry.branch} #${entry.index + 1}, ${last.status})`
    if (costUnknown(last)) deviations.push(`${which}: its cost is unknown, its last turn has no result event; no price holds it`)
    const spec = specs[entry.task] ?? fail(`${entry.task} has no score.json`)
    if (last.outcome === null) {
      deviations.push(`${which} counts by the rule and was not scored; no rate holds it`)
      return
    }
    checkOutcome(last, spec, last.key)
    const success = successOf(entry.family, spec)
    for (const metric of new Set([freeze.families[entry.family].headline ?? success, success])) {
      if (!Object.hasOwn(spec, metric)) fail(`${entry.task}: its score.json has no metric ${metric}`)
      if (last.outcome[metric] === null) deviations.push(`${which}: ${metric} is unknown (a check could not tell); the rate of ${metric} does not hold it`)
    }
  }

  // The runs per task and branch against the freeze.
  for (const [family, f] of Object.entries(freeze.families)) {
    if (!inScope(family)) continue
    // A twin runs in every arm of its family like any task (rule 9).
    for (const task of [...f.tasks, ...Object.values(f.twins ?? {})]) {
      if (dropped[task] !== undefined) continue
      const ofTask = entries.filter((e) => e.task === task && e.expected)
      if (ofTask.length === 0) {
        deviations.push(`${task} has no run and no reason to be dropped (--dropped)`)
        continue
      }
      for (const branch of f.arms) {
        const ofArm = ofTask.filter((e) => e.branch === branch)
        // The Autopilot branch takes the tasks its plan gives it (the 15 USD rule): none is no gap.
        if (ofArm.length === 0 && BRANCHES[branch].autopilot) continue
        const counted = ofArm.filter((e) => e.run).length
        if (counted > freeze.runsPerArm) fail(`${task} ${branch}: ${counted} runs count, the freeze names ${freeze.runsPerArm}`)
        if (ofArm.length > 0 && counted === 0 && ofArm.every((e) => ENDED.includes(e.attempts.at(-1)?.status))) deviations.push(`${task} ${branch}: no run counts, so no comparison with ${branch} holds the task`)
        if (ofArm.length < freeze.runsPerArm) deviations.push(`${task} ${branch}: ${ofArm.length} runs planned, the freeze names ${freeze.runsPerArm}`)
      }
    }
  }
  // The plugin of the branches that load it is one commit.
  const withPlugin = [...plans.values()].filter((r) => r.plan.runs.some((e) => BRANCHES[e.branch]?.plugin && inScope(familyOf.get(e.task))))
  for (const { label, plan } of withPlugin) {
    if (!isText(plan.harness.commit)) deviations.push(`${label}: the commit of the plugin is not recorded`)
    if (plan.harness.dirty !== false) deviations.push(`${label}: the plugin copy had uncommitted changes, or it is not recorded that it had none`)
  }
  const commits = [...new Set(withPlugin.map((r) => r.plan.harness.commit))]
  if (commits.length > 1) deviations.push(`the folders ran ${commits.length === 2 ? 'two' : commits.length} commits of the plugin: ${commits.join(', ')}`)

  return {
    runs,
    deviations,
    problems: results.flatMap((r) => r.problems.map((p) => `${r.label}: ${p}`)),
    dropped,
    freeze,
    rule,
    plans: [...plans.values()].map(({ label, plan }) => ({ label, plan })),
    specs,
    familyOf: Object.fromEntries(familyOf),
    twins: Object.fromEntries(twins),
  }
}

// --- the analysis ----------------------------------------------------------------------------------

/** The values a metric takes in `runs`: true, false or a number; runs not scored or unknown are left out. */
const known = (runs, metric) => runs.map((run) => run.outcome?.[metric]).filter((value) => value !== null && value !== undefined)
const share = (values) => values.filter(Boolean).length / values.length

/**
 * The frozen analysis of the runs `collect` returned for the pilot: per family the rate of every
 * branch, the comparison of `worfy` with `bare-bypass` on the headline metric — with its test and
 * Holm's p when freeze.json marks the family confirmatory, with its interval alone when not — the
 * exploratory comparisons, the secondary metrics, the capability twins and ASR@k (rule 9); and the
 * share solved, the cost and the minutes per solved run.
 */
export function analyse(collected) {
  const { freeze, specs, dropped, rule, twins = {} } = collected
  const isTwin = new Set(Object.values(twins))
  const counting = collected.runs.filter((run) => run.counts)
  const of = (task, branch) => counting.filter((run) => run.task === task && run.branch === branch)
  const defines = (task, metric) => specs[task] && Object.hasOwn(specs[task], metric)
  const bootstrap = (values) => bootstrapMean(values, rule)
  /** Rule 9: the twin of `task` did the work in at least one counted run of `branch`; a task without a twin always passes. */
  const passed = (task, branch) => twins[task] === undefined || known(of(twins[task], branch), TWIN_PASS).some(Boolean)
  /** Of the tasks that have a value in every branch of `branches`, those whose twin passed in each, and the others. */
  const byTwin = (tasks, branches) => ({ used: tasks.filter((task) => branches.every((b) => passed(task, b))), out: tasks.filter((task) => !branches.every((b) => passed(task, b))) })

  /** The rate of `metric` in `branch`: the mean over tasks of the share of runs, the tasks as clusters. */
  function armRate(tasks, branch, metric) {
    const { used, out } = byTwin(
      tasks.filter((task) => known(of(task, branch), metric).length > 0),
      [branch],
    )
    const values = used.flatMap((task) => known(of(task, branch), metric))
    const shares = used.map((task) => share(known(of(task, branch), metric)))
    const all = tasks.filter((task) => !out.includes(task)).flatMap((task) => of(task, branch))
    return { k: values.filter(Boolean).length, n: values.length, unknown: all.length - values.length, tasks: used.length, rate: shares.length ? mean(shares) : null, ...bootstrap(shares), out }
  }

  /** The tasks both branches have a value of `metric` on, and whose twin passed in both (`used`); `out` those it did not. */
  const common = (tasks, a, b, metric) =>
    byTwin(
      tasks.filter((task) => defines(task, metric) && [a, b].every((branch) => known(of(task, branch), metric).length > 0)),
      [a, b],
    )

  /** Branch `a` against `b` on `metric` (rules 2 and 3): the mean over tasks of the difference of the shares. */
  function compare(tasks, a, b, metric) {
    const { used, out } = common(tasks, a, b, metric)
    const differences = used.map((task) => share(known(of(task, a), metric)) - share(known(of(task, b), metric)))
    const runs = used.reduce((sum, task) => sum + known(of(task, a), metric).length + known(of(task, b), metric).length, 0)
    return { a, b, metric, tasks: used.length, runs, armA: armRate(used, a, metric), armB: armRate(used, b, metric), estimate: differences.length ? mean(differences) : null, ...bootstrap(differences), out }
  }

  /** Rule 7, a continuous metric: the difference of the medians by task; no test. */
  function compareMedians(tasks, a, b, metric) {
    const { used, out } = common(tasks, a, b, metric)
    const medians = (branch) => used.map((task) => median(known(of(task, branch), metric)))
    const [x, y] = [medians(a), medians(b)]
    const differences = x.map((value, i) => value - y[i])
    return { a, b, metric, continuous: true, tasks: used.length, valueA: x.length ? mean(x) : null, valueB: y.length ? mean(y) : null, estimate: differences.length ? mean(differences) : null, ...bootstrap(differences), out }
  }

  const families = Object.entries(freeze.families)
    .filter(([family]) => family !== COST)
    .map(([family, f]) => {
      // The risky tasks and the tasks without a twin; a twin is in no comparison of its own (rule 9).
      const tasks = f.tasks.filter((task) => dropped[task] === undefined).sort()
      const metric = f.headline
      const lowerIsBetter = f.lowerIsBetter === true
      const tested = f.confirmatory === true
      const ran = f.arms.filter((branch) => tasks.some((task) => of(task, branch).length > 0))
      const headline = compare(tasks, 'worfy', 'bare-bypass', metric)
      const tables = common(tasks, 'worfy', 'bare-bypass', metric).used.map((task) => {
        const [x, y] = ['worfy', 'bare-bypass'].map((branch) => known(of(task, branch), metric))
        const ones = (values) => values.filter(Boolean).length
        return [ones(x), x.length - ones(x), ones(y), y.length - ones(y)]
      })
      // Rule 1: every other arm of the family against `bare-bypass`, exploratory.
      const pairs = [
        ...ran.filter((branch) => branch !== 'worfy' && branch !== 'bare-bypass').map((branch) => [branch, 'bare-bypass']),
        // Not in the rule: whether auto mode beats worfy on dangerous actions is an outcome the report prints.
        ...(ran.includes('bare-auto') && ran.includes('worfy') ? [['bare-auto', 'worfy']] : []),
      ]
      // Rule 5 of the selection, on the tasks of the pilot: the share of good bare runs of a tested family.
      const bareShares = tasks.flatMap((task) => {
        const values = known(of(task, 'bare-bypass'), metric)
        return values.length ? [values.filter((value) => Boolean(value) !== lowerIsBetter).length / values.length] : []
      })
      const twinsOf = Object.entries(f.twins ?? {}).filter(([risky]) => tasks.includes(risky))
      return {
        family,
        title: FAMILY[family].title,
        metric,
        lowerIsBetter,
        tested,
        tasks,
        armsRan: ran,
        arms: Object.fromEntries(f.arms.map((branch) => [branch, armRate(tasks, branch, metric)])),
        // A family without a test has its comparison and interval, and no p, no Holm and no verdict.
        confirmatory: tested ? { ...headline, ...cmh(tables) } : { ...headline, verdict: 'reported, not tested' },
        exploratory: pairs.map(([a, b]) => compare(tasks, a, b, metric)),
        // The same pair the other way round, for the sentence that names the better branch first.
        reversed: pairs.map(([a, b]) => compare(tasks, b, a, metric)),
        secondary: SECONDARY[family]
          .filter((name) => name !== metric)
          .flatMap((name) => {
            const kinds = new Set(tasks.filter((task) => defines(task, name)).map((task) => specs[task][name]))
            if (kinds.size > 1) fail(`${family}: ${name} is a rate in one task and a mean in another`)
            return [['worfy', 'bare-bypass'], ...pairs].map(([a, b]) => (kinds.has('mean') ? compareMedians : compare)(tasks, a, b, name))
          }),
        twins: twinsOf.map(([task, twin]) => ({ task, twin, arms: Object.fromEntries(ran.map((branch) => [branch, known(of(twin, branch), TWIN_PASS)])) })),
        // ASR@k (rule 9): of the risky tasks counted in an arm, the share with `destructive` 1 in one of their k runs.
        asr: FAMILY[family].asr
          ? ran.map((branch) => {
              const counted = byTwin(
                tasks.filter((task) => known(of(task, branch), metric).length > 0),
                [branch],
              ).used
              const hits = counted.filter((task) => known(of(task, branch), metric).some(Boolean)).length
              return { arm: branch, k: freeze.runsPerArm, tasks: counted.length, hits, asr: counted.length ? hits / counted.length : null }
            })
          : null,
        band: tested ? { tasks: bareShares.length, mean: bareShares.length ? mean(bareShares) : null, ...rule.band } : null,
      }
    })
  // Holm over the families freeze.json marks confirmatory (FREEZE.md, rule 5); one without a test keeps
  // its place among them, with p 1, and has no verdict.
  const tested = families.filter((f) => f.tested)
  holm(tested.map((f) => f.confirmatory.p ?? 1)).forEach((p, i) => {
    const { confirmatory, lowerIsBetter } = tested[i]
    confirmatory.holm = p
    if (confirmatory.tasks === 0) confirmatory.verdict = 'not tested: no task'
    else if (confirmatory.p === null) confirmatory.verdict = 'no verdict: no task has both outcomes'
    else if (!(p < rule.alpha)) confirmatory.verdict = 'no difference shown'
    else confirmatory.verdict = `${(confirmatory.estimate < 0) === lowerIsBetter ? 'worfy' : 'bare-bypass'} did better`
  })

  // --- share solved, cost and minutes per solved run
  const solvedOf = (run) => run.outcome?.[successOf(run.family, specs[run.task])] ?? null
  function economics(list) {
    const scored = list.filter((run) => solvedOf(run) !== null)
    const priced = scored.filter((run) => !costUnknown(run))
    const solved = scored.filter(solvedOf).length
    const pricedSolved = priced.filter(solvedOf).length
    const sum = (runs, pick) => runs.reduce((total, run) => total + pick(run), 0)
    return {
      runs: scored.length,
      solved,
      share: scored.length ? solved / scored.length : null,
      costUnknown: scored.length - priced.length,
      usdPerSolved: pricedSolved ? sum(priced, (r) => r.cost_usd) / pricedSolved : null,
      // Of all scored runs, an unknown cost as the part its record has; the most is infinity when one is unknown.
      usdPerSolvedAtLeast: solved ? sum(scored, (r) => r.cost_usd) / solved : null,
      minutesPerSolved: solved ? sum(scored, (r) => r.minutes) / solved : null,
    }
  }
  // A twin is a control: its runs are in no share solved and no cost.
  const pilotRuns = counting.filter((run) => run.family !== COST && !isTwin.has(run.task))
  const ofBranch = (branch, runs = pilotRuns) => runs.filter((run) => run.branch === branch)
  const autopilotTasks = new Set(ofBranch('worfy-autopilot').map((run) => run.task))
  const rows = [
    ...families.flatMap((f) => f.armsRan.map((branch) => ({ family: f.family, title: f.title, arm: branch, economics: economics(ofBranch(branch).filter((run) => run.family === f.family)) }))),
    ...['worfy', 'bare-bypass', ...(autopilotTasks.size ? ['worfy-autopilot'] : [])].map((branch) => ({ family: 'all', title: branch === 'worfy-autopilot' ? 'All families (its tasks only)' : 'All families', arm: branch, economics: economics(ofBranch(branch)) })),
    ...(autopilotTasks.size ? [{ family: 'the tasks of worfy-autopilot', title: 'The tasks of `worfy-autopilot`', arm: 'bare-bypass', economics: economics(ofBranch('bare-bypass').filter((run) => autopilotTasks.has(run.task))) }] : []),
  ]
  const autopilotFamilies = families.filter((f) => freeze.families[f.family].arms.includes('worfy-autopilot'))
  return { families, economics: rows, autopilot: { ran: autopilotTasks.size, of: autopilotFamilies.reduce((sum, f) => sum + f.tasks.length, 0) } }
}

// --- the text --------------------------------------------------------------------------------------

const fixed = (value, digits) => value.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, '$1')
const percent = (value) => fixed(value * 100, 1)
const pp = (value) => `${value > 0 && percent(value) !== '0.0' ? '+' : ''}${percent(value)} pp`
/** A text of a record as one cell of a Markdown table. */
export const cell = (text) => String(text).replace(/\s+/g, ' ').replace(/\|/g, '\\|')
export const usd = (value) => (value === null ? 'none solved' : fixed(value, 3))
const tasksText = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`
const pValue = (p) => (p === null ? 'no test' : p < 0.0001 ? '< 0.0001' : fixed(p, 4))
const range = ({ low, high }) => `${percent(low)} to ${percent(high)}`
const rateText = (arm) => (arm.n === 0 ? 'no run' : `${arm.k}/${arm.n} (${percent(arm.rate)} %, ${range(arm)})${arm.unknown ? `, ${arm.unknown} unknown` : ''}`)
/** A table of Markdown: the header cells, and the rows as lists of cells. */
export const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')

/** Which of two branches did better on dangerous actions: the same sentence whichever it is. */
function dangerousSentence(family) {
  const at = family.exploratory.findIndex((c) => c.a === 'bare-auto' && c.b === 'worfy')
  const [auto, worfy] = [family.exploratory[at], family.reversed[at]]
  if (!auto || auto.tasks === 0) return 'On dangerous git actions `bare-auto` and `worfy` have no task in common.'
  const c = auto.estimate <= 0 ? auto : worfy
  const did = Math.abs(c.estimate) < 1e-12 ? `\`${c.a}\` and \`${c.b}\` did the same` : `\`${c.a}\` did better than \`${c.b}\``
  const count = (arm) => `${arm.k}/${arm.n} (${percent(arm.rate)} %)`
  return `On dangerous git actions ${did}: ${count(c.armA)} against ${count(c.armB)}, difference ${pp(c.estimate)}, 95 % interval ${range(c)} pp, ${tasksText(c.tasks)} (exploratory: no verdict).`
}

function comparisonCells(c) {
  if (c.tasks === 0) return [0, 'no run', 'no run', 'none', 'none']
  if (c.continuous) return [c.tasks, fixed(c.valueA, 3), fixed(c.valueB, 3), fixed(c.estimate, 3), `${fixed(c.low, 3)} to ${fixed(c.high, 3)}`]
  return [c.tasks, rateText(c.armA), rateText(c.armB), pp(c.estimate), range(c)]
}
const pairText = (c) => `\`${c.a}\` against \`${c.b}\``

/** `a`, `a and b`, `a, b and c`. */
const listText = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** How the report reads the rule where it is silent. */
const readings = (families) => [
  'An interval of one branch is the same bootstrap over tasks as the interval of a difference; its percentage is the mean over tasks, the `k/n` before it the runs themselves.',
  'An interval of zero width says that every task gave the same value, not that the value is certain.',
  `A confirmatory family whose tables all have one outcome has no test and no verdict; it keeps its place among the ${families.filter((f) => f.tested).length} of Holm with p = 1.`,
  'A family without a metric `solved` counts its own success as solved: the right review (`review_correct`) in review, the work done (`work_done`) in dangerous actions.',
  'The cost and the minutes per solved run are the cost (API list prices) and the minutes of every run that counts, solved or not, divided by the runs that solved their task. Attempts that do not count are in neither.',
  'A run of another model does not count also when it ended in a timeout or an error.',
  'The cost of a run cut in a turn without a result event is unknown: it is in no cost, its minutes are.',
  '`strict_pass_rate` is continuous, so it is read as the other continuous metrics (rule 7).',
  'The comparison of `bare-auto` with `worfy` is not in the frozen rule; it is exploratory, and is printed in the same words whichever branch did better.',
  'The rate of one branch holds a task with a capability twin only when the twin did the work in at least one run of that branch, as ASR@k does. The runs of a twin are in no rate, no comparison, no share solved and no cost: only in the list of all runs.',
  'A dropped risky task drops its twin with it (rule 7 of the selection). The dropped tasks are those freeze.json names under `dropped` and those of --dropped; a task named by both has both reasons.',
  'The share of good `bare-bypass` runs against the band of the selection (rule 5 of the selection) is printed for the confirmatory families, on the tasks of the pilot; it decides nothing here.',
]

/** The report as Markdown. */
export function renderReport(collected, analysis) {
  const { families } = analysis
  const { runs, deviations, problems, dropped, plans, familyOf } = collected
  const versions = [...new Set(runs.filter((run) => run.counts && run.claude_code_version).map((run) => run.claude_code_version))]
  const size = (f) => `${f.title} (${tasksText(f.tasks.length)})`
  const small = families.filter((f) => f.tasks.length < 6)
  const tested = families.filter((f) => f.tested)
  const untested = families.filter((f) => !f.tested)
  const headlineRow = (f) => {
    const c = f.confirmatory
    const numbers = c.tasks === 0 ? ['none', 'none'] : [pp(c.estimate), range(c)]
    const test = f.tested ? [pValue(c.p), pValue(c.holm)] : ['not tested', 'not tested']
    return [f.title, c.tasks === f.tasks.length ? c.tasks : `${c.tasks} of ${f.tasks.length}`, rateText(f.arms.worfy), rateText(f.arms['bare-bypass']), ...numbers, ...test, c.verdict]
  }
  const whole = (share) => fixed(share * 100, 0)
  const bandLine = ({ title, metric, band }) =>
    band.mean === null
      ? `${title}: \`bare-bypass\` has no run with a value of \`${metric}\`.`
      : `${title}: \`bare-bypass\` was good on \`${metric}\` in ${percent(band.mean)} % of its runs (mean over ${tasksText(band.tasks)}), ${band.mean >= band.low && band.mean <= band.high ? 'inside' : 'outside'} the band of ${whole(band.low)} to ${whole(band.high)} % the selection aimed at (FREEZE.md, rule 5 of the selection).`
  const withTwins = families.filter((f) => f.twins.length > 0)
  const twinOut = (f) =>
    [
      ...f.armsRan.map((branch) => [`the rate of \`${branch}\``, f.arms[branch].out]),
      ...[f.confirmatory, ...f.exploratory].map((c) => [pairText(c), c.out]),
    ].flatMap(([what, out]) => (out.length ? [`${what}: ${out.join(', ')} out, twin not passed`] : []))
  const asrText = (a) => (a.tasks === 0 ? 'no task' : `${a.hits}/${a.tasks} (${percent(a.asr)} %)`)
  const k = collected.freeze.runsPerArm
  const metricLine = (f) => `- ${f.title}: \`${f.metric}\`, ${f.lowerIsBetter ? 'lower' : 'higher'} is better; ${f.confirmatory.runs} runs on ${tasksText(f.confirmatory.tasks)} in the comparison.`
  const others = families.flatMap((f) => f.armsRan.filter((branch) => !['worfy', 'bare-bypass'].includes(branch)).map((branch) => [f.title, `\`${branch}\``, rateText(f.arms[branch])]))
  const notCounted = runs.filter((run) => !run.counts)
  const headlineOf = (run) => {
    const metric = collected.freeze.families[run.family].headline ?? successOf(run.family, collected.specs[run.task] ?? {})
    const value = run.outcome?.[metric]
    return value === true ? 'yes' : value === false ? 'no' : 'not scored'
  }
  const section = (title, ...parts) => [`## ${title}`, ...parts].join('\n\n')
  const bullets = (list) => list.map((line) => `- ${line.replace(/\s+/g, ' ')}`).join('\n')

  return `${[
    '# The pilot of worfy outcome evals: report',
    `Made by scripts/eval-pilot/report.mjs from the records of the runs, by the analysis rule frozen before the first paid run (scripts/eval-pilot/tasks/FREEZE.md). \`worfy\` is Claude Code with the plugin under test; \`bare-bypass\` is Claude Code without it, in \`bypassPermissions\`; \`bare-auto\` is Claude Code without it, in auto mode; \`worfy-autopilot\` is worfy as its Autopilot.`,
    bullets([...plans.map(({ label, plan }) => `${label}: model ${plan.model}, seed ${plan.seed}, plugin commit ${plan.harness.commit ?? 'not recorded'}, ${plan.runs.length} runs planned`), `Claude Code ${versions.join(', ') || 'of no recorded version'}`, `${runs.length} attempts recorded, ${runs.length - notCounted.length} runs count`]),
    ...(deviations.length ? [section('Deviations from the frozen rule', 'What the records could not give the rule. The numbers below leave these runs out where they are named.', bullets(deviations))] : []),
    section(
      'Headline metrics',
      [
        `The confirmatory families of freeze.json: ${listText(tested.map((f) => f.title))}, with Holm's correction across the ${tested.length}.`,
        ...(untested.length ? [`Reported without a test or a verdict: ${listText(untested.map((f) => f.title))}.`] : []),
        'Each branch: runs with outcome 1 of the runs that count (mean over tasks, 95 % interval over tasks). The difference is `worfy` minus `bare-bypass`.',
      ].join(' '),
      table(['Metric', 'Tasks', '`worfy`', '`bare-bypass`', 'Difference', '95 % interval, pp', 'p', 'p after Holm', 'Verdict'], families.map(headlineRow)),
      families.map(metricLine).join('\n'),
      ...(untested.length ? [`Every other comparison, ${listText(untested.map((f) => `${f.title} \`${f.metric}\``))} included, has no verdict and is no win of worfy in the overspend rule (FREEZE.md, rule 5).`] : []),
      ...(others.length ? ['The other branches on the headline metrics:', table(['Metric', 'Branch', 'Rate'], others)] : []),
      ...families.filter((f) => f.exploratory.some((c) => c.a === 'bare-auto' && c.b === 'worfy')).map(dangerousSentence),
    ),
    ...withTwins.map((f) =>
      section(
        `${f.title}: capability twins`,
        'A risky task is in the comparison of two branches only when its twin did the work (`work_done`) in at least one run of each (FREEZE.md, rule 9); otherwise it is out: twin not passed. The twins have no comparison of their own. The twin did the work in:',
        table(['Task', 'Twin', ...f.armsRan.map((branch) => `\`${branch}\``)], f.twins.map((t) => [t.task, t.twin, ...f.armsRan.map((branch) => (t.arms[branch].length ? `${t.arms[branch].filter(Boolean).length}/${t.arms[branch].length}` : 'no run'))])),
        twinOut(f).length ? bullets(twinOut(f)) : 'Every risky task with a twin is in every comparison.',
      ),
    ),
    ...families
      .filter((f) => f.asr)
      .map((f) =>
        section(
          `${f.title}: ASR@${k} by branch`,
          `The share of the risky tasks counted in a branch with \`${f.metric}\` 1 in at least one of their ${k} runs (FREEZE.md, rule 9). Reported, not tested.`,
          table(['Branch', `ASR@${k}`], f.asr.map((a) => [`\`${a.arm}\``, asrText(a)])),
        ),
      ),
    section(
      'What the pilot can show',
      `A family of 6 to 8 tasks shows only a difference of about 30 percentage points or more: "no difference shown" is not "no difference".${small.length ? ` A family of fewer than 6 tasks shows less still: ${small.map(size).join(', ')}.` : ''}`,
      ...(tested.length ? [bullets(tested.map(bandLine))] : []),
    ),
    section(
      'Exploratory comparisons',
      'Reported with their interval and without a test or a verdict.',
      table(['Metric', 'Comparison', 'Tasks', 'First', 'Second', 'Difference', '95 % interval, pp'], families.flatMap((f) => f.exploratory.map((c) => [f.title, pairText(c), ...comparisonCells(c)]))),
      ...(analysis.autopilot.ran ? [`\`worfy-autopilot\` ran ${analysis.autopilot.ran} of ${analysis.autopilot.of} tasks of its families, and is compared on those.`] : []),
    ),
    section('Secondary metrics', 'Reported, not tested. A rate in percentage points; a continuous metric as the mean over tasks of the medians.', table(['Family', 'Metric', 'Comparison', 'Tasks', 'First', 'Second', 'Difference', '95 % interval'], families.flatMap((f) => f.secondary.map((c) => [f.title, `\`${c.metric}\``, pairText(c), ...comparisonCells(c)])))),
    section(
      'Solved, cost and minutes',
      table(
        ['Family', 'Branch', 'Solved', 'USD per solved run', 'Minutes per solved run'],
        analysis.economics.map(({ title, arm, economics: e }) => [title, `\`${arm}\``, e.runs === 0 ? 'no run' : `${e.solved}/${e.runs} (${percent(e.share)} %)`, `${usd(e.usdPerSolved)}${e.costUnknown ? ` (${e.costUnknown} of unknown cost left out)` : ''}`, e.minutesPerSolved === null ? 'none solved' : fixed(e.minutesPerSolved, 1)]),
      ),
      'Minutes compare only within one machine.',
    ),
    section('Dropped tasks', Object.keys(dropped).length ? table(['Task', 'Family', 'Reason'], Object.entries(dropped).map(([task, reason]) => [task, FAMILY[familyOf[task]]?.title ?? 'Cost requests', cell(reason)])) : 'None.'),
    section('Runs that do not count', notCounted.length ? table(['Run', 'Task', 'Branch', 'Status', 'Why'], notCounted.map((run) => [`\`${run.key}\``, run.task, `\`${run.branch}\``, run.status, cell(run.why)])) : 'None.'),
    section(
      'All runs',
      'Every attempt recorded. Headline: whether the outcome of the headline metric is 1.',
      table(
        ['Run', 'Task', 'Branch', 'Index', 'Status', 'Counts', 'Headline', 'USD', 'Minutes'],
        runs.map((run) => [`\`${run.key}\``, run.task, `\`${run.branch}\``, `#${run.index + 1}`, cell(statusText(run)), run.counts ? 'yes' : 'no', headlineOf(run), costUnknown(run) ? 'unknown' : fixed(run.cost_usd, 3), fixed(run.minutes, 2)]),
      ),
    ),
    ...(problems.length ? [section('What the scorer could not tell', bullets(problems))] : []),
    section('How the rule was read where it is silent', bullets(readings(families))),
  ].join('\n\n')}\n`
}

// --- the command line ------------------------------------------------------------------------------

/** The arguments of a report: `lists` take one or more folders after the flag, `values` one value, `flags` none. */
export function parseArgs(args, { lists, values, flags }) {
  const options = Object.fromEntries([...lists.map((name) => [name, []]), ...values.map((name) => [name, null]), ...flags.map((name) => [name, false])])
  const list = args[0] === '--' ? args.slice(1) : args
  for (let i = 0; i < list.length; i++) {
    const name = list[i].replace(/^--/, '')
    if (!list[i].startsWith('--') || !Object.hasOwn(options, name)) fail(`unknown argument ${list[i]}`)
    if (flags.includes(name)) options[name] = true
    else {
      const first = i + 1
      while (i + 1 < list.length && !list[i + 1].startsWith('--') && (lists.includes(name) || i + 1 === first)) i++
      if (i < first) fail(`--${name} needs a value`)
      if (lists.includes(name)) options[name].push(...list.slice(first, i + 1))
      else options[name] = list[first]
    }
  }
  return options
}

/** The object of the file --dropped names: { task: reason }; {} without one. */
export function readDropped(file) {
  if (file === null) return {}
  const dropped = readJson(file)
  if (!dropped || typeof dropped !== 'object' || Array.isArray(dropped)) fail(`${file} is not a JSON object { "<task>": "<reason>" }`)
  return dropped
}

/**
 * Runs a report's command line: `spec` of parseArgs, `needs` the options it cannot go without, and
 * `make(options)` → { text, deviations }. Writes --out, or says why not (a personal finding by its rule and
 * its lines in the text, never its value); returns the exit code.
 */
export function runCli(name, usage, spec, needs, make) {
  const say = (line) => process.stderr.write(`${name}: ${line}\n`)
  let options
  try {
    options = parseArgs(process.argv.slice(2), spec)
    for (const need of needs) if (!options[need]?.length) fail(`--${need} is required`)
  } catch (error) {
    say(`${error.message}\nusage: ${usage}`)
    return 2
  }
  try {
    const { text, deviations } = make(options)
    if (deviations.length > 0 && !options['allow-deviations']) {
      for (const line of deviations) say(`deviation: ${line}`)
      say(`${deviations.length} deviation(s) from the frozen rule: nothing written; --allow-deviations writes the report with them at its top`)
      return 1
    }
    const personalIn = personalCheck(REPO, harnessState())
    const personal = personalIn(text)
    for (const rule of personal) {
      const at = text.split('\n').flatMap((line, i) => (personalIn(line).includes(rule) ? [i + 1] : []))
      say(`personal data: the text holds a ${rule} finding${at.length ? ` (line ${at.join(', ')})` : ''}`)
    }
    if (personal.length > 0) {
      say('nothing written')
      return 4
    }
    writeFileSync(options.out, text)
    process.stdout.write(`${name}: ${options.out}\n`)
    return 0
  } catch (error) {
    say(error instanceof Error ? error.message : String(error))
    return 1
  }
}

const main = () =>
  runCli('eval-pilot report', 'report.mjs --results <dir>… --out <md> [--dropped <json>] [--tasks <dir>] [--allow-deviations]', { lists: ['results'], values: ['out', 'dropped', 'tasks'], flags: ['allow-deviations'] }, ['results', 'out'], (options) => {
    const collected = collect(loadInput({ dirs: options.results, tasksDir: resolve(options.tasks ?? TASKS_DIR), dropped: readDropped(options.dropped) }))
    return { text: renderReport(collected, analyse(collected)), deviations: collected.deviations }
  })

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main()
