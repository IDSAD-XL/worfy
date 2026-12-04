// Windows: worfy in the background while Schedules are active, started at sign-in, with a tray icon (worfy-schedules
// ticket 11, src/main/schedules/tray.ts). Whether closing the last window quits worfy, by the system, the setting and
// the Active Schedules; the login item by the settings; the start without a window; the tray and its two items. The two
// settings in app-settings.json: absent reads as off, a choice is kept. Over fakes: no Electron, no registry, no tray.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { BackgroundChoice, BackgroundDeps, LoginItem, TrayItem } from '../../src/main/schedules/tray'
import { backgroundWhileScheduledOf, DEFAULT_APP_SETTINGS, startAtSignInOf } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'

// Under ELECTRON_RUN_AS_NODE the electron module is only a path; the module under test gets everything it calls passed in.
vi.mock('electron', () => ({ app: { setMaxListeners: () => undefined, getPath: () => tmpdir() } }))

const { loginItemOf, SIGN_IN_ARG, TRAY_ITEMS, WindowsBackground } = await import('../../src/main/schedules/tray')
const { AppSettingsStore } = await import('../../src/main/settings/store')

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
    // A dev run is electron.exe: the app's folder goes first, or the sign-in would start Electron's own window.
    expect(loginItemOf({ background: true, signIn: true }, { packaged: false, appPath: 'C:\\repo' })).toEqual({ openAtLogin: true, args: ['C:\\repo', SIGN_IN_ARG] })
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
  const state = { choice: start.choice ?? ON, active: start.active ?? true, windows: start.windows ?? 1 }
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
