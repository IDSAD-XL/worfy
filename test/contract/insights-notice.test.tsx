// The notice before the first daily Report (worfy-insights ticket 05): the window (src/renderer/insights/) over the real
// handlers and the real Insights of main (insights-notice-main.ts). One window of several shows it, it counts as told after
// three seconds in front or by its button, a new group of fields brings it back, and First run has the same text.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { InsightsState } from '../../src/shared/ipc/insights'
import { NOTICE_GROUPS, NOTICE_PHRASES, NOTICE_TEXT, NOTICE_TITLE, REPORT_GROUPS, type GroupsOf, type NoticeGroup } from '../../src/shared/insights/notice'
import type { Report } from '../../src/shared/insights/schema'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0', getAppPath: () => '/app', getPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

type Invoke = (channel: string, input: unknown) => Promise<{ ok: boolean }> | undefined
interface MainWindow {
  invoke: Invoke
  follow: (listener: (state: InsightsState) => void) => void
  close: () => void
  reload: () => void
}
/** What insightsNoticeMain (insights-notice-main.ts, main's code, which the web tests' types do not follow) answers. */
interface Main {
  start: () => void
  window: (id: number) => MainWindow
  told: () => string[]
  toldOf: (groups: string[]) => void
  setOn: (on: boolean) => void
  answered: (by: 'local' | 'server') => Promise<void>
  full: (is: boolean) => void
  stop: () => void
}

const ANSWERS: Record<string, unknown> = {
  'firstRun.startup': { show: false, firstTime: false, report: null },
  'firstRun.checks': { checkedAt: '2027-02-15T00:00:00.000Z', checks: [{ id: 'git', group: 'Command-line tools', title: 'git', status: 'ok', severity: 'non-critical', detail: 'found', hint: '', command: null, actions: [] }] },
  'firstRun.close': undefined,
  'gettingStarted.state': { user: 'existing', section: 'hidden', steps: {}, reworkSeen: false, noticeShown: false, demo: null },
}

let main: Main
let front: MockInstance<() => boolean>

async function startMain(options?: { available: boolean }): Promise<void> {
  const path: string = './insights-notice-main'
  const { insightsNoticeMain } = (await import(path)) as { insightsNoticeMain: (options?: { available: boolean }) => Promise<Main> }
  main = await insightsNoticeMain(options)
}

// The first import of the whole window takes seconds on a busy computer: not at the cost of a test.
beforeAll(() => Promise.all(['./insights-notice-main', '../../src/renderer/insights/InsightsNotice', '../../src/renderer/toast/ToastRegion', '../../src/renderer/shell/FirstRun'].map((path) => import(path))), ms(120_000))
beforeEach(() => {
  front = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  cleanup()
  main.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))

/** A window of worfy: a renderer of its own over the bridge of `id`; `firstRun`: main opens First run in it. */
async function openWindow(id: number, { firstRun = false } = {}) {
  const own = main.window(id)
  vi.resetModules()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      if (channel === 'firstRun.startup' && firstRun) return Promise.resolve({ ok: true, value: { show: true, firstTime: false, report: null } })
      return own.invoke(channel, input) ?? Promise.resolve(channel in ANSWERS ? { ok: true, value: ANSWERS[channel] } : { ok: false, error: `no ${channel} here` })
    },
    on: (channel: string, listener: (payload: never) => void) => {
      if (channel === 'insights.changed') own.follow((state) => listener(state as never))
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  const { useInsightsNotice } = await import('../../src/renderer/insights/store')
  const { InsightsNotice } = await import('../../src/renderer/insights/InsightsNotice')
  const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
  const { FirstRun } = await import('../../src/renderer/shell/FirstRun')
  const { useSettingsWindow } = await import('../../src/renderer/settings/settings-window')
  function Window() {
    const notice = useInsightsNotice()
    return (
      <>
        <FirstRun />
        <ToastRegion projectId={undefined} above={notice ? <InsightsNotice /> : null} />
      </>
    )
  }
  const { unmount } = render(<Window />)
  await pass(0)
  return { ...own, unmount, settings: () => useSettingsWindow.getState() }
}
const notices = () => screen.queryAllByTestId('insights-notice')
const button = (name: string) => screen.getByRole('button', { name })

describe('the notice', () => {
  it('says what goes, a phrase for each group of fields, and who else may get them', async () => {
    await startMain()
    await openWindow(1)
    const [notice] = notices()
    expect(within(notice!).getByRole('heading').textContent).toBe('worfy now reports its own errors')
    expect([...notice!.querySelectorAll('p')].map((each) => each.textContent)).toEqual([
      'Once a day worfy sends its developer: errors of worfy with a few cleaned lines of its log, which features you used and how often, and how many lines of code, branches and tickets were merged.',
      'With them go the build of worfy, your system, and a random ID of this installation.',
      'Your code and chats are not part of the report. Project names, paths and secrets are removed first.',
      'To find the cause of an error, the cleaned lines about it may also go to Anthropic, the maker of Claude.',
    ])
    for (const group of NOTICE_GROUPS) expect(NOTICE_TEXT.join('\n'), group).toContain(NOTICE_PHRASES[group])
  })

  describe('on a computer the server asks to look for causes itself', () => {
    const HERE = "The server asks this worfy to look for the cause itself. Claude does that on this computer: up to 200 cleaned lines of worfy's log go to Anthropic, it takes a little of your Claude limits, and worfy sends its developer the answer, with the lines it quotes."
    const said = () => notices().map((each) => each.querySelectorAll('p').length + (each.textContent.includes(HERE) ? ' with it' : ''))
    const ALL = [...NOTICE_GROUPS, 'diagnosis']
    const answered = async (by: 'local' | 'server'): Promise<void> => {
      await act(() => main.answered(by))
      await pass(0)
    }

    it('comes once more, with a paragraph of that; and not again', async () => {
      await startMain()
      await openWindow(1)
      fireEvent.click(button('Got it'))
      await pass(0)
      await answered('server')
      expect(notices()).toHaveLength(0)
      await answered('local')
      expect([said(), main.told()]).toEqual([['5 with it'], NOTICE_GROUPS])
      await pass(3_100)
      expect(main.told()).toEqual(ALL)
      fireEvent.click(button('Got it'))
      await answered('server')
      await answered('local')
      expect(notices()).toHaveLength(0)
      main.start()
      cleanup()
      await openWindow(2)
      expect(notices()).toHaveLength(0)
    })

    it('comes in the window in front, also when another one had it before', async () => {
      await startMain()
      await openWindow(1)
      fireEvent.click(button('Got it'))
      await pass(0)
      front.mockReturnValue(false)
      await answered('local')
      expect(notices()).toHaveLength(0)
      // The first one is still behind.
      cleanup()
      front.mockReturnValue(true)
      await openWindow(2)
      expect(said()).toEqual(['5 with it'])
    })

    it('gets the paragraph while it still stands, and that has to be seen too', async () => {
      await startMain()
      await openWindow(1)
      await pass(3_100)
      expect([said(), main.told()]).toEqual([['4'], NOTICE_GROUPS])
      await answered('local')
      await pass(2_900)
      expect([said(), main.told()]).toEqual([['5 with it'], NOTICE_GROUPS])
      await pass(200)
      expect(main.told()).toEqual(ALL)
    })

    it('is told in First run too', async () => {
      await startMain()
      main.toldOf(NOTICE_GROUPS as string[])
      main.start()
      await answered('local')
      await openWindow(1, { firstRun: true })
      expect(screen.getByTestId('first-run-insights').textContent).toBe([NOTICE_TITLE, ...NOTICE_TEXT, HERE].join(''))
      await pass(3_100)
      expect(main.told()).toEqual(ALL)
      fireEvent.click(button('Close'))
      await pass(0)
      expect(notices()).toHaveLength(0)
    })
  })

  it('stands in one of two windows, stays there once the person was told, and does not come again', async () => {
    await startMain()
    await openWindow(1)
    await openWindow(2)
    expect(notices()).toHaveLength(1)
    await pass(2_900)
    expect(main.told()).toEqual([])
    await pass(200)
    expect(main.told()).toEqual(NOTICE_GROUPS)
    await pass(60 * 60_000)
    expect(notices()).toHaveLength(1)
    fireEvent.click(button('Got it'))
    expect(notices()).toHaveLength(0)
    main.start()
    await openWindow(3)
    expect(notices()).toHaveLength(0)
  })

  it('waits for a window in front, and counts only the time in front', async () => {
    await startMain()
    front.mockReturnValue(false)
    await openWindow(1)
    expect(notices()).toHaveLength(0)
    front.mockReturnValue(true)
    fireEvent.focus(window)
    await pass(2_000)
    expect(notices()).toHaveLength(1)
    front.mockReturnValue(false)
    fireEvent.blur(window)
    await pass(60_000)
    expect(main.told()).toEqual([])
    front.mockReturnValue(true)
    fireEvent.focus(window)
    await pass(2_000)
    expect(main.told()).toEqual([])
    await pass(1_100)
    expect(main.told()).toEqual(NOTICE_GROUPS)
  })

  it('goes to another window when the first went behind before it was seen, and is not told by a window behind that heard no blur', async () => {
    await startMain()
    await openWindow(1)
    await pass(2_000)
    // The focus was in a frame of the page: leaving worfy from there tells the page nothing.
    front.mockReturnValue(false)
    await pass(60_000)
    expect([main.told(), notices().length]).toEqual([[], 0])
    front.mockReturnValue(true)
    await openWindow(2)
    expect(notices()).toHaveLength(1)
    await pass(3_100)
    expect(main.told()).toEqual(NOTICE_GROUPS)
  })

  it('that was given back is offered to the windows that asked too early; nobody else can give it back', async () => {
    await startMain()
    const [first, second] = [main.window(1), main.window(2)]
    const heard = vi.fn()
    second.follow(heard)
    const tell = async (window: MainWindow, asks: boolean) => ((await window.invoke('insights.tell', asks)) as { value?: boolean }).value
    expect([await tell(first, true), await tell(second, true), await tell(second, false), await tell(second, true)]).toEqual([true, false, false, false])
    expect(heard).not.toHaveBeenCalled()
    expect(await tell(first, false)).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(await tell(second, true)).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('is free for another window when the disk did not take that the person was told', async () => {
    vi.spyOn(console, 'error').mockReturnValue()
    await startMain()
    const [first, second] = [main.window(1), main.window(2)]
    expect(await first.invoke('insights.tell', true)).toMatchObject({ value: true })
    main.full(true)
    expect(await first.invoke('insights.told', undefined)).toMatchObject({ ok: false })
    expect(await second.invoke('insights.tell', true)).toMatchObject({ value: true })
  })

  it.skipIf(process.platform === 'win32')('comes back in this run when the disk did not take that the person was told', async () => {
    vi.spyOn(console, 'error').mockReturnValue()
    vi.spyOn(console, 'warn').mockReturnValue()
    await startMain()
    await openWindow(1)
    main.full(true)
    fireEvent.click(button('Got it'))
    await pass(60_000)
    expect([main.told(), notices().length]).toEqual([[], 0])
    main.full(false)
    fireEvent.focus(window)
    await pass(0)
    expect(notices()).toHaveLength(1)
    fireEvent.click(button('Got it'))
    await pass(0)
    expect([main.told(), notices().length]).toEqual([NOTICE_GROUPS, 0])
  })

  it('goes to another window when the first was closed or loads anew before it was seen', async () => {
    await startMain()
    const first = await openWindow(1)
    first.unmount()
    await openWindow(2)
    expect(notices()).toHaveLength(0)
    first.close()
    fireEvent.focus(window)
    await pass(0)
    expect(notices()).toHaveLength(1)
    cleanup()
    const third = await openWindow(3)
    expect(notices()).toHaveLength(0)
    cleanup()
    third.close()
  })

  it('goes to another window when the page of the first loads anew', async () => {
    await startMain()
    const first = await openWindow(1)
    first.unmount()
    first.reload()
    await openWindow(2)
    expect(notices()).toHaveLength(1)
  })

  it('«Got it» at once is enough', async () => {
    await startMain()
    await openWindow(1)
    fireEvent.click(button('Got it'))
    await pass(0)
    expect(main.told()).toEqual(NOTICE_GROUPS)
    expect(notices()).toHaveLength(0)
  })

  it('«Open Diagnostics» opens that section and closes the notice', async () => {
    await startMain()
    const { settings } = await openWindow(1)
    fireEvent.click(button('Open Diagnostics'))
    await pass(0)
    expect(settings()).toEqual({ open: true, section: 'DiagnosticsSection' })
    expect(notices()).toHaveLength(0)
    expect(main.told()).toEqual(NOTICE_GROUPS)
  })

  it('comes again when a later worfy sends a new group of fields', async () => {
    await startMain()
    main.toldOf(['errors', 'usage'])
    main.start()
    await openWindow(1)
    expect(notices()).toHaveLength(1)
  })

  it('is not there without the address of a server, and goes when the reports are turned off', async () => {
    await startMain({ available: false })
    await openWindow(1)
    expect(notices()).toHaveLength(0)
    cleanup()
    main.stop()
    await startMain()
    await openWindow(2)
    expect(notices()).toHaveLength(1)
    act(() => main.setOn(false))
    expect(notices()).toHaveLength(0)
    await pass(60_000)
    expect(main.told()).toEqual([])
  })
})

describe('First run', () => {
  const block = () => screen.queryByTestId('first-run-insights')

  it('has the same text under its checks, instead of the notice, and counts as telling', async () => {
    await startMain()
    await openWindow(1, { firstRun: true })
    const text = [NOTICE_TITLE, ...NOTICE_TEXT].join('')
    expect(block()?.textContent).toBe(text)
    expect(notices()).toHaveLength(0)
    await pass(3_100)
    expect(main.told()).toEqual(NOTICE_GROUPS)
    fireEvent.click(button('Close'))
    await pass(0)
    expect([block(), notices().length]).toEqual([null, 0])
  })

  it('counts only the time in front, in one go', async () => {
    await startMain()
    await openWindow(1, { firstRun: true })
    await pass(2_000)
    front.mockReturnValue(false)
    await pass(60_000)
    expect(main.told()).toEqual([])
    front.mockReturnValue(true)
    await pass(2_500)
    expect(main.told()).toEqual([])
    await pass(1_000)
    expect(main.told()).toEqual(NOTICE_GROUPS)
  })

  it('closed by its button at once counts too; closed by Esc it leaves the notice to come', async () => {
    await startMain()
    await openWindow(1, { firstRun: true })
    fireEvent.keyDown(screen.getByTestId('first-run'), { key: 'Escape' })
    await pass(0)
    expect(main.told()).toEqual([])
    expect(notices()).toHaveLength(1)
    cleanup()
    await openWindow(1, { firstRun: true })
    fireEvent.click(button('Close'))
    await pass(0)
    expect(main.told()).toEqual(NOTICE_GROUPS)
    expect(notices()).toHaveLength(0)
  })

  it('says nothing of it while worfy sends nothing', async () => {
    await startMain({ available: false })
    await openWindow(1, { firstRun: true })
    expect(screen.getByTestId('first-run')).toBeTruthy()
    expect(block()).toBeNull()
  })
})

it('a new field without a group, and a new group without a phrase, do not compile', () => {
  // @ts-expect-error -- `screens` has no group.
  const fields: GroupsOf<Report & { screens: number }> = REPORT_GROUPS
  // @ts-expect-error -- `screens` has no phrase.
  const phrases: Readonly<Record<NoticeGroup | 'screens', string>> = NOTICE_PHRASES
  expect(fields).toBe(REPORT_GROUPS)
  expect(phrases).toBe(NOTICE_PHRASES)
})
