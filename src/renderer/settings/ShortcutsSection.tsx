// Settings → Shortcuts: the list of the Keyboard shortcuts window (shortcuts/ShortcutsOverlay.tsx),
// every entry of the registry this system has, with the keys as this system writes them.
import { SHORTCUT_LIST } from '../../shared/shortcuts'
import { availableOn, label } from '../shortcuts/match'
import { ShortcutList } from '../shortcuts/ShortcutsOverlay'
import type { SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 30
export const title = 'Shortcuts'
export const group: SettingsGroup = 'App'
export const icon: SettingsIconName = 'keyboard'
export const searchWhole = true
export const searchWords = 'keyboard keys hotkeys'
export const searchRows: SettingsRows = Object.fromEntries(
  SHORTCUT_LIST.map((shortcut) => [
    shortcut.id,
    {
      label: shortcut.title,
      // Read when searched: the system whose keys these are may not be known yet when this file loads.
      get words() {
        return `${shortcut.group} ${label(shortcut)}`
      },
      available: () => availableOn(shortcut),
    },
  ]),
)

export default function ShortcutsSection() {
  return <ShortcutList />
}
