// Which Jira the view is of (worfy-polish ticket 564, src/renderer/jira/JiraView.tsx, SiteChoice.tsx): the question whose
// Jira it is, and what goes when it is another one: the epic, the lists, and the words typed for the one before. Main is a
// fake preload bridge. Every issue and text is invented. Apart from jira-view.test.tsx, whose repeats fill the memory of a worker.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { JiraScreen, JiraSitePlace } from '../../src/shared/ipc/jira'
import type { OpenEpics } from '../../src/shared/jira/open-epics'
import type { TriageView } from '../../src/shared/jira/triage'
import type { JiraEpic } from '../../src/shared/jira/types'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const NOW = Date.parse('2026-12-27T10:00:00Z')

const row = (n: number, title: string, status = { name: 'To Do', category: 'new' }): JiraScreen['inWork'][number] => ({ id: String(10_055 + n), key: `ST-${n}`, title, status, updated: '2026-12-24T01:25:00.000Z', startedAt: '2026-12-27T08:00:00.000Z' })
const STORIES = [row(2, 'Download the orders report as CSV'), row(3, 'Download the orders report as PDF', { name: 'Shipped', category: 'done' })]
const EPIC: JiraEpic = { ...row(1, 'Export of reports'), type: 'Epic', epic: true, url: 'https://example.atlassian.net/browse/ST-1', readAt: '2026-12-27T09:00:00.000Z', stories: STORIES }
const answer = (over: Partial<JiraScreen> = {}): JiraScreen => ({ state: { kind: 'ready' }, inWork: [], newer: 0, epic: null, ...over })
/** Of an epic whose Triage has not begun; the part about Triage has tests of its own (jira-triage-view.test.tsx). */
const NO_TRIAGE: TriageView = { goes: { kind: 'masked' }, run: null, result: null, notNow: null }

/** The group Open epics has tests of its own (jira-open-epics-view.test.tsx): here it is empty. */
const NO_OPEN: OpenEpics = { state: { kind: 'ready' }, first: true, rows: [], next: null }

type Answer = JiraScreen | OpenEpics | { places: JiraSitePlace[] } | TriageView | { reason: string | null } | string | Promise<JiraScreen>
let calls: { channel: string; input: unknown }[]
let answers: Record<string, Answer | (() => Answer)>
let emit: (channel: string, payload: unknown) => void

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

beforeAll(async () => {
  await import('../../src/renderer/jira/JiraView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  calls = []
  answers = { 'jira.list': answer(), 'jira.openEpics': NO_OPEN, 'jira.triage': NO_TRIAGE, 'jira.triageOff': { reason: null } }
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const reply = async (channel: string): Promise<IpcResult<unknown>> => {
    const given = answers[channel]
    const own = await (typeof given === 'function' ? given() : given)
    if (typeof own === 'string') return { ok: false, error: own }
    if (own !== undefined) return { ok: true, value: structuredClone(own) }
    if (channel === 'projects.list') return { ok: true, value: { projects: [{ id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' }], activeId: SHOP, revision: 1 } }
    // Project settings asks for more than this test plays: a refusal draws as an error of its own.
    return { ok: false, error: 'not in this test' }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return (await reply(channel)) as never
    },
    on: (channel, handler) => {
      next += 1
      handlers.set(next, { channel, handler: handler as (payload: unknown) => void })
      return next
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

async function view(): Promise<void> {
  const { JiraView } = await import('../../src/renderer/jira/JiraView')
  render(<JiraView shown />)
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Jira' })).toBeTruthy())
}

const type = (text: string): void => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Key, link or words' }), { target: { value: text } })
}
const press = async (name: string, inside = screen.getByRole('region', { name: 'Jira epic' })): Promise<void> => {
  await act(async () => {
    fireEvent.click(within(inside).getByRole('button', { name }))
  })
}
const open = async (text: string): Promise<void> => {
  type(text)
  await press('Open', screen.getByRole('region', { name: 'Jira epics' }))
}
const rows = (): string[] => within(screen.getByRole('region', { name: 'Jira epics' })).queryAllByRole('listitem').map((item) => item.textContent ?? '')

describe('a Project that reaches several Jira sites (worfy-polish ticket 564)', () => {
  const ACME = { integrationId: 'i-acme', label: 'Acme', sites: [{ id: 'c-acme', name: 'example.atlassian.net' }], reason: null }
  const BIRCH = { integrationId: 'i-birch', label: 'Birch', sites: [{ id: 'c-birch', name: 'birch.atlassian.net' }], reason: null }
  const WANTED = answer({ state: { kind: 'choose-site' } })
  const chosen = (over: Partial<JiraScreen> = {}): JiraScreen => answer({ site: { integrationId: 'i-birch', id: 'c-birch', name: 'birch.atlassian.net' }, ...over })
  const radios = (): string[] => screen.getAllByRole('radio').map((radio) => radio.textContent ?? '')

  it('asks once which one is its own, reads no list before, and goes on with the answer', async () => {
    answers['jira.list'] = WANTED
    answers['jira.sites'] = { places: [ACME, BIRCH] }
    answers['jira.chooseSite'] = chosen()
    await view()
    await waitFor(() => expect(radios()).toEqual(['example.atlassian.netIntegration «Acme»', 'birch.atlassian.netIntegration «Birch»']))
    expect(sent('jira.openEpics')).toEqual([])
    // Nothing is picked for the person.
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'false'])
    await press('Use this site')
    expect(sent('jira.chooseSite')).toEqual([])
    fireEvent.click(screen.getByRole('radio', { name: /birch/u }))
    await press('Use this site')
    expect(sent('jira.chooseSite')).toEqual([{ projectId: SHOP, integrationId: 'i-birch', siteId: 'c-birch' }])
    await waitFor(() => expect(sent('jira.openEpics')).toHaveLength(1))
    expect(screen.queryByRole('radio')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
  })

  it('a key opened before the choice says to choose; a search is refused in the field', async () => {
    answers['jira.list'] = WANTED
    answers['jira.sites'] = { places: [ACME, BIRCH] }
    answers['jira.open'] = WANTED
    await view()
    await open('ST-1')
    expect(screen.getByRole('heading', { name: 'Which Jira is this Project’s?' })).toBeTruthy()
    type('export of reports')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    expect(screen.getByRole('alert').textContent).toBe('To search Jira, choose the Jira site of this Project first.')
  })

  it('an Integration that did not answer is named, the others can be chosen; a refusal is said, and Ask again asks', async () => {
    answers['jira.list'] = WANTED
    answers['jira.sites'] = { places: [{ ...ACME, sites: [], reason: 'Jira is not reachable.' }, BIRCH] }
    answers['jira.chooseSite'] = 'This sign-in does not reach that site any more.'
    await view()
    await waitFor(() => expect(radios()).toHaveLength(1))
    expect(screen.getByText(/«Acme» are not known\. Jira is not reachable\./u)).toBeTruthy()
    fireEvent.click(screen.getByRole('radio'))
    await press('Use this site')
    expect(screen.getByRole('alert').textContent).toContain('does not reach that site any more')
    answers['jira.sites'] = { places: [ACME, BIRCH] }
    await press('Ask again')
    await waitFor(() => expect(radios()).toHaveLength(2))
  })

  it('a sign-in found to reach several sites while the list is read brings the question', async () => {
    answers['jira.sites'] = { places: [ACME, BIRCH] }
    answers['jira.openEpics'] = { ...NO_OPEN, state: { kind: 'choose-site' } }
    let lists = 0
    answers['jira.list'] = () => (lists++ === 0 ? answer() : WANTED)
    await view()
    await waitFor(() => expect(radios()).toHaveLength(2))
  })

  it('another site chosen elsewhere takes away the epic and the lists of the one before', async () => {
    const theirs = { ...EPIC, ...row(7, 'Another open epic'), yours: 1 }
    answers['jira.list'] = answer({ site: { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' } })
    answers['jira.openEpics'] = { ...NO_OPEN, rows: [{ id: theirs.id, key: theirs.key, title: theirs.title, status: theirs.status, updated: theirs.updated, url: 'https://example.atlassian.net/browse/ST-7' }] }
    answers['jira.open'] = answer({ epic: EPIC, site: { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' } })
    await view()
    await open('ST-1')
    await waitFor(() => expect(rows().join()).toContain('Another open epic'))
    answers['jira.list'] = chosen()
    answers['jira.show'] = answer({ state: { kind: 'failed', message: 'worfy cannot read it.' } })
    answers['jira.openEpics'] = new Promise<JiraScreen>(() => undefined)
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Export of reports' })).toBeNull())
    expect(rows()).toEqual([])
  })

  it('words typed for one site are not asked of another one', async () => {
    const acme = { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' }
    answers['jira.list'] = answer({ site: acme })
    answers['jira.openEpics'] = NO_OPEN
    await view()
    type('Orders of Acme')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    const searches = () => sent('jira.openEpics').filter((input) => JSON.stringify(input).includes('Orders of Acme')).length
    await waitFor(() => expect(searches()).toBe(1))
    type('Orders of Acme, late')
    answers['jira.list'] = chosen()
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(''))
    expect(searches()).toBe(1)
  })

  const AT_ACME = { source: 'i-acme 1' }
  /** The person searched before anything said whose Jira it is, and typed on. */
  const searchedAt = async (first: Partial<JiraScreen>) => {
    answers['jira.list'] = answer(first)
    answers['jira.openEpics'] = NO_OPEN
    answers['jira.sites'] = { places: [ACME, BIRCH] }
    await view()
    type('Orders of Acme')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    const searches = () => sent('jira.openEpics').filter((input) => JSON.stringify(input).includes('Orders of Acme'))
    await waitFor(() => expect(searches()).toHaveLength(1))
    type('" = "')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    expect(screen.getByRole('alert')).toBeTruthy()
    return searches
  }
  const nothingTyped = (): void => {
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('region', { name: /Orders of Acme/u })).toBeNull()
  }

  it('words typed while the Project had one Jira are gone with the question whose Jira it is, and not asked of the one chosen', async () => {
    const searches = await searchedAt({})
    answers['jira.list'] = WANTED
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect(radios()).toHaveLength(2))
    nothingTyped()
    answers['jira.chooseSite'] = chosen()
    fireEvent.click(screen.getByRole('radio', { name: /birch/u }))
    await press('Use this site')
    await waitFor(() => expect(screen.queryByRole('radio')).toBeNull())
    nothingTyped()
    expect(searches()).toHaveLength(1)
  })

  it.each([
    { title: 'the Integration of the kept site is off, another one is on', before: { site: { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' }, place: { ...AT_ACME, siteId: 'c-acme' } }, after: { place: { source: 'i-birch 1' } } },
    { title: 'the same, and main does not say which', before: { site: { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' } }, after: {} },
    { title: 'one Integration in place of the other, no site kept', before: { place: AT_ACME }, after: { place: { source: 'i-birch 1' } } },
    { title: 'the site chosen elsewhere, the question not seen here', before: { place: AT_ACME }, after: { ...chosen(), place: { source: 'i-birch 1', siteId: 'c-birch' } } },
    { title: 'the Integration is off', before: { place: AT_ACME }, after: { state: { kind: 'no-integration' as const } } },
  ])('words are cleared: $title', async ({ before, after }) => {
    const searches = await searchedAt(before)
    answers['jira.list'] = answer(after)
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => nothingTyped())
    expect(searches()).toHaveLength(1)
  })

  it('a search main refuses, for the Jira is another one now: the view asks main again, and the words are gone', async () => {
    answers['jira.list'] = answer({ place: AT_ACME })
    answers['jira.openEpics'] = NO_OPEN
    await view()
    answers['jira.list'] = answer({ place: { source: 'i-birch 1' } })
    let searches = 0
    answers['jira.openEpics'] = () => (searches++ === 0 ? { ...NO_OPEN, state: { kind: 'failed', message: 'This Project works with another Jira now.' } } : NO_OPEN)
    type('Orders of Acme')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    await waitFor(() => nothingTyped())
  })

  it('words stay while it is the same Jira: a list read again, and the first Start work, which says its site', async () => {
    const searches = await searchedAt({ place: AT_ACME })
    expect(searches()[0]).toMatchObject({ list: { kind: 'found', words: 'Orders of Acme', place: AT_ACME } })
    for (const next of [{ place: AT_ACME }, { place: { ...AT_ACME, siteId: 'c-acme' }, site: { integrationId: 'i-acme', id: 'c-acme', name: 'example.atlassian.net' } }]) {
      answers['jira.list'] = answer(next)
      const asked = sent('jira.list').length
      await act(async () => emit('jira.changed', { projectId: SHOP }))
      await waitFor(() => expect(sent('jira.list').length).toBeGreaterThan(asked))
      expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('" = "')
      expect(screen.getByRole('region', { name: /Orders of Acme/u })).toBeTruthy()
    }
  })
})
