// Where the price per solved run of the pilot goes (scripts/eval-pilot/breakdown.mjs, worfy-polish ticket
// 239): the pure functions on known values, and the published text, written again from the published
// results folders. No model is called.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { scriptEnv } from './eval-pilot-records'
import { REPO, tempDir } from './harness-evals-shared'

const SCRIPT = join(REPO, 'scripts', 'eval-pilot', 'breakdown.mjs')
const PILOT = join(REPO, 'evals-history', 'pilot-2026-12')

interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }
interface Row {
  key: string
  task: string
  family: string
  branch: string
  inPrice: boolean
  solved: boolean | null
  usd: number
  subagentUsd: number
  subagents: { type: string; usd: number }[]
  skills: string[]
  turns: number
  minutes: number
  asked: boolean
  tokens: Usage
  byKind: { input: number; output: number; cacheRead: number; cacheWrite: number }
}
interface Summary { runs: number; scored: number; solved: number; usd: number; usdPerSolved: number | null; subagentUsd: number; runsWithSubagent: number; byType: Record<string, { calls: number; usd: number }>; skills: Record<string, number>; asked: number; turns: number }
interface Breakdown {
  usageOf: (events: object[]) => Record<string, Usage>
  priceByKind: (models: Record<string, Usage>) => { input: number; output: number; cacheRead: number; cacheWrite: number }
  runRow: (run: Record<string, unknown>, models: Record<string, Usage>, options: { inPrice: boolean }) => Row
  summarize: (rows: Row[]) => Summary
  perSolvedSplit: (worfy: Summary, bare: Summary) => { ratio: number; cost: number; solved: number; costShare: number | null } | null
  checkAgainst: (analysis: { economics: { family: string; arm: string; economics: { solved: number; usdPerSolved: number | null } }[] }, rows: Row[]) => void
}
const lib = async (): Promise<Breakdown> => (await import(pathToFileURL(SCRIPT).href)) as Breakdown

const OPUS = 'claude-opus-5-5'
const result = (session: number, total: number, models: Record<string, Partial<Record<string, number>>> = {}): object => ({ type: 'result', session_id: session, total_cost_usd: total, models })
const opus = (output: number, read: number, write: number, costUSD: number): Record<string, Partial<Record<string, number>>> => ({ [OPUS]: { inputTokens: 10, outputTokens: output, cacheReadInputTokens: read, cacheCreationInputTokens: write, costUSD } })

describe('the usage of a run', () => {
  it('a later result of a Session replaces the earlier one, a lower total adds it, and two Sessions add up', async () => {
    const { usageOf } = await lib()
    // The running total twice, then a third result above it: the last one is the run's.
    expect(usageOf([result(1, 1, opus(100, 1000, 10, 1)), result(1, 1, opus(100, 1000, 10, 1)), result(1, 1.5, opus(150, 2000, 20, 1.5))])).toEqual({ [OPUS]: { input: 10, output: 150, cacheRead: 2000, cacheWrite: 20, usd: 1.5 } })
    // The counter started again (a lower total): both parts count.
    expect(usageOf([result(1, 2, opus(200, 0, 0, 2)), result(1, 0.5, opus(50, 0, 0, 0.5))])[OPUS]).toMatchObject({ output: 250, usd: 2.5, input: 20 })
    // Two Sessions, two models.
    const two = usageOf([result(1, 1, opus(100, 0, 0, 1)), result(2, 0.2, { 'claude-sonnet-5-5': { outputTokens: 20, costUSD: 0.2 } })])
    expect(two[OPUS]?.usd).toBe(1)
    expect(two['claude-sonnet-5-5']).toEqual({ input: 0, output: 20, cacheRead: 0, cacheWrite: 0, usd: 0.2 })
  })

  it('a result of 0, an event that is no result and a result without models add nothing', async () => {
    const { usageOf } = await lib()
    expect(usageOf([{ type: 'assistant' }, { type: 'system', subtype: 'init' }, result(1, 0, opus(100, 0, 0, 0)), { type: 'result', session_id: 2, total_cost_usd: 0.3 }])).toEqual({})
  })

  it('the price by kind: input, output and cache read at the list price, the cache write the rest, an unknown model at the price of Opus', async () => {
    const { priceByKind } = await lib()
    // Opus 5.5: 4, 20 and 0.2 USD per million input, output and cache read tokens.
    const split = priceByKind({ [OPUS]: { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, usd: 4 + 20 + 0.2 + 8 } })
    expect(split.input).toBeCloseTo(4, 9)
    expect(split.output).toBeCloseTo(20, 9)
    expect(split.cacheRead).toBeCloseTo(0.2, 9)
    expect(split.cacheWrite).toBeCloseTo(8, 9)
    expect(priceByKind({ 'claude-unknown-1': { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0, usd: 25 } }).cacheWrite).toBeCloseTo(5, 9)
    // A price below the table's (a rounding of the extract) leaves no negative write.
    expect(priceByKind({ [OPUS]: { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0, usd: 19 } }).cacheWrite).toBe(0)
  })
})

describe('the sums', () => {
  const run = (over: Record<string, unknown>): Record<string, unknown> => ({ key: 'f/001-1', task: 'falsedone-a', family: 'falsedone', branch: 'worfy', cost_usd: 1, subagent_costs: [], skills: [], turns: 10, minutes: 2, questions: [], outcome: { solved: true }, ...over })
  const usage = { [OPUS]: { input: 10, output: 1000, cacheRead: 10_000, cacheWrite: 1000, usd: 1 } }

  it('a row carries the subagents by type, whether it solved its task and whether it is in a price per solved run', async () => {
    const { runRow } = await lib()
    const row = runRow(run({ subagent_costs: [{ subagent: 'worfy:reviewer', cost_usd: 0.25, tokens: 9 }], questions: ['Which one?'] }), usage, { inPrice: true })
    expect(row).toMatchObject({ solved: true, usd: 1, subagentUsd: 0.25, subagents: [{ type: 'worfy:reviewer', usd: 0.25 }], asked: true, tokens: { output: 1000, cacheRead: 10_000 } })
    // A run in no price per solved run (a twin, a chain) solves nothing there; an unscored one is unknown.
    expect(runRow(run({}), usage, { inPrice: false }).solved).toBeNull()
    expect(runRow(run({ outcome: null }), usage, { inPrice: true }).solved).toBeNull()
    expect(runRow(run({ family: 'review', outcome: { review_correct: false } }), usage, { inPrice: true }).solved).toBe(false)
  })

  it('the price per solved run is the price of the scored runs over the solved ones, and splits into price and share solved', async () => {
    const { runRow, summarize, perSolvedSplit } = await lib()
    const rows = (costs: number[], solved: boolean[], over: Record<string, unknown> = {}): Row[] => costs.map((cost, i) => runRow(run({ cost_usd: cost, outcome: { solved: solved[i] }, ...over }), usage, { inPrice: true }))
    const worfy = summarize([...rows([2, 2, 2, 2], [true, false, false, false], { subagent_costs: [{ subagent: 'worfy:reviewer', cost_usd: 0.5 }] })])
    const bare = summarize(rows([1, 1, 1, 1], [true, true, false, false], { branch: 'bare-bypass' }))
    expect(worfy).toMatchObject({ runs: 4, scored: 4, solved: 1, usd: 8, usdPerSolved: 8, subagentUsd: 2, runsWithSubagent: 4, byType: { 'worfy:reviewer': { calls: 4, usd: 2 } }, turns: 40 })
    expect(bare.usdPerSolved).toBe(2)
    // 8 / 2 = 4 times: 2 times the price of a run and 2 times the share solved, half of the logarithm each.
    const split = perSolvedSplit(worfy, bare)
    expect(split?.ratio).toBeCloseTo(4, 9)
    expect(split?.cost).toBeCloseTo(2, 9)
    expect(split?.solved).toBeCloseTo(2, 9)
    expect(split?.costShare).toBeCloseTo(0.5, 9)
    expect(perSolvedSplit(summarize(rows([1], [false])), bare)).toBeNull()
  })

  it('a price per solved run or a count of solved runs other than the pilot report\'s stops it', async () => {
    const { runRow, checkAgainst } = await lib()
    const rows = [runRow(run({ cost_usd: 2 }), usage, { inPrice: true }), runRow(run({ cost_usd: 1, outcome: { solved: false } }), usage, { inPrice: true })]
    const report = (solved: number, usdPerSolved: number | null): Parameters<Breakdown['checkAgainst']>[0] => ({
      economics: [
        { family: 'all', arm: 'worfy', economics: { solved, usdPerSolved } },
        { family: 'falsedone', arm: 'worfy', economics: { solved, usdPerSolved } },
        // Another branch and a family of no price here are not compared.
        { family: 'all', arm: 'worfy-autopilot', economics: { solved: 9, usdPerSolved: 9 } },
      ],
    })
    expect(() => checkAgainst(report(1, 3), rows)).not.toThrow()
    expect(() => checkAgainst(report(1, 3.01), rows)).toThrow(/falsedone worfy|all worfy/)
    expect(() => checkAgainst(report(2, 3), rows)).toThrow(/2 at 3 in report\.mjs/)
    expect(() => checkAgainst(report(0, null), rows)).toThrow(/report\.mjs/)
  })
})

it('the published breakdown is what the script writes from the published results folders', () => {
  const folders = ['2026-12-08T20-03-44-908Z', '2026-12-09T00-40-03-276Z', '2026-12-09T07-44-21-307Z', '2026-12-09T09-00-42-710Z', '2026-12-09T11-10-05-797Z', '2026-12-09T12-46-51-261Z'].map((name) => join(PILOT, 'results', name))
  const out = join(tempDir('worfy-eval-pilot-breakdown-'), 'cost-breakdown.md')
  const run = spawnSync(scriptNode(), [SCRIPT, '--results', ...folders, '--tasks', join(REPO, 'scripts', 'eval-pilot', 'tasks'), '--dropped', join(PILOT, 'selection.txt'), '--out', out], { env: scriptEnv(), encoding: 'utf8', timeout: ms(60_000) })
  expect(run.status, run.stderr).toBe(0)
  // A Windows checkout may give the Markdown file CRLF line ends; the text is the same.
  expect(readFileSync(out, 'utf8')).toBe(readFileSync(join(PILOT, 'cost-breakdown.md'), 'utf8').replace(/\r\n/g, '\n'))
})
