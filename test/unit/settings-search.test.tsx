// The search of the Settings window (worfy-polish ticket 555; src/renderer/settings/SettingsDialog.tsx, search.ts,
// found-words.ts): the field over the section list, what it leaves of the list and of the section shown, the words it
// paints, the keyboard, and what it does with unsaved edits. Over the real sections and a fake preload; stub sections
// where a test needs one of its own. That the list searched is what is on screen: settings-search-index.test.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useMemo, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foundRanges, FOUND_WORDS } from '../../src/renderer/settings/found-words'
import { collectSections, settingsSections, type SettingsSection } from '../../src/renderer/settings/sections'
import { SettingsDialogView } from '../../src/renderer/settings/SettingsDialog'
import { SettingRow } from '../../src/renderer/settings/controls'
import { openSettings, openSettingsSearch, useSettingsUnsaved, useSettingsSearch, useSettingsWindow, useUnsavedEdits } from '../../src/renderer/settings/settings-window'
import { openShortcuts } from '../../src/renderer/shortcuts/shortcuts-window'
import { useUpdateStore } from '../../src/renderer/update/store'
import { calls, callsOf, installSettingsBridge, UPDATE } from './settings-bridge'

installSettingsBridge()

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
const field = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search settings' })
const search = (query: string) => fireEvent.change(field(), { target: { value: query } })
const list = () => screen.getByRole('navigation', { name: 'Settings sections' })
const rows = () => within(list()).queryAllByRole('button')
/** The sections left in the list under their groups, each with its count. */
const left = () =>
  within(list())
    .queryAllByRole('group')
    .map((group) => [group.querySelector('p')?.textContent, ...within(group).getAllByRole('button').map((row) => `${row.querySelector('.w-row__label')?.textContent} ${row.querySelector('.w-row__trailing > [aria-hidden]')?.textContent ?? '-'}`)])
const shownTitle = () => screen.queryByRole('heading', { level: 2 })?.textContent
/** The names of the settings on screen in the pane. */
const shownRows = () => [...document.querySelectorAll<HTMLElement>('.w-settings__body [data-setting]')].filter((row) => row.closest('[hidden]') === null).map((row) => row.dataset.setting)
const press = (key: string, more: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more })

async function open(sections: readonly SettingsSection[] = settingsSections, how: () => void = openSettings) {
  render(<SettingsDialogView sections={sections} />)
  act(how)
  await settle()
}

beforeEach(() => {
  document.documentElement.dataset.platform = 'mac'
  useUpdateStore.setState({ snapshot: UPDATE })
  calls.length = 0
})

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.platform
  useSettingsUnsaved.setState({ edits: null })
  useSettingsWindow.setState({ open: false, section: null })
  useSettingsSearch.setState({ query: '', kept: null, startAt: 'section' })
  vi.unstubAllGlobals()
})

describe('what a search finds', () => {
  it('by a synonym: Interface scale by "font size", the one row of its section, with its group and its count', async () => {
    await open()
    search('font size')
    expect(left()).toEqual([['App', 'General 1']])
    expect([shownTitle(), shownRows()]).toEqual(['General', ['Interface scale']])
  })

  it('by a name, whatever the case: the first section found is shown when the one on screen has nothing', async () => {
    await open()
    search('RESERVE for your')
    expect(left()).toEqual([['Workflow', 'Autopilot 1']])
    expect([shownTitle(), shownRows()]).toEqual(['Autopilot', ['Reserve for your own work']])
  })

  it('by the words of a description', async () => {
    await open()
    search('puts to sleep the Browser used longest')
    expect([left(), shownRows()]).toEqual([[['Workspace', 'Browser 1']], ['Live browsers at once']])
  })

  it('word by word: the name of the section counts for each of its rows, and every word must be there', async () => {
    await open()
    search('sessions haiku')
    expect([left(), shownRows()]).toEqual([[['Agents', 'Sessions 1']], ['Live summary while the advisor works']])
    // No guess at a mistyped word.
    search('sesions haiku')
    expect(left()).toEqual([])
  })

  it('in several sections, in the groups and the order of the list; the section on screen stays while it has something', async () => {
    await open()
    fireEvent.click(rows().find((row) => row.textContent === 'Schedules')!)
    search('weekly')
    expect(shownTitle()).toBe('Schedules')
    search('window')
    expect(shownTitle()).toBe('Schedules')
    expect(left().map(([group]) => group)).toEqual(['App', 'Agents', 'Workflow', 'Workspace'])
    expect(rows().length).toBeGreaterThan(5)
    expect(shownRows()).toEqual(['5-hour window threshold', 'Weekly threshold'])
  })

  it('a section found by its name shows whole; so does one not made of rows, found by anything in it', async () => {
    await open()
    search('autopilot')
    fireEvent.click(rows().find((row) => row.textContent?.startsWith('Autopilot'))!)
    expect(shownRows()).toHaveLength(5)
    search('tailscale')
    await settle()
    expect([left(), shownTitle()]).toEqual([[['App', 'Machines 1']], 'Machines'])
    expect(shownRows()).toHaveLength(3)
    expect(screen.getByTestId('settings-machines-level-row-22222222-2222-4222-8222-222222222222').hidden).toBe(false)
    // A shortcut by its keys.
    search('⌘K')
    expect([left(), shownTitle()]).toEqual([[['App', 'Shortcuts 1']], 'Shortcuts'])
  })

  it('leaves out what stands beside the rows: the log of Diagnostics, the hint of the windows of Sessions', async () => {
    await open()
    search('cpu profile')
    await settle()
    expect(shownRows()).toEqual(['CPU profile'])
    expect(screen.queryAllByTestId('settings-diagnostics-day')).toEqual([])
    search('advisor works')
    expect(screen.queryByTestId('settings-autocompact-hint')).toBeNull()
    search('autocompact')
    expect(screen.getByTestId('settings-autocompact-hint')).toBeTruthy()
    expect(shownRows()).toEqual(['Orchestrator', 'Other Sessions'])
  })

  it('Assistant: leaves the tabs with something found and goes to the first of them; cleared, it stays there', async () => {
    await open()
    search('automatic wakes')
    await settle()
    const tabs = () => screen.getAllByRole('tab').map((tab) => `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? '*' : ''}`)
    expect([shownTitle(), tabs(), shownRows()]).toEqual(['Assistant', ['Usage and limits*'], ['Daily limit of automatic wakes']])
    // A heading of a group goes with the last of its rows, and the others stay hidden.
    search('jira checks')
    expect([tabs(), shownRows()]).toEqual([['General*'], ['Jira']])
    expect(screen.getByText('Checks')).toBeTruthy()
    expect(screen.queryByText('Notifications')).toBeNull()
    search('')
    expect(tabs()).toEqual(['General*', 'Duties', 'Usage and limits', 'Memory'])
  })

  it('knows no row this window does not have: the ones of Windows on macOS, the ones of Update without it', async () => {
    await open()
    search('tray')
    expect(left()).toEqual([])
    search('roll back')
    expect(left()).toEqual([['App', 'General 1']])
    act(() => useUpdateStore.setState({ snapshot: null }))
    search('roll back ')
    expect(left()).toEqual([])
  })

  it('mounts only the section shown', async () => {
    const mounted: string[] = []
    const probe = (name: string) =>
      function Probe() {
        useEffect(() => void mounted.push(name), [])
        return <p>{name}</p>
      }
    const searchRows = { one: { label: 'Common' } }
    await open(
      collectSections({
        './ASection.tsx': { default: probe('A'), order: 1, title: 'Alpha', group: 'App', icon: 'sliders', searchRows },
        './BSection.tsx': { default: probe('B'), order: 2, title: 'Beta', group: 'App', icon: 'heart', searchRows },
        './CSection.tsx': { default: probe('C'), order: 3, title: 'Gamma', group: 'Agents', icon: 'chat', searchRows },
      }),
    )
    search('common')
    expect(left()).toEqual([['App', 'Alpha 1', 'Beta 1'], ['Agents', 'Gamma 1']])
    expect(mounted).toEqual(['A'])
    search('beta')
    expect(mounted).toEqual(['A', 'B'])
  })
})

describe('a setting found', () => {
  it('is live: it changes at once, and the search stays', async () => {
    await open()
    search('memory in the version')
    const toggle = screen.getByRole('switch', { name: "Show worfy's memory in the version popover" })
    const before = toggle.getAttribute('aria-checked')
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).not.toBe(before))
    expect(callsOf('appSettings.set')).toEqual([{ memoryIndicator: before !== 'true' }])
    expect([field().value, shownRows()]).toEqual(['memory in the version', ['Memory in the version popover']])
  })

  it('the slider of a row that was hidden still sets the scale', async () => {
    await open()
    search('open worfy on')
    search('interface scale')
    const slider = screen.getByTestId<HTMLInputElement>('settings-interface-scale')
    fireEvent.input(slider, { target: { value: '120' } })
    act(() => void slider.dispatchEvent(new Event('change', { bubbles: true })))
    await waitFor(() => expect(callsOf('appSettings.set')).toEqual([{ interfaceScale: 1.2 }]))
  })
})

describe('the words found', () => {
  const texts = (ranges: Iterable<Range>) => [...ranges].map((range) => range.toString())

  /** The highlight registry of the page, which jsdom has not. */
  function highlights() {
    const painted = new Map<string, Range[]>()
    vi.stubGlobal('CSS', { highlights: { set: (name: string, found: { ranges: Range[] }) => painted.set(name, found.ranges), delete: (name: string) => painted.delete(name) } })
    vi.stubGlobal(
      'Highlight',
      class {
        ranges: Range[]
        constructor(...ranges: Range[]) {
          this.ranges = ranges
        }
      },
    )
    return () => texts(painted.get(FOUND_WORDS) ?? [])
  }

  it('are painted in the name and the description, and in the names of the sections; cleared with the search', async () => {
    const painted = highlights()
    await open()
    search('window')
    expect(painted()).toEqual(['window', 'window'])
    expect(shownRows()).toEqual(['Interface scale', 'Open worfy on', 'Start worfy when I sign in'].slice(0, 2))
    search('general')
    // The heading of the section, then its row in the list.
    expect(painted()).toEqual(['General', 'General'])
    search('')
    expect(painted()).toEqual([])
  })

  it('are painted in a section shown whole, in the text that comes later too', async () => {
    const painted = highlights()
    let come: (text: string) => void = () => undefined
    function Late() {
      const [text, setText] = useState('')
      come = setText
      return <p>{text}</p>
    }
    await open(collectSections({ './LateSection.tsx': { default: Late, order: 1, title: 'Late', group: 'App', icon: 'sliders', searchWords: 'jq' } }))
    search('jq')
    expect(painted()).toEqual([])
    act(() => come('jq is missing: install JQ'))
    await waitFor(() => expect(painted()).toEqual(['jq', 'JQ']))
  })

  it('a query is text, not a pattern, and a word inside another one is one place', () => {
    const place = document.createElement('p')
    place.innerHTML = 'a.b axb <b>(1+1)</b> interfaces <i hidden>a.b</i>'
    expect(texts(foundRanges(place, ['a.b', '(1+1)', 'face', 'interfaces']))).toEqual(['a.b', '(1+1)', 'interfaces'])
  })
})

describe('nothing found', () => {
  it('says so with the query and a way back; the list is empty; cleared, the section seen last is there whole', async () => {
    await open()
    fireEvent.click(rows().find((row) => row.textContent === 'Canvas')!)
    search('no such setting')
    expect([rows(), shownTitle()]).toEqual([[], undefined])
    const nothing = screen.getByTestId('settings-nothing-found')
    expect(nothing.textContent).toContain('Nothing found for “no such setting”')
    fireEvent.click(within(nothing).getByRole('button', { name: 'Clear the search' }))
    expect([field().value, shownTitle(), rows().length]).toEqual(['', 'Canvas', settingsSections.length])
    expect(document.activeElement).toBe(field())
  })

  it('a query of spaces is no search', async () => {
    await open()
    search('   ')
    expect(rows()).toHaveLength(settingsSections.length)
  })
})

describe('the keyboard', () => {
  it('⌘F goes to the field from anywhere in the window and selects what is there; Ctrl+F on Windows', async () => {
    await open()
    expect(document.activeElement).toBe(rows()[0])
    press('f', { metaKey: true })
    expect(document.activeElement).toBe(field())
    search('scale')
    screen.getByRole('button', { name: 'Close' }).focus()
    press('f', { metaKey: true })
    expect(document.activeElement).toBe(field())
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 5])
    rows()[0]!.focus()
    document.documentElement.dataset.platform = 'windows'
    press('f', { metaKey: true })
    expect(document.activeElement).toBe(rows()[0])
    press('f', { ctrlKey: true })
    expect(document.activeElement).toBe(field())
  })

  it('a letter typed on a section begins a search; Space and a letter with ⌘ or Alt do not', async () => {
    await open()
    for (const [key, more] of [[' ', {}], ['s', { altKey: true }], ['s', { metaKey: true }], ['Tab', {}]] as const) press(key, more)
    expect([field().value, document.activeElement]).toEqual(['', rows()[0]])
    press('s')
    expect([field().value, document.activeElement]).toEqual(['s', field()])
    // From the list it goes on with the query there is.
    press('ArrowDown')
    expect(document.activeElement).toBe(rows().find((row) => row.getAttribute('aria-current') === 'true'))
    press('c')
    expect(field().value).toBe('sc')
  })

  it('Esc empties the field and then closes the window; an Esc that ends a composition does neither', async () => {
    await open()
    field().focus()
    search('scale')
    press('Escape', { isComposing: true })
    expect(field().value).toBe('scale')
    press('Escape')
    expect([field().value, useSettingsWindow.getState().open, document.activeElement]).toEqual(['', true, field()])
    press('Escape')
    expect(useSettingsWindow.getState().open).toBe(false)
  })

  it('↓ goes from the field to the section shown, and on through the sections left', async () => {
    await open()
    search('digest')
    search('archive')
    field().focus()
    const names = rows().map((row) => row.querySelector('.w-row__label')?.textContent)
    press('ArrowDown')
    expect(document.activeElement).toBe(rows()[names.indexOf(shownTitle())])
    for (let step = 0; step < names.length; step += 1) press('ArrowDown')
    expect([shownTitle(), document.activeElement]).toEqual([names.at(-1), rows().at(-1)])
  })

  it('the cross empties the field and leaves the focus in it; the section found stays, whole', async () => {
    await open()
    expect(screen.queryByTestId('settings-search-clear')).toBeNull()
    search('morning digest')
    expect(shownRows()).toHaveLength(1)
    fireEvent.click(screen.getByTestId('settings-search-clear'))
    expect([field().value, document.activeElement, shownTitle(), shownRows().length]).toEqual(['', field(), 'Pull requests', 2])
  })

  it('says to a screen reader what was found', async () => {
    await open()
    const status = () => within(screen.getByRole('dialog')).getAllByRole('status')[0]?.textContent
    expect(status()).toBe('')
    search('font size')
    expect(status()).toBe('1 setting found in 1 section')
    expect(rows()[0]?.textContent).toBe('General11 found')
    search('zzz')
    expect(status()).toBe('Nothing found for “zzz”')
  })
})

describe('the search from outside', () => {
  it('"Search settings" opens the window with the focus in the field; the next opening starts anew, on the section', async () => {
    await open(settingsSections, openSettingsSearch)
    expect(document.activeElement).toBe(field())
    search('digest')
    act(() => useSettingsWindow.setState({ open: false }))
    act(() => openSettings())
    await settle()
    expect([field().value, document.activeElement]).toEqual(['', rows()[0]])
  })

  it('what opens a section from outside ends the search that hides it', async () => {
    await open()
    search('digest')
    act(() => openShortcuts())
    expect([field().value, shownTitle()]).toEqual(['', 'Shortcuts'])
    search('shortcuts window')
    act(() => openSettings('ShortcutsSection'))
    expect([field().value, shownTitle()]).toEqual(['', 'Shortcuts'])
  })
})

describe('unsaved edits (worfy-polish ticket 448)', () => {
  function Edited() {
    const [text, setText] = useState('')
    useUnsavedEdits(useMemo(() => (text === '' ? null : { text }), [text]))
    return (
      <>
        <SettingRow row={{ label: 'First' }}>
          <input aria-label="Field" value={text} onChange={(event) => setText(event.target.value)} />
        </SettingRow>
        <SettingRow row={{ label: 'Second' }}>-</SettingRow>
      </>
    )
  }
  const withEdits = () =>
    collectSections({
      './EditedSection.tsx': { default: Edited, order: 1, title: 'Edited', group: 'App', icon: 'sliders', searchRows: { first: { label: 'First' }, second: { label: 'Second' } } },
      './OtherSection.tsx': { default: () => <p>Other body</p>, order: 2, title: 'Other', group: 'App', icon: 'heart' },
      './ThirdSection.tsx': { default: () => <p>Third body</p>, order: 3, title: 'Third', group: 'App', icon: 'heart' },
    })
  const typed = () => screen.getByLabelText<HTMLInputElement>('Field')
  const question = () => screen.queryByRole('alertdialog')

  async function edited() {
    await open(withEdits())
    fireEvent.change(typed(), { target: { value: 'typed' } })
  }

  it('a search that finds something else leaves the section with edits there, whole, and does not ask', async () => {
    await edited()
    search('other')
    expect([left(), shownTitle(), typed().value, question()]).toEqual([[['App', 'Edited -', 'Other 1']], 'Edited', 'typed', null])
    expect(shownRows()).toEqual(['First', 'Second'])
    // One of its own rows found: the others do not go.
    search('second')
    expect(shownRows()).toEqual(['First', 'Second'])
    // Nothing found at all: still there.
    search('zzz')
    expect([left(), typed().value]).toEqual([[['App', 'Edited -']], 'typed'])
  })

  it('leaving it asks; Keep editing keeps the edits, Discard edits goes to the section found', async () => {
    await edited()
    search('other')
    fireEvent.click(rows()[1]!)
    expect([question() !== null, shownTitle()]).toEqual([true, 'Edited'])
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect([question(), typed().value, field().value]).toEqual([null, 'typed', 'other'])
    fireEvent.click(rows()[1]!)
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect([shownTitle(), left()]).toEqual(['Other', [['App', 'Other 1']]])
  })

  it('saved during the search, it stays in sight until the next query', async () => {
    await edited()
    search('other')
    fireEvent.change(typed(), { target: { value: '' } })
    expect([shownTitle(), useSettingsUnsaved.getState().edits]).toEqual(['Edited', null])
    search('thir')
    expect([shownTitle(), left()]).toEqual(['Third', [['App', 'Third 1']]])
  })
})
