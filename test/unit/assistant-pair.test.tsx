// The Assistant's section on both Machines of a pair (src/renderer/assistant/home.ts, AssistantPanel.tsx, parts.tsx,
// open.ts, ../shell/sidebar/AssistantSection.tsx; worfy-assistant-home ticket 03; ADR-0129): what the second Machine shows
// in each state of the link, whose an item is, where its Open leads, what a button does while its call is on its way, and
// that a message whose answer is lost stays in the box. IPC and the opening of a Project are replaced; the section's store
// and components are real. What main sends is checked in test/contract/assistant-home-view.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantView, HomeTrouble, HomeView, OpenTarget, WindowItem } from '../../src/shared/assistant/window'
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
const { openTarget } = await import('../../src/renderer/assistant/open')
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
      // Open, the ways to a tab and the settings of this window change nothing; Send is off with the box.
      const free = (each: HTMLElement) => each.dataset.action === 'open' || each.matches('.w-asst-banner, .w-asst-link, .w-asst-filters button, .w-asst-cause__item') || ['Send', 'Assistant settings'].includes(each.getAttribute('aria-label') ?? '')
      for (const button of within(document.body).queryAllByRole<HTMLButtonElement>('button').filter((each) => !free(each))) {
        expect(hintOf(button), button.outerHTML).toBe(READ_ONLY)
        expect(button.getAttribute('aria-disabled')).toBe('true')
        held.push(button.getAttribute('aria-label') ?? button.textContent!.trim())
        await act(async () => fireEvent.click(button))
      }
      const box = screen.getByRole<HTMLTextAreaElement>('textbox')
      expect([box.disabled, box.placeholder, hintOf(box)]).toEqual([true, 'Mac: read-only access', READ_ONLY])
    }
    expect([...new Set(held)].sort()).toEqual(['Dislike', 'Dismiss', 'Like', 'New chat', 'Prepare', 'Show again', 'Snooze', 'Update now'])
    // Nothing reached main but what the section tells of by itself.
    expect(ipc.invoke.mock.calls.map(([channel]) => channel as string).filter((channel) => !['assistant.shown', 'assistant.summary'].includes(channel))).toEqual([])
  })

  it.each([
    ['access off', { kind: 'off' }, { access: 'off' }, 'Assistant is on Mac', 'Turn on access there: Settings → Linked machines'],
    ['no link', { kind: 'offline' }, { online: false }, 'Assistant is on Mac, offline', 'Mac is gone for good? Remove it in Settings → Linked machines, then turn the Assistant on here'],
    ['a move under way', { kind: 'moving' }, { online: false }, 'Moving to Mac', 'It continues when Mac is connected'],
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

  it('off on the home: the section says on which Machine it is off', () => {
    useAssistant.setState({ view: view({ on: false }), tab: 'chat' })
    render(<AssistantSection />)
    expect(screen.getByText('Assistant is off on Mac')).toBeDefined()
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').placeholder).toBe('Assistant is off on Mac')
    expect(screen.getByTestId('assistant-section').textContent).toContain('Off on Mac')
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
    render(
      <>
        <AssistantPanel view={view({ items: [THERE] })} />
        <PrepareDialog />
      </>,
    )
    await act(async () => fireEvent.click(within(card(THERE.id)).getByRole('button', { name: 'Prepare' })))
    const start = () => screen.getByRole<HTMLButtonElement>('button', { name: /Start/u })
    await act(async () => fireEvent.click(start()))
    expect(screen.getByRole('dialog').textContent).toContain('The Session is on the Canvas. Check it, and send this text there if it has none.')
    expect(screen.getByTestId('assistant-prepare-text').textContent).toBe('Find why.')
    expect(start().disabled).toBe(true)
    await act(async () => fireEvent.click(start()))
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.start')).toHaveLength(1)
  })
})

describe('the speech card', () => {
  it('stands in a window of the pair, and in none of a third Machine; under Read only its buttons are held', async () => {
    const speaks = view({ items: [item(THERE.id, { ...THERE, urgent: true, events: 1 })], home: home({ access: 'read' }) })
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'assistant.open' ? { view: speaks, reveal: false } : {} }))
    ipc.machine = LAPTOP
    useAssistant.setState({ view: speaks })
    const third = render(<AssistantSpeech sidebarVisible={false} />)
    expect(third.container.textContent).toBe('')
    third.unmount()
    ipc.machine = MAC
    render(<AssistantSpeech sidebarVisible={false} />)
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('.w-asst-say')!).getAllByRole('button').filter((button) => hintOf(button) === READ_ONLY).length).toBeGreaterThan(2))
  })
})
