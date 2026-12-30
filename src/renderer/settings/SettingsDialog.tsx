// The Settings window of worfy (worfy-ui ticket 2): a modal dialog over the app window, its
// sections in a column on the left under the headings of their groups, each row with its icon
// (worfy-polish ticket 166), the chosen section on the right. Placed and drawn like the
// First run screen (docs/design/F-SPEC.md, "First run", "Place"). Each section is its own file
// (sections.ts); this file does not change when one is added.
//
// It opens from the app menu's "Settings…" (Cmd/Ctrl+,, `menu.command`) and from the command
// palette, through openSettings (settings-window.ts). Esc and Close close it, and the focus goes
// back where it was. The window is modal, the Dialog of the kit (theme/kit/Dialog.tsx): while it is
// open the app behind it gets neither keys nor the focus, so Esc closes this window and not focus
// mode or a popover under it, and ⌘K and ⌘↩ do nothing. A press on the backdrop leaves it open.
// Over the unsaved edits of a section (Pipeline, a label in Vendors) every way out of it asks first, in the footer (projects/
// useDiscardQuestion.ts; worfy-polish ticket 448).
//
// The search over the list (worfy-polish ticket 555; what it finds is search.ts): the list keeps the sections with
// something found and its count, the pane the found rows of the chosen one, live. ⌘F goes to the field, a letter typed on
// a section begins a search, Esc empties the field before it closes the window. While the chosen section has something
// found it stays; else the first found one is shown. A section with unsaved edits stays whatever is searched, whole.
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { SHORTCUTS } from '../../shared/shortcuts'
import '../canvas/actions/actions.css'
import { DiscardQuestion } from '../projects/DiscardQuestion'
import { useDiscardQuestion } from '../projects/useDiscardQuestion'
import { matches } from '../shortcuts/match'
import { Dialog } from '../theme/kit/Dialog'
import { ListRow } from '../theme/primitives'
import './settings.css'
import { useFoundWords } from './found-words'
import { SettingsIcon } from './icons'
import { findIn, SettingsShownContext, shownOf, wordsOf } from './search'
import { groupSections, settingsSections, type SettingsSection } from './sections'
import { NothingFound, SettingsSearchField } from './SettingsSearch'
import { askBeforeLeaving, closeSettings, followMenuCommands, selectFoundSection, useSettingsSearch, useSettingsUnsaved, useSettingsWindow } from './settings-window'

export interface SettingsDialogViewProps {
  sections: readonly SettingsSection[]
}

const many = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

/** What a screen reader says of a search: the found rows of each section are `counts`. */
function foundText(counts: readonly number[], query: string): string {
  const found = counts.filter((count) => count > 0)
  if (found.length === 0) return `Nothing found for “${query}”`
  return `${many(found.reduce((sum, count) => sum + count, 0), 'setting')} found in ${many(found.length, 'section')}`
}

/** How many rows of a section are found, at the end of its row in the list; nothing without a search. */
const countOf = (count: number | undefined): ReactNode =>
  count === undefined || count === 0 ? undefined : (
    <>
      <span aria-hidden="true">{count}</span>
      <span className="w-settings__spoken">{count} found</span>
    </>
  )

/** The window over the given sections; open and closed by settings-window.ts. */
export function SettingsDialogView({ sections: given }: SettingsDialogViewProps) {
  const { open, section } = useSettingsWindow()
  const { query, kept, startAt } = useSettingsSearch()
  const unsaved = useSettingsUnsaved((state) => state.edits)
  const headingId = useId()
  const groupId = useId()
  const nav = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  // What the found words are painted in: known once the window is drawn.
  const [list, setList] = useState<HTMLElement | null>(null)
  const navRef = useCallback((element: HTMLDivElement | null): void => {
    nav.current = element
    setList(element)
  }, [])
  const [pane, setPane] = useState<HTMLElement | null>(null)
  const [body, setBody] = useState<HTMLElement | null>(null)

  const words = wordsOf(query)
  const searching = words.length > 0
  const all = groupSections(given).flatMap((each) => each.sections)
  // The section chosen, whether the search leaves it in the list or not.
  const chosen = all.find((each) => each.id === section) ?? all[0]
  // Unsaved edits keep their section on screen, whole.
  const stays = (each: SettingsSection): boolean => each.id === kept || (unsaved !== null && each === chosen)
  const counts = new Map(searching ? all.map((each) => [each.id, findIn(each, words)?.count ?? 0]) : [])
  // The rows in the order the list shows them, group after group: ↑ and ↓ and the row index follow it.
  const groups = groupSections(searching ? given.filter((each) => (counts.get(each.id) ?? 0) > 0 || stays(each)) : given)
  const sections = groups.flatMap((each) => each.sections)

  const index = Math.max(
    0,
    sections.findIndex((each) => each === chosen),
  )
  const shown = sections[index]
  const keptWhole = shown !== undefined && stays(shown)
  useFoundWords({ list, pane, body }, words, shown?.id ?? '')

  const search = (next: string): void => {
    const nextWords = wordsOf(next)
    const found = all.filter((each) => findIn(each, nextWords) !== null)
    // Cleared, or found in the section on screen, or with edits to keep: it stays. Else the first found.
    const here = shown ?? chosen
    const stay = here === undefined || nextWords.length === 0 || found.includes(here) || unsaved !== null
    useSettingsSearch.setState({ query: next, kept: here !== undefined && unsaved !== null && !found.includes(here) ? here.id : null })
    useSettingsWindow.setState({ section: (stay ? here : (found[0] ?? here))?.id ?? null })
  }
  const clear = (): void => {
    search('')
    field.current?.focus()
  }

  // Close, Esc, another section, and what closes the window from outside (Help ▸ worfy Guide) come to `leave` with their
  // way out (settings-window.ts).
  const { asking, leave, discard, keep, answerByEdit, cancelButton } = useDiscardQuestion({ edited: unsaved !== null, onClose: closeSettings })
  useEffect(() => {
    return askBeforeLeaving(leave)
  })
  // A further edit answers the question, and so does a Save that leaves nothing to lose.
  const answered = useEffectEvent(answerByEdit)
  useEffect(() => {
    answered()
  }, [unsaved])
  // "Discard edits" takes its button off the window as another section shows: the keyboard goes on in the list.
  useEffect(() => {
    if (document.activeElement === document.body) nav.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus()
  }, [section])

  const discardEdits = (): void => {
    // The window may stay, on another section: the question ends here.
    answerByEdit()
    discard()
  }

  const moveTo = (next: number): void => {
    const target = sections[next]
    if (target === undefined) return
    selectFoundSection(target)
    nav.current?.querySelectorAll<HTMLElement>('.w-row')[next]?.focus()
  }

  const focusSection = (): void => nav.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus()

  const onNavKeyDown = (event: ReactKeyboardEvent): void => {
    // A letter typed on a section begins a search, or goes on with it; Space presses the section.
    if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      field.current?.focus()
      search(query + event.key)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    moveTo(event.key === 'ArrowDown' ? Math.min(index + 1, sections.length - 1) : Math.max(index - 1, 0))
  }

  return (
    <Dialog
      open={open}
      onClose={asking ? keep : closeSettings}
      label="Settings"
      className="w-settings"
      backdropClassName="w-settings__backdrop"
      // A press on the backdrop leaves the window open.
      closeOnBackdrop={false}
      // The chosen section, so ↑ and ↓ work at once.
      initialFocus={() =>
        startAt === 'search'
          ? field.current
          : ((startAt === 'field' ? body?.querySelector<HTMLElement>('[data-start-field]') : null) ?? nav.current?.querySelector<HTMLElement>('[aria-current="true"]'))
      }
      onModifierKey={(event) => {
        if (!matches(event, SHORTCUTS.settingsSearch)) return false
        field.current?.focus()
        field.current?.select()
        return true
      }}
      data-testid="settings"
    >
      <div className="w-settings__main">
        <div className="w-settings__nav">
          <SettingsSearchField ref={field} query={query} onSearch={search} onClear={clear} onDown={focusSection} />
          {/* Said as the query changes: the list and the pane change without the focus. */}
          <p className="w-settings__spoken" role="status">
            {searching ? foundText([...counts.values()], query.trim()) : ''}
          </p>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the arrow keys come up from the focused section link inside the navigation. */}
          <div
            ref={navRef}
            className="w-settings__nav-list"
            role="navigation"
            aria-label="Settings sections"
            onKeyDown={onNavKeyDown}
          >
            {groups.map(({ group, sections: inGroup }) => (
              // A group of rows named by its heading; the heading is a label, never a control or a Tab stop.
              <div key={group} className="w-settings__nav-group" role="group" aria-labelledby={`${groupId}-${group}`}>
                <p id={`${groupId}-${group}`} className="w-settings__nav-group-title">
                  {group}
                </p>
                {inGroup.map((each) => (
                  <ListRow key={each.id} icon={<SettingsIcon name={each.icon} />} label={each.title} trailing={countOf(counts.get(each.id))} selected={each === shown} onSelect={() => selectFoundSection(each)} />
                ))}
              </div>
            ))}
          </div>
        </div>
        {shown !== undefined ? (
          <section ref={setPane} className="w-settings__pane" aria-labelledby={headingId} data-section={shown.id}>
            <h2 id={headingId} className="w-settings__title">
              {shown.title}
            </h2>
            <div ref={setBody} className="w-settings__body">
              <SettingsShownContext value={shownOf(shown, words, keptWhole)}>
                <shown.Component key={shown.id} />
              </SettingsShownContext>
            </div>
          </section>
        ) : searching ? (
          <NothingFound query={query.trim()} onClear={clear} />
        ) : null}
      </div>
      <div className="w-settings__footer">
        {asking ? (
          <DiscardQuestion onKeep={keep} onDiscard={discardEdits} />
        ) : (
          <button ref={cancelButton} type="button" className="w-action w-action--primary" data-testid="settings-close" onClick={closeSettings}>
            Close
          </button>
        )}
      </div>
    </Dialog>
  )
}

/** The Settings window of the app: the section files next to it; opens on the menu's "Settings…". */
export function SettingsDialog() {
  useEffect(followMenuCommands, [])
  return <SettingsDialogView sections={settingsSections} />
}
