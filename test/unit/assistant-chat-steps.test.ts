// The kept steps of the answers in the Assistant's chat (worfy-polish ticket 558; src/main/assistant/window/steps.ts):
// no secret and no endless text in them, a short strip and a whole step, and a folder that outlasts a broken line.
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { stepEvents, type StepEvent } from '../../src/main/assistant/session/chat-steps'
import { AnswerSteps, bareStrip, chatStepsFolder, chatStepsPath, memoryChatSteps, STRIP_EVENTS_MAX } from '../../src/main/assistant/window/steps'
import { removeTree } from '../../src/main/storage/remove'
import { TEXT_LIMIT } from '../../src/shared/transcript/find'

const temp = mkdtempSync(join(tmpdir(), 'worfy-chat-steps-'))
afterAll(() => removeTree(temp))

const AT = 1_000
/** Built here, so that no scanner takes the file for one with a token in it. */
const TOKEN = `ghp_${'a1B2'.repeat(9)}`

const call = (id: string, input: unknown): StepEvent => ({ type: 'tool_use', id, name: 'Bash', input, parentToolUseId: null, at: AT })
const result = (toolUseId: string, content: string): StepEvent => ({ type: 'tool_result', toolUseId, content, isError: false, parentToolUseId: null, at: AT })
const hook = (stdout: string): StepEvent => ({ type: 'hook', hookName: 'PreToolUse:Bash', hookEvent: 'PreToolUse', outcome: 'success', exitCode: 0, stdout, stderr: '', at: AT })

const quiet = (message: string, error: unknown): void => {
  throw new Error(message, { cause: error })
}

describe('what is kept of a step', () => {
  it('no secret, in a command, a result or a field named for one', async () => {
    const files = new Map<string, StepEvent[]>()
    const steps = new AnswerSteps(memoryChatSteps(files), quiet)
    steps.add('a-1', [call('t-1', { command: `curl -H "Authorization: Bearer ${TOKEN}" https://example.com`, api_key: 'plain words', nested: [{ password: 'one two' }] }), result('t-1', `token: ${TOKEN}`)])
    const kept = JSON.stringify(files.get('a-1'))
    for (const secret of [TOKEN, 'plain words', 'one two']) expect(kept).not.toContain(secret)
    expect(kept).toContain('https://example.com')
    expect(JSON.stringify([steps.now('a-1'), await steps.step('a-1', 0)])).not.toContain(TOKEN)
  })

  it('a secret the cut of a long text falls in is hidden whole', () => {
    const files = new Map<string, StepEvent[]>()
    new AnswerSteps(memoryChatSteps(files), quiet).add('a-1', [result('t-1', `${'x '.repeat(TEXT_LIMIT / 2 - 5)}${TOKEN}${' y'.repeat(2 * TEXT_LIMIT)}`)])
    const [event] = files.get('a-1')!
    const { content } = event as Extract<StepEvent, { type: 'tool_result' }>
    expect(content).not.toContain(TOKEN.slice(0, 10))
    expect(content.length).toBeLessThan(TEXT_LIMIT + 100)
  })

  it('the strip has the short fields alone, the opened step all of them', async () => {
    const steps = new AnswerSteps(memoryChatSteps(), quiet)
    const long = 'word '.repeat(200)
    steps.add('a-1', [call('t-1', { command: long, edits: [{ old: long }], limit: 5 }), result('t-1', long)])
    const [tool, output] = steps.now('a-1')!.events
    expect(tool).toMatchObject({ input: { command: `${long.slice(0, 300)}…`, limit: 5 } })
    expect((tool as { input: object }).input).not.toHaveProperty('edits')
    expect(output).toMatchObject({ content: `${long.slice(0, 300)}…` })
    expect(await steps.step('a-1', 0)).toMatchObject({ first: 0, events: [{ input: { command: long, edits: [{ old: long }] } }, { content: long }] })
  })

  it('the answer of a hook that blocks stays readable in the strip; the text of one that does not is dropped', () => {
    const steps = new AnswerSteps(memoryChatSteps(), quiet)
    const long = 'word '.repeat(200)
    steps.add('a-1', [hook(JSON.stringify({ decision: 'block', reason: long })), hook(JSON.stringify({ hookSpecificOutput: { additionalContext: long } }))])
    const [blocks, says] = steps.now('a-1')!.events as Extract<StepEvent, { type: 'hook' }>[]
    expect(JSON.parse(blocks!.stdout)).toEqual({ decision: 'block', reason: `${long.slice(0, 300)}…` })
    expect(says!.stdout).toBe('')
  })

  it('the other Machine of a pair gets the name, the state and the time of each step, and no text of any', () => {
    const steps = new AnswerSteps(memoryChatSteps(), quiet)
    const text = 'WORDS'
    const agent = { type: 'subagent' as const, taskId: 'k-1', toolUseId: 't-2', subagentType: text, isBackgrounded: false }
    steps.add('a-1', [
      { type: 'thinking', text, messageId: 'm-1', parentToolUseId: null, at: AT },
      call('t-1', { command: text }),
      { ...result('t-1', text), isError: true, at: AT + 5 } as StepEvent,
      hook(JSON.stringify({ decision: 'block', reason: text })),
      { ...hook(text), exitCode: 2, stderr: text } as StepEvent,
      { type: 'notice', kind: 'synthetic', text, title: text, details: text, at: AT },
      { ...agent, phase: 'started', description: text, status: null, summary: null, at: AT },
      { ...agent, phase: 'finished', description: null, status: 'failed', summary: text, result: text, reason: text, at: AT + 9 },
    ])
    const bare = bareStrip(steps.now('a-1')!)
    expect(JSON.stringify(bare)).not.toContain(text)
    expect(bare).toMatchObject({
      messageId: 'a-1',
      first: 0,
      bare: true,
      events: [{ type: 'thinking', text: '…', at: AT }, { name: 'Bash', input: {}, at: AT }, { toolUseId: 't-1', isError: true, at: AT + 5 }, { hookEvent: 'PreToolUse', outcome: 'blocked' }, { exitCode: 2, outcome: 'success' }, { kind: 'synthetic' }, { phase: 'started' }, { phase: 'finished', status: 'failed', at: AT + 9 }],
    })
  })

  it('thinking that came without its text is no step', () => {
    const says = (thinking: string) => stepEvents({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm-1', model: 'opus', content: [{ type: 'thinking', thinking }] } }, AT)
    expect(says('')).toEqual([])
    expect(says('Let me look')).toEqual([{ type: 'thinking', text: 'Let me look', messageId: 'm-1', parentToolUseId: null, at: AT }])
  })

  it('a strip carries the latest events and says how many came before', () => {
    const steps = new AnswerSteps(memoryChatSteps(), quiet)
    steps.add('a-1', Array.from({ length: STRIP_EVENTS_MAX + 7 }, (_, index) => call(`t-${index}`, {})))
    expect(steps.now('a-1')).toMatchObject({ first: 7, events: { length: STRIP_EVENTS_MAX, 0: { id: 't-7' } } })
  })
})

describe('the folder of the steps', () => {
  it('keeps each answer in a file of its own, which only its owner reads, and leaves out a line that broke off', async () => {
    const dir = chatStepsPath(mkdtempSync(join(temp, 'data-')))
    const steps = new AnswerSteps(chatStepsFolder(dir), quiet)
    steps.add('a-1', [call('t-1', { command: 'git status' })])
    steps.add('a-1', [result('t-1', 'clean')])
    steps.add('a-2', [call('t-2', {})])
    expect(readdirSync(dir).sort()).toEqual(['a-1.jsonl', 'a-2.jsonl'])
    const file = join(dir, 'a-1.jsonl')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8').trimEnd().split('\n')).toHaveLength(2)
    appendFileSync(file, '{"type":"tool_use","id":"t-3","na')
    const again = new AnswerSteps(chatStepsFolder(dir), quiet)
    expect(await again.strips(['a-1', 'a-1', 'none'])).toEqual([{ messageId: 'a-1', first: 0, events: [call('t-1', { command: 'git status' }), result('t-1', 'clean')] }])
    again.keepOnly(new Set(['a-2']))
    expect(readdirSync(dir)).toEqual(['a-2.jsonl'])
    // A worfy that kept nothing yet has no folder, and needs none.
    const none = chatStepsFolder(join(temp, 'nowhere'))
    expect([none.ids(), await none.read('a-1'), existsSync(join(temp, 'nowhere'))]).toEqual([[], [], false])
    expect(() => none.remove('../a-1')).toThrow('not the id of an answer')
  })

  it('a disk that takes nothing costs the steps after a restart, not those on the screen', async () => {
    const log = vi.fn()
    const store = { ...memoryChatSteps(), append: () => { throw new Error('ENOSPC') } }
    const steps = new AnswerSteps(store, log)
    steps.add('a-1', [call('t-1', {})])
    expect(steps.now('a-1')?.events).toHaveLength(1)
    expect(await steps.strips(['a-1'])).toHaveLength(1)
    expect(log).toHaveBeenCalledOnce()
  })
})
