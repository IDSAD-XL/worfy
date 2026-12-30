// What the user reads in the Chat when no answer came (src/main/assistant/session/trouble.ts and window/no-answer.ts;
// worfy-polish tickets 371 and 566): from the messages of Claude Code through the Session to the words. The reason comes in worfy's
// own words, never in those of the service, and New chat is named only where another conversation can help.
//
// The messages are the recorded ones where the repository has them (no-login, limits); the real Claude Code against a
// service that refuses is test/contract/assistant-session-claude.test.ts. Nothing here starts it.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LimitsState } from '../../src/shared/agent/limits'
import { memoryChatState } from '../../src/main/assistant/session/chat-store'
import { AssistantSessions, type AssistantRun } from '../../src/main/assistant/session/runner'
import { noAnswerText, stuckText } from '../../src/main/assistant/window/no-answer'

const FIXTURES = resolve(import.meta.dirname, '..', 'fixtures')
type Message = Record<string, unknown>
const recorded = (path: string): Message[] =>
  readFileSync(join(FIXTURES, path), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Message)

/** Noon of this Machine's day: the words name a time of the day. */
const NOON = new Date(2026, 11, 24, 12).getTime()
const inHours = (hours: number): number => NOON / 1000 + hours * 3600
const SAID = 'words of the service'

const init: Message = { type: 'system', subtype: 'init', session_id: 's-1', model: 'claude-opus-5-6' }
const failed = (error: string, more: Message = {}): Message => ({ type: 'result', subtype: 'success', is_error: true, result: error, total_cost_usd: 0, usage: {}, modelUsage: {}, ...more })
/** A turn that ended with `error`, with the code of the SDK beside it. */
const turn = (error: string, code: string, more: Message = {}): Message[] => [init, { type: 'assistant', parent_tool_use_id: null, error: code, message: { content: [] } }, failed(error, more)]
const refusal = (more: Message): Message => ({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', ...more } })
const limitsUp = [failed('You’ve hit your limit')]
const window = (resetsAt: number, status = 'rejected'): LimitsState['windows'][string] => ({ utilization: 1, resetsAt, status, receivedAt: NOON, source: 'sdk' })

interface Case {
  /** What each Claude Code gives; `throws`: it breaks after them; null: worfy cannot start it. */
  starts: (Message[] | null)[]
  throws?: boolean
  limits?: LimitsState
}

/** The user's message over the messages of Claude Code: how it ended, and what the chat says. */
async function answer({ starts, throws, limits }: Case): Promise<{ run: AssistantRun; text: string }> {
  const left = [...starts]
  const sessions = new AssistantSessions({
    start: () => {
      const messages = left.shift()
      if (messages == null) return Promise.reject(new Error(SAID))
      return Promise.resolve({
        close: () => undefined,
        async *[Symbol.asyncIterator]() {
          await Promise.resolve()
          yield* messages
          if (throws === true) throw new Error(SAID)
        },
      })
    },
    memory: () => ({ pauseAfter: null, duties: {}, rules: [], proposals: [], commitments: [], answers: [] }),
    ledger: { noteCall: () => undefined, noteWake: () => undefined },
    itemRecord: (item) => ({ id: item.id }),
    chat: { store: memoryChatState(), mayCompact: () => false, limits: () => limits ?? { windows: {} }, now: () => NOON },
    newId: () => 's-1',
    log: () => undefined,
  })
  const run = await sessions.message(() => ({ type: 'wake', id: 'wake-1', reason: 'user', at: NOON, items: [] }), 'Hi')
  sessions.stop()
  return { run, text: noAnswerText(run, NOON) }
}

describe('no answer in the Chat: the reason worfy knows', () => {
  const LIMITS = 'I could not answer: the Limits of Claude are used up.'
  const OFFLINE = 'I could not reach Claude. Check the internet connection, then send your message again.'
  const BUSY = 'Claude is busy or has a problem on its side. Send your message again in a few minutes.'
  const SIGN_IN = 'I could not answer: Claude Code is not signed in. Sign in again in Settings → Vendors, then send your message again.'
  const ACCOUNT = 'I could not answer: Claude refused the account Claude Code is signed in with. Run claude in a Terminal to see why, then send your message again.'
  const NOT_STARTED = 'I could not answer: Claude Code did not start. Health check may show why. Then send your message again.'

  it.each<[string, Case, string]>([
    ['the Limits, with their reset', { starts: [[init, refusal({ rateLimitType: 'five_hour', resetsAt: inHours(3) }), ...limitsUp]] }, `${LIMITS} They reset at 15:00: send your message again after that.`],
    ['the Limits, which reset in days', { starts: [[init, refusal({ rateLimitType: 'seven_day', resetsAt: inHours(72) }), ...limitsUp]] }, `${LIMITS} They reset at 2026-12-27 12:00: send your message again after that.`],
    [
      'the Limits, whose reset only worfy knows',
      { starts: [[init, refusal({ rateLimitType: 'seven_day' }), ...limitsUp]], limits: { windows: { five_hour: window(inHours(1)), seven_day: window(inHours(4), 'allowed') } } },
      `${LIMITS} They reset at 16:00: send your message again after that.`,
    ],
    // The Assistant is on Opus here (worfy-polish ticket 603).
    ['the Limits, with the week of another model refused too', { starts: [[init, ...limitsUp]], limits: { windows: { five_hour: window(inHours(1)), seven_day_sonnet: window(inHours(4)) } } }, `${LIMITS} They reset at 13:00: send your message again after that.`],
    ['the Limits, told by the error alone', { starts: [[init, ...limitsUp]] }, `${LIMITS} I do not know when they reset: try again later.`],
    ['no way to the service', { starts: [turn('API Error: Unable to connect to API. Check your internet connection', 'unknown')] }, OFFLINE],
    ['a refused connection, which only its code tells', { starts: [turn(`API Error: ${SAID}`, 'server_error', { api_error: 'connection_failed' })] }, OFFLINE],
    ['a connection that failed with a code of its own', { starts: [turn('API Error: Unable to connect to API (ConnectionRefused)', 'server_error')] }, OFFLINE],
    ['a refused connection by its words', { starts: [turn('API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)', 'server_error')] }, OFFLINE],
    ['a lost connection that does not come back', { starts: [turn('API Error: Connection to the API was lost (ConnectionRefused). This is usually temporary — try again.', 'server_error')] }, OFFLINE],
    ['an answer that broke off on its way', { starts: [turn('API Error: Connection closed before the response finished', 'unknown')] }, OFFLINE],
    ['an overloaded service', { starts: [turn('API Error: Repeated 529 Overloaded errors', 'overloaded')] }, BUSY],
    ['a failure of the service, which only its code tells', { starts: [turn(SAID, 'server_error')] }, BUSY],
    ['too many requests, by no Limits', { starts: [turn('API Error: Request rejected (429)', 'rate_limit')] }, BUSY],
    ['a server that limits requests, and says it is not the usage limit', { starts: [turn('API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited', 'rate_limit')] }, BUSY],
    ['a 429 of the API as it came', { starts: [turn('API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Rate limited"}}', 'rate_limit')] }, BUSY],
    ['a 429 of the API beside a refusal by the Limits', { starts: [[init, refusal({ rateLimitType: 'five_hour', resetsAt: inHours(3) }), ...turn('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}', 'rate_limit').slice(1)]] }, `${LIMITS} They reset at 15:00: send your message again after that.`],
    ['no sign-in, as recorded', { starts: [recorded('sdk-messages/no-login.jsonl').filter((message) => 'type' in message)] }, SIGN_IN],
    ['a sign-in that is over, before the message is taken', { starts: [[failed(SAID, { subtype: 'error_during_execution', startup_failure_reason: 'org_signin_ended' })]] }, SIGN_IN],
    ['an account the service refuses', { starts: [turn(SAID, 'billing_error')] }, ACCOUNT],
    ['a Claude Code worfy cannot start', { starts: [null] }, NOT_STARTED],
    ['a Claude Code that refuses to start', { starts: [[failed(SAID, { startup_failure_reason: 'proxy_invalid' })]] }, NOT_STARTED],
    ['a Claude Code that ends before it takes the message', { starts: [[]] }, NOT_STARTED],
    ['a Claude Code that breaks before it takes the message', { starts: [[]], throws: true }, NOT_STARTED],
  ])('%s', async (_name, given, text) => {
    const got = await answer(given)
    expect(got.text).toBe(text)
    expect(got.run.outcome).not.toBe('answered')
    expect(got.run.text).toBeNull()
  })

  it.each<[string, Case]>([
    ['the service refuses the conversation itself', { starts: [turn('API Error: 400 Prompt is too long', 'invalid_request')] }],
    ['a failed request that Claude Code went past, then another error', { starts: [[...turn(SAID, 'server_error').slice(0, 2), { type: 'assistant', parent_tool_use_id: null, message: { content: [] } }, failed(SAID, { subtype: 'error_max_turns' })]] }],
    ['a refusal the Limits took back, then another error', { starts: [[init, refusal({ rateLimitType: 'five_hour', resetsAt: inHours(3) }), refusal({ rateLimitType: 'five_hour', status: 'allowed' }), failed(SAID, { subtype: 'error_max_turns' })]] }],
    ['a refusal Claude Code answered past, then another error', { starts: [[init, refusal({ rateLimitType: 'seven_day_opus', resetsAt: inHours(3) }), { type: 'assistant', parent_tool_use_id: null, message: { content: [] } }, failed(SAID, { subtype: 'error_max_turns' })]] }],
    ['no result after it took the message', { starts: [[init]] }],
    ['it breaks after it took the message', { starts: [[init]], throws: true }],
    ['an answer without a word', { starts: [[init, { ...failed(''), is_error: false }]] }],
  ])('%s: another conversation can help, and New chat is named', async (_name, given) => {
    const { text } = await answer(given)
    expect(text).toMatch(/ this time\..* If this happens again, New chat above starts another conversation\.$/u)
    expect(text).not.toContain(SAID)
  })

  it('one cut off after it called a tool says that what it did stays; one that called none does not', async () => {
    const call = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }] } }
    const cut = await answer({ starts: [[init, call]], throws: true })
    expect(cut.run).toMatchObject({ outcome: 'failed', acted: true })
    expect(cut.text).toMatch(/ What I did until then stays\.$/u)
    expect((await answer({ starts: [[init, call, ...turn(SAID, 'server_error').slice(1)]] })).text).toMatch(/What I did until then stays\.$/u)
    expect((await answer({ starts: [[init]], throws: true })).text).not.toContain('until then')
  })

  it.each(['timed-out', 'stopped', 'interrupted'] as const)('%s names no New chat', (outcome) => {
    expect(noAnswerText({ outcome }, NOON)).toMatch(/^(I stopped before I answered: nothing went on for 15 minutes|I was turned off before I answered|You stopped me before I answered)\.$/u)
  })

  it('a refusal Claude Code answered past, as with a model it falls back to, is no trouble', async () => {
    const { run } = await answer({ starts: [[init, refusal({ rateLimitType: 'seven_day_opus', resetsAt: inHours(3) }), { ...failed('Yes.'), is_error: false }]] })
    expect(run).toMatchObject({ outcome: 'answered', text: 'Yes.', trouble: null })
  })
})

describe('the wakes break one after another: the Chat promises only what the daily limit allows (worfy-polish 566)', () => {
  it.each([null, 'item-1'])('item %s: sooner after an answer to a message only while the limit leaves room for it; no try by itself at a limit too low', (itemId) => {
    const said = (next: 'sooner' | 'daily' | 'never'): string => stuckText({ itemId, next }, 'CI is red')
    expect(said('sooner')).toMatch(/once a day .*, or sooner after I answer a message of yours, while the daily limit of wakes leaves room for it\.$/u)
    expect(said('daily')).toMatch(/once a day( at most| in the end)\.$/u)
    expect(said('never')).toMatch(/not .*by myself: the daily limit of automatic wakes leaves no room for it\. A higher one is in Settings → Assistant → Usage and limits\.$/u)
    for (const next of ['daily', 'never'] as const) expect(said(next)).not.toContain('message of yours')
    expect(stuckText({ itemId: 'item-1', next: 'never' }, 'CI is red')).not.toContain('once a day')
  })
})
