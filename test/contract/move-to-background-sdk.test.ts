// backgroundTasks() of the pinned Agent SDK (worfy-polish ticket 205): the query of the real SDK over a process of the
// test's own (`spawnClaudeCodeProcess`), as in side-question-sdk.test.ts; no Claude Code binary runs, nobody signs in.
//
// What it shows: the control request worfy's call sends, and what the SDK makes of each control response. What it cannot
// show: how the real Claude Code moves a command (the ticket's manual item).
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, describe, expect, it } from 'vitest'

interface Line {
  type?: string
  request_id?: string
  request?: { subtype?: string; tool_use_id?: string }
}
type Answer = { subtype: 'success'; response: unknown } | { subtype: 'error'; error: string }

let open: { close(): void }[] = []
afterEach(() => {
  for (const each of open) each.close()
  open = []
})

/** The SDK's query over a stand-in for Claude Code that answers background_tasks with `answer`. */
function sdkQuery(answer: Answer) {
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
      const reply: Answer = line.request?.subtype === 'background_tasks' ? answer : { subtype: 'success', response: { commands: [], models: [], agents: [], account: {} } }
      stdout.write(`${JSON.stringify({ type: 'control_response', response: { ...reply, request_id: line.request_id } })}\n`)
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
  return { sdk, requests: () => lines.flatMap((line) => (line.request?.subtype === 'background_tasks' ? [line.request] : [])), users: () => lines.filter((line) => line.type === 'user') }
}

const success = (response: unknown): Answer => ({ subtype: 'success', response })

describe('backgroundTasks() of the pinned SDK', () => {
  it('sends the control request background_tasks: with the id of one call, or with none for all', async () => {
    const { sdk, requests, users } = sdkQuery(success({ backgrounded: true }))
    expect(await sdk.backgroundTasks('toolu_1')).toBe(true)
    expect(await sdk.backgroundTasks()).toBe(true)
    expect(requests()).toEqual([{ subtype: 'background_tasks', tool_use_id: 'toolu_1' }, { subtype: 'background_tasks' }])
    expect(users()).toEqual([])
  })

  it('answers false when Claude Code moved nothing, true when it does not say, and rejects with its refusal', async () => {
    expect(await sdkQuery(success({ backgrounded: false })).sdk.backgroundTasks('toolu_1')).toBe(false)
    expect(await sdkQuery(success({})).sdk.backgroundTasks('toolu_1')).toBe(true)
    await expect(sdkQuery({ subtype: 'error', error: 'background tasks are disabled' }).sdk.backgroundTasks()).rejects.toThrow('background tasks are disabled')
  })
})
