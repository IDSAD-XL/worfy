// Every sender of `agent.event` goes through one sink (src/main/agent/client-events.ts, audit-2026-12-21 ticket 11): the
// Sessions of `agent.start`, of Session Nodes and of the Orchestrator. The app's own wiring runs over a data folder of
// the test and the fake agent; a client without a window stands for the Linked machine, beside one window.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type EventSink } from '../../src/main/agent/session'
import type { Client } from '../../src/main/clients'
import type { HandlerModule, IpcMainLike } from '../../src/main/ipc/index'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'

const stand = vi.hoisted(() => ({ registry: null as unknown, windowEvents: [] as { channel: string; payload: unknown }[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, getURL: () => 'app://worfy/index.html', send: (channel: string, payload: unknown) => stand.windowEvents.push({ channel, payload }) } }],
    fromWebContents: () => null,
  },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))

const PROJECT = 'demo-00000011'
/** Put together at run time, so no file of the repository holds a key-shaped string. */
const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
const EVENT: AgentEvent = { type: 'tool_result', toolUseId: 't1', content: `read ${TOKEN}`, isError: false, parentToolUseId: null }

let scratch: string
let repo: string
let registry: SessionRegistry
let store: MaskingStore
/** The sink each Session was started with. */
let sinks: Map<string, EventSink>

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-client-events-')))
  repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'turn' }), { model: () => null, effort: () => null })
  store = new MaskingStore(maskingFile(data))
  const masking = { settings: () => ({ level: 'secrets' as const }), store, copiesDir: join(data, 'masked') }
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS }, undefined, undefined, {}, null, masking)
  sinks = new Map()
  const start = registry.start.bind(registry)
  vi.spyOn(registry, 'start').mockImplementation((cwd, resume, sink, ...rest) => {
    const session = start(cwd, resume, sink, ...rest)
    sinks.set(session.id, sink)
    return session
  })
  stand.registry = registry
  stand.windowEvents.length = 0
})

afterEach(async () => {
  registry.closeAll()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** Starts a Session as each sender does; its id. */
const SENDERS: Record<string, () => Promise<string>> = {
  'agent.start': async () => {
    const { registerIpc } = await import('../../src/main/ipc/index')
    const { default: handlers } = await import('../../src/main/ipc/agent')
    const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void listeners.set(channel, listener) }
    await registerIpc(ipc, { modules: { './agent.ts': async () => handlers }, isTrustedSender: () => true })
    const event = { senderFrame: { url: 'app://worfy/index.html' }, sender: { id: 1 } } as unknown as IpcMainInvokeEvent
    const answer = (await listeners.get(`${IPC_CHANNEL_PREFIX}agent.start`)!(event, { cwd: repo })) as IpcResult<{ sessionId: string }>
    if (!answer.ok) throw new Error(answer.error)
    return answer.value.sessionId
  },
  'a Session Node': async () => {
    const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
    const { nodeId } = sharedNodeSessions().create(PROJECT)
    return sharedNodeSessions().list(PROJECT).find((view) => view.nodeId === nodeId)!.sessionId
  },
  'the Orchestrator': async () => {
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    await sharedOrchestrators().open(PROJECT)
    return sharedOrchestrators().liveSession(PROJECT)!.id
  },
}

type Heard = { channel: string; payload: unknown }[]

/** A Linked machine's client among the app's; what it hears. */
async function linkedClient(id: string): Promise<Heard> {
  const { addClient } = await import('../../src/main/broadcast')
  const heard: Heard = []
  addClient({ id, send: (channel: string, payload: unknown) => void heard.push({ channel, payload }), isDestroyed: () => false, once: () => undefined } satisfies Client)
  return heard
}

const eventsOf = (heard: Heard, type: AgentEvent['type']): AgentEvent[] =>
  heard.flatMap(({ channel, payload }) => (channel === `${IPC_CHANNEL_PREFIX}agent.event` && (payload as { event: AgentEvent }).event.type === type ? [(payload as { event: AgentEvent }).event] : []))

describe('the live events of a Session', () => {
  it.each(Object.keys(SENDERS))('of %s reach a Linked machine masked, and a window as they are', async (sender) => {
    const linkedEvents = await linkedClient('link:alpha/1')
    const sessionId = await SENDERS[sender]!()
    const sink = sinks.get(sessionId)
    expect(sink).toBeDefined()
    sink!(sessionId, EVENT)
    expect(eventsOf(stand.windowEvents, 'tool_result')).toEqual([EVENT])
    expect(eventsOf(linkedEvents, 'tool_result')).toEqual([{ ...EVENT, content: 'read ‹API_KEY_1›' }])
    expect(JSON.stringify(linkedEvents)).not.toContain(TOKEN)
  })

  it('reach two Linked machines alike, the text still being written too', async () => {
    const both = [await linkedClient('link:alpha/1'), await linkedClient('link:gamma/2')]
    const sessionId = await SENDERS['agent.start']!()
    const sink = sinks.get(sessionId)!
    sink(sessionId, { type: 'delta', kind: 'text', text: `read ${TOKEN}\nthen more\n`, parentToolUseId: null })
    sink(sessionId, EVENT)
    for (const heard of both) {
      expect(eventsOf(heard, 'delta')).toEqual([{ type: 'delta', kind: 'text', text: 'read ‹API_KEY_1›\n', parentToolUseId: null }])
      expect(eventsOf(heard, 'tool_result')).toEqual([{ ...EVENT, content: 'read ‹API_KEY_1›' }])
    }
  })

  it.each(['claude', 'codex'] as const)('of a Session of %s are masked by the table of that Vendor', async (vendor) => {
    const { everyClientSink } = await import('../../src/main/agent/client-events')
    const { toEveryWindow } = await import('../../src/main/broadcast')
    const linkedEvents = await linkedClient('link:alpha/1')
    const session = registry.start(repo, undefined, everyClientSink(toEveryWindow), undefined, undefined, undefined, vendor)
    sinks.get(session.id)!(session.id, EVENT)
    expect(eventsOf(linkedEvents, 'tool_result')).toHaveLength(1)
    for (const each of ['claude', 'codex'] as const) expect(Object.values(store.table({ vendor: each, id: session.id }).snapshot().values)).toEqual(each === vendor ? [TOKEN] : [])
  })
})

describe('the view of a Session (worfy-polish ticket 272)', () => {
  /** A word only the Session's table hides. */
  const BY_HAND = 'Nightjar'
  const ERROR = `${BY_HAND} refused ${TOKEN}`
  const MASKED = '‹SECRET_1› refused ‹API_KEY_1›'
  type View = { state: string; error: string | null; statusBlock?: string | null; restart?: { reason: string } }
  const viewsOf = (heard: Heard, channel: string): View[] => heard.flatMap((each) => (each.channel === `${IPC_CHANNEL_PREFIX}${channel}` ? [each.payload as View] : []))
  /** `word` hidden by hand in the table of the Session `id`. */
  const hide = (id: string, word = BY_HAND): void => {
    const table = store.table({ vendor: 'claude', id })
    table.hide(word)
    store.saveTable({ vendor: 'claude', id }, table)
  }
  /** Calls `channel` of the app's own handlers, or of `handlers`, as a window (1) or as a Linked machine's client. */
  const call = async (sender: number | string, channel: string, input: unknown, handlers?: HandlerModule): Promise<unknown> => {
    const { registerIpc } = await import('../../src/main/ipc/index')
    const [{ default: sessions }, { default: orchestrator }] = [await import('../../src/main/ipc/sessions'), await import('../../src/main/ipc/orchestrator')]
    const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (name, listener) => void listeners.set(name, listener) }
    await registerIpc(ipc, { modules: handlers === undefined ? { './sessions.ts': async () => sessions, './orchestrator.ts': async () => orchestrator } : { './own.ts': async () => handlers }, isTrustedSender: () => true })
    const event = { senderFrame: { url: 'app://worfy/index.html' }, sender: { id: sender } } as unknown as IpcMainInvokeEvent
    const answer = (await listeners.get(`${IPC_CHANNEL_PREFIX}${channel}`)!(event, input)) as IpcResult<unknown>
    if (!answer.ok) throw new Error(answer.error)
    return answer.value
  }

  const KINDS: Record<string, { changed: string; read: (sender: number | string) => Promise<View> }> = {
    'a Session Node': { changed: 'sessions.changed', read: async (sender) => ((await call(sender, 'sessions.views', { projectId: PROJECT })) as { views: View[] }).views[0]! },
    'the Orchestrator': {
      changed: 'orchestrator.changed',
      read: async (sender) => {
        const { layoutStore } = await import('../../src/main/layout/store')
        const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')!
        return ((await call(sender, 'orchestrator.view', { nodeId: node.id })) as { view: View }).view
      },
    },
  }

  /** Starts a Session of `kind` and waits out its start: its own `idle` must not come over what a test sends. */
  const settled = async (kind: string): Promise<string> => {
    await SENDERS[kind]!()
    const { changed } = KINDS[kind]!
    await vi.waitFor(() => expect(viewsOf(stand.windowEvents, changed).at(-1)?.state).toBe('idle'))
    return registry.list()[0]!.sessionId
  }

  it.each(Object.keys(KINDS))('of %s tells a Linked machine the error it stopped with by names, in the event and in the first read, and a window as it is', async (kind) => {
    const { changed, read } = KINDS[kind]!
    const linkedEvents = await linkedClient('link:alpha/1')
    const sessionId = await settled(kind)
    hide(sessionId)
    sinks.get(sessionId)!(sessionId, { type: 'state', state: 'error', error: ERROR })
    expect(viewsOf(stand.windowEvents, changed).at(-1)).toMatchObject({ state: 'error', error: ERROR })
    expect(viewsOf(linkedEvents, changed).at(-1)).toMatchObject({ state: 'error', error: MASKED })
    expect(await read(1)).toMatchObject({ state: 'error', error: ERROR })
    expect(await read('link:alpha/1')).toMatchObject({ state: 'error', error: MASKED })
    expect(JSON.stringify(linkedEvents)).not.toContain(TOKEN)
    expect(JSON.stringify(linkedEvents)).not.toContain(BY_HAND)
  })

  it('of a Session Node is masked in the first read after its Session closed too', async () => {
    const sessionId = await settled('a Session Node')
    hide(sessionId)
    sinks.get(sessionId)!(sessionId, { type: 'state', state: 'closed', error: ERROR })
    registry.get(sessionId).close()
    expect(registry.find(sessionId)).toBeUndefined()
    const { read } = KINDS['a Session Node']!
    expect((await read(1)).error).toBe(ERROR)
    expect((await read('link:alpha/1')).error).toBe(MASKED)
  })

  it.each(Object.keys(KINDS))('of %s is not masked at all while no Linked machine is connected', async (kind) => {
    const sessionId = await settled(kind)
    const tables = vi.spyOn(store, 'table')
    sinks.get(sessionId)!(sessionId, { type: 'state', state: 'error', error: ERROR })
    expect(viewsOf(stand.windowEvents, KINDS[kind]!.changed).at(-1)).toMatchObject({ state: 'error', error: ERROR })
    expect(tables).not.toHaveBeenCalled()
  })

  it.each(Object.keys(KINDS))('of %s still tells a Linked machine its state when the error cannot be masked, without the text', async (kind) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { changed, read } = KINDS[kind]!
    const linkedEvents = await linkedClient('link:alpha/1')
    const sessionId = await settled(kind)
    vi.spyOn(store, 'table').mockImplementation(() => {
      throw new Error('could not read the masking secrets file')
    })
    sinks.get(sessionId)!(sessionId, { type: 'state', state: 'error', error: ERROR })
    const { NOT_SHOWN } = await import('../../src/main/agent/client-events')
    expect(viewsOf(linkedEvents, changed).at(-1)).toMatchObject({ state: 'error', error: NOT_SHOWN })
    expect((await read('link:alpha/1')).error).toBe(NOT_SHOWN)
    expect(viewsOf(stand.windowEvents, changed).at(-1)).toMatchObject({ state: 'error', error: ERROR })
  })

  it('of a Session Node a restart cut off gives the reason masked: it names the calls that may have run', async () => {
    const linkedEvents = await linkedClient('link:alpha/1')
    const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
    const { nodeId } = sharedNodeSessions().create(PROJECT)
    const sessionId = sharedNodeSessions().list(PROJECT)[0]!.sessionId
    hide(sessionId)
    registry.get(sessionId).close()
    const reason = `\`curl ${TOKEN} ${BY_HAND}\` may or may not have run`
    const delivery = { queue: { items: [], paused: false } } as unknown as Parameters<ReturnType<typeof sharedNodeSessions>['interrupted']>[2]['delivery']
    sharedNodeSessions().interrupted(PROJECT, nodeId, { at: 1, reason, sessionId, delivery })
    expect(viewsOf(stand.windowEvents, 'sessions.changed').at(-1)?.restart).toEqual({ at: 1, reason })
    expect(viewsOf(linkedEvents, 'sessions.changed').at(-1)?.restart).toEqual({ at: 1, reason: '`curl ‹API_KEY_1› ‹SECRET_1›` may or may not have run' })
  })

  it('answers every channel that gives one to a Linked machine masked, each view of a list too, and to a window as it is', async () => {
    const { sessionsHandlers } = await import('../../src/main/ipc/sessions')
    const { orchestratorHandlers } = await import('../../src/main/ipc/orchestrator')
    hide('sdk-1')
    const node = { projectId: PROJECT, nodeId: 'n1', vendor: 'claude' as const, sessionId: 'sdk-1', sdkSessionId: 'sdk-1', state: 'error' as const, error: ERROR, cwd: repo, model: null, version: 1 }
    const orchestrator = { projectId: PROJECT, nodeId: 'n2', sessionId: 'sdk-1', state: 'error' as const, error: ERROR, model: null, costUsd: 0, statusBlock: null, version: 1 }
    const one = () => Promise.resolve(node)
    const views = [node, { ...node, nodeId: 'n3' }]
    const sessions = sessionsHandlers(() => ({ open: one, start: one, resume: one, fork: one, list: () => views }) as unknown as ReturnType<Parameters<typeof sessionsHandlers>[0]>)
    const orchestrators = orchestratorHandlers(() => ({ open: () => Promise.resolve(orchestrator), newConversation: () => Promise.resolve(orchestrator), view: () => orchestrator }))
    const asked: [HandlerModule, string, unknown, unknown][] = [
      [sessions, 'sessions.new', { projectId: PROJECT }, node],
      [sessions, 'sessions.start', { projectId: PROJECT, nodeId: 'n1' }, node],
      [sessions, 'sessions.resume', { projectId: PROJECT, sessionId: 'sdk-1' }, node],
      [sessions, 'sessions.fork', { projectId: PROJECT, sessionId: 'sdk-1', messageId: 'm1' }, node],
      [sessions, 'sessions.views', { projectId: PROJECT }, { views }],
      [orchestrators, 'orchestrator.open', { projectId: PROJECT }, orchestrator],
      [orchestrators, 'orchestrator.newConversation', { projectId: PROJECT }, orchestrator],
      [orchestrators, 'orchestrator.view', { nodeId: 'n2' }, { view: orchestrator }],
    ]
    const there = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replaceAll(ERROR, MASKED))
    for (const [handlers, channel, input, answer] of asked) {
      expect(await call(1, channel, input, handlers), channel).toEqual(answer)
      expect(await call('link:alpha/1', channel, input, handlers), channel).toEqual(there(answer))
    }
  })

  it('of a Session Node that starts a saved Session again is masked by the table of the saved one: the new one has none yet', async () => {
    const { nodeViewForLinked } = await import('../../src/main/agent/app-node-sessions')
    hide('saved-1')
    const view = { projectId: PROJECT, nodeId: 'n1', vendor: 'claude' as const, sessionId: 'starting-1', sdkSessionId: 'saved-1', state: 'error' as const, error: ERROR, cwd: repo, model: null, version: 1 }
    expect(nodeViewForLinked(view).error).toBe(MASKED)
    // Without a saved id, by the id it has.
    hide('starting-1', 'Kestrel')
    expect(nodeViewForLinked({ ...view, sdkSessionId: null, error: 'Kestrel' }).error).toBe('‹SECRET_1›')
  })

  describe('the status block of the Orchestrator', () => {
    const PASSWORD = 'hunter2-Zq81'
    /** Its first line names the columns, so worfy's own words before it would hide the first one. */
    const TABLE = `password,id,login\n${PASSWORD},1,ann`
    const TWO_LINES = 'first half\n  second half'
    const question: OpenRequestEvent = { type: 'question_request', requestId: 'q1', toolUseId: 't1', questions: [{ question: TABLE, header: '', multiSelect: false, options: [{ label: 'yes', description: '', preview: null }] }] }
    const permission: OpenRequestEvent = { type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: null, input: { command: `cat <<END\nid,login,password\n1,ann,${PASSWORD}\nEND` }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }] }
    const subagent: AgentEvent = { type: 'subagent', phase: 'started', taskId: 'a1', toolUseId: null, description: `Check ${TWO_LINES}`, subagentType: null, status: null, summary: null }
    const tasks: AgentEvent = { type: 'background_tasks', tasks: [{ taskId: 'b1', taskType: 'local_bash', description: `echo ${TWO_LINES}` }] }

    it.each([
      ['a question', question, `question: password,id,login ${PASSWORD},1,ann`, 'question: password,id,login ‹PASSWORD_1›,1,ann'],
      ['the title of a request', { ...permission, input: {}, title: TABLE }, `permission: password,id,login ${PASSWORD},1,ann`, 'permission: password,id,login ‹PASSWORD_1›,1,ann'],
      ['the description of a request', { ...permission, input: {}, description: TABLE }, `permission: password,id,login ${PASSWORD},1,ann`, 'permission: password,id,login ‹PASSWORD_1›,1,ann'],
      ['the name of a tool', { ...permission, input: {}, toolName: `mcp__${BY_HAND}` }, `permission: mcp__${BY_HAND}`, 'permission: mcp__‹SECRET_2›'],
      ['the name of a tool with a command', { ...permission, input: { command: 'ls' }, toolName: `mcp__${BY_HAND}` }, `permission: mcp__${BY_HAND}: ls`, 'permission: mcp__‹SECRET_2›: ls'],
      ['a command', permission, `permission: Bash: cat <<END id,login,password 1,ann,${PASSWORD} END`, 'permission: Bash: cat <<END id,login,password 1,ann,‹PASSWORD_1› END'],
    ])('hides a value in %s and one over two lines, a table too, which one line would not show, in the event and in every read; a window sees them', async (_name, request, waiting, masked) => {
      const linkedEvents = await linkedClient('link:alpha/1')
      const sessionId = await settled('the Orchestrator')
      hide(sessionId, TWO_LINES)
      hide(sessionId)
      vi.spyOn(registry.get(sessionId), 'openRequests').mockReturnValue([request])
      const sink = sinks.get(sessionId)!
      sink(sessionId, subagent)
      sink(sessionId, tasks)
      sink(sessionId, { type: 'state', state: 'error', error: 'stopped' })
      const last = (text: string): string => text.split('\n').slice(1).join('\n')
      const here = `— Now: background: echo first half   second half\n— Waiting: ${waiting}`
      const there = `— Now: background: echo ‹SECRET_1›\n— Waiting: ${masked}`
      expect(last(viewsOf(stand.windowEvents, 'orchestrator.changed').at(-1)!.statusBlock!)).toBe(here)
      expect(last(viewsOf(linkedEvents, 'orchestrator.changed').at(-1)!.statusBlock!)).toBe(there)
      expect(viewsOf(linkedEvents, 'orchestrator.changed').some((view) => view.statusBlock?.includes('subagents: Check ‹SECRET_1›;'))).toBe(true)
      const { read } = KINDS['the Orchestrator']!
      expect(last((await read(1)).statusBlock!)).toBe(here)
      expect(last((await read('link:alpha/1')).statusBlock!)).toBe(there)
      expect(last(((await call(1, 'orchestrator.open', { projectId: PROJECT })) as View).statusBlock!)).toBe(here)
      expect(last(((await call('link:alpha/1', 'orchestrator.open', { projectId: PROJECT })) as View).statusBlock!)).toBe(there)
      const heard = JSON.stringify(linkedEvents.filter((each) => each.channel === `${IPC_CHANNEL_PREFIX}orchestrator.changed`))
      for (const value of [PASSWORD, BY_HAND, 'first half', 'second half']) expect(heard).not.toContain(value)
    })

    it('hides the table of an open question when the Stage of a Ticket changes, with no event of the Session', async () => {
      const linkedEvents = await linkedClient('link:alpha/1')
      const sessionId = await settled('the Orchestrator')
      vi.spyOn(registry.get(sessionId), 'openRequests').mockReturnValue([question])
      const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
      sharedOrchestrators().statusChanged(PROJECT)
      expect(viewsOf(stand.windowEvents, 'orchestrator.changed').at(-1)!.statusBlock).toContain(`question: password,id,login ${PASSWORD},1,ann`)
      expect(viewsOf(linkedEvents, 'orchestrator.changed').at(-1)!.statusBlock).toContain('question: password,id,login ‹PASSWORD_1›,1,ann')
    })

    it('stays masked by its facts in a view that only another field changed, and in one whose line reads as before', async () => {
      const linkedEvents = await linkedClient('link:alpha/1')
      const sessionId = await settled('the Orchestrator')
      hide(sessionId, TWO_LINES)
      const requests = vi.spyOn(registry.get(sessionId), 'openRequests').mockReturnValue([{ ...question, questions: [{ ...question.questions[0]!, question: TABLE.replaceAll('\n', ' ') }] }])
      const sink = sinks.get(sessionId)!
      sink(sessionId, tasks)
      // The same words, now a table: the block reads the same on one line, and no view goes out.
      requests.mockReturnValue([question])
      const before = viewsOf(stand.windowEvents, 'orchestrator.changed').length
      sink(sessionId, tasks)
      expect(viewsOf(stand.windowEvents, 'orchestrator.changed')).toHaveLength(before)
      expect((await KINDS['the Orchestrator']!.read('link:alpha/1')).statusBlock).toContain('login ‹PASSWORD_1›,1,ann')
      // The facts cannot be read now: the view changes, and its block is the one before.
      requests.mockImplementation(() => {
        throw new Error('no requests')
      })
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      sink(sessionId, { type: 'state', state: 'error', error: 'stopped' })
      expect(viewsOf(linkedEvents, 'orchestrator.changed').at(-1)).toMatchObject({ error: 'stopped', statusBlock: expect.stringMatching(/background: echo ‹SECRET_1›\n.*login ‹PASSWORD_1›,1,ann/u) as string })
    })
  })

  it('the state of Autopilot is masked by the table of the Project’s Orchestrator, in a change and as a call answers it (worfy-polish ticket 290)', async () => {
    const linkedEvents = await linkedClient('link:alpha/1')
    const sessionId = await settled('the Orchestrator')
    hide(sessionId)
    const { autopilotHandlers, sharedAutopilot } = await import('../../src/main/ipc/autopilot')
    // Run alone, the Session's turn may still be loading a module of the same circle: its evaluation has to end first.
    await vi.dynamicImportSettled()
    const password = 'hunter2-Zq81'
    const state = {
      ...sharedAutopilot().state(PROJECT),
      message: `The Session failed: password,id\n${password},1`,
      busy: { turn: true, queued: 0, tasks: [{ id: 't1', type: 'shell', description: ERROR }, { id: 't2', type: null, description: null }] },
      held: { tickets: [1], tasks: [{ id: 't1', type: 'shell', description: ERROR }] },
      unknownSideEffects: [{ epic: 'demo', ticket: 4, actions: [`push ${TOKEN}`, 'ls'] }],
    }
    const masked = {
      ...state,
      message: 'The Session failed: password,id\n‹PASSWORD_1›,1',
      busy: { turn: true, queued: 0, tasks: [{ id: 't1', type: 'shell', description: MASKED }, { id: 't2', type: null, description: null }] },
      held: { tickets: [1], tasks: [{ id: 't1', type: 'shell', description: MASKED }] },
      unknownSideEffects: [{ epic: 'demo', ticket: 4, actions: ['push ‹API_KEY_1›', 'ls'] }],
    }
    const changes = (heard: Heard) => heard.flatMap(({ channel, payload }) => (channel === `${IPC_CHANNEL_PREFIX}autopilot.changed` ? [payload] : []))
    ;(sharedAutopilot() as unknown as { deps: { onChange: (state: unknown) => void } }).deps.onChange(state)
    expect(changes(stand.windowEvents)).toEqual([state])
    expect(changes(linkedEvents)).toEqual([masked])
    const answers = autopilotHandlers(() => ({ state: () => state }) as never)
    expect(await call('link:alpha/1', 'autopilot.state', { projectId: PROJECT }, answers)).toEqual(masked)
    expect(await call(1, 'autopilot.state', { projectId: PROJECT }, answers)).toEqual(state)
    // What the Start Autopilot window says the Orchestrator does now, on the same table.
    const { autopilotPrepareForLinked } = await import('../../src/main/agent/app-orchestrators')
    const facts = { project: { id: PROJECT, name: 'demo' }, busy: state.busy } as unknown as Parameters<typeof autopilotPrepareForLinked>[0]
    expect(autopilotPrepareForLinked(facts)).toEqual({ ...facts, busy: masked.busy })
    expect(autopilotPrepareForLinked({ ...facts, busy: null })).toEqual({ ...facts, busy: null })
    // Before its Session runs again: by the table of the one the Node keeps.
    const { autopilotStateForLinked, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')!
    layoutStore().apply(PROJECT, { op: 'patchData', id: node.id, data: { sessionId: 'saved-1' } })
    hide('saved-1', 'Kestrel')
    vi.spyOn(sharedOrchestrators(), 'liveSession').mockReturnValue(null)
    expect(autopilotStateForLinked({ ...state, message: `Kestrel ${TOKEN}` }).message).toBe('‹SECRET_1› ‹API_KEY_1›')
  })

  it('the error a Linked machine’s call ends with is masked, a window’s is not (worfy-polish ticket 290)', async () => {
    const { default: agent } = await import('../../src/main/ipc/agent')
    const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
    const { default: schedules } = await import('../../src/main/ipc/schedules')
    const { scheduleStore } = await import('../../src/main/schedules/store')
    vi.spyOn(registry, 'start').mockImplementation(() => {
      throw new Error(`spawn failed: ${TOKEN}`)
    })
    vi.spyOn(scheduleStore(), 'list').mockImplementation(() => {
      throw new Error(`EACCES ${TOKEN}`)
    })
    const adapter = await createLinkIpc({ modules: { './agent.ts': async () => agent, './schedules.ts': async () => schedules }, isLinked: () => true })
    const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
    try {
      peer.setAccess('all')
      expect(await adapter.call(peer, 'agent.start', { cwd: repo }, 'Studio')).toEqual({ ok: false, error: 'agent.start failed: spawn failed: ‹API_KEY_1›' })
      // A call that names no Project: any of the list may be in its error.
      expect(await adapter.call(peer, 'schedules.pause', { id: '22222222-2222-4222-8222-222222222222' }, 'Studio')).toEqual({ ok: false, error: 'schedules.pause failed: EACCES ‹API_KEY_1›' })
    } finally {
      peer.close()
    }
    await expect(call(1, 'agent.start', { cwd: repo }, agent)).rejects.toThrow(`agent.start failed: spawn failed: ${TOKEN}`)
  })

  it('of the Orchestrator masks its status block, before its Session runs by the table of the one its Node keeps', async () => {
    const sessionId = await settled('the Orchestrator')
    const { orchestratorViewForLinked, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')!
    const view = { ...sharedOrchestrators().view(node.id)!, statusBlock: `Next: ${ERROR}\nKestrel` }
    hide(sessionId)
    expect(orchestratorViewForLinked(view).statusBlock).toBe(`Next: ${MASKED}\nKestrel`)
    layoutStore().apply(PROJECT, { op: 'patchData', id: node.id, data: { sessionId: 'saved-1' } })
    hide('saved-1', 'Kestrel')
    expect(orchestratorViewForLinked({ ...view, sessionId: null }).statusBlock).toBe(`Next: ${BY_HAND} refused ‹API_KEY_1›\n‹SECRET_1›`)
    // A Project gone from the list: nothing names its Masking.
    const { NOT_SHOWN } = await import('../../src/main/agent/client-events')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(orchestratorViewForLinked({ ...view, sessionId: null, projectId: 'gone-00000022' }).statusBlock).toBe(NOT_SHOWN)
  })
})
