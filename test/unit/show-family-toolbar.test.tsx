// "Show family" inside the whole selection toolbar (src/renderer/canvas/overlays/SelectionToolbar.tsx)
// on a React Flow Canvas, with "Show only tag" on for the active Project (review of PR #680): the
// camera takes in only the Family members the filter leaves drawn. FamilySection reads the active
// Project itself; here the Project list is a stand-in, and React Flow's fitView is recorded.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider, type Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearEdgeFocus, setEdgeFocus } from '../../src/renderer/canvas/edge-focus'
import type { FamilyLinks } from '../../src/renderer/canvas/family'
import { isOpen, openRequest } from '../../src/renderer/canvas/follow-request'
import SelectionToolbar from '../../src/renderer/canvas/overlays/SelectionToolbar'
import { LayoutOpsContext } from '../../src/renderer/canvas/useLayout'
import { setTagFilter } from '../../src/renderer/find/canvas-requests'
import { epicNodeId, ticketNodeId } from '../../src/shared/layout/derived'
import type { LayoutNode, LayoutOpInput } from '../../src/shared/layout/types'

const fitView = vi.hoisted(() => vi.fn<(options?: unknown) => Promise<boolean>>(() => Promise.resolve(true)))
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  return { ...actual, useReactFlow: () => ({ ...actual.useReactFlow(), fitView }) }
})
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'p', name: 'p', path: '/p', branch: 'main' }], activeId: 'p', revision: 1 }),
}))

const A = 'session:A'
const A1 = 'subagent:A/a1'
const links: FamilyLinks = {
  epics: ['e'],
  tickets: [{ epic: 'e', num: 1 }],
  sessions: [A],
  subagents: [{ nodeId: A1, sessionNodeId: A }],
  bindings: [{ agentNodeId: A, target: { kind: 'ticket', epic: 'e', num: 1 } }],
}

const layoutNode = (id: string, kind: string, tags: string[]): LayoutNode => ({ id, kind, x: 0, y: 0, w: 200, h: 100, hidden: false, locked: false, pinned: false, tags, data: {} })
const flowNode = (id: string, kind: string, tags: string[], x: number, selected = false): Node => ({
  id,
  position: { x, y: 0 },
  width: 200,
  height: 100,
  selected,
  data: { node: layoutNode(id, kind, tags) },
})

// React Flow observes the sizes of its Nodes; jsdom has no ResizeObserver.
let hadObserver = false
beforeEach(() => {
  const globals = globalThis as { ResizeObserver?: unknown }
  hadObserver = 'ResizeObserver' in globals
  globals.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  fitView.mockClear()
  setEdgeFocus([], [], links)
})
afterEach(() => {
  cleanup()
  clearEdgeFocus()
  setTagFilter(null)
  if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
})

describe('Show family in the selection toolbar, with the tag filter on', () => {
  it('fits the camera to the members the filter leaves drawn; with the filter off, to the whole Family', () => {
    const nodes = [
      flowNode(A, 'session', ['x'], 0, true),
      flowNode(A1, 'subagent', [], 300),
      flowNode(epicNodeId('e'), 'epic-frame', ['x'], 600),
      flowNode(ticketNodeId('e', 1), 'ticket', ['y'], 900),
    ]
    render(
      <ReactFlowProvider>
        <ReactFlow nodes={nodes} edges={[]}>
          <SelectionToolbar />
        </ReactFlow>
      </ReactFlowProvider>,
    )
    setTagFilter({ projectId: 'p', tag: 'x' })
    const request = openRequest({})
    fireEvent.click(screen.getByRole('button', { name: 'Show family' }))
    expect(isOpen(request), 'the camera is the person’s from now on').toBe(false)
    const shown = (call: number) => (fitView.mock.calls[call]![0] as { nodes: { id: string }[] }).nodes.map(({ id }) => id).sort()
    expect(shown(0)).toEqual([A, epicNodeId('e')].sort())

    setTagFilter(null)
    fireEvent.click(screen.getByRole('button', { name: 'Show family' }))
    expect(shown(1)).toEqual([A, A1, epicNodeId('e'), ticketNodeId('e', 1)].sort())
  })
})

// The Layout sections of the same toolbar (mutation-2026-12-13-r14 ticket 07): the operations they
// send are caught at the Canvas's LayoutOpsContext, as the Canvas would hand them to main.
describe('Tags and Pin in the selection toolbar', () => {
  function drawToolbar(nodes: Node[], viewport = { x: 0, y: 0, zoom: 1 }) {
    const apply = vi.fn<(op: LayoutOpInput) => Promise<string | void>>(() => Promise.resolve())
    render(
      <LayoutOpsContext.Provider value={{ apply }}>
        <ReactFlowProvider>
          <ReactFlow nodes={nodes} edges={[]} defaultViewport={viewport}>
            <SelectionToolbar />
          </ReactFlow>
        </ReactFlowProvider>
      </LayoutOpsContext.Provider>,
    )
    return apply
  }
  const sent = (apply: ReturnType<typeof drawToolbar>) => apply.mock.calls.map(([op]) => op)

  it('adds the typed tag when the person leaves the New tag field without Enter', async () => {
    const apply = drawToolbar([flowNode('note:n', 'note', [], 0, true)])
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    const field = screen.getByRole('textbox', { name: 'New tag' })
    fireEvent.change(field, { target: { value: 'plan' } })
    fireEvent.blur(field)
    await waitFor(() => expect(sent(apply)).toEqual([{ op: 'tag', id: 'note:n', add: ['plan'] }]))
    expect(screen.queryByRole('textbox', { name: 'New tag' })).toBeNull()
  })

  it('adds the typed tag with Enter, and not with the Enter that ends an input method’s composition (worfy-polish ticket 432)', async () => {
    const apply = drawToolbar([flowNode('note:n', 'note', [], 0, true)])
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    const field = screen.getByRole('textbox', { name: 'New tag' })
    fireEvent.change(field, { target: { value: '計画' } })
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    expect(field).toHaveProperty('value', '計画')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(sent(apply)).toEqual([{ op: 'tag', id: 'note:n', add: ['計画'] }]))
    expect(field).toHaveProperty('value', '')
  })

  it('Delete on the Canvas is its own; on a tick or an answer option of a Node it is not (worfy-polish ticket 365)', () => {
    // jsdom lays nothing out: the Canvas is on screen.
    const laidOut = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
    try {
      drawToolbar([flowNode('note:n', 'note', [], 0, true)])
      const canvas = document.querySelector('.react-flow')!
      const taken = (role: string | null): boolean => {
        const place = canvas.appendChild(document.createElement('button'))
        if (role !== null) place.setAttribute('role', role)
        return !fireEvent.keyDown(place, { key: 'Delete' })
      }
      expect(taken('radio')).toBe(false)
      expect(taken('checkbox')).toBe(false)
      expect(taken(null)).toBe(true)
    } finally {
      laidOut.mockRestore()
    }
  })

  describe('with a Ticket or an Epic frame selected, which the Layout does not hold (worfy-polish ticket 451)', () => {
    const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

    it.each([
      ['a Ticket', flowNode(ticketNodeId('e', 1), 'ticket', [], 0, true)],
      ['an Epic frame', flowNode(epicNodeId('e'), 'epic-frame', [], 0, true)],
    ])('%s alone: Pin and Add tag are inactive and say why', (_what, selected) => {
      const apply = drawToolbar([selected])
      expect([button('Pin').disabled, button('Pin').title]).toEqual([true, 'This cannot be pinned'])
      expect([button('Add tag').disabled, button('Add tag').title]).toEqual([true, 'This cannot be tagged'])
      fireEvent.click(button('Pin'))
      fireEvent.click(button('Add tag'))
      expect(screen.queryByRole('textbox', { name: 'New tag' })).toBeNull()
      expect(sent(apply)).toEqual([])
    })

    it('with a Note beside the Ticket: Pin and tags take the Note alone, and Unpin is offered once it is pinned', async () => {
      const ticket = flowNode(ticketNodeId('e', 1), 'ticket', [], 300, true)
      const apply = drawToolbar([flowNode('note:n', 'note', ['old'], 0, true), ticket])
      fireEvent.click(button('Pin'))
      fireEvent.click(button('Add tag'))
      const field = screen.getByRole('textbox', { name: 'New tag' })
      fireEvent.change(field, { target: { value: 'plan' } })
      fireEvent.keyDown(field, { key: 'Enter' })
      fireEvent.click(button('Remove tag old'))
      await waitFor(() => expect(sent(apply)).toHaveLength(3))
      expect(sent(apply).map((op) => [op.op, 'id' in op ? op.id : null])).toEqual([
        ['pin', 'note:n'],
        ['tag', 'note:n'],
        ['tag', 'note:n'],
      ])
      cleanup()
      drawToolbar([{ ...flowNode('note:n', 'note', [], 0, true), data: { node: { ...layoutNode('note:n', 'note', []), pinned: true } } }, ticket])
      expect(button('Unpin').disabled).toBe(false)
    })
  })

  it('says what main refused of Pin and of a tag, each reason once, until the next action goes through (worfy-polish ticket 451)', async () => {
    const apply = drawToolbar([flowNode('note:a', 'note', [], 0, true), flowNode('note:b', 'note', [], 300, true)])
    apply.mockResolvedValue('The Machine cannot be reached')
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The Machine cannot be reached')
    expect(sent(apply)).toHaveLength(2)
    apply.mockResolvedValue(undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    apply.mockResolvedValue('The tag was refused')
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    const field = screen.getByRole('textbox', { name: 'New tag' })
    fireEvent.change(field, { target: { value: 'plan' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toBe('The tag was refused')
  })

  it('pins only the unpinned Nodes of a mixed selection, leaving the pinned one where it is', async () => {
    const pinned: Node = { ...flowNode('note:a', 'note', [], 0, true), data: { node: { ...layoutNode('note:a', 'note', []), pinned: true } } }
    const apply = drawToolbar([pinned, flowNode('note:b', 'note', [], 300, true)], { x: 0, y: 0, zoom: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    await waitFor(() => expect(sent(apply).length).toBeGreaterThan(0))
    expect(sent(apply)).toEqual([expect.objectContaining({ op: 'pin', id: 'note:b', pinned: true, w: 400, h: 200 })])
  })
})
