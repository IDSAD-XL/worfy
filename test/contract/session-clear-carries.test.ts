// What a Session keeps when `/clear` begins another conversation on its Node (worfy-polish ticket 439), over the app's
// wiring: its Browsers and their control, and the Snippet terminals Run started from its chat. The app's own Session
// Nodes, Orchestrators, Layout, Live Browsers and handlers of `terminal.snippet.*`, over a data folder of the test; the
// fake agent stands in for Claude Code, and no shell starts. The cases of the Browser itself are in
// browser-lifecycle.test.ts, of a terminal in terminal-snippet.test.ts. And what lets the Browsers of a conversation go
// (ticket 461): "New Orchestrator Session", and a return by ⌘Z, over the handler of `layout.apply`, once no Node is of
// that conversation.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { SnippetTerminal } from '../../src/shared/ipc/terminal'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))

const PROJECT = 'demo-00000439'
const PROFILE = { id: 'admin-aaaaaa', name: 'admin', origins: ['http://127.0.0.1:4100'], autopilot: false }
/** The conversation of a Session before this run of worfy. */
const SAVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const REF = { snippetId: 'm1#1@0' }
let scratch: string
let registry: SessionRegistry
let script: string

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-session-clear-')))
  const repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  const home = join(scratch, 'claude-home')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  mkdirSync(join(home, 'projects', projectDirName(repo)), { recursive: true })
  writeFileSync(join(home, 'projects', projectDirName(repo), `${SAVED}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo, sessionId: SAVED, isSidechain: false, message: { role: 'user', content: 'hello' } })}\n`)
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  script = 'clear-twice'
  const claude = claudeSessions((request) => fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script })(request), { model: () => null, effort: () => null })
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
})
afterEach(async () => {
  registry.closeAll()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The app's modules over the data folder, with the Node of `kind`; `saved`: it resumes that conversation. */
async function app(kind: 'session' | 'orchestrator', saved?: string) {
  const { layoutStore } = await import('../../src/main/layout/store')
  const { liveBrowsers } = await import('../../src/main/browser/live')
  const { browserToolCaller } = await import('../../src/main/mcp/browser-server')
  const { TerminalRegistry } = await import('../../src/main/terminal/pty')
  const terminals = (await import('../../src/main/ipc/terminal')).default
  const canvas = (await import('../../src/main/ipc/layout')).default
  vi.spyOn(TerminalRegistry.prototype, 'open').mockResolvedValue({ pid: 1, shell: 'zsh', replay: '', end: 0, sizes: [], started: true, exited: null })
  const closed = vi.spyOn(TerminalRegistry.prototype, 'close').mockResolvedValue(undefined)
  const layout = layoutStore()
  const live = liveBrowsers()

  let nodeId: string
  let view: () => { state: string } | null | undefined
  let send: (text: string) => void
  if (kind === 'session') {
    const sessions = (await import('../../src/main/agent/app-node-sessions')).sharedNodeSessions()
    nodeId = (saved === undefined ? sessions.create(PROJECT) : await sessions.resume(PROJECT, saved)).nodeId
    const now = () => sessions.list(PROJECT).find((each) => each.nodeId === nodeId)!
    view = now
    send = (text) => registry.get(now().sessionId).send(text)
  } else {
    const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
    if (saved !== undefined) layout.apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: saved } } })
    nodeId = (await orchestrators.open(PROJECT)).nodeId
    view = () => orchestrators.view(nodeId)
    send = (text) => orchestrators.liveSession(PROJECT)!.send(text)
  }
  const nodes = () => layout.get(PROJECT).layout.nodes
  const nodeOf = (id: string) => nodes().find((each) => each.id === id)
  const conversation = () => nodeOf(nodeId)?.data.sessionId as string | undefined
  const idle = () => vi.waitFor(() => expect(view()?.state).toBe('idle'), { timeout: ms(4000) })
  const browser = (id: string, data: Record<string, unknown> = {}) => layout.apply(PROJECT, { op: 'create', node: { id, kind: 'browser', x: 0, y: 4000, w: 640, h: 440, data: { profile: PROFILE.id, ...data } } })
  const call = (channel: string, input: object) => {
    const handler = terminals.find((each) => each.channel.name === `terminal.snippet.${channel}`)!
    return Promise.resolve((handler.handle as (input: unknown, context: unknown) => unknown)(input, { event: {} }))
  }
  return {
    layout,
    live,
    closed,
    nodeId,
    nodeOf,
    conversation,
    browser,
    /** Sends `text` and answers the conversation the Node names after its turn. */
    async next(text: string): Promise<string> {
      const before = conversation()
      await idle()
      send(text)
      await vi.waitFor(() => expect(conversation() ?? before).not.toBe(before), { timeout: ms(4000) })
      await idle()
      return conversation()!
    },
    /** What the Session of the Node, or `session`, is answered when it reads Browser `id`. No window draws a page here, so the best answer is NOT_SHOWN. */
    async reads(id: string, session = conversation()!): Promise<string> {
      const answer = await browserToolCaller({ projectId: PROJECT, layout, live, profiles: () => [PROFILE], sessionId: () => session })('browser_read', { id })
      const [first] = answer.content
      return first?.type === 'text' ? first.text : ''
    },
    run: (command: string) => call('run', { projectId: PROJECT, sessionId: conversation(), ...REF, command, cols: 80, rows: 24 }),
    terminals: (sessionId: string) => call('list', { projectId: PROJECT, sessionId }) as Promise<SnippetTerminal[]>,
    close: () => call('close', { projectId: PROJECT, sessionId: conversation(), ...REF }),
    /** An operation of a window, as it reaches main. */
    async windowApplies(op: object): Promise<void> {
      const handler = canvas.find((each) => each.channel.name === 'layout.apply')!
      await (handler.handle as (input: unknown, context: unknown) => unknown)({ projectId: PROJECT, op }, { event: {} })
    },
  }
}

describe.each(['session', 'orchestrator'] as const)('/clear in the %s Node', (kind) => {
  it('its Browsers and the ones it drives go to the new conversation, over a second /clear too; they leave with the Node', async () => {
    const h = await app(kind)
    const first = await h.next('hello')
    h.browser('browser-own', { openedBy: first })
    h.browser('browser-user')
    h.browser('browser-other', { openedBy: 'another-session' })
    h.live.drive(PROJECT, 'browser-own', first)
    h.live.drive(PROJECT, 'browser-user', first)
    for (const conversation of ['cleared-1', 'cleared-2']) {
      expect(await h.next('/clear')).toBe(conversation)
      expect(h.nodeOf('browser-own')?.data.openedBy).toBe(conversation)
      expect(await h.reads('browser-own')).toContain('No window of worfy')
      expect(await h.reads('browser-user')).toContain('No window of worfy')
      expect(await h.reads('browser-other')).toContain('opened by another Session')
    }
    h.layout.apply(PROJECT, { op: 'hide', id: h.nodeId, hidden: true })
    expect(h.nodeOf('browser-own')).toBeUndefined()
    expect(h.nodeOf('browser-other')).toBeDefined()
    expect(h.live.controlsOf(PROJECT)).toEqual([])
  })

  it('its Snippet terminal goes to the new conversation, over a second /clear too, and is closed there', async () => {
    const h = await app(kind)
    const first = await h.next('hello')
    await h.run('pnpm dev')
    expect(await h.terminals(first)).toHaveLength(1)
    for (const conversation of ['cleared-1', 'cleared-2']) {
      expect(await h.next('/clear')).toBe(conversation)
      expect(await h.terminals(conversation)).toMatchObject([{ snippetId: REF.snippetId, command: 'pnpm dev', exit: null }])
    }
    expect([await h.terminals(first), await h.terminals('cleared-1')]).toEqual([[], []])
    await h.close()
    expect(h.closed).toHaveBeenCalledOnce()
    expect(await h.terminals('cleared-2')).toEqual([])
  })

  // The Session has a temporary id until the first answer, so its `renamed` event does not name the conversation it resumed.
  it('/clear as the first message of a resumed Session carries them too', async () => {
    script = 'clear-first'
    const h = await app(kind, SAVED)
    h.browser('browser-own', { openedBy: SAVED })
    h.live.drive(PROJECT, 'browser-own', SAVED)
    await h.run('pnpm dev')
    expect(await h.next('/clear')).toBe('cleared-1')
    expect(h.nodeOf('browser-own')?.data.openedBy).toBe('cleared-1')
    expect(h.live.control(PROJECT, 'browser-own')).toEqual({ mode: 'claude', sessionId: 'cleared-1' })
    expect(await h.terminals('cleared-1')).toHaveLength(1)
  })

  // Ticket 461: main cannot patch what lies in a window's undo history.
  it('a Browser back by ⌘Z after /clear has no opener, and any Session may drive it; before /clear it keeps its own', async () => {
    const h = await app(kind)
    const first = await h.next('hello')
    h.browser('browser-own', { openedBy: first })
    const node = h.nodeOf('browser-own')!
    await h.windowApplies({ op: 'remove', id: node.id })
    await h.windowApplies({ op: 'create', node })
    expect(h.nodeOf('browser-own')?.data.openedBy).toBe(first)

    // A hidden Node still is of the conversation.
    await h.windowApplies({ op: 'remove', id: node.id })
    await h.windowApplies({ op: 'hide', id: h.nodeId, hidden: true })
    await h.windowApplies({ op: 'create', node })
    expect(h.nodeOf(h.nodeId)?.hidden).toBe(true)
    expect(h.nodeOf('browser-own')?.data.openedBy).toBe(first)
    await h.windowApplies({ op: 'hide', id: h.nodeId, hidden: false })

    await h.windowApplies({ op: 'remove', id: node.id })
    await h.next('/clear')
    await h.windowApplies({ op: 'create', node })
    expect(h.nodeOf('browser-own')?.data).toEqual({ profile: PROFILE.id })
    expect(await h.reads('browser-own')).toContain('No window of worfy')
    expect(await h.reads('browser-own', 'another-session')).toContain('No window of worfy')
  })
})

describe('«New Orchestrator Session» (worfy-polish ticket 461)', () => {
  it('lets the Browsers of the conversation before go: the user\'s own, driven by nobody, and any Session may drive them', async () => {
    const h = await app('orchestrator')
    const first = await h.next('hello')
    h.browser('browser-own', { openedBy: first })
    h.browser('browser-user')
    h.browser('browser-taken')
    h.browser('browser-other', { openedBy: 'another-session' })
    for (const id of ['browser-own', 'browser-user', 'browser-taken']) h.live.drive(PROJECT, id, first)
    h.live.takeOver(PROJECT, 'browser-taken')
    h.live.drive(PROJECT, 'browser-other', 'another-session')
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    await sharedOrchestrators().newConversation(PROJECT)
    expect(h.live.controlsOf(PROJECT)).toEqual([{ nodeId: 'browser-other', mode: 'claude' }])
    expect(h.nodeOf('browser-own')?.data.openedBy ?? null).toBeNull()
    expect(h.nodeOf('browser-other')?.data.openedBy).toBe('another-session')
    for (const id of ['browser-own', 'browser-user', 'browser-taken']) expect(await h.reads(id, 'another-session')).toContain('No window of worfy')
  })
})
