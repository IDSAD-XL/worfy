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
// commit only. Each of SUPERSEDED_ON_PUSH has a concurrency group across pushes in ci.yml, and GitHub
// cancels its waiting job when a newer push comes. So on a push (CI_EVENT push) whose commit (CI_SHA)
// is no longer the tip of main (CI_MAIN_TIP, read by ci-ok just before), a cancelled job of that list
// is superseded: the push run of the newer commit runs it on code that holds this one. The run then
// ends cancelled, which harness/bin/land reads as no verdict. Its limit: a job of the list cancelled
// for another reason (its timeout-minutes) on a commit main has moved past reads the same way; the
// newer run runs that job again. An unknown tip (empty) leaves the cancel red.

import process from 'node:process'

const SUPERSEDED_ON_PUSH = ['macos-tests', 'macos-e2e', 'macos-package', 'harness-standalone']

/** The tip of main when this run is a push that main has moved past since, else null. */
function newerTip(env) {
  const tip = env.CI_MAIN_TIP ?? ''
  return env.CI_EVENT === 'push' && tip !== '' && (env.CI_SHA ?? '') !== '' && tip !== env.CI_SHA ? tip : null
}

function verdict(raw, tip) {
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
    if (needed && result === 'cancelled' && tip && SUPERSEDED_ON_PUSH.includes(name)) {
      lines.push(`${name}: cancelled (needed; superseded: main is at ${tip.slice(0, 8)} now, and its push run runs ${name})`)
      continue
    }
    lines.push(`${name}: ${result} (${needed ? 'needed' : 'not needed'})`)
    if (result !== wanted) problems.push(`${name}: ${result}, expected ${wanted}`)
  }
  return { lines, problems }
}

const { lines, problems } = verdict(process.env.NEEDS, newerTip(process.env))
for (const line of lines) process.stdout.write(`${line}\n`)
if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`ci-ok: ${problem}\n`)
  process.exitCode = 1
} else {
  process.stdout.write('ci-ok: every job the run needs succeeded\n')
}
