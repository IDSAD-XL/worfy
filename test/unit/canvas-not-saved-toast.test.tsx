// The toast of a Canvas main could not write to the disk (src/renderer/canvas/not-saved-toast.ts; worfy-polish ticket
// 464): one per Project with its name and the reason, whichever Project is shown; gone or "is saved" once main wrote it;
// a window that opens later asks for what is not saved. IPC is replaced; the toast store and its component are real.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LayoutSavingEvent, LayoutUnsaved } from '../../src/shared/ipc/layout'
import { ToastRegion } from '../../src/renderer/toast/ToastRegion'
import { resetToasts, TOAST_MS, toasts } from '../../src/renderer/toast/toasts'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
}))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: ipc.invoke,
  subscribe: (channel: string, handler: (payload: unknown) => void) => {
    ipc.handlers.set(channel, handler)
    return () => ipc.handlers.delete(channel)
  },
}))

const { CANVAS_NOT_SAVED_TEST_ID, installCanvasNotSavedToasts } = await import('../../src/renderer/canvas/not-saved-toast')

let uninstall: () => void = () => undefined
/** Main's answer to `layout.unsaved`, given when the test calls it. */
let answer: (value: LayoutUnsaved[]) => Promise<void>

const say = (saving: LayoutSavingEvent): void => act(() => ipc.handlers.get('layout.saving')!(saving))
const failed = (projectId: string, name: string, reason = 'the disk is full'): LayoutSavingEvent => ({ state: 'failed', projectId, name, reason })
const shown = () => screen.queryAllByTestId(CANVAS_NOT_SAVED_TEST_ID).map((toast) => toast.textContent)
const TEXT = 'The Canvas of shop could not be saved: the disk is full. worfy tries again by itself; until then, quitting worfy asks first, as the last changes would be lost.'

beforeEach(() => {
  resetToasts()
  ipc.handlers.clear()
  ipc.invoke.mockReset()
  const asked = new Promise<LayoutUnsaved[]>((resolve) => {
    answer = async (value) => {
      resolve(value)
      await act(async () => undefined)
    }
  })
  ipc.invoke.mockImplementation(() => asked.then((value) => ({ ok: true, value })))
  uninstall = installCanvasNotSavedToasts()
  render(<ToastRegion projectId="another" />)
})

afterEach(() => {
  uninstall()
  act(() => resetToasts())
  vi.useRealTimers()
})

describe('the toast of a Canvas that is not saved', () => {
  it('names the Project and the reason, also while another Project is shown, and stays; another reason replaces it', () => {
    vi.useFakeTimers()
    say(failed('p1', 'shop'))
    act(() => vi.advanceTimersByTime(10 * TOAST_MS))
    expect(shown()).toEqual([expect.stringContaining(TEXT)])
    say(failed('p1', 'shop', 'the disk is read-only'))
    expect(shown()).toEqual([expect.stringContaining('could not be saved: the disk is read-only.')])
  })

  it('once main wrote it, the toast says so and goes away by itself', () => {
    vi.useFakeTimers()
    say(failed('p1', 'shop'))
    say(failed('p2', 'club'))
    say({ state: 'saved', projectId: 'p1', name: 'shop' })
    // The alerts come before the other toasts on the page.
    expect(shown()).toEqual([expect.stringContaining('The Canvas of club could not be saved'), expect.stringContaining('The Canvas of shop is saved.')])
    act(() => vi.advanceTimersByTime(TOAST_MS))
    expect(shown()).toEqual([expect.stringContaining('The Canvas of club')])
  })

  it('a Project that left the list takes its toast away', () => {
    say(failed('p1', 'shop'))
    say({ state: 'dropped', projectId: 'p1' })
    expect(shown()).toEqual([])
  })

  it('a window that opens while a write fails asks for it; what main said meanwhile is newer than the answer', async () => {
    expect(ipc.invoke.mock.calls).toEqual([['layout.unsaved']])
    say({ state: 'dropped', projectId: 'p2' })
    await answer([
      { projectId: 'p1', name: 'shop', reason: 'the disk is full' },
      { projectId: 'p2', name: 'club', reason: 'the disk is full' },
    ])
    expect(shown()).toEqual([expect.stringContaining(TEXT)])
  })

  it('an answer after the uninstall shows nothing', async () => {
    uninstall()
    await answer([{ projectId: 'p1', name: 'shop', reason: 'the disk is full' }])
    expect(toasts.getState().toasts).toEqual([])
    expect(ipc.handlers.size).toBe(0)
  })
})
