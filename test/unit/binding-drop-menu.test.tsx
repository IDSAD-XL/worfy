// The menu of a Binding made by hand (src/renderer/canvas/overlays/BindingDrop.tsx) and a window of
// the kit (worfy-ui-kit tickets 07 and 12). The menu is the kit's ContextMenu: like every popup of the
// kit it closes when the focus goes elsewhere and leaves the focus there. With the menu open, "?"
// opens Keyboard shortcuts (⌘, opens Settings): the window takes the focus, so the menu closes and
// does not pull the focus back; an Escape pressed in the window is the window's — one press closes
// it. Outside a window the menu still closes on Escape, marked handled. "Remove binding" removes the Binding of the
// conversation the Node shows at the click, also when `/clear` began another one while the menu was open
// (worfy-polish ticket 423).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider, type Node } from '@xyflow/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { LayoutNode } from '../../src/shared/layout/types'
import { Dialog } from '../../src/renderer/theme/kit/Dialog'
import { flush } from './kit-window'

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => undefined,
  activeProject: () => ({ id: 'p1', name: 'alpha', path: '/repo/alpha' }),
  useReadOnly: () => null,
}))

const tickets = vi.hoisted(() => ({ unconfirmed: false }))
vi.mock('../../src/renderer/workflow/useWorkflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => ({ model: undefined, error: undefined, ...(tickets.unconfirmed ? { unconfirmed: true } : {}) }),
}))

const { removed, bound } = vi.hoisted(() => ({ removed: vi.fn((): Promise<string | undefined> => Promise.resolve(undefined)), bound: vi.fn((): Promise<string | undefined> => Promise.resolve(undefined)) }))

// Every Session is bound by hand: its Node opens the menu on a right click.
vi.mock('../../src/renderer/binding/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/binding/store')>()),
  useManualBindings: () => [],
  manualOf: () => ({ agent: { sessionId: 's1', agentId: null }, target: { kind: 'ticket', epic: 'demo', num: 1 } }),
  removeManualBinding: removed,
  bindManually: bound,
}))

const layoutNode: LayoutNode = { id: 'n1', kind: 'session', x: 0, y: 0, w: 100, h: 100, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: 's1' } }
/** The Nodes of the Canvas: the Session's Node, showing the conversation `sessionId`. */
const showing = (sessionId: string | null): Node[] => [{ id: 'n1', type: 'session', position: { x: 0, y: 0 }, data: { node: { ...layoutNode, data: { sessionId } } } }]
const nodeTypes = { session: () => <div>Session</div>, 'epic-frame': () => <div>Epic</div> }

/** The Canvas with the overlay, and a window of the kit the test opens over it as "?" would. */
function Page({ BindingDrop, nodes }: { BindingDrop: () => React.JSX.Element | null; nodes: Node[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ width: 800, height: 600 }}>
      <button type="button" onClick={() => setOpen(true)}>
        Keyboard shortcuts
      </button>
      <ReactFlowProvider>
        <ReactFlow nodes={nodes} edges={[]} nodeTypes={nodeTypes}>
          <BindingDrop />
        </ReactFlow>
      </ReactFlowProvider>
      <Dialog open={open} onClose={() => setOpen(false)} label="Keyboard shortcuts" className="">
        <button type="button">Inside</button>
      </Dialog>
    </div>
  )
}

/** Opens the menu with a right click on the Session's Node; answers what draws the Canvas again with other Nodes. */
async function openMenu(): Promise<(nodes: Node[]) => void> {
  const { default: BindingDrop } = await import('../../src/renderer/canvas/overlays/BindingDrop')
  const { container, rerender } = render(<Page BindingDrop={BindingDrop} nodes={showing('s1')} />)
  const node = container.querySelector('.react-flow__node[data-id="n1"]')
  if (node === null) throw new Error('no Node n1')
  fireEvent.contextMenu(node)
  expect(screen.getByTestId('binding-menu')).toBeTruthy()
  return (nodes) => rerender(<Page BindingDrop={BindingDrop} nodes={nodes} />)
}

describe('the target a dragged agent Node would be bound to', () => {
  const frame: Node = { id: 'epic', type: 'epic-frame', position: { x: 0, y: 0 }, width: 400, height: 400, data: { node: { ...layoutNode, id: 'epic', kind: 'epic-frame', data: { epic: { epic: 'demo' } } } } }
  const session = (dragging: boolean): Node[] => [frame, { ...showing('s1')[0]!, position: { x: 40, y: 40 }, dragging }]
  afterEach(async () => {
    cleanup()
    await flush()
  })

  it.each([
    ['is shown while the mouse drags the Node over an Epic frame', false, ['demo']],
    // The arrow keys draw a Node they move as dragged too (canvas/arrow-nudge.ts); nothing is bound at the end of that.
    ['is not shown once the button is up: the arrow keys move the Node then (worfy-polish ticket 536)', true, []],
  ])('%s', async (_what, up, targets) => {
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
    vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })
    onTestFinished(() => void vi.unstubAllGlobals())
    const { default: BindingDrop } = await import('../../src/renderer/canvas/overlays/BindingDrop')
    const { container, rerender } = render(<Page BindingDrop={BindingDrop} nodes={session(false)} />)
    const node = container.querySelector('.react-flow__node[data-id="n1"]')!
    fireEvent.mouseMove(node, { clientX: 60, clientY: 60 })
    // d3-drag reads the window of the event, which jsdom does not take from the init.
    const mouse = (type: string, target: EventTarget) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 60, clientY: 60 })
      Object.defineProperty(event, 'view', { value: window })
      act(() => void target.dispatchEvent(event))
    }
    mouse('mousedown', node)
    // Else d3-drag keeps the moves of the next test to itself.
    onTestFinished(() => mouse('mouseup', window))
    if (up) fireEvent.pointerUp(node)
    rerender(<Page BindingDrop={BindingDrop} nodes={session(true)} />)
    await flush()
    expect(screen.queryAllByTestId('binding-drop-target').map((each) => each.getAttribute('data-target'))).toEqual(targets)
  })
})

describe('the menu of a Binding made by hand', () => {
  let hadObserver = false
  beforeEach(() => {
    const globals = globalThis as { ResizeObserver?: unknown }
    hadObserver = 'ResizeObserver' in globals
    globals.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  })
  afterEach(async () => {
    cleanup()
    await flush()
    removed.mockClear()
    tickets.unconfirmed = false
    if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
  })

  it('a window of the kit opened over it takes the focus: the menu closes and leaves the focus there; one Escape in the window closes the window', async () => {
    await openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }))
    await flush()
    const window = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(window.contains(document.activeElement)).toBe(true)
    expect(screen.queryByTestId('binding-menu')).toBeNull()
    act(() => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    })
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull()
    expect(screen.queryByTestId('binding-menu')).toBeNull()
  })

  it('its item brings neither a class nor an inline look: it takes the kit’s item of menu.css, as every menu does (worfy-polish 222)', async () => {
    await openMenu()
    const item = screen.getByRole('menuitem', { name: 'Remove binding' })
    expect([item.getAttribute('class'), item.getAttribute('style')]).toEqual([null, null])
  })

  it.each([
    ['removes the Binding of the conversation the menu was opened for', showing('s1'), [['p1', { sessionId: 's1', agentId: null }]]],
    ['removes the Binding of the conversation /clear began while the menu was open', showing('s2'), [['p1', { sessionId: 's2', agentId: null }]]],
    ['removes nothing when the Node shows no conversation by then', showing(null), []],
    ['removes the Binding the menu was opened for when the Node has left the Canvas', [], [['p1', { sessionId: 's1', agentId: null }]]],
  ])('"Remove binding" %s (worfy-polish 423)', async (_what, nodes, calls) => {
    const draw = await openMenu()
    draw(nodes)
    await flush()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove binding' }))
    await flush()
    expect(removed.mock.calls).toEqual(calls)
    expect(screen.queryByTestId('binding-menu')).toBeNull()
  })

  it('"Remove binding" main refuses is a toast with the reason (worfy-polish ticket 542)', async () => {
    removed.mockResolvedValueOnce('bindings.remove failed: The disk is full.')
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove binding' }))
    await flush()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', projectId: 'p1', text: 'Could not remove the Binding: The disk is full.', testId: 'binding-refused' }])
    // Done at the second try, it is no longer said (ticket 605).
    const { removeBindingSaid } = await import('../../src/renderer/binding/said-refusal')
    await removeBindingSaid('p1', { sessionId: 's1', agentId: null })
    expect(toasts.getState().toasts).toEqual([])
  })

  it('a drop main refused is said until the same Session is bound (worfy-polish ticket 605)', async () => {
    const { bindSaid } = await import('../../src/renderer/binding/said-refusal')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const target = { kind: 'ticket', epic: 'demo', num: 1 } as const
    bound.mockResolvedValueOnce('bindings.set failed: The disk is full.')
    await bindSaid('p1', { sessionId: 's1', agentId: null }, target)
    await bindSaid('p1', { sessionId: 's2', agentId: null }, target)
    expect(toasts.getState().toasts).toMatchObject([{ text: expect.stringMatching(/^Could not bind to .+: The disk is full\.$/) as string }])
    await bindSaid('p1', { sessionId: 's1', agentId: null }, target)
    expect(toasts.getState().toasts).toEqual([])
  })

  it('"Remove binding" waits while the Tickets are what an earlier visit of the Project left (worfy-polish ticket 506)', async () => {
    tickets.unconfirmed = true
    await openMenu()
    const item = screen.getByRole('menuitem', { name: 'Remove binding' })
    expect([item.getAttribute('aria-disabled'), item.getAttribute('data-kit-hint')]).toEqual(['true', 'Reading the Tickets again…'])
    fireEvent.click(item)
    await flush()
    expect(removed).not.toHaveBeenCalled()
  })

  it('with no window over it, Escape closes the menu', async () => {
    await openMenu()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      document.body.dispatchEvent(event)
    })
    expect(screen.queryByTestId('binding-menu')).toBeNull()
    expect(event.defaultPrevented).toBe(true)
  })
})
