// Settings → Schedules (src/renderer/settings/SchedulesSection.tsx, worfy-schedules ticket 04): the two thresholds of the
// Limits for scheduled runs, over the real renderer IPC client and a fake preload of this Machine. A choice goes to main
// as that field alone; main's answer is what the section shows. How main keeps the choice is checked in
// test/contract/app-settings.test.ts, what it does in test/unit/schedule-limits.test.ts.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'

const settings = (revision: number, scheduleLimits?: AppSettings['scheduleLimits']): AppSettings => ({
  ...defaultAppSettings(),
  ...(scheduleLimits === undefined ? {} : { scheduleLimits }),
  revision,
})

interface FakeMain {
  sets: { input: unknown; answer: (result: IpcResult<unknown>) => void }[]
}

function preload(state: AppSettings): FakeMain {
  const main: FakeMain = { sets: [] }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      if (channel === 'appSettings.get') return Promise.resolve({ ok: true, value: state } as never)
      if (channel === 'appSettings.set') return new Promise((resolve) => main.sets.push({ input, answer: resolve as (result: IpcResult<unknown>) => void }))
      return Promise.resolve({ ok: false, error: `no ${channel} here` } as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(state: AppSettings): Promise<FakeMain> {
  const main = preload(state)
  const section = await import('../../src/renderer/settings/SchedulesSection')
  render(<section.default />)
  return main
}

const FIVE_HOUR = '5-hour window threshold'
const WEEKLY = 'Weekly threshold'
const select = (name: string): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('combobox', { name })
/** The options of the Select `name`, which this opens. */
const options = (name: string): (string | null)[] => {
  fireEvent.click(select(name))
  return within(screen.getByRole('listbox', { name })).getAllByRole('option').map((option) => option.textContent)
}
const pick = (name: string, option: string): void => {
  fireEvent.click(select(name))
  fireEvent.click(within(screen.getByRole('listbox', { name })).getByRole('option', { name: option }))
}

describe('Settings → Schedules', () => {
  it('a Machine that chose nothing shows both thresholds: 80 % and the week off', async () => {
    await mount(settings(1))
    await waitFor(() => expect(select(FIVE_HOUR).textContent).toContain('80 %'))
    expect(select(WEEKLY).textContent).toContain('Off')
    expect(screen.getByTestId('settings-schedules-five-hour-row').textContent).toContain(FIVE_HOUR)
    expect(screen.getByTestId('settings-schedules-week-row').textContent).toContain(WEEKLY)
  })

  it('shows what the person chose, a value outside the offered ones too', async () => {
    await mount(settings(1, { fiveHour: 63, week: 90 }))
    await waitFor(() => expect(select(FIVE_HOUR).textContent).toContain('63 %'))
    expect(select(WEEKLY).textContent).toContain('90 %')
    expect(options(FIVE_HOUR)).toEqual(['50 %', '55 %', '60 %', '63 %', '65 %', '70 %', '75 %', '80 %', '85 %', '90 %', '95 %', '100 %'])
  })

  it('offers the same shares for the week, after Off', async () => {
    await mount(settings(1))
    await waitFor(() => expect(select(WEEKLY).textContent).toContain('Off'))
    expect(options(WEEKLY)).toEqual(['Off', '50 %', '55 %', '60 %', '65 %', '70 %', '75 %', '80 %', '85 %', '90 %', '95 %', '100 %'])
  })

  it('a pick goes to main as that threshold alone, and shows once main answers; Off is null', async () => {
    const main = await mount(settings(1))
    await waitFor(() => expect(select(FIVE_HOUR).textContent).toContain('80 %'))
    pick(FIVE_HOUR, '65 %')
    await act(async () => main.sets[0]!.answer({ ok: true, value: settings(2, { fiveHour: 65 }) }))
    expect(select(FIVE_HOUR).textContent).toContain('65 %')
    pick(WEEKLY, '90 %')
    await act(async () => main.sets[1]!.answer({ ok: true, value: settings(3, { fiveHour: 65, week: 90 }) }))
    expect(select(WEEKLY).textContent).toContain('90 %')
    pick(WEEKLY, 'Off')
    await act(async () => main.sets[2]!.answer({ ok: true, value: settings(4, { fiveHour: 65, week: null }) }))
    expect(select(WEEKLY).textContent).toContain('Off')
    expect(main.sets.map((each) => each.input)).toEqual([{ scheduleLimits: { fiveHour: 65 } }, { scheduleLimits: { week: 90 } }, { scheduleLimits: { week: null } }])
  })

  it('says why a choice was not saved, and the threshold stays as it was', async () => {
    const main = await mount(settings(1))
    await waitFor(() => expect(select(FIVE_HOUR).textContent).toContain('80 %'))
    pick(FIVE_HOUR, '50 %')
    await act(async () => main.sets[0]!.answer({ ok: false, error: 'the disk is full' }))
    expect(screen.getByRole('alert').textContent).toContain('Not saved: the disk is full')
    expect(select(FIVE_HOUR).textContent).toContain('80 %')
    pick(FIVE_HOUR, '50 %')
    await act(async () => main.sets[1]!.answer({ ok: true, value: settings(2, { fiveHour: 50 }) }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
