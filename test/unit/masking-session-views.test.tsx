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
