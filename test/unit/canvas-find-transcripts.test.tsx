// ⌘F on the Canvas (src/renderer/find/CanvasFind.tsx) searches the live transcripts of the Session Nodes, each read
// from the store by its Session (worfy-perf ticket 06). Drawn in React Flow in jsdom; only main (ipc), the Project
// and the Layout are faked.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CanvasFind from '../../src/renderer/find/CanvasFind'
import { closeFind, openFind } from '../../src/renderer/find/canvas-requests'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'
import type { WorkflowEntry } from '../../src/renderer/workflow/useWorkflow'
import type { WorkflowModel } from '../../src/shared/workflow/types'

// The workflow model of the Project; by default none, as before main answers.
const workflow = vi.hoisted(() => ({ entry: { model: undefined, error: undefined } as WorkflowEntry }))
vi.mock('../../src/renderer/workflow/useWorkflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => workflow.entry,
}))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: (channel: string) => Promise.resolve({ ok: false, error: `${channel} is not faked` }),
  subscribe: () => () => undefined,
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => {
  const projects = { activeId: 'p1', projects: [{ id: 'p1', name: 'one', path: '/repo/one', branch: 'main' }] }
  return { ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()), useProjects: () => projects }
})
vi.mock('../../src/renderer/canvas/useLayout', async (importOriginal) => {
  const session = (sessionId: string) => ({ id: `node-${sessionId}`, kind: 'session', x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId } })
  const layout = { state: { layout: { nodes: [session('a'), session('b')], viewport: { x: 0, y: 0, zoom: 1 } } } }
  return { ...(await importOriginal<typeof import('../../src/renderer/canvas/useLayout')>()), useLayout: () => layout }
})

const says = (sessionId: string, text: string) => acceptAgentEvent({ sessionId, event: { type: 'text', text, messageId: text, parentToolUseId: null, synthetic: false } })

describe('⌘F over the live transcripts', () => {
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
  afterEach(() => {
    if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
    act(() => closeFind())
    useSessionLogs.setState({ logs: {} })
    workflow.entry = { model: undefined, error: undefined }
  })

  const openBar = () => {
    render(
      <ReactFlowProvider>
        <ReactFlow nodes={[]} edges={[]}>
          <CanvasFind />
        </ReactFlow>
      </ReactFlowProvider>,
    )
    act(() => openFind())
    return screen.getByTestId('find-input')
  }
  const shown = () => [screen.getByTestId('find-count').textContent, screen.getByTestId('canvas-find').getAttribute('data-current-node')]

  it('finds the text of each Session Node, and what one of them says while the bar is open', () => {
    says('a', 'a pear')
    says('b', 'a plum')
    says('elsewhere', 'a pear, a plum and a quince')
    render(
      <ReactFlowProvider>
        <ReactFlow nodes={[]} edges={[]}>
          <CanvasFind />
        </ReactFlow>
      </ReactFlowProvider>,
    )
    act(() => openFind())
    const input = screen.getByTestId('find-input')
    const found = (query: string) => {
      fireEvent.change(input, { target: { value: query } })
      fireEvent.keyDown(input, { key: 'Enter' })
      return [screen.getByTestId('find-count').textContent, screen.getByTestId('canvas-find').getAttribute('data-current-node')]
    }
    expect(found('pear')).toEqual(['1 of 1', 'node-a'])
    expect(found('plum')).toEqual(['1 of 1', 'node-b'])
    expect(found('quince')).toEqual(['No matches', ''])
    act(() => says('b', 'a quince'))
    expect(found('quince')).toEqual(['1 of 1', 'node-b'])
  })

  it('drops the position of the old query as soon as the query is edited', () => {
    says('a', 'a pear')
    says('b', 'a plum')
    const input = openBar()
    fireEvent.change(input, { target: { value: 'pear' } })
    // Enter that ends an input method's composition is the input method's (worfy-polish ticket 432).
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(shown()).toEqual(['1 match', ''])
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(shown()).toEqual(['1 of 1', 'node-a'])
    fireEvent.change(input, { target: { value: 'plum' } })
    expect(shown()).toEqual(['1 match', ''])
  })

  it('finds the title of a Ticket of the workflow model', () => {
    workflow.entry = {
      model: { error: null, epics: [{ epic: 'e', title: null }], tickets: [{ epic: 'e', num: 7, title: 'Pear ticket' }] } as unknown as WorkflowModel,
      error: undefined,
    }
    const input = openBar()
    fireEvent.change(input, { target: { value: 'pear ticket' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('find-count').textContent).toBe('1 of 1')
    expect(screen.getByTestId('canvas-find').getAttribute('data-current-field')).toBe('ticket')
  })
})
