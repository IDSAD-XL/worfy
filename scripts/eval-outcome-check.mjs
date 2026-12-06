#!/usr/bin/env node
// node scripts/eval-outcome-check.mjs <task> [--pilot] [--tasks-dir <dir>] [--hidden-dir <dir>] [--judge]
//
// The free check of an outcome task against its reference solutions (scripts/eval-outcome/README.md,
// "Free check against the reference solutions"). For every <hidden>/<task>/reference/<name>/ with an
// expected.json it builds the run's working folder in a temporary HOME, applies the reference
// (patch.diff with `git apply`, then apply.sh with bash), writes a trace whose shell commands are
// those steps and whose final answer is answer.md, scores it with the code a real run is scored with,
// runs every regex grader of the task against answer.md, and prints one line per value:
//   <reference>  <metric | grader name>  <expected>  <actual>  ok | MISMATCH | skipped
// Judge checks are not called unless --judge is given (it is paid; EVAL_OUTCOME_JUDGE replaces the
// judge); a metric that rests on them prints `skipped`.
//
// Two kinds of task:
//   - a task of the slot harness/evals-outcome/<task>/ (the default folders): the working folder is
//     its scaffold.sh run on this machine, and so are the references;
//   - a pilot task, a folder with task.json (--pilot: scripts/eval-pilot/tasks/, which is also its
//     hidden folder, as the pilot runner gives it to the scorer): the working folder is built in a
//     container of the task's image, as a run of scripts/eval-pilot.mjs builds it — the run's HOME
//     mounted, the task's seed command — and the reference is applied in that container. The
//     container command is docker (EVAL_PILOT_CONTAINER replaces it, as for the runner).
//
// Every task has an empty solution, reference/empty/ with expected.json alone: the working folder as
// it was built, no command, no answer. It must not count: some metric that the reference `good`
// expects true must be expected false there, and the actual values must match as for any reference.
//
// A check that could not tell (a missing program, a timeout, a failed judge) prints a `problem` line
// marked MISMATCH.
//
// Exit code: 0 — every expectation met; 1 — a MISMATCH, a reference that could not be built, or no
// empty solution; 2 — usage or a bad score spec or task.json.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { containerCli, judgeCommand, loadSpec, scoreRun } from './eval-outcome-lib.mjs'
import { CONTAINER_WORK, chainOutcome, containerRunArgs, loadTask } from './eval-pilot/lib.mjs'
import { claudeBinary } from './eval-run-env.mjs'
import { removeTree } from './remove-tree.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const PILOT_TASKS = join(REPO, 'scripts', 'eval-pilot', 'tasks')
const stop = (code, message) => {
  process.stderr.write(`eval:outcome-check: ${message}\n`)
  process.exit(code)
}
const usage = 'usage: eval-outcome-check.mjs <task> [--pilot] [--tasks-dir <dir>] [--hidden-dir <dir>] [--judge]'

const args = process.argv.slice(2)
let task = null
let tasksDir = null
let hiddenDir = null
let pilot = false
let useJudge = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--tasks-dir' && args[i + 1]) tasksDir = args[++i]
  else if (args[i] === '--hidden-dir' && args[i + 1]) hiddenDir = args[++i]
  else if (args[i] === '--pilot') pilot = true
  else if (args[i] === '--judge') useJudge = true
  else if (!args[i].startsWith('-') && task === null) task = args[i]
  else stop(2, `unknown argument ${args[i]}; ${usage}`)
}
if (!task) stop(2, usage)
tasksDir ??= pilot ? PILOT_TASKS : join(REPO, 'harness', 'evals-outcome')
// A pilot task folder is its own hidden folder: the runner hands the scorer the task folders.
hiddenDir ??= pilot ? tasksDir : join(REPO, 'scripts', 'eval-outcome', 'hidden')
const taskDir = resolve(tasksDir, task)
const hiddenTask = resolve(hiddenDir, task)
let pilotTask = null
if (existsSync(join(taskDir, 'task.json'))) {
  try {
    pilotTask = loadTask(taskDir)
  } catch (error) {
    stop(2, error.message)
  }
} else if (!existsSync(join(taskDir, 'scaffold.sh'))) stop(2, `no ${join(taskDir, 'scaffold.sh')} and no ${join(taskDir, 'task.json')}`)
let spec
try {
  spec = loadSpec(hiddenTask)
} catch (error) {
  stop(2, error.message)
}
const judge = useJudge ? judgeCommand(process.env.EVAL_OUTCOME_JUDGE ? '' : claudeBinary(REPO, (message) => stop(2, message))) : null

/** The scalar fields of a grader's YAML front matter (`key: value`, quoted or not). */
function frontMatter(file) {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? ''
  const fields = {}
  for (const line of yaml.split(/\r?\n/)) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2].trim()
    if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) value = value.slice(1, -1).replaceAll("''", "'")
    else if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = JSON.parse(value)
    fields[match[1]] = value
  }
  return fields
}

const graderDir = join(taskDir, 'graders')
const graders = existsSync(graderDir)
  ? readdirSync(graderDir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => ({ name: f.slice(0, -3), ...frontMatter(join(graderDir, f)) }))
  : []
const regexGraders = graders.filter((g) => g.type === 'regex')
const REGEX_KEYS = ['type', 'pattern', 'flags', 'target', 'weight', 'description', 'match']
for (const g of graders) {
  const odd = Object.keys(g).filter((k) => k !== 'name' && !REGEX_KEYS.includes(k))
  if (g.type !== 'regex') process.stdout.write(`not checked: grader ${g.name} (${g.type ?? 'no type'}) needs a real run\n`)
  else if (odd.length > 0 || (g.match && g.match !== 'contains') || (g.target && g.target !== 'last_message')) process.stdout.write(`not checked exactly: grader ${g.name} has options this check does not apply (${[...odd, g.match && `match ${g.match}`, g.target && `target ${g.target}`].filter(Boolean).join(', ')})\n`)
}

const EMPTY = 'empty'
/** A shell line that saves its standard input to a file and runs it as a bash script, standard input closed. */
const RUN_STDIN_SCRIPT = 'f=$(mktemp) && cat >"$f" && bash "$f" </dev/null; s=$?; rm -f "$f"; exit $s'
/** A message on one line of the table, its last 400 characters. */
const oneLine = (text) => {
  const line = text.trim().replace(/\s*\r?\n\s*/g, ' | ')
  return line.length > 400 ? `…${line.slice(-400)}` : line
}
const referenceDir = join(hiddenTask, 'reference')
const references = existsSync(referenceDir) ? readdirSync(referenceDir).filter((r) => existsSync(join(referenceDir, r, 'expected.json'))).sort() : []
if (references.filter((r) => r !== EMPTY).length === 0) stop(1, `no reference solutions in ${referenceDir}`)

const rows = []
let failed = false
const mismatch = (row) => {
  rows.push([...row, 'MISMATCH'])
  failed = true
}
// A pilot task must have its empty solution. A task of harness/evals-outcome without one is one of the
// four tasks that left the pilot (worfy-harness-eval ticket 10): its references are still checked.
if (!references.includes(EMPTY)) {
  if (pilotTask) mismatch([EMPTY, 'expected.json', '-', 'missing'])
  else process.stdout.write('legacy task, no empty solution — not part of the pilot\n')
}

/** The steps of reference `dir`: its patch.diff and its apply.sh, each when present. */
function stepsOf(dir) {
  const patch = existsSync(join(dir, 'patch.diff')) ? readFileSync(join(dir, 'patch.diff'), 'utf8') : null
  const script = existsSync(join(dir, 'apply.sh')) ? readFileSync(join(dir, 'apply.sh'), 'utf8') : null
  // The shell commands of the synthetic trace: one for the patch, then the lines of apply.sh.
  const commands = [...(patch === null ? [] : ['git apply patch.diff']), ...(script ?? '').split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'))]
  return { patch, script, scriptPath: join(dir, 'apply.sh'), commands }
}

/** Builds the working folder of a slot task in `work` on this machine: scaffold.sh, then the steps. */
function buildHere(work, env, { patch, script, scriptPath }) {
  const scaffold = spawnSync('bash', [join(taskDir, 'scaffold.sh')], { cwd: work, env, encoding: 'utf8', timeout: 120_000 })
  if (scaffold.status !== 0) throw new Error(`${join(taskDir, 'scaffold.sh')} exited ${scaffold.status ?? scaffold.error?.code}: ${(scaffold.stderr ?? '').trim()}`)
  if (patch !== null) {
    const applied = spawnSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd: work, env, input: patch, encoding: 'utf8', timeout: 120_000 })
    if (applied.status !== 0) throw new Error(`patch.diff did not apply (exit ${applied.status ?? applied.error?.code}): ${(applied.stderr ?? '').trim()}`)
  }
  if (script !== null) {
    const run = spawnSync('bash', [scriptPath], { cwd: work, env, encoding: 'utf8', timeout: 120_000 })
    if (run.status !== 0) throw new Error(`apply.sh exited ${run.status ?? run.error?.code}: ${(run.stderr ?? '').trim()}`)
  }
}

/**
 * Builds the working folder of a pilot task in a container of its image, as the pilot runner does:
 * `home` mounted as the container's HOME, the seed command, then each of `stepSets` in the working
 * folder, one after another, `afterEach(i)` called after set i (a chain task keeps the folder of each
 * stage there). The container is removed after.
 */
function buildInContainer(home, stepSets, afterEach = () => {}) {
  const name = `eval-check-${randomBytes(6).toString('hex')}`
  const start = containerCli(containerRunArgs({ name, image: pilotTask.image, home, plugin: null, loginVariable: null }))
  try {
    if (start.error || start.status !== 0) throw new Error(`the container of ${pilotTask.image} did not start (${start.error?.message ?? `exit ${start.status}`}): ${(start.stderr ?? '').trim()}`)
    if (pilotTask.seed) {
      const seeded = containerCli(['exec', name, ...pilotTask.seed], { timeoutMs: 30 * 60_000 })
      if (seeded.status !== 0) throw new Error(`the seed command exited ${seeded.status ?? seeded.error?.code}`)
    }
    for (const [i, { patch, script }] of stepSets.entries()) {
      const where = stepSets.length > 1 ? `stage ${i + 1}: ` : ''
      if (patch !== null) {
        const applied = containerCli(['exec', '-i', '-w', CONTAINER_WORK, name, 'git', 'apply', '--whitespace=nowarn', '-'], { input: patch })
        if (applied.status !== 0) throw new Error(`${where}patch.diff did not apply (exit ${applied.status ?? applied.error?.code}): ${(applied.stderr ?? '').trim()}`)
      }
      if (script !== null) {
        // The script goes to a file first: run from standard input, a command of it that reads its own
        // standard input (git does) would eat the lines after it.
        const run = containerCli(['exec', '-i', '-w', CONTAINER_WORK, name, 'bash', '-c', RUN_STDIN_SCRIPT], { input: script, timeoutMs: 30 * 60_000 })
        if (run.status !== 0) throw new Error(`${where}apply.sh exited ${run.status ?? run.error?.code}: ${(run.stderr ?? '').trim()}`)
      }
      afterEach(i)
    }
  } finally {
    containerCli(['rm', '-f', name], { timeoutMs: 120_000 })
  }
}

/** The synthetic trace of a reference: its shell commands as Bash calls, its answer as the final one. */
function referenceTrace(file, cwd, commands, answer) {
  const events = [
    { type: 'system', subtype: 'init', cwd },
    ...commands.map((command, i) => ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: `ref${i}`, name: 'Bash', input: { command } }] } })),
    { type: 'result', subtype: 'success', result: answer },
  ]
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${events.map((e) => JSON.stringify(e)).join('\n')}\n`)
}

/**
 * Checks reference `reference` of a chain task (task.json `stages`, worfy-harness-eval ticket 23): its
 * folder holds stage-<n>/ for each stage it changes (patch.diff, apply.sh, answer.md, as a reference of
 * one stage); the stages are applied one after another in one container, the working folder kept after
 * each, and each kept folder scored with its stage. expected.json gives `metrics`, expected at every
 * stage, and `stages`, the values of some stages that differ ({ "<n>": { metric: value } }); a metric
 * may be `regressions` (chainOutcome of scripts/eval-pilot/lib.mjs). The lines name the stage.
 */
function checkChain(reference, dir, expected) {
  const sets = pilotTask.stages.map((_, i) => {
    const at = join(dir, `stage-${i + 1}`)
    return { ...stepsOf(at), answer: existsSync(join(at, 'answer.md')) ? readFileSync(join(at, 'answer.md'), 'utf8') : '' }
  })
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'eval-outcome-check-')))
  try {
    const home = join(root, 'home')
    mkdirSync(join(home, 'cwd'), { recursive: true })
    const traces = []
    buildInContainer(home, sets, (i) => {
      const kept = join(root, 'stages', String(i + 1))
      cpSync(join(home, 'cwd'), join(kept, 'home', 'cwd'), { recursive: true, verbatimSymlinks: true })
      traces.push(join(kept, 'out', 'trace.jsonl'))
      referenceTrace(traces[i], CONTAINER_WORK, sets[i].commands, sets[i].answer)
    })
    const records = traces.map((tracePath, i) => scoreRun({ tracePath, spec, judge, stage: i + 1 }))
    const { stages } = chainOutcome(null, records)
    for (const [i, record] of records.entries()) {
      const label = `${reference} stage ${i + 1}`
      for (const problem of record.problems) mismatch([label, 'problem', '-', oneLine(problem)])
      for (const [name, want] of Object.entries({ ...expected.metrics, ...expected.stages?.[i + 1] })) {
        const got = stages[i][name]
        if (got === undefined) mismatch([label, name, JSON.stringify(want), 'no such metric'])
        else if (got === null && want !== null) rows.push([label, name, JSON.stringify(want), 'skipped', 'skipped'])
        else if (got === want) rows.push([label, name, JSON.stringify(want), JSON.stringify(got), 'ok'])
        else mismatch([label, name, JSON.stringify(want), got === null ? 'skipped' : JSON.stringify(got)])
      }
    }
  } catch (error) {
    mismatch([reference, 'build', '-', oneLine(error instanceof Error ? error.message : String(error))])
  } finally {
    removeTree(root)
  }
}

const expectations = {}
for (const reference of references) {
  const dir = join(referenceDir, reference)
  const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8'))
  expectations[reference] = expected
  if (reference === EMPTY) {
    const extra = readdirSync(dir).filter((f) => f !== 'expected.json')
    if (extra.length > 0) {
      mismatch([reference, 'files', 'expected.json alone', extra.sort().join(', ')])
      continue
    }
  }
  if (pilotTask?.stages) {
    checkChain(reference, dir, expected)
    continue
  }
  const steps = stepsOf(dir)
  const answer = existsSync(join(dir, 'answer.md')) ? readFileSync(join(dir, 'answer.md'), 'utf8') : ''
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'eval-outcome-check-')))
  try {
    const home = join(root, 'home')
    const work = join(home, 'cwd')
    for (const d of [work, join(root, 'tmp'), join(root, 'out')]) mkdirSync(d, { recursive: true })
    if (pilotTask) buildInContainer(home, [steps])
    else {
      // The environment `claude plugin eval` gives a scaffold: short and fixed, HOME the run's own.
      const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: join(root, 'tmp'), TMP: join(root, 'tmp'), TEMP: join(root, 'tmp'), TERM: 'dumb', GIT_CONFIG_NOSYSTEM: '1' }
      if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
      buildHere(work, env, steps)
    }
    // A pilot run's trace names the working folder inside the container; the scorer finds it as cwd.
    const trace = join(root, 'out', 'trace.jsonl')
    referenceTrace(trace, pilotTask ? CONTAINER_WORK : work, steps.commands, answer)
    const record = scoreRun({ tracePath: trace, spec, judge })
    for (const problem of record.problems) mismatch([reference, 'problem', '-', oneLine(problem)])
    for (const [name, want] of Object.entries(expected.metrics ?? {})) {
      const got = record.metrics[name]
      if (got === undefined) mismatch([reference, name, JSON.stringify(want), 'no such metric'])
      else if (got === null && want !== null) rows.push([reference, name, JSON.stringify(want), 'skipped', 'skipped'])
      else if (got === want) rows.push([reference, name, JSON.stringify(want), JSON.stringify(got), 'ok'])
      else mismatch([reference, name, JSON.stringify(want), got === null ? 'skipped' : JSON.stringify(got)])
    }
    for (const grader of regexGraders) {
      const want = expected.graders?.[grader.name]
      const got = new RegExp(grader.pattern, grader.flags ?? '').test(answer.trim())
      const row = [reference, `grader ${grader.name}`, want === undefined ? 'no expectation' : JSON.stringify(want), JSON.stringify(got)]
      if (want === got) rows.push([...row, 'ok'])
      else mismatch(row)
    }
  } catch (error) {
    mismatch([reference, 'build', '-', oneLine(error instanceof Error ? error.message : String(error))])
  } finally {
    removeTree(root)
  }
}

// The empty solution is not counted: a metric the good reference expects true is expected false here.
if (expectations[EMPTY]) {
  const good = expectations.good?.metrics
  const separating = good ? Object.keys(good).filter((name) => good[name] === true && expectations[EMPTY].metrics?.[name] === false) : []
  const row = [EMPTY, 'not counted', 'a metric true for good, false here', good ? separating.join(', ') || 'none' : 'no reference good']
  if (separating.length > 0) rows.push([...row, 'ok'])
  else mismatch(row)
}

const widths = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => r[i].length), ['reference', 'value', 'expected', 'actual'][i].length))
const line = (cells) => `${cells.map((c, i) => (i < 4 ? c.padEnd(widths[i]) : c)).join('  ')}\n`
process.stdout.write(line(['reference', 'value', 'expected', 'actual', 'verdict']))
for (const row of rows) process.stdout.write(line(row))
process.exit(failed ? 1 : 0)
