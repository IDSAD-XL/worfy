// The side question of the pinned Agent SDK (worfy-polish ticket 181). `/btw` is a command of Claude Code's own
// terminal screen; typed as text it is not run in a Session of the SDK. What worfy calls instead is
// askSideQuestion() of the query object, which the SDK ships and does not declare in its types (0.3.332), so
// test/contract/sdk-compat.test.ts cannot hold it. This test holds it to the bytes: the query of the real SDK
// over a process of the test's own (`spawnClaudeCodeProcess`); no Claude Code binary runs, nobody signs in.
//
// What it shows: the question goes out as the control request `side_question`, never as a message of the user, and the
// control response is what worfy reads. What it cannot show: how the real Claude Code answers (the ticket's manual item).
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askSideQuestion } from '../../src/main/vendors/claude/side-question'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'

interface Line {
  type?: string
  request_id?: string
  request?: { subtype?: string; question?: string }
}
type Answer = { subtype: 'success'; response: unknown } | { subtype: 'error'; error: string }

let open: { close(): void }[] = []
afterEach(() => {
  for (const each of open) each.close()
  open = []
})

/** The SDK's query over a stand-in for Claude Code that answers initialize, and side_question with `answer` (null: never). */
function sdkQuery(answer: Answer | null) {
  const lines: Line[] = []
  const events = new EventEmitter()
  const stdout = new PassThrough()
  const stdin = new PassThrough()
  let rest = ''
  stdin.on('data', (chunk: Buffer) => {
    const parts = (rest + chunk.toString('utf8')).split('\n')
    rest = parts.pop() ?? ''
    for (const part of parts) {
      if (part.trim() === '') continue
      const line = JSON.parse(part) as Line
      lines.push(line)
      if (line.type !== 'control_request') continue
      const reply: Answer | null = line.request?.subtype === 'side_question' ? answer : { subtype: 'success', response: { commands: [], models: [], agents: [], account: {} } }
      if (reply !== null) stdout.write(`${JSON.stringify({ type: 'control_response', response: { ...reply, request_id: line.request_id } })}\n`)
    }
  })
  const child = {
    stdin,
    stdout,
    killed: false,
    exitCode: null as number | null,
    kill: () => {
      child.killed = true
      child.exitCode = 0
      stdout.end()
      events.emit('exit', 0, null)
      return true
    },
    on: (event: string, listener: (...args: unknown[]) => void) => void events.on(event, listener),
    once: (event: string, listener: (...args: unknown[]) => void) => void events.once(event, listener),
    off: (event: string, listener: (...args: unknown[]) => void) => void events.off(event, listener),
  }
  // The prompt stays open and sends nothing, as the input of an idle Session does.
  const input: AsyncIterable<never> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<never>>(() => undefined) }) }
  const sdk = query({ prompt: input, options: { pathToClaudeCodeExecutable: '/nowhere/claude', settingSources: [], spawnClaudeCodeProcess: () => child as never } })
  open.push(sdk)
  return { sdk, lines }
}

describe('askSideQuestion() of the pinned SDK', () => {
  it('sends the control request side_question with the question, and no message of the user', async () => {
    const { sdk, lines } = sdkQuery({ subtype: 'success', response: { response: 'It is the parser.', synthetic: false } })
    expect(await askSideQuestion(sdk, 'What broke?')).toEqual({ answer: 'It is the parser.', error: null })
    expect(lines.find((line) => line.request?.subtype === 'side_question')?.request).toEqual({ subtype: 'side_question', question: 'What broke?' })
    expect(lines.filter((line) => line.type === 'user')).toEqual([])
  })

  it('a text Claude Code made up itself (synthetic), no text, and a refusal are errors', async () => {
    const made = sdkQuery({ subtype: 'success', response: { response: '(API error: overloaded)', synthetic: true } })
    expect(await askSideQuestion(made.sdk, 'q')).toEqual({ answer: null, error: '(API error: overloaded)' })
    const none = sdkQuery({ subtype: 'success', response: { response: null, synthetic: false } })
    expect(await askSideQuestion(none.sdk, 'q')).toEqual({ answer: null, error: 'Claude Code gave no answer' })
    const empty = sdkQuery({ subtype: 'success', response: { response: '', synthetic: false } })
    expect(await askSideQuestion(empty.sdk, 'q')).toEqual({ answer: null, error: 'Claude Code gave no answer' })
    const refused = sdkQuery({ subtype: 'error', error: 'Side question cancelled' })
    expect(await askSideQuestion(refused.sdk, 'q')).toEqual({ answer: null, error: 'Side question cancelled' })
  })

  it('a query closed before the answer is an error, never a wait without an end', async () => {
    const { sdk, lines } = sdkQuery(null)
    const asked = askSideQuestion(sdk, 'q')
    await vi.waitFor(() => expect(lines.some((line) => line.request?.subtype === 'side_question')).toBe(true))
    sdk.close()
    const reply = await asked
    expect(reply?.answer).toBeNull()
    expect(reply?.error).toBeTruthy()
  })

  it('a query without the method takes no side question', () => {
    expect(askSideQuestion({}, 'q')).toBeNull()
  })

  it('the progress Claude Code reports of a side question is no event of the Session', () => {
    expect(sdkMessageToEvents({ type: 'system', subtype: 'control_request_progress', request_id: 'r1', status: 'started', uuid: 'u', session_id: 's' })).toEqual([])
  })
})
