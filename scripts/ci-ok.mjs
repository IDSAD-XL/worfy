#!/usr/bin/env node
// The verdict of the job `ci-ok` of the CI workflow (.github/workflows/ci.yml): the one check a
// merge reads.
//
//   NEEDS='<toJSON(needs)>' node scripts/ci-ok.mjs
//
// NEEDS is the `needs` context of ci-ok: every other job of the workflow, each with its `result`, and
// `changes` with the output `expect` that scripts/ci-scope.mjs wrote — `true` for each job the run
// needs. The verdict is green (exit code 0) when `changes` succeeded and every other job matches
// it: a job the run needs succeeded, a job it does not need was skipped (a change of documents only
// skips the tests, and that counts as green). Red (exit code 1) when a job failed or was cancelled,
// when a needed job was skipped, when a job ran that was not needed, and when the jobs of NEEDS and the
// keys of `expect` differ — a job added to ci.yml but not to ci-scope.mjs, or the other way round.
// One line per job is printed either way. Every job decides: windows-e2e, the last job that only
// warned, blocks since ten push runs on main in a row had all its shards green.
//
// One cancel is green (worfy-dev-speed ticket 14): a push to main runs the macOS jobs of its newest
// commit only. Each part of a job of SUPERSEDED_ON_PUSH has a concurrency group across pushes in
// ci.yml, and GitHub cancels its waiting job when a newer push comes. So on a push (CI_EVENT push)
// whose commit (CI_SHA) is no longer the tip of main (CI_MAIN_TIP, read by ci-ok just before), a
// cancelled job of that list is superseded when the jobs of this run (CI_JOBS_FILE: the REST API
// answer for them, read by ci-ok just before) show that each part of it either succeeded or was
// cancelled before it started, in a part that has such a group: the push run of the newer commit
// runs it on code that holds this one. The run then ends cancelled, which harness/bin/land reads as
// no verdict. A part that started — a runner took it or it has a step — and ended cancelled hit its
// timeout-minutes or was cancelled by hand: red, as a failed part is. started_at does not tell: GitHub
// fills it for a job that waits as well. A list that cannot be read, is not the whole run or lacks a
// part's runner fields, and an unknown tip (empty), leave the cancel red.

import { readFileSync } from 'node:fs'
import process from 'node:process'

// For each job, whether a part of it (its name as the REST API gives it) has a group across pushes.
const SUPERSEDED_ON_PUSH = {
  'macos-tests': () => true,
  'macos-e2e': () => true,
  'macos-package': () => true,
  // only its macOS part: the Linux and Windows parts run on every push, and a cancel of theirs is never superseded
  'harness-standalone': (part) => part === 'harness-standalone (macos-latest)',
}

/** The tip of main when this run is a push that main has moved past since, else null. */
function newerTip(env) {
  const tip = env.CI_MAIN_TIP ?? ''
  return env.CI_EVENT === 'push' && tip !== '' && (env.CI_SHA ?? '') !== '' && tip !== env.CI_SHA ? tip : null
}

/** The jobs of this run from the file the REST API answer was saved to: { jobs } or { why } when they cannot be told. */
function runJobs(file) {
  if (!file) return { why: 'no list of the jobs of this run (CI_JOBS_FILE)' }
  let list
  try {
    list = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return { why: `the jobs of this run cannot be read (${error instanceof Error ? error.message : String(error)})` }
  }
  if (!Array.isArray(list?.jobs)) return { why: 'the list of the jobs of this run has no "jobs"' }
  if (list.total_count !== list.jobs.length) return { why: `the list holds ${list.jobs.length} of ${list.total_count} jobs of this run` }
  return { jobs: list.jobs }
}

/** Whether a runner ever took the job: a runner, or a step. Missing fields count as started. */
function started(part) {
  const empty = (field) => field in part && (part[field] === null || part[field] === '' || part[field] === 0)
  const noRunner = empty('runner_name') && empty('runner_id')
  return !(noRunner && Array.isArray(part.steps) && part.steps.length === 0)
}

/** Whether every part of job `name` succeeded or waited until a newer push cancelled it: { waited } or { why }. */
function superseded(name, jobs, inGroup) {
  const parts = jobs.filter((part) => typeof part?.name === 'string' && (part.name === name || part.name.startsWith(`${name} (`)))
  if (parts.length === 0) return { why: `no job of this run is named ${name}` }
  const waited = []
  for (const part of parts) {
    if (part.conclusion === 'success') continue
    if (part.conclusion !== 'cancelled') return { why: `${part.name}: ${part.conclusion}` }
    if (started(part)) return { why: `${part.name} was cancelled after it started (its timeout-minutes, or by hand)` }
    if (!inGroup(part.name)) return { why: `${part.name} was cancelled before it started, but has no group across pushes` }
    waited.push(part.name)
  }
  if (waited.length === 0) return { why: `no part of ${name} was cancelled while it waited` }
  return { waited }
}

function verdict(raw, tip, jobsFile) {
  let needs
  try {
    needs = JSON.parse(raw ?? '')
  } catch {
    return { lines: [], problems: ['NEEDS is not JSON'] }
  }
  const changes = needs?.changes
  if (!changes) return { lines: [], problems: ['NEEDS has no job "changes"'] }
  if (changes.result !== 'success') return { lines: [`changes: ${changes.result}`], problems: [`changes: ${changes.result}, so no job knows what to run`] }
  let expect
  try {
    expect = JSON.parse(changes.outputs?.expect ?? '')
  } catch {
    return { lines: [], problems: ['the output "expect" of changes is not JSON'] }
  }
  const lines = []
  const problems = []
  // the jobs of this run, read once, at the first cancel that may be superseded
  let run = null
  const jobs = Object.keys(needs).filter((name) => name !== 'changes')
  for (const name of Object.keys(expect)) if (!jobs.includes(name)) problems.push(`${name}: in "expect" of changes, but ci-ok does not need it`)
  for (const name of jobs) {
    const result = needs[name]?.result
    if (!(name in expect)) {
      problems.push(`${name}: ci-ok needs it, but scripts/ci-scope.mjs does not name it`)
      continue
    }
    const needed = expect[name] === true
    const wanted = needed ? 'success' : 'skipped'
    const inGroup = Object.hasOwn(SUPERSEDED_ON_PUSH, name) ? SUPERSEDED_ON_PUSH[name] : null
    if (needed && result === 'cancelled' && tip && inGroup) {
      run ??= runJobs(jobsFile)
      const answer = run.jobs ? superseded(name, run.jobs, inGroup) : { why: run.why }
      if (answer.waited) {
        lines.push(`${name}: cancelled (needed; superseded: main is at ${tip.slice(0, 8)} now, and its push run runs ${name}; never started: ${answer.waited.join(', ')})`)
        continue
      }
      lines.push(`${name}: cancelled (needed; not superseded: ${answer.why})`)
      problems.push(`${name}: ${result}, expected ${wanted}`)
      continue
    }
    lines.push(`${name}: ${result} (${needed ? 'needed' : 'not needed'})`)
    if (result !== wanted) problems.push(`${name}: ${result}, expected ${wanted}`)
  }
  return { lines, problems }
}

const { lines, problems } = verdict(process.env.NEEDS, newerTip(process.env), process.env.CI_JOBS_FILE ?? '')
for (const line of lines) process.stdout.write(`${line}\n`)
if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`ci-ok: ${problem}\n`)
  process.exitCode = 1
} else {
  process.stdout.write('ci-ok: every job the run needs succeeded\n')
}
