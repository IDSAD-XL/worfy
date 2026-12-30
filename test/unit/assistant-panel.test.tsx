// The Assistant's section in the window (src/renderer/assistant/AssistantPanel.tsx, PrepareDialog.tsx; worfy-assistant
// ticket 14): an item with its reason, source and duty; like and dislike go to main as `assistant.rate`, and a dislike
// that wrote a rule leaves the card of the hidden item with that rule; Prepare shows the exact text and nothing starts
// until Start, which sends exactly the text shown; with the Assistant off the box to write is disabled; the Assistant's
// messages are Markdown with the Session view's renderer, raw HTML and quoted outside text inert (worfy-polish 162). IPC is
// replaced; the section's store and components are real. The built app is checked in test/e2e/assistant.spec.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAT_DOES_MORE, CHAT_LINE_TEXT, type AssistantView, type WindowItem } from '../../src/shared/assistant/window'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import { pressEnter } from './press-enter'

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: ipc.invoke,
  subscribe: () => () => undefined,
}))

const { AssistantPanel } = await import('../../src/renderer/assistant/AssistantPanel')
const { PrepareDialog } = await import('../../src/renderer/assistant/PrepareDialog')
const { ASSISTANT_SECTION, useAssistant } = await import('../../src/renderer/assistant/useAssistant')
const { useChangeCards } = await import('../../src/renderer/assistant/useChangeCards')
const { acceptAppSettings } = await import('../../src/renderer/settings/useAppSettings')
const { useSidebarScope } = await import('../../src/renderer/shell/sidebar-scope')
const { useSettingsWindow } = await import('../../src/renderer/settings/settings-window')
const { ASSISTANT_DRAFT, clearDraft } = await import('../../src/renderer/session/drafts')

const NOW = Date.UTC(2026, 10, 25, 9, 0)

const item = (over: Partial<WindowItem> = {}): WindowItem => ({
  id: 'item-1',
  title: 'Teammate A asks you to look at the rate-limit change',
  why: null,
  source: 'slack',
  sourceLabel: 'Slack',
  subject: { kind: 'message', id: 'C1/1', label: '#shop-api' },
  kind: 'message',
  projectId: 'shop',
  projectName: 'shop-api',
  duty: { id: 'source:slack', title: 'Slack messages for you' },
  urgent: false,
  state: 'new',
  startedAt: NOW - 3_600_000,
  lastAt: NOW - 3_600_000,
  outside: null,
  proposalId: null,
  prepare: null,
  open: null,
  rating: null,
  ...over,
})

const RED = item({
  id: 'item-2',
  title: 'CI of main is red after PR #412',
  source: 'ci',
  sourceLabel: 'CI of the main branch',
  subject: { kind: 'pr', id: 'shop/412', label: 'PR #412' },
  kind: 'main-red',
  duty: { id: 'main-ci-red', title: 'Main CI red' },
  prepare: { projectId: 'shop', projectName: 'shop-api', text: 'The CI of main went red after PR #412.\nFind the cause and fix it.', by: 'worfy' },
})

const view = (over: Partial<AssistantView> = {}): AssistantView => ({
  on: true,
  projects: 1,
  items: [item(), RED],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation: [],
  summary: { since: NOW - 16 * 3_600_000, came: 2, done: 0, stopped: 0, waiting: 2, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 1200, week: 5400, fiveHour: 0.02, sevenDay: 0.01, estimate: true },
  workHours: true,
  linked: [],
  offer: { owed: false, notice: false },
  ...over,
})

const card = (id: string): HTMLElement => screen.getAllByTestId('assistant-item').find((each) => each.getAttribute('data-item-id') === id)!

beforeEach(() => {
  clearDraft(ASSISTANT_DRAFT)
  ipc.invoke.mockReset()
  ipc.invoke.mockResolvedValue({ ok: true, value: {} })
  useAssistant.setState({ view: null, tab: 'waits', focus: null, closed: [], gone: [], prepare: null })
  useChangeCards.setState({ cards: [], filled: {} })
  useSidebarScope.setState({ section: ASSISTANT_SECTION })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// worfy-assistant-home ticket 02: an item of the other Machine of the pair, while that Machine cannot be asked.
it('an item as it was last known is marked for the dimmed look, and keeps its buttons; the others are not', () => {
  render(<AssistantPanel view={view({ items: [item({ unavailable: true }), RED] })} />)
  expect([card('item-1').hasAttribute('data-unavailable'), card('item-2').hasAttribute('data-unavailable')]).toEqual([true, false])
  expect(within(card('item-1')).getAllByRole('button').length).toBeGreaterThan(0)
})

describe('Chat is one conversation that goes on (worfy-polish ticket 371)', () => {
  const said = (id: string, who: 'you' | 'assistant', text: string, over: Partial<AssistantView['conversation'][number]> = {}) => ({ id, at: NOW, who, text, state: 'done' as const, reason: 'user' as const, rating: null, ...over })
  const line = (id: string, kind: 'new-chat' | 'not-continued') => said(id, 'assistant', CHAT_LINE_TEXT[kind], { line: kind })
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'New chat' })
  beforeEach(() => useAssistant.setState({ tab: 'chat' }))

  it('New chat asks main for a new conversation; it is off while there is nothing below the last line, and while the Assistant is off', async () => {
    const { rerender } = render(<AssistantPanel view={view({ conversation: [said('m1', 'you', 'Hi'), said('m2', 'assistant', 'Hello')] })} />)
    await act(async () => fireEvent.click(button()))
    expect(ipc.invoke).toHaveBeenCalledWith('assistant.newChat')
    rerender(<AssistantPanel view={view({ conversation: [said('m1', 'you', 'Hi'), line('l1', 'new-chat'), said('m3', 'assistant', 'Two things wait.', { reason: 'batch' })] })} />)
    expect(button().disabled).toBe(true)
    rerender(<AssistantPanel view={view({ conversation: [said('m1', 'you', 'Hi'), line('l1', 'new-chat'), said('m4', 'you', 'Again')] })} />)
    expect(button().disabled).toBe(false)
    rerender(<AssistantPanel view={view({ on: false, conversation: [said('m1', 'you', 'Hi')] })} />)
    expect(button().disabled).toBe(true)
  })

  it('has no New chat over an empty Chat, nor on another tab', () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull()
    act(() => useAssistant.setState({ tab: 'waits' }))
    rerender(<AssistantPanel view={view({ conversation: [said('m1', 'you', 'Hi')] })} />)
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull()
  })

  it('a line stands between the messages, is no message of the Assistant and has no rating', () => {
    render(<AssistantPanel view={view({ conversation: [said('m1', 'you', 'Hi'), said('m2', 'assistant', 'Hello'), line('l1', 'new-chat'), line('l2', 'not-continued'), said('m3', 'you', 'Again')] })} />)
    const lines = screen.getAllByTestId('assistant-chat-line')
    expect(lines.map((each) => [each.getAttribute('data-line'), each.textContent])).toEqual([
      ['new-chat', 'New chat'],
      ['not-continued', 'The conversation above could not be continued. Assistant does not remember it: a new one starts here.'],
    ])
    expect(lines[0]!.getAttribute('role')).toBe('separator')
    for (const each of lines) expect(within(each).queryAllByRole('button')).toEqual([])
    expect(screen.getAllByTestId('assistant-message')).toHaveLength(1)
  })

  it('an answer that waits for a compaction says so; another one only writes', () => {
    const conversation = [said('m1', 'you', 'Hi'), said('m2', 'assistant', '', { state: 'pending' })]
    const { rerender } = render(<AssistantPanel view={view({ conversation, compacting: true })} />)
    expect(screen.getByTestId('assistant-message').textContent).toBe('Summing up the conversation so far. Your message goes right after.')
    rerender(<AssistantPanel view={view({ conversation })} />)
    expect(screen.getByTestId('assistant-message').textContent).toBe('')
    screen.getByLabelText('Assistant is writing')
  })
})

describe('the Chat that may do everything (worfy-polish ticket 556)', () => {
  beforeEach(() => useAssistant.setState({ tab: 'chat' }))
  const message = (id: string, text: string) => ({ id, at: NOW, who: 'assistant' as const, text, state: 'done' as const, reason: 'user' as const, rating: null })
  const question: NonNullable<AssistantView['questions']>[number] = {
    type: 'permission_request',
    requestId: 'r-1',
    toolUseId: 'toolu_1',
    suggestions: [],
    toolName: 'Bash',
    subject: 'cd /work/shop/build && rm -rf *',
    title: 'Claude wants to run a command',
    description: 'Delete the build',
    input: { command: 'cd /work/shop/build && rm -rf *' },
    options: [
      { id: 'o-allow', kind: 'allow', label: 'Allow' },
      { id: 'o-deny', kind: 'deny', label: 'Deny' },
    ],
    blockedPath: null,
  }

  it('shows what Claude Code asks with the whole command, and sends the answer that was clicked', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { answered: true } })
    const { rerender } = render(<AssistantPanel view={view({ conversation: [message('m1', 'Hello')], questions: [question] })} />)
    const asked = screen.getByTestId('assistant-question')
    expect(within(asked).getByTestId('permission-input').textContent).toContain('cd /work/shop/build && rm -rf *')
    expect(within(asked).getAllByRole('button').map((each) => each.textContent)).toEqual(['Allow', 'Deny'])
    await act(async () => fireEvent.click(within(asked).getByRole('button', { name: 'Deny' })))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.answer')).toEqual([['assistant.answer', { requestId: 'r-1', optionId: 'o-deny' }]])
    rerender(<AssistantPanel view={view({ conversation: [message('m1', 'Hello')] })} />)
    expect(screen.queryByTestId('assistant-question')).toBeNull()
  })

  it('a question marks the tab of the chat, whichever tab is open', () => {
    useAssistant.setState({ tab: 'waits' })
    const { rerender } = render(<AssistantPanel view={view({ questions: [question] })} />)
    expect(within(screen.getByRole('tab', { name: /^Chat/u })).getByTestId('assistant-chat-asks').textContent).toBe('1')
    expect(screen.queryByTestId('assistant-question')).toBeNull()
    rerender(<AssistantPanel view={view()} />)
    expect(screen.queryByTestId('assistant-chat-asks')).toBeNull()
  })

  it('says so when the question was over before the click', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { answered: false } })
    render(<AssistantPanel view={view({ questions: [question] })} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Allow' })))
    expect(screen.getByRole('alert').textContent).toBe('This request is no longer open')
  })

  it('a note of worfy is no message of the Assistant and has no rating', () => {
    render(<AssistantPanel view={view({ conversation: [message('m1', 'Hello'), { ...message('n1', CHAT_DOES_MORE), note: true }] })} />)
    expect(screen.getByTestId('assistant-chat-note').textContent).toBe(CHAT_DOES_MORE)
    expect(within(screen.getByTestId('assistant-chat-note')).queryAllByRole('button')).toEqual([])
    expect(screen.getAllByTestId('assistant-message')).toHaveLength(1)
  })
})

describe('the way to the settings of the Assistant (worfy-polish ticket 514)', () => {
  afterEach(() => act(() => useSettingsWindow.setState({ open: false, section: null })))

  it.each(['waits', 'summary', 'journal', 'chat'] as const)('stands over the tab %s, and opens Settings on the section Assistant', (tab) => {
    useAssistant.setState({ tab })
    render(<AssistantPanel view={view()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Assistant settings' }))
    expect(useSettingsWindow.getState()).toMatchObject({ open: true, section: 'AssistantSection' })
  })

  it('is there while the Assistant is off: the switch is in the settings', () => {
    render(<AssistantPanel view={view({ on: false })} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Assistant settings' }).disabled).toBe(false)
  })
})

describe('the Assistant section', () => {
  it('shows each item with its reason, its source and its duty', () => {
    render(<AssistantPanel view={view()} />)
    const slack = card('item-1')
    expect(slack.textContent).toContain('Teammate A asks you to look at the rate-limit change')
    expect(slack.textContent).toContain('Slack')
    expect(slack.textContent).toContain('Slack messages for you')
    expect(card('item-2').textContent).toContain('Main CI red')
  })

  it('like sends the rating of the item to main', async () => {
    render(<AssistantPanel view={view()} />)
    fireEvent.click(within(card('item-1')).getByRole('button', { name: 'Like' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.rate', { target: { kind: 'item', id: 'item-1' }, rating: 'like' }))
  })

  it('a dislike that wrote a rule leaves the card of the hidden item, with the rule and Undo', async () => {
    const rule = { id: 'rule-1', text: 'Hide Slack messages of shop-api' }
    ipc.invoke.mockResolvedValue({ ok: true, value: { rule } })
    const { rerender } = render(<AssistantPanel view={view()} />)
    fireEvent.click(within(card('item-1')).getByRole('button', { name: 'Dislike' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.rate', { target: { kind: 'item', id: 'item-1' }, rating: 'dislike' }))
    // main answers with a view in which the item is hidden by the rule.
    await act(async () => rerender(<AssistantPanel view={view({ items: [RED], hidden: [{ item: item({ rating: 'dislike' }), rule }] })} />))
    const gone = screen.getByTestId('assistant-gone')
    expect(gone.textContent).toContain(rule.text)
    expect(within(gone).getByRole('button', { name: 'Undo' })).toBeTruthy()
    expect(screen.getAllByTestId('assistant-item').map((each) => each.getAttribute('data-item-id'))).toEqual(['item-2'])
  })

  it('Prepare shows the exact text; nothing starts until Start, which sends exactly that text', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { projectId: 'shop', nodeId: 'n1', sessionId: 's1' } })
    render(
      <>
        <AssistantPanel view={view()} />
        <PrepareDialog />
      </>,
    )
    fireEvent.click(within(card('item-2')).getByRole('button', { name: /Prepare/ }))
    const dialog = await screen.findByTestId('assistant-prepare')
    expect(within(dialog).getByTestId('assistant-prepare-text').textContent).toBe(RED.prepare!.text)
    expect(ipc.invoke).not.toHaveBeenCalledWith('assistant.start', expect.anything())
    fireEvent.click(within(dialog).getByRole('button', { name: /Start Session/ }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.start', { projectId: 'shop', text: RED.prepare!.text, itemId: 'item-2', proposalId: null }))
    await waitFor(() => expect(screen.queryByTestId('assistant-prepare')).toBeNull())
  })

  it('Prepare names the Project the Session starts in, not the Project of the item (review round 1)', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { projectId: 'mobile', nodeId: 'n1', sessionId: 's1' } })
    const elsewhere = item({ id: 'item-3', prepare: { projectId: 'mobile', projectName: 'mobile-app', text: 'Pin the SDK.', by: 'assistant' } })
    render(
      <>
        <AssistantPanel view={view({ items: [elsewhere] })} />
        <PrepareDialog />
      </>,
    )
    fireEvent.click(within(card('item-3')).getByRole('button', { name: /Prepare/ }))
    const dialog = await screen.findByTestId('assistant-prepare')
    expect(dialog.textContent).toContain('mobile-app')
    expect(dialog.textContent).not.toContain('shop-api')
  })

  it('Prepare of a proposal of no item names its Project, not its id', async () => {
    const proposal = { id: 'proposal-1', title: 'Check PR #87', why: 'You asked.', prepare: { projectId: 'mobile-0001', projectName: 'mobile-app', text: 'Review #87.', by: 'assistant' as const }, change: null, createdAt: NOW, rating: null }
    render(
      <>
        <AssistantPanel view={view({ items: [], proposals: [proposal] })} />
        <PrepareDialog />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Prepare/ }))
    const dialog = await screen.findByTestId('assistant-prepare')
    expect(dialog.textContent).toContain('mobile-app')
    expect(dialog.textContent).not.toContain('mobile-0001')
  })

  it('an edit in Prepare is the text the Session starts with', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: { projectId: 'shop', nodeId: 'n1', sessionId: 's1' } })
    render(
      <>
        <AssistantPanel view={view()} />
        <PrepareDialog />
      </>,
    )
    fireEvent.click(within(card('item-2')).getByRole('button', { name: /Prepare/ }))
    const dialog = await screen.findByTestId('assistant-prepare')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }))
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'The exact text of the Session' }), { target: { value: 'Fix only the failing test.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Start Session/ }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.start', expect.objectContaining({ text: 'Fix only the failing test.' })))
  })

  it('with the Assistant off the list shows and the box to write is disabled', () => {
    render(<AssistantPanel view={view({ on: false })} />)
    expect(screen.getAllByTestId('assistant-item')).toHaveLength(2)
    const box = screen.getByPlaceholderText('Assistant is off on this machine') as HTMLTextAreaElement
    expect(box.disabled).toBe(true)
  })

  it('the line of usage shows the tokens and marks the share of Limits as an estimate', () => {
    render(<AssistantPanel view={view()} />)
    const usage = screen.getByTestId('assistant-usage')
    expect(usage.textContent).toContain('Today 1.2K tokens')
    expect(usage.textContent?.toLowerCase()).toContain('estimate')
  })

  // worfy-polish ticket 534: it had no unit above a thousand.
  it('the line of usage writes millions of tokens as millions', () => {
    render(<AssistantPanel view={view({ usage: { today: 1_500_000, week: 5_400_000, fiveHour: 0.02, sevenDay: 0.01, estimate: true } })} />)
    expect(screen.getByTestId('assistant-usage').textContent).toContain('Today 1.5M tokens')
  })

  it("the week's share says where it comes from: the Limits ledger once it has an estimate, else the Assistant's own cost (worfy-limits-ledger 10, Q8 (a))", () => {
    const { unmount } = render(<AssistantPanel view={view({ usage: { today: 1200, week: 5400, fiveHour: 0.02, sevenDay: 0.4, sevenDayMethod: 'ledger', estimate: true } })} />)
    expect(screen.getByTestId('assistant-usage-week').dataset.method).toBe('ledger')
    expect(screen.getByTestId('assistant-usage-week').title).toContain('From the Limits ledger')
    unmount()
    render(<AssistantPanel view={view()} />)
    expect(screen.getByTestId('assistant-usage-week').title).toContain('From the Assistant’s own cost')
  })
})

// worfy-assistant ticket 18 (spec, two machines; boundary 5): what waits on the Linked machine is in the list too, under
// its Machine's name, read-only: its own Assistant keeps it, so nothing here acts on it.
describe('the Linked machine in the section', () => {
  const PC_ITEM = {
    id: 'pc-1',
    title: 'Asks: Deploy the docs now?',
    source: 'session',
    sourceLabel: 'Session',
    subject: { kind: 'session', label: 'docs 02' },
    kind: 'question',
    projectId: 'docs-9',
    projectName: 'docs-site',
    duty: 'Waits for you',
    urgent: true,
    startedAt: NOW - 600_000,
    lastAt: NOW - 600_000,
    outside: null,
  }

  it('lists what waits on the Linked machine under its name, read-only, with no button that acts', () => {
    render(<AssistantPanel view={view({ linked: [{ id: 'pc', name: 'PC', online: true, projects: [{ id: 'docs-9', name: 'docs-site' }], items: [PC_ITEM], problem: null }] })} />)
    const group = screen.getByTestId('assistant-linked')
    expect(group.textContent).toContain('On PC')
    expect(group.textContent).toContain('read-only')
    const [linked] = within(group).getAllByTestId('assistant-linked-item')
    expect(linked!.textContent).toContain('Asks: Deploy the docs now?')
    expect(linked!.textContent).toContain('docs-site')
    expect(linked!.textContent).toContain('Waits for you')
    expect(within(linked!).queryAllByRole('button')).toEqual([])
    // This Machine's own items keep their buttons.
    expect(within(card('item-1')).getByRole('button', { name: 'Like' })).toBeTruthy()
  })

  it('says why a Linked machine shows nothing: offline, or access off', () => {
    render(<AssistantPanel view={view({ linked: [{ id: 'pc', name: 'PC', online: false, projects: [], items: [], problem: 'PC is offline' }] })} />)
    expect(screen.getByTestId('assistant-linked').textContent).toContain('PC is offline')
    expect(screen.queryAllByTestId('assistant-linked-item')).toEqual([])
  })

  it('shows no Linked machine part without one', () => {
    render(<AssistantPanel view={view()} />)
    expect(screen.queryByTestId('assistant-linked')).toBeNull()
  })
})

describe('a card «before → after» with Apply (worfy-assistant ticket 15)', () => {
  const change = (applied: number | null) => ({
    id: 'proposal-9',
    title: 'Check Slack less often',
    why: 'You asked for every 20 minutes.',
    prepare: null,
    change: { rows: [{ label: 'Slack interval', before: 'Every 10 min', after: 'Every 20 min' }], applied },
    createdAt: NOW,
    rating: null,
  })

  it('shows each setting before and after; Apply sends the proposal to main, Not now dismisses it', async () => {
    render(<AssistantPanel view={view({ items: [], proposals: [change(null)] })} />)
    const card1 = screen.getByTestId('assistant-change')
    expect(within(card1).getByText('Slack interval')).toBeTruthy()
    expect(within(card1).getByText('Every 10 min')).toBeTruthy()
    expect(within(card1).getByText('Every 20 min')).toBeTruthy()
    expect(card1.textContent).toContain('Nothing changes until you press Apply')
    fireEvent.click(within(card1).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.apply', { proposalId: 'proposal-9' }))
    fireEvent.click(within(card1).getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.dismissProposal', { proposalId: 'proposal-9' }))
  })

  it('once applied: no Apply, the time it was applied, and Dismiss to clear the card', () => {
    render(<AssistantPanel view={view({ items: [], proposals: [change(Date.now())] })} />)
    const card1 = screen.getByTestId('assistant-change')
    expect(within(card1).queryByRole('button', { name: 'Apply' })).toBeNull()
    expect(card1.textContent).toMatch(/Applied at \d\d:\d\d/)
    expect(within(card1).getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  it('two rows of one label both show, with no duplicate React key', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const twice = { ...change(null), change: { rows: [{ label: 'Duty «Release day»', before: 'On', after: 'Off' }, { label: 'Duty «Release day»', before: 'Off', after: 'On' }], applied: null } }
    render(<AssistantPanel view={view({ items: [], proposals: [twice] })} />)
    expect(within(screen.getByTestId('assistant-change')).getAllByText('Duty «Release day»')).toHaveLength(2)
    expect(errors.mock.calls.filter((args) => String(args[0]).includes('same key'))).toEqual([])
    errors.mockRestore()
  })
})

describe('the introduction in the section (worfy-assistant ticket 16)', () => {
  const setup = {
    id: 'proposal-setup',
    title: 'Set up Assistant',
    why: 'The first setup: your work hours and the checks of the sources connected in claude.ai.',
    prepare: null,
    change: { rows: [{ label: 'Work hours', before: 'Mon–Fri, 09:00–18:00', after: 'Mon–Fri, 09:00–18:00, Europe/Berlin' }], applied: null },
    createdAt: NOW,
    rating: null,
  }
  const said = (id: string, text: string, proposalId?: string) => ({ id, at: NOW, who: 'assistant' as const, text, state: 'done' as const, reason: 'intro' as const, rating: null, ...(proposalId === undefined ? {} : { proposalId }) })

  it('while the offer stands, the section offers the Assistant once: what it does, what it never does, what it uses; the list still shows', async () => {
    render(<AssistantPanel view={view({ on: false, offer: { owed: true, notice: false } })} />)
    const offer = screen.getByRole('region', { name: 'Meet Assistant' })
    expect(offer.textContent).toContain('It does')
    expect(offer.textContent).toContain('On its own it never')
    expect(offer.textContent).toMatch(/uses your Claude Limits/u)
    expect(offer.textContent).not.toMatch(/[$€]|USD|price/iu)
    expect(offer.textContent).toContain('worfy asks once')
    expect(screen.getAllByTestId('assistant-item')).toHaveLength(2)
    fireEvent.click(within(offer).getByRole('button', { name: 'Turn on and meet' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.offer', { answer: 'accepted' }))
    await waitFor(() => expect(useAssistant.getState().tab).toBe('chat'))
  })

  it('Not now refuses the offer', async () => {
    render(<AssistantPanel view={view({ on: false, offer: { owed: true, notice: false } })} />)
    fireEvent.click(within(screen.getByRole('region', { name: 'Meet Assistant' })).getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.offer', { answer: 'declined' }))
  })

  it('no offer once it no longer stands', () => {
    render(<AssistantPanel view={view({ on: false })} />)
    expect(screen.queryByRole('region', { name: 'Meet Assistant' })).toBeNull()
  })

  it('in the conversation, the card of the first setup follows the message that hands it over, with Apply', async () => {
    useAssistant.setState({ tab: 'chat' })
    const conversation = [said('m1', 'Hi, I’m Assistant.'), said('m2', 'A setup to start with:', setup.id), said('m3', 'Later words.')]
    render(<AssistantPanel view={view({ conversation, proposals: [setup] })} />)
    const chat = screen.getByTestId('assistant-chat')
    const card1 = within(chat).getByTestId('assistant-change')
    const messages = within(chat).getAllByTestId('assistant-message')
    expect(messages[1]?.compareDocumentPosition(card1) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(card1.compareDocumentPosition(messages[2]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(within(card1).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.apply', { proposalId: setup.id }))
  })

  it('a card dismissed since leaves the conversation; the message stays', () => {
    useAssistant.setState({ tab: 'chat' })
    render(<AssistantPanel view={view({ conversation: [said('m2', 'A setup to start with:', setup.id)], proposals: [] })} />)
    expect(screen.queryByTestId('assistant-change')).toBeNull()
    expect(screen.getByTestId('assistant-message').textContent).toContain('A setup to start with:')
  })
})

describe('the Assistant’s messages as Markdown (worfy-polish ticket 162)', () => {
  const message = (id: string, text: string, who: 'you' | 'assistant' = 'assistant', reason: 'morning' | 'user' = 'morning') => ({ id, at: NOW, who, text, state: 'done' as const, reason, rating: null })
  const chat = (...conversation: ReturnType<typeof message>[]) => {
    useAssistant.setState({ tab: 'chat' })
    render(<AssistantPanel view={view({ conversation })} />)
    return screen.getByTestId('assistant-chat')
  }

  afterEach(() => {
    delete (globalThis as { pwned?: unknown }).pwned
  })

  it('renders bold, inline code, a list and a link of a message with the Session view’s renderer', async () => {
    const text = ['**Main thing:** two Runs wait.', '', '- run `open` on SHOP-12', '- read the `loop-log`', '', 'See [the page](https://example.com/page).'].join('\n')
    const said = within(chat(message('m1', text))).getByTestId('assistant-message')
    expect(said.querySelector('.w-md')).not.toBeNull()
    expect(said.querySelector('strong')?.textContent).toBe('Main thing:')
    expect([...said.querySelectorAll('code')].map((code) => code.textContent)).toEqual(['open', 'loop-log'])
    expect(said.querySelectorAll('ul > li')).toHaveLength(2)
    expect(said.textContent).not.toContain('**')
    const link = within(said).getByRole('link', { name: 'the page' })
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    // The window never navigates: the link leaves through main, to the browser.
    expect(click.defaultPrevented).toBe(true)
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('shell.openExternal', { url: 'https://example.com/page' }))
  })

  it('renders a code block, a heading and a table of a message', () => {
    const text = ['## Today', '', '```', 'pnpm test --run a-very-long-line-of-code-that-is-wider-than-the-panel', '```', '', '| Project | Waits |', '| --- | --- |', '| shop-api | 2 |'].join('\n')
    const said = within(chat(message('m1', text))).getByTestId('assistant-message')
    expect(said.querySelector('h2')?.textContent).toBe('Today')
    expect(said.querySelector('pre > code')?.textContent).toContain('a-very-long-line-of-code')
    expect(said.querySelector('table td')?.textContent).toBe('shop-api')
  })

  it('keeps raw <img onerror> and <script> of a message inert: shown as text, never run', () => {
    const text = ['Before <img src="x" onerror="globalThis.pwned = 1"> after.', '', '<script>globalThis.pwned = 2</script>'].join('\n')
    const said = within(chat(message('m1', text))).getByTestId('assistant-message')
    expect(said.querySelector('img')).toBeNull()
    expect(said.querySelector('script')).toBeNull()
    expect(said.querySelector('[onerror]')).toBeNull()
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined()
    expect(said.textContent).toContain('<img src="x" onerror="globalThis.pwned = 1">')
  })

  it('keeps outside text the Assistant quotes from a source from acting on its own: raw markup is text, no image is fetched, javascript: and file: links do nothing', () => {
    // What a Slack message may carry into the Assistant's answer when it quotes it (outside-text JSON, worfy-assistant 09).
    const quoted = [
      'Teammate A wrote in #shop-api:',
      '',
      '> <a href="https://evil.example/steal">Approve</a> <img src=x onerror="globalThis.pwned = 3">',
      '> ![tracker](https://tracker.example/pixel.png) [Open settings](javascript:globalThis.pwned=4) [file](file:///etc/passwd)',
    ].join('\n')
    const said = within(chat(message('m1', quoted))).getByTestId('assistant-message')
    expect(said.querySelector('blockquote')).not.toBeNull()
    expect(said.querySelector('img')).toBeNull()
    expect(said.querySelector('[onerror]')).toBeNull()
    expect(said.querySelector('a[href^="https://evil"]')).toBeNull()
    expect(said.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(said.querySelector('a[href^="file:"]')).toBeNull()
    expect(within(said).queryByRole('link')).toBeNull()
    // The raw tag reads as text; the tracking image is its alt text, never loaded.
    expect(said.textContent).toContain('<a href="https://evil.example/steal">')
    expect(said.textContent).toContain('tracker')
    fireEvent.click(within(said).getByText('Open settings'))
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined()
    expect(ipc.invoke).not.toHaveBeenCalledWith('shell.openExternal', expect.anything())
  })

  it('shows the real host next to a quoted link whose text names another address (review round 1)', async () => {
    const quoted = ['> Please look: [https://jira.example/SHOP-12](https://evil.example/steal)', '>', '> or [Approve][2]', '', '[2]: https://evil.example/ref'].join('\n')
    const said = within(chat(message('m1', quoted))).getByTestId('assistant-message')
    const disguised = within(said).getByRole('link', { name: 'https://jira.example/SHOP-12' })
    expect(disguised.nextElementSibling?.className).toBe('w-md__link-host')
    expect(disguised.nextElementSibling?.textContent).toBe('(evil.example)')
    const approve = within(said).getByRole('link', { name: 'Approve' })
    expect(approve.nextElementSibling?.textContent).toBe('(evil.example)')
    // An http(s) link of a quote still opens, in the browser: the host beside it says where.
    fireEvent.click(approve)
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('shell.openExternal', { url: 'https://evil.example/ref' }))
  })

  it('shows no extra host for a link whose text is its own address', () => {
    const text = ['[https://example.com/page](https://example.com/page) and https://example.com/bare and [example.com/x](https://example.com/x)'].join('\n')
    const said = within(chat(message('m1', text))).getByTestId('assistant-message')
    expect(within(said).getAllByRole('link')).toHaveLength(3)
    expect(said.querySelector('.w-md__link-host')).toBeNull()
  })

  it('shows a file link of a message, which names no Project, as inert text, not a link', () => {
    const said = within(chat(message('m1', 'Read [rel](foo.md), [disk](/etc/passwd) and [win](C:\\work\\f.md).'))).getByTestId('assistant-message')
    expect(within(said).queryByRole('link')).toBeNull()
    expect([...said.querySelectorAll('.w-md__inert-link')].map((each) => each.textContent)).toEqual(['rel', 'disk', 'win'])
    fireEvent.click(within(said).getByText('rel'))
    expect(ipc.invoke).not.toHaveBeenCalledWith('shell.openInEditor', expect.anything())
  })

  it('keeps the user’s own message plain text, as the Session view does', () => {
    const mine = within(chat(message('m1', '**not bold** and `not code`', 'you', 'user'))).getByText('**not bold** and `not code`')
    expect(mine.querySelector('strong')).toBeNull()
    expect(mine.querySelector('code')).toBeNull()
  })

  it('styles the message text for the narrow panel: no pre-wrap gaps, code and tables scroll inside the bubble', () => {
    const sheet = readFileSync(join(import.meta.dirname, '../../src/renderer/assistant/assistant.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
    const rules = (selector: string): string => {
      const bodies = [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/gu)].filter((match) => match[1]!.split(',').some((each) => each.trim() === selector)).map((match) => match[2]!)
      expect(bodies.length, selector).toBeGreaterThan(0)
      return bodies.join(';')
    }
    expect(rules('.w-asst-md')).toMatch(/white-space\s*:\s*normal/u)
    expect(rules('.w-asst-md .w-md pre')).toMatch(/overflow-x\s*:\s*auto/u)
    expect(rules('.w-asst-md .w-md pre')).toMatch(/max-width\s*:\s*100%/u)
    expect(rules('.w-asst-md .w-md table')).toMatch(/overflow-x\s*:\s*auto/u)
    expect(rules('.w-asst-md .w-md table')).toMatch(/display\s*:\s*block/u)
    expect(rules('.w-asst-bubble')).toMatch(/min-width\s*:\s*0/u)
    // In the column of the bubble and its time (worfy-polish 171), 100% without border-box adds the padding and border on
    // top, and a wide code block pushes the bubble past the panel. jsdom lays nothing out, so the rule itself is pinned.
    expect(rules('.w-asst-bubble')).toMatch(/box-sizing\s*:\s*border-box/u)
    expect(rules('.w-asst-said')).toMatch(/min-width\s*:\s*0/u)
  })
})

describe('the Chat tab with a scroll that returns a value (worfy-polish ticket 165)', () => {
  const message = (id: string) => ({ id, at: NOW, who: 'assistant' as const, text: `Message ${id}`, state: 'done' as const, reason: 'user' as const, rating: null })

  it('a new message and a switch to another tab leave Chat without an error, when scrollIntoView returns a Promise', async () => {
    // Chromium of Electron 44 may answer scrollIntoView with a Promise; jsdom has no scrollIntoView at all. React 19
    // keeps whatever an effect returns and calls it on unmount: a returned Promise threw «destroy_ is not a function».
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => Promise.resolve() })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      useAssistant.setState({ tab: 'chat' })
      const { rerender } = render(<AssistantPanel view={view({ conversation: [message('m1')] })} />)
      await act(async () => rerender(<AssistantPanel view={view({ conversation: [message('m1'), message('m2')] })} />))
      // The new message re-runs the scroll: React first calls what the last run returned.
      expect(screen.queryByText(/failed to render/u)).toBeNull()
      expect(screen.getByTestId('assistant-chat')).toBeTruthy()
      fireEvent.click(screen.getByRole('tab', { name: 'Journal' }))
      await act(async () => undefined)
      expect(screen.queryByText(/failed to render/u)).toBeNull()
      expect(screen.queryByTestId('assistant-chat')).toBeNull()
      expect(screen.getByRole('tab', { name: 'Journal' }).getAttribute('aria-selected')).toBe('true')
      expect(errors.mock.calls.flat().map(String).join('\n')).not.toMatch(/is not a function/u)
    } finally {
      if (original === undefined) delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
      else Object.defineProperty(Element.prototype, 'scrollIntoView', original)
    }
  })
})

describe('the Chat tab out of sight (worfy-polish ticket 554: the sections of a collapsed sidebar stay mounted)', () => {
  type Said = AssistantView['conversation'][number]
  const said = (id: string, state: Said['state'] = 'done'): Said => ({ id, at: NOW, who: 'assistant', text: `Message ${id}`, state, reason: 'user', rating: null })
  const scroll = vi.fn()
  let revision = 0
  const sidebarOpen = (normal: boolean): void => {
    revision += 1
    act(() => acceptAppSettings({ ...defaultAppSettings(), sidebar: { collapsed: {}, visible: { normal, focus: true } }, revision }))
  }
  const section = (id: string): void => act(() => useSidebarScope.setState({ section: id }))
  const leave: Record<string, [() => void, () => void]> = {
    'a collapsed sidebar': [() => sidebarOpen(false), () => sidebarOpen(true)],
    'another section in the panel': [() => section('ProjectsSection'), () => section(ASSISTANT_SECTION)],
  }

  beforeEach(() => {
    scroll.mockClear()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scroll })
    useAssistant.setState({ tab: 'chat' })
  })
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    sidebarOpen(true)
  })

  it.each(Object.keys(leave))('%s: a message that came meanwhile is in sight once it is back; with nothing new the place stays', (name) => {
    const [away, back] = leave[name]!
    const { rerender } = render(<AssistantPanel view={view({ conversation: [said('m1'), said('m2', 'pending')] })} />)
    expect(scroll).toHaveBeenCalledTimes(1)
    away()
    back()
    expect(scroll).toHaveBeenCalledTimes(1)
    // The answer in place of its dots: no message more, and still news.
    away()
    rerender(<AssistantPanel view={view({ conversation: [said('m1'), said('m2')] })} />)
    expect(scroll).toHaveBeenCalledTimes(1)
    back()
    expect(scroll).toHaveBeenCalledTimes(2)
    away()
    rerender(<AssistantPanel view={view({ conversation: [said('m1'), said('m2'), said('m3')] })} />)
    expect(scroll).toHaveBeenCalledTimes(2)
    back()
    expect(scroll).toHaveBeenCalledTimes(3)
  })
})

describe('the box to write and the Journal filters (mutation-2026-12-13-r14 ticket 05)', () => {
  const box = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Message to Assistant' })
  const sends = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.send')
  const row = (id: string, by: 'assistant' | 'you', text: string) => ({
    id,
    at: NOW - 60_000,
    by,
    text,
    outcome: 'done' as const,
    cause: { itemId: 'item-1', text: 'Teammate A asks you to look at the rate-limit change', open: false },
    duty: null,
    rating: null,
  })

  it('a message main did not take stays in the box, and the panel stays on its tab', async () => {
    ipc.invoke.mockImplementation(async (channel: string) => (channel === 'assistant.send' ? { ok: false, error: 'busy' } : { ok: true, value: {} }))
    render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'hello' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(sends()).toEqual([['assistant.send', { text: 'hello' }]]))
    await act(async () => undefined)
    expect(box().value).toBe('hello')
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('false')
  })

  it('what is typed and not sent is there after the panel closed and opened again, several lines whole (worfy-polish ticket 367)', () => {
    const { unmount } = render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'one\ntwo' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Journal' }))
    expect(box().value).toBe('one\ntwo')
    unmount()
    render(<AssistantPanel view={view()} />)
    expect(box().value).toBe('one\ntwo')
  })

  it('and after a restart of worfy; a send takes it out of the storage at once', async () => {
    const { unmount } = render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'not sent yet' } })
    unmount()
    window.dispatchEvent(new Event('pagehide'))
    vi.resetModules()
    const again = await import('../../src/renderer/assistant/AssistantPanel')
    render(<again.AssistantPanel view={view()} />)
    expect(box().value).toBe('not sent yet')
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(box().value).toBe('')
    expect(Object.keys(localStorage)).toEqual([])
    await waitFor(() => expect(sends()).toEqual([['assistant.send', { text: 'not sent yet' }]]))
  })

  it('a message main did not take comes back before what is written by then, with an empty line between', async () => {
    let answer: (result: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => (channel === 'assistant.send' ? new Promise((done) => (answer = done)) : Promise.resolve({ ok: true, value: {} })))
    render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'the first' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    fireEvent.change(box(), { target: { value: 'the next' } })
    await act(async () => answer({ ok: false, error: 'busy' }))
    expect(box().value).toBe('the first\n\nthe next')
  })

  it('is as tall as its text, to the limit of a Session’s field, and one line again after a send', () => {
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLTextAreaElement) {
      return 8 + 18 * this.value.split('\n').length
    })
    render(<AssistantPanel view={view()} />)
    const heights = [1, 4, 40].map((lines) => {
      fireEvent.change(box(), { target: { value: Array.from({ length: lines }, () => 'line').join('\n') } })
      return box().style.height
    })
    expect(heights).toEqual(['26px', '80px', '200px'])
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(box().style.height).toBe('26px')
    vi.restoreAllMocks()
  })

  it('Shift+Enter starts a new line and sends nothing; Enter sends the message once', async () => {
    render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'a' } })
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
    await act(async () => undefined)
    expect(sends()).toEqual([])
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(sends()).toEqual([['assistant.send', { text: 'a' }]]))
  })

  it('«Done on its own» shows only what the Assistant did, «Your actions» only what the user did', () => {
    render(<AssistantPanel view={view({ journal: [row('j1', 'assistant', 'Muted CI'), row('j2', 'you', 'Dismissed X')] })} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Journal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done on its own' }))
    expect(screen.queryByText('Muted CI')).not.toBeNull()
    expect(screen.queryByText('Dismissed X')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Your actions' }))
    expect(screen.queryByText('Dismissed X')).not.toBeNull()
    expect(screen.queryByText('Muted CI')).toBeNull()
  })
})

describe('the time of each message in Chat (worfy-polish ticket 171)', () => {
  // Local times, so the expected clock does not depend on the time zone the tests run in.
  const TODAY = new Date(2026, 10, 25, 18, 0).getTime()
  const ASKED = new Date(2026, 10, 25, 16, 7, 9).getTime()
  const ANSWERED = new Date(2026, 10, 25, 16, 9, 41).getTime()
  const message = (id: string, at: number, who: 'you' | 'assistant', state: 'done' | 'pending' | 'failed' = 'done') => ({ id, at, who, text: `Message ${id}`, state, reason: 'user' as const, rating: null })
  const chat = (...conversation: ReturnType<typeof message>[]) => {
    useAssistant.setState({ tab: 'chat' })
    render(<AssistantPanel view={view({ conversation })} />)
  }
  const yours = (): HTMLElement => screen.getByTestId('assistant-your-message')
  const answer = (): HTMLElement => screen.getByTestId('assistant-message')

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(TODAY)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the time of the user’s message and of the answer in 24 h, with no date for today', () => {
    chat(message('m1', ASKED, 'you'), message('m2', ANSWERED, 'assistant'))
    expect(within(yours()).getByTestId('transcript-clock').textContent).toBe('16:07')
    expect(within(answer()).getByTestId('transcript-clock').textContent).toBe('16:09')
    expect(within(yours()).queryByTestId('transcript-date')).toBeNull()
    expect(within(answer()).queryByTestId('transcript-date')).toBeNull()
  })

  it('gives the full time with seconds in the tooltip', () => {
    chat(message('m1', ASKED, 'you'), message('m2', ANSWERED, 'assistant'))
    expect(within(yours()).getByTestId('transcript-time').getAttribute('title')).toBe('2026-11-25 16:07:09')
    expect(within(answer()).getByTestId('transcript-time').getAttribute('title')).toBe('2026-11-25 16:09:41')
  })

  it('puts the date before the time of a message of another day', () => {
    chat(message('m1', new Date(2026, 10, 23, 8, 5).getTime(), 'you'), message('m2', new Date(2025, 11, 31, 23, 5).getTime(), 'assistant'))
    expect(within(yours()).getByTestId('transcript-date').textContent).toBe('Nov 23')
    expect(within(yours()).getByTestId('transcript-clock').textContent).toBe('08:05')
    expect(within(answer()).getByTestId('transcript-date').textContent).toBe("Dec 31 '25")
    expect(within(answer()).getByTestId('transcript-clock').textContent).toBe('23:05')
  })

  it('shows no time while the answer is being written, and the time of an answer that failed', () => {
    chat(message('m1', ASKED, 'assistant', 'pending'))
    expect(within(answer()).queryByTestId('transcript-time')).toBeNull()
    cleanup()
    chat(message('m1', ANSWERED, 'assistant', 'failed'))
    expect(within(answer()).getByTestId('transcript-clock').textContent).toBe('16:09')
  })

  // worfy-polish ticket 610: the text was written by the clock of the Machine the Assistant works on.
  it.each<[string, string, string]>([
    ['on that day', '03:20', 'They reset at 18:20: send your message again after that.'],
    ['with the day there', '2026-11-26 03:20', 'They reset at 18:20: send your message again after that.'],
    ['in a text that lost the words', 'nowhere', 'They reset at 03:20: send your message again after that.'],
  ])('the time a text names is written by the clock of this window, %s', (_what, words, shown) => {
    const text = `They reset at ${words === 'nowhere' ? '03:20' : words}: send your message again after that.`
    chat({ ...message('m1', ANSWERED, 'assistant', 'failed'), text, time: { at: new Date(2026, 10, 25, 18, 20).getTime(), words } } as never)
    expect(answer().textContent).toContain(shown)
  })

  it('the time a text names has its day when that is not the day of the answer, whenever it is read', () => {
    const text = 'They reset at 03:20: send your message again after that.'
    chat({ ...message('m1', new Date(2026, 10, 23, 16, 9).getTime(), 'assistant', 'failed'), text, time: { at: TODAY, words: '03:20' } } as never)
    expect(answer().textContent).toContain('They reset at 2026-11-25 18:00: send')
  })
})

describe('the section by the keyboard and a screen reader (worfy-polish ticket 530)', () => {
  const said = (id: string, who: 'you' | 'assistant', text: string, state: 'done' | 'pending' = 'done') => ({ id, at: NOW, who, text, state, reason: 'user' as const, rating: null })
  const ASKED = [said('m1', 'you', 'What waits?'), said('m2', 'assistant', '', 'pending')]
  const focus = (element: HTMLElement): void => act(() => element.focus())
  const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })

  it('Chat is a log: an answer is put whole into a live region that stood before it, and a pending answer has no text of its own', () => {
    useAssistant.setState({ tab: 'chat' })
    const { rerender } = render(<AssistantPanel view={view({ conversation: ASKED })} />)
    const log = screen.getByRole('log', { name: 'Chat with Assistant' })
    expect(log.textContent).not.toContain('Three things')
    rerender(<AssistantPanel view={view({ conversation: [ASKED[0]!, said('m2', 'assistant', 'Three things wait for you.')] })} />)
    expect(screen.getByRole('log')).toBe(log)
    expect(within(log).getByText('Three things wait for you.')).toBeTruthy()
    // What is there as the tab opens is not read out: the region comes with it. Another tab has none.
    act(() => useAssistant.setState({ tab: 'waits' }))
    expect(screen.queryByRole('log')).toBeNull()
  })

  it('the tabs are one Tab stop, the arrows walk them, and the panel is named by its tab', async () => {
    render(<AssistantPanel view={view()} />)
    expect(screen.getAllByRole('tab').filter((each) => each.tabIndex >= 0)).toEqual([tab(/Waits/u)])
    focus(tab(/Waits/u))
    fireEvent.keyDown(tab(/Waits/u), { key: 'ArrowRight' })
    await waitFor(() => expect(document.activeElement).toBe(tab(/Summary/u)))
    expect(useAssistant.getState().tab).toBe('summary')
    expect(screen.getByRole('tabpanel', { name: 'Summary' }).classList.contains('w-asst-body')).toBe(true)
    fireEvent.click(tab(/Journal/u))
    expect(useAssistant.getState().tab).toBe('journal')
  })

  const field = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Message to Assistant' })
  const buttons = (name: string): HTMLElement[] => screen.queryAllByRole('button', { name })
  const draft = (value: string): void => void fireEvent.change(field(), { target: { value } })
  const calls = (channel: string): unknown[] => ipc.invoke.mock.calls.filter(([each]) => each === channel).map(([, input]) => input)
  const changes = (id: string, state: 'waiting' | 'running' | 'dismissed' = 'waiting') => ({ id, at: NOW, state, notice: null, seen: id, changes: [{ id: 'one', title: `Settings of ${id}`, about: null, rows: [], list: [], note: null, link: null, schedule: null, machine: null, state: 'waiting' as const, error: null, result: null, undo: 'none' as const }] })
  const asks = (requestId: string): NonNullable<AssistantView['questions']>[number] => ({ type: 'permission_request', requestId, toolUseId: requestId, suggestions: [], toolName: 'Bash', subject: 'ls', title: 'Claude wants to run a command', description: 'List', input: { command: 'ls' }, options: [{ id: 'o-allow', kind: 'allow', label: 'Allow' }], blockedPath: null })
  const setting = (id: string, applied: number | null = null) => ({ id, title: `Change ${id}`, why: 'You asked for it.', prepare: null, change: { rows: [{ label: 'Slack interval', before: 'Every 10 min', after: 'Every 20 min' }], applied }, createdAt: NOW, rating: null })
  const HELLO = said('m1', 'you', 'Hi')
  const LINE = { ...said('l1', 'assistant', CHAT_LINE_TEXT['new-chat']), line: 'new-chat' as const }

  it('Dismiss of an item gives the focus to the next item itself, not to its Dismiss, and after the last one to the message field', () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    focus(within(card('item-1')).getByRole('button', { name: 'Dismiss' }))
    rerender(<AssistantPanel view={view({ items: [RED] })} />)
    expect(document.activeElement).toBe(card('item-2'))
    focus(within(card('item-2')).getByRole('button', { name: 'Dismiss' }))
    rerender(<AssistantPanel view={view({ items: [] })} />)
    expect(document.activeElement).toBe(field())
  })

  it('Dislike gives the focus to the card it leaves, and Show again to the next hidden item, never to a button', () => {
    const rule = { id: 'rule-1', text: 'Hide Slack messages of shop-api' }
    const hidden = [item({ rating: 'dislike' }), item({ id: 'item-3', title: 'Third' })].map((each) => ({ item: each, rule }))
    const { rerender } = render(<AssistantPanel view={view({ items: [item()] })} />)
    focus(within(card('item-1')).getByRole('button', { name: 'Dislike' }))
    act(() => useAssistant.setState({ gone: [{ item: item(), rule }] }))
    rerender(<AssistantPanel view={view({ items: [], hidden })} />)
    expect(document.activeElement).toBe(screen.getByTestId('assistant-gone'))
    act(() => useAssistant.setState({ gone: [] }))

    fireEvent.click(within(screen.getByTestId('assistant-hidden')).getByRole('button', { name: 'Show' }))
    focus(buttons('Show again')[0]!)
    rerender(<AssistantPanel view={view({ items: [], hidden: hidden.slice(1) })} />)
    expect(buttons('Show again')).toHaveLength(1)
    expect(document.activeElement).toBe(buttons('Show again')[0]!.closest('.w-asst-hidden'))
  })

  it('New chat turns inactive with its press: the focus goes to the message field, or to the tab when a draft waits in it', () => {
    useAssistant.setState({ tab: 'chat' })
    const { rerender } = render(<AssistantPanel view={view({ conversation: [HELLO] })} />)
    focus(buttons('New chat')[0]!)
    rerender(<AssistantPanel view={view({ conversation: [HELLO, LINE] })} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New chat' }).disabled).toBe(true)
    expect(document.activeElement).toBe(field())
    rerender(<AssistantPanel view={view({ conversation: [HELLO] })} />)
    draft('Not finished')
    focus(buttons('New chat')[0]!)
    rerender(<AssistantPanel view={view({ conversation: [HELLO, LINE] })} />)
    expect(document.activeElement).toBe(tab(/Chat/u))
  })

  it('Dismiss of a card of changes and the answer to a question give the focus to the message field, not to the next card or question', () => {
    useAssistant.setState({ tab: 'chat' })
    act(() => useChangeCards.setState({ cards: [changes('shop'), changes('till')] }))
    const { rerender } = render(<AssistantPanel view={view({ questions: [asks('r-1'), asks('r-2')] })} />)
    focus(buttons('Dismiss')[0]!)
    act(() => useChangeCards.setState({ cards: [changes('shop', 'dismissed'), changes('till')] }))
    expect(buttons('Dismiss')).toHaveLength(1)
    expect(document.activeElement).toBe(field())
    focus(buttons('Allow')[0]!)
    rerender(<AssistantPanel view={view({ questions: [asks('r-2')] })} />)
    expect(buttons('Allow')).toHaveLength(1)
    expect(document.activeElement).toBe(field())
  })

  it('two cards of changes in Chat: Enter on Accept twice, or held, accepts the first alone', async () => {
    useAssistant.setState({ tab: 'chat' })
    act(() => useChangeCards.setState({ cards: [changes('shop'), changes('till')] }))
    render(<AssistantPanel view={view()} />)
    focus(buttons('Accept')[0]!)
    pressEnter()
    await waitFor(() => expect(calls('assistantChanges.accept')).toHaveLength(1))
    act(() => useChangeCards.setState({ cards: [changes('shop', 'running'), changes('till')] }))
    expect(buttons('Accept')).toHaveLength(1)
    expect(document.activeElement).toBe(field())
    pressEnter(3)
    await act(async () => undefined)
    expect(calls('assistantChanges.accept')).toEqual([{ cardId: 'shop', seen: 'shop' }])
  })

  it('with a draft in the message field they give it to the tab: one more Enter sends nothing', () => {
    useAssistant.setState({ tab: 'chat' })
    act(() => useChangeCards.setState({ cards: [changes('shop'), changes('till')] }))
    render(<AssistantPanel view={view()} />)
    draft('Not finished')
    focus(buttons('Dismiss')[0]!)
    act(() => useChangeCards.setState({ cards: [changes('shop', 'dismissed'), changes('till')] }))
    expect(document.activeElement).toBe(tab(/Chat/u))
    pressEnter()
    expect(calls('assistant.send')).toEqual([])
    expect(field().value).toBe('Not finished')
  })

  it('with the Assistant off the field takes no focus: the tab has it, and the next view does not move it to a button', () => {
    useAssistant.setState({ tab: 'chat' })
    act(() => useChangeCards.setState({ cards: [changes('shop'), changes('till')] }))
    const { rerender } = render(<AssistantPanel view={view({ on: false })} />)
    focus(buttons('Dismiss')[0]!)
    act(() => useChangeCards.setState({ cards: [changes('shop', 'dismissed'), changes('till')] }))
    expect(document.activeElement).toBe(tab(/Chat/u))
    rerender(<AssistantPanel view={view({ on: false, conversation: [HELLO] })} />)
    expect(document.activeElement).toBe(tab(/Chat/u))
  })

  it('two changes of the settings in Waits: Enter twice applies the first alone, and does not drop its card with the Undo', async () => {
    let proposals = [setting('p-1'), setting('p-2')]
    const { rerender } = render(<AssistantPanel view={view({ proposals })} />)
    ipc.invoke.mockImplementation((channel: string) => {
      if (channel === 'assistant.apply') proposals = [setting('p-1', NOW), setting('p-2')]
      return Promise.resolve({ ok: true, value: {} })
    })
    focus(buttons('Apply')[0]!)
    pressEnter()
    await waitFor(() => expect(calls('assistant.apply')).toHaveLength(1))
    rerender(<AssistantPanel view={view({ proposals })} />)
    expect(document.activeElement).toBe(field())
    pressEnter()
    await act(async () => undefined)
    expect(calls('assistant.apply')).toEqual([{ proposalId: 'p-1' }])
    expect(calls('assistant.dismissProposal')).toEqual([])

    // Not now takes the card away: the focus does not go on to the next one either, though items follow it.
    focus(buttons('Not now')[0]!)
    rerender(<AssistantPanel view={view({ proposals: [setting('p-1', NOW)] })} />)
    expect(document.activeElement).toBe(field())
  })

  it('a held Enter in the message field sends nothing', async () => {
    render(<AssistantPanel view={view()} />)
    draft('Not finished')
    expect(fireEvent.keyDown(field(), { key: 'Enter', repeat: true })).toBe(false)
    await act(async () => undefined)
    expect(calls('assistant.send')).toEqual([])
    expect(field().value).toBe('Not finished')
  })
})
