// The Terminal Node and the shell it shows, where the two may part (worfy-polish ticket 527;
// src/renderer/canvas/nodes/TerminalNode.tsx): whose size a new shell gets when the Node has two views, an exit or a
// restart that comes before the answer to `terminal.open`, a shell that could not start, and input main refuses.
//
// The real Node and the real TerminalRegistry of main over a stand-in pty. xterm.js is a stand-in too: a view has a
// size, that of its box, and nothing here is about what it draws.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FocusTileContext } from '../../src/renderer/focus/focus-tile'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { TERMINAL_INPUT_LIMIT, terminalExit, terminalInput } from '../../src/shared/ipc/terminal'

const PROJECT = 'alpha-0000000a'
const NODE = 'terminal-node-1'
const KEY = JSON.stringify([PROJECT, NODE])
const CANVAS = { cols: 60, rows: 15 }
const TILE = { cols: 180, rows: 50 }

interface Size {
  cols: number
  rows: number
}
interface Sink {
  output(data: string, end: number): void
  exit(exitCode: number, signal: number | null, pid: number): void
  started(pid: number): void
}
/** The part of TerminalRegistry (src/main/terminal/pty.ts) this test calls; main's code is outside the web test project. */
interface Registry {
  open(key: string, request: Size & { cwd: string; restart?: boolean | undefined }, client: object, sink: Sink): Promise<{ pid: number }>
  write(key: string, data: string, client: object): void
  resize(key: string, cols: number, rows: number, client: object): void
  takeSize(key: string, cols: number, rows: number, client: object): void
}

const wire = vi.hoisted(() => ({
  invoke: (channel: string, input: unknown): Promise<unknown> => Promise.reject(new Error(`no registry for ${channel} ${String(input)}`)),
  handlers: new Map<string, Set<(payload: unknown) => void>>(),
}))
/** What each view's xterm.js sends as the person's input, in the order the views were made. */
const typing = vi.hoisted(() => [] as ((data: string) => void)[])

vi.mock('@xterm/xterm', () => {
  const none = { dispose: () => undefined }
  class Terminal {
    cols = 80
    rows = 24
    options: object
    element: HTMLElement | null = null
    gone = false
    parser = { registerOscHandler: () => none, registerCsiHandler: () => none, registerEscHandler: () => none }
    buffer = { onBufferChange: () => none, active: { type: 'normal' } }
    private resizes = new Set<(size: { cols: number; rows: number }) => void>()
    constructor(options: object) {
      this.options = { ...options }
    }
    attachCustomKeyEventHandler() {}
    loadAddon(addon: { terminal: Terminal }) {
      addon.terminal = this
    }
    open(element: HTMLElement) {
      this.element = element
    }
    resize(cols: number, rows: number) {
      this.cols = cols
      this.rows = rows
      for (const each of this.resizes) each({ cols, rows })
    }
    write(_data: string, done?: () => void) {
      if (done !== undefined) setTimeout(done, 0)
    }
    focus() {}
    dispose() {
      this.gone = true
    }
    onData(listener: (data: string) => void) {
      typing.push(listener)
      return none
    }
    onResize(listener: (size: { cols: number; rows: number }) => void) {
      this.resizes.add(listener)
      return { dispose: () => this.resizes.delete(listener) }
    }
  }
  return { Terminal }
})
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    terminal: { element: HTMLElement | null; gone: boolean } | null = null
    proposeDimensions() {
      // As the real one: a terminal taken apart has no renderer to measure.
      if (this.terminal?.gone === true) throw new TypeError('reading dimensions of a terminal that is gone')
      const element = this.terminal?.element
      if (element === null || element === undefined) return undefined
      return element.closest('[data-tile]') === null ? { cols: 60, rows: 15 } : { cols: 180, rows: 50 }
    }
  },
}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input: unknown) => wire.invoke(channel, input),
  subscribe: (channel: string, handler: (payload: unknown) => void) => {
    const set = wire.handlers.get(channel) ?? new Set()
    set.add(handler)
    wire.handlers.set(channel, set)
    return () => set.delete(handler)
  },
  hasPreloadBridge: () => true,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({ useProjects: () => undefined, activeProject: () => ({ id: 'alpha-0000000a' }) }))
vi.mock('../../src/renderer/canvas/useLayout', () => ({ useLayoutOps: () => ({ apply: vi.fn() }) }))
vi.mock('../../src/renderer/canvas/NodeResizeClamp', () => ({ NodeResizeClamp: () => null }))
// Not part of the question; they need the real xterm.js.
vi.mock('../../src/renderer/canvas/nodes/terminal-line', () => ({ watchTypedLine: () => ({ line: () => '', dispose: () => undefined }) }))
vi.mock('../../src/renderer/canvas/nodes/terminal-alt-buffer', () => ({ keepAltBufferFitted: () => ({ dispose: () => undefined }) }))

const { default: TerminalNode } = await import('../../src/renderer/canvas/nodes/TerminalNode')
const ptyModule = '../../src/main/terminal/pty'
const { TerminalRegistry } = (await import(/* @vite-ignore */ ptyModule)) as { TerminalRegistry: new (options: object) => Registry }

class StandInPty {
  size: Size
  readonly written: string[] = []
  private readonly exits: ((event: { exitCode: number }) => void)[] = []
  // No process has these pids.
  constructor(
    readonly pid: number,
    { cols, rows }: Size,
  ) {
    this.size = { cols, rows }
  }
  onData() {}
  onExit(listener: (event: { exitCode: number }) => void) {
    this.exits.push(listener)
  }
  write(data: string) {
    this.written.push(data)
  }
  resize(cols: number, rows: number) {
    this.size = { cols, rows }
  }
  exit(exitCode = 0) {
    for (const each of this.exits) each({ exitCode })
  }
}

const nodeProps = { id: NODE, data: { node: { id: NODE, kind: 'terminal', locked: false } }, selected: false } as unknown as Parameters<typeof TerminalNode>[0]
const ptys: StandInPty[] = []
let registry: Registry
/** Runs once, after main opened a shell for the window and before the answer reaches it. */
let beforeAnswer: (() => unknown) | null
/** Whether main names the shell of an exit; a build before this ticket does not. */
let namesPid: boolean
let refuseOpen: string | null

/** The window of the Nodes, a client of the registry. */
const window = {}
const emit = (channel: string, payload: object): void => {
  act(() => {
    for (const handler of [...(wire.handlers.get(channel) ?? [])]) handler({ projectId: PROJECT, nodeId: NODE, ...payload })
  })
}
const sink: Sink = {
  output: (data, end) => emit('terminal.output', { data, end }),
  exit: (exitCode, signal, pid) => emit('terminal.exit', terminalExit.payload.parse({ projectId: PROJECT, nodeId: NODE, exitCode, signal, ...(namesPid ? { pid } : {}) })),
  started: (pid) => emit('terminal.started', { pid }),
}
/** Another screen, which shares the shell. */
const other = { client: {}, sink: { output: () => undefined, exit: () => undefined, started: () => undefined } }

beforeEach(() => {
  ptys.length = 0
  typing.length = 0
  beforeAnswer = null
  namesPid = true
  refuseOpen = null
  wire.handlers.clear()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ addEventListener: () => undefined, removeEventListener: () => undefined }))
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  registry = new TerminalRegistry({
    env: () => Promise.resolve({ SHELL: '/bin/sh' }),
    platform: 'linux',
    spawn: (_file: string, _args: string[], options: Size) => {
      const pty = new StandInPty(999_999_000 + ptys.length, options)
      ptys.push(pty)
      return pty
    },
  })
  wire.invoke = async (channel, input) => {
    const request = input as Size & { restart?: boolean }
    const failed = (error: unknown) => ({ ok: false, error: `${channel} failed: ${(error as Error).message}` })
    try {
      if (channel === 'terminal.open') {
        if (refuseOpen !== null) throw new Error(refuseOpen)
        const value = await registry.open(KEY, { cwd: '/', cols: request.cols, rows: request.rows, restart: request.restart }, window, sink)
        const run = beforeAnswer
        beforeAnswer = null
        await run?.()
        return { ok: true, value }
      }
      if (channel === 'terminal.resize') registry.resize(KEY, request.cols, request.rows, window)
      else if (channel === 'terminal.takeSize') registry.takeSize(KEY, request.cols, request.rows, window)
      else if (channel === 'terminal.input') registry.write(KEY, terminalInput.input.parse(input).data, window)
      else throw new Error('not served here')
      return { ok: true, value: undefined }
    } catch (error) {
      return failed(error)
    }
  }
})

afterEach(() => {
  cleanup()
  resetToasts()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const states = (): (string | undefined)[] => screen.getAllByTestId('terminal-node').map((node) => node.dataset['state'])
const reach = (...expected: string[]) => waitFor(() => expect(states()).toEqual(expected))
/** Lets what was sent and answered settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const restart = (within_: HTMLElement) => fireEvent.click(within(within_).getByRole('button', { name: 'Restart' }))

/** The Node on the Canvas and, over it when `tile`, its tile in focus mode: one tree, whose views change in one commit. */
const Both = ({ tile }: { tile: boolean }) => (
  <>
    <TerminalNode {...nodeProps} />
    {tile ? (
      <FocusTileContext.Provider value={true}>
        <div data-tile="" data-testid="tile">
          <TerminalNode {...nodeProps} />
        </div>
      </FocusTileContext.Provider>
    ) : null}
  </>
)

/** Opens focus mode over the Node; answers what leaves it. */
async function inFocusMode() {
  const { rerender } = render(<Both tile={false} />)
  await reach('running')
  rerender(<Both tile />)
  await reach('running', 'running')
  return () => rerender(<Both tile={false} />)
}

describe('the size of a new shell of a Terminal in focus mode', () => {
  it('Restart in the tile: the size of the tile, and after focus mode that of the Node on the Canvas', async () => {
    const leave = await inFocusMode()
    expect(ptys[0]?.size).toEqual(TILE)
    act(() => ptys[0]?.exit())
    await reach('exited', 'exited')
    restart(screen.getByTestId('tile'))
    await reach('running', 'running')
    await settle()
    expect(ptys).toHaveLength(2)
    expect(ptys[1]?.size).toEqual(TILE)

    leave()
    await settle()
    expect(ptys[1]?.size).toEqual(CANVAS)
  })

  it('a second Restart, and one on another screen, leave the tile the size of this window', async () => {
    await inFocusMode()
    for (const shell of [0, 1]) {
      act(() => ptys[shell]?.exit())
      await reach('exited', 'exited')
      restart(screen.getByTestId('tile'))
      await reach('running', 'running')
      await settle()
      expect(ptys[shell + 1]?.size).toEqual(TILE)
    }
    act(() => ptys[2]?.exit())
    await reach('exited', 'exited')
    // Both views hear of the new shell at once, and open it in one commit.
    await act(() => registry.open(KEY, { cwd: '/', cols: 100, rows: 30, restart: true }, other.client, other.sink))
    await reach('running', 'running')
    // A click in the tile gives the shell its size.
    fireEvent.mouseDown(within(screen.getByTestId('tile')).getByTestId('terminal-screen'))
    await settle()
    expect(ptys[3]?.size).toEqual(TILE)
  })
})

describe('what comes before the answer to an open, as from a Linked machine', () => {
  it('the exit of the shell it opened: the exit is shown, with Restart', async () => {
    beforeAnswer = () => ptys[0]?.exit(3)
    render(<TerminalNode {...nodeProps} />)
    await reach('exited')
    await settle()
    expect(states()).toEqual(['exited'])
    expect(screen.getByText('exit 3')).toBeTruthy()
    restart(screen.getByTestId('terminal-node'))
    await reach('running')
    expect(ptys).toHaveLength(2)
  })

  it('the exit of a shell before it: the one it opened runs', async () => {
    beforeAnswer = () => sink.exit(0, null, 1234)
    render(<TerminalNode {...nodeProps} />)
    await reach('running')
    await settle()
    expect(states()).toEqual(['running'])
  })

  it('its exit and a restart on another screen: the new shell is shown', async () => {
    beforeAnswer = async () => {
      ptys[0]?.exit()
      await registry.open(KEY, { cwd: '/', cols: 100, rows: 30, restart: true }, other.client, other.sink)
    }
    render(<TerminalNode {...nodeProps} />)
    await reach('running')
    await settle()
    expect(screen.getByTestId('terminal-node').dataset['pid']).toBe(String(ptys[1]?.pid))
  })

  it('an exit that names no shell, from an older build: the answer decides, as before', async () => {
    namesPid = false
    beforeAnswer = () => ptys[0]?.exit()
    render(<TerminalNode {...nodeProps} />)
    await reach('running')
  })
})

it('a shell that could not start: the reason, and Restart starts it', async () => {
  refuseOpen = 'no such folder'
  render(<TerminalNode {...nodeProps} />)
  await reach('failed')
  expect(screen.getByRole('alert').textContent).toContain('no such folder')
  refuseOpen = null
  restart(screen.getByTestId('terminal-node'))
  await reach('running')
  expect(screen.queryByRole('alert')).toBeNull()
})

describe('input', () => {
  const shownToasts = () => toasts.getState().toasts.map((toast) => toast.text)

  it('a paste longer than a call takes reaches the shell whole, in order, before what is typed after it', async () => {
    render(<TerminalNode {...nodeProps} />)
    await reach('running')
    // A character of two units over the border of the first piece.
    const paste = `${'a'.repeat(TERMINAL_INPUT_LIMIT - 1)}\u{1f642}${'b'.repeat(TERMINAL_INPUT_LIMIT)}end`
    act(() => {
      typing.at(-1)?.(paste)
      typing.at(-1)?.('\r')
    })
    await settle()
    const written = ptys[0]?.written ?? []
    expect(written.map((piece) => piece.length)).toEqual([TERMINAL_INPUT_LIMIT - 1, TERMINAL_INPUT_LIMIT, 5, 1])
    expect(written.join('') === `${paste}\r`).toBe(true)
    expect(shownToasts()).toEqual([])
  })

  it('refused by main, it is said once in a toast; after the shell exited it is no news', async () => {
    render(<TerminalNode {...nodeProps} />)
    await reach('running')
    const pty = ptys[0]
    if (pty === undefined) throw new Error('no pty')
    pty.write = () => {
      throw new Error('the pty is gone')
    }
    act(() => typing.at(-1)?.('x'.repeat(TERMINAL_INPUT_LIMIT + 1)))
    await settle()
    expect(shownToasts()).toEqual(['Terminal sh: not all of the input was sent. the pty is gone'])

    resetToasts()
    act(() => {
      typing.at(-1)?.('x')
      pty.exit()
    })
    await settle()
    expect(shownToasts()).toEqual([])
  })
})
