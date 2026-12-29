// Settings → Diagnostics (worfy-perf ticket 03, worfy-polish ticket 226; src/renderer/settings/DiagnosticsSection.tsx)
// over a fake preload: the blocks of main over 200 ms and the long frames of the window by day, with the most frequent
// labels, as `diagnostics.blocks` answers them; the newest lines of both logs with label and length; the empty logs;
// "Open log folder", which asks main to open the folder; and "Record CPU profile", which records, can be stopped, and
// says where the files went without naming them.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { BlockDay, RecentLine } from '../../src/shared/ipc/diagnostics'
import { ms } from '../time-scale'

let calls: string[]

interface Blocks {
  days: BlockDay[]
  rendererDays?: BlockDay[]
  recent?: RecentLine[]
}

/** The answers of `diagnostics.cpuProfile`, one per call, in order; a pending one is resolved by the test. */
let profileAnswers: (() => Promise<IpcResult<{ saved: number }>>)[]

function preload(blocks: IpcResult<Blocks>, open: IpcResult<void> = { ok: true, value: undefined }): void {
  calls = []
  profileAnswers = []
  const full = blocks.ok ? { ok: true, value: { rendererDays: [], recent: [], ...blocks.value } } : blocks
  const bridge: WorfyBridge = {
    invoke: (channel) => {
      if (channel.startsWith('diagnostics.')) calls.push(channel)
      if (channel === 'diagnostics.blocks') return Promise.resolve(full as never)
      if (channel === 'diagnostics.openFolder') return Promise.resolve(open as never)
      if (channel === 'diagnostics.cpuProfile') return (profileAnswers.shift() ?? (() => Promise.resolve({ ok: true, value: { saved: 2 } })))() as never
      return Promise.resolve({ ok: false, error: `no ${channel} here` } as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const settle = () => act(async () => undefined)

async function mount() {
  const { default: DiagnosticsSection } = await import('../../src/renderer/settings/DiagnosticsSection')
  render(<DiagnosticsSection />)
  await settle()
}

// The first import takes seconds on a busy computer: not at the cost of a test.
beforeAll(() => import('../../src/renderer/settings/DiagnosticsSection'), ms(120_000))

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('Settings → Diagnostics', () => {
  it('shows each day with its number of blocks and its most frequent labels, the newest first', async () => {
    preload({
      ok: true,
      value: {
        days: [
          {
            day: '2026-12-01',
            blocks: 7,
            labels: [
              { label: 'claudeHome.subagents', blocks: 3 },
              { label: 'timer:stages.refresh', blocks: 2 },
              { label: 'bindings.signals', blocks: 1 },
            ],
          },
          { day: '2026-11-28', blocks: 1, labels: [{ label: 'unknown', blocks: 1 }] },
        ],
      },
    })
    await mount()
    const days = screen.getAllByTestId('settings-diagnostics-day')
    expect(days.map((row) => row.textContent)).toEqual([
      '2026-12-01Main: claudeHome.subagents × 3, timer:stages.refresh × 2, bindings.signals × 17 blocks',
      '2026-11-28Main: unknown × 11 block',
    ])
    expect(screen.queryByText(/^No blocks over 200 ms/)).toBeNull()
  })

  it('puts the long frames of the window next to the blocks of main, on the same day and on a day of their own', async () => {
    preload({
      ok: true,
      value: {
        days: [{ day: '2026-12-06', blocks: 2, labels: [{ label: 'epic-status.parse', blocks: 2 }] }],
        rendererDays: [
          { day: '2026-12-06', blocks: 3, labels: [{ label: 'render', blocks: 2 }, { label: 'TimerHandler:setInterval>tick', blocks: 1 }] },
          { day: '2026-12-05', blocks: 1, labels: [{ label: 'render', blocks: 1 }] },
        ],
      },
    })
    await mount()
    expect(screen.getAllByTestId('settings-diagnostics-day').map((row) => row.textContent)).toEqual([
      '2026-12-06Main: epic-status.parse × 2 · Window: render × 2, TimerHandler:setInterval>tick × 12 blocks · 3 long frames',
      '2026-12-05Window: render × 11 long frame',
    ])
  })

  it('lists the newest lines of both logs with where, label and length', async () => {
    const at = (hour: number, minute: number): number => new Date(2026, 11, 6, hour, minute, 5).getTime()
    preload({
      ok: true,
      value: {
        days: [{ day: '2026-12-06', blocks: 1, labels: [{ label: 'epic-status.parse', blocks: 1 }] }],
        rendererDays: [{ day: '2026-12-06', blocks: 1, labels: [{ label: 'render', blocks: 1 }] }],
        recent: [
          { source: 'main', at: at(14, 3), ms: 312, label: 'epic-status.parse' },
          { source: 'renderer', at: at(9, 41), ms: 140, label: 'render' },
        ],
      },
    })
    await mount()
    expect(screen.getAllByTestId('settings-diagnostics-recent').map((row) => row.textContent)).toEqual([
      '12-06 14:03:05Main · epic-status.parse312 ms',
      '12-06 09:41:05Window · render140 ms',
    ])
  })

  it('empty logs say so, and list no lines', async () => {
    preload({ ok: true, value: { days: [] } })
    await mount()
    expect(screen.getByText('No blocks over 200 ms and no frames of 100 ms or more in the last 14 days')).toBeTruthy()
    expect(screen.queryAllByTestId('settings-diagnostics-day')).toEqual([])
    expect(screen.queryAllByTestId('settings-diagnostics-recent')).toEqual([])
  })

  it('logs with older lines only: none in the last 14 days, and the newest lines are listed (worfy-polish ticket 548)', async () => {
    preload({ ok: true, value: { days: [], recent: [{ source: 'main', at: new Date(2026, 10, 2, 14, 3, 5).getTime(), ms: 312, label: 'epic-status.parse' }] } })
    await mount()
    expect(screen.getByTestId('settings-diagnostics-empty').textContent).toBe('No blocks over 200 ms and no frames of 100 ms or more in the last 14 days')
    expect(screen.getAllByTestId('settings-diagnostics-recent').map((row) => row.textContent)).toEqual(['11-02 14:03:05Main · epic-status.parse312 ms'])
  })

  it('a log that cannot be read says so', async () => {
    preload({ ok: false, error: 'diagnostics.blocks: EACCES' })
    await mount()
    expect(screen.getByRole('alert').textContent).toContain('The log could not be read')
  })

  it('"Open log folder" asks main to open the folder, and says when it did not open', async () => {
    preload({ ok: true, value: { days: [] } }, { ok: false, error: 'diagnostics.openFolder: Failed to open path' })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Open log folder' }))
    await settle()
    expect(calls).toEqual(['diagnostics.blocks', 'diagnostics.openFolder'])
    expect(within(screen.getByTestId('settings-diagnostics')).getByRole('alert').textContent).toContain('The folder did not open')
  })

  it('"Record CPU profile" records; while it records the button stops it; then it says the files are in the log folder', async () => {
    preload({ ok: true, value: { days: [] } })
    let finish: (answer: IpcResult<{ saved: number }>) => void = () => undefined
    profileAnswers.push(() => new Promise((resolve) => (finish = resolve)))
    profileAnswers.push(() => Promise.resolve({ ok: true, value: { saved: 2 } }))
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Record CPU profile' }))
    await settle()
    expect(screen.getByText(/Recording for 30 s/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Stop and save' }))
    await settle()
    finish({ ok: true, value: { saved: 2 } })
    await settle()
    expect(calls).toEqual(['diagnostics.blocks', 'diagnostics.cpuProfile', 'diagnostics.cpuProfile'])
    expect(screen.getByText('2 CPU profiles saved in the log folder.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Record CPU profile' })).toBeTruthy()
  })

  it('a CPU profile that failed says why', async () => {
    preload({ ok: true, value: { days: [] } })
    profileAnswers.push(() => Promise.resolve({ ok: false, error: 'diagnostics.cpuProfile: Another debugger is already attached' }))
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Record CPU profile' }))
    await settle()
    const alert = within(screen.getByTestId('settings-diagnostics')).getByRole('alert').textContent
    expect(alert).toContain('The CPU profile was not saved:')
    expect(alert).toContain('Another debugger is already attached')
    expect(screen.getByRole('button', { name: 'Record CPU profile' })).toBeTruthy()
  })
})
