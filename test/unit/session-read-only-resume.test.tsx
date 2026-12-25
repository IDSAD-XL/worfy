// The read-only Session view of a Session worfy started (worfy-polish ticket 75): after a restart of
// worfy, a Session Node's Session (a Product Session too) opens there while it does not run. The view
// says it is not running and offers Resume, which goes through `sessions.resume` — the path that keeps
// the Node's Vendor and kind — and then shows the live view; main's refusal shows in the view. A
// Session started in a terminal or Claude desktop keeps its old line and offers nothing. Where a Session was
// started goes by the rule of History (session-source.ts, ticket 375): the Orchestrator's conversations are
// worfy's, the current one opens the Orchestrator, and a Session that runs outside worfy offers no Resume. The
// panel is rendered against a fake bridge: no main process, no ~/.claude.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { readOnlyLine, worfyNodeOf } from '../../src/renderer/session/read-only-line'

const PROJECT = 'alpha-0000000a'
const ROOT = '/repo/alpha'
const SESSION = '75757575-7575-4757-8757-757575757575'
const NODE = 'node-product'

const sessionNode = (id: string, data: Record<string, unknown>) => ({ id, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data })
const PRODUCT_NODE = sessionNode(NODE, { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: SESSION })
const liveView = (state: string) => ({ projectId: PROJECT, nodeId: NODE, vendor: 'claude', kind: 'product', sessionId: 'pending-1', sdkSessionId: SESSION, state, error: null, cwd: ROOT, model: null, version: 1 })

let answers: Record<string, (input: unknown) => unknown>
/** Every call the renderer made, in order. */
const asked: { channel: string; input: unknown }[] = []
const resumes = () => asked.filter((call) => call.channel === 'sessions.resume').map((call) => call.input)
let nodes: unknown[]

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  nodes = [PRODUCT_NODE]
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Roadmap talk', size: 10, modifiedAt: 0, live: false, cwd: ROOT }] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'sessions.views': () => ({ views: [] }),
    'orchestrator.view': () => ({ view: null }),
    'sessions.resume': () => liveView('starting'),
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Opens the read-only view of SESSION (or of a Subagent of it) as the sidebar does, on `nodeId`, and renders it. */
async function openReadOnly(nodeId = NODE, agentId?: string) {
  const navigation = await import('../../src/renderer/session/navigation')
  const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
  navigation.openSession({ nodeId, projectId: PROJECT, external: { sessionId: SESSION } })
  render(<ExternalSessionPanel projectId={PROJECT} nodeId={nodeId} sessionId={SESSION} {...(agentId === undefined ? {} : { agentId })} />)
  // The Layout, the history and the views answer.
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0))
  })
  return navigation
}

describe('the line under the read-only transcript (read-only-line.ts)', () => {
  const worfy = { subagent: false, source: 'worfy', orchestrator: false, running: false, elsewhere: null, resumable: true } as const

  it('a worfy Session that does not run offers Resume; one that runs, its live view', () => {
    expect(readOnlyLine(worfy)).toEqual({ text: 'Not running — Resume to continue', action: 'resume' })
    expect(readOnlyLine({ ...worfy, running: true })).toEqual({ text: 'Running in worfy', action: 'open' })
  })

  it('one that runs outside worfy says where, and offers nothing; worfy running it wins over its process in the registry', () => {
    expect(readOnlyLine({ ...worfy, elsewhere: 'terminal' })).toEqual({ text: 'Still running in terminal', action: null })
    expect(readOnlyLine({ ...worfy, elsewhere: 'desktop' })).toEqual({ text: 'Still running in Claude desktop', action: null })
    expect(readOnlyLine({ ...worfy, orchestrator: true, elsewhere: 'terminal' })).toEqual({ text: 'Still running in terminal', action: null })
    expect(readOnlyLine({ ...worfy, running: true, elsewhere: 'terminal' })).toEqual({ text: 'Running in worfy', action: 'open' })
  })

  it("the Orchestrator's current conversation opens the Orchestrator; a Session of worfy main cannot resume offers nothing", () => {
    expect(readOnlyLine({ ...worfy, orchestrator: true })).toEqual({ text: "The Orchestrator's conversation", action: 'open' })
    expect(readOnlyLine({ ...worfy, resumable: false })).toEqual({ text: 'Read-only: started in worfy', action: null })
  })

  it('a Session started in a terminal or Claude desktop keeps its line and offers nothing; an unknown one names no place', () => {
    expect(readOnlyLine({ ...worfy, source: 'terminal' })).toEqual({ text: 'Read-only: started in terminal', action: null })
    expect(readOnlyLine({ ...worfy, source: 'desktop' })).toEqual({ text: 'Read-only: started in Claude desktop', action: null })
    expect(readOnlyLine({ ...worfy, source: null })).toEqual({ text: 'Read-only', action: null })
  })

  it("a Subagent's transcript stays read-only, of any Session", () => {
    expect(readOnlyLine({ ...worfy, subagent: true })).toEqual({ text: 'Read-only: Subagent transcript', action: null })
  })

  it("finds the worfy Node by the view's Node, else by the Session it names; never a Node worfy did not start", () => {
    const other = sessionNode('node-other', { origin: 'worfy', vendor: 'claude', sessionId: SESSION })
    const external = sessionNode(`session:${SESSION}`, { sessionId: SESSION, origin: 'external', source: 'terminal', cwd: ROOT })
    expect(worfyNodeOf([other, PRODUCT_NODE] as never, NODE, SESSION)?.id).toBe(NODE)
    expect(worfyNodeOf([external, PRODUCT_NODE] as never, `session:${SESSION}`, SESSION)?.id).toBe(NODE)
    expect(worfyNodeOf([external] as never, `session:${SESSION}`, SESSION)).toBeUndefined()
    expect(worfyNodeOf(undefined, NODE, SESSION)).toBeUndefined()
  })
})

describe('a Session with no transcript: closed after a /clear, before the next message (worfy-polish ticket 439)', () => {
  const REF = { projectId: PROJECT, sessionId: SESSION, snippetId: 'gone@0' }
  beforeEach(() => {
    for (const channel of ['claudeHome.transcript', 'claudeHome.subagentTranscript']) {
      answers[channel] = () => ({ found: false, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } })
    }
    answers['terminal.snippet.list'] = () => [{ snippetId: REF.snippetId, command: 'pnpm dev', run: 1, exit: null, earlier: true }]
    answers['terminal.snippet.close'] = () => undefined
  })

  it('shows the terminals run before the /clear, which may hold a port, and closes them', async () => {
    await openReadOnly()
    const missing = screen.getByTestId('session-transcript-missing')
    expect(missing.textContent).toBe('No transcript of this Session yet')
    const strip = screen.getByRole('region', { name: 'Terminals from before /clear' })
    expect(missing.contains(strip)).toBe(false)
    const box = within(screen.getByTestId('snippet-terminal').shadowRoot as unknown as HTMLElement)
    expect(box.getByText('pnpm dev')).toBeTruthy()
    fireEvent.click(box.getByRole('button', { name: 'Close' }))
    expect(asked.filter((call) => call.channel === 'terminal.snippet.close').map((call) => call.input)).toEqual([REF])
  })

  it("a Subagent's view asks for none: they are the Session's", async () => {
    await openReadOnly(NODE, 'agent-1')
    expect(screen.getByTestId('session-transcript-missing').textContent).toBe('No transcript of this Subagent yet')
    expect(asked.some((call) => call.channel === 'terminal.snippet.list')).toBe(false)
  })
})

describe('Resume in the read-only view of a worfy Session', () => {
  it('a Product Session that does not run says so and offers Resume, not «started in terminal»', async () => {
    await openReadOnly()
    expect(screen.getByTestId('session-read-only').textContent).toBe('Not running — Resume to continue')
    expect(screen.getByTestId('session-source').textContent).toBe(`worfy · ${ROOT}`)
    expect(screen.getByRole('button', { name: 'Resume' }).getAttribute('title')).toBe('Continue this Session in worfy')
  })

  it('Resume asks main through sessions.resume with the Session id, then shows the live view of its Node', async () => {
    const navigation = await openReadOnly()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(resumes()).toEqual([{ projectId: PROJECT, sessionId: SESSION }])
    expect(asked.some((call) => call.channel === 'sessions.start')).toBe(false)
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'session', opened: { [PROJECT]: { nodeId: NODE, projectId: PROJECT } } })
    expect(navigation.useNavigation.getState().opened[PROJECT]?.external).toBeUndefined()
  })

  it('opened by the Session id (the palette, a notification) it still finds the Node and resumes there', async () => {
    const navigation = await openReadOnly(`session:${SESSION}`)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(resumes()).toEqual([{ projectId: PROJECT, sessionId: SESSION }])
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: NODE, projectId: PROJECT })
  })

  it("main's refusal shows in the view, and the view stays read-only", async () => {
    // The fake bridge refuses a channel it has no answer for, as main refuses a Resume: with the reason.
    delete answers['sessions.resume']
    const navigation = await openReadOnly()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(screen.getByRole('alert').textContent).toBe('no sessions.resume')
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION } })
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
  })

  it('a user who left the Session view meanwhile is not taken back', async () => {
    const navigation = await openReadOnly()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    act(() => navigation.setView('canvas'))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(resumes()).toHaveLength(1)
    expect(navigation.useNavigation.getState().view).toBe('canvas')
  })

  it('while worfy runs it (resumed from its Node), the line says so and Open shows the live view', async () => {
    answers['sessions.views'] = () => ({ views: [liveView('idle')] })
    const navigation = await openReadOnly()
    expect(screen.getByTestId('session-read-only').textContent).toBe('Running in worfy')
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: NODE, projectId: PROJECT })
  })

  it('a Session started in a terminal keeps «Read-only: started in terminal» and has no Resume', async () => {
    nodes = [sessionNode(`session:${SESSION}`, { sessionId: SESSION, origin: 'external', source: 'terminal', cwd: ROOT })]
    await openReadOnly(`session:${SESSION}`)
    expect(screen.getByTestId('session-read-only').textContent).toBe('Read-only: started in terminal')
    expect(screen.getByTestId('session-source').textContent).toBe(`terminal · ${ROOT}`)
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
  })

  it('a Session started in Claude desktop keeps «Read-only: started in Claude desktop» and has no Resume', async () => {
    nodes = [sessionNode(`session:${SESSION}`, { sessionId: SESSION, origin: 'external', source: 'desktop', cwd: ROOT })]
    await openReadOnly(`session:${SESSION}`)
    expect(screen.getByTestId('session-read-only').textContent).toBe('Read-only: started in Claude desktop')
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
  })
})

// worfy-polish ticket 375: a hit of «In transcripts» in the Command palette opens a Session by its id, with no Node.
describe('where the Session was started, by the rule of History', () => {
  const PALETTE = `session:${SESSION}`
  const orchestratorNode = { ...sessionNode('orch', { sessionId: SESSION, vendor: 'claude' }), kind: 'orchestrator' }
  const orchestratorView = (state: string) => ({ projectId: PROJECT, nodeId: 'orch', sessionId: SESSION, state, error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
  const recorded = (more: Record<string, unknown>) => {
    answers['claudeHome.sessions'] = () => ({ live: [], history: [{ sessionId: SESSION, title: 'Release talk', size: 10, modifiedAt: 0, live: false, cwd: ROOT, ...more }] })
  }
  /** A live Claude Code process of the Session in the registry, as main pushes it. */
  const live = (entrypoint: string) => {
    const result = { ok: true, value: { live: [{ sessionId: SESSION, pid: 4242, cwd: ROOT, status: 'busy', entrypoint, startedAt: 0, updatedAt: 0 }] } }
    answers['claudeHome.watchLive'] = () => ({ version: 1, result })
  }
  const shown = () => ({
    line: screen.getByTestId('session-read-only').textContent,
    source: screen.getByTestId('session-source').textContent,
    actions: screen.queryAllByRole('button', { name: /^(Resume|Open)$/ }).map((button) => button.textContent),
  })

  beforeEach(() => {
    nodes = []
    answers['claudeHome.watchLive'] = () => ({ version: 1, result: { ok: true, value: { live: [] } } })
  })

  it("the Orchestrator's current conversation is worfy's, and Open shows the Orchestrator", async () => {
    nodes = [orchestratorNode]
    recorded({ entrypoint: 'sdk-ts' })
    const navigation = await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: "The Orchestrator's conversation", source: `worfy · ${ROOT}`, actions: ['Open'] })
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: 'orch', projectId: PROJECT })
    expect(resumes()).toEqual([])
  })

  it('while the Orchestrator runs it, its own process in the registry is not «elsewhere»', async () => {
    nodes = [orchestratorNode]
    recorded({ entrypoint: 'sdk-ts' })
    live('sdk-ts')
    answers['orchestrator.view'] = (input) => ({ view: (input as { nodeId: string }).nodeId === 'orch' ? orchestratorView('busy') : null })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Running in worfy', source: `worfy · ${ROOT}`, actions: ['Open'] })
  })

  it('a conversation the Orchestrator runs before its Node names it is the current one', async () => {
    nodes = [{ ...orchestratorNode, data: {} }]
    recorded({ entrypoint: 'sdk-ts' })
    answers['orchestrator.view'] = (input) => ({ view: (input as { nodeId: string }).nodeId === 'orch' ? orchestratorView('idle') : null })
    const navigation = await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Running in worfy', source: `worfy · ${ROOT}`, actions: ['Open'] })
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: 'orch', projectId: PROJECT })
  })

  it('a Session Node that starts, before main has the id of its session, runs the Session it names', async () => {
    nodes = [PRODUCT_NODE]
    answers['sessions.views'] = () => ({ views: [{ ...liveView('starting'), sdkSessionId: null }] })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Running in worfy', source: `worfy · ${ROOT}`, actions: ['Open'] })
  })

  it("an earlier conversation of the Orchestrator is worfy's, with Resume, as its row of History", async () => {
    nodes = [{ ...orchestratorNode, data: { sessionId: '11111111-1111-4111-8111-111111111111' } }]
    recorded({ entrypoint: 'sdk-ts' })
    const navigation = await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Not running — Resume to continue', source: `worfy · ${ROOT}`, actions: ['Resume'] })
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(resumes()).toEqual([{ projectId: PROJECT, sessionId: SESSION }])
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: NODE, projectId: PROJECT })
  })

  it('a finished Session of Claude desktop says so without a Node, as History does', async () => {
    recorded({ entrypoint: 'claude-desktop' })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in Claude desktop', source: 'Claude desktop', actions: [] })
  })

  it('a finished Session of a terminal says terminal, `claude -p` too', async () => {
    recorded({ entrypoint: 'sdk-cli' })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in terminal', source: `terminal · ${ROOT}`, actions: [] })
  })

  it('a Session of worfy the person went on with in a terminal runs there: no Resume until it ends', async () => {
    nodes = [PRODUCT_NODE]
    recorded({ entrypoint: 'sdk-ts' })
    live('cli')
    await openReadOnly()
    expect(screen.getByTestId('session-state').textContent).toBe('busy')
    expect(shown()).toEqual({ line: 'Still running in terminal', source: `worfy · ${ROOT}`, actions: [] })
  })

  it('a Session of worfy without a Node of its own, continued in Claude desktop, is of Claude desktop: by its Node, else by its process', async () => {
    nodes = [sessionNode(PALETTE, { sessionId: SESSION, origin: 'external', source: 'desktop', cwd: ROOT })]
    recorded({ entrypoint: 'sdk-ts' })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in Claude desktop', source: 'Claude desktop', actions: [] })
  })

  it('the same without its Node, while its process runs', async () => {
    recorded({ entrypoint: 'sdk-ts' })
    live('claude-desktop')
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in Claude desktop', source: 'Claude desktop', actions: [] })
  })

  it('offers nothing before the Layout came: the Session may be the current conversation of the Orchestrator', async () => {
    recorded({ entrypoint: 'sdk-ts' })
    delete answers['layout.get']
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only', source: ROOT, actions: [] })
  })

  it('offers nothing before the live list came: the Session may run in a terminal', async () => {
    nodes = [PRODUCT_NODE]
    delete answers['claudeHome.sessions']
    delete answers['claudeHome.watchLive']
    delete answers['claudeHome.live']
    await openReadOnly()
    expect(shown()).toEqual({ line: 'Read-only', source: '', actions: [] })
  })

  it('a Session whose view on its Session Node is closed does not run', async () => {
    recorded({ entrypoint: 'sdk-ts' })
    answers['sessions.views'] = () => ({ views: [liveView('closed')] })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Not running — Resume to continue', source: `worfy · ${ROOT}`, actions: ['Resume'] })
  })

  it('a view of another Project does not make it run in this one', async () => {
    recorded({ entrypoint: 'sdk-ts' })
    answers['sessions.views'] = () => ({ views: [{ ...liveView('busy'), projectId: 'beta-0000000b' }] })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Not running — Resume to continue', source: `worfy · ${ROOT}`, actions: ['Resume'] })
  })

  it.each([
    ["worfy's own", { origin: 'worfy', vendor: 'codex', sessionId: SESSION }],
    ['read-only, after Show in History', { origin: 'external', source: 'terminal', cwd: ROOT, vendor: 'codex', sessionId: SESSION }],
  ])('a Codex thread worfy started has Resume while a Node names it (%s)', async (_name, data) => {
    nodes = [sessionNode('node-codex', data)]
    recorded({ vendor: 'codex', origin: 'worfy' })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Not running — Resume to continue', source: `worfy · ${ROOT}`, actions: ['Resume'] })
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(resumes()).toEqual([{ projectId: PROJECT, sessionId: SESSION }])
  })

  it('the history says a Session is live, the registry no longer does: it is finished, and worfy\'s', async () => {
    recorded({ entrypoint: 'sdk-ts', live: true })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Not running — Resume to continue', source: `worfy · ${ROOT}`, actions: ['Resume'] })
  })

  it('a live Session the history does not name yet goes by its process', async () => {
    answers['claudeHome.sessions'] = () => ({ live: [], history: [] })
    live('claude-desktop')
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in Claude desktop', source: 'Claude desktop', actions: [] })
  })

  it('a Session nothing is known of names no place', async () => {
    answers['claudeHome.sessions'] = () => ({ live: [], history: [] })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only', source: '', actions: [] })
  })

  it('a Codex thread worfy started, without a Node, has no Resume here: main would look for it in the Claude home', async () => {
    recorded({ vendor: 'codex', origin: 'worfy' })
    await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Read-only: started in worfy', source: `worfy · ${ROOT}`, actions: [] })
  })

  it('a Session main runs on a Session Node whose data does not name it yet opens there', async () => {
    recorded({ entrypoint: 'sdk-ts' })
    answers['sessions.views'] = () => ({ views: [liveView('busy')] })
    const navigation = await openReadOnly(PALETTE)
    expect(shown()).toEqual({ line: 'Running in worfy', source: `worfy · ${ROOT}`, actions: ['Open'] })
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(navigation.useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: NODE, projectId: PROJECT })
  })
})

// worfy-polish ticket 208: SnippetRuns around the read-only transcript.
describe('Run at a command block', () => {
  async function openTranscript(agentId?: string) {
    answers['claudeHome.transcript'] = () => ({ found: true, events: [{ type: 'text', text: '```bash\nls -l\n```', messageId: 'm1', parentToolUseId: null, synthetic: false }], reset: false, more: false, cursor: { offset: 1, fileId: 'f' }, offsets: [0] })
    answers['claudeHome.subagentTranscript'] = answers['claudeHome.transcript']
    answers['terminal.snippet.list'] = () => []
    answers['terminal.snippet.run'] = () => undefined
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} {...(agentId === undefined ? {} : { agentId })} />)
    await screen.findByRole('button', { name: 'Copy code' })
  }

  it('a Session started outside worfy has it, for that Session', async () => {
    await openTranscript()
    await act(async () => void fireEvent.click(screen.getByTestId('code-run')))
    expect(asked).toContainEqual({ channel: 'terminal.snippet.run', input: expect.objectContaining({ projectId: PROJECT, sessionId: SESSION, command: 'ls -l' }) })
  })

  it("a Subagent's transcript of it has none, and asks for none", async () => {
    await openTranscript('agent-1')
    expect(screen.queryByTestId('code-run')).toBeNull()
    expect(asked.some(({ channel }) => channel.startsWith('terminal.snippet.'))).toBe(false)
  })
})
