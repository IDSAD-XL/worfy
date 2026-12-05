// The start of the window on the Orchestrator's conversation (worfy-project-panel ticket 11): Settings → General «Open
// worfy on» — the Orchestrator by default, or the Canvas — the view the window starts on, a change of Project that
// keeps the view, the Canvas laid out once unseen before its first show (the risks of the spec), the reason the
// Orchestrator did not start with Retry, and the reason a Linked machine cannot be reached in the Session view. Over
// the real renderer IPC client and a fake preload of this Machine; how main keeps the choice is checked in
// test/contract/app-settings.test.ts, the first show in the built app in test/e2e/orchestrator-start.spec.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { LinkState } from '../../src/shared/ipc/link'
import type { LinkedState } from '../../src/shared/ipc/linked'
import type { AppSettings, OpenOn } from '../../src/shared/settings/app-settings'

const ALPHA = 'alpha-0000000a'
const BETA = 'beta-0000000b'
const THIS = '11111111-1111-4111-8111-111111111111'
const M = '22222222-2222-4222-8222-222222222222'

const settings = (revision: number, openOn?: OpenOn): AppSettings => ({
  interfaceScale: 1,
  sidebar: { collapsed: {}, visible: { normal: true, focus: true } },
  autoCompactWindow: { orchestrator: 400_000, other: 500_000 },
  memoryIndicator: true,
  ...(openOn === undefined ? {} : { openOn }),
  revision,
})

const projectsState = (activeId: string, revision: number) => ({
  projects: [
    { id: ALPHA, name: 'alpha', path: '/repos/alpha', branch: 'main' },
    { id: BETA, name: 'beta', path: '/repos/beta', branch: 'main' },
  ],
  activeId,
  revision,
})

interface FakeMain {
  /** Every channel the renderer called, in order, with its input. */
  calls: { channel: string; input: unknown }[]
  /** Every `appSettings.set`, oldest first, with the way to answer it. */
  sets: { input: unknown; answer: (result: IpcResult<unknown>) => void }[]
  /** Answers by channel; a channel without one is refused. Tests replace them. */
  answers: Record<string, (input: unknown) => IpcResult<unknown> | Promise<IpcResult<unknown>>>
  fire: (channel: string, payload: unknown) => void
}

function preload(answers: FakeMain['answers'] = {}): FakeMain {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 1
  const main: FakeMain = {
    calls: [],
    sets: [],
    answers,
    fire: (channel, payload) => {
      for (const { channel: name, handler } of [...handlers.values()]) if (name === channel) handler(payload)
    },
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      if (channel === 'appSettings.set') return new Promise((resolve) => main.sets.push({ input, answer: resolve as (result: IpcResult<unknown>) => void }))
      const answer = main.answers[channel]
      return Promise.resolve(answer === undefined ? { ok: false, error: `${channel}: not in this test` } : answer(input)) as never
    },
    on: (channel, handler) => {
      handlers.set(next, { channel, handler: handler as (payload: unknown) => void })
      return next++
    },
    off: (id) => void handlers.delete(id),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

const ok = <T,>(value: T): IpcResult<T> => ({ ok: true, value })
const opens = (main: FakeMain) => main.calls.filter((call) => call.channel === 'orchestrator.open')

beforeEach(() => {
  // The stores (navigation, app settings, Projects) live in modules: every test starts with fresh ones.
  vi.resetModules()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('Settings → General, «Open worfy on»', () => {
  const choice = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('combobox', { name: 'Open worfy on' })

  it('shows the Orchestrator on a Machine that chose nothing, offers the Orchestrator and the Canvas, and a pick goes to main', async () => {
    const main = preload({ 'appSettings.get': () => ok(settings(1)) })
    const section = await import('../../src/renderer/settings/GeneralSection')
    render(<section.default />)
    await waitFor(() => expect(choice().textContent).toContain('Orchestrator'))
    fireEvent.click(choice())
    const listbox = screen.getByRole('listbox', { name: 'Open worfy on' })
    expect(within(listbox).getAllByRole('option').map((option) => option.textContent)).toEqual(['Orchestrator', 'Canvas'])
    fireEvent.click(within(listbox).getByRole('option', { name: 'Canvas' }))
    expect(main.sets.map((each) => each.input)).toEqual([{ openOn: 'canvas' }])
    await act(async () => main.sets[0]!.answer(ok(settings(2, 'canvas'))))
    expect(choice().textContent).toContain('Canvas')
  })

  it('a choice main refuses shows the reason, not the choice', async () => {
    const main = preload({ 'appSettings.get': () => ok(settings(1)) })
    const section = await import('../../src/renderer/settings/GeneralSection')
    render(<section.default />)
    await waitFor(() => expect(choice().textContent).toContain('Orchestrator'))
    fireEvent.click(choice())
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Open worfy on' })).getByRole('option', { name: 'Canvas' }))
    await act(async () => main.sets[0]!.answer({ ok: false, error: 'app-settings.json is read-only' }))
    expect(screen.getByTestId('settings-open-on-problem').textContent).toBe('Not saved: app-settings.json is read-only')
    expect(choice().textContent).toContain('Orchestrator')
  })
})

describe('the view the window starts on', () => {
  async function startWith(openOn: OpenOn | undefined, answers: FakeMain['answers'] = {}) {
    const main = preload({
      'appSettings.get': () => ok(settings(1, openOn)),
      'projects.list': () => ok(projectsState(ALPHA, 1)),
      'orchestrator.open': () => ({ ok: false, error: 'not in this test' }),
      ...answers,
    })
    const app = await import('../../src/renderer/main')
    const navigation = await import('../../src/renderer/session/navigation')
    render(<app.App />)
    return { main, navigation }
  }
  const view = (name: string): HTMLElement => document.querySelector<HTMLElement>(`[data-view="${name}"]`)!

  it('is the Orchestrator\'s conversation by default: the Session view of the active Project, which asks main for its Orchestrator', async () => {
    const { main, navigation } = await startWith(undefined)
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('session'))
    expect(view('session').hidden).toBe(false)
    await waitFor(() => expect(opens(main).map((call) => call.input)).toContainEqual({ projectId: ALPHA }))
  })

  it('is the Canvas when the Machine chose it', async () => {
    const { navigation } = await startWith('canvas')
    // The settings are asked for: the view is decided by main's answer, not by the store's first value.
    await waitFor(() => expect(navigation.startViewDecided()).toBe(true))
    expect(navigation.useNavigation.getState().view).toBe('canvas')
    expect(view('canvas').hidden).toBe(false)
    expect(view('session').hidden).toBe(true)
  })

  it('a view the person opened before main answered stays', async () => {
    let answer: (result: IpcResult<AppSettings>) => void = () => undefined
    const { navigation } = await startWith(undefined, { 'appSettings.get': () => new Promise((resolve) => (answer = resolve)) })
    act(() => navigation.setView('pipeline'))
    await act(async () => answer(ok(settings(1))))
    expect(navigation.startViewDecided()).toBe(true)
    expect(navigation.useNavigation.getState().view).toBe('pipeline')
  })

  it('a change of the active Project keeps the view: the conversation stays the conversation, the Canvas the Canvas', async () => {
    const { main, navigation } = await startWith(undefined)
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('session'))
    await waitFor(() => expect(screen.getAllByText('alpha').length).toBeGreaterThan(0))
    act(() => main.fire('projects.changed', projectsState(BETA, 2)))
    await waitFor(() => expect(opens(main).map((call) => call.input)).toContainEqual({ projectId: BETA }))
    expect(navigation.useNavigation.getState().view).toBe('session')
    expect(view('session').hidden).toBe(false)
    act(() => navigation.setView('canvas'))
    act(() => main.fire('projects.changed', projectsState(ALPHA, 3)))
    await waitFor(() => expect(document.querySelector('[data-testid="app-shell"]')?.textContent).toContain('alpha'))
    expect(navigation.useNavigation.getState().view).toBe('canvas')
  })

  it('the Canvas is laid out unseen until its first layout, then hidden; shown, it is an ordinary view', async () => {
    const { navigation } = await startWith(undefined)
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('session'))
    // Not display:none: React Flow, a Terminal and a Browser page measure a real box. Unseen and out of reach.
    const canvas = view('canvas')
    expect(canvas.hidden).toBe(false)
    expect(canvas.getAttribute('data-unshown')).toBe('true')
    expect(canvas.hasAttribute('inert')).toBe(true)
    expect(canvas.getAttribute('aria-hidden')).toBe('true')
    expect(canvas.style.opacity).toBe('0')
    // The Canvas says it was laid out (Canvas.tsx, once React Flow has a size): from then on an ordinary hidden view.
    act(() => navigation.noteCanvasLaidOut())
    expect(canvas.hidden).toBe(true)
    expect(canvas.hasAttribute('data-unshown')).toBe(false)
    expect(canvas.hasAttribute('inert')).toBe(false)
    act(() => navigation.setView('canvas'))
    expect(canvas.hidden).toBe(false)
    expect(canvas.hasAttribute('inert')).toBe(false)
    expect(canvas.style.opacity).toBe('')
  })

  it('a Canvas shown before its first layout is no longer unseen', async () => {
    const { navigation } = await startWith(undefined)
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('session'))
    act(() => navigation.setView('canvas'))
    const canvas = view('canvas')
    expect(canvas.hidden).toBe(false)
    expect(canvas.hasAttribute('data-unshown')).toBe(false)
    expect(canvas.hasAttribute('inert')).toBe(false)
  })
})

describe('«Starting the Orchestrator…»', () => {
  async function sessionView(answers: FakeMain['answers']) {
    const main = preload({ 'projects.list': () => ok(projectsState(ALPHA, 1)), ...answers })
    const { SessionView } = await import('../../src/renderer/session/SessionView')
    render(<SessionView projectId={ALPHA} projectName="alpha" />)
    return main
  }

  it('shows why main refused to start the Orchestrator, and Retry asks again', async () => {
    let refuse = true
    const main = await sessionView({
      'orchestrator.open': () => (refuse ? { ok: false, error: 'Claude Code was not found on PATH' } : ok({ nodeId: 'orch' })),
    })
    const failed = await screen.findByTestId('orchestrator-start-failed')
    expect(failed.textContent).toContain('The Orchestrator did not start')
    expect(failed.textContent).toContain('Claude Code was not found on PATH')
    expect(screen.queryByText('Starting the Orchestrator…')).toBeNull()
    refuse = false
    fireEvent.click(within(failed).getByRole('button', { name: 'Retry' }))
    expect(opens(main)).toHaveLength(2)
    expect(opens(main)[1]!.input).toEqual({ projectId: ALPHA })
    await waitFor(() => expect(screen.queryByTestId('orchestrator-start-failed')).toBeNull())
  })

  it('a Retry refused again shows the new reason', async () => {
    const reasons = ['Claude Code was not found on PATH', 'The Project folder /repos/alpha is gone']
    let asked = 0
    await sessionView({ 'orchestrator.open': () => ({ ok: false, error: reasons[Math.min(1, asked++)]! }) })
    const failed = await screen.findByTestId('orchestrator-start-failed')
    expect(failed.textContent).toContain(reasons[0])
    fireEvent.click(within(failed).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByTestId('orchestrator-start-failed').textContent).toContain(reasons[1]))
  })

  it('says it is starting while main has not answered', async () => {
    await sessionView({ 'orchestrator.open': () => new Promise(() => undefined) })
    expect((await screen.findByTestId('session-view-empty')).textContent).toBe('Starting the Orchestrator…')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})

describe('a Linked machine that cannot be reached, in the Session view', () => {
  const linkState = (state: 'online' | 'unavailable'): LinkState => ({
    revision: 1,
    machine: { id: THIS, name: 'Studio' },
    problem: null,
    listening: true,
    addresses: [],
    bonjour: false,
    linking: { open: false, code: null, expiresAt: null, linked: null, failure: null },
    linked: [{ id: M, name: 'Mini', state, certificateChanged: false, access: 'all' }],
    discovered: [],
    projectsAccess: false,
    keepAwake: true,
    tailscale: false,
  })
  const linkedState: LinkedState = { revision: 1, machines: [{ id: M, online: true, sharing: 'yes', readOnly: false, epoch: 1 }] }

  async function windowOnMini(state: 'online' | 'unavailable') {
    window.history.replaceState(null, '', `/?machine=${M}&project=${ALPHA}`)
    preload({ 'link.state': () => ok(linkState(state)), 'linked.state': () => ok(linkedState), 'linked.invoke': () => ok({ ok: false, error: 'Mini is unreachable' }) })
    const machines = await import('../../src/renderer/machines/useMachines')
    const projects = await import('../../src/renderer/projects/useProjects')
    machines.acceptLinkState(linkState(state))
    projects.acceptLinkedState(linkedState)
    projects.acceptProjectsState(projectsState(ALPHA, 1))
    const { SessionView } = await import('../../src/renderer/session/SessionView')
    render(<SessionView projectId={ALPHA} projectName="alpha" />)
  }

  it('says why over the conversation, as over the Canvas', async () => {
    await windowOnMini('unavailable')
    const notice = await screen.findByTestId('session-linked-machine-notice')
    expect(notice.textContent).toBe('Mini is unreachable')
    expect(notice.getAttribute('role')).toBe('status')
  })

  it('says nothing while the Linked machine is reached', async () => {
    await windowOnMini('online')
    await screen.findByTestId('orchestrator-start-failed')
    expect(screen.queryByTestId('session-linked-machine-notice')).toBeNull()
  })
})
