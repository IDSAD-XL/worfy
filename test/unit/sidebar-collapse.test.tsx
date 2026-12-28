// The collapsed sidebar (worfy-polish ticket 554): its rail alone, with every icon, badge and button of it
// (src/renderer/shell/Sidebar.tsx). The sections are stand-ins here; the switch itself and what is saved are in
// shell.test.tsx, the View buttons in view-zones.test.tsx, the places on screen in test/e2e/sidebar-rail.spec.ts.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setFocusActive } from '../../src/renderer/focus/focus-state'
import { collectExtensions } from '../../src/renderer/shell/registry'
import { SidebarView } from '../../src/renderer/shell/Sidebar'
import { reloadSidebarScope, setRailBadge, useSidebarScope } from '../../src/renderer/shell/sidebar-scope'
import { ContextMenu } from '../../src/renderer/theme/kit/ContextMenu'
import { Dialog } from '../../src/renderer/theme/kit/Dialog'
import { MenuItem } from '../../src/renderer/theme/kit/Menu'

const mounts = vi.fn()

function Projects() {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { mounts() }, [])
  return (
    <>
      <button type="button" onClick={() => setMenu({ x: 5, y: 5 })}>
        Projects row
      </button>
      <ContextMenu at={menu} onClose={() => setMenu(null)} label="Row">
        <MenuItem>Do it</MenuItem>
      </ContextMenu>
      <button type="button" onClick={() => setOpen(true)}>
        Rename…
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} label="Rename" className="probe" initialFocus={(popup) => popup.querySelector('input')}>
        <input aria-label="New name" />
      </Dialog>
    </>
  )
}

const sections = collectExtensions({
  './sidebar/ProjectsSection.tsx': { default: Projects, order: 10, railTitle: 'Projects' },
  './sidebar/EpicsSection.tsx': { default: () => <p>Epics body</p>, order: 20, railTitle: 'Epics' },
  './sidebar/MachinesSection.tsx': { default: () => <p>Machines body</p>, order: 15, railTitle: 'Machines', railEnd: true },
})

const toggles = vi.fn()

/** The sidebar as the shell draws it: the switch turns `collapsed` round. */
function Host() {
  const [collapsed, setCollapsed] = useState(false)
  const toggle = () => {
    toggles()
    setCollapsed((was) => !was)
  }
  return (
    <>
      <button type="button" onClick={toggle}>
        switch
      </button>
      <SidebarView sections={sections} onToggle={toggle} collapsed={collapsed} resizable />
    </>
  )
}

const tab = (name: string) => screen.getByRole('tab', { name })
const tabs = () => screen.getAllByRole('tab')
const all = (attribute: string) => tabs().map((each) => each.getAttribute(attribute))
const toggle = () => fireEvent.click(screen.getByRole('button', { name: 'switch' }))
const onScreen = (text: string) => screen.getByText(text).closest('[hidden]') === null

beforeEach(() => {
  localStorage.clear()
  reloadSidebarScope()
  mounts.mockClear()
  toggles.mockClear()
})

afterEach(() => act(() => {
  setFocusActive(false)
  for (const { id } of sections) setRailBadge(id, undefined)
}))

it('keeps the rail whole, with Health check and Settings, and drops the strip, the switcher and the edge; no icon is the chosen one', () => {
  render(<Host />)
  expect(all('aria-expanded')).toEqual(['true', 'false', 'false'])
  const before = tabs()
  toggle()
  expect(tabs()).toEqual(before)
  expect(all('aria-selected')).toEqual(['false', 'false', 'false'])
  expect(all('aria-expanded')).toEqual(['false', 'false', 'false'])
  const nav = screen.getByRole('navigation', { name: 'Sidebar' })
  expect(within(nav).getByRole('button', { name: 'Health check' })).toBeTruthy()
  expect(within(nav).getByRole('button', { name: 'Settings' })).toBeTruthy()
  expect(within(nav).queryByRole('button', { name: 'Collapse sidebar' })).toBeNull()
  expect(screen.queryByTestId('sidebar-wordmark')).toBeNull()
  expect(screen.queryByTestId('project-switcher')).toBeNull()
  expect(screen.queryByRole('separator', { name: 'Resize the sidebar' })).toBeNull()
})

it('keeps every section mounted, off the screen, so what it read and its badge stay', () => {
  render(<Host />)
  const row = screen.getByText('Projects row')
  toggle()
  expect(onScreen('Projects row')).toBe(false)
  toggle()
  expect(screen.getByText('Projects row')).toBe(row)
  expect(onScreen('Projects row')).toBe(true)
  expect(mounts).toHaveBeenCalledTimes(1)
})

it('shows the number or the dot of every section, the one last open too', () => {
  render(<Host />)
  act(() => {
    setRailBadge('ProjectsSection', { tone: 'working', count: 2, label: '2 busy' })
    setRailBadge('EpicsSection', { tone: 'blocked', label: '1 Ticket waits' })
    setRailBadge('MachinesSection', { tone: 'ready', label: 'online' })
  })
  toggle()
  expect(tabs().map((each) => within(each).getByTestId('sidebar-rail-badge').textContent)).toEqual(['2', '', ''])
  expect(all('aria-description')).toEqual(['2 busy', '1 Ticket waits', 'online'])
})

it('a press on an icon opens the sidebar on its section; on the icon of the open section it collapses it; on another it only changes the section', () => {
  render(<Host />)
  toggle()
  toggles.mockClear()
  fireEvent.click(tab('Epics'))
  expect(toggles).toHaveBeenCalledTimes(1)
  expect(onScreen('Epics body')).toBe(true)
  expect(tab('Epics').getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(tab('Machines'))
  expect(toggles).toHaveBeenCalledTimes(1)
  expect(onScreen('Machines body')).toBe(true)
  fireEvent.click(tab('Machines'))
  expect(toggles).toHaveBeenCalledTimes(2)
  expect(onScreen('Machines body')).toBe(false)
  // The section last open is the one the icon, or ⌘B, opens again.
  fireEvent.click(tab('Machines'))
  expect(onScreen('Machines body')).toBe(true)
})

it('in focus mode a press on the icon of the open section leaves the sidebar as it is: hiding it would take the rail too', () => {
  render(<Host />)
  act(() => setFocusActive(true))
  fireEvent.click(tab('Projects'))
  expect(toggles).not.toHaveBeenCalled()
  expect(onScreen('Projects row')).toBe(true)
})

it('the arrows walk the icons of the collapsed rail and open nothing; the Tab stop goes with them, and a press opens the section there', () => {
  render(<Host />)
  toggle()
  toggles.mockClear()
  const saved = useSidebarScope.getState().section
  expect(tabs().map((each) => each.tabIndex)).toEqual([0, -1, -1])
  tab('Projects').focus()
  fireEvent.keyDown(tab('Projects'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(tab('Epics'))
  expect(tabs().map((each) => each.tabIndex)).toEqual([-1, 0, -1])
  fireEvent.keyDown(tab('Epics'), { key: 'End' })
  expect(document.activeElement).toBe(tab('Machines'))
  expect(toggles).not.toHaveBeenCalled()
  expect(useSidebarScope.getState().section).toBe(saved)
  expect(all('aria-selected')).toEqual(['false', 'false', 'false'])
  fireEvent.click(tab('Machines'))
  expect(onScreen('Machines body')).toBe(true)
  expect(document.activeElement).toBe(tab('Machines'))
})

it('after the arrows, a sidebar opened by the switch and collapsed again has the Tab stop on the section that is open', () => {
  render(<Host />)
  toggle()
  fireEvent.keyDown(tab('Projects'), { key: 'ArrowDown' })
  toggle()
  expect(tabs().map((each) => each.tabIndex)).toEqual([0, -1, -1])
  toggle()
  expect(tabs().map((each) => each.tabIndex)).toEqual([0, -1, -1])
})

it('a menu of a row does not outlive its panel: it closes, and the focus goes to the icon of the section', async () => {
  render(<Host />)
  screen.getByText('Projects row').focus()
  fireEvent.click(screen.getByText('Projects row'))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Do it' })))
  // As View ▸ Toggle Sidebar does it: without a press on the page.
  fireEvent.click(screen.getByText('switch'))
  expect(document.activeElement).toBe(tab('Projects'))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(document.activeElement).toBe(tab('Projects'))
})

it('a window opened from the panel stays with its focus: it lies over the whole app, not over the panel', async () => {
  render(<Host />)
  fireEvent.click(screen.getByText('Rename…'))
  const field = screen.getByRole('textbox', { name: 'New name' })
  expect(document.activeElement).toBe(field)
  const focused = vi.fn()
  document.addEventListener('focusin', focused)
  try {
    // ⌘B is an item of the app menu, so the window does not keep it off.
    fireEvent.click(screen.getByText('switch'))
    expect(document.querySelector('.w-sidebar')!.hasAttribute('data-collapsed')).toBe(true)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
    expect(document.activeElement).toBe(field)
    // Not even for a moment: a screen reader would say the icon, and the field would lose its place.
    expect(focused).not.toHaveBeenCalled()
  } finally {
    document.removeEventListener('focusin', focused)
  }
})
