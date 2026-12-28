// The comments on a Session's messages not sent yet, on every way out of that Session and back (worfy-polish ticket
// 368): the owner found something attached to the message field gone after a visit to another Session. Each test writes a
// comment by selecting words of an answer in the whole Session view, goes one way — the picker of the header, a double
// click on the Canvas, a Session that ended, an old Session, another Project, the Orchestrator, a Product Session, a
// fourth Session on one Node, a restart — and looks for it in the tray over the field. Rendered against a fake bridge.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import type { LayoutNode, LayoutState } from '../../src/shared/layout/types'

// Compiles the view while the file loads; each test evaluates a fresh copy (vi.resetModules).
await import('../../src/renderer/session/SessionView')

const A = 'alpha-0000000a'
const B = 'beta-0000000b'
const PROJECTS = {
  projects: [
    { id: A, name: 'alpha', path: '/repo/alpha', branch: 'main' },
    { id: B, name: 'beta', path: '/repo/beta', branch: 'main' },
  ],
  activeId: A,
  revision: 1,
}
const S_ONE = '11111111-1111-4111-8111-111111111111'
const S_TWO = '22222222-2222-4222-8222-222222222222'
const S_OLD = '33333333-3333-4333-8333-333333333333'
const S_ORCH = '44444444-4444-4444-8444-444444444444'
const S_ADVISOR = '55555555-5555-4555-8555-555555555555'
const S_BETA = '66666666-6666-4666-8666-666666666666'

const node = (id: string, kind: string, data: Record<string, unknown>): LayoutNode => ({ id, kind, x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data })
const LAYOUTS: Record<string, LayoutNode[]> = {
  [A]: [
    node('orch-a', 'orchestrator', { sessionId: S_ORCH }),
    node('node-one', 'session', { origin: 'worfy', sessionId: S_ONE }),
    node('node-two', 'session', { origin: 'worfy', sessionId: S_TWO }),
    node('node-advisor', 'session', { origin: 'worfy', sessionId: S_ADVISOR }),
    node(`session:${S_OLD}`, 'session', { sessionId: S_OLD, origin: 'external', source: 'terminal', cwd: '/repo/alpha', name: 'old one' }),
  ],
  [B]: [node('orch-b', 'orchestrator', { sessionId: S_BETA })],
}
const session = (nodeId: string, sessionId: string, fields: Partial<SessionNodeView> = {}): SessionNodeView => ({
  projectId: A, nodeId, vendor: 'claude', sessionId, sdkSessionId: sessionId, state: 'idle', error: null, cwd: '/repo/alpha', model: null, version: 1, ...fields,
})
const orchestrator = (projectId: string, nodeId: string) => ({ projectId, nodeId, sessionId: projectId === A ? S_ORCH : S_BETA, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
const layoutOf = (projectId: string): LayoutState => ({ projectId, layout: { nodes: LAYOUTS[projectId]!, viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })

let listeners: { channel: string; handler: (payload: unknown) => void }[] = []
const emit = (channel: string, payload: unknown) => act(() => listeners.forEach((each) => (each.channel === channel ? each.handler(payload) : undefined)))
const agentEvent = (sessionId: string, event: AgentEvent) => emit('agent.event', { sessionId, event })

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  listeners = []
  const projectOf = (input: unknown) => (input as { projectId: string }).projectId
  const answers: Record<string, (input: unknown) => unknown> = {
    'projects.list': () => PROJECTS,
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'claudeHome.subagents': () => ({ found: true, signals: [], files: [] }),
    'layout.get': (input) => layoutOf(projectOf(input)),
    'layout.apply': (input) => layoutOf(projectOf(input)),
    'sessions.views': (input) => ({ views: projectOf(input) === A ? [session('node-one', S_ONE), session('node-two', S_TWO), session('node-advisor', S_ADVISOR, { kind: 'product' })] : [] }),
    'orchestrator.open': (input) => orchestrator(projectOf(input), projectOf(input) === A ? 'orch-a' : 'orch-b'),
    'orchestrator.view': (input) => {
      const { nodeId } = input as { nodeId: string }
      return { view: nodeId === 'orch-a' ? orchestrator(A, nodeId) : nodeId === 'orch-b' ? orchestrator(B, nodeId) : null }
    },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => Promise.resolve(channel in answers ? { ok: true, value: answers[channel]!(input) } : { ok: false, error: `no ${channel}` }),
    on: (channel: string, handler: (payload: unknown) => void) => listeners.push({ channel, handler }),
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  cleanup()
  // Their late writes must not come into the next test's storage.
  ;(await import('../../src/renderer/session/quote-store')).forgetQuotesInMemory()
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))))
const shownNode = () => screen.getByTestId('session-view').dataset['nodeId']

async function open(projectId = A) {
  const projects = await import('../../src/renderer/projects/useProjects')
  projects.acceptProjectsState(PROJECTS)
  const navigation = await import('../../src/renderer/session/navigation')
  const { SessionView } = await import('../../src/renderer/session/SessionView')
  const element = (id: string) => <SessionView projectId={id} projectName={id === A ? 'alpha' : 'beta'} />
  const view = render(element(projectId))
  await settle()
  return {
    navigation,
    /** What a double click on a Node of the Canvas does, whether its Session runs or not. */
    canvas: async (nodeId: string, external?: string) => {
      act(() => navigation.openSession({ nodeId, projectId: A, ...(external === undefined ? {} : { external: { sessionId: external } }) }))
      await settle()
      expect(shownNode()).toBe(nodeId)
    },
    project: async (id: string) => {
      view.rerender(element(id))
      await settle()
    },
  }
}

/** Picks a Session in «All Sessions», the menu at the end of the row of tabs. */
async function pick(nodeId: string) {
  fireEvent.click(screen.getByTestId('session-all'))
  const row = await vi.waitFor(() => {
    const found = screen.getAllByTestId('session-all-item').find((each) => each.dataset['nodeId'] === nodeId)
    if (found === undefined) throw new Error(`no row of ${nodeId}`)
    return found
  })
  fireEvent.click(row)
  await settle()
  expect(shownNode()).toBe(nodeId)
}

/** Writes and saves a comment on an answer of the shown Session `sessionId`. */
async function comment(sessionId: string, value = 'Keep it.') {
  agentEvent(sessionId, { type: 'text', text: 'The lint step is fast.', messageId: 'm1', parentToolUseId: null, synthetic: false })
  const row = await vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-quote-anchor]')
    if (found === null) throw new Error('no answer drawn')
    return found
  })
  const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT).nextNode() as Text
  const range = document.createRange()
  range.setStart(words, 4)
  range.setEnd(words, 13)
  const chosen = document.getSelection()!
  chosen.removeAllRanges()
  chosen.addRange(range)
  fireEvent.mouseDown(row, { button: 0 })
  fireEvent.mouseUp(row)
  fireEvent.click(await screen.findByTestId('quote-button'))
  fireEvent.change(await screen.findByTestId('quote-popover-text'), { target: { value } })
  await act(async () => void fireEvent.click(screen.getByTestId('quote-popover-save')))
  expect(tray()).toContain('1 comment')
}
const tray = () => screen.queryByTestId('quote-tray')?.textContent ?? null

describe('a comment not sent yet is in the tray again', () => {
  it('another Session picked in the header, and back', async () => {
    const { canvas } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    await pick('node-two')
    expect(tray()).toBeNull()
    await pick('node-one')
    expect(tray()).toContain('1 comment')
  })

  it('another Session opened from the Canvas, and back', async () => {
    const { canvas, navigation } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    act(() => navigation.setView('canvas'))
    await canvas('node-two')
    expect(tray()).toBeNull()
    await canvas('node-one')
    expect(tray()).toContain('1 comment')
  })

  it('its Session ended: its Node shows the transcript read-only, and the comment is there once it is resumed', async () => {
    const { canvas } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    emit('sessions.changed', session('node-one', S_ONE, { state: 'closed', version: 2 }))
    await canvas('node-one', S_ONE)
    expect(screen.getByTestId('session-view').dataset['readOnly']).toBe('true')
    expect(tray()).toBeNull()
    // Resume as main tells it (agent/node-sessions.ts): a Session with an id of its own that names the one it resumes.
    for (const [index, id] of ['starting-node-one', 'pending-7'].entries()) {
      emit('sessions.changed', session('node-one', id, { sdkSessionId: S_ONE, state: 'starting', version: 3 + index }))
      await canvas('node-one')
      expect(tray()).toContain('1 comment')
    }
    agentEvent(S_ONE, { type: 'renamed', from: 'pending-7', newConversation: false })
    emit('sessions.changed', session('node-one', S_ONE, { version: 5 }))
    await settle()
    expect(tray()).toContain('1 comment')
  })

  it('an old Session looked at read-only, and back', async () => {
    const { canvas } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    await canvas(`session:${S_OLD}`, S_OLD)
    expect(tray()).toBeNull()
    await canvas('node-one')
    expect(tray()).toContain('1 comment')
  })

  it('another Project, and back', async () => {
    const { canvas, project } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    await project(B)
    expect(shownNode()).toBe('orch-b')
    expect(tray()).toBeNull()
    await project(A)
    expect(shownNode()).toBe('node-one')
    expect(tray()).toContain('1 comment')
  })

  it('the Orchestrator’s, and a Product Session’s: each keeps its own', async () => {
    const { canvas } = await open()
    expect(shownNode()).toBe('orch-a')
    await comment(S_ORCH)
    await canvas('node-advisor')
    expect(tray()).toBeNull()
    await comment(S_ADVISOR)
    await canvas('node-two')
    expect(tray()).toBeNull()
    await pick('orch-a')
    expect(tray()).toContain('1 comment')
    await pick('node-advisor')
    expect(tray()).toContain('1 comment')
  })

  // The one loss of a comment found: only the three Sessions of a Node changed last kept theirs.
  it('three more Sessions on the same Node were commented since: the first, resumed, has its own', async () => {
    const { canvas } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    for (const [index, id] of ['a', 'b', 'c'].map((letter) => `${letter.repeat(8)}-1111-4111-8111-111111111111`).entries()) {
      emit('sessions.changed', session('node-one', id, { version: 2 + index }))
      await settle()
      expect(tray()).toBeNull()
      await comment(id, `for ${id}`)
    }
    emit('sessions.changed', session('node-one', S_ONE, { version: 9 }))
    await settle()
    expect(tray()).toContain('1 comment')
  })

  it('worfy started again', async () => {
    const first = await open()
    await first.canvas('node-one')
    await comment(S_ONE)
    cleanup()
    window.dispatchEvent(new Event('pagehide'))
    vi.resetModules()
    listeners = []
    const second = await open()
    await second.canvas('node-one')
    expect(tray()).toContain('1 comment')
  })
})

describe('/clear while a message with a comment waits in the queue', () => {
  it('removed from the queue of the new conversation, its comment is back in the tray', async () => {
    const { canvas } = await open()
    await canvas('node-one')
    await comment(S_ONE)
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke as (channel: string, input: unknown) => Promise<unknown>
    let text = ''
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel === 'agent.send') text = (input as { text: string }).text
      if (channel === 'agent.queueRemove') return Promise.resolve({ ok: true, value: { removed: true } })
      return channel === 'agent.send' ? Promise.resolve({ ok: true, value: { text } }) : invoke(channel, input)
    }) as typeof bridge.invoke
    await act(async () => void fireEvent.keyDown(screen.getByRole('textbox', { name: /^Message / }), { key: 'Enter' }))
    agentEvent(S_ONE, { type: 'queue', items: [{ id: 'q1', text }], paused: false })
    expect(screen.getByTestId('quote-waiting').textContent).toContain('1 comment')
    agentEvent(S_TWO.replace('2', 'c'), { type: 'renamed', from: S_ONE, newConversation: true })
    emit('sessions.changed', session('node-one', S_TWO.replace('2', 'c'), { version: 2 }))
    await settle()
    expect(screen.getByTestId('quote-waiting').textContent).toContain('1 comment')
    fireEvent.click(screen.getByTestId('queue-chip'))
    await act(async () => void fireEvent.click(screen.getByTestId('queue-remove')))
    await vi.waitFor(() => expect(tray()).toContain('1 comment'))
    expect(screen.queryByTestId('quote-waiting')).toBeNull()
  })
})
