// The status line of an agent (worfy-agent-activity ticket 02, src/renderer/session/agent-status.ts): one line for the
// Session's main thread and one for each Subagent, from the Session's events, one event at a time; and the one timer of
// the window (src/renderer/session/window-clock.ts) that ticks the time of every line shown.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { agentStatusLines, agentStatusOf, EMPTY_AGENT_STATUS, nextAgentStatus, statusTracker, type AgentStatus } from '../../src/renderer/session/agent-status'
import { AdvisorStatus } from '../../src/renderer/session/AdvisorStatus'
import { stepTime } from '../../src/renderer/session/format'
import { useWindowClock } from '../../src/renderer/session/window-clock'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const AT = new Date(2026, 11, 4, 10, 0).getTime()
const prompt = (at = AT): AgentEvent => ({ type: 'prompt', text: 'Ship the ticket', at })
const call = (id: string, name: string, input: unknown, at = AT + 1000, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId, at })
const done = (id: string, at = AT + 2000, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId, at })
const thinking = (at: number, parentToolUseId: string | null = null): AgentEvent => ({ type: 'thinking', text: 'weighing', messageId: 'm1', parentToolUseId, at })
const result = (at = AT + 9000): AgentEvent => ({
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: 'Done',
  costUsd: 0,
  durationMs: 9000,
  numTurns: 1,
  usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: null,
  interrupted: false,
  at,
})
const permission = (requestId: string, toolUseId: string | null, at = AT + 1500): AgentEvent => ({
  type: 'permission_request',
  requestId,
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId,
  input: { command: 'rm -rf build' },
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
  at,
})
const resolved = (requestId: string, at = AT + 1800): AgentEvent => ({ type: 'permission_resolved', requestId, decision: 'allow', at })
const subagent = (phase: 'started' | 'finished', toolUseId: string, isBackgrounded: boolean | null = null): AgentEvent => ({
  type: 'subagent',
  phase,
  taskId: `task-${toolUseId}`,
  toolUseId,
  description: 'Review',
  subagentType: 'worfy:reviewer',
  status: null,
  summary: null,
  isBackgrounded,
  at: AT + 1100,
})

const main = (events: readonly AgentEvent[]) => agentStatusLines(agentStatusOf(events)).main
const sub = (events: readonly AgentEvent[], id: string) => agentStatusLines(agentStatusOf(events)).subagents.get(id) ?? null

describe('the line of each tool, Claude Code and Codex', () => {
  it.each([
    ['Read', { file_path: '/home/someone/project/src/main/index.ts' }, 'Reading index.ts'],
    ['Edit', { file_path: 'src/renderer/session/Transcript.tsx' }, 'Editing Transcript.tsx'],
    ['MultiEdit', { file_path: 'src/a.ts' }, 'Editing a.ts'],
    ['NotebookEdit', { notebook_path: 'notes/plan.ipynb' }, 'Editing plan.ipynb'],
    ['Write', { file_path: 'C:\\work\\drafts\\notes.md' }, 'Writing notes.md'],
    ['Grep', { pattern: 'parentToolUseId' }, 'Searching the files for “parentToolUseId”'],
    ['Glob', { pattern: 'src/**/*.ts' }, 'Looking for src/**/*.ts'],
    ['Bash', { command: 'pnpm test', description: 'Run the tests' }, 'Run the tests'],
    ['Bash', { command: 'pnpm test' }, 'Running pnpm test'],
    ['WebSearch', { query: 'vitest fake timers' }, 'Searching the web for “vitest fake timers”'],
    ['WebFetch', { url: 'https://example.com/docs?x=1' }, 'Reading example.com'],
    ['TodoWrite', { todos: [] }, 'Updating the plan'],
    ['Skill', { skill: 'worfy:ship-ticket' }, 'Using the ship-ticket skill'],
    ['Task', { description: 'Review the diff', subagent_type: 'worfy:reviewer' }, 'Reviewer is working on: Review the diff'],
    ['Agent', { description: 'Find the callers', subagent_type: 'Explore' }, 'Explore is working on: Find the callers'],
    ['AskUserQuestion', { questions: [] }, 'Asking you a question'],
    ['ToolSearch', { query: 'select:Monitor' }, 'Loading tools'],
    ['mcp__plugin_worfy_qmd__query', { searches: [] }, 'Searching the docs'],
    ['mcp__worfy-browser__browser_open', { url: 'x' }, 'Using browser_open'],
    // The chat of the Assistant: worfy's own functions (worfy-polish ticket 558).
    ['mcp__worfy-functions__worfy_find', { query: 'schedules' }, 'Looking for a function of worfy'],
    ['mcp__worfy-functions__worfy_call', { channel: 'schedules.list' }, 'worfy: schedules.list'],
    ['mcp__worfy-functions__worfy_call', {}, 'Using a function of worfy'],
    // Codex: its items as the driver names them (src/main/vendors/codex/items.ts, toolUse).
    ['commandExecution', { command: 'pnpm lint', cwd: '/repo' }, 'Running pnpm lint'],
    ['webSearch', { query: 'codex app-server' }, 'Searching the web for “codex app-server”'],
    ['imageView', { path: '/repo/shots/open.png' }, 'Looking at open.png'],
    ['fileChange', { changes: [{ path: '/repo/src/renderer/session/format.ts', kind: { type: 'update' } }] }, 'Editing format.ts'],
    ['fileChange', { changes: [{ path: 'a.ts', kind: { type: 'add' } }, { path: 'b.ts', kind: { type: 'delete' } }] }, 'Editing files'],
    ['fileChange', {}, 'Editing files'],
    ['mcp__github__search_issues', { query: 'is:open' }, 'Using search_issues'],
  ])('%s %j → %s', (name, input, line) => {
    expect(main([prompt(), call('t1', name, input)])).toEqual({ key: 'tool:t1', text: line, since: AT + 1000 })
  })

  it('shows a file by its name only, never its folder', () => {
    const line = main([prompt(), call('t1', 'Read', { file_path: '/Users/someone/secret-client/src/config.ts' })])
    expect(line?.text).toBe('Reading config.ts')
    expect(line?.text).not.toContain('secret-client')
  })

  it('cuts a command, a pattern and a file name to 48 characters', () => {
    const command = main([prompt(), call('t1', 'commandExecution', { command: `node ${'x'.repeat(200)}` })])!.text
    expect(command).toBe(`Running node ${'x'.repeat(42)}…`)
    expect(command.length).toBe('Running '.length + 48)
    const bash = main([prompt(), call('t1', 'Bash', { command: `echo one\n${'y'.repeat(100)}` })])!.text
    expect(bash).toBe('Running echo one')
    const file = main([prompt(), call('t1', 'Read', { file_path: `/x/${'b'.repeat(120)}.md` })])!.text
    expect(file).toBe(`Reading ${'b'.repeat(47)}…`)
  })
})

describe('the main thread', () => {
  it('is «Thinking…» from the message, the call while it runs, «Thinking…» again from its answer', () => {
    expect(main([prompt()])).toEqual({ key: `thinking@${AT}`, text: 'Thinking…', since: AT })
    expect(main([prompt(), call('t1', 'Read', { file_path: 'map.md' })])).toEqual({ key: 'tool:t1', text: 'Reading map.md', since: AT + 1000 })
    expect(main([prompt(), call('t1', 'Read', { file_path: 'map.md' }), done('t1')])).toEqual({ key: `thinking@${AT + 2000}`, text: 'Thinking…', since: AT + 2000 })
  })

  it('has no line before the first message and after the end of the turn', () => {
    expect(main([])).toBeNull()
    expect(main([prompt(), call('t1', 'Read', { file_path: 'map.md' }), done('t1'), result()])).toBeNull()
  })

  it('says the agent waits for an answer to a permission request, from the request, and goes back to the call after it', () => {
    const events = [prompt(), call('t1', 'Bash', { command: 'rm -rf build' }), permission('r1', 't1')]
    expect(main(events)).toEqual({ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1500 })
    expect(main([...events, resolved('r1')])).toEqual({ key: 'tool:t1', text: 'Running rm -rf build', since: AT + 1000 })
  })

  it('says the agent waits for an answer to its question', () => {
    const question: AgentEvent = { type: 'question_request', requestId: 'q1', toolUseId: 't1', questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: '', preview: null }], multiSelect: false }], at: AT + 1500 }
    const events = [prompt(), call('t1', 'AskUserQuestion', { questions: [] }), question]
    expect(main(events)).toEqual({ key: 'wait:q1', text: 'Waiting for your answer', since: AT + 1500 })
    const answered: AgentEvent = { type: 'question_resolved', requestId: 'q1', outcome: 'answered', answers: {}, at: AT + 1600 }
    expect(main([...events, answered])?.text).toBe('Asking you a question')
  })

  it('a request left open at the end of the turn does not outlive it', () => {
    expect(main([prompt(), call('t1', 'Bash', { command: 'ls' }), permission('r1', 't1'), result(), prompt(AT + 20_000)])).toEqual({ key: `thinking@${AT + 20_000}`, text: 'Thinking…', since: AT + 20_000 })
  })
})

describe('the lines of Subagents, by parentToolUseId', () => {
  const task = call('task', 'Task', { description: 'Review the draft', subagent_type: 'worfy:critic' })

  it('a Subagent has its own line from its call; its steps change its line, never the main one', () => {
    expect(sub([prompt(), task], 'task')).toEqual({ key: `thinking@${AT + 1000}`, text: 'Thinking…', since: AT + 1000 })
    const events = [prompt(), task, call('inner', 'Read', { file_path: '/a/b/draft.md' }, AT + 1500, 'task')]
    expect(sub(events, 'task')).toEqual({ key: 'tool:inner', text: 'Reading draft.md', since: AT + 1500 })
    expect(main(events)).toEqual({ key: 'tool:task', text: 'Critic is reviewing: Review the draft', since: AT + 1000 })
    const after = [...events, done('inner', AT + 1700, 'task'), thinking(AT + 1800, 'task')]
    expect(sub(after, 'task')).toEqual({ key: `thinking@${AT + 1700}`, text: 'Thinking…', since: AT + 1700 })
    expect(main(after)?.text).toBe('Critic is reviewing: Review the draft')
  })

  it('two Subagents at once have a line each', () => {
    const events = [
      prompt(),
      call('a', 'Agent', { description: 'Find callers', subagent_type: 'Explore' }),
      call('b', 'Agent', { description: 'Read the spec', subagent_type: 'Explore' }, AT + 1100),
      call('a1', 'Grep', { pattern: 'toolStatus' }, AT + 1200, 'a'),
      call('b1', 'Read', { file_path: 'spec.md' }, AT + 1300, 'b'),
    ]
    const { subagents } = agentStatusLines(agentStatusOf(events))
    expect([...subagents.entries()]).toEqual([
      ['a', { key: 'tool:a1', text: 'Searching the files for “toolStatus”', since: AT + 1200 }],
      ['b', { key: 'tool:b1', text: 'Reading spec.md', since: AT + 1300 }],
    ])
  })

  it('a Subagent’s line goes when its call answers', () => {
    expect(sub([prompt(), task, call('inner', 'Read', { file_path: 'draft.md' }, AT + 1500, 'task'), done('task', AT + 3000)], 'task')).toBeNull()
  })

  it('a Subagent in the background keeps its line after its call answers, until it finishes', () => {
    const launched = [prompt(), task, subagent('started', 'task', true), done('task', AT + 1200)]
    expect(sub(launched, 'task')).toEqual({ key: `thinking@${AT + 1000}`, text: 'Thinking…', since: AT + 1000 })
    const events = [...launched, call('inner', 'Read', { file_path: 'draft.md' }, AT + 1500, 'task')]
    expect(sub(events, 'task')?.text).toBe('Reading draft.md')
    expect(sub([...events, result()], 'task')?.text).toBe('Reading draft.md')
    expect(sub([...events, subagent('finished', 'task')], 'task')).toBeNull()
  })

  it('a foreground Subagent does not outlive the end of the turn', () => {
    expect(sub([prompt(), task, call('inner', 'Read', { file_path: 'draft.md' }, AT + 1500, 'task'), result()], 'task')).toBeNull()
  })

  it('a permission request of a Subagent’s call shows on the Subagent’s line, not the main one', () => {
    const events = [prompt(), task, call('inner', 'Bash', { command: 'ls' }, AT + 1500, 'task'), permission('r1', 'inner', AT + 1600)]
    expect(sub(events, 'task')).toEqual({ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 })
    expect(main(events)?.text).toBe('Critic is reviewing: Review the draft')
  })

  it('a permission request of a main-thread call made while a Subagent runs shows on the main line, not the Subagent’s', () => {
    const events = [prompt(), task, call('b1', 'Bash', { command: 'ls' }, AT + 1200), permission('r1', 'b1', AT + 1600)]
    expect(main(events)).toEqual({ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 })
    expect(sub(events, 'task')?.text).not.toBe('Waiting for your permission')
  })
})

describe('one event at a time', () => {
  it('the line changes after one more event, from the status the earlier events left', () => {
    let status: AgentStatus = EMPTY_AGENT_STATUS
    const events = [prompt(), call('t1', 'Read', { file_path: 'map.md' })]
    events.forEach((event, index) => {
      status = nextAgentStatus(status, event, index)
    })
    expect(agentStatusLines(status).main?.text).toBe('Reading map.md')
    const next = nextAgentStatus(status, done('t1'), 2)
    expect(agentStatusLines(next).main).toEqual({ key: `thinking@${AT + 2000}`, text: 'Thinking…', since: AT + 2000 })
    // The step keeps no list of events: the status before it is unchanged.
    expect(agentStatusLines(status).main?.text).toBe('Reading map.md')
  })

  /** A turn of `length` events, as the store keeps it: the message, calls each with its answer, thinking, then `tail`. */
  function history(length: number, tail: readonly AgentEvent[] = []): AgentEvent[] {
    const events: AgentEvent[] = [prompt()]
    for (let index = 0; events.length + 2 <= length - tail.length; index += 1) events.push(call(`t${index}`, 'Read', { file_path: `f${index}.md` }, AT + index), done(`t${index}`, AT + index))
    if (events.length < length - tail.length) events.push(thinking(AT + 8000))
    return [...events, ...tail]
  }

  let reads = 0
  /** The list as a Proxy that counts how many of its events are read. */
  const counted = (list: AgentEvent[]): AgentEvent[] =>
    new Proxy(list, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) reads += 1
        return Reflect.get(target, key, receiver) as unknown
      },
    })
  const thinkingDelta = (text: string, at = AT + 9000): AgentEvent => ({ type: 'delta', kind: 'thinking', text, parentToolUseId: null, at })

  it('the tracker reads only the new event of a list that grew by one', () => {
    const track = statusTracker()
    const events = history(4000)
    track(events)
    reads = 0
    expect(agentStatusLines(track(counted([...events, call('last', 'Grep', { pattern: 'x' }, AT + 9000)]))).main?.text).toBe('Searching the files for “x”')
    expect(reads).toBeLessThanOrEqual(4)
  })

  it('the tracker reads only the new event when the store dropped the oldest one (KEEP_EVENTS), by the number dropped', () => {
    const track = statusTracker()
    const events = history(5000)
    track(events, 0)
    reads = 0
    const next = [...events.slice(1), call('last', 'Grep', { pattern: 'x' }, AT + 9000)]
    expect(agentStatusLines(track(counted(next), 1)).main).toEqual({ key: 'tool:last', text: 'Searching the files for “x”', since: AT + 9000 })
    expect(reads).toBeLessThanOrEqual(4)
    reads = 0
    const after = [...next.slice(1), done('last', AT + 9500)]
    expect(agentStatusLines(track(counted(after), 2)).main).toEqual({ key: `thinking@${AT + 9500}`, text: 'Thinking…', since: AT + 9500 })
    expect(reads).toBeLessThanOrEqual(4)
  })

  it('a Codex Subagent that ended and was set working again has its line again, from its new steps (worfy-polish ticket 601)', () => {
    const SUB = 'thr_sub_1'
    const task = (phase: 'started' | 'finished'): AgentEvent => ({ type: 'subagent', phase, taskId: SUB, toolUseId: SUB, description: 'parser', subagentType: null, status: phase === 'started' ? null : 'completed', summary: null })
    const lines = (...events: AgentEvent[]) => agentStatusLines(agentStatusOf(events), { [SUB]: [call('cmd_1', 'commandExecution', { command: 'pnpm test' }, AT, SUB)] }).subagents
    expect([...lines(prompt(), task('started')).keys()]).toEqual([SUB])
    expect([...lines(prompt(), task('started'), task('finished')).keys()]).toEqual([])
    expect([...lines(prompt(), task('started'), task('finished'), task('started')).keys()]).toEqual([SUB])
  })

  it('the tracker takes a delta the store joined to the last one, and the event appended after it in the same update, without a pass', () => {
    const track = statusTracker()
    const events = history(5000, [done('x', AT + 8000), thinkingDelta('weigh')])
    track(events, 0)
    // The held delta joins the last one: the same list with its last event replaced.
    reads = 0
    const joined = [...events.slice(0, -1), thinkingDelta('weighing')]
    expect(agentStatusLines(track(counted(joined), 0)).main).toEqual(agentStatusLines(agentStatusOf(joined)).main)
    expect(reads).toBeLessThanOrEqual(4)
    // The next held delta joins it and a call comes in the same update; the oldest event goes.
    reads = 0
    const next = [...joined.slice(1, -1), thinkingDelta('weighing it'), call('last', 'Grep', { pattern: 'x' }, AT + 9500)]
    expect(agentStatusLines(track(counted(next), 1)).main).toEqual({ key: 'tool:last', text: 'Searching the files for “x”', since: AT + 9500 })
    expect(reads).toBeLessThanOrEqual(5)
  })

  it('the tracker starts over when the list is not the one it saw plus new events', () => {
    const track = statusTracker()
    track([prompt(), call('t1', 'Read', { file_path: 'a.md' })])
    expect(agentStatusLines(track([prompt(AT + 50_000)])).main).toEqual({ key: `thinking@${AT + 50_000}`, text: 'Thinking…', since: AT + 50_000 })
    // Earlier events loaded before the first (a transcript read from its end): the count from the first goes down.
    const late = [call('t2', 'Read', { file_path: 'b.md' }), done('t2')]
    track(late, 10)
    expect(agentStatusLines(track(late, 10)).main?.text).toBe('Thinking…')
    // The call t9 made before them still runs: only a pass from the new first event sees it.
    expect(agentStatusLines(track([prompt(), call('t9', 'Write', { file_path: 'c.md' }), ...late], 8)).main?.text).toBe('Writing c.md')
  })
})

describe('the end of a turn without a `result`', () => {
  const task = call('task', 'Task', { description: 'Review the draft', subagent_type: 'worfy:critic' })
  const state = (value: 'idle' | 'error' | 'closed' | 'busy', at = AT + 5000): AgentEvent => ({ type: 'state', state: value, error: value === 'error' ? 'crashed' : null, at })
  const running = [prompt(), task, call('inner', 'Read', { file_path: 'draft.md' }, AT + 1500, 'task'), permission('r1', 'inner', AT + 1600)]

  it.each(['idle', 'error', 'closed'] as const)('state %s ends the main line, the foreground Subagents’ lines and what waited', (value) => {
    const events = [...running, state(value)]
    expect(main(events)).toBeNull()
    expect(sub(events, 'task')).toBeNull()
    expect(main([...events, prompt(AT + 20_000)])).toEqual({ key: `thinking@${AT + 20_000}`, text: 'Thinking…', since: AT + 20_000 })
  })

  it('state busy changes nothing', () => {
    expect(main([...running, state('busy')])?.text).toBe('Critic is reviewing: Review the draft')
    expect(sub([...running, state('busy')], 'task')?.text).toBe('Waiting for your permission')
  })

  const background = [prompt(), task, subagent('started', 'task', true), done('task', AT + 1200), call('inner', 'Read', { file_path: 'draft.md' }, AT + 1500, 'task')]

  it('a Subagent in the background outlives the Session going idle', () => {
    expect(sub([...background, state('idle')], 'task')?.text).toBe('Reading draft.md')
  })

  it('its request waits on after the end of the turn, on its own line, until it is answered (worfy-polish ticket 408)', () => {
    const waits = [...background, permission('r1', 'inner'), result(), state('idle')]
    expect(sub(waits, 'task')?.text).toBe('Waiting for your permission')
    expect(sub([...waits, resolved('r1')], 'task')?.text).toBe('Reading draft.md')
  })

  it('a request of no call waits on, too: a proposed Profile change does not say who asks (worfy-polish ticket 408)', () => {
    for (const end of [[result()], [state('idle')], [result(), state('idle')]]) {
      const waits = [...background, permission('r1', null), ...end]
      expect(main(waits)?.text).toBe('Waiting for your permission')
      expect(main([...waits, resolved('r1')])).toBeNull()
    }
  })

  it.each(['error', 'closed'] as const)('state %s ends the lines of Subagents in the background too', (value) => {
    const events = [...background, state(value)]
    expect(sub(events, 'task')).toBeNull()
    // Gone for good: no later answer of a call is needed to end it.
    expect(sub([...events, prompt(AT + 20_000), result(AT + 30_000)], 'task')).toBeNull()
  })
})

describe('a request beside which the turn goes on (worfy-polish ticket 413)', () => {
  const beside = (requestId: string, at = AT + 1500): AgentEvent => ({ ...(permission(requestId, 'inner', at) as Extract<AgentEvent, { type: 'permission_request' }>), background: true })
  const question = (requestId: string, background: boolean): AgentEvent => ({
    type: 'question_request',
    requestId,
    toolUseId: 'inner-q',
    questions: [{ question: 'Which cache?', header: 'Cache', multiSelect: false, options: [{ label: 'Memory', description: '', preview: null }, { label: 'Disk', description: '', preview: null }] }],
    ...(background ? { background } : {}),
    at: AT + 1600,
  })
  const working = [prompt(), call('build', 'Bash', { description: 'Build the app' })]

  it('the line names the work, with its own time, and the request after it', () => {
    expect(main([...working, beside('r1')])).toEqual({ key: 'tool:build', text: 'Build the app · Subagent needs permission', since: AT + 1000 })
    expect(main([...working, question('q1', true)])?.text).toBe('Build the app · Subagent waits for answer')
    expect(main([...working, beside('r1'), done('build')])?.text).toBe('Thinking… · Subagent needs permission')
    expect(main([...working, beside('r1'), resolved('r1')])?.text).toBe('Build the app')
  })

  it('a request the turn waits for wins, as before', () => {
    expect(main([...working, beside('r1'), permission('r2', 'build')])).toEqual({ key: 'wait:r2', text: 'Waiting for your permission', since: AT + 1500 })
    expect(main([...working, permission('r2', 'build'), beside('r1')])?.text).toBe('Waiting for your permission')
    expect(main([...working, question('q1', false)])?.text).toBe('Waiting for your answer')
  })

  it('with no work to name the line is the request alone; the next turn names both, whoever asked', () => {
    // An older worfy on a Linked machine says nothing of the background: the end of the turn tells.
    for (const request of [beside('r1'), permission('r1', 'unseen'), permission('r1', null)]) {
      const over = [...working, request, result()]
      expect(main(over)?.text).toBe('Waiting for your permission')
      expect(main([...over, prompt(AT + 20_000)])).toEqual({ key: `thinking@${AT + 20_000}`, text: 'Thinking… · Subagent needs permission', since: AT + 20_000 })
    }
    // Asked between two turns.
    expect(main([...working, result(), permission('r1', null, AT + 12_000), prompt(AT + 20_000)])?.text).toBe('Thinking… · Subagent needs permission')
  })
})

describe('without the model', () => {
  it('the module reads only the Session’s events: it imports nothing that could ask a model or the main process', () => {
    const source = readFileSync(join(__dirname, '../../src/renderer/session/agent-status.ts'), 'utf8')
    const imports = [...source.matchAll(/from '([^']+)'/gu)].map((match) => match[1])
    expect(imports).toEqual(['../../shared/agent/events', '../../shared/agent/subagent-type'])
  })
})

describe('the timer of the window', () => {
  it.each([
    [0, '· 0 s'],
    [59_999, '· 59 s'],
    [60_000, '· 1 min'],
    [6 * 60_000 + 5_000, '· 6 min'],
    [-500, '· 0 s'],
  ])('%i ms → %s', (ms, text) => {
    expect(stepTime(ms)).toBe(text)
  })

  function Line({ id, since }: { id: string; since: number }) {
    const now = useWindowClock()
    return <span data-testid={id}>{stepTime(now - since)}</span>
  }

  it('one timer ticks the time of every line shown, once a second, and stops when none is left', () => {
    vi.useFakeTimers()
    vi.setSystemTime(AT + 58_000)
    const { unmount } = render(
      <>
        <Line id="one" since={AT} />
        <Line id="two" since={AT + 50_000} />
        <AdvisorStatus status={{ key: 'tool:t1', text: 'Reading map.md', since: AT + 55_000 }} />
      </>,
    )
    expect(vi.getTimerCount()).toBe(1)
    expect(screen.getByTestId('one').textContent).toBe('· 58 s')
    expect(screen.getByTestId('two').textContent).toBe('· 8 s')
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByTestId('one').textContent).toBe('· 1 min')
    expect(screen.getByTestId('two').textContent).toBe('· 10 s')
    expect(screen.getByTestId('product-status-elapsed').textContent).toBe('5 s')
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a line that goes leaves the timer ticking for the lines still shown', () => {
    vi.useFakeTimers()
    vi.setSystemTime(AT + 10_000)
    const { rerender } = render(
      <>
        <Line id="one" since={AT} />
        <Line id="two" since={AT} />
      </>,
    )
    rerender(<Line id="one" since={AT} />)
    expect(screen.queryByTestId('two')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByTestId('one').textContent).toBe('· 13 s')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('with Reduce motion a line changes without animation: no transition on the line, its dots stand still', () => {
    // A Windows checkout may give the file CRLF line endings: the checks below read it with LF.
    const css = readFileSync(join(__dirname, '../../src/renderer/session/session.css'), 'utf8').replace(/\r\n/gu, '\n')
    const rule = (selector: string): string => {
      const at = css.indexOf(`${selector} {`)
      expect(at).toBeGreaterThanOrEqual(0)
      return css.slice(at, css.indexOf('}', at))
    }
    for (const selector of ['.w-pmsg--thinking .w-pmsg__meta', '.w-pmsg__status', '.w-pmsg__elapsed']) {
      expect(rule(selector)).not.toMatch(/transition|animation/u)
    }
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .w-pmsg__dots'))
    expect(reduced.slice(0, reduced.indexOf('}\n}'))).toContain('animation: none')
  })
})
