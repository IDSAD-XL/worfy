// The group Open epics of the Jira view (worfy-jira tickets 17 and 21; src/renderer/jira/OpenEpics.tsx inside
// JiraView.tsx) over the answers of main, main a fake preload bridge that holds each answer until the test gives it: Mine, All
// and a search by words, when each is read, its rows, «Show more», an empty list, a failure, the keyboard, and answers that
// come after the person left. What Jira is
// asked is test/contract/jira-open-epics.test.ts. Every epic is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import type { OpenEpic, OpenEpics, OpenEpicsList, OpenEpicsNext } from '../../src/shared/jira/open-epics'
import type { TriageView } from '../../src/shared/jira/triage'
import type { JiraEpic } from '../../src/shared/jira/types'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const DOCS = 'docs-0000000b'
const NOW = Date.parse('2026-12-27T10:00:00Z')

const epic = (n: number, over: Partial<OpenEpic> = {}): OpenEpic => ({ id: String(40_000 + n), key: `OPS-${n}`, title: `Epic ${n}`, status: { name: 'To Do', category: 'new' }, updated: '2026-12-24T01:25:00.000Z', url: `https://example.atlassian.net/browse/OPS-${n}`, ...over })
const rowOf = ({ id, key, title, status, updated }: OpenEpic): JiraScreen['inWork'][number] => ({ id, key, title, status, updated, startedAt: '2026-12-27T09:00:00.000Z' })
const opened = (one: OpenEpic): JiraEpic => ({ ...one, type: 'Epic', epic: true, readAt: '2026-12-27T10:00:00.000Z', stories: [] })
const next = (page: string): OpenEpicsNext => ({ integrationId: 'jira', siteId: 'site', page })
const part = (rows: OpenEpic[], over: Partial<OpenEpics> = {}): OpenEpics => ({ state: { kind: 'ready' }, first: true, rows, next: null, ...over })
const screenOf = (over: Partial<JiraScreen> = {}): JiraScreen => ({ state: { kind: 'ready' }, inWork: [], newer: 0, epic: null, ...over })
const failed = (over: Record<string, unknown> = {}): OpenEpics => part([], { first: false, state: { kind: 'failed', message: 'Jira is not reachable. Check the network, then try again.', ...over } as OpenEpics['state'] })
/** What main says while it keeps a pause of before. */
const PAUSED = screenOf({ state: { kind: 'failed', message: 'Jira was not reachable.', cause: 'unreachable', kept: true } })
const NO_TRIAGE: TriageView = { goes: { kind: 'masked' }, run: null, result: null, notNow: null }

interface Read {
  projectId: string
  list: OpenEpicsList
  after: OpenEpicsNext | null
  /** Answers it; a text: the call itself failed. */
  give: (answer: OpenEpics | string) => Promise<void>
}
/** Every read of the list, in the order it was asked for. */
let reads: Read[]
let calls: { channel: string; input: unknown }[]
let answers: Record<string, unknown>
let activeId: string
let revision: number
let listened: MockInstance<typeof window.addEventListener>

beforeAll(async () => {
  await import('../../src/renderer/jira/JiraView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  listened = vi.spyOn(window, 'addEventListener')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  reads = []
  calls = []
  answers = { 'jira.list': screenOf(), 'jira.triage': NO_TRIAGE, 'jira.triageOff': { reason: null } }
  activeId = SHOP
  revision = 1
  const reply = (channel: string, input: unknown): Promise<IpcResult<unknown>> => {
    if (channel === 'jira.openEpics') {
      return new Promise((resolve) => {
        const give = (answer: OpenEpics | string): Promise<void> => act(async () => resolve(typeof answer === 'string' ? { ok: false, error: answer } : { ok: true, value: structuredClone(answer) }))
        reads.push({ ...(input as Pick<Read, 'projectId' | 'list' | 'after'>), give })
      })
    }
    if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [SHOP, DOCS].map((id) => ({ id, name: id, path: `/projects/${id}`, branch: 'main' })), activeId, revision } })
    const value = answers[channel]
    return Promise.resolve(value === undefined ? { ok: false, error: 'not in this test' } : { ok: true, value: structuredClone(value) })
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return (await reply(channel, input)) as never
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})
afterEach(() => {
  cleanup()
  // useProjects.ts listens as long as its window lives. The page outlives a test here, and each listener would hold all modules of its test.
  for (const [type, listener] of listened.mock.calls) if (type === 'focus') window.removeEventListener(type, listener)
  listened.mockRestore()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const group = (): HTMLElement => screen.getByRole('region', { name: 'Open epics' })
const button = (name: string | RegExp, inside = group()): HTMLElement => within(inside).getByRole('button', { name })
const press = (which: HTMLElement): Promise<void> =>
  act(async () => {
    which.focus()
    fireEvent.click(which)
  })
const keys = (): string[] => within(group()).queryAllByRole('listitem').map((item) => /OPS-\d+/u.exec(item.textContent ?? '')?.[0] ?? '')
const switchTo = async (id: string): Promise<void> => {
  activeId = id
  revision += 1
  await act(async () => window.dispatchEvent(new Event('focus')))
}

/** The view, with its first read of the list still under way. */
async function view(): Promise<(shown: boolean) => Promise<void>> {
  const { JiraView } = await import('../../src/renderer/jira/JiraView')
  const rendered = render(<JiraView shown />)
  await waitFor(() => expect(reads).toHaveLength(1))
  return (shown) => act(async () => rendered.rerender(<JiraView shown={shown} />))
}

describe('the list', () => {
  it('while it is read the group says so, and the field, In work and the epic on the right are there', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(9))] })
    answers['jira.show'] = screenOf({ inWork: [rowOf(epic(9))], epic: opened(epic(9)) })
    await view()
    expect(within(group()).getByTestId('jira-epics-reading')).toBeTruthy()
    expect(group().getAttribute('aria-busy')).toBe('true')
    expect(button('Refresh').getAttribute('aria-disabled')).toBe('true')
    expect(within(group()).queryByText(/no open epic/iu)).toBeNull()
    await press(screen.getByRole('button', { name: /^Epic 9/u }))
    expect(screen.getByRole('heading', { name: 'Epic 9' })).toBeTruthy()
    await reads[0]!.give(part([epic(1)]))
    expect(within(group()).queryByTestId('jira-epics-reading')).toBeNull()
    expect(within(group()).queryByRole('status')).toBeNull()
    expect(group().getAttribute('aria-busy')).toBe('false')
    expect(screen.getByRole('heading', { name: 'Epic 9' })).toBeTruthy()
    // Read again, the rows stay and the head says so.
    await press(button('Refresh'))
    expect([within(group()).getByRole('status').textContent, keys()]).toEqual(['Reading…', ['OPS-1']])
    expect(within(group()).queryByTestId('jira-epics-reading')).toBeNull()
  })

  it('a row has the title, the key, the status of the team and the time; a press opens the epic by its address, as the field does', async () => {
    answers['jira.open'] = screenOf({ epic: opened(epic(2)) })
    await view()
    await reads[0]!.give(part([epic(1, { status: { name: 'Na review', category: 'indeterminate' } }), epic(2)]))
    expect(within(group()).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Epic 1OPS-1Na reviewchanged 3d ago', 'Epic 2OPS-2To Dochanged 3d ago'])
    await press(button(/Epic 2/u))
    expect(sent('jira.open')).toEqual([{ projectId: SHOP, ref: 'https://example.atlassian.net/browse/OPS-2' }])
    expect(screen.getByRole('heading', { name: 'Epic 2' })).toBeTruthy()
    expect([button(/Epic 1/u), button(/Epic 2/u)].map((each) => each.getAttribute('aria-current'))).toEqual(['false', 'true'])
    // Every row and command is a button of the page: Tab goes over them in the order they stand. The switch is one stop for both of its own.
    const own = within(within(group()).getByRole('group', { name: 'Whose epics' })).getAllByRole('button')
    expect(within(group()).getAllByRole('button').filter((each) => !own.includes(each)).every((each) => each instanceof HTMLButtonElement && each.tabIndex === 0)).toBe(true)
  })

  it('an epic In work is not in it, and one that work starts on leaves it', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(1))] })
    answers['jira.open'] = screenOf({ inWork: [rowOf(epic(1))], epic: opened(epic(2)) })
    answers['jira.startWork'] = screenOf({ inWork: [rowOf(epic(2)), rowOf(epic(1))], epic: opened(epic(2)) })
    await view()
    await reads[0]!.give(part([epic(1), epic(2), epic(3)]))
    expect(keys()).toEqual(['OPS-2', 'OPS-3'])
    await press(button(/Epic 2/u))
    await press(screen.getByRole('button', { name: 'Start work' }))
    expect(keys()).toEqual(['OPS-3'])
    expect(reads).toHaveLength(1)
  })

  it('an epic closed since the list was read opens, and leaves the list; the focus goes to its name', async () => {
    answers['jira.open'] = screenOf({ epic: opened(epic(1, { status: { name: 'Shipped', category: 'done' } })) })
    await view()
    await reads[0]!.give(part([epic(1), epic(2)]))
    // The focus is in the group when this answer comes, and stays there: nothing of it may be left for the press below.
    await press(button('Refresh'))
    await reads[1]!.give(part([epic(1), epic(2)]))
    expect(document.activeElement).toBe(button('Refresh'))
    await press(button(/Epic 1/u))
    expect(keys()).toEqual(['OPS-2'])
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Epic 1' }))
  })

  it('no open epic, and none that is not In work, are said in words', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(1))] })
    await view()
    await reads[0]!.give(part([]))
    expect(within(group()).getByText('No open epic has work assigned to you.')).toBeTruthy()
    await press(button('Refresh'))
    await reads[1]!.give(part([epic(1)]))
    expect(within(group()).getByText('Every open epic with work assigned to you is In work already.')).toBeTruthy()
    expect(keys()).toEqual([])
  })
})

describe('when it is read', () => {
  it('as the view opens and by «Refresh»; not when the window comes back, and not twice at once', async () => {
    const show = await view()
    await show(false)
    await show(true)
    expect(reads).toHaveLength(1)
    await reads[0]!.give(part([epic(1)]))
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(reads).toHaveLength(1)

    await show(false)
    await show(true)
    expect(reads).toHaveLength(2)
    // What was read before stays until the new list is there.
    expect(keys()).toEqual(['OPS-1'])
    await reads[1]!.give(part([epic(2)]))
    expect(keys()).toEqual(['OPS-2'])
    await press(button('Refresh'))
    expect(reads.map(({ after }) => after)).toEqual([null, null, null])
  })

  it('without the Integration there is no group and no call; it is read once the Integration is on', async () => {
    answers['jira.list'] = screenOf({ state: { kind: 'no-integration' } })
    const { JiraView } = await import('../../src/renderer/jira/JiraView')
    render(<JiraView shown />)
    await waitFor(() => expect(screen.getByText(/needs the Integration/u)).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Open epics' })).toBeNull()
    expect(reads).toEqual([])
    answers['jira.list'] = screenOf()
    await act(async () => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(reads).toHaveLength(1))
  })

  it('a pause from before that Jira`s answer has ended goes from the right side too', async () => {
    answers['jira.list'] = screenOf({ state: { kind: 'failed', message: 'Jira was not reachable.', cause: 'unreachable', kept: true } })
    await view()
    expect(screen.getByText('Jira was not reachable.')).toBeTruthy()
    answers['jira.list'] = screenOf()
    await reads[0]!.give(part([epic(1)]))
    await waitFor(() => expect(screen.queryByText('Jira was not reachable.')).toBeNull())
  })

  it.each<[string, (show: (shown: boolean) => Promise<void>) => Promise<void>]>([
    [
      'the person came back to the view',
      async (show) => {
        await show(false)
        answers['jira.list'] = PAUSED
        await show(true)
      },
    ],
    [
      '«Try again»',
      async () => {
        await press(button('Try again'))
        answers['jira.list'] = PAUSED
        await act(async () => window.dispatchEvent(new Event('focus')))
      },
    ],
  ])('a pause the right side shows only after the read began goes with its answer: %s', async (_name, again) => {
    const show = await view()
    await reads[0]!.give(failed({ cause: 'unreachable' }))
    await again(show)
    expect(reads).toHaveLength(2)
    expect(screen.getByText('Jira was not reachable.')).toBeTruthy()
    answers['jira.list'] = screenOf()
    await reads[1]!.give(part([epic(1)]))
    await waitFor(() => expect(screen.queryByText('Jira was not reachable.')).toBeNull())
    expect(keys()).toEqual(['OPS-1'])
  })

  it('a list that failed is read once more when the first Start work has chosen the site; a good one is not', async () => {
    const start = async (one: OpenEpic, inWork: OpenEpic[]): Promise<void> => {
      answers['jira.open'] = screenOf({ inWork: inWork.slice(1).map(rowOf), epic: opened(one) })
      answers['jira.startWork'] = screenOf({ inWork: inWork.map(rowOf), epic: opened(one) })
      fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: one.key } })
      await press(screen.getByRole('button', { name: 'Open' }))
      await press(screen.getByRole('button', { name: 'Start work' }))
    }
    await view()
    await reads[0]!.give(failed({ message: 'This sign-in reaches several Jira sites.' }))
    await start(epic(7), [epic(7)])
    expect(reads.map(({ after }) => after)).toEqual([null, null])
    await reads[1]!.give(failed({ message: 'This sign-in reaches several Jira sites.' }))
    await start(epic(8), [epic(8), epic(7)])
    expect(reads).toHaveLength(2)

    cleanup()
    reads = []
    answers['jira.list'] = screenOf()
    await view()
    await reads[0]!.give(part([epic(1)]))
    await start(epic(7), [epic(7)])
    expect(reads).toHaveLength(1)
  })
})

describe('the site of the Project', () => {
  /** An epic of the second site of the sign-in. */
  const second = (n: number): OpenEpic => epic(n, { url: `https://second.example.com/browse/OPS-${n}` })
  /** Opens `one` by its address and starts work on it, beside the epics that are In work already. */
  const startWork = async (one: OpenEpic, before: OpenEpic[] = []): Promise<void> => {
    answers['jira.open'] = screenOf({ inWork: before.map(rowOf), epic: opened(one) })
    answers['jira.startWork'] = screenOf({ inWork: [one, ...before].map(rowOf), epic: opened(one) })
    fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: one.url } })
    await press(screen.getByRole('button', { name: 'Open' }))
    answers['jira.list'] = screenOf({ inWork: [one, ...before].map(rowOf) })
    await press(screen.getByRole('button', { name: 'Start work' }))
  }

  it('the first Start work on another site takes the list of the old one away at once, and reads the new one', async () => {
    await view()
    await reads[0]!.give(part([epic(1), epic(2)], { next: next('b') }))
    await startWork(second(7))
    expect(keys()).toEqual([])
    expect(within(group()).queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(within(group()).queryByText(/no open epic/iu)).toBeNull()
    expect(reads.map(({ after }) => after)).toEqual([null, null])
    // Neither does a failure bring it back.
    await reads[1]!.give(failed({ cause: 'unreachable' }))
    expect(keys()).toEqual([])
    await press(button('Try again'))
    await reads[2]!.give(part([second(8), second(7)]))
    expect(keys()).toEqual(['OPS-8'])
    await startWork(second(9), [second(7)])
    expect(reads).toHaveLength(3)
  })

  it('also a list that stopped half-way, and one of the old site that had no epic', async () => {
    await view()
    await reads[0]!.give({ ...failed({ cause: 'unreachable' }), first: true, rows: [epic(1)], next: next('b') })
    await startWork(second(7))
    expect(keys()).toEqual([])
    expect(within(group()).queryByRole('alert')).toBeNull()
    expect(reads.map(({ after }) => after)).toEqual([null, null])

    cleanup()
    reads = []
    answers['jira.list'] = screenOf()
    await view()
    await reads[0]!.give(part([]))
    await startWork(second(7))
    expect(reads).toHaveLength(2)
  })

  /** Work on `inWork` began while the epic on the right, the first row of the list, was another one. */
  const startedBehind = async (inWork: JiraScreen['inWork'][number]): Promise<void> => {
    answers['jira.open'] = screenOf({ epic: opened(epic(1)) })
    await view()
    await reads[0]!.give(part([epic(1), epic(2), epic(7)]))
    await press(button(/Epic 1/u))
    answers['jira.list'] = screenOf({ inWork: [inWork] })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(screen.getByRole('heading', { name: 'Epic 1' })).toBeTruthy()
  }

  it('work that began behind another epic: its row in the list tells the site, and nothing is read', async () => {
    await startedBehind(rowOf(epic(7)))
    expect(keys()).toEqual(['OPS-1', 'OPS-2'])
    expect(reads).toHaveLength(1)
  })

  it.each([
    ['an epic that is not in the list', rowOf(second(8))],
    ['one that has only the number of a row', { ...rowOf(epic(7)), key: 'SEC-7' }],
  ])('work began on %s: the site is not known, the list is read anew, and its rows stay until it is there', async (_name, inWork) => {
    await startedBehind(inWork)
    expect(keys().slice(0, 2)).toEqual(['OPS-1', 'OPS-2'])
    expect(reads.map(({ after }) => after)).toEqual([null, null])
    await reads[1]!.give(failed({ cause: 'unreachable' }))
    expect(keys().slice(0, 2)).toEqual(['OPS-1', 'OPS-2'])
    await press(button('Try again'))
    await reads[2]!.give(part([second(9)]))
    expect(keys()).toEqual(['OPS-9'])
  })

  it('the epic of the other site has the number of a row, or the list has a row of each: the rows go all the same', async () => {
    await view()
    await reads[0]!.give(part([epic(7), epic(1)]))
    await startWork(second(7))
    expect(keys()).toEqual([])
    expect(reads).toHaveLength(2)

    cleanup()
    reads = []
    answers['jira.list'] = screenOf()
    await view()
    await reads[0]!.give(part([second(8), epic(1)]))
    await startWork(second(7))
    expect(keys()).toEqual([])
    expect(reads).toHaveLength(2)
  })

  it('while the list is read no second read starts: main turns to the new site itself', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button('Refresh'))
    await startWork(second(7))
    expect(keys()).toEqual([])
    expect(reads).toHaveLength(2)
    await reads[1]!.give(part([second(8)]))
    expect(keys()).toEqual(['OPS-8'])
  })

  it('a list with a next page that failed is not read anew by Start work on its site: «Try again» goes on with it', async () => {
    await view()
    await reads[0]!.give({ ...failed({ cause: 'unreachable' }), first: true, rows: [epic(1)], next: next('b') })
    await startWork(epic(7))
    expect(reads).toHaveLength(1)
    expect(keys()).toEqual(['OPS-1'])
    await press(button('Try again'))
    expect(reads[1]?.after).toEqual(next('b'))
  })

  it('Unlink of the last epic reads nothing, a list that failed neither', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(9))] })
    answers['jira.show'] = screenOf({ inWork: [rowOf(epic(9))], epic: opened(epic(9)) })
    answers['jira.unlink'] = screenOf()
    await view()
    await reads[0]!.give(failed())
    await press(screen.getByRole('button', { name: /^Epic 9/u }))
    await press(screen.getByRole('button', { name: 'Unlink' }))
    await press(within(screen.getByRole('dialog')).getByRole('button', { name: 'Unlink' }))
    expect(screen.getByText(/^No epic yet/u)).toBeTruthy()
    expect(reads).toHaveLength(1)
  })
})

describe('«Show more»', () => {
  it('asks for the next page and puts it under the list, an epic on both pages once; at the end the focus is on the first new row', async () => {
    await view()
    await reads[0]!.give(part([epic(5), epic(4)], { next: next('b') }))
    await press(button('Show more'))
    expect(reads[1]).toMatchObject({ projectId: SHOP, after: next('b') })
    // The button waits in its place, and a second press asks nothing.
    await press(button('Reading…'))
    expect(reads).toHaveLength(2)
    expect(within(group()).queryByRole('status')).toBeNull()
    await reads[1]!.give(part([epic(4), epic(3)], { first: false }))
    expect(keys()).toEqual(['OPS-5', 'OPS-4', 'OPS-3'])
    expect(within(group()).queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(document.activeElement).toBe(button(/Epic 3/u))
  })

  it('while a page brings nothing new it goes on by itself, five pages at the most', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(9))] })
    await view()
    await reads[0]!.give(part([epic(5)], { next: next('a') }))
    await press(button('Show more'))
    await reads[1]!.give(part([epic(5), epic(9)], { first: false, next: next('b') }))
    expect(reads[2]?.after).toEqual(next('b'))
    await reads[2]!.give(part([epic(4)], { first: false, next: next('c') }))
    expect(reads).toHaveLength(3)
    expect(keys()).toEqual(['OPS-5', 'OPS-4'])

    await press(button('Show more'))
    for (const page of ['d', 'e', 'f', 'g', 'h']) await reads.at(-1)!.give(part([], { first: false, next: next(page) }))
    expect(reads).toHaveLength(8)
    expect(button('Show more').getAttribute('aria-disabled')).toBe('false')
  })

  it('a page that fails leaves the list, says so under it, and «Try again» asks for the same page', async () => {
    await view()
    await reads[0]!.give(part([epic(5)], { next: next('b') }))
    await press(button('Show more'))
    await reads[1]!.give({ ...failed({ cause: 'unreachable' }), next: next('b') })
    const alert = within(group()).getByRole('alert')
    expect(alert.textContent).toContain('Jira is not reachable')
    expect(alert.compareDocumentPosition(button(/Epic 5/u))).toBe(Node.DOCUMENT_POSITION_PRECEDING)
    expect(within(group()).queryByRole('button', { name: 'Show more' })).toBeNull()
    await press(button('Try again'))
    expect(reads[2]?.after).toEqual(next('b'))
    await reads[2]!.give(part([epic(4)], { first: false }))
    expect(keys()).toEqual(['OPS-5', 'OPS-4'])
    expect(within(group()).queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(button(/Epic 4/u))
  })
})

describe('a failure', () => {
  it('is told in the group alone; an epic opens by its key, and «Try again» reads the list anew', async () => {
    answers['jira.open'] = screenOf({ epic: opened(epic(7)) })
    await view()
    await reads[0]!.give(failed())
    expect(within(group()).getByRole('alert').textContent).toContain('Jira is not reachable')
    expect(within(screen.getByRole('region', { name: 'Jira epic' })).queryByRole('alert')).toBeNull()
    expect(within(group()).queryByText(/no open epic/iu)).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: 'OPS-7' } })
    await press(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('heading', { name: 'Epic 7' })).toBeTruthy()

    await press(button('Try again'))
    expect(reads[1]).toMatchObject({ after: null })
    await reads[1]!.give(part([epic(1)]))
    expect(keys()).toEqual(['OPS-1'])
    expect(within(group()).queryByRole('alert')).toBeNull()
  })

  it('of «Refresh» leaves the rows that are there; a call main refused reads the same', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button('Refresh'))
    await reads[1]!.give('No handler')
    expect(within(group()).getByRole('alert').textContent).toContain('No handler')
    expect(keys()).toEqual(['OPS-1'])
  })

  it('an ended sign-in leads to the settings, and the list is read again when they close; what was asked before changes nothing', async () => {
    await view()
    await reads[0]!.give(failed({ cause: 'sign-in' }))
    let closed: () => void = () => undefined
    const { onOpenIntegrations } = await import('../../src/renderer/projects/open-integrations')
    const stop = onOpenIntegrations((_project, over) => (closed = over))
    await press(button('Sign in to Jira'))
    await press(button('Try again'))
    await act(async () => closed())
    expect(reads.map(({ after }) => after)).toEqual([null, null, null])
    await reads[2]!.give(part([epic(2)]))
    await reads[1]!.give(part([epic(1)]))
    expect(keys()).toEqual(['OPS-2'])
    stop()
  })
})

describe('the right side after a list that failed', () => {
  const right = (): HTMLElement => screen.getByRole('region', { name: 'Jira epic' })

  it.each([
    ['the sign-in ended', { message: 'The sign-in to Jira ended.', cause: 'sign-in' }],
    ['the tool is closed', { message: 'Jira does not let worfy use a tool.', cause: 'closed' }],
  ] as const)('%s: it says so too, the epic that is open stays, and a good list takes it away', async (_name, why) => {
    answers['jira.open'] = screenOf({ epic: opened(epic(1)) })
    await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button(/Epic 1/u))
    await press(button('Refresh'))
    answers['jira.list'] = screenOf({ state: { kind: 'failed', ...why, kept: true } })
    await reads[1]!.give(failed(why))
    const { message } = why
    expect(within(right()).getByText(message)).toBeTruthy()
    expect(within(group()).getByText(message)).toBeTruthy()
    expect(within(right()).getByRole('heading', { name: 'Epic 1' })).toBeTruthy()

    await press(button('Try again'))
    answers['jira.list'] = screenOf()
    await reads[2]!.give(part([epic(1)]))
    expect(screen.queryByText(message)).toBeNull()
  })

  it('the Integration went off meanwhile: the right side says it, and the group goes', async () => {
    await view()
    answers['jira.list'] = screenOf({ state: { kind: 'no-integration' } })
    await reads[0]!.give(part([], { first: false, state: { kind: 'no-integration' } }))
    expect(within(right()).getByText(/needs the Integration/u)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Open epics' })).toBeNull()
  })

  it.each(['Jira refused: Jira says no.', 'This sign-in reaches several Jira sites.'])('«%s» is about the list alone: the right side is not asked again', async (message) => {
    await view()
    const asked = sent('jira.list').length
    await reads[0]!.give(failed({ message }))
    expect(within(group()).getByText(message)).toBeTruthy()
    expect(sent('jira.list')).toHaveLength(asked)
  })

  it('Jira answers again and refuses the search: the pause on the right goes, and the group alone says why', async () => {
    answers['jira.list'] = PAUSED
    await view()
    expect(within(right()).getByText('Jira was not reachable.')).toBeTruthy()
    answers['jira.list'] = screenOf()
    await reads[0]!.give(failed({ message: 'Jira refused: Jira says no.' }))
    expect(within(right()).queryByText('Jira was not reachable.')).toBeNull()
    expect(within(group()).getByText('Jira refused: Jira says no.')).toBeTruthy()
  })

  it('a failure of its own, with its «Try again», is not taken by the one of the list', async () => {
    answers['jira.open'] = screenOf({ state: { kind: 'failed', message: 'OPS-7 was not found.', cause: 'not-found' } })
    await view()
    fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: 'OPS-7' } })
    await press(screen.getByRole('button', { name: 'Open' }))
    answers['jira.list'] = PAUSED
    await reads[0]!.give(failed({ cause: 'unreachable' }))
    expect(within(right()).getByText('OPS-7 was not found.')).toBeTruthy()
    expect(button('Try again', right())).toBeTruthy()
    expect(screen.queryByText('Jira was not reachable.')).toBeNull()
  })
})

describe('another Project', () => {
  it('has a list of its own, and the late answer about the one before is not in it', async () => {
    await view()
    await switchTo(DOCS)
    await waitFor(() => expect(reads).toHaveLength(2))
    expect(reads[1]?.projectId).toBe(DOCS)
    await reads[0]!.give(part([epic(1)], { next: next('b') }))
    expect(keys()).toEqual([])
    expect(reads).toHaveLength(2)
    await reads[1]!.give(part([epic(2)]))
    expect(keys()).toEqual(['OPS-2'])
  })

  it('a list whose pages brought nothing new asks for no more of them once the person left', async () => {
    await view()
    await switchTo(DOCS)
    await waitFor(() => expect(reads).toHaveLength(2))
    await reads[0]!.give(part([], { next: next('b') }))
    expect(reads).toHaveLength(2)
  })
})

describe('Mine, All and a search (worfy-jira ticket 21)', () => {
  const field = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Key, link or words' })
  const left = (): HTMLElement => screen.getByRole('region', { name: 'Jira epics' })
  const foundGroup = (words: string): HTMLElement => screen.getByRole('region', { name: `Found: “${words}”` })
  const type = (text: string): void => void fireEvent.change(field(), { target: { value: text } })
  /** Enter in the field, as a person does it. */
  const search = async (text: string): Promise<void> => {
    type(text)
    await act(async () => {
      field().focus()
      fireEvent.submit(field())
    })
  }
  const key = (name: string, on: Element = document.activeElement!): Promise<void> => act(async () => void fireEvent.keyDown(on, { key: name }))
  const lists = (): OpenEpicsList[] => reads.map(({ list }) => list)
  const rows = (inside: HTMLElement): string[] => within(inside).queryAllByRole('listitem').map((item) => /OPS-\d+/u.exec(item.textContent ?? '')?.[0] ?? '')
  const pressed = (): (string | null)[] => within(group()).getAllByRole('button', { pressed: true }).map((each) => each.textContent)

  it('Mine is there first; All is read when it is turned to, and neither is read again on the way back', async () => {
    await view()
    expect([lists(), pressed()]).toEqual([[{ kind: 'mine' }], ['Mine']])
    await reads[0]!.give(part([epic(1, { yours: 2 }), epic(2)]))
    expect(within(group()).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Epic 1OPS-1To Dochanged 3d ago2 of your issues', 'Epic 2OPS-2To Dochanged 3d ago'])
    await press(button('All'))
    expect([lists().at(-1), pressed(), keys()]).toEqual([{ kind: 'all' }, ['All'], []])
    expect(within(group()).getByTestId('jira-epics-reading')).toBeTruthy()
    await reads[1]!.give(part([epic(3), epic(2), epic(1)], { next: next('b') }))
    expect(keys()).toEqual(['OPS-3', 'OPS-2', 'OPS-1'])
    await press(button('Mine'))
    expect(keys()).toEqual(['OPS-1', 'OPS-2'])
    expect(within(group()).queryByRole('button', { name: 'Show more' })).toBeNull()
    await press(button('All'))
    expect(button('Show more')).toBeTruthy()
    expect(reads).toHaveLength(2)
    // «Refresh» and «Show more» are about the list that is on the screen.
    await press(button('Show more'))
    expect(reads[2]).toMatchObject({ list: { kind: 'all' }, after: next('b') })
  })

  it('an answer that comes after the person turned to the other list goes to its own', async () => {
    await view()
    await press(button('All'))
    await press(button('Mine'))
    await press(button('All'))
    expect(lists()).toEqual([{ kind: 'mine' }, { kind: 'all' }])
    await reads[0]!.give(part([epic(1)]))
    expect(keys()).toEqual([])
    expect(group().getAttribute('aria-busy')).toBe('true')
    await reads[1]!.give(part([epic(2)]))
    expect(keys()).toEqual(['OPS-2'])
    await press(button('Mine'))
    expect(keys()).toEqual(['OPS-1'])
  })

  it('the choice stays with the window: behind another view, and in another Project; a new window has Mine', async () => {
    const show = await view()
    await press(button('All'))
    await show(false)
    await show(true)
    expect(pressed()).toEqual(['All'])
    await switchTo(DOCS)
    await waitFor(() => expect(reads.at(-1)).toMatchObject({ projectId: DOCS, list: { kind: 'all' } }))
    expect(pressed()).toEqual(['All'])
    cleanup()
    reads = []
    await view()
    expect([lists(), pressed()]).toEqual([[{ kind: 'mine' }], ['Mine']])
  })

  it('the view opened again reads the list that is there, and the other one when it is turned to', async () => {
    const show = await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button('All'))
    await reads[1]!.give(part([epic(2)]))
    await show(false)
    await show(true)
    expect(lists().slice(2)).toEqual([{ kind: 'all' }])
    await reads[2]!.give(part([epic(3)]))
    await press(button('Mine'))
    // What it had stays until the new answer.
    expect([lists().slice(3), keys()]).toEqual([[{ kind: 'mine' }], ['OPS-1']])
  })

  it('an empty Mine says so and leads to All, with the focus on it; an empty All has no such button', async () => {
    await view()
    await reads[0]!.give(part([]))
    expect(within(group()).getByText('No open epic has work assigned to you.')).toBeTruthy()
    await press(button('Show all'))
    expect([lists().at(-1), pressed()]).toEqual([{ kind: 'all' }, ['All']])
    expect(document.activeElement).toBe(button('All'))
    await reads[1]!.give(part([]))
    expect(within(group()).getByText('Jira shows this sign-in no open epic. Any issue opens by its key.')).toBeTruthy()
    expect(within(group()).queryByRole('button', { name: 'Show all' })).toBeNull()
  })

  it('Mine of a person with more issues than worfy looks at says so, on every page, until a list without that comes', async () => {
    await view()
    await reads[0]!.give(part([epic(1)], { looked: 500, next: next('b') }))
    const says = (): HTMLElement | null => within(group()).queryByText(/your 500 newest open issues/u)
    expect(says()).toBeTruthy()
    await press(button('Show more'))
    await reads[1]!.give({ ...failed(), next: next('b') })
    expect(says()).toBeTruthy()
    await press(button('Refresh'))
    await reads[2]!.give(part([epic(1)]))
    expect(says()).toBeNull()
  })

  it('words are searched for on Enter alone, and what is found stands in place of the list; Clear brings the list back', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    type('export')
    expect(within(left()).getByRole('button', { name: 'Search' })).toBeTruthy()
    expect(reads).toHaveLength(1)
    await search('  Export "of" reports ')
    expect(reads[1]).toMatchObject({ projectId: SHOP, list: { kind: 'found', words: 'Export "of" reports' }, after: null })
    const inside = foundGroup('Export "of" reports')
    expect([rows(inside), within(inside).queryByRole('group', { name: 'Whose epics' })]).toEqual([[], null])
    await reads[1]!.give(part([epic(5), epic(1)], { next: next('b') }))
    expect(rows(inside)).toEqual(['OPS-5', 'OPS-1'])
    expect(sent('jira.open')).toEqual([])
    await press(button('Show more', inside))
    expect(reads[2]).toMatchObject({ list: { kind: 'found', words: 'Export "of" reports' }, after: next('b') })
    await reads[2]!.give(part([epic(4)], { first: false }))
    expect(rows(inside)).toEqual(['OPS-5', 'OPS-1', 'OPS-4'])
    await press(button('Clear', inside))
    expect([keys(), pressed(), field().value]).toEqual([['OPS-1'], ['Mine'], ''])
    expect(document.activeElement).toBe(field())
    expect(reads).toHaveLength(3)
  })

  it('the button «Search» does the same, whatever the switch says, and an epic In work is not in what is found', async () => {
    answers['jira.list'] = screenOf({ inWork: [rowOf(epic(9))] })
    await view()
    await press(button('All'))
    type('export')
    await press(within(left()).getByRole('button', { name: 'Search' }))
    expect(lists()).toEqual([{ kind: 'mine' }, { kind: 'all' }, { kind: 'found', words: 'export' }])
    await reads[2]!.give(part([epic(9)]))
    expect(within(foundGroup('export')).getByText('Every open epic with “export” in its title is In work already.')).toBeTruthy()
  })

  it('Esc clears the search from the field and from a row, but not in the middle of a word of an input method, and does nothing without a search', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    await search('export')
    await reads[1]!.give(part([epic(5)]))
    fireEvent.keyDown(field(), { key: 'Escape', isComposing: true })
    expect(foundGroup('export')).toBeTruthy()
    type('another')
    await key('Escape')
    // What was typed since is not lost.
    expect([keys(), field().value]).toEqual([['OPS-1'], 'another'])
    await key('Escape')
    expect(field().value).toBe('another')
    await search('export')
    await reads[2]!.give(part([epic(5)]))
    within(foundGroup('export')).getByRole('button', { name: /Epic 5/u }).focus()
    await key('Escape')
    expect(keys()).toEqual(['OPS-1'])
    expect(document.activeElement).toBe(field())
  })

  it('nothing found: it says what was searched for, and offers no «Show all»', async () => {
    await view()
    await search('Quarterly plan')
    await reads[1]!.give(part([]))
    const inside = foundGroup('Quarterly plan')
    expect(within(inside).getByText('Jira found no open epic by “Quarterly plan”. Try whole words: it does not look for small ones, such as “the” and “of”, alone.')).toBeTruthy()
    expect(within(inside).queryByRole('button', { name: 'Show all' })).toBeNull()
  })

  it('a late answer to one search is not under the words of the next, nor after Clear', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    await search('one')
    await search('two')
    await reads[1]!.give(part([epic(5)], { next: next('b') }))
    expect(rows(foundGroup('two'))).toEqual([])
    expect(foundGroup('two').getAttribute('aria-busy')).toBe('true')
    await reads[2]!.give(part([epic(6)]))
    expect(rows(foundGroup('two'))).toEqual(['OPS-6'])
    await search('three')
    expect(rows(foundGroup('three'))).toEqual([])
    await key('Escape')
    await reads[3]!.give(part([], { next: next('c') }))
    expect(reads).toHaveLength(4)
    expect(keys()).toEqual(['OPS-1'])
  })

  it.each<[string, OpenEpicsList, () => Promise<void>, () => HTMLElement]>([
    ['Mine', { kind: 'mine' }, async () => undefined, () => group()],
    ['All', { kind: 'all' }, () => press(button('All')), () => group()],
    ['a search', { kind: 'found', words: 'export' }, () => search('export'), () => foundGroup('export')],
  ])('a failure in %s is told there with «Try again», and the other lists do not have it', async (_name, list, turn, inside) => {
    await view()
    await turn()
    const read = reads.at(-1)!
    expect(read.list).toEqual(list)
    await read.give(failed())
    expect(within(inside()).getByRole('alert').textContent).toContain('Jira is not reachable')
    await press(button('Try again', inside()))
    expect(reads.at(-1)).toMatchObject({ list, after: null })
    await reads.at(-1)!.give(part([epic(3)]))
    expect(rows(inside())).toEqual(['OPS-3'])
    expect(within(left()).queryByRole('alert')).toBeNull()
  })

  it('a failure of All is not under Mine', async () => {
    await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button('All'))
    await reads[1]!.give(failed())
    await press(button('Mine'))
    expect(within(group()).queryByRole('alert')).toBeNull()
    expect(keys()).toEqual(['OPS-1'])
  })

  it('a key and an address open the epic from the same field while something is found, and the found stays', async () => {
    answers['jira.open'] = screenOf({ epic: opened(epic(7)) })
    await view()
    await search('export')
    await reads[1]!.give(part([epic(5), epic(7)]))
    type('ops-7')
    expect(within(left()).getByRole('button', { name: 'Open' })).toBeTruthy()
    await search('ops-7')
    await search(epic(7).url)
    expect(sent('jira.open')).toEqual([{ projectId: SHOP, ref: 'ops-7' }, { projectId: SHOP, ref: epic(7).url }])
    expect(reads).toHaveLength(2)
    expect(rows(foundGroup('export'))).toEqual(['OPS-5', 'OPS-7'])
  })

  it.each(['https://example.atlassian.net/wiki/spaces/OPS', 'example.atlassian.net/browse/OPS-1', 'ops-1'])('the button beside %s says Open, and beside words Search', async (text) => {
    await view()
    type(text)
    expect(within(left()).getByRole('button', { name: 'Open' })).toBeTruthy()
    type('ops one')
    expect(within(left()).getByRole('button', { name: 'Search' })).toBeTruthy()
  })

  it.each([
    'example.atlassian.net/browse/OPS-7',
    'jira.example.com:8443/jira/browse/OPS-7?focusedId=1',
    'jira:8443/browse/OPS-7',
    'example.atlassian.net/jira/software/projects/OPS/boards/1?selectedIssue=OPS-7',
    'example.atlassian.net/jira/software/projects/OPS/issues/OPS-7',
  ])('an address without https opens its issue: %s', async (text) => {
    answers['jira.open'] = screenOf({ epic: opened(epic(7)) })
    await view()
    await search(text)
    expect(sent('jira.open')).toEqual([{ projectId: SHOP, ref: `https://${text}` }])
    expect(reads).toHaveLength(1)
  })

  it.each([
    'Improve search/browse/filter',
    'search/browse/filter',
    'Node.js/React',
    'example.atlassian.net/wiki/spaces/OPS',
    'see example.atlassian.net/browse/OPS-1',
    'shop.example.com/cart is slow',
    "Fix the customer's v2.0 import: C++/Go re-write, ready to ship",
  ])('words with a slash among them are searched for: %s', async (text) => {
    await view()
    type(text)
    expect(within(left()).getByRole('button', { name: 'Search' })).toBeTruthy()
    await search(text)
    expect(lists()[1]).toEqual({ kind: 'found', words: text })
    expect(sent('jira.open')).toEqual([])
  })

  it('the same words again while they are read start no second read; after the answer they do, and the rows stay until it is there', async () => {
    await view()
    await search('export')
    await search('export')
    await search(' export ')
    expect(reads).toHaveLength(2)
    await reads[1]!.give(part([epic(5)]))
    expect(rows(foundGroup('export'))).toEqual(['OPS-5'])
    expect(reads).toHaveLength(2)
    await search('export')
    expect(reads).toHaveLength(3)
    expect(rows(foundGroup('export'))).toEqual(['OPS-5'])
    await reads[2]!.give(part([epic(6)]))
    expect(rows(foundGroup('export'))).toEqual(['OPS-6'])
  })

  it.each([
    ['https://example.atlassian.net/wiki/spaces/OPS', 'worfy finds no issue in this address.'],
    ['"*"', 'Type a key, such as PROJ-123, or words of the title of an epic'],
    ['w '.repeat(41), 'A search takes 40 words'],
  ])('%s is no search: the field says why, and nothing is asked', async (text, says) => {
    await view()
    await search(text)
    expect(within(left()).getByRole('alert').textContent).toContain(says)
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(reads).toHaveLength(1)
    await search('export')
    expect(within(left()).queryByRole('alert')).toBeNull()
    expect(reads).toHaveLength(2)
  })

  it('without the Integration the field says what a search needs', async () => {
    answers['jira.list'] = screenOf({ state: { kind: 'no-integration' } })
    const { JiraView } = await import('../../src/renderer/jira/JiraView')
    render(<JiraView shown />)
    await waitFor(() => expect(field()).toBeTruthy())
    await search('export')
    expect(within(left()).getByRole('alert').textContent).toContain('needs the Integration Jira and Confluence')
    expect(reads).toEqual([])
  })

  it('the settings closed: the list on the screen is read again at once, the other when it is turned to', async () => {
    await view()
    await reads[0]!.give(failed({ cause: 'sign-in' }))
    await press(button('All'))
    await reads[1]!.give(failed({ cause: 'sign-in' }))
    let closed: () => void = () => undefined
    const { onOpenIntegrations } = await import('../../src/renderer/projects/open-integrations')
    const stop = onOpenIntegrations((_project, over) => (closed = over))
    await press(button('Sign in to Jira'))
    await act(async () => closed())
    expect(lists().slice(2)).toEqual([{ kind: 'all' }])
    await press(button('Mine'))
    expect(lists().slice(3)).toEqual([{ kind: 'mine' }])
    stop()
  })

  it('the first Start work on another site takes the rows of the old one from every list', async () => {
    const other = epic(7, { url: 'https://second.example.com/browse/OPS-7' })
    answers['jira.open'] = screenOf({ epic: opened(other) })
    answers['jira.startWork'] = screenOf({ inWork: [rowOf(other)], epic: opened(other) })
    await view()
    await reads[0]!.give(part([epic(1)]))
    await press(button('All'))
    await reads[1]!.give(part([epic(2)]))
    await search(other.url)
    await press(screen.getByRole('button', { name: 'Start work' }))
    expect([keys(), lists().slice(2)]).toEqual([[], [{ kind: 'all' }]])
    await press(button('Mine'))
    expect([keys(), lists().slice(3)]).toEqual([[], [{ kind: 'mine' }]])
  })

  it('an epic closed since the lists were read leaves each of them', async () => {
    answers['jira.open'] = screenOf({ epic: opened(epic(1, { status: { name: 'Shipped', category: 'done' } })) })
    await view()
    await reads[0]!.give(part([epic(1), epic(2)]))
    await press(button('All'))
    await reads[1]!.give(part([epic(3), epic(1)]))
    await press(button(/Epic 1/u))
    expect(keys()).toEqual(['OPS-3'])
    await press(button('Mine'))
    expect(keys()).toEqual(['OPS-2'])
  })

  it('the keyboard: the switch is one stop, its arrows move the focus and Enter presses', async () => {
    await view()
    const [mine, all] = [button('Mine'), button('All')]
    await act(async () => mine.focus())
    await key('ArrowRight')
    expect(document.activeElement).toBe(all)
    expect(pressed()).toEqual(['Mine'])
    expect([mine.tabIndex, all.tabIndex]).toEqual([-1, 0])
  })
})
