// The text of what goes on now in the tab Summary (src/renderer/assistant/SummaryText.tsx, worfy-polish ticket 370): the
// moment it holds for, «Updating…» over the whole of it, why it could not be written anew, and that nothing in it is more
// than words. IPC is replaced; the section's store and components are real.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantView, SummaryProblem } from '../../src/shared/assistant/window'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), heard: new Map<string, (payload: unknown) => void>() }))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  hasPreloadBridge: () => true,
  invoke: ipc.invoke,
  subscribe: (channel: string, listener: (payload: unknown) => void) => {
    ipc.heard.set(channel, listener)
    return () => void ipc.heard.delete(channel)
  },
}))

const { AssistantPanel } = await import('../../src/renderer/assistant/AssistantPanel')
const { ASSISTANT_SECTION, followAssistant, useAssistant } = await import('../../src/renderer/assistant/useAssistant')
const { useSidebarScope } = await import('../../src/renderer/shell/sidebar-scope')
const { acceptAppSettings } = await import('../../src/renderer/settings/useAppSettings')
const { SidebarView } = await import('../../src/renderer/shell/Sidebar')
const { collectExtensions } = await import('../../src/renderer/shell/registry')
const AssistantSection = await import('../../src/renderer/shell/sidebar/AssistantSection')

const NOW = new Date(2026, 11, 24, 3, 40).getTime()
const AT = new Date(2026, 11, 24, 3, 10).getTime()
const OLD = 'shop-api waits for your answer: should the shipping carry VAT?'
type Text = AssistantView['summary']['text']
const text = (over: Partial<Text> = {}): Text => ({ shown: { id: 'text-1', at: AT, text: OLD }, writing: false, problem: null, rating: null, ...over })

const view = (of: Text, over: Partial<AssistantView> = {}): AssistantView => ({
  on: true,
  projects: 1,
  items: [],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation: [],
  summary: { since: 0, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: of },
  usage: { today: 0, week: 0, fiveHour: 0, sevenDay: 0, estimate: true },
  workHours: true,
  linked: [],
  offer: { owed: false, notice: false },
  ...over,
})
const card = (): HTMLElement => screen.getByTestId('assistant-now')
/** The moment under the text. */
const moment = (): string | null | undefined => card().querySelector('.w-asst-now__moment')?.textContent
const told = (): unknown[] => ipc.invoke.mock.calls.filter(([channel]) => channel === 'assistant.summary').map(([, input]) => (input as { op: string }).op)

/** The panel over the view main sends, as the rail has it. */
function Panel() {
  const now = useAssistant((state) => state.view)
  return now === null ? null : <AssistantPanel view={now} />
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  ipc.heard.clear()
  ipc.invoke.mockReset()
  ipc.invoke.mockResolvedValue({ ok: true, value: {} })
  useSidebarScope.setState({ section: ASSISTANT_SECTION })
  useAssistant.setState({ view: null, tab: 'summary', focus: null, closed: [], gone: [], prepare: null })
})
afterEach(() => vi.restoreAllMocks())

describe('the text of Summary on the screen', () => {
  it('an answer of the person: the old text is marked «Updating…» at once, and the new one takes its place', () => {
    ipc.invoke.mockReturnValue(new Promise(() => undefined))
    const stop = followAssistant()
    const send = (of: Text): void => act(() => ipc.heard.get('assistant.changed')!(view(of)))
    send(text())
    render(<Panel />)
    expect(card().dataset['state']).toBe('ready')
    expect(within(card()).getByRole('status').textContent).toBe('Up to date.')
    expect(moment()).toBe('As of 03:10')
    send(text({ writing: true }))
    expect(card().dataset['state']).toBe('updating')
    expect(card().getAttribute('aria-busy')).toBe('true')
    const mark = within(card()).getByRole('status')
    expect(mark.textContent).toBe('Updating…')
    // Above the text: under a long one it would be below the edge of the section.
    expect(mark.compareDocumentPosition(card().querySelector('.w-asst-now__text')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card().textContent).toContain(OLD)
    send(text({ shown: { id: 'text-2', at: NOW, text: 'The VAT question is answered.\n\nshop-api goes on with the cart.' } }))
    expect(card().dataset['state']).toBe('ready')
    // The one live region of the card, so the new text is told of to a person who does not see it.
    expect(within(card()).getByRole('status')).toBe(mark)
    expect(mark.textContent).toBe('Up to date.')
    expect(card().textContent).not.toContain(OLD)
    expect([...card().querySelectorAll('.w-asst-now__text p')].map((each) => each.textContent)).toEqual(['The VAT question is answered.', 'shop-api goes on with the cart.'])
    expect(moment()).toBe('As of 03:40')
    stop()
  })

  const LATER = new Date(2026, 11, 24, 5, 0).getTime()
  it.each<[SummaryProblem, string]>([
    [{ kind: 'failed', until: null }, 'The request failed.'],
    [{ kind: 'timed-out', until: null }, 'No answer came in time.'],
    [{ kind: 'limits', until: LATER }, 'The Limits hold it until 05:00.'],
    [{ kind: 'limits', until: null }, 'The Limits hold it.'],
    [{ kind: 'daily-limit', until: null }, 'The daily limit of the Assistant is used.'],
  ])('a text that could not be written anew ($kind) stays, with its time, the reason and «Update now»', async (problem, reason) => {
    render(<AssistantPanel view={view(text({ problem }))} />)
    expect(card().textContent).toContain(OLD)
    expect(within(card()).getByRole('status').textContent).toBe(`Not updated since 03:10. ${reason}`)
    fireEvent.click(within(card()).getByRole('button', { name: 'Update now' }))
    await waitFor(() => expect(told()).toEqual(['open', 'again']))
  })

  it('«Update now» pressed from the keyboard leaves the focus at the text, though the button goes', () => {
    const { rerender } = render(<AssistantPanel view={view(text({ problem: { kind: 'failed', until: null } }))} />)
    const button = within(card()).getByRole('button', { name: 'Update now' })
    button.focus()
    fireEvent.click(button)
    rerender(<AssistantPanel view={view(text({ writing: true }))} />)
    expect(within(card()).queryByRole('button', { name: 'Update now' })).toBeNull()
    expect(document.activeElement).toBe(card())
  })

  it('with the Assistant off the text says so, and there is nothing to press', () => {
    render(<AssistantPanel view={view(text({ problem: { kind: 'off', until: null } }), { on: false })} />)
    expect(within(card()).getByRole('status').textContent).toContain('Assistant is off.')
    expect(within(card()).queryByRole('button', { name: 'Update now' })).toBeNull()
  })

  it('a text of another day names the day', () => {
    const at = AT - 24 * 3_600_000
    render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at, text: OLD } }))} />)
    expect(moment()).toBe(`As of ${new Date(at).toLocaleDateString([], { weekday: 'short' })} 03:10`)
  })

  it('nothing to tell, and a first text on its way, each have a line of their own and no rating', () => {
    const { rerender } = render(<AssistantPanel view={view(text({ shown: null }))} />)
    expect(card().textContent).toContain('Nothing goes on, and nothing waits for you.')
    rerender(<AssistantPanel view={view(text({ shown: null, writing: true }))} />)
    expect(card().textContent).toContain('worfy writes what goes on now.')
    expect(within(card()).queryByRole('button', { name: 'Like' })).toBeNull()
  })

  it('links, HTML and code of the answer are words: nothing in it can be pressed or loaded', () => {
    const said = 'See [the PR](https://git.example.com/pr/1), https://git.example.com and <img src="https://git.example.com/x.png">, `/deploy`.'
    // In a paragraph, under a heading, in a line and in bold alike.
    render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at: AT, text: `${said}\n\n### ${said}\n- [ready] ${said}\n- [work] **${said}**` } }))} />)
    const body = card().querySelector('.w-asst-now__text')!
    expect([...body.querySelectorAll('p, h5, li')].map((each) => each.textContent)).toEqual([said, said, `Ready ${said}`, `In work ${said}`])
    expect(body.querySelectorAll('a, img, button, code, [role]')).toHaveLength(0)
  })

  const FORM = '- [waits] Answer in **shop-api**: may the format change?\n\n### A cart that **counts**\n- [ready] The **cart** shows the VAT.\n- [work] The discount of a **gift card**.\n\n### Small fixes\n- [ready] The gear opens the settings.'

  it('each feature has a heading, and each of its lines a label of worfy, a word and not a colour alone (ticket 516)', () => {
    render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at: AT, text: FORM } }))} />)
    const body = within(card().querySelector<HTMLElement>('.w-asst-now__text')!)
    expect(within(card()).getAllByRole('heading').map((each) => [each.tagName, each.textContent])).toEqual([['H4', 'What goes on now'], ['H5', 'A cart that counts'], ['H5', 'Small fixes']])
    expect(body.getAllByRole('list')).toHaveLength(3)
    // What a screen reader reads: the label is the first word of its line.
    expect(body.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'Waits for you Answer in shop-api: may the format change?',
      'Ready The cart shows the VAT.',
      'In work The discount of a gift card.',
      'Ready The gear opens the settings.',
    ])
    const chips = [...card().querySelectorAll('.w-chip')]
    expect(chips.map((each) => [each.textContent, each.getAttribute('data-status')])).toEqual([['Waits for you', 'blocked'], ['Ready', 'ready'], ['In work', 'working'], ['Ready', 'ready']])
    expect([...card().querySelectorAll('strong')].map((each) => each.textContent)).toEqual(['shop-api', 'counts', 'cart', 'gift card'])
  })

  it('what the form does not know stays as the words it is: another label, a list without one, a `**` without its pair', () => {
    const said = '- [done] The cart.\n- A line\n**Not closed and ** apart **\n- [ready]\n#### Deeper\n###Close\n##Close\n\n# Other'
    render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at: AT, text: said } }))} />)
    const body = card().querySelector('.w-asst-now__text')!
    expect([...body.children].map((each) => [each.tagName, each.textContent])).toEqual(said.split('\n\n').map((each) => ['P', each]))
    expect(body.querySelectorAll('strong, .w-chip')).toHaveLength(0)
  })

  it('a hidden value reads right inside bold and a heading, and a line cut off ends the text as words', () => {
    render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at: AT, text: '### Mail to [hidden]\n- [work] The key **[hidden]** is new.\n…' } }))} />)
    const body = card().querySelector('.w-asst-now__text')!
    expect([...body.children].map((each) => [each.tagName, each.textContent])).toEqual([['H5', 'Mail to [hidden]'], ['UL', 'In work The key [hidden] is new.'], ['P', '…']])
    expect(body.querySelector('strong')?.textContent).toBe('[hidden]')
  })

  describe('a text of Projects (ticket 589)', () => {
    /** What stands in the text, in its order: the tag and the words of each part. */
    const drawn = (said: string): string[][] => {
      render(<AssistantPanel view={view(text({ shown: { id: 'text-1', at: AT, text: said } }))} />)
      return [...card().querySelector('.w-asst-now__text')!.children].map((each) => [each.tagName, each.textContent ?? ''])
    }

    it('the name of each stands once above its features, and a line only between two', () => {
      expect(drawn('Nothing waits for you.\n\n## Shop\n### Faster search\n- [ready] The **list** opens at once.\n### Small fixes\n- [work] The gear.\n\n## Mobile\n- [waits] Which colour?\n\n## Other\n### Mail\n- [work] An answer.')).toEqual([
        ['P', 'Nothing waits for you.'],
        ['H5', 'Shop'],
        ['H6', 'Faster search'],
        ['UL', 'Ready The list opens at once.'],
        ['H6', 'Small fixes'],
        ['UL', 'In work The gear.'],
        ['HR', ''],
        ['H5', 'Mobile'],
        ['UL', 'Waits for you Which colour?'],
        ['HR', ''],
        ['H5', 'Other'],
        ['H6', 'Mail'],
        ['UL', 'In work An answer.'],
      ])
      // Heard: the headings one level after another; the line says nothing.
      expect(within(card()).getAllByRole('heading').map((each) => each.tagName)).toEqual(['H4', 'H5', 'H6', 'H6', 'H5', 'H5', 'H6'])
      expect(within(card()).queryAllByRole('separator')).toEqual([])
    })

    it('one Project of several has its name, and no line', () => {
      const shown = { id: 'text-1', at: AT, text: 'Nothing waits for you.\n\n## Shop\n### Search\n- [ready] The list.\n- The gear.' }
      render(<AssistantPanel view={view(text({ shown }), { projects: 2 })} />)
      const body = card().querySelector('.w-asst-now__text')!
      expect([...body.children].map((each) => [each.tagName, each.textContent])).toEqual([['P', 'Nothing waits for you.'], ['H5', 'Shop'], ['H6', 'Search'], ['UL', 'Ready The list.The gear.']])
      // The line without a label has no chip.
      expect([...body.querySelectorAll('li')].map((each) => each.querySelectorAll('.w-chip').length)).toEqual([1, 0])
    })

    it('the only Project of worfy has neither its name nor a line, and its features are one level below the card', () => {
      expect(drawn('Nothing waits for you.\n\n## Shop\n### Shop: faster search\n- [ready] The list.')).toEqual([['P', 'Nothing waits for you.'], ['H5', 'faster search'], ['UL', 'Ready The list.']])
    })
  })

  it('like goes to the text shown, by its id', async () => {
    render(<AssistantPanel view={view(text({ rating: 'dislike' }))} />)
    expect(within(card()).getByRole('button', { name: 'Dislike' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(card()).getByRole('button', { name: 'Like' }))
    await waitFor(() => expect(ipc.invoke).toHaveBeenCalledWith('assistant.rate', { target: { kind: 'summary', id: 'text-1' }, rating: 'like' }))
  })
})

describe('main hears whether the tab is on the screen', () => {
  let revision = 0
  const visibility = (state: DocumentVisibilityState): void => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
  }

  it('open with the tab, close with another tab, with a hidden window and with the section', () => {
    const { unmount } = render(<AssistantPanel view={view(text())} />)
    expect(told()).toEqual(['open'])
    visibility('hidden')
    expect(told()).toEqual(['open', 'close'])
    visibility('visible')
    act(() => useAssistant.setState({ tab: 'waits' }))
    expect(told()).toEqual(['open', 'close', 'open', 'close'])
    act(() => useAssistant.setState({ tab: 'summary' }))
    unmount()
    expect(told()).toEqual(['open', 'close', 'open', 'close', 'open', 'close'])
  })

  it('another section of the sidebar closes it: the sidebar keeps the tab mounted, only hidden', () => {
    // The rest of the sidebar asks for its own: here main has nothing for it.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'assistant.summary' ? { ok: true, value: {} } : { ok: false, error: 'not here' }))
    useAssistant.setState({ view: view(text()) })
    const sections = collectExtensions({
      './sidebar/AssistantSection.tsx': AssistantSection,
      './sidebar/ProjectsSection.tsx': { default: () => <p>Projects body</p>, order: 10, railTitle: 'Projects' },
    })
    render(<SidebarView sections={sections} />)
    expect(told()).toEqual(['open'])
    fireEvent.click(screen.getByRole('tab', { name: 'Projects' }))
    // Mounted still, and not on the screen.
    expect(card().closest('[hidden]')).not.toBeNull()
    expect(told()).toEqual(['open', 'close'])
    visibility('hidden')
    visibility('visible')
    expect(told()).toEqual(['open', 'close'])
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant' }))
    expect(told()).toEqual(['open', 'close', 'open'])
  })

  it('a collapsed sidebar closes it, though the section stays the chosen one; opened again it is told of (worfy-polish ticket 554)', () => {
    // A revision that is not newer than the last one is passed over.
    const collapse = (normal: boolean): void => act(() => acceptAppSettings({ ...defaultAppSettings(), sidebar: { collapsed: {}, visible: { normal, focus: true } }, revision: (revision += 1) }))
    useAssistant.setState({ view: view(text()) })
    render(<AssistantPanel view={view(text())} />)
    expect(told()).toEqual(['open'])
    collapse(false)
    expect(told()).toEqual(['open', 'close'])
    collapse(true)
    expect(told()).toEqual(['open', 'close', 'open'])
  })

  it('a tab shown before main follows the window is told of again after it does', async () => {
    let follow: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => (channel === 'assistant.open' ? new Promise((done) => (follow = done)) : Promise.resolve({ ok: true, value: {} })))
    const stop = followAssistant()
    const { unmount } = render(<AssistantPanel view={view(text())} />)
    expect(told()).toEqual(['open'])
    await act(async () => follow({ ok: true, value: { view: view(text()), reveal: false } }))
    expect(told()).toEqual(['open', 'open'])
    unmount()
    stop()
  })
})
