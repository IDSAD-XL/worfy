// The toast of a Product Session that ended while its files may not be saved (src/renderer/product/not-saved-toast.ts;
// worfy-polish ticket 453): main's `product.notSaved` shows its reason in one error toast of the Project. IPC is replaced;
// the toast store and its component are real.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastRegion } from '../../src/renderer/toast/ToastRegion'
import { resetToasts } from '../../src/renderer/toast/toasts'

const ipc = vi.hoisted(() => ({ handlers: new Map<string, (payload: unknown) => void>() }))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  subscribe: (channel: string, handler: (payload: unknown) => void) => {
    ipc.handlers.set(channel, handler)
    return () => ipc.handlers.delete(channel)
  },
}))

const { installNotSavedToasts, NOT_SAVED_TEST_ID } = await import('../../src/renderer/product/not-saved-toast')

const AUTOPILOT = 'Autopilot runs the Orchestrator now: nothing was sent. Save again after Autopilot stops.'
const tell = (projectId: string, answer: string): void => act(() => ipc.handlers.get('product.notSaved')!({ projectId, answer }))
let uninstall: () => void

beforeEach(() => {
  resetToasts()
  uninstall = installNotSavedToasts()
})
afterEach(() => uninstall())

it('shows the reason in one toast of the Project, which stays until it is closed', () => {
  vi.useFakeTimers()
  try {
    render(<ToastRegion projectId="p1" />)
    tell('p1', AUTOPILOT)
    act(() => vi.advanceTimersByTime(60_000))
    expect(within(screen.getByRole('alert')).getByTestId(NOT_SAVED_TEST_ID).textContent).toContain(`The Product Session ended, and its files may not be saved. ${AUTOPILOT}`)
    // Close, then Archive of the same Node: the second reason takes the place of the first.
    tell('p1', 'Could not check docs/product for changes: no git. Nothing was sent.')
    expect(screen.getByTestId(NOT_SAVED_TEST_ID).textContent).toContain('no git')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByTestId(NOT_SAVED_TEST_ID)).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('waits for its Project: another Project on screen does not show it', () => {
  const { rerender } = render(<ToastRegion projectId="p2" />)
  tell('p1', AUTOPILOT)
  expect(screen.queryByTestId(NOT_SAVED_TEST_ID)).toBeNull()
  rerender(<ToastRegion projectId="p1" />)
  expect(screen.getByTestId(NOT_SAVED_TEST_ID)).toBeTruthy()
})
