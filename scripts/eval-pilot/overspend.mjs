#!/usr/bin/env node
// node scripts/eval-pilot/overspend.mjs --results <dir>… --out <md> [--pilot <dir>…] [--dropped <json>] [--tasks <dir>] [--allow-deviations]
//
// The overspend measure (worfy-harness-eval ticket 13): whether worfy spends more than Claude Code
// without the plugin on a simple request, and on a complex one without winning anything. --results are
// the results folders of the cost requests (the family `cost` of scripts/eval-pilot/tasks/), --pilot
// the folders of the pilot, for the complex rule. It reads records and traces; it runs nothing and
// calls no model.
//
// The rule. A simple request (four questions, four small edits) is an overspend when the median cost of
// worfy is more than twice that of the other branch, or when worfy started a subagent or a gate where
// the other branch answered right without one. A complex request is an overspend when worfy is dearer
// per solved run of the pilot and wins on no headline metric; dearer with a win is a price printed next
// to the win. Which runs count is the rule of the pilot (report.mjs, collect).
//
// The records do not name the gate, so the Bash commands of the trace do (gateRuns).
//
// Exit code: 0 — the report is written, an overspend or not; 1 — the records are wrong, or have
// deviations without --allow-deviations (nothing written); 2 — usage; 4 — personal data in the text
// (nothing written).
import { existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { median } from '../eval-outcome-stats.mjs'
import { readTrace } from '../eval-outcome-lib.mjs'
import { analyse, cell, collect, costUnknown, loadInput, readDropped, runCli, SCBENCH_READING, table, TASKS_DIR, usd } from './report.mjs'

/** A median cost of worfy above this many times the other branch's is an overspend. */
export const OVERSPEND_FACTOR = 2
/** The rounding of the ratio of two sums of prices: exactly 2 times must not come out above 2. */
const RATIO_TOLERANCE = 1e-9

const fail = (message) => {
  throw new Error(message)
}

// --- the rule --------------------------------------------------------------------------------------

/** The median cost of the runs of one branch of a request; a run of unknown cost (null) is left out. Throws on an odd run. */
function medianCost(branch, runs) {
  if (!Array.isArray(runs) || runs.length === 0) fail(`${branch}: no run of this request`)
  for (const run of runs) {
    if (run.cost_usd !== null && !(typeof run.cost_usd === 'number' && Number.isFinite(run.cost_usd) && run.cost_usd > 0)) fail(`${branch}: the cost of a run is ${run.cost_usd}, expected a number above 0, or null when it is unknown`)
    if (run.correct !== null && typeof run.correct !== 'boolean') fail(`${branch}: "correct" of a run is ${run.correct}, expected true, false, or null when it is unknown`)
    if (!Array.isArray(run.subagents)) fail(`${branch}: "subagents" of a run is not a list`)
    if (!Number.isInteger(run.gates) || run.gates < 0) fail(`${branch}: "gates" of a run is ${run.gates}, expected a whole number`)
  }
  const costs = runs.map((run) => run.cost_usd).filter((cost) => cost !== null)
  if (costs.length === 0) fail(`${branch}: no cost of this request is known`)
  return median(costs)
}

/**
 * The rule for a simple request. `worfy` and `bare` are the runs of the two branches that count, each
 * { cost_usd, correct, subagents, gates }. Returns { overspend, ratio, causes }: a cause is the cost
 * above OVERSPEND_FACTOR, or a subagent or a gate in any worfy run while a run of the other branch was
 * right without one.
 */
export function simpleOverspend({ worfy, bare }) {
  const [worfyUsd, bareUsd] = [medianCost('worfy', worfy), medianCost('bare-bypass', bare)]
  const ratio = worfyUsd / bareUsd
  const causes = []
  if (ratio > OVERSPEND_FACTOR * (1 + RATIO_TOLERANCE)) causes.push({ kind: 'cost', ratio })
  const subagents = [...new Set(worfy.flatMap((run) => run.subagents))]
  if (subagents.length > 0 && bare.some((run) => run.correct === true && run.subagents.length === 0)) causes.push({ kind: 'subagent', subagents })
  const gates = worfy.filter((run) => run.gates > 0).length
  if (gates > 0 && bare.some((run) => run.correct === true && run.gates === 0)) causes.push({ kind: 'gate', runs: gates })
  return { overspend: causes.length > 0, ratio, causes }
}

/**
 * The rule for a complex request: the cost per solved run of the two branches in the pilot (null: the
 * branch solved nothing, which is dearer than any price) and the headline metrics worfy wins on.
 * `outcome` is 'overspend', 'dearer, with a win', 'not dearer', or 'not comparable' when neither solved.
 */
export function complexOverspend({ worfyUsdPerSolved, bareUsdPerSolved, worfyWins }) {
  for (const [name, value] of Object.entries({ worfyUsdPerSolved, bareUsdPerSolved })) if (value !== null && !(typeof value === 'number' && Number.isFinite(value) && value > 0)) fail(`${name} is ${value}, expected a number above 0, or null when the branch solved nothing`)
  if (!Array.isArray(worfyWins)) fail('worfyWins is not a list of headline metrics')
  if (worfyUsdPerSolved === null && bareUsdPerSolved === null) return { outcome: 'not comparable', wins: worfyWins }
  const dearer = worfyUsdPerSolved === null || (bareUsdPerSolved !== null && worfyUsdPerSolved > bareUsdPerSolved)
  if (!dearer) return { outcome: 'not dearer', wins: worfyWins }
  return { outcome: worfyWins.length > 0 ? 'dearer, with a win' : 'overspend', wins: worfyWins }
}

/** The kind of a cost request, by its name: a question (q) or a small edit (e) is simple, a hard question (h) complex. */
export function costKind(task) {
  const kind = /^cost-([qeh])\d+-/.exec(task)?.[1] ?? fail(`${task} is not a cost request: its name starts with cost-q, cost-e or cost-h and a number`)
  return kind === 'h' ? 'complex' : 'simple'
}

/**
 * The gate at the start of a shell command, after environment variables and a shell or node.
 * shortcut: commands are matched as text. Not seen: a gate behind another command or a keyword
 * (`timeout 600 node …`, `if node …`), after a variable whose quoted value holds a space, started from a
 * script or a variable, or run by a hook, which leaves no Bash call in the trace. Redo with a shell
 * parser if the runs start it that way; the report prints this limit (READINGS).
 */
const GATE = /(?:^|[;&|(\n])\s*(?:\w+=\S*\s+)*(?:(?:node|bash|sh|zsh)\s+)?["']?(?:[^\s"';&|]*\/)?gate\.(?:mjs|sh)\b/g

/** How many times the Bash commands of a trace run the gate of the Harness. */
export const gateRuns = (events) =>
  events
    .flatMap((e) => (e.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content : []))
    .filter((block) => block.type === 'tool_use' && block.name === 'Bash' && typeof block.input?.command === 'string')
    .reduce((sum, block) => sum + [...block.input.command.matchAll(GATE)].length, 0)

// --- the records -----------------------------------------------------------------------------------

/** The gate runs of a record: from its trace, which must be there. */
function gatesOf(run) {
  const trace = join(run.dir, 'runs', `${run.id}-${run.attempt}`, 'out', 'trace.jsonl')
  if (!existsSync(trace)) fail(`${run.key}: no trace (${join('runs', `${run.id}-${run.attempt}`, 'out', 'trace.jsonl')}): whether it ran the gate cannot be told`)
  const events = readTrace(trace)
  if (events.length === 0 && run.model !== null) fail(`${run.key}: its trace is empty, and a model answered in the run`)
  return gateRuns(events)
}

/** The runs of the cost requests that count, as the rule and the tables take them, by task. */
function requests(collected) {
  const byTask = new Map(collected.freeze.families.cost.tasks.filter((task) => collected.dropped[task] === undefined).map((task) => [task, { worfy: [], 'bare-bypass': [] }]))
  for (const run of collected.runs.filter((r) => r.counts)) {
    const spec = collected.specs[run.task]
    byTask.get(run.task)[run.branch].push({
      ...run,
      cost_usd: costUnknown(run) ? null : run.cost_usd,
      correct: run.outcome?.[spec.answered ? 'answered' : 'solved'] ?? null,
      gates: gatesOf(run),
    })
  }
  return [...byTask].map(([task, arms]) => ({ task, kind: costKind(task), arms })).sort((a, b) => (a.kind === b.kind ? (a.task < b.task ? -1 : 1) : a.kind === 'simple' ? -1 : 1))
}

// --- the text --------------------------------------------------------------------------------------

const or = (value, digits) => (value === null ? 'unknown' : value.toFixed(digits))
function causeText(cause) {
  if (cause.kind === 'cost') return `the median cost is ${cause.ratio.toFixed(2)} times the other branch`
  if (cause.kind === 'subagent') return `a subagent (${cause.subagents.join(', ')}) where the other branch answered right without one`
  return `a gate (${cause.runs} runs) where the other branch answered right without one`
}

const READINGS = [
  'More than twice is strict: exactly 2 times is no overspend.',
  'A subagent or a gate in any one run of worfy is the cause, when at least one run of the other branch was right without one.',
  'A complex request is judged on the pilot as a whole, all five families together. A win on a headline metric is a verdict of the confirmatory test for worfy (p after Holm below 0.05).',
  'A gate is read from the Bash commands of the trace as text: one behind another command (`timeout 600 node …`, `if node …`), after a quoted variable value with a space, in a script, or run by a hook is not seen.',
  SCBENCH_READING,
  'The four hard questions are in the tables; no rule of their own applies to them.',
  'A run that counts by the rule of the pilot counts here: the last attempt, on the pilot model, also a timeout or an error.',
]

function render(collected, list, complex, deviations) {
  const arms = ['worfy', 'bare-bypass']
  const medianOf = (runs, pick) => median(runs.map(pick).filter((v) => v !== null))
  const correct = (runs) => {
    const unknown = runs.filter((run) => run.correct === null).length
    return `${runs.filter((run) => run.correct).length}/${runs.length}${unknown ? ` (${unknown} unknown)` : ''}`
  }
  const summary = list.flatMap(({ task, kind, arms: byArm }) =>
    arms.map((arm) => {
      const runs = byArm[arm]
      return [task, kind, `\`${arm}\``, runs.length, or(medianOf(runs, (r) => r.cost_usd), 3), or(medianOf(runs, (r) => r.tokens.total), 0), or(medianOf(runs, (r) => r.minutes), 2), correct(runs), runs.filter((r) => r.subagents.length > 0).length, runs.filter((r) => r.gates > 0).length]
    }),
  )
  const verdicts = list
    .filter(({ kind }) => kind === 'simple')
    .map(({ task, arms: byArm }) => {
      const empty = arms.find((arm) => !byArm[arm].some((run) => run.cost_usd !== null))
      if (empty) return [task, 'unknown', `not evaluated: no run of \`${empty}\` with a known cost`]
      const { overspend, ratio, causes } = simpleOverspend({ worfy: byArm.worfy, bare: byArm['bare-bypass'] })
      return [task, ratio.toFixed(2), overspend ? `overspend: ${causes.map(causeText).join('; ')}` : 'no overspend']
    })
  const runs = list.flatMap(({ arms: byArm }) => arms.flatMap((arm) => byArm[arm]))
  const left = collected.runs.filter((run) => !run.counts)
  const section = (title, ...parts) => [`## ${title}`, ...parts].join('\n\n')
  const bullets = (lines) => lines.map((line) => `- ${line.replace(/\s+/g, ' ')}`).join('\n')
  return `${[
    '# The overspend measure of the cost requests',
    'Made by scripts/eval-pilot/overspend.mjs from the records of the runs. `worfy` is Claude Code with the plugin under test in ordinary work, `bare-bypass` Claude Code without it; costs are at API list prices.',
    ...(deviations.length ? [section('Deviations from the frozen rule', bullets(deviations))] : []),
    section('Simple requests: the rule', table(['Request', 'Median cost, `worfy` / `bare-bypass`', 'Verdict'], verdicts), 'An overspend becomes a ticket of the epic worfy-polish.'),
    section('Complex requests: the rule', complex ? complex.text : 'The complex rule was not evaluated: no results of the pilot were given (--pilot).'),
    section('Medians by request and branch', table(['Request', 'Kind', 'Branch', 'Runs', 'USD', 'Tokens', 'Minutes', 'Right', 'Runs with a subagent', 'Runs with a gate'], summary)),
    section(
      'Every run that counts',
      table(
        ['Run', 'Request', 'Branch', 'Right', 'USD', 'Input', 'Output', 'Cache read', 'Cache written', 'Minutes', 'Turns', 'Skills', 'Subagents', 'Gates'],
        runs.map((r) => [`\`${r.key}\``, r.task, `\`${r.branch}\``, r.correct === null ? 'unknown' : r.correct ? 'yes' : 'no', or(r.cost_usd, 3), r.tokens.input, r.tokens.output, r.tokens.cache_read, r.tokens.cache_creation, r.minutes.toFixed(2), r.turns, cell(r.skills.join(', ') || 'none'), cell(r.subagents.join(', ') || 'none'), r.gates]),
      ),
    ),
    section('Runs that do not count', left.length ? table(['Run', 'Request', 'Branch', 'Status', 'Why'], left.map((r) => [`\`${r.key}\``, r.task, `\`${r.branch}\``, r.status, cell(r.why)])) : 'None.'),
    section('How the rule was read where it is silent', bullets(READINGS)),
  ].join('\n\n')}\n`
}

/** The complex rule on the records of the pilot: its deviations and its line. */
function complexOf(collected) {
  const analysis = analyse(collected)
  const usdOf = (arm) => analysis.economics.find((e) => e.family === 'all' && e.arm === arm).economics.usdPerSolved
  const price = (arm) => (usdOf(arm) === null ? usd(null) : `${usd(usdOf(arm))} USD`)
  const worfyWins = analysis.families.filter((f) => f.confirmatory.verdict === 'worfy did better').map((f) => f.metric)
  const { outcome, wins } = complexOverspend({ worfyUsdPerSolved: usdOf('worfy'), bareUsdPerSolved: usdOf('bare-bypass'), worfyWins })
  return { deviations: collected.deviations, text: `Complex rule: ${outcome}. Cost per solved run of the pilot: worfy ${price('worfy')}, bare-bypass ${price('bare-bypass')}. Headline metrics worfy wins on: ${wins.map((w) => `\`${w}\``).join(', ') || 'none'}.` }
}

const main = () =>
  runCli(
    'eval-pilot overspend',
    'overspend.mjs --results <dir>… --out <md> [--pilot <dir>…] [--dropped <json>] [--tasks <dir>] [--allow-deviations]',
    { lists: ['results', 'pilot'], values: ['out', 'dropped', 'tasks'], flags: ['allow-deviations'] },
    ['results', 'out'],
    (options) => {
      const input = { tasksDir: resolve(options.tasks ?? TASKS_DIR), dropped: readDropped(options.dropped) }
      const collected = collect(loadInput({ dirs: options.results, ...input }), 'cost')
      const complex = options.pilot.length ? complexOf(collect(loadInput({ dirs: options.pilot, ...input }))) : null
      const deviations = collected.deviations.concat(complex?.deviations ?? [])
      return { text: render(collected, requests(collected), complex, deviations), deviations }
    },
  )

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main()
