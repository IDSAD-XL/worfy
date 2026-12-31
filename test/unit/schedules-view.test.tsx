// The Schedules view (worfy-schedules ticket 07, src/renderer/schedules/SchedulesView.tsx) over the answers of main
// (`schedules.list`, `schedules.history`, src/shared/ipc/schedules.ts), main a fake preload bridge:
// - the list by Project, the open one first, with the line about this machine; nothing, an error, `schedules.changed`;
// - a card in each state: the chip, the rule in words, «Next: …» or why there is no date, the last run;
// - Pause and Resume, a refusal of main, Delete with its dialog: Cancel and Esc delete nothing;
// - Edit, Review and Accept, New schedule and Remove worktree only with their callbacks; Run now on this Machine only
//   (ticket 08; what it does — test/unit/schedule-editor.test.tsx);
// - the history: 50 lines, newest first, each outcome with its reason, Open Session, a missing Session, the branch, the PR,
//   the pull requests a run reviewed (worfy-polish 372);
// - the count on the View button; a window on a Linked machine has no button of a `local` channel.
// Every Project, Schedule and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import type { ScheduleView } from '../../src/shared/ipc/schedules'
import type { RunRepositoryLine, ScheduledRun } from '../../src/shared/schedules/schedule'
import type { SchedulesViewProps } from '../../src/renderer/schedules/SchedulesView'
import { ms } from '../time-scale'

const SHOP = 'shop-0000000a'
const DOCS = 'docs-0000000b'
const GONE = 'gone-0000000c'
const LINKED = '33333333-3333-4333-8333-333333333333'
const projects = (activeId: string | null): ProjectsState => ({
  projects: [
    { id: DOCS, name: 'docs', path: '/projects/docs', branch: 'main' },
    { id: SHOP, name: 'shop', path: '/projects/shop', branch: 'main' },
  ],
  activeId,
  revision: 1,
})

/** Saturday 28 November 2026, 11:00 in Berlin. */
const NOW = Date.parse('2026-11-28T10:00:00Z')
const MINUTE = 60_000
const at = (time: string): number => Date.parse(time)

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const schedule = (n: number, over: Partial<ScheduleView> = {}): ScheduleView => ({
  id: uuid(n),
  slug: `schedule-${n}`,
  name: `schedule ${n}`,
  projectId: SHOP,
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.',
  rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 40, start: '2026-11-02T07:40', timeZone: 'Europe/Berlin' },
  limits: 'global',
  state: 'Active',
  paused: null,
  acceptedAt: NOW,
  next: at('2026-11-30T06:40:00Z'),
  lastRun: null,
  ...over,
})

const run = (n: number, over: Partial<ScheduledRun> = {}): ScheduledRun => ({
  id: uuid(1000 + n),
  plannedAt: at('2026-11-27T06:40:00Z'),
  kind: 'scheduled',
  startedAt: at('2026-11-27T06:40:00Z'),
  endedAt: at('2026-11-27T06:40:00Z') + 41 * MINUTE,
  outcome: { kind: 'done' },
  sessionId: `session-${n}`,
  nodeId: null,
  worktree: null,
  branch: null,
  pr: null,
  ...over,
})

type Answer = (input: unknown) => IpcResult<unknown> | Promise<IpcResult<unknown>>

let calls: { channel: string; input: unknown; machine?: string }[]
let emit: (channel: string, payload: unknown) => void
let list: ScheduleView[]
let history: Record<string, ScheduledRun[]>
/** The time zone of the window's Machine. */
let machineZone: string

function preload(answers: Record<string, Answer> = {}, activeId: string | null = SHOP): void {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  calls = []
  emit = (channel, payload) => {
    for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
  }
  const answer = (channel: string, input: unknown): IpcResult<unknown> | Promise<IpcResult<unknown>> => {
    const own = answers[channel]
    if (own !== undefined) return own(input)
    // Copies, as they come over IPC: an answer never is the object of the answer before.
    if (channel === 'schedules.list') return { ok: true, value: { schedules: structuredClone(list), timeZone: machineZone } }
    if (channel === 'schedules.history') return { ok: true, value: { runs: structuredClone(history[(input as { id: string }).id] ?? []) } }
    if (channel === 'projects.list') return { ok: true, value: projects(activeId) }
    if (channel === 'projects.select') return { ok: true, value: projects((input as { id: string }).id) }
    if (channel === 'link.state') return { ok: true, value: { revision: 1, linked: [] } }
    if (channel === 'linked.state') return { ok: true, value: { revision: 1, machines: [{ id: LINKED, online: true, sharing: 'yes', readOnly: false, epoch: 1 }] } }
    return { ok: true, value: {} }
  }
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      if (channel === 'linked.invoke') {
        const call = input as { machine: string; channel: string; input: unknown }
        calls.push({ channel: call.channel, input: call.input, machine: call.machine })
        return { ok: true, value: await answer(call.channel, call.input) }
      }
      calls.push({ channel, input })
      return answer(channel, input) as never
    },
    on: (channel, handler) => {
      next += 1
      handlers.set(next, { channel, handler: handler as (payload: unknown) => void })
      return next
    },
    off: (id) => {
      handlers.delete(id)
    },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

// The first import transforms the whole module graph of the view: paid here, not in the first test.
beforeAll(async () => {
  await import('../../src/renderer/schedules/SchedulesView')
}, ms(120_000))

beforeEach(() => {
  // The store of the Schedules lives in a module: every test starts with a fresh one.
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  list = []
  history = {}
  machineZone = 'Europe/Berlin'
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
})

async function view(props: SchedulesViewProps = {}, answers: Record<string, Answer> = {}, activeId: string | null = SHOP): Promise<void> {
  preload(answers, activeId)
  const { SchedulesView } = await import('../../src/renderer/schedules/SchedulesView')
  render(<SchedulesView {...props} />)
  await waitFor(() => expect(screen.queryByTestId('schedules-reading')).toBeNull())
}

const card = (name: string): HTMLElement => screen.getByRole('article', { name })
const buttons = (name: string): string[] => within(card(name)).getAllByRole('button').map((button) => button.textContent ?? '')
const press = (name: string, button: string): void => {
  fireEvent.click(within(card(name)).getByRole('button', { name: button }))
}
const text = (name: string, part: string): string => within(card(name)).getByTestId(`schedule-${part}`).textContent ?? ''
const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

describe('opened on one Schedule, from a line of Needs you (worfy-polish ticket 543)', () => {
  it('goes to its card and puts the focus there, once: a later list leaves the focus where the person took it', async () => {
    list = [schedule(1), schedule(2), schedule(3, { projectId: DOCS, state: 'Needs Accept' })]
    await view()
    const { openSchedules } = await import('../../src/renderer/schedules/open')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const scrolled: (string | undefined)[] = []
    for (const each of screen.getAllByRole('article')) each.scrollIntoView = () => void scrolled.push(each.dataset.schedule)
    act(() => openSchedules(uuid(3)))
    expect(useNavigation.getState().view).toBe('schedules')
    expect(document.activeElement).toBe(card('schedule 3'))
    expect(scrolled).toEqual([uuid(3)])
    expect(screen.getAllByRole('article').map((each) => each.dataset.asked)).toEqual([undefined, undefined, 'true'])

    within(card('schedule 1')).getByRole('button', { name: 'History' }).focus()
    list = [...list, schedule(4)]
    act(() => emit('schedules.changed', {}))
    await screen.findByRole('article', { name: 'schedule 4' })
    expect(document.activeElement).toBe(within(card('schedule 1')).getByRole('button', { name: 'History' }))
    // The same line again goes there again.
    act(() => openSchedules(uuid(3)))
    expect(document.activeElement).toBe(card('schedule 3'))
  })

  it('has the outline only while the focus that came with the ask is on it: a later click brings none back (worfy-polish ticket 572)', async () => {
    list = [schedule(1), schedule(2)]
    await view()
    const { openSchedules } = await import('../../src/renderer/schedules/open')
    const { setView } = await import('../../src/renderer/session/navigation')
    const outlined = (): (string | null)[] => screen.getAllByRole('article').filter((each) => each.dataset.asked === 'true').map((each) => each.getAttribute('aria-label'))
    act(() => openSchedules(uuid(1)))
    expect(outlined()).toEqual(['schedule 1'])
    // The window loses the focus and has it back: the card is still the focused element of the page.
    act(() => void card('schedule 1').dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(outlined()).toEqual(['schedule 1'])

    // Into the card's own button, and a click on the card after that.
    act(() => within(card('schedule 1')).getByRole('button', { name: 'History' }).focus())
    expect(outlined()).toEqual([])
    act(() => card('schedule 1').focus())
    expect(outlined()).toEqual([])

    // From one line of Needs you to another: the focus that leaves the first card takes nothing from the second.
    act(() => openSchedules(uuid(1)))
    act(() => openSchedules(uuid(2)))
    expect(outlined()).toEqual(['schedule 2'])

    // Another view hides the card, which may send no event of its focus.
    act(() => setView('canvas'))
    act(() => setView('schedules'))
    expect(outlined()).toEqual([])
  })

  it('waits for the list and for the view to be on screen; a Schedule that is gone takes no focus', async () => {
    list = [schedule(1), schedule(2)]
    let answer: () => void = () => undefined
    const read = new Promise<void>((resolve) => (answer = resolve))
    preload({ 'schedules.list': async () => {
      await read
      return { ok: true, value: { schedules: structuredClone(list), timeZone: machineZone } }
    } })
    const { SchedulesView } = await import('../../src/renderer/schedules/SchedulesView')
    const { openSchedules, useAskedSchedule } = await import('../../src/renderer/schedules/open')
    const { setView } = await import('../../src/renderer/session/navigation')
    render(<SchedulesView />)
    act(() => {
      openSchedules(uuid(2))
      setView('canvas')
    })
    await act(async () => answer())
    await screen.findByRole('article', { name: 'schedule 2' })
    expect(document.activeElement).toBe(document.body)
    act(() => setView('schedules'))
    expect(document.activeElement).toBe(card('schedule 2'))

    card('schedule 2').blur()
    act(() => openSchedules(uuid(9)))
    expect(document.activeElement).toBe(document.body)
    expect(useAskedSchedule.getState().waits).toBe(false)
  })
})

describe('the list', () => {
  it('is by Project, the open one first, then in the order of the Projects; one whose Project is gone comes last', async () => {
    list = [schedule(1, { projectId: GONE }), schedule(2, { projectId: DOCS }), schedule(3), schedule(4, { projectId: DOCS })]
    await view()
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual(['shop', 'docs', 'Project not found'])
    expect(screen.getAllByRole('article').map((each) => each.getAttribute('aria-label'))).toEqual(['schedule 3', 'schedule 2', 'schedule 4', 'schedule 1'])
    expect(screen.getByText('Schedules run only on this machine while worfy is open and the machine is awake.')).toBeTruthy()
    // On the card too, where a screen reader is on its own.
    expect(text('schedule 2', 'project')).toBe('docs')
    expect(text('schedule 1', 'project')).toBe('Project not found')
  })

  it('without an open Project keeps the order of the Projects', async () => {
    list = [schedule(1), schedule(2, { projectId: DOCS })]
    await view({}, {}, null)
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual(['docs', 'shop'])
  })

  it('says there is none', async () => {
    await view()
    expect(screen.getByText('No Schedules yet')).toBeTruthy()
  })

  it('follows schedules.changed, and an answer to an earlier question never stays over a later one', async () => {
    list = [schedule(1)]
    const answers: ((result: IpcResult<unknown>) => void)[] = []
    let asked = 0
    await view({}, { 'schedules.list': () => (asked++ === 0 ? { ok: true, value: { schedules: list, timeZone: machineZone } } : new Promise((resolve) => answers.push(resolve))) })
    act(() => emit('schedules.changed', { projectId: SHOP }))
    act(() => emit('schedules.changed', { projectId: SHOP }))
    act(() => emit('schedules.changed', { projectId: SHOP }))
    // One question at a time; what changed meanwhile is asked for once.
    expect(asked).toBe(2)
    await act(async () => answers[0]!({ ok: true, value: { schedules: [], timeZone: machineZone } }))
    expect(asked).toBe(3)
    await act(async () => answers[1]!({ ok: true, value: { schedules: [schedule(2)], timeZone: machineZone } }))
    expect(screen.getAllByRole('article').map((each) => each.getAttribute('aria-label'))).toEqual(['schedule 2'])
    expect(asked).toBe(3)
  })

  it('an error is said, the Schedules read before stay, and the next answer clears it', async () => {
    list = [schedule(1)]
    let broken = false
    await view({}, { 'schedules.list': () => (broken ? { ok: false, error: 'schedules.list failed: no disk' } : { ok: true, value: { schedules: list, timeZone: machineZone } }) })
    broken = true
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('no disk'))
    expect(card('schedule 1')).toBeTruthy()
    broken = false
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('a first question without an answer is an error with Retry, not an empty list', async () => {
    let broken = true
    await view({}, { 'schedules.list': () => (broken ? { ok: false, error: 'schedules.list failed: no disk' } : { ok: true, value: { schedules: [], timeZone: machineZone } }) })
    expect(screen.getByRole('alert').textContent).toContain('The Schedules were not read: no disk')
    expect(screen.queryByText('No Schedules yet')).toBeNull()
    broken = false
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('No Schedules yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('until the list is read there are the outlines of its cards and no word of an empty list', async () => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    preload({ 'schedules.list': () => new Promise((resolve) => (answer = resolve)) }, SHOP)
    const { SchedulesView } = await import('../../src/renderer/schedules/SchedulesView')
    render(<SchedulesView />)
    expect(await screen.findByTestId('schedules-reading')).toBeTruthy()
    expect(screen.queryByText('No Schedules yet')).toBeNull()
    await act(async () => answer({ ok: true, value: { schedules: [], timeZone: machineZone } }))
    expect(screen.queryByTestId('schedules-reading')).toBeNull()
    expect(screen.getByText('No Schedules yet')).toBeTruthy()
  })

  it('is read again when the list of Projects changes: the Schedules of a Project removed from a Linked machine go', async () => {
    list = [schedule(1), schedule(2, { projectId: DOCS })]
    await view()
    list = [schedule(2, { projectId: DOCS })]
    await act(async () => emit('projects.changed', { ...projects(DOCS), revision: 2 }))
    await waitFor(() => expect(screen.getAllByRole('article').map((each) => each.getAttribute('aria-label'))).toEqual(['schedule 2']))
  })
})

describe('a card', () => {
  it('Active: the Vendor and the exact model, the rule in words, the next date and no last run', async () => {
    list = [schedule(1, { vendor: 'codex', model: 'gpt-6-codex', modelAlias: 'best' })]
    await view()
    expect(text('schedule 1', 'state')).toBe('Active')
    expect(text('schedule 1', 'model')).toBe('Codex · gpt-6-codex')
    expect(text('schedule 1', 'rule')).toBe('Weekdays at 07:40 (Europe/Berlin)')
    expect(text('schedule 1', 'next')).toBe('Next: Mon 30 Nov, 07:40')
    expect(text('schedule 1', 'last')).toBe('Last run: none on record')
  })

  it('a date of another year names the year, by the time zone of the rule', async () => {
    list = [schedule(1, { next: at('2026-12-31T23:30:00Z') }), schedule(2, { next: at('2026-12-31T22:30:00Z') })]
    await view()
    expect(text('schedule 1', 'next')).toBe('Next: Fri 1 Jan 2027, 00:30')
    expect(text('schedule 2', 'next')).toBe('Next: Thu 31 Dec, 23:30')
  })

  it('a Machine in another time zone adds its own time: on the card and in the history', async () => {
    machineZone = 'America/New_York'
    list = [
      schedule(1, { lastRun: run(1) }),
      // Another day there, and another year.
      schedule(2, { next: at('2026-12-31T23:30:00Z') }),
      schedule(3, { next: at('2026-11-30T02:30:00Z') }),
    ]
    history[uuid(1)] = [run(1), run(2, { plannedAt: at('2026-11-27T02:40:00Z') })]
    await view()
    expect(text('schedule 1', 'next')).toBe('Next: Mon 30 Nov, 07:40 (01:40 America/New_York)')
    expect(text('schedule 1', 'last')).toBe('Last run: Done · Fri 27 Nov, 07:40 (01:40 America/New_York)')
    expect(text('schedule 2', 'next')).toBe('Next: Fri 1 Jan 2027, 00:30 (Thu 31 Dec, 18:30 America/New_York)')
    expect(text('schedule 3', 'next')).toBe('Next: Mon 30 Nov, 03:30 (Sun 29 Nov, 21:30 America/New_York)')
    press('schedule 1', 'History')
    await waitFor(() => expect(within(card('schedule 1')).getAllByTestId('run-planned').map((each) => each.textContent)).toEqual(['Fri 27 Nov, 07:40 (01:40 America/New_York)', 'Fri 27 Nov, 03:40 (Thu 26 Nov, 21:40 America/New_York)']))
  })

  it('another zone with the same time adds nothing', async () => {
    machineZone = 'Europe/Paris'
    list = [schedule(1)]
    await view()
    expect(text('schedule 1', 'next')).toBe('Next: Mon 30 Nov, 07:40')
  })

  it.each<[string, Partial<ScheduleView>, string]>([
    ['by the person', { state: 'Paused', paused: { kind: 'user' } }, 'Paused by you'],
    ['from a Linked machine', { state: 'Paused', paused: { kind: 'linked', machine: 'Studio' } }, 'Paused from Studio'],
    ['after failures', { state: 'Paused', paused: { kind: 'failures' } }, 'Paused after 3 failed runs'],
    ['without its Project', { state: 'Paused', paused: { kind: 'project' } }, 'Paused: Project not found'],
    ['Needs Accept', { state: 'Needs Accept' }, 'Does not run until you accept it'],
    ['Needs Accept and paused', { state: 'Needs Accept', paused: { kind: 'user' } }, 'Does not run until you accept it. Paused by you'],
    ['Finished', { state: 'Finished' }, 'No dates left'],
    ['Active with its last date come', { state: 'Active' }, 'Its last date has come'],
  ])('says why there is no next date: %s', async (_what, over, why) => {
    list = [schedule(1, { ...over, next: null })]
    await view()
    expect(text('schedule 1', 'state')).toBe(over.state)
    expect(text('schedule 1', 'next')).toBe(why)
  })

  it('the last run: its outcome and its date', async () => {
    list = [schedule(1, { lastRun: run(1, { outcome: { kind: 'error', reason: 'no worktree' } }) }), schedule(2, { lastRun: run(2, { outcome: null, endedAt: null }) })]
    await view()
    expect(text('schedule 1', 'last')).toBe('Last run: Error: no worktree · Fri 27 Nov, 07:40')
    expect(text('schedule 2', 'last')).toBe('Last run: Running · Fri 27 Nov, 07:40')
  })

  it('Pause is there only for an Active one, Resume for a paused one that has dates; Run now on each, inactive unless it is Active', async () => {
    list = [
      schedule(1),
      schedule(2, { state: 'Paused', paused: { kind: 'user' }, next: null }),
      schedule(3, { state: 'Needs Accept', next: null }),
      schedule(4, { state: 'Needs Accept', paused: { kind: 'user' }, next: null }),
      schedule(5, { state: 'Finished', next: null }),
      schedule(6, { state: 'Finished', paused: { kind: 'user' }, next: null }),
    ]
    await view()
    expect([1, 2, 3, 4, 5, 6].map((n) => buttons(`schedule ${n}`))).toEqual([
      ['Run now', 'Pause', 'History', 'Delete'],
      ['Run now', 'Resume', 'History', 'Delete'],
      ['Run now', 'History', 'Delete'],
      ['Run now', 'Resume', 'History', 'Delete'],
      ['Run now', 'History', 'Delete'],
      ['Run now', 'History', 'Delete'],
    ])
    // worfy-schedules ticket 08: Run now goes only for an Active one.
    expect([1, 2, 3, 4, 5, 6].map((n) => within(card(`schedule ${n}`)).getByRole('button', { name: 'Run now' }).getAttribute('aria-disabled'))).toEqual(['false', 'true', 'true', 'true', 'true', 'true'])
    expect(screen.queryByRole('button', { name: 'New schedule' })).toBeNull()
  })

  it('Pause and Resume ask main and change nothing by themselves: the card follows the list', async () => {
    list = [schedule(1)]
    await view()
    press('schedule 1', 'Pause')
    await waitFor(() => expect(sent('schedules.pause')).toEqual([{ id: uuid(1) }]))
    expect(text('schedule 1', 'state')).toBe('Active')
    list = [schedule(1, { state: 'Paused', paused: { kind: 'user' }, next: null })]
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(text('schedule 1', 'state')).toBe('Paused'))
    press('schedule 1', 'Resume')
    await waitFor(() => expect(sent('schedules.resume')).toEqual([{ id: uuid(1) }]))
  })

  it('while main has not answered a second press asks nothing; a refusal is said on the card until the next press', async () => {
    const limit = '20 active schedules is the limit on this machine. Pause one first.'
    list = [schedule(1, { state: 'Paused', paused: { kind: 'user' }, next: null })]
    let answer!: (result: IpcResult<unknown>) => void
    await view({}, { 'schedules.resume': () => new Promise((resolve) => (answer = resolve)) })
    press('schedule 1', 'Resume')
    await waitFor(() => expect(within(card('schedule 1')).getByRole('button', { name: 'Resume' }).getAttribute('aria-disabled')).toBe('true'))
    press('schedule 1', 'Resume')
    expect(sent('schedules.resume')).toHaveLength(1)
    await act(async () => answer({ ok: false, error: `schedules.resume failed: ${limit}` }))
    expect(within(card('schedule 1')).getByRole('alert').textContent).toBe(limit)
    press('schedule 1', 'Resume')
    await waitFor(() => expect(within(card('schedule 1')).queryByRole('alert')).toBeNull())
    await act(async () => answer({ ok: true, value: {} }))
  })

  it('after the click it waits for a list read after the change: a list asked for before shows the old state, and the button stays inactive', async () => {
    list = [schedule(1)]
    const answers: ((result: IpcResult<unknown>) => void)[] = []
    let asked = 0
    const listed = (over: Partial<ScheduleView>): IpcResult<unknown> => ({ ok: true, value: { schedules: [schedule(1, over)], timeZone: machineZone } })
    await view({}, { 'schedules.list': () => (asked++ === 0 ? listed({}) : new Promise((resolve) => answers.push(resolve))) })
    const inactive = (name: string): string | null => within(card('schedule 1')).getByRole('button', { name }).getAttribute('aria-disabled')
    // A question is under way when the person clicks.
    act(() => emit('schedules.changed', { projectId: SHOP }))
    await act(async () => press('schedule 1', 'Pause'))
    expect(inactive('Pause')).toBe('true')
    await act(async () => answers[0]!(listed({})))
    expect(inactive('Pause')).toBe('true')
    press('schedule 1', 'Pause')
    await act(async () => answers[1]!(listed({ state: 'Paused', paused: { kind: 'user' }, next: null })))
    await waitFor(() => expect(inactive('Resume')).toBe('false'))
    expect(sent('schedules.pause')).toHaveLength(1)
    expect(sent('schedules.resume')).toEqual([])
  })

  it('the second click of a double click sends nothing, though the button is Resume by then', async () => {
    list = [schedule(1)]
    await view({}, { 'schedules.pause': () => {
      list = [schedule(1, { state: 'Paused', paused: { kind: 'user' }, next: null })]
      return { ok: true, value: {} }
    } })
    fireEvent.click(within(card('schedule 1')).getByRole('button', { name: 'Pause' }), { detail: 1 })
    await waitFor(() => expect(within(card('schedule 1')).getByRole('button', { name: 'Resume' }).getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(within(card('schedule 1')).getByRole('button', { name: 'Resume' }), { detail: 2 })
    expect(sent('schedules.resume')).toEqual([])
    fireEvent.click(within(card('schedule 1')).getByRole('button', { name: 'Resume' }), { detail: 1 })
    await waitFor(() => expect(sent('schedules.resume')).toEqual([{ id: uuid(1) }]))
  })

  it('pressed by the keyboard, it keeps the focus when it becomes Resume', async () => {
    list = [schedule(1)]
    await view({}, { 'schedules.pause': () => {
      list = [schedule(1, { state: 'Paused', paused: { kind: 'user' }, next: null })]
      return { ok: true, value: {} }
    } })
    const button = within(card('schedule 1')).getByRole('button', { name: 'Pause' })
    button.focus()
    // A key press is a click without a count.
    fireEvent.click(button, { detail: 0 })
    await waitFor(() => expect(within(card('schedule 1')).getByRole('button', { name: 'Resume' }).getAttribute('aria-disabled')).toBe('false'))
    await act(async () => undefined)
    expect(within(card('schedule 1')).getByRole('button', { name: 'Resume' })).toBe(button)
    expect(document.activeElement).toBe(button)
  })

  it('Edit, Review and Accept in its place while it Needs Accept, and New schedule call what the view is given', async () => {
    const onEdit = vi.fn()
    const onNew = vi.fn()
    list = [schedule(1), schedule(2, { state: 'Needs Accept', next: null })]
    await view({ onEdit, onNew })
    expect(buttons('schedule 1')).toEqual(['Run now', 'Pause', 'Edit', 'History', 'Delete'])
    expect(buttons('schedule 2')).toEqual(['Run now', 'Review and Accept', 'History', 'Delete'])
    press('schedule 1', 'Edit')
    press('schedule 2', 'Review and Accept')
    fireEvent.click(screen.getByRole('button', { name: 'New schedule' }))
    expect(onEdit.mock.calls).toEqual([[list[0]], [list[1]]])
    expect(onNew).toHaveBeenCalledTimes(1)
  })
})

describe('Delete', () => {
  const dialog = (): HTMLElement => screen.getByRole('dialog')
  const inDialog = (name: string): void => {
    fireEvent.click(within(dialog()).getByRole('button', { name }))
  }

  it('asks first, by the name; Cancel and Esc delete nothing', async () => {
    list = [schedule(1, { name: 'daily-audit' })]
    await view()
    press('daily-audit', 'Delete')
    expect(dialog().textContent).toContain('Delete schedule "daily-audit"? Its history goes too; worktrees and branches stay.')
    expect(within(dialog()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel', 'Delete'])
    // The focus is on Cancel: Enter deletes nothing.
    expect(document.activeElement?.textContent).toBe('Cancel')
    inDialog('Cancel')
    expect(screen.queryByRole('dialog')).toBeNull()
    press('daily-audit', 'Delete')
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sent('schedules.delete')).toEqual([])
    expect(card('daily-audit')).toBeTruthy()
  })

  it('Delete deletes that one, once; the dialog goes with its answer', async () => {
    list = [schedule(1), schedule(2)]
    let answer!: (result: IpcResult<unknown>) => void
    await view({}, { 'schedules.delete': () => new Promise((resolve) => (answer = resolve)) })
    press('schedule 2', 'Delete')
    inDialog('Delete')
    inDialog('Delete')
    // Under way: neither Cancel nor Esc pretends to stop it.
    inDialog('Cancel')
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(dialog()).toBeTruthy()
    expect(sent('schedules.delete')).toEqual([{ id: uuid(2) }])
    await act(async () => answer({ ok: true, value: {} }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps to its Schedule when one before it goes', async () => {
    list = [schedule(1), schedule(2), schedule(3)]
    await view()
    press('schedule 2', 'Delete')
    list = [schedule(2), schedule(3)]
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(screen.queryByRole('article', { name: 'schedule 1', hidden: true })).toBeNull())
    expect(dialog().textContent).toContain('Delete schedule "schedule 2"?')
    inDialog('Delete')
    await waitFor(() => expect(sent('schedules.delete')).toEqual([{ id: uuid(2) }]))
  })

  it('then the focus goes to the next card, and after the last one to the heading', async () => {
    list = [schedule(1), schedule(2)]
    await view({}, { 'schedules.delete': (input) => {
      list = list.filter(({ id }) => id !== (input as { id: string }).id)
      return { ok: true, value: {} }
    } })
    for (const [name, focused] of [['schedule 1', () => card('schedule 2')], ['schedule 2', () => screen.getByRole('heading', { level: 1 })]] as const) {
      press(name, 'Delete')
      inDialog('Delete')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await act(async () => emit('schedules.changed', { projectId: SHOP }))
      await waitFor(() => expect(screen.queryByRole('article', { name })).toBeNull())
      expect(document.activeElement).toBe(focused())
    }
  })

  it('a refusal stays in the dialog', async () => {
    list = [schedule(1)]
    await view({}, { 'schedules.delete': () => ({ ok: false, error: 'schedules.delete failed: no disk' }) })
    press('schedule 1', 'Delete')
    inDialog('Delete')
    await waitFor(() => expect(within(dialog()).getByRole('alert').textContent).toBe('no disk'))
    inDialog('Cancel')
    press('schedule 1', 'Delete')
    expect(within(dialog()).queryByRole('alert')).toBeNull()
  })
})

describe('the history', () => {
  /** The lines of the runs; the repositories of a run over several, and the reviews of a run, are a list inside its line. */
  const rows = (): HTMLElement[] =>
    within(card('schedule 1'))
      .getAllByRole('listitem')
      .filter((each) => !['run-repository', 'run-review'].includes(each.dataset.testid ?? ''))
  const rowText = (n: number, part: string): string | undefined => within(rows()[n]!).queryByTestId(`run-${part}`)?.textContent ?? undefined

  async function opened(runs: ScheduledRun[], props: SchedulesViewProps = {}, over: Partial<ScheduleView> = {}): Promise<void> {
    list = [schedule(1, over)]
    history[uuid(1)] = runs
    await view(props)
    press('schedule 1', 'History')
    if (runs.length > 0) await waitFor(() => expect(rows()).toHaveLength(runs.length))
  }

  it('opens under its card with 50 lines, newest first, and closes', async () => {
    const runs = Array.from({ length: 50 }, (_, n) => run(n, { outcome: { kind: 'error', reason: `reason ${n}` } }))
    await opened(runs)
    expect(rows().map((_, n) => rowText(n, 'outcome'))).toEqual(runs.map((_, n) => `Error: reason ${n}`))
    const toggle = within(card('schedule 1')).getByRole('button', { name: 'History' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(within(card('schedule 1')).queryAllByRole('listitem')).toEqual([])
  })

  it('is asked for only when it is opened, and again after a change', async () => {
    await opened([])
    await waitFor(() => expect(screen.getByText('No runs yet')).toBeTruthy())
    expect(sent('schedules.history')).toEqual([{ id: uuid(1) }])
    history[uuid(1)] = [run(1)]
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(rows()).toHaveLength(1))
  })

  it('an answer to an earlier question never stays over a later one', async () => {
    const answers: ((result: IpcResult<unknown>) => void)[] = []
    list = [schedule(1)]
    await view({}, { 'schedules.history': () => new Promise((resolve) => answers.push(resolve)) })
    press('schedule 1', 'History')
    await waitFor(() => expect(answers).toHaveLength(1))
    await act(async () => emit('schedules.changed', { projectId: SHOP }))
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[1]!({ ok: true, value: { runs: [run(2)] } }))
    await act(async () => answers[0]!({ ok: true, value: { runs: [] } }))
    expect(rows()).toHaveLength(1)
  })

  it('while it is read there are outlines and no word of an empty history; one that cannot be read says why, and Retry reads it again', async () => {
    const answers: ((result: IpcResult<unknown>) => void)[] = []
    list = [schedule(1)]
    await view({}, { 'schedules.history': () => new Promise((resolve) => answers.push(resolve)) })
    press('schedule 1', 'History')
    await waitFor(() => expect(answers).toHaveLength(1))
    expect(screen.getByTestId('schedule-history-reading')).toBeTruthy()
    expect(screen.queryByText(/No runs yet/u)).toBeNull()
    await act(async () => answers[0]!({ ok: false, error: 'schedules.history failed: no disk' }))
    const alert = within(card('schedule 1')).getByRole('alert')
    expect(alert.textContent).toContain('The history was not read: no disk')
    expect(screen.queryByText(/No runs yet/u)).toBeNull()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(screen.getByTestId('schedule-history-reading')).toBeTruthy()
    await act(async () => answers[1]!({ ok: true, value: { runs: [] } }))
    expect(screen.queryByTestId('schedule-history-reading')).toBeNull()
    expect(screen.getByText(/No runs yet/u)).toBeTruthy()
  })

  it.each<[ScheduledRun['outcome'], string]>([
    [null, 'Running'],
    [{ kind: 'done' }, 'Done'],
    [{ kind: 'needs-you', reason: 'sign in to Codex' }, 'Needs you: sign in to Codex'],
    [{ kind: 'error', reason: 'the API answered 500' }, 'Error: the API answered 500'],
    [{ kind: 'timed-out' }, 'Timed out after 2 hours'],
    [{ kind: 'interrupted' }, 'Interrupted: worfy restarted during the run and did not continue it'],
    [{ kind: 'skipped', reason: 'Limits', detail: '5-hour window 84 % ≥ 80 %' }, 'Skipped: Limits (5-hour window 84 % ≥ 80 %)'],
    [{ kind: 'skipped', reason: 'previous run still in progress' }, 'Skipped: previous run still in progress'],
    [{ kind: 'missed', reason: 'worfy closed', count: 3 }, 'Missed (3): worfy closed'],
    // The words of the history are of the first Machines; no system sees them (worfy-polish ticket 465).
    [{ kind: 'missed', reason: 'Mac asleep', count: 1 }, 'Missed (1): computer asleep'],
  ])('names the outcome with its reason: %j', async (outcome, words) => {
    await opened([run(1, { outcome })])
    expect(rowText(0, 'outcome')).toBe(words)
  })

  it('names the kind, the planned date in the time zone of the rule, and how long a run took', async () => {
    await opened([
      run(1, { kind: 'run now' }),
      run(2, { kind: 'catch-up', startedAt: at('2026-11-27T09:10:00Z'), endedAt: at('2026-11-27T10:15:00Z') }),
      run(3, { endedAt: null, outcome: null }),
      run(4, { startedAt: null, endedAt: null, outcome: { kind: 'missed', reason: 'Mac asleep', count: 1 }, sessionId: null }),
    ])
    expect(rows().map((_, n) => rowText(n, 'planned'))).toEqual(Array.from({ length: 4 }, () => 'Fri 27 Nov, 07:40'))
    expect(rows().map((_, n) => rowText(n, 'kind'))).toEqual(['Run now', 'Catch-up for 07:40', 'Scheduled', 'Scheduled'])
    expect(rows().map((_, n) => rowText(n, 'duration'))).toEqual(['41 min', '1 h 5 min', undefined, undefined])
  })

  it('Open Session opens the transcript on the Node of the run, or on the Session’s own Node', async () => {
    await opened([run(1, { nodeId: 'node-1' }), run(2)])
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const open = (n: number): void => {
      fireEvent.click(within(rows()[n]!).getByRole('button', { name: 'Open Session' }))
    }
    open(0)
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { [SHOP]: { nodeId: 'node-1', projectId: SHOP, external: { sessionId: 'session-1' } } } })
    open(1)
    expect(useNavigation.getState().opened[SHOP]).toEqual({ nodeId: 'session:session-2', projectId: SHOP, external: { sessionId: 'session-2' } })
  })

  it('Open Session looks in the Project the run went in, not in the one its Schedule has now (worfy-polish ticket 465)', async () => {
    await opened([run(1), run(2, { projectId: SHOP }), run(3, { projectId: GONE })], {}, { projectId: DOCS })
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    fireEvent.click(within(rows()[1]!).getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened).toEqual({ [SHOP]: { nodeId: 'session:session-2', projectId: SHOP, external: { sessionId: 'session-2' } } })
    expect(sent('projects.select')).toEqual([])
    expect(rows().map((_, n) => rowText(n, 'no-session'))).toEqual([undefined, undefined, 'Session not found'])
    // A line of a build before it: the Schedule's Project, as ever.
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Open Session' }))
    await waitFor(() => expect(sent('projects.select')).toEqual([{ id: DOCS }]))
  })

  it('a Session is there still when only the Project its Schedule has now is gone (worfy-polish ticket 465)', async () => {
    await opened([run(1, { projectId: SHOP })], {}, { projectId: GONE })
    expect(rowText(0, 'no-session')).toBeUndefined()
    expect(within(rows()[0]!).getByRole('button', { name: 'Open Session' })).toBeTruthy()
  })

  it('Open Session opens a Session that worfy runs now live', async () => {
    await opened([run(1, { outcome: null, endedAt: null, nodeId: 'node-1' }), run(2, { outcome: null, endedAt: null, sessionId: null, nodeId: 'node-2' })])
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    act(() =>
      acceptSessionNodeView({ projectId: SHOP, nodeId: 'node-1', vendor: 'claude', sessionId: 'live-1', sdkSessionId: 'session-1', state: 'running', error: null, cwd: '/projects/shop', model: null, version: 1 } as never),
    )
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened[SHOP]).toEqual({ nodeId: 'node-1', projectId: SHOP })
    // One that has not told its id yet is known by its Node alone.
    fireEvent.click(within(rows()[1]!).getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened[SHOP]).toEqual({ nodeId: 'node-2', projectId: SHOP })
  })

  it('Open Session opens the Session live on its own Node after the run, when worfy still runs it in that Project', async () => {
    await opened([run(1), run(2)])
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    const live = (n: number, projectId: string): never => ({ projectId, nodeId: `own-${n}`, vendor: 'claude', sessionId: `live-${n}`, sdkSessionId: `session-${n}`, state: 'running', error: null, cwd: '/projects/shop', model: null, version: 1 }) as never
    act(() => {
      acceptSessionNodeView(live(1, SHOP))
      acceptSessionNodeView(live(2, DOCS))
    })
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened[SHOP]).toEqual({ nodeId: 'own-1', projectId: SHOP })
    fireEvent.click(within(rows()[1]!).getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened[SHOP]).toEqual({ nodeId: 'session:session-2', projectId: SHOP, external: { sessionId: 'session-2' } })
  })

  it('a run that ended before its Session says that none was started, and not that one is missing (worfy-polish ticket 578)', async () => {
    await opened([run(1, { sessionId: null, worktree: null, branch: null, outcome: { kind: 'error', reason: 'The worktree could not be made: GitHub did not show acme/shop to alice-work' } })])
    expect(rowText(0, 'no-session')).toBe('No Session was started')
    expect(rowText(0, 'outcome')).toBe('Error: The worktree could not be made: GitHub did not show acme/shop to alice-work')
    expect(within(card('schedule 1')).queryByRole('button', { name: 'Open Session' })).toBeNull()
  })

  it('a missing Session is said so: a run that has none, and one whose Project is gone; a date without a run says nothing', async () => {
    await opened([
      run(1, { sessionId: null, nodeId: 'node-1', outcome: { kind: 'error', reason: 'no worktree' } }),
      run(2, { sessionId: null, startedAt: null, endedAt: null, outcome: { kind: 'skipped', reason: 'Limits' } }),
      run(3, { sessionId: null, endedAt: null, outcome: null }),
    ])
    expect(rows().map((_, n) => rowText(n, 'no-session'))).toEqual(['Session not found', undefined, undefined])
    expect(within(card('schedule 1')).queryByRole('button', { name: 'Open Session' })).toBeNull()
    cleanup()
    vi.resetModules()
    await opened([run(1)], {}, { projectId: GONE })
    expect(rowText(0, 'no-session')).toBe('Session not found')
    expect(within(card('schedule 1')).queryByRole('button', { name: 'Open Session' })).toBeNull()
  })

  it('names the branch and opens the PR', async () => {
    const pr = 'https://github.com/example/shop/pull/41'
    await opened([run(1, { branch: 'schedule/daily-audit/2026-11-27-0740', pr }), run(2)])
    expect(rowText(0, 'branch')).toBe('schedule/daily-audit/2026-11-27-0740')
    expect(rowText(1, 'branch')).toBeUndefined()
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'PR #41' }))
    await waitFor(() => expect(sent('shell.openExternal')).toEqual([{ url: pr }]))
    expect(within(rows()[1]!).queryByRole('button', { name: /^PR/ })).toBeNull()
  })

  it('a worktree is kept only after the run; Remove worktree only with its callback', async () => {
    const runs = [run(1, { worktree: '/projects/shop/.claude/worktrees/a' }), run(2, { worktree: '/projects/shop/.claude/worktrees/b', outcome: null, endedAt: null }), run(3)]
    await opened(runs)
    expect(rows().map((_, n) => rowText(n, 'worktree'))).toEqual(['worktree kept', undefined, undefined])
    expect(within(card('schedule 1')).queryByRole('button', { name: 'Remove worktree' })).toBeNull()
    cleanup()
    vi.resetModules()
    const onRemoveWorktree = vi.fn()
    await opened(runs, { onRemoveWorktree })
    fireEvent.click(within(card('schedule 1')).getByRole('button', { name: 'Remove worktree' }))
    expect(onRemoveWorktree.mock.calls).toEqual([[list[0], runs[0]]])
  })

  it("a run that went without the project's skills says why (worfy-polish 369)", async () => {
    await opened([run(1, { skillsMissing: 'profile failed with exit code 1' }), run(2)])
    expect(rowText(0, 'skills-missing')).toBe("Without the project's skills: profile failed with exit code 1")
    expect(rowText(1, 'skills-missing')).toBeUndefined()
  })

  describe('the reviews of a run (worfy-polish 372)', () => {
    const HEAD = 'a'.repeat(40)
    const REVIEWS: NonNullable<ScheduledRun['reviews']> = [
      { repo: 'example/shop', pr: 41, head: HEAD, state: 'done' },
      { repo: 'example/api', pr: 7, head: HEAD, state: 'stopped' },
      { repo: 'example/shop', pr: 44, head: HEAD, state: 'person' },
      { repo: 'example/shop', pr: 45, head: HEAD, state: 'past' },
      { repo: 'example/shop', pr: 46, head: HEAD, state: 'empty' },
    ]
    const reviews = (row: number): HTMLElement => within(rows()[row]!).getByTestId('run-reviews')
    const items = (row: number): (string | null)[] => within(reviews(row)).getAllByRole('listitem').map((each) => each.textContent)

    it('says how many pull requests it reviewed and names each, with what is not finished', async () => {
      await opened([
        run(1, { reviews: REVIEWS }),
        run(2, { reviews: REVIEWS.slice(0, 1) }),
        run(3, { reviews: REVIEWS.slice(1, 2) }),
        run(4, { outcome: null, endedAt: null, reviews: [{ repo: 'example/shop', pr: 41, head: HEAD, state: 'writing' }] }),
        run(5),
      ])
      expect(within(rows()[0]!).getByRole('list', { name: 'Reviewed 2 pull requests' })).toBeTruthy()
      expect(within(rows()[1]!).getByRole('list', { name: 'Reviewed 1 pull request' })).toBeTruthy()
      expect(within(rows()[2]!).getByRole('list', { name: 'No review finished' })).toBeTruthy()
      expect(within(rows()[3]!).getByRole('list', { name: 'Reviewing' })).toBeTruthy()
      expect(items(0)).toEqual(['example/shop#41', 'example/api#7not finished', 'example/shop#44handled by you', 'example/shop#45', 'example/shop#46not reviewed'])
      expect(rowText(4, 'reviews')).toBeUndefined()
    })

    it('each opens the Pull requests view of the Project on that pull request', async () => {
      await opened([run(1, { reviews: REVIEWS })])
      const { useNavigation } = await import('../../src/renderer/session/navigation')
      const { usePrInboxFocus } = await import('../../src/renderer/pr-inbox/usePrInbox')
      fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'example/api#7' }))
      await waitFor(() => expect(useNavigation.getState().view).toBe('pull-requests'))
      expect(usePrInboxFocus.getState().focus).toMatchObject({ projectId: SHOP, pr: { repo: 'example/api', number: 7, search: true } })
      expect(sent('shell.openExternal')).toEqual([])
      expect(sent('projects.select')).toEqual([])
    })

    it('of another Project than the active one: that Project is selected first; a refusal says why and opens nothing', async () => {
      let refuse = true
      list = [schedule(1, { projectId: DOCS })]
      history[uuid(1)] = [run(1, { reviews: REVIEWS })]
      await view({}, { 'projects.select': (input) => (refuse ? { ok: false, error: 'projects.select failed: the folder is gone' } : { ok: true, value: { ...projects((input as { id: string }).id), revision: 2 } }) })
      press('schedule 1', 'History')
      await waitFor(() => expect(rows()).toHaveLength(1))
      const { useNavigation } = await import('../../src/renderer/session/navigation')
      const { usePrInboxFocus } = await import('../../src/renderer/pr-inbox/usePrInbox')
      const { toasts } = await import('../../src/renderer/toast/toasts')
      const before = useNavigation.getState().view
      fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'example/api#7' }))
      await waitFor(() => expect(JSON.stringify(toasts.getState())).toContain('the folder is gone'))
      expect(useNavigation.getState().view).toBe(before)
      expect(usePrInboxFocus.getState().focus).toBeNull()
      refuse = false
      fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'example/api#7' }))
      await waitFor(() => expect(useNavigation.getState().view).toBe('pull-requests'))
      expect(sent('projects.select')).toEqual([{ id: DOCS }, { id: DOCS }])
      expect(usePrInboxFocus.getState().focus).toMatchObject({ projectId: DOCS, pr: { repo: 'example/api', number: 7, search: true } })
    })

    it('leads to the Project the run went in (worfy-polish ticket 465)', async () => {
      await opened([run(1, { projectId: SHOP, reviews: REVIEWS })], {}, { projectId: DOCS })
      const { usePrInboxFocus } = await import('../../src/renderer/pr-inbox/usePrInbox')
      fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'example/api#7' }))
      await waitFor(() => expect(usePrInboxFocus.getState().focus).toMatchObject({ projectId: SHOP }))
    })

    it('a Project that is not in the list has no way there: the names alone', async () => {
      await opened([run(1, { reviews: REVIEWS })], {}, { projectId: GONE })
      expect(within(reviews(0)).queryByRole('button')).toBeNull()
      expect(items(0)[0]).toBe('example/shop#41')
    })
  })

  it('a run that started without the network says so: offline, from the local branch (worfy-polish 218)', async () => {
    await opened([run(1, { offline: true, worktree: '/projects/shop/.claude/worktrees/a', branch: 'schedule/daily-audit/2026-11-27-0740' }), run(2)])
    expect(rowText(0, 'offline')).toBe('offline')
    expect(within(rows()[0]!).getByTestId('run-offline').getAttribute('title')).toBe('git fetch failed: the run started from the local branch, not from origin')
    expect(rowText(1, 'offline')).toBeUndefined()
  })

  describe('a run over several repositories (worfy-polish 343)', () => {
    const FOLDER = '/projects/shop/.claude/worktrees/schedule-daily-audit-20261127-0740'
    const BRANCH = 'schedule/daily-audit/2026-11-27-0740'
    const PRS = ['https://github.com/example/api/pull/7', 'https://github.com/example/web/pull/9'] as const
    const at = (repository: string, over: Partial<RunRepositoryLine> = {}): RunRepositoryLine => ({ repository, worktree: `${FOLDER}/${repository}`, branch: BRANCH, base: 'abc', pr: null, ...over })
    const GONE_THERE = { worktree: null, branch: null }
    const several = (n: number, repositories: RunRepositoryLine[], over: Partial<ScheduledRun> = {}): ScheduledRun => run(n, { worktree: FOLDER, branch: BRANCH, repositories, ...over })
    const lines = (row: number): (string | null)[] => within(rows()[row]!).queryAllByTestId('run-repository').map((each) => each.textContent)

    it('each has its line: its own PR, offline, and what the run left in it; the row says the shared branch once', async () => {
      await opened([several(1, [at('api', { pr: PRS[0] }), at('apps/web', { pr: PRS[1], offline: true }), at('docs', { worktree: null }), at('tools', GONE_THERE)], { pr: PRS[0], offline: true })])
      expect(lines(0)).toEqual(['apiPR #7worktree kept', 'apps/webPR #9offlineworktree kept', 'docsbranch kept', 'toolsnothing left'])
      expect(rowText(0, 'branch')).toBe(BRANCH)
      // Said of each repository, so not of the run, and its folder holds more than files.
      expect(rowText(0, 'worktree')).toBeUndefined()
      expect(rowText(0, 'files')).toBeUndefined()
      const row = within(rows()[0]!)
      expect(row.getAllByRole('button', { name: /^PR/ }).map((each) => each.textContent)).toEqual(['PR #7', 'PR #9'])
      expect(row.getAllByTestId('run-offline')).toHaveLength(1)
      fireEvent.click(row.getByRole('button', { name: 'PR #9' }))
      await waitFor(() => expect(sent('shell.openExternal')).toEqual([{ url: PRS[1] }]))
    })

    it('while it goes nothing is kept; files alone in its folder are said, with Remove worktree', async () => {
      const onRemoveWorktree = vi.fn()
      await opened([several(1, [at('api'), at('apps/web')], { outcome: null, endedAt: null }), several(2, [at('api', GONE_THERE), at('apps/web', GONE_THERE)], { branch: null })], { onRemoveWorktree })
      expect(lines(0)).toEqual(['api', 'apps/web'])
      expect(rowText(0, 'files')).toBeUndefined()
      expect(rowText(1, 'files')).toBe('files kept in its folder')
      expect(within(rows()[0]!).queryByRole('button', { name: 'Remove worktree' })).toBeNull()
      expect(within(rows()[1]!).getByRole('button', { name: 'Remove worktree' })).toBeTruthy()
    })

    it('a run in one repository has no such lines', async () => {
      await opened([run(1, { worktree: FOLDER, branch: BRANCH, pr: PRS[0] })])
      expect(lines(0)).toEqual([])
      expect(within(rows()[0]!).queryByRole('list')).toBeNull()
      expect(rowText(0, 'worktree')).toBe('worktree kept')
    })
  })
})

describe('a window on a Linked machine', () => {
  it('reads the Schedules of that Machine and has only what its channels can do there: Pause and History', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1), schedule(2, { state: 'Paused', paused: { kind: 'user' }, next: null }), schedule(3, { state: 'Needs Accept', next: null })]
    history[uuid(1)] = [run(1, { worktree: '/projects/shop/.claude/worktrees/a' })]
    await view({ onEdit: vi.fn(), onNew: vi.fn(), onRemoveWorktree: vi.fn() })
    expect(calls.find((call) => call.channel === 'schedules.list')?.machine).toBe(LINKED)
    await waitFor(() => expect([1, 2, 3].map((n) => buttons(`schedule ${n}`))).toEqual([['Pause', 'History'], ['History'], ['History']]))
    expect(screen.queryByRole('button', { name: 'New schedule' })).toBeNull()
    press('schedule 1', 'History')
    await waitFor(() => expect(within(card('schedule 1')).getByTestId('run-worktree').textContent).toBe('worktree kept'))
    expect(within(card('schedule 1')).queryByRole('button', { name: 'Remove worktree' })).toBeNull()
  })

  it.each([
    ['names that Machine', [{ id: LINKED, name: 'Studio' }], 'Schedules run only on Studio while worfy is open there and that machine is awake.'],
    ['has no name for it', [], 'Schedules run only on the Linked machine while worfy is open there and that machine is awake.'],
  ])('says where the Schedules run: %s', async (_what, linked, line) => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    await view({}, { 'link.state': () => ({ ok: true, value: { revision: 1, linked } }) })
    await waitFor(() => expect(screen.getByText(line)).toBeTruthy())
    expect(screen.queryByText(/on this machine/)).toBeNull()
  })

  /** What this Machine's main knows of the window's Machine; null — it is not linked. */
  const linkedState = (over: Record<string, unknown> | null, revision = 1): { revision: number; machines: unknown[] } => ({
    revision,
    machines: over === null ? [] : [{ id: LINKED, online: true, sharing: 'yes', readOnly: false, epoch: 1, ...over }],
  })

  // worfy-schedules ticket 10: Pause is there with full access, and not while the access is not known.
  it.each([
    ['gives read-only access', { readOnly: true }],
    ['has not said its access yet', { sharing: 'unknown' }],
    ['stopped sharing its Projects', { sharing: 'no' }],
    ['is not among the Linked machines', null],
  ])('has no Pause when the Machine %s', async (_what, over) => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1)]
    await view({}, { 'linked.state': () => ({ ok: true, value: linkedState(over) }) })
    await act(async () => undefined)
    expect(buttons('schedule 1')).toEqual(['History'])
  })

  it.each([
    ['another one with full access does not give this one Pause', false, true, ['History']],
    ['another one with read-only access does not take Pause from this one', true, false, ['Pause', 'History']],
  ])("the access is the one of the window's Machine: %s", async (_what, otherReadOnly, readOnly, expected) => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1)]
    const state = linkedState({ readOnly })
    const other = { id: '44444444-4444-4444-8444-444444444444', online: true, sharing: 'yes', readOnly: otherReadOnly, epoch: 2 }
    await view({}, { 'linked.state': () => ({ ok: true, value: { ...state, machines: [other, ...state.machines] } }) })
    await act(async () => undefined)
    expect(buttons('schedule 1')).toEqual(expected)
  })

  it('has no Pause until main has said that the access is full, and follows its level', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1)]
    let answer!: (result: IpcResult<unknown>) => void
    await view({}, { 'linked.state': () => new Promise((resolve) => (answer = resolve)) })
    expect(buttons('schedule 1')).toEqual(['History'])
    await act(async () => answer({ ok: true, value: linkedState({}) }))
    expect(buttons('schedule 1')).toEqual(['Pause', 'History'])
    act(() => emit('linked.changed', linkedState({ readOnly: true }, 2)))
    expect(buttons('schedule 1')).toEqual(['History'])
    act(() => emit('linked.changed', linkedState({}, 3)))
    expect(buttons('schedule 1')).toEqual(['Pause', 'History'])
    expect(sent('schedules.pause')).toEqual([])
  })

  it('Pause asks that Machine with the id alone; the card then says where the pause came from, has no Resume, and keeps the focus', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1)]
    await view({}, { 'schedules.pause': () => {
      list = [schedule(1, { state: 'Paused', paused: { kind: 'linked', machine: 'Studio' }, next: null })]
      return { ok: true, value: {} }
    } })
    await waitFor(() => expect(buttons('schedule 1')).toEqual(['Pause', 'History']))
    within(card('schedule 1')).getByRole('button', { name: 'Pause' }).focus()
    press('schedule 1', 'Pause')
    await waitFor(() => expect(text('schedule 1', 'next')).toBe('Paused from Studio'))
    expect(buttons('schedule 1')).toEqual(['History'])
    expect(calls.filter(({ channel }) => channel === 'schedules.pause')).toEqual([{ channel: 'schedules.pause', input: { id: uuid(1) }, machine: LINKED }])
    // The button that had it is gone.
    await waitFor(() => expect(document.activeElement).toBe(card('schedule 1')))
  })

  it('a refusal of that Machine is said on the card, and the focus stays on Pause', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    const refusal = 'Linked machines can only view the Projects of mac: access is read-only'
    list = [schedule(1)]
    await view({}, { 'schedules.pause': () => ({ ok: false, error: refusal }) })
    await waitFor(() => expect(buttons('schedule 1')).toEqual(['Pause', 'History']))
    const button = within(card('schedule 1')).getByRole('button', { name: 'Pause' })
    button.focus()
    press('schedule 1', 'Pause')
    await waitFor(() => expect(within(card('schedule 1')).getByRole('alert').textContent).toBe(refusal))
    await act(async () => undefined)
    expect(text('schedule 1', 'state')).toBe('Active')
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(button)
  })

  it('a pause does not take the focus from where the person moved it meanwhile', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}`)
    list = [schedule(1)]
    let answer!: (result: IpcResult<unknown>) => void
    await view({}, { 'schedules.pause': () => new Promise((resolve) => (answer = resolve)) })
    await waitFor(() => expect(buttons('schedule 1')).toEqual(['Pause', 'History']))
    within(card('schedule 1')).getByRole('button', { name: 'Pause' }).focus()
    press('schedule 1', 'Pause')
    await waitFor(() => expect(sent('schedules.pause')).toHaveLength(1))
    const history = within(card('schedule 1')).getByRole('button', { name: 'History' })
    history.focus()
    list = [schedule(1, { state: 'Paused', paused: { kind: 'linked', machine: 'Studio' }, next: null })]
    await act(async () => answer({ ok: true, value: {} }))
    await waitFor(() => expect(buttons('schedule 1')).toEqual(['History']))
    await act(async () => undefined)
    expect(document.activeElement).toBe(history)
  })
})

describe('the count on the View button', () => {
  // Since worfy-project-panel ticket 09 the count is the Asks of main's hub of Asks (`asks.get`, `asks.changed`) of every
  // Project: here the hub is asksOf over the Schedules of each Project.
  it('is the Schedules that need the person in every Project: Needs Accept, and Paused after failures', async () => {
    const { asksOf } = await import('../../src/shared/asks/asks')
    let revision = 1
    const asksFor = (projectId: string) => ({
      projectId,
      revision: (revision += 1),
      asks: asksOf({ now: NOW, sessions: [], autopilot: null, dismissedRuns: [], tickets: [], ticketAnswers: [], pullRequests: null, readyToCheck: [], schedules: list.filter((each) => each.projectId === projectId) }),
    })
    list = [
      schedule(1),
      schedule(2, { state: 'Needs Accept' }),
      schedule(3, { state: 'Paused', paused: { kind: 'failures' } }),
      schedule(4, { state: 'Paused', paused: { kind: 'user' } }),
      // Counted once; and one whose dates are over waits for nobody.
      schedule(5, { state: 'Needs Accept', paused: { kind: 'failures' } }),
      schedule(6, { state: 'Finished', paused: { kind: 'failures' } }),
      // Another Project's, not the open one: counted too.
      schedule(7, { state: 'Needs Accept', projectId: DOCS }),
    ]
    preload({ 'asks.get': (input) => ({ ok: true, value: asksFor((input as { projectId: string }).projectId) }) })
    const { VIEW_BUTTONS } = await import('../../src/renderer/shell/views')
    const entry = VIEW_BUTTONS.find(({ id }) => id === 'schedules')!
    function Badge() {
      const badge = entry.button.useBadge()
      return <p>{badge === undefined ? 'none' : `${badge.count} ${badge.tone} ${badge.label}`}</p>
    }
    render(<Badge />)
    expect(screen.getByText('none')).toBeTruthy()
    expect(await screen.findByText('4 blocked 4 Schedules need you')).toBeTruthy()
    list = [schedule(2, { state: 'Needs Accept' })]
    await act(async () => {
      emit('asks.changed', asksFor(SHOP))
      emit('asks.changed', asksFor(DOCS))
    })
    expect(await screen.findByText('1 blocked 1 Schedule needs you')).toBeTruthy()
    list = [schedule(1)]
    await act(async () => emit('asks.changed', asksFor(SHOP)))
    expect(await screen.findByText('none')).toBeTruthy()
  })
})
