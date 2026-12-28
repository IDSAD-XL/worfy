// Windows: worfy in the background while Schedules are active, started at sign-in, with a tray icon (worfy-schedules
// ticket 11, src/main/schedules/tray.ts). Whether closing the last window quits worfy, by the system, the setting and
// the Active Schedules; the login item by the settings; the start without a window; the tray and its two items. The two
// settings in app-settings.json: absent reads as off, a choice is kept. WindowsBackground runs over fakes; the app's
// instance (startWindowsBackground) over a fake Electron — tray, menu, windows, login item — with the real app settings,
// the real Schedule store and the real scheduler in a data folder of this test's own.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundChoice, BackgroundDeps, LoginItem, TrayItem } from '../../src/main/schedules/tray'
import type { RecurrenceRule } from '../../src/shared/schedules/recurrence'
import type { ScheduledRun, ScheduleFields } from '../../src/shared/schedules/schedule'
import { backgroundWhileScheduledOf, DEFAULT_APP_SETTINGS, startAtSignInOf } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'

/** What the fake Electron saw: the tray icons with their menus, the quits, the login items, the app's listeners. */
const electron = vi.hoisted(() => ({
  trays: [] as { menu: { label: string; click: () => void }[]; clicks: (() => void)[]; destroyed: boolean }[],
  quits: 0,
  loginItems: [] as unknown[],
  windows: [] as { webContents: object }[],
  appListeners: new Map<string, (() => void)[]>(),
}))

// The data folder of this test: the app's stores (app settings, Schedules) sit over WORFY_DATA_DIR.
const data = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-windows-background-app-')))
  process.env.WORFY_DATA_DIR = path.join(root, 'data')
  return { root }
})

// Under ELECTRON_RUN_AS_NODE the electron module is only a path: a fake one, which notes what the module did with it.
vi.mock('electron', () => {
  class Tray {
    private readonly entry: (typeof electron.trays)[number] = { menu: [], clicks: [], destroyed: false }
    constructor() {
      electron.trays.push(this.entry)
    }
    setToolTip(): void {}
    setContextMenu(menu: { items: (typeof electron.trays)[number]['menu'] }): void {
      this.entry.menu = menu.items
    }
    on(event: string, listener: () => void): void {
      if (event === 'click') this.entry.clicks.push(listener)
    }
    isDestroyed(): boolean {
      return this.entry.destroyed
    }
    setImage(): void {}
    destroy(): void {
      this.entry.destroyed = true
    }
  }
  return {
    app: {
      setMaxListeners: () => undefined,
      isPackaged: true,
      getAppPath: () => 'C:\\app',
      on: (event: string, listener: () => void) => electron.appListeners.set(event, [...(electron.appListeners.get(event) ?? []), listener]),
      quit: () => void (electron.quits += 1),
      setLoginItemSettings: (item: unknown) => void electron.loginItems.push(item),
      getFileIcon: () => Promise.resolve({}),
    },
    Menu: { buildFromTemplate: (items: unknown) => ({ items }) },
    nativeImage: { createEmpty: () => ({}) },
    BrowserWindow: { getAllWindows: () => electron.windows },
    Tray,
  }
})

const { loginItemOf, SIGN_IN_ARG, startWindowsBackground, TRAY_ITEMS, WindowsBackground } = await import('../../src/main/schedules/tray')
const { AppSettingsStore, appSettingsStore } = await import('../../src/main/settings/store')
const { scheduleStore } = await import('../../src/main/schedules/store')
const { ScheduleScheduler } = await import('../../src/main/schedules/scheduler')

afterAll(() => removeTestTree(data.root))

const OFF: BackgroundChoice = { background: false, signIn: false }
const ON: BackgroundChoice = { background: true, signIn: false }

/** Whether closing the last window quits worfy, on `platform` with `choice` and `active`. */
function quitsWhenAllClosed(platform: NodeJS.Platform, choice: BackgroundChoice, active: boolean): boolean {
  const { subject, state, quit } = background(platform, { choice, active })
  subject.start()
  state.windows = 0
  subject.allClosed()
  return quit.mock.calls.length > 0
}

/** Whether a start with `argv` opens no window, on `platform` with `choice` and `active`. */
function startsWithoutWindow(platform: NodeJS.Platform, argv: readonly string[], choice: BackgroundChoice, active: boolean): boolean {
  return background(platform, { choice, active, windows: 0 }).subject.startsHidden(argv)
}

describe('whether closing the last window quits worfy', () => {
  it('on Windows only the background setting with an Active Schedule keeps it running', () => {
    expect(quitsWhenAllClosed('win32', OFF, true)).toBe(true)
    expect(quitsWhenAllClosed('win32', ON, false)).toBe(true)
    expect(quitsWhenAllClosed('win32', ON, true)).toBe(false)
    expect(quitsWhenAllClosed('win32', { background: false, signIn: true }, true)).toBe(true)
  })

  it('macOS never quits with its last window, whatever the setting; Linux always does', () => {
    for (const choice of [OFF, ON]) {
      for (const active of [false, true]) {
        expect(quitsWhenAllClosed('darwin', choice, active)).toBe(false)
        expect(quitsWhenAllClosed('linux', choice, active)).toBe(true)
      }
    }
  })
})

describe('the login item', () => {
  it('is on only with «Start worfy when I sign in», and starts the copy with the sign-in argument', () => {
    expect(loginItemOf(OFF, { packaged: true, appPath: 'C:\\app' })).toEqual({ openAtLogin: false, args: [SIGN_IN_ARG] })
    expect(loginItemOf({ background: false, signIn: true }, { packaged: true, appPath: 'C:\\app' })).toEqual({ openAtLogin: true, args: [SIGN_IN_ARG] })
    // A dev run is electron.exe: the app's folder goes first, or the sign-in would start Electron's own window. Electron
    // joins the arguments with a space, so the folder is quoted: a user folder may have a space in its name.
    expect(loginItemOf({ background: true, signIn: true }, { packaged: false, appPath: 'C:\\repo' })).toEqual({ openAtLogin: true, args: ['"C:\\repo"', SIGN_IN_ARG] })
    expect(loginItemOf({ background: true, signIn: true }, { packaged: false, appPath: 'D:\\dev\\my repo' })).toEqual({ openAtLogin: true, args: ['"D:\\dev\\my repo"', SIGN_IN_ARG] })
  })

  it('starts worfy without a window only at sign-in, on Windows, with the background on and an Active Schedule', () => {
    const argv = ['worfy.exe', SIGN_IN_ARG]
    expect(startsWithoutWindow('win32', argv, { background: true, signIn: true }, true)).toBe(true)
    expect(startsWithoutWindow('win32', argv, { background: false, signIn: true }, true)).toBe(false)
    expect(startsWithoutWindow('win32', argv, { background: true, signIn: true }, false)).toBe(false)
    expect(startsWithoutWindow('win32', ['worfy.exe'], { background: true, signIn: true }, true)).toBe(false)
    expect(startsWithoutWindow('darwin', argv, { background: true, signIn: true }, true)).toBe(false)
  })
})

/** A WindowsBackground over fakes; `state` is what the fakes answer, changed by the test. */
function background(platform: NodeJS.Platform = 'win32', start: { choice?: BackgroundChoice; active?: boolean; windows?: number } = {}) {
  const state = { choice: start.choice ?? ON, active: start.active ?? true, windows: start.windows ?? 1, inFlight: false }
  const trays: { items: readonly TrayItem[]; destroyed: boolean }[] = []
  const loginItems: LoginItem[] = []
  const openWindow = vi.fn(() => {
    state.windows += 1
  })
  const quit = vi.fn()
  const deps: BackgroundDeps = {
    platform,
    choice: () => state.choice,
    activeSchedule: () => state.active,
    runsInFlight: () => state.inFlight,
    windowCount: () => state.windows,
    showTray: (items) => {
      const tray = { items, destroyed: false }
      trays.push(tray)
      return { destroy: () => void (tray.destroyed = true) }
    },
    setLoginItem: (item) => void loginItems.push(item),
    appRun: () => ({ packaged: true, appPath: 'C:\\app' }),
    openWindow,
    quit,
  }
  const subject = new WindowsBackground(deps)
  const shown = (): number => trays.filter((each) => !each.destroyed).length
  return { subject, state, trays, loginItems, openWindow, quit, shown }
}

describe('WindowsBackground', () => {
  it('closing the last window with the background on and an Active Schedule keeps worfy and shows the tray with «Open worfy» and «Quit»', () => {
    const { subject, state, trays, quit, shown } = background()
    subject.start()
    expect(shown()).toBe(0)
    state.windows = 0
    subject.allClosed()
    expect(quit).not.toHaveBeenCalled()
    expect(shown()).toBe(1)
    expect(trays[0]?.items.map((item) => item.label)).toEqual(['Open worfy', 'Quit'])
    expect(TRAY_ITEMS).toEqual(['Open worfy', 'Quit'])
  })

  it('«Open worfy» opens the window and the tray goes; «Quit» quits', () => {
    const { subject, state, trays, openWindow, quit, shown } = background()
    subject.start()
    state.windows = 0
    subject.allClosed()
    trays[0]?.items[0]?.click()
    expect(openWindow).toHaveBeenCalledTimes(1)
    subject.update()
    expect(shown()).toBe(0)
    expect(quit).not.toHaveBeenCalled()

    state.windows = 0
    subject.allClosed()
    trays[1]?.items[1]?.click()
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('with the background off, or no Active Schedule, closing the last window quits as before and shows no tray', () => {
    for (const start of [{ choice: OFF }, { active: false }]) {
      const { subject, state, quit, shown } = background('win32', start)
      subject.start()
      state.windows = 0
      subject.allClosed()
      expect(quit).toHaveBeenCalledTimes(1)
      expect(shown()).toBe(0)
    }
  })

  it('on macOS nothing changes: the last window closed neither quits nor shows a tray, and no login item is written', () => {
    const { subject, state, quit, shown, loginItems } = background('darwin', { choice: { background: true, signIn: true } })
    subject.start()
    state.windows = 0
    subject.allClosed()
    subject.settingsChanged()
    expect(quit).not.toHaveBeenCalled()
    expect(shown()).toBe(0)
    expect(loginItems).toEqual([])
  })

  it('in the background, the last Active Schedule gone takes the tray away and quits: no window and no icon is no way back', () => {
    const { subject, state, quit, shown } = background()
    subject.start()
    state.windows = 0
    subject.allClosed()
    state.active = false
    subject.update()
    expect(shown()).toBe(0)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('a change of anything while a window is open shows no tray and quits nothing', () => {
    const { subject, state, quit, shown } = background()
    subject.start()
    state.active = false
    subject.update()
    state.active = true
    subject.update()
    expect(shown()).toBe(0)
    expect(quit).not.toHaveBeenCalled()
  })

  it('a start without a window shows the tray once started', () => {
    const { subject, shown } = background('win32', { windows: 0 })
    subject.update()
    // Before start() the window may still be on its way: nothing is shown.
    expect(shown()).toBe(0)
    subject.start()
    expect(shown()).toBe(1)
    subject.update()
    expect(shown()).toBe(1)
    subject.stop()
    expect(shown()).toBe(0)
  })

  it('the login item follows «Start worfy when I sign in»: written when it turns on, taken off when it turns off, never twice the same', () => {
    const { subject, state, loginItems } = background('win32', { choice: OFF })
    subject.start()
    // Off at the start: the registry is left alone.
    expect(loginItems).toEqual([])
    state.choice = { background: true, signIn: true }
    subject.settingsChanged()
    expect(loginItems).toEqual([{ openAtLogin: true, args: [SIGN_IN_ARG] }])
    subject.settingsChanged()
    state.choice = { background: false, signIn: true }
    subject.settingsChanged()
    expect(loginItems).toHaveLength(1)
    state.choice = OFF
    subject.settingsChanged()
    expect(loginItems).toEqual([
      { openAtLogin: true, args: [SIGN_IN_ARG] },
      { openAtLogin: false, args: [SIGN_IN_ARG] },
    ])
  })

  it('on at the start, the login item is written again: a copy moved since registers its own path', () => {
    const { subject, loginItems } = background('win32', { choice: { background: false, signIn: true } })
    subject.start()
    expect(loginItems).toEqual([{ openAtLogin: true, args: [SIGN_IN_ARG] }])
  })

  it('off at the start and off after a change of another setting: the registry is never written', () => {
    const { subject, state, loginItems } = background('win32', { choice: OFF })
    subject.start()
    state.choice = ON
    subject.settingsChanged()
    state.choice = OFF
    subject.settingsChanged()
    expect(loginItems).toEqual([])
  })

  it('a Once whose date came is Finished before its run starts: worfy stays while the run is in flight, and quits when it ends', () => {
    const { subject, state, quit, shown } = background()
    subject.start()
    state.windows = 0
    subject.allClosed()
    // The scheduler counts the run first, then marks the date: the Schedule is no longer Active.
    state.inFlight = true
    subject.update()
    state.active = false
    subject.update()
    expect(shown()).toBe(1)
    expect(quit).not.toHaveBeenCalled()
    state.inFlight = false
    subject.update()
    expect(shown()).toBe(0)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('a run in flight keeps worfy too when the last window closes after its Schedule finished', () => {
    const { subject, state, quit, shown } = background('win32', { active: false })
    subject.start()
    state.inFlight = true
    state.windows = 0
    subject.allClosed()
    expect(quit).not.toHaveBeenCalled()
    expect(shown()).toBe(1)
  })
})

const ONCE_DATE = Date.parse('2026-12-04T06:40:00Z')
/** Once, on 4 December 2026 at 07:40 in Berlin: ONCE_DATE. */
const ONCE: RecurrenceRule = { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-12-04T07:40', timeZone: 'Europe/Berlin', count: 1 }
const DAILY: RecurrenceRule = { ...ONCE, start: '2026-11-01T07:40', count: undefined }
const scheduleFields = (rule: RecurrenceRule): ScheduleFields => ({
  name: 'nightly-audit',
  projectId: 'demo-0000000a',
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.',
  rule,
  limits: 'global',
})

describe('startWindowsBackground: the app over Electron, the app settings, the Schedule store and the scheduler', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  let stop: (() => void) | null = null

  function windows(): void {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
  }

  afterEach(() => {
    stop?.()
    stop = null
    Object.defineProperty(process, 'platform', platform)
    vi.useRealTimers()
    for (const schedule of scheduleStore().list()) scheduleStore().remove(schedule.id)
    appSettingsStore().set({ backgroundWhileScheduled: false, startAtSignIn: false })
    electron.trays.length = 0
    electron.quits = 0
    electron.loginItems.length = 0
    electron.windows.length = 0
    electron.appListeners.clear()
  })

  it('an Active Schedule keeps the tray; paused, and worfy quits; a window opened takes the icon away', () => {
    windows()
    appSettingsStore().set({ backgroundWhileScheduled: true })
    const id = scheduleStore().create(scheduleFields(DAILY), { kind: 'form' }).id
    const opened = vi.fn(() => void electron.windows.push({ webContents: {} }))
    const app = startWindowsBackground(opened)
    stop = app.stop
    electron.windows.push({ webContents: {} })
    app.background.start()
    expect(electron.trays).toHaveLength(0)
    electron.windows.length = 0
    app.background.allClosed()
    expect(electron.quits).toBe(0)
    expect(electron.trays).toHaveLength(1)
    expect(electron.trays[0]?.menu.map((item) => item.label)).toEqual(['Open worfy', 'Quit'])

    // A click opens the window, as «Open worfy» does; the new window takes the icon away.
    electron.trays[0]?.clicks[0]?.()
    expect(opened).toHaveBeenCalledTimes(1)
    for (const listener of electron.appListeners.get('browser-window-created') ?? []) listener()
    expect(electron.trays[0]?.destroyed).toBe(true)

    electron.windows.length = 0
    app.background.allClosed()
    expect(electron.trays).toHaveLength(2)
    // Paused from anywhere — a Linked machine too — while no window is open: the icon goes and worfy quits.
    scheduleStore().pause(id, { kind: 'user' })
    expect(electron.trays[1]?.destroyed).toBe(true)
    expect(electron.quits).toBe(1)
  })

  it('the switch turned on in Settings writes the login item at once', () => {
    windows()
    const app = startWindowsBackground(() => undefined)
    stop = app.stop
    app.background.start()
    expect(electron.loginItems).toEqual([])
    appSettingsStore().set({ startAtSignIn: true })
    expect(electron.loginItems).toEqual([{ openAtLogin: true, args: [SIGN_IN_ARG] }])
  })

  it('a Once whose date came: worfy stays in the tray until its run ends, then quits', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] })
    vi.setSystemTime(ONCE_DATE - 60 * 60_000)
    windows()
    appSettingsStore().set({ backgroundWhileScheduled: true })
    const id = scheduleStore().create(scheduleFields(ONCE), { kind: 'form' }).id
    const app = startWindowsBackground(() => undefined)
    stop = app.stop
    app.background.start()
    app.background.allClosed()
    expect(electron.trays).toHaveLength(1)

    let end: (line: ScheduledRun) => void = () => undefined
    const scheduler = new ScheduleScheduler({
      store: scheduleStore(),
      runs: {
        running: () => false,
        start: (scheduleId, kind, plannedAt) => {
          const line: ScheduledRun = { id: 'run-1', plannedAt, kind, startedAt: Date.now(), endedAt: null, outcome: null, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null }
          return Promise.resolve({ line, ended: new Promise<ScheduledRun>((done) => (end = done)) })
        },
        afterRestart: (_scheduleId, line) => Promise.resolve({ line, ended: Promise.resolve(line) }),
        tell: () => undefined,
        timeOut: () => Promise.resolve(),
      },
      projectPaused: () => false,
      keepAwake: () => ({ start: () => undefined, stop: () => undefined }),
      now: () => Date.now(),
      log: () => undefined,
    })
    scheduler.start()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    // Its date dealt with, the Once is Finished, and its run is under way: worfy stays.
    expect(scheduleStore().stateOf(scheduleStore().get(id))).toBe('Finished')
    expect(electron.quits).toBe(0)
    expect(electron.trays[0]?.destroyed).toBe(false)

    end({ id: 'run-1', plannedAt: ONCE_DATE, kind: 'scheduled', startedAt: ONCE_DATE, endedAt: Date.now(), outcome: { kind: 'done' }, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
    await vi.advanceTimersByTimeAsync(0)
    scheduler.stop()
    expect(electron.trays[0]?.destroyed).toBe(true)
    expect(electron.quits).toBe(1)
  })
})

describe('the two settings in app-settings.json', () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-windows-background-')))
  afterAll(() => removeTestTree(scratch))

  it('are off until chosen; a choice is written and read back after a restart; a value of the wrong type reads as off', () => {
    expect(backgroundWhileScheduledOf(DEFAULT_APP_SETTINGS)).toBe(false)
    expect(startAtSignInOf(DEFAULT_APP_SETTINGS)).toBe(false)
    const file = join(scratch, 'data', 'app-settings.json')
    mkdirSync(join(scratch, 'data'), { recursive: true })
    writeFileSync(file, JSON.stringify({ interfaceScale: 1.1, revision: 2 }))
    const store = new AppSettingsStore(file)
    expect(store.get()).not.toHaveProperty('backgroundWhileScheduled')
    expect(store.get()).not.toHaveProperty('startAtSignIn')

    expect(store.set({ backgroundWhileScheduled: true })).toMatchObject({ backgroundWhileScheduled: true, revision: 3 })
    expect(store.set({ startAtSignIn: true })).toMatchObject({ backgroundWhileScheduled: true, startAtSignIn: true, revision: 4 })
    expect(store.set({ startAtSignIn: true }).revision).toBe(4)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ backgroundWhileScheduled: true, startAtSignIn: true })
    const restarted = new AppSettingsStore(file).get()
    expect(backgroundWhileScheduledOf(restarted)).toBe(true)
    expect(startAtSignInOf(restarted)).toBe(true)
    expect(store.set({ interfaceScale: 1.2 })).toMatchObject({ backgroundWhileScheduled: true, startAtSignIn: true })
    expect(store.set({ startAtSignIn: false })).toMatchObject({ backgroundWhileScheduled: true, startAtSignIn: false })

    writeFileSync(file, JSON.stringify({ interfaceScale: 1.3, backgroundWhileScheduled: 'yes', startAtSignIn: 1, revision: 7 }))
    const other = new AppSettingsStore(file).get()
    expect(backgroundWhileScheduledOf(other)).toBe(false)
    expect(startAtSignInOf(other)).toBe(false)
    expect(other.interfaceScale).toBe(1.3)
  })
})
