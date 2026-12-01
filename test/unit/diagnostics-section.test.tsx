// Settings → Diagnostics (worfy-perf ticket 03; src/renderer/settings/DiagnosticsSection.tsx) over a fake preload: the
// blocks over 200 ms by day with the most frequent labels, as `diagnostics.blocks` answers them; the empty log; and
// "Open log folder", which asks main to open the folder.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { BlockDay } from '../../src/shared/ipc/diagnostics'

let calls: string[]

function preload(blocks: IpcResult<{ days: BlockDay[] }>, open: IpcResult<void> = { ok: true, value: undefined }): void {
  calls = []
  const bridge: WorfyBridge = {
    invoke: (channel) => {
      calls.push(channel)
      if (channel === 'diagnostics.blocks') return Promise.resolve(blocks as never)
      if (channel === 'diagnostics.openFolder') return Promise.resolve(open as never)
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
      '2026-12-01claudeHome.subagents × 3, timer:stages.refresh × 2, bindings.signals × 17 blocks',
      '2026-11-28unknown × 11 block',
    ])
    expect(screen.queryByText('No blocks over 200 ms')).toBeNull()
  })

  it('an empty log says "No blocks over 200 ms"', async () => {
    preload({ ok: true, value: { days: [] } })
    await mount()
    expect(screen.getByText('No blocks over 200 ms')).toBeTruthy()
    expect(screen.queryAllByTestId('settings-diagnostics-day')).toEqual([])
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
})
