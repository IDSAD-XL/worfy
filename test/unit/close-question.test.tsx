// The question before a Terminal closes while a command runs in it (src/renderer/canvas/close-question.ts,
// overlays/CloseQuestion.tsx; worfy-polish ticket 562), on the real Canvas in jsdom over a fake main: the close button,
// Delete, and the undo and redo that take a Terminal off the Canvas. What main answers for a real shell is in
// test/contract/terminal-running.test.ts and terminal-shell-integration.test.ts. xterm.js is a stand-in.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyRecorded, historyOf, resetHistories, trashRecorded } from '../../src/renderer/canvas/history'
import { askToClose } from '../../src/renderer/canvas/close-question'
import { screenId } from '../../src/renderer/canvas/screen'
import { screenChannel } from '../../src/renderer/canvas/useLayout'
import { isMac } from '../../src/renderer/platform'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { RunningCommand } from '../../src/shared/ipc/terminal'
import type { LayoutNode, LayoutOpInput, LayoutState } from '../../src/shared/layout/types'
import { ms } from '../time-scale'

vi.mock('elkjs/lib/elk-worker.min.js?url&no-inline', () => ({ default: 'elk-worker.js' }))
vi.mock('../../src/renderer/canvas/elk/client', () => ({
  useElkAnswers: Object.assign((pick: (state: object) => unknown) => pick({}), { getState: () => ({}), setState: () => undefined, subscribe: () => () => undefined }),
  useElkRequests: Object.assign((pick: (state: object) => unknown) => pick({}), { getState: () => ({}), setState: () => undefined, subscribe: () => () => undefined }),
  elkEngine: () => null,
  setElkEngine: () => undefined,
  elkKey: () => '',
  requestEpicLayout: () => undefined,
}))
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options = {}
    parser = { registerOscHandler: () => ({ dispose: () => undefined }) }
    buffer = { active: { type: 'normal' }, onBufferChange: () => ({ dispose: () => undefined }) }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    write(_data: string, done?: () => void) {
      done?.()
    }
    resize() {}
    focus() {}
    dispose() {}
    onData = () => ({ dispose: () => undefined })
    onBinary = () => ({ dispose: () => undefined })
    onResize = () => ({ dispose: () => undefined })
  },
}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    proposeDimensions() {
      return undefined
    }
  },
}))
vi.mock('../../src/renderer/canvas/nodes/terminal-alt-buffer', () => ({ keepAltBufferFitted: () => ({ dispose: () => undefined }) }))
vi.mock('../../src/renderer/canvas/nodes/terminal-line', () => ({ watchTypedLine: () => ({ line: () => '', dispose: () => undefined }) }))
vi.mock('../../src/renderer/canvas/nodes/terminal-mouse', () => ({ unscaleMouse: () => () => undefined }))
vi.mock('../../src/renderer/canvas/nodes/terminal-user-input', () => ({ watchUserInput: () => ({ dispose: () => undefined }) }))

// The Canvas and all it draws, transformed once here, outside any test's time limit.
const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')

const IDLE: RunningCommand = { state: 'idle', command: null }
const SERVER: RunningCommand = { state: 'running', command: 'pnpm dev' }
const TERMINAL = 'terminal-1'
const WAIT = { timeout: ms(10_000) }

const node = (id: string, kind: string, x: number): LayoutNode => ({ id, kind, x, y: 0, w: 200, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: kind === 'note' ? { text: id } : {} })

let runs = 0
let PROJECT: string
let state: LayoutState
/** What main answers of each Terminal; null: it never answers. */
let commands: Record<string, RunningCommand | null>
let sent: LayoutOpInput[]
let asked: number
/** Holds an answer of main about a command back. */
let slow: (() => Promise<void>) | null
/** What the window listens to, its modules' own listeners too: they live as long as the file. */
const listeners = new Map<number, [string, (payload: unknown) => void]>()
let next = 1
const restore: (() => void)[] = []

const projects = () => ({ projects: [{ id: PROJECT, name: 'shop', path: '/repos/shop', branch: 'main' }], activeId: PROJECT, revision: runs })
const ids = (): string[] => state.layout.nodes.map(({ id }) => id)

const emit = (channel: string, payload: unknown): void => {
  for (const [on, listener] of [...listeners.values()]) if (on === channel) listener(payload)
}

/** main applies `op`, and tells every window, as `screen` sent it. */
function apply(op: LayoutOpInput, screen: string | null): void {
  let { nodes } = state.layout
  if (op.op === 'create') nodes = [...nodes, { ...node(op.node.id ?? '', op.node.kind, op.node.x), ...op.node } as LayoutNode]
  if (op.op === 'remove') nodes = nodes.filter(({ id }) => id !== op.id)
  if (op.op === 'move') nodes = nodes.map((each) => (each.id === op.id ? { ...each, x: op.x, y: op.y } : each))
  state = { ...state, revision: state.revision + 1, layout: { ...state.layout, nodes } }
  emit('layout.changed', { ...state, op, screen })
}

function answer(channel: string, input: Record<string, unknown>): unknown {
  switch (channel) {
    case 'projects.list':
      return projects()
    case 'layout.get':
      return state
    case 'layout.apply':
      sent.push(input.op as LayoutOpInput)
      apply(input.op as LayoutOpInput, (input.screen as string | undefined) ?? null)
      return state
    case 'trash.put':
      sent.push({ op: 'remove', id: `trash:${String(input.nodeId)}` })
      apply({ op: 'remove', id: input.nodeId as string }, input.screen as string)
      return { label: '1-00000000', trashedAt: 1, nodeId: input.nodeId, kind: 'terminal', title: null, hasFiles: false }
    case 'trash.restore':
      apply({ op: 'create', node: node(TERMINAL, 'terminal', 300) }, input.screen as string)
      return { label: '1-00000000', trashedAt: 1, nodeId: TERMINAL, kind: 'terminal', title: null, hasFiles: false }
    case 'terminal.running': {
      asked += 1
      const command = commands[input.nodeId as string]
      if (command === null) return new Promise(() => undefined)
      return slow === null ? (command ?? IDLE) : slow().then(() => command ?? IDLE)
    }
    case 'terminal.open':
      return { pid: 4242, shell: 'zsh', replay: '', end: 0, sizes: [], started: true, exited: null }
    case 'terminal.close':
      return undefined
    default:
      throw new Error('not in this test')
  }
}

beforeEach(() => {
  PROJECT = `shop-${String(++runs).padStart(8, '0')}`
  state = { projectId: PROJECT, revision: 1, layout: { nodes: [node('note-1', 'note', 0), node(TERMINAL, 'terminal', 300)], viewport: { x: 200, y: 200, zoom: 1 } } }
  commands = {}
  sent = []
  asked = 0
  slow = null
  resetHistories()
  resetToasts()
  // React Flow draws only Nodes it could measure; jsdom measures nothing.
  const rect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.classList.contains('react-flow') ? new DOMRect(0, 0, 1200, 800) : rect.call(this)
  }
  restore.push(() => (HTMLElement.prototype.getBoundingClientRect = rect))
  for (const [name, side, value] of [
    ['offsetWidth', 'width', 1200],
    ['offsetHeight', 'height', 800],
  ] as const) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('react-flow__node') ? parseFloat(this.style[side]) || 0 : value
      },
    })
    restore.push(() => before && Object.defineProperty(HTMLElement.prototype, name, before))
  }
  // The keys of the Canvas want it laid out, which jsdom never has.
  const parent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => document.body })
  restore.push(() => parent && Object.defineProperty(HTMLElement.prototype, 'offsetParent', parent))
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      readonly m22 = 1
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: (entries: { target: Element; contentRect: DOMRect }[], observer: unknown) => void) {}
      observe(target: Element): void {
        queueMicrotask(() => this.report([{ target, contentRect: target.getBoundingClientRect() }], this))
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) =>
      Promise.resolve()
        .then(() => answer(channel, (input ?? {}) as Record<string, unknown>))
        .then(
          (value) => ({ ok: true, value }),
          (error: Error) => ({ ok: false, error: error.message }),
        ),
    on: (channel: string, listener: (payload: unknown) => void) => {
      listeners.set(next, [channel, listener])
      return next++
    },
    off: (id: number) => void listeners.delete(id),
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  for (const undo of restore.splice(0)) undo()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(): Promise<ReturnType<typeof render>> {
  const view = render(
    <>
      <Canvas projectId={PROJECT} />
      <ToastRegion projectId={PROJECT} />
    </>,
  )
  await screen.findByTestId('note-node')
  // The window asks for its Projects once in its life, and each test has a Project of its own.
  await act(async () => emit('projects.changed', projects()))
  return view
}

/** The toasts but those of the channels this main does not answer. */
const toastTexts = (): string[] => toasts.getState().toasts.flatMap(({ key, text }) => (key?.startsWith('ipc:') === true ? [] : [text]))
const question = (): HTMLElement | null => screen.queryByTestId('close-terminal-question')
const shown = (): Promise<HTMLElement> => screen.findByTestId('close-terminal-question', undefined, WAIT)
const press = (name: string): Promise<void> => act(async () => void fireEvent.click(within(question()!).getByRole('button', { name })))
const closeButton = (): Promise<void> => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Close terminal' })))
const undoKey = (redo = false): Promise<void> =>
  act(async () => void fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', shiftKey: redo, ...(isMac() ? { metaKey: true } : { ctrlKey: true }) }))
const user = (op: LayoutOpInput): Promise<string | undefined> => act(async () => applyRecorded(PROJECT, op, screenChannel(PROJECT)))
const newTerminal = (): Promise<string | undefined> => user({ op: 'create', node: { id: 'made', kind: 'terminal', x: 600, y: 0, w: 200, h: 120 } })
const settle = (): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))

describe('the close button of a Terminal', () => {
  it('nothing runs: it closes at once', async () => {
    await open()
    await closeButton()
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
    expect(asked).toBe(1)
    expect(question()).toBeNull()
  })

  it('a command runs: the question names it, with the focus on "Keep it"; "Keep it" and Esc leave the Terminal, "Close terminal" closes it', async () => {
    commands[TERMINAL] = SERVER
    await open()
    await closeButton()
    const dialog = await shown()
    expect(dialog.textContent).toContain('A command is running:pnpm dev')
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Keep it' }))
    await press('Keep it')
    expect(question()).toBeNull()

    await closeButton()
    fireEvent.keyDown(await shown(), { key: 'Escape' })
    await settle()
    expect(question()).toBeNull()
    expect([ids(), sent]).toEqual([['note-1', TERMINAL], []])

    await closeButton()
    await shown()
    await press('Close terminal')
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
  })

  it.each([
    [{ state: 'background', command: 'node server.js' }, 'A command runs in the background:node server.js'],
    [{ state: 'running', command: null }, 'A command is running.'],
    [{ state: 'unknown', command: null }, 'A command may be running.'],
  ] as const)('main answers %o: "%s"', async (command, words) => {
    commands[TERMINAL] = command
    await open()
    await closeButton()
    expect((await shown()).textContent).toContain(words)
  })

  it('main does not answer: the question comes all the same, and says that a command may be running', async () => {
    commands[TERMINAL] = null
    await open()
    const since = performance.now()
    await closeButton()
    expect(question()).toBeNull()
    expect((await shown()).textContent).toContain('A command may be running.')
    // One second, and no more than a slow machine adds to it.
    expect(performance.now() - since).toBeGreaterThan(900)
    expect(performance.now() - since).toBeLessThan(ms(3000))
    await press('Close terminal')
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
  })

  it('the command ends while the question is open: it says so, and still waits for the answer', async () => {
    commands[TERMINAL] = SERVER
    await open()
    await closeButton()
    await shown()
    commands[TERMINAL] = IDLE
    await waitFor(() => expect(question()?.textContent).toContain('The command has ended.'), WAIT)
    expect(ids()).toContain(TERMINAL)
    await press('Close terminal')
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
  })

  it('the Terminal is closed on another screen while the question is open: the question goes, and nothing is sent', async () => {
    commands[TERMINAL] = SERVER
    await open()
    await closeButton()
    await shown()
    await act(async () => apply({ op: 'remove', id: TERMINAL }, 'other-screen'))
    await waitFor(() => expect(question()).toBeNull(), WAIT)
    await settle()
    expect(sent).toEqual([])
    expect(toastTexts()).toEqual([])
  })

  it('two empty Terminals closed one right after the other, before main has answered: both close', async () => {
    const release: (() => void)[] = []
    slow = () => new Promise((resolve) => release.push(resolve))
    state.layout.nodes.push(node('terminal-2', 'terminal', 600))
    await open()
    for (const button of screen.getAllByRole('button', { name: 'Close terminal' })) await act(async () => void fireEvent.click(button))
    expect([release.length, ids()]).toEqual([2, ['note-1', TERMINAL, 'terminal-2']])
    await act(async () => release.forEach((each) => each()))
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
  })

  it('two Terminals with a command closed one right after the other: one question after the other', async () => {
    state.layout.nodes.push(node('terminal-2', 'terminal', 600))
    commands = { [TERMINAL]: SERVER, 'terminal-2': { state: 'running', command: 'make' } }
    await open()
    const first = askToClose(PROJECT, [TERMINAL], 'close')
    const second = askToClose(PROJECT, ['terminal-2'], 'close')
    expect((await shown()).textContent).toContain('pnpm dev')
    await press('Keep it')
    expect(await first).toBe('keep')
    expect((await shown()).textContent).toContain('make')
    await press('Close terminal')
    expect(await second).toBe('close')
    expect(question()).toBeNull()
  })

  it('the close button pressed twice before main has answered: one question', async () => {
    commands[TERMINAL] = SERVER
    await open()
    const first = askToClose(PROJECT, [TERMINAL], 'close')
    const second = askToClose(PROJECT, [TERMINAL, 'note-1'], 'delete')
    expect(await first).toBe('keep')
    await shown()
    await press('Keep it')
    expect(await second).toBe('keep')
    expect(question()).toBeNull()
  })

  it('a gesture made while a question is open takes its place', async () => {
    commands[TERMINAL] = SERVER
    await open()
    const first = askToClose(PROJECT, [TERMINAL], 'close')
    await shown()
    const second = act(async () => askToClose(PROJECT, ['terminal-2'], 'undo'))
    expect(await first).toBe('keep')
    expect(await second).toBe('close')
    expect(question()).toBeNull()
  })

  it('the Canvas goes before main has answered: the Terminal stays, and no question comes later', async () => {
    commands[TERMINAL] = null
    const view = await open()
    const answer = askToClose(PROJECT, [TERMINAL], 'close')
    view.unmount()
    expect(await answer).toBe('keep')
  })

  it('the Canvas goes while the question is open: the Terminal stays', async () => {
    commands[TERMINAL] = SERVER
    const view = await open()
    await closeButton()
    await shown()
    view.unmount()
    await settle()
    expect(sent).toEqual([])
  })
})

describe('undo and redo that take a Terminal off the Canvas', () => {
  it('redo of a deletion to the Trash: it asks too', async () => {
    await open()
    await act(async () => trashRecorded(PROJECT, TERMINAL))
    await undoKey()
    await waitFor(() => expect(ids()).toContain(TERMINAL), WAIT)
    commands[TERMINAL] = SERVER
    await undoKey(true)
    await shown()
    await press('Keep it')
    await settle()
    expect([ids().includes(TERMINAL), historyOf(PROJECT).canRedo]).toEqual([true, true])
  })

  it('undo of a new Terminal: "Keep it" leaves the Terminal and the step, the next undo asks again, and after it the step below is undone', async () => {
    await open()
    await user({ op: 'move', id: 'note-1', x: -300, y: 0 })
    await newTerminal()
    commands.made = SERVER
    const step = historyOf(PROJECT).latest
    await undoKey()
    expect((await shown()).textContent).toContain('Undo takes it off the Canvas.')
    await press('Keep it')
    await settle()
    expect(ids()).toContain('made')
    expect([historyOf(PROJECT).size, historyOf(PROJECT).latest === step, historyOf(PROJECT).canRedo]).toEqual([2, true, false])

    await undoKey()
    await shown()
    await press('Close terminal')
    await waitFor(() => expect(ids()).not.toContain('made'), WAIT)
    await undoKey()
    await waitFor(() => expect(state.layout.nodes.find(({ id }) => id === 'note-1')?.x).toBe(0), WAIT)
  })

  it('two quick presses and "Keep it": one question, and the second press undoes nothing', async () => {
    await open()
    await user({ op: 'move', id: 'note-1', x: -300, y: 0 })
    await newTerminal()
    commands.made = SERVER
    await undoKey()
    void historyOf(PROJECT).undo()
    await shown()
    await press('Keep it')
    await settle()
    await settle()
    expect(question()).toBeNull()
    expect(historyOf(PROJECT).size).toBe(2)
  })

  it('redo of a close: it asks too, and "Keep it" leaves the step to be redone', async () => {
    await open()
    await closeButton()
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
    await undoKey()
    await waitFor(() => expect(ids()).toContain(TERMINAL), WAIT)
    commands[TERMINAL] = SERVER
    await undoKey(true)
    expect((await shown()).textContent).toContain('Redo takes it off the Canvas.')
    await press('Keep it')
    await settle()
    expect([ids().includes(TERMINAL), historyOf(PROJECT).canRedo]).toEqual([true, true])
    await undoKey(true)
    await shown()
    await press('Close terminal')
    await waitFor(() => expect(ids()).toEqual(['note-1']), WAIT)
  })

  it('nothing runs, and a step that brings a Terminal back: no question', async () => {
    await open()
    await newTerminal()
    await undoKey()
    await waitFor(() => expect(ids()).not.toContain('made'), WAIT)
    commands.made = SERVER
    await undoKey(true)
    await waitFor(() => expect(ids()).toContain('made'), WAIT)
    expect([asked, question()]).toEqual([1, null])
  })

  it('the Terminal is closed on another screen while the question is open: the step is skipped, and a toast says so', async () => {
    await open()
    await newTerminal()
    commands.made = SERVER
    await undoKey()
    await shown()
    sent = []
    await act(async () => apply({ op: 'remove', id: 'made' }, 'other-screen'))
    await waitFor(() => expect(toastTexts()).toEqual(['Not undone: this Node was changed on another screen']), WAIT)
    expect([question(), sent, historyOf(PROJECT).size]).toEqual([null, [], 0])
    expect(screenId()).not.toBe('other-screen')
  })
})

describe('Delete of a selection with a Terminal', () => {
  it('"Keep it" deletes nothing of the selection; "Close terminal" deletes it all', async () => {
    commands[TERMINAL] = SERVER
    await open()
    await act(async () => void fireEvent.click(document.querySelector('.react-flow__node[data-id="note-1"]')!))
    const add = navigator.userAgent.includes('Mac') ? 'Meta' : 'Control'
    await act(async () => void fireEvent.keyDown(document, { key: add }))
    await act(async () => void fireEvent.click(document.querySelector(`.react-flow__node[data-id="${TERMINAL}"]`)!))
    await act(async () => void fireEvent.keyUp(document, { key: add }))
    const del = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Delete' })))
    await del()
    await shown()
    await press('Keep it')
    await settle()
    expect(ids()).toEqual(['note-1', TERMINAL])
    await del()
    await shown()
    await press('Close terminal')
    await waitFor(() => expect(ids()).toEqual([]), WAIT)
  })
})
