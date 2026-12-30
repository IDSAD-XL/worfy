// The Command request panel of a Terminal Node (src/renderer/canvas/nodes/TerminalAiRequest.tsx and
// its key in TerminalNode.tsx), over the real renderer IPC client and a fake preload: ⌘I opens the
// panel only where main says it is available, Ctrl+I and ⌘I elsewhere go to xterm.js, Esc closes,
// a busy Terminal sends nothing, and the answer closes the panel and gives the focus back.
//
// xterm.js does not draw in jsdom: the Terminal here is a fake that keeps the key handler the Node
// gives it, the way xterm.js asks it about every key. Its buffer and its parser are those of a real
// xterm.js that draws nothing, so the line the panel sends is read off a real buffer
// (src/renderer/canvas/nodes/terminal-line.ts, tested on its own below). The look in both themes, the
// place of the panel and the real keys are checked against the built app
// (test/e2e/terminal-ai-request.spec.ts).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlow, type NodeTypes } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { TerminalAiRequestState } from '../../src/shared/ipc/terminal-ai-request'
import type { Layout } from '../../src/shared/layout/types'
import { MAX_FIELD_CHARS } from '../../src/shared/terminal-ai/context'

const PROJECT = 'alpha-0000000a'
const NODE = 'terminal-node-1'

/** The xterm.js of the Node: what the Node set up on it, and what it was told. */
interface FakeXterm {
  keyHandler: ((event: KeyboardEvent) => boolean) | null
  focused: number
  /** Writes output as the shell would; resolves once xterm.js has parsed it. */
  output: (data: string) => Promise<void>
}
const xterms = vi.hoisted(() => [] as FakeXterm[])

vi.mock('@xterm/xterm', async () => {
  const real = await vi.importActual<typeof import('@xterm/xterm')>('@xterm/xterm')
  class Terminal {
    readonly core = new real.Terminal({ cols: 80, rows: 24, allowProposedApi: true })
    readonly fake: FakeXterm = { keyHandler: null, focused: 0, output: (data) => new Promise((resolve) => this.core.write(data, resolve)) }
    rows = 24
    options: Record<string, unknown> = {}
    readonly parser = this.core.parser
    readonly buffer = this.core.buffer
    get cols() {
      return this.core.cols
    }
    constructor() {
      xterms.push(this.fake)
    }
    registerMarker(offset?: number) {
      return this.core.registerMarker(offset)
    }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      this.fake.keyHandler = handler
    }
    loadAddon() {}
    open() {}
    resize() {}
    write() {}
    focus() {
      this.fake.focused++
    }
    dispose() {
      this.core.dispose()
    }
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
const { FocusTileContext } = await import('../../src/renderer/focus/focus-tile')
// The Node's own `useLayoutOps` is replaced above; the Layouts main sends go through the real module.
const { acceptLayoutState } = await vi.importActual<typeof import('../../src/renderer/canvas/useLayout')>('../../src/renderer/canvas/useLayout')
const { dropRequestDraft, requestDraftKey } = await import('../../src/renderer/canvas/nodes/terminal-request-draft')

interface Call {
  channel: string
  input: unknown
  answer: (result: IpcResult<unknown>) => void
}

interface FakeMain {
  calls: Call[]
  /** The pid of the shell `terminal.open` answers with: another one after a Restart. */
  pid: number
  /** Fires `terminal.started`: the Terminal has another shell. */
  restarted: (pid: number) => void
  /** Fires `terminal.exit`. */
  exited: () => void
  /** Fires `terminalAi.request.changed`, as main does after a change. */
  changed: (state: TerminalAiRequestState & { nodeId?: string }) => void
}

/** The preload: `terminal.open` and `terminal.input` are answered at once, every other call waits for the test. */
function preload(): FakeMain {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  const fire = (channel: string, payload: unknown) => {
    for (const each of [...handlers.values()]) if (each.channel === channel) each.handler(payload)
  }
  const main: FakeMain = {
    calls: [],
    pid: 42,
    restarted: (pid) => {
      main.pid = pid
      fire('terminal.started', { projectId: PROJECT, nodeId: NODE, pid })
    },
    exited: () => fire('terminal.exit', { projectId: PROJECT, nodeId: NODE, exitCode: 0 }),
    changed: (state) => {
      for (const { channel, handler } of handlers.values()) if (channel === 'terminalAi.request.changed') handler({ projectId: PROJECT, nodeId: NODE, ...state })
    },
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) =>
      new Promise((resolve) => {
        if (channel === 'terminal.open') resolve({ ok: true, value: { replay: '', end: 0, shell: 'zsh', pid: main.pid, exited: null } })
        else if (channel === 'terminal.input' || channel === 'terminal.resize' || channel === 'terminal.takeSize') resolve({ ok: true, value: undefined })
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
  xterms.length = 0
  for (const view of ['canvas', 'tile'] as const) dropRequestDraft(requestDraftKey(view, PROJECT, NODE))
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

const elsewhere: HTMLTextAreaElement[] = []

afterEach(() => {
  for (const field of elsewhere.splice(0)) field.remove()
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

/** A Terminal Node whose panel state main answered with `state`. */
async function terminalNode(state: TerminalAiRequestState, node = <TerminalNode {...nodeProps} />) {
  const main = preload()
  render(node)
  await answer(callsOf(main, 'terminalAi.request.state')[0], { ok: true, value: state })
  const xterm = xterms.at(-1)
  if (xterm?.keyHandler === null || xterm === undefined) throw new Error('the Node set no key handler on xterm.js')
  expect(callsOf(main, 'terminalAi.request.state')[0]?.input).toEqual({ projectId: PROJECT, nodeId: NODE })
  /** Presses a key in the terminal: true when xterm.js gets it. */
  const press = (init: KeyboardEventInit) => {
    let toXterm = true
    act(() => {
      for (const type of ['keydown', 'keyup'] as const) {
        const got = xterm.keyHandler?.(new KeyboardEvent(type, { cancelable: true, ...init })) ?? true
        if (type === 'keydown') toXterm = got
      }
    })
    return toXterm
  }
  return { main, xterm, press }
}

const META_I: KeyboardEventInit = { key: 'i', code: 'KeyI', metaKey: true }
const CTRL_I: KeyboardEventInit = { key: 'i', code: 'KeyI', ctrlKey: true }
const panel = () => screen.queryByRole('dialog', { name: 'Command request' })

describe('⌘I in a Terminal Node', () => {
  it('opens the panel where it is available: xterm.js does not get the key, the field has the focus and a name', async () => {
    const { press } = await terminalNode({ available: true, busy: false })
    expect(panel()).toBeNull()
    expect(press(META_I)).toBe(false)
    expect(panel()).not.toBeNull()
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    expect(document.activeElement).toBe(field)
  })

  it('⌘I over the open panel takes the focus into its field, and the words stay', async () => {
    const { press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: 'list big files' } })
    typeElsewhere()
    for (let time = 0; time < 2; time++) {
      act(() => (document.activeElement as HTMLElement).blur())
      press(META_I)
      expect(document.activeElement).toBe(wordsField())
    }
    expect(wordsField().value).toBe('list big files')
  })

  it('Ctrl+I is not ⌘I: it goes to xterm.js (Tab of the shell), no panel', async () => {
    const { press } = await terminalNode({ available: true, busy: false })
    expect(press(CTRL_I)).toBe(true)
    expect(press({ ...META_I, ctrlKey: true })).toBe(true)
    expect(press({ ...META_I, altKey: true })).toBe(true)
    expect(press({ key: 'i', code: 'KeyI' })).toBe(true)
    expect(panel()).toBeNull()
  })

  it('where it is not available, ⌘I goes to xterm.js and no panel opens; a change from main makes it available', async () => {
    const { main, press } = await terminalNode({ available: false, busy: false })
    expect(press(META_I)).toBe(true)
    expect(panel()).toBeNull()

    act(() => main.changed({ available: true, busy: false }))
    expect(press(META_I)).toBe(false)
    expect(panel()).not.toBeNull()
    // The zsh left: the panel goes with it, and ⌘I goes to the shell again.
    act(() => main.changed({ available: false, busy: false }))
    expect(panel()).toBeNull()
    expect(press(META_I)).toBe(true)
    // A new zsh connects: the panel does not come back by itself.
    act(() => main.changed({ available: true, busy: false }))
    expect(panel()).toBeNull()
  })

  it('a change for another Terminal leaves this one as it is', async () => {
    const { main, press } = await terminalNode({ available: false, busy: false })
    act(() => main.changed({ available: true, busy: false, nodeId: 'another-node' }))
    expect(press(META_I)).toBe(true)
  })

  it('⌘⇧I and ⌘ with another key are not it; the physical key I opens it in another keyboard layout too', async () => {
    const { press } = await terminalNode({ available: true, busy: false })
    expect(press({ ...META_I, key: 'I', shiftKey: true })).toBe(true)
    expect(press({ key: 'k', code: 'KeyK', metaKey: true })).toBe(true)
    expect(panel()).toBeNull()
    expect(press({ key: 'ш', code: 'KeyI', metaKey: true })).toBe(false)
    expect(panel()).not.toBeNull()
  })
})

describe('the panel', () => {
  it('Esc closes it and gives the focus back to the terminal; nothing is sent', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'list big files' } })
    const focusedBefore = xterm.focused
    // Not the Esc that drops what an input method was writing (worfy-polish ticket 530).
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(panel()).not.toBeNull()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(xterm.focused).toBe(focusedBefore + 1)
    expect(callsOf(main, 'terminalAi.request')).toHaveLength(0)
  })

  it('Enter sends the words; the answer closes the panel and gives the focus back to the terminal', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: '  list big files ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    const [request] = callsOf(main, 'terminalAi.request')
    // No prompt on the screen: no line.
    expect(request?.input).toEqual({ projectId: PROJECT, nodeId: NODE, text: 'list big files', line: '' })
    expect(screen.getByRole('status').textContent).toBe('Asking Claude…')
    const focusedBefore = xterm.focused
    await answer(request, { ok: true, value: { ok: true } })
    expect(panel()).toBeNull()
    expect(xterm.focused).toBe(focusedBefore + 1)
  })

  it('busy: says "Terminal is busy" and sends nothing', async () => {
    const { main, press } = await terminalNode({ available: true, busy: true })
    press(META_I)
    expect(screen.getByRole('status').textContent).toBe('Terminal is busy')
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'list big files' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')).toHaveLength(0)
    expect(panel()).not.toBeNull()
    // The command ended: the same Enter sends now.
    act(() => main.changed({ available: true, busy: false }))
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')).toHaveLength(1)
  })

  it('a refusal of the Limits stays in the panel, which stays open', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'list big files' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await answer(callsOf(main, 'terminalAi.request')[0], { ok: true, value: { ok: false, message: 'Limits reached until 14:20' } })
    expect(panel()).not.toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Limits reached until 14:20')
    // The moment beside the words of the Terminal's Machine: this window writes it by its own clock (worfy-polish ticket 610).
    fireEvent.keyDown(field, { key: 'Enter' })
    await answer(callsOf(main, 'terminalAi.request')[1], { ok: true, value: { ok: false, message: 'Limits reached until 03:20', until: new Date(2026, 9, 14, 8, 5).getTime() } })
    expect(screen.getByRole('status').textContent).toBe('Limits reached until Oct 14, 08:05')
    // A failure of the call itself is shown without the channel's name.
    fireEvent.keyDown(field, { key: 'Enter' })
    await answer(callsOf(main, 'terminalAi.request')[2], { ok: false, error: 'terminalAi.request failed: the Terminal has no zsh connected to Terminal AI' })
    expect(screen.getByRole('status').textContent).toBe('the Terminal has no zsh connected to Terminal AI')
  })

  it('Esc while the request waits cancels it in main', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'list big files' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(callsOf(main, 'terminalAi.request.cancel').map((call) => call.input)).toEqual([{ projectId: PROJECT, nodeId: NODE }])
  })
})

/** A field somewhere else in the window, the input of another Session, with the focus in it. */
function typeElsewhere(): HTMLTextAreaElement {
  const field = document.createElement('textarea')
  elsewhere.push(field)
  document.body.append(field)
  act(() => field.focus())
  expect(document.activeElement).toBe(field)
  return field
}

const wordsField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Describe the command' })
const OK: IpcResult<unknown> = { ok: true, value: { ok: true } }
const CANCELLED: IpcResult<unknown> = { ok: true, value: { ok: false, message: 'Cancelled' } }

/** Opens the panel and asks for `words`. */
function ask(press: (init: KeyboardEventInit) => boolean, words: string): void {
  press(META_I)
  fireEvent.change(wordsField(), { target: { value: words } })
  fireEvent.keyDown(wordsField(), { key: 'Enter' })
}

describe('where the focus goes when the answer comes', () => {
  it('the user went on to another field: it stays there, and the panel closes', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    ask(press, 'list big files')
    const field = typeElsewhere()
    const before = xterm.focused
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    expect(panel()).toBeNull()
    expect(xterm.focused).toBe(before)
    expect(document.activeElement).toBe(field)
  })

  it('on nothing: to the terminal', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    ask(press, 'list big files')
    act(() => wordsField().blur())
    expect(document.activeElement).toBe(document.body)
    const before = xterm.focused
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    expect(xterm.focused).toBe(before + 1)
  })

  it('on the wrapper of this Node, after a click on its title or on "Asking Claude…": to the terminal', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false }, onCanvas())
    ask(press, 'list big files')
    clickOn(screen.getByText('Asking Claude…'))
    const before = xterm.focused
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    expect(panel()).toBeNull()
    expect(xterm.focused).toBe(before + 1)
  })

  it('on the wrapper of another Node: it stays there', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false }, onCanvas())
    ask(press, 'list big files')
    const other = document.createElement('div')
    other.className = 'react-flow__node'
    other.tabIndex = 0
    document.body.append(other)
    act(() => other.focus())
    const before = xterm.focused
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    expect(xterm.focused).toBe(before)
    other.remove()
  })

  it('in the panel of another Terminal: it stays there', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    ask(press, 'list big files')
    // Another Terminal's panel, by its class: only this Terminal's own counts.
    const other = document.createElement('div')
    other.className = 'w-terminal-request'
    const field = typeElsewhere()
    document.body.append(other)
    other.append(field)
    act(() => field.focus())
    const before = xterm.focused
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    expect(xterm.focused).toBe(before)
    other.remove()
  })
})

describe('a command that starts while the request waits', () => {
  it('the panel says "Cancelled", beside "Terminal is busy" while the command runs, and keeps the words', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    ask(press, 'list big files')
    act(() => main.changed({ available: true, busy: true }))
    await answer(callsOf(main, 'terminalAi.request')[0], CANCELLED)
    expect(screen.getByRole('status').textContent).toBe('Cancelled. Terminal is busy')
    act(() => main.changed({ available: true, busy: false }))
    expect(screen.getByRole('status').textContent).toBe('Cancelled')
    expect(wordsField().value).toBe('list big files')
    // The same words again: a new request.
    fireEvent.keyDown(wordsField(), { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')).toHaveLength(2)
  })
})

describe('the Node leaves the visible part of the Canvas and comes back (onlyRenderVisibleElements)', () => {
  const WORDS = 'list files over 100 MB changed this week'
  /** The Node mounted again over the same main, and what main answers about the panel. */
  async function back(main: FakeMain, view: 'canvas' | 'tile' = 'canvas', available = true) {
    render(
      <FocusTileContext.Provider value={view === 'tile'}>
        <TerminalNode {...nodeProps} />
      </FocusTileContext.Provider>,
    )
    await answer(callsOf(main, 'terminalAi.request.state').at(-1), { ok: true, value: { available, busy: false } })
  }

  it('the panel is open with the words; the request that waited is cancelled, and the panel says so', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    ask(press, WORDS)
    cleanup()
    expect(callsOf(main, 'terminalAi.request.cancel').map((call) => call.input)).toEqual([{ projectId: PROJECT, nodeId: NODE }])
    await answer(callsOf(main, 'terminalAi.request')[0], CANCELLED)
    await back(main)
    expect(wordsField().value).toBe(WORDS)
    expect(screen.getByRole('status').textContent).toBe('Cancelled')
    expect(callsOf(main, 'terminalAi.request')).toHaveLength(1)
    fireEvent.keyDown(wordsField(), { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')[1]?.input).toMatchObject({ text: WORDS })
  })

  // worfy-polish ticket 615.
  describe('a refusal of the Limits', () => {
    const HINT = 'The command goes into the line; it does not run. Esc closes.'
    const MINUTE = 60_000
    const note = () => screen.getByRole('status').textContent
    const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
    /** The panel with the refusal in it, which ends in an hour. */
    async function refused(): Promise<FakeMain> {
      const { main, press } = await terminalNode({ available: true, busy: false })
      vi.useFakeTimers()
      onTestFinished(() => void vi.useRealTimers())
      ask(press, WORDS)
      await answer(callsOf(main, 'terminalAi.request')[0], { ok: true, value: { ok: false, message: 'Limits reached until 14:20', until: Date.now() + 60 * MINUTE } })
      expect(note()).toMatch(/^Limits reached until /)
      return main
    }

    it('leaves the panel at their reset, and the words stay', async () => {
      await refused()
      later(60 * MINUTE - 1)
      expect(note()).toMatch(/^Limits reached until /)
      later(1)
      expect([note(), wordsField().value]).toEqual([HINT, WORDS])
    })

    it('is gone within a minute after a sleep of the computer over the reset', async () => {
      await refused()
      vi.setSystemTime(Date.now() + 8 * 60 * MINUTE)
      later(MINUTE)
      expect(note()).toBe(HINT)
    })

    it('the note that came in its place stays, and no timer outlives the panel', async () => {
      const main = await refused()
      act(() => main.changed({ available: true, busy: true }))
      fireEvent.keyDown(wordsField(), { key: 'Enter' })
      act(() => main.changed({ available: true, busy: false }))
      later(61 * MINUTE)
      expect(note()).toBe('Terminal is busy')
      fireEvent.keyDown(wordsField(), { key: 'Enter' })
      await answer(callsOf(main, 'terminalAi.request')[1], { ok: true, value: { ok: false, message: 'Limits reached until 14:20', until: Date.now() + 60 * MINUTE } })
      const running = vi.getTimerCount()
      cleanup()
      expect(vi.getTimerCount()).toBeLessThan(running)
    })

    it('comes back with the panel until the reset, and not after it', async () => {
      const main = await refused()
      cleanup()
      later(59 * MINUTE)
      await back(main)
      expect(note()).toMatch(/^Limits reached until /)
      later(MINUTE)
      expect(note()).toBe(HINT)
    })

    it('that ended while the Node was away does not come back', async () => {
      const main = await refused()
      cleanup()
      later(61 * MINUTE)
      await back(main)
      expect([note(), wordsField().value]).toEqual([HINT, WORDS])
    })
  })

  it('words not sent yet come back without a note, and nothing is cancelled', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    cleanup()
    await back(main)
    expect(wordsField().value).toBe(WORDS)
    expect(screen.getByRole('status').textContent).toBe('The command goes into the line; it does not run. Esc closes.')
    expect(callsOf(main, 'terminalAi.request.cancel')).toHaveLength(0)
  })

  it('the panel that comes back leaves the focus where it is; ⌘I in the terminal takes it into the field', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    cleanup()
    const field = typeElsewhere()
    await back(main)
    expect(panel()).not.toBeNull()
    expect(document.activeElement).toBe(field)
    act(() => void xterms.at(-1)?.keyHandler?.(new KeyboardEvent('keydown', { cancelable: true, ...META_I })))
    expect(document.activeElement).toBe(wordsField())
    expect(wordsField().value).toBe(WORDS)
  })

  /** The panel is not there after the Node comes back, and ⌘I opens an empty one. */
  async function expectNoWords(main: FakeMain) {
    await back(main)
    expect(panel()).toBeNull()
    act(() => void xterms.at(-1)?.keyHandler?.(new KeyboardEvent('keydown', { cancelable: true, ...META_I })))
    expect(wordsField().value).toBe('')
  }

  it('after Esc the words are gone', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    fireEvent.keyDown(wordsField(), { key: 'Escape' })
    cleanup()
    await expectNoWords(main)
  })

  it('after the answer the words are gone, also when it lands as the Node leaves', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    ask(press, WORDS)
    await answer(callsOf(main, 'terminalAi.request')[0], OK)
    cleanup()
    await expectNoWords(main)
    cleanup()
    dropRequestDraft(requestDraftKey('canvas', PROJECT, NODE))

    await back(main)
    act(() => void xterms.at(-1)?.keyHandler?.(new KeyboardEvent('keydown', { cancelable: true, ...META_I })))
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    fireEvent.keyDown(wordsField(), { key: 'Enter' })
    cleanup()
    await answer(callsOf(main, 'terminalAi.request')[1], OK)
    await expectNoWords(main)
  })

  it('after a Restart the words are gone: with the Node off the screen, and with the Node on it', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    cleanup()
    main.pid = 43
    await expectNoWords(main)

    fireEvent.change(wordsField(), { target: { value: WORDS } })
    act(() => main.exited())
    await act(async () => main.restarted(44))
    expect(panel()).toBeNull()
    cleanup()
    await expectNoWords(main)
  })

  it('Command request turned off while the Node was off the screen: turned on again, the panel does not open by itself', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    cleanup()
    await back(main, 'canvas', false)
    act(() => main.changed({ available: true, busy: false }))
    expect(panel()).toBeNull()
    cleanup()
    await expectNoWords(main)
  })

  it('a Node that leaves the Layout by any route takes its words along; another Node, and a Node still there, keep theirs', async () => {
    let revision = Date.now()
    /** main sends the Layout of a Project with these Nodes. */
    const layoutOf = (projectId: string, ...ids: string[]) => {
      revision += 1
      acceptLayoutState({ projectId, layout: { nodes: ids.map((id) => ({ id })) } as unknown as Layout, revision })
    }
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    cleanup()
    layoutOf(PROJECT, NODE, 'other')
    layoutOf(PROJECT, NODE)
    layoutOf('another-project', NODE)
    layoutOf('another-project')
    await back(main)
    expect(wordsField().value).toBe(WORDS)
    cleanup()
    layoutOf(PROJECT)
    await expectNoWords(main)
  })

  it('the tile of focus mode and the Canvas copy keep a panel each', async () => {
    const { main, press } = await terminalNode({ available: true, busy: false })
    press(META_I)
    fireEvent.change(wordsField(), { target: { value: WORDS } })
    // The Canvas copy stays mounted under the tile.
    await back(main, 'tile')
    expect(screen.getAllByRole('dialog', { name: 'Command request' })).toHaveLength(1)
    cleanup()
    await back(main, 'tile')
    expect(panel()).toBeNull()
    cleanup()
    await back(main, 'canvas')
    expect(wordsField().value).toBe(WORDS)
  })
})

/** The marks of the zsh integration (src/main/terminal/zsh/integration.zsh), with a nonce. */
const A = '\x1b]633;A;n0nce\x07'
const B = '\x1b]633;B;n0nce\x07'
const C = '\x1b]633;C;n0nce\x07'
const PROMPT = `${A}e2e% ${B}`
/** Grey as zsh draws `fg=8`, and back. */
const GREY = (text: string) => `\x1b[90m${text}\x1b[39m`
/** The cursor `n` cells left. */
const LEFT = (n: number) => `\x1b[${n}D`

describe('the line the panel sends', () => {
  it('is what is typed after the prompt, as the Terminal reads it when Enter is pressed', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    await act(() => xterm.output(`${PROMPT}git status --short`))
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'only the changed files' } })
    // Read at Enter, not at ⌘I.
    await act(() => xterm.output(' -uno'))
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')[0]?.input).toEqual({ projectId: PROJECT, nodeId: NODE, text: 'only the changed files', line: 'git status --short -uno' })
  })

  it('a grey Suggestion after the line stays out of it', async () => {
    const { main, press, xterm } = await terminalNode({ available: true, busy: false })
    // zsh draws POSTDISPLAY after the line and puts the cursor back at the end of the line.
    await act(() => xterm.output(`${PROMPT}git st${GREY('atus --short')}${LEFT(12)}`))
    press(META_I)
    const field = screen.getByRole('textbox', { name: 'Describe the command' })
    fireEvent.change(field, { target: { value: 'what changed' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(callsOf(main, 'terminalAi.request')[0]?.input).toMatchObject({ line: 'git st' })
  })
})

describe('terminal-line: the line typed after the prompt, read off the buffer', async () => {
  const real = await vi.importActual<typeof import('@xterm/xterm')>('@xterm/xterm')
  const { watchTypedLine, lineWithinLimit, RIGHT_PROMPT_GAP } = await import('../../src/renderer/canvas/nodes/terminal-line')

  /** A terminal `cols` wide that drew `output`, and the line it reads. */
  async function lineAfter(output: string, cols = 40): Promise<string> {
    const terminal = new real.Terminal({ cols, rows: 10, allowProposedApi: true })
    const watch = watchTypedLine(terminal)
    await new Promise<void>((resolve) => terminal.write(output, resolve))
    const line = watch.line()
    watch.dispose()
    terminal.dispose()
    return line
  }

  it('without the prompt; empty when nothing is typed', async () => {
    expect(await lineAfter(`${PROMPT}git status --short`)).toBe('git status --short')
    expect(await lineAfter(PROMPT)).toBe('')
    // A prompt of several rows: the line starts at the mark, at the end of the last.
    expect(await lineAfter(`${A}~/work on main\r\ne2e% ${B}ls -la`)).toBe('ls -la')
  })

  it('no mark of a prompt, a command started, a new prompt: an empty line until the next mark', async () => {
    expect(await lineAfter('e2e% git status')).toBe('')
    expect(await lineAfter(`${PROMPT}sleep 5\r\n${C}output of it`)).toBe('')
    expect(await lineAfter(`${PROMPT}ls\r\n${C}a b\r\n${A}e2e% `)).toBe('')
    expect(await lineAfter(`${PROMPT}ls\r\n${C}a b\r\n${PROMPT}echo next`)).toBe('echo next')
  })

  it('a prompt on the alternate screen, left by a full-screen program that died: the line is read there', async () => {
    const dead = `${PROMPT}ssh far\r\n${C}\x1b[?1049h\x1b[Hfar away\r\n`
    expect(await lineAfter(`old text\r\n${dead}${PROMPT}git status`)).toBe('git status')
    // `reset` goes back to the normal screen: the next prompt is read there.
    expect(await lineAfter(`${dead}${PROMPT}reset\r\n${C}\x1b[?1049l${PROMPT}ls -la`)).toBe('ls -la')
  })

  it('a line longer than the row, wrapped onto the next rows, is one line', async () => {
    const long = `echo ${'x'.repeat(30)} ${'y'.repeat(20)}`
    expect(long.length + 'e2e% '.length).toBeGreaterThan(40)
    expect(await lineAfter(`${PROMPT}${long}`)).toBe(long)
    // As zsh draws it: the row full to its last cell, then a line feed of its own, so xterm.js does not mark the next row wrapped.
    const head = long.slice(0, 40 - 'e2e% '.length)
    expect(await lineAfter(`${PROMPT}${head}\r\n${long.slice(head.length)}`)).toBe(long)
    // A prompt that fills its row: the line starts on the next.
    expect(await lineAfter(`${A}${'p'.repeat(40)}${B}ls`)).toBe('ls')
    expect(await lineAfter(`${A}${'p'.repeat(40)}${B}\r\nls`)).toBe('ls')
    // The row under the line that is not wrapped from it (a list of completions) is not the line.
    expect(await lineAfter(`${PROMPT}git ch\r\ncheckout  cherry-pick\x1b[A\x1b[12G`)).toBe('git ch')
  })

  it('grey text after the line stays out: the Suggestion and a grey note; grey text typed before the cursor stays', async () => {
    expect(await lineAfter(`${PROMPT}git st${GREY('atus --short')}${LEFT(12)}`)).toBe('git st')
    expect(await lineAfter(`${PROMPT}ls${GREY('  Asking Claude…')}${LEFT(16)}`)).toBe('ls')
    // A Suggestion that wraps onto the next row; the cursor back after `echo`.
    expect(await lineAfter(`${PROMPT}echo${GREY(' ' + 'z'.repeat(40))}\x1b[A\x1b[10G`)).toBe('echo')
    // Highlighting of the user's that paints typed text grey: the cursor is after it, so it is typed.
    expect(await lineAfter(`${PROMPT}${GREY('# note')}`)).toBe('# note')
  })

  it('a right prompt at the edge of the row stays out; text typed with spaces stays in', async () => {
    // zsh draws RPROMPT at the edge, `indent` cells from it, and puts the cursor back after the line.
    const right = (typed: string, rprompt: string, indent = 1, cols = 40) => `${PROMPT}${typed}\x1b[${cols - indent - rprompt.length + 1}G${rprompt}\x1b[${'e2e% '.length + typed.length + 1}G`
    expect(await lineAfter(right('git log', '[main] 14:20'))).toBe('git log')
    expect(await lineAfter(right('git log', '%', 0))).toBe('git log')
    // The cursor moved left into the line: the text right of it is still typed.
    expect(await lineAfter(`${right('git log --oneline', 'rp')}${LEFT(10)}`)).toBe('git log --oneline')
    // Text after a gap that does not reach the edge is typed.
    expect(await lineAfter(`${PROMPT}echo a${' '.repeat(RIGHT_PROMPT_GAP + 2)}b`)).toBe(`echo a${' '.repeat(RIGHT_PROMPT_GAP + 2)}b`)
    // A gap shorter than RIGHT_PROMPT_GAP up to the edge is typed too.
    const typed = `echo ${'w'.repeat(24)}${' '.repeat(RIGHT_PROMPT_GAP - 1)}e`
    expect(typed.length + 'e2e% '.length).toBe(39)
    expect(await lineAfter(`${PROMPT}${typed}`)).toBe(typed)
    // A gap at the edge, but the line wraps on: typed.
    const wrapped = `echo a${' '.repeat(28)}b${'c'.repeat(10)}`
    expect(await lineAfter(`${PROMPT}${wrapped}`)).toBe(wrapped)
  })

  it('a line with a space at its start keeps it: the context drops such a line (prepareContext)', async () => {
    expect(await lineAfter(`${PROMPT} export TOKEN=abc`)).toBe(' export TOKEN=abc')
  })

  it('a line on the screen longer than the channel takes comes cut to it', async () => {
    const line = `echo ${Array.from({ length: 250 }, () => 'w'.repeat(9)).join(' ')}`
    expect(line.length).toBeGreaterThan(MAX_FIELD_CHARS)
    const read = await lineAfter(`${PROMPT}${line}`, 200)
    expect(read.length).toBeLessThanOrEqual(MAX_FIELD_CHARS)
    expect(line.startsWith(read)).toBe(true)
  })

  it('a line longer than the channel takes is cut before the word the cut falls in', () => {
    const word = 'w'.repeat(10)
    const line = Array.from({ length: 300 }, () => word).join(' ')
    const cut = lineWithinLimit(line)
    expect(cut.length).toBeLessThanOrEqual(MAX_FIELD_CHARS)
    expect(cut.length).toBeGreaterThan(MAX_FIELD_CHARS - word.length - 1)
    expect(cut.trimEnd().split(' ').every((part) => part === word)).toBe(true)
    expect(line.startsWith(cut)).toBe(true)
    expect(lineWithinLimit('short')).toBe('short')
  })
})
