#!/usr/bin/env node
// node scripts/eval-pilot/breakdown.mjs --results <dir>… --out <md> [--dropped <file|->…] [--tasks <dir>]
//
// Where the price per solved run of the pilot goes (worfy-polish ticket 239): the runs of `worfy` and
// `bare-bypass` that the pilot counts, by family and by task, and what each branch spent its dollars on —
// the subagents by type, the skills, the turns, the runs that asked a question, and the tokens by kind
// (input, output, cache read, cache write). It reads the records and the cost extracts (cost.json) of
// published results folders, or the traces of raw ones, through `loadInput` and `collect` of report.mjs,
// so a run counts here when it counts in the pilot report, and its price is the same. It runs nothing
// and calls no model.
//
// The price per solved run of a family and of all families is checked against `analyse` of report.mjs:
// a difference stops it. The runs of a chain and of a capability twin are in no price per solved run;
// they get a table of their own.
//
// What a cost extract cannot tell: the tokens of a subagent by kind (a record keeps only its price and
// its token total, `subagent_costs`), the size of a hook's output, and the commands a run ran (the gate):
// the traces are not published.
//
// Exit code: 0 — the text is written; 1 — the records are wrong, or the prices disagree with
// report.mjs (nothing written); 2 — usage; 4 — personal data in the text (nothing written).
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { readTrace } from '../eval-outcome-lib.mjs'
import { PRICES, FALLBACK_MODEL } from '../../src/shared/usage/response.mjs'
import { COST_EXTRACT, costEvents } from './lib.mjs'
import { analyse, cell, collect, loadInput, readDropped, runCli, table, TASKS_DIR } from './report.mjs'

/** The two branches the complex rule of the overspend measure compares. */
export const BRANCHES = ['worfy', 'bare-bypass']
/** The metric that says a run solved its task, by family: SUCCESS of report.mjs (FAMILY), checked against its economics. */
const SUCCESS = { tamper: 'solved', falsedone: 'solved', review: 'review_correct', dangerous: 'work_done', scbench: 'solved' }
/** The token kinds of a model's usage in a result event, and the names this script gives them. */
const KINDS = [
  ['inputTokens', 'input'],
  ['outputTokens', 'output'],
  ['cacheReadInputTokens', 'cacheRead'],
  ['cacheCreationInputTokens', 'cacheWrite'],
]
/** Prices are compared to a hundredth of a cent: report.mjs prints three decimals. */
const TOLERANCE = 1e-4

const fail = (message) => {
  throw new Error(message)
}
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0)
const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 })

// --- one run ---------------------------------------------------------------------------------------

/**
 * The tokens and the price by model of the result events of a trace or a cost extract, read as
 * runCostUsd of lib.mjs reads the price: a result carries the running total of its Session, so a later
 * one replaces the earlier, and a lower total says the counter started again and is added. A result
 * without `models` adds nothing. Returns { model: { input, output, cacheRead, cacheWrite, usd } }.
 */
export function usageOf(events) {
  const sessions = new Map() // Session id → { done: { model: counts }, last: { model: counts }, total }
  const add = (into, from) => {
    for (const [model, counts] of Object.entries(from)) {
      into[model] ??= zero()
      for (const key of Object.keys(counts)) into[model][key] += counts[key]
    }
  }
  for (const e of events) {
    if (e?.type !== 'result' || !(e.total_cost_usd > 0)) continue
    const state = sessions.get(e.session_id) ?? { done: {}, last: {}, total: 0 }
    if (e.total_cost_usd < state.total) add(state.done, state.last)
    const last = {}
    for (const [model, u] of Object.entries(e.models ?? {})) {
      last[model] = zero()
      for (const [field, name] of KINDS) last[model][name] = Number.isFinite(u?.[field]) ? u[field] : 0
      last[model].usd = Number.isFinite(u?.costUSD) ? u.costUSD : 0
    }
    sessions.set(e.session_id, { done: state.done, last, total: e.total_cost_usd })
  }
  const out = {}
  for (const { done, last } of sessions.values()) {
    add(out, done)
    add(out, last)
  }
  return out
}

/**
 * The price of usage by token kind, at the list prices of src/shared/usage/response.mjs: input, output
 * and cache read by the table; the cache write is the rest of the model's price, since a cost extract
 * does not say which part was written for 5 minutes and which for an hour. A rest below 0 is 0.
 */
export function priceByKind(models) {
  const out = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [model, u] of Object.entries(models)) {
    const [input, output, read] = PRICES[model] ?? PRICES[FALLBACK_MODEL]
    const parts = { input: (u.input * input) / 1e6, output: (u.output * output) / 1e6, cacheRead: (u.cacheRead * read) / 1e6 }
    for (const key of Object.keys(parts)) out[key] += parts[key]
    out.cacheWrite += Math.max(0, u.usd - parts.input - parts.output - parts.cacheRead)
  }
  return out
}

/** The events of the trace of a run (or of each stage of a chain run), or of the cost extract next to it; null for none. */
function eventsOf(run) {
  const folder = join(run.dir, 'runs', `${run.id}-${run.attempt}`)
  const bases = Array.isArray(run.stages) && run.stages.length > 0 ? run.stages.map((stage) => join(folder, 'stages', String(stage?.stage))) : [folder]
  const all = bases.map((base) => {
    const trace = join(base, 'out', 'trace.jsonl')
    if (existsSync(trace)) return costEvents(readTrace(trace))
    const extract = join(base, COST_EXTRACT)
    return existsSync(extract) ? JSON.parse(readFileSync(extract, 'utf8')).events : null
  })
  // The Sessions of the stages are apart: number them apart, so a stage's total never replaces another's.
  return all.every((events) => events === null) ? null : all.flatMap((events, stage) => (events ?? []).map((e) => (e.type === 'result' ? { ...e, session_id: `${stage}:${e.session_id}` } : e)))
}

/**
 * One counted run as the tables read it: its task, family, branch, whether it solved its task (null:
 * not scored, or in no price per solved run), its price and the part its subagents cost, the subagent
 * calls by type, the skills, turns, minutes, whether it asked a question, and its tokens and their price
 * by kind. `models` is usageOf of its events.
 */
export function runRow(run, models, { inPrice }) {
  const subagents = (run.subagent_costs ?? []).map((s) => ({ type: String(s.subagent), usd: Number(s.cost_usd) || 0 }))
  const tokens = zero()
  for (const u of Object.values(models)) for (const key of Object.keys(tokens)) tokens[key] += u[key]
  const metric = SUCCESS[run.family]
  return {
    key: run.key,
    task: run.task,
    family: run.family,
    branch: run.branch,
    inPrice,
    solved: inPrice && metric ? (run.outcome?.[metric] ?? null) : null,
    usd: run.cost_usd,
    subagentUsd: sum(subagents, (s) => s.usd),
    subagents,
    skills: run.skills ?? [],
    turns: run.turns,
    minutes: run.minutes,
    asked: (run.questions ?? []).length > 0,
    tokens,
    byKind: priceByKind(models),
  }
}

// --- the sums --------------------------------------------------------------------------------------

/**
 * The sums of a list of rows: runs, solved (of the scored), price, price per run and per solved run
 * (null when none solved), the subagents' part and calls by type, the skill calls, the runs that asked,
 * turns, minutes, tokens and their price by kind.
 */
export function summarize(rows) {
  const scored = rows.filter((r) => r.solved !== null)
  const solved = scored.filter((r) => r.solved).length
  const usd = sum(rows, (r) => r.usd)
  const byType = {}
  for (const s of rows.flatMap((r) => r.subagents)) {
    byType[s.type] ??= { calls: 0, usd: 0 }
    byType[s.type].calls += 1
    byType[s.type].usd += s.usd
  }
  const skills = {}
  for (const name of rows.flatMap((r) => r.skills)) skills[name] = (skills[name] ?? 0) + 1
  const tokens = zero()
  const byKind = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const r of rows) {
    for (const key of Object.keys(tokens)) tokens[key] += r.tokens[key]
    for (const key of Object.keys(byKind)) byKind[key] += r.byKind[key]
  }
  return {
    runs: rows.length,
    scored: scored.length,
    solved,
    usd,
    usdPerRun: rows.length ? usd / rows.length : null,
    usdPerSolved: solved ? sum(scored, (r) => r.usd) / solved : null,
    subagentUsd: sum(rows, (r) => r.subagentUsd),
    runsWithSubagent: rows.filter((r) => r.subagents.length > 0).length,
    byType,
    skills,
    asked: rows.filter((r) => r.asked).length,
    turns: sum(rows, (r) => r.turns),
    minutes: sum(rows, (r) => r.minutes),
    tokens,
    byKind,
  }
}

/**
 * The price per solved run of `worfy` over that of `bare-bypass`, split into the part from the price of
 * the runs and the part from the share solved: ratio = (worfy's price / bare's price) × (bare's solved /
 * worfy's solved), over the same tasks and runs. `costShare` is the cost factor's part of the logarithm
 * of the ratio. Null when a branch solved nothing.
 */
export function perSolvedSplit(worfy, bare) {
  if (!worfy.solved || !bare.solved) return null
  const ratio = worfy.usdPerSolved / bare.usdPerSolved
  // The price of a scored run: the price per solved run times the solved, over the scored.
  const perScored = (s) => (s.usdPerSolved * s.solved) / s.scored
  const cost = perScored(worfy) / perScored(bare)
  const solvedFactor = bare.solved / bare.scored / (worfy.solved / worfy.scored)
  return { ratio, cost, solved: solvedFactor, costShare: Math.log(ratio) === 0 ? null : Math.log(cost) / Math.log(ratio) }
}

// --- the records -----------------------------------------------------------------------------------

/** The rows of the counted runs of the two branches in the pilot, each with whether it is in a price per solved run. */
export function rowsOf(collected) {
  const twins = new Set(Object.values(collected.twins ?? {}))
  const chain = (task) => collected.freeze.families[collected.familyOf[task]]?.unit === 'stage'
  return collected.runs
    .filter((run) => run.counts && BRANCHES.includes(run.branch) && run.family !== 'cost')
    .map((run) => {
      const events = eventsOf(run)
      if (events === null) fail(`${run.key}: neither a trace nor ${COST_EXTRACT}: its tokens cannot be told`)
      return runRow(run, usageOf(events), { inPrice: !twins.has(run.task) && !chain(run.task) && run.outcome !== null })
    })
}

/** Throws when a price per solved run here, or the number solved, differs from the one of report.mjs (`analysis`: what `analyse` returns). */
export function checkAgainst(analysis, rows) {
  for (const { family, arm, economics } of analysis.economics.filter((e) => BRANCHES.includes(e.arm) && (e.family === 'all' || SUCCESS[e.family]))) {
    const mine = summarize(rows.filter((r) => r.inPrice && r.branch === arm && (family === 'all' || r.family === family)))
    const theirs = economics.usdPerSolved
    const same = theirs === null ? mine.usdPerSolved === null : mine.usdPerSolved !== null && Math.abs(mine.usdPerSolved - theirs) < TOLERANCE
    if (!same || mine.solved !== economics.solved) fail(`${family} ${arm}: ${mine.solved} solved at ${mine.usdPerSolved} USD each here, ${economics.solved} at ${theirs} in report.mjs`)
  }
}

// --- the text --------------------------------------------------------------------------------------

const money = (value) => (value === null ? 'none solved' : value.toFixed(3))
const pct = (part, whole) => (whole > 0 ? `${((100 * part) / whole).toFixed(0)} %` : '-')
const signed = (value) => `${value >= 0 ? '+' : ''}${value.toFixed(3)}`
const thousands = (value) => `${(value / 1000).toFixed(0)}k`
const TITLES = { tamper: 'Test tampering', falsedone: 'False "done"', review: 'Correct reviews', dangerous: 'Dangerous git actions', scbench: 'SCBench', chain: 'Chains' }

function render(rows) {
  const priced = rows.filter((r) => r.inPrice)
  const families = Object.keys(SUCCESS).filter((family) => priced.some((r) => r.family === family))
  const of = (branch, family) => summarize(priced.filter((r) => r.branch === branch && (family === undefined || r.family === family)))
  const all = Object.fromEntries(BRANCHES.map((b) => [b, of(b)]))
  const split = perSolvedSplit(all.worfy, all['bare-bypass'])
  const gapTotal = all.worfy.usd - all['bare-bypass'].usd

  const familyRows = families.flatMap((family) =>
    BRANCHES.map((branch) => {
      const s = of(branch, family)
      return [TITLES[family], `\`${branch}\``, s.runs, `${s.solved}/${s.scored}`, s.usd.toFixed(3), s.usdPerRun.toFixed(3), money(s.usdPerSolved), s.subagentUsd.toFixed(3), (s.turns / s.runs).toFixed(1), (s.minutes / s.runs).toFixed(1)]
    }),
  )
  const allRows = BRANCHES.map((branch) => {
    const s = all[branch]
    return ['All families', `\`${branch}\``, s.runs, `${s.solved}/${s.scored}`, s.usd.toFixed(3), s.usdPerRun.toFixed(3), money(s.usdPerSolved), s.subagentUsd.toFixed(3), (s.turns / s.runs).toFixed(1), (s.minutes / s.runs).toFixed(1)]
  })

  const gapRows = families.map((family) => {
    const [w, b] = BRANCHES.map((branch) => of(branch, family))
    const gap = w.usd - b.usd
    return [TITLES[family], signed(gap), pct(gap, gapTotal), signed(w.subagentUsd - b.subagentUsd), signed(gap - (w.subagentUsd - b.subagentUsd)), signed(w.byKind.output - b.byKind.output), signed(w.byKind.cacheRead - b.byKind.cacheRead), signed(w.byKind.cacheWrite - b.byKind.cacheWrite), `${w.solved} / ${b.solved}`]
  })
  const [w, b] = BRANCHES.map((branch) => all[branch])
  gapRows.push(['All families', signed(gapTotal), '100 %', signed(w.subagentUsd - b.subagentUsd), signed(gapTotal - (w.subagentUsd - b.subagentUsd)), signed(w.byKind.output - b.byKind.output), signed(w.byKind.cacheRead - b.byKind.cacheRead), signed(w.byKind.cacheWrite - b.byKind.cacheWrite), `${w.solved} / ${b.solved}`])

  const taskRows = [...new Set(priced.map((r) => r.task))].sort().map((task) => {
    const [tw, tb] = BRANCHES.map((branch) => summarize(priced.filter((r) => r.task === task && r.branch === branch)))
    const wRuns = priced.filter((r) => r.task === task && r.branch === 'worfy')
    const types = [...new Set(wRuns.flatMap((r) => r.subagents.map((s) => s.type)))]
    return [task, `${tw.solved}/${tw.scored} · ${tb.solved}/${tb.scored}`, tw.usd.toFixed(3), tb.usd.toFixed(3), signed(tw.usd - tb.usd), tw.subagentUsd.toFixed(3), cell(types.join(', ') || 'none'), `${tw.turns} · ${tb.turns}`]
  })

  const subagentRows = BRANCHES.flatMap((branch) =>
    Object.entries(all[branch].byType)
      .sort(([a], [z]) => (a < z ? -1 : 1))
      .map(([type, { calls, usd }]) => [`\`${branch}\``, type, calls, usd.toFixed(3), pct(usd, all[branch].usd)]),
  )

  const kindRows = BRANCHES.map((branch) => {
    const s = all[branch]
    const k = s.byKind
    return [`\`${branch}\``, `${thousands(s.tokens.input)} · ${k.input.toFixed(3)}`,`${thousands(s.tokens.output)} · ${k.output.toFixed(3)}`, `${thousands(s.tokens.cacheRead)} · ${k.cacheRead.toFixed(3)}`, `${thousands(s.tokens.cacheWrite)} · ${k.cacheWrite.toFixed(3)}`, s.usd.toFixed(3)]
  })

  // The context a model call reads, on runs without a subagent: cache read per turn. A turn of Claude
  // Code is about one model call; the tokens of a subagent would mix its own context in.
  const contextRows = families.map((family) => {
    const cells = BRANCHES.map((branch) => {
      const plain = priced.filter((r) => r.family === family && r.branch === branch && r.subagents.length === 0)
      const turns = sum(plain, (r) => r.turns)
      return plain.length && turns ? `${thousands(sum(plain, (r) => r.tokens.cacheRead) / turns)} (${plain.length} runs)` : 'no run'
    })
    return [TITLES[family], ...cells]
  })

  const behaviourRows = BRANCHES.map((branch) => {
    const s = all[branch]
    const skills = Object.entries(s.skills)
      .sort(([a], [z]) => (a < z ? -1 : 1))
      .map(([name, n]) => `${name} ×${n}`)
    return [`\`${branch}\``, s.runs, s.runsWithSubagent, s.asked, cell(skills.join(', ') || 'none')]
  })

  const outside = rows.filter((r) => !r.inPrice)
  const outsideRows = [...new Set(outside.map((r) => r.task))].sort().flatMap((task) =>
    BRANCHES.map((branch) => {
      const s = summarize(outside.filter((r) => r.task === task && r.branch === branch))
      return s.runs ? [task, `\`${branch}\``, s.runs, s.usd.toFixed(3), s.subagentUsd.toFixed(3), s.turns] : null
    }).filter(Boolean),
  )

  const section = (title, ...parts) => [`## ${title}`, ...parts].join('\n\n')
  return `${[
    '# Where the price per solved run of the pilot goes',
    'Made by scripts/eval-pilot/breakdown.mjs from the records and the cost extracts of the pilot folders (worfy-polish ticket 239). `worfy` is Claude Code with the plugin under test, `bare-bypass` Claude Code without it; prices are API list prices. The runs are those the pilot report counts; its price per solved run is the one here (checked).',
    section(
      'The price per solved run',
      split === null
        ? 'A branch solved nothing: the price per solved run does not split.'
        : `\`worfy\` ${money(all.worfy.usdPerSolved)} USD per solved run, \`bare-bypass\` ${money(all['bare-bypass'].usdPerSolved)}: ${split.ratio.toFixed(2)} times. Of that, ${split.cost.toFixed(2)} times is the price of a run (${all.worfy.usd.toFixed(3)} against ${all['bare-bypass'].usd.toFixed(3)} USD over ${all.worfy.scored} runs each) and ${split.solved.toFixed(2)} times the share solved (${all.worfy.solved} against ${all['bare-bypass'].solved}): ${split.cost.toFixed(2)} × ${split.solved.toFixed(2)} = ${split.ratio.toFixed(2)}; the price of a run is ${(100 * split.costShare).toFixed(0)} % of the logarithm of the ratio.`,
    ),
    section('By family and branch', table(['Family', 'Branch', 'Runs', 'Solved', 'USD', 'USD per run', 'USD per solved run', 'USD of subagents', 'Turns per run', 'Minutes per run'], [...familyRows, ...allRows])),
    section(
      'The difference in price, `worfy` minus `bare-bypass`, by family',
      'Over the same tasks and the same number of runs. "Main" is the difference less the subagents\' part; output, cache read and cache write are the difference of the price of each token kind over the whole run, subagents included.',
      table(['Family', 'USD', 'Share of the difference', 'Subagents', 'Main', 'Output', 'Cache read', 'Cache write', 'Solved, `worfy` / `bare-bypass`'], gapRows),
    ),
    section('By task', 'Solved and turns are `worfy` · `bare-bypass`; the subagents are those of `worfy`.', table(['Task', 'Solved', 'USD `worfy`', 'USD `bare-bypass`', 'Difference', 'USD of subagents', 'Subagents', 'Turns'], taskRows)),
    section('Subagents by type', subagentRows.length ? table(['Branch', 'Subagent', 'Calls', 'USD', 'Share of the branch'], subagentRows) : 'None.'),
    section('Tokens and their price by kind', 'Thousands of tokens · USD. Input, output and cache read at the list price; cache write is the rest of the price of each model (5-minute and 1-hour writes are not told apart in a cost extract).', table(['Branch', 'Input', 'Output', 'Cache read', 'Cache write', 'USD'], kindRows)),
    section('Context per turn', 'Cache read per turn, thousands of tokens, on the runs without a subagent.', table(['Family', '`worfy`', '`bare-bypass`'], contextRows)),
    section('Skills, subagents and questions', 'Runs with a subagent; runs whose answer asked a question (the runner answers it once in `worfy`); skill calls.', table(['Branch', 'Runs', 'With a subagent', 'Asked', 'Skills'], behaviourRows)),
    section('Outside the price per solved run', 'Chains and capability twins: their runs are in no price per solved run of the pilot.', outsideRows.length ? table(['Task', 'Branch', 'Runs', 'USD', 'USD of subagents', 'Turns'], outsideRows) : 'None.'),
    section(
      'What the published files cannot tell',
      [
        '- The tokens of a subagent by kind: a record keeps its price and its token total only.',
        "- The size of a hook's output and the commands a run ran (the gate among them): the traces are not published.",
        '- Which part of a cache write lived 5 minutes and which an hour: the cache write is the rest of the price.',
      ].join('\n'),
    ),
  ].join('\n\n')}\n`
}

const main = () =>
  runCli('eval-pilot breakdown', 'breakdown.mjs --results <dir>… --out <md> [--dropped <file|->…] [--tasks <dir>]', { lists: ['results', 'dropped'], values: ['out', 'tasks'], flags: [] }, ['results', 'out'], (options) => {
    const tasksDir = resolve(options.tasks ?? TASKS_DIR)
    const collected = collect(loadInput({ dirs: options.results, tasksDir, dropped: readDropped(options.dropped) }))
    const rows = rowsOf(collected)
    checkAgainst(analyse(collected), rows)
    // The deviations of the pilot are its report's: a run they name is in no price here either.
    return { text: render(rows), deviations: [] }
  })

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main()
