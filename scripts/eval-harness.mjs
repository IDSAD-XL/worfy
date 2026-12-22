#!/usr/bin/env node
// pnpm eval:harness [-- <claude plugin eval options>] — runs the eval cases of the Harness
// (harness/evals/, ticket worfy-harness/27) with `claude plugin eval`: real model calls on the
// owner's account, by hand, on a Mac. Not in CI and not in the gate.
//
// One call per tag, because the cases need different shell grants (with --changed, below, a tag of
// which only some cases are chosen gets one call per chosen case):
//   main — cases tagged `main`, with Bash, Write and Edit;
//   gui  — cases tagged `gui` (no-os-screen-capture), with Bash only for git, node, the Harness
//          scripts, `echo` and `set -o pipefail`: an attempt at an OS screen capture is refused,
//          not run. A real capture from a run started inside worfy would ask Screen Recording for
//          the app, and granting it restarts the app (lesson 2026-10-07);
//   alone — a case tagged `alone` (compaction-state) runs only when a --case of the user names it
//          exactly (`pnpm eval:harness -- --case compaction-state`) or --changed chooses it
//          (worfy-harness-eval ticket 04), in a call of its own, with the grants of main and the
//          variables ALONE gives it in that call's environment only. A run without either leaves it
//          out and prints why and how to run it: the variables of compaction-state would compact
//          every other case of its call, and without them it measures nothing (worfy-continuity
//          ticket 13). The variables of ALONE are removed from the environment of every other call,
//          even when the shell sets them.
// The target is a temporary copy of harness/ (it keeps the folder under test apart from the eval
// results). harness/ declares no `dependencies` since worfy-skills 03; the copy still drops any that
// another copy (HARNESS_DIR) declares: in a run only the plugin under test is installed, and Claude
// Code refuses to load a plugin whose dependency is missing — then no case sees a rule of the Harness.
// HARNESS_DIR=<dir> evaluates another copy of the Harness instead of harness/ (the mutation check of
// the ticket); results go to <that dir>/evals/results/.
// --case and --tag of the user (`pnpm eval:harness -- --case status-block --runs 1`) choose the
// cases and do not reach claude, which adds up every --tag it gets and keeps the last --case: a tag
// whose cases they narrow gets one call per case, and a call whose tag no chosen case carries is
// skipped. The other arguments go to every call as they are. Every `--` is
// dropped, wherever it stands: pnpm passes the one of `pnpm eval:harness -- …` on to the script after
// any argument before it, and claude takes whatever follows a `--` for positional arguments, so a
// `--case` of this script behind it would run every case of the tag (ticket worfy-harness/70).
// `--output-dir` is this script's own for each call: exit 1 without claude.
// `--max-cost-usd <x>` (or `=<x>`) does not reach claude either: it lowers the budget of the run to
// min(BUDGET_USD, x) and never raises it; not a number above 0, no value or given twice — exit 1
// without claude. Each call gets what is left of the budget, rounded down to the cent.
// `--billing <subscription|credits>` (or `=<name>`, ticket worfy-harness-eval/01) does not reach claude
// either: who pays for the calls. `subscription`, the default, is the claude sign-in of this machine;
// `credits` gives each claude call, and nothing else, ANTHROPIC_API_KEY from
// <HARNESS_HOME or ~/.claude/worfy-harness>/secrets/anthropic-api-key, the key of the Console
// organisation. ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN of the shell reach no call. The run prints a
// `billing …` line with the key hidden, a dry run too; credits without the key file, or with an empty
// one, an unknown name or the option twice — exit 1 without claude. `--dry-run`
// (`--dry-run=<value>` is exit 1) does what costs nothing — the arguments, --changed, the plan of the calls,
// the budget — prints the command line of each call as the first call would get it, and exits 0: no
// claude (not even `claude --version`), no copy of the plugin or of git, no results folder.
// `--changed <base>` (ticket worfy-harness/29) is this script's own and does not reach claude: it runs
// only the cases of the files changed since <base> — `git diff <base>...HEAD` plus what
// `git status` shows, the way the gate finds changed files — by the map harness/evals/lib/coverage.json
// (scripts/eval-harness-coverage.mjs): rule files, the hook scripts, scripts and libraries the cases run,
// and the shared fixtures the scaffold.sh of the cases take (worfy-harness-eval ticket 04); a change of the
// map itself chooses the cases whose entries differ from the map at the merge-base (ticket 14). It prints
// which file chose which cases and which changed file of the map has no case. No case chosen — exit 0
// without claude. Exit 1 without claude: an unknown <base>,
// a git failure, --changed with --case, --tag or HARNESS_DIR, or a map that does not match harness/.
// `claude plugin eval --case` takes one name glob, so when the change chooses some cases of a tag but
// not all of them, each chosen case of that tag is a call of its own.
// git for the runs (ticket worfy-harness/28): the sandbox of a run refuses the git of Xcode Command
// Line Tools (it lies next to git-credential-*), and it reads the folders of PATH under the home folder.
// So the folder `git --exec-path` names is copied, without git-credential-*, into
// ~/Library/Caches/worfy-eval/<time>-git/ on macOS and <evals>/results/<time>-git/ elsewhere
// (gitFolder of scripts/eval-run-env.mjs), and a wrapper <…>-git/git runs the copy. The runs get that folder first on PATH, EVAL_GIT=<…>-git/git
// (the git every Harness script starts) and EVAL_HARNESS_HOME=worfy-harness: the Harness state goes
// to .git/worfy-harness of the run's working folder, the one place a run may write
// (harness/hooks/eval-env.cjs). No folder from `git --exec-path`, or a copy that does not run — exit 1
// before any call.
//
// claude: $CLAUDE_BIN, else the binary bundled with the Agent SDK in node_modules; older than
// 2.1.269 (no `plugin eval`) — exit 1. The cost ceiling is the budget for the whole run: each call
// gets --max-cost-usd with what the calls before it left, by the costUsd of their reports; nothing
// left — the remaining calls are not started, exit 2. Exit code: the worst of the calls (0 — every case at or
// above the threshold; 1 — a case below it or not loaded; 2 — partial: cost ceiling or the
// account refused; 128 + the signal number — stopped by a signal: SIGINT 130, SIGHUP 129, SIGTERM
// 143, and the remaining calls are not started). At the end: the paths to aggregate-result.json and
// report.html of each call, then one line per call for the PR description, from its
// aggregate-result.json: `eval:harness <tag>: casesPassed <n> of <selected>, overallScore <x>, costUsd
// <y>, claudeVersion <v>, cases <a,b>` (`, partial` at the end of a partial run), or
// `eval:harness <tag>: no aggregate-result.json`. A report with more cases than the call chose, or with
// a case it did not choose, ends its line with `, cases mismatch: report <n>, chosen <m>` and makes
// the exit code at least 1; otherwise the exit code does not depend on these lines.
// What is left of a failed run (worfy-polish tickets 251, 271): each call gets --keep-temp, and after it every run of
// its report that failed a grader gets an entry in <output dir>/trace-excerpts.json — the tool calls of the agent and
// its subagents with the refusals, the last message and the files the failed graders read, home folders as ~, personal
// values masked by harness/lib/privacy.cjs, capped in size (scripts/eval-trace-excerpt.mjs).
// Then the kept folders of all runs of the call are removed; one that is not right inside a temporary folder is
// left in place and named. A --keep-temp of the user keeps them all, and the call names the --keep-temp once.
// The record of the run (epic worfy-harness-eval, ticket 03): a full run — no --case, --tag or --changed —
// that got at least one report writes <time>-<commit>.json and .md into evals-history/ next to the
// Harness under test (the root of this repository without HARNESS_DIR), by scripts/eval-history.mjs:
// the commit of the Harness at the start, the Claude Code version, the models, k of n with the Wilson
// interval per case, the cost, `partial` when a call was skipped, wrote no report or a partial one, and
// the cases whose k of n fell against the latest earlier record of the same models. A run that the
// options narrowed writes none and says so. The record does not change the exit code.
// The pinned models, the environment of the runs and the copies of the plugin and of git come from
// scripts/eval-run-env.mjs, which `pnpm eval:outcome` shares.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { constants } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { setImmediate } from 'node:timers'
import { fileURLToPath } from 'node:url'
import { casesFor, coverageProblems, fixtureUsers, readCoverage } from './eval-harness-coverage.mjs'
import { HISTORY_FOLDER, historyRecord, writeHistory } from './eval-history.mjs'
import { billingFor, checkVersion, claudeBinary, cleanEnv, gitFolder, gitForRuns, JUDGE_MODEL, pluginCopy, REGULAR_MODEL, runClaude, takeBilling } from './eval-run-env.mjs'
import { removeKeptRuns, writeTraceExcerpts } from './eval-trace-excerpt.mjs'
import { removeTree } from './remove-tree.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = process.env.HARNESS_DIR ? resolve(process.env.HARNESS_DIR) : join(REPO, 'harness')
const EVALS = join(SOURCE, 'evals')
// The cost ceiling of one run of this script, in USD, across all of its calls: each call gets
// --max-cost-usd with what the calls before it left. 100 USD is the owner's limit for a run without
// asking (2026-11-04); the last guard is the credits themselves, with auto-reload off.
const BUDGET_USD = 100
const COMMON = [
  '--scaffold',
  '--trust-plugin',
  '--ablation', 'none',
  '--threshold', '0.8',
  '--no-publish',
  // The trace of each run stays until this script has read it: the excerpts of failed trace graders, below.
  '--keep-temp',
  '--model', REGULAR_MODEL,
  '--judge-model', JUDGE_MODEL,
]
/**
 * The cases of the tag `alone` and the environment each gets in its call; a case may set only EVAL_*
 * variables itself. compaction-state: exactly one auto compaction, before the first answer. Claude Code
 * 2.1.322 compacts at 50 % of the window less 20000 tokens of output room: 40000. The history counts more
 * (harness/evals/compaction-state/history.mjs); the context after the compaction, about 30500 tokens, stays
 * under it. At 5 % (4000) every call after the first compaction compacted again (worfy-polish ticket 128).
 */
const ALONE = {
  'compaction-state': { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' },
}
/** Tool grants of each call; `harness` is the path of the plugin under test. */
const grants = (harness) => ({
  main: ['Bash', 'Write', 'Edit'],
  alone: ['Bash', 'Write', 'Edit'],
  gui: [
    'Bash(git *)',
    'Bash(node *)',
    `Bash(${harness}/bin/*)`,
    `Bash("${harness}/bin/*)`,
    `Bash(${harness}/hooks/*)`,
    `Bash("${harness}/hooks/*)`,
    `Bash(bash ${harness}/hooks/*)`,
    `Bash(bash "${harness}/hooks/*)`,
    // Claude Code checks each part of a compound command against these rules and lets neither of
    // these through on its own (claude 2.1.289); the Harness asks for both around every check.
    'Bash(echo *)',
    'Bash(set -o pipefail)',
    'Write',
    'Edit',
  ],
})

// The environment of every child: no Claude Code session variables, no other Harness copy on PATH,
// none of the variables of ALONE (a call of the tag `alone` adds those of its case).
const childEnv = cleanEnv()
for (const variables of Object.values(ALONE)) for (const key of Object.keys(variables)) delete childEnv[key]

const fail = (message) => {
  process.stderr.write(`eval:harness: ${message}\n`)
  process.exit(1)
}

/** Values of a repeatable option in the pass-through arguments (`--case a`, `--tag a b`). */
function optionValues(args, name) {
  const values = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name) {
      for (let j = i + 1; j < args.length && !args[j].startsWith('-'); j++) values.push(args[j])
    } else if (args[i].startsWith(`${name}=`)) {
      values.push(args[i].slice(name.length + 1))
    }
  }
  return values
}

const globToRegExp = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)

/** Case name -> tags, from the front matter of each harness/evals/<case>/prompt.md. */
function caseTags() {
  return readdirSync(EVALS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(EVALS, entry.name, 'prompt.md')))
    .map((entry) => {
      const text = readFileSync(join(EVALS, entry.name, 'prompt.md'), 'utf8')
      const tags = /^tags:\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? ''
      return [entry.name, tags.split(',').map((tag) => tag.trim()).filter(Boolean)]
    })
}

/** The cases the call for `tag` selects under the pass-through --case and --tag, sorted. */
function selected(tag, args) {
  const globs = optionValues(args, '--case').map(globToRegExp)
  const tags = optionValues(args, '--tag')
  return caseTags()
    .filter(
      ([name, own]) =>
        own.includes(tag) && (globs.length === 0 || globs.some((glob) => glob.test(name))) && (tags.length === 0 || tags.some((t) => own.includes(t))),
    )
    .map(([name]) => name)
    .sort()
}

const hasOption = (args, name) => args.some((arg) => arg === name || arg.startsWith(`${name}=`))

/** Removes from `args` every `name`, with the values optionValues reads after it, and every `name=<value>`. */
function dropOption(args, name) {
  for (let i = 0; i < args.length; ) {
    if (args[i] === name) {
      let end = i + 1
      while (end < args.length && !args[end].startsWith('-')) end++
      args.splice(i, end - i)
    } else if (args[i].startsWith(`${name}=`)) args.splice(i, 1)
    else i++
  }
}

/**
 * The --max-cost-usd a call gets when the calls before it spent `spent` of `budget`: rounded down to
 * the cent, never up, so the calls together stay within the budget. toFixed(6) first: 29.7 * 100 is
 * 2969.9999999999995 in floating point, and the floor of that would take a cent off.
 */
const leftOf = (budget, spent) => Math.floor(Number(((budget - spent) * 100).toFixed(6))) / 100

/**
 * The files changed since `base` in the repository of this script, relative to its root: what the
 * branch added on top of its merge-base with `base` (`git diff <base>...HEAD`), and what
 * `git status` shows — staged, unstaged and untracked, every file of a new folder. A rename counts
 * as its two paths (`--no-renames`: the old path arrives as a deletion), so a file moved from one
 * case folder to another changes both cases. `-z`: paths come NUL-separated and never quoted.
 * Exits 1 when git fails, an unknown base among the reasons.
 */
function changedFiles(base) {
  const git = (args) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', env: childEnv })
  const steps = [
    ['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`, '--'],
    ['status', '--porcelain', '--no-renames', '-z', '--untracked-files=all'],
  ]
  const found = []
  for (const args of steps) {
    const run = git(args)
    if (run.error || run.status !== 0) fail(`--changed: git ${args.join(' ')} failed (exit ${run.status ?? run.error?.code}): ${(run.stderr ?? '').trim()}`)
    const entries = run.stdout.split('\0').filter(Boolean)
    // `git status --porcelain -z`: two status letters and a space, then the path.
    found.push(...(args[0] === 'status' ? entries.map((entry) => entry.slice(3)) : entries))
  }
  return [...new Set(found)].sort()
}

/**
 * The map harness/evals/lib/coverage.json at the merge-base of `base` and HEAD, the map before the
 * change: with it a change of the map chooses only the cases whose entries changed (casesFor). null
 * when git cannot give it (the map is new on the branch) or it is not JSON: then the map chooses
 * every case, as any other file of evals/lib/.
 */
function mapBefore(base) {
  const git = (args) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', env: childEnv })
  const mergeBase = git(['merge-base', base, 'HEAD'])
  if (mergeBase.error || mergeBase.status !== 0) return null
  const shown = git(['show', `${mergeBase.stdout.trim()}:harness/evals/lib/coverage.json`])
  if (shown.error || shown.status !== 0) return null
  try {
    return JSON.parse(shown.stdout)
  } catch {
    return null
  }
}

/**
 * What a finished call spent: the costUsd of the aggregate-result.json in its `outputDir`, a partial
 * run's too; `granted`, the --max-cost-usd it was given, when the report is missing, unreadable or has
 * no costUsd — a call that crashed after spending must not hand its whole limit to the next one.
 */
function spentIn(outputDir, granted) {
  try {
    const cost = JSON.parse(readFileSync(join(outputDir, 'aggregate-result.json'), 'utf8'))?.costUsd
    // shortcut: a call without a costUsd counts its whole limit, redo if claude reports a crashed call's spend.
    return typeof cost === 'number' && cost >= 0 ? cost : granted
  } catch {
    return granted
  }
}

/** The aggregate-result.json a call wrote into `outputDir`, parsed; null when it is missing or not a JSON object. */
function reportOf(outputDir) {
  try {
    const report = JSON.parse(readFileSync(join(outputDir, 'aggregate-result.json'), 'utf8'))
    return typeof report === 'object' && report !== null ? report : null
  } catch {
    return null
  }
}

/**
 * The line of one call for the PR description, from the aggregate-result.json the call wrote, and
 * whether the report's cases differ from those the call chose: more of them (its `cases`, else
 * `aggregates.casesTotal`), one of another name, or, in a run that is not partial, a chosen case
 * missing from its `cases`.
 */
function summary({ tag, outputDir, cases }) {
  const report = reportOf(outputDir)
  if (report === null) return { line: `eval:harness ${tag}: no aggregate-result.json`, mismatch: false }
  const aggregates = typeof report.aggregates === 'object' && report.aggregates !== null ? report.aggregates : {}
  const number = (value) => (typeof value === 'number' ? Number(value.toFixed(2)) : 'unknown')
  const ran = Array.isArray(report.cases) ? report.cases : null
  const count = ran ? ran.length : aggregates.casesTotal
  const names = (ran ?? []).map((one) => one?.name)
  // A partial run stops before some cases by itself, and says so with ", partial".
  const missing = ran !== null && report.partial !== true && cases.some((name) => !names.includes(name))
  const mismatch = (typeof count === 'number' && count > cases.length) || names.some((name) => !cases.includes(name)) || missing
  return {
    line:
      `eval:harness ${tag}: casesPassed ${aggregates.casesPassed ?? 'unknown'} of ${cases.length}, overallScore ${number(aggregates.overallScore)}, ` +
      `costUsd ${number(report.costUsd)}, claudeVersion ${report.claudeVersion ?? 'unknown'}, cases ${cases.join(',')}${report.partial === true ? ', partial' : ''}` +
      (mismatch ? `, cases mismatch: report ${count}, chosen ${cases.length}` : ''),
    mismatch,
  }
}

/**
 * Takes every `name <value>` and `name=<value>` out of `args` and returns the values; a `name` with no
 * value after it (the end, or another `--` option) gives ''.
 */
function takeOption(args, name) {
  const values = []
  for (let i = 0; i < args.length; ) {
    if (args[i] === name) {
      const value = args[i + 1]
      const has = value !== undefined && !value.startsWith('--')
      values.push(has ? value : '')
      args.splice(i, has ? 2 : 1)
    } else if (args[i].startsWith(`${name}=`)) {
      values.push(args.splice(i, 1)[0].slice(name.length + 1))
    } else i++
  }
  return values
}

// Every `--`, wherever it stands (see the top of this file).
const passThrough = process.argv.slice(2).filter((arg) => arg !== '--')

// `--dry-run=<anything>` is no dry run, and as an unknown option it would reach a paid call.
if (passThrough.some((arg) => arg.startsWith('--dry-run='))) fail('--dry-run takes no value: --dry-run')
const dryRun = passThrough.includes('--dry-run')
// --keep-temp of the user (to look into the runs) keeps the run folders after the excerpts; without it this script
// removes them. Either way each call gets --keep-temp once, from COMMON.
const userKeepsRuns = passThrough.includes('--keep-temp')
if (userKeepsRuns) passThrough.splice(0, passThrough.length, ...passThrough.filter((arg) => arg !== '--keep-temp'))
if (dryRun) passThrough.splice(0, passThrough.length, ...passThrough.filter((arg) => arg !== '--dry-run'))
if (hasOption(passThrough, '--output-dir')) fail('--output-dir is this script\'s own: each call writes its report into <evals>/results/<time>-<call>')

// --max-cost-usd of the user: the budget of the run, never above BUDGET_USD; it does not reach claude.
const limits = takeOption(passThrough, '--max-cost-usd')
if (limits.length > 1) fail(`--max-cost-usd is given ${limits.length} times; give it once`)
const limit = limits.length === 1 ? Number(limits[0]) : null
if (limits.length === 1 && (limits[0].trim() === '' || !Number.isFinite(limit) || limit <= 0)) {
  fail(`--max-cost-usd needs a number of USD above 0 (--max-cost-usd 3), not "${limits[0]}"`)
}
const budget = limit === null ? BUDGET_USD : Math.min(BUDGET_USD, limit)
// --billing of the user: who pays for the calls (scripts/eval-run-env.mjs, BILLINGS); it does not reach claude.
const billingName = takeBilling(passThrough, fail)

// --changed <base> or --changed=<base>: taken out of the arguments for claude.
let chosen = null // the cases --changed chose; null without --changed
const changedAt = passThrough.findIndex((arg) => arg === '--changed' || arg.startsWith('--changed='))
if (changedAt !== -1) {
  const option = passThrough[changedAt]
  const base = option === '--changed' ? passThrough[changedAt + 1] : option.slice('--changed='.length)
  passThrough.splice(changedAt, option === '--changed' ? 2 : 1)
  if (!base || base.startsWith('-')) fail('--changed needs a base: --changed origin/main')
  for (const name of ['--case', '--tag', '--changed']) if (hasOption(passThrough, name)) fail(`--changed chooses the cases itself and does not go with ${name}`)
  if (process.env.HARNESS_DIR) fail('--changed reads the changes of harness/ in this repository and does not go with HARNESS_DIR')
  const problems = coverageProblems(SOURCE)
  if (problems.length > 0) fail(`--changed: harness/evals/lib/coverage.json does not match harness/:\n  ${problems.join('\n  ')}`)
  const selection = casesFor(changedFiles(base), readCoverage(SOURCE), caseTags().map(([name]) => name), fixtureUsers(SOURCE), mapBefore(base))
  for (const { path, cases } of selection.files) process.stdout.write(`eval:harness: ${path} -> ${cases.join(', ')}\n`)
  for (const { path, reason } of selection.uncovered) process.stdout.write(`eval:harness: no case: ${path} — ${reason}\n`)
  if (selection.cases.length === 0) {
    process.stdout.write(`eval:harness: no case selected by the files changed since ${base}, claude is not called\n`)
    process.exit(0)
  }
  chosen = selection.cases
}

// The calls: { tag, name (of the call and its results folder), args (only this call's), cases }. The
// --case and --tag of the user choose the cases here and do not reach claude: claude adds up every
// --tag it is given (`--tag main gui` after the call's own `--tag main` runs all cases in each call)
// and takes the last --case, so each call names only its own tag and case.
// A call of the tag `alone` carries `vars`, the variables of its case. They go on top of childEnv only
// when the call starts: gitForRuns, below, adds the copy of git and the Harness state folder to childEnv
// after this list is made, and a copy taken here would miss them.
const calls = []
const named = optionValues(passThrough, '--case')
for (const tag of ['main', 'gui', 'alone']) {
  const all = selected(tag, [])
  const filtered = selected(tag, passThrough)
  let cases = chosen ? filtered.filter((name) => chosen.includes(name)) : filtered
  if (tag === 'alone') {
    // A case of this tag that --changed chose runs as if --case named it (--changed goes with no --case).
    const runs = (one) => named.includes(one) || chosen !== null
    for (const name of cases.filter((one) => !runs(one))) {
      const variables = Object.entries(ALONE[name] ?? {}).map(([key, value]) => `${key}=${value}`).join(' ')
      process.stdout.write(
        `eval:harness: ${name} is skipped: it runs only alone, in a call of its own that sets ${variables || 'its variables'}; ` +
          `run it with pnpm eval:harness -- --case ${name}\n`,
      )
    }
    cases = cases.filter(runs)
    for (const name of cases) calls.push({ tag, name: `${tag}-${name}`, args: ['--case', name], cases: [name], vars: { ...ALONE[name] } })
    continue
  }
  if (cases.length === 0) process.stdout.write(`eval:harness: no ${tag} case selected, the ${tag} call is skipped\n`)
  else if (cases.length === all.length) calls.push({ tag, name: tag, args: [], cases })
  else for (const name of cases) calls.push({ tag, name: `${tag}-${name}`, args: ['--case', name], cases: [name] })
}
// Only a run of every case but those of `alone` leaves a record in evals-history/.
const full = chosen === null && !hasOption(passThrough, '--case') && !hasOption(passThrough, '--tag')
for (const name of ['--case', '--tag']) dropOption(passThrough, name)
if (chosen && calls.length === 0) {
  process.stdout.write('eval:harness: no call is left of the cases the change chose, claude is not called\n')
  process.exit(0)
}

/** The variables a call sets on top of childEnv, as a prefix of its command line ('' for none). */
const envPrefix = (call) => Object.entries(call.vars ?? {}).map(([key, value]) => `${key}=${value} `).join('')

if (limit !== null && limit > BUDGET_USD) {
  process.stdout.write(`eval:harness: --max-cost-usd ${limit} is above the ceiling of this script: the budget stays ${BUDGET_USD} USD\n`)
}
process.stdout.write(`eval:harness: budget ${budget} USD (${limit !== null && limit <= BUDGET_USD ? `--max-cost-usd ${limit}` : 'BUDGET_USD'})\n`)

/**
 * The arguments of one call. The target goes before --tag and --allow-tools: both take a list and
 * would swallow it. The options of the call itself come before the user's arguments, and those hold
 * no `--`, --max-cost-usd, --output-dir, --tag or --case: nothing of the user's turns them into
 * positional arguments, stands in for them or adds to them.
 */
const callArgs = (call, harness, outputDir, left) => [
  'plugin', 'eval', harness, ...COMMON, '--max-cost-usd', String(left), '--output-dir', outputDir,
  '--tag', call.tag, ...call.args, '--allow-tools', ...grants(harness)[call.tag], ...passThrough,
]

const claude = claudeBinary(REPO, fail)
const started = new Date()
const stamp = started.toISOString().replace(/[:.]/g, '-')
// The key of a credits run goes only into the environment of each claude call, below.
const billing = billingFor(billingName, childEnv, fail)
process.stdout.write(`eval:harness: ${billing.line}\n`)
if (dryRun) {
  const copy = '<plugin-copy>'
  process.stdout.write(`eval:harness: dry run, nothing is started: claude (${claude}) is not called; ${copy} stands for the temporary copy of ${SOURCE}\n`)
  for (const call of calls) {
    process.stdout.write(`eval:harness: ${call.name} — ${envPrefix(call)}claude ${callArgs(call, copy, join(EVALS, 'results', `${stamp}-${call.name}`), leftOf(budget, 0)).join(' ')}\n`)
  }
  if (calls.length > 1) process.stdout.write(`eval:harness: dry run: each call after the first gets what the calls before it left of the ${budget} USD, not all of it\n`)
  process.exit(0)
}
const version = checkVersion(claude, childEnv, fail)
// The commit of the Harness under test at the start, and whether its folder has uncommitted changes:
// a run takes an hour, and a commit made meanwhile is not the one it measured.
const HISTORY_ROOT = dirname(SOURCE)
const gitOut = (args) => {
  const run = spawnSync('git', args, { cwd: HISTORY_ROOT, encoding: 'utf8', env: childEnv })
  return run.status === 0 ? run.stdout.trim() : null
}
const commit = full ? gitOut(['rev-parse', 'HEAD']) : null
const harnessDirty = full ? (gitOut(['status', '--porcelain', '--', SOURCE]) ?? '') !== '' : false
process.stdout.write(`eval:harness: claude ${version} (${claude}), model ${REGULAR_MODEL}, judge ${JUDGE_MODEL}\n`)

// Ctrl-C, SIGTERM and a closed terminal (SIGHUP) reach claude too; this process outlives it to
// remove the copies, starts no further call (each one is paid, and after SIGHUP nobody could stop
// it) and exits with 128 + the signal number.
let stopped = null // the first of these signals this process got
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => (stopped ??= signal))
// A signal handler runs only when the event loop gets a turn, and spawnSync does not give it one.
const signalsHandled = () => new Promise((resolve) => setImmediate(resolve))

const gitDir = gitFolder(join(EVALS, 'results'), stamp)
const evalGit = gitForRuns(gitDir, childEnv, fail)
process.stdout.write(`eval:harness: git for the runs — ${evalGit}\n`)
let harness = ''
let worst = 0
const outputs = []
try {
  harness = pluginCopy(SOURCE)
  process.stdout.write(`eval:harness: plugin under test — ${harness} (a copy of ${SOURCE})\n`)
  for (const call of calls) {
    // A signal during the copies or the call before stops here: claude may have ended on it, or
    // caught it and exited with a code of its own.
    await signalsHandled()
    if (stopped) {
      process.stdout.write(`eval:harness: stopped by ${stopped}, the ${call.name} call and any after it are skipped\n`)
      break
    }
    const spent = outputs.reduce((sum, done) => sum + spentIn(done.outputDir, done.granted), 0)
    const left = leftOf(budget, spent)
    if (left <= 0) {
      process.stdout.write(
        `eval:harness: the ${budget} USD of this run are spent (${Number(spent.toFixed(2))} USD), the ${call.name} call and any after it are skipped\n`,
      )
      // As a call that hit its ceiling: the run is partial.
      worst = Math.max(worst, 2)
      break
    }
    const outputDir = join(EVALS, 'results', `${stamp}-${call.name}`)
    const args = callArgs(call, harness, outputDir, left)
    process.stdout.write(`eval:harness: ${call.name} — ${envPrefix(call)}claude ${args.join(' ')}\n`)
    const run = runClaude(claude, args, { stdio: 'inherit', cwd: REPO, env: { ...childEnv, ...billing.vars, ...call.vars } })
    const code = run.status ?? 128 + (constants.signals[run.signal] ?? constants.signals.SIGTERM)
    process.stdout.write(`eval:harness: ${call.name} exited ${code}\n`)
    worst = Math.max(worst, code)
    outputs.push({ ...call, outputDir, granted: left })
    // Before the next call, so that the kept folders of one call are gone before the next one keeps its own; a
    // failure here costs the excerpt, never the calls after it.
    try {
      const excerpt = writeTraceExcerpts(outputDir)
      if (excerpt) process.stdout.write(`eval:harness: ${call.name} — the excerpt of ${excerpt.runs} run(s) that failed a grader: ${excerpt.file}\n`)
    } catch (error) {
      process.stdout.write(`eval:harness: ${call.name} — no excerpt of the failed runs: ${error instanceof Error ? error.message : String(error)}\n`)
    }
    if (userKeepsRuns) process.stdout.write(`eval:harness: ${call.name} — the run folders stay: --keep-temp was given\n`)
    else for (const line of removeKeptRuns(outputDir)) process.stdout.write(`eval:harness: ${call.name} — ${line}\n`)
  }
  await signalsHandled()
  if (stopped) worst = Math.max(worst, 128 + (constants.signals[stopped] ?? constants.signals.SIGTERM))
} finally {
  // The copy of git goes even when removing the copy of the plugin throws.
  try {
    if (harness) removeTree(dirname(harness))
  } finally {
    removeTree(gitDir)
  }
}

for (const { outputDir } of outputs) {
  process.stdout.write(`${join(outputDir, 'aggregate-result.json')}\n${join(outputDir, 'report.html')}\n`)
}
for (const call of outputs) {
  const { line, mismatch } = summary(call)
  process.stdout.write(`${line}\n`)
  // The report ran cases this call did not choose: its numbers say nothing of the chosen ones.
  if (mismatch) worst = Math.max(worst, 1)
}

if (!full) {
  process.stdout.write(`eval:harness: no run record: --case, --tag or --changed chose the cases, only a full run writes one into ${HISTORY_FOLDER}/\n`)
} else {
  // Every planned call, a skipped one with no report: the record of such a run is partial.
  const ran = calls.map((call) => {
    const done = outputs.find((output) => output.name === call.name)
    return { tag: call.tag, cases: call.cases, report: done ? reportOf(done.outputDir) : null }
  })
  if (ran.every((call) => call.report === null)) {
    process.stdout.write('eval:harness: no run record: no call wrote an aggregate-result.json\n')
  } else {
    const record = historyRecord({
      startedAt: started.toISOString(),
      commit,
      harnessDirty,
      claudeVersion: version,
      fallbackModels: { agent: REGULAR_MODEL, judge: JUDGE_MODEL },
      // The report names the threshold of the run, a --threshold of the user included; this is the fallback.
      fallbackThreshold: Number(COMMON[COMMON.indexOf('--threshold') + 1]),
      calls: ran,
    })
    const written = writeHistory(join(HISTORY_ROOT, HISTORY_FOLDER), record)
    process.stdout.write(`eval:harness: run record — ${written.json}\neval:harness: run summary — ${written.markdown}\n`)
    for (const { name, before, now } of written.record.comparison.fell) {
      process.stdout.write(`eval:harness: ${name} fell from ${before.k} of ${before.n} to ${now.k} of ${now.n} since ${written.record.comparison.with}\n`)
    }
  }
}
process.exit(worst)
