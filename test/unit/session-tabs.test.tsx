// The row of tabs over the Session view (worfy-polish ticket 552): the Orchestrator, then the Sessions open in the
// Project. A Session shown in full gets a tab, once; ✕, the middle button and Delete close the tab and not the Session,
// and the tab beside it shows; a Node that leaves the Canvas takes its tab along; the arrows move the focus alone,
// Ctrl+Tab goes round from anywhere in the view; the row is kept per Project on this Machine. A change of a Session's
// state draws its tab again and not the chat. Rendered against a fake bridge: no main process, no ~/.claude. How the row
// looks and scrolls in the app is test/e2e/session-picker.spec.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionState } from '../../src/shared/agent/events'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import type { LayoutNode, LayoutState } from '../../src/shared/layout/types'
import { ms } from '../time-scale'

const A = 'alpha-0000000a'
const ROOT = '/repo/alpha'
const PROJECTS = { projects: [{ id: A, name: 'alpha', path: ROOT, branch: 'main' }], activeId: A, revision: 1 }

const S_ONE = '11111111-1111-4111-8111-111111111111'
const S_TWO = '22222222-2222-4222-8222-222222222222'
const S_DONE = '33333333-3333-4333-8333-333333333333'
const S_ORCH = '55555555-5555-4555-8555-555555555555'
const S_LOOSE = '44444444-4444-4444-8444-444444444444'
const KEY = `worfy.session.tabs:${A}`

const node = (id: string, kind: string, data: Record<string, unknown>, over: Partial<LayoutNode> = {}): LayoutNode => ({ id, kind, x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data, ...over })

/** The Canvas: the Orchestrator, two worfy Sessions that run, one that has finished. */
const nodesA = (): LayoutNode[] => [
  node('orch', 'orchestrator', {}),
  node('one', 'session', { origin: 'worfy', sessionId: S_ONE }),
  node('two', 'session', { origin: 'worfy', sessionId: S_TWO }),
  node('done', 'session', { origin: 'worfy', sessionId: S_DONE }),
]
const HISTORY = [
  { sessionId: S_ONE, title: 'Fix the flaky test', size: 1, modifiedAt: 1, live: true },
  { sessionId: S_TWO, title: 'Release notes', size: 1, modifiedAt: 1, live: true },
  { sessionId: S_DONE, title: 'Wave 2 review', size: 1, modifiedAt: 1, live: false },
]
const view = (nodeId: string, sdkSessionId: string, state: SessionState = 'busy', version = 1): SessionNodeView => ({ projectId: A, nodeId, vendor: 'claude', sessionId: sdkSessionId, sdkSessionId, state, error: null, cwd: ROOT, model: null, version })
const orchestratorView = { projectId: A, nodeId: 'orch', sessionId: null, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 }

let nodes: LayoutNode[]
let revision: number
let answers: Record<string, (input: unknown) => unknown>
let sent: { channel: string; input: unknown }[]
let listeners: { channel: string; handler: (payload: unknown) => void }[]
/** How many times the Transcript was drawn (the mock below). */
let drawn = 0

const layoutState = (): LayoutState => ({ projectId: A, layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision })
const sentOn = (channel: string): unknown[] => sent.filter((each) => each.channel === channel).map((each) => each.input)
const emit = (channel: string, payload: unknown): void => act(() => { for (const each of listeners) if (each.channel === channel) each.handler(payload) })

// The first import of the whole Session view takes seconds on a loaded machine: not on the first test's time.
beforeAll(async () => { await import('../../src/renderer/session/SessionView') }, ms(60_000))

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  nodes = nodesA()
  revision = 1
  sent = []
  listeners = []
  answers = {
    'projects.list': () => PROJECTS,
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: HISTORY }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'claudeHome.subagentTranscript': () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'claudeHome.subagents': () => ({ found: true, signals: [], files: [] }),
    'layout.get': () => layoutState(),
    'layout.apply': () => layoutState(),
    'sessions.views': () => ({ views: [view('one', S_ONE), view('two', S_TWO)] }),
    'orchestrator.open': () => orchestratorView,
    'orchestrator.view': (input) => ({ view: (input as { nodeId: string }).nodeId === 'orch' ? orchestratorView : null }),
  }
})

afterEach(() => {
  cleanup()
  vi.doUnmock('../../src/renderer/session/Transcript')
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** The Orchestrator runs, so its message field is on. */
function orchestratorRuns(): void {
  const running = { ...orchestratorView, sessionId: 'live-orch' }
  answers['orchestrator.open'] = () => running
  answers['orchestrator.view'] = () => ({ view: running })
}

async function settle(): Promise<void> {
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
}

/** The window: the modules anew, as after a restart of worfy, over the same storage. */
async function open(first: 'session' | 'canvas' = 'session') {
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      sent.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => listeners.push({ channel, handler }),
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
  acceptProjectsState(PROJECTS)
  const navigation = await import('../../src/renderer/session/navigation')
  const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
  const { SessionView } = await import('../../src/renderer/session/SessionView')
  if (first === 'session') navigation.setView('session')
  render(<SessionView projectId={A} projectName="alpha" />)
  await settle()
  await settle()
  const change = async (next: LayoutNode[]): Promise<void> => {
    nodes = next
    revision += 1
    act(() => acceptLayoutState(layoutState()))
    await settle()
  }
  const show = async (opened: Parameters<typeof navigation.openSession>[0]): Promise<void> => {
    act(() => navigation.openSession(opened))
    await settle()
  }
  return { navigation, change, show }
}

async function restart() {
  cleanup()
  vi.resetModules()
  sent = []
  listeners = []
  return open()
}

const row = (): HTMLElement => screen.getByRole('tablist', { name: 'Open Sessions' })
const keys = (): (string | undefined)[] => within(row()).getAllByTestId('session-tab').map((each) => each.dataset['key'])
const tab = (key: string): HTMLElement => within(row()).getAllByTestId('session-tab').find((each) => each.dataset['key'] === key)!
const button = (key: string): HTMLElement => within(tab(key)).getByRole('tab')
const cross = (key: string): HTMLElement | null => within(tab(key)).queryByTestId('session-tab-close')
const selected = (): (string | undefined)[] => within(row()).getAllByTestId('session-tab').filter((each) => within(each).getByRole('tab').getAttribute('aria-selected') === 'true').map((each) => each.dataset['key'])
const shownNode = (): string | undefined => screen.getByTestId('session-view').dataset['nodeId']
const field = (): HTMLElement => screen.getByRole('textbox', { name: /^Message / })
/** Enter on a button: the browser clicks it, which jsdom does not, unless the key was taken. */
const enter = async (target: Element): Promise<void> => {
  const free = fireEvent.keyDown(target, { key: 'Enter' })
  if (free) fireEvent.click(target, { detail: 0 })
  await settle()
}
const press = async (target: Element, init: KeyboardEventInit): Promise<void> => {
  await act(async () => {
    fireEvent.keyDown(target, init)
    await Promise.resolve()
  })
  await settle()
}

describe('what stands in the row', () => {
  it('without a saved row: the Orchestrator, the Sessions that run, then the one shown', async () => {
    const { navigation } = await open()
    expect(keys()).toEqual(['orchestrator', 'one', 'two'])
    expect(selected()).toEqual(['orchestrator'])
    cleanup()
    // Opened from the Canvas before the Session view was ever drawn: it joins the first row.
    localStorage.clear()
    vi.resetModules()
    const again = await import('../../src/renderer/session/navigation')
    again.openSession({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    await open()
    expect(keys()).toEqual(['orchestrator', 'one', 'two', 'done'])
    expect(selected()).toEqual(['done'])
    expect(navigation).not.toBe(again)
  })

  it('a Session shown gets a tab at the end and opened again keeps the one it has; the row and its order are the same after a restart', async () => {
    const { show } = await open()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    expect(keys()).toEqual(['orchestrator', 'one', 'two', 'done'])
    expect(selected()).toEqual(['done'])
    await show({ nodeId: 'one', projectId: A })
    expect(keys()).toEqual(['orchestrator', 'one', 'two', 'done'])
    expect(selected()).toEqual(['one'])
    expect(shownNode()).toBe('one')
    // A Subagent's window and a transcript without a Node have tabs of their own.
    await show({ nodeId: 'one', projectId: A, external: { sessionId: S_ONE, agentId: 'a1' } })
    await show({ nodeId: `session:${S_LOOSE}`, projectId: A, external: { sessionId: S_LOOSE } })
    const all = ['orchestrator', 'one', 'two', 'done', 'agent:one/a1', `session:${S_LOOSE}`]
    expect(keys()).toEqual(all)
    fireEvent.click(cross('one')!)
    await settle()
    await show({ nodeId: 'one', projectId: A })
    const moved = [...all.filter((key) => key !== 'one'), 'one']
    expect(keys()).toEqual(moved)

    await restart()
    expect(keys()).toEqual(moved)
    // The window starts on the Orchestrator, as before the tabs.
    expect(selected()).toEqual(['orchestrator'])
  })

  it('the transcript of a Session that has a Node is that Node’s tab, not a second one', async () => {
    const { show } = await open()
    await show({ nodeId: `session:${S_ONE}`, projectId: A, external: { sessionId: S_ONE } })
    expect(keys()).toEqual(['orchestrator', 'one', 'two'])
    expect(selected()).toEqual(['one'])
  })

  it('two saved tabs that turn out to be one Session join into the first', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ nodeId: `session:${S_TWO}`, sessionId: S_TWO }, { nodeId: 'one' }, { nodeId: 'two' }, { nodeId: `session:${S_ONE}`, sessionId: S_ONE }]))
    await open()
    expect(keys()).toEqual(['orchestrator', 'two', 'one'])
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([{ nodeId: 'two', sessionId: S_TWO, placed: true }, { nodeId: 'one', sessionId: S_ONE, placed: true }])
  })

  it('a Session saved twice on one Node has one tab', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ nodeId: 'two', placed: true }, { nodeId: 'one', placed: true }, { nodeId: 'two', placed: true }]))
    await open()
    expect(keys()).toEqual(['orchestrator', 'two', 'one'])
  })

  it.each([
    ['the Orchestrator', 'orchestrator', 'orch', S_ORCH],
    ['a running Session', 'two', 'session:' + S_TWO, S_TWO],
  ])('a press on the tab of %s, by click or Enter, brings its live chat back from a transcript open under it', async (_, key, nodeId, sessionId) => {
    nodes = nodesA().map((each) => (each.kind === 'orchestrator' ? { ...each, data: { sessionId: S_ORCH } } : each))
    const { show, navigation } = await open()
    for (const how of [async () => { fireEvent.click(button(key)); await settle() }, () => enter(button(key))]) {
      await show({ nodeId, projectId: A, external: { sessionId } })
      expect(selected()).toEqual([key])
      expect(screen.queryByRole('textbox', { name: /^Message / })).toBeNull()
      await how()
      expect(selected()).toEqual([key])
      expect(field()).toBeTruthy()
      expect(navigation.useNavigation.getState().opened[A]?.external).toBeUndefined()
    }
    // What is shown already is not opened again.
    sent = []
    fireEvent.click(button(key))
    await settle()
    expect(sentOn('layout.apply')).toEqual([])
  })

  it('a tab says the name and the state of its Session to a screen reader, and both in its tooltip', async () => {
    await open()
    expect(button('one').textContent).toBe('Fix the flaky test, busy')
    expect(screen.getByRole('tab', { name: 'Fix the flaky test, busy' })).toBe(button('one'))
    expect(button('one').getAttribute('data-kit-hint')).toBe('Fix the flaky test · busy')
    expect(button('orchestrator').textContent).toBe('Orchestrator, idle')
    // The panel under the row is the selected tab's.
    expect(screen.getByRole('tabpanel', { name: 'Orchestrator, idle' }).contains(screen.getByTestId('session-view'))).toBe(true)
  })

  it('no header has the drop-down any more: the Orchestrator, a Session, a read-only Session', async () => {
    const { show } = await open()
    const noPicker = () => {
      expect(screen.queryByRole('combobox', { name: 'Session' })).toBeNull()
      expect(within(screen.getByRole('banner')).queryByTestId('session-tab')).toBeNull()
    }
    noPicker()
    await show({ nodeId: 'one', projectId: A })
    noPicker()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    expect(screen.getByTestId('session-view').dataset['readOnly']).toBe('true')
    noPicker()
  })
})

describe('closing a tab', () => {
  it('✕ closes the tab and not the Session; the tab right of it shows, else the one left; the Orchestrator has no ✕', async () => {
    const { show, navigation } = await open()
    expect(cross('orchestrator')).toBeNull()
    await show({ nodeId: 'one', projectId: A })
    sent = []
    fireEvent.click(cross('one')!)
    await settle()
    expect(keys()).toEqual(['orchestrator', 'two'])
    expect(shownNode()).toBe('two')
    fireEvent.click(cross('two')!)
    await settle()
    expect(keys()).toEqual(['orchestrator'])
    expect(shownNode()).toBe('orch')
    expect(navigation.useNavigation.getState().opened).toEqual({})
    // Main was asked for nothing that ends or changes a Session or its Node.
    expect(sent.map((each) => each.channel).filter((channel) => /^(layout\.apply|sessions\.|agent\.(close|interrupt|send))/.test(channel))).toEqual([])
    // Still on the Canvas, still running: «All Sessions» has it.
    fireEvent.click(screen.getByRole('button', { name: 'All Sessions' }))
    await waitFor(() => expect(screen.getAllByTestId('session-all-item').map((each) => each.dataset['nodeId'])).toEqual(['orch', 'one', 'two', 'done']))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Release notes/ }))
    await settle()
    expect(keys()).toEqual(['orchestrator', 'two'])
    expect(shownNode()).toBe('two')
  })

  it('the middle button closes a tab that is not shown and leaves the view where it is; on the Orchestrator’s it does nothing', async () => {
    await open()
    fireEvent(button('two'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    fireEvent(button('orchestrator'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    // The right button closes nothing.
    fireEvent(button('one'), new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    await settle()
    expect(keys()).toEqual(['orchestrator', 'one'])
    expect(shownNode()).toBe('orch')
  })

  it('Delete closes the tab in focus and moves the focus to the one after it; the Orchestrator’s stays, and stays shown', async () => {
    const { show } = await open()
    act(() => button('orchestrator').focus())
    await press(button('orchestrator'), { key: 'Delete' })
    expect([keys(), selected()]).toEqual([['orchestrator', 'one', 'two'], ['orchestrator']])
    await show({ nodeId: 'two', projectId: A })
    act(() => button('one').focus())
    await press(button('one'), { key: 'Delete' })
    expect(keys()).toEqual(['orchestrator', 'two'])
    expect(shownNode()).toBe('two')
    expect(document.activeElement).toBe(button('two'))
    // The delete key of a Mac keyboard is Backspace.
    await press(button('two'), { key: 'Backspace' })
    expect(keys()).toEqual(['orchestrator'])
    expect(document.activeElement).toBe(button('orchestrator'))
    await press(button('orchestrator'), { key: 'Delete' })
    expect(keys()).toEqual(['orchestrator'])
  })

  it('a held Delete closes one tab, not one after another', async () => {
    await open()
    act(() => button('one').focus())
    await press(button('one'), { key: 'Delete' })
    await press(button('two'), { key: 'Delete', repeat: true })
    expect(keys()).toEqual(['orchestrator', 'two'])
  })

  it('closed from the message field, the tab gives the focus to the field of the Session shown next', async () => {
    orchestratorRuns()
    const { show } = await open()
    await show({ nodeId: 'one', projectId: A })
    act(() => field().focus())
    // The ✕ takes no focus: its press is prevented.
    expect(fireEvent.mouseDown(cross('one')!)).toBe(false)
    fireEvent.click(cross('one')!)
    await settle()
    expect(shownNode()).toBe('two')
    expect(document.activeElement).toBe(field())
    // The middle button on the last tab, to the Orchestrator.
    fireEvent(tab('two'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    await settle()
    expect(shownNode()).toBe('orch')
    expect(document.activeElement).toBe(field())
  })

  it('the ✕ lies beside its tab, out of the Tab order, and says that a running Session goes on', async () => {
    const { show } = await open()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    expect(button('one').contains(cross('one'))).toBe(false)
    expect(cross('one')!.tabIndex).toBe(-1)
    // A tablist may hold tabs alone (axe, aria-required-children).
    expect(within(row()).queryAllByRole('button')).toEqual([])
    expect(cross('one')!.getAttribute('data-kit-hint')).toBe('Close tab. The Session goes on')
    expect(cross('done')!.getAttribute('data-kit-hint')).toBe('Close tab')
  })

  it.each([
    ['removed', (all: LayoutNode[]) => all.filter((each) => each.id !== 'one')],
    ['archived', (all: LayoutNode[]) => all.map((each) => (each.id === 'one' ? { ...each, archived: { at: 2, rule: 'idle' as const, batch: 'b' } } : each))],
    ['hidden', (all: LayoutNode[]) => all.map((each) => (each.id === 'one' ? { ...each, hidden: true } : each))],
  ])('a Node %s takes its tab along, the one beside it shows; back on the Canvas, the Session is in «All Sessions» and not in the row', async (_, gone) => {
    const { show, change, navigation } = await open()
    await show({ nodeId: 'one', projectId: A })
    act(() => navigation.setView('canvas'))
    await change(gone(nodesA()))
    expect(keys()).toEqual(['orchestrator', 'two'])
    expect(shownNode()).toBe('two')
    // The person archived it on the Canvas: the window stays there.
    expect(navigation.useNavigation.getState().view).toBe('canvas')
    await change(nodesA())
    expect(keys()).toEqual(['orchestrator', 'two'])
    fireEvent.click(screen.getByRole('button', { name: 'All Sessions' }))
    await waitFor(() => expect(screen.getAllByTestId('session-all-item').map((each) => each.dataset['nodeId'])).toContain('one'))
  })

  it.each<[string, (box: HTMLElement) => void]>([
    ['', () => undefined],
    [', the window in the background', (box) => void fireEvent.focusOut(box)],
  ])('the Node of the Session shown goes while the person writes%s: the field of the Session shown next takes the focus', async (_, away) => {
    orchestratorRuns()
    const { show, change } = await open()
    await show({ nodeId: 'one', projectId: A })
    act(() => field().focus())
    away(field())
    await change(nodesA().filter((each) => each.id !== 'one'))
    expect(shownNode()).toBe('two')
    expect(document.activeElement).toBe(field())
    // The last tab: to the Orchestrator.
    await change(nodesA().filter((each) => each.id === 'orch'))
    expect(shownNode()).toBe('orch')
    expect(document.activeElement).toBe(field())
  })

  it('the Node of the Session shown goes while the focus is elsewhere: no field takes it', async () => {
    orchestratorRuns()
    const { show, change } = await open()
    await show({ nodeId: 'one', projectId: A })
    act(() => field().focus())
    act(() => button('one').focus())
    act(() => button('one').blur())
    await change(nodesA().filter((each) => each.id !== 'one'))
    expect(shownNode()).toBe('two')
    expect(document.activeElement).toBe(document.body)
  })

  it('the window of a Subagent is not taken for the tab of its Session, both opened by the transcript', async () => {
    const { tabShowing } = await import('../../src/renderer/session/session-tabs')
    const own = { nodeId: 'gone', sessionId: S_LOOSE }
    const subagent = { nodeId: 'gone', sessionId: S_LOOSE, agentId: 'a1' }
    const opened = (agentId?: string) => ({ nodeId: 'elsewhere', projectId: A, external: { sessionId: S_LOOSE, agentId } })
    expect(tabShowing([own, subagent], opened('a1'), [])).toBe(subagent)
    expect(tabShowing([subagent, own], opened(), [])).toBe(own)
    expect(tabShowing([own], opened('a1'), [])).toBeUndefined()
  })

  it.each([
    ['its Node has a tab already', undefined],
    ['its Node came later', 'two'],
  ])('a Session opened by its transcript goes with its Node, and leaves no tab that is not saved: %s', async (_, late) => {
    nodes = nodesA().filter((each) => each.id !== late)
    const { show, change } = await open()
    await show({ nodeId: `session:${S_TWO}`, projectId: A, external: { sessionId: S_TWO } })
    await change(nodesA())
    expect(selected()).toEqual(['two'])
    await change(nodesA().filter((each) => each.id !== 'two'))
    expect(keys()).toEqual(['orchestrator', 'one'])
    expect(shownNode()).toBe('one')
    expect((JSON.parse(localStorage.getItem(KEY)!) as { nodeId: string }[]).map((each) => each.nodeId)).toEqual(['one'])
  })

  it('the transcript shown keeps its tab when main has not found it; the others go', async () => {
    localStorage.setItem(KEY, JSON.stringify([{ nodeId: `session:${S_LOOSE}`, sessionId: S_LOOSE }, { nodeId: 'done', sessionId: S_DONE }]))
    answers['claudeHome.transcript'] = () => ({ found: false, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } })
    const navigation = await import('../../src/renderer/session/navigation')
    navigation.openSession({ nodeId: `session:${S_LOOSE}`, projectId: A, external: { sessionId: S_LOOSE } })
    await open()
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([{ nodeId: `session:${S_LOOSE}`, sessionId: S_LOOSE }]))
    expect(selected()).toEqual([`session:${S_LOOSE}`])
  })

  it('a Node gone while worfy was closed, and a transcript that is gone, leave no tab', async () => {
    const { show } = await open()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    await show({ nodeId: `session:${S_LOOSE}`, projectId: A, external: { sessionId: S_LOOSE } })
    expect(keys()).toEqual(['orchestrator', 'one', 'two', 'done', `session:${S_LOOSE}`])
    nodes = nodesA().filter((each) => each.id !== 'two')
    answers['claudeHome.transcript'] = (input) => ({ found: (input as { sessionId: string }).sessionId !== S_LOOSE, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } })
    await restart()
    await waitFor(() => expect(keys()).toEqual(['orchestrator', 'one', 'done']))
  })

  it('the transcript of another Vendor is no file of the Claude home: its tab stays, and main is not asked about it', async () => {
    const S_CODEX = 'cccccccc-0000-4000-8000-00000000000c'
    const S_FOUND = 'dddddddd-0000-4000-8000-00000000000d'
    nodes = [...nodesA(), node('found', 'session', { origin: 'external', sessionId: S_FOUND, vendor: 'codex' })]
    answers['claudeHome.sessions'] = () => ({ live: [], history: [...HISTORY, { sessionId: S_CODEX, vendor: 'codex', title: 'A thread', size: 1, modifiedAt: 1, live: false }] })
    const { show } = await open()
    await show({ nodeId: `session:${S_CODEX}`, projectId: A, external: { sessionId: S_CODEX } })
    await show({ nodeId: 'found', projectId: A, external: { sessionId: S_FOUND } })
    const all = ['orchestrator', 'one', 'two', `session:${S_CODEX}`, 'found']
    expect(keys()).toEqual(all)
    answers['claudeHome.transcript'] = () => ({ found: false, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } })
    await restart()
    await settle()
    expect(keys()).toEqual(all)
    expect(sentOn('claudeHome.transcript').map((each) => (each as { sessionId: string }).sessionId).filter((each) => each === S_CODEX || each === S_FOUND)).toEqual([])
  })
})

describe('the keys', () => {
  it('the arrows, Home and End move the focus alone; the tab is a button, whose press shows the Session; Tab comes back to the tab shown', async () => {
    await open()
    act(() => button('orchestrator').focus())
    await press(button('orchestrator'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(button('one'))
    expect(shownNode()).toBe('orch')
    await press(button('one'), { key: 'End' })
    expect(document.activeElement).toBe(button('two'))
    await press(button('two'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(button('orchestrator'))
    await press(button('orchestrator'), { key: 'ArrowLeft' })
    expect(selected()).toEqual(['orchestrator'])
    // The focus leaves the row: the one Tab stop is the tab shown again.
    act(() => button('two').blur())
    expect(within(row()).getAllByRole('tab').filter((each) => each.tabIndex === 0)).toEqual([button('orchestrator')])
    // Enter and Space press a native button.
    expect(button('two').tagName).toBe('BUTTON')
    fireEvent.click(button('two'))
    await settle()
    expect(selected()).toEqual(['two'])
    expect(shownNode()).toBe('two')
  })

  it('Ctrl+Tab and Ctrl+Shift+Tab go round the tabs, from the message field too, whose focus goes along; a terminal and a dialog keep the keys', async () => {
    await open()
    await press(document.body, { key: 'Tab', ctrlKey: true })
    expect(shownNode()).toBe('one')
    act(() => field().focus())
    await press(field(), { key: 'Tab', ctrlKey: true })
    expect(shownNode()).toBe('two')
    expect(document.activeElement).toBe(field())
    await press(field(), { key: 'Tab', ctrlKey: true })
    expect(shownNode()).toBe('orch')
    await press(document.body, { key: 'Tab', ctrlKey: true, shiftKey: true })
    expect(shownNode()).toBe('two')
    // On a tab the focus goes along the row.
    act(() => button('two').focus())
    await press(button('two'), { key: 'Tab', ctrlKey: true, shiftKey: true })
    expect(shownNode()).toBe('one')
    expect(document.activeElement).toBe(button('one'))
    // Tab alone, and with ⌘, is not the row's.
    await press(document.body, { key: 'Tab' })
    await press(document.body, { key: 'Tab', ctrlKey: true, metaKey: true })
    for (const html of ['<div class="xterm"><textarea></textarea></div>', '<div role="dialog"><textarea></textarea></div>']) {
      const box = document.createElement('div')
      box.innerHTML = html
      document.body.append(box)
      await press(box.querySelector('textarea')!, { key: 'Tab', ctrlKey: true })
      box.remove()
    }
    expect(shownNode()).toBe('one')
  })

  it('Ctrl+Tab passes a read-only Session, which has no field, and the field after it takes the focus; not when the person took it elsewhere', async () => {
    orchestratorRuns()
    const { show } = await open()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    await show({ nodeId: 'two', projectId: A })
    act(() => field().focus())
    await press(field(), { key: 'Tab', ctrlKey: true })
    expect(selected()).toEqual(['done'])
    expect(document.activeElement).toBe(document.body)
    await press(document.body, { key: 'Tab', ctrlKey: true })
    expect(shownNode()).toBe('orch')
    expect(document.activeElement).toBe(field())
    await press(field(), { key: 'Tab', ctrlKey: true, shiftKey: true })
    expect(selected()).toEqual(['done'])
    act(() => button('done').focus())
    await press(button('done'), { key: 'Tab', ctrlKey: true })
    expect(document.activeElement).toBe(button('orchestrator'))
  })

  it('Ctrl+Tab in the message field is the row’s and not the slash menu’s, which takes Tab', async () => {
    const { show } = await open()
    await show({ nodeId: 'one', projectId: A })
    const seen = vi.fn()
    field().addEventListener('keydown', seen)
    await press(field(), { key: 'Tab', ctrlKey: true })
    expect(shownNode()).toBe('two')
    expect(seen).not.toHaveBeenCalled()
  })

  it('on the Canvas the keys are not the row’s', async () => {
    const { navigation } = await open('canvas')
    await press(document.body, { key: 'Tab', ctrlKey: true })
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'canvas', opened: {} })
  })
})

describe('a change of a state', () => {
  it('draws the dot and the word of its tab, and not the chat', async () => {
    vi.doMock('../../src/renderer/session/Transcript', () => ({ Transcript: () => { drawn += 1; return null } }))
    const { show } = await open()
    await show({ nodeId: 'two', projectId: A })
    const dot = () => tab('one').querySelector<HTMLElement>('.w-session-dot')!.dataset['status']
    expect(dot()).toBe('working')
    const before = drawn
    expect(before).toBeGreaterThan(0)
    emit('sessions.changed', view('one', S_ONE, 'needs_permission', 2))
    expect(dot()).toBe('blocked')
    expect(button('one').textContent).toBe('Fix the flaky test, needs permission')
    emit('sessions.changed', view('one', S_ONE, 'idle', 3))
    expect(dot()).toBe('ready')
    expect(drawn).toBe(before)
  })
})

describe('the saved row', () => {
  it('is kept on this Machine alone: a read-only window on a Linked machine keeps its own, under that Machine’s id, and writes nothing to it', async () => {
    const { show } = await open()
    await show({ nodeId: 'done', projectId: A, external: { sessionId: S_DONE } })
    const saved = JSON.parse(localStorage.getItem(KEY)!) as unknown
    expect(saved).toEqual([{ nodeId: 'one', placed: true }, { nodeId: 'two', placed: true }, { nodeId: 'done', sessionId: S_DONE, placed: true }])
    const { answerReadOnly } = await import('../../src/renderer/projects/read-only-now')
    answerReadOnly(() => 'Mini gives this Machine read-only access')
    sent = []
    await show({ nodeId: 'one', projectId: A })
    fireEvent.click(cross('two')!)
    await settle()
    expect(sentOn('layout.apply')).toEqual([])
    const { storageKey } = await import('../../src/renderer/session/session-tabs')
    expect(storageKey(A)).toBe(KEY)
    vi.stubGlobal('location', { search: '?machine=m-1' })
    expect(storageKey(A)).toBe(`worfy.session.tabs:m-1/${A}`)
    vi.unstubAllGlobals()
  })

  it.each([
    ['not JSON', '{', ['orchestrator', 'one', 'two']],
    ['not a list', '{"tabs":[]}', ['orchestrator', 'one', 'two']],
    ['a list with entries that do not read and a field of a later build', JSON.stringify([{ nodeId: 'two', later: 1 }, { id: 3 }, null, 'one']), ['orchestrator', 'two']],
    ['an empty row', '[]', ['orchestrator']],
  ])('%s reads as far as it can', async (_, value, expected) => {
    localStorage.setItem(KEY, value)
    await open()
    expect(keys()).toEqual(expected)
  })
})

describe('a row wider than the view', () => {
  it('a tab shown that grows comes into sight again', async () => {
    const observers: { watched: Element[]; notify: () => void }[] = []
    vi.stubGlobal('ResizeObserver', class {
      watched: Element[] = []
      constructor(readonly notify: () => void) { observers.push(this) }
      observe(element: Element) { this.watched.push(element) }
      unobserve() {}
      disconnect() { this.watched = [] }
    })
    const { show } = await open()
    await show({ nodeId: 'two', projectId: A })
    const box = row()
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 300 })
    Object.defineProperty(box, 'scrollWidth', { configurable: true, value: 420 })
    Object.defineProperty(tab('two'), 'offsetLeft', { configurable: true, value: 200 })
    Object.defineProperty(tab('two'), 'offsetWidth', { configurable: true, value: 220 })
    const watching = observers.filter((each) => each.watched.includes(tab('two')))
    expect(watching).toHaveLength(1)
    expect(observers.some((each) => each.watched.includes(tab('one')))).toBe(false)
    act(() => watching[0]!.notify())
    expect(box.scrollLeft).toBe(144)
    vi.unstubAllGlobals()
  })

  it('scrolls by the wheel, fades the edges with tabs behind them, and brings the tab shown into sight', async () => {
    const { show } = await open()
    const box = row()
    const widths = { clientWidth: 300, scrollWidth: 600 }
    for (const [name, value] of Object.entries(widths)) Object.defineProperty(box, name, { configurable: true, value })
    let at = 0
    Object.defineProperty(box, 'scrollLeft', { configurable: true, get: () => at, set: (next: number) => { at = Math.min(300, Math.max(0, next)); fireEvent.scroll(box) } })
    const places: Record<string, number> = { orchestrator: 0, one: 200, two: 400 }
    for (const [key, left] of Object.entries(places)) {
      Object.defineProperty(tab(key), 'offsetLeft', { configurable: true, value: left })
      Object.defineProperty(tab(key), 'offsetWidth', { configurable: true, value: 200 })
    }
    await show({ nodeId: 'two', projectId: A })
    expect(at).toBe(300)
    expect([box.dataset['moreLeft'], box.dataset['moreRight']]).toEqual(['', undefined])
    fireEvent.wheel(box, { deltaY: -150 })
    expect(at).toBe(150)
    expect([box.dataset['moreLeft'], box.dataset['moreRight']]).toEqual(['', ''])
    // A state that changes meanwhile leaves the row where the person scrolled it.
    emit('sessions.changed', view('one', S_ONE, 'idle', 2))
    expect(at).toBe(150)
    await show({ nodeId: 'orch', projectId: A })
    expect(at).toBe(0)
    expect([box.dataset['moreLeft'], box.dataset['moreRight']]).toEqual([undefined, ''])
  })
})
