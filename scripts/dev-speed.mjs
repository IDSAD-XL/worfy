#!/usr/bin/env node
// The numbers of Epic worfy-dev-speed (its ticket 10): how long CI on a pull request takes, what an implementer waits
// for, how many pull requests carry documents only, how often the first review round is REJECTED, how often the
// guard refuses, how long main stays red, what waits for the owner and whether work goes on after a Stable update.
// One week of it gives the table "base → now → target" of the ticket; run `node scripts/dev-speed.mjs --help`.
//
// Sources, read only:
//   - GitHub through gh (as scripts/critical-path.mjs): the runs of the CI workflow (.github/workflows/ci.yml)
//     created in the window, the jobs of attempt 1 of each pull request run and each push run on main, and the
//     pull requests merged in the window, with their files and comments;
//   - the Claude Code transcripts, found as scripts/agent-cost.mjs finds them, with its role rule (roleOf): the
//     implementers' shell calls and how long each took, the Subagents' tool calls, the Orchestrator's update notices;
//   - the guard's refusal log (WORFY_GUARD_LOG, `<data>/guard-log/*.jsonl`, the format is the header of
//     harness/hooks/guard.mjs), the Autopilot Journals (`<data>/autopilot`), the Ticket files (`.scratch`).
// The documents rule of a pull request is scripts/ci-scope.mjs --documents, the rule bin/land uses.
//
// The output holds numbers, job names and the guard's rule ids: no user name, path, host or repository name. The
// script writes nothing.
import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { verdictComments } from '../src/shared/flight-recorder/pr-facts.mjs'
import { parseJournal } from '../src/shared/flight-recorder/journal-walk.mjs'
import { ciWait, dataFolder, defaultTranscriptFolders, listTranscripts, readMeta, roleOf } from './agent-cost.mjs'
import { journalsFolder } from './critical-path.mjs'

const HELP = `usage: node scripts/dev-speed.mjs [options]

The numbers of Epic worfy-dev-speed over a window, with the base of the retrospective and the target of
the spec: CI of pull requests, the waits of the implementers, documents PRs, the first review round,
guard refusals, red main, Tickets waiting for the owner, Stable updates. Reads only.

  --since <date>          the window's start: YYYY-MM-DD (UTC midnight) or ISO. Default: 7 days before --until.
  --until <date>          the window's end; a bare YYYY-MM-DD takes in that whole UTC day. Default: now.
  --repo <owner/repo>     the GitHub repository. Default: the one of the git remote of this folder.
  --account <login>       only this account's comments are verdicts. Default: any comment of a member.
  --transcripts <folder>  a folder of Claude Code transcripts, read with every folder under it. Default: as
                          scripts/agent-cost.mjs, the folders of <config>/projects of this repository.
  --guard-log <folder>    the guard's refusal logs. Default: <data>/guard-log, <data> being WORFY_DATA_DIR or
                          the app's data folder.
  --journals <folder>     the Autopilot Journals. Default: <data>/autopilot.
  --tickets <folder>      the Ticket folders, <folder>/<epic>/issues/*.md. Default: .scratch of this repository.
  --project <folder>      the repository whose guard log lines (by their cwd: the folder or one of its worktrees)
                          and Autopilot Runs (by their Project id) count; the guard log and the Journals hold
                          every Project's. Default: the main checkout of this repository.
  --gh-replay <file>      answers of gh recorded in a JSON file, {"<arguments joined by a space>": <answer>},
                          instead of gh (a test fixture).
  --json                  JSON instead of the table.
  --help                  this text.

GitHub cost: one call per day of the window for the runs, one per pull request run and push run on main
for its jobs, one for the merged pull requests; a week is a few hundred calls of the 5000 an hour.

Exit code: 0 the report was made; 1 gh failed (the report is not made); 2 wrong arguments or a folder
given that is not a folder.`

const REFUSED = 2
const FAILED = 1
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
const DATE = /^\d{4}-\d{2}-\d{2}$/
const GH_PARALLEL = 4
const SCRIPTS = dirname(fileURLToPath(import.meta.url))

/** The workflow file of CI (ADR-0083). */
const CI_WORKFLOW = 'ci.yml'
/** The jobs that run tests: a run with one of them done is a code run. */
const TEST_JOBS = new Set(['linux-tests', 'macos-tests', 'macos-e2e', 'windows', 'windows-e2e'])
/** Jobs that are never the critical path: the scope job runs first, ci-ok only sums up the others. */
const NOT_CRITICAL = new Set(['changes', 'ci-ok'])
const PR_FIELDS = 'number,headRefName,createdAt,mergedAt,files,comments'
/** A Ticket branch, `<epic>/<NN>` (profile tickets.branch). */
const TICKET_BRANCH = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/\d{1,3}$/
/** A Blocked reason that waits for the owner's look in a Stable copy (worfy-dev-speed ticket 08). */
const STABLE_LOOK = /look in (?:Mac |PC )?Stable|Stable after the next update/i
/** The opening of the guard's pipe refusal, as a transcript shows it (harness/hooks/guard.mjs, rule pipe-exit-code). */
const PIPE_REFUSAL = 'The pipe eats the exit code'
/** The first lines of worfy's messages around an update at a Wave boundary (src/shared/agent/continue-plan.ts). */
const BOUNDARY_NOTICE = /^Update (\S+) is ready: finish this Wave/
const CONTINUE_NOTICE = /^worfy updated to (\S+); continue (\S+?)\./

// ---------------------------------------------------------------------------------------------------
// Arguments.

/** A time from --since/--until: a bare date is UTC midnight, `end` moves it to the next midnight. */
function parseTime(text, end) {
  const ms = Date.parse(DATE.test(text) ? `${text}T00:00:00Z` : text)
  if (Number.isNaN(ms)) throw new Error(`not a date: ${text}`)
  return end && DATE.test(text) ? ms + DAY_MS : ms
}

/** Options from the arguments; throws with the reason when they are wrong. `now` is the default --until. */
export function parseArgs(args, now = Date.now()) {
  const options = { json: false, help: false }
  const valued = {
    '--since': 'since',
    '--until': 'until',
    '--repo': 'repo',
    '--account': 'account',
    '--transcripts': 'transcripts',
    '--guard-log': 'guardLog',
    '--journals': 'journals',
    '--tickets': 'tickets',
    '--gh-replay': 'ghReplay',
    '--project': 'project',
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg in valued) {
      const value = args[++i]
      if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${arg} needs a value`)
      options[valued[arg]] = value
    } else throw new Error(/^--[a-z][a-z-]*$/.test(arg) ? `unknown argument: ${arg}` : 'unexpected argument (not shown)')
  }
  options.untilMs = options.until === undefined ? now : parseTime(options.until, true)
  options.sinceMs = options.since === undefined ? options.untilMs - 7 * DAY_MS : parseTime(options.since, false)
  if (!(options.sinceMs < options.untilMs)) throw new Error('--since must come before --until')
  if (options.repo !== undefined && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repo)) throw new Error('--repo takes owner/repo')
  return options
}

// ---------------------------------------------------------------------------------------------------
// Numbers.

/** The p-th percentile by the nearest rank (p 0..1), or null for no values. */
export function percentile(values, p) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1]
}

/** The median, the mean of the two middle values for an even count, or null. */
function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const ratio = (part, whole) => (whole > 0 ? part / whole : null)
const time = (text) => {
  const ms = typeof text === 'string' ? Date.parse(text) : NaN
  return Number.isNaN(ms) ? null : ms
}

// ---------------------------------------------------------------------------------------------------
// GitHub.

/** gh's answer as JSON; throws with gh's first line of stderr when it fails. */
async function ghJson(deps, args) {
  const result = await deps.gh(args, deps.cwd)
  if (result.missing) throw new Error('gh is not on PATH')
  if (result.code !== 0) throw new Error(`gh ${args[0]} ${args[0] === 'api' ? 'call' : args[1]} failed: ${(result.stderr || '').trim().split('\n')[0] || `exit ${result.code}`}`)
  return JSON.parse(result.stdout)
}

/** Runs `work` over `items`, `GH_PARALLEL` at a time, the answers in the items' order. */
async function pool(items, work) {
  const answers = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      answers[index] = await work(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(GH_PARALLEL, items.length) }, worker))
  return answers
}

/** The UTC days the window touches, YYYY-MM-DD. */
function windowDays(sinceMs, untilMs) {
  const days = []
  for (let day = Math.floor(sinceMs / DAY_MS) * DAY_MS; day < untilMs; day += DAY_MS) days.push(new Date(day).toISOString().slice(0, 10))
  return days
}

/** The name of a job without its matrix and reusable-workflow parts: "windows-e2e (3/8)" → "windows-e2e". */
const family = (name) => /^[^\s(/]+/.exec(String(name ?? '').trim())?.[0] ?? ''

/**
 * Attempt 1 of a run from its jobs: whether tests ran (a code run), when its last job ended, its wall time in
 * minutes from the run's creation, its verdict, the job that ended last (the critical path) and its windows-e2e
 * shards. A run of one attempt has its verdict from GitHub; for a rerun run the verdict of attempt 1 comes from
 * its jobs: cancelled when one was, failure when one failed, else success.
 */
export function attemptOne(run, jobs) {
  const ran = jobs.filter((job) => job.conclusion && job.conclusion !== 'skipped' && time(job.completed_at) !== null)
  const created = time(run.created_at)
  const end = ran.length === 0 ? null : Math.max(...ran.map((job) => time(job.completed_at)))
  let conclusion = run.conclusion
  if (run.run_attempt !== 1) {
    if (ran.some((job) => job.conclusion === 'cancelled')) conclusion = 'cancelled'
    else if (ran.some((job) => job.conclusion === 'failure' || job.conclusion === 'timed_out')) conclusion = 'failure'
    else conclusion = 'success'
  }
  let critical = null
  for (const job of ran) if (!NOT_CRITICAL.has(family(job.name)) && (critical === null || time(job.completed_at) > time(critical.completed_at))) critical = job
  const shards = ran.filter((job) => family(job.name) === 'windows-e2e' && time(job.started_at) !== null)
  return {
    code: ran.some((job) => TEST_JOBS.has(family(job.name))),
    end,
    wall: end === null || created === null ? null : (end - created) / MINUTE_MS,
    conclusion,
    critical: critical === null ? null : family(critical.name),
    windows:
      shards.length === 0
        ? null
        : { longest: Math.max(...shards.map((job) => time(job.completed_at) - time(job.started_at))) / MINUTE_MS, lastEnd: (Math.max(...shards.map((job) => time(job.completed_at))) - created) / MINUTE_MS },
  }
}

/** The CI runs of the window with attempt 1 of each pull request run and push run on main; the merged PRs. */
async function readGithub(options, deps) {
  const slug = options.repo ?? '{owner}/{repo}'
  const calls = { count: 0 }
  const api = (url) => {
    calls.count++
    return ghJson(deps, ['api', '--paginate', '--slurp', `repos/${slug}/${url}`])
  }
  const seen = new Map()
  for (const day of windowDays(options.sinceMs, options.untilMs)) {
    for (const page of await api(`actions/workflows/${CI_WORKFLOW}/runs?per_page=100&created=${day}`)) {
      for (const run of page?.workflow_runs ?? []) {
        const created = time(run.created_at)
        if (created !== null && created >= options.sinceMs && created < options.untilMs) seen.set(run.id, run)
      }
    }
  }
  const wanted = [...seen.values()].filter(
    (run) => (run.event === 'pull_request' || (run.event === 'push' && run.head_branch === 'main')) && run.status === 'completed' && !(run.run_attempt === 1 && run.conclusion === 'cancelled'),
  )
  const runs = await pool(wanted, async (run) => {
    const jobs = (await api(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`)).flatMap((page) => page?.jobs ?? [])
    return { run, first: attemptOne(run, jobs) }
  })
  const day = (ms) => new Date(ms).toISOString().slice(0, 10)
  calls.count++
  const prs = await ghJson(deps, [
    'pr',
    'list',
    ...(options.repo ? ['--repo', options.repo] : []),
    '--state',
    'merged',
    '--search',
    `merged:${day(options.sinceMs)}..${day(options.untilMs - 1)}`,
    '--limit',
    '1000',
    '--json',
    PR_FIELDS,
  ])
  const merged = (Array.isArray(prs) ? prs : []).filter((pr) => {
    const at = time(pr.mergedAt)
    return at !== null && at >= options.sinceMs && at < options.untilMs
  })
  return { runs, merged, calls: calls.count }
}

/** The CI numbers, the documents PRs, the first review round and red main. */
export function githubNumbers({ runs, merged }, options, documents) {
  const prRuns = runs.filter(({ run, first }) => run.event === 'pull_request' && first.code && first.conclusion !== 'cancelled' && first.wall !== null)
  const walls = prRuns.map(({ first }) => first.wall)
  const byJob = {}
  for (const { first } of prRuns) if (first.critical !== null) byJob[first.critical] = (byJob[first.critical] ?? 0) + 1
  const top = Object.entries(byJob).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
  const macos = prRuns.filter(({ first }) => first.critical?.startsWith('macos')).length
  const windows = prRuns.map(({ first }) => first.windows).filter((w) => w !== null)

  const prs = merged.map((pr) => {
    const paths = (Array.isArray(pr.files) ? pr.files : []).map((file) => file?.path).filter((path) => typeof path === 'string')
    return { pr, documents: documents(paths), merged: time(pr.mergedAt), created: time(pr.createdAt) }
  })
  const code = prs.filter((entry) => !entry.documents)
  const ciPerPr = []
  for (const { pr, merged: at, created } of code) {
    if (created === null || created < options.sinceMs) continue
    const own = prRuns.filter(({ run }) => run.head_branch === pr.headRefName && time(run.created_at) >= created && time(run.created_at) <= at)
    if (own.length > 0) ciPerPr.push({ minutes: own.reduce((sum, { first }) => sum + first.wall, 0), runs: own.length })
  }

  let ticketPrs = 0
  let withVerdict = 0
  let firstRejected = 0
  for (const { pr } of prs) {
    if (!TICKET_BRANCH.test(String(pr.headRefName ?? ''))) continue
    ticketPrs++
    const first = verdictComments(pr, options.account).find((comment) => comment.verdict !== null)
    if (first === undefined) continue
    withVerdict++
    if (first.verdict === 'REJECTED') firstRejected++
  }

  const red = redMain(runs, code, options)
  return {
    ci: {
      prCodeRuns: { n: walls.length, median: median(walls), p90: percentile(walls, 0.9), within15: ratio(walls.filter((wall) => wall <= 15).length, walls.length) },
      criticalPath: { n: prRuns.length, macos, macosShare: ratio(macos, prRuns.length), top: top === undefined ? null : { job: top[0], count: top[1] }, byJob },
      windowsE2e: { runs: windows.length, longestShardMedian: median(windows.map((w) => w.longest)), lastShardEndMedian: median(windows.map((w) => w.lastEnd)) },
      mergedCodePrs: {
        n: ciPerPr.length,
        ciMinutesMedian: median(ciPerPr.map((entry) => entry.minutes)),
        ciMinutesP90: percentile(ciPerPr.map((entry) => entry.minutes), 0.9),
        runsMedian: median(ciPerPr.map((entry) => entry.runs)),
      },
    },
    docs: { merged: prs.length, documents: prs.length - code.length, share: ratio(prs.length - code.length, prs.length), perCodePr: ratio(prs.length - code.length, code.length) },
    review: { ticketPrs, withVerdict, firstRejected, share: ratio(firstRejected, withVerdict) },
    redMain: red,
  }
}

/**
 * Red main: an episode runs from the end of a failed attempt of a code push run on main to the end of the next
 * green attempt; one still red at the window's end ends there (`open`). Attempt 1 ends with its last job, the
 * latest attempt of a rerun run at the run's update. A merged code PR was merged over a red push run (worfy-dev-speed
 * ticket 05) when its merge falls between the creation of the failed push run that opened the episode (the merge of
 * the guilty commit: the baseline counts the merges made while that run still ran) and the episode's end, never
 * before the end of the episode before it, so that no merge counts twice. The hours stay from the failure's end.
 */
function redMain(runs, codePrs, options) {
  const ends = []
  for (const { run, first } of runs) {
    if (run.event !== 'push' || !first.code) continue
    const verdict = (conclusion) => (conclusion === 'success' ? 'green' : conclusion === 'failure' || conclusion === 'timed_out' ? 'red' : null)
    if (first.end !== null && verdict(first.conclusion) !== null) ends.push({ at: first.end, verdict: verdict(first.conclusion), created: time(run.created_at) })
    const latest = time(run.updated_at)
    if (run.run_attempt > 1 && latest !== null && verdict(run.conclusion) !== null) ends.push({ at: latest, verdict: verdict(run.conclusion), created: time(run.created_at) })
  }
  ends.sort((a, b) => a.at - b.at)
  const episodes = []
  let start = null
  let mergesFrom = null
  for (const end of ends) {
    if (end.verdict === 'red' && start === null) {
      start = end.at
      mergesFrom = Math.max(end.created ?? end.at, episodes.at(-1)?.end ?? -Infinity)
    } else if (end.verdict === 'green' && start !== null) {
      episodes.push({ start, mergesFrom, end: end.at, open: false })
      start = null
    }
  }
  if (start !== null) episodes.push({ start, mergesFrom, end: options.untilMs, open: true })
  const hours = episodes.reduce((sum, e) => sum + (e.end - e.start), 0) / HOUR_MS
  const over = episodes.map((e) => codePrs.filter(({ merged }) => merged !== null && merged >= e.mergesFrom && merged < e.end).length)
  return {
    episodes: episodes.length,
    open: episodes.filter((e) => e.open).length,
    hours,
    hoursPerWeek: (hours * 7 * DAY_MS) / (options.untilMs - options.sinceMs),
    mergesOverRed: over.reduce((sum, n) => sum + n, 0),
    maxMergesPerEpisode: over.length === 0 ? 0 : Math.max(...over),
  }
}

// ---------------------------------------------------------------------------------------------------
// Transcripts.

/** The parts of a shell command between `&&`, `||`, `;`, `|` and a line break, without a leading loop word or `VAR=x`. */
function commandStarts(command) {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) =>
      part
        .trim()
        .replace(/^(?:(?:until|while|do|then|else|if|!|\{|\()\s+)+/, '')
        .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '')
        .replace(/["']/g, ''),
    )
}

const GH_CI = /^gh\s+(?:pr\s+(?:checks|view)|run\s+(?:view|list|watch))\b/
const TESTS = /^(?:pnpm\s+(?:exec\s+|run\s+)?(?:test(?![:\w])|vitest\b)|npx\s+vitest\b|vitest\b|node\s+\S*vitest-electron\.mjs\b)/
const LOOP = /\b(?:until|while|for)\b[\s\S]*\bdo\b/
const SLEEP = /^sleep\s/

/**
 * What a foreground shell call of an implementer waits for, by the definitions of the retrospective: `gate` (the
 * Harness gate), `tests` (pnpm test or vitest, not e2e), and its poll of CI split as the Orchestrator's recount did:
 * `ci-watch` (gh pr checks --watch, gh run watch), `ci-loop` (a gh read of CI in a loop or after a sleep), `ci-read`
 * (one gh read), `background` (a loop with a sleep that waits for something else: its own background run),
 * `sleep` (a plain sleep). Anything else is null.
 * shortcut: the parts of the command are cut as text, not parsed; a check inside a script file is not seen.
 */
export function waitKind(command) {
  const starts = commandStarts(command)
  if (starts.some((start) => /^node\s+\S*gate\.mjs\b/.test(start))) return 'gate'
  if (starts.some((start) => TESTS.test(start))) return 'tests'
  if (ciWait(command)) return 'ci-watch'
  const sleeps = starts.some((start) => SLEEP.test(start))
  if (starts.some((start) => GH_CI.test(start))) return LOOP.test(command) || sleeps ? 'ci-loop' : 'ci-read'
  if (LOOP.test(command) && sleeps) return 'background'
  return sleeps ? 'sleep' : null
}

/** Whether a shell command runs the Harness gate in its fast mode. */
export const isGateFast = (command) => /gate\.mjs["']?\s+fast\b/.test(command)

const WAITS = ['ci-loop', 'ci-watch', 'ci-read', 'background', 'sleep', 'gate', 'tests']

/** The text of a user message or of a tool result: a string, or its text blocks. */
function textOf(content) {
  if (typeof content === 'string') return content
  return Array.isArray(content) ? content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n') : ''
}

/**
 * One transcript. A main session: only its update notices (worfy's user messages; a tool result that quotes the
 * text is none). A Subagent: its role, its time in the window, its tool calls in the window, each foreground shell
 * call's wait by waitKind with the minutes from the call to its result, its gate fast runs and the guard's pipe
 * refusals among its tool results.
 */
async function readTranscript(path, inWindow, seenTools) {
  const subagent = path.split(/[\\/]/).includes('subagents')
  const found = { subagent, role: null, first: null, last: null, calls: 0, gateFast: 0, pipe: 0, waits: Object.fromEntries(WAITS.map((k) => [k, 0])), boundary: [], continued: [] }
  const pending = new Map()
  let brief
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!subagent && !line.includes('is ready: finish this Wave') && !line.includes('worfy updated to')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const at = time(entry?.timestamp)
    if (at === null) continue
    const content = entry.message?.content
    if (!subagent) {
      if (entry.type !== 'user' || entry.isMeta || !inWindow(at)) continue
      const text = textOf(content).trimStart()
      const boundary = BOUNDARY_NOTICE.exec(text)
      const continued = CONTINUE_NOTICE.exec(text)
      if (boundary) found.boundary.push(boundary[1])
      if (continued) found.continued.push(`${continued[1]} ${continued[2]}`)
      continue
    }
    if (entry.type === 'user' && brief === undefined && !entry.isMeta) brief = textOf(content)
    if (inWindow(at)) {
      found.first = found.first === null ? at : Math.min(found.first, at)
      found.last = found.last === null ? at : Math.max(found.last, at)
    }
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (entry.type === 'assistant' && block?.type === 'tool_use' && typeof block.id === 'string') {
        if (!inWindow(at) || seenTools.has(block.id)) continue
        seenTools.add(block.id)
        found.calls++
        const command = block.name === 'Bash' && typeof block.input?.command === 'string' ? block.input.command : null
        if (command === null) continue
        if (isGateFast(command)) found.gateFast++
        const kind = block.input?.run_in_background === true ? null : waitKind(command)
        if (kind !== null) pending.set(block.id, { kind, at })
      } else if (entry.type === 'user' && block?.type === 'tool_result') {
        const call = pending.get(block.tool_use_id)
        if (call !== undefined) {
          pending.delete(block.tool_use_id)
          found.waits[call.kind] += Math.max(0, at - call.at)
        }
        if (block.is_error === true && seenTools.has(block.tool_use_id) && textOf(block.content).includes(PIPE_REFUSAL)) found.pipe++
      }
    }
  }
  if (subagent) {
    const meta = readMeta(path)
    found.role = roleOf({ subagent: true, agentType: meta.agentType ?? '', name: meta.name ?? '', description: meta.description ?? '', brief: brief ?? '' })
  }
  return found
}

/** The implementers' waits, the Subagents' tool calls and pipe refusals, the update notices. */
async function transcriptNumbers(folders, options) {
  const inWindow = (at) => at >= options.sinceMs && at < options.untilMs
  const seenTools = new Set()
  const files = folders.flatMap((folder) => listTranscripts(folder))
  const implementer = { agents: 0, wall: 0, gateFast: 0, waits: Object.fromEntries(WAITS.map((k) => [k, 0])) }
  let subagentCalls = 0
  let pipe = 0
  const boundary = new Set()
  const continued = new Set()
  for (const file of files.sort()) {
    const found = await readTranscript(file, inWindow, seenTools)
    for (const version of found.boundary) boundary.add(version)
    for (const key of found.continued) continued.add(key)
    if (!found.subagent) continue
    subagentCalls += found.calls
    pipe += found.pipe
    if (found.role !== 'implementer' || found.first === null) continue
    implementer.agents++
    implementer.wall += found.last - found.first
    implementer.gateFast += found.gateFast
    for (const kind of WAITS) implementer.waits[kind] += found.waits[kind]
  }
  const hours = (ms) => ms / HOUR_MS
  const w = implementer.waits
  const ci = w['ci-loop'] + w['ci-watch'] + w['ci-read']
  const slice = WAITS.reduce((sum, kind) => sum + w[kind], 0)
  return {
    transcripts: files.length,
    implementer: {
      agents: implementer.agents,
      wallHours: hours(implementer.wall),
      waitHours: hours(slice),
      waitShare: ratio(slice, implementer.wall),
      ciHours: hours(ci),
      ciLoopHours: hours(w['ci-loop']),
      ciWatchHours: hours(w['ci-watch']),
      ciReadHours: hours(w['ci-read']),
      backgroundHours: hours(w.background),
      sleepHours: hours(w.sleep),
      gateHours: hours(w.gate),
      testHours: hours(w.tests),
      gateFast: implementer.gateFast,
      gateFastPerAgent: ratio(implementer.gateFast, implementer.agents),
    },
    subagentCalls,
    pipe,
    boundary: boundary.size,
    continued: continued.size,
  }
}

// ---------------------------------------------------------------------------------------------------
// The guard's log, the Journals, the Tickets.

/** The files of a folder with this ending, or none when it cannot be read. */
function filesOf(folder, ending) {
  try {
    return readdirSync(folder)
      .filter((name) => name.endsWith(ending))
      .sort()
      .map((name) => join(folder, name))
  } catch {
    return []
  }
}

/** A path as git spells it: forward slashes, no slash at the end. */
const slashed = (path) => path.replaceAll('\\', '/').replace(/(?<=.)\/+$/, '')

/** Whether `cwd` is the repository `root` or a folder in it (its worktrees under .claude/worktrees); a Windows drive in any case. */
export function inProject(cwd, root) {
  if (typeof cwd !== 'string' || cwd === '') return false
  const fold = (path) => (/^[A-Za-z]:/.test(path) ? path.toLowerCase() : path)
  const [c, r] = [fold(slashed(cwd)), fold(slashed(root))]
  return c === r || c.startsWith(r.endsWith('/') ? r : `${r}/`)
}

/** The Project id worfy gives the repository `root` (projectId of src/main/projects/store.ts): `<folder name>-<sha256 of the path>[0:8]`. */
export function projectIdOf(root) {
  const path = slashed(root)
  return `${path.split('/').pop() || 'root'}-${createHash('sha256').update(path).digest('hex').slice(0, 8)}`
}

/** The Subagents' refusals in the window by rule id, of the Project's folders only; a line without a time or a rule is left out. */
function guardRefusals(folder, options, root) {
  const byRule = {}
  let lines = 0
  for (const file of filesOf(folder, '.jsonl')) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.trim() === '') continue
      lines++
      let entry
      try {
        entry = JSON.parse(line)
      } catch {
        continue
      }
      const at = time(entry?.time)
      if (at === null || at < options.sinceMs || at >= options.untilMs) continue
      if (typeof entry.rule !== 'string' || entry.rule === '' || typeof entry.agent_id !== 'string' || entry.agent_id === '') continue
      if (!inProject(entry.cwd, root)) continue
      byRule[entry.rule] = (byRule[entry.rule] ?? 0) + 1
    }
  }
  return { lines, byRule }
}

/** The Project's Autopilot Runs continued after a restart of worfy in the window (`run-continued`, ADR-0108). */
function journalContinued(folder, options, root) {
  const project = projectIdOf(root)
  let continued = 0
  let events = 0
  for (const file of filesOf(folder, '.jsonl')) {
    for (const event of parseJournal(readFileSync(file, 'utf8')).events) {
      events++
      if (event.kind === 'run-continued' && event.project === project && event.at >= options.sinceMs && event.at < options.untilMs) continued++
    }
  }
  return { events, continued }
}

/** The blocked Tickets now: all, those with `Waits: owner`, those of them on a look in Stable. Header lines only. */
function blockedTickets(folder) {
  const counts = { files: 0, blocked: 0, waitsOwner: 0, stableLook: 0 }
  let epics
  try {
    epics = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  } catch {
    return counts
  }
  for (const epic of epics) {
    for (const file of filesOf(join(folder, epic.name, 'issues'), '.md')) {
      counts.files++
      const header = readFileSync(file, 'utf8').split(/\n## /)[0]
      if (!/^Status:\s*blocked\b/m.test(header)) continue
      counts.blocked++
      if (!/^Waits:\s*owner\b/m.test(header)) continue
      counts.waitsOwner++
      if (STABLE_LOOK.test(/^Blocked reason:(.*)$/m.exec(header)?.[1] ?? '')) counts.stableLook++
    }
  }
  return counts
}

// ---------------------------------------------------------------------------------------------------
// The report.

const num = (value, digits = 1) => (value === null || value === undefined ? '—' : String(Number(value.toFixed(digits))))
const min = (value) => (value === null ? '—' : `${num(value)} min`)
const pct = (value) => (value === null ? '—' : `${num(value * 100)} %`)
const hrs = (value) => (value === null ? '—' : `${num(value, 2)} h`)

/** The rows of the table: the metric, the base of the retrospective (the spec's sections on the source and on the goal and numbers), now, the target. */
function rows(r) {
  const { ci, implementer: i, docs, review, guard, redMain: red, owner, stable } = r
  const top = ci.criticalPath.top
  return [
    ['Median wall time of a PR code run', '27.6 min', min(ci.prCodeRuns.median), '≤ 15 min'],
    ['P90 wall time of a PR code run', '60.6 min', min(ci.prCodeRuns.p90), '—'],
    ['PR code runs within 15 min', '21 %', pct(ci.prCodeRuns.within15), '—'],
    ['PR code runs with a macOS job as the critical path', '81 %', pct(ci.criticalPath.macosShare), '≤ 20 %'],
    ['The job most often on the critical path', 'macos-e2e (970 of 1194)', top === null ? '—' : `${top.job} (${top.count} of ${ci.criticalPath.n})`, '—'],
    ['Longest windows-e2e shard with its setup, median', '8.6–12.2 min (median shard)', min(ci.windowsE2e.longestShardMedian), '≤ 10 min'],
    ['End of the last windows-e2e shard after the run start, median', '16–22 min (critic)', min(ci.windowsE2e.lastShardEndMedian), '—'],
    ['CI wall time per merged code PR (attempt 1 of each run), median', '50 min', min(ci.mergedCodePrs.ciMinutesMedian), '—'],
    ['CI runs per merged code PR, median', '2.4 (mean)', num(ci.mergedCodePrs.runsMedian), '—'],
    ['Implementer waiting share (CI poll, gate, unit and contract tests)', '35 %', pct(i.waitShare), '≤ 20 %'],
    ['Implementer CI wait (gh loops, gh run watch, single reads)', '38 h a month', hrs(i.ciHours), '0'],
    ['Implementer CI wait: gh loops / gh run watch / single reads', '27.8 / 2.7 / 7.3 h a month', `${num(i.ciLoopHours, 2)} / ${num(i.ciWatchHours, 2)} / ${num(i.ciReadHours, 2)} h`, '—'],
    ['Implementer wait for its own background runs', '98 h a month', hrs(i.backgroundHours), '—'],
    ['Implementer gate time', '107 h a month', hrs(i.gateHours), '—'],
    ['Gate fast runs per implementer', '2.4', num(i.gateFastPerAgent), '≤ 1.3'],
    ['Documents PRs among merged PRs', '47 %', pct(docs.share), '≤ 20 %'],
    ['Documents PRs per merged code PR', '0.88', num(docs.perCodePr, 2), '—'],
    ['First review round REJECTED (verdict comments of Ticket PRs)', '41 % (verdict files)', pct(review.share), '≤ 25 %'],
    ['Guard refusals per 1000 Subagent tool calls', '26', num(guard.per1000), '≤ 5'],
    ...Object.entries(guard.byRule)
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .map(([rule, entry]) => [`Guard refusals per 1000 Subagent tool calls, ${rule}`, '—', num(entry.per1000), '—']),
    ['Pipe refusals per 1000 Subagent tool calls (transcripts)', '25.4', num(guard.transcriptPipe.per1000), '—'],
    ['Hours of red main per week', '7.7 h (W4)', hrs(red.hoursPerWeek), 'measure'],
    ['Red main episodes', '55 a month', `${red.episodes}${red.open > 0 ? ` (${red.open} still red at the end)` : ''}`, '—'],
    ['Code merges over a red push run, most in one episode', '5 (2026-11-28)', String(red.maxMergesPerEpisode), '≤ 1'],
    ['Code merges over a red push run, all', '—', String(red.mergesOverRed), '—'],
    ['Blocked Tickets waiting for the owner (now)', '23', String(owner.waitsOwner), '—'],
    ['… of them on a look in Stable', '16', String(owner.stableLook), '0'],
    ['Stable updates at a Wave boundary', '0 of ≥ 21', String(stable.boundaryUpdates), '—'],
    ['Waves continued after an update without the owner', '0', `${stable.continued} (Autopilot Runs: ${stable.autopilotContinued})`, 'all'],
  ]
}

function toTable(r) {
  const lines = [
    `Window: ${r.window.since} … ${r.window.until} (${num(r.window.days)} days).`,
    `Sources: ${r.sources.runs} CI runs (${r.sources.ghCalls} gh calls), ${r.sources.prs} merged PRs, ${r.sources.transcripts} transcripts, ${r.sources.guardLines} guard log lines, ${r.sources.journalEvents} Journal events, ${r.sources.tickets} Ticket files.`,
    '',
    '| Metric | Base | Now | Target |',
    '| --- | --- | --- | --- |',
    ...rows(r).map((row) => `| ${row.join(' | ')} |`),
  ]
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------------------------------
// The command.

function isFolder(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** gh answered from a recorded file (--gh-replay): an unrecorded call fails as gh does. */
function replayGh(file) {
  const answers = JSON.parse(readFileSync(file, 'utf8'))
  return async (args) => {
    const key = args.join(' ')
    return Object.hasOwn(answers, key) ? { code: 0, stdout: JSON.stringify(answers[key]), stderr: '' } : { code: 1, stdout: '', stderr: 'no recorded answer for this call' }
  }
}

/**
 * The report over the window: exit code 0, 1 when gh failed, 2 for wrong arguments. `deps` is the system
 * (systemDeps); a test passes a faked gh and documents rule.
 */
export async function devSpeed(args, deps = systemDeps()) {
  let options
  try {
    options = parseArgs(args)
  } catch (error) {
    deps.err(`dev-speed: ${error.message}`)
    return REFUSED
  }
  if (options.help) {
    deps.out(`${HELP}\n`)
    return 0
  }
  const data = dataFolder(deps.env, deps.home, deps.platform)
  const given = (name, value) => (value === undefined ? undefined : resolve(deps.cwd, value))
  const folders = {
    '--transcripts': given('--transcripts', options.transcripts),
    '--guard-log': given('--guard-log', options.guardLog),
    '--journals': given('--journals', options.journals),
    '--tickets': given('--tickets', options.tickets),
  }
  for (const [flag, folder] of Object.entries(folders)) {
    if (folder !== undefined && !isFolder(folder)) {
      deps.err(`dev-speed: ${flag} is not a folder`)
      return REFUSED
    }
  }
  let gh = deps
  if (options.ghReplay !== undefined) {
    try {
      gh = { ...deps, gh: replayGh(resolve(deps.cwd, options.ghReplay)) }
    } catch (error) {
      deps.err(`dev-speed: cannot read --gh-replay: ${error.message}`)
      return REFUSED
    }
  }
  let github
  try {
    github = await readGithub(options, gh)
  } catch (error) {
    deps.err(`dev-speed: ${error.message}`)
    return FAILED
  }
  const numbers = githubNumbers(github, options, deps.documents)
  const transcripts = await transcriptNumbers(folders['--transcripts'] === undefined ? defaultTranscriptFolders(deps.env, deps.home) : [folders['--transcripts']], options)
  // The main checkout of this repository, also when the script runs from a worktree (repoRoot of agent-cost.mjs).
  const root = options.project === undefined ? dirname(SCRIPTS).split(`${sep}.claude${sep}worktrees${sep}`)[0] : isAbsolute(options.project) ? options.project : resolve(deps.cwd, options.project)
  const guard = guardRefusals(folders['--guard-log'] ?? join(data, 'guard-log'), options, root)
  const journal = journalContinued(folders['--journals'] ?? journalsFolder(deps.env, deps.home, deps.platform), options, root)
  const tickets = blockedTickets(folders['--tickets'] ?? join(dirname(SCRIPTS), '.scratch'))
  const per1000 = (count) => (transcripts.subagentCalls > 0 ? (count * 1000) / transcripts.subagentCalls : null)
  const refusals = Object.values(guard.byRule).reduce((sum, n) => sum + n, 0)
  const report = {
    window: { since: new Date(options.sinceMs).toISOString(), until: new Date(options.untilMs).toISOString(), days: (options.untilMs - options.sinceMs) / DAY_MS },
    sources: { runs: github.runs.length, ghCalls: github.calls, prs: github.merged.length, transcripts: transcripts.transcripts, guardLines: guard.lines, journalEvents: journal.events, tickets: tickets.files },
    ci: numbers.ci,
    implementer: transcripts.implementer,
    docs: numbers.docs,
    review: numbers.review,
    guard: {
      subagentCalls: transcripts.subagentCalls,
      refusals,
      per1000: per1000(refusals),
      byRule: Object.fromEntries(Object.entries(guard.byRule).map(([rule, count]) => [rule, { count, per1000: per1000(count) }])),
      transcriptPipe: { count: transcripts.pipe, per1000: per1000(transcripts.pipe) },
    },
    redMain: numbers.redMain,
    owner: { blocked: tickets.blocked, waitsOwner: tickets.waitsOwner, stableLook: tickets.stableLook },
    stable: { boundaryUpdates: transcripts.boundary, continued: transcripts.continued, autopilotContinued: journal.continued },
  }
  deps.out(options.json ? `${JSON.stringify(report, null, 2)}\n` : toTable(report))
  return 0
}

/** The real system: the environment and folders of the process, gh on PATH, the documents rule of ci-scope.mjs. */
export function systemDeps() {
  return {
    env: process.env,
    home: homedir(),
    platform: process.platform,
    cwd: process.cwd(),
    gh: (args, cwd) =>
      new Promise((done) => {
        execFile(
          'gh',
          args,
          { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120_000, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } },
          (error, stdout, stderr) => {
            if (error?.code === 'ENOENT') done({ code: null, stdout: '', stderr: '', missing: true })
            else done({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr })
          },
        )
      }),
    documents: (paths) => paths.length > 0 && spawnSync(process.execPath, [join(SCRIPTS, 'ci-scope.mjs'), '--documents'], { input: `${paths.join('\n')}\n`, encoding: 'utf8' }).status === 0,
    out: (text) => process.stdout.write(text),
    err: (line) => process.stderr.write(`${line}\n`),
  }
}

function runAsScript() {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (runAsScript()) process.exitCode = await devSpeed(process.argv.slice(2))
