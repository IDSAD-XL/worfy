// The toast «Fixed: …» (worfy-insights ticket 11): the window (src/renderer/update/fixed-toast.ts, with the toasts of Update)
// over the real handlers, the real count of the errors and the Worker of the server (insights-fixed-main.ts).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { InsightsState } from '../../src/shared/ipc/insights'
import { updateSnapshotSchema, type UpdateSnapshot } from '../../src/shared/ipc/update'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0', getAppPath: () => '/app', getPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))
// All of Settings hangs on it, and every window here loads its renderer anew.
vi.mock('../../src/renderer/settings/settings-window', () => ({ openSettings: () => undefined }))

interface MainWindow {
  invoke: (channel: string, input: unknown) => Promise<{ ok: boolean }> | undefined
  follow: (listener: { state: (state: InsightsState) => void; fixed: () => void }) => void
  close: () => void
  reload: () => void
}
/** What insightsFixedMain (insights-fixed-main.ts, main's code, which the web tests' types do not follow) answers. */
interface Main {
  start: (build: number) => void
  server: { online: boolean }
  error: (text: string, times: number, build: number) => void
  look: () => void
  waiting: () => number
  cases: () => { count: number; shown: number | null }[]
  send: () => Promise<void>
  fix: (text: string, fixedIn: number, tellUsers: string) => void
  turn: (on: boolean) => void
  kept: () => boolean
  busy: (is: boolean) => void
  window: (id: number) => MainWindow
  stop: () => void
}

const OLD = 3490
const NEW = 3541
const DAY = 24 * 60 * 60_000
const LINE = 'Fixed: Autopilot no longer stops after sleep. You hit this 3 times.'
type LastRestart = NonNullable<UpdateSnapshot['lastRestart']>
const UPDATED: LastRestart = { ok: true, action: 'install', version: '0.4.3541' }

let main: Main
let front: MockInstance<() => boolean>
let opened: MainWindow[]

// The first import of the whole window takes seconds on a busy computer: not at the cost of a test.
beforeAll(() => Promise.all(['./insights-fixed-main', '../../src/renderer/toast/ToastRegion', '../../src/renderer/update/fixed-toast'].map((path) => import(path))), ms(120_000))
beforeEach(async () => {
  front = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.parse('2027-02-15T12:00:00.000Z') })
  opened = []
  const path: string = './insights-fixed-main'
  const { insightsFixedMain } = (await import(path)) as { insightsFixedMain: () => Promise<Main> }
  main = await insightsFixedMain()
  main.start(OLD)
})
afterEach(() => {
  cleanup()
  for (const window of opened) window.close()
  main.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))

/** The errors come, and the day ends: its Report waits. */
async function dayWith(errors: readonly (readonly [text: string, times: number])[], build = OLD): Promise<void> {
  for (const [text, times] of errors) main.error(text, times, build)
  const before = main.waiting()
  vi.setSystemTime(Date.now() + DAY)
  main.look()
  // The time the round of the count waits for; what is left of the waiting is for the files.
  await pass(1_000)
  await vi.waitFor(() => expect(main.waiting()).toBe(before + 1), { timeout: ms(10_000) })
}
const send = () => act(() => main.send())
/** An error came three times in the old build, and the server says it is fixed in the new one. */
async function fixed(): Promise<void> {
  await dayWith([['it stopped', 3]])
  await main.send()
  main.fix('it stopped', NEW, 'Autopilot no longer stops after sleep')
  await dayWith([])
  await main.send()
}

/** A window of worfy: a renderer of its own over the bridge of `id`, whose Update says `lastRestart`. */
async function openWindow(id: number, lastRestart: LastRestart | null = null, enabled = true) {
  const own = main.window(id)
  opened.push(own)
  vi.resetModules()
  const answers: Record<string, unknown> = {
    'update.state': updateSnapshotSchema.parse({ enabled, checking: false, lastRestart }),
    'appSettings.get': { revision: 1 },
    'harness.state': { state: { kind: 'current' }, bundledVersion: '1.4.0', canInstall: true, pluginDir: '/plugin', dependencies: [] },
  }
  let updateChanged: (snapshot: UpdateSnapshot) => void = () => undefined
  const bridge = {
    invoke: (channel: string, input: unknown) => own.invoke(channel, input) ?? Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel} here` }),
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'insights.changed') own.follow({ state: (state) => listener(state as never), fixed: () => undefined })
      if (channel === 'insights.fixedChanged') own.follow({ state: () => undefined, fixed: () => listener(undefined as never) })
      if (channel === 'update.changed') updateChanged = (snapshot) => listener(snapshot as never)
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  // The window looks its bridge up at each call, and here several windows share one page: each keeps its own.
  vi.doMock('../../src/renderer/ipc', async (original) => {
    const real = await original<typeof import('../../src/renderer/ipc')>()
    return { ...real, ...real.createIpcClient(() => bridge) }
  })
  localStorage.clear()
  const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
  const { showToast } = await import('../../src/renderer/toast/toasts')
  const { installUpdateToasts } = await import('../../src/renderer/update/toasts')
  const { installFixedToast } = await import('../../src/renderer/update/fixed-toast')
  const { unmount } = render(<ToastRegion projectId={undefined} />)
  const start = () =>
    act(() => {
      installUpdateToasts()
      installFixedToast()
    })
  return {
    show: (key: string) => act(() => void showToast({ kind: 'action', key, testId: key, text: key, actions: [{ label: 'OK', run: () => undefined }] })),
    start: async () => {
      start()
      await pass(0)
    },
    lastRestart: (last: LastRestart) => act(() => updateChanged(updateSnapshotSchema.parse({ enabled, checking: false, lastRestart: last }))),
    close: () => {
      own.close()
      unmount()
    },
    reload: () => {
      own.close()
      unmount()
      own.reload()
    },
  }
}
async function startWindow(id: number, lastRestart: LastRestart | null = null) {
  const window = await openWindow(id, lastRestart)
  await window.start()
  return window
}
const toasts = () => screen.queryAllByTestId('update-fixed')
const linesOf = (toast: HTMLElement | undefined) => [...(toast?.querySelectorAll('.w-toast__text') ?? [])].map((each) => each.textContent)
const onScreen = () => [...document.querySelectorAll('.w-toast')].map((each) => each.getAttribute('data-testid'))
const gotIt = () => fireEvent.click(within(toasts()[0]!).getByRole('button', { name: 'Got it' }))

describe('after an Update', () => {
  it('the toast stands under «worfy updated to …», stays when that one goes, and goes by «Got it» for good', async () => {
    await fixed()
    main.start(NEW)
    const window = await startWindow(1, UPDATED)
    expect(onScreen()).toEqual(['update-restart-result', 'update-fixed'])
    expect(linesOf(toasts()[0])).toEqual([LINE])
    await pass(60_000)
    expect(onScreen()).toEqual(['update-fixed'])
    gotIt()
    await pass(0)
    expect([toasts(), main.cases()]).toEqual([[], [expect.objectContaining({ count: 3, shown: NEW })]])
    window.close()
    main.start(NEW)
    await startWindow(2)
    expect(toasts()).toEqual([])
  })

  it('in the old build there is none', async () => {
    await fixed()
    main.start(OLD)
    await startWindow(1)
    expect(toasts()).toEqual([])
  })

  it('it pushes no toast of the Update off a full screen: it comes once that one is gone', async () => {
    await fixed()
    main.start(NEW)
    const window = await openWindow(1, UPDATED)
    window.show('one')
    window.show('two')
    await window.start()
    expect(onScreen()).toEqual(['one', 'two', 'update-restart-result'])
    await pass(5_000)
    expect(onScreen()).toEqual(['one', 'two', 'update-fixed'])
  })

  it('five fixes are three lines in one toast, and the other two never come', async () => {
    const errors = ['it froze', 'it broke', 'it fell', 'it hung', 'it slept'] as const
    await dayWith(errors.map((text, index) => [text, index + 1]))
    await main.send()
    for (const text of errors) main.fix(text, NEW, `No more: ${text}`)
    await dayWith([])
    await main.send()
    main.start(NEW)
    const window = await startWindow(1, UPDATED)
    expect(toasts()).toHaveLength(1)
    expect(linesOf(toasts()[0])).toEqual(['Fixed: No more: it slept. You hit this 5 times.', 'Fixed: No more: it hung. You hit this 4 times.', 'Fixed: No more: it fell. You hit this 3 times.'])
    gotIt()
    await pass(0)
    expect(toasts()).toEqual([])
    window.close()
    main.start(NEW)
    await startWindow(2)
    expect(toasts()).toEqual([])
  })

  it.each<[string, LastRestart]>([
    ['a roll back', { ok: true, action: 'rollback', version: '0.4.3541' }],
    ['an Update that failed', { ok: false, action: 'install', version: '0.4.3600', reason: 'the disk is full' }],
  ])('%s has none beside it, also when its end comes late; the next start after an Update has it', async (_, last) => {
    await fixed()
    main.start(NEW)
    const window = await startWindow(1, last)
    expect(onScreen()).toEqual(['update-restart-result'])
    window.close()
    const late = await startWindow(2)
    expect(toasts()).toHaveLength(1)
    late.lastRestart(last)
    expect(onScreen()).toEqual(['update-restart-result'])
    late.close()
    expect(main.cases()).toEqual([expect.objectContaining({ shown: null })])
    main.start(NEW)
    await startWindow(3, UPDATED)
    expect(toasts()).toHaveLength(1)
  })

  it('it comes too where worfy does not update itself', async () => {
    await fixed()
    main.start(NEW)
    const window = await openWindow(1, null, false)
    await window.start()
    expect(toasts()).toHaveLength(1)
  })
})

describe('the answer of the server after the Update', () => {
  it('brings the toast without a restart, in one of two windows, once; the cases were counted without a network', async () => {
    main.server.online = false
    await dayWith([['it stopped', 2]])
    await main.send()
    main.start(OLD)
    await dayWith([['it stopped', 1]])
    await main.send()
    main.start(NEW)
    expect([main.waiting(), main.cases().map(({ count }) => count)]).toEqual([2, [3]])
    await startWindow(1, UPDATED)
    await startWindow(2)
    main.server.online = true
    await send()
    expect(toasts()).toEqual([])
    main.fix('it stopped', NEW, 'Autopilot no longer stops after sleep')
    await dayWith([], NEW)
    await send()
    await pass(0)
    expect(toasts().map((toast) => linesOf(toast))).toEqual([[LINE]])
    await pass(4_000)
    gotIt()
    await pass(0)
    await dayWith([], NEW)
    await send()
    await pass(0)
    expect(toasts()).toEqual([])
  })

  it('waits while the person may still read the lines before it', async () => {
    await dayWith([['it stopped', 3], ['it froze', 1]])
    await main.send()
    main.fix('it stopped', NEW, 'Autopilot no longer stops after sleep')
    await dayWith([])
    await main.send()
    main.start(NEW)
    await startWindow(1)
    await pass(4_000)
    main.fix('it froze', NEW, 'It does not freeze')
    await dayWith([], NEW)
    await send()
    await pass(0)
    expect(toasts().map((toast) => linesOf(toast))).toEqual([[LINE]])
    gotIt()
    await pass(0)
    expect(toasts().map((toast) => linesOf(toast))).toEqual([['Fixed: It does not freeze. You hit this once.']])
  })

  it('takes a toast away that nobody has seen, when the error came again meanwhile', async () => {
    await fixed()
    main.start(NEW)
    front.mockReturnValue(false)
    await startWindow(1)
    expect(toasts()).toHaveLength(1)
    await dayWith([['it stopped', 1]], NEW)
    await send()
    await pass(0)
    expect(toasts()).toEqual([])
  })
})

describe('a window that is closed', () => {
  it('before the person saw the toast loses nothing: it comes at the next start', async () => {
    await fixed()
    main.start(NEW)
    const window = await startWindow(1, UPDATED)
    await pass(2_000)
    window.close()
    await pass(10_000)
    main.start(NEW)
    await startWindow(2)
    expect(toasts()).toHaveLength(1)
  })

  it('or loads its page anew before that gives it back; until then no other window shows it', async () => {
    await fixed()
    main.start(NEW)
    const first = await startWindow(1)
    const second = await startWindow(2)
    expect(toasts()).toHaveLength(1)
    first.reload()
    second.close()
    await startWindow(3)
    expect(toasts()).toHaveLength(1)
  })

  it('after three seconds in front has shown it; time behind does not count', async () => {
    await fixed()
    main.start(NEW)
    front.mockReturnValue(false)
    await startWindow(1)
    await pass(60_000)
    expect(main.cases()).toEqual([expect.objectContaining({ shown: null })])
    front.mockReturnValue(true)
    await pass(4_000)
    expect(main.cases()).toEqual([expect.objectContaining({ shown: NEW })])
    expect(toasts()).toHaveLength(1)
  })
})

describe('the switch «Send daily reports»', () => {
  it('turned off takes the toast and the count away; there is none after it, on again neither', async () => {
    await fixed()
    main.start(NEW)
    const window = await startWindow(1)
    expect([toasts().length, main.kept()]).toEqual([1, true])
    act(() => main.turn(false))
    expect([toasts().length, main.kept()]).toEqual([0, false])
    await pass(60_000)
    expect(main.kept()).toBe(false)
    act(() => main.turn(true))
    await pass(0)
    expect(toasts()).toEqual([])
    window.close()
    main.start(NEW)
    await startWindow(2)
    expect(toasts()).toEqual([])
  })
})

it('a disk that does not take that it was shown: it does not come back in this run, and does at the next start', async () => {
  vi.spyOn(console, 'error').mockReturnValue()
  await fixed()
  main.start(NEW)
  const window = await startWindow(1)
  main.busy(true)
  gotIt()
  await pass(0)
  main.busy(false)
  await dayWith([], NEW)
  await send()
  await pass(0)
  expect(toasts()).toEqual([])
  window.close()
  main.start(NEW)
  await startWindow(2)
  expect(toasts()).toHaveLength(1)
})
