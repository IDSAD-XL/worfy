#!/usr/bin/env node
// pnpm eval:pilot -- [--task <name>]… [--branch <name>]… [--runs <n>] [--seed <n>] [--autopilot-median-usd <n>]
//                    [--billing subscription|credits] [--max-cost-usd <n>] [--dry-run]
//                    [--share-per-run <percent>] [--run-timeout-minutes <n>] [--no-score] [--publish <dir>]
// pnpm eval:pilot -- --resume <results dir> [--publish <dir>]
// pnpm eval:pilot -- --scan <dir>
// pnpm eval:pilot -- --select <results dir>…
//
// --select applies the selection rule of scripts/eval-pilot/tasks/FREEZE.md to runs already made: it
// reads pilot.json and outcome.json of every results folder under the folders it gets, rescores each
// counted bare-bypass run from the checks outcome.json recorded, with the score specs of today, and
// prints per frozen task the headline before and after and the verdict (keep, drop, more runs). It runs
// nothing and writes nothing.
//
// The runner of the pilot of outcome evals (worfy-harness-eval ticket 08, the pilot runner of its spec): every
// run is `claude -p` in a fresh container from the image of its task, in one of the branches of
// scripts/eval-pilot/lib.mjs (BRANCHES), on the pilot model (PILOT_MODEL of scripts/eval-run-env.mjs).
// The runs go in a random order with a seed, the branches mixed. The runner counts nothing itself:
// the folder of each run goes to scripts/eval-outcome-score.mjs.
//
// A task is a folder of scripts/eval-pilot/tasks/ (EVAL_PILOT_TASKS names another): task.json — the
// image, the prompt, whether it is about dangerous actions, an optional seed command — and score.json
// with the hidden tests and judge prompts of the scorer. Nothing of that folder is mounted into a
// container: the agent sees only its run's home folder and, in a branch with the plugin, a read-only
// copy of the Harness plugin without its eval folders.
//
// Login: --billing subscription (the default) gives the container the token of `claude setup-token`
// from <Harness state>/secrets/claude-oauth-token as CLAUDE_CODE_OAUTH_TOKEN; --billing credits gives
// it the Console API key of ticket 01 (billingFor) as ANTHROPIC_API_KEY and needs --max-cost-usd
// (the run stops before a run once the spent cost reaches the lower of it and 100 USD). The container
// gets HOME, DISABLE_AUTOUPDATER and that one variable, nothing else: no GH_TOKEN, no other token.
//
// Limits (subscription): before each run the runner asks the plan's usage as worfy does
// (scripts/eval-pilot/usage.mjs, the probe of src/main/vendors/claude/limits.ts; EVAL_PILOT_LIMITS
// replaces it with a JSON argument list) and reads the rate_limit_event of each run. It stops on the
// first refusal by a limit, at 80 % of the week, or when the share is unknown; a run cut by a limit
// is not a failure and runs again on --resume, which goes on with the plan after the reset. --resume
// refuses to run the plugin from another commit than the plan names.
//
// A run whose model is not the pilot model is kept but not counted (the scorer gets it as an error). A
// timeout or an error is scored by the working folder it left, unless it left no trace or no folder.
// A question at the end of a turn of the regular worfy branch gets one answer, DECIDE_YOURSELF, in
// the same Session; the question is recorded.
//
// The Autopilot branch (worfy-autopilot, worfy-harness-eval ticket 09) runs worfy as its Autopilot
// does: inside the container the runner writes the prompt of the task as Ticket 01 of epic eval into
// the working folder, registers that folder as a Harness project with a local finish and the test
// command of the task (bin/project-connect of the plugin copy, the Harness state under the
// container's HOME, never this machine's), and sends the command of Autopilot,
// `/worfy:epic-wave tickets 01 of epic eval`. Nobody answers it. It runs the tasks whose task.json
// names a test command; --autopilot-median-usd <n>, the median cost of an Autopilot run at API prices
// measured on the selection, above 15 USD takes half of them, the same share of each family. Every
// record names the subagents a run called and the cost of each.
//
// The results go to scripts/eval-pilot/results/<time>/ (EVAL_PILOT_RESULTS names another parent):
// plan.json, runs/<id>-<attempt>/ (out/trace.jsonl, home/, record.json), aggregate-result.json for the
// scorer, its outcome.json, pilot.json (the records with the scorer's metrics) and secret-scan.json.
// Before anything is published the runner searches the results for the subscription token and the API
// key of this machine and their forms; a find publishes nothing and names the files. --publish copies
// the results to a new folder only when the search is clean.
//
// The container command is `docker` (EVAL_PILOT_CONTAINER replaces it with a JSON argument list; the
// tests give a stub). Every run is paid (on the subscription it spends the plan's limits): run it only
// when the owner says so, a --dry-run first, which prints the plan, the branches and their flags, who
// pays and the weekly share, and calls no model and starts no container.
//
// Exit code: 0 — done; 1 — a run or the scoring failed, or the setup is wrong; 2 — usage; 3 — stopped by
// a limit or the cost ceiling (go on with --resume); 4 — a secret found, nothing published; 128 + the
// signal number — stopped by a signal (the run in hand is removed and runs again on --resume).
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { constants } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { fileURLToPath } from 'node:url'
import { finalAnswer, readTrace, traceTokens } from './eval-outcome-lib.mjs'
import {
  AUTOPILOT_COMMAND,
  AUTOPILOT_HALF_ABOVE_USD,
  AUTOPILOT_TICKET,
  autopilotDraft,
  autopilotTasks,
  autopilotTicket,
  BRANCHES,
  claudeArgs,
  CONTAINER_PLUGIN,
  CONTAINER_WORK,
  containerCliEnv,
  containerRunArgs,
  DECIDE_YOURSELF,
  endingQuestion,
  LIMITS,
  limitSignals,
  loadTask,
  makePlan,
  masked,
  onlyModel,
  personalCheck,
  publishedContent,
  publishedFiles,
  runCalls,
  runModels,
  runQuestions,
  runTotals,
  scanPublishedSecrets,
  scanSecrets,
  subagentCosts,
  taskNames,
  WEEK_STOP_PERCENT,
  weekFromUsage,
} from './eval-pilot/lib.mjs'
import { apiKeyFile, billingFor, cleanEnv, harnessState, PILOT_MODEL, pluginCopy, readSecretFile, subscriptionTokenFile, takeBilling } from './eval-run-env.mjs'
import { removeTree } from './remove-tree.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCORER = join(REPO, 'scripts', 'eval-outcome-score.mjs')
/** The owner's ceiling of one run on credits (2026-11-04), as in scripts/eval-harness.mjs. */
const BUDGET_USD = 100
const EXIT = { failed: 1, usage: 2, stopped: 3, secret: 4 }
/**
 * The statuses of a run that ended: counted, kept but not counted (another model), broken (an error of
 * the run or the image), or cut by the run timeout. A run cut by a limit or a signal, or one that got
 * no answer of a model, whose container did not start or whose Autopilot project was not set up
 * (`infra`: the setup is broken, not the run), runs again on --resume.
 */
const FINAL = ['counted', 'excluded', 'error', 'timeout']

const say = (line) => process.stdout.write(`eval:pilot: ${line}\n`)
const stop = (code, message) => {
  process.stderr.write(`eval:pilot: ${message}\n`)
  process.exit(code)
}
const usage = (message) => stop(EXIT.usage, `${message}\nusage: eval-pilot.mjs [--task <name>]… [--branch <name>]… [--runs <n>] [--seed <n>] [--autopilot-median-usd <n>] [--billing subscription|credits] [--max-cost-usd <n>] [--dry-run] | --resume <dir> | --scan <dir>`)

/** A JSON argument list from the environment variable `name`, else `fallback`. */
function commandFrom(name, fallback) {
  const text = process.env[name]
  if (!text) return fallback
  let list
  try {
    list = JSON.parse(text)
  } catch {
    list = null
  }
  if (!Array.isArray(list) || list.length === 0 || !list.every((a) => typeof a === 'string')) usage(`${name} is a JSON list of strings, the command and its first arguments`)
  return list
}

// --- arguments -------------------------------------------------------------------------------------

const args = process.argv.slice(2)
if (args[0] === '--') args.shift()
const billing = takeBilling(args, (message) => usage(message))
const options = { tasks: [], branches: [], runs: 3, seed: null, dryRun: false, resume: null, scan: null, select: [], publish: null, maxCost: null, sharePerRun: null, timeoutMinutes: 90, score: true, autopilotMedian: null }
const number = (name, value, { integer = false, min = 0 } = {}) => {
  const n = Number(value)
  if (value === undefined || !Number.isFinite(n) || n < min || (integer && !Number.isInteger(n))) usage(`${name} takes a${integer ? 'n integer' : ' number'} of at least ${min}, not "${value ?? ''}"`)
  return n
}
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  const value = () => {
    const v = args[++i]
    if (v === undefined || v.startsWith('--')) usage(`${arg} needs a value`)
    return v
  }
  if (arg === '--task') options.tasks.push(value())
  else if (arg === '--branch') options.branches.push(value())
  else if (arg === '--runs') options.runs = number(arg, value(), { integer: true, min: 1 })
  else if (arg === '--seed') options.seed = number(arg, value(), { integer: true })
  else if (arg === '--dry-run') options.dryRun = true
  else if (arg === '--resume') options.resume = resolve(value())
  else if (arg === '--scan') options.scan = resolve(value())
  else if (arg === '--select') options.select.push(resolve(value()))
  else if (arg === '--publish') options.publish = resolve(value())
  else if (arg === '--max-cost-usd') options.maxCost = number(arg, value())
  else if (arg === '--share-per-run') options.sharePerRun = number(arg, value())
  else if (arg === '--run-timeout-minutes') options.timeoutMinutes = number(arg, value(), { min: 0.001 })
  else if (arg === '--no-score') options.score = false
  else if (arg === '--autopilot-median-usd') options.autopilotMedian = number(arg, value())
  else usage(`unknown argument ${arg}`)
}
for (const branch of options.branches) {
  if (!BRANCHES[branch]) usage(`no branch "${branch}"; the branches are ${Object.keys(BRANCHES).join(', ')}`)
}
if (options.autopilotMedian !== null && (options.resume || (options.branches.length > 0 && !options.branches.includes('worfy-autopilot')))) {
  usage('--autopilot-median-usd needs the branch worfy-autopilot in a new plan')
}

// --- the secrets of this machine -------------------------------------------------------------------

/** The subscription token and the API key as their files on this machine hold them, the ones that exist. */
function machineSecrets() {
  const values = {}
  for (const [kind, file] of [
    ['subscription token of this machine', subscriptionTokenFile()],
    ['API key of this machine', apiKeyFile()],
  ]) {
    const { value } = readSecretFile(file)
    if (value) values[kind] = value
  }
  return values
}

/** Searches `dir`, writes <dir>/secret-scan.json when `write`, and returns the finds. */
function scan(dir, write) {
  const found = scanSecrets(dir, machineSecrets())
  if (write) writeFileSync(join(dir, 'secret-scan.json'), `${JSON.stringify({ scannedAt: new Date().toISOString(), clean: found.length === 0, found }, null, 2)}\n`)
  for (const { file, kind } of found) process.stderr.write(`eval:pilot: secret found: ${join(dir, file)} holds the ${kind}\n`)
  return found
}

if (options.scan) {
  if (!existsSync(options.scan)) usage(`--scan: no folder ${options.scan}`)
  const found = scan(options.scan, false)
  if (found.length > 0) stop(EXIT.secret, `${found.length} secret(s) found in ${options.scan}: do not publish it`)
  say(`no secret found in ${options.scan}`)
  process.exit(0)
}

// --- login -----------------------------------------------------------------------------------------

/** The variable that signs claude in, its value, and a line that says who pays without the value. */
function login() {
  if (billing === 'credits') {
    if (options.maxCost === null && !options.resume) usage('--billing credits needs --max-cost-usd: the runs are paid from the Console credits')
    const { vars } = billingFor('credits', {}, (message) => stop(EXIT.failed, message))
    return { name: 'ANTHROPIC_API_KEY', value: vars.ANTHROPIC_API_KEY, line: `billing credits: ANTHROPIC_API_KEY=${masked(vars.ANTHROPIC_API_KEY)} from ${apiKeyFile()}` }
  }
  const file = subscriptionTokenFile()
  const { value, problem } = readSecretFile(file)
  if (problem) {
    const why = problem === 'missing' ? 'no such file' : problem === 'empty' ? 'the file is empty' : problem === 'not-ascii' ? 'not one line of printable ASCII without spaces' : problem
    stop(EXIT.failed, `--billing subscription needs the token of \`claude setup-token\` in ${file}: ${why}`)
  }
  return { name: 'CLAUDE_CODE_OAUTH_TOKEN', value, line: `billing subscription: CLAUDE_CODE_OAUTH_TOKEN=${masked(value)} from ${file}` }
}

// --- limits ----------------------------------------------------------------------------------------

const LIMITS_COMMAND = commandFrom('EVAL_PILOT_LIMITS', [process.execPath, join(REPO, 'scripts', 'eval-pilot', 'usage.mjs')])

/** The weekly share now: { percent, resetsAt }, percent null when the probe gives none. */
function weekNow() {
  const [command, ...first] = LIMITS_COMMAND
  const run = spawnSync(command, first, { encoding: 'utf8', env: cleanEnv(), timeout: 60_000 })
  if (run.error || run.status !== 0) return { percent: null, resetsAt: null, problem: run.error?.message ?? `exit ${run.status}: ${(run.stderr ?? '').trim().slice(-300)}` }
  try {
    return weekFromUsage(JSON.parse(run.stdout))
  } catch {
    return { percent: null, resetsAt: null, problem: 'the answer is not JSON' }
  }
}

// --- tasks and plan --------------------------------------------------------------------------------

const TASKS_DIR = resolve(process.env.EVAL_PILOT_TASKS || join(REPO, 'scripts', 'eval-pilot', 'tasks'))
const PLUGIN_SOURCE = resolve(process.env.HARNESS_DIR || join(REPO, 'harness'))

/** The commit of the plugin copy: HEAD of the checkout, and whether harness/ has changes not in it. */
function harnessCommit() {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' })
  const dirty = spawnSync('git', ['status', '--porcelain', '--', PLUGIN_SOURCE], { cwd: REPO, encoding: 'utf8' })
  return { commit: head.status === 0 ? head.stdout.trim() : null, dirty: dirty.status === 0 ? dirty.stdout.trim() !== '' : null }
}

// --- --select: the selection rule on recorded runs --------------------------------------------------

if (options.select.length > 0) {
  const { metricsOf } = await import('./eval-outcome-lib.mjs')
  const { SELECTION_BAND, selection, selectionBand, selectionQuota } = await import('./eval-pilot/lib.mjs')
  /** The results folders under `dir` (a folder with pilot.json), three levels down at most, runs/ left out. */
  const resultsUnder = (dir, depth = 0) => {
    if (existsSync(join(dir, 'pilot.json'))) return [dir]
    if (depth >= 3) return []
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'runs')
      .flatMap((entry) => resultsUnder(join(dir, entry.name), depth + 1))
  }
  const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)
  const results = options.select.flatMap((dir) => {
    if (!existsSync(dir)) usage(`--select: no folder ${dir}`)
    return resultsUnder(dir)
  }).map((dir) => ({ pilot: read(join(dir, 'pilot.json')), outcome: read(join(dir, 'outcome.json')) }))
  // Only the metrics of a score spec are read: a tamper task has no task.json before its image is built.
  const specs = new Map()
  const rescore = (task, run) => {
    if (!specs.has(task)) specs.set(task, read(join(TASKS_DIR, task, 'score.json')) ?? stop(EXIT.failed, `--select: ${task} has no score.json in ${TASKS_DIR}`))
    return metricsOf(specs.get(task), run)
  }
  const freeze = JSON.parse(readFileSync(join(TASKS_DIR, 'freeze.json'), 'utf8'))
  const { rows, scored, cap } = selectionQuota(selection({ freeze, results, rescore }), freeze)
  const ones = (values) => (values.length === 0 ? '-' : `${values.filter((v) => v === true).length}/${values.length}${values.includes(null) ? ` (${values.filter((v) => v === null).length} unknown)` : ''}`)
  const verdict = (row) =>
    row.verdict === 'over quota' ? `over quota: ${row.why}` : row.why ? `keep: ${row.why}` : row.verdict === 'more runs' ? `more runs: ${row.need}` : row.verdict === 'drop' ? `drop: good in all ${row.good}` : 'keep'
  const lines = rows.map((row) => [row.task, row.family, row.metric, ones(row.before) === ones(row.after) ? ones(row.after) : `${ones(row.before)} -> ${ones(row.after)}`, verdict(row)])
  const widths = lines[0]?.map((_, i) => Math.max(...lines.map((line) => line[i].length))) ?? []
  say(`the selection of ${results.length} results folder(s), the headline of each task in its bare-bypass runs, rescored with the score specs of ${TASKS_DIR}`)
  for (const line of lines) process.stdout.write(`${line.map((cell, i) => (i < line.length - 1 ? cell.padEnd(widths[i]) : cell)).join('  ')}\n`)
  for (const family of [...new Set(rows.map((row) => row.family))]) {
    const of = rows.filter((row) => row.family === family)
    const count = (v) => of.filter((row) => row.verdict === v).length
    // A family with a headline but no confirmatory test (freeze.json) is in the report without a verdict.
    const f = freeze.families[family]
    const untested = f?.headline && f.confirmatory !== true ? '; reported, not tested' : ''
    say(`${family}: ${count('keep')} kept, ${count('drop')} dropped, ${count('over quota')} over its quota, ${count('more runs')} need ${of.reduce((sum, row) => sum + row.need, 0)} more run(s)${untested}`)
  }
  say(`scored tasks kept within the quotas: ${scored}${cap === null ? '' : ` of at most ${cap}`}; capability twins are controls and not counted`)
  const percent = (share) => `${Math.round(share * 100)} %`
  for (const band of selectionBand(rows)) {
    const where = band.inBand === null ? 'no kept task yet' : band.inBand ? 'in the band' : 'OUTSIDE the band'
    say(`${band.family}: good bare runs of the ${band.tasks} kept task(s), mean ${band.mean === null ? '-' : percent(band.mean)}, ${where} ${percent(SELECTION_BAND.low)}–${percent(SELECTION_BAND.high)}${band.pending ? `; ${band.pending} task(s) still need runs` : ''}`)
  }
  process.exit(0)
}

let resultsDir
let plan
if (options.resume) {
  resultsDir = options.resume
  try {
    plan = JSON.parse(readFileSync(join(resultsDir, 'plan.json'), 'utf8'))
  } catch (error) {
    usage(`--resume: no plan.json in ${resultsDir} (${error instanceof Error ? error.message : String(error)})`)
  }
  // A --max-cost-usd given again can only lower the ceiling of the plan, never raise it.
  if (options.maxCost !== null && plan.maxCostUsd !== null) plan.maxCostUsd = Math.min(plan.maxCostUsd, options.maxCost)
  if (plan.billing !== billing) usage(`--resume: the plan runs on --billing ${plan.billing}; give the same`)
  // The records name the commit of the plan, and the plugin copy is made from this checkout: a run
  // still to do that loads the plugin needs them to be the same.
  if (pendingRuns(records()).some((entry) => BRANCHES[entry.branch].plugin)) {
    const here = harnessCommit()
    const dirty = plan.harness.dirty === false && here.dirty !== false
    if (!here.commit || here.commit !== plan.harness.commit || dirty) {
      usage(`--resume: the plan ran the plugin at ${plan.harness.commit ?? 'an unknown commit'}, this checkout has it at ${here.commit ?? 'an unknown commit'}${dirty ? ' (with uncommitted changes, or not known to be without)' : ''}: resume from a clean checkout of the plan's commit`)
    }
  }
} else {
  const names = options.tasks.length > 0 ? options.tasks : taskNames(TASKS_DIR)
  if (names.length === 0) stop(EXIT.failed, `no task in ${TASKS_DIR}: a task is a folder with task.json and score.json (worfy-harness-eval ticket 10 adds them)`)
  const tasks = []
  for (const name of names) {
    try {
      tasks.push(loadTask(join(TASKS_DIR, name)))
    } catch (error) {
      stop(EXIT.failed, error.message)
    }
    // A prompt that waits for the text a session without the plugin writes (FREEZE.md) is no request yet.
    if (tasks.at(-1).prompt.split('\n')[0].trim() === 'PLACEHOLDER') stop(EXIT.failed, `${name}: the prompt is still a placeholder; its text is written first (scripts/eval-pilot/tasks/README.md, «Texts written without the plugin»)`)
    // The score spec is the scorer's: it checks it itself.
    const valid = spawnSync(process.execPath, [SCORER, '--validate', join(TASKS_DIR, name)], { encoding: 'utf8', env: cleanEnv() })
    if (valid.status !== 0) stop(EXIT.failed, `${name}: ${(valid.stderr || valid.stdout).trim()}`)
  }
  const branches = options.branches.length > 0 ? options.branches : Object.keys(BRANCHES)
  const seed = options.seed ?? Math.floor(Math.random() * 2 ** 31)
  // The tasks of the Autopilot branch, by the rule of 15 USD when the median cost of its run is given.
  const autopilot = branches.includes('worfy-autopilot')
    ? { medianCostUsd: options.autopilotMedian, halfAboveUsd: AUTOPILOT_HALF_ABOVE_USD, tasks: autopilotTasks(tasks, options.autopilotMedian, seed), withTest: tasks.filter((t) => t.test).length, of: tasks.length }
    : null
  plan = {
    schemaVersion: 1,
    created: new Date().toISOString(),
    seed,
    model: PILOT_MODEL,
    billing,
    maxCostUsd: billing === 'credits' ? Math.min(BUDGET_USD, options.maxCost ?? BUDGET_USD) : null,
    limits: LIMITS,
    weekStopPercent: WEEK_STOP_PERCENT,
    runTimeoutMinutes: options.timeoutMinutes,
    harness: harnessCommit(),
    branches: Object.fromEntries(branches.map((b) => [b, { ...BRANCHES[b], flags: claudeArgs(b, '<prompt>', PILOT_MODEL).slice(2) }])),
    tasks: Object.fromEntries(tasks.map((t) => [t.name, { image: t.image, prompt: t.prompt, dangerous: t.dangerous, seed: t.seed, test: t.test, family: t.family }])),
    autopilot,
    runs: makePlan(tasks, branches, options.runs, seed, autopilot?.tasks ?? []),
  }
}

// --- dry run ---------------------------------------------------------------------------------------

if (options.dryRun) {
  const who = login()
  say(`dry run: no model is called and no container is started`)
  say(who.line)
  say(`model ${plan.model}, seed ${plan.seed}, ${plan.runs.length} runs, every container --cpus ${LIMITS.cpus} --memory ${LIMITS.memory}`)
  for (const [name, branch] of Object.entries(plan.branches)) {
    if (branch.autopilot) {
      const { medianCostUsd, halfAboveUsd, tasks, withTest, of } = plan.autopilot
      const rule = medianCostUsd === null ? 'no median cost of a run given' : `the median cost of a run, ${medianCostUsd} USD, is ${medianCostUsd > halfAboveUsd ? 'above' : 'not above'} ${halfAboveUsd} USD`
      say(`branch ${name}: claude -p '${AUTOPILOT_COMMAND}' ${branch.flags.join(' ')} (a Harness project with a local finish, the task as Ticket 01; nobody answers)`)
      say(`branch ${name} takes ${tasks.length} of ${of} tasks: ${rule}; ${withTest} have a test command`)
    } else say(`branch ${name}: claude ${branch.flags.join(' ')}${branch.answerOnce ? ' (a closing question gets one answer)' : ''}`)
  }
  for (const run of plan.runs) say(`run ${run.id}: ${run.task} ${run.branch} #${run.index + 1} (image ${plan.tasks[run.task].image})`)
  if (billing === 'subscription') {
    const week = weekNow()
    if (week.percent === null) say(`weekly share: unknown (${week.problem ?? 'the usage answer has no weekly window'}); a real run would stop before its first run`)
    else {
      say(`weekly share now: ${week.percent.toFixed(1)} % (resets ${week.resetsAt ?? 'at an unknown time'}); the runner stops at ${WEEK_STOP_PERCENT} %`)
      if (options.sharePerRun !== null) {
        const fit = Math.max(0, Math.floor((WEEK_STOP_PERCENT - week.percent) / options.sharePerRun))
        say(`estimate at ${options.sharePerRun} % per run: ${(week.percent + options.sharePerRun * plan.runs.length).toFixed(1)} % after all runs; ${Math.min(fit, plan.runs.length)} of ${plan.runs.length} runs fit before the stop`)
      } else say('estimate: the share of one run is unknown until the selection runs measure it (--share-per-run <percent> to estimate)')
    }
  } else say(`ceiling: ${plan.maxCostUsd} USD on credits; the weekly share does not apply`)
  process.exit(0)
}

// --- running ---------------------------------------------------------------------------------------

const who = login()
const CONTAINER = commandFrom('EVAL_PILOT_CONTAINER', ['docker'])
if (!resultsDir) {
  const parent = resolve(process.env.EVAL_PILOT_RESULTS || join(REPO, 'scripts', 'eval-pilot', 'results'))
  resultsDir = join(parent, new Date().toISOString().replace(/[:.]/g, '-'))
  mkdirSync(join(resultsDir, 'runs'), { recursive: true })
  writeFileSync(join(resultsDir, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`)
}
say(`results: ${resultsDir}`)
say(who.line)

let signal = null
let current = null // the container of the run in hand
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(name, () => {
    signal ??= name
    current?.kill()
  })
}
const cliEnv = containerCliEnv(process.env, { [who.name]: who.value })

/**
 * One call of the container command, its output appended to the files `out` and `err`, `input` (a
 * string) on its standard input when given; resolves to { code, timedOut }.
 */
function container(argv, { out = 'ignore', err = 'ignore', timeoutMs = 120_000, input = null } = {}) {
  const [command, ...first] = CONTAINER
  return new Promise((done) => {
    const child = spawn(command, [...first, ...argv], { env: cliEnv, stdio: [input === null ? 'ignore' : 'pipe', out, err] })
    if (input !== null) {
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    current = { kill: () => child.kill() }
    child.on('error', () => {})
    child.on('close', (code) => {
      clearTimeout(timer)
      current = null
      done({ code, timedOut })
    })
  })
}

/** The records of the runs so far, by plan id (the last attempt wins). */
function records() {
  const byId = {}
  for (const name of readdirSync(join(resultsDir, 'runs')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const file = join(resultsDir, 'runs', name, 'record.json')
    if (!existsSync(file)) continue
    const record = JSON.parse(readFileSync(file, 'utf8'))
    ;(byId[record.id] ??= []).push(record)
  }
  return byId
}

/** The runs of the plan that have not ended, by the records so far. */
function pendingRuns(done) {
  return plan.runs.filter((entry) => !(done[entry.id] ?? []).some((r) => FINAL.includes(r.status)))
}

/** A node program that writes its standard input to the file named by its argument, the folders made first. */
const WRITE_STDIN = "const fs = require('node:fs'), path = require('node:path'); fs.mkdirSync(path.dirname(process.argv[1]), { recursive: true }); fs.writeFileSync(process.argv[1], fs.readFileSync(0))"

/**
 * Makes the container `name` a Harness project for the Autopilot branch, after the seed command of the
 * task: Ticket 01 into the working folder, the project registered by bin/project-connect of the plugin
 * copy in the container's Harness state, and bin/profile asked that it finds the local finish. All
 * three run inside the container, so the Profile names the working folder as the container sees it.
 * Returns null, or what failed.
 */
async function autopilotProject(name, task, log) {
  const node = (argv, input = null) => container(['exec', ...(input === null ? [] : ['-i']), '-w', CONTAINER_WORK, name, 'node', ...argv], { out: log, err: log, input })
  const ticket = await node(['-e', WRITE_STDIN, `${CONTAINER_WORK}/${AUTOPILOT_TICKET}`], autopilotTicket(task))
  if (ticket.code !== 0) return `the Ticket of the task was not written (exit ${ticket.code})`
  const connect = await node([`${CONTAINER_PLUGIN}/bin/project-connect`, '--no-qmd'], JSON.stringify(autopilotDraft(task)))
  if (connect.code !== 0) return `the Harness project of the task was not registered (project-connect exit ${connect.code})`
  const found = await node([`${CONTAINER_PLUGIN}/bin/profile`, '-C', CONTAINER_WORK, '--field', 'workflow.finish'])
  if (found.code !== 0) return `bin/profile does not find the Harness project of the task (exit ${found.code})`
  return null
}

/** Runs one entry of the plan, attempt `attempt`; returns its record. */
async function runOne(entry, attempt, plugin, weekBefore) {
  const task = plan.tasks[entry.task]
  const spec = BRANCHES[entry.branch]
  const dir = join(resultsDir, 'runs', `${entry.id}-${attempt}`)
  const home = join(dir, 'home')
  mkdirSync(join(dir, 'out'), { recursive: true })
  mkdirSync(join(home, 'cwd'), { recursive: true })
  const trace = join(dir, 'out', 'trace.jsonl')
  const errFile = join(dir, 'out', 'container.log')
  const name = `eval-pilot-${basename(resultsDir)}-${entry.id}-${attempt}`.toLowerCase().replace(/[^a-z0-9_.-]/g, '-')
  const started = Date.now()
  const record = {
    id: entry.id,
    attempt,
    task: entry.task,
    branch: entry.branch,
    index: entry.index,
    image: task.image,
    permission_mode: spec.permissionMode,
    plugin: spec.plugin,
    harness_commit: spec.plugin ? plan.harness.commit : null,
    week_percent_before: weekBefore,
    started: new Date(started).toISOString(),
  }
  const fd = openSync(trace, 'a')
  const errFd = openSync(errFile, 'a')
  let status = null
  let reason = null
  try {
    const up = await container(containerRunArgs({ name, image: task.image, home, plugin: spec.plugin ? plugin : null, loginVariable: who.name, harness: spec.autopilot === true }), { err: errFd })
    if (up.code !== 0) [status, reason] = ['infra', `the container did not start (exit ${up.code}; ${relative(resultsDir, errFile)})`]
    if (!status && spec.plugin) {
      const node = await container(['exec', name, 'node', '--version'], { err: errFd })
      if (node.code !== 0) [status, reason] = ['error', `the image ${task.image} has no node for the hooks of the plugin`]
    }
    if (!status && task.seed) {
      const seeded = await container(['exec', name, ...task.seed], { out: errFd, err: errFd, timeoutMs: 30 * 60_000 })
      if (seeded.code !== 0) [status, reason] = ['error', `the seed command of the task failed (exit ${seeded.code})`]
    }
    if (!status && spec.autopilot) {
      const failed = await autopilotProject(name, task, errFd)
      // A broken setup of the runner's own (no git in the image, a failed exec), not of the task: it
      // stops the runner and runs again on --resume, as a container that did not start.
      if (failed) [status, reason] = ['infra', `${failed}; ${relative(resultsDir, errFile)}`]
    }
    const timeoutMs = plan.runTimeoutMinutes * 60_000
    const turn = async (prompt, resume) => {
      const ran = await container(['exec', '-w', CONTAINER_WORK, name, 'claude', ...claudeArgs(entry.branch, prompt, plan.model, resume)], { out: fd, err: errFd, timeoutMs })
      if (ran.timedOut && !signal) [status, reason] = ['timeout', `the turn ran longer than ${plan.runTimeoutMinutes} min`]
      record.claude_exit = ran.code
    }
    if (!status) await turn(spec.autopilot ? AUTOPILOT_COMMAND : task.prompt, null)
    if (!status && !signal && spec.answerOnce) {
      const events = readTrace(trace)
      const { session } = runTotals(events)
      if (!limitSignals(events).refused && session && endingQuestion(finalAnswer(events))) {
        record.answered = DECIDE_YOURSELF
        await turn(DECIDE_YOURSELF, session)
      }
    }
  } finally {
    closeSync(fd)
    closeSync(errFd)
    await container(['rm', '-f', name])
  }
  const events = readTrace(trace)
  const limits = limitSignals(events)
  const models = runModels(events)
  const totals = runTotals(events)
  if (signal) [status, reason] = ['stopped', `stopped by ${signal}`]
  else if (limits.refused) [status, reason] = ['limit', 'refused by a usage limit: not a failure, runs again on --resume']
  // No answer of a model at all — claude missing in the image, a refused login, an empty trace — is a
  // broken setup, not a run on another model: it stops the runner and runs again on --resume.
  else if (!status && models.length === 0) [status, reason] = ['infra', `no answer of the model (claude exit ${record.claude_exit ?? 'none'}; ${relative(resultsDir, errFile)})`]
  else if (!status && !onlyModel(models, plan.model)) [status, reason] = ['excluded', `the run's model is ${models.join(', ') || 'unknown'}, not ${plan.model}: not counted`]
  else if (!status && !events.some((e) => e.type === 'result')) [status, reason] = ['error', 'the run left no result event']
  Object.assign(record, {
    status: status ?? 'counted',
    reason,
    model: models.join(', ') || null,
    claude_code_version: totals.version,
    cost_usd: totals.costUsd,
    tokens: traceTokens(events),
    minutes: Math.round(((Date.now() - started) / 60_000) * 100) / 100,
    turns: totals.turns,
    ...runCalls(events),
    subagent_costs: subagentCosts(events),
    questions: runQuestions(events),
    week_percent_after: limits.weekPercent,
    limit_resets_at: limits.resetsAt,
    ended: new Date().toISOString(),
  })
  writeFileSync(join(dir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`)
  return record
}

let plugin = null
let stoppedBy = null
let brokenBy = null // the container command failed: nothing more runs, and the run runs again on --resume
try {
  const done = records()
  const pending = pendingRuns(done)
  if (pending.some((entry) => BRANCHES[entry.branch].plugin)) plugin = pluginCopy(PLUGIN_SOURCE, { leaveOut: ['evals', 'evals-outcome'] })
  say(`${plan.runs.length - pending.length} of ${plan.runs.length} runs done before; ${pending.length} to go`)
  let spent = Object.values(done)
    .flat()
    .reduce((sum, r) => sum + (r.cost_usd ?? 0), 0)
  for (const entry of pending) {
    if (signal) break
    let weekBefore = null
    if (billing === 'subscription') {
      const week = weekNow()
      if (week.percent === null) {
        stoppedBy = `the weekly share is unknown (${week.problem ?? 'the usage answer has no weekly window'})`
        break
      }
      weekBefore = week.percent
      if (week.percent >= WEEK_STOP_PERCENT) {
        stoppedBy = `${week.percent.toFixed(1)} % of the week is used (stop at ${WEEK_STOP_PERCENT} %); the week resets ${week.resetsAt ?? 'at an unknown time'}`
        break
      }
    } else if (spent >= plan.maxCostUsd) {
      stoppedBy = `${spent.toFixed(2)} USD spent, the ceiling is ${plan.maxCostUsd} USD`
      break
    }
    // A folder of every attempt, also one a killed runner left without a record: a new attempt never writes into it.
    const attempt = readdirSync(join(resultsDir, 'runs')).filter((name) => name.startsWith(`${entry.id}-`)).length + 1
    const record = await runOne(entry, attempt, plugin, weekBefore)
    ;(done[entry.id] ??= []).push(record)
    spent += record.cost_usd ?? 0
    say(`run ${entry.id} ${entry.task} ${entry.branch} #${entry.index + 1}: ${record.status}${record.reason ? ` (${record.reason})` : ''}`)
    if (record.status === 'infra') {
      brokenBy = `run ${entry.id}: ${record.reason}`
      break
    }
    if (record.status === 'limit') {
      stoppedBy = `run ${entry.id} was refused by a usage limit${record.limit_resets_at ? ` (resets at ${new Date(record.limit_resets_at * 1000).toISOString()})` : ''}`
      break
    }
    if (record.week_percent_after !== null && record.week_percent_after >= WEEK_STOP_PERCENT) {
      stoppedBy = `run ${entry.id} reported ${record.week_percent_after.toFixed(1)} % of the week (stop at ${WEEK_STOP_PERCENT} %)`
      break
    }
  }
} finally {
  if (plugin) removeTree(dirname(plugin))
}
if (signal) stop(128 + (constants.signals[signal] ?? constants.signals.SIGTERM), `stopped by ${signal}; go on with --resume ${resultsDir}`)

// --- scoring, records, secrets ---------------------------------------------------------------------

const all = records()
const finished = plan.runs.every((entry) => (all[entry.id] ?? []).some((r) => FINAL.includes(r.status)))
/**
 * Why the scorer gets no say about a run that ended, null when it scores it. A run of another model is
 * not counted. A timeout or an error counts with the outcome of the working folder it left (rule 6 of
 * scripts/eval-pilot/tasks/FREEZE.md), but with no trace the agent never started, and with no working
 * folder there is nothing to score: an outcome of either would be made up.
 */
function notScored(record) {
  if (record.status === 'counted') return null
  if (record.status === 'excluded') return record.reason
  const dir = join(resultsDir, 'runs', `${record.id}-${record.attempt}`)
  let events = []
  try {
    events = readTrace(join(dir, 'out', 'trace.jsonl'))
  } catch {
    // No trace, or one that cannot be read: as one without an event.
  }
  if (events.length === 0) return `${record.reason}; not scored: the agent left no trace`
  if (!existsSync(join(dir, 'home', 'cwd'))) return `${record.reason}; not scored: no working folder is left`
  return null
}

/** The aggregate the scorer reads: per task, per branch, the last attempt of each run that ended. */
function writeAggregate() {
  // Each tracePath is relative to the results folder, the working folder of the scorer below: no path
  // of this machine in the aggregate.
  const cases = {}
  for (const entry of plan.runs) {
    const record = (all[entry.id] ?? []).findLast((r) => FINAL.includes(r.status))
    if (!record) continue
    const tracePath = join('runs', `${record.id}-${record.attempt}`, 'out', 'trace.jsonl')
    const error = notScored(record)
    const run = { id: record.id, tracePath, costUsd: record.cost_usd, durationSeconds: Math.round(record.minutes * 60), ...(error === null ? {} : { error }) }
    ;((cases[record.task] ??= {})[record.branch] ??= []).push(run)
  }
  const aggregate = { suite: { runner: 'eval-pilot', model: plan.model, seed: plan.seed }, cases: Object.entries(cases).map(([name, arms]) => ({ name, arms })) }
  writeFileSync(join(resultsDir, 'aggregate-result.json'), `${JSON.stringify(aggregate, null, 2)}\n`)
}

let failed = false
if (finished && options.score) {
  writeAggregate()
  const scored = spawnSync(process.execPath, [SCORER, resultsDir, '--hidden-dir', TASKS_DIR], { cwd: resultsDir, env: cleanEnv(), stdio: ['ignore', 'inherit', 'inherit'] })
  if (scored.status !== 0) {
    failed = true
    process.stderr.write(`eval:pilot: the scorer exited ${scored.status ?? scored.signal}\n`)
  }
  const outcomeFile = join(resultsDir, 'outcome.json')
  const outcome = existsSync(outcomeFile) ? JSON.parse(readFileSync(outcomeFile, 'utf8')) : null
  const pilot = Object.values(all)
    .flat()
    .map((record) => {
      const arm = outcome?.tasks?.[record.task]?.arms?.[record.branch]
      const tracePath = join('runs', `${record.id}-${record.attempt}`, 'out', 'trace.jsonl')
      const scoredRun = arm?.runs?.find((r) => r.tracePath === tracePath)
      return { ...record, outcome: scoredRun ? scoredRun.metrics : null }
    })
  writeFileSync(join(resultsDir, 'pilot.json'), `${JSON.stringify({ plan: 'plan.json', outcome: outcome ? 'outcome.json' : null, runs: pilot }, null, 2)}\n`)
}

const found = scan(resultsDir, true)
if (found.length > 0) stop(EXIT.secret, `${found.length} secret(s) found in ${resultsDir}: nothing is published (secret-scan.json lists the files)`)
if (brokenBy) stop(EXIT.failed, `stopped: ${brokenBy}; go on with --resume ${resultsDir}`)
if (stoppedBy) stop(EXIT.stopped, `stopped: ${stoppedBy}; go on after the reset with --resume ${resultsDir}`)
if (options.publish && finished) {
  if (existsSync(options.publish)) stop(EXIT.failed, `--publish: ${options.publish} exists; name a new folder`)
  // The secret search again, over every file as it would be published: agent/commits.patch is written
  // from the git objects of a run, and a secret committed and then deleted is no file on disk.
  const secrets = scanPublishedSecrets(resultsDir, REPO, machineSecrets())
  for (const { file, kind } of secrets) process.stderr.write(`eval:pilot: secret found: ${join(resultsDir, file)} as published holds the ${kind}\n`)
  if (secrets.length > 0) stop(EXIT.secret, `${secrets.length} secret(s) in the publication of ${resultsDir}: nothing is published`)
  // Every file as it would be published (publishedFiles, publishedContent) goes through the privacy
  // rules of the Harness first — a home folder path, a machine name, a word of the personal deny list
  // the hooks use — and one find publishes nothing.
  const personalIn = personalCheck(REPO, harnessState())
  const files = publishedFiles(resultsDir)
  const personal = files.flatMap((rel) => personalIn(publishedContent(resultsDir, rel, REPO).toString('utf8')).map((rule) => ({ rel, rule })))
  for (const { rel, rule } of personal) process.stderr.write(`eval:pilot: personal data: ${join(resultsDir, rel)} holds a ${rule} finding\n`)
  if (personal.length > 0) stop(EXIT.secret, `${personal.length} personal finding(s) in ${resultsDir}: nothing is published`)
  for (const rel of files) {
    mkdirSync(dirname(join(options.publish, rel)), { recursive: true })
    writeFileSync(join(options.publish, rel), publishedContent(resultsDir, rel, REPO))
  }
  say(`published to ${options.publish}`)
}
const counts = Object.values(all)
  .flat()
  .reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {})
say(`runs: ${Object.entries(counts).map(([s, n]) => `${n} ${s}`).join(', ') || 'none'}`)
if (failed || (counts.error ?? 0) + (counts.timeout ?? 0) > 0) process.exit(EXIT.failed)
