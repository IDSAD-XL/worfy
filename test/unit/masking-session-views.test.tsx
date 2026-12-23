// The Session views pass their Session to the chat's Masking (worfy-prompt-privacy ticket 08): the live view of a
// Session Node and of the Orchestrator (SessionPanel), and the read-only view a worfy Session opens in after a restart
// (ExternalSessionPanel). Each asks `agent.maskingTable` with the Session's Vendor and the Vendor's id of it — never
// worfy's temporary `pending-…` id — and its chat shows the real value. Rendered against a fake bridge: no main
// process, no ~/.claude.
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const PROJECT = 'alpha-0000000a'
const ROOT = '/repo/alpha'
const SESSION = '75757575-7575-4757-8757-757575757575'
const NODE = 'node-1'
const KEY = ['sk', 'ant', 'api03', 'Q7mZ'.repeat(12)].join('-')
const KEY_PH = '‹API_KEY_1›'

const sessionNode = (data: Record<string, unknown>) => ({ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data })
const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false })

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()
let nodes: unknown[]

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  handlers.clear()
  nodes = []
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Deploy talk', size: 10, modifiedAt: 0, live: false, cwd: ROOT }] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: [says(`The key ${KEY_PH} is in .env`)], reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'sessions.views': () => ({ views: [] }),
    'orchestrator.view': () => ({ view: null }),
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }),
    'agent.maskingTable': () => ({ values: { [KEY_PH]: KEY } }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const tableCalls = () => asked.filter((call) => call.channel === 'agent.maskingTable').map((call) => call.input)
const masked = () => [...document.querySelectorAll<HTMLElement>('[data-testid="masked-value"]')]
const settle = () => act(async () => new Promise((done) => setTimeout(done, 0)))

describe('the live Session view', () => {
  it("of a Codex Session Node asks with the Vendor and the thread id, not worfy's pending id, and shows the real value", async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'codex', sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [{ projectId: PROJECT, nodeId: NODE, vendor: 'codex', kind: null, sessionId: 'pending-1', sdkSessionId: SESSION, state: 'idle', error: null, cwd: ROOT, model: null, version: 1 }] })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
    await settle()
    act(() => handlers.get('agent.event')?.({ sessionId: 'pending-1', event: says(`Deployed with ${KEY_PH}`) }))
    await waitFor(() => expect(masked().map((value) => value.textContent)).toContain(KEY))
    expect(tableCalls()).toContainEqual({ vendor: 'codex', id: SESSION })
    expect(tableCalls().every((input) => (input as { id: string }).id === SESSION)).toBe(true)
    expect(masked()[0]?.className).toBe('w-masked')
  })

  it("of the Orchestrator asks with Claude Code and the Session's own id", async () => {
    answers['orchestrator.view'] = () => ({ view: { projectId: PROJECT, nodeId: 'orch', sessionId: 'sdk-1', state: 'idle', error: null, model: 'claude-opus-5-5', costUsd: 0, statusBlock: null, version: 1 } })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId="orch" blocks={[]} />)
    await settle()
    act(() => handlers.get('agent.event')?.({ sessionId: 'sdk-1', event: says(`Deployed with ${KEY_PH}`) }))
    await waitFor(() => expect(masked()).not.toHaveLength(0))
    expect(tableCalls()).toEqual([{ vendor: 'claude', id: 'sdk-1' }])
    expect(screen.getByTestId('transcript-text').textContent).toContain('orch')
  })

  // The answer a table gives to its own Vendor alone (worfy-polish ticket 310).
  const tableOf = (vendor: string) => (input: unknown) => ({ values: (input as { vendor: string }).vendor === vendor ? { [KEY_PH]: KEY } : {} })
  const orchestratorNode = (data: Record<string, unknown>) => ({ ...sessionNode(data), id: 'orch', kind: 'orchestrator' })
  const orchestratorView = (rest: Record<string, unknown>) => ({ view: { projectId: PROJECT, nodeId: 'orch', sessionId: SESSION, state: 'idle', error: null, vendor: 'codex', model: null, costUsd: 0, statusBlock: null, version: 1, ...rest } })
  const openOrchestrator = async () => {
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId="orch" blocks={[]} />)
    await settle()
  }

  it('of the Orchestrator on Codex asks with Codex and shows the real value; its answers are still signed «orch»', async () => {
    answers['orchestrator.view'] = () => orchestratorView({})
    answers['agent.maskingTable'] = tableOf('codex')
    await openOrchestrator()
    act(() => handlers.get('agent.event')?.({ sessionId: SESSION, event: says(`Deployed with ${KEY_PH}`) }))
    await waitFor(() => expect(masked().map((value) => value.textContent)).toEqual([KEY]))
    expect(tableCalls()).toEqual([{ vendor: 'codex', id: SESSION }])
    expect(screen.getByTestId('transcript-text').textContent).toContain('orch')
    // The header asks Codex for its models too: the default level of the model stands for a level not picked.
    expect(asked).toContainEqual({ channel: 'agent.models', input: { sessionId: SESSION } })
  })

  it('of the Orchestrator on Codex that starts again asks for the conversation its Node saved', async () => {
    nodes = [orchestratorNode({ vendor: 'codex', sessionId: SESSION })]
    answers['orchestrator.view'] = () => orchestratorView({ sessionId: null, state: 'starting' })
    answers['agent.maskingTable'] = tableOf('codex')
    await openOrchestrator()
    await waitFor(() => expect(masked().map((value) => value.textContent)).toEqual([KEY]))
    expect(tableCalls()).toEqual([{ vendor: 'codex', id: SESSION }])
  })

  it('of the Orchestrator that starts on another Vendor asks for the conversation its Node still names with the Vendor of that one', async () => {
    nodes = [orchestratorNode({ sessionId: SESSION })]
    answers['orchestrator.view'] = () => orchestratorView({ sessionId: 'pending-1', state: 'starting' })
    answers['agent.maskingTable'] = tableOf('claude')
    await openOrchestrator()
    await waitFor(() => expect(masked().map((value) => value.textContent)).toEqual([KEY]))
    expect(tableCalls()).toEqual([{ vendor: 'claude', id: SESSION }])
  })

  it('of the Orchestrator on Codex reads its turn in Sequence as one of Codex: asked for, not subscribed to', async () => {
    const at = Date.UTC(2026, 11, 23, 4)
    answers['orchestrator.view'] = () => orchestratorView({})
    answers['claudeHome.agentTurn'] = () => ({ found: false, vendor: 'codex', turn: null, subagents: [] })
    nodes = [orchestratorNode({ vendor: 'codex', sessionId: SESSION })]
    answers['claudeHome.transcript'] = () => ({ found: true, events: [{ type: 'notice', kind: 'user', text: 'deploy', at }, { ...says('Done'), at: at + 1000 }], reset: false, more: false, cursor: { offset: 0, fileId: null } })
    await openOrchestrator()
    act(() => screen.getByTestId('session-mode-sequence').click())
    await waitFor(() => expect(asked.map((call) => call.channel)).toContain('claudeHome.agentTurn'))
    expect(asked.map((call) => call.channel)).not.toContain('claudeHome.watchAgentTurn')
  })
})

describe('the read-only Session view after a restart', () => {
  it('asks with the Vendor of the Node and the Session id, and shows the real value of the transcript', async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'claude', sessionId: SESSION })]
    const navigation = await import('../../src/renderer/session/navigation')
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    navigation.openSession({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION } })
    render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} />)
    await settle()
    await waitFor(() => expect(masked().map((value) => value.textContent)).toEqual([KEY]))
    expect(tableCalls()).toContainEqual({ vendor: 'claude', id: SESSION })
    expect(screen.getByTestId('transcript-text').textContent).not.toContain(KEY_PH)
  })

  it('of a Codex Node asks with Codex and the thread id', async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'codex', sessionId: SESSION })]
    const navigation = await import('../../src/renderer/session/navigation')
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    navigation.openSession({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION } })
    render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} />)
    await settle()
    await waitFor(() => expect(masked().map((value) => value.textContent)).toEqual([KEY]))
    expect(tableCalls()).toEqual([{ vendor: 'codex', id: SESSION }])
  })
})
