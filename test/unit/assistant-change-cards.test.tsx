// The card of the changes the chat proposes (worfy-polish ticket 557; src/renderer/assistant/ChangeCards.tsx), main a stand-in
// of `invoke`: what will happen before → after, several changes on one card with one Accept, the ready card of a new
// Schedule with the person's own edits, the words of the person to the chat, what became of it, Undo, and where the card
// stands in the conversation. Every name is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardChangeView, ChangeCardView } from '../../src/shared/assistant/change-cards'
import type { ConversationMessage } from '../../src/shared/assistant/window'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), heard: new Map<string, (payload: unknown) => void>() }))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  hasPreloadBridge: () => true,
  invoke: ipc.invoke,
  subscribe: (channel: string, listener: (payload: unknown) => void) => {
    ipc.heard.set(channel, listener)
    return () => undefined
  },
}))

const { ChangesCard } = await import('../../src/renderer/assistant/ChangeCards')
const { cardsByMessage, useChangeCards } = await import('../../src/renderer/assistant/useChangeCards')
const { useNavigation } = await import('../../src/renderer/session/navigation')

const change = (over: Partial<CardChangeView> = {}): CardChangeView => ({ id: 'one', title: 'Project settings of shop', about: null, rows: [], list: [], note: null, link: null, schedule: null, machine: null, state: 'waiting', error: null, result: null, undo: 'none', ...over })
const card = (over: Partial<ChangeCardView> = {}): ChangeCardView => ({ id: 'card-1', at: 10, state: 'waiting', notice: null, seen: 'as-shown', changes: [change()], ...over })

const FIELDS: ScheduleFields = {
  name: 'daily-audit',
  projectId: 'shop-0000000a',
  vendor: 'claude',
  model: 'claude-opus-5-6',
  modelAlias: null,
  prompt: 'Audit the modules by the profile.',
  rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'Europe/Berlin' },
  limits: 'global',
}

const answers = new Map<string, unknown>()
const sent = (channel: string): unknown[] => ipc.invoke.mock.calls.filter(([name]) => name === channel).map(([, input]) => input as unknown)

beforeEach(() => {
  // What a window keeps for its whole life.
  useChangeCards.setState({ cards: [], filled: {} })
  answers.clear()
  answers.set('assistantChanges.accept', { ran: true })
  answers.set('schedules.nextRuns', { ok: true, dates: [Date.parse('2026-11-30T06:30:00Z')] })
  answers.set('schedules.place', { ok: true, repositories: [] })
  answers.set('schedules.list', { schedules: [], timeZone: 'Europe/Berlin' })
  answers.set('projects.list', { projects: [{ id: 'shop-0000000a', name: 'shop', path: '/projects/shop', branch: 'main' }], activeId: 'shop-0000000a', revision: 1 })
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: answers.get(channel) ?? {} }))
})
afterEach(cleanup)

describe('a card that waits', () => {
  it('shows each field before → after, and Accept sends back what was shown', async () => {
    render(<ChangesCard card={card({ changes: [change({ rows: [{ label: 'Masking level', before: 'Secrets', after: 'All personal' }], note: 'You can undo it here.' })] })} />)
    const row = screen.getByTestId('assistant-card-row')
    expect(within(row).getByText('Masking level')).toBeTruthy()
    expect(within(row).getByText('Secrets').className).toContain('w-asst-change__before')
    expect(within(row).getByText('All personal').className).toContain('w-asst-change__after')
    expect(screen.getByText('You can undo it here.')).toBeTruthy()
    expect(sent('assistantChanges.accept')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(sent('assistantChanges.accept')).toEqual([{ cardId: 'card-1', seen: 'as-shown' }]))
  })

  it('folds a long text and opens it whole', () => {
    const text = `First line of the prompt\n${'And more of it. '.repeat(20)}The end.`
    render(<ChangesCard card={card({ changes: [change({ rows: [{ label: 'First message', before: null, after: text }] })] })} />)
    expect(screen.queryByText(/The end\./u)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getByText(/The end\./u).textContent).toBe(text)
  })

  it('puts several changes under one Accept, each by its name, with what goes', () => {
    render(<ChangesCard card={card({ changes: [change({ title: 'Archive 2 Sessions in shop', list: ['Fix the login', 'Fix the login'] }), change({ id: 'two', title: 'Pause the Project shop', machine: 'mini' })] })} />)
    expect(screen.getByRole('article', { name: '2 changes' })).toBeTruthy()
    expect(screen.getAllByRole('heading').map((each) => each.textContent)).toEqual(['Archive 2 Sessions in shop', 'Pause the Project shop on mini'])
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(1)
  })

  it('says that the state changed, and why a click did not go', async () => {
    ipc.invoke.mockResolvedValue({ ok: false, error: 'assistantChanges.accept failed: This card does not wait any more' })
    render(<ChangesCard card={card({ notice: 'This changed since the card was made.' })} />)
    expect(screen.getByText('This changed since the card was made.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect((await screen.findByRole('alert')).textContent).toBe('This card does not wait any more')
  })

  // The least width of the sidebar cuts the placeholder (worfy-polish ticket 612).
  it('says in a tooltip the whole of what its field asks', () => {
    render(<ChangesCard card={card()} />)
    const field = screen.getByLabelText<HTMLInputElement>('What should be different?')
    expect([field.placeholder, field.title]).toEqual(['What should be different?', 'What should be different?'])
  })

  it('Dismiss drops it; the words of the person go along when they write some', async () => {
    render(<ChangesCard card={card()} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('What should be different?'), { target: { value: ' Only until Monday ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sent('assistantChanges.dismiss')).toEqual([{ cardId: 'card-1', correction: 'Only until Monday' }]))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(sent('assistantChanges.dismiss')).toHaveLength(2))
    expect(sent('assistantChanges.dismiss')[1]).toEqual({ cardId: 'card-1' })
  })
})

describe('the card of a new Schedule', () => {
  it('is the card of the Schedules: Accept goes to the card of the chat with the fields as the person left them', async () => {
    render(<ChangesCard card={card({ changes: [change({ title: 'New schedule «daily-audit»', schedule: FIELDS })] })} />)
    expect(screen.getByTestId('assistant-schedule')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
    // The words of what should be different are inside the card, above its buttons, as on every other card (worfy-polish ticket 558).
    const field = within(screen.getByTestId('assistant-schedule')).getByLabelText('What should be different?')
    expect(field.compareDocumentPosition(screen.getByRole('button', { name: 'Accept' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const name = await screen.findByDisplayValue('daily-audit')
    fireEvent.change(name, { target: { value: 'monday-audit' } })
    const button = screen.getByRole('button', { name: 'Accept' })
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await waitFor(() => expect(sent('assistantChanges.accept')).toEqual([{ cardId: 'card-1', seen: 'as-shown', schedule: { ...FIELDS, name: 'monday-audit' } }]))
    expect(sent('schedules.create')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(sent('assistantChanges.dismiss')).toEqual([{ cardId: 'card-1' }]))
    expect(sent('assistant.dismissProposal')).toEqual([])
  })
})

describe('a card that ran', () => {
  it('says what was done, leads to the place and offers Undo', async () => {
    useNavigation.setState({ view: 'canvas' })
    render(<ChangesCard card={card({ state: 'done', changes: [change({ state: 'done', undo: 'offered', link: { kind: 'schedules' }, note: 'You can undo it here.' })] })} />)
    expect(screen.getByRole('status').textContent).toContain('Done')
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Schedules' }))
    expect(useNavigation.getState().view).toBe('schedules')
    ipc.invoke.mockResolvedValueOnce({ ok: false, error: 'assistantChanges.undo failed: It was changed again since: undo would overwrite that' })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect((await screen.findByRole('alert')).textContent).toContain('changed again since')
    expect(sent('assistantChanges.undo')).toEqual([{ cardId: 'card-1', changeId: 'one' }])
  })

  it('says what its handler added to it; dismissed after a part ran, it still says what was done and offers Undo', () => {
    const changes = [change({ state: 'done', title: 'Archive «Fix the login» in shop', result: 'On the Canvas still, as it runs, is kept or is pinned: Kept one.' })]
    const { rerender } = render(<ChangesCard card={card({ state: 'done', changes })} />)
    expect(screen.getByTestId('assistant-card-result').textContent).toContain('Kept one')
    rerender(<ChangesCard card={card({ state: 'dismissed', changes: [change({ state: 'done', undo: 'offered' }), change({ id: 'two', title: 'Pause' })] })} />)
    expect(screen.getByText('partly done')).toBeTruthy()
    expect(screen.getAllByRole('status').map((each) => each.textContent)).toEqual(['DoneUndo'])
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  })

  it('that waits once more shows what its handler asks, and Accept, not Try again', () => {
    render(<ChangesCard card={card({ notice: 'Projects use this account: shop. Accept once more to remove it all the same.', changes: [change({ state: 'done' }), change({ id: 'two', title: 'Vendors: remove account' })] })} />)
    expect(screen.getByText(/Accept once more/u)).toBeTruthy()
    expect(screen.getAllByRole('status').map((each) => each.textContent)).toEqual(['Done', 'Not run'])
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()
  })

  it('shows the refusal of the handler, and Try again for what did not run', () => {
    render(<ChangesCard card={card({ changes: [change({ state: 'done' }), change({ id: 'two', title: 'Archive', state: 'failed', error: 'nothing to archive' }), change({ id: 'three', title: 'Pause' })] })} />)
    expect(screen.getAllByRole('status').map((each) => each.textContent)).toEqual(['Done', 'Not done', 'Not run'])
    expect(screen.getByRole('alert').textContent).toBe('nothing to archive')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('the cards in the conversation', () => {
  const message = (id: string, at: number, over: Partial<ConversationMessage> = {}): ConversationMessage => ({ id, at, who: 'assistant', text: 'x', state: 'done', reason: 'user', rating: null, ...over })

  it('stand under the answer they were made in, a later wake or a new question notwithstanding', () => {
    const conversation = [message('q1', 1, { who: 'you' }), message('a1', 20), message('w', 25, { reason: 'batch' }), message('q2', 30, { who: 'you' }), message('a2', 30, { state: 'pending' })]
    const placed = cardsByMessage(conversation, [card({ id: 'first', at: 10 }), card({ id: 'second', at: 31 })])
    expect(placed.get('a1')?.map(({ id }) => id)).toEqual(['first'])
    expect(placed.get('a2')?.map(({ id }) => id)).toEqual(['second'])
    expect(cardsByMessage([], [card()]).get(null)).toHaveLength(1)
  })

  it('are read once and follow main', async () => {
    // A new window: it has not asked for the cards yet.
    vi.resetModules()
    const { useCardsOfChat } = await import('../../src/renderer/assistant/useChangeCards')
    answers.set('assistantChanges.open', { cards: [card()] })
    const Count = () => <span data-testid="count">{useCardsOfChat().length}</span>
    render(<Count />)
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('1'))
    act(() => ipc.heard.get('assistantChanges.changed')?.({ cards: [card(), card({ id: 'card-2' })] }))
    expect(screen.getByTestId('count').textContent).toBe('2')
    expect(sent('assistantChanges.open')).toHaveLength(1)
  })
})
