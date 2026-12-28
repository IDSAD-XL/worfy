// The frame of the Project panel (worfy-project-panel ticket 03, ADR-0119 point 2): in the Session view of
// the Orchestrator, and only there, the panel stands in place of the rail with the tabs Work and Session;
// any other Session keeps its rail and gets «← Orchestrator» in its header. The panel is 320 px wide, its
// left edge drags it from 320 to 640 px and the app settings of the Machine keep the width; the
// conversation keeps at least 360 px — short of room the panel narrows to 320 px, then folds into a strip
// of 40 px that a click opens over the conversation until Esc. Toasts and Getting started stand at the right
// edge of the conversation, not over the panel.
//
// The width the Session's body has comes from a ResizeObserver on it: the stub below reports the width a
// test names. The body is the window less the sidebar (264 px by default): a window of 1280 px gives a
// body of 1016 px, one of 800 px a body of 536 px.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import type { LayoutNode } from '../../src/shared/layout/types'
import { defaultAppSettings, PROJECT_PANEL_WIDTH_DEFAULT, type AppSettings, type AppSettingsPatch } from '../../src/shared/settings/app-settings'
import type { WorkSection } from '../../src/renderer/project-panel/work-sections'
import { panelPlace } from '../../src/renderer/project-panel/place'

const SIDEBAR = 264
/** The width of the Session's body in a window `width` px wide with the sidebar at its default width. */
const bodyIn = (width: number): number => width - SIDEBAR

describe('panelPlace: the panel against the room of the Session body', () => {
  it.each([
    // The window the app opens in is 1280 px outside: as wide inside on macOS, 1264 px on Windows (its frame).
    ['macOS', 1280, 696],
    ['Windows', 1264, 680],
  ])('the default, 320 px (ADR-0119, Amendment 2026-12-04), on %s: the window the app opens in shows it whole and leaves the conversation room for its input bar on one line', (_platform, inside, conversation) => {
    expect(PROJECT_PANEL_WIDTH_DEFAULT).toBe(320)
    expect(panelPlace(bodyIn(inside), PROJECT_PANEL_WIDTH_DEFAULT, false)).toEqual({ kind: 'panel', width: 320 })
    expect(bodyIn(inside) - PROJECT_PANEL_WIDTH_DEFAULT).toBe(conversation)
    // Send on the pickers' line: 672 px on macOS, and on Windows it held at 676 px (test/e2e/session-controls.spec.ts).
    expect(conversation).toBeGreaterThanOrEqual(676)
  })

  it('a window of 1280 px: the panel whole, at the width it keeps', () => {
    expect(panelPlace(bodyIn(1280), 400, false)).toEqual({ kind: 'panel', width: 400 })
    expect(panelPlace(bodyIn(1280), 640, false)).toEqual({ kind: 'panel', width: 640 })
    // 640 px in a window of 1200 px: the conversation keeps its 360 px, the panel gives way.
    expect(panelPlace(bodyIn(1200), 640, false)).toEqual({ kind: 'panel', width: bodyIn(1200) - 360 })
  })

  it('short of room the panel narrows so the conversation keeps 360 px, down to 320 px', () => {
    expect(panelPlace(700, 400, false)).toEqual({ kind: 'panel', width: 340 })
    expect(panelPlace(680, 400, false)).toEqual({ kind: 'panel', width: 320 })
  })

  it('below that, and in a window of 800 px, a strip', () => {
    expect(panelPlace(679, 400, false)).toEqual({ kind: 'strip' })
    expect(panelPlace(bodyIn(800), 400, false)).toEqual({ kind: 'strip' })
  })

  it('a panel folded by the person is a strip at any width', () => {
    expect(panelPlace(bodyIn(1920), 400, true)).toEqual({ kind: 'strip' })
  })
})

// ---------------------------------------------------------------------------------------------
// The panel in the Session view, against a fake bridge.

const node = (id: string, kind: string): LayoutNode => ({ id, kind, x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: {} }) as LayoutNode

const view = (overrides: Partial<OrchestratorView> = {}): OrchestratorView => ({
  projectId: 'alpha',
  nodeId: 'orch',
  sessionId: 'pending-1',
  state: 'idle',
  error: null,
  model: 'claude-opus-5-5',
  costUsd: 0.0125,
  statusBlock: null,
  version: 1,
  ...overrides,
})

const asked: { channel: string; input: unknown }[] = []
let answers: Record<string, (input: unknown) => unknown>
let settings: AppSettings
let room: number | null
const observers = new Set<{ callback: ResizeObserverCallback; target: Element | null }>()

/** Tells every observer of the body that it is now `width` px wide. */
function setRoom(width: number): void {
  room = width
  act(() => {
    for (const each of observers) {
      if (each.target === null) continue
      each.callback([{ target: each.target, borderBoxSize: [{ inlineSize: width, blockSize: 600 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    }
  })
}

const hadObserver = 'ResizeObserver' in globalThis

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  observers.clear()
  room = null
  settings = defaultAppSettings()
  answers = {
    'orchestrator.view': () => ({ view: view() }),
    'orchestrator.open': () => view(),
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'default' }, queue: { items: [], paused: false } }),
    'agent.models': () => ({ models: [] }),
    'layout.get': () => ({ projectId: 'alpha', layout: { nodes: [node('orch', 'orchestrator'), node('node-1', 'session')], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'appSettings.get': () => settings,
    'gettingStarted.state': () => ({ user: 'new', section: 'shown', steps: {}, reworkSeen: false, noticeShown: false, demo: null }),
    'appSettings.set': (input) => {
      const patch = input as AppSettingsPatch
      const width = patch.projectPanel?.width
      const before = settings.projectPanel ?? {}
      const next = { ...before, ...(width === undefined ? {} : width === null ? { width: undefined } : { width }), ...(patch.projectPanel?.collapsed === undefined ? {} : { collapsed: patch.projectPanel.collapsed }) }
      settings = { ...settings, projectPanel: next, revision: settings.revision + 1 }
      return settings
    },
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    private readonly entry: { callback: ResizeObserverCallback; target: Element | null }
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, target: null }
      observers.add(this.entry)
    }
    observe(target: Element): void {
      this.entry.target = target
      // An observer reports the size it finds when it starts, as the browser's does.
      if (room !== null) this.entry.callback([{ target, borderBoxSize: [{ inlineSize: room, blockSize: 600 }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve(): void {}
    disconnect(): void {
      observers.delete(this.entry)
    }
  }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

/** The window's width, as the panel reads it for the toasts (jsdom's own is 1024 px). */
function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

afterEach(() => {
  setWindowWidth(1024)
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
})

const RAIL = {
  './BindingRail.tsx': { default: () => <p>binding block</p>, order: 10 },
  './SubagentsRail.tsx': { default: () => <p>subagents block</p>, order: 20 },
}

async function mount(nodeId = 'orch', { workSections, gettingStarted = false }: { workSections?: readonly WorkSection[]; gettingStarted?: boolean } = {}) {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  const { collectRailBlocks } = await import('../../src/renderer/session/rail/index')
  const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
  const toasts = await import('../../src/renderer/toast/toasts')
  const navigation = await import('../../src/renderer/session/navigation')
  const nodeSessions = await import('../../src/renderer/session/node-sessions')
  const { GettingStartedPanel } = await import('../../src/renderer/getting-started/GettingStartedPanel')
  // The window shows the Session view: the shell hides it on any other (shell/AppShell.tsx).
  act(() => navigation.setView('session'))
  if (nodeId !== 'orch') {
    answers['orchestrator.view'] = () => ({ view: null })
    nodeSessions.acceptSessionNodeView({ projectId: 'alpha', nodeId, vendor: 'claude', sessionId: 'sess-1', sdkSessionId: null, state: 'idle', error: null, cwd: '/p', model: 'claude-opus-5-5', version: 1 })
  }
  const { unmount } = render(
    <>
      <SessionPanel projectId="alpha" projectName="alpha" nodeId={nodeId} blocks={collectRailBlocks(RAIL)} {...(workSections === undefined ? {} : { workSections })} />
      <ToastRegion projectId="alpha" />
      {gettingStarted ? <GettingStartedPanel sessionView /> : null}
    </>,
  )
  await waitFor(() => expect(screen.getByTestId('picker-model').title).toContain('claude-opus-5-5'))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return { toasts, navigation, unmount }
}

const panel = () => screen.queryByRole('complementary', { name: 'Project panel' })
const tab = (name: string) => screen.getByRole('tab', { name })
const strip = () => screen.queryByRole('button', { name: 'Show the Project panel' })

describe('the Project panel in the Session view', () => {
  it('the Orchestrator: the panel with the tabs Work, Context (ticket 06) and Session in place of the rail, Work open', async () => {
    await mount()
    expect(panel()).not.toBeNull()
    const tabs = within(panel()!).getAllByRole('tab')
    expect(tabs.map((each) => each.textContent)).toEqual(['Work', 'Context', 'Session'])
    expect(tab('Work').getAttribute('aria-selected')).toBe('true')
    // The rail stands nowhere but in the tab Session.
    expect(screen.queryByTestId('session-rail')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Go to Orchestrator' })).toBeNull()
  })

  it('the tab Session shows the blocks of the rail, Binding then Subagents, as the rail did', async () => {
    await mount()
    fireEvent.click(tab('Session'))
    const rail = within(panel()!).getByTestId('session-rail')
    expect([...rail.querySelectorAll('[data-block]')].map((block) => block.getAttribute('data-block'))).toEqual(['BindingRail', 'SubagentsRail'])
    expect(within(rail).getByText('binding block')).toBeTruthy()
    expect(within(rail).getByText('subagents block')).toBeTruthy()
    const tabpanel = screen.getByRole('tabpanel', { name: 'Session' })
    expect(tabpanel.contains(rail)).toBe(true)
  })

  it('the Work sections get both ids of the Orchestrator: its live one, and the one Claude Code gave its files (worfy-project-panel ticket 05)', async () => {
    // A resumed Orchestrator: the live id is `pending-…` until system/init; its files are named by the id its Node saved.
    answers['layout.get'] = () => ({
      projectId: 'alpha',
      layout: { nodes: [{ ...node('orch', 'orchestrator'), data: { sessionId: 'claude-orch' } }, node('node-1', 'session')], viewport: { x: 0, y: 0, zoom: 1 } },
      revision: 1,
    })
    const Section: WorkSection['Component'] = ({ sessionId, claudeSessionId }) => <p>{`ids ${sessionId} ${claudeSessionId}`}</p>
    await mount('orch', { workSections: [{ id: 'ids', Component: Section }] })
    expect(screen.getByText('ids pending-1 claude-orch')).toBeTruthy()
  })

  it('a hidden tab is not drawn: the blocks of the rail only while Session is open, the Work sections only while Work is', async () => {
    const drawn = vi.fn()
    const Section: WorkSection['Component'] = () => {
      drawn()
      return <p>needs you section</p>
    }
    await mount('orch', { workSections: [{ id: 'needs-you', Component: Section }] })
    expect(screen.getByText('needs you section')).toBeTruthy()
    expect(screen.queryByText('binding block')).toBeNull()
    fireEvent.click(tab('Session'))
    expect(screen.queryByText('needs you section')).toBeNull()
    const times = drawn.mock.calls.length
    expect(screen.getByText('binding block')).toBeTruthy()
    // A change of the Session's events redraws the view; the hidden Work section is not drawn again.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(drawn.mock.calls.length).toBe(times)
  })

  it('tabs are walked with the arrow keys and read as a tab list; each tab names its panel', async () => {
    await mount()
    expect(screen.getByRole('tablist', { name: 'Project panel' })).toBeTruthy()
    tab('Work').focus()
    fireEvent.keyDown(tab('Work'), { key: 'ArrowRight' })
    expect(tab('Context').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab('Context'))
    fireEvent.keyDown(tab('Context'), { key: 'ArrowRight' })
    expect(tab('Session').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab('Session'))
    expect(tab('Session').getAttribute('tabindex')).toBe('0')
    expect(tab('Work').getAttribute('tabindex')).toBe('-1')
    fireEvent.keyDown(tab('Session'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tab('Work'))
    expect(screen.getByRole('tabpanel', { name: 'Work' }).getAttribute('aria-labelledby')).toBe(tab('Work').id)
  })

  it('a Work section opens its details in place of the sections; «← Work» goes back', async () => {
    const Section: WorkSection['Component'] = ({ openDetail }) => (
      <button type="button" onClick={() => openDetail({ title: 'Ticket 07', body: <p>the details of 07</p> })}>
        open 07
      </button>
    )
    await mount('orch', { workSections: [{ id: 'in-work', Component: Section }] })
    fireEvent.click(screen.getByRole('button', { name: 'open 07' }))
    expect(screen.getByText('the details of 07')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'open 07' })).toBeNull()
    const back = screen.getByRole('button', { name: 'Back to Work' })
    expect(back.textContent).toBe('← Work')
    expect(document.activeElement).toBe(back)
    fireEvent.click(back)
    expect(screen.queryByText('the details of 07')).toBeNull()
    expect(screen.getByRole('button', { name: 'open 07' })).toBeTruthy()
  })

  it('the tab left last comes back with the panel: a Subagent window and back shows Session again, kept for that Project', async () => {
    const { unmount } = await mount()
    fireEvent.click(tab('Session'))
    expect(screen.getByText('binding block')).toBeTruthy()
    // A Subagent's window takes the Session view, the panel goes; back on the Orchestrator it is mounted anew.
    unmount()
    await mount()
    expect(tab('Session').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('binding block')).toBeTruthy()
    const { shownTabs } = await import('../../src/renderer/project-panel/tab')
    expect(shownTabs.getState().byProject).toEqual({ alpha: 'session' })
  })

  it('another Session: no panel, its rail as before, and «← Orchestrator» in the header opens the Orchestrator', async () => {
    const { navigation } = await mount('node-1')
    expect(panel()).toBeNull()
    expect(screen.getByTestId('session-rail')).toBeTruthy()
    const back = screen.getByRole('button', { name: 'Go to Orchestrator' })
    expect(back.textContent).toBe('← Orchestrator')
    // It stands first in the header, in place of the Session's icon, which a header short of room cannot spare
    // beside it (session.css shows the arrow alone there, the word only in a wide header).
    const header = back.closest('header')
    expect(header).not.toBeNull()
    expect(header!.firstElementChild).toBe(back)
    expect(header!.querySelector('.w-session__icon')).toBeNull()
    expect(back.querySelector('.w-session__to-orchestrator-word')?.textContent).toBe(' Orchestrator')
    await act(async () => {
      fireEvent.click(back)
    })
    expect(navigation.useNavigation.getState().view).toBe('session')
    expect(navigation.useNavigation.getState().opened['alpha']).toBeUndefined()
    expect(asked).toContainEqual({ channel: 'orchestrator.open', input: { projectId: 'alpha' } })
  })

  it('no panel stands at a Session until the Layout names its Node the Orchestrator', async () => {
    answers['layout.get'] = () => ({ projectId: 'alpha', layout: { nodes: [node('orch', 'session')], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    await mount()
    expect(panel()).toBeNull()
  })

  it('while the Layout is not read: the Orchestrator keeps its rail and no «← Orchestrator»; another Session gets it by its view', async () => {
    // main does not answer layout.get: the Layout stays unread.
    delete answers['layout.get']
    await mount()
    expect(panel()).toBeNull()
    expect(screen.getByTestId('session-rail')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Go to Orchestrator' })).toBeNull()
    cleanup()
    await mount('node-1')
    expect(panel()).toBeNull()
    expect(screen.getByRole('button', { name: 'Go to Orchestrator' })).toBeTruthy()
  })
})

describe('the width of the Project panel', () => {
  const edge = () => screen.getByRole('separator', { name: 'Resize the Project panel' })
  const pointer = (type: string, x: number, pressed = type !== 'pointerup'): Event => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: pressed ? 1 : 0, clientX: x, clientY: 300 })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    return event
  }
  const drag = (from: number, to: number) => {
    act(() => {
      edge().dispatchEvent(pointer('pointerdown', from))
      window.dispatchEvent(pointer('pointermove', to))
      window.dispatchEvent(pointer('pointerup', to))
    })
  }
  const shownWidth = () => panel()!.style.width

  it('starts at 320 px; dragging the left edge to the left widens it, and the width is written once', async () => {
    await mount()
    setRoom(bodyIn(1600))
    expect(shownWidth()).toBe('320px')
    expect(edge().getAttribute('aria-valuenow')).toBe('320')
    drag(1000, 900)
    expect(shownWidth()).toBe('420px')
    expect(asked.filter((call) => call.channel === 'appSettings.set').map((call) => call.input)).toEqual([{ projectPanel: { width: 420 } }])
  })

  it.each([
    ['a width saved before the default changed stays as saved', { width: 400 }, '400px'],
    ['a choice with no width takes the default', { collapsed: false }, '320px'],
  ])('%s (ADR-0119, Amendment 2026-12-04)', async (_name, projectPanel, shown) => {
    settings = { ...defaultAppSettings(), projectPanel, revision: 3 }
    await mount()
    setRoom(bodyIn(1600))
    expect(shownWidth()).toBe(shown)
    // Read, not rewritten.
    expect(asked.some((call) => call.channel === 'appSettings.set')).toBe(false)
  })

  it('keeps 320 to 640 px however far the pointer goes', async () => {
    await mount()
    setRoom(bodyIn(1920))
    drag(1000, 0)
    expect(shownWidth()).toBe('640px')
    drag(1000, 1900)
    expect(shownWidth()).toBe('320px')
    expect(edge().getAttribute('aria-valuemin')).toBe('320')
    expect(edge().getAttribute('aria-valuemax')).toBe('640')
  })

  it('←/→ on the edge: ← widens, → narrows', async () => {
    await mount()
    setRoom(bodyIn(1600))
    fireEvent.keyDown(edge(), { key: 'ArrowLeft' })
    fireEvent.keyDown(edge(), { key: 'ArrowLeft' })
    expect(shownWidth()).toBe('352px')
    fireEvent.keyDown(edge(), { key: 'ArrowRight' })
    expect(shownWidth()).toBe('336px')
    // The default is the narrowest: → goes no further.
    fireEvent.keyDown(edge(), { key: 'ArrowRight' })
    fireEvent.keyDown(edge(), { key: 'ArrowRight' })
    expect(shownWidth()).toBe('320px')
  })

  it('after a restart the panel has the width it was left at', async () => {
    settings = { ...defaultAppSettings(), projectPanel: { width: 520 }, revision: 3 }
    await mount()
    setRoom(bodyIn(1600))
    expect(shownWidth()).toBe('520px')
  })

  it('the conversation keeps at least 360 px: in a narrower window the panel narrows, then folds into a strip of 40 px', async () => {
    // A panel the person widened to 400 px: the default is already the narrowest.
    settings = { ...defaultAppSettings(), projectPanel: { width: 400 }, revision: 3 }
    await mount()
    setRoom(bodyIn(1280))
    expect(shownWidth()).toBe('400px')
    setRoom(700)
    expect(shownWidth()).toBe('340px')
    setRoom(680)
    expect(shownWidth()).toBe('320px')
    setRoom(bodyIn(800))
    expect(panel()).toBeNull()
    expect(strip()).not.toBeNull()
    expect(strip()!.closest('[data-testid="project-panel-strip"]')).not.toBeNull()
    // The saved width did not change: the window only shows the panel narrower.
    expect(asked.some((call) => call.channel === 'appSettings.set')).toBe(false)
  })

  // worfy-polish ticket 211: the panel takes its place a render after the body's new width is laid out, so a bar
  // measured in between had the panel of the window before beside it (the 320 px panel of 1000×700 in the 800×520
  // window, Windows, CI run 47444780666). The panel and the strip name the body width they stand for, which an e2e
  // compares with the body's width to know the panel stands where that width puts it (session-controls.spec.ts).
  it('the panel and the strip name the width of the body they were placed for, once it is measured', async () => {
    await mount()
    expect(panel()!.hasAttribute('data-room')).toBe(false)
    setRoom(bodyIn(1280))
    expect(panel()!.getAttribute('data-room')).toBe(String(bodyIn(1280)))
    setRoom(bodyIn(1200))
    expect(panel()!.getAttribute('data-room')).toBe(String(bodyIn(1200)))
    setRoom(bodyIn(800))
    expect(panel()).toBeNull()
    expect(screen.getByTestId('project-panel-strip').getAttribute('data-room')).toBe(String(bodyIn(800)))
  })

  it('a click on the strip opens the panel over the conversation; Esc closes it and the focus goes back to the strip', async () => {
    await mount()
    setRoom(bodyIn(800))
    expect(strip()!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(strip()!)
    expect(panel()).not.toBeNull()
    expect(panel()!.dataset.over).toBe('true')
    expect(strip()!.getAttribute('aria-expanded')).toBe('true')
    expect(panel()!.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(strip())
    // Esc closed the panel and did not reach the Session: no Interrupt.
    expect(asked.some((call) => call.channel === 'agent.interrupt')).toBe(false)
  })

  it('Esc that closes the panel goes no further; Esc a control inside used itself leaves the panel open', async () => {
    // A control of a section that closes something of its own on Esc, as a menu does.
    const Section: WorkSection['Component'] = () => (
      <button type="button" onKeyDown={(event) => event.key === 'Escape' && event.preventDefault()}>
        own menu
      </button>
    )
    await mount('orch', { workSections: [{ id: 'menu', Component: Section }] })
    setRoom(bodyIn(800))
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    try {
      fireEvent.click(strip()!)
      fireEvent.keyDown(screen.getByRole('button', { name: 'own menu' }), { key: 'Escape' })
      expect(panel()).not.toBeNull()
      heard.mockClear()
      fireEvent.keyDown(tab('Work'), { key: 'Escape' })
      expect(panel()).toBeNull()
      // Nothing behind the panel — focus mode, the Canvas — hears the Esc that closed it.
      expect(heard).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', heard)
    }
  })

  it('opened over the conversation, then a wider window: beside it; narrow again, the strip is closed', async () => {
    await mount()
    setRoom(bodyIn(800))
    fireEvent.click(strip()!)
    expect(panel()!.dataset.over).toBe('true')
    setRoom(bodyIn(1600))
    expect(panel()!.dataset.over).toBeUndefined()
    setRoom(bodyIn(800))
    expect(panel()).toBeNull()
    expect(strip()!.getAttribute('aria-expanded')).toBe('false')
  })

  it('Collapse folds the panel into the strip and keeps that on the Machine; a click on the strip in a wide window unfolds it', async () => {
    await mount()
    setRoom(bodyIn(1600))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Collapse the Project panel' }))
    })
    expect(panel()).toBeNull()
    expect(strip()).not.toBeNull()
    await act(async () => {
      fireEvent.click(strip()!)
    })
    expect(panel()).not.toBeNull()
    expect(panel()!.dataset.over).toBeUndefined()
    expect(asked.filter((call) => call.channel === 'appSettings.set').map((call) => call.input)).toEqual([{ projectPanel: { collapsed: true } }, { projectPanel: { collapsed: false } }])
  })
})

describe('toasts and Getting started keep clear of the panel', () => {
  const region = () => screen.getByTestId('toasts')

  it('a toast stands at the right edge of the conversation: left of the panel, left of the strip', async () => {
    const { toasts } = await mount()
    setRoom(bodyIn(1600))
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    expect(within(region()).getByText('Saved')).toBeTruthy()
    expect(region().style.right).toBe('calc(var(--space-4) + 320px)')
    setRoom(bodyIn(800))
    expect(region().style.right).toBe('calc(var(--space-4) + 40px)')
  })

  /** The left edge of the stack in a window `windowWidth` px wide: toast.css puts it 16 px plus the inset from the right, 360 px wide. */
  const toastLeft = (windowWidth: number): number => {
    const inset = Number(/\+ (\d+)px\)$/.exec(region().style.right)?.[1] ?? 0)
    return windowWidth - 16 - inset - 360
  }

  it('the panel opened over the conversation: toasts stand left of it, not over it, where the window has room; closed, left of the strip again', async () => {
    // 940 px: a body of 676 px folds the panel into the strip, and the window still holds a toast left of the open panel.
    setWindowWidth(940)
    const { toasts } = await mount()
    setRoom(bodyIn(940))
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    fireEvent.click(strip()!)
    // The panel over the conversation is as wide as kept (320 px, the default), right of it the strip (40 px).
    expect(panel()!.style.width).toBe('320px')
    expect(region().style.right).toBe('calc(var(--space-4) + 360px)')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(region().style.right).toBe('calc(var(--space-4) + 40px)')
  })

  it.each([
    // The default panel and its strip, 360 px, leave room for the stack: 800 − 16 − 360 − 360 = 64.
    ['the default panel of 320 px', undefined, 360, 64],
    // 800 − 16 − 360 − 16: the stack overlaps the open panel rather than leave the window.
    ['a saved panel of 400 px', 400, 408, 16],
    ['a saved panel of 640 px', 640, 408, 16],
  ])('a window of 800 px, %s opened over the conversation: the toast stays whole inside the window', async (_name, width, inset, left) => {
    if (width !== undefined) settings = { ...defaultAppSettings(), projectPanel: { width }, revision: 3 }
    setWindowWidth(800)
    const { toasts } = await mount()
    setRoom(bodyIn(800))
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    fireEvent.click(strip()!)
    expect(panel()!.dataset.over).toBe('true')
    expect(region().style.right).toBe(`calc(var(--space-4) + ${inset}px)`)
    expect(toastLeft(800)).toBe(left)
  })

  it('focus mode covers the views: the toasts go back to the window edge, and left of the panel once it ends', async () => {
    const { toasts } = await mount()
    const focus = await import('../../src/renderer/focus/focus-state')
    setRoom(bodyIn(1600))
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    expect(region().style.right).toBe('calc(var(--space-4) + 320px)')
    act(() => focus.setFocusActive(true))
    expect(region().style.right).toBe('')
    act(() => focus.setFocusActive(false))
    expect(region().style.right).toBe('calc(var(--space-4) + 320px)')
  })

  it('another view shown — the Session view only hidden — puts the toasts back at the window edge; the Session view again, left of the panel', async () => {
    const { toasts, navigation } = await mount()
    setRoom(bodyIn(1600))
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    expect(region().style.right).toBe('calc(var(--space-4) + 320px)')
    act(() => navigation.setView('canvas'))
    expect(region().style.right).toBe('')
    act(() => navigation.setView('pipeline'))
    expect(region().style.right).toBe('')
    act(() => navigation.setView('session'))
    expect(region().style.right).toBe('calc(var(--space-4) + 320px)')
  })

  it('Getting started in the Session view stands left of the panel, of the strip, and at the window edge on another view', async () => {
    const { navigation } = await mount('orch', { gettingStarted: true })
    setRoom(bodyIn(1600))
    const guide = await screen.findByTestId('getting-started')
    expect(guide.style.right).toBe('calc(var(--space-4) + 320px)')
    setRoom(bodyIn(800))
    expect(screen.getByTestId('getting-started').style.right).toBe('calc(var(--space-4) + 40px)')
    act(() => navigation.setView('canvas'))
    // The style sheet's corner: the window's right edge.
    expect(screen.getByTestId('getting-started').style.right).toBe('var(--space-4)')
  })

  it('at another Session, with no panel, a toast stands at the edge of the window', async () => {
    const { toasts } = await mount('node-1')
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    expect(region().style.right).toBe('')
  })

  it('the panel gone, the toasts and Getting started go back to the edge of the window', async () => {
    const { toasts, unmount } = await mount()
    const { rightInset, insetRight } = await import('../../src/renderer/toast/placement')
    setRoom(bodyIn(1600))
    expect(rightInset.getState().inset).toBe(320)
    // Getting started takes the same edge (GettingStartedPanel.tsx).
    expect(insetRight(320)).toBe('calc(var(--space-4) + 320px)')
    expect(insetRight(0)).toBeUndefined()
    unmount()
    expect(rightInset.getState().inset).toBe(0)
    const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
    render(<ToastRegion projectId="alpha" />)
    act(() => {
      toasts.showToast({ kind: 'info', text: 'Saved' })
    })
    expect(region().style.right).toBe('')
  })
})
