// The decision to wake and the checks of Slack and Jira as the app wires them (src/main/assistant/wake/app.ts,
// src/main/assistant/schedule/app.ts, src/main/assistant/sources/app.ts; worfy-polish ticket 446): what the user put out
// of sight wakes nothing, and a paid check asks the app's Limits and the duty that shows its items. The duties, the
// settings, the Project store and the scheduler are the app's own over a temporary data folder; the attention core
// and the Limits stand in. No Claude Code starts.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LimitsState } from '../../src/shared/agent/limits'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { AssistantWake } from '../../src/main/assistant/wake/planner'

const app = vi.hoisted(() => ({ items: [] as AttentionItem[], limits: { windows: {} } as LimitsState, changed: new Set<() => void>() }))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-wake-app-'))
vi.stubEnv('WORFY_DATA_DIR', temp)

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))
vi.mock('../../src/main/assistant/core/app', () => ({ appAttentionCore: () => ({ items: (scope: string | null) => (scope === null ? app.items : []), subscribe: () => () => undefined }) }))
vi.mock('../../src/main/agent/limits', async (original) => ({
  ...(await original<object>()),
  appLimits: () => ({
    snapshot: () => app.limits,
    subscribe: (listener: () => void) => {
      app.changed.add(listener)
      return () => app.changed.delete(listener)
    },
  }),
}))

const { startAssistantWake } = await import('../../src/main/assistant/wake/app')
const { appDuties } = await import('../../src/main/assistant/duties/app')
const { checkScheduler, startCheckScheduler } = await import('../../src/main/assistant/schedule/app')
const { sourceChecks } = await import('../../src/main/assistant/sources/app')
const { appSettingsStore } = await import('../../src/main/settings/store')
const { removeTree } = await import('../../src/main/storage/remove')

const power = { on: () => undefined, removeListener: () => undefined }
const HOUR = 60 * 60_000
const stops: (() => void)[] = []
/** The day of the test, one later each time: the files of the data folder outlive a repeat. */
let day = 0

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23 + day++, 12, 0) })
  app.limits = { windows: {} }
  app.items = []
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  vi.useRealTimers()
})
afterAll(() => {
  vi.unstubAllEnvs()
  removeTree(temp)
})

const stopped = (id: string): AttentionItem => ({
  id,
  source: 'autopilot',
  projectId: null,
  subject: { kind: 'run', id, label: id },
  kind: 'run-stopped',
  text: 'a Run stopped',
  startedAt: Date.now(),
  updatedAt: Date.now(),
  revision: 'r1',
  state: 'new',
  duty: 'work-stalled',
  events: 1,
})

it('a stopped Run of a duty that is off wakes nobody; the duty turned on, it wakes at once', async () => {
  appDuties().configure('work-stalled', { enabled: false })
  const wakes: AssistantWake[] = []
  const loop = startAssistantWake((wake) => void wakes.push(wake), power)!
  stops.push(() => loop.stop())
  await vi.advanceTimersByTimeAsync(1000)
  const id = `run-${day}`
  app.items = [stopped(id)]
  await vi.advanceTimersByTimeAsync(2 * HOUR)
  expect(wakes).toEqual([])
  appDuties().configure('work-stalled', { enabled: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(wakes.map((wake) => [wake.reason, wake.items.map((item) => item.id)])).toEqual([['urgent', [id]]])
})

it('the week of another model, used up, holds no wake of the Assistant, which is on Opus; the week of Opus does (worfy-polish ticket 610)', async () => {
  const wakes: AssistantWake[] = []
  const refused = { utilization: 1, resetsAt: Date.now() / 1000 + 72 * 3600, status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
  app.limits = { windows: { seven_day_opus: refused, seven_day_sonnet: refused } }
  const loop = startAssistantWake((wake) => void wakes.push(wake), power)!
  stops.push(() => loop.stop())
  app.items = [stopped(`run-${day}`)]
  await vi.advanceTimersByTimeAsync(2 * HOUR)
  expect(wakes).toEqual([])
  app.limits = { windows: { seven_day_sonnet: refused } }
  for (const listener of [...app.changed]) listener()
  await vi.advanceTimersByTimeAsync(0)
  expect(wakes.map((wake) => wake.reason)).toEqual(['urgent'])
})

it('the check of Slack waits for the Limits of the app and goes when they let it, only while its duty is enabled', async () => {
  appSettingsStore().set({ assistant: { on: true }, assistantSchedule: { checks: { slack: { enabled: true, sleepOutsideWorkHours: false } } } })
  appDuties().configure('source:slack', { enabled: true })
  const resetsAt = Date.now() / 1000 + 5 * 3600
  app.limits = { windows: { five_hour: { utilization: 0.9, resetsAt, status: 'allowed', receivedAt: Date.now(), source: 'sdk' } } }
  const run = vi.fn(() => Promise.resolve())
  stops.push(sourceChecks().register('slack', run), startCheckScheduler(power))
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(run).not.toHaveBeenCalled()
  expect(checkScheduler().nextRun('slack')).toBe(resetsAt * 1000)
  // Above 80 % the person's own click still goes; refused, it does not.
  expect(checkScheduler().whyNotNow('slack')).toBeNull()
  app.limits = { windows: {} }
  for (const listener of [...app.changed]) listener()
  await vi.advanceTimersByTimeAsync(0)
  expect(run).toHaveBeenCalledTimes(1)
  appDuties().configure('source:slack', { enabled: false })
  await vi.advanceTimersByTimeAsync(2 * HOUR)
  expect(run).toHaveBeenCalledTimes(1)
  expect(checkScheduler().whyNotNow('slack')).toBe('not-registered')
})

it('the week of another model, used up, holds no check of Slack, which asks Haiku; the week of Haiku does (worfy-polish ticket 615)', async () => {
  appSettingsStore().set({ assistant: { on: true }, assistantSchedule: { checks: { slack: { enabled: true, sleepOutsideWorkHours: false } } } })
  appDuties().configure('source:slack', { enabled: true })
  const resetsAt = Date.now() / 1000 + 72 * 3600
  const refused = { utilization: 1, resetsAt, status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
  app.limits = { windows: { seven_day_haiku: refused, seven_day_sonnet: refused } }
  const run = vi.fn(() => Promise.resolve())
  stops.push(sourceChecks().register('slack', run), startCheckScheduler(power))
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(run).not.toHaveBeenCalled()
  expect([checkScheduler().nextRun('slack'), checkScheduler().whyNotNow('slack')]).toEqual([resetsAt * 1000, 'limits'])
  app.limits = { windows: { seven_day_opus: refused, seven_day_sonnet: refused } }
  for (const listener of [...app.changed]) listener()
  await vi.advanceTimersByTimeAsync(0)
  expect(run).toHaveBeenCalledTimes(1)
  appDuties().configure('source:slack', { enabled: false })
})
