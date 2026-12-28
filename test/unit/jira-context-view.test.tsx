// «What the agents will get» in the Jira view (worfy-jira ticket 03; src/renderer/jira/ContextList.tsx, StoryChoice.tsx,
// Reading.tsx) over the answers of main (src/shared/ipc/jira.ts), main a fake preload bridge: what goes and what was not
// read, a field turned off, the choice among too many stories, and a long read with Cancel. Every text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import type { JiraContext, JiraReading } from '../../src/shared/jira/context'
import type { TriageView } from '../../src/shared/jira/triage'
import type { JiraEpic, JiraRow } from '../../src/shared/jira/types'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const ID = '10056'
const ONE = { projectId: SHOP, id: ID }
const NOW = Date.parse('2026-12-27T10:00:00Z')
const row = (n: number, title: string): JiraRow => ({ id: String(10_055 + n), key: `ST-${n}`, title, status: { name: 'To Do', category: 'new' }, updated: '2026-12-24T01:25:00.000Z' })
const CONTEXT: JiraContext = {
  descriptions: 3,
  comments: { given: 23, read: false },
  long: [{ key: 'ST-2', given: 20, total: 64 }],
  pages: [{ title: 'Export rules' }, { title: 'Formats' }],
  fields: [{ id: 'customfield_10100', name: 'Acceptance criteria', issues: 2, on: true }],
  unread: [
    { what: '3 attachments (ST-4)', why: 'worfy reads no files.' },
    { what: 'Page «Prices» (ST-2)', why: 'You may not see this page.' },
  ],
}
const epicWith = (context: Partial<JiraContext> = {}, stories: JiraEpic['stories'] = [{ ...row(2, 'As CSV'), numbers: [{ name: 'Story points', value: 5 }] }]): JiraEpic => ({
  ...row(1, 'Export of reports'),
  type: 'Epic',
  epic: true,
  url: 'https://example.atlassian.net/browse/ST-1',
  readAt: '2026-12-27T09:00:00.000Z',
  stories,
  context: { ...CONTEXT, ...context },
})
const MANY = Array.from({ length: 240 }, (_, at) => row(at + 2, `Story ${at + 2}`))
const NO_TRIAGE: TriageView = { goes: { kind: 'masked' }, run: null, result: null, notNow: null }
const reading = (over: Partial<JiraReading> = {}): JiraReading => ({ id: ID, key: 'ST-1', what: 'issues', at: 120, total: 240, ...over })

let calls: { channel: string; input: unknown }[]
let linked: boolean
let epic: JiraEpic
let triage: TriageView
let readings: JiraReading[]
/** Start work waits for `finish`. */
let finish: (screen: JiraScreen) => Promise<void>
let emit: (channel: string, payload: unknown) => Promise<void>

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const list = (shown: JiraEpic | null): JiraScreen => ({ state: { kind: 'ready' }, inWork: linked ? [{ ...row(1, 'Export of reports'), startedAt: '2026-12-27T09:00:00.000Z' }] : [], newer: 0, epic: shown })

beforeAll(async () => {
  await import('../../src/renderer/jira/JiraView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  calls = []
  linked = true
  epic = epicWith()
  triage = NO_TRIAGE
  readings = []
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let count = 0
  emit = (channel, payload) =>
    act(async () => {
      for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
    })
  const started = new Promise<JiraScreen>((resolve) => {
    finish = (answer) => act(async () => resolve(answer))
  })
  const reply = (channel: string, input: unknown): unknown => {
    switch (channel) {
      case 'projects.list':
        return { projects: [{ id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' }], activeId: SHOP, revision: 1 }
      case 'jira.list':
        return list(null)
      case 'jira.openEpics':
        return { state: { kind: 'ready' }, first: true, rows: [], next: null }
      case 'jira.open':
      case 'jira.show':
        return list(epic)
      case 'jira.startWork':
        return started
      case 'jira.field': {
        const { field, on } = input as { field: string; on: boolean }
        epic = epicWith({ fields: epic.context!.fields.map((each) => (each.id === field ? { ...each, on } : each)) })
        return list(epic)
      }
      case 'jira.readings':
        return readings
      case 'jira.triageOff':
        return { reason: null }
      case 'jira.chooseStories':
        triage = { ...triage, run: { kind: 'running', step: 'reader', activity: null, part: { at: 2, of: 5 } }, chosen: (input as { stories: string[] }).stories }
        return triage
      case 'jira.triageStop':
        triage = { ...triage, run: null }
        return triage
      default:
        return triage
    }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return { ok: true, value: structuredClone(await reply(channel, input)) } as never
    },
    on: (channel, handler) => {
      count += 1
      handlers.set(count, { channel, handler: handler as (payload: unknown) => void })
      return count
    },
    off: (id) => void handlers.delete(id),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const press = async (name: string | RegExp, role = 'button'): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole(role, { name }))
  })
}
/** Shows the view, or hides it behind another one. */
let show: (shown: boolean) => Promise<void>
/** The view with the epic open. */
async function view(): Promise<void> {
  const { JiraView } = await import('../../src/renderer/jira/JiraView')
  const { rerender } = render(<JiraView shown />)
  show = (shown) => act(async () => rerender(<JiraView shown={shown} />))
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Key, link or words' })).toBeTruthy())
  fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: 'ST-1' } })
  await press('Open')
  await waitFor(() => expect(sent('jira.triage').length).toBeGreaterThan(0))
}
const block = (): HTMLElement => screen.getByRole('region', { name: 'What the agents will get' })
const items = (inside: HTMLElement): string[] => within(inside).getAllByRole('listitem').map((item) => item.textContent ?? '')

describe('what the agents will get', () => {
  it('before Start work: the counts, the pages by name, the fields, and apart what was not read, with the reason', async () => {
    linked = false
    await view()
    expect(items(block())).toEqual([
      '3 descriptions',
      expect.stringMatching(/^23 comments/u) as string,
      'ST-2: the last 20 of 64 comments',
      expect.stringMatching(/^2 pages/u) as string,
      'Export rules',
      'Formats',
      '3 attachments (ST-4): worfy reads no files.',
      'Page «Prices» (ST-2): You may not see this page.',
    ])
    expect(items(within(block()).getByRole('group', { name: 'Not readable' }))).toHaveLength(2)
    expect(block().textContent).toContain('Start work reads the comments, and the pages that only they link to.')
    // worfy's own checkbox: a native one would be an input a screen reader finds.
    const field = within(block()).getByRole('checkbox', { name: 'Acceptance criteria in 2 issues' })
    expect([field.tagName, field.getAttribute('aria-checked')]).toEqual(['BUTTON', 'true'])
    expect(screen.getByText('Story points: 5')).toBeTruthy()
  })

  it('after Start work: how many of the comments were not read', async () => {
    epic = epicWith({ comments: { given: 23, read: true }, pages: [], fields: [], unread: [] })
    await view()
    expect(items(block())).toEqual(['3 descriptions', expect.stringMatching(/^23 comments/u) as string, 'ST-2: Read 20 of 64 comments, 44 older not read', 'No pages'])
    expect(within(block()).queryByRole('checkbox')).toBeNull()
    expect(block().textContent).not.toContain('Not readable')
  })

  it('a long list is folded, and says how long it is', async () => {
    epic = epicWith({ unread: Array.from({ length: 12 }, (_, at) => ({ what: `Page ${at + 1} (ST-2)`, why: 'You may not see this page.' })) })
    await view()
    const unread = within(block()).getByRole('group', { name: 'Not readable' })
    expect(items(unread)).toHaveLength(5)
    await press('Show all 12')
    expect(items(unread)).toHaveLength(12)
    await press('Show less')
    expect(items(unread)).toHaveLength(5)
  })

  it('a field is turned off and on again, and not while the epic is read', async () => {
    await view()
    const field = (): HTMLButtonElement => screen.getByRole('checkbox', { name: /^Acceptance criteria/u })
    await press(/^Acceptance criteria/u, 'checkbox')
    expect(sent('jira.field')).toEqual([{ ...ONE, field: 'customfield_10100', on: false }])
    expect(field().getAttribute('aria-checked')).toBe('false')
    await press(/^Acceptance criteria/u, 'checkbox')
    expect(sent('jira.field').at(-1)).toEqual({ ...ONE, field: 'customfield_10100', on: true })
    expect(field().getAttribute('aria-checked')).toBe('true')
    await emit('jira.readingChanged', { projectId: SHOP, readings: [reading()] })
    expect(field().disabled).toBe(true)
  })

  it('a change in main, as after a choice of stories or in another window, is shown at once and after the view was hidden', async () => {
    await view()
    expect(items(block())[0]).toBe('3 descriptions')
    epic = epicWith({ descriptions: 2 })
    await emit('jira.changed', { projectId: 'docs-0000000b' })
    expect(items(block())[0]).toBe('3 descriptions')
    const asked = sent('jira.triage').length
    await emit('jira.changed', { projectId: SHOP })
    await waitFor(() => expect(items(block())[0]).toBe('2 descriptions'))
    expect(sent('jira.show')).toEqual([ONE])
    // The epic may say something by now where there was nothing: Triage is asked about anew.
    await waitFor(() => expect(sent('jira.triage').length).toBeGreaterThan(asked))

    await show(false)
    epic = epicWith({ descriptions: 1 })
    await emit('jira.changed', { projectId: SHOP })
    await show(true)
    await waitFor(() => expect(items(block())[0]).toBe('1 description'))
  })

  it('Unlink says that the pages go too', async () => {
    await view()
    await press('Unlink')
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem').map((item) => item.textContent)).toContain('their comments and the pages of Confluence they link to')
  })
})

describe('more stories than Scoping takes', () => {
  beforeEach(() => {
    epic = epicWith({}, MANY)
  })
  const group = (): HTMLElement => screen.getByRole('group', { name: '240 stories. Choose up to 100 for Scoping' })
  const boxes = (): HTMLButtonElement[] => within(group()).getAllByRole('checkbox')
  const picked = (): number => boxes().filter((box) => box.getAttribute('aria-checked') === 'true').length

  it('before Start work the view says that the person will choose', async () => {
    linked = false
    await view()
    expect(items(block())).toContain('Up to 100 of the 240 stories: you choose them after Start work')
    expect(screen.queryByRole('group', { name: /Choose up to/u })).toBeNull()
  })

  it('nothing begins without a choice, the 101st cannot be ticked, and Triage gets those that are', async () => {
    await view()
    expect(boxes()).toHaveLength(240)
    const begin = (): HTMLElement => screen.getByRole('button', { name: 'Triage' })
    expect(begin().getAttribute('aria-disabled')).toBe('true')
    await press('Triage')
    expect(sent('jira.chooseStories')).toEqual([])
    expect(sent('jira.triageStart')).toEqual([])

    await press('Take the first 100')
    expect(picked()).toBe(100)
    expect(within(group()).getByRole('status').textContent).toBe('100 of 100 chosen')
    expect(boxes()[100]?.disabled).toBe(true)
    await press(/^ST-102 /u, 'checkbox')
    expect(picked()).toBe(100)
    // One less, and another can be ticked in its place.
    await press(/^ST-2 /u, 'checkbox')
    await press(/^ST-102 /u, 'checkbox')
    expect(picked()).toBe(100)
    await press('Triage')
    expect(sent('jira.chooseStories')).toEqual([{ ...ONE, stories: MANY.slice(1, 101).map(({ id }) => id) }])
    // It goes on in parts, and says so.
    expect(screen.getByText('Reading the text of the epic, part 2 of 5. Each part takes up to five minutes.')).toBeTruthy()

    // The choice is still there after a Stop.
    await press('Stop')
    expect(picked()).toBe(100)
    await press('Clear')
    expect(picked()).toBe(0)
    expect(begin().getAttribute('aria-disabled')).toBe('true')
  })

  it('a chosen story that left the epic is neither counted nor sent, also when it leaves while the choice is on the screen', async () => {
    triage = { ...NO_TRIAGE, chosen: [...MANY.slice(0, 99).map(({ id }) => id), '99999'] }
    await view()
    const said = (): string | null => within(screen.getByRole('group', { name: /Choose up to 100/u })).getByRole('status').textContent
    expect([said(), picked()]).toEqual(['99 of 100 chosen', 99])
    epic = epicWith({}, MANY.slice(1))
    await emit('jira.changed', { projectId: SHOP })
    await waitFor(() => expect(said()).toBe('98 of 100 chosen'))
    await press('Triage')
    expect((sent('jira.chooseStories') as { stories: string[] }[])[0]?.stories).toEqual(MANY.slice(1, 99).map(({ id }) => id))
  })
})

describe('a text too long for one request', () => {
  const says = (text: string): boolean => screen.queryByText((_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes(text)) !== null

  it('how many requests it takes stands beside the button, before Start work and after it', async () => {
    epic = epicWith({ parts: 5 })
    linked = false
    await view()
    expect(says('Start work sends the text')).toBe(true)
    expect(says('Triage makes about 6 requests to the model')).toBe(true)
    cleanup()
    linked = true
    await view()
    expect(says('Triage makes about 6 requests to the model')).toBe(true)
    cleanup()
    epic = epicWith()
    await view()
    expect(says('Triage sends the text')).toBe(true)
    expect(says('requests to the model')).toBe(false)
  })

  it('more parts than Triage reads: the view says that the text is too long, and names no number of requests', async () => {
    epic = epicWith({ parts: 12 })
    await view()
    expect(says('the text is too long for Triage: it makes about 12 parts, and Triage reads 10 at most')).toBe(true)
    expect(says('requests to the model')).toBe(false)
  })

  it('ten parts are not too many', async () => {
    epic = epicWith({ parts: 10 })
    await view()
    expect(says('Triage makes about 11 requests to the model')).toBe(true)
    expect(says('too long for Triage')).toBe(false)
  })

  it('after a failure the view says what is not sent again', async () => {
    epic = epicWith({ parts: 5 })
    triage = { ...NO_TRIAGE, run: { kind: 'failed', message: 'overloaded', read: { parts: 3, of: 5 } } }
    await view()
    expect(says('3 of the 5 parts were read already, and are not sent again unless they changed.')).toBe(true)
  })

  it('of too many stories nothing says yet how many requests the chosen ones take', async () => {
    epic = epicWith({ parts: 9 }, MANY)
    await view()
    expect(says('Triage makes more than one request to the model')).toBe(true)
  })
})

describe('a long read', () => {
  const bar = (): HTMLElement => screen.getByRole('progressbar')

  it('says how far it is; Cancel leaves the epic on the screen, with Start work, and the focus in the view', async () => {
    linked = false
    await view()
    await press('Start work')
    // Until main has told of it.
    expect(screen.getByText('Reading the epic, its stories and comments…')).toBeTruthy()
    await emit('jira.readingChanged', { projectId: SHOP, readings: [reading({ at: 0, total: 0 })] })
    expect(bar().textContent).toBe('Reading ST-1…')
    await emit('jira.readingChanged', { projectId: SHOP, readings: [reading()] })
    expect([bar().textContent, bar().getAttribute('aria-valuenow'), bar().getAttribute('aria-valuemax')]).toEqual(['Reading 120 of 240 issues of ST-1', '120', '240'])
    expect(screen.queryByText('Reading the epic, its stories and comments…')).toBeNull()
    // Another Project's reads are not this one's.
    await emit('jira.readingChanged', { projectId: 'docs-0000000b', readings: [] })
    expect(bar()).toBeTruthy()

    screen.getByRole('button', { name: 'Cancel' }).focus()
    await press('Cancel')
    expect(sent('jira.cancel')).toEqual([ONE])
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Export of reports' }))
    await emit('jira.readingChanged', { projectId: SHOP, readings: [] })
    await finish(list(null))
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Start work' }).getAttribute('aria-disabled')).toBe('false')
  })

  it('one that began before the view was there, or in another window: it is shown, and there is no second Start work', async () => {
    linked = false
    readings = [reading({ what: 'pages', at: 2, total: 3 })]
    await view()
    expect(bar().textContent).toBe('Reading 2 of 3 pages of ST-1')
    expect(screen.getByRole('button', { name: 'Start work' }).getAttribute('aria-disabled')).toBe('true')
    await press('Start work')
    expect(sent('jira.startWork')).toEqual([])
    // Of another epic it holds nothing up here.
    await emit('jira.readingChanged', { projectId: SHOP, readings: [reading({ id: '10099', key: 'ST-9' })] })
    expect(bar().textContent).toBe('Reading 120 of 240 issues of ST-9')
    expect(screen.getByRole('button', { name: 'Start work' }).getAttribute('aria-disabled')).toBe('false')
  })
})
