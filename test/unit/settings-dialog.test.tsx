import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { useMemo, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasFlowNode } from '../../src/renderer/canvas/nodes/index'
import { FocusMode } from '../../src/renderer/focus/FocusMode'
import { buildPreset, type TileTree } from '../../src/renderer/focus/split-tree'
import { closeGuide, openGuide, useGuide } from '../../src/renderer/guide/store'
import { SettingSwitch } from '../../src/renderer/settings/controls'
import { SettingsDialogView } from '../../src/renderer/settings/SettingsDialog'
import { collectSections, groupSections } from '../../src/renderer/settings/sections'
import { closeSettings, openSettings, useSettingsWindow, useUnsavedEdits } from '../../src/renderer/settings/settings-window'
import { AppShell } from '../../src/renderer/shell/AppShell'
import { openShortcuts } from '../../src/renderer/shortcuts/shortcuts-window'
import { pressTab } from './tab-key'

// The Settings window (worfy-ui ticket 2): a modal dialog with its sections on the left, found by
// file. Two stub sections stand in for the real files, their `order` against their file names.
// The window the shell mounts (SettingsDialog) shows one stub section instead of the real ones,
// which read the app's settings through the preload bridge.
vi.mock('../../src/renderer/settings/sections', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/settings/sections')>()
  return { ...actual, settingsSections: actual.collectSections({ './StubSection.tsx': { default: () => 'Stub body', order: 10, title: 'Stub', group: 'App', icon: 'sliders' } }) }
})

const section = (text: string) =>
  function Section() {
    return <p>{text}</p>
  }

const sections = () =>
  collectSections({
    './AlphaSection.tsx': { default: section('Alpha body'), order: 20, title: 'Alpha', group: 'App', icon: 'sliders' },
    './BetaSection.tsx': { default: section('Beta body'), order: 10, title: 'Beta', group: 'App', icon: 'heart' },
  })

const dialog = () => screen.getByRole('dialog', { name: 'Settings' })
const rows = () => within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('button')
const searchField = () => screen.getByRole('searchbox', { name: 'Search settings' })
const shownTitle = () => within(dialog()).getByRole('heading', { level: 2 }).textContent

/** The page under the window: a button that had the focus before Settings opened. */
function renderWithOpener() {
  render(
    <>
      <button type="button">opener</button>
      <SettingsDialogView sections={sections()} />
    </>,
  )
  const opener = screen.getByRole('button', { name: 'opener' })
  opener.focus()
  return opener
}

beforeEach(() => {
  useSettingsWindow.setState({ open: false, section: null })
})

afterEach(() => {
  act(() => closeSettings())
})

describe('collectSections', () => {
  it('orders the section files by `order`; the id is the file name', () => {
    expect(sections().map(({ id, order, title }) => [id, order, title])).toEqual([
      ['BetaSection', 10, 'Beta'],
      ['AlphaSection', 20, 'Alpha'],
    ])
  })

  it('a file without a title, an order or a component is an error that names the file', () => {
    expect(() => collectSections({ './NoTitleSection.tsx': { default: section('x'), order: 1, group: 'App', icon: 'sliders' } })).toThrow(/\.\/NoTitleSection\.tsx.*title/)
    expect(() => collectSections({ './EmptyTitleSection.tsx': { default: section('x'), order: 1, title: '  ', group: 'App', icon: 'sliders' } })).toThrow(/\.\/EmptyTitleSection\.tsx.*title/)
    expect(() => collectSections({ './NoOrderSection.tsx': { default: section('x'), title: 'No order' } })).toThrow(/\.\/NoOrderSection\.tsx.*order/)
    expect(() => collectSections({ './NoComponentSection.tsx': { order: 1, title: 'No component' } })).toThrow(/\.\/NoComponentSection\.tsx.*component/)
  })

  it('puts the sections in the order of their groups, and by `order` inside a group', () => {
    const grouped = collectSections({
      './LastSection.tsx': { default: section('x'), order: 1, title: 'Last', group: 'Workspace', icon: 'globe' },
      './LaterSection.tsx': { default: section('x'), order: 20, title: 'Later', group: 'App', icon: 'heart' },
      './FirstSection.tsx': { default: section('x'), order: 10, title: 'First', group: 'App', icon: 'sliders' },
      './AgentSection.tsx': { default: section('x'), order: 5, title: 'Agent', group: 'Agents', icon: 'terminal' },
      './FlowSection.tsx': { default: section('x'), order: 2, title: 'Flow', group: 'Workflow', icon: 'list' },
    })
    expect(grouped.map(({ title, group }) => [group, title])).toEqual([
      ['App', 'First'],
      ['App', 'Later'],
      ['Agents', 'Agent'],
      ['Workflow', 'Flow'],
      ['Workspace', 'Last'],
    ])
    expect(groupSections(grouped).map(({ group, sections: inGroup }) => [group, inGroup.map(({ title }) => title)])).toEqual([
      ['App', ['First', 'Later']],
      ['Agents', ['Agent']],
      ['Workflow', ['Flow']],
      ['Workspace', ['Last']],
    ])
  })

  it('a file without a known `group` or `icon` is an error that names the file', () => {
    expect(() => collectSections({ './NoGroupSection.tsx': { default: section('x'), order: 1, title: 'No group', icon: 'sliders' } })).toThrow(/\.\/NoGroupSection\.tsx.*group/)
    expect(() => collectSections({ './OddGroupSection.tsx': { default: section('x'), order: 1, title: 'Odd group', group: 'Misc', icon: 'sliders' } })).toThrow(/\.\/OddGroupSection\.tsx.*group/)
    expect(() => collectSections({ './NoIconSection.tsx': { default: section('x'), order: 1, title: 'No icon', group: 'App' } })).toThrow(/\.\/NoIconSection\.tsx.*icon/)
    expect(() => collectSections({ './OddIconSection.tsx': { default: section('x'), order: 1, title: 'Odd icon', group: 'App', icon: 'no-such-glyph' } })).toThrow(/\.\/OddIconSection\.tsx.*icon/)
  })

  it('the section files of the window fall into App, Agents, Workflow and Workspace', async () => {
    const { settingsSections: real } = await vi.importActual<typeof import('../../src/renderer/settings/sections')>('../../src/renderer/settings/sections')
    expect(groupSections(real).map(({ group, sections: inGroup }) => [group, inGroup.map(({ title }) => title)])).toEqual([
      ['App', ['General', 'Health', 'Shortcuts', 'Machines', 'Diagnostics']],
      ['Agents', ['Assistant', 'Claude memory', 'Terminal AI', 'Vendors', 'Sessions']],
      ['Workflow', ['Autopilot', 'Plan', 'Pipeline', 'Pull requests', 'Schedules']],
      ['Workspace', ['Canvas', 'Browser', 'Integrations']],
    ])
  })
})

describe('Settings window: groups and icons', () => {
  const grouped = () =>
    collectSections({
      './OneSection.tsx': { default: section('One body'), order: 10, title: 'One', group: 'App', icon: 'sliders' },
      './TwoSection.tsx': { default: section('Two body'), order: 20, title: 'Two', group: 'App', icon: 'heart' },
      './ThreeSection.tsx': { default: section('Three body'), order: 5, title: 'Three', group: 'Agents', icon: 'terminal' },
    })
  const nav = () => screen.getByRole('navigation', { name: 'Settings sections' })

  it('shows each group under its heading, in order, and an icon before each title', () => {
    render(<SettingsDialogView sections={grouped()} />)
    act(() => openSettings())
    const groups = within(nav()).getAllByRole('group')
    expect(groups.map((each) => each.getAttribute('aria-label') ?? document.getElementById(each.getAttribute('aria-labelledby') ?? '')?.textContent)).toEqual(['App', 'Agents'])
    expect(within(groups[0]!).getAllByRole('button').map((row) => row.textContent)).toEqual(['One', 'Two'])
    expect(within(groups[1]!).getAllByRole('button').map((row) => row.textContent)).toEqual(['Three'])
    for (const row of rows()) {
      const icon = row.querySelector('.w-row__icon svg')
      expect(icon, row.textContent ?? '').not.toBeNull()
      expect(icon?.getAttribute('width')).toBe('16')
    }
  })

  it('a group heading is a label, not a control: no button, no focus, and the arrows step over it', () => {
    render(<SettingsDialogView sections={grouped()} />)
    act(() => openSettings())
    const heading = within(nav()).getByText('Agents')
    expect(heading.closest('button')).toBeNull()
    expect(heading.tabIndex).toBe(-1)
    expect(heading.hasAttribute('tabindex')).toBe(false)
    heading.focus()
    expect(document.activeElement).not.toBe(heading)
    // Only the rows are buttons of the list.
    expect(rows().map((row) => row.textContent)).toEqual(['One', 'Two', 'Three'])
    // From the last row of App, ↓ goes to the first row of Agents.
    fireEvent.click(rows()[1]!)
    rows()[1]!.focus()
    fireEvent.keyDown(rows()[1]!, { key: 'ArrowDown' })
    expect(shownTitle()).toBe('Three')
    expect(document.activeElement).toBe(rows()[2])
    fireEvent.keyDown(rows()[2]!, { key: 'ArrowUp' })
    expect(shownTitle()).toBe('Two')
    expect(document.activeElement).toBe(rows()[1])
  })

  it('the arrows follow the order on screen even when the sections come in mixed', () => {
    const one = (file: string, title: string, group: string, icon: string) =>
      collectSections({ [`./${file}Section.tsx`]: { default: section(`${title} body`), order: 1, title, group, icon } })
    // Given out of group order: the list still shows App (One, Two), Agents (Three), Workspace (Four).
    const mixed = [...one('Three', 'Three', 'Agents', 'terminal'), ...one('One', 'One', 'App', 'sliders'), ...one('Four', 'Four', 'Workspace', 'globe'), ...one('Two', 'Two', 'App', 'heart')]
    render(<SettingsDialogView sections={mixed} />)
    act(() => openSettings())
    expect(rows().map((row) => row.textContent)).toEqual(['One', 'Two', 'Three', 'Four'])
    fireEvent.click(rows()[0]!)
    rows()[0]!.focus()
    fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown' })
    expect(shownTitle()).toBe('Two')
    fireEvent.click(rows()[2]!)
    rows()[2]!.focus()
    fireEvent.keyDown(rows()[2]!, { key: 'ArrowDown' })
    expect(shownTitle()).toBe('Four')
  })

  it('openSettings(id) selects a section of a later group', () => {
    render(<SettingsDialogView sections={grouped()} />)
    act(() => openSettings('ThreeSection'))
    expect(shownTitle()).toBe('Three')
    expect(rows()[2]?.getAttribute('aria-current')).toBe('true')
    expect(document.activeElement).toBe(rows()[2])
  })
})

describe('Settings window', () => {
  it('is closed until opened; then lists the sections by order and shows the first', () => {
    renderWithOpener()
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => openSettings())
    expect(dialog().getAttribute('aria-modal')).toBe('true')
    expect(rows().map((row) => row.textContent)).toEqual(['Beta', 'Alpha'])
    expect(rows()[0]?.getAttribute('aria-current')).toBe('true')
    expect(shownTitle()).toBe('Beta')
    expect(screen.getByText('Beta body')).toBeTruthy()
    expect(screen.queryByText('Alpha body')).toBeNull()
  })

  it('a click on a section shows it', () => {
    renderWithOpener()
    act(() => openSettings())
    fireEvent.click(rows()[1]!)
    expect(shownTitle()).toBe('Alpha')
    expect(screen.getByText('Alpha body')).toBeTruthy()
    expect(rows()[1]?.getAttribute('aria-current')).toBe('true')
    expect(rows()[0]?.getAttribute('aria-current')).toBeNull()
  })

  it('↓ and ↑ move between the sections and take the focus along; they stop at the ends', () => {
    renderWithOpener()
    act(() => openSettings())
    // Opening puts the focus on the selected section, so the arrows work at once.
    expect(document.activeElement).toBe(rows()[0])
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(shownTitle()).toBe('Alpha')
    expect(document.activeElement).toBe(rows()[1])
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(shownTitle()).toBe('Alpha')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(shownTitle()).toBe('Beta')
    expect(document.activeElement).toBe(rows()[0])
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(shownTitle()).toBe('Beta')
  })

  it('openSettings(id) opens that section; an unknown id opens the first', () => {
    renderWithOpener()
    act(() => openSettings('AlphaSection'))
    expect(shownTitle()).toBe('Alpha')
    expect(document.activeElement).toBe(rows()[1])
    act(() => closeSettings())
    act(() => openSettings('NoSuchSection'))
    expect(shownTitle()).toBe('Beta')
  })

  it('Esc closes it, returns the focus and keeps the Esc from the window below', () => {
    const opener = renderWithOpener()
    const below = vi.fn()
    window.addEventListener('keydown', below)
    try {
      act(() => openSettings())
      expect(document.activeElement).not.toBe(opener)
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      act(() => {
        document.activeElement!.dispatchEvent(event)
      })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(useSettingsWindow.getState().open).toBe(false)
      expect(event.defaultPrevented).toBe(true)
      // Focus mode closes on an Esc that reaches the window: this one must not.
      expect(below).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(opener)
    } finally {
      window.removeEventListener('keydown', below)
    }
  })

  it('Close closes it and returns the focus', () => {
    const opener = renderWithOpener()
    act(() => openSettings())
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('keeps Tab inside the window', async () => {
    renderWithOpener()
    act(() => openSettings())
    const close = within(dialog()).getByRole('button', { name: 'Close' })
    close.focus()
    await pressTab()
    expect(document.activeElement).toBe(searchField())
    await pressTab(true)
    expect(document.activeElement).toBe(close)
  })
})

describe('Settings window over the unsaved edits of a section (worfy-polish ticket 448)', () => {
  function EditedSection() {
    const [text, setText] = useState('')
    useUnsavedEdits(useMemo(() => (text === '' ? null : { text }), [text]))
    return <input aria-label="Field" value={text} onChange={(event) => setText(event.target.value)} />
  }
  const withField = () =>
    collectSections({
      './AlphaSection.tsx': { default: EditedSection, order: 10, title: 'Alpha', group: 'App', icon: 'sliders' },
      './BetaSection.tsx': { default: section('Beta body'), order: 20, title: 'Beta', group: 'App', icon: 'heart' },
    })
  const field = () => screen.getByLabelText<HTMLInputElement>('Field')
  const question = () => screen.queryByRole('alertdialog')
  const answer = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  function edited() {
    render(
      <>
        <button type="button">opener</button>
        <SettingsDialogView sections={withField()} />
      </>,
    )
    screen.getByRole('button', { name: 'opener' }).focus()
    act(() => openSettings())
    field().focus()
    fireEvent.change(field(), { target: { value: 'typed' } })
  }
  afterEach(() => {
    if (question() !== null) answer('Discard edits')
    act(() => {
      closeGuide()
      useSettingsWindow.setState({ open: false })
    })
  })

  it.each<[string, () => void]>([
    ['Close', () => answer('Close')],
    ['Esc', () => void fireEvent.keyDown(field(), { key: 'Escape' })],
    ['another section', () => void fireEvent.click(rows()[1]!)],
    ['↓ in the list', () => void fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown' })],
    ['Help ▸ worfy Guide', () => act(() => openGuide())],
    ['Help ▸ Keyboard Shortcuts', () => act(() => openShortcuts())],
    ['a link that opens another section', () => act(() => openSettings('BetaSection'))],
  ])('%s asks first; Keep editing leaves everything as it was', (_way, go) => {
    edited()
    go()
    expect(question()?.textContent).toContain('Close without saving your edits?')
    expect([shownTitle(), field().value, useGuide.getState().open]).toEqual(['Alpha', 'typed', false])
    answer('Keep editing')
    expect(question()).toBeNull()
    expect([shownTitle(), field().value, useGuide.getState().open]).toEqual(['Alpha', 'typed', false])
  })

  it('Discard edits goes the way asked for: closed with the focus back, another section with the keyboard in the list, the Guide', () => {
    edited()
    answer('Close')
    answer('Discard edits')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'opener' }))

    act(() => openSettings())
    expect([field().value, question()]).toEqual(['', null])
    fireEvent.change(field(), { target: { value: 'typed' } })
    fireEvent.click(rows()[1]!)
    answer('Discard edits')
    expect([shownTitle(), question()]).toEqual(['Beta', null])
    expect(document.activeElement).toBe(rows()[1])
    // Nothing is held there: the next way out asks nothing.
    fireEvent.click(rows()[0]!)
    fireEvent.change(field(), { target: { value: 'typed' } })
    act(() => openGuide())
    answer('Discard edits')
    expect([useSettingsWindow.getState().open, useGuide.getState().open]).toEqual([false, true])
  })

  it('Esc at the question and a further edit go back to the fields; edits taken back close at once', () => {
    edited()
    answer('Close')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(question()).toBeNull()
    expect(field().value).toBe('typed')
    answer('Close')
    fireEvent.change(field(), { target: { value: 'typed more' } })
    expect(question()).toBeNull()
    fireEvent.change(field(), { target: { value: '' } })
    answer('Close')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('Settings window: modal', () => {
  /** Listeners as the app behind the window has them: on `window` in both phases and on `document`. */
  function listenBehind() {
    const heard = { capture: vi.fn(), bubble: vi.fn(), document: vi.fn() }
    window.addEventListener('keydown', heard.capture, true)
    window.addEventListener('keydown', heard.bubble)
    document.addEventListener('keydown', heard.document)
    const stop = () => {
      window.removeEventListener('keydown', heard.capture, true)
      window.removeEventListener('keydown', heard.bubble)
      document.removeEventListener('keydown', heard.document)
    }
    return { heard, stop }
  }

  const press = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }

  /** The focused element goes away, as when a popover behind closes: the focus falls to the page. */
  const loseFocus = () => {
    act(() => (document.activeElement as HTMLElement).blur())
    expect(document.activeElement).toBe(document.body)
  }

  /** A layer of the page right under `body`, as a portal of another dialog, with one button. */
  function layer(zIndex: number): HTMLButtonElement {
    const root = document.createElement('div')
    root.style.position = 'fixed'
    root.style.zIndex = String(zIndex)
    const button = document.createElement('button')
    root.append(button)
    document.body.append(root)
    return button
  }

  afterEach(() => {
    for (const each of [...document.body.querySelectorAll('[data-test-layer]')]) each.remove()
  })

  it('focus outside the dialog: Tab returns into the dialog, Esc still closes, and nothing behind hears the keys', () => {
    const opener = renderWithOpener()
    const { heard, stop } = listenBehind()
    try {
      act(() => openSettings())
      loseFocus()
      expect(press(document.body, { key: 'Tab' }).defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(searchField())
      loseFocus()
      press(document.body, { key: 'Tab', shiftKey: true })
      expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Close' }))
      loseFocus()
      // A plain key and a shortcut of the app, typed at the page: swallowed, the window stays.
      press(document.body, { key: 'Backspace' })
      press(document.body, { key: 'k', metaKey: true })
      // Esc with a modifier is not the window's Esc: swallowed like any other key.
      expect(press(document.body, { key: 'Escape', altKey: true }).defaultPrevented).toBe(false)
      expect(screen.queryByRole('dialog')).not.toBeNull()
      expect(press(document.body, { key: 'Escape' }).defaultPrevented).toBe(true)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(opener)
      expect(heard.capture).not.toHaveBeenCalled()
      expect(heard.bubble).not.toHaveBeenCalled()
      expect(heard.document).not.toHaveBeenCalled()
      // Closed: the page has its keys again.
      press(document.body, { key: 'k', metaKey: true })
      expect(heard.capture).toHaveBeenCalledTimes(1)
      expect(heard.bubble).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  it('a ⌘ or Ctrl shortcut pressed inside reaches no listener of the app, and the key keeps its own default', () => {
    renderWithOpener()
    const { heard, stop } = listenBehind()
    try {
      act(() => openSettings())
      for (const init of [{ key: 'k', metaKey: true }, { key: 'c', metaKey: true }, { key: 'Enter', metaKey: true }, { key: 'k', ctrlKey: true }]) {
        // Not prevented: copy, paste and undo in a field of a section still work.
        expect(press(rows()[0]!, init).defaultPrevented).toBe(false)
      }
      expect(heard.capture).not.toHaveBeenCalled()
      expect(heard.bubble).not.toHaveBeenCalled()
      expect(heard.document).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).not.toBeNull()
    } finally {
      stop()
    }
  })

  it('a plain key pressed inside goes to the window and stops before the listeners on window', () => {
    renderWithOpener()
    const { heard, stop } = listenBehind()
    try {
      act(() => openSettings())
      press(rows()[0]!, { key: 'Backspace' })
      press(rows()[0]!, { key: 'ArrowDown' })
      // The window's own handler got it.
      expect(shownTitle()).toBe('Alpha')
      expect(heard.bubble).not.toHaveBeenCalled()
      expect(heard.document).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it('an Esc that a control inside took (preventDefault) does not close the window', () => {
    function Taker() {
      return (
        <button type="button" onKeyDown={(event) => event.key === 'Escape' && event.preventDefault()}>
          takes Esc
        </button>
      )
    }
    render(<SettingsDialogView sections={collectSections({ './TakerSection.tsx': { default: Taker, order: 1, title: 'Taker', group: 'App', icon: 'sliders' } })} />)
    act(() => openSettings())
    const taker = screen.getByRole('button', { name: 'takes Esc' })
    taker.focus()
    press(taker, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // The same key on a control that does not take it closes the window.
    press(within(dialog()).getByRole('button', { name: 'Close' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a layer above the window keeps its focus and its keys; a layer under it gets no key, and Tab brings the focus back', () => {
    renderWithOpener()
    const { heard, stop } = listenBehind()
    try {
      act(() => openSettings())
      fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(rows()[1])

      // Under the window (First run is at 90): a key pressed there reaches nobody, and Tab brings the
      // focus into the window. The focus trap is Base UI's, through Tab; nothing pulls a focus given
      // from code back.
      const under = layer(90)
      under.parentElement!.dataset.testLayer = ''
      act(() => under.focus())
      heard.capture.mockClear()
      press(under, { key: 'k', metaKey: true })
      expect(heard.capture).not.toHaveBeenCalled()
      expect(press(under, { key: 'Tab' }).defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(searchField())

      // Above it (the list of a Select is at 3000): the focus stays, the keys go on to the page.
      const above = layer(3000)
      above.parentElement!.dataset.testLayer = ''
      act(() => above.focus())
      expect(document.activeElement).toBe(above)
      heard.capture.mockClear()
      press(above, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeNull()
      expect(heard.capture).toHaveBeenCalledTimes(1)
      expect(heard.bubble).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  it('a second open while it is open keeps one window and the place the focus returns to', () => {
    const opener = renderWithOpener()
    act(() => openSettings())
    // The menu's "Settings…" again, then a command that asks for a section: the focus is inside by now.
    act(() => openSettings())
    expect(shownTitle()).toBe('Beta')
    act(() => openSettings('AlphaSection'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(shownTitle()).toBe('Alpha')
    press(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

// Focus mode is drawn inside the main area of the window shell, which is a stacking context of its
// own, so the Settings window on <body> is above it: "Settings…" opens over focus mode and leaves it
// as it was. The real shell and the real focus mode, with the window's sections stubbed (above).
describe('Settings window over focus mode', () => {
  const flowNode = (id: string): CanvasFlowNode => ({
    id,
    position: { x: 0, y: 0 },
    // A kind no file declares: the tile draws the placeholder, which needs no Layout operations.
    data: { node: { id, kind: 'zz-settings-test', x: 0, y: 0, w: 100, h: 100, hidden: false, locked: false, pinned: false, tags: [], data: { title: id.toUpperCase() } } },
  })

  function Layer({ onExit }: { onExit: () => void }) {
    const [tree, setTree] = useState<TileTree | null>(() => buildPreset('columns', ['a', 'b']))
    if (tree === null) return null
    return (
      <FocusMode
        tree={tree}
        onChange={setTree}
        onExit={() => {
          onExit()
          setTree(null)
        }}
      />
    )
  }

  /** The shell, then focus mode opened over its Canvas view, as FocusEntry opens it in a shell on screen. */
  function openFocusMode(): { exits: () => number; layer: HTMLElement } {
    let exits = 0
    const { rerender } = render(<AppShell />)
    rerender(
      <AppShell
        canvas={
          <ReactFlowProvider initialNodes={[flowNode('a'), flowNode('b')]}>
            <Layer
              onExit={() => {
                exits += 1
              }}
            />
          </ReactFlowProvider>
        }
      />,
    )
    const layer = screen.getByTestId('focus-mode')
    expect(document.activeElement).toBe(layer)
    return { exits: () => exits, layer }
  }

  const tileTitles = (layer: HTMLElement): string[] => within(layer).getAllByTestId('focus-tile-title').map((title) => title.textContent ?? '')

  /** A key pressed where the keyboard focus is, as the browser sends it. */
  const pressHere = (init: KeyboardEventInit): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    act(() => {
      ;(document.activeElement ?? document.body).dispatchEvent(event)
    })
    return event
  }

  it('opens over focus mode: on <body>, outside the layer, nothing of it inert, the focus in it', () => {
    const { layer } = openFocusMode()
    act(() => openSettings())
    expect(useSettingsWindow.getState().open).toBe(true)
    const shown = dialog()
    expect(shown.closest('[inert]')).toBeNull()
    expect(layer.contains(shown)).toBe(false)
    expect(shown.contains(document.activeElement)).toBe(true)
    expect(shownTitle()).toBe('Stub')
  })

  it('keys pressed in it do not reach focus mode; Esc closes only the window and gives the layer its focus back; the next Esc leaves focus mode', () => {
    const { exits, layer } = openFocusMode()
    const titles = tileTitles(layer)
    expect(titles).toHaveLength(2)
    // Listeners of the app on window: in the capture phase, as FocusEntry's ⌘↩; in the bubble
    // phase, as focus mode's Esc.
    const capture = vi.fn()
    const bubble = vi.fn()
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', bubble)
    try {
      act(() => openSettings())
      for (const key of [{ key: 'Enter', metaKey: true }, { key: 'Enter', ctrlKey: true }, { key: 'k', metaKey: true }]) pressHere(key)
      expect(capture).not.toHaveBeenCalled()
      expect(bubble).not.toHaveBeenCalled()
      expect(dialog()).toBeTruthy()

      const escape = pressHere({ key: 'Escape' })
      expect(escape.defaultPrevented).toBe(true)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(bubble).not.toHaveBeenCalled()
      expect(exits()).toBe(0)
      expect(screen.getByTestId('focus-mode')).toBe(layer)
      expect(tileTitles(layer)).toEqual(titles)
      expect(document.activeElement).toBe(layer)
    } finally {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', bubble)
    }

    pressHere({ key: 'Escape' })
    expect(exits()).toBe(1)
    expect(screen.queryByTestId('focus-mode')).toBeNull()
  })

  it('with the focus on the page under it, Esc still closes only the window', () => {
    const { exits, layer } = openFocusMode()
    act(() => openSettings())
    act(() => (document.activeElement as HTMLElement).blur())
    expect(document.activeElement).toBe(document.body)
    pressHere({ key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(exits()).toBe(0)
    expect(screen.getByTestId('focus-mode')).toBe(layer)
    expect(document.activeElement).toBe(layer)
  })
})

describe('SettingSwitch', () => {
  it('is a switch with aria-checked; a click calls onChange with the other value', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SettingSwitch label="Keep awake" checked={false} onChange={onChange} />)
    const control = screen.getByRole('switch', { name: 'Keep awake' })
    expect(control.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(control)
    expect(onChange).toHaveBeenLastCalledWith(true)
    rerender(<SettingSwitch label="Keep awake" checked onChange={onChange} />)
    expect(control.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(control)
    expect(onChange).toHaveBeenLastCalledWith(false)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('disabled does not call onChange', () => {
    const onChange = vi.fn()
    render(<SettingSwitch label="Keep awake" checked={false} disabled onChange={onChange} />)
    const control = screen.getByRole('switch', { name: 'Keep awake' })
    expect((control as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(control)
    expect(onChange).not.toHaveBeenCalled()
  })
})
