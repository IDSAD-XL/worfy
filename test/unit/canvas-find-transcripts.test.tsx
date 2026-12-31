// ⌘F on the Canvas (src/renderer/find/CanvasFind.tsx) searches the live transcripts of the Session Nodes, each read
// from the store by its Session (worfy-perf ticket 06). Drawn in React Flow in jsdom; only main (ipc), the Project
// and the Layout are faked.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CanvasFind from '../../src/renderer/find/CanvasFind'
import { closeFind, openFind } from '../../src/renderer/find/canvas-requests'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'
import type { WorkflowEntry } from '../../src/renderer/workflow/useWorkflow'
import type { HistorySession } from '../../src/shared/ipc/claude-home'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { ms } from '../time-scale'

/** What main reads of a Session's transcript, by the Session and the byte its window ends at; and what it was asked. */
const main = vi.hoisted(() => ({
  asked: [] as [string, number | undefined][],
  hold: undefined as Promise<void> | undefined,
  transcript: (() => ({ ok: false, error: 'no transcript is faked' })) as (sessionId: string, before: number | undefined) => unknown,
}))

// The workflow model of the Project; by default one without Tickets.
const workflow = vi.hoisted(() => {
  const empty = { model: { error: null, epics: [], tickets: [] }, error: undefined } as unknown as WorkflowEntry
  return { empty, entry: empty }
})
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
/** The history of the Project as the window knows it: when the file of each Session begins and ends. */
const home = vi.hoisted(() => ({ set: (() => undefined) as (history: unknown[], unconfirmed?: true) => void, refresh: vi.fn() }))
vi.mock('../../src/renderer/claude-home/useClaudeHome', async (importOriginal) => {
  const { create } = await import('zustand')
  const store = create(() => ({ entry: { live: [], history: [] as unknown[], error: undefined, unconfirmed: undefined as true | undefined } }))
  home.set = (history, unconfirmed) => store.setState(({ entry }) => ({ entry: { ...entry, history, unconfirmed } }))
  return { ...(await importOriginal<typeof import('../../src/renderer/claude-home/useClaudeHome')>()), useClaudeHome: () => store((state) => state.entry), claudeHomeNow: () => store.getState().entry, refreshClaudeHome: home.refresh }
})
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
    workflow.entry = workflow.empty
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

  // worfy-polish ticket 622.
  it('says No matches only when the Tickets are read, or cannot be', () => {
    const said = (entry: WorkflowEntry): string | null => {
      workflow.entry = entry
      const input = openBar()
      fireEvent.change(input, { target: { value: 'quince' } })
      const count = screen.getByTestId('find-count').textContent
      act(() => closeFind())
      cleanup()
      return count
    }
    expect(said({ model: undefined, error: undefined })).toBe('Searching…')
    expect(said(workflow.empty)).toBe('No matches')
    expect(said({ model: undefined, error: 'no such folder' })).toBe('No matches')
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
    /** The file of a Session as the history tells it, its first and its last record so many ms from now. */
    const file = (sessionId: string, first: number, last: number): HistorySession => ({ sessionId, firstAt: new Date(Date.now() + first).toISOString(), lastAt: new Date(Date.now() + last).toISOString(), size: 1, modifiedAt: 1, live: true })
    /** What the window has of the Session is all there is. */
    const whole = (sessionId: string): HistorySession => file(sessionId, 0, 0)
    const press = (name: string) => {
      const button = within(line()!).getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
    }
    beforeEach(() => {
      main.asked = []
      main.hold = undefined
      main.transcript = (_id, before) => (before === undefined ? window('a quince', 400) : window('a plum', 0))
      home.set([])
      home.refresh.mockReset()
    })
    afterEach(() => globalThis.history.replaceState(null, '', '/'))

    it('says how many were not searched, reads nothing by itself, and on a press searches the whole of each', async () => {
      says('a', 'a pear')
      home.set([whole('a')])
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
      // The Session goes on: what was read stays, and the same words said again are found again.
      act(() => says('b', 'a quince'))
      expect(shown()[0]).toBe('2 matches')
      act(() => says('b', 'a grape'))
      for (const [each, count] of [['quince', '2 matches'], ['plum', '1 match'], ['grape', '1 match']] as const) {
        fireEvent.change(input, { target: { value: each } })
        expect([each, shown()[0], line()]).toEqual([each, count, null])
      }
    })

    it('what the window heard before the read is found as often as it was said, also when the window drops it later', async () => {
      says('a', 'a pear')
      acceptAgentEvent({ sessionId: 'b', event: { type: 'state', state: 'busy', error: null } })
      says('b', 'a plum')
      says('b', 'a plum')
      says('b', 'a quince')
      home.set([whole('a'), file('b', -60_000, 0)])
      // The file has these two plums and one from before the window; the second quince is not in it yet.
      says('b', 'a quince')
      main.transcript = (_id, before) => (before === undefined ? window('a quince', 400) : window('a plum', { 400: 200, 200: 100 }[before] ?? 0))
      const input = find('plum')
      press('Search it too')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      const count = (query: string) => {
        fireEvent.change(input, { target: { value: query } })
        return shown()[0]
      }
      expect([count('plum'), count('quince')]).toEqual(['3 matches', '2 matches'])
      act(() => says('b', 'a plum'))
      expect([count('plum'), count('quince')]).toEqual(['4 matches', '2 matches'])
      act(() => useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, b: { ...logs.b!, events: logs.b!.events.slice(3), first: 3 } } })))
      expect([count('plum'), count('quince'), line()]).toEqual(['4 matches', '2 matches', null])
    })

    it.each<[string, () => HistorySession[], boolean]>([
      ['the history does not name one that this window has', () => [whole('a')], true],
      ['it names every one this window has', () => [whole('a'), whole('b')], false],
    ])('reads the history again when the bar opens and %s', (_, history, isRead) => {
      says('a', 'a pear')
      says('b', 'a grape')
      home.set(history())
      home.refresh.mockImplementation(() => home.set([whole('a'), whole('b')]))
      find('grape')
      expect(home.refresh.mock.calls).toEqual(isRead ? [['/repo/one']] : [])
      expect(line()).toBeNull()
    })

    it('does not read the history again for one that this window has nothing of', () => {
      says('a', 'a pear')
      home.set([whole('a')])
      find('pear')
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
      expect(home.refresh).not.toHaveBeenCalled()
    })

    it('one that goes on while it is read is searched whole', async () => {
      let answer = (): void => undefined
      main.hold = new Promise((done) => (answer = done))
      says('a', 'a pear')
      home.set([whole('a')])
      const input = find('plum')
      press('Search it too')
      // The file has the quince already, and not the grape.
      act(() => says('b', 'a quince'))
      act(() => says('b', 'a grape'))
      await act(async () => answer())
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      for (const each of ['plum', 'quince', 'grape']) {
        fireEvent.change(input, { target: { value: each } })
        expect([each, shown()[0]]).toEqual([each, '1 match'])
      }
    })

    it.each<[string, () => void]>([
      ['its file began before: a Resume, or a window loaded anew', () => home.set([whole('a'), file('b', -60_000, 0)])],
      ['the history does not name it', () => home.set([whole('a')])],
      ['the history is of an earlier visit', () => home.set([whole('a'), whole('b')], true)],
      ['the history does not say when it began', () => home.set([whole('a'), { ...whole('b'), firstAt: undefined }])],
      ['another program wrote on after it', () => home.set([whole('a'), file('b', 0, 60_000)])],
      ['the window dropped its oldest events', () => {
        home.set([whole('a'), whole('b')])
        useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, b: { ...logs.b!, first: 1 } } }))
      }],
    ])('one the window has events of is not searched when %s', (_, given) => {
      says('a', 'a pear')
      says('b', 'a grape')
      home.set([whole('a'), whole('b')])
      find('grape')
      expect(line()).toBeNull()
      act(given)
      expect(line()!.textContent).toMatch(/^[12] Sessions? not searched/u)
      expect(within(line()!).getByRole('status').title).toBe('This window does not have their whole text now')
      // What there is of it is found all the same.
      expect(shown()[0]).toBe('1 match')
    })

    it('one that runs here is searched whole though its file has later records; once it ended, they are of another program', () => {
      const is = (state: 'busy' | 'closed') => act(() => acceptAgentEvent({ sessionId: 'b', event: { type: 'state', state, error: null } }))
      says('a', 'a pear')
      is('busy')
      home.set([whole('a'), file('b', 0, 60_000)])
      find('pear')
      expect(line()).toBeNull()
      is('closed')
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
    })

    it('on a Linked machine, whose clock is another, only a read tells that the text is whole', async () => {
      globalThis.history.replaceState(null, '', '/?machine=mini')
      says('a', 'a pear')
      says('b', 'a grape')
      const [a, b] = [file('a', 3_600_000, 3_600_000), file('b', 3_600_000, 3_600_000)]
      home.set([a, b])
      find('plum')
      press('Search them too')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      act(() => home.set([a, file('b', 3_600_000, 3_700_000)]))
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
    })

    it('one that was read is not searched any more when its file grew without a word here, or the window dropped events since', async () => {
      says('a', 'a pear')
      says('b', 'a grape')
      home.set([whole('a'), file('b', -60_000, 0)])
      find('plum')
      press('Search it too')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      act(() => home.set([whole('a'), file('b', -60_000, 60_000)]))
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
      press('Search it too')
      await waitFor(() => expect(line()).toBeNull(), { timeout: ms(10_000) })
      // Of the one event that was there at the read nothing is lost; of a second one something is.
      const dropped = (first: number) => act(() => useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, b: { ...logs.b!, first } } })))
      dropped(1)
      expect(line()).toBeNull()
      dropped(2)
      expect(line()!.textContent).toBe('1 Session not searchedSearch it too')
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
      expect(line()!.textContent).toBe('Reading 1 of 1 Session…')
      // No file, or a thread of Codex that main does not know now: that is not read either.
      await waitFor(() => expect(line()!.textContent).toBe('1 Session could not be readTry again'), { timeout: ms(10_000) })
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
