// Windows: worfy in the background while Schedules are active, started at sign-in, with a tray icon (worfy-schedules
// ticket 11; owner's decisions Q11 of the grilling and Q5 of the spec). On Windows closing the last window used to quit
// worfy, and a Schedule's date then passed as «worfy closed». Two switches of Settings → General change that, both off
// by default (src/shared/settings/app-settings.ts):
// - «Keep worfy running in the background while schedules are active»: while it is on and a Schedule is Active, the
//   last window closed leaves worfy running, with a tray icon whose menu has «Open worfy» and «Quit». A window open, or
//   no Active Schedule, and there is no icon; the last Active Schedule gone while no window is open quits worfy, as
//   closing the window would have;
// - «Start worfy when I sign in»: the login item (app.setLoginItemSettings). Its start carries SIGN_IN_ARG; with the
//   first switch on and an Active Schedule such a start opens no window, only the icon. Off takes the login item off.
// macOS keeps its own rule: worfy lives without windows until Quit, and neither switch is shown there.
// src/main/index.ts makes the app's instance (startWindowsBackground) and hands it `window-all-closed`.
import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import { backgroundWhileScheduledOf, startAtSignInOf } from '../../shared/settings/app-settings'
import { appSettingsStore } from '../settings/store'
import { appWindows } from '../sign-in-windows'
import { onScheduledRunsInFlight, scheduledRunsInFlight } from './scheduler'
import { scheduleStore } from './store'

/** The argument the login item starts worfy with: the start that came from the person's sign-in. */
export const SIGN_IN_ARG = '--started-at-sign-in'

/** The items of the tray icon's menu, in order (Q5 of the spec). */
export const TRAY_ITEMS = ['Open worfy', 'Quit'] as const

/** The two switches of Settings → General on Windows. */
export interface BackgroundChoice {
  /** «Keep worfy running in the background while schedules are active». */
  background: boolean
  /** «Start worfy when I sign in». */
  signIn: boolean
}

/** What app.setLoginItemSettings is given; the item keeps Electron's default name and path. */
export interface LoginItem {
  openAtLogin: boolean
  args: string[]
}

export interface TrayItem {
  label: string
  click: () => void
}

/**
 * The login item for the switches. A dev run is electron.exe, which needs the app's folder before the argument, or the
 * sign-in would open Electron's default app.
 */
export function loginItemOf(choice: BackgroundChoice, run: { packaged: boolean; appPath: string }): LoginItem {
  // Electron joins the arguments with a space into one command line: the folder is quoted, as its docs ask of a path.
  return { openAtLogin: choice.signIn, args: run.packaged ? [SIGN_IN_ARG] : [`"${run.appPath}"`, SIGN_IN_ARG] }
}

export interface BackgroundDeps {
  platform: NodeJS.Platform
  choice: () => BackgroundChoice
  /** Whether a Schedule of this Machine is Active; asked only on Windows with the background switch on. */
  activeSchedule: () => boolean
  /** Whether a scheduled run is in flight: its date dealt with, its end not yet come (scheduler.ts). */
  runsInFlight: () => boolean
  /** How many windows worfy has open. */
  windowCount: () => number
  /** Shows the tray icon with these menu items; the answer takes it away. */
  showTray: (items: readonly TrayItem[]) => { destroy(): void }
  setLoginItem: (item: LoginItem) => void
  /** The build and its folder, asked only when the login item is written. */
  appRun: () => { packaged: boolean; appPath: string }
  openWindow: () => void
  quit: () => void
}

/** The background of worfy on Windows: the tray icon while it has no window, and the login item. */
export class WindowsBackground {
  private tray: { destroy(): void } | null = null
  /** Whether the login item last written is on, or the state found at start(); null before it. */
  private written: boolean | null = null
  private started = false

  constructor(private readonly deps: BackgroundDeps) {}

  /**
   * Whether worfy stays without windows: Windows, the background switch on, and an Active Schedule or a scheduled run in
   * flight — the date of a Once makes it Finished before its run starts, and the run is still to go.
   */
  private stays(): boolean {
    const { platform, choice, activeSchedule, runsInFlight } = this.deps
    // In this order: the Schedules are read from disk, and only when the rest says yes.
    return platform === 'win32' && choice().background && (runsInFlight() || activeSchedule())
  }

  /**
   * Whether this start (its `argv`) opens no window: it came from the sign-in, and worfy stays in the background.
   * Without an Active Schedule it opens the window: a worfy with neither window nor icon could be reached by nothing.
   */
  startsHidden(argv: readonly string[]): boolean {
    return argv.includes(SIGN_IN_ARG) && this.stays()
  }

  /**
   * After the start has opened its first window, or decided to open none: the tray from now on, and the login item
   * written again while it is on — a copy moved or updated since registers its own path.
   */
  start(): void {
    this.started = true
    if (this.deps.platform === 'win32') {
      const choice = this.deps.choice()
      if (choice.signIn) this.write(choice)
      else this.written = false
    }
    this.update()
  }

  /** The last window has closed: the tray when worfy stays in the background, else worfy quits (never on macOS). */
  allClosed(): void {
    if (this.stays()) {
      this.update()
      return
    }
    if (this.deps.platform !== 'darwin') this.deps.quit()
  }

  /**
   * After any change — a window opened, a Schedule or a setting changed: the icon while worfy has no window and stays
   * in the background. In the background, when it no longer stays, worfy quits.
   */
  update(): void {
    if (!this.started) return
    const stays = this.stays()
    if (stays && this.deps.windowCount() === 0) {
      this.tray ??= this.deps.showTray([
        { label: TRAY_ITEMS[0], click: () => this.deps.openWindow() },
        { label: TRAY_ITEMS[1], click: () => this.deps.quit() },
      ])
      return
    }
    if (this.tray === null) return
    this.hide()
    // In the background, and it no longer stays: no window and no icon would leave nothing to reach worfy by.
    if (!stays && this.deps.windowCount() === 0) this.deps.quit()
  }

  /** A setting changed: the login item when «Start worfy when I sign in» changed, then the tray. */
  settingsChanged(): void {
    if (this.deps.platform === 'win32' && this.started) {
      const choice = this.deps.choice()
      if (choice.signIn !== this.written) this.write(choice)
    }
    this.update()
  }

  /** On quit: the icon goes. */
  stop(): void {
    this.started = false
    this.hide()
  }

  /** Writes the login item of `choice`; the build and its folder are asked only here. */
  private write(choice: BackgroundChoice): void {
    this.written = choice.signIn
    this.deps.setLoginItem(loginItemOf(choice, this.deps.appRun()))
  }

  private hide(): void {
    this.tray?.destroy()
    this.tray = null
  }
}

/** The tray icon of worfy: worfy.exe's own icon, the menu, and a click that opens the window as «Open worfy» does. */
function electronTray(items: readonly TrayItem[]): { destroy(): void } {
  const tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('worfy')
  tray.setContextMenu(Menu.buildFromTemplate(items.map(({ label, click }) => ({ label, click }))))
  const open = items[0]
  if (open !== undefined) tray.on('click', open.click)
  app.getFileIcon(process.execPath, { size: 'small' }).then(
    (icon) => {
      if (!tray.isDestroyed()) tray.setImage(icon)
    },
    (error: unknown) => console.warn('[schedules] the tray icon has no picture: the icon of worfy.exe was not read', error),
  )
  return { destroy: () => tray.destroy() }
}

/** Whether a Schedule of this Machine is Active; a store that cannot be read has none. */
function anyActiveSchedule(): boolean {
  try {
    const store = scheduleStore()
    return store.list().some((schedule) => store.stateOf(schedule) === 'Active')
  } catch (error) {
    console.warn('[schedules] the Schedules could not be read for the background', error)
    return false
  }
}

/**
 * The app's background: over the app settings, the Schedule store and Electron's windows, tray and login item. Follows
 * the settings, the Schedules and every new window; `stop` ends that and takes the icon away.
 */
export function startWindowsBackground(openWindow: () => void): { background: WindowsBackground; stop: () => void } {
  const settings = appSettingsStore()
  const schedules = scheduleStore()
  const background = new WindowsBackground({
    platform: process.platform,
    choice: () => {
      const current = settings.get()
      return { background: backgroundWhileScheduledOf(current), signIn: startAtSignInOf(current) }
    },
    activeSchedule: anyActiveSchedule,
    runsInFlight: () => scheduledRunsInFlight() > 0,
    windowCount: () => appWindows(BrowserWindow.getAllWindows()).length,
    showTray: electronTray,
    setLoginItem: (item) => app.setLoginItemSettings(item),
    appRun: () => ({ packaged: app.isPackaged, appPath: app.getAppPath() }),
    openWindow,
    quit: () => app.quit(),
  })
  if (process.platform !== 'win32') return { background, stop: () => background.stop() }
  // The stores and the scheduler call these inside their own work (a write, a date dealt with): a failure here is a
  // warning, never theirs.
  const safely =
    (step: () => void): (() => void) =>
    () => {
      try {
        step()
      } catch (error) {
        console.warn('[schedules] the Windows background did not follow a change', error)
      }
    }
  const onSettings = safely(() => background.settingsChanged())
  const onChange = safely(() => background.update())
  settings.on('changed', onSettings)
  schedules.on('changed', onChange)
  const stopFlights = onScheduledRunsInFlight(onChange)
  // Left in place on quit: the app goes with it, and a stopped background ignores it.
  app.on('browser-window-created', onChange)
  return {
    background,
    stop: () => {
      settings.off('changed', onSettings)
      schedules.off('changed', onChange)
      stopFlights()
      background.stop()
    },
  }
}
