// ⌘F on the Canvas (src/renderer/find/CanvasFind.tsx) searches the live transcripts of the Session Nodes, each read
// from the store by its Session (worfy-perf ticket 06). Drawn in React Flow in jsdom; only main (ipc), the Project
// and the Layout are faked.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CanvasFind from '../../src/renderer/find/CanvasFind'
import { closeFind, openFind } from '../../src/renderer/find/canvas-requests'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'
import type { WorkflowEntry } from '../../src/renderer/workflow/useWorkflow'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { ms } from '../time-scale'

/** What main reads of a Session's transcript, by the Session and the byte its window ends at; and what it was asked. */
const main = vi.hoisted(() => ({
  asked: [] as [string, number | undefined][],
  hold: undefined as Promise<void> | undefined,
  transcript: (() => ({ ok: false, error: 'no transcript is faked' })) as (sessionId: string, before: number | undefined) => unknown,
}))

// The workflow model of the Project; by default none, as before main answers.
const workflow = vi.hoisted(() => ({ entry: { model: undefined, error: undefined } as WorkflowEntry }))
vi.mock('../../src/renderer/workflow/useWorkflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => workflow.entry,
}))

vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: async (channel: string, input: { sessionId: string; back?: { before?: { offset: number } } }) => {
    if (channel !== 'claudeHome.transcript') return { ok: false, error: `${channel} is not faked` }
    main.asked.push([input.sessionId, input.back?.before?.offset])
    await main.hold
    return main.transcript(input.sessionId, input.back?.before?.offset)
  },
  subscribe: () => () => undefined,
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => {
  const projects = { activeId: 'p1', projects: [{ id: 'p1', name: 'one', path: '/repo/one', branch: 'main' }] }
  return { ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()), useProjects: () => projects }
})
vi.mock('../../src/renderer/canvas/useLayout', async (importOriginal) => {
  const session = (sessionId: string, hidden = false) => ({ id: `node-${sessionId}`, kind: 'session', x: 0, y: 0, w: 300, h: 120, hidden, locked: false, pinned: false, tags: [], data: { sessionId } })
  const layout = { state: { layout: { nodes: [session('a'), session('b'), session('c', true)], viewport: { x: 0, y: 0, zoom: 1 } } } }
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

  // A Session that ended leaves the window's memory with a change of the Project, or with the window itself.
  describe('of a Session whose text is not in the window (worfy-polish ticket 605)', () => {
    const window = (text: string, earlier: number) => ({ ok: true, value: { found: true, events: [{ type: 'text', text, messageId: text, parentToolUseId: null, synthetic: false }], cursor: { offset: 900, fileId: 'f' }, reset: false, more: false, earlier, offsets: [earlier] } })
    const line = () => screen.queryByTestId('find-unread')
    const find = (query: string): HTMLElement => {
      const input = openBar()
      fireEvent.change(input, { target: { value: query } })
      return input
    }
    const press = (name: string) => {
      const button = within(line()!).getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
    }
    beforeEach(() => {
      main.asked = []
      main.hold = undefined
      main.transcript = (_id, before) => (before === undefined ? window('a quince', 400) : window('a plum', 0))
    })

    it('says how many were not searched, reads nothing by itself, and on a press searches the whole of each', async () => {
      says('a', 'a pear')
      const input = find('p')
      expect(line()).toBeNull()
      fireEvent.change(input, { target: { value: 'plum' } })
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
      expect(shown()[0]).toBe('No matches')
      expect(main.asked).toEqual([])
      press('Search it too')
      // The button goes: the keyboard stays in the bar.
      expect(document.activeElement).toBe(input)
      expect(line()!.textContent).toBe('Reading 1 of 1 Session…')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      expect(main.asked).toEqual([['b', undefined], ['b', 400]])
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(shown()).toEqual(['1 of 1', 'node-b'])
      fireEvent.change(input, { target: { value: 'quince' } })
      expect(shown()[0]).toBe('1 match')
      // Text that comes to the window by itself is not searched twice.
      act(() => says('b', 'a quince'))
      expect(shown()[0]).toBe('1 match')
    })

    it('says which could not be read, and tries them again', async () => {
      const whole = main.transcript
      main.transcript = (id, before) => (id === 'a' ? whole(id, before) : { ok: false, error: 'claudeHome.transcript failed: EACCES' })
      find('plum')
      expect(line()!.textContent).toBe('2 Sessions not searchedSearch them too')
      press('Search them too')
      await waitFor(() => expect(line()!.textContent).toBe('1 Session could not be readTry again'), { timeout: ms(10_000) })
      expect(shown()[0]).toBe('1 match')
      main.transcript = () => ({ ok: true, value: { found: false, events: [], cursor: { offset: 0, fileId: null }, reset: false, more: false } })
      press('Try again')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
    })

    it('stops with the bar', async () => {
      let answer = (): void => undefined
      main.hold = new Promise((done) => (answer = done))
      find('plum')
      press('Search them too')
      expect(line()!.textContent).toBe('Reading 1 of 2 Sessions…')
      act(() => closeFind())
      await act(async () => answer())
      expect(main.asked).toHaveLength(1)
      // Opened again, it keeps nothing of them.
      act(() => openFind())
      fireEvent.change(screen.getByTestId('find-input'), { target: { value: 'plum' } })
      expect(line()!.textContent).toBe('2 Sessions not searchedSearch them too')
    })
  })
})
