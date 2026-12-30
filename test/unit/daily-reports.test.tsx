// The rows of the daily Reports in Settings -> Diagnostics (worfy-insights ticket 05; src/renderer/insights/DailyReports.tsx)
// over a fake preload: the switch, when the last Report went, the window that shows it, and the id of this installation.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { rowFound, wordsOf } from '../../src/renderer/settings/search'
import { NOTICE_CAUSES_HERE, NOTICE_TEXT } from '../../src/shared/insights/notice'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { InsightsState } from '../../src/shared/ipc/insights'
import { ms } from '../time-scale'

const INSTALL = '33333333-3333-4333-8333-333333333333'
const SENT: InsightsState = { available: true, on: true, stopped: false, toTell: false, causesHere: false, lastSent: '2026-12-01T12:05:00.000Z', withoutTexts: false, refused: null, install: INSTALL }
/** The bytes as they went: on one line. */
const REPORT = '{"v":1,"day":"2026-11-30","errors":[]}'
const DIAGNOSIS = '{"v":1,"outcome":"cause","cause":"The timer is never cleared."}'

let turned: unknown[]
let copied: string[]
let tellState: (state: InsightsState) => void

function preload(state: InsightsState, { report = REPORT as string | null, diagnosis = null as string | null, saved = true } = {}): void {
  turned = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      if (channel === 'insights.state') return Promise.resolve({ ok: true, value: state })
      if (channel === 'insights.lastReport') return Promise.resolve({ ok: true, value: report })
      if (channel === 'insights.lastDiagnosis') return Promise.resolve({ ok: true, value: diagnosis })
      if (channel === 'insights.turn') {
        turned.push(input)
        if (!saved) return Promise.resolve({ ok: false, error: 'the disk is full' })
        tellState({ ...state, on: input as boolean })
        return Promise.resolve({ ok: true, value: undefined })
      }
      return Promise.resolve({ ok: false, error: `no ${channel} here` })
    },
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'insights.changed') tellState = (next) => listener(next as never)
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
}

const settle = () => act(async () => undefined)
async function mount() {
  const { DailyReports } = await import('../../src/renderer/insights/DailyReports')
  render(<DailyReports />)
  await settle()
}
const text = (id: string) => screen.getByTestId(id).textContent
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}

// The first import takes seconds on a busy computer: not at the cost of a test.
beforeAll(() => import('../../src/renderer/insights/DailyReports'), ms(120_000))
beforeEach(() => {
  vi.resetModules()
  copied = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (value: string) => Promise.resolve(void copied.push(value)) } })
})
afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('the daily Reports in Settings', () => {
  it('the switch turns them off and on', async () => {
    preload(SENT)
    await mount()
    const toggle = screen.getByRole('switch', { name: 'Send daily reports' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await settle()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    await settle()
    expect(turned).toEqual([false, true])
  })

  it('say in the words of the notice who else may get the lines of an error, and the search finds it', async () => {
    preload(SENT)
    await mount()
    const causes = NOTICE_TEXT.filter((each) => each.includes('Anthropic'))
    expect(causes).toHaveLength(1)
    for (const said of causes) expect(text('settings-insights-row')).toContain(said)
    // Nobody reads of a search that is not theirs. Where the server asks for it, it stands there too.
    expect(text('settings-insights-row')).not.toContain('Claude limits')
    act(() => tellState({ ...SENT, causesHere: true }))
    expect(text('settings-insights-row')).toContain(NOTICE_CAUSES_HERE)
    const { reportRows } = await import('../../src/renderer/insights/report-rows')
    expect(rowFound({ title: 'Diagnostics', rows: [], words: '', whole: false }, reportRows.reports, wordsOf('cause Anthropic'))).toBe(true)
  })

  it('a change that was not saved says why', async () => {
    preload(SENT, { saved: false })
    await mount()
    fireEvent.click(screen.getByRole('switch'))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('Not saved: the disk is full')
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('shows the last Report spread over lines, and copies the very text that was sent', async () => {
    preload(SENT)
    await mount()
    expect(text('settings-insights-last')).toContain('Last sent: 2026-12-01')
    await press('Show what was sent')
    expect(text('insights-report-text')).toBe(JSON.stringify(JSON.parse(REPORT), null, 2))
    await press('Copy')
    expect(copied).toEqual([REPORT])
    await press('Close')
    expect(screen.queryByTestId('insights-report')).toBeNull()
  })

  it('shows the last cause Claude looked for here beside the Report, and copies both; without one it names none', async () => {
    preload(SENT, { diagnosis: DIAGNOSIS })
    await mount()
    await press('Show what was sent')
    expect(text('insights-report-text')).toBe(JSON.stringify(JSON.parse(REPORT), null, 2))
    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual(['What was sent', 'The last cause of an error Claude looked for on this computer', 'The last report'])
    expect(text('insights-diagnosis-text')).toBe(JSON.stringify(JSON.parse(DIAGNOSIS), null, 2))
    await press('Copy')
    expect(copied).toEqual([`${DIAGNOSIS}\n${REPORT}`])
    await press('Close')
    preload(SENT)
    await press('Show what was sent')
    expect(text('insights-report')).not.toContain('Claude')
  })

  it('says so when the last Report is gone', async () => {
    preload(SENT, { report: null })
    await mount()
    await press('Show what was sent')
    expect(screen.getByRole('alert').textContent).toBe('The report is not on this computer any more.')
  })

  it('copies the installation ID; before the first Report there is none, and nothing to show', async () => {
    preload({ ...SENT, lastSent: null, install: null })
    await mount()
    expect(text('settings-insights-last')).toContain('Nothing sent yet')
    expect(screen.getByRole('button', { name: 'Show what was sent' }).hasAttribute('disabled') || screen.getByRole('button', { name: 'Show what was sent' }).getAttribute('aria-disabled') === 'true').toBe(true)
    expect(screen.queryByRole('button', { name: 'Copy the installation ID' })).toBeNull()
    act(() => tellState(SENT))
    expect(text('settings-insights-install')).toContain(INSTALL)
    await press('Copy the installation ID')
    expect(copied).toEqual([INSTALL])
  })

  it('without an address the switch is off, cannot be pressed, and says why; the other rows are away', async () => {
    preload({ ...SENT, available: false, on: false, lastSent: null, install: null })
    await mount()
    const toggle = screen.getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    await settle()
    expect(turned).toEqual([])
    expect(text('settings-insights-row')).toContain('This worfy has no address to send reports to, so it counts and sends nothing.')
    expect(screen.queryByTestId('settings-insights-last')).toBeNull()
    expect(screen.queryByTestId('settings-insights-install')).toBeNull()
  })

  it('is off as main says, whatever the settings say', async () => {
    // A refusal that outlived the settings: their default is on.
    preload({ ...SENT, on: false })
    await mount()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
  })

  it('says that the server refused a Report', async () => {
    preload({ ...SENT, lastSent: null, refused: { day: '2026-11-30', status: 413 } })
    await mount()
    expect(text('settings-insights-last')).toContain('Nothing sent yet')
    expect(text('settings-insights-last')).toContain('The server refused the report of 2026-11-30 (413). It was sent and then deleted here.')
    act(() => tellState(SENT))
    expect(text('settings-insights-last')).not.toContain('refused')
  })

  it('says that the last Report went without the texts of its errors, only while it is so', async () => {
    preload({ ...SENT, withoutTexts: true })
    await mount()
    expect(text('settings-insights-last')).toContain('Last sent: 2026-12-01')
    expect(text('settings-insights-last')).toContain('It went without the texts of its errors: worfy could not read all the names it hides in them. app.log says why.')
    act(() => tellState(SENT))
    expect(text('settings-insights-last')).not.toContain('without the texts')
  })

  it('says that the developer asked this build to stop', async () => {
    preload({ ...SENT, stopped: true })
    await mount()
    expect(text('settings-insights-row')).toContain('The developer asked this build to count and send nothing more.')
  })
})
