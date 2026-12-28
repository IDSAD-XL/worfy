// The windows of the Projects section outlive the Sidebar (worfy-polish ticket 400): View ▸ Toggle Sidebar (⌘B) takes
// the Sidebar away with its sections, and Project settings, "Remove project…" and "Add project" stay on screen with what
// was typed in them. The shell is the real one (src/renderer/shell/AppShell.tsx), over a fake preload of this Machine.
// "Link a machine…" of the Machines section stays the same way, and an answer that comes after its "Add project" was
// closed or started anew changes nothing on screen (worfy-polish ticket 402). "Connect…" of Getting started opens "Add
// project" with the Sidebar hidden too (worfy-polish ticket 406). "Add project" comes back after a load of the window
// (worfy-polish ticket 467; over a real link to another machine: test/contract/connect-over-link.test.tsx).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { isTicked } from './own-fields'

/** A throw in the render of "Remove project…", "Link a machine…" or "Add project", when a test asks for one. */
const broken = vi.hoisted(() => ({ remove: false, link: false, connect: false }))
vi.mock('../../src/renderer/projects/ConnectProject', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/projects/ConnectProject')>()
  return {
    ConnectProject: (props: Parameters<typeof real.ConnectProject>[0]) => {
      if (broken.connect) throw new Error('Add project broke')
      return <real.ConnectProject {...props} />
    },
  }
})
vi.mock('../../src/renderer/machines/LinkMachineDialog', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/machines/LinkMachineDialog')>()
  return {
    LinkMachineDialog: (props: Parameters<typeof real.LinkMachineDialog>[0]) => {
      if (broken.link) throw new Error('Link a machine broke')
      return <real.LinkMachineDialog {...props} />
    },
  }
})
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
  // The section of the test before: a press on the icon of the open section collapses the sidebar.
  localStorage.clear()
  vi.resetModules()
  broken.remove = false
  broken.link = false
  broken.connect = false
  window.sessionStorage.clear()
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
  await load()
})

/** The window loads: its modules are fresh, session storage is what it was. */
async function load(): Promise<void> {
  cleanup()
  vi.resetModules()
  const { AppShell } = await import('../../src/renderer/shell/AppShell')
  render(<AppShell />)
  await waitFor(() => expect(screen.getByTestId('project-row')).toBeTruthy())
}

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const settle = (): Promise<void> => act(async () => {})
const toggleSidebar = (): Promise<void> => act(async () => fire('menu.command', 'toggleSidebar'))
/** The sidebar while it is open; collapsed, it is its rail alone. */
const sidebar = (): HTMLElement | null => document.querySelector('.w-sidebar:not([data-collapsed])')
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

/** Holds the answer of `channel`; the function gives it. */
function hold(channel: string): (value: unknown) => Promise<void> {
  let give: (value: unknown) => void = () => undefined
  answers[channel] = new Promise((resolve) => (give = resolve))
  return (value) => act(async () => give(value))
}
/** The toasts of the section: the fake main refuses channels of other parts of the shell, and they say so too. */
const toastTexts = async (): Promise<string[]> => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.flatMap((toast) => (toast.key === 'projects-error' ? [`${toast.kind}: ${toast.text}`] : []))
/** "Add project" pressed again and again, as "+" is: without waiting for its window. */
const pressAddProject = (): Promise<void> => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Add project', hidden: true })))

describe('an answer that comes after its "Add project" was started anew (worfy-polish 402)', () => {
  const OTHER = { ...SHOP, id: 'slow-00000003', name: 'slow', path: '/repos/slow' }
  const SLOW_FOLDER = { status: 'new', harnessHome: '/slow', folder: { kind: 'git', root: '/repos/slow', repos: [{ name: 'slow', path: '/repos/slow' }], notice: null } }
  const ADDED = { status: 'added', project: OTHER, notice: 'Added as it is known.', state: { projects: [SHOP, OTHER], activeId: OTHER.id, revision: 2 } }

  /** The slow folder's answer is still to come, and the window stands on /repos/new with an answer changed. */
  async function newOneOpen(): Promise<(value: unknown) => Promise<void>> {
    const answer = hold('projects.connect.inspect')
    await pressAddProject()
    expect(screen.queryByTestId('connect-project')).toBeNull()
    answers['projects.connect.inspect'] = NEW_FOLDER
    await openAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    return answer
  }
  function expectUntouched(): void {
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/new')
    expect(isTicked(screen.getByRole('radio', { name: /Full mode/ }))).toBe(true)
  }

  it('a new folder does not take the place of the one in the window', async () => {
    const answer = await newOneOpen()
    await answer(SLOW_FOLDER)
    expectUntouched()
  })

  it('a refused folder says nothing', async () => {
    const answer = await newOneOpen()
    await answer({ status: 'rejected', reason: 'no repositories there' })
    expectUntouched()
    expect(screen.queryByTestId('projects-error')).toBeNull()
    expect(await toastTexts()).toEqual([])
  })

  it('a Project main added joins the list as the active one, and the window stays as it was', async () => {
    const answer = await newOneOpen()
    await answer(ADDED)
    expectUntouched()
    const rows = screen.getAllByTestId('project-row')
    expect(rows).toHaveLength(2)
    expect(rows.filter((row) => row.querySelector('[aria-current="true"]') !== null).map((row) => row.textContent)).toEqual([expect.stringContaining(OTHER.name)])
    expect(screen.queryByTestId('projects-notice')).toBeNull()
  })

  it('a folder chosen in the picker of an "Add project" started anew is not looked at', async () => {
    const pick = hold('projects.pickFolder')
    await pressAddProject()
    answers['projects.pickFolder'] = { path: '/repos/new' }
    await openAddProject()
    answers['projects.connect.inspect'] = SLOW_FOLDER
    await pick({ path: '/repos/slow' })
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/new')
  })

  it('Connect that ends after "Add project" was asked for anew adds its Project and leaves the new window', async () => {
    const { requestAddProject } = await import('../../src/renderer/projects/add-project')
    const draft = { profile: { name: 'new', mode: 'silent', workflow: { finish: 'local-green' } }, rules: '', gate: [] }
    answers['projects.connect.draft'] = { status: 'draft', draft, issues: [] }
    answers['projects.connect.check'] = { issues: [] }
    answers['projects.connect.accounts'] = { status: 'no-origin', reason: 'no origin' }
    const written = hold('projects.connect.write')
    await openAddProject()
    await act(async () => void fireEvent.click(button('Write draft')))
    await waitFor(() => expect(button('Connect').hasAttribute('disabled')).toBe(false))
    fireEvent.click(button('Connect'))
    answers['projects.connect.inspect'] = SLOW_FOLDER
    await act(async () => void requestAddProject())
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/slow')
    await written(ADDED)
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/slow')
    expect(screen.getAllByTestId('project-row')).toHaveLength(2)
  })

  it('another folder starts the form from the beginning', async () => {
    await openAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    answers['projects.connect.inspect'] = SLOW_FOLDER
    fireEvent.click(button('Choose another folder…'))
    await act(async () => void fireEvent.click(button('Discard edits')))
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/slow')
    expect(isTicked(screen.getByRole('radio', { name: /Silent mode/ }))).toBe(true)
  })
})

describe('a folder that does not fit (worfy-polish 402)', () => {
  beforeEach(() => {
    answers['projects.connect.inspect'] = { status: 'rejected', reason: '/repos/new holds no repositories.' }
  })

  it('with the section on screen the reason stands above the list, and there is no toast', async () => {
    await pressAddProject()
    expect(screen.getByTestId('projects-error').textContent).toBe('/repos/new holds no repositories.')
    expect(await toastTexts()).toEqual([])
  })

  it('with the Sidebar collapsed a toast says it, once; the next "Add project" takes the toast away', async () => {
    const inspected = hold('projects.connect.inspect')
    await pressAddProject()
    await toggleSidebar()
    await inspected({ status: 'rejected', reason: '/repos/new holds no repositories.' })
    expect(await toastTexts()).toEqual(['error: /repos/new holds no repositories.'])
    await toggleSidebar()
    expect(screen.queryByTestId('projects-error')).toBeNull()
    answers['projects.connect.inspect'] = NEW_FOLDER
    await openAddProject()
    expect(await toastTexts()).toEqual([])
  })

  it('with another section in the panel a toast says it too', async () => {
    const inspected = hold('projects.connect.inspect')
    await pressAddProject()
    fireEvent.click(screen.getByRole('tab', { name: /Machines/ }))
    await inspected({ status: 'rejected', reason: 'no repositories there' })
    expect(await toastTexts()).toEqual(['error: no repositories there'])
  })
})

describe('"Connect…" of Getting started with the Sidebar collapsed (worfy-polish 406)', () => {
  const DONE = Object.fromEntries(['1', '2', '3', '4', '5', '6'].map((step) => [step, '2026-10-30T09:00:00.000Z']))
  const gettingStarted = (steps: Record<string, string>): Promise<void> =>
    act(async () => fire('gettingStarted.changed', { user: 'new', section: 'shown', steps, reworkSeen: false, noticeShown: true, demo: null }))
  /** Presses `name` in the panel as a person does: the press leaves the focus on the button. */
  async function press(name: string): Promise<HTMLElement> {
    const pressed = button(name)
    pressed.focus()
    await act(async () => void fireEvent.click(pressed))
    return pressed
  }

  /** Mini, a Linked machine, comes into the link state. */
  const linkMini = (): Promise<void> => {
    const linked = [{ id: 'mini', name: 'Mini', state: 'online', certificateChanged: false, access: 'all' }]
    const linking = { open: false, code: null, expiresAt: null, linked: null, failure: null }
    return act(async () => fire('link.changed', { revision: 2, machine: { id: 'this', name: 'Studio' }, problem: null, listening: true, addresses: [], bonjour: false, linking, linked, discovered: [], projectsAccess: false, keepAwake: true, tailscale: false }))
  }

  it.each([
    ['the steps', {}, 'Connect…'],
    ['the last screen', DONE, 'Connect your own project'],
  ])('%s: the button opens "Add project", the Sidebar stays hidden, and Esc goes back to the button', async (_where, steps, name) => {
    await toggleSidebar()
    await gettingStarted(steps)
    const pressed = await press(name)
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/new')
    expect(sidebar()).toBeNull()
    escape()
    await settle()
    expect(screen.queryByTestId('connect-project')).toBeNull()
    expect(document.activeElement).toBe(pressed)
  })

  it('with a Linked machine it asks for the Machine first, as "+" does', async () => {
    await toggleSidebar()
    await linkMini()
    await gettingStarted({})
    await press('Connect…')
    expect(within(screen.getByTestId('add-project-machine')).getAllByTestId('add-project-machine-option').map((option) => option.dataset.machineId)).toEqual([undefined, 'mini'])
    expect(screen.queryByTestId('connect-project')).toBeNull()
  })

  it('a folder that does not fit is said in a toast; the next "Connect…" takes it away at its first step', async () => {
    answers['projects.connect.inspect'] = { status: 'rejected', reason: '/repos/new holds no repositories.' }
    await toggleSidebar()
    await gettingStarted({})
    await press('Connect…')
    expect(await toastTexts()).toEqual(['error: /repos/new holds no repositories.'])
    await linkMini()
    await press('Connect…')
    expect(screen.getByTestId('add-project-machine')).toBeTruthy()
    expect(await toastTexts()).toEqual([])
  })

  it('with another section in the Sidebar it brings Projects in and asks for one folder only', async () => {
    const invoked = vi.spyOn((globalThis as unknown as { worfy: WorfyBridge }).worfy, 'invoke')
    await gettingStarted({})
    fireEvent.click(screen.getByRole('tab', { name: /Machines/ }))
    await press('Connect…')
    expect(screen.getByTestId('connect-project')).toBeTruthy()
    expect(invoked.mock.calls.filter(([channel]) => channel === 'projects.pickFolder')).toHaveLength(1)
    expect(document.querySelector('[data-section="ProjectsSection"]')!.hasAttribute('hidden')).toBe(false)
  })
})

describe('View ▸ Toggle Sidebar with "Link a machine…" open (worfy-polish 402)', () => {
  const address = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>('link-address-input')
  async function openLink(): Promise<void> {
    answers['link.state'] = { revision: 1, machine: { id: 'this', name: 'Studio' }, problem: null, listening: true, addresses: [], bonjour: false, linking: { open: true, code: '482913', expiresAt: null, linked: null, failure: null }, linked: [], discovered: [], projectsAccess: false, keepAwake: true, tailscale: false }
    answers['link.open'] = answers['link.state']
    fireEvent.click(screen.getByRole('tab', { name: /Machines/ }))
    const opener = screen.getByTestId('link-machine-button')
    opener.focus()
    await act(async () => void fireEvent.click(opener))
  }

  it('it stays with the address typed in it, and Esc then goes to "Expand sidebar"', async () => {
    await openLink()
    type(address(), '192.168.1.20:52000')
    const field = address()
    await toggleSidebar()
    expect(sidebar()).toBeNull()
    expect(address()).toBe(field)
    expect(field.value).toBe('192.168.1.20:52000')
    escape()
    await settle()
    expect(screen.queryByTestId('link-machine-dialog')).toBeNull()
    expect(document.activeElement).toBe(button('Expand sidebar'))
  })

  it('with the Sidebar on screen Esc goes back to "Link a machine…"', async () => {
    await openLink()
    escape()
    await settle()
    expect(screen.queryByTestId('link-machine-dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('link-machine-button'))
  })
})

describe('View ▸ Toggle Sidebar with a window of the Projects section open', () => {
  it('Project settings stay with the text typed in them, the question works as before, and Esc then goes to "Expand sidebar"', async () => {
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
    // The row is in the panel, which is off the screen: the focus is not left on it.
    expect(document.activeElement).toBe(button('Expand sidebar'))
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
    // The row was only off the screen meanwhile, and it is what opened the window.
    expect(document.activeElement).toBe(rowButton())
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

  it('Add project stays with its answers, and a Project added while the Sidebar is collapsed is said when it is back', async () => {
    await openAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    await toggleSidebar()
    expect(sidebar()).toBeNull()
    expect(isTicked(screen.getByRole('radio', { name: /Full mode/ }))).toBe(true)
    // Another folder, from the window itself: a folder the Harness knows joins the list at once.
    const added = { ...SHOP, id: 'new-00000002', name: 'new', path: '/repos/new' }
    answers['projects.connect.inspect'] = { status: 'added', project: added, notice: 'Added as it is known.', state: { projects: [SHOP, added], activeId: added.id, revision: 2 } }
    fireEvent.click(button('Choose another folder…'))
    await act(async () => void fireEvent.click(button('Discard edits')))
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
  // An "Add project" waits for its folder meanwhile: with the windows gone, its answer opens none.
  const inspected = hold('projects.connect.inspect')
  await pressAddProject()
  await fromMenu('Remove project…')
  expect(sidebar()).not.toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('Remove project broke')
  fireEvent.click(button('Reload'))
  await settle()
  expect(screen.queryByText(/Remove project broke/)).toBeNull()
  await inspected(NEW_FOLDER)
  expect(screen.queryByTestId('connect-project')).toBeNull()
  await fromMenu('Project settings…')
  expect(template()).toBeTruthy()
})

it('"Link a machine…" that fails to render leaves the rest of the shell; Reload starts with it closed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  broken.link = true
  fireEvent.click(screen.getByRole('tab', { name: /Machines/ }))
  fireEvent.click(screen.getByTestId('link-machine-button'))
  await settle()
  expect(sidebar()).not.toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('Link a machine broke')
  fireEvent.click(button('Reload'))
  await settle()
  expect(screen.queryByText(/Link a machine broke/)).toBeNull()
})

describe('"Add project" after a load of the window (worfy-polish 467)', () => {
  const ACCOUNTS = { vendors: [{ vendor: 'claude', accounts: [{ id: 'claude', label: 'Work' }, { id: 'claude-2', label: 'Home' }] }] }

  it('Reload on this Machine brings it back at its step with its answers, and the draft is asked for with them', async () => {
    await openAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    await settle()
    await load()
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/new')
    expect(isTicked(screen.getByRole('radio', { name: /Full mode/ }))).toBe(true)
    const invoke = vi.spyOn((globalThis as { worfy?: WorfyBridge }).worfy!, 'invoke')
    await act(async () => void fireEvent.click(button('Write draft')))
    expect(invoke.mock.calls.filter(([channel]) => channel === 'projects.connect.draft').map(([, input]) => input)).toEqual([expect.objectContaining({ root: '/repos/new', mode: 'full' })])
  })

  it('the Workflow folder chosen for Silent mode stays', async () => {
    await openAddProject()
    answers['projects.pickFolder'] = { path: '/work/notes' }
    await act(async () => void fireEvent.click(button('Choose…')))
    await load()
    expect(screen.getByTestId('connect-workflow-folder').textContent).toBe('/work/notes')
  })

  it('the accounts chosen for the Project go with the write after the load', async () => {
    const draft = { profile: { name: 'new', mode: 'silent' }, rules: '', gate: [] }
    answers['projects.accounts.choices'] = ACCOUNTS
    await pressAddProject()
    fireEvent.click(screen.getByRole('radio', { name: /Home/ }))
    await act(async () => void fireEvent.click(button('Continue')))
    await waitFor(() => expect(screen.getByTestId('connect-project')).toBeTruthy())
    answers['projects.connect.draft'] = { status: 'draft', draft, issues: [] }
    answers['projects.connect.accounts'] = { status: 'no-origin', reason: 'No repository has a GitHub origin.' }
    answers['projects.connect.check'] = { issues: [] }
    await act(async () => void fireEvent.click(button('Write draft')))
    await load()
    await waitFor(() => expect(button('Connect').hasAttribute('disabled')).toBe(false))
    const invoke = vi.spyOn((globalThis as { worfy?: WorfyBridge }).worfy!, 'invoke')
    await act(async () => void fireEvent.click(button('Connect')))
    expect(invoke.mock.calls.filter(([channel]) => channel === 'projects.connect.write').map(([, input]) => input)).toEqual([expect.objectContaining({ vendorAccounts: { claude: 'claude-2' } })])
  })

  it('a window that shows another Machine opens none; back on this Machine it is there', async () => {
    await openAddProject()
    window.history.replaceState(null, '', '/?machine=22222222-2222-4222-8222-222222222222')
    cleanup()
    vi.resetModules()
    const { ProjectWindows } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
    render(<ProjectWindows />)
    await settle()
    expect(screen.queryByTestId('connect-project')).toBeNull()
    window.history.replaceState(null, '', '/')
    await load()
    expect(screen.getByTestId('connect-project')).toBeTruthy()
  })

  it('closed with Cancel, or left for another folder, it does not come back', async () => {
    await openAddProject()
    await act(async () => void fireEvent.click(button('Cancel')))
    await load()
    expect(screen.queryByTestId('connect-project')).toBeNull()
    await openAddProject()
    answers['projects.pickFolder'] = { path: null }
    await act(async () => void fireEvent.click(button('Choose another folder…')))
    await load()
    expect(screen.queryByTestId('connect-project')).toBeNull()
  })

  it('what is not a dialog of this build is left out', async () => {
    window.sessionStorage.setItem('worfy.addProject', '{"window":null,"progress":{"step":{"kind":"gone"}}}')
    await load()
    expect(screen.queryByTestId('connect-project')).toBeNull()
  })

  it('one that fails to render does not come back with Reload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await openAddProject()
    broken.connect = true
    await load()
    expect(screen.getByRole('alert').textContent).toContain('Add project broke')
    fireEvent.click(button('Reload'))
    await settle()
    expect(screen.queryByText(/Add project broke/)).toBeNull()
    expect(screen.queryByTestId('connect-project')).toBeNull()
  })
})
