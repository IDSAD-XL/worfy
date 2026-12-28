// The search field at the top of the Settings window's section list (worfy-polish ticket 555), and what the window says
// when nothing is found. What a query finds is search.ts; the window itself (SettingsDialog.tsx) decides what it shows.
import type { KeyboardEvent, Ref } from 'react'
import { SHORTCUTS } from '../../shared/shortcuts'
import { Icon } from '../assistant/icons'
import { ariaKeys } from '../shortcuts/match'
import { Button } from '../theme/Button'

export interface SettingsSearchFieldProps {
  ref: Ref<HTMLInputElement>
  query: string
  onSearch: (query: string) => void
  /** Empties the field; the focus stays in it. */
  onClear: () => void
  /** ↓: on to the section list. */
  onDown: () => void
}

export function SettingsSearchField({ ref, query, onSearch, onClear, onDown }: SettingsSearchFieldProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') onDown()
    else if (event.key === 'Escape' && query !== '') onClear()
    // Esc in an empty field is the window's: it closes.
    else return
    event.preventDefault()
  }
  return (
    <div className="w-settings-search" role="search">
      <svg className="w-settings-search__glyph" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true" focusable="false">
        <circle cx="7" cy="7" r="4.2" />
        <path d="M10.2 10.2 13.5 13.5" />
      </svg>
      <input
        ref={ref}
        type="search"
        className="w-settings-search__input"
        aria-label="Search settings"
        aria-keyshortcuts={ariaKeys(SHORTCUTS.settingsSearch)}
        placeholder="Search settings"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={onKeyDown}
        data-testid="settings-search"
      />
      {query === '' ? null : (
        <Button
          variant="icon"
          className="w-settings-search__clear"
          icon={<Icon name="x" size={12} />}
          aria-label="Clear the search"
          title="Clear the search"
          onClick={onClear}
          data-testid="settings-search-clear"
        />
      )}
    </div>
  )
}

/** In place of a section when the query finds none. */
export function NothingFound({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <div className="w-settings__nothing" data-testid="settings-nothing-found">
      <p className="w-settings__nothing-text">Nothing found for “{query}”</p>
      <Button onClick={onClear}>Clear the search</Button>
    </div>
  )
}
