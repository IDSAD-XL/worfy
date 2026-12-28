// The toast of a computer that runs out of memory (src/renderer/memory/pressure-toast.ts, worfy-polish ticket 550).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryWarning } from '../../src/shared/memory'
import { createMemoryPressureToast, MEMORY_TOAST_KEY } from '../../src/renderer/memory/pressure-toast'
import { dismissToast, pressToastAction, resetToasts, toasts } from '../../src/renderer/toast/toasts'

const GB = 1024 * 1024
const warning = (id: string, sessionId = 'session-1'): MemoryWarning => ({
  id,
  sessionId,
  who: 'The Orchestrator of demo',
  availableKb: 4 * GB,
  totalKb: 48 * GB,
  usedKb: 31 * GB,
  programs: [{ name: 'tsc', count: 24 }],
})
const shown = () => toasts.getState().toasts.filter((each) => each.key === MEMORY_TOAST_KEY)

beforeEach(() => resetToasts())

describe('the toast of low memory', () => {
  it('names the Session and has Interrupt and Open for it', async () => {
    const interrupt = vi.fn(() => Promise.resolve(null))
    const open = vi.fn()
    const follow = createMemoryPressureToast({ interrupt, open })
    follow(warning('a'))
    expect(shown()).toHaveLength(1)
    expect(shown()[0]?.text).toContain('The Orchestrator of demo uses 31.0 GB (tsc ×24).')
    expect(shown()[0]?.actions?.map((each) => each.label)).toEqual(['Interrupt', 'Open'])
    pressToastAction(shown()[0]!.id, 1)
    expect(open).toHaveBeenCalledExactlyOnceWith('session-1')
    follow(warning('b', 'session-2'))
    pressToastAction(shown()[0]!.id, 0)
    expect(interrupt).toHaveBeenCalledExactlyOnceWith('session-2')
    await Promise.resolve()
    expect(shown()).toHaveLength(0)
  })

  it('is told once per warning, stays closed when closed, and goes with the warning', () => {
    const follow = createMemoryPressureToast({ interrupt: () => Promise.resolve(null), open: () => undefined })
    follow(warning('a'))
    dismissToast(MEMORY_TOAST_KEY)
    follow(warning('a'))
    expect(shown()).toHaveLength(0)
    follow(warning('b'))
    expect(shown()).toHaveLength(1)
    follow(null)
    expect(shown()).toHaveLength(0)
  })

  it('says why Interrupt stopped nothing', async () => {
    const follow = createMemoryPressureToast({ interrupt: () => Promise.resolve('Nothing to interrupt'), open: () => undefined })
    follow(warning('a'))
    pressToastAction(shown()[0]!.id, 0)
    await vi.waitFor(() => expect(shown()[0]).toMatchObject({ kind: 'error', text: 'Nothing to interrupt' }))
  })
})
