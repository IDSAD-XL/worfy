// The Assistant's section on both Machines of a pair (src/renderer/assistant/home.ts, AssistantPanel.tsx, parts.tsx,
// open.ts, ../shell/sidebar/AssistantSection.tsx; worfy-assistant-home ticket 03; ADR-0129): what the second Machine shows
// in each state of the link, whose an item is, where its Open leads, what a button does while its call is on its way, and
// that a message whose answer is lost stays in the box. IPC and the opening of a Project are replaced; the section's store
// and components are real. What main sends is checked in test/contract/assistant-home-view.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantView, HomeTrouble, HomeView, OpenTarget, WindowItem, WindowProposal } from '../../src/shared/assistant/window'
import { MAY_HAVE_BEEN_SENT } from '../../src/shared/ipc/linked'

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), machine: null as string | null, openProject: vi.fn() }))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: ipc.invoke,
  subscribe: () => () => undefined,
  windowMachine: () => ipc.machine,
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  openProject: ipc.openProject,
}))

const { AssistantPanel } = await import('../../src/renderer/assistant/AssistantPanel')
const { AssistantSpeech } = await import('../../src/renderer/assistant/AssistantSpeech')
const { PrepareDialog } = await import('../../src/renderer/assistant/PrepareDialog')
const { default: AssistantSection } = await import('../../src/renderer/shell/sidebar/AssistantSection')
const { HomeContext } = await import('../../src/renderer/assistant/home')
const { openTarget } = await import('../../src/renderer/assistant/open')
const { assistantBadge, stillClosed } = await import('../../src/renderer/assistant/speech')
const { useAssistant } = await import('../../src/renderer/assistant/useAssistant')
const { shortTime } = await import('../../src/renderer/assistant/format')
const { resetToasts, toasts } = await import('../../src/renderer/toast/toasts')
const { ASSISTANT_DRAFT, clearDraft } = await import('../../src/renderer/session/drafts')

const [MAC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333']
const NOW = Date.now()
const READ_ONLY = 'Mac gives this Machine read-only access'

const item = (id: string, over: Partial<WindowItem> = {}): WindowItem => ({
  id,
  title: `Title of ${id}`,
  why: null,
  source: 'session',
  sourceLabel: 'Session',
  subject: { kind: 'session', id, label: id },
  kind: 'question',
  projectId: 'docs',
  projectName: 'docs',
  duty: null,
  urgent: false,
  state: 'new',
  startedAt: NOW - 3_600_000,
  lastAt: NOW - 3_600_000,
  outside: null,
  proposalId: null,
  prepare: { projectId: 'docs', projectName: 'docs', text: 'Find why.', by: 'worfy' },
  open: { kind: 'session', projectId: 'docs', nodeId: 'n-1' } as OpenTarget,
  rating: null,
  ...over,
})
const OWN = item('own')
const THERE = item(`${MAC}/there`, { projectId: `${MAC}/shop`, projectName: 'shop', prepare: { projectId: `${MAC}/shop`, projectName: 'shop', text: 'Find why.', by: 'worfy' }, open: { kind: 'session', projectId: `${MAC}/shop`, nodeId: 'n-2' } as OpenTarget })

const home = (over: Partial<HomeView> = {}): HomeView => ({ here: false, machine: { id: MAC, name: 'Mac' }, online: true, access: 'all', ...over })
const view = (over: Partial<AssistantView> = {}): AssistantView => ({
  on: true,
  projects: 2,
  items: [OWN, THERE],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation: [],
  summary: { since: NOW - 3_600_000, came: 2, done: 0, stopped: 0, waiting: 2, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 1200, week: 5400, fiveHour: null, sevenDay: null, estimate: true },
  workHours: true,
  linked: [],
  offer: { owed: false, notice: false },
  home: home(),
  ...over,
})
const away = (trouble: HomeTrouble, over: Partial<HomeView> = {}): AssistantView => view({ on: false, items: [OWN], home: home({ trouble, ...over }) })
const card = (id: string): HTMLElement => screen.getAllByTestId('assistant-item').find((each) => each.getAttribute('data-item-id') === id)!
/** The tooltip of a button: its title, which the kit's tooltip may have taken over. */
const hintOf = (button: HTMLElement): string => button.title || (button.getAttribute('aria-description') ?? '')
const names = (within_: HTMLElement): string[] => within(within_).queryAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent!.trim())

/** The section with the window Prepare over it, as the shell draws them. */
const renderWithPrepare = (shown: AssistantView) =>
  render(
    <HomeContext.Provider value={shown.home}>
      <AssistantPanel view={shown} />
      <PrepareDialog />
    </HomeContext.Provider>,
  )

beforeEach(() => {
  clearDraft(ASSISTANT_DRAFT)
  ipc.machine = null
  ipc.invoke.mockReset()
  ipc.invoke.mockResolvedValue({ ok: true, value: {} })
  ipc.openProject.mockReset()
  ipc.openProject.mockResolvedValue(null)
  useAssistant.setState({ view: null, tab: 'waits', focus: null, closed: [], gone: [], prepare: null, busy: [] })
  resetToasts()
})
afterEach(cleanup)

// worfy-polish ticket 591.
describe('a pair that was not made', () => {
  it('the section says why the Assistant is off on every tab, over what waits, and turns it on by one click', async () => {
    const off = view({ on: false, items: [OWN], offFor: 'Mac' })
    delete off.home
    const shown = render(<AssistantPanel view={off} />)
    for (const tab of ['waits', 'chat', 'summary', 'journal'] as const) {
      act(() => useAssistant.setState({ tab }))
      expect(screen.getByTestId('assistant-off-for').textContent, tab).toContain('Mac was to share its Assistant, so this one was turned off, but the two were not joined')
    }
    act(() => useAssistant.setState({ tab: 'waits' }))
    expect(card(OWN.id)).toBeDefined()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Turn on' })))
    expect(ipc.invoke).toHaveBeenCalledWith('appSettings.set', { assistant: { on: true } })
    const on = { ...off, on: true }
    delete on.offFor
    shown.rerender(<AssistantPanel view={on} />)
    expect(screen.queryByTestId('assistant-off-for')).toBeNull()
  })
})

describe('the states of the second Machine', () => {
  it('Full access: the section says where the Assistant works, and every button of an item of either Machine acts', async () => {
    render(<AssistantPanel view={view()} />)
    expect(screen.getByTestId('assistant-home').textContent).toBe('Works on Mac')
    expect(screen.queryByTestId('assistant-trouble')).toBeNull()
    for (const id of [OWN.id, THERE.id]) {
      expect(within(card(id)).getAllByRole('button').filter((button) => button.getAttribute('aria-disabled') === 'true'), id).toEqual([])
      await act(async () => fireEvent.click(within(card(id)).getByRole('button', { name: 'Dismiss' })))
      expect(ipc.invoke).toHaveBeenCalledWith('assistant.item', { itemId: id, op: 'dismiss' })
    }
  })

  it('Read only: everything is there, no button acts but Open, and each says why; the box to write says it too', async () => {
    const all = view({
      home: home({ access: 'read' }),
      hidden: [{ item: item('hid'), rule: { id: 'r-1', text: 'no such items' } }],
      proposals: [{ id: 'p-1', title: 'Fix', why: 'red', prepare: { projectId: 'docs', projectName: 'docs', text: 'Go', by: 'assistant' }, change: null, createdAt: NOW, rating: null } as never],
      journal: [{ id: 'j-1', at: NOW, by: 'assistant', text: 'woke', outcome: 'done', cause: { itemId: THERE.id, text: 'A line', open: true }, duty: null, rating: null } as never],
      conversation: [{ id: 'm-1', at: NOW, who: 'assistant', text: 'Hello', state: 'done', reason: 'user', rating: null }],
      summary: { ...view().summary, first: [OWN.id], text: { shown: null, writing: false, problem: { kind: 'failed', until: null }, rating: null } },
    })
    const held: string[] = []
    const shown = render(<AssistantPanel view={all} />)
    for (const tab of ['waits', 'chat', 'summary', 'journal'] as const) {
      act(() => useAssistant.setState({ tab }))
      shown.rerender(<AssistantPanel view={{ ...all }} />)
      if (tab === 'waits') fireEvent.click(screen.getByRole('button', { name: 'Show' }))
      // Open, the ways to a tab and the settings of this window change nothing.
      const free = (each: HTMLElement) => each.dataset.action === 'open' || each.matches('.w-asst-banner, .w-asst-link, .w-asst-filters button, .w-asst-cause__item') || each.getAttribute('aria-label') === 'Assistant settings'
      for (const button of within(document.body).queryAllByRole<HTMLButtonElement>('button').filter((each) => !free(each))) {
        expect(hintOf(button), button.outerHTML).toBe(READ_ONLY)
        expect(button.getAttribute('aria-disabled')).toBe('true')
        held.push(button.getAttribute('aria-label') ?? button.textContent!.trim())
        await act(async () => fireEvent.click(button))
      }
      const box = screen.getByRole<HTMLTextAreaElement>('textbox')
      expect([box.disabled, box.placeholder, hintOf(box)]).toEqual([true, 'Mac: read-only access', READ_ONLY])
    }
    expect([...new Set(held)].sort()).toEqual(['Dislike', 'Dismiss', 'Like', 'New chat', 'Prepare', 'Send', 'Show again', 'Snooze', 'Update now'])
    // Nothing reached main but what the section tells of by itself.
    expect(ipc.invoke.mock.calls.map(([channel]) => channel as string).filter((channel) => !['assistant.shown', 'assistant.summary'].includes(channel))).toEqual([])
  })

  it.each([
    ['access off', { kind: 'off' }, { access: 'off' }, 'Assistant is on Mac', 'Turn on access there: Settings → Machines'],
    ['no link', { kind: 'offline' }, { online: false }, 'Assistant is on Mac, offline', 'Mac is gone for good? Remove it in Settings → Machines, then turn the Assistant on here'],
    ['a move under way', { kind: 'moving' }, { online: false }, 'Moving to Mac', 'It continues when Mac is connected'],
    ['a move whose last try failed', { kind: 'moving', reason: 'Update worfy on Mac' }, {}, 'Moving to Mac', 'Last try: Update worfy on Mac. worfy tries again by itself'],
    ['a move here', { kind: 'moving', here: true }, {}, 'Moving to this machine', 'It takes a moment'],
    ['an answer of another form', { kind: 'update', machines: ['PC'] }, {}, 'Update worfy on PC', 'Assistant is on Mac, and the worfy of the two Machines do not understand each other'],
    ['the screen on its way', { kind: 'reading' }, {}, 'Assistant is on Mac', 'Reading its screen…'],
    ['a refusal of the home', { kind: 'failed', reason: 'the disk is full' }, {}, 'Assistant is on Mac', 'Its screen did not come: the disk is full. worfy asks again by itself'],
  ] as [string, HomeTrouble, Partial<HomeView>, string, string][])('%s: the reason, and under it the items of this Machine, each with Open alone', async (_name, trouble, over, title, text) => {
    useAssistant.setState({ view: away(trouble, over) })
    render(<AssistantSection />)
    const said = screen.getByTestId('assistant-trouble')
    expect([said.querySelector('.w-asst-status__first')!.textContent, said.querySelector('p')!.textContent]).toEqual([title, text])
    expect(names(card(OWN.id))).toEqual(['Open'])
    // No tabs, and no box to write in: there is no Assistant to ask.
    expect([screen.queryAllByRole('tab'), screen.queryByRole('textbox')]).toEqual([[], null])
    expect(screen.getByTestId('assistant-section').textContent).toContain('On Mac')
  })

  // worfy-polish ticket 556.
  it('a question of the chat is answered on the home alone: the card says where, with no button, and the tab is marked', () => {
    useAssistant.setState({ tab: 'chat' })
    const { rerender } = render(<AssistantPanel view={view({ asks: 1 })} />)
    const there = screen.getByTestId('assistant-question-there')
    expect(there.textContent).toContain('Assistant waits for your answer on Mac')
    expect(there.textContent).toContain('it cannot be answered from here')
    expect([within(there).queryAllByRole('button'), screen.queryByTestId('assistant-question'), screen.getByTestId('assistant-chat-asks').textContent]).toEqual([[], null, '1'])
    expect(assistantBadge(view({ asks: 1 }), [])).toMatchObject({ tone: 'blocked', count: 1 })
    rerender(<AssistantPanel view={view()} />)
    expect([screen.queryByTestId('assistant-question-there'), screen.queryByTestId('assistant-chat-asks')]).toEqual([null, null])
  })

  it('off on the home: the section says on which Machine it is off', () => {
    useAssistant.setState({ view: view({ on: false }), tab: 'chat' })
    render(<AssistantSection />)
    expect(screen.getByText('Assistant is off on Mac')).toBeDefined()
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').placeholder).toBe('Assistant is off on Mac')
    expect(screen.getByTestId('assistant-section').textContent).toContain('Off on Mac')
    // It works on no Machine now, and Send says why it does nothing.
    expect(screen.queryByTestId('assistant-home')).toBeNull()
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
    expect([hintOf(send), send.getAttribute('aria-disabled'), send.disabled]).toEqual(['Assistant is off on Mac', 'true', false])
  })

  it('a window without a pair is as before: no Machine is named, and its buttons act', () => {
    const alone = view({ items: [OWN] })
    delete alone.home
    useAssistant.setState({ view: alone })
    render(<AssistantSection />)
    expect([screen.queryByTestId('assistant-home'), screen.queryAllByTestId('assistant-machine')]).toEqual([null, []])
    expect(screen.getByTestId('assistant-section').textContent).toContain('This machine')
    expect(names(card(OWN.id))).toEqual(expect.arrayContaining(['Snooze', 'Open', 'Prepare', 'Dismiss']))
  })

  it('a window of the Projects of the other Machine shows the pair’s section; one of a third Machine says where to open it', () => {
    ipc.machine = MAC
    useAssistant.setState({ view: view() })
    const shown = render(<AssistantSection />)
    expect(screen.getAllByTestId('assistant-item')).toHaveLength(2)
    shown.unmount()
    ipc.machine = LAPTOP
    render(<AssistantSection />)
    expect(screen.queryAllByTestId('assistant-item')).toEqual([])
    expect(screen.getByText('Assistant works with the Projects of its own machine. Open it there.')).toBeDefined()
  })
})

describe('whose an item is', () => {
  it('an item and a line of the journal of the other Machine have its name; those of this one do not', () => {
    const line = (id: string, itemId: string) => ({ id, at: NOW, by: 'worfy', text: 'woke', outcome: 'done', cause: { itemId, text: `Line ${id}`, open: true }, duty: null, rating: null }) as never
    render(<AssistantPanel view={view({ journal: [line('j-1', THERE.id), line('j-2', OWN.id)] })} />)
    expect(within(card(THERE.id)).getByTestId('assistant-machine').textContent).toBe('Mac')
    expect(within(card(OWN.id)).queryByTestId('assistant-machine')).toBeNull()
    act(() => useAssistant.setState({ tab: 'journal' }))
    expect(screen.getAllByTestId('assistant-machine').map((chip) => chip.textContent)).toEqual(['Mac'])
  })

  it('at the home, an item of a Machine that cannot be asked is dimmed and says as of when it is', () => {
    const knownAt = NOW - 2 * 3_600_000
    const gone = { ...THERE, unavailable: true as const }
    const shown = render(<AssistantPanel view={view({ items: [OWN, gone], home: home({ here: true, online: false, knownAt }) })} />)
    expect([card(OWN.id), card(THERE.id)].map((each) => each.hasAttribute('data-unavailable'))).toEqual([false, true])
    expect(within(card(THERE.id)).getByTestId('assistant-item-note').textContent).toBe(`As of ${shortTime(knownAt)}: Mac is offline.`)
    expect(within(card(OWN.id)).queryByTestId('assistant-item-note')).toBeNull()
    // At the home nothing is held, and no line says the Assistant works elsewhere.
    expect(screen.queryByTestId('assistant-home')).toBeNull()
    shown.rerender(<AssistantPanel view={view({ items: [gone], home: home({ here: true, access: 'off', knownAt }) })} />)
    expect(screen.getByTestId('assistant-item-note').textContent).toBe(`As of ${shortTime(knownAt)}: Mac gives this Machine no access.`)
  })

  it('at the home, an item of a Project the other Machine could not read says so, and nothing of an answer that did not come', () => {
    const knownAt = NOW - 2 * 3_600_000
    const gone = { ...THERE, unavailable: true as const }
    const note = (over: Partial<HomeView>, item = gone): string | null => {
      const shown = render(<AssistantPanel view={view({ items: [], [item.state === 'snoozed' ? 'snoozed' : 'items']: [item], home: home({ here: true, knownAt, ...over }) })} />)
      const { textContent } = screen.getByTestId('assistant-item-note')
      shown.unmount()
      return textContent
    }
    const notRead = [THERE.projectId!]
    const words = `Mac could not read the items of ${THERE.projectName}. This is from before ${shortTime(knownAt)}.`
    expect(note({ notRead })).toBe(words)
    expect(note({ notRead }, { ...gone, state: 'snoozed', snoozedUntil: NOW - 60_000 })).toBe(`${words} Its Snooze ends once Mac can read them.`)
    // Another Project, a worfy there that does not say, and a Machine that cannot be asked at all.
    const waits = `As of ${shortTime(knownAt)}: Mac has not answered yet.`
    expect([note({ notRead: [`${MAC}/other`] }), note({})]).toEqual([waits, waits])
    expect(note({ notRead, online: false })).toBe(`As of ${shortTime(knownAt)}: Mac is offline.`)
  })

  it('at the home, a snoozed item of a Machine that lets it only look says why its Snooze does not end', () => {
    render(<AssistantPanel view={view({ items: [], snoozed: [{ ...THERE, state: 'snoozed', snoozedUntil: NOW - 60_000 }, { ...OWN, state: 'snoozed', snoozedUntil: NOW + 60_000 }], home: home({ here: true, access: 'read' }) })} />)
    expect(screen.getAllByTestId('assistant-item-note').map((note) => note.textContent)).toEqual([`Its Snooze does not end: ${READ_ONLY}.`])
  })
})

describe('Open', () => {
  it('of an item of the other Machine opens its Project there, by the id it has there; of one of this Machine, here', async () => {
    render(<AssistantPanel view={view()} />)
    await act(async () => fireEvent.click(within(card(THERE.id)).getByRole('button', { name: 'Open' })))
    await waitFor(() => expect(ipc.openProject.mock.calls).toEqual([[MAC, 'shop']]))
    expect(await openTarget({ kind: 'project', projectId: 'docs' })).toBeUndefined()
    expect(ipc.openProject).toHaveBeenLastCalledWith(null, 'docs')
  })

  it('in a window of the other Machine an item of this one opens its Project here, and an item of that one stays there', async () => {
    ipc.machine = MAC
    for (const kind of ['session', 'project'] as const) {
      await openTarget({ kind, projectId: 'docs', nodeId: 'n-1' } as OpenTarget)
      expect(ipc.openProject, kind).toHaveBeenLastCalledWith(null, 'docs')
    }
    await openTarget({ kind: 'project', projectId: `${MAC}/shop` })
    expect(ipc.openProject).toHaveBeenLastCalledWith(MAC, 'shop')
  })

  it('that did not work says why', async () => {
    ipc.openProject.mockResolvedValue('Mac is offline')
    render(<AssistantPanel view={view()} />)
    await act(async () => fireEvent.click(within(card(THERE.id)).getByRole('button', { name: 'Open' })))
    await waitFor(() => expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual(['Open: Mac is offline']))
  })
})

describe('a call on its way, and an answer lost', () => {
  it('the buttons of the item wait for the answer, a second click asks nothing, and a refusal is a toast', async () => {
    let answer: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => (channel === 'assistant.item' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ ok: true, value: {} })))
    render(<AssistantPanel view={view()} />)
    const dismiss = (id: string) => within(card(id)).getByRole('button', { name: 'Dismiss' })
    // Twice before the section is drawn anew, then on the inactive button.
    await act(async () => {
      fireEvent.click(dismiss(THERE.id))
      fireEvent.click(dismiss(THERE.id))
    })
    await act(async () => fireEvent.click(dismiss(THERE.id)))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.item')).toHaveLength(1)
    expect([dismiss(THERE.id), dismiss(OWN.id)].map((button) => button.getAttribute('aria-disabled'))).toEqual(['true', null])
    await act(async () => answer({ ok: false, error: 'assistant.item: Mac did not answer' }))
    expect(dismiss(THERE.id).getAttribute('aria-disabled')).toBeNull()
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([expect.stringContaining('Mac did not answer')])
  })

  it('a message whose answer is lost stays in the box, with the words to check the transcript; one that went leaves it', async () => {
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'assistant.send' ? { ok: false, error: `assistant.send: ${MAY_HAVE_BEEN_SENT}` } : { ok: true, value: {} }))
    useAssistant.setState({ tab: 'chat' })
    render(<AssistantPanel view={view()} />)
    const box = screen.getByRole<HTMLTextAreaElement>('textbox')
    fireEvent.change(box, { target: { value: 'Tell them I agree' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(box.value).toBe('Tell them I agree')
    expect(toasts.getState().toasts.map((toast) => toast.text).join()).toContain(MAY_HAVE_BEEN_SENT)
    ipc.invoke.mockResolvedValue({ ok: true, value: {} })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })))
    expect(box.value).toBe('')
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.send')).toHaveLength(2)
  })

  it('a Session made without its text: the text stays to copy, and Start is off, so no second Session comes', async () => {
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'assistant.start' ? { ok: true, value: { projectId: `${MAC}/shop`, nodeId: 'n', sessionId: 's', problem: 'The Session was made, but the text did not reach it: signed out' } } : { ok: true, value: {} }))
    renderWithPrepare(view({ items: [THERE] }))
    await act(async () => fireEvent.click(within(card(THERE.id)).getByRole('button', { name: 'Prepare' })))
    const start = () => screen.getByRole<HTMLButtonElement>('button', { name: /Start/u })
    await act(async () => fireEvent.click(start()))
    expect(screen.getByRole('dialog').textContent).toContain('The Session is on the Canvas of Mac. Check it, and send this text there if it has none.')
    expect(screen.getByTestId('assistant-prepare-text').textContent).toBe('Find why.')
    expect(start().disabled).toBe(true)
    await act(async () => fireEvent.click(start()))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.start')).toHaveLength(1)
  })
})

// worfy-polish ticket 573.
describe('a break while the person is at work', () => {
  const box = () => screen.queryByRole<HTMLTextAreaElement>('textbox')

  it('the box to write is the same one before, during and after it, with its focus and its text; nothing goes meanwhile', async () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    const field = box()!
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Tell them' } })
    for (const shown of [away({ kind: 'offline' }, { online: false, access: 'read' }), away({ kind: 'reading' })]) {
      rerender(<AssistantPanel view={shown} />)
      expect(screen.getByTestId('assistant-trouble')).toBeDefined()
      expect([box() === field, document.activeElement === field, field.disabled, hintOf(field)]).toEqual([true, true, false, 'Mac cannot be asked now'])
      fireEvent.change(field, { target: { value: `${field.value} more` } })
      fireEvent.keyDown(field, { key: 'Enter' })
      const send = screen.getByRole('button', { name: 'Send' })
      expect([send.getAttribute('aria-disabled'), hintOf(send)]).toEqual(['true', 'Mac cannot be asked now'])
      await act(async () => fireEvent.click(send))
    }
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.send')).toEqual([])
    rerender(<AssistantPanel view={view()} />)
    expect([box() === field, document.activeElement === field, field.value]).toEqual([true, true, 'Tell them more more'])
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
    expect(ipc.invoke).toHaveBeenCalledWith('assistant.send', { text: 'Tell them more more' })
  })

  it('the box is as tall as the words in it: the reason of a break is longer than what stood there (worfy-polish 584)', () => {
    // As a browser counts it: the placeholder of an empty field too, about 24 characters a line at 240 px.
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLTextAreaElement) {
      return 8 + 18 * Math.ceil((this.value === '' ? this.placeholder : this.value).length / 24)
    })
    const machine = { id: MAC, name: 'Workstation-in-the-office-upstairs' }
    const { rerender } = render(<AssistantPanel view={view({ home: home({ machine }) })} />)
    expect(box()!.style.height).toBe('44px')
    act(() => box()!.focus())
    rerender(<AssistantPanel view={away({ kind: 'offline' }, { online: false, machine })} />)
    expect([box()!.placeholder, box()!.style.height]).toEqual(['Workstation-in-the-office-upstairs cannot be asked now', '62px'])
    rerender(<AssistantPanel view={view({ home: home({ machine }) })} />)
    expect(box()!.style.height).toBe('44px')
    tall.mockRestore()
  })

  it('without the focus the box goes with the screen, and it leaves with the focus; another window in front takes it from nobody', () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    const offline = away({ kind: 'offline' }, { online: false })
    rerender(<AssistantPanel view={offline} />)
    expect(box()).toBeNull()
    rerender(<AssistantPanel view={view()} />)
    const field = box()!
    act(() => field.focus())
    fireEvent.blur(field)
    rerender(<AssistantPanel view={offline} />)
    expect(box()).toBe(field)
    act(() => within(card(OWN.id)).getByRole('button', { name: 'Open' }).focus())
    expect(box()).toBeNull()
  })

  it('the focus on Send counts as writing, also while it moves there; once Send took the text and turned off, it does not', async () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    const offline = away({ kind: 'offline' }, { online: false })
    const field = box()!
    const leave = () => {
      const quiet = (event: Event) => event.stopImmediatePropagation()
      window.addEventListener('focusout', quiet, true)
      ;(document.activeElement as HTMLElement).blur()
      window.removeEventListener('focusout', quiet, true)
    }
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Tell them' } })
    act(() => screen.getByRole('button', { name: 'Send' }).focus())
    rerender(<AssistantPanel view={offline} />)
    expect([box() === field, document.activeElement === screen.getByRole('button', { name: 'Send' })]).toEqual([true, true])
    // Without the screen too: the box stays while the focus moves in it.
    for (const next of [field, screen.getByRole('button', { name: 'Send' })]) {
      act(() => next.focus())
      expect([box() === field, document.activeElement === next]).toEqual([true, true])
    }
    // A press moves it in two events; between them nothing has the focus.
    act(leave)
    fireEvent.focusOut(screen.getByRole('button', { name: 'Send' }), { relatedTarget: field })
    expect(box()).toBe(field)
    act(() => field.focus())
    rerender(<AssistantPanel view={view()} />)
    // Chromium takes the focus from a button that turned off without a blur.
    act(leave)
    rerender(<AssistantPanel view={offline} />)
    expect(box()).toBeNull()
  })

  it('a refusal keeps an id that is a part of a path: only the words about another Machine name its Project', async () => {
    const error = 'ENOENT: /data/docs/layout.json, and docs is not one of its folders'
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'assistant.start' ? { ok: false, error: `assistant.start: ${error}` } : { ok: true, value: {} }))
    renderWithPrepare(view({ items: [item('own', { prepare: { projectId: 'docs', projectName: 'My docs', text: 'Go', by: 'worfy' } })] }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Prepare' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Start/u })))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([expect.stringContaining(error)])
  })

  it('a box turned off under the person does not come back with the next break', () => {
    const { rerender } = render(<AssistantPanel view={view()} />)
    act(() => box()!.focus())
    rerender(<AssistantPanel view={view({ home: home({ access: 'read' }) })} />)
    rerender(<AssistantPanel view={away({ kind: 'offline' }, { online: false })} />)
    expect(box()).toBeNull()
  })

  it('an open menu Snooze closes when the access goes down, and does not open by itself when Full access is back', async () => {
    const { rerender } = render(<AssistantPanel view={view({ items: [THERE] })} />)
    const choice = () => screen.queryByTestId('assistant-snooze-hour')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Snooze' })))
    await waitFor(() => expect(choice()).not.toBeNull())
    rerender(<AssistantPanel view={view({ items: [THERE], home: home({ access: 'read' }) })} />)
    await waitFor(() => expect(choice()).toBeNull())
    rerender(<AssistantPanel view={view({ items: [THERE] })} />)
    await act(async () => {})
    expect(choice()).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Snooze' })))
    await waitFor(() => expect(choice()).not.toBeNull())
  })

  it('the pair ends while Prepare is open: the window and the refusal name the Machine and the Project, not their ids', async () => {
    const { projectId } = THERE.prepare!
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'assistant.start' ? { ok: false, error: `assistant.start: A Session starts only in a Project of this Machine: ${projectId} is not one` } : { ok: true, value: {} }))
    const { rerender } = renderWithPrepare(view({ items: [THERE] }))
    await act(async () => fireEvent.click(within(card(THERE.id)).getByRole('button', { name: 'Prepare' })))
    const alone = view({ items: [OWN] })
    delete alone.home
    rerender(
      <HomeContext.Provider value={undefined}>
        <AssistantPanel view={alone} />
        <PrepareDialog />
      </HomeContext.Provider>,
    )
    expect(screen.getByRole('dialog').querySelector('.w-asst-prepare__facts')!.textContent).toContain('New Session on the Canvas of Mac')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Start/u })))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([expect.stringContaining('A Session starts only in a Project of this Machine: shop on Mac is not one')])
    expect(toasts.getState().toasts[0]!.text).not.toContain(MAC)
  })

  it('a name of one long word breaks in Prepare: it may not make its row wider than the window', () => {
    // jsdom has no layout; the pictures of the ticket show it.
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/assistant/assistant.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selectors, body]) => ({ selectors: selectors!.split(',').map((each) => each.trim()), body: body! }))
    for (const part of ['.w-asst-prepare__title', '.w-asst-prepare__facts b', '.w-asst-prepare__hint']) {
      const body = rules.filter(({ selectors }) => selectors.includes(part)).map((rule) => rule.body).join('')
      expect(body, part).toMatch(/min-width: 0;/u)
      expect(body, part).toMatch(/overflow-wrap: anywhere;/u)
    }
  })
})

describe('a Session that was started already', () => {
  const started = (projectId: string, again: boolean) => ({ open: { kind: 'session' as const, projectId, nodeId: 'n-9' }, again })
  const open = () => screen.getAllByRole('button', { name: 'Open Session' })

  it('its card says so and leads to it; Prepare is there only where Start may make another', async () => {
    const own = item('own', { prepare: { projectId: 'docs', projectName: 'docs', text: 'Go', by: 'worfy' }, started: started('docs', false) })
    const there = { ...THERE, started: started(`${MAC}/shop`, true) }
    render(<AssistantPanel view={view({ items: [own, there, item('plain')] })} />)
    expect(screen.getAllByTestId('assistant-started').map((note) => note.textContent)).toEqual(['A Session was started already, on the Canvas of this machine', 'A Session was started already, on the Canvas of Mac'])
    expect(names(card('own'))).toEqual(expect.arrayContaining(['Open Session']))
    expect(names(card('own'))).not.toContain('Prepare')
    expect(names(card(THERE.id))).toEqual(expect.arrayContaining(['Open Session', 'Prepare']))
    await act(async () => fireEvent.click(open()[1]!))
    await waitFor(() => expect(ipc.openProject.mock.calls).toEqual([[MAC, 'shop']]))
  })

  it('so do the card of a proposal and «What to take first», also under Read only', () => {
    const own = item('own', { prepare: { projectId: 'docs', projectName: 'docs', text: 'Go', by: 'worfy' }, started: started('docs', false) })
    const proposal: WindowProposal = { id: 'p-1', title: 'Fix', why: 'red', prepare: { projectId: 'docs', projectName: 'docs', text: 'Go', by: 'assistant' }, started: started('docs', false), change: null, createdAt: NOW, rating: null }
    const shown = view({ items: [own], proposals: [proposal], summary: { ...view().summary, first: ['own'] }, home: home({ access: 'read' }) })
    render(<AssistantPanel view={shown} />)
    expect(within(screen.getByTestId('assistant-proposal')).getByTestId('assistant-started')).toBeDefined()
    expect(open().map((button) => button.getAttribute('aria-disabled'))).toEqual([null, null])
    expect(screen.queryByRole('button', { name: 'Prepare' })).toBeNull()
    act(() => useAssistant.setState({ tab: 'summary' }))
    expect(screen.queryByRole('button', { name: 'Prepare' })).toBeNull()
    expect(within(screen.getByTestId('assistant-summary')).getByRole('button', { name: 'Open' })).toBeDefined()
  })
})

describe('where a prepared Session starts', () => {
  const proposal = (id: string, projectId: string, over: Partial<WindowProposal> = {}): WindowProposal => ({ id, title: `Title of ${id}`, why: 'red', prepare: { projectId, projectName: 'shop', text: 'Go', by: 'assistant' }, change: null, createdAt: NOW, rating: null, ...over })

  it.each([
    ['of the other Machine', `${MAC}/shop`, 'the Canvas of Mac', ' on Mac'],
    ['of this Machine', 'shop', 'the Canvas of this machine', ''],
  ])('a proposal and its Prepare name the Machine of a Project %s, and so does the word that it started', async (_name, projectId, canvas, there) => {
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'assistant.start' ? { projectId, nodeId: 'n', sessionId: 's' } : {} }))
    const shown = view({ items: [], proposals: [proposal('p-1', projectId)] })
    useAssistant.setState({ view: shown })
    renderWithPrepare(shown)
    expect(screen.getByTestId('assistant-starts-on').textContent).toBe(`Starts in shop, on ${canvas}`)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Prepare' })))
    expect(screen.getByRole('dialog').querySelector('.w-asst-prepare__facts')!.textContent).toContain(`New Session on ${canvas}`)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Start/u })))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([`Session started in shop${there}.`])
  })

  it('without a pair nothing names a Machine', async () => {
    const alone = view({ items: [], proposals: [proposal('p-1', 'shop')] })
    delete alone.home
    renderWithPrepare(alone)
    expect(screen.queryByTestId('assistant-starts-on')).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Prepare' })))
    expect(screen.getByRole('dialog').querySelector('.w-asst-prepare__facts')!.textContent).toMatch(/New Session on the CanvasClaude/u)
  })

  it('in a window of the other Machine’s Projects a card of a Schedule reads and changes none there: it says where to look at it, in Waits and in Chat', async () => {
    const schedule = { kind: 'change', scheduleId: '00000000-0000-4000-8000-000000000001', action: 'pause' } as const
    const shown = view({ items: [], proposals: [proposal('p-1', 'shop', { prepare: null, schedule })], home: home({ here: true }) })
    ipc.machine = MAC
    const page = render(<AssistantPanel view={shown} />)
    for (const tab of ['waits', 'chat'] as const) {
      act(() => useAssistant.setState({ tab }))
      expect(screen.getByTestId('assistant-proposal').textContent, tab).toContain('A Schedule of this machine: open one of its Projects to look at it and accept it')
      expect(screen.queryByTestId('assistant-schedule-change'), tab).toBeNull()
    }
    expect(ipc.invoke.mock.calls.map(([channel]) => channel as string).filter((channel) => channel.startsWith('schedules.') || channel.startsWith('projects.'))).toEqual([])
    page.unmount()
    ipc.machine = null
    // The card itself is in assistant-schedule-card.test.tsx: here nobody answers it.
    ipc.invoke.mockResolvedValue({ ok: false, error: 'none' })
    act(() => useAssistant.setState({ tab: 'waits' }))
    render(<AssistantPanel view={shown} />)
    await waitFor(() => expect(screen.getByTestId('assistant-schedule-change')).toBeDefined())
  })
})

describe('one press at a time', () => {
  it.each([
    ['New chat', 'chat', 'assistant.newChat'],
    ['Update now', 'summary', 'assistant.summary'],
    ['Undo', 'waits', 'assistant.rate'],
  ] as const)('%s, pressed twice before its answer, asks once', async (name, tab, channel) => {
    let answer: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((asked: string, input?: { op?: string }) => (asked === channel && input?.op !== 'open' && input?.op !== 'close' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ ok: true, value: {} })))
    useAssistant.setState({ tab, gone: [{ item: THERE, rule: { id: 'r-1', text: 'no such items' } }] })
    render(
      <AssistantPanel
        view={view({
          items: [],
          hidden: [{ item: THERE, rule: { id: 'r-1', text: 'no such items' } }],
          conversation: [{ id: 'm-1', at: NOW, who: 'you', text: 'Hello', state: 'done', reason: 'user', rating: null }],
          summary: { ...view().summary, text: { shown: null, writing: false, problem: { kind: 'failed', until: null }, rating: null } },
        })}
      />,
    )
    const button = () => screen.getByRole('button', { name })
    await act(async () => {
      fireEvent.click(button())
      fireEvent.click(button())
    })
    await act(async () => fireEvent.click(button()))
    const asked = () => ipc.invoke.mock.calls.filter(([each, input]) => each === channel && !['open', 'close'].includes((input as { op?: string } | undefined)?.op ?? '')).length
    expect([asked(), button().getAttribute('aria-disabled')]).toEqual([1, 'true'])
    await act(async () => answer({ ok: true, value: { rule: null } }))
    expect(screen.queryByRole('button', { name })?.getAttribute('aria-disabled') ?? null).toBeNull()
  })

  it('Snooze keeps the focus while its answer is on its way, and after a refusal', async () => {
    let answer: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => (channel === 'assistant.snooze' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ ok: true, value: {} })))
    render(<AssistantPanel view={view({ items: [THERE] })} />)
    const snooze = screen.getByRole('button', { name: 'Snooze' })
    snooze.focus()
    await act(async () => fireEvent.click(snooze))
    await act(async () => fireEvent.click(screen.getByTestId('assistant-snooze-hour')))
    await waitFor(() => expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.snooze')).toHaveLength(1))
    await waitFor(() => expect(document.activeElement).toBe(snooze))
    expect(snooze.getAttribute('aria-disabled')).toBe('true')
    // Held, it opens no menu.
    await act(async () => fireEvent.click(snooze))
    expect(screen.queryByTestId('assistant-snooze-hour')).toBeNull()
    await act(async () => answer({ ok: false, error: 'assistant.snooze: Mac did not answer' }))
    expect([document.activeElement, snooze.getAttribute('aria-disabled'), snooze.isConnected]).toEqual([snooze, null, true])
  })
})

describe('the speech card', () => {
  it('under Read only a card the person closed stays closed after a break of the link', () => {
    const all = view({ items: [item(THERE.id, { ...THERE, events: 1 })], home: home({ access: 'read' }) })
    const closed = stillClosed([THERE.id], all)
    const broken = stillClosed(closed, away({ kind: 'offline' }, { access: 'read', online: false }))
    const reading = stillClosed(broken, away({ kind: 'reading' }, { access: 'read' }))
    expect(stillClosed(reading, all)).toEqual([THERE.id])
    // Gone from the list of the home, it goes here too.
    expect(stillClosed(reading, view({ items: [OWN] }))).toEqual([])
  })

  it('stands in a window of the pair, and in none of a third Machine; under Read only its buttons are held', async () => {
    const speaks = view({ items: [item(THERE.id, { ...THERE, urgent: true, events: 1 })], home: home({ access: 'read' }) })
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'assistant.open' ? { view: speaks, reveal: false } : {} }))
    ipc.machine = LAPTOP
    useAssistant.setState({ view: speaks })
    const third = render(<AssistantSpeech sidebar="collapsed" />)
    expect(third.container.textContent).toBe('')
    third.unmount()
    ipc.machine = MAC
    render(<AssistantSpeech sidebar="collapsed" />)
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('.w-asst-say')!).getAllByRole('button').filter((button) => hintOf(button) === READ_ONLY).length).toBeGreaterThan(2))
  })
})
