// The Jira view (worfy-jira ticket 01, src/renderer/jira/JiraView.tsx) over the answers of main (src/shared/ipc/jira.ts),
// main a fake preload bridge: without the Integration, in a window on a Linked machine, the field «Key or link», the group
// In work, the epic and its stories before and after Start work, the question before Unlink, a failure and «Try again».
// Every issue and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import type { JiraEpic, JiraRow } from '../../src/shared/jira/types'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const NOW = Date.parse('2026-12-27T10:00:00Z')
const LINKED = '33333333-3333-4333-8333-333333333333'

const row = (n: number, title: string, status = { name: 'To Do', category: 'new' }): JiraRow => ({ id: String(10_055 + n), key: `ST-${n}`, title, status, updated: '2026-12-24T01:25:00.000Z' })
const STORIES = [row(2, 'Download the orders report as CSV'), row(3, 'Download the orders report as PDF', { name: 'Shipped', category: 'done' })]
const EPIC: JiraEpic = { ...row(1, 'Export of reports'), type: 'Epic', epic: true, url: 'https://example.atlassian.net/browse/ST-1', readAt: '2026-12-27T09:00:00.000Z', stories: STORIES }
const answer = (over: Partial<JiraScreen> = {}): JiraScreen => ({ state: { kind: 'ready' }, inWork: [], newer: 0, epic: null, ...over })
const LINKED_EPIC = answer({ inWork: [row(1, 'Export of reports')], epic: EPIC })

type Answer = JiraScreen | string | Promise<JiraScreen>
let calls: { channel: string; input: unknown }[]
let answers: Record<string, Answer>
let emit: (channel: string, payload: unknown) => void
let activeId: string | null

const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const jiraCalls = (): string[] => calls.filter((call) => call.channel.startsWith('jira.')).map((call) => call.channel)

beforeAll(async () => {
  await import('../../src/renderer/jira/JiraView')
}, ms(120_000))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  calls = []
  answers = { 'jira.list': answer() }
  activeId = SHOP
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const reply = async (channel: string): Promise<IpcResult<unknown>> => {
    const own = await answers[channel]
    if (typeof own === 'string') return { ok: false, error: own }
    if (own !== undefined) return { ok: true, value: structuredClone(own) }
    if (channel === 'projects.list') return { ok: true, value: { projects: [{ id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' }], activeId, revision: 1 } }
    if (channel === 'linked.state') return { ok: true, value: { revision: 1, machines: [{ id: LINKED, online: true, sharing: 'yes', readOnly: false, epoch: 1 }] } }
    // Project settings asks for more than this test plays: a refusal draws as an error of its own.
    return { ok: false, error: 'not in this test' }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      if (channel === 'linked.invoke') return { ok: true, value: await reply((input as { channel: string }).channel) }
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
  window.history.replaceState(null, '', '/')
})

async function view(): Promise<(shown: boolean) => void> {
  const { JiraView } = await import('../../src/renderer/jira/JiraView')
  const rendered = render(<JiraView shown />)
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Jira' })).toBeTruthy())
  return (shown) => rendered.rerender(<JiraView shown={shown} />)
}

const type = (text: string): void => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Key or link' }), { target: { value: text } })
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
    expect(document.body.textContent).not.toMatch(/triage|research|plan\b/iu)
    await press('Open in Jira')
    expect(sent('shell.openExternal')).toEqual([{ url: EPIC.url }])
  })

  it('a text that is no key is refused in the field, without a call', async () => {
    await view()
    await open('ST-1 OR project = X')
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
    expect(buttons()).toEqual(['Open in Jira', 'Unlink'])
    expect(screen.getByText('Download the orders report as CSV')).toBeTruthy()
  })

  it('Unlink first says what goes; Cancel deletes nothing', async () => {
    await started()
    await press('Unlink')
    const question = screen.getByRole('dialog', { name: 'Unlink ST-1?' })
    expect(within(question).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['its row In work', 'the texts of the epic and of its 2 stories, as last read from Jira', 'their comments'])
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
    expect(buttons()).toEqual(['Open in Jira', 'Unlink'])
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
    expect(jiraCalls().filter((channel) => channel !== 'jira.list' && channel !== 'jira.show')).toEqual([])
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
    await act(async () => emit('jira.changed', { projectId: 'docs-0000000b' }))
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
