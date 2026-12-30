// The weekly analytics in the window (worfy-insights ticket 12; src/renderer/insights/week/) over a fake preload: without the key
// of worfy's developer it is nowhere — no View button, no row of the Command palette, no field in Settings — and with one it is
// in all three; what the view shows of a week, and what it says when there are no fresh numbers. What main answers is
// test/contract/insights-week-read.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Week } from '../../src/shared/insights/week'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { WeekProblem, WeekRead } from '../../src/shared/ipc/insights-week'
import { leaveReturnable, openReturnable, setView, useNavigation } from '../../src/renderer/session/navigation'
import { SettingRow } from '../../src/renderer/settings/controls'
import { closeSettings, useSettingsWindow } from '../../src/renderer/settings/settings-window'
import { AppShell } from '../../src/renderer/shell/AppShell'
import { ToolbarView } from '../../src/renderer/shell/Toolbar'
import { OwnerKey } from '../../src/renderer/insights/week/OwnerKey'
import { askForKey, useWeeks } from '../../src/renderer/insights/week/store'
import { WeekView } from '../../src/renderer/insights/week/WeekView'
import { ms } from '../time-scale'

const KEY = 'an-invented-key-of-the-owner-0123456789'
const sample: Week = { ...(JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/insights/week.json'), 'utf8')) as Week), repo: 'someone/private-errors' }
const EMPTY: Week = {
  ...sample,
  week: '2027-W05',
  installs: { sent: 0, change: -22, quarantined: 0, newestBuild: null, onNewest: 0 },
  errors: { total: 0, new: 0, back: 0, fixed: 0, top: [] },
  features: { used: [], nobody: sample.features.used.map(({ feature }) => feature) },
  code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 },
  promises: { problem: null, list: [] },
  diagnoses: { total: 0, rejected: 0, right: 0, wrong: 0 },
  server: { ...sample.server, spent: 0 },
}
const BEFORE: Week = { ...sample, week: '2027-W06', features: { ...sample.features, used: [{ feature: 'terminal', installs: 18 }] } }
const READ = '2027-02-22T07:07:00.000Z'

let kept: boolean
let setKey: (key: string | null) => IpcResult<void>
/** Main's answer to a read, by the week asked for. */
let answers: (week: string | null) => WeekRead | Promise<WeekRead>
let asked: (string | null)[]
let opened: string[]
const listeners = new Set<(has: boolean) => void>()
const tell = (has: boolean): void => {
  kept = has
  for (const listener of listeners) listener(has)
}

// One for the whole file: the store asks main once per window load.
;(globalThis as { worfy?: WorfyBridge }).worfy = {
  invoke: async (channel: string, input: unknown) => {
    if (channel === 'insights.week.has') return { ok: true, value: kept }
    if (channel === 'insights.week.setKey') return setKey(input as string | null)
    if (channel === 'insights.week.read') {
      asked.push(input as string | null)
      return { ok: true, value: await answers(input as string | null) }
    }
    if (channel === 'shell.openExternal') return { ok: true, value: void opened.push((input as { url: string }).url) }
    return { ok: false, error: `${channel}: not in this test` }
  },
  on: (channel: string, listener: (payload: never) => void) => {
    if (channel === 'insights.week.changed') listeners.add((has) => listener(has as never))
    return 1
  },
  off: () => undefined,
} as unknown as WorfyBridge

const fresh = (numbers: Week): WeekRead => ({ problem: null, numbers, read: READ })
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const area = (name: string): HTMLElement => screen.getByRole('region', { name })
const row = (key: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row="${key}"]`)!
const details = (): HTMLElement => area('Details')

// jsdom has no layout: the palette asks its chosen row into view.
Element.prototype.scrollIntoView = () => undefined

beforeEach(() => {
  asked = []
  opened = []
  setKey = (key) => {
    tell(key !== null)
    return { ok: true, value: undefined }
  }
  answers = (week) => fresh(week === '2027-W06' ? BEFORE : week === '2027-W05' ? EMPTY : { ...sample, week: week ?? '2027-W07' })
  // The hooks of the rest of the window say what this fake main does not answer.
  for (const name of ['error', 'warn'] as const) vi.spyOn(console, name).mockImplementation(() => {})
  // The store follows main from its first hook on; each test begins as a window without a key.
  const { unmount } = render(<OwnerKey />)
  unmount()
  kept = false
})
afterEach(() => {
  cleanup()
  act(() => {
    closeSettings()
    useNavigation.setState({ view: 'canvas' })
  })
  tell(false)
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

/** The window as main.tsx draws it: the view is the one of session/navigation.ts. */
function Window() {
  const view = useNavigation((state) => state.view)
  return <AppShell view={view} onViewChange={(next) => useNavigation.setState({ view: next })} />
}
const button = () => screen.queryByRole('button', { name: 'Analytics' })
async function typeInPalette(query: string): Promise<HTMLElement | null> {
  if (screen.queryByTestId('command-palette') === null) fireEvent.click(screen.getByTestId('palette-trigger'))
  await settle()
  fireEvent.change(screen.getByTestId('palette-input'), { target: { value: query } })
  await settle()
  return within(screen.getByTestId('command-palette')).queryByText('Show weekly analytics')
}
async function closePalette(): Promise<void> {
  fireEvent.keyDown(screen.getByTestId('palette-input'), { key: 'Escape' })
  await settle()
}
const field = () => screen.queryByLabelText('Owner key')

describe('who sees it', () => {
  it('nobody without a key; with one it is on the rail, in the Command palette and in Settings; once removed it is gone', async () => {
    render(<Window />)
    act(() => tell(false))
    await settle()
    expect(button()).toBeNull()
    for (const query of ['', 'analytics', 'weekly', 'show weekly', 'show weekly analytic', 'insights']) expect(await typeInPalette(query), query).toBeNull()

    // Its whole name leads to the field of the key, which is not on the page otherwise.
    const command = await typeInPalette('  Show  WEEKLY analytics ')
    expect(command).not.toBeNull()
    fireEvent.click(command!)
    await waitFor(() => expect(field()).not.toBeNull(), { timeout: ms(10_000) })
    await waitFor(() => expect(document.activeElement).toBe(field()), { timeout: ms(10_000) })
    expect([field()!.getAttribute('type'), screen.queryByRole('button', { name: 'Remove' })]).toEqual(['password', null])
    fireEvent.change(field()!, { target: { value: KEY } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await settle()
    expect((field() as HTMLInputElement).value).toBe('')
    expect(screen.getByTestId('settings-owner-key').textContent).toContain('The key is kept')
    act(() => closeSettings())
    await settle()

    expect(within(within(screen.getByRole('navigation', { name: 'Sidebar' })).getByRole('group', { name: 'Views' })).getAllByRole('button').at(-1)).toBe(button())
    const shown = await typeInPalette('analytics')
    fireEvent.click(shown!)
    await settle()
    expect([useNavigation.getState().view, button()!.getAttribute('aria-pressed')]).toEqual(['week', 'true'])
    expect(screen.getByRole('main', { name: 'Weekly analytics' })).toBeTruthy()
    expect(within(area('Errors')).getAllByRole('button')).toHaveLength(10)

    // Remove, from the section that is open: the field stays until Settings are closed only if it was asked for.
    act(() => useSettingsWindow.setState({ open: true, section: 'DiagnosticsSection' }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await settle()
    expect([field(), button(), screen.queryByTestId('week-view'), useNavigation.getState().view]).toEqual([null, null, null, 'canvas'])
    act(() => closeSettings())
    await settle()
    expect(await typeInPalette('weekly analytics')).toBeNull()
    await closePalette()
    expect(useWeeks.getState()).toMatchObject({ has: false, weeks: {}, shown: null, list: null })
  }, ms(60_000))

  it('nobody in a window that shows a Linked machine', async () => {
    window.history.replaceState(null, '', '/?machine=studio')
    vi.resetModules()
    kept = true
    const { useWeekCommand, useWeekly } = await import('../../src/renderer/insights/week/store')
    const Probe = () => <p>{JSON.stringify([useWeekly(), useWeekCommand()])}</p>
    render(<Probe />)
    await settle()
    expect(screen.getByText('[false,null]')).toBeTruthy()
  })

  it('nobody who goes back to it after the key was removed', async () => {
    act(() => tell(true))
    render(<OwnerKey />)
    const back = (): string => {
      act(() => {
        setView('week')
        openReturnable('history')
      })
      return useNavigation.getState().view
    }
    expect(back()).toBe('history')
    act(() => leaveReturnable('history'))
    expect(useNavigation.getState().view).toBe('week')
    back()
    act(() => tell(false))
    expect(useNavigation.getState().view).toBe('history')
    act(() => leaveReturnable('history'))
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('without a rail it is the last button of the header, after the line, and only there', async () => {
    render(<ToolbarView items={[]} view="week" onViewChange={() => {}} sidebarVisible={false} onToggleSidebar={() => {}} layout={{ header: ['canvas'], rail: [], footer: ['session'] }} />)
    expect(button()).toBeNull()
    act(() => tell(true))
    const group = screen.getByRole('group', { name: 'View' })
    expect([...group.children].map((each) => each.getAttribute('aria-label') ?? each.className)).toEqual(['Canvas', 'w-view-zone__line', 'Analytics'])
    expect(button()!.getAttribute('aria-pressed')).toBe('true')
  })

  it('has a fixed place: the button is neither dragged nor moved, and has no menu', async () => {
    render(<Window />)
    act(() => tell(true))
    const own = button()!
    expect([own.getAttribute('draggable'), own.dataset['zone']]).toEqual(['false', undefined])
    fireEvent.contextMenu(own)
    fireEvent.keyDown(own, { key: 'F10', shiftKey: true })
    await settle()
    expect(screen.queryByTestId('view-button-menu')).toBeNull()
  })
})

describe('the field of the key', () => {
  it('says why a key was not kept, and keeps what was typed', async () => {
    act(() => tell(true))
    setKey = () => ({ ok: false, error: 'insights.week.setKey: the disk is full' })
    render(<OwnerKey />)
    fireEvent.change(field()!, { target: { value: KEY } })
    fireEvent.submit(field()!.closest('form')!)
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('Not kept: insights.week.setKey: the disk is full')
    expect((field() as HTMLInputElement).value).toBe(KEY)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('Not removed')
  })

  // jsdom keeps the focus on a button that turned inactive, Chromium drops it to the page: so where it is has to be a control that works.
  it.each([
    ['is kept', { ok: true, value: undefined } as IpcResult<void>, ''],
    ['is not kept', { ok: false, error: 'the disk is full' } as IpcResult<void>, KEY],
  ])('has the focus after Save, whether the key %s', async (_, answer, left) => {
    setKey = () => {
      if (answer.ok) tell(true)
      return answer
    }
    act(() => {
      tell(false)
      askForKey()
    })
    render(<OwnerKey />)
    fireEvent.change(field()!, { target: { value: KEY } })
    const save = screen.getByRole('button', { name: 'Save' })
    act(() => save.focus())
    fireEvent.click(save)
    expect(document.activeElement).toBe(field())
    await settle()
    expect([document.activeElement, (field() as HTMLInputElement).value]).toEqual([field(), left])
  })

  it.each(['the keyboard', 'the mouse'])('Remove by %s leaves the focus on the next row of the page, or on its own while that stays', async (by) => {
    act(() => tell(true))
    const page = (
      <>
        <SettingRow label="Before">
          <button type="button">Send</button>
        </SettingRow>
        <OwnerKey />
        <SettingRow label="After" testId="after">
          <button type="button">Open</button>
        </SettingRow>
      </>
    )
    render(page)
    const remove = async (): Promise<void> => {
      const own = screen.getByRole('button', { name: 'Remove' })
      if (by === 'the mouse') fireEvent.pointerDown(own)
      act(() => own.focus())
      fireEvent.click(own)
      await settle()
    }
    await remove()
    expect([field(), document.activeElement]).toEqual([null, screen.getByTestId('after')])
    act(() => {
      askForKey()
      tell(true)
    })
    await remove()
    expect(field()).not.toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('settings-owner-key'))
  })
})

async function open(): Promise<void> {
  act(() => tell(true))
  render(<WeekView shown />)
  await settle()
}

describe('a week', () => {
  it('shows its six parts, and first the details of the first promise', async () => {
    await open()
    expect(screen.getAllByRole('region').map((each) => each.dataset['area'])).toEqual(['week', 'errors', 'promises', 'usage', 'totals', 'details'])
    const week = area('Week 7, 15 – 21 Feb 2027')
    expect([...week.querySelectorAll('dl > div')].map((each) => `${each.querySelector('dd')?.textContent} ${each.querySelector('dt')?.textContent}`)).toEqual([
      '23 installations sent a report',
      '+2 since W06',
      '19 on the newest build, 3646',
      '1 in quarantine',
    ])
    expect(week.textContent).toContain('W08 is not over yet')
    expect(row('promise:worfy-jira').getAttribute('aria-pressed')).toBe('true')
    // In words, and the decision stays with the owner.
    expect(details().textContent).toContain('Less than half of the promise. You decide: worfy changes nothing by itself.')
    expect(within(details()).queryAllByRole('button')).toEqual([])
  })

  it.each([
    ['worfy-sleep', 'Keep', 'The promise is kept.'],
    ['worfy-machines', 'Not enough data', 'Fewer than 8 active installations: the numbers say nothing.'],
    ['worfy-live-stories', 'day 9 of 14', 'The days still run. The proposal comes on day 14.'],
  ])('says what the numbers speak for: %s', async (id, said, meaning) => {
    await open()
    fireEvent.click(row(`promise:${id}`))
    expect(row(`promise:${id}`).textContent).toContain(said)
    expect(details().textContent).toContain(meaning)
  })

  it('says of an error that came too often how much too often', async () => {
    const [, sleep] = sample.promises.list
    answers = () => fresh({ ...sample, promises: { problem: null, list: [{ ...sleep!, got: 4, proposal: 'REWORK' }] } })
    await open()
    expect(row('promise:worfy-sleep').textContent).toContain('4 cases, at most 2')
    expect(details().textContent).toContain('More cases than promised, but at most twice as many.')
  })

  it('tells a Feature nobody came back to from one nobody used', async () => {
    await open()
    const usage = area('Usage')
    expect(usage.textContent).toMatch(/13 used\s*1 one day\s*1 not used/)
    expect(within(within(usage).getByRole('group', { name: 'Used on one day at most' })).getAllByRole('button').map((each) => each.textContent)).toEqual(['Linked machines1 day'])
    expect(within(within(usage).getByRole('group', { name: 'Nobody used' })).getAllByRole('button').map((each) => each.textContent)).toEqual(['Habits0'])
    fireEvent.click(row('feature:machines'))
    expect(details().textContent).toContain('It was used in this week, but nobody came back to it on a second day.')
    expect(details().textContent).not.toContain('Nobody used it')
    fireEvent.click(row('feature:habits'))
    expect(details().textContent).toContain('Nobody used it in this week.')
    // With the week before beside it, which was read without being shown.
    fireEvent.click(row('feature:terminal'))
    expect(details().textContent).toContain('19 installations used it on two or more days of this week.')
    expect(details().textContent).toMatch(/in W06\s*18|18\s*in W06/)
    expect(asked).toEqual([null, '2027-W06'])
  })

  it('shows a Feature and a trouble this worfy does not know by the name of the server', async () => {
    answers = () => fresh({ ...sample, features: { used: [{ feature: 'telepathy', installs: 1 }], nobody: ['constructor'] }, server: { ...sample.server, waits: ['issues', 'disk'] } })
    await open()
    expect(row('feature:telepathy').textContent).toBe('telepathy1')
    expect(row('feature:constructor').textContent).toBe('constructor0')
    expect(screen.getByRole('status').textContent).toContain('GitHub refuses the token of the server')
    expect(screen.getByRole('status').textContent).toContain('Something waits on the server: disk.')
  })

  it('shows the text of an error as text, and opens its issue in the browser', async () => {
    await open()
    fireEvent.click(row('error:47e5c93b80fa1d26'))
    expect(details().querySelector('.w-week__template')?.textContent).toContain('the answer has <b>no text</b>:')
    expect(screen.getByTestId('week-view').querySelectorAll('.w-week__template b')).toHaveLength(0)
    expect(details().textContent).toContain('No issue yet')
    fireEvent.click(row('error:b07c55e1a9d3f264'))
    fireEvent.click(within(details()).getByRole('button', { name: 'Open issue #44' }))
    expect(opened).toEqual(['https://github.com/someone/private-errors/issues/44'])
  })

  it('leaves the number of an issue alone when the server does not name the repository', async () => {
    answers = () => fresh({ ...sample, repo: undefined })
    await open()
    fireEvent.click(row('error:b07c55e1a9d3f264'))
    expect(details().textContent).toContain('Issue #44')
    expect(within(details()).queryAllByRole('button')).toEqual([])
  })

  it('goes through the rows of an area with the arrow keys, one Tab stop each', async () => {
    await open()
    const usage = within(area('Usage')).getAllByRole('button')
    expect(usage.filter((each) => each.tabIndex === 0)).toEqual([usage[0]])
    act(() => usage[0]!.focus())
    fireEvent.keyDown(usage[0]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(usage[0])
    fireEvent.keyDown(usage[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(usage[1])
    expect(details().textContent).toContain('Terminal')
    fireEvent.keyDown(usage[1]!, { key: 'End' })
    expect([document.activeElement, usage.at(-1)!.tabIndex, usage[0]!.tabIndex]).toEqual([usage.at(-1), 0, -1])
  })

  it('without one report says so once, and its areas have no numbers', async () => {
    answers = () => fresh(EMPTY)
    await open()
    expect(area('Week 5, 1 – 7 Feb 2027').textContent).toContain('No installation sent a report in this week.')
    for (const name of ['Errors', 'Promises', 'Usage', 'Totals', 'Details']) expect(area(name).textContent, name).toBe(`${name}No numbers for this week.`)
    expect(document.querySelectorAll('[data-row]')).toHaveLength(0)
  })

  it('without one report still shows a promise and the money of its month', async () => {
    answers = () => fresh({ ...EMPTY, promises: sample.promises, server: sample.server })
    await open()
    expect(row('promise:worfy-jira')).toBeTruthy()
    expect([...document.querySelectorAll<HTMLElement>('[data-row]')].map((each) => each.dataset['row']).slice(-2)).toEqual(['money', 'causes'])
    expect(row('money').textContent).toBe('Spent in Feb$3.84 of $50.00')
  })
})

describe('the weeks', () => {
  it('are chosen by a button each, the older ones from a list', async () => {
    const weeks = Array.from({ length: 9 }, (_, index) => `2027-W${String(7 - index).padStart(2, '0')}`).filter((week) => week > '2027-W00')
    const many = [...weeks, '2026-W53', '2026-W52']
    answers = (week) => fresh({ ...sample, week: week ?? '2027-W07', weeks: many })
    await open()
    const group = within(screen.getByRole('group', { name: 'Week' }))
    expect(group.getAllByRole('button').map((each) => [each.textContent, each.getAttribute('aria-pressed')])).toEqual([['W07', 'true'], ['W06', 'false'], ['W05', 'false'], ['W04', 'false'], ['W03', 'false'], ['W02', 'false']])
    fireEvent.click(group.getByRole('button', { name: 'W05' }))
    await settle()
    expect(area('Week 5, 1 – 7 Feb 2027')).toBeTruthy()
    fireEvent.click(screen.getByRole('combobox', { name: 'Earlier weeks' }))
    fireEvent.click(screen.getByRole('option', { name: /W53/ }))
    await settle()
    expect(area('Week 53, 28 Dec 2026 – 3 Jan 2027')).toBeTruthy()
    expect(group.getAllByRole('button').every((each) => each.getAttribute('aria-pressed') === 'false')).toBe(true)
    // The newest is asked for as "the last one", so the window hears of the next week when there is one.
    asked = []
    fireEvent.click(group.getByRole('button', { name: 'W07' }))
    await settle()
    expect([asked, screen.getByRole('heading', { level: 1 }).textContent]).toEqual([[null], 'Week 7, 15 – 21 Feb 2027'])
  })

  const title = (): string | null => screen.getByRole('heading', { level: 1 }).textContent
  const press = async (name: string): Promise<void> => {
    fireEvent.click(screen.getByRole('button', { name }))
    await settle()
  }

  it('that the schedule has not counted yet has a button too, and each button opens its own week', async () => {
    // On a Monday before 06:07 UTC the server names week 7 as the last one, and its list ends with week 6.
    answers = (week) => fresh({ ...sample, week: week ?? '2027-W07', weeks: ['2027-W06', '2027-W05'] })
    await open()
    expect(within(screen.getByRole('group', { name: 'Week' })).getAllByRole('button').map((each) => each.textContent)).toEqual(['W07', 'W06', 'W05'])
    await press('W06')
    expect(title()).toContain('Week 6,')
    await press('Read again')
    expect(title()).toContain('Week 6,')
    await press('W07')
    expect(title()).toContain('Week 7,')
  })

  it('stay the one that was pressed when the next week begins, which then has a button', async () => {
    await open()
    await press('W07')
    answers = (week) => fresh({ ...sample, week: week ?? '2027-W08', running: '2027-W09', weeks: ['2027-W08', ...sample.weeks] })
    await press('Read again')
    expect(title()).toContain('Week 7,')
    expect(screen.getByRole('status').parentElement?.textContent).toContain('W09 is not over yet')
    await press('W08')
    expect(title()).toContain('Week 8,')
  })

  // worfy-polish ticket 612: the answer for an older week says which week runs now, so also which one has ended.
  it('have a button for the week that has just ended while an older one is read again, before the schedule has counted it', async () => {
    await open()
    await press('W06')
    answers = (week) => fresh({ ...sample, week: week ?? '2027-W08', running: '2027-W09' })
    await press('Read again')
    expect(title()).toContain('Week 6,')
    expect(within(screen.getByRole('group', { name: 'Week' })).getAllByRole('button').map((each) => each.textContent)).toEqual(['W08', 'W07', 'W06', 'W05', 'W04'])
    asked = []
    await press('W08')
    expect([asked[0], title()]).toEqual([null, 'Week 8, 22 – 28 Feb 2027'])
  })

  it('go on to the next one by themselves while none was pressed', async () => {
    await open()
    answers = (week) => fresh({ ...sample, week: week ?? '2027-W08', running: '2027-W09', weeks: ['2027-W08', ...sample.weeks] })
    await press('Read again')
    expect(title()).toContain('Week 8,')
  })

  it('ask again for the week before when it could not be read', async () => {
    const whole = answers
    answers = (week) => (week === null ? whole(null) : { problem: { kind: 'offline' }, numbers: null, read: null })
    await open()
    fireEvent.click(row('feature:terminal'))
    expect(details().textContent).not.toContain('in W06')
    answers = whole
    await press('Read again')
    expect(details().textContent).toContain('in W06')
    asked = []
    await press('Read again')
    expect(asked).toEqual([null])
  })

  it('show the one chosen last, whichever answer comes last', async () => {
    await open()
    const waiting: (() => void)[] = []
    answers = (week) => new Promise((resolve) => waiting.push(() => resolve(fresh({ ...sample, week: week! }))))
    fireEvent.click(screen.getByRole('button', { name: 'W05' }))
    fireEvent.click(screen.getByRole('button', { name: 'W04' }))
    expect(screen.getByRole('status').textContent).toBe('Reading the numbers…')
    await waitFor(() => expect(waiting).toHaveLength(2), { timeout: ms(10_000) })
    waiting[1]!()
    await settle()
    waiting[0]!()
    await settle()
    expect(area('Week 4, 25 – 31 Jan 2027')).toBeTruthy()
  })

  it('are read anew each time the view is shown, and with another key', async () => {
    act(() => tell(true))
    const { rerender } = render(<WeekView shown={false} />)
    await settle()
    expect(asked).toEqual([])
    rerender(<WeekView shown />)
    await settle()
    rerender(<WeekView shown={false} />)
    rerender(<WeekView shown />)
    await settle()
    expect(asked.filter((week) => week === null)).toHaveLength(2)
    act(() => tell(true))
    await settle()
    expect(asked.filter((week) => week === null)).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
    await settle()
    expect(asked.filter((week) => week === null)).toHaveLength(4)
  })
})

describe('without fresh numbers', () => {
  const year = new Date(READ).getFullYear() === new Date().getFullYear() ? '' : ' 2027'
  const at = `22 Feb${year} at ${String(new Date(READ).getHours()).padStart(2, '0')}:07`

  it.each<[WeekProblem, string]>([
    [{ kind: 'offline' }, 'The server does not answer.'],
    [{ kind: 'refused' }, 'The key does not fit.'],
    [{ kind: 'answer', status: 500 }, 'The server answered with an error (500).'],
    [{ kind: 'answer', status: null }, 'This worfy cannot read the answer of the server: a newer one may.'],
  ])('shows those read last, with their date: %j', async (problem, said) => {
    answers = () => ({ problem, numbers: sample, read: READ })
    await open()
    expect(screen.getByRole('status').textContent).toContain(`${said} These are the numbers read last, on ${at}.`)
    expect(within(area('Errors')).getAllByRole('button')).toHaveLength(10)
  })

  it.each<[WeekProblem, string]>([
    [{ kind: 'offline' }, 'The server does not answer.'],
    [{ kind: 'no-server' }, 'The server is not set up yet: this worfy has no address to ask.'],
    [{ kind: 'no-week' }, 'The server has no numbers for this week.'],
  ])('says why there are none: %j', async (problem, said) => {
    answers = () => ({ problem, numbers: null, read: null })
    await open()
    expect(area('Weekly analytics').textContent).toContain(said)
    expect(screen.getByRole('status').textContent).toBe(said)
    expect(screen.queryByRole('region', { name: 'Errors' })).toBeNull()
  })

  it('leads from a key that does not fit to its field', async () => {
    answers = () => ({ problem: { kind: 'refused' }, numbers: null, read: null })
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Change the key' }))
    expect(useSettingsWindow.getState()).toMatchObject({ open: true, section: 'DiagnosticsSection' })
    expect(useWeeks.getState().asked).toBe(true)
    act(() => closeSettings())
    expect(useWeeks.getState().asked).toBe(false)
  })

  it('shows what the server says of its promises', async () => {
    answers = () => fresh({ ...sample, promises: { ...sample.promises, problem: 'promises.json was not read: GitHub answered 503' } })
    await open()
    expect(screen.getByRole('status').textContent).toBe('promises.json was not read: GitHub answered 503')
  })
})
