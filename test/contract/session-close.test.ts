// Close of a Session Node, `agent.close` and "New Orchestrator Session" never cut work off silently (worfy-polish ticket
// 539; closeRefusal, src/main/agent/resume.ts), over the real Layout store, Session registry, Node Sessions and
// Orchestrators on the fake agent: a turn that works beside the question of a Subagent in the background is a turn, live
// background tasks end only when the person said how many, and the next process on a closed conversation waits for the
// closed one's exit (ADR-0064), whoever closed it — with a real child process behind each query (claude-process-stub.ts).
// Nor do they lose a person's messages that wait in the queue (ticket 568): the new Orchestrator Session has them, held, and
// Close gives them back to its caller.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeReleases, fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, type QueryRequest, type Session } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { imageRef, recheck, storeImages } from '../../src/main/agent/attachments'
import { queueEntries } from '../../src/main/agent/continuity'
import { agentHandlers } from '../../src/main/ipc/agent'
import { sessionsHandlers, type ReturnedQueue } from '../../src/main/ipc/sessions'
import { LayoutStore } from '../../src/main/layout/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { sessionsClose } from '../../src/shared/ipc/sessions'
import type { Attachment } from '../../src/shared/agent/attachments'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { LiveSession } from '../../src/shared/ipc/claude-home'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { ms } from '../time-scale'
import { StubProcesses } from './claude-process-stub'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const PROJECT = 'demo-00000539'
const ids = { session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000539' }
const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', tools: ['Bash', 'Agent'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', ...ids }
const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, ...ids }
const tasks = (...live: string[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: live.map((task_id) => ({ task_id, task_type: 'local_agent', description: 'Implement a Ticket' })), ...ids })
const message = { fake: 'wait_message' }
const release = (name: string) => ({ fake: 'wait_release', name })

let scratch: string
let repo: string
let registry: SessionRegistry
let stub: StubProcesses | null
let releases: FakeReleases

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-session-close-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'scripts'))
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  releases = new FakeReleases()
  stub = null
})

afterEach(async () => {
  registry.closeAll()
  await stub?.stopAll()
  vi.unstubAllEnvs()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/**
 * One run of the app whose Sessions play `lines`; `late`: a process that lives on after its close stands behind each;
 * `unread`: the facts of the Project's status block cannot be read, so the block stays as it was.
 */
function app(lines: unknown[], { late = false, unread = false } = {}) {
  writeFileSync(join(scratch, 'scripts', 'turn.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  const calls: FakeCall[] = []
  const requests: QueryRequest[] = []
  const fake = fakeQueryFactory({ scriptsDir: join(scratch, 'scripts'), script: 'turn', releases, record: (call) => calls.push(call) })
  if (late) stub = new StubProcesses(() => 'exit-late')
  const factory = stub?.wrap(fake) ?? fake
  const part = claudeSessions(
    (request) => {
      requests.push(request)
      return factory(request)
    },
    { model: () => null, effort: () => null },
  )
  registry = new SessionRegistry({ sessionsOf: () => part })
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const settings = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
  settings.write(PROJECT, 'node-1', { model: null, effort: null, permissionMode: 'default' })
  const events: AgentEvent[] = []
  /** The views main sent to the windows, in order. */
  const published: (SessionNodeView | OrchestratorView)[] = []
  /** The registry of Claude Code's processes, as ~/.claude/sessions has it: each process of worfy with its conversation. */
  const processes: LiveSession[] = []
  const known = () => ({ live: [...processes], history: [...new Set(processes.map((each) => each.sessionId))].map((sessionId) => ({ sessionId, cwd: repo })) })
  /** The queues the record of live Sessions was told of as the Orchestrator's, with no Session to hold them. */
  const aside: string[][] = []
  const nodes = new NodeSessions({
    layout,
    projectPath: () => repo,
    registry,
    settings,
    claude: () => Promise.resolve(known()),
    // Codex tells of no live process (src/main/agent/app-node-sessions.ts).
    vendorSessions: (vendor) => Promise.resolve(vendor === 'codex' ? { ...known(), live: [] } : known()),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: (_id, event) => events.push(event),
    publish: (view) => void published.push(view),
  })
  const orchestrators = new Orchestrators({
    layout,
    projectPath: () => repo,
    registry,
    settings: { read: () => ({ model: null, effort: null, permissionMode: 'default' }), write: () => undefined },
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    ...(unread ? { statusFacts: () => { throw new Error('unreadable') } } : {}),
    broadcast: (_id, event) => events.push(event),
    publish: (view) => void published.push(view),
    setAside: ({ items }) => void aside.push(items.map((item) => item.text)),
  })
  const node = (): SessionNodeView => nodes.list(PROJECT)[0]!
  /** Notes the live process of `session` in the registry of Claude Code, as the process itself does. */
  const registered = (session: Session) => void processes.push(...session.pids().map((pid) => ({ pid, sessionId: session.sdkId!, cwd: repo, status: 'idle' as const, entrypoint: 'sdk-ts' }) as LiveSession))
  const agentClose = (sessionId: string, endTasks?: number) => {
    const handler = agentHandlers(() => registry).find((each) => each.channel.name === 'agent.close')!
    return (handler.handle as (input: unknown, context: unknown) => unknown)({ sessionId, endTasks }, { event: {} })
  }
  /** The texts each process got, in the order the processes started. */
  const messages = (): string[][] => {
    const lists: string[][] = []
    for (const call of calls) {
      if (call.kind === 'start') lists.push([])
      else if (call.kind === 'message') lists.at(-1)?.push(call.text)
    }
    return lists
  }
  const close = (input: { nodeId: string; endTasks?: number; takeQueue?: boolean }, forLinked: ReturnedQueue['forLinked'] = (_session, messages) => [...messages], sender?: unknown) => {
    const handler = sessionsHandlers(() => nodes, (view) => view, { forLinked, imagesDir: () => join(scratch, 'images') }).find((each) => each.channel.name === 'sessions.close')!
    return (handler.handle as (input: unknown, context: unknown) => Promise<unknown>)(input, { event: { sender } })
  }
  return { layout, nodes, orchestrators, node, events, published, requests, registered, agentClose, messages, aside, close }
}
type App = ReturnType<typeof app>

const until = (session: Session, state: Session['state']) => vi.waitFor(() => expect(session.state).toBe(state), { timeout: ms(5000) })
const alive = (session: Session, count: number) => vi.waitFor(() => expect(session.backgroundTasks()).toHaveLength(count), { timeout: ms(5000) })

/** The two places a person ends a Session's process at, each with its Session, its end and the count of tasks the windows were last told. */
const PLACES = {
  'Close of a Session Node': async (h: App) => {
    h.layout.apply(PROJECT, { op: 'create', node: { id: 'node-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude' } } })
    const { sessionId } = await h.nodes.start(PROJECT, 'node-1')
    return { session: registry.get(sessionId), end: async (endTasks?: number) => h.nodes.close('node-1', endTasks), shown: () => h.published.at(-1)?.backgroundTasks }
  },
  '«New Orchestrator Session»': async (h: App) => {
    const { sessionId } = await h.orchestrators.open(PROJECT)
    const session = registry.get(sessionId!)
    return { session, end: async (endTasks?: number) => void (await h.orchestrators.newConversation(PROJECT, endTasks)), shown: () => h.published.at(-1)?.backgroundTasks }
  },
  'agent.close': async (h: App) => {
    const session = registry.start(repo, undefined, (_id, event) => h.events.push(event), { model: null, effort: null, permissionMode: 'default' })
    return { session, end: async (endTasks?: number) => void (await h.agentClose(session.id, endTasks)), shown: null }
  },
} as const

describe.each(Object.entries(PLACES))('%s', (_name, place) => {
  it('with live background tasks is refused with their number, and ends no more of them than the person agreed to', async () => {
    const h = app([message, init, tasks('a'), result, release('more'), tasks('a', 'b')])
    const { session, end, shown } = await place(h)
    await until(session, 'idle')
    session.send('run the Wave')
    await alive(session, 1)
    await until(session, 'idle')

    await expect(end()).rejects.toThrow(/^1 background task of this Session is still running, and .* would end it\.$/)
    expect(session.state).toBe('idle')
    if (shown !== null) expect(shown()).toBe(1)

    // One more began since the person was asked about one: asked again, with the number of now.
    releases.release('more')
    await alive(session, 2)
    await expect(end(1)).rejects.toThrow(/^2 background tasks of this Session are still running, and .* would end them\.$/)
    expect(session.state).toBe('idle')
    if (shown !== null) expect(shown()).toBe(2)

    await end(2)
    expect(session.state).toBe('closed')
  })

  it('is refused while the turn works beside the question of a Subagent in the background, also for a person who agreed to end the tasks', async () => {
    const h = app([message, init, tasks('a'), release('turn'), result])
    const { session, end } = await place(h)
    await until(session, 'idle')
    session.send('review it in the background')
    await alive(session, 1)
    void h.requests[0]!.canUseTool('Bash', { command: 'make' }, { signal: new AbortController().signal, toolUseID: 'toolu_a', agentID: 'a' })
    await until(session, 'needs_permission')

    await expect(end(1)).rejects.toThrow('The Session is in a turn: Interrupt it before closing')
    expect(session.state).toBe('needs_permission')

    // The main thread asks too: the turn waits for the person, and Close stops it, as before.
    void h.requests[0]!.canUseTool('Bash', { command: 'rm x' }, { signal: new AbortController().signal, toolUseID: 'toolu_main' })
    await vi.waitFor(() => expect(session.openRequests()).toHaveLength(2), { timeout: ms(5000) })
    await end(1)
    expect(session.state).toBe('closed')
  })
})

it('the windows hear the count of the Orchestrator\'s tasks also when nothing else of its view changed', async () => {
  const h = app([message, init, tasks('a'), result, release('more'), tasks('a', 'b')], { unread: true })
  const { session, shown } = await PLACES['«New Orchestrator Session»'](h)
  await until(session, 'idle')
  session.send('run the Wave')
  await alive(session, 1)
  await until(session, 'idle')
  releases.release('more')
  await alive(session, 2)
  expect(shown()).toBe(2)
})

describe('a message or Resume right after Close', () => {
  const TURN = [message, init, result]

  it.each(['claude', 'codex'] as const)('%s: the next process starts once the closed one has exited, gets the message, and nothing says a terminal runs it', async (vendor) => {
    const h = app(TURN, { late: true })
    h.layout.apply(PROJECT, { op: 'create', node: { id: 'node-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor } } })
    const first = registry.get((await h.nodes.start(PROJECT, 'node-1')).sessionId)
    await until(first, 'idle')
    first.send('one')
    await vi.waitFor(() => expect(h.events.some((event) => event.type === 'result')).toBe(true), { timeout: ms(5000) })
    await until(first, 'idle')
    h.registered(first)
    h.nodes.close('node-1')

    // The history says so too: no terminal runs it.
    if (vendor === 'claude') expect(await h.nodes.resumable(PROJECT, [first.sdkId!])).toEqual({ [first.sdkId!]: { resumable: true, cwd: repo } })
    const second = registry.get((await h.nodes.start(PROJECT, 'node-1')).sessionId)
    expect(second.send('two')).toBe('queued')
    await vi.waitFor(() => expect(h.messages()).toEqual([['one'], ['two']]), { timeout: ms(10_000) })
    expect(stub!.maxAlive()).toBe(1)
    expect(stub!.order().map((each) => each.split(' ').slice(0, 2).join(' '))).toEqual(['spawn 1', 'exit 1', 'spawn 2'])
  })

  it('a process of a terminal still refuses, also beside the closed one of worfy', async () => {
    const h = app(TURN, { late: true })
    const first = registry.get(h.nodes.create(PROJECT).sessionId)
    await until(first, 'idle')
    first.send('one')
    await vi.waitFor(() => expect(h.events.some((event) => event.type === 'result')).toBe(true), { timeout: ms(5000) })
    await until(first, 'idle')
    h.registered(first)
    // Another process on the same conversation: this test's own.
    h.registered({ pids: () => [process.pid], sdkId: first.sdkId } as unknown as Session)
    h.nodes.close(h.node().nodeId)
    await expect(h.nodes.start(PROJECT, h.node().nodeId)).rejects.toThrow('Still running in terminal')
  })

  it('the Orchestrator closed by agent.close and opened at once waits for the closed process too', async () => {
    const h = app(TURN, { late: true })
    const { sessionId } = await h.orchestrators.open(PROJECT)
    const first = registry.get(sessionId!)
    await until(first, 'idle')
    first.send('one')
    await vi.waitFor(() => expect(h.events.some((event) => event.type === 'result')).toBe(true), { timeout: ms(5000) })
    await until(first, 'idle')
    await h.agentClose(first.id)
    const second = registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    second.send('two')
    await vi.waitFor(() => expect(h.messages()).toEqual([['one'], ['two']]), { timeout: ms(10_000) })
    expect(stub!.maxAlive()).toBe(1)
  })
})

describe('a person\'s messages in the queue (worfy-polish ticket 568)', () => {
  const TURNS = [message, init, result, message, init, result, message, init, result]
  const PNG = 'iVBORw0KGgo='
  const image = (name: string, data = PNG): Attachment => ({ kind: 'image', name, mediaType: 'image/png', size: 8, data })
  const texts = (session: Session) => session.queued().items.map((item) => item.text)

  /** The turn of `session` waits for the person's answer, and its queue has two messages of theirs with one of worfy's own between. */
  async function waiting(h: App, session: Session): Promise<void> {
    await until(session, 'idle')
    session.send('look at the red test')
    await vi.waitFor(() => expect(h.requests).toHaveLength(1), { timeout: ms(5000) })
    void h.requests[0]!.canUseTool('Bash', { command: 'make' }, { signal: new AbortController().signal, toolUseID: 'toolu_main' })
    await until(session, 'needs_permission')
    expect(session.send('then the docs', [image('a.png')])).toBe('queued')
    session.send('Continue from where you stopped', [], { own: true })
    session.send('then the tests')
  }

  it('«New Orchestrator Session»: they go to the new Session in their order with their attachments, held, and once each; worfy\'s own do not', async () => {
    const h = app([message, init, release('turn'), result, ...TURNS])
    const { session, end } = await PLACES['«New Orchestrator Session»'](h)
    await waiting(h, session)
    await end()
    expect(session.state).toBe('closed')
    const next = h.orchestrators.liveSession(PROJECT)!
    expect(next).not.toBe(session)
    expect(next.queued()).toMatchObject({ paused: true, items: [{ text: 'then the docs\n\nAttached images: a.png' }, { text: 'then the tests' }] })
    // Kept aside while no Session had them, and no more once the new one does: a restart gives them back once.
    expect(h.aside).toEqual([['then the docs', 'then the tests'], []])
    await until(next, 'idle')
    expect(h.messages()).toEqual([['look at the red test'], []])
    // The script of the new Session waits for this release in its first turn.
    releases.release('turn')
    next.sendQueued()
    await vi.waitFor(() => expect(h.messages().at(-1)).toHaveLength(2), { timeout: ms(5000) })
    expect(h.messages()).toEqual([['look at the red test'], [expect.stringContaining('then the docs'), 'then the tests']])
    expect(next.queued().items).toEqual([])
  })

  it('«New Orchestrator Session» that does not start keeps them for the next one, held', async () => {
    const h = app([message, init, release('turn'), result])
    const { session, end } = await PLACES['«New Orchestrator Session»'](h)
    await waiting(h, session)
    vi.spyOn(registry, 'start').mockImplementationOnce(() => {
      throw new Error('no agent here')
    })
    await end()
    expect(h.published.at(-1)).toMatchObject({ sessionId: null, state: 'error', error: 'no agent here' })
    expect(h.aside).toEqual([['then the docs', 'then the tests']])
    await h.orchestrators.open(PROJECT)
    const next = h.orchestrators.liveSession(PROJECT)!
    expect(next.queued().paused).toBe(true)
    expect(texts(next)).toEqual([expect.stringContaining('then the docs'), 'then the tests'])
    expect(h.aside.at(-1)).toEqual([])
  })

  it('Close gives them back in their order: an image main keeps a copy of by its hash, another one whole', async () => {
    const h = app([message, init, release('turn'), result])
    const { session } = await PLACES['Close of a Session Node'](h)
    await waiting(h, session)
    const other = Buffer.from('another image').toString('base64')
    session.send('', [image('b.png', other)])
    await storeImages([image('a.png')], join(scratch, 'images'))
    const answer = await h.close({ nodeId: 'node-1', takeQueue: true })
    expect(answer).toEqual({
      messages: [
        { text: 'then the docs', attachments: [{ attachment: image('a.png', ''), ref: imageRef(PNG) }] },
        { text: 'then the tests', attachments: [] },
        { text: '', attachments: [{ attachment: image('b.png', other) }] },
      ],
    })
    expect(sessionsClose.output.safeParse(answer).success).toBe(true)
    expect(session.state).toBe('closed')
    // Nothing of it goes to the agent any more.
    expect(h.messages()).toEqual([['look at the red test']])
  })

  it('a queue of before a restart: the files Close gives back can be sent again, one outside the Project too', async () => {
    const attachmentsDir = join(scratch, 'data', PROJECT, 'attachments')
    const maskedDir = join(scratch, 'data', 'attachments', 'masked')
    const files = [attachmentsDir, maskedDir].map((dir) => join(dir, 'u1', 'notes.txt'))
    for (const file of files) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, 'notes')
    }
    const h = app([message, init, result])
    const { session } = await PLACES['Close of a Session Node'](h)
    await until(session, 'idle')
    session.adoptQueue(queueEntries({ items: [{ text: 'read the notes', files, images: [] }], held: true }))
    const answer = (await h.close({ nodeId: 'node-1', takeQueue: true })) as { messages: { attachments: { attachment: Attachment }[] }[] }
    const given = answer.messages.flatMap((each) => each.attachments.map(({ attachment }) => attachment))
    const target = { projectRoot: repo, cwd: repo, attachmentsDir, maskedDir }
    expect(await Promise.all(given.map((each) => recheck(each, target)))).toEqual(files.map((path) => ({ kind: 'file', name: 'notes.txt', path, size: 5, copied: true })))
  })

  it('Close whose caller does not take them, and agent.close, are refused with their number, and the queue stays', async () => {
    const h = app([message, init, release('turn'), result])
    const { session } = await PLACES['Close of a Session Node'](h)
    await waiting(h, session)
    const before = texts(session)
    await expect(h.close({ nodeId: 'node-1' })).rejects.toThrow('2 messages wait in the queue: send or remove them before closing the Session')
    await expect(async () => h.agentClose(session.id)).rejects.toThrow('2 messages wait in the queue')
    session.removeQueued(session.queued().items[0]!.id)
    await expect(h.close({ nodeId: 'node-1' })).rejects.toThrow('1 message waits in the queue: send or remove it before closing the Session')
    expect([session.state, texts(session)]).toEqual(['needs_permission', before.slice(1)])
    session.removeQueued(session.queued().items[1]!.id)
    // worfy's own alone holds nothing.
    await h.close({ nodeId: 'node-1' })
    expect(session.state).toBe('closed')
  })

  it('a Linked machine that cannot be shown them does not close the Session, and the queue stays as it was', async () => {
    const h = app([message, init, release('turn'), result])
    const { session } = await PLACES['Close of a Session Node'](h)
    await waiting(h, session)
    const before = session.queued()
    const refuse = () => {
      throw new Error('cannot be shown')
    }
    await expect(h.close({ nodeId: 'node-1', takeQueue: true }, refuse, { id: 'link:machine-b/1' })).rejects.toThrow('cannot be shown')
    expect([session.state, session.queued()]).toEqual(['needs_permission', before])
  })
})
