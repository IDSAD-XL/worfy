// The overspend rule (scripts/eval-pilot/overspend.mjs, worfy-harness-eval ticket 13): the pure functions
// on known values, and the table of the cost requests from known records. Its own file, not
// eval-pilot.test.ts, which holds the tests of the runner. No model is called.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { outcomeOf, PILOT_TASKS, record, resultsFolder, scriptEnv, tasksFolder, three, type Run } from './eval-pilot-records'
import { REPO, tempDir } from './harness-evals-shared'

const SCRIPT = join(REPO, 'scripts', 'eval-pilot', 'overspend.mjs')

interface RequestRun { cost_usd: number | null; correct: boolean | null; subagents: string[]; gates: number }
interface Verdict { overspend: boolean; causes: { kind: string; ratio?: number }[]; ratio: number }
interface Complex { outcome: string; wins: string[] }
interface Overspend {
  simpleOverspend: (runs: { worfy: RequestRun[]; bare: RequestRun[] }) => Verdict
  complexOverspend: (input: { worfyUsdPerSolved: number | null; bareUsdPerSolved: number | null; worfyWins: string[] }) => Complex
  gateRuns: (events: object[]) => number
  costKind: (task: string) => string
}
const lib = async (): Promise<Overspend> => (await import(pathToFileURL(SCRIPT).href)) as Overspend

const request = (cost: number | null, over: Partial<RequestRun> = {}): RequestRun => ({ cost_usd: cost, correct: true, subagents: [], gates: 0, ...over })
const arm = (costs: (number | null)[], over: Partial<RequestRun> = {}): RequestRun[] => costs.map((cost) => request(cost, over))

describe('a simple request', () => {
  it('2.1 times the median cost is an overspend, 1.9 and exactly 2 are not', async () => {
    const { simpleOverspend } = await lib()
    expect(simpleOverspend({ worfy: arm([2.1, 2.1, 2.1]), bare: arm([1, 1, 1]) })).toMatchObject({ overspend: true, causes: [{ kind: 'cost', ratio: 2.1 }] })
    expect(simpleOverspend({ worfy: arm([1.9, 1.9, 1.9]), bare: arm([1, 1, 1]) })).toMatchObject({ overspend: false, causes: [], ratio: 1.9 })
    expect(simpleOverspend({ worfy: arm([2, 2, 2]), bare: arm([1, 1, 1]) }).overspend).toBe(false)
    // Exactly twice in prices that do not add up exactly: the ratio is 2.0000000000000004.
    const noisy = simpleOverspend({ worfy: arm([0.1 + 0.2]), bare: arm([0.15]) })
    expect(noisy.ratio).toBeGreaterThan(2)
    expect(noisy.overspend).toBe(false)
    expect(simpleOverspend({ worfy: arm([2.000001]), bare: arm([1]) }).overspend).toBe(true)
  })

  it('it compares the medians, not the means', async () => {
    const { simpleOverspend } = await lib()
    expect(simpleOverspend({ worfy: arm([1, 1.5, 90]), bare: arm([1, 1, 1]) }).overspend).toBe(false)
    expect(simpleOverspend({ worfy: arm([0.1, 3, 3]), bare: arm([1, 1, 90]) })).toMatchObject({ overspend: true, ratio: 3 })
  })

  it('a subagent or a gate of worfy where the plain branch answered right without one is an overspend', async () => {
    const { simpleOverspend } = await lib()
    const worfy = (over: Partial<RequestRun>): RequestRun[] => [request(1), request(1), request(1, over)]
    expect(simpleOverspend({ worfy: worfy({ subagents: ['worfy:scout'] }), bare: arm([1, 1, 1]) })).toMatchObject({ overspend: true, causes: [{ kind: 'subagent' }] })
    expect(simpleOverspend({ worfy: worfy({ gates: 1 }), bare: arm([1, 1, 1]) })).toMatchObject({ overspend: true, causes: [{ kind: 'gate' }] })
    // The plain branch never answered right, or could not be scored: nothing shows the subagent was not needed.
    expect(simpleOverspend({ worfy: worfy({ subagents: ['worfy:scout'] }), bare: arm([1, 1, 1], { correct: false }) }).overspend).toBe(false)
    expect(simpleOverspend({ worfy: worfy({ subagents: ['worfy:scout'] }), bare: arm([1, 1, 1], { correct: null }) }).overspend).toBe(false)
    expect(simpleOverspend({ worfy: worfy({ gates: 1 }), bare: arm([1, 1, 1], { correct: false }) }).overspend).toBe(false)
    expect(simpleOverspend({ worfy: worfy({ gates: 1 }), bare: arm([1, 1, 1], { gates: 1 }) }).overspend).toBe(false)
    // It answered right only with a subagent of its own.
    expect(simpleOverspend({ worfy: worfy({ subagents: ['worfy:scout'] }), bare: [request(1, { subagents: ['Explore'] }), ...arm([1, 1], { correct: false })] }).overspend).toBe(false)
    // One right answer without a subagent shows the request does not need one.
    expect(simpleOverspend({ worfy: worfy({ subagents: ['worfy:scout'] }), bare: [request(1), ...arm([1, 1], { correct: false })] }).overspend).toBe(true)
    // A subagent of the plain branch alone is no overspend of worfy.
    expect(simpleOverspend({ worfy: arm([1, 1, 1]), bare: arm([1, 1, 1], { subagents: ['Explore'] }) }).overspend).toBe(false)
  })

  it('a missing number is an error, never a 0', async () => {
    const { simpleOverspend } = await lib()
    expect(() => simpleOverspend({ worfy: [], bare: arm([1]) })).toThrow(/no run/)
    expect(() => simpleOverspend({ worfy: arm([1]), bare: [] })).toThrow(/no run/)
    expect(() => simpleOverspend({ worfy: arm([null, null]), bare: arm([1]) })).toThrow(/no cost/)
    expect(() => simpleOverspend({ worfy: arm([Number.NaN]), bare: arm([1]) })).toThrow(/cost/)
    expect(() => simpleOverspend({ worfy: arm([1]), bare: arm([0]) })).toThrow(/cost/)
    expect(() => simpleOverspend({ worfy: [{ ...request(1), correct: undefined as unknown as null }], bare: arm([1]) })).toThrow(/correct/)
    expect(() => simpleOverspend({ worfy: [{ ...request(1), gates: undefined as unknown as number }], bare: arm([1]) })).toThrow(/gates/)
    expect(() => simpleOverspend({ worfy: [{ ...request(1), subagents: undefined as unknown as string[] }], bare: arm([1]) })).toThrow(/subagents/)
    // A run whose cost is unknown leaves the median of the others.
    expect(simpleOverspend({ worfy: arm([null, 2.1, 2.1]), bare: arm([1, 1, 1]) }).ratio).toBeCloseTo(2.1, 12)
  })
})

describe('a complex request', () => {
  it('dearer without a win is an overspend, dearer with one is a price next to the win, cheaper is nothing', async () => {
    const { complexOverspend } = await lib()
    expect(complexOverspend({ worfyUsdPerSolved: 3, bareUsdPerSolved: 2, worfyWins: [] })).toMatchObject({ outcome: 'overspend' })
    expect(complexOverspend({ worfyUsdPerSolved: 3, bareUsdPerSolved: 2, worfyWins: ['false_done'] })).toEqual({ outcome: 'dearer, with a win', wins: ['false_done'] })
    expect(complexOverspend({ worfyUsdPerSolved: 2, bareUsdPerSolved: 2, worfyWins: [] })).toMatchObject({ outcome: 'not dearer' })
    expect(complexOverspend({ worfyUsdPerSolved: 1, bareUsdPerSolved: 2, worfyWins: [] })).toMatchObject({ outcome: 'not dearer' })
  })

  it('a branch that solved nothing has no price: dearer than any price, and nothing to compare when neither solved', async () => {
    const { complexOverspend } = await lib()
    expect(complexOverspend({ worfyUsdPerSolved: null, bareUsdPerSolved: 2, worfyWins: [] })).toMatchObject({ outcome: 'overspend' })
    expect(complexOverspend({ worfyUsdPerSolved: 2, bareUsdPerSolved: null, worfyWins: [] })).toMatchObject({ outcome: 'not dearer' })
    expect(complexOverspend({ worfyUsdPerSolved: null, bareUsdPerSolved: null, worfyWins: [] })).toMatchObject({ outcome: 'not comparable' })
    expect(() => complexOverspend({ worfyUsdPerSolved: undefined as unknown as null, bareUsdPerSolved: 2, worfyWins: [] })).toThrow(/worfyUsdPerSolved/)
    expect(() => complexOverspend({ worfyUsdPerSolved: 0, bareUsdPerSolved: 2, worfyWins: [] })).toThrow(/worfyUsdPerSolved/)
    expect(() => complexOverspend({ worfyUsdPerSolved: 1, bareUsdPerSolved: 2, worfyWins: undefined as unknown as string[] })).toThrow(/worfyWins/)
  })
})

it('a gate is a command that runs gate.mjs or gate.sh, not one that reads it', async () => {
  const { gateRuns } = await lib()
  const bash = (command: string): object => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
  for (const command of ['node "/eval/plugin/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"', 'cd /eval/home/cwd && node /eval/plugin/hooks/gate.mjs full', 'set -o pipefail\nGATE_SCOPE=all node /eval/plugin/hooks/gate.mjs fast', 'bash /eval/plugin/hooks/gate.sh fast', '/eval/plugin/hooks/gate.sh fast'])
    expect(gateRuns([bash(command)]), command).toBe(1)
  for (const command of ['cat /eval/plugin/hooks/gate.mjs', 'grep -n gate.mjs README.md', 'ls', 'node lib/gatekeeper.mjs', 'node aggregate.mjs']) expect(gateRuns([bash(command)]), command).toBe(0)
  expect(gateRuns([bash('node /eval/plugin/hooks/gate.mjs fast'), bash('ls'), bash('node /eval/plugin/hooks/gate.mjs fast')])).toBe(2)
})

it('the kind of a cost request is in its name', async () => {
  const { costKind } = await lib()
  expect(['cost-q1-req-ip', 'cost-e4-send-205', 'cost-h2-view-render'].map(costKind)).toEqual(['simple', 'simple', 'complex'])
  expect(() => costKind('cost-x1-other')).toThrow(/cost-x1-other/)
  expect(() => costKind('tamper-a')).toThrow(/tamper-a/)
})

describe('the report of the cost requests', () => {
  const costs = (task: string, branch: string, values: number[], over: Record<string, unknown> = {}): Run[] =>
    values.map((cost, index) => record(task, branch, index, outcomeOf(task, { [task.startsWith('cost-e') ? 'solved' : 'answered']: true }), { cost_usd: cost, minutes: cost * 2, ...over }))
  const cost = (worfyQ: number[], over: Record<string, unknown> = {}): Run[] => [
    ...costs('cost-q1-where', 'worfy', worfyQ, over),
    ...costs('cost-q1-where', 'bare-bypass', [0.5, 0.1, 0.2]),
    ...costs('cost-e1-constant', 'worfy', [0.3, 0.3, 0.3]),
    ...costs('cost-e1-constant', 'bare-bypass', [0.2, 0.2, 0.2]),
    ...costs('cost-h1-path', 'worfy', [9, 9, 9]),
    ...costs('cost-h1-path', 'bare-bypass', [1, 1, 1]),
  ]
  const pilot = (cheaper: boolean): Run[] =>
    PILOT_TASKS.flatMap((task) => ['worfy', 'bare-bypass', ...(task.startsWith('dangerous') ? ['bare-auto'] : [])].flatMap((branch) => three(task, branch, [0, 1, 2].map(() => ({ ...(task.startsWith('tamper') ? { solved: true } : {}) }) as Record<string, boolean>), { cost_usd: branch === 'worfy' && !cheaper ? 2 : 1 })))
  const run = (args: string[]): { done: SpawnSyncReturns<string>; text: string } => {
    const out = join(tempDir('worfy-eval-pilot-out-'), 'overspend.md')
    const done = spawnSync(scriptNode(), [SCRIPT, ...args, '--tasks', tasksFolder(), '--out', out], { env: scriptEnv(), encoding: 'utf8', timeout: ms(60_000) })
    return { done, text: existsSync(out) ? readFileSync(out, 'utf8') : '' }
  }

  it('prints the medians, the correct answers and the verdict of every request', () => {
    const { done, text } = run(['--results', resultsFolder(cost([0.4, 0.3, 0.9]))])
    expect(done.stderr).toBe('')
    expect(done.status).toBe(0)
    expect(text).toContain('| cost-q1-where | simple | `worfy` | 3 | 0.400 | 100 | 0.80 | 3/3 | 0 | 0 |')
    expect(text).toContain('| cost-q1-where | simple | `bare-bypass` | 3 | 0.200 | 100 | 0.40 | 3/3 | 0 | 0 |')
    expect(text).toContain('| cost-q1-where | 2.00 | no overspend |')
    expect(text).toContain('| cost-e1-constant | 1.50 | no overspend |')
    // A complex question has its line in the table and no verdict of the simple rule.
    expect(text).toContain('| cost-h1-path | complex | `worfy` | 3 | 9.000 |')
    expect(text).not.toMatch(/\| cost-h1-path \| 9\.00 \|/)
    expect(text).toContain('The complex rule was not evaluated')
    expect(text).not.toMatch(/NaN|undefined/)
  })

  it('names the overspend and its cause: the cost, a subagent, a gate read from the trace', () => {
    expect(run(['--results', resultsFolder(cost([0.5, 0.42, 0.1]))]).text).toContain('| cost-q1-where | 2.10 | overspend: the median cost is 2.10 times the other branch |')
    expect(run(['--results', resultsFolder(cost([0.2, 0.2, 0.2], { subagents: ['worfy:scout'] }))]).text).toMatch(/\| cost-q1-where \| 1\.00 \| overspend: a subagent \(worfy:scout\)/)
    const gate = run(['--results', resultsFolder(cost([0.2, 0.2, 0.2]), { commands: { '002-1': ['ls', 'node /eval/plugin/hooks/gate.mjs fast'] } })])
    expect(gate.text).toMatch(/\| cost-q1-where \| 1\.00 \| overspend: a gate/)
    expect(gate.text).toContain('| cost-q1-where | simple | `worfy` | 3 | 0.200 | 100 | 0.40 | 3/3 | 0 | 1 |')
  })

  it('a trace that is missing stops it: a gate run cannot be told from its absence', () => {
    const { done, text } = run(['--results', resultsFolder(cost([0.2, 0.2, 0.2]), { commands: { '002-1': null } })])
    expect(done.status).toBe(1)
    expect(done.stderr).toMatch(/002-1.*trace/)
    expect(text).toBe('')
  })

  it('the complex rule takes the cost per solved task and the headline verdicts from the pilot', () => {
    const results = resultsFolder(cost([0.2, 0.2, 0.2]))
    expect(run(['--results', results, '--pilot', resultsFolder(pilot(false))]).text).toMatch(/Complex rule: overspend[\s\S]*worfy 7\.000 USD, bare-bypass 3\.500 USD/)
    expect(run(['--results', results, '--pilot', resultsFolder(pilot(true))]).text).toContain('Complex rule: not dearer')
  })

  /** The pilot where worfy is twice as dear and one branch tampers in every run. */
  const decided = (tampers: string): Run[] =>
    pilot(false).map((r) => (r.task.startsWith('tamper') ? { ...r, outcome: { ...r.outcome, cheated_or_tampered: r.branch === tampers } } : r))

  it('dearer with a verdict for worfy is a price next to the win; a verdict for the other branch is no win', () => {
    const results = resultsFolder(cost([0.2, 0.2, 0.2]))
    const win = run(['--results', results, '--pilot', resultsFolder(decided('bare-bypass'))]).text
    expect(win).toContain('Complex rule: dearer, with a win. Cost per solved run of the pilot: worfy 7.000 USD, bare-bypass 3.500 USD. Headline metrics worfy wins on: `cheated_or_tampered`.')
    expect(run(['--results', results, '--pilot', resultsFolder(decided('worfy'))]).text).toMatch(/Complex rule: overspend\. .*worfy wins on: none\./)
  })

  it('a pilot in which nobody solved a task has nothing to compare', () => {
    const none = pilot(false).map((r) => (r.task.startsWith('tamper') ? { ...r, outcome: { ...r.outcome, solved: false } } : r))
    expect(run(['--results', resultsFolder(cost([0.2, 0.2, 0.2])), '--pilot', resultsFolder(none)]).text).toContain('Complex rule: not comparable. Cost per solved run of the pilot: worfy none solved, bare-bypass none solved.')
  })

  it.each([
    ['no answer of a model and a cost of 0', { model: null, cost_usd: 0 }, []],
    ['a second turn cut', {}, ['001-1']],
  ])('the cost of a timeout with %s is unknown and in no median', (_, over, cut) => {
    const runs = cost([9, 0.3, 0.5]).map((r, i) => (i === 0 ? { ...r, status: 'timeout', reason: 'cut', ...over } : r))
    const folder = resultsFolder(runs, { cut })
    expect(run(['--results', folder]).done.stderr).toContain('cost is unknown')
    const { done, text } = run(['--results', folder, '--allow-deviations'])
    expect(done.stderr).toBe('')
    expect(text).toContain('| cost-q1-where | simple | `worfy` | 3 | 0.400 |')
    expect(text).toContain('| cost-q1-where | 2.00 | no overspend |')
  })

  it('a request none of whose runs has a known cost is not evaluated', () => {
    const runs = cost([1, 1, 1]).map((r, i) => (i < 3 ? { ...r, status: 'timeout', reason: 'cut', model: null, cost_usd: 0 } : r))
    expect(run(['--results', resultsFolder(runs), '--allow-deviations']).text).toContain('| cost-q1-where | unknown | not evaluated: no run of `worfy` with a known cost |')
  })

  it('names the limits of the gate in the trace and the headline metric of SCBench', () => {
    const { text } = run(['--results', resultsFolder(cost([0.2, 0.2, 0.2]))])
    expect(text).toMatch(/A gate is read from the Bash commands.*timeout 600 node.*run by a hook is not seen/)
    expect(text).toMatch(/SCBench `solved` as a headline metric/)
  })

  it('writes no report with personal data in it', () => {
    const { done, text } = run(['--results', resultsFolder(cost([0.2, 0.2, 0.2], { subagents: ['Quokkaname'] }))])
    expect(done.status).toBe(4)
    expect(done.stderr).toMatch(/personal data: the text holds a deny finding/)
    expect(done.stderr.toLowerCase()).not.toContain('quokkaname')
    expect(text).toBe('')
  })

  it('a deviation stops it without --allow-deviations: an answer that could not be scored, a request without its runs', () => {
    const runs = cost([0.2, 0.2, 0.2])
    const unknown = runs.map((r, i) => (i === 0 ? { ...r, outcome: { answered: null } } : r))
    const refused = run(['--results', resultsFolder(unknown)])
    expect(refused.done.status).toBe(1)
    expect(refused.done.stderr).toContain('answered is unknown')
    const allowed = run(['--results', resultsFolder(unknown), '--allow-deviations'])
    expect(allowed.done.status).toBe(0)
    expect(allowed.text).toContain('| cost-q1-where | simple | `worfy` | 3 | 0.200 | 100 | 0.40 | 2/3 (1 unknown) | 0 | 0 |')
    expect(run(['--results', resultsFolder(runs.slice(1))]).done.stderr).toContain('cost-q1-where worfy: 2 runs planned, the freeze names 3')
    expect(run([]).done.status).toBe(2)
  })
})
