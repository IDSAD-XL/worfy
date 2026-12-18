#!/usr/bin/env node
// pnpm eval:review -- --variant <name>=<git ref>[:<depth>] … [--pr <N>…] [--labels <file>] [--brief <file>]
//                     [--snapshot head|base] --max-cost-usd <usd> [--max-run-usd <usd>] [--seed <n>] [--dry-run] [--out <dir>]
//
// The stand of the Reviewer experiment (worfy-adaptive-rules ticket 01): one Reviewer of a variant of
// the Harness on a historical snapshot of each PR of the sample, its findings matched against the
// known product defects of that PR, with tokens, cost and time.
//
// A variant is the harness/ folder of <git ref> (`git archive`), given to `claude -p --plugin-dir`, and
// the depth of its brief (low, medium or high; medium by default). The control is the variant named
// `control`, else the first one given. A snapshot is `git worktree add --detach` of the reviewed head
// of the PR (field `head` of --labels), or of its base under --snapshot base (field `base`), with
// `pnpm install --frozen-lockfile --prefer-offline` once; a failed install marks the runs of that
// snapshot `env-failed`, and they count for nothing. A PR without that SHA is skipped with the reason.
// One run is one `claude -p --output-format json` in the snapshot (scripts/eval-review/lib.mjs,
// claudeArgs): the brief launches one `worfy:reviewer` with the lens of correctness and the depth of
// the variant on the diff <base>..<head>; --brief <file> replaces it with the text of the file, with
// <pr>, <base>, <head>, <worktree> and <depth> put in, and then the answer is kept, not scored. The
// runs go in an order shuffled with --seed, the variants mixed.
//
// The sample is scripts/eval-review/sample.json: 40 PR numbers and the known product defect of each
// PR that has one, as path:line. --labels has the same shape plus head, base and the full list of
// findings of each PR, and its fields replace those of the sample; it lives outside the repository.
//
// Money. Every run is paid on the subscription and is the Orchestrator's to start, a --dry-run
// first. --max-cost-usd is required, a plain decimal above 0 and at most 300 USD. Before each run
// the stand adds the dearest run so far to what is spent; when that passes the limit it stops before
// the run and says what is left. Each call gets --max-budget-usd, the lower of what is left and
// --max-run-usd (3 USD by default, never above --max-cost-usd); a claude whose --help does not list
// that flag runs nothing. A run whose answer names no cost (killed at the timeout, crashed) is counted
// at that cap, a run with an error answer (a crash may report a zeroed cost; a run stopped by its cap,
// subtype error_max_budget_usd, is an `error` whose reason names the subtype) at no less than the cap,
// and two such runs in a row stop the stand with exit 1. Before each run it asks the
// plan's usage as the pilot does (scripts/eval-pilot/usage.mjs; EVAL_REVIEW_LIMITS replaces it with a
// JSON argument list) and stops when the weekly share is unknown or at 80 %. With CI in the
// environment a run is refused.
//
// What a run can reach. claude runs on the host, in bypassPermissions, with the real HOME (its
// sign-in). It gets no ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, GH_TOKEN or GITHUB_TOKEN; HARNESS_HOME
// is a folder of the run with a copy of the registry and the profiles only, with `github` null, so the
// hooks of the variant's plugin write there and harness/hooks/gh-token-env.mjs finds no account to
// take a token for (gh would find one in the system keyring); GH_CONFIG_DIR is an empty folder;
// `remote.origin.pushurl` is a path that is no repository (GIT_CONFIG_COUNT);
// `git push` and `gh` are disallowed tools; --no-session-persistence when `claude --help` lists it.
//
// --dry-run prints each exact `claude` command with its folder, the number of runs, the limit, the
// cap of a run and the ceiling; it creates no folder or worktree, calls no claude and reaches no
// network. It exits 0, or 1 when a snapshot SHA is not a commit of the repository (a run refuses then).
//
// The run folder is --out (a new folder; <tmp>/eval-review-<time> by default): variants/, snapshots/,
// work/ (the HARNESS_HOME and GH_CONFIG_DIR of each run) and runs/<id>/ with the raw answer, and
// results.json, written after every run — per PR and variant the known defects found and missed, the
// new findings, tokens, cost, time and exit code; per variant the share of the known defects the
// control found that it found too, a line `stop: <variant>` for a variant that lost more than one of
// every ten, and a line `incomplete: <variant> <n>` for one whose failed runs left PRs with known
// defects out of that count (summarize of scripts/eval-review/lib.mjs). The snapshots, the variant
// copies and work/ are removed at the end, after a failure too; the results stay.
//
// The tests replace `claude` (EVAL_REVIEW_CLAUDE: a path, or a JSON argument list), the repository of
// the refs and snapshots (EVAL_REVIEW_REPO) and the install command (EVAL_REVIEW_INSTALL, a JSON list).
//
// Exit code: 0 — done; 1 — the setup is wrong, a run failed or was env-failed, a variant is
// incomplete, or two runs in a row named no cost; 2 — usage, or a run in CI; 3 — stopped by the
// budget or a plan limit; 128 + the signal number — stopped by a signal.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { weekFromUsage, weekStopHolds, WEEK_STOP_PERCENT } from './eval-pilot/lib.mjs'
import {
  budgetAllows,
  CALL_BUDGET_FLAG,
  claudeArgs,
  controlOf,
  COST_CEILING_USD,
  defaultBrief,
  DEFAULT_RUN_USD,
  fillBrief,
  makeRuns,
  mergeLabels,
  NO_PERSISTENCE_FLAG,
  parseCost,
  parseVariant,
  readAnswer,
  runEnv,
  scoreAnswer,
  SNAPSHOTS,
  summarize,
} from './eval-review/lib.mjs'
import { claudeBinary, cleanEnv, harnessState, PILOT_MODEL, runClaude } from './eval-run-env.mjs'
import { removeTree } from './remove-tree.mjs'

const SELF = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(process.env.EVAL_REVIEW_REPO || SELF)
const SAMPLE = join(SELF, 'scripts', 'eval-review', 'sample.json')
const EXIT = { failed: 1, usage: 2, stopped: 3 }
/** How long one run may take before it is ended and counted as a timeout. */
const RUN_TIMEOUT_MS = 60 * 60_000
const INSTALL_TIMEOUT_MS = 20 * 60_000

const say = (line) => process.stdout.write(`eval:review: ${line}\n`)
const stop = (code, message) => {
  process.stderr.write(`eval:review: ${message}\n`)
  process.exit(code)
}
const usage = (message) =>
  stop(
    EXIT.usage,
    `${message}\nusage: eval-review.mjs --variant <name>=<git ref>[:<depth>] … [--pr <N>…] [--labels <file>] [--brief <file>] [--snapshot head|base] --max-cost-usd <usd> [--max-run-usd <usd>] [--seed <n>] [--dry-run] [--out <dir>]`,
  )

/** A command from the environment variable `name`: a JSON list of strings, or (`path`) one path; else `fallback`. */
function commandFrom(name, fallback, { path = false } = {}) {
  const text = process.env[name]
  if (!text) return fallback
  if (path && !text.trimStart().startsWith('[')) return [text]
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
const options = { variants: [], prs: [], labels: null, brief: null, snapshot: 'head', costs: [], seed: null, dryRun: false, out: null }
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  const value = () => {
    const v = args[++i]
    if (v === undefined || v.startsWith('--')) usage(`${arg} needs a value`)
    return v
  }
  if (arg === '--variant') {
    const variant = parseVariant(value())
    if (variant.error) usage(variant.error)
    options.variants.push(variant)
  } else if (arg === '--pr') {
    const text = value()
    if (!/^\d+$/.test(text)) usage(`--pr takes a PR number, not "${text}"`)
    options.prs.push(Number(text))
  } else if (arg === '--labels') options.labels = resolve(value())
  else if (arg === '--brief') options.brief = resolve(value())
  else if (arg === '--snapshot') options.snapshot = value()
  else if (arg === '--max-cost-usd') options.costs.push(args[i + 1] === undefined || args[i + 1].startsWith('--') ? '' : args[++i])
  else if (arg.startsWith('--max-cost-usd=')) options.costs.push(arg.slice('--max-cost-usd='.length))
  else if (arg === '--max-run-usd') {
    if (options.runCap !== undefined) usage('--max-run-usd is given twice; give it once')
    const text = value()
    options.runCap = parseCost(text)
    if (options.runCap === null) usage(`--max-run-usd takes a plain decimal above 0 and at most ${COST_CEILING_USD}, not "${text}"`)
  } else if (arg === '--seed') {
    const text = value()
    if (!/^\d+$/.test(text)) usage(`--seed takes a whole number, not "${text}"`)
    options.seed = Number(text)
  } else if (arg === '--dry-run') options.dryRun = true
  else if (arg === '--out') options.out = resolve(value())
  else usage(`unknown argument ${arg}`)
}
if (options.costs.length === 0) usage(`--max-cost-usd <usd> is required: every run is paid`)
if (options.costs.length > 1) usage(`--max-cost-usd is given ${options.costs.length} times; give it once`)
const limitUsd = parseCost(options.costs[0])
if (limitUsd === null) usage(`--max-cost-usd takes a plain decimal above 0 and at most ${COST_CEILING_USD}, not "${options.costs[0]}"`)
if (options.runCap !== undefined && options.runCap > limitUsd) usage(`--max-run-usd ${options.runCap} is above --max-cost-usd ${limitUsd}`)
/** The cap of one run: --max-run-usd, else DEFAULT_RUN_USD, never above the limit. */
const runCapUsd = options.runCap ?? Math.min(DEFAULT_RUN_USD, limitUsd)
if (options.variants.length === 0) usage('give at least one --variant')
const names = options.variants.map((v) => v.name)
if (new Set(names).size !== names.length) usage('two variants have the same name')
if (!SNAPSHOTS.includes(options.snapshot)) usage(`--snapshot takes ${SNAPSHOTS.join(' or ')}, not "${options.snapshot}"`)
if (!options.dryRun && process.env.CI !== undefined) usage('CI is in the environment: the stand makes paid calls and never runs in CI (a --dry-run does)')

// --- sample, labels, brief -------------------------------------------------------------------------

const readJson = (file, what) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return usage(`${what} ${file} cannot be read as JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}
let prs
try {
  prs = mergeLabels(readJson(SAMPLE, 'the sample'), options.labels ? readJson(options.labels, '--labels') : null)
} catch (error) {
  usage(`the sample or --labels is malformed: ${error instanceof Error ? error.message : String(error)}`)
}
const briefText = options.brief === null ? null : (() => {
  try {
    return readFileSync(options.brief, 'utf8')
  } catch (error) {
    return usage(`--brief ${options.brief} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
})()
for (const pr of options.prs) if (!prs.has(pr)) usage(`PR ${pr} is neither in the sample nor in --labels`)
const chosen = options.prs.length > 0 ? [...new Set(options.prs)] : [...prs.keys()].sort((a, b) => a - b)

// --- the repository of the refs and snapshots ------------------------------------------------------

const git = (gitArgs, extra = {}) => spawnSync('git', ['-C', REPO, ...gitArgs], { encoding: 'utf8', env: cleanEnv(), ...extra })
for (const variant of options.variants) {
  const run = git(['rev-parse', '--verify', '--quiet', `${variant.ref}^{commit}`])
  if (run.status !== 0) stop(EXIT.failed, `variant ${variant.name}: ${variant.ref} names no commit of ${REPO}`)
  variant.sha = run.stdout.trim()
  if (git(['cat-file', '-e', `${variant.sha}:harness/.claude-plugin/plugin.json`]).status !== 0) stop(EXIT.failed, `variant ${variant.name}: ${variant.ref} has no harness/.claude-plugin/plugin.json`)
}

const control = controlOf(options.variants)
const seed = options.seed ?? Date.now() % 2 ** 31
const runDir = options.out ?? join(tmpdir(), `eval-review-${new Date().toISOString().replace(/[:.]/g, '-')}`)
if (existsSync(runDir) && readdirSync(runDir).length > 0) usage(`--out ${runDir} is not empty: give a new folder`)
const pluginOf = (variant) => join(runDir, 'variants', variant.name, 'harness')

// Which PRs run: those with the SHA of their snapshot, and with the base and head the default brief names.
const skipped = []
const snapshots = new Map()
for (const pr of chosen) {
  const entry = prs.get(pr)
  const sha = entry[options.snapshot]
  const needs = briefText === null ? ['head', 'base'] : [options.snapshot]
  const lacking = needs.filter((field) => !entry[field])
  if (lacking.length > 0) {
    skipped.push({ pr, reason: `no ${lacking.join(' or ')} SHA in the labels` })
    continue
  }
  snapshots.set(pr, { sha, dir: join(runDir, 'snapshots', `${pr}-${options.snapshot}-${sha}`), ready: null })
}
// A SHA this repository does not have would make every run of its PR `env-failed`: named here, before any run.
const missing = [...snapshots].filter(([, s]) => git(['cat-file', '-e', `${s.sha}^{commit}`]).status !== 0).map(([pr, s]) => ({ pr, sha: s.sha }))
const runs = makeRuns([...snapshots.keys()], options.variants, seed)
const variantOf = (name) => options.variants.find((v) => v.name === name)

/** The brief of one run. */
function briefOf(entry) {
  const pr = prs.get(entry.pr)
  const snapshot = snapshots.get(entry.pr)
  const values = { pr: entry.pr, base: pr.base, head: pr.head, worktree: snapshot.dir, depth: variantOf(entry.variant).depth }
  return briefText === null ? defaultBrief({ ...values, snapshot: snapshot.sha }) : fillBrief(briefText, values)
}

const CLAUDE = commandFrom('EVAL_REVIEW_CLAUDE', null, { path: true }) ?? [claudeBinary(SELF, (message) => stop(EXIT.failed, message))]
/** Starts claude with `extra` arguments; a single path goes through runClaude (a `.mjs` stand-in on Windows). */
const startClaude = (extra, options) => (CLAUDE.length === 1 ? runClaude(CLAUDE[0], extra, options) : spawnSync(CLAUDE[0], [...CLAUDE.slice(1), ...extra], options))

say(`${options.dryRun ? 'dry run: nothing is created and claude is not called; ' : ''}run folder ${runDir}`)
say(`model ${PILOT_MODEL}; control ${control}; seed ${seed}; snapshot ${options.snapshot}; brief ${options.brief ?? 'the default one (scripts/eval-review/lib.mjs, defaultBrief)'}`)
for (const v of options.variants) say(`variant ${v.name}: ${v.ref} (${v.sha}), depth ${v.depth}, plugin ${pluginOf(v)}`)
for (const { pr, reason } of skipped) say(`skip PR ${pr}: ${reason}`)
for (const [pr, s] of snapshots) say(`snapshot PR ${pr}: ${options.snapshot} ${s.sha} in ${s.dir}`)
for (const { pr, sha } of missing) say(`missing SHA of PR ${pr}: ${sha} is not a commit of ${REPO}`)

/** The folders of one run outside the snapshot: the Harness state copy, the empty gh configuration, the push URL that goes nowhere. */
const workOf = (entry) => {
  const dir = join(runDir, 'work', entry.id)
  return { dir, harnessHome: join(dir, 'harness'), ghConfigDir: join(dir, 'gh'), pushUrl: join(dir, 'no-push-remote') }
}

if (options.dryRun) {
  for (const entry of runs) {
    const snapshot = snapshots.get(entry.pr)
    const command = [...CLAUDE, ...claudeArgs({ brief: briefOf(entry), pluginDir: pluginOf(variantOf(entry.variant)), capUsd: runCapUsd })]
    say(`run ${entry.id} PR ${entry.pr} variant ${entry.variant} in ${snapshot.dir}: ${JSON.stringify(command)}`)
  }
  say(`per call: ${CALL_BUDGET_FLAG} is the lower of ${runCapUsd} USD and what is left of the limit; ${NO_PERSISTENCE_FLAG} when \`claude --help\` lists it (not asked in a dry run)`)
  say(`child environment of run <id>: HARNESS_HOME ${workOf({ id: '<id>' }).harnessHome} (a copy of the registry and the profiles), GH_CONFIG_DIR empty, remote.origin.pushurl ${workOf({ id: '<id>' }).pushUrl}`)
  say(`${runs.length} runs; limit ${limitUsd} USD; per run ${runCapUsd} USD; ceiling ${COST_CEILING_USD} USD`)
  if (missing.length > 0) stop(EXIT.failed, `${missing.length} snapshot SHA(s) missing; fetch them or leave their PRs out`)
  process.exit(0)
}
if (missing.length > 0) stop(EXIT.failed, `${missing.length} snapshot SHA(s) missing; fetch them or leave their PRs out: nothing was run`)

// --- the run ---------------------------------------------------------------------------------------

const LIMITS_COMMAND = commandFrom('EVAL_REVIEW_LIMITS', [process.execPath, join(SELF, 'scripts', 'eval-pilot', 'usage.mjs')])
const INSTALL_COMMAND = commandFrom('EVAL_REVIEW_INSTALL', ['pnpm', 'install', '--frozen-lockfile', '--prefer-offline'])

/** The weekly share now: { percent, resetsAt, problem? }, percent null when the probe gives none. */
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

/** The variant's copy of harness/ at its commit, without `dependencies` in plugin.json (as pluginCopy of eval-run-env.mjs). */
function copyVariant(variant) {
  const dir = dirname(pluginOf(variant))
  mkdirSync(dir, { recursive: true })
  const tar = join(dir, 'harness.tar')
  const archive = git(['archive', '--format=tar', '-o', tar, variant.sha, 'harness'])
  if (archive.status !== 0) throw new Error(`variant ${variant.name}: git archive failed: ${archive.stderr.trim()}`)
  // A name relative to the folder: GNU tar (Git for Windows) reads `C:` of an absolute path as a remote host.
  const unpack = spawnSync('tar', ['-xf', 'harness.tar'], { cwd: dir, encoding: 'utf8' })
  if (unpack.error || unpack.status !== 0) throw new Error(`variant ${variant.name}: tar failed: ${unpack.error?.message ?? unpack.stderr.trim()}`)
  removeTree(tar)
  const manifestPath = join(pluginOf(variant), '.claude-plugin', 'plugin.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  delete manifest.dependencies
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

/** The snapshot of `pr`, made on its first run: { ok: true } or { ok: false, reason } for the runs of an env failure. */
function snapshotReady(pr) {
  const snapshot = snapshots.get(pr)
  if (snapshot.ready) return snapshot.ready
  const add = git(['worktree', 'add', '--detach', snapshot.dir, snapshot.sha])
  if (add.status !== 0) return (snapshot.ready = { ok: false, reason: `git worktree add failed: ${add.stderr.trim().slice(-300)}` })
  snapshot.added = true
  const [command, ...first] = INSTALL_COMMAND
  const install = spawnSync(command, first, { cwd: snapshot.dir, encoding: 'utf8', env: cleanEnv(), timeout: INSTALL_TIMEOUT_MS, shell: process.platform === 'win32' && !process.env.EVAL_REVIEW_INSTALL })
  if (install.error || install.status !== 0) {
    return (snapshot.ready = { ok: false, reason: `install failed: ${install.error?.message ?? `exit ${install.status}: ${(install.stderr ?? '').trim().slice(-300)}`}` })
  }
  return (snapshot.ready = { ok: true })
}

/** Removes the worktree of `pr` when it was made. */
function dropSnapshot(pr) {
  const snapshot = snapshots.get(pr)
  if (!snapshot.added) return
  snapshot.added = false
  if (git(['worktree', 'remove', '--force', snapshot.dir]).status !== 0) {
    removeTree(snapshot.dir)
    git(['worktree', 'prune'])
  }
}

let signal = null
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => (signal = name))

const records = []
const results = {
  stand: 'eval-review',
  started_at: new Date().toISOString(),
  model: PILOT_MODEL,
  seed,
  snapshot: options.snapshot,
  brief: options.brief ?? 'default',
  control,
  max_cost_usd: limitUsd,
  ceiling_usd: COST_CEILING_USD,
  variants: options.variants.map(({ name, ref, sha, depth }) => ({ name, ref, sha, depth })),
  skipped,
  runs: records,
  spent_usd: 0,
  remaining_usd: limitUsd,
  max_run_usd: runCapUsd,
  stopped: null,
  summary: null,
  stop: [],
  incomplete: [],
}
const write = () => {
  // A brief of --brief is not scored: its runs keep the answer, tokens, cost and exit code only.
  if (briefText === null) {
    const summary = summarize(records, options.variants, control)
    results.summary = summary.variants
    results.stop = summary.stop
    results.incomplete = summary.incomplete
  }
  writeFileSync(join(runDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
}

/**
 * The Harness state of one run: the registry (gate/config.json), user.json and the files at the top
 * of each profile folder of the real state, so the Reviewer finds its project's profile, and nothing
 * else: no secrets, no state of other runs. The hooks of the variant's plugin write here.
 */
function seedHarness(target) {
  const source = harnessState()
  mkdirSync(join(target, 'gate'), { recursive: true })
  const copy = (from, to) => existsSync(from) && copyFileSync(from, to)
  copy(join(source, 'gate', 'config.json'), join(target, 'gate', 'config.json'))
  copy(join(source, 'user.json'), join(target, 'user.json'))
  const projects = join(source, 'projects')
  if (!existsSync(projects)) return
  for (const name of readdirSync(projects)) {
    if (!statSync(join(projects, name)).isDirectory()) continue
    mkdirSync(join(target, 'projects', name), { recursive: true })
    for (const file of readdirSync(join(projects, name))) {
      if (!statSync(join(projects, name, file)).isFile()) continue
      copyFileSync(join(projects, name, file), join(target, 'projects', name, file))
      if (file === 'profile.json') dropAccount(join(target, 'projects', name, file))
    }
  }
}

/**
 * Sets `github` of a profile copy to null. harness/hooks/gh-token-env.mjs gives the session a GH_TOKEN
 * from `gh auth token -u <github.account>`, and gh finds that token in the system keyring whatever
 * GH_CONFIG_DIR says; with no account the hook does nothing. A copy that is not JSON is left as it is:
 * bin/profile refuses it, and the hook then does nothing either.
 */
function dropAccount(file) {
  let profile
  try {
    profile = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  if (!profile || typeof profile !== 'object') return
  profile.github = null
  writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`)
}

/** The environment of one run's claude, its folders made: see runEnv of scripts/eval-review/lib.mjs. */
function childEnvOf(entry) {
  const work = workOf(entry)
  seedHarness(work.harnessHome)
  mkdirSync(work.ghConfigDir, { recursive: true })
  return runEnv(cleanEnv(), work)
}

const help = startClaude(['--help'], { encoding: 'utf8', env: runEnv(cleanEnv(), workOf({ id: 'help' })) })
const helpText = help.status === 0 ? (help.stdout ?? '') : ''
// The cap of each call is what keeps one run within the budget: without the flag nothing is run.
if (!helpText.includes(CALL_BUDGET_FLAG)) stop(EXIT.failed, `claude --help lists no ${CALL_BUDGET_FLAG}: no run would have its own cap, nothing was run`)
const noPersistence = helpText.includes(NO_PERSISTENCE_FLAG)
say(`each call gets ${CALL_BUDGET_FLAG}, the lower of ${runCapUsd} USD and what is left; ${noPersistence ? NO_PERSISTENCE_FLAG : `no ${NO_PERSISTENCE_FLAG} (claude --help does not list it)`}`)

mkdirSync(join(runDir, 'runs'), { recursive: true })
const lastRunOf = new Map(runs.map((entry, index) => [entry.pr, index]))
let spent = 0
let dearest = 0
let failed = 0
let envFailed = 0
let noCostInRow = []
let broken = null
try {
  for (const variant of options.variants) copyVariant(variant)
  for (const [index, entry] of runs.entries()) {
    if (signal) break
    const budget = budgetAllows(spent, dearest, limitUsd)
    if (!budget.go) {
      results.stopped = `budget: ${spent.toFixed(2)} USD spent and the dearest run so far cost ${dearest.toFixed(2)} USD; ${budget.remaining.toFixed(2)} USD of ${limitUsd} USD left, run ${entry.id} not started`
      break
    }
    const week = weekNow()
    if (week.percent === null || weekStopHolds(week.percent, null, Date.now())) {
      results.stopped =
        week.percent === null
          ? `limits: the weekly share is unknown (${week.problem ?? 'the usage answer has no weekly window'}), run ${entry.id} not started`
          : `limits: ${week.percent.toFixed(1)} % of the week is used (stop at ${WEEK_STOP_PERCENT} %), run ${entry.id} not started`
      break
    }
    const variant = variantOf(entry.variant)
    const snapshot = snapshots.get(entry.pr)
    const record = { id: entry.id, pr: entry.pr, variant: entry.variant, depth: variant.depth, snapshot: { kind: options.snapshot, sha: snapshot.sha }, status: null, reason: null, exit_code: null, cost_usd: null, cost_estimated: false, tokens: null, duration_ms: null, answer: null, known: prs.get(entry.pr).known, found: null, missed: null, new: null }
    const ready = snapshotReady(entry.pr)
    if (!ready.ok) {
      Object.assign(record, { status: 'env-failed', reason: ready.reason })
      envFailed++
    } else {
      const folder = join(runDir, 'runs', entry.id)
      mkdirSync(folder, { recursive: true })
      const capUsd = Math.min(limitUsd - spent, runCapUsd)
      record.cap_usd = capUsd
      const startedAt = Date.now()
      const run = startClaude(claudeArgs({ brief: briefOf(entry), pluginDir: pluginOf(variant), capUsd, noPersistence }), {
        cwd: snapshot.dir,
        encoding: 'utf8',
        env: childEnvOf(entry),
        timeout: RUN_TIMEOUT_MS,
        maxBuffer: 256 * 1024 * 1024,
      })
      removeTree(workOf(entry).dir)
      writeFileSync(join(folder, 'answer.json'), run.stdout ?? '')
      writeFileSync(join(folder, 'stderr.txt'), run.stderr ?? '')
      const answer = readAnswer(run.stdout ?? '')
      const timedOut = run.error?.code === 'ETIMEDOUT'
      const limited = answer?.isError && /usage limit|rate limit|limit reached/i.test(answer.text)
      record.exit_code = run.status
      record.duration_ms = answer?.durationMs ?? Date.now() - startedAt
      record.tokens = answer?.tokens ?? null
      record.answer = answer?.text ?? null
      // A run with no cost in its answer (killed, crashed) is counted at the cap it was given: never as free.
      // So is an error answer: a crash or start-up error may report a zeroed cost (sdk.d.ts, SDKResultError
      // total_cost_usd), and a run stopped by its cap reports about the cap; it counts at no less than the cap.
      const guessed = answer?.costUsd == null || (answer.isError && !limited)
      record.cost_usd = answer?.costUsd == null ? capUsd : guessed ? Math.max(answer.costUsd, capUsd) : answer.costUsd
      record.cost_estimated = guessed
      noCostInRow = guessed ? [...noCostInRow, entry.id] : []
      const subtype = answer?.subtype && answer.subtype !== 'success' ? `${answer.subtype}: ` : ''
      if (timedOut) Object.assign(record, { status: 'timeout', reason: `no answer within ${RUN_TIMEOUT_MS / 60_000} min` })
      else if (limited) Object.assign(record, { status: 'limit', reason: `${subtype}${answer.text.slice(0, 300)}` })
      else if (!answer || answer.isError || run.status !== 0) {
        Object.assign(record, { status: 'error', reason: run.error?.message ?? (answer ? `${subtype}${answer.text.slice(0, 300)}` || `exit ${run.status}` : `exit ${run.status}, no JSON answer`) })
      } else record.status = 'counted'
      if (record.status === 'counted' && briefText === null) Object.assign(record, scoreAnswer(answer.text, record.known))
      spent += record.cost_usd
      dearest = Math.max(dearest, record.cost_usd)
      if (record.status === 'error' || record.status === 'timeout') failed++
    }
    records.push(record)
    results.spent_usd = spent
    results.remaining_usd = Math.max(0, limitUsd - spent)
    say(`run ${entry.id} PR ${entry.pr} variant ${entry.variant}: ${record.status}${record.reason ? ` (${record.reason})` : ''}; ${(record.cost_usd ?? 0).toFixed(2)} USD, ${spent.toFixed(2)} USD spent`)
    if (record.status === 'limit') {
      results.stopped = `limits: run ${entry.id} was refused by a usage limit`
      write()
      break
    }
    write()
    if (noCostInRow.length >= 2) {
      // Two runs in a row with no cost or an error answer: claude is not answering as the stand reads it, and each such run is a guess.
      broken = `runs ${noCostInRow.join(' and ')} in a row reported no cost or an error; each was counted at no less than its cap`
      break
    }
    if (lastRunOf.get(entry.pr) === index) dropSnapshot(entry.pr)
  }
} catch (error) {
  broken = error instanceof Error ? error.message : String(error)
} finally {
  for (const pr of snapshots.keys()) dropSnapshot(pr)
  removeTree(join(runDir, 'variants'))
  removeTree(join(runDir, 'work'))
}
results.broken = broken
write()
for (const line of [...results.stop, ...results.incomplete]) say(line)
say(`${records.length} of ${runs.length} runs, ${spent.toFixed(2)} USD spent, ${results.remaining_usd.toFixed(2)} USD of ${limitUsd} USD left; results ${join(runDir, 'results.json')}`)
if (signal) stop(128 + (constants.signals[signal] ?? constants.signals.SIGTERM), `stopped by ${signal}`)
if (broken) stop(EXIT.failed, `stopped: ${broken}`)
if (results.stopped) stop(EXIT.stopped, `stopped: ${results.stopped}`)
const problems = [
  failed > 0 ? `${failed} run(s) failed` : null,
  envFailed > 0 ? `${envFailed} run(s) env-failed (snapshot or install)` : null,
  results.incomplete.length > 0 ? `no verdict to keep: ${results.incomplete.join(', ')}` : null,
].filter(Boolean)
if (problems.length > 0) stop(EXIT.failed, `${problems.join('; ')}; see ${join(runDir, 'results.json')}`)
