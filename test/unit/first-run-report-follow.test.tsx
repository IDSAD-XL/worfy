// The checks shown follow `firstRun.reportChanged` (src/renderer/shell/first-run-store.ts, worfy-harness-guarantees
// ticket 09, review round 1): the rows "Harness on Claude Code" come after the check answered, and the screen and the
// Health section show them without "Check again". The preload bridge is the test's own.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Check, FirstRunReport } from '../../src/shared/ipc/first-run'

const listeners = new Map<string, (payload: unknown) => void>()
let subscriptions = 0
const invoke = vi.fn((channel: string): Promise<unknown> => Promise.resolve(channel === 'firstRun.checks' ? { ok: true, value: report('unknown') } : { ok: true, value: undefined }))
;(globalThis as { worfy?: WorfyBridge }).worfy = {
  invoke,
  on: (channel: string, handler: (payload: unknown) => void) => {
    listeners.set(channel, handler)
    subscriptions += 1
    return subscriptions
  },
  off: () => undefined,
} as unknown as WorfyBridge

const { closeFirstRun, followFirstRunReport, openFirstRun, useFirstRun } = await import('../../src/renderer/shell/first-run-store')

function report(status: Check['status']): FirstRunReport {
  const row: Check = { id: 'harness-claude-terminal', group: 'Harness', title: 'Harness on Claude Code', status, severity: 'non-critical', detail: status, hint: '', command: null, actions: [] }
  return { checks: [row], checkedAt: new Date(0).toISOString() }
}
const send = (next: FirstRunReport): void => listeners.get('firstRun.reportChanged')?.(next)
const shown = (): string | undefined => useFirstRun.getState().report?.checks[0]?.status

afterEach(() => {
  closeFirstRun()
})

describe('the checks shown follow firstRun.reportChanged', () => {
  it('a change of the report replaces the checks shown; nothing shown takes nothing; it subscribes once', async () => {
    followFirstRunReport()
    followFirstRunReport()
    expect(subscriptions).toBe(1)
    send(report('fail'))
    expect(useFirstRun.getState().report).toBeNull()
    openFirstRun()
    await vi.waitFor(() => expect(shown()).toBe('unknown'))
    send(report('fail'))
    expect(shown()).toBe('fail')
    closeFirstRun()
    send(report('ok'))
    expect(useFirstRun.getState().report).toBeNull()
  })
})
