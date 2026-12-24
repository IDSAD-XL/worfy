// The request for the text of the Assistant's Summary (src/main/vendors/claude/assistant-summary.ts, worfy-polish ticket
// 370): the narrator's path with words of its own, its answer and its cost. The model is the fake agent of the tests
// (src/main/agent/fake-query.ts): no request goes to a real one.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { setTurnCostSink } from '../../src/main/agent/turn-cost'
import { SUMMARY_MAX_OUTPUT_TOKENS, summaryAskFromEnv, summaryAskOver, type SummarySpend } from '../../src/main/vendors/claude/assistant-summary'
import { narratorDir, narratorOptions, type HaikuWords } from '../../src/main/vendors/claude/narrator'
import { removeTestTree } from '../remove'

const RESULT = { type: 'result', subtype: 'success', is_error: false, result: 'Nothing waits for you.', total_cost_usd: 0.0004, duration_ms: 300, num_turns: 1, usage: { input_tokens: 900, output_tokens: 60, cache_creation_input_tokens: 5, cache_read_input_tokens: 7 }, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000003702' }
const REQUEST = { instructions: 'Tell what goes on.', digest: '{"kind":"now"}' }

let dir: string
/** What reached the cost of the turns that are not the Assistant's. */
let others: number[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-summary-request-'))
  others = []
  setTurnCostSink({ turn: (cost) => void others.push(cost), conversationTotal: () => undefined, renamed: () => undefined })
})
afterEach(() => {
  setTurnCostSink(null)
  removeTestTree(dir)
})

function over(lines: unknown[]) {
  writeFileSync(join(dir, 'summary.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n'))
  const calls: FakeCall[] = []
  const words: HaikuWords[] = []
  const spent: SummarySpend[] = []
  const ask = summaryAskOver((own) => {
    words.push(own)
    return fakeQueryFactory({ scriptsDir: dir, script: () => 'summary', record: (call) => calls.push(call) })
  }, join(dir, 'narrator'))
  return { calls, words, spent, ask: (signal = new AbortController().signal) => ask(REQUEST, signal, (spend) => void spent.push(spend)) }
}

describe('summaryAskOver', () => {
  it('sends the digest as the one message and the instructions apart; gives the text, and its cost once, to the Assistant alone', async () => {
    const w = over([{ fake: 'wait_message' }, RESULT])
    expect(await w.ask()).toBe('Nothing waits for you.')
    expect(w.words).toEqual([{ systemPrompt: REQUEST.instructions, maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS }])
    expect(w.calls.filter((call) => call.kind === 'message')).toMatchObject([{ text: REQUEST.digest }])
    expect(w.spent).toEqual([{ model: 'claude-haiku-5-5', usage: { inputTokens: 900, outputTokens: 60, cacheCreationInputTokens: 5, cacheReadInputTokens: 7 }, costUsd: 0.0004 }])
    expect(others).toEqual([])
  })

  it('a result that is an error rejects, and what it cost is told', async () => {
    const w = over([{ fake: 'wait_message' }, { ...RESULT, subtype: 'error_during_execution', is_error: true, result: undefined, errors: ['overloaded'] }])
    await expect(w.ask()).rejects.toThrow()
    expect(w.spent).toMatchObject([{ costUsd: 0.0004 }])
  })

  it('a request that ends without a result rejects and still counts as a request, its cost not known', async () => {
    const w = over([{ fake: 'wait_message' }])
    await expect(w.ask()).rejects.toThrow()
    expect(w.spent).toMatchObject([{ costUsd: 0, usage: { inputTokens: 0 } }])
  })

  it('a request stopped before it began starts nothing', async () => {
    const w = over([{ fake: 'wait_message' }, RESULT])
    await expect(w.ask(AbortSignal.abort())).rejects.toThrow()
    expect(w.calls).toEqual([])
    expect(w.spent).toEqual([])
  })
})

it('the options are the narrator’s — Haiku, no tools, no MCP servers, no settings, one turn, no transcript — with the words of the Summary', () => {
  const input = { env: { HOME: '/Users/someone', ANTHROPIC_API_KEY: 'made-up' }, runtime: { packaged: false, resourcesPath: '/nowhere', platform: 'darwin' as const, arch: 'arm64' }, cwd: narratorDir('/data') }
  const { env, ...options } = narratorOptions({ ...input, systemPrompt: 'Tell what goes on.', maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS })
  const { env: _, ...narrator } = narratorOptions(input)
  expect(options).toEqual({ ...narrator, systemPrompt: 'Tell what goes on.' })
  expect(options).toMatchObject({ tools: [], mcpServers: {}, settingSources: [], maxTurns: 1, persistSession: false })
  expect(env).toMatchObject({ CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(SUMMARY_MAX_OUTPUT_TOKENS) })
  expect(env).not.toHaveProperty('ANTHROPIC_API_KEY')
})

it('under WORFY_AGENT=fake the app asks the fake agent, with the script of the Summary', async () => {
  const ask = summaryAskFromEnv(dir, join(import.meta.dirname, '../..'), { WORFY_AGENT: 'fake' })
  await expect(ask(REQUEST, new AbortController().signal, () => undefined)).resolves.toContain('Nothing waits for you now.')
})
