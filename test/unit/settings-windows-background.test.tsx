// Settings → General on Windows (worfy-schedules ticket 11, src/renderer/settings/GeneralSection.tsx): «Keep worfy running
// in the background while schedules are active» and «Start worfy when I sign in», both off on a Machine that chose
// nothing, each sent to main as its own field; neither is shown on macOS. Over the real renderer IPC client and a fake
// preload. How main keeps the choice and what it does with it is checked in test/unit/schedule-windows-background.test.ts.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { AppSettings } from '../../src/shared/settings/app-settings'

const settings = (choice: Partial<Pick<AppSettings, 'backgroundWhileScheduled' | 'startAtSignIn'>> = {}): AppSettings => ({
  interfaceScale: 1,
  sidebar: { collapsed: {}, visible: { normal: true, focus: true } },
  autoCompactWindow: { orchestrator: 400_000, other: 500_000 },
  memoryIndicator: true,
  ...choice,
  revision: 1,
})

const BACKGROUND = 'Keep worfy running in the background while schedules are active'
const SIGN_IN = 'Start worfy when I sign in'

function preload(state: AppSettings): unknown[] {
  const sets: unknown[] = []
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      if (channel === 'appSettings.get') return Promise.resolve({ ok: true, value: state } as never)
      if (channel === 'appSettings.set') {
        sets.push(input)
        return Promise.resolve({ ok: true, value: state } as IpcResult<unknown> as never)
      }
      return Promise.resolve({ ok: false, error: `no ${channel} here` } as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return sets
}

async function mount(platform: 'windows' | 'mac' | 'linux', state: AppSettings): Promise<unknown[]> {
  document.documentElement.dataset.platform = platform
  const sets = preload(state)
  const section = await import('../../src/renderer/settings/GeneralSection')
  render(<section.default />)
  return sets
}

beforeEach(() => {
  // useAppSettings keeps its state in a module: every test starts with a fresh one.
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.platform
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('Settings → General, the background and the sign-in on Windows', () => {
  it('shows both switches off on a Machine that chose nothing', async () => {
    await mount('windows', settings())
    await waitFor(() => expect(screen.getByRole('switch', { name: BACKGROUND })).toBeTruthy())
    expect(screen.getByRole('switch', { name: BACKGROUND }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: SIGN_IN }).getAttribute('aria-checked')).toBe('false')
  })

  it('shows the choice in force, and sends each switch as its own field', async () => {
    const sets = await mount('windows', settings({ backgroundWhileScheduled: true }))
    await waitFor(() => expect(screen.getByRole('switch', { name: BACKGROUND }).getAttribute('aria-checked')).toBe('true'))
    fireEvent.click(screen.getByRole('switch', { name: BACKGROUND }))
    fireEvent.click(screen.getByRole('switch', { name: SIGN_IN }))
    await waitFor(() => expect(sets).toEqual([{ backgroundWhileScheduled: false }, { startAtSignIn: true }]))
  })

  it.each(['mac', 'linux'] as const)('shows neither switch on %s', async (platform) => {
    await mount(platform, settings({ backgroundWhileScheduled: true, startAtSignIn: true }))
    await waitFor(() => expect(screen.getByTestId('settings-version-row')).toBeTruthy())
    expect(screen.queryByRole('switch', { name: BACKGROUND })).toBeNull()
    expect(screen.queryByRole('switch', { name: SIGN_IN })).toBeNull()
  })
})
