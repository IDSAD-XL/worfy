// The "Fix" button in the header of a Terminal Node (src/renderer/canvas/nodes/TerminalNode.tsx),
// over the real renderer IPC client and a fake preload: it is there only while main says so, a press
// shows "Fixing…" and calls `terminalAi.fix.run`, the answer takes it away and gives the focus to the
// terminal, a refusal shows its reason in an error toast (toast/toasts.ts), and `terminalAi.fix.changed`
// hides the button.
//
// xterm.js does not run in jsdom: the Terminal here is a fake that counts its focus. The look in both
// themes and the real shell are checked against the built app (test/e2e/terminal-ai-fix.spec.ts).
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlow, type NodeTypes } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { TerminalAiFixState } from '../../src/shared/ipc/terminal-ai-fix'

const PROJECT = 'alpha-0000000a'
const NODE = 'terminal-node-1'

/** The focus calls of the terminal, the key handler the Node set on it, and whether main has the Command request panel available. */
const focused = vi.hoisted(() => ({ count: 0, panel: false, key: undefined as ((event: KeyboardEvent) => boolean) | undefined }))

vi.mock('@xterm/xterm', () => {
  class Terminal {
    cols = 80
    readonly parser = { registerOscHandler: () => ({ dispose: () => undefined }) }
    rows = 24
    options: Record<string, unknown> = {}
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      focused.key = handler
    }
    loadAddon() {}
    open() {}
    resize() {}
    write() {}
    focus() {
      focused.count++
    }
    dispose() {}
    onData() {
      return { dispose: () => undefined }
    }
    onResize() {
      return { dispose: () => undefined }
    }
  }
  return { Terminal }
})
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    proposeDimensions() {
      return undefined
    }
  },
}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('../../src/renderer/projects/useProjects', () => ({
  useProjects: () => undefined,
  activeProject: () => ({ id: PROJECT }),
}))
vi.mock('../../src/renderer/canvas/useLayout', () => ({ useLayoutOps: () => ({ apply: vi.fn() }) }))
vi.mock('../../src/renderer/canvas/NodeResizeClamp', () => ({ NodeResizeClamp: () => null }))

const { default: TerminalNode } = await import('../../src/renderer/canvas/nodes/TerminalNode')
const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
const { resetToasts } = await import('../../src/renderer/toast/toasts')

interface Call {
  channel: string
  input: unknown
  answer: (result: IpcResult<unknown>) => void
}

interface FakeMain {
  calls: Call[]
  /** Fires `terminalAi.fix.changed`, as main does after a change. */
  changed: (state: TerminalAiFixState & { nodeId?: string }) => void
}

/** The preload: the calls of the shell are answered at once, every other call waits for the test. */
function preload(): FakeMain {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  const main: FakeMain = {
    calls: [],
    changed: (state) => {
      for (const { channel, handler } of handlers.values()) if (channel === 'terminalAi.fix.changed') handler({ projectId: PROJECT, nodeId: NODE, ...state })
    },
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) =>
      new Promise((resolve) => {
        if (channel === 'terminal.open') resolve({ ok: true, value: { replay: '', end: 0, shell: 'zsh', pid: 42, exited: null } })
        else if (channel === 'terminal.input' || channel === 'terminal.resize' || channel === 'terminal.takeSize') resolve({ ok: true, value: undefined })
        else if (channel === 'terminalAi.request.state') resolve({ ok: true, value: { available: focused.panel, busy: false } })
        else main.calls.push({ channel, input, answer: resolve })
      }),
    on: (channel, handler) => {
      handlers.set(++next, { channel, handler })
      return next
    },
    off: (subscription) => {
      handlers.delete(subscription)
    },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

beforeEach(() => {
  focused.count = 0
  focused.panel = false
  resetToasts()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const callsOf = (main: FakeMain, channel: string): Call[] => main.calls.filter((call) => call.channel === channel)

const answer = (call: Call | undefined, result: IpcResult<unknown>) =>
  act(async () => {
    if (call === undefined) throw new Error('no such call')
    call.answer(result)
  })

const nodeProps = { id: NODE, data: { node: { id: NODE, kind: 'terminal', locked: false } }, selected: false } as unknown as Parameters<typeof TerminalNode>[0]
const NODE_TYPES = { terminal: TerminalNode as unknown as NodeTypes[string] }

/** The Node in a real React Flow, whose wrapper takes the focus of a click on the title or a note. */
function onCanvas() {
  const { data, id } = nodeProps
  return <ReactFlow nodes={[{ id, type: 'terminal', data, position: { x: 0, y: 0 }, width: 560, height: 340 }]} nodeTypes={NODE_TYPES} />
}
/** What a click on `text` does to the focus: it goes to the wrapper of the Node. */
function clickOn(element: Element): HTMLElement {
  const wrapper = element.closest<HTMLElement>('.react-flow__node')
  if (wrapper === null) throw new Error('no wrapper of React Flow around the Node')
  act(() => wrapper.focus())
  expect(document.activeElement).toBe(wrapper)
  return wrapper
}

/** A Terminal Node whose Fix state main answered with `state`. */
async function terminalNode(state: TerminalAiFixState, node = <TerminalNode {...nodeProps} />) {
  const main = preload()
  render(
    <>
      {node}
      <ToastRegion projectId={PROJECT} />
    </>,
  )
  expect(callsOf(main, 'terminalAi.fix.state').map((call) => call.input)).toEqual([{ projectId: PROJECT, nodeId: NODE }])
  await answer(callsOf(main, 'terminalAi.fix.state')[0], { ok: true, value: state })
  return main
}

const fixButton = () => screen.queryByRole('button', { name: /^Fix/ })

describe('the Fix button of a Terminal Node', () => {
  it('is in the header while main says Fix is available, and not otherwise', async () => {
    const main = await terminalNode({ available: false })
    expect(fixButton()).toBeNull()
    act(() => main.changed({ available: true }))
    const button = screen.getByRole('button', { name: 'Fix' })
    // In the header, beside the title.
    expect(button.closest('.w-terminal__header')).not.toBeNull()
    // An event about another Terminal changes nothing.
    act(() => main.changed({ available: false, nodeId: 'another-node' }))
    expect(fixButton()).not.toBeNull()
  })

  it('a press shows "Fixing…" and calls the channel; the answer takes the button away and gives the focus to the terminal', async () => {
    const main = await terminalNode({ available: true })
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    expect(callsOf(main, 'terminalAi.fix.run').map((call) => call.input)).toEqual([{ projectId: PROJECT, nodeId: NODE }])
    const pending = screen.getByRole('button', { name: 'Fixing…' })
    expect(pending).toHaveProperty('disabled', true)
    // A second press while it waits asks nothing more.
    fireEvent.click(pending)
    expect(callsOf(main, 'terminalAi.fix.run')).toHaveLength(1)
    // main takes the button away as the answer lands, before the call returns: "Fixing…" stays till then.
    act(() => main.changed({ available: false }))
    expect(screen.getByRole('button', { name: 'Fixing…' })).not.toBeNull()
    const focusBefore = focused.count
    await answer(callsOf(main, 'terminalAi.fix.run')[0], { ok: true, value: { ok: true } })
    expect(fixButton()).toBeNull()
    expect(focused.count).toBe(focusBefore + 1)
    expect(screen.queryByTestId('terminal-fix-refused')).toBeNull()
  })

  describe('where the focus goes when the answer comes', () => {
    const elsewhere: HTMLTextAreaElement[] = []
    /** A field somewhere else in the window, the input of another Session, with the focus in it. */
    const typeElsewhere = (): HTMLTextAreaElement => {
      const field = document.createElement('textarea')
      elsewhere.push(field)
      document.body.append(field)
      act(() => field.focus())
      expect(document.activeElement).toBe(field)
      return field
    }
    afterEach(() => {
      for (const field of elsewhere.splice(0)) field.remove()
    })
    const answered = (main: FakeMain) => answer(callsOf(main, 'terminalAi.fix.run')[0], { ok: true, value: { ok: true } })

    it('the user went on to another field: it stays there', async () => {
      const main = await terminalNode({ available: true })
      fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
      const field = typeElsewhere()
      const before = focused.count
      await answered(main)
      expect(focused.count).toBe(before)
      expect(document.activeElement).toBe(field)
    })

    it('on the Fix button, or on nothing: to the terminal', async () => {
      const main = await terminalNode({ available: true })
      const button = screen.getByRole('button', { name: 'Fix' })
      act(() => button.focus())
      fireEvent.click(button)
      expect(document.activeElement).toBe(button)
      const before = focused.count
      await answered(main)
      expect(focused.count).toBe(before + 1)

      act(() => main.changed({ available: true }))
      expect(document.activeElement).toBe(document.body)
      fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
      await answer(callsOf(main, 'terminalAi.fix.run')[1], { ok: true, value: { ok: true } })
      expect(focused.count).toBe(before + 2)
    })

    it('on the wrapper of this Node, after a click on its title: to the terminal', async () => {
      const main = await terminalNode({ available: true }, onCanvas())
      fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
      clickOn(screen.getByText('Terminal'))
      const before = focused.count
      await answered(main)
      expect(focused.count).toBe(before + 1)
    })

    it('in the field of this Terminal\'s own panel, where it was at the press: it stays there', async () => {
      focused.panel = true
      const main = await terminalNode({ available: true })
      act(() => void focused.key?.(new KeyboardEvent('keydown', { cancelable: true, key: 'i', code: 'KeyI', metaKey: true })))
      const field = screen.getByRole('textbox', { name: 'Describe the command' })
      expect(document.activeElement).toBe(field)
      fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
      const before = focused.count
      await answered(main)
      expect(focused.count).toBe(before)
      expect(document.activeElement).toBe(field)
      fireEvent.keyDown(field, { key: 'Escape' })
    })

    it('a press keeps the focus in this Terminal, and takes it from a field outside: nothing typed on there ends up in the line', async () => {
      await terminalNode({ available: true })
      const button = screen.getByRole('button', { name: 'Fix' })
      // fireEvent answers false when the default, the focus going to the button, was prevented.
      typeElsewhere()
      expect(fireEvent.mouseDown(button)).toBe(true)
      act(() => screen.getByRole('button', { name: 'Close terminal' }).focus())
      expect(fireEvent.mouseDown(button)).toBe(false)
    })
  })

  it('a refusal shows its reason in an error toast of the window that stays; the button stays; the next press takes the toast down', async () => {
    const main = await terminalNode({ available: true })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    await answer(callsOf(main, 'terminalAi.fix.run')[0], { ok: true, value: { ok: false, message: 'Limits reached until 14:20' } })
    const toast = screen.getByTestId('terminal-fix-refused')
    expect(toast.textContent).toMatch(/^Fix in Terminal.*: Limits reached until 14:20$/)
    // Not in the header of the Terminal: in the alert region of the window's notifications.
    expect(toast.closest('.w-terminal__header')).toBeNull()
    expect(toast.closest('[role="alert"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Fix' })).not.toBeNull()
    act(() => vi.advanceTimersByTime(60_000))
    expect(screen.queryByTestId('terminal-fix-refused')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    expect(screen.queryByTestId('terminal-fix-refused')).toBeNull()
    // A second refusal: one toast again, not two.
    await answer(callsOf(main, 'terminalAi.fix.run')[1], { ok: true, value: { ok: false, message: 'Limits reached until 03:25', until: new Date(2026, 9, 14, 8, 5).getTime() } })
    expect(screen.getAllByTestId('terminal-fix-refused')).toHaveLength(1)
    // By the clock of this window (worfy-polish ticket 610).
    expect(screen.getByTestId('terminal-fix-refused').textContent).toMatch(/: Limits reached until Oct 14, 08:05$/)
  })

  it('a refusal of the Limits leaves the window at their reset (worfy-polish ticket 615)', async () => {
    const main = await terminalNode({ available: true })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    await answer(callsOf(main, 'terminalAi.fix.run')[0], { ok: true, value: { ok: false, message: 'Limits reached until 14:20', until: Date.now() + 30 * 60_000 } })
    act(() => void vi.advanceTimersByTime(30 * 60_000 - 1))
    expect(screen.queryByTestId('terminal-fix-refused')).not.toBeNull()
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.queryByTestId('terminal-fix-refused')).toBeNull()
    // By this clock the reset is over already, by that of the Terminal's Machine it is not: the press gets its answer all the same.
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    await answer(callsOf(main, 'terminalAi.fix.run')[1], { ok: true, value: { ok: false, message: 'Limits reached until 14:20', until: Date.now() - 60_000 } })
    act(() => void vi.advanceTimersByTime(60_000))
    expect(screen.queryByTestId('terminal-fix-refused')).not.toBeNull()
  })

  it('an error of the channel shows the handler\'s own reason', async () => {
    const main = await terminalNode({ available: true })
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    await answer(callsOf(main, 'terminalAi.fix.run')[0], { ok: false, error: 'terminalAi.fix.run failed: something broke' })
    expect(screen.getByTestId('terminal-fix-refused').textContent).toMatch(/: something broke$/)
  })

  it('`terminalAi.fix.changed` with available false hides the button', async () => {
    const main = await terminalNode({ available: true })
    expect(fixButton()).not.toBeNull()
    act(() => main.changed({ available: false }))
    expect(fixButton()).toBeNull()
    act(() => main.changed({ available: true }))
    expect(fixButton()).not.toBeNull()
  })
})
