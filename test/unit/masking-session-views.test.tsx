// The Session views pass their Session to the chat's Masking (worfy-prompt-privacy ticket 08): the live view of a
// Session Node and of the Orchestrator (SessionPanel), and the read-only view a worfy Session opens in after a restart
// (ExternalSessionPanel). Each asks `agent.maskingTable` with the Session's Vendor and the Vendor's id of it — never
// worfy's temporary `pending-…` id — and its chat shows the real value. Rendered against a fake bridge: no main
// process, no ~/.claude.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { forkableEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { ms } from '../time-scale'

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

// The views are read and compiled once here: on a loaded machine that alone may take the whole time of the first test.
beforeAll(async () => {
  await import('../../src/renderer/session/SessionView')
  await import('../../src/renderer/session/ExternalSessionPanel')
}, ms(30_000))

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
    'agent.maskingInput': () => ({ settings: { level: 'secrets', mode: 'mask' }, values: { [KEY_PH]: KEY } }),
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

// worfy-polish ticket 524: find, the links and ↑ go by what the chat of the view shows.
describe('the Session views and the chat they show', () => {
  const WORKTREE = `${ROOT}/.claude/worktrees/7`
  const PAST = [{ type: 'notice', kind: 'user', text: 'run the tests\r\nof the chat', at: 1000 }, { ...says(`The key ${KEY_PH} is in [notes](notes.md:3)`), at: 2000 }]
  const find = async (query: string) => {
    act(() => void fireEvent.keyDown(window, { key: 'f', code: 'KeyF', metaKey: true }))
    await act(async () => void fireEvent.change(screen.getByTestId('session-find-input'), { target: { value: query } }))
    return screen.getByTestId('session-find-count').textContent
  }
  const openNotes = async () => {
    await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'notes' })))
    return asked.filter((each) => each.channel === 'shell.openInEditor').map((each) => (each.input as { path: string }).path)
  }
  beforeEach(async () => {
    document.documentElement.dataset.platform = 'mac'
    answers['claudeHome.transcript'] = () => ({ found: true, events: PAST, reset: false, more: false, cursor: { offset: 0, fileId: null } })
    answers['shell.openInEditor'] = (input) => ({ path: (input as { path: string }).path, outcome: 'opened' })
    ;(await import('../../src/renderer/session/navigation')).useNavigation.setState({ view: 'session' })
  })

  it('live: ↑ brings back a message sent before a restart, find counts the shown value, a link is read from the worktree', async () => {
    nodes = [sessionNode({ sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [{ projectId: PROJECT, nodeId: NODE, vendor: 'claude', sessionId: 'pending-1', sdkSessionId: SESSION, state: 'idle', error: null, cwd: WORKTREE, model: null, version: 1 }] })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
    await waitFor(() => expect(masked()).toHaveLength(1))
    await waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
    const field = screen.getByRole('textbox', { name: /^Message/ }) as HTMLTextAreaElement
    act(() => void fireEvent.keyDown(field, { key: 'ArrowUp' }))
    expect(field.value).toBe('run the tests\nof the chat')
    act(() => handlers.get('agent.event')?.({ sessionId: 'pending-1', event: { type: 'notice', kind: 'user', text: 'sent in this run', at: 3000 } }))
    act(() => void fireEvent.keyDown(field, { key: 'ArrowDown' }))
    expect(field.value).toBe('sent in this run')
    // Past the newest the field is empty again, and so is its draft: the next test finds none.
    act(() => void fireEvent.keyDown(field, { key: 'ArrowDown' }))
    expect(field.value).toBe('')
    expect(await find(KEY.slice(0, 12))).toBe('1 of 1')
    expect(await openNotes()).toEqual([`${WORKTREE}/notes.md`])
  })

  it('live: ↑ brings back what the person wrote, never the summary of a compaction or a command run with `!`', async () => {
    const recorded = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'agent-turn', 'retry-compaction.jsonl'), 'utf8').split('\n').filter((line) => line !== '')
    expect(recorded.join('')).toContain('"isCompactSummary":true')
    const user = (content: string) => JSON.stringify({ type: 'user', isSidechain: false, timestamp: '2026-12-01T12:02:00.000Z', message: { role: 'user', content } })
    const bash = [user('<bash-input>ls docs</bash-input>'), user('<bash-stdout>a.md\nb.md</bash-stdout><bash-stderr></bash-stderr>')]
    const events = forkableEvents(parseTranscriptLines([...recorded, ...bash]))
    answers['claudeHome.transcript'] = () => ({ found: true, events, reset: false, more: false, cursor: { offset: 0, fileId: null } })
    nodes = [sessionNode({ sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [{ projectId: PROJECT, nodeId: NODE, vendor: 'claude', sessionId: 'pending-1', sdkSessionId: SESSION, state: 'idle', error: null, cwd: ROOT, model: null, version: 1 }] })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
    await waitFor(() => expect(screen.getAllByTestId('transcript-text').length).toBeGreaterThan(0))
    await waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
    const field = screen.getByRole('textbox', { name: /^Message/ }) as HTMLTextAreaElement
    const step = (key: string) => {
      act(() => void fireEvent.keyDown(field, { key }))
      return field.value
    }
    expect([step('ArrowUp'), step('ArrowUp'), step('ArrowUp')]).toEqual(['Thanks.', 'Make the test green.', 'Make the test green.'])
    expect([step('ArrowDown'), step('ArrowDown')]).toEqual(['Thanks.', ''])
  })

  it('read-only: find counts the shown value, a link is read from the folder the history names, the root as it was', async () => {
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    answers['claudeHome.sessions'] = () => ({ live: [], history: [{ sessionId: SESSION, title: 'Deploy talk', size: 10, modifiedAt: 0, live: false, cwd: WORKTREE }] })
    const view = render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} />)
    await waitFor(() => expect(masked()).toHaveLength(1))
    expect(await find(KEY.slice(0, 12))).toBe('1 of 1')
    expect(await openNotes()).toEqual([`${WORKTREE}/notes.md`])
    view.unmount()
    const { sessionDirOf } = await import('../../src/renderer/session/session-dir')
    expect(sessionDirOf(ROOT, ROOT)).toBeUndefined()
    expect(sessionDirOf('c:/repo/alpha', 'C:\\repo\\alpha')).toBeUndefined()
    expect(sessionDirOf(undefined, ROOT)).toBeUndefined()
  })
})
