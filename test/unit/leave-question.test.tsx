// Before a change closes the pages of the Project's Browsers (worfy-polish ticket 536): another Project opened from any
// place, the window moved to another Machine, the Project removed. The window asks main which pages would lose something
// (`browser.leaving`; what main answers: test/unit/browser-sleep.test.ts), and the person: Stay or Leave. The shell is
// the real one over a fake preload; its Canvas is what follows the lives of the Browsers and opens the notifications.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserLife, LeavingBrowser } from '../../src/shared/ipc/browser'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

// Transformed once here, outside any test's time limit; resetModules still gives each test new stores.
await import('../../src/renderer/shell/AppShell')
await import('../../src/renderer/palette/commands')

const SHOP = { id: 'shop-00000001', name: 'shop', path: '/repos/shop', branch: 'main' }
const SITE = { id: 'site-00000002', name: 'site', path: '/repos/site', branch: 'main' }
const NEW = { id: 'new-00000003', name: 'new', path: '/repos/new', branch: 'main' }
const LINKED = 'mini-0001'
const FORM: LeavingBrowser = { nodeId: 'b1', profile: 'admin', address: 'https://shop.example/orders/new', unsaved: true }
const SILENT: LeavingBrowser = { nodeId: 'b2', profile: 'buyer', address: null, unsaved: false }
const READY = { status: 'ready', profile: 'shop', profileDir: '/h/projects/shop', folderMissing: false, paths: ['/repos/shop'], runs: '/h/runs/shop', qmd: [], mode: 'full', workflowFolder: null, alsoListed: [] }

const life = (over: Partial<BrowserLife> = {}): BrowserLife => ({ nodeId: 'b1', live: true, here: true, unsaved: false, sleeping: null, ...over }) as BrowserLife

let calls: { channel: string; input: unknown }[]
let answers: Record<string, (input: never) => unknown>
let leaving: LeavingBrowser[]

const asked = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)
const settle = (): Promise<void> => act(async () => {})

beforeEach(() => {
  vi.resetModules()
  window.sessionStorage.clear()
  calls = []
  leaving = [FORM]
  let state = { projects: [SHOP, SITE], activeId: SHOP.id, revision: 1 }
  const select = ({ id }: { id: string }) => (state = { ...state, activeId: id, revision: state.revision + 1 })
  answers = {
    'projects.list': () => state,
    'projects.select': select,
    'projects.remove': () => ({ ...state, projects: [SITE], activeId: SITE.id, revision: 9 }),
    'projects.removal.preview': () => READY,
    'projects.removeProject': () => ({ status: 'removed', notes: [], state: { ...state, projects: [SITE], activeId: SITE.id, revision: 9 } }),
    'gettingStarted.removeDemo': () => ({ removed: false, reason: null }),
    // Main asked the pages itself, and left the demo for the window to open.
    'gettingStarted.createDemo': () => ({ ok: true, projectId: NEW.id, path: NEW.path, waits: true }),
    'browser.lives.list': ({ projectId }: { projectId: string }) => ({ projectId, lives: projectId === SHOP.id ? [life()] : [] }),
    'browser.leaving': () => ({ browsers: leaving }),
    'terminal.shells': () => [],
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      const answer = answers[channel]
      if (answer === undefined) return Promise.resolve({ ok: false, error: `no answer for ${channel}` } as never)
      return Promise.resolve(answer(input as never)).then(
        (value) => ({ ok: true, value }) as never,
        (error: Error) => ({ ok: false, error: error.message }) as never,
      )
    },
    on: () => 1,
    off: () => undefined,
  }
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

/** The window on Project shop, one of whose Browsers is Live. */
async function open(): Promise<ReturnType<typeof render>> {
  const { AppShell } = await import('../../src/renderer/shell/AppShell')
  const { useFollowBrowserLives } = await import('../../src/renderer/browser/lives')
  const { default: NotificationTarget } = await import('../../src/renderer/canvas/overlays/NotificationTarget')
  const { useProjects } = await import('../../src/renderer/projects/useProjects')
  function Canvas() {
    useFollowBrowserLives(useProjects()?.activeId ?? undefined)
    return <NotificationTarget />
  }
  const view = render(<AppShell canvas={<Canvas />} />)
  await waitFor(() => expect(screen.getAllByTestId('project-row')).toHaveLength(2))
  await settle()
  return view
}

const row = (id: string): HTMLElement => screen.getAllByTestId('project-row').find((each) => each.getAttribute('data-project-id') === id)!
async function fromMenu(id: string, item: string): Promise<void> {
  fireEvent.contextMenu(row(id))
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: item, hidden: true }))
  await settle()
}
const question = (): HTMLElement | null => screen.queryByTestId('leave-question')
const press = (name: RegExp | string): Promise<void> => act(async () => void fireEvent.click(within(question()!).getByRole('button', { name })))

async function confirmRemoval(): Promise<void> {
  await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('remove-project-confirm').disabled).toBe(false))
  fireEvent.click(screen.getByTestId('remove-project-confirm'))
}

/** The demo is Project shop, and its six steps are done: the panel offers to remove it. */
async function demoDone(): Promise<void> {
  const { acceptGettingStarted } = await import('../../src/renderer/getting-started/store')
  const steps = Object.fromEntries(['1', '2', '3', '4', '5', '6'].map((step) => [step, '2026-10-30T09:00:00.000Z']))
  await act(async () => acceptGettingStarted({ user: 'new', section: 'shown', steps, reworkSeen: false, noticeShown: false, demo: { projectId: SHOP.id, path: SHOP.path, profile: 'shop', cost: 'cheaper' } }))
}

interface Way {
  name: string
  /** What the person does. */
  go: () => Promise<void>
  /** The channel main is asked on once nothing holds the change. */
  then: string
  input?: unknown
  remove?: true
}

const WAYS: Way[] = [
  { name: 'a click on the Project in the sidebar', go: async () => void fireEvent.click(within(row(SITE.id)).getByRole('button')), then: 'projects.select', input: { id: SITE.id } },
  {
    name: 'the Project switcher over the sidebar',
    go: async () => {
      fireEvent.click(screen.getByTestId('project-switcher'))
      await settle()
      fireEvent.click(screen.getByRole('menuitemradio', { name: /site/ }))
    },
    then: 'projects.select',
    input: { id: SITE.id },
  },
  {
    name: 'the Command palette',
    go: async () => {
      const { buildCommands } = await import('../../src/renderer/palette/commands')
      const commands = buildCommands({ project: SHOP, projects: [SHOP, SITE], view: 'canvas', model: undefined, layoutNodes: [], history: [], adrs: [], tagFilter: null, createItems: [] } as never)
      await act(async () => void commands.find((command) => command.id === `project:${SITE.id}`)!.run())
    },
    then: 'projects.select',
    input: { id: SITE.id },
  },
  {
    name: 'a notification of a Ticket of another Project',
    go: async () => {
      const { holdNote } = await import('../../src/renderer/session/notification-target')
      await act(async () => holdNote({ view: 'pull-requests', projectId: SITE.id, repo: 'example-org/app', number: 4 }))
    },
    then: 'projects.select',
    input: { id: SITE.id },
  },
  {
    name: 'a link to a Session of another Project',
    go: async () => {
      const { openSessionInProject } = await import('../../src/renderer/session/open-in-project')
      await act(async () => openSessionInProject({ projectId: SITE.id, nodeId: 'session-1' }))
    },
    then: 'projects.select',
    input: { id: SITE.id },
  },
  { name: '"Remove from list"', go: () => fromMenu(SHOP.id, 'Remove from list'), then: 'projects.remove', input: { id: SHOP.id }, remove: true },
  {
    name: '"Remove project…"',
    go: async () => {
      await fromMenu(SHOP.id, 'Remove project…')
      await confirmRemoval()
    },
    then: 'projects.removeProject',
    remove: true,
  },
  {
    name: '"Remove project…" of the demo',
    go: async () => {
      await demoDone()
      await fromMenu(SHOP.id, 'Remove project…')
    },
    then: 'gettingStarted.removeDemo',
    remove: true,
  },
  {
    name: '"Remove the demo project" of Getting started',
    go: async () => {
      await demoDone()
      fireEvent.click(await screen.findByRole('button', { name: 'Remove the demo project' }))
    },
    then: 'gettingStarted.removeDemo',
    remove: true,
  },
  {
    name: '"Create demo project" of Getting started',
    go: async () => {
      const { acceptGettingStarted } = await import('../../src/renderer/getting-started/store')
      await act(async () => acceptGettingStarted({ user: 'new', section: 'shown', steps: { '1': '2026-10-30T09:00:00.000Z' }, reworkSeen: false, noticeShown: false, demo: null }))
      fireEvent.click(await screen.findByRole('button', { name: 'Create demo project' }))
    },
    then: 'projects.select',
    input: { id: NEW.id },
  },
  {
    name: 'a Project just added, which main left for the window to open',
    go: async () => {
      answers['projects.pickFolder'] = () => ({ path: NEW.path })
      answers['projects.connect.inspect'] = () => ({ status: 'added', project: NEW, notice: null, state: { projects: [SHOP, SITE, NEW], activeId: SHOP.id, revision: 2 } })
      fireEvent.click(screen.getByRole('button', { name: 'Add project', hidden: true }))
    },
    then: 'projects.select',
    input: { id: NEW.id },
  },
]

describe.each(WAYS)('leaving by $name', ({ go, then, input, remove }) => {
  const went = (): void => {
    expect(asked(then)).toHaveLength(1)
    if (input !== undefined) expect(asked(then)).toEqual([input])
  }

  const leave = async (): Promise<void> => {
    await go()
    await settle()
  }

  it('with an unsaved form: Stay keeps the Project, and Leave goes on', async () => {
    await open()
    await leave()
    const dialog = await screen.findByTestId('leave-question')
    expect(dialog.textContent).toContain('admin, https://shop.example/orders/new')
    expect(asked(then)).toEqual([])
    expect(document.activeElement?.textContent).toBe('Stay')
    await press('Stay')
    expect(question()).toBeNull()
    expect(asked(then)).toEqual([])
    expect(document.querySelector('[aria-current="true"]')?.textContent).toContain('shop')

    if (remove && then === 'projects.removeProject') await confirmRemoval()
    else await leave()
    await screen.findByTestId('leave-question')
    await press(remove ? 'Remove and lose the changes' : 'Leave and lose the changes')
    await waitFor(went)
    expect(question()).toBeNull()
  })

  it('with nothing unsaved: nobody is asked', async () => {
    leaving = []
    await open()
    await leave()
    await waitFor(went)
    expect(question()).toBeNull()
  })

  it('with a page that gave no answer: the question says so', async () => {
    leaving = [SILENT]
    await open()
    await leave()
    const dialog = await screen.findByTestId('leave-question')
    expect(within(dialog).getByTestId('leave-browsers').textContent).toBe('buyer (the page did not answer, so worfy does not know)')
    await press(/and lose the changes$/)
    await waitFor(went)
  })
})

describe('the question before the pages of a Project close', () => {
  const pick = async (id: string): Promise<void> => void fireEvent.click(within(row(id)).getByRole('button'))

  it('a Project without a Live Browser changes in the task of the click, and main is asked nothing', async () => {
    answers['browser.lives.list'] = ({ projectId }: { projectId: string }) => ({ projectId, lives: [life({ live: false })] })
    await open()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    void openProject(null, SITE.id)
    expect(asked('projects.select')).toEqual([{ id: SITE.id }])
    await settle()
    expect(asked('browser.leaving')).toEqual([])
  })

  it('a demo main has opened itself is not opened again', async () => {
    answers['gettingStarted.createDemo'] = () => ({ ok: true, projectId: NEW.id, path: NEW.path })
    await open()
    await act(() => WAYS.find(({ name }) => name.startsWith('"Create demo project"'))!.go())
    await waitFor(() => expect(asked('gettingStarted.createDemo')).toHaveLength(1))
    await settle()
    expect(asked('projects.select')).toEqual([])
    expect(question()).toBeNull()
  })

  it('main is asked about the pages of every window, and of the Project on screen', async () => {
    await open()
    await act(() => pick(SITE.id))
    expect(asked('browser.leaving')).toEqual([{ projectId: SHOP.id, to: SITE.id, here: false }])
  })

  it('a Browser that another window draws counts too', async () => {
    answers['browser.lives.list'] = ({ projectId }: { projectId: string }) => ({ projectId, lives: [life({ here: false })] })
    await open()
    await act(() => pick(SITE.id))
    expect(await screen.findByTestId('leave-question')).toBeTruthy()
  })

  it('Esc stays, and nothing says that a Project could not be opened', async () => {
    await open()
    await act(() => pick(SITE.id))
    await screen.findByTestId('leave-question')
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }))
    expect(question()).toBeNull()
    expect(asked('projects.select')).toEqual([])
    expect(screen.queryByTestId('projects-error')).toBeNull()
  })

  it('the second click of a double click on a Project falls beside the question and leaves it there', async () => {
    await open()
    await act(() => pick(SITE.id))
    await screen.findByTestId('leave-question')
    const backdrop = document.querySelector('.w-kit-dialog__backdrop')!
    await act(async () => {
      fireEvent.mouseDown(backdrop, { detail: 2 })
      fireEvent.mouseUp(backdrop, { detail: 2 })
      fireEvent.click(backdrop, { detail: 2 })
    })
    expect(question()).not.toBeNull()
    await press('Leave and lose the changes')
    await waitFor(() => expect(asked('projects.select')).toEqual([{ id: SITE.id }]))
  })

  it('a pick while the Project is being left already does not ask its pages again', async () => {
    leaving = []
    let opened: () => void = () => undefined
    const select = answers['projects.select']!
    answers['projects.select'] = (input) => (asked('projects.select').length === 1 ? new Promise((resolve) => (opened = () => resolve(select(input)))) : select(input))
    await open()
    await act(() => pick(SITE.id))
    await waitFor(() => expect(asked('projects.select')).toHaveLength(1))
    leaving = [FORM]
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    await act(async () => void openProject(null, NEW.id))
    expect(asked('browser.leaving')).toHaveLength(1)
    expect(question()).toBeNull()
    await act(async () => opened())
  })

  it('main that cannot ask does not lock the person in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    answers['browser.leaving'] = () => Promise.reject(new Error('no pages'))
    await open()
    await act(() => pick(SITE.id))
    await waitFor(() => expect(asked('projects.select')).toEqual([{ id: SITE.id }]))
  })

  it('a newer pick takes the place of one that is still being asked about', async () => {
    let first: (value: unknown) => void = () => undefined
    let turn = 0
    answers['browser.leaving'] = () => (turn++ === 0 ? new Promise((resolve) => (first = resolve)) : { browsers: [] })
    await open()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    const old = openProject(null, NEW.id)
    await act(() => pick(SITE.id))
    await waitFor(() => expect(asked('projects.select')).toEqual([{ id: SITE.id }]))
    await act(async () => first({ browsers: [FORM] }))
    expect(await old).toBeNull()
    expect(question()).toBeNull()
    expect(asked('projects.select')).toEqual([{ id: SITE.id }])
  })

  it('a pick of the Project on screen takes the question away and stays', async () => {
    await open()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    let first: unknown = 'none yet'
    void openProject(null, SITE.id).then((answer) => (first = answer))
    await screen.findByTestId('leave-question')
    await act(async () => void openProject(null, SHOP.id))
    expect(question()).toBeNull()
    expect(first).toBeNull()
  })

  it('a window that goes away under the question stays', async () => {
    const view = await open()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    const answer = openProject(null, SITE.id)
    await screen.findByTestId('leave-question')
    view.unmount()
    expect(await answer).toBeNull()
    expect(asked('projects.select')).toEqual([])
  })

  it('a second try of "Remove from list" that loses the Canvas does not ask again', async () => {
    let tries = 0
    answers['projects.remove'] = () => (tries++ === 0 ? Promise.reject(new Error('CANVAS_UNSAVED: the disk is full')) : { projects: [SITE], activeId: SITE.id, revision: 9 })
    await open()
    await fromMenu(SHOP.id, 'Remove from list')
    await screen.findByTestId('leave-question')
    await press('Remove and lose the changes')
    expect(asked('browser.leaving')).toHaveLength(1)
  })
})

describe('the window moves to another Machine', () => {
  async function linkedWindow(): Promise<ReturnType<typeof vi.fn>> {
    await open()
    const { navigation } = await import('../../src/renderer/projects/useProjects')
    const load = vi.fn()
    vi.spyOn(navigation, 'load').mockImplementation(load)
    return load
  }

  it('only the pages this window draws are asked; Stay does not load, Leave does', async () => {
    const load = await linkedWindow()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    void openProject(LINKED, NEW.id)
    await screen.findByTestId('leave-question')
    expect(asked('browser.leaving')).toEqual([{ projectId: SHOP.id, to: null, here: true }])
    await press('Stay')
    expect(load).not.toHaveBeenCalled()
    void openProject(LINKED, NEW.id)
    await screen.findByTestId('leave-question')
    await press('Leave and lose the changes')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a window that draws none of the pages goes at once', async () => {
    answers['browser.lives.list'] = ({ projectId }: { projectId: string }) => ({ projectId, lives: [life({ here: false })] })
    const load = await linkedWindow()
    const { openProject } = await import('../../src/renderer/projects/useProjects')
    void openProject(LINKED, NEW.id)
    expect(load).toHaveBeenCalledTimes(1)
    expect(asked('browser.leaving')).toEqual([])
  })

  it('by a notification of a Ticket there: Stay does not load, Leave does', async () => {
    const load = await linkedWindow()
    const { holdNote } = await import('../../src/renderer/session/notification-target')
    const note = { view: 'pull-requests', projectId: NEW.id, repo: 'example-org/app', number: 4, machineId: LINKED } as never
    await act(async () => holdNote(note))
    await screen.findByTestId('leave-question')
    await press('Stay')
    expect(load).not.toHaveBeenCalled()
    await act(async () => holdNote(note))
    await screen.findByTestId('leave-question')
    await press('Leave and lose the changes')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('by a notification: the pages asked are those of the Project on screen when that Machine has answered', async () => {
    let found: () => void = () => undefined
    const load = await linkedWindow()
    leaving = []
    answers['linked.invoke'] = () => new Promise((_resolve, reject) => (found = () => reject(new Error('that Machine is offline'))))
    answers['browser.lives.list'] = ({ projectId }: { projectId: string }) => ({ projectId, lives: [life()] })
    const { holdNote } = await import('../../src/renderer/session/notification-target')
    await act(async () => holdNote({ nodeId: 'session-1', sessionId: 's1', machineId: LINKED } as never))
    await act(async () => void fireEvent.click(within(row(SITE.id)).getByRole('button')))
    await waitFor(() => expect(document.querySelector('[aria-current="true"]')?.textContent).toContain('site'))
    leaving = [FORM]
    await act(async () => found())
    await screen.findByTestId('leave-question')
    expect(asked('browser.leaving').at(-1)).toEqual({ projectId: SITE.id, to: null, here: true })
    expect(load).not.toHaveBeenCalled()
  })

  it('a window on a Linked machine that opens a Project of this Machine: main is asked about its active one', async () => {
    window.history.replaceState(null, '', `/?machine=${LINKED}&project=${SHOP.id}`)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { LeaveQuestion } = await import('../../src/renderer/projects/LeaveQuestion')
    const { navigation, openProject } = await import('../../src/renderer/projects/useProjects')
    const load = vi.spyOn(navigation, 'load').mockImplementation(() => undefined)
    render(<LeaveQuestion />)
    const stayed = openProject(null, SITE.id)
    await screen.findByTestId('leave-question')
    expect(asked('browser.leaving')).toEqual([{ projectId: null, to: SITE.id, here: false }])
    await press('Stay')
    expect(await stayed).toBeNull()
    expect(load).not.toHaveBeenCalled()
    expect(asked('projects.select')).toEqual([])
  })
})
