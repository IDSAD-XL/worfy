// The Jira view (worfy-jira ticket 01, src/renderer/jira/JiraView.tsx) over the answers of main (src/shared/ipc/jira.ts),
// main a fake preload bridge: without the Integration, in a window on a Linked machine, the field «Key, link or words», the group
// In work, the epic and its stories before and after Start work, the question before Unlink, a failure and «Try again».
// Every issue and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { JiraScreen, JiraSitePlace } from '../../src/shared/ipc/jira'
import type { OpenEpics } from '../../src/shared/jira/open-epics'
import type { TriageView } from '../../src/shared/jira/triage'
import type { JiraEpic } from '../../src/shared/jira/types'
import { research, result, triage } from '../fixtures/jira/scoping'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const DOCS = 'docs-0000000b'
const NOW = Date.parse('2026-12-27T10:00:00Z')
const LINKED = '33333333-3333-4333-8333-333333333333'

const row = (n: number, title: string, status = { name: 'To Do', category: 'new' }): JiraScreen['inWork'][number] => ({ id: String(10_055 + n), key: `ST-${n}`, title, status, updated: '2026-12-24T01:25:00.000Z', startedAt: '2026-12-27T08:00:00.000Z' })
const STORIES = [row(2, 'Download the orders report as CSV'), row(3, 'Download the orders report as PDF', { name: 'Shipped', category: 'done' })]
const EPIC: JiraEpic = { ...row(1, 'Export of reports'), type: 'Epic', epic: true, url: 'https://example.atlassian.net/browse/ST-1', readAt: '2026-12-27T09:00:00.000Z', stories: STORIES }
const answer = (over: Partial<JiraScreen> = {}): JiraScreen => ({ state: { kind: 'ready' }, inWork: [], newer: 0, epic: null, ...over })
const LINKED_EPIC = answer({ inWork: [row(1, 'Export of reports')], epic: EPIC })

/** Of an epic whose Triage has not begun; the part about Triage has tests of its own (jira-triage-view.test.tsx). */
const NO_TRIAGE: TriageView = { goes: { kind: 'masked' }, run: null, result: null, notNow: null }

/** The group Open epics has tests of its own (jira-open-epics-view.test.tsx): here it is empty. */
const NO_OPEN: OpenEpics = { state: { kind: 'ready' }, first: true, rows: [], next: null }

type Answer = JiraScreen | OpenEpics | { places: JiraSitePlace[] } | TriageView | { reason: string | null } | string | Promise<JiraScreen>
/** The answers of a channel that depend on the epic it is asked about. */
type ByEpic = (id: string) => Answer
let calls: { channel: string; input: unknown }[]
let answers: Record<string, Answer | ByEpic>
let emit: (channel: string, payload: unknown) => void
let activeId: string | null
let revision: number

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const jiraCalls = (): string[] => calls.filter((call) => call.channel.startsWith('jira.')).map((call) => call.channel)

beforeAll(async () => {
  await import('../../src/renderer/jira/JiraView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  calls = []
  answers = { 'jira.list': answer(), 'jira.openEpics': NO_OPEN, 'jira.triage': NO_TRIAGE, 'jira.triageOff': { reason: null } }
  activeId = SHOP
  revision = 1
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const reply = async (channel: string, input: unknown): Promise<IpcResult<unknown>> => {
    const given = answers[channel]
    const own = await (typeof given === 'function' ? given((input as { id: string }).id) : given)
    if (typeof own === 'string') return { ok: false, error: own }
    if (own !== undefined) return { ok: true, value: structuredClone(own) }
    if (channel === 'projects.list') return { ok: true, value: { projects: [{ id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' }, { id: DOCS, name: 'docs', path: '/projects/docs', branch: 'main' }], activeId, revision } }
    if (channel === 'linked.state') return { ok: true, value: { revision: 1, machines: [{ id: LINKED, online: true, sharing: 'yes', readOnly: false, epoch: 1 }] } }
    // Project settings asks for more than this test plays: a refusal draws as an error of its own.
    return { ok: false, error: 'not in this test' }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      if (channel === 'linked.invoke') return { ok: true, value: await reply((input as { channel: string }).channel, null) }
      calls.push({ channel, input })
      return (await reply(channel, input)) as never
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
  window.history.replaceState(null, '', '/')
})

async function view(): Promise<(shown: boolean) => void> {
  const { JiraView } = await import('../../src/renderer/jira/JiraView')
  const rendered = render(<JiraView shown />)
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Jira' })).toBeTruthy())
  return (shown) => rendered.rerender(<JiraView shown={shown} />)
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
const pressRow = async (name: RegExp): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}
const button = (name: string): HTMLElement => within(screen.getByRole('region', { name: 'Jira epic' })).getByRole('button', { name })
const FAILED = answer({ state: { kind: 'failed', message: 'Jira is not reachable: it did not answer in time.' } })
/** Answers of `channel` wait from now on; the returned function gives one to all that wait. */
const hold = (channel: string): ((value: JiraScreen) => Promise<void>) => {
  let give: (value: JiraScreen) => void = () => undefined
  answers[channel] = new Promise<JiraScreen>((resolve) => (give = resolve))
  return (value) => act(async () => give(value))
}
/** The other Project becomes the active one, as the sidebar makes it. */
const switchTo = async (id: string): Promise<void> => {
  activeId = id
  revision += 1
  await act(async () => window.dispatchEvent(new Event('focus')))
}
const toasts = async (): Promise<string[]> => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map((toast) => toast.text)
const buttons = (): string[] => within(screen.getByRole('region', { name: 'Jira epic' })).queryAllByRole('button').map((button) => button.textContent ?? '')
const rows = (): string[] => within(screen.getByRole('region', { name: 'Jira epics' })).queryAllByRole('listitem').map((item) => item.textContent ?? '')

describe('where the view is closed', () => {
  it('in a window on a Linked machine it says so and calls no channel of Jira', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    await view()
    expect(screen.getByText(/Jira opens only on the machine of the Project for now/u)).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(jiraCalls()).toEqual([])
  })

  it('without an open Project it asks for one', async () => {
    activeId = null
    await view()
    expect(screen.getByText('Open a Project to see its Jira epics.')).toBeTruthy()
    expect(jiraCalls()).toEqual([])
  })

  it('without the Integration it leads to Project settings → Integrations; what is In work stays', async () => {
    answers['jira.list'] = answer({ state: { kind: 'no-integration' }, inWork: [row(1, 'Export of reports')] })
    await view()
    expect(screen.getByRole('status').textContent).toContain('this Project needs the Integration Jira and Confluence')
    expect(rows()).toHaveLength(1)
    const { ProjectWindows } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
    render(<ProjectWindows />)
    await press('Open Integrations')
    const settings = await screen.findByRole('dialog')
    expect(within(settings).getByRole('tab', { name: 'Integrations' }).getAttribute('aria-selected')).toBe('true')
    // Closed, the view asks again: the Integration may be on now.
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports')] })
    await act(async () => {
      fireEvent.keyDown(settings, { key: 'Escape' })
    })
    await waitFor(() => expect(screen.queryByText(/needs the Integration/u)).toBeNull())
  })
})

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

describe('an epic by its key', () => {
  it('shows its status, its stories in the words of the team, and Start work; there is no button of a later ticket', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    expect(screen.getByText(/No epic yet/u)).toBeTruthy()
    await open('  st-1 ')
    expect(sent('jira.open')).toEqual([{ projectId: SHOP, ref: 'st-1' }])
    expect(screen.getByRole('heading', { name: 'Export of reports' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Stories: 2, 1 closed' })).toBeTruthy()
    const stories = within(screen.getByRole('region', { name: 'Jira epic' })).getAllByRole('listitem')
    expect(stories.map((story) => story.textContent)).toEqual(['Download the orders report as CSVST-2To Dochanged 3d ago', 'Download the orders report as PDFST-3Shippedchanged 3d ago'])
    // «Closed» goes by the category of the status, whatever the team calls it.
    expect(stories.map((story) => story.querySelector('.w-chip--done') !== null)).toEqual([false, true])
    expect(buttons()).toEqual(['Open in Jira', 'Start work'])
    expect(document.body.textContent).not.toMatch(/research|plan\b/iu)
    await press('Open in Jira')
    expect(sent('shell.openExternal')).toEqual([{ url: EPIC.url }])
  })

  it('a text that is no key, no address and no word is refused in the field, without a call', async () => {
    await view()
    type('" = "')
    await press('Search', screen.getByRole('region', { name: 'Jira epics' }))
    expect(screen.getByRole('alert').textContent).toContain('Type a key, such as PROJ-123')
    expect(screen.getByRole('textbox').getAttribute('aria-invalid')).toBe('true')
    expect(sent('jira.open')).toEqual([])
    type('ST-1')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('an issue without anything under it is said to be no epic, and work may start on it', async () => {
    answers['jira.open'] = answer({ epic: { ...EPIC, type: 'Bug', epic: false, stories: [] } })
    await view()
    await open('ST-1')
    expect(screen.getByText('This issue is not an epic, and there is nothing under it.')).toBeTruthy()
    expect(buttons()).toContain('Start work')
  })
})

describe('Start work and Unlink', () => {
  const started = async (): Promise<void> => {
    answers['jira.open'] = answer({ epic: EPIC })
    answers['jira.startWork'] = LINKED_EPIC
    await view()
    await open('ST-1')
    await press('Start work')
  }

  it('after Start work the epic is In work, with the same stories and Unlink', async () => {
    await started()
    expect(sent('jira.startWork')).toEqual([{ projectId: SHOP, id: '10056', url: EPIC.url }])
    expect(rows()).toEqual(['Export of reportsST-1To Dochanged 3d ago'])
    expect(buttons()).toEqual(['Open in Jira', 'Unlink', 'Triage'])
    expect(screen.getByText('Download the orders report as CSV')).toBeTruthy()
  })

  it('Unlink first says what goes; Cancel deletes nothing', async () => {
    await started()
    await press('Unlink')
    const question = screen.getByRole('dialog', { name: 'Unlink ST-1?' })
    expect(within(question).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['its row In work', 'the texts of the epic and of its 2 stories, as last read from Jira', 'their comments', 'what Triage and Research found, your answers to their questions, and your «Not now» with its reason'])
    expect(question.textContent).toContain('Nothing changes in Jira.')
    await press('Cancel', question)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent('jira.unlink')).toEqual([])
    answers['jira.unlink'] = answer()
    await press('Unlink')
    await press('Unlink', screen.getByRole('dialog'))
    expect(sent('jira.unlink')).toEqual([{ projectId: SHOP, id: '10056' }])
    expect(rows()).toEqual([])
    expect(screen.queryByRole('heading', { name: 'Export of reports' })).toBeNull()
  })

  it('words the person did not save go with the epic when it leaves In work, and not when the list cannot be read', async () => {
    const { ownWordsOf, writeOwnWords } = await import('../../src/renderer/jira/own-words')
    const [here, there] = [{ projectId: SHOP, id: '10056' }, { projectId: DOCS, id: '10056' }]
    for (const one of [here, there]) writeOwnWords(one, 'q1', { text: 'Ten.', sent: false, writing: true })
    answers['jira.list'] = 'the disk is asleep'
    await view()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('the disk is asleep'))
    expect(ownWordsOf(here).q1?.text).toBe('Ten.')
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports')] })
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(ownWordsOf(here).q1?.text).toBe('Ten.')
    // Another window unlinked it.
    answers['jira.list'] = answer()
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect(rows()).toEqual([]))
    expect([ownWordsOf(here), ownWordsOf(there).q1?.text]).toEqual([{}, 'Ten.'])
  })

  it('words the person did not save go also when the epic was unlinked and begun anew while the view was hidden', async () => {
    const { ownWordsOf, writeOwnWords } = await import('../../src/renderer/jira/own-words')
    const [begun, other] = [{ projectId: SHOP, id: '10056' }, { projectId: SHOP, id: '10064' }]
    const both = [row(1, 'Export of reports'), row(9, 'Another epic')]
    answers['jira.list'] = answer({ inWork: both })
    const show = await view()
    await waitFor(() => expect(rows()).toHaveLength(2))
    for (const one of [begun, other]) writeOwnWords(one, 'q1', { text: 'Ten.', sent: false, writing: true })
    show(false)
    // The list has the epic each time it is read: only the time the work began tells the two apart.
    answers['jira.list'] = answer({ inWork: [{ ...both[0]!, startedAt: '2026-12-27T09:30:00.000Z' }, both[1]!] })
    const before = sent('jira.list').length
    show(true)
    await waitFor(() => expect(sent('jira.list').length).toBeGreaterThan(before))
    await waitFor(() => expect(ownWordsOf(begun)).toEqual({}))
    expect(ownWordsOf(other).q1?.text).toBe('Ten.')
    // The one of now is not begun anew each time the list is read.
    writeOwnWords(begun, 'q1', { text: 'Twenty.', sent: false, writing: true })
    answers['jira.list'] = answer({ inWork: [{ ...both[0]!, startedAt: '2026-12-27T09:30:00.000Z' }] })
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(ownWordsOf(begun).q1?.text).toBe('Twenty.')
  })

  it('a failed Start work leaves the epic on the screen, and «Try again» does it again', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    answers['jira.startWork'] = answer({ state: { kind: 'failed', message: 'Jira is not reachable: it did not answer in time.' } })
    await view()
    await open('ST-1')
    await press('Start work')
    expect(screen.getByRole('alert').textContent).toContain('Jira is not reachable')
    expect(buttons()).toEqual(['Try again', 'Open in Jira', 'Start work'])
    answers['jira.startWork'] = LINKED_EPIC
    await press('Try again')
    expect(sent('jira.startWork')).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(buttons()).toEqual(['Open in Jira', 'Unlink', 'Triage'])
  })
})

describe('a call that fails, or ends, after the person moved on', () => {
  const ANOTHER = { ...EPIC, ...row(9, 'Another epic') }

  it('Start work that fails while another epic is on the screen says so in a toast', async () => {
    answers['jira.list'] = answer({ inWork: [row(9, 'Another epic')] })
    answers['jira.open'] = answer({ inWork: [row(9, 'Another epic')], epic: EPIC })
    answers['jira.show'] = answer({ inWork: [row(9, 'Another epic')], epic: ANOTHER })
    await view()
    await open('ST-1')
    const give = hold('jira.startWork')
    await press('Start work')
    await pressRow(/Another epic/u)
    await give(FAILED)
    expect(await toasts()).toEqual(['Start work on ST-1 failed: Jira is not reachable: it did not answer in time.'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Another epic' })).toBeTruthy()
  })

  it('Start work and Unlink that fail after another Project was opened say so too; a read that fails does not', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    const start = hold('jira.startWork')
    await press('Start work')
    await switchTo(DOCS)
    expect(screen.queryByRole('heading', { name: 'Export of reports' })).toBeNull()
    await start(FAILED)
    expect(await toasts()).toEqual([expect.stringMatching(/^Start work on ST-1 failed: Jira is not reachable/u)])

    await switchTo(SHOP)
    answers['jira.open'] = LINKED_EPIC
    await open('ST-1')
    const unlink = hold('jira.unlink')
    await press('Unlink')
    await press('Unlink', screen.getByRole('dialog'))
    await switchTo(DOCS)
    await unlink(FAILED)
    expect(await toasts()).toHaveLength(2)
    expect((await toasts())[1]).toMatch(/^Unlink of ST-1 failed: /u)

    const read = hold('jira.open')
    await open('ST-2')
    await switchTo(SHOP)
    await read(FAILED)
    expect(await toasts()).toHaveLength(2)
  })

  it('Start work that fails while the person is on another view says so in a toast, and the view has the reason and «Try again»; the next try takes the toast away', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    const show = await view()
    await open('ST-1')
    const give = hold('jira.startWork')
    await press('Start work')
    show(false)
    await give(FAILED)
    const told = ['Start work on ST-1 failed: Jira is not reachable: it did not answer in time.']
    expect(await toasts()).toEqual(told)
    show(true)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Jira is not reachable'))
    expect(await toasts()).toEqual(told)
    const again = hold('jira.startWork')
    await press('Try again')
    expect(await toasts()).toEqual([])
    await again(LINKED_EPIC)
    expect(await toasts()).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Start work that succeeds late shows as a row In work, and what is on the screen stays', async () => {
    answers['jira.list'] = answer({ inWork: [row(9, 'Another epic')] })
    answers['jira.open'] = answer({ inWork: [row(9, 'Another epic')], epic: EPIC })
    answers['jira.show'] = answer({ inWork: [row(9, 'Another epic')], epic: ANOTHER })
    await view()
    await open('ST-1')
    const give = hold('jira.startWork')
    await press('Start work')
    await pressRow(/Another epic/u)
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports'), row(9, 'Another epic')] })
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await give(LINKED_EPIC)
    expect(rows()).toHaveLength(2)
    expect(screen.getByRole('heading', { level: 2, name: 'Another epic' })).toBeTruthy()
    expect(await toasts()).toEqual([])
  })

  it('another Project starts with a view of its own: Start work never goes to it with an epic of the one before', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    await switchTo(DOCS)
    await waitFor(() => expect(sent('jira.list')).toContainEqual({ projectId: DOCS }))
    expect(buttons()).toEqual([])
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('')
  })
})

describe('why Jira is not read, and what to press (worfy-jira ticket 04)', () => {
  const trouble = (over: Record<string, unknown>): JiraScreen => answer({ epic: EPIC, state: { kind: 'failed', message: 'Jira says no.', ...over } as JiraScreen['state'] })
  const openWith = async (over: Record<string, unknown>): Promise<void> => {
    answers['jira.open'] = trouble(over)
    await view()
    await open('ST-1')
  }

  it('an ended sign-in leads to the sign-in of Integrations, and no window opens by itself', async () => {
    await openWith({ cause: 'sign-in' })
    const { ProjectWindows } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
    render(<ProjectWindows />)
    expect(screen.queryByRole('dialog')).toBeNull()
    await press('Sign in to Jira')
    expect(within(await screen.findByRole('dialog')).getByRole('tab', { name: 'Integrations' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Export of reports', hidden: true })).toBeTruthy()
  })

  it('an unknown form: the report goes to the clipboard, and nowhere else', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }))
    try {
      await openWith({ cause: 'unknown-form', report: 'Tool: getJiraIssue' })
      const before = calls.length
      await press('Copy report')
      expect(writeText.mock.calls).toEqual([['Tool: getJiraIssue']])
      expect(await toasts()).toEqual([expect.stringContaining('The report is copied')])
      expect(calls).toHaveLength(before)
      writeText.mockRejectedValueOnce(new Error('denied'))
      await press('Copy report')
      expect((await toasts()).at(-1)).toContain('was not copied')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a limit: «Try again» waits for its time', async () => {
    await openWith({ cause: 'limit', until: new Date(NOW + 60_000).toISOString() })
    expect(button('Try again').getAttribute('aria-disabled')).toBe('true')
    await press('Try again')
    expect(sent('jira.open')).toHaveLength(1)
    cleanup()
    vi.setSystemTime(NOW + 60_000)
    await view()
    await open('ST-1')
    await press('Try again')
    expect(sent('jira.open')).toHaveLength(3)
  })

  it('a pause from before is a line with no «Try again», and goes when its time is over', async () => {
    answers['jira.list'] = trouble({ cause: 'limit', kept: true, until: new Date(NOW + 60_000).toISOString() })
    await view()
    // The list of open epics says «Reading…» until its answer is there.
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Jira says no.'))
    expect(screen.queryByRole('alert')).toBeNull()
    cleanup()
    vi.setSystemTime(NOW + 60_000)
    await view()
    expect(screen.queryByText('Jira says no.')).toBeNull()
  })

  it.each([
    ['sign-in', true],
    ['closed', true],
    ['unknown-form', true],
    ['limit', false],
    ['unreachable', false],
    ['not-found', false],
  ])('the list is read again and main holds no failure any more: the line of %s goes is %s', async (cause, goes) => {
    await openWith({ cause })
    // Still held: the line and its «Try again» stay as they are.
    answers['jira.list'] = trouble({ cause, kept: true, message: 'Jira said no.' })
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(screen.getByRole('alert').textContent).toContain('Jira says no.')
    answers['jira.list'] = answer({})
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(screen.queryByText('Jira says no.') === null).toBe(goes)
    expect(screen.getByRole('heading', { name: 'Export of reports' })).toBeTruthy()
  })
})

describe('what the agents may do in Jira (worfy-jira ticket 04)', () => {
  const lines = async (...access: { label: string; tools: string }[]): Promise<string> => {
    answers['jira.list'] = answer({ state: { kind: 'ready', access } as JiraScreen['state'] })
    await view()
    return screen.getByRole('note').textContent ?? ''
  }

  it('before the first Start work there is no line', async () => {
    await view()
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('Read only is said, with what it does not cover: a claude.ai connector and the person`s own servers', async () => {
    const text = await lines({ label: 'Jira', tools: 'read-only' })
    expect(text).toBe('Agents here can only read Jira. A claude.ai connector or your own MCP server is not limited by this.Open Integrations')
    expect(screen.getByRole('note').className).toContain('quiet')
    // The rest is in the tooltip of worfy, for the keyboard too.
    const said = 'The Integration «Jira» is set to Read only: the first Start work does it once. A Session started before that keeps its tools until a restart.'
    expect(button('Open Integrations').getAttribute('aria-description')).toBe(said)
    expect(button('Open Integrations').hasAttribute('title')).toBe(false)
    act(() => button('Open Integrations').focus())
    expect((await screen.findByRole('tooltip')).textContent).toBe(said)
  })

  it('All is a reminder that an agent can write', async () => {
    expect(await lines({ label: 'Jira', tools: 'all' })).toBe('Agents here can write into Jira: the Integration «Jira» is set to All tools. A claude.ai connector or your own MCP server is not limited either.Open Integrations')
    expect(screen.getByRole('note').className).not.toContain('quiet')
  })

  it.each([
    ['own-writes', false, 'Agents here can write into Jira: your list of tools of the Integration «Jira» has some that write.', null],
    ['own-reads', true, 'Agents here can only read Jira.', 'has your own list of tools, and none of them writes into Jira'],
    ['own-unknown', true, 'worfy does not know yet whether agents here can write into Jira by your list of tools.', 'Its service has not said yet which of them write'],
  ])('a list of the person`s own, %s: quiet is %s', async (tools, quiet, words, hint) => {
    const text = await lines({ label: 'Jira', tools })
    expect(text).toContain(words)
    expect(text).toContain('A claude.ai connector or your own MCP server is not limited')
    expect(screen.getByRole('note').className.includes('quiet')).toBe(quiet)
    const said = button('Open Integrations').getAttribute('aria-description')
    if (hint === null) expect(said).toBeNull()
    else expect(said).toContain(hint)
  })

  it('of several Integrations the line names those that write, and stays beside a failure', async () => {
    answers['jira.open'] = answer({ epic: EPIC, state: { kind: 'failed', message: 'Jira says no.', access: [{ label: 'Jira A', tools: 'read-only' }, { label: 'Jira B', tools: 'all' }, { label: 'Jira C', tools: 'own-writes' }] } })
    await view()
    await open('ST-1')
    expect(screen.getByRole('alert').textContent).toContain('Jira says no.')
    expect(screen.getByRole('note').textContent).toMatch(/^Agents here can write into Jira: the Integration «Jira B» is set to All tools, and your list of tools of the Integration «Jira C» has some that write\./u)
  })

  it('beside a failure that stays the line of the agents is still read again: the service said later which tools write', async () => {
    const access = (tools: string) => ({ access: [{ label: 'Jira', tools }] })
    answers['jira.startWork'] = answer({ epic: EPIC, state: { kind: 'failed', message: 'Jira does not answer.', cause: 'unreachable', ...access('own-unknown') } as JiraScreen['state'] })
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    await press('Start work')
    expect(screen.getByRole('note').textContent).toContain('worfy does not know yet')
    answers['jira.list'] = answer({ state: { kind: 'ready', ...access('own-writes') } as JiraScreen['state'] })
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(screen.getByRole('note').textContent).toContain('Agents here can write into Jira')
    expect(screen.getByRole('alert').textContent).toContain('Jira does not answer.')
    await press('Try again')
    expect(sent('jira.startWork')).toHaveLength(2)
  })
})

describe('a failed call', () => {
  it('Open that fails leaves the epic that was read, names both, and Start work is about the one shown', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    answers['jira.open'] = FAILED
    await open('ST-9')
    expect(screen.getByRole('alert').textContent).toContain('Jira is not reachable')
    expect(screen.getByText('ST-9 was not opened. Below is still ST-1.')).toBeTruthy()
    answers['jira.startWork'] = LINKED_EPIC
    await press('Start work')
    expect(sent('jira.startWork')).toEqual([{ projectId: SHOP, id: EPIC.id, url: EPIC.url }])
    expect(screen.queryByText(/was not opened/u)).toBeNull()
  })

  it('a call main refused, not Jira, reads the same', async () => {
    answers['jira.open'] = 'No handler'
    await view()
    await open('ST-1')
    expect(screen.getByRole('alert').textContent).toContain('No handler')
    expect(buttons()).toEqual(['Try again'])
    await press('Try again')
    expect(sent('jira.open')).toHaveLength(2)
  })

  it('Open and Start work without the Integration have failed: the view says what is off, what was read stays, and «Try again» is not left after a success', async () => {
    const OFF = answer({ state: { kind: 'no-integration' } })
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    answers['jira.open'] = OFF
    await open('ST-9')
    expect(screen.getByText(/needs the Integration/u)).toBeTruthy()
    expect(screen.getByText('ST-9 was not opened. Below is still ST-1.')).toBeTruthy()
    answers['jira.startWork'] = OFF
    await press('Start work')
    expect(screen.getByRole('heading', { name: 'Export of reports' })).toBeTruthy()
    expect(rows()).toEqual([])

    // The person moved on: the toast says the reason, which the answer has only as a state.
    const give = hold('jira.startWork')
    await press('Start work')
    await open('ST-1')
    await give(OFF)
    expect(await toasts()).toEqual(['Start work on ST-1 failed: the Integration Jira and Confluence is off in this Project.'])

    answers['jira.startWork'] = LINKED_EPIC
    await press('Start work')
    // «Try again» from now on is about the list: the call that failed before is not made again.
    answers['jira.list'] = 'the disk is busy'
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    const before = sent('jira.startWork').length + sent('jira.open').length
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports')] })
    await press('Try again')
    expect(sent('jira.startWork').length + sent('jira.open').length).toBe(before)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a page of Jira that does not open is told in a toast', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    answers['shell.openExternal'] = 'no browser'
    await view()
    await open('ST-1')
    await press('Open in Jira')
    expect(await toasts()).toEqual([expect.stringContaining('no browser')])
  })

  it('the line of a failure stays when the list is read again', async () => {
    answers['jira.open'] = FAILED
    await view()
    await open('ST-1')
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(screen.getByRole('alert').textContent).toContain('Jira is not reachable')
    answers['jira.open'] = answer({ epic: EPIC })
    await press('Try again')
    expect(sent('jira.open')).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('«Try again» after a list that failed reads the list, never the Unlink before it', async () => {
    answers['jira.open'] = LINKED_EPIC
    answers['jira.unlink'] = answer()
    await view()
    await open('ST-1')
    await press('Unlink')
    await press('Unlink', screen.getByRole('dialog'))
    answers['jira.list'] = 'the disk is busy'
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(screen.getByRole('alert').textContent).toContain('the disk is busy')
    answers['jira.list'] = answer({ inWork: [row(9, 'Another epic')] })
    await press('Try again')
    expect(sent('jira.unlink')).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(rows()).toHaveLength(1)
  })
})

describe('while a call runs', () => {
  it('Start work and Unlink take no second press, and the view says what is read', async () => {
    answers['jira.open'] = answer({ epic: EPIC })
    await view()
    await open('ST-1')
    const start = hold('jira.startWork')
    await press('Start work')
    expect(screen.getByRole('status').textContent).toBe('Reading the epic, its stories and comments…')
    expect(button('Start work').getAttribute('aria-disabled')).toBe('true')
    await press('Start work')
    expect(sent('jira.startWork')).toHaveLength(1)
    await start(LINKED_EPIC)
    expect(screen.queryByRole('status')).toBeNull()

    const unlink = hold('jira.unlink')
    await press('Unlink')
    await press('Unlink', screen.getByRole('dialog'))
    expect(button('Unlink').getAttribute('aria-disabled')).toBe('true')
    await press('Unlink')
    expect(screen.queryByRole('dialog')).toBeNull()
    await unlink(answer())
    expect(sent('jira.unlink')).toHaveLength(1)
  })

  it('a list asked for before the call and answered after it is not shown', async () => {
    await view()
    const list = hold('jira.list')
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    answers['jira.open'] = LINKED_EPIC
    await open('ST-1')
    await list(answer())
    expect(rows()).toHaveLength(1)
  })
})

describe('the focus and the window', () => {
  it('after Unlink the focus goes to the field, after «Try again» to the epic', async () => {
    answers['jira.open'] = FAILED
    await view()
    await open('ST-1')
    answers['jira.open'] = LINKED_EPIC
    button('Try again').focus()
    await press('Try again')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Export of reports' })))

    button('Unlink').focus()
    await press('Unlink')
    const unlink = hold('jira.unlink')
    await press('Unlink', screen.getByRole('dialog'))
    await waitFor(() => expect(document.activeElement).toBe(button('Unlink')))
    await unlink(answer())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')))
  })

  it('after «Try again» of a list that was not read the focus stays in the view', async () => {
    answers['jira.list'] = 'the disk is busy'
    await view()
    button('Try again').focus()
    answers['jira.list'] = answer()
    await press('Try again')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')))
  })

  it('an answer moves no focus that is elsewhere', async () => {
    answers['jira.open'] = LINKED_EPIC
    await view()
    screen.getByRole('textbox').focus()
    await open('ST-1')
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
  })

  it('the Integration turned on elsewhere: the line goes when the person comes back to the window', async () => {
    answers['jira.list'] = answer({ state: { kind: 'no-integration' } })
    const show = await view()
    expect(screen.getByText(/needs the Integration/u)).toBeTruthy()
    answers['jira.list'] = answer()
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(screen.queryByText(/needs the Integration/u)).toBeNull()
    show(false)
    const before = sent('jira.list').length
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(sent('jira.list')).toHaveLength(before)
  })
})

describe('the group In work', () => {
  it('a press shows the epic as it was last read, with no call to Jira', async () => {
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports')], newer: 1 })
    answers['jira.show'] = LINKED_EPIC
    await view()
    expect(screen.getByText(/1 more epic was written by a newer worfy/u)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export of reports/u }))
    })
    expect(sent('jira.show')).toEqual([{ projectId: SHOP, id: '10056' }])
    expect(screen.getByText(/read 1h ago/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Export of reports/u }).getAttribute('aria-current')).toBe('true')
    // The one call to Jira is the list of open epics, read as the view opened.
    expect(jiraCalls().filter((channel) => !['jira.list', 'jira.show', 'jira.triage', 'jira.triageOff', 'jira.readings'].includes(channel))).toEqual(['jira.openEpics'])
  })

  it('follows another window: an epic unlinked there offers Start work here; another Project changes nothing', async () => {
    answers['jira.list'] = answer({ inWork: [row(1, 'Export of reports')] })
    answers['jira.show'] = LINKED_EPIC
    const show = await view()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export of reports/u }))
    })
    answers['jira.list'] = answer()
    const before = sent('jira.list').length
    await act(async () => emit('jira.changed', { projectId: DOCS }))
    expect(sent('jira.list')).toHaveLength(before)
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(rows()).toEqual([])
    expect(buttons()).toEqual(['Open in Jira', 'Start work'])
    // Hidden, the view asks for nothing; shown again, it reads the list again.
    show(false)
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    expect(sent('jira.list')).toHaveLength(before + 1)
    await act(async () => show(true))
    expect(sent('jira.list')).toHaveLength(before + 2)
  })

  it('from one epic to another and back: one Research on the screen, of the epic that is shown, with the words that were not saved', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const both = [row(1, 'Export of reports'), row(9, 'Another epic')]
    // Beside the Triage stands «What the agents will get», of the same epic.
    const context = { descriptions: 1, comments: { given: 0, read: true }, long: [], pages: [], fields: [], unread: [] }
    const epics: Record<string, JiraEpic> = { '10056': { ...EPIC, context }, '10064': { ...EPIC, ...row(9, 'Another epic'), context } }
    answers['jira.list'] = answer({ inWork: both })
    answers['jira.show'] = (id) => answer({ inWork: both, epic: epics[id]! })
    answers['jira.triage'] = (id) => triage({ result: result({ research: research({ outcome: `Outcome of ${id}.` }) }) })
    await view()
    const section = (name: string): HTMLElement => screen.getByRole('region', { name })
    const go = async (name: RegExp, id: string): Promise<void> => {
      await pressRow(name)
      // Each is found once: getByRole fails on two.
      await waitFor(() => expect(section('Research').textContent).toContain(`Outcome of ${id}.`))
      expect(section('Triage')).toBeTruthy()
    }
    await go(/Export of reports/u, '10056')
    fireEvent.click(within(section('Decide')).getByRole('radio', { name: /^Other answer/u }))
    fireEvent.change(within(section('Decide')).getByRole('textbox'), { target: { value: 'Ten.' } })
    await go(/Another epic/u, '10064')
    expect(within(section('Decide')).queryByRole('textbox')).toBeNull()
    await act(async () => fireEvent.click(within(section('Research')).getByRole('button', { name: 'Research again' })))
    expect(sent('jira.researchAgain')).toEqual([{ projectId: SHOP, id: '10064' }])
    await go(/Export of reports/u, '10056')
    expect(within(section('Decide')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Ten.')
    expect(errors.mock.calls.map(([text]) => String(text)).filter((text) => text.includes('same key'))).toEqual([])
    errors.mockRestore()
  })

  it('another epic is opened while the one of before is asked for again: the late answer about that one does not put it back', async () => {
    const both = [row(1, 'Export of reports'), row(9, 'Another epic')]
    answers['jira.list'] = answer({ inWork: both })
    answers['jira.open'] = answer({ inWork: both, epic: EPIC })
    await view()
    await open('ST-1')
    const opened = hold('jira.open')
    await open('ST-9')
    // As main does it: the change is told first, then Open is answered, and only then the question the change led to.
    const shown = hold('jira.show')
    await act(async () => emit('jira.changed', { projectId: SHOP }))
    await opened(answer({ inWork: both, epic: { ...EPIC, ...row(9, 'Another epic') } }))
    expect(screen.getByRole('heading', { level: 2, name: 'Another epic' })).toBeTruthy()
    await shown(answer({ inWork: both, epic: EPIC }))
    expect(screen.getByRole('heading', { level: 2, name: 'Another epic' })).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2, name: 'Export of reports' })).toBeNull()
  })

  it('an answer that comes after a later one is not shown', async () => {
    let late: (screen: JiraScreen) => void = () => undefined
    answers['jira.open'] = new Promise<JiraScreen>((resolve) => (late = resolve))
    answers['jira.list'] = answer({ inWork: [row(9, 'Another epic')] })
    answers['jira.show'] = answer({ inWork: [row(9, 'Another epic')], epic: { ...EPIC, ...row(9, 'Another epic') } })
    await view()
    await open('ST-1')
    expect(screen.getByRole('status').textContent).toBe('Reading Jira…')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Another epic/u }))
    })
    await act(async () => late(answer({ epic: EPIC })))
    expect(screen.getByRole('heading', { level: 2, name: 'Another epic' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Export of reports' })).toBeNull()
  })
})
