// The steps of an answer in the chat of the Assistant, Stop and the message that waits (worfy-polish ticket 558;
// src/renderer/assistant/ChatSteps.tsx, useChatStrips.ts, AssistantPanel.tsx): the strip of icons of a Session above each
// answer, by the Session's own rules and rows. IPC is replaced; the components are real.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { AssistantView, ChatStrip, ConversationMessage } from '../../src/shared/assistant/window'

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: ipc.invoke,
  subscribe: () => () => undefined,
}))

const { AssistantPanel } = await import('../../src/renderer/assistant/AssistantPanel')
const { useAssistant } = await import('../../src/renderer/assistant/useAssistant')
const { useStrips } = await import('../../src/renderer/assistant/useChatStrips')
const { ASSISTANT_DRAFT, clearDraft } = await import('../../src/renderer/session/drafts')

const NOW = Date.UTC(2026, 10, 25, 9, 0)
const message = (id: string, who: 'you' | 'assistant', over: Partial<ConversationMessage> = {}): ConversationMessage => ({ id, at: NOW, who, text: `Text of ${id}`, state: 'done', reason: 'user', rating: null, ...over })
const view = (conversation: ConversationMessage[], over: Partial<AssistantView> = {}): AssistantView => ({
  on: true,
  projects: 1,
  items: [],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation,
  summary: { since: NOW, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
  workHours: true,
  linked: [],
  offer: { owed: false, notice: false },
  ...over,
})

const use = (id: string, name: string, input: unknown, at: number): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null, at: NOW + at * 1000 })
const done = (toolUseId: string, content: string, at: number, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError, parentToolUseId: null, at: NOW + at * 1000 })
const strip = (messageId: string, events: AgentEvent[], first = 0): ChatStrip => ({ messageId, first, events })

const PENDING = [message('q', 'you'), message('a', 'assistant', { text: '', state: 'pending', steps: true })]
const ENDED = [message('q', 'you'), message('a', 'assistant', { steps: true })]
const calls = (channel: string) => ipc.invoke.mock.calls.filter(([name]) => name === channel).map(([, input]) => input as unknown)
/** What main answers to `assistant.steps`: the strips, and the steps opened, by the index of each. */
let kept: { strips: ChatStrip[]; whole: Record<number, ChatStrip> }

beforeEach(() => {
  clearDraft(ASSISTANT_DRAFT)
  kept = { strips: [], whole: {} }
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string, input: { messageIds: string[]; index?: number }) => {
    if (channel !== 'assistant.steps') return Promise.resolve({ ok: true, value: {} })
    const strips = input.index === undefined ? kept.strips.filter((each) => input.messageIds.includes(each.messageId)) : [kept.whole[input.index]].filter((each) => each !== undefined)
    return Promise.resolve({ ok: true, value: { strips } })
  })
  useStrips.setState({ strips: {} })
  useAssistant.setState({ view: null, tab: 'chat', focus: null, closed: [], gone: [], prepare: null, busy: [] })
})
afterEach(cleanup)

describe('the strip while the Assistant works', () => {
  it('stands in place of the dots from the first step, one icon for each, with the words of what goes on now', () => {
    const { rerender } = render(<AssistantPanel view={view([PENDING[0]!, message('a', 'assistant', { text: '', state: 'pending' })])} />)
    expect(screen.getByRole('img', { name: 'Assistant is writing' })).toBeTruthy()
    rerender(<AssistantPanel view={view(PENDING, { work: strip('a', [use('t-1', 'Bash', { command: 'gh pr list', description: 'List open pull requests' }, 0)]) })} />)
    expect(screen.queryByRole('img', { name: 'Assistant is writing' })).toBeNull()
    expect(screen.getByTestId('assistant-now-text').textContent).toBe('List open pull requests')
    rerender(<AssistantPanel view={view(PENDING, { work: strip('a', [use('t-1', 'Bash', { command: 'gh pr list' }, 0), done('t-1', '#7', 1), use('t-2', 'mcp__worfy-functions__worfy_call', { channel: 'schedules.list' }, 2)]) })} />)
    expect(screen.getByTestId('assistant-now-text').textContent).toBe('worfy: schedules.list')
    expect(screen.getAllByTestId('work-step').map((step) => step.getAttribute('data-kind'))).toEqual(['terminal', 'mcp'])
    expect(calls('assistant.steps')).toEqual([])
  })

  it('says when Claude Code waits for an answer; a failed step shows its error with no click', () => {
    const asks = { type: 'permission_request' as const, requestId: 'r-1', toolUseId: 't-2', suggestions: [], toolName: 'Bash', subject: 'rm', title: null, description: null, input: {}, options: [{ id: 'o', kind: 'deny' as const, label: 'Deny' }], blockedPath: null }
    render(<AssistantPanel view={view(PENDING, { work: strip('a', [use('t-1', 'Bash', { command: 'gh team' }, 0), done('t-1', 'HTTP 404', 1, true), use('t-2', 'Bash', { command: 'rm x' }, 2)]), questions: [asks] })} />)
    expect(screen.getByTestId('assistant-now-text').textContent).toBe('Waiting for your permission')
    expect(screen.getByTestId('work-error').textContent).toContain('HTTP 404')
  })

  it('a call that started a Subagent is an icon of the same strip, in its place', () => {
    render(<AssistantPanel view={view(PENDING, { work: strip('a', [use('t-1', 'Read', { file_path: '/x/a.ts' }, 0), done('t-1', 'x', 1), use('t-2', 'Agent', { description: 'Look around' }, 2), done('t-2', 'ok', 3), use('t-3', 'Bash', { command: 'ls' }, 4)]) })} />)
    expect(screen.getAllByTestId('work-step').map((step) => step.getAttribute('data-kind'))).toEqual(['read', 'other', 'terminal'])
  })
})

describe('the strip above an answer', () => {
  const events = [use('t-1', 'Bash', { command: 'git status' }, 0), done('t-1', 'clea…', 3), use('t-2', 'Bash', { command: 'git log' }, 4), done('t-2', 'c1', 80)]

  it('stays above it with the number of steps and the time, until main has the whole one, and is asked for once', async () => {
    kept.strips = [strip('a', events)]
    const { rerender } = render(<AssistantPanel view={view(PENDING, { work: strip('a', events.slice(0, 3)) })} />)
    await act(async () => rerender(<AssistantPanel view={view(ENDED)} />))
    await waitFor(() => expect(screen.getByTestId('work-meta').textContent).toMatch(/^2 steps · 1 min 20 s$/u))
    const answer = screen.getByTestId('assistant-message')
    // Above the bubble of the answer.
    expect(within(answer).getByTestId('assistant-steps').nextElementSibling?.textContent).toContain('Text of a')
    cleanup()
    await act(async () => void render(<AssistantPanel view={view(ENDED)} />))
    expect(screen.getAllByTestId('work-step')).toHaveLength(1)
    expect(calls('assistant.steps')).toEqual([{ messageIds: ['a'] }])
  })

  it('a step opened is read whole; the row of a Session shows it', async () => {
    kept.strips = [strip('a', events, 600)]
    kept.whole = { 602: strip('a', [events[2]!, done('t-2', 'c1 The whole of the log', 80)], 602) }
    await act(async () => void render(<AssistantPanel view={view(ENDED)} />))
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    const rows = screen.getAllByTestId('tool-call')
    expect(rows).toHaveLength(2)
    // Every row closed asks for nothing.
    expect(calls('assistant.steps')).toHaveLength(1)
    await act(async () => fireEvent.click(within(rows[1]!).getByRole('button')))
    expect(calls('assistant.steps')).toEqual([{ messageIds: ['a'] }, { messageIds: ['a'], index: 602 }])
    expect(screen.getAllByTestId('tool-call')[1]!.textContent).toContain('c1 The whole of the log')
  })

  it('a call that was cut off with its answer runs no more, and says so', async () => {
    kept.strips = [strip('a', events.slice(0, 3))]
    await act(async () => void render(<AssistantPanel view={view([PENDING[0]!, message('a', 'assistant', { steps: true, state: 'failed', text: 'You stopped me before I answered.' })])} />))
    expect(screen.getByTestId('work-error').textContent).toContain('It was cut off')
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    expect(screen.queryByTestId('tool-running')).toBeNull()
  })

  it('on the other Machine of a pair a step opened says where its command is shown, and is not asked for', async () => {
    const failed = done('t-1', '', 3, true)
    const thought: AgentEvent = { type: 'thinking', text: '…', messageId: 'm', parentToolUseId: null, at: NOW + 4000 }
    kept.strips = [{ ...strip('a', [use('t-1', 'Bash', {}, 0), failed, thought, use('t-2', 'Read', {}, 5), done('t-2', '', 6)]), bare: true }]
    await act(async () => void render(<AssistantPanel view={view(ENDED)} />))
    expect(screen.getAllByTestId('work-step').map((step) => step.getAttribute('data-kind'))).toEqual(['terminal', 'thinking', 'read'])
    expect(screen.getByTestId('work-error').textContent).toContain('failed')
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    const [bash, read] = screen.getAllByTestId('tool-call')
    expect(bash!.textContent).not.toContain('shown on')
    await act(async () => fireEvent.click(within(bash!).getByRole('button')))
    expect(bash!.textContent).toContain('The command and its output are shown on the Machine the Assistant runs on.')
    await act(async () => fireEvent.click(within(read!).getByRole('button')))
    expect(read!.textContent).toContain('The call and its output are shown on')
    const thinking = screen.getByTestId('thinking')
    await act(async () => fireEvent.click(within(thinking).getByRole('button')))
    expect(thinking.textContent).toContain('Its text is shown on')
    expect(document.querySelector('pre')).toBeNull()
    expect(calls('assistant.steps')).toEqual([{ messageIds: ['a'] }])
  })

  it('an answer kept with nothing but thinking without its text has no strip', async () => {
    kept.strips = [strip('a', [{ type: 'thinking', text: '', messageId: 'm', parentToolUseId: null, at: NOW }])]
    await act(async () => void render(<AssistantPanel view={view(ENDED)} />))
    expect(screen.queryByTestId('assistant-steps')).toBeNull()
    expect(screen.queryByText('The steps of this answer are no longer kept.')).toBeNull()
  })

  it('steps that are gone say so; an answer without steps has no strip', async () => {
    await act(async () => void render(<AssistantPanel view={view([...ENDED, message('b', 'assistant')])} />))
    expect(screen.getByText('The steps of this answer are no longer kept.')).toBeTruthy()
    expect(screen.queryByTestId('assistant-steps')).toBeNull()
  })

  it('a long chat asks for ten answers at a time, the latest first', async () => {
    const many = Array.from({ length: 23 }, (_, index) => message(`a${index}`, 'assistant', { steps: true }))
    await act(async () => void render(<AssistantPanel view={view(many)} />))
    await waitFor(() => expect(calls('assistant.steps').map((input) => (input as { messageIds: string[] }).messageIds.length)).toEqual([10, 10, 3]))
    expect((calls('assistant.steps')[0] as { messageIds: string[] }).messageIds[0]).toBe('a22')
  })
})

describe('Stop, and a message written meanwhile', () => {
  it('Stop is there while an answer is under way, and names that answer; Send works beside it', async () => {
    const { rerender } = render(<AssistantPanel view={view(PENDING)} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stop' })))
    expect(calls('assistant.stop')).toEqual([{ messageId: 'a' }])
    // The button goes with the answer: the next words can be typed at once.
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Assistant'))
    fireEvent.change(screen.getByLabelText('Message to Assistant'), { target: { value: 'And then?' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(calls('assistant.send')).toEqual([{ text: 'And then?' }])
    rerender(<AssistantPanel view={view(ENDED)} />)
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  })

  it('a message that waits says so in place of its time, and × takes it back', async () => {
    render(<AssistantPanel view={view([...PENDING, message('q2', 'you', { waiting: true })])} />)
    const [first, second] = screen.getAllByTestId('assistant-your-message')
    expect([within(first!).queryByTestId('assistant-queued'), within(second!).getByTestId('assistant-queued').textContent]).toEqual([null, 'queued, goes after this answer'])
    await act(async () => fireEvent.click(within(second!).getByRole('button', { name: 'Remove queued message' })))
    expect(calls('assistant.unsend')).toEqual([{ messageId: 'q2' }])
    expect(document.activeElement).toBe(screen.getByLabelText('Message to Assistant'))
  })

  it.each([
    ['Stop', () => screen.getByRole('button', { name: 'Stop' })],
    ['×', () => screen.getByRole('button', { name: 'Remove queued message' })],
  ])('%s goes to the tab while a draft stands in the field: one more Enter would send it', async (_name, button) => {
    render(<AssistantPanel view={view([...PENDING, message('q2', 'you', { waiting: true })])} />)
    fireEvent.change(screen.getByLabelText('Message to Assistant'), { target: { value: 'Not finis' } })
    await act(async () => fireEvent.click(button()))
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Chat/u }))
    expect(calls('assistant.send')).toEqual([])
  })

  it('the steps are not read out one by one by a screen reader: the chat around them is a log', async () => {
    await act(async () => void render(<AssistantPanel view={view(PENDING, { work: strip('a', [use('t-1', 'Bash', { command: 'ls' }, 0)]) })} />))
    expect(screen.getByTestId('assistant-steps').getAttribute('aria-live')).toBe('off')
  })

  it('on the other Machine of a pair with Read only both are seen, and neither does anything', async () => {
    render(<AssistantPanel view={view([...PENDING, message('q2', 'you', { waiting: true })], { home: { here: false, machine: { id: 'mac', name: 'Mac' }, online: true, access: 'read' }, work: strip('a', [use('t-1', 'Bash', { command: 'ls' }, 0)]) })} />)
    expect(screen.getAllByTestId('work-step')).toHaveLength(1)
    for (const name of ['Stop', 'Remove queued message']) {
      const button = screen.getByRole('button', { name })
      expect(button.getAttribute('aria-disabled'), name).toBe('true')
      await act(async () => fireEvent.click(button))
    }
    expect([calls('assistant.stop'), calls('assistant.unsend')]).toEqual([[], []])
  })
})
