// Whether the sidebar is open. The app settings keep two answers (src/shared/settings/app-settings.ts):
// `sidebar.visible.normal` for the normal view and `sidebar.visible.focus` for focus mode. The one
// that counts is the one of what the window shows now (focus/focus-state.ts), and a switch writes
// that one alone: hiding the sidebar in focus mode leaves it open on the Canvas. Like every app
// setting they outlive the window and are the same in every window of this Machine.
//
// What a `false` means differs (worfy-polish ticket 554): in the normal view the sidebar collapses to
// its rail, so the sections' icons and their numbers stay on screen; in focus mode, which is for a clear
// screen, it goes away whole.
//
// Four things switch it, all through the same function: the button at the top of the sidebar, which
// is in the toolbar while the sidebar is collapsed (worfy-polish ticket 94), the icons of the rail in the
// normal view (Sidebar.tsx), the same button in the focus mode bar, and View ▸ Toggle Sidebar of the app
// menu (Cmd/Ctrl+B), which reaches the window as `menu.command`.
import { createElement, useCallback, useEffect, type ReactElement } from 'react'
import { create } from 'zustand'
import { underFocusCover } from '../focus/cover'
import { focusModeActive, useFocusState } from '../focus/focus-state'
import { hasPreloadBridge } from '../ipc'
import { followMenuCommand } from '../menu-command'
import { SHORTCUTS } from '../../shared/shortcuts'
import { knownAppSettings, setAppSettings, useAppSettings } from '../settings/useAppSettings'
import { ariaKeys, label } from '../shortcuts/match'
import { KIT_DIALOG_ATTRIBUTE } from '../theme/kit/Dialog'
import { Tooltip } from '../theme/kit/Tooltip'
import { useSidebarScope } from './sidebar-scope'

/** Which of the two saved answers counts: the one of focus mode while it is on screen. */
export type SidebarMode = 'normal' | 'focus'

/**
 * What the last switch asked for, per mode, while its write is on its way to main or was refused;
 * null — the settings decide. It is shown at once, so two quick presses undo each other without
 * waiting for main, and a refusal (app-settings.json cannot be written) does not leave the switch dead.
 */
const useAsked = create<Record<SidebarMode, boolean | null>>(() => ({ normal: null, focus: null }))
/** How many switches each mode has had: the answer to an earlier one does not undo a later one. */
const asks: Record<SidebarMode, number> = { normal: 0, focus: 0 }

export function sidebarMode(): SidebarMode {
  return focusModeActive() ? 'focus' : 'normal'
}

function ask(mode: SidebarMode, visible: boolean): void {
  const mine = ++asks[mode]
  useAsked.setState({ [mode]: visible })
  // No main to save it in (a unit test of the shell): the switch works in this window only.
  if (!hasPreloadBridge()) return
  void setAppSettings({ sidebar: { visible: { [mode]: visible } } }).then((refused) => {
    // The answer to an earlier switch: a later one decides.
    if (mine !== asks[mode]) return
    // Saved: the settings say it now, and a switch made in another window is followed again.
    if (refused === undefined) useAsked.setState({ [mode]: null })
    else console.error(`appSettings.set failed, the sidebar stays ${visible ? 'open' : mode === 'focus' ? 'hidden' : 'collapsed'} in this window only:`, refused)
  })
}

/** How much of the sidebar is on screen: all of it, its rail alone (the normal view), or nothing (focus mode). */
export type SidebarState = 'visible' | 'collapsed' | 'hidden'

export interface SidebarVisibility {
  /** Whether the whole sidebar, its panel too, is shown in what the window shows now. */
  visible: boolean
  state: SidebarState
  /** Collapses or opens it there (hides or shows it, in focus mode), and saves that. */
  toggle: () => void
}

export function useSidebarVisibility(): SidebarVisibility {
  const mode: SidebarMode = useFocusState((state) => state.active) ? 'focus' : 'normal'
  const saved = useAppSettings((settings) => settings.sidebar.visible)
  const asked = useAsked((state) => state[mode])
  // The mode and the last switch are read when the switch is made, not when this was rendered: a
  // second press may come before the render of the first.
  const toggle = useCallback(() => {
    const now = sidebarMode()
    ask(now, !(useAsked.getState()[now] ?? saved[now]))
  }, [saved])
  const visible = asked ?? saved[mode]
  return { visible, state: visible ? 'visible' : mode === 'focus' ? 'hidden' : 'collapsed', toggle }
}

/**
 * Opens the sidebar in what the window shows now, unless it is open there: for a section that has to be seen, with the
 * same answer saved as by a press on its icon. A call before main told the settings is kept as an answer of its own, so
 * that a sidebar saved as collapsed opens too.
 */
export function openSidebar(): void {
  const mode = sidebarMode()
  if (!(useAsked.getState()[mode] ?? knownAppSettings()?.sidebar.visible[mode] ?? false)) ask(mode, true)
}

/**
 * Whether section `id` is on the screen: the panel holds it and the sidebar is open. A section stays mounted while
 * another one is shown and while the sidebar is collapsed, so what it does «when it comes into view» hangs on this.
 */
export function useSectionOnScreen(id: string): boolean {
  const { visible } = useSidebarVisibility()
  return useSidebarScope((state) => state.section === id) && visible
}

/**
 * Calls `toggle` when the app menu says so (`menu.command` with `toggleSidebar`, src/main/menu.ts):
 * main sends it to the one window the item was chosen for, and holds it until this subscribed
 * (src/renderer/menu-command.ts). Returns the function that unsubscribes; without the preload
 * bridge (a unit test of the shell) followMenuCommand subscribes to nothing and shows no toast.
 */
export function followSidebarCommand(toggle: () => void): () => void {
  return followMenuCommand('toggleSidebar', toggle)
}

export interface SidebarToggleProps {
  visible: boolean
  onToggle: () => void
  className: string
}

/** Marks the button for the shell, which gives it the focus when the button that had it goes away (AppShell.tsx). */
export const SIDEBAR_TOGGLE_SELECTOR = '[data-sidebar-toggle]'

/**
 * Gives the keyboard focus to the button on screen that switches the sidebar: for a focus whose own element went
 * away with the sidebar. Not to one under focus mode's layer, where the toolbar is inert.
 */
export function focusSidebarToggle(within: ParentNode): void {
  const toggle = [...within.querySelectorAll<HTMLElement>(SIDEBAR_TOGGLE_SELECTOR)].find((button) => !underFocusCover(button))
  toggle?.focus({ preventScroll: true })
}

/** Gives the keyboard focus to the icon of the section that is open, or was before the sidebar collapsed. */
export function focusRailTab(within: ParentNode): void {
  within.querySelector<HTMLElement>('[data-section-tab][tabindex="0"]')?.focus({ preventScroll: true })
}

/** Whether `element` is off the page or in a part that is only hidden: the panel of a collapsed sidebar stays mounted. */
export function outOfSight(element: Element): boolean {
  return !element.isConnected || element.closest('[hidden]') !== null
}

/**
 * For a window the shell draws while `open`. It gives the focus back to what opened it (theme/kit/Dialog.tsx); when that
 * went away meanwhile, with the panel of the Sidebar or with its row, the focus falls to the page. It goes then to the
 * window that is still open under this one, or without one to the button of the Sidebar.
 */
export function useFocusAfterWindow(open: boolean): void {
  useEffect(() => {
    if (!open) return
    return () => {
      const active = document.activeElement
      // A row of a collapsed sidebar is on the page still, and may hold the focus until the next frame.
      const lost = active === null || active === document.body || (active.closest('.w-sidebar') !== null && outOfSight(active))
      if (!lost) return
      const under = [...document.querySelectorAll<HTMLElement>(`[${KIT_DIALOG_ATTRIBUTE}]`)].at(-1)
      if (under === undefined) focusSidebarToggle(document)
      else under.focus({ preventScroll: true })
    }
  }, [open])
}

/**
 * The button that switches the sidebar: the same in the sidebar, in the toolbar and in the focus mode bar. Its name
 * says what a press does: the normal view collapses the sidebar to its rail, focus mode hides it whole.
 */
export function SidebarToggle({ visible, onToggle, className }: SidebarToggleProps): ReactElement {
  const focusMode = useFocusState((state) => state.active)
  const name = focusMode ? (visible ? 'Hide sidebar' : 'Show sidebar') : visible ? 'Collapse sidebar' : 'Expand sidebar'
  const button = createElement(
    'button',
    {
      type: 'button',
      className,
      'aria-label': name,
      'aria-pressed': visible,
      // ⌘B on macOS, Ctrl+B elsewhere: the accelerator of View ▸ Toggle Sidebar (src/main/menu.ts).
      'aria-keyshortcuts': ariaKeys(SHORTCUTS.toggleSidebar),
      'data-sidebar-toggle': '',
      onClick: onToggle,
    },
    createElement(
      'svg',
      { width: 17, height: 17, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      createElement('rect', { x: 1.75, y: 2.75, width: 12.5, height: 10.5, rx: 2 }),
      createElement('path', { d: 'M6 2.75v10.5' }),
    ),
  )
  return createElement(Tooltip, { label: `${name} (${label(SHORTCUTS.toggleSidebar)})`, children: button })
}
