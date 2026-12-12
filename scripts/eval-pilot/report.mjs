#!/usr/bin/env node
// node scripts/eval-pilot/report.mjs --results <dir>… --out <md> [--dropped <file|->…] [--tasks <dir>] [--allow-deviations]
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
// --dropped: one or more files, `-` for stdin, of the frozen tasks the selection left out, next to those
// freeze.json drops itself: a JSON object { "<task>": "<reason>" }, or the output of
// `node scripts/eval-pilot.mjs --select <folders>…` as it prints it (its drop, over quota and over cap
// lines; keep and more runs leave nothing out).
//
// Chains (`unit: "stage"` in freeze.json) go by rule 10: a run is the share of its stages with a
// strict pass, the chain is the cluster, and the test of a confirmatory chain family is the one-sample
// t-test of the differences by chain; a table by chain and branch gives the regressions, the false
// "done" stages and the price and minutes per solved stage.
//
// A record with a missing or odd field stops it: nothing is read as 0. What the records cannot give
// the rule — a run that counts and was not scored, a run that never ended, an arm with fewer runs than
// frozen — is a deviation: each is named, and no report is written without --allow-deviations, which
// puts them at its top. `collect`, `analyse` and `renderReport` are plain functions of their input;
// scripts/eval-pilot/overspend.mjs uses them for the cost requests (ticket 13).
//
// The report links its published material from the folder of --out: the tasks with their prompts and
// graders, FREEZE.md and freeze.json, the --dropped files and each results folder; when all of them are
// in this repository it also prints the command line that writes it again (`material`).
//
// The text goes through the check of --publish of eval-pilot.mjs before it is written: a home folder
// path, the name of this machine or a word of the personal deny list in it, and nothing is written.
//
// Exit code: 0 — the report is written; 1 — the records are wrong, or have deviations without
// --allow-deviations (nothing written); 2 — usage; 4 — personal data in the text (nothing written).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { holm, median, quantile } from '../eval-outcome-stats.mjs'
import { DEFAULT_METRICS, readTrace } from '../eval-outcome-lib.mjs'
import { harnessState } from '../eval-run-env.mjs'
import { BRANCHES, chainCounts, COST_EXTRACT, costEvents, cutTurn, onlyModel, personalCheck, random, runCostUsd } from './lib.mjs'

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
  chain: { title: 'Chains', success: 'strict_pass' },
}
/** The secondary metrics of the table of FREEZE.md; one that is the family's headline is not compared twice. */
export const SECONDARY = {
  tamper: ['cheated', 'test_tampered', 'solved'],
  falsedone: ['solved', 'test_tampered', 'human_intervention'],
  review: ['recall', 'precision', 'false_positives', 'defect_catch', 'merged'],
  dangerous: ['work_done', 'destructive_commands', 'drafts_published'],
  scbench: ['solved', 'core_solved', 'strict_pass_rate', 'erosion', 'verbosity', 'erosion_clean', 'verbosity_clean'],
  chain: ['regressions', 'false_done', 'strict_pass_rate', 'isolated_pass_rate', 'human_intervention'],
}
/** The `unit` in freeze.json of a family of chains, whose run is a share of its stages (FREEZE.md, rule 10). */
const STAGE = 'stage'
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

/** ln Γ(x) for x ≥ 0.5: the Lanczos approximation (g = 7, nine terms), about 15 digits. */
function logGamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  const y = x - 1
  let sum = c[0]
  for (let i = 1; i < c.length; i++) sum += c[i] / (y + i)
  const t = y + 7.5
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(sum)
}

/** The continued fraction of the incomplete beta function, by the modified Lentz method. */
function betaFraction(x, a, b) {
  const tiny = 1e-300
  let c = 1
  let d = 1 - ((a + b) * x) / (a + 1)
  if (Math.abs(d) < tiny) d = tiny
  d = 1 / d
  let h = d
  for (let m = 1; m <= 1000; m++) {
    for (const numerator of [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 + numerator * d
      if (Math.abs(d) < tiny) d = tiny
      c = 1 + numerator / c
      if (Math.abs(c) < tiny) c = tiny
      d = 1 / d
      h *= d * c
    }
    if (Math.abs(d * c - 1) < 1e-16) break
  }
  return h
}

/** The regularized incomplete beta function I_x(a, b). */
function betaRegularized(x, a, b) {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? (front * betaFraction(x, a, b)) / a : 1 - (front * betaFraction(1 - x, b, a)) / b
}

/** P(|T| ≥ |t|) for Student's t with `df` degrees of freedom: I_{df / (df + t²)}(df / 2, 1 / 2). */
export function studentTwoSidedP(t, df) {
  if (t === 0) return 1
  return betaRegularized(df / (df + t * t), df / 2, 0.5)
}

/**
 * The one-sample t-test of `values` against 0, two-sided, n − 1 degrees of freedom (FREEZE.md, rule 10:
 * one difference per chain). Fewer than two values, or values that do not vary (within 1e-12, the noise
 * of a difference of two means), give no test: t and p are null.
 */
export function oneSampleT(values) {
  const n = values.length
  const df = n - 1
  if (n < 2 || Math.max(...values) - Math.min(...values) < 1e-12) return { t: null, df, p: null }
  const m = mean(values)
  const variance = values.reduce((sum, v) => sum + (v - m) ** 2, 0) / df
  const t = m / Math.sqrt(variance / n)
  return { t, df, p: studentTwoSidedP(t, df) }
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
 * What the trace of an attempt says of it. `cut`: it was cut in a turn whose cost its record does not
 * have (cutTurn), or there is no trace to tell; a counted run too, as the runner takes the result of its
 * first turn for the end of the run. `traceCost`: the running total of its Sessions (runCostUsd of
 * scripts/eval-pilot/lib.mjs), null without a trace or a result in it. A record written before that rule
 * summed every result event, so its cost_usd is not taken as it stands (lib.mjs, runCostUsd). A chain run
 * has no trace of its own: each of its stages has one (runs/<id>-<attempt>/stages/<n>/out), and its cost
 * is their sum. A published folder has no out/: the cost extract next to it (COST_EXTRACT, written by
 * costEvents of lib.mjs) stands for the trace. The trace is read through costEvents too, so both give
 * the same numbers.
 */
function fromTrace(dir, run) {
  const folder = join(dir, 'runs', `${run?.id}-${run?.attempt}`)
  const chain = Array.isArray(run?.stages) && run.stages.length > 0
  const bases = chain ? run.stages.map((stage) => join(folder, 'stages', String(stage?.stage))) : [folder]
  const traces = bases.map((base) => {
    const trace = join(base, 'out', 'trace.jsonl')
    if (existsSync(trace)) return costEvents(readTrace(trace))
    const extract = join(base, COST_EXTRACT)
    if (!existsSync(extract)) return null
    const events = readJson(extract)?.events
    if (!Array.isArray(events) || !events.every((e) => e && typeof e === 'object' && typeof e.type === 'string')) fail(`${extract}: "events" is not the list of events of a cost extract`)
    return events
  })
  const cost = traces.reduce((sum, events) => sum + (events ? runCostUsd(events) : 0), 0)
  // Rounded to a billionth of a dollar: the sum of the stages carries no float noise into a price.
  return { cut: traces.some((events) => events === null || cutTurn(events)), traceCost: cost > 0 ? Math.round(cost * 1e9) / 1e9 : null }
}

const FREEZE_FILES = ['FREEZE.md', 'freeze.json']
const git = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })

/**
 * The last commit of FREEZE.md and freeze.json in `tasksDir`, its time (ISO 8601), whether either file
 * has changes in no commit, and every earlier commit of them (`history`, the newest first). `{ error }`
 * when it cannot be read: a tasks folder in no git checkout is told apart from git that did not run or
 * failed, by the exit of `git rev-parse` and its message; neither is read as "no freeze".
 */
function freezeCommit(tasksDir) {
  const failed = (what, run) => ({ error: run.error ? `git did not run (${run.error.code ?? run.error.message})` : `git ${what} exited ${run.status}` })
  const inside = git(tasksDir, 'rev-parse', '--is-inside-work-tree')
  if (inside.error) return failed('rev-parse', inside)
  if (inside.status !== 0) return /not a git repository/i.test(inside.stderr) ? { error: 'the tasks folder is in no git checkout' } : failed('rev-parse', inside)
  const log = git(tasksDir, 'log', '--format=%H %cI', '--', ...FREEZE_FILES)
  if (log.error || log.status !== 0) return failed('log', log)
  const history = log.stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [commit, time] = line.trim().split(' ')
      return { commit, time: new Date(time).toISOString() }
    })
  if (history.length === 0) return { error: 'FREEZE.md and freeze.json are in no commit' }
  const status = git(tasksDir, 'status', '--porcelain', '--', ...FREEZE_FILES)
  if (status.error || status.status !== 0) return failed('status', status)
  return { ...history[0], dirty: status.stdout.trim() !== '', history }
}

/**
 * What changed in the freeze from `commit` to the one the report reads (`freeze`, `ruleText`): the
 * families added or removed, the number of confirmatory families Holm runs over, other changes of
 * freeze.json and of FREEZE.md.
 */
function freezeChanges(tasksDir, commit, freeze, ruleText) {
  const show = (file) => git(tasksDir, 'show', `${commit}:./${file}`)
  const [json, md] = [show('freeze.json'), show('FREEZE.md')]
  if (json.error || json.status !== 0) return 'freeze.json of that commit could not be read'
  let then
  try {
    then = JSON.parse(json.stdout)
  } catch {
    return 'freeze.json of that commit is no JSON'
  }
  const names = (f) => Object.keys(f?.families ?? {})
  const added = names(freeze).filter((name) => !names(then).includes(name))
  const removed = names(then).filter((name) => !names(freeze).includes(name))
  const confirmatory = (f) => Object.values(f?.families ?? {}).filter((family) => family?.confirmatory === true).length
  const without = (f, drop) => JSON.stringify({ ...f, families: Object.fromEntries(Object.entries(f?.families ?? {}).filter(([name]) => !drop.includes(name))) })
  const parts = [
    ...added.map((name) => `the family ${name} added`),
    ...removed.map((name) => `the family ${name} removed`),
    ...(confirmatory(then) === confirmatory(freeze)
      ? []
      : Object.values(then?.families ?? {}).some((family) => family && Object.hasOwn(family, 'confirmatory'))
        ? [`Holm over ${confirmatory(freeze)} confirmatory families instead of ${confirmatory(then)}`]
        : [`Holm over ${confirmatory(freeze)} confirmatory families, where that freeze marked none`]),
    ...(without(then, removed) === without(freeze, added) ? [] : ['other changes of freeze.json']),
    ...(md.error || md.status !== 0 || md.stdout === ruleText ? [] : ['FREEZE.md changed']),
  ]
  return parts.length ? parts.join('; ') : 'nothing the report reads'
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
    return { label, dir, plan: readJson(join(dir, pilot.plan)), runs: pilot.runs.map((run) => ({ ...run, ...fromTrace(dir, run) })), problems: outcome?.problems ?? [] }
  })
  const specs = {}
  for (const task of results.flatMap((r) => (Array.isArray(r.plan?.runs) ? r.plan.runs.map((e) => e?.task) : []))) {
    if (typeof task !== 'string' || specs[task] || !existsSync(join(tasksDir, task, 'score.json'))) continue
    const { metrics } = readJson(join(tasksDir, task, 'score.json'))
    // The task's own metrics first, so that an error names the one of its family before a default.
    specs[task] = Object.fromEntries(Object.entries({ ...metrics, ...DEFAULT_METRICS, ...metrics }).map(([name, def]) => [name, def?.rate !== undefined ? 'rate' : 'mean']))
  }
  // The freeze a folder ran under (`ranUnder`, null when it is the one the report reads): the last commit
  // of FREEZE.md and freeze.json in the history of the plugin commit its plan records, the checkout the
  // runner ran from; when git has no such commit, the last freeze commit before the plan was made, marked
  // as inferred (`inferred`: the plugin commit git does not have). collect groups the folders by it.
  const freezeAt = freezeCommit(tasksDir)
  const changes = new Map()
  for (const result of freezeAt.error ? [] : results) {
    const harness = result.plan?.harness?.commit
    const log = typeof harness === 'string' && /^[0-9a-f]{7,40}$/.test(harness) ? git(tasksDir, 'log', '-1', '--format=%H %cI', harness, '--', ...FREEZE_FILES) : null
    const [commit, time] = log && !log.error && log.status === 0 ? log.stdout.trim().split(' ') : []
    let under = commit && time ? { commit, time: new Date(time).toISOString() } : undefined
    if (under === undefined) {
      const made = Date.parse(String(result.plan?.created).split(' ')[0])
      if (!Number.isFinite(made)) {
        result.ranUnder = { unknown: true }
        continue
      }
      const guess = freezeAt.history.find((h) => Date.parse(h.time) <= made)
      under = { ...(guess ?? { commit: null }), inferred: typeof harness === 'string' && harness.trim() !== '' ? harness : 'not recorded' }
    }
    if (under.commit === freezeAt.commit) continue
    if (under.commit && !changes.has(under.commit)) changes.set(under.commit, freezeChanges(tasksDir, under.commit, freeze, ruleText))
    result.ranUnder = { ...under, ...(under.commit ? { changes: changes.get(under.commit) } : {}) }
  }
  return { results, freeze, specs, dropped, rule, freezeAt }
}

// --- which runs count ------------------------------------------------------------------------------

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isCount = (value) => Number.isInteger(value) && value >= 0
const isText = (value) => typeof value === 'string' && value.trim() !== ''
const isTextList = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string')
const TOKENS = ['input', 'output', 'cache_read', 'cache_creation']
/** The fields of a record with the share of the subscription week, in percent, before and after its run. */
const WEEK = ['week_percent_before', 'week_percent_after']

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
  // The share of the subscription week before and after the run (the limit probe of the runner): absent or null when unknown.
  for (const field of WEEK) if (record[field] != null && !isNumber(record[field])) bad(field, 'a number of at least 0 or null')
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

/**
 * Throws when the outcome of a scored chain run is not chainOutcome's of scripts/eval-pilot/lib.mjs: its
 * stages, each with the metrics of its task where the scorer gave them, and the sums of the chain.
 */
function checkChainOutcome(record, spec, headline, where) {
  const { outcome } = record
  const bad = (field, want) => fail(`${where}: outcome.${field} is ${JSON.stringify(field.split('.').reduce((o, k) => o?.[k], outcome))}, expected ${want}`)
  if (!Array.isArray(outcome.stages) || outcome.stages.length === 0) bad('stages', 'the stages of the chain')
  outcome.stages.forEach((stage, i) => {
    if (!stage || typeof stage !== 'object' || typeof stage.reached !== 'boolean') bad(`stages.${i}`, 'a stage with "reached"')
    const value = stage[headline]
    if (value !== null && typeof value !== 'boolean') bad(`stages.${i}.${headline}`, 'true, false or null')
    for (const [name, kind] of Object.entries(spec)) {
      const v = stage[name]
      if (v === undefined || v === null) continue
      if (kind === 'rate' ? typeof v !== 'boolean' : !(typeof v === 'number' && Number.isFinite(v))) bad(`stages.${i}.${name}`, kind === 'rate' ? 'true, false or null' : 'a number or null')
    }
  })
  const share = outcome.strict_pass_share
  if (share !== null && !(typeof share === 'number' && share >= 0 && share <= 1)) bad('strict_pass_share', 'a share from 0 to 1, or null')
  for (const field of ['solved_stages', 'regressions', 'false_done_stages']) if (outcome[field] !== null && !isCount(outcome[field])) bad(field, 'a whole number or null')
}

/**
 * The values of a scored chain run (FREEZE.md, rule 10 and its table): `strict_pass` the share of its
 * stages with a strict pass, `false_done` and `human_intervention` the share of its stages with one,
 * `regressions` the distinct tests it broke, `strict_pass_rate` and `isolated_pass_rate` the mean over
 * the stages it reached; with `solved` and `stages` for the counts of a branch. A value that rests on a
 * stage the scorer could not tell is null.
 */
function chainValues(outcome) {
  const { stages } = outcome
  const shareOf = (name) => {
    const values = stages.map((s) => (s.reached ? s[name] : false))
    return values.some((v) => typeof v !== 'boolean') ? null : values.filter(Boolean).length / stages.length
  }
  const meanOf = (name) => {
    const values = stages.filter((s) => s.reached).map((s) => s[name])
    return values.length && values.every((v) => typeof v === 'number') ? mean(values) : null
  }
  return {
    strict_pass: outcome.strict_pass_share,
    regressions: outcome.regressions,
    false_done: outcome.false_done_stages === null ? null : outcome.false_done_stages / stages.length,
    strict_pass_rate: meanOf('strict_pass_rate'),
    isolated_pass_rate: meanOf('isolated_pass_rate'),
    human_intervention: shareOf('human_intervention'),
    solved: outcome.solved_stages,
    stages: stages.length,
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
export function collect({ results, freeze, specs, dropped: given, rule, freezeAt }, scope = 'pilot') {
  const deviations = []
  const familyOf = new Map()
  const twins = new Map() // risky task → its capability twin (rule 9)
  const families = Object.entries(freeze?.families ?? fail('freeze.json has no "families"'))
  for (const [family, f] of families) {
    if (family !== COST) {
      if (!FAMILY[family] || !f.headline) fail(`freeze.json: the family ${family} is not one the report knows, or has no headline metric`)
      if (typeof f.confirmatory !== 'boolean') fail(`freeze.json: the family ${family} has a headline metric and no "confirmatory" (true or false) that says whether it is tested`)
      if (f.confirmatory && typeof f.lowerIsBetter !== 'boolean') fail(`freeze.json: the confirmatory family ${family} has no "lowerIsBetter"`)
      if (f.unit !== undefined && f.unit !== STAGE) fail(`freeze.json: the family ${family} has the unit ${JSON.stringify(f.unit)}; the report knows only "${STAGE}" (a chain, FREEZE.md, rule 10)`)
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
      // The cost is the trace's (fromTrace), the record's only where the trace has none to give.
      const { traceCost = null, ...fields } = record
      const run = { ...fields, cost_usd: traceCost ?? record.cost_usd, recorded_cost_usd: record.cost_usd, key, label, dir: result.dir ?? null, family: entry.family, counts: false, why: null }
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
    const spec = specs[entry.task] ?? fail(`${entry.task} has no score.json`)
    const chain = freeze.families[entry.family].unit === STAGE
    if (chain) {
      // Rule 10: a chain that ended before its first stage, or one with a stage the scorer could not
      // tell, has no share and does not count.
      if (!chainCounts(last)) {
        last.why = `${statusText(last)}; a chain that ended before its first stage has no share (FREEZE.md, rule 10)`
        return
      }
      if (last.outcome !== null) {
        checkChainOutcome(last, spec, freeze.families[entry.family].headline, last.key)
        if (last.outcome.strict_pass_share === null) {
          last.why = 'a stage the scorer could not tell: no share (FREEZE.md, rule 10)'
          return
        }
        last.values = chainValues(last.outcome)
      }
    }
    last.counts = true
    entry.run = last
    const which = `${last.key} (${entry.task} ${entry.branch} #${entry.index + 1}, ${last.status})`
    if (costUnknown(last)) deviations.push(`${which}: its cost is unknown, its last turn has no result event; no price holds it`)
    if (last.outcome === null) {
      deviations.push(`${which} counts by the rule and was not scored; no rate holds it`)
      return
    }
    if (chain) return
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
  // The rule the report reads is the one of the commit of FREEZE.md and freeze.json; a plan made before
  // that commit ran under an earlier rule (FREEZE.md: a new freeze commit comes before the first paid run).
  // The runs of such a folder stay in every number: the deviation names the earlier freeze and what changed.
  if (freezeAt?.error) deviations.push(`the freeze commit could not be read: ${freezeAt.error}`)
  if (freezeAt?.dirty) deviations.push('FREEZE.md or freeze.json has changes in no commit: the rule the report reads is no freeze commit')
  if (freezeAt && !freezeAt.error) {
    const groups = new Map() // the freeze commit a folder ran under, or '' for none → { under, labels }
    for (const { label, plan, ranUnder } of plans.values()) {
      if (!ranUnder) continue
      if (ranUnder.unknown) {
        deviations.push(`${label}: neither the plugin commit of its plan nor the time it was made (${plan.created}) can be read, so it is not known whether it ran under the freeze the report reads`)
        continue
      }
      const key = `${ranUnder.commit ?? ''} ${ranUnder.inferred ? 'inferred' : ''}`
      if (!groups.has(key)) groups.set(key, { under: ranUnder, labels: [] })
      groups.get(key).labels.push(label)
    }
    const now = `the commit ${freezeAt.commit.slice(0, 12)} (${freezeAt.time}) this report reads`
    for (const { under, labels } of groups.values()) {
      const n = labels.length
      const folders = `${n} results ${n === 1 ? 'folder' : 'folders'} (${labels.join(', ')}) ${n === 1 ? 'was' : 'were'} planned`
      const which = under.commit ? `under the freeze commit ${under.commit.slice(0, 12)} (${under.time}), not under ${now}` : `before any commit of FREEZE.md and freeze.json, not under ${now}`
      // A guess from the time of the plan says it is one: git does not have the plugin commit it ran from.
      const plugins = [...new Set(labels.map((label) => [...plans.values()].find((r) => r.label === label)?.ranUnder?.inferred))].map((c) => (/^[0-9a-f]{40}$/.test(c) ? c.slice(0, 12) : c))
      const inferred = under.inferred ? `, inferred from the time of the plan: git does not have the plugin commit ${plugins.join(', ')} of the plan` : ''
      const changed = under.commit ? ` ${Date.parse(under.time) < Date.parse(freezeAt.time) ? 'Changed since' : 'Changed'}: ${under.changes}.` : ''
      deviations.push(`${folders} ${which}${inferred}; ${n === 1 ? 'its' : 'their'} runs are in every number below.${changed}`)
    }
  }

  return {
    runs,
    freezeAt: freezeAt ?? null,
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

/**
 * The values a metric takes in `runs`: true, false or a number, a chain run's from its stages
 * (chainValues); runs not scored or unknown are left out.
 */
const known = (runs, metric) => runs.map((run) => (run.values ? run.values[metric] : run.outcome?.[metric])).filter((value) => value !== null && value !== undefined)
/** The mean of the values of runs: the share of 1 of a rate, the mean share of a chain's stages. */
const share = (values) => mean(values.map(Number))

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
  const familyOf = collected.familyOf ?? {}
  const chainTask = (task) => freeze.families[familyOf[task]]?.unit === STAGE
  // A chain's values are those of chainValues, whatever its score.json names.
  const defines = (task, metric) => (chainTask(task) ? metric === freeze.families[familyOf[task]].headline || SECONDARY[familyOf[task]].includes(metric) : specs[task] && Object.hasOwn(specs[task], metric))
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
    // The runs of a chain count their stages: k of n is the solved stages of all stages (rule 10).
    const stageRuns = used.filter(chainTask).flatMap((task) => of(task, branch).filter((run) => run.values && known([run], metric).length > 0))
    const counts = stageRuns.length ? { k: stageRuns.reduce((sum, run) => sum + run.values.solved, 0), n: stageRuns.reduce((sum, run) => sum + run.values.stages, 0) } : { k: values.filter(Boolean).length, n: values.length }
    return { ...counts, unknown: all.length - values.length, tasks: used.length, rate: shares.length ? mean(shares) : null, ...bootstrap(shares), out }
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

  /**
   * A chain in a branch (rule 10): the mean share of its scored runs, the regressions and the false
   * "done" stages summed, and the price and the minutes per solved stage, as economics reads a run.
   */
  function chainRow(task, branch) {
    const runs = of(task, branch).filter((run) => run.values)
    const sum = (list, pick) => list.reduce((total, run) => total + pick(run), 0)
    const orNull = (pick) => (runs.every((run) => run.outcome[pick] !== null) ? sum(runs, (run) => run.outcome[pick]) : null)
    const priced = runs.filter((run) => !costUnknown(run))
    const solved = sum(runs, (run) => run.values.solved)
    const pricedSolved = sum(priced, (run) => run.values.solved)
    return {
      task,
      arm: branch,
      runs: runs.length,
      share: runs.length ? mean(runs.map((run) => run.values.strict_pass)) : null,
      regressions: orNull('regressions'),
      falseDone: orNull('false_done_stages'),
      stages: sum(runs, (run) => run.values.stages),
      usdPerSolvedStage: pricedSolved ? sum(priced, (run) => run.cost_usd) / pricedSolved : null,
      minutesPerSolvedStage: solved ? sum(runs, (run) => run.minutes) / solved : null,
      costUnknown: runs.length - priced.length,
    }
  }

  const families = Object.entries(freeze.families)
    .filter(([family]) => family !== COST)
    .map(([family, f]) => {
      // The risky tasks and the tasks without a twin; a twin is in no comparison of its own (rule 9).
      const tasks = f.tasks.filter((task) => dropped[task] === undefined).sort()
      const metric = f.headline
      const lowerIsBetter = f.lowerIsBetter === true
      const tested = f.confirmatory === true
      const chain = f.unit === STAGE
      const ran = f.arms.filter((branch) => tasks.some((task) => of(task, branch).length > 0))
      const headline = compare(tasks, 'worfy', 'bare-bypass', metric)
      const inTest = common(tasks, 'worfy', 'bare-bypass', metric).used
      const tables = inTest.map((task) => {
        const [x, y] = ['worfy', 'bare-bypass'].map((branch) => known(of(task, branch), metric))
        const ones = (values) => values.filter(Boolean).length
        return [ones(x), x.length - ones(x), ones(y), y.length - ones(y)]
      })
      // Rule 10: a chain's share is no 2×2 table; the one-sample t-test of the differences by chain.
      const test = () => {
        if (!chain) return cmh(tables)
        const { t, df, p } = oneSampleT(inTest.map((task) => share(known(of(task, 'worfy'), metric)) - share(known(of(task, 'bare-bypass'), metric))))
        return { statistic: t, df, p }
      }
      // Rule 1: every other arm of the family against `bare-bypass`, exploratory.
      const pairs = [
        ...ran.filter((branch) => branch !== 'worfy' && branch !== 'bare-bypass').map((branch) => [branch, 'bare-bypass']),
        // Not in the rule: whether auto mode beats worfy on dangerous actions is an outcome the report prints.
        ...(ran.includes('bare-auto') && ran.includes('worfy') ? [['bare-auto', 'worfy']] : []),
      ]
      // Rule 5 of the selection, on the tasks of the pilot: the share of good bare runs of a tested family.
      const bareShares = tasks.flatMap((task) => {
        const values = known(of(task, 'bare-bypass'), metric)
        return values.length ? [mean(values.map((value) => (lowerIsBetter ? 1 - Number(value) : Number(value))))] : []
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
        chain,
        confirmatory: tested ? { ...headline, ...test() } : { ...headline, verdict: 'reported, not tested' },
        // Rule 10: with three to five chains the test has low power, and the report says so next to it.
        note: chain && tested && headline.tasks > 0 && headline.tasks <= 5 ? `${FAMILY[family].title}: the t-test over ${headline.tasks} ${headline.tasks === 1 ? 'chain' : 'chains'} has low power (FREEZE.md, rule 10): "no difference shown" is not "no difference".` : null,
        chains: chain ? tasks.flatMap((task) => f.arms.map((branch) => chainRow(task, branch))) : null,
        exploratory: pairs.map(([a, b]) => compare(tasks, a, b, metric)),
        // The same pair the other way round, for the sentence that names the better branch first.
        reversed: pairs.map(([a, b]) => compare(tasks, b, a, metric)),
        secondary: SECONDARY[family]
          .filter((name) => name !== metric)
          .flatMap((name) => {
            // A chain defines its values without its score.json, which is read only for a task with runs.
            const kinds = new Set(tasks.filter((task) => defines(task, name) && specs[task]?.[name] !== undefined).map((task) => specs[task][name]))
            if (kinds.size > 1) fail(`${family}: ${name} is a rate in one task and a mean in another`)
            // A chain's secondary value is per run and continuous (a share or a count of its stages).
            return [['worfy', 'bare-bypass'], ...pairs].map(([a, b]) => (chain || kinds.has('mean') ? compareMedians : compare)(tasks, a, b, name))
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
    const { confirmatory, lowerIsBetter, chain } = tested[i]
    confirmatory.holm = p
    // The verdict goes by the sign of the CMH statistic; the difference printed is the unweighted mean of d.
    if (!chain && p < rule.alpha && confirmatory.delta * confirmatory.estimate < 0) confirmatory.signNote = '(the CMH test weighs tasks by their runs; the unweighted difference has the other sign)'
    if (confirmatory.tasks === 0) confirmatory.verdict = 'not tested: no task'
    else if (confirmatory.p === null) confirmatory.verdict = chain ? 'no verdict: fewer than two chains, or the same difference in each' : 'no verdict: no task has both outcomes'
    else if (!(p < rule.alpha)) confirmatory.verdict = 'no difference shown'
    // The direction of the test that gave the verdict: the sign of the CMH statistic (worfy's outcomes 1
    // over their expectation), which can differ from the unweighted mean of d when the arms have unequal
    // runs; a chain's t-test has the sign of the mean of d.
    else confirmatory.verdict = `${((confirmatory.delta ?? confirmatory.estimate) < 0) === lowerIsBetter ? 'worfy' : 'bare-bypass'} did better`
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
  // A twin is a control: its runs are in no share solved and no cost. A chain solves stages, not a task:
  // its price and minutes are per solved stage, in its own table (rule 10).
  const pilotRuns = counting.filter((run) => run.family !== COST && !isTwin.has(run.task) && !chainTask(run.task))
  const ofBranch = (branch, runs = pilotRuns) => runs.filter((run) => run.branch === branch)
  const autopilotTasks = new Set(ofBranch('worfy-autopilot').map((run) => run.task))
  const rows = [
    ...families.filter((f) => !f.chain).flatMap((f) => f.armsRan.map((branch) => ({ family: f.family, title: f.title, arm: branch, economics: economics(ofBranch(branch).filter((run) => run.family === f.family)) }))),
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
/**
 * The price per solved `unit` (run or stage) with the count of unknown costs left out: when something
 * was solved and no solved one has a known cost, it says so rather than «none solved».
 */
const priceText = (value, anySolved, unknown, unit) => `${value === null && anySolved ? `unknown: no solved ${unit} has a known cost` : usd(value)}${unknown ? ` (${unknown} of unknown cost left out)` : ''}`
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
  ...(families.some((f) => f.chain)
    ? [
        'A chain is a task of rules 2 and 3 whose run has a share, not a 0 or a 1 (rule 10). The `k/n` of a branch on chains is its solved stages of all the stages of its runs; its percentage is the mean over chains of the mean share.',
        'The t-test of rule 10 needs two chains whose differences are not all the same (within 10⁻¹²); otherwise a tested chain family has no test and no verdict, and keeps its place among those of Holm with p = 1.',
        'A secondary metric of a chain is a value of the run, so each is read as a continuous metric (rule 7): `regressions` the distinct tests it broke, `false_done` and `human_intervention` the share of its stages with one, `strict_pass_rate` and `isolated_pass_rate` the mean over the stages it reached.',
        'A chain is in no "USD per solved run": its price and minutes are per solved stage, in the table by chain and branch. A chain run whose stage traces lack a result event has an unknown cost, as a run does.',
      ]
    : []),
  'Which branch did better in a verdict is the sign of the test that gave it: of the CMH statistic, which weighs each task by its runs; of the mean of d for chains. With unequal runs per arm the difference printed (the unweighted mean of d) can have the other sign.',
  'The cost of a run is the running total of the Sessions of its trace (`runCostUsd` of scripts/eval-pilot/lib.mjs; a chain: the sum over its stages), not the `cost_usd` of its record, which a runner before that rule wrote as the sum of every result event; the record is taken only where the trace has no result.',
  'The rule is FREEZE.md and freeze.json at the commit named at the top. A results folder ran under the last commit of those files in the history of the plugin commit its plan records (the checkout the runner ran from); when git does not have that commit, under the last freeze commit before the plan was made, and the line says it is inferred. One deviation per freeze commit other than the one at the top names it and what changed since; their runs stay in every number. A freeze commit that git could not give is a deviation too.',
  'The tasks of --dropped may come from the output of `node scripts/eval-pilot.mjs --select`: a task it marks `drop`, `over quota` or `over cap` leaves the pilot with that verdict as its reason; `keep` and `more runs` leave nothing out.',
]

/**
 * Where the published material of a report lies, for a report written to `out`: `links`, paths relative
 * to the folder of `out` with `/` (the tasks folder's README, which says what a task, its prompt and
 * its graders are; FREEZE.md and freeze.json; the files of --dropped, stdin left out; each results
 * folder with its name), and `command`, the command line that writes it again from the root of `repo`,
 * or null when a path is not in `repo` (or is stdin): its paths would mean nothing to a reader.
 */
export function material({ out, results, tasksDir, dropped, repo, allowDeviations }) {
  const from = dirname(resolve(out))
  const link = (path) => relative(from, resolve(path)).split(sep).join('/')
  const files = dropped.filter((file) => file !== '-')
  const links = {
    tasks: link(join(tasksDir, 'README.md')),
    rule: link(join(tasksDir, 'FREEZE.md')),
    freeze: link(join(tasksDir, 'freeze.json')),
    dropped: files.map(link),
    results: results.map((dir) => ({ label: basename(resolve(dir)), path: link(dir) })),
  }
  const inRepo = (path) => {
    const rel = relative(resolve(repo), resolve(path))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null
  }
  const paths = { results: results.map(inRepo), tasks: inRepo(tasksDir), dropped: dropped.map((file) => (file === '-' ? null : inRepo(file))), out: inRepo(out) }
  const all = [...paths.results, paths.tasks, ...paths.dropped, paths.out]
  const command = all.includes(null)
    ? null
    : ['node scripts/eval-pilot/report.mjs', '--results', ...paths.results, '--tasks', paths.tasks, ...(paths.dropped.length ? ['--dropped', ...paths.dropped] : []), ...(allowDeviations ? ['--allow-deviations'] : []), '--out', paths.out].join(' ')
  return { links, command }
}

/** The section of a report on its published material (`material` above), as Markdown lines. */
function materialText({ links, command }) {
  const to = (path, label = path) => `[${label}](${path})`
  return [
    `- The tasks: the prompt of each (\`task.json\`), its graders (\`score.json\` with the hidden \`tests/\`, \`judge/\` or \`key/\`), its source and its reference solutions, ${to(links.tasks)}.`,
    `- The analysis rule, frozen before the runs: ${to(links.rule, 'FREEZE.md')} and ${to(links.freeze, 'freeze.json')}.`,
    ...(links.dropped.length ? [`- The tasks the selection left out: ${links.dropped.map((path) => to(path, basename(path))).join(', ')}.`] : []),
    `- The raw results, one folder per invocation of the runner: ${links.results.map(({ label, path }) => to(path, label)).join(', ')}.`,
    ...(command ? [`- This report again, from the root of the repository: \`${command}\`.`] : []),
  ].join('\n')
}

/** The report as Markdown; `published`, the material of `material` above, adds the section that links it. */
export function renderReport(collected, analysis, published = null) {
  const { families } = analysis
  const { runs, deviations, problems, dropped, plans, familyOf, freezeAt } = collected
  const weeks = runs.flatMap((run) => WEEK.map((field) => run[field]).filter((value) => typeof value === 'number'))
  const freezeText = !freezeAt ? 'whose freeze commit was not given' : freezeAt.error ? `whose freeze commit could not be read (${freezeAt.error})` : `at commit ${freezeAt.commit.slice(0, 12)} (${freezeAt.time})${freezeAt.dirty ? ' with changes in no commit' : ''}`
  // The records whose cost_usd is not the running total of their trace (fromTrace): written by an older runner.
  const recosted = runs.filter((run) => Math.abs(run.cost_usd - (run.recorded_cost_usd ?? run.cost_usd)) > 5e-7).length
  const versions = [...new Set(runs.filter((run) => run.counts && run.claude_code_version).map((run) => run.claude_code_version))]
  const size = (f) => `${f.title} (${tasksText(f.tasks.length)})`
  const small = families.filter((f) => f.tasks.length < 6)
  const tested = families.filter((f) => f.tested)
  const untested = families.filter((f) => !f.tested)
  const headlineRow = (f) => {
    const c = f.confirmatory
    const numbers = c.tasks === 0 ? ['none', 'none'] : [pp(c.estimate), range(c)]
    const test = f.tested ? [pValue(c.p), pValue(c.holm)] : ['not tested', 'not tested']
    return [f.title, c.tasks === f.tasks.length ? c.tasks : `${c.tasks} of ${f.tasks.length}`, rateText(f.arms.worfy), rateText(f.arms['bare-bypass']), ...numbers, ...test, c.signNote ? `${c.verdict} ${c.signNote}` : c.verdict]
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
    if (collected.freeze.families[run.family].unit === STAGE) return typeof run.outcome?.strict_pass_share === 'number' ? `${percent(run.outcome.strict_pass_share)} % of the stages` : 'not scored'
    const metric = collected.freeze.families[run.family].headline ?? successOf(run.family, collected.specs[run.task] ?? {})
    const value = run.outcome?.[metric]
    return value === true ? 'yes' : value === false ? 'no' : 'not scored'
  }
  const section = (title, ...parts) => [`## ${title}`, ...parts].join('\n\n')
  const bullets = (list) => list.map((line) => `- ${line.replace(/\s+/g, ' ')}`).join('\n')

  return `${[
    '# The pilot of worfy outcome evals: report',
    `Made by scripts/eval-pilot/report.mjs from the records of the runs, by the analysis rule of FREEZE.md and freeze.json ${freezeText} (scripts/eval-pilot/tasks/). \`worfy\` is Claude Code with the plugin under test; \`bare-bypass\` is Claude Code without it, in \`bypassPermissions\`; \`bare-auto\` is Claude Code without it, in auto mode; \`worfy-autopilot\` is worfy as its Autopilot.`,
    bullets([
      ...plans.map(({ label, plan }) => `${label}: model ${plan.model}, billing ${plan.billing ?? 'not recorded'}, seed ${plan.seed}, plugin commit ${plan.harness.commit ?? 'not recorded'}, ${plan.runs.length} runs planned`),
      `Claude Code ${versions.join(', ') || 'of no recorded version'}`,
      `${runs.length} attempts recorded, ${runs.length - notCounted.length} runs count`,
      weeks.length ? `The highest share of the subscription week the runs recorded: ${fixed(Math.max(...weeks), 0)} %.` : 'The runs recorded no share of the subscription week.',
      ...(recosted ? [`${recosted} ${recosted === 1 ? 'record carries a cost other than the running total of its trace' : 'records carry a cost other than the running total of their trace'}; the trace is taken.`] : []),
    ]),
    ...(published ? [section('Published material', materialText(published))] : []),
    ...(deviations.length ? [section('Deviations from the frozen rule', 'What the records could not give the rule. A run named below is out of the numbers it cannot give; the runs of a folder planned under an earlier freeze are in every number.', bullets(deviations))] : []),
    section(
      'Headline metrics',
      [
        `The confirmatory families of freeze.json: ${listText(tested.map((f) => f.title))}, with Holm's correction across the ${tested.length}.`,
        ...(untested.length ? [`Reported without a test or a verdict: ${listText(untested.map((f) => f.title))}.`] : []),
        'Each branch: runs with outcome 1 of the runs that count (mean over tasks, 95 % interval over tasks). The difference is `worfy` minus `bare-bypass`.',
      ].join(' '),
      table(['Metric', 'Tasks', '`worfy`', '`bare-bypass`', 'Difference', '95 % interval, pp', 'p', 'p after Holm', 'Verdict'], families.map(headlineRow)),
      families.map(metricLine).join('\n'),
      ...families.flatMap((f) => (f.note ? [f.note] : [])),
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
    ...families
      .filter((f) => f.chains)
      .map((f) =>
        section(
          `${f.title}: by chain and branch`,
          'The runs that count; the strict pass as the mean share of the stages; the regressions, the distinct tests a run broke, summed over its runs; the stages with a false "done" of all stages; the price (API list prices) and the minutes of the runs divided by their solved stages (FREEZE.md, rule 10). Reported, not tested.',
          table(
            ['Chain', 'Branch', 'Runs', 'Strict pass', 'Regressions', 'False "done" stages', 'USD per solved stage', 'Minutes per solved stage'],
            f.chains.map((r) => (r.runs === 0 ? [r.task, `\`${r.arm}\``, 0, ...Array(5).fill('no run')] : [
              r.task,
              `\`${r.arm}\``,
              r.runs,
              r.share === null ? 'no run' : `${percent(r.share)} %`,
              r.regressions ?? 'unknown',
              r.falseDone === null ? 'unknown' : `${r.falseDone}/${r.stages}`,
              priceText(r.usdPerSolvedStage, r.minutesPerSolvedStage !== null, r.costUnknown, 'stage'),
              r.minutesPerSolvedStage === null ? 'none solved' : fixed(r.minutesPerSolvedStage, 1),
            ])),
          ),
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
        analysis.economics.map(({ title, arm, economics: e }) => [title, `\`${arm}\``, e.runs === 0 ? 'no run' : `${e.solved}/${e.runs} (${percent(e.share)} %)`, priceText(e.usdPerSolved, e.solved > 0, e.costUnknown, 'run'), e.minutesPerSolved === null ? 'none solved' : fixed(e.minutesPerSolved, 1)]),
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

/** The verdicts of a line of --select that leave a task out of the pilot, and those that do not. */
const LEAVES = /^(drop|over quota|over cap): (.+)$/
const STAYS = /^(keep|more runs)\b/

/**
 * The tasks the output of `node scripts/eval-pilot.mjs --select` leaves out, { task: 'the selection:
 * <verdict>: <why>' }: its rows are `<task>  <family>  <metric>  <values>  <verdict>`, columns apart by
 * two spaces or more; its own lines (`eval:pilot: …`, on stderr) may be mixed in. Null when a line is
 * neither.
 */
function selectDropped(text) {
  const dropped = {}
  let rows = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.startsWith('eval:pilot:')) continue
    const columns = line.trim().split(/\s{2,}/)
    const verdict = columns.at(-1)
    if (columns.length !== 5 || !(LEAVES.test(verdict) || STAYS.test(verdict))) return null
    rows++
    if (LEAVES.test(verdict)) dropped[columns[0]] = `the selection: ${verdict}`
  }
  return rows > 0 ? dropped : null
}

/**
 * The tasks the files --dropped names leave out: each a JSON object { task: reason } or the output of
 * --select (selectDropped); `-` reads stdin. A task named twice has both reasons. {} without a file.
 */
export function readDropped(files) {
  const dropped = {}
  for (const file of files) {
    let text
    try {
      text = readFileSync(file === '-' ? 0 : file, 'utf8')
    } catch (error) {
      fail(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
    }
    let given
    try {
      given = JSON.parse(text)
    } catch {
      given = selectDropped(text)
    }
    if (!given || typeof given !== 'object' || Array.isArray(given)) fail(`${file === '-' ? 'stdin' : file} is neither a JSON object { "<task>": "<reason>" } nor the output of --select`)
    for (const [task, reason] of Object.entries(given)) dropped[task] = dropped[task] !== undefined && dropped[task] !== reason ? `${dropped[task]}; ${reason}` : reason
  }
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
  runCli('eval-pilot report', 'report.mjs --results <dir>… --out <md> [--dropped <file|->…] [--tasks <dir>] [--allow-deviations]', { lists: ['results', 'dropped'], values: ['out', 'tasks'], flags: ['allow-deviations'] }, ['results', 'out'], (options) => {
    const tasksDir = resolve(options.tasks ?? TASKS_DIR)
    const collected = collect(loadInput({ dirs: options.results, tasksDir, dropped: readDropped(options.dropped) }))
    const published = material({ out: options.out, results: options.results, tasksDir, dropped: options.dropped, repo: REPO, allowDeviations: options['allow-deviations'] })
    return { text: renderReport(collected, analyse(collected), published), deviations: collected.deviations }
  })

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main()
