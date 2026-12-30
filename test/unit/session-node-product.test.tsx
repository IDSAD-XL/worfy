// A Product Session's Node on the Canvas (src/renderer/canvas/nodes/SessionNode.tsx,
// worfy-product-session ticket 06): still a Session Node, told apart by the label «Product Session»
// where a plain Session's Node says «Session». The kind comes from the Node's data, and from main's
// view while the Session runs.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { installHeaderLayout, menuItems, type HeaderLayout } from './session-header-layout'

// Imported once while the file is collected (see session-node-drop.test.tsx): the first import of
// the Node transforms every renderer module it reaches, too slow for one test on a loaded machine.
const { TITLE_MIN } = await import('../../src/renderer/canvas/nodes/SessionNode')

const ROOT = '/Users/test/projects/demo'
const PROJECT = { id: 'demo-0000000a', name: 'demo', path: ROOT, branch: 'main' }
const NODE = 'session-node-1'
const SAVED = 'dddddddd-0000-4000-8000-000000000004'

/** main's views of the Node's Session: none means it is not running. */
let views: SessionNodeView[]
/** Every `layout.apply` the Node sent, oldest first. */
let applied: unknown[]
/** Every channel the Node asked, oldest first. */
let asked: string[]
/** Every operation the Node gave the Canvas (useLayoutOps), oldest first. */
let operations: unknown[]
/** Draws the Node mount() drew again, with these fields of its layout Node (`keep`, `pinned`). */
let redraw: (fields: Record<string, unknown>) => void

const view = (over: Partial<SessionNodeView> = {}): SessionNodeView => ({
  projectId: PROJECT.id,
  nodeId: NODE,
  vendor: 'claude',
  sessionId: 'live-1',
  sdkSessionId: null,
  state: 'idle',
  error: null,
  cwd: ROOT,
  model: null,
  version: 1,
  ...over,
})

beforeEach(() => {
  vi.resetModules()
  views = []
  applied = []
  asked = []
  operations = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push(channel)
      if (channel === 'layout.apply') applied.push(input)
      const value: unknown =
        channel === 'projects.list'
          ? { projects: [PROJECT], activeId: PROJECT.id, revision: 1 }
          : channel === 'claudeHome.sessions'
            ? { live: [], history: [] }
            : channel === 'claudeHome.live'
              ? { live: [] }
              : channel === 'sessions.views'
                ? { views }
                : undefined
      return Promise.resolve(value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Why main refuses each operation, when a test says so. */
let refusal: string | undefined
afterEach(() => {
  refusal = undefined
})

/** Renders a Session Node with `data` and answers it once its status chip says `status`. */
async function mount(data: Record<string, unknown>, status: string, fields: Record<string, unknown> = {}): Promise<HTMLElement> {
  const { default: SessionNode } = await import('../../src/renderer/canvas/nodes/SessionNode')
  // The Canvas's own operations, as the Canvas gives them to its Nodes: Keep, Hide and Remove go there.
  const { LayoutOpsContext } = await import('../../src/renderer/canvas/useLayout')
  const ops = { apply: (op: unknown) => (operations.push(op), Promise.resolve(refusal)) } as unknown as Parameters<typeof LayoutOpsContext.Provider>[0]['value']
  const draw = (more: Record<string, unknown>) => {
    const props = { id: NODE, data: { node: { id: NODE, kind: 'session', data, ...more } }, selected: false } as unknown as CanvasNodeProps
    return (
      <ReactFlowProvider>
        <LayoutOpsContext.Provider value={ops}>
          <SessionNode {...props} />
        </LayoutOpsContext.Provider>
      </ReactFlowProvider>
    )
  }
  const { rerender } = render(draw(fields))
  redraw = (more) => rerender(draw(more))
  await vi.waitFor(() => expect(screen.getByTestId('session-node').getAttribute('data-status')).toBe(status))
  return screen.getByTestId('session-node')
}

describe('the label of a Product Session on the Canvas', () => {
  it('a new Node of kind product says «Product Session», in its label and in its name', async () => {
    const node = await mount({ origin: 'worfy', kind: 'product' }, 'new')
    expect(screen.getByTestId('session-node-kind').textContent).toBe('Product Session')
    expect(node.getAttribute('aria-label')).toBe('New Product Session')
    expect(node.getAttribute('data-session-kind')).toBe('product')
    expect(screen.getByTestId('session-node-title').textContent).toBe('New Product Session')
  })

  it('a finished one keeps the label, and its name says Product Session, not Session', async () => {
    const node = await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'finished')
    expect(screen.getByTestId('session-node-kind').textContent).toBe('Product Session')
    expect(node.getAttribute('aria-label')).toBe(`Product Session ${SAVED.slice(0, 8)}`)
  })

  it('a running one takes the kind from main’s view as well', async () => {
    views = [view({ kind: 'product' })]
    await mount({ origin: 'worfy' }, 'idle')
    expect(screen.getByTestId('session-node-kind').textContent).toBe('Product Session')
  })

  it('a plain Session has no such label and is named a Session, as before', async () => {
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect(screen.queryByTestId('session-node-kind')).toBeNull()
    expect(node.getAttribute('data-session-kind')).toBeNull()
    expect(node.getAttribute('aria-label')).toBe(`Session ${SAVED.slice(0, 8)}`)
    expect(screen.getByTestId('session-node-title').textContent).toBe(`Session ${SAVED.slice(0, 8)}`)
  })

  it('a kind this build does not know is no Product Session', async () => {
    await mount({ origin: 'worfy', kind: 'later-kind', sessionId: SAVED }, 'finished')
    expect(screen.queryByTestId('session-node-kind')).toBeNull()
  })
})

describe('Archive on a Session Node (worfy-product-session ticket 37)', () => {
  it('a finished Product Session offers Archive: one `archive` of this Node alone, sent with the screen as the user\'s gesture', async () => {
    await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'finished')
    const archive = screen.getByTestId('session-node-archive')
    expect(archive.textContent).toBe('Archive')
    expect((archive as HTMLButtonElement).disabled).toBe(false)
    expect(archive.getAttribute('title')).toMatch(/nothing is deleted/)
    // Not in the header beside the title: there it left a 300 px Node's title no room (CI windows-e2e of PR #2194).
    expect(screen.getByTestId('session-node-title').parentElement!.contains(archive)).toBe(false)
    fireEvent.click(archive)
    await vi.waitFor(() => expect(applied).toHaveLength(1))
    expect(applied[0]).toMatchObject({ projectId: PROJECT.id, op: { op: 'archive', nodes: [{ id: NODE }] } })
    expect((applied[0] as { screen?: unknown }).screen).toEqual(expect.any(String))
  })

  it('a plain finished Session offers it too', async () => {
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect((screen.getByTestId('session-node-archive') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a running Session offers it inactive, saying why; a click sends nothing', async () => {
    views = [view({ kind: 'product' })]
    await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'idle')
    const running = screen.getByTestId('session-node-archive') as HTMLButtonElement
    expect(running.disabled).toBe(true)
    expect(running.getAttribute('title')).toBe('Close the Session before archiving its Node')
    fireEvent.click(running)
    expect(applied).toEqual([])
  })

  it('a kept Node offers it inactive, as main would drop it from the archive; Keep is named first', async () => {
    await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'finished', { keep: true, pinned: true })
    const kept = screen.getByTestId('session-node-archive') as HTMLButtonElement
    expect(kept.disabled).toBe(true)
    expect(kept.getAttribute('title')).toBe('Kept on the Canvas: press Kept to let it go first')
  })

  it('a pinned Node without Keep offers it inactive too, saying it is pinned', async () => {
    await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'finished', { pinned: true })
    const pinned = screen.getByTestId('session-node-archive') as HTMLButtonElement
    expect(pinned.disabled).toBe(true)
    expect(pinned.getAttribute('title')).toBe('Pinned to the screen: unpin it first')
    fireEvent.click(pinned)
    expect(applied).toEqual([])
  })

  it('a Session that has not started offers it inactive, saying why', async () => {
    await mount({ origin: 'worfy', kind: 'product' }, 'new')
    const fresh = screen.getByTestId('session-node-archive') as HTMLButtonElement
    expect(fresh.disabled).toBe(true)
    expect(fresh.getAttribute('title')).toBe('Nothing to archive yet: the Session has not started')
    expect(applied).toEqual([])
  })
})

// worfy-polish ticket 153: when the header has no room for the title at its minimum, the header's buttons
// go into one «⋯» menu, one at a time from the end (Remove, Hide, Keep), the action of the state last.
// The menu's items are the same actions, with the same names, tooltips and inactive states.
describe('the header of a worfy Session Node: buttons into the «⋯» menu before the title gets unreadable', () => {
  let layout: HeaderLayout | undefined
  afterEach(() => {
    cleanup()
    layout?.restore()
    layout = undefined
  })

  /** The names of the buttons in the header itself. */
  const headerButtons = (): string[] => within(screen.getByTestId('session-node-header')).queryAllByRole('button').map((button) => button.textContent ?? '')
  const menu = () => screen.getByRole('menu', { name: 'Session actions' })

  it('a wide header keeps every button outside, and there is no menu', async () => {
    layout = installHeaderLayout(600)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', 'Remove'])
    expect(screen.queryByTestId('session-node-more')).toBeNull()
  })

  it('a 240 px header puts them all in the menu, the title keeps its minimum, and the items are the same actions', async () => {
    layout = installHeaderLayout(240)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect(headerButtons()).toEqual(['⋯'])
    expect(layout.titleWidth()).toBeGreaterThanOrEqual(TITLE_MIN)
    fireEvent.click(screen.getByTestId('session-node-more'))
    const items = menuItems(menu())
    expect(items.map((item) => item.textContent)).toEqual(['Resume', 'Keep', 'Hide', 'Remove'])
    expect(items.map((item) => item.getAttribute('title'))).toEqual([
      'Continue this Session in worfy',
      'Keep this Session on the Canvas: the archive leaves it',
      'Hide the Node; the Session goes on',
      'Remove the Node; the transcript stays',
    ])
    expect(within(menu()).getByRole('menuitemcheckbox', { name: 'Keep' }).getAttribute('aria-checked')).toBe('false')
    expect(items.every((item) => item.getAttribute('aria-disabled') !== 'true')).toBe(true)
    // Choosing an item runs its action, as the button does: Resume starts the Session.
    await act(async () => {
      fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Resume' }))
    })
    await vi.waitFor(() => expect(asked).toContain('sessions.start'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByTestId('session-node-more'))
    await act(async () => {
      fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Hide' }))
    })
    expect(operations).toEqual([{ op: 'hide', id: NODE, hidden: true }])
    fireEvent.click(screen.getByTestId('session-node-more'))
    await act(async () => {
      fireEvent.click(within(menu()).getByRole('menuitemcheckbox', { name: 'Keep' }))
    })
    expect(operations.at(-1)).toEqual({ op: 'keep', id: NODE, keep: true })
  })

  it('a header a little short goes one button at a time from the end, and a button comes back only with room to spare', async () => {
    // FIXED + TITLE_MIN + 4 buttons is 404 px; with Remove in the menu, 374 px.
    layout = installHeaderLayout(390)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', '⋯'])
    expect(screen.getByTestId('session-node-title').style.minWidth).toBe(`${TITLE_MIN}px`)
    // Just wide enough for Remove again: it stays in the menu, so it does not jump back and forth at the edge.
    layout.resize(405)
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', '⋯'])
    layout.resize(420)
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', 'Remove'])
    layout.resize(400)
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', '⋯'])
  })

  it('a menu open while every button comes back out does not open by itself when one goes into the menu again', async () => {
    layout = installHeaderLayout(390)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    fireEvent.click(screen.getByTestId('session-node-more'))
    expect(menu()).toBeTruthy()
    layout.resize(420)
    expect(screen.queryByTestId('session-node-more')).toBeNull()
    layout.resize(390)
    expect(headerButtons()).toEqual(['Resume', 'Keep', 'Hide', '⋯'])
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('an open menu stays open, the same menu, when a button\'s name changes (Keep to Kept)', async () => {
    layout = installHeaderLayout(240)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    fireEvent.click(screen.getByTestId('session-node-more'))
    const open = menu()
    act(() => redraw({ keep: true }))
    expect(menu()).toBe(open)
    expect(within(open).getByRole('menuitemcheckbox', { name: 'Kept' }).getAttribute('aria-checked')).toBe('true')
    // Once it closes, the header is measured again from every button outside: 240 px still takes them all.
    act(() => fireEvent.keyDown(open, { key: 'Escape' }))
    await vi.waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(headerButtons()).toEqual(['⋯'])
  })

  it('a running Session: Remove in the menu is inactive, saying why, and choosing it sends nothing', async () => {
    views = [view()]
    layout = installHeaderLayout(240)
    await mount({ origin: 'worfy', sessionId: SAVED }, 'idle')
    expect(headerButtons()).toEqual(['⋯'])
    fireEvent.click(screen.getByTestId('session-node-more'))
    expect(menuItems(menu()).map((item) => item.textContent)).toEqual(['Close', 'Keep', 'Hide', 'Remove'])
    const remove = within(menu()).getByRole('menuitem', { name: 'Remove' })
    expect(remove.getAttribute('aria-disabled')).toBe('true')
    expect(remove.getAttribute('title')).toBe('Close the Session before removing its Node')
    await act(async () => {
      fireEvent.click(remove)
    })
    expect(operations).toEqual([])
    expect(screen.getByRole('menu', { name: 'Session actions' })).toBeTruthy()
  })
})

// worfy-agent-activity ticket 03: while a turn runs, a Session Node says what its agent does now and how long this step
// has taken (agent-status.ts, ticket 02), where it said «Working…». The line is one line, cut to the Node's width. Once
// the turn ended, the Node is as before.
describe('the status line of a running Session on its Node', () => {
  const T0 = Date.parse('2026-12-04T10:00:00.000Z')
  const LONG = 'pnpm vitest --project node test/unit/a-test-file-with-a-name-long-enough-to-be-cut.test.ts'
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  /** The live events of the Node's Session, as main sends them. */
  const send = async (...events: unknown[]): Promise<void> => {
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    act(() => events.forEach((event) => acceptAgentEvent({ sessionId: 'live-1', event } as Parameters<typeof acceptAgentEvent>[0])))
  }
  /** main's next view of the Session. */
  const change = async (over: Partial<SessionNodeView>): Promise<void> => {
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    act(() => acceptSessionNodeView(view(over)))
  }
  const clock = (now: number): void => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(now)
  }
  const prompt = (at: number) => ({ type: 'prompt', text: 'Map the code', at })
  const call = (id: string, name: string, input: unknown, at: number) => ({ type: 'tool_use', id, name, input, parentToolUseId: null, at })
  const turnEnd = (at: number) => ({
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: 'Done',
    costUsd: 0,
    durationMs: 1000,
    numTurns: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: 'completed',
    interrupted: false,
    at,
  })

  it('a busy Session: the line stands where «Working…» stood, with the time of the step; once the turn ended, the Node is as before', async () => {
    clock(T0 + 3000)
    views = [view({ state: 'busy' })]
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'busy')
    await send(prompt(T0), call('t1', 'Read', { file_path: '/repo/src/deep/folder/notes.md' }, T0 + 1000))
    expect(within(node).getByTestId('session-node-line-text').textContent).toBe('Reading notes.md')
    expect(within(node).getByTestId('session-node-line-time').textContent).toBe('· 2 s')
    expect(node.textContent).not.toContain('Working…')
    act(() => vi.advanceTimersByTime(2000))
    expect(within(node).getByTestId('session-node-line-time').textContent).toBe('· 4 s')
    // The turn ended: no line, and the Node says what it said before the ticket.
    await send({ type: 'tool_result', toolUseId: 't1', content: 'ok', isError: false, parentToolUseId: null, at: T0 + 5000 }, turnEnd(T0 + 6000))
    await change({ state: 'idle', version: 2 })
    expect(within(node).queryByTestId('session-node-line')).toBeNull()
    expect(node.textContent).toContain('No answer yet')
  })

  it('a long line is one line cut to the Node\'s width; the Session\'s last answer stays under it while the turn runs', async () => {
    clock(T0 + 3000)
    views = [view({ state: 'busy' })]
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'busy')
    await send(
      { type: 'text', text: 'Mapped the first half', messageId: 'm1', parentToolUseId: null, synthetic: false, at: T0 - 5000 },
      turnEnd(T0 - 4000),
      prompt(T0),
      call('t2', 'Bash', { command: LONG }, T0 + 1000),
    )
    const text = within(node).getByTestId('session-node-line-text')
    // The argument cut to 48 characters by the line's rules, and the line cut again to the width of the Node.
    expect(text.textContent).toBe(`Running ${LONG.slice(0, 47)}…`)
    expect(text.style.textOverflow).toBe('ellipsis')
    expect(text.style.whiteSpace).toBe('nowrap')
    expect(text.style.overflow).toBe('hidden')
    expect(within(node).getByTestId('session-node-line').getAttribute('title')).toBe(text.textContent)
    const answer = within(node).getByTestId('session-node-answer')
    expect(answer.textContent).toBe('Mapped the first half')
    // The line stands above the answer.
    expect(within(node).getByTestId('session-node-line').compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a turn without an answer keeps the room of the Node\'s body under the line, as «Working…» had it', async () => {
    clock(T0 + 2000)
    views = [view({ state: 'busy' })]
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'busy')
    await send(prompt(T0), call('t5', 'Read', { file_path: 'notes.md' }, T0 + 1000))
    const filler = within(node).getByTestId('session-node-quiet')
    expect(filler.textContent).toBe('')
    expect(filler.style.flex).toContain('1')
    expect(within(node).getByTestId('session-node-line').compareDocumentPosition(filler) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a window opened while the Session waits for a permission: no events of the request here, the Node still says it waits, with no time', async () => {
    clock(T0 + 4000)
    views = [view({ state: 'needs_permission' })]
    // The store of this window is empty: the turn and its request came before it opened.
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'needs permission')
    expect(within(node).getByTestId('session-node-line-text').textContent).toBe('Waiting for your permission')
    expect(within(node).queryByTestId('session-node-line-time')).toBeNull()
    expect(node.textContent).not.toContain('Thinking…')
    // A step of the turn after the answer: the line follows the events again.
    await change({ state: 'busy', version: 2 })
    await send(call('t6', 'Read', { file_path: 'notes.md' }, T0 + 4000))
    expect(within(node).getByTestId('session-node-line-text').textContent).toBe('Reading notes.md')
    expect(within(node).getByTestId('session-node-line-time').textContent).toBe('· 0 s')
  })

  it('a Session that waits for a permission says so, with the time since it asked', async () => {
    clock(T0 + 4000)
    views = [view({ state: 'needs_permission' })]
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'needs permission')
    await send(prompt(T0), call('t3', 'Bash', { command: 'rm -rf build' }, T0 + 1000), {
      type: 'permission_request',
      requestId: 'r1',
      subject: 'Bash',
      toolName: 'Bash',
      toolUseId: 't3',
      input: { command: 'rm -rf build' },
      title: null,
      description: null,
      blockedPath: null,
      suggestions: [],
      options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
      at: T0 + 2000,
    })
    expect(within(node).getByTestId('session-node-line-text').textContent).toBe('Waiting for your permission')
    expect(within(node).getByTestId('session-node-line-time').textContent).toBe('· 2 s')
  })

  it('a Session of Codex shows the line by the same rules, from its own items', async () => {
    clock(T0 + 2000)
    views = [view({ state: 'busy', vendor: 'codex' })]
    const node = await mount({ origin: 'worfy', sessionId: SAVED, vendor: 'codex' }, 'busy')
    await send(prompt(T0), call('item-1', 'commandExecution', { command: 'pnpm lint', cwd: '/repo' }, T0 + 1000))
    expect(within(node).getByTestId('session-node-line-text').textContent).toBe('Running pnpm lint')
    expect(within(node).getByTestId('session-node-line-time').textContent).toBe('· 1 s')
  })

  it('a Product Session\'s Node gets the same one line', async () => {
    clock(T0 + 2000)
    views = [view({ state: 'busy', kind: 'product' })]
    const node = await mount({ origin: 'worfy', kind: 'product', sessionId: SAVED }, 'busy')
    await send(prompt(T0), call('t4', 'Read', { file_path: 'docs/product/roadmap/map.md' }, T0 + 1000))
    expect(within(node).getAllByTestId('session-node-line-text').map((each) => each.textContent)).toEqual(['Reading map.md'])
  })
})

describe('Keep, Hide and Remove main refuses (worfy-polish ticket 536)', () => {
  it.each([
    ['a Node of worfy', { origin: 'worfy', sessionId: SAVED }],
    ['a read-only Node', { origin: 'external', sessionId: SAVED, source: 'terminal', cwd: '/' }],
  ])('%s: a toast says why', async (_name, data) => {
    refusal = 'the disk is full'
    await mount(data, 'finished')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    for (const [name, words] of [['Keep', 'change Keep'], ['Hide', 'hide the Session'], ['Remove', 'remove the Session']] as const) {
      await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
      // One toast: the next refusal takes its place.
      expect(toasts.getState().toasts.filter(({ testId }) => testId === 'layout-refused').map(({ kind, text }) => [kind, text])).toEqual([['error', `Could not ${words}: the disk is full`]])
    }
    // It goes once main does the same, and with nothing else that goes well (ticket 605).
    refusal = undefined
    const press = async (name: string): Promise<string[]> => {
      await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
      return toasts.getState().toasts.flatMap(({ testId, text }) => (testId === 'layout-refused' ? [text] : []))
    }
    expect(await press('Keep')).toEqual(['Could not remove the Session: the disk is full'])
    expect(await press('Remove')).toEqual([])
  })

  it('data main saved takes away what it said of the same field, and not of another one (worfy-polish ticket 605)', async () => {
    const { sayRefused, settleRefused } = await import('../../src/renderer/canvas/said-refusal')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const patch = (data: Record<string, unknown>) => ({ op: 'patchData' as const, id: 'browser', data })
    const said = (): number => toasts.getState().toasts.filter(({ testId }) => testId === 'layout-refused').length
    act(() => sayRefused(undefined, patch({ profile: 'work' }), 'the disk is full'))
    act(() => settleRefused(undefined, patch({ url: 'https://example.com' })))
    expect(said()).toBe(1)
    act(() => settleRefused(undefined, patch({ profile: 'home' })))
    expect(said()).toBe(0)
  })
})
