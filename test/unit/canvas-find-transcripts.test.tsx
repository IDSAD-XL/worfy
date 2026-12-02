// ⌘F on the Canvas (src/renderer/find/CanvasFind.tsx) searches the live transcripts of the Session Nodes, each read
// from the store by its Session (worfy-perf ticket 06). Drawn in React Flow in jsdom; only main (ipc), the Project
// and the Layout are faked.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CanvasFind from '../../src/renderer/find/CanvasFind'
import { closeFind, openFind } from '../../src/renderer/find/canvas-requests'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'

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
  })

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
})
