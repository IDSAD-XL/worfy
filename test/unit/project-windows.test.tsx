// The windows of the Projects section outlive the Sidebar (worfy-polish ticket 400): View ▸ Toggle Sidebar (⌘B) takes
// the Sidebar away with its sections, and Project settings, "Remove project…" and "Add project" stay on screen with what
// was typed in them. The shell is the real one (src/renderer/shell/AppShell.tsx), over a fake preload of this Machine.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

/** A throw in the render of "Remove project…", when a test asks for one. */
const broken = vi.hoisted(() => ({ remove: false }))
vi.mock('../../src/renderer/projects/RemoveProject', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/projects/RemoveProject')>()
  return {
    RemoveProject: (props: Parameters<typeof real.RemoveProject>[0]) => {
      if (broken.remove) throw new Error('Remove project broke')
      return <real.RemoveProject {...props} />
    },
  }
})

// Transformed once here, outside any test's time limit; resetModules still gives each test new stores.
await import('../../src/renderer/shell/AppShell')

const SHOP = { id: 'shop-00000001', name: 'shop', path: '/repos/shop', branch: 'main' }
const LIST = { projects: [SHOP], activeId: SHOP.id, revision: 1 }
const TEMPLATES = { shipTicket: '/ship-ticket {epic} {NN}', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }
const NEW_FOLDER = { status: 'new', harnessHome: '/h', folder: { kind: 'git', root: '/repos/new', repos: [{ name: 'new', path: '/repos/new' }], notice: null } }

let answers: Record<string, unknown>
let fire: (channel: string, payload: unknown) => void

beforeEach(async () => {
  vi.resetModules()
  broken.remove = false
  answers = {
    'projects.list': LIST,
    'projects.settings.get': { actionTemplates: TEMPLATES },
    'projects.masking.words.get': { words: [] },
    'projects.reviewer.get': { status: 'none' },
    'projects.accounts.choices': { vendors: [] },
    'projects.pickFolder': { path: '/repos/new' },
    'projects.connect.inspect': NEW_FOLDER,
    'terminal.shells': [],
  }
  const handlers: [string, (payload: unknown) => void][] = []
  fire = (channel, payload) => {
    for (const [name, handler] of handlers) if (name === channel) handler(payload)
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel) => (channel in answers ? { ok: true, value: await answers[channel] } : { ok: false, error: `no answer for ${channel}` }) as never,
    on: (channel, handler) => handlers.push([channel, handler as (payload: unknown) => void]),
    off: () => undefined,
  }
  const { AppShell } = await import('../../src/renderer/shell/AppShell')
  render(<AppShell />)
  await waitFor(() => expect(screen.getByTestId('project-row')).toBeTruthy())
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
})

const settle = (): Promise<void> => act(async () => {})
const toggleSidebar = (): Promise<void> => act(async () => fire('menu.command', 'toggleSidebar'))
const sidebar = (): HTMLElement | null => document.querySelector('.w-sidebar')
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const escape = (): void => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
const rowButton = (): HTMLElement => within(screen.getByTestId('project-row')).getByRole('button', { hidden: true })
const template = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>('Ship ticket')

async function fromMenu(item: string): Promise<void> {
  fireEvent.contextMenu(screen.getByTestId('project-row'))
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: item, hidden: true }))
  await settle()
}
async function openAddProject(): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Add project', hidden: true })))
  await waitFor(() => expect(screen.getByTestId('connect-project')).toBeTruthy())
}
const type = (field: HTMLElement, value: string): void => void fireEvent.change(field, { target: { value } })

describe('View ▸ Toggle Sidebar with a window of the Projects section open', () => {
  it('Project settings stay with the text typed in them, the question works as before, and Esc then goes to "Show sidebar"', async () => {
    await fromMenu('Project settings…')
    type(template(), 'typed by hand')
    const field = template()
    await toggleSidebar()
    expect(sidebar()).toBeNull()
    // The same window, not one opened again from what main has.
    expect(template()).toBe(field)
    expect(field.value).toBe('typed by hand')
    escape()
    fireEvent.click(button('Discard edits'))
    await settle()
    expect(screen.queryByTestId('project-settings')).toBeNull()
    // The row is not on the page: the focus is not left on it.
    expect(document.activeElement).toBe(button('Show sidebar'))
  })

  it('the Sidebar comes back under the window; the window closes once', async () => {
    await fromMenu('Project settings…')
    type(template(), 'typed by hand')
    await toggleSidebar()
    await toggleSidebar()
    expect(sidebar()).not.toBeNull()
    expect(screen.getAllByTestId('project-settings')).toHaveLength(1)
    expect(template().value).toBe('typed by hand')
    escape()
    fireEvent.click(button('Discard edits'))
    await settle()
    expect(screen.queryByTestId('project-settings')).toBeNull()
    expect(document.activeElement).toBe(button('Hide sidebar'))
  })

  it('with the Sidebar on screen the focus goes back to the row of the Project', async () => {
    await fromMenu('Project settings…')
    escape()
    await settle()
    expect(screen.queryByTestId('project-settings')).toBeNull()
    expect(document.activeElement).toBe(rowButton())
  })

  it('an answer of Build that comes after the window closed does not close the one open then', async () => {
    let built: (value: unknown) => void = () => undefined
    answers['projects.reviewer.build'] = new Promise((resolve) => (built = resolve))
    await fromMenu('Project settings…')
    fireEvent.click(button('Build'))
    escape()
    await settle()
    expect(screen.queryByTestId('project-settings')).toBeNull()
    await fromMenu('Project settings…')
    await act(async () => built({ nodeId: 'node-1', sessionId: 'session-1' }))
    expect(screen.getByTestId('project-settings')).toBeTruthy()
  })

  it('Add project stays with its answers, and a Project added while the Sidebar is hidden is said when it is back', async () => {
    await openAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    await toggleSidebar()
    expect(sidebar()).toBeNull()
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Full mode/ }).checked).toBe(true)
    // Another folder, from the window itself: a folder the Harness knows joins the list at once.
    const added = { ...SHOP, id: 'new-00000002', name: 'new', path: '/repos/new' }
    answers['projects.connect.inspect'] = { status: 'added', project: added, notice: 'Added as it is known.', state: { projects: [SHOP, added], activeId: added.id, revision: 2 } }
    await act(async () => void fireEvent.click(button('Choose another folder…')))
    await waitFor(() => expect(screen.queryByTestId('connect-project')).toBeNull())
    await toggleSidebar()
    expect(screen.getByTestId('projects-notice').textContent).toBe('Added as it is known.')
    expect(screen.getAllByTestId('project-row')).toHaveLength(2)
  })

  it('"Remove project…" stays too', async () => {
    await fromMenu('Remove project…')
    const dialog = screen.getByRole('dialog')
    await toggleSidebar()
    expect(screen.getByRole('dialog')).toBe(dialog)
  })
})

it('a window that fails to render leaves the rest of the shell; Reload starts with none open', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  broken.remove = true
  await fromMenu('Remove project…')
  expect(sidebar()).not.toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('Remove project broke')
  fireEvent.click(button('Reload'))
  await settle()
  expect(screen.queryByText(/Remove project broke/)).toBeNull()
  await fromMenu('Project settings…')
  expect(template()).toBeTruthy()
})
