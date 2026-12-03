// «Move to background» through `agent.moveToBackground` (worfy-polish ticket 205), on the fake agent whose
// backgroundTasks() has the contract of the SDK's (0.3.332): a command in the foreground goes on as a background task
// of the Session, its call answers at once, the turn goes on, and the queued message goes when the turn ends. What is
// refused, says why. The request on the wire of the real SDK: move-to-background-sdk.test.ts.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { CANNOT_MOVE, NOTHING_TO_MOVE, SessionRegistry, type QueryFactory } from '../../src/main/agent/session'
import { agentHandlers } from '../../src/main/ipc/agent'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { SessionHandle, SessionPart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { APP_URL } from '../app-url'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const SCRIPTS = join(resolve(import.meta.dirname, '..'), 'fixtures', 'agent-scripts')

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

let cwd: string
let registries: SessionRegistry[] = []

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'worfy-move-to-background-'))
  vi.stubEnv('WORFY_CLAUDE_HOME', cwd)
  vi.stubEnv('CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', undefined)
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function harness(options: { script?: string; wrap?: (factory: QueryFactory) => QueryFactory; vendor?: SessionPart; asks?: boolean } = {}) {
  const calls: FakeCall[] = []
  const releases = new FakeReleases()
  const fake = fakeQueryFactory({ scriptsDir: SCRIPTS, script: options.script ?? 'foreground-command', record: (call) => calls.push(call), releases })
  const registry = new SessionRegistry(options.vendor ?? options.wrap?.(fake) ?? fake)
  registries.push(registry)
  const inputs: string[] = []
  registry.observeInput((_session, what) => inputs.push(what))
  const events: AgentEvent[] = []
  registry.observe((_id, event) => events.push(event))
  const handlers = new Map<string, Listener>()
  const ipc: IpcMainLike = { handle: (channel, listener) => handlers.set(channel, listener) }
  const sender = { isDestroyed: () => false, send: () => undefined, once: () => undefined }
  await registerIpc(ipc, { modules: { './agent.ts': () => Promise.resolve(agentHandlers(() => registry, undefined, (send) => send(sender as never))) }, isTrustedSender: (url) => url === APP_URL })
  const call = async (channel: string, input: unknown): Promise<IpcResult<unknown>> => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`no handler for ${channel}`)
    return (await listener({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
  const ok = async <T>(channel: string, input: unknown): Promise<T> => {
    const result = await call(channel, input)
    if (!result.ok) throw new Error(result.error)
    return result.value as T
  }
  const start = async () => {
    const session = registry.start(cwd, undefined, () => undefined, options.asks === true ? { model: null, effort: null, permissionMode: 'default' } : undefined)
    if (options.vendor === undefined) await vi.waitFor(() => expect(session.state).toBe('idle'))
    return session
  }
  /** A Session whose turn runs `sleep 100` in the foreground, with a message of the person queued behind it. */
  const running = async () => {
    const session = await start()
    session.send('run it')
    await vi.waitFor(() => expect(events.some((event) => event.type === 'subagent' && event.phase === 'started')).toBe(true))
    session.send('and look here')
    expect(session.queued().items).toHaveLength(1)
    return session
  }
  const move = (sessionId: string, toolUseId: string) => ok<{ refused: string | null }>('agent.moveToBackground', { sessionId, toolUseId })
  const moves = () => calls.flatMap((each) => (each.kind === 'backgroundTasks' ? [each.toolUseId] : []))
  const messages = () => calls.flatMap((each) => (each.kind === 'message' ? [each.text] : []))
  return { registry, releases, events, inputs, call, start, running, move, moves, messages }
}

describe('agent.moveToBackground', () => {
  it('the SDK gets the id of the call; the command goes on as a background task, the queued message goes when the turn ends, the end of the task comes as any does', async () => {
    const interrupt = vi.fn(() => Promise.resolve())
    const h = await harness({ wrap: (factory) => async (request) => Object.assign(await factory(request), { interrupt }) })
    const session = await h.running()
    expect(session.backgroundTasks()).toEqual([])
    expect(h.messages()).toEqual(['run it'])

    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: null })
    expect(h.moves()).toEqual(['toolu_fg'])
    await vi.waitFor(() => expect(h.messages()).toEqual(['run it', 'and look here']))
    expect(session.queued().items).toEqual([])
    expect(interrupt).not.toHaveBeenCalled()
    // No Interrupt: the turn ended by itself, the call got its answer, and the command lives on.
    expect(h.events.flatMap((event) => (event.type === 'result' ? [event.interrupted] : []))).toEqual([false])
    expect(h.events.find((event) => event.type === 'tool_result')).toMatchObject({ toolUseId: 'toolu_fg', isError: false })
    expect(session.backgroundTasks()).toEqual([{ taskId: 'task_fg', taskType: 'local_bash', description: 'sleep 100' }])
    const ends = () => h.events.filter((event) => event.type === 'subagent' && event.phase === 'finished')
    expect(ends()).toEqual([])

    h.releases.release('task-end')
    await vi.waitFor(() => expect(ends()).toHaveLength(1))
    expect(ends()[0]).toMatchObject({ taskId: 'task_fg', toolUseId: 'toolu_fg', status: 'completed' })
    expect(session.backgroundTasks()).toEqual([])
    // As Interrupt, it is an action of a person: an Autopilot run writes it into its journal.
    expect(h.inputs).toEqual(['moved a command to the background'])
  })

  it('a call that is in the foreground no more is refused, and the turn goes on', async () => {
    const h = await harness()
    const session = await h.running()
    expect(await h.move(session.id, 'toolu_other')).toEqual({ refused: NOTHING_TO_MOVE })
    expect(session.state).toBe('busy')
    expect(session.queued().items).toHaveLength(1)
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: null })
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: NOTHING_TO_MOVE })
  })

  it('a Session with no turn running is refused, and the agent is not asked', async () => {
    const h = await harness()
    const session = await h.start()
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: NOTHING_TO_MOVE })
    expect(h.moves()).toEqual([])
    session.close()
    expect((await h.call('agent.moveToBackground', { sessionId: session.id, toolUseId: 'toolu_fg' })).ok).toBe(false)
  })

  it('background tasks turned off (CLAUDE_CODE_DISABLE_BACKGROUND_TASKS): the reason in one line, the command stays in the foreground', async () => {
    vi.stubEnv('CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', '1')
    const h = await harness()
    const session = await h.running()
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: 'The agent refused: Background tasks are disabled for this session' })
    expect(session.state).toBe('busy')
    expect(session.backgroundTasks()).toEqual([])
  })

  it('a long refusal of the agent is cut to one short line', async () => {
    const said = [`no ${'x'.repeat(5000)}\nsecond line`, 'turned off\r\nsee the settings']
    const wrap = (factory: QueryFactory): QueryFactory => async (request) => Object.assign(await factory(request), { backgroundTasks: () => Promise.reject(new Error(said.shift())) })
    const h = await harness({ wrap })
    const session = await h.running()
    const { refused } = await h.move(session.id, 'toolu_fg')
    expect(refused).toMatch(/^The agent refused: no x+…$/u)
    expect(refused!.length).toBeLessThanOrEqual(240)
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: 'The agent refused: turned off' })
  })

  it('a Claude Code whose query has no such method is refused', async () => {
    const wrap = (factory: QueryFactory): QueryFactory => async (request) => Object.assign(await factory(request), { backgroundTasks: undefined })
    const h = await harness({ wrap })
    const session = await h.running()
    expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: CANNOT_MOVE })
  })

  it('a Session of an agent that cannot (Codex) is refused', async () => {
    const handle: SessionHandle = {
      send: () => Promise.resolve(),
      interrupt: () => Promise.resolve(),
      close: () => undefined,
      setModel: () => Promise.resolve(),
      setEffort: () => Promise.resolve(),
      setPermissionPreset: () => Promise.resolve(),
      models: () => Promise.resolve([]),
      commands: () => Promise.resolve([]),
      events: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) },
    }
    const h = await harness({ vendor: { start: () => Promise.resolve(handle), resume: () => Promise.resolve(handle) } })
    const session = await h.start()
    session.send('go')
    await vi.waitFor(async () => expect(await h.move(session.id, 'toolu_fg')).toEqual({ refused: CANNOT_MOVE }))
  })

  it('takes the id of one call, and no other input', async () => {
    const h = await harness()
    const session = await h.running()
    for (const toolUseId of ['', 7, null, undefined]) expect((await h.call('agent.moveToBackground', { sessionId: session.id, toolUseId })).ok).toBe(false)
    expect(h.moves()).toEqual([])
  })
})

describe('of calls that run one after another', () => {
  it('a call behind the one that runs has not begun: refused, and moved once it runs', async () => {
    const h = await harness({ script: 'foreground-sequence' })
    const session = await h.running()
    expect(await h.move(session.id, 'toolu_b')).toEqual({ refused: NOTHING_TO_MOVE })
    expect(await h.move(session.id, 'toolu_a')).toEqual({ refused: null })
    const started = (id: string) => h.events.some((event) => event.type === 'subagent' && event.phase === 'started' && event.toolUseId === id)
    await vi.waitFor(() => expect(started('toolu_b')).toBe(true))
    expect(session.state).toBe('busy')
    expect(session.queued().items).toHaveLength(1)
    expect(await h.move(session.id, 'toolu_b')).toEqual({ refused: null })
    await vi.waitFor(() => expect(session.backgroundTasks().map((task) => task.taskId)).toEqual(['task_a', 'task_b']))
    await vi.waitFor(() => expect(h.messages()).toEqual(['run it', 'and look here']))
  })
})

describe('while a permission request of another call is open', () => {
  it('a running Subagent is moved, and the request stays open', async () => {
    const h = await harness({ script: 'foreground-permission', asks: true })
    const session = await h.running()
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    const open = session.openRequests().map((request) => request.requestId)
    expect(open).toHaveLength(1)
    expect(await h.move(session.id, 'toolu_agent')).toEqual({ refused: null })
    expect(h.moves()).toEqual(['toolu_agent'])
    expect(session.state).toBe('needs_permission')
    expect(session.openRequests().map((request) => request.requestId)).toEqual(open)
    expect(h.events.filter((event) => event.type === 'permission_resolved')).toEqual([])
  })
})

describe('a process that ended', () => {
  it('runs nothing: not the same as an agent that cannot', async () => {
    let handle: SessionHandle | undefined
    const fake = fakeQueryFactory({ scriptsDir: SCRIPTS, script: 'foreground-command', record: () => undefined, releases: new FakeReleases() })
    const claude = claudeSessions(async (request) => Object.assign(await fake(request), { backgroundTasks: undefined }))
    const h = await harness({ vendor: { start: async (options) => (handle = await claude.start(options)), resume: claude.resume } })
    const session = await h.start()
    await vi.waitFor(() => expect(handle).toBeDefined())
    expect(handle!.moveToBackground!('toolu_fg')).toBeNull()
    handle!.close()
    expect(await handle!.moveToBackground!('toolu_fg')).toBe(false)
    session.close()
  })
})

describe('backgroundTasks() of the fake agent', () => {
  it('moves foreground tasks alone, as the SDK says of it: true without an id whatever it moved, false for an id that matches none', async () => {
    const fake = fakeQueryFactory({ scriptsDir: SCRIPTS, script: 'interrupt', record: () => undefined, releases: new FakeReleases() })
    const query = await fake({ cwd, settings: { model: null, effort: null, permissionMode: 'default' }, prompt: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) } } as never)
    expect(await query.backgroundTasks!()).toBe(true)
    expect(await query.backgroundTasks!('toolu_fg')).toBe(false)
    query.close()
  })

  it('a task that began in the background, ended or had its result is in the foreground no more', async () => {
    const started = (call: string, isBackgrounded: boolean) => ({ type: 'system', subtype: 'task_started', task_id: `task_${call}`, tool_use_id: call, description: 'x', is_backgrounded: isBackgrounded, task_type: 'local_bash' })
    const played = [
      started('back', true),
      started('moved', false),
      { type: 'system', subtype: 'task_updated', task_id: 'task_moved', patch: { is_backgrounded: true } },
      started('ended', false),
      { type: 'system', subtype: 'task_notification', task_id: 'task_ended', tool_use_id: 'ended', status: 'completed' },
      started('answered', false),
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'answered', content: 'ok' }] }, parent_tool_use_id: null },
      started('running', false),
    ]
    await writeFile(join(cwd, 'tasks.jsonl'), played.map((message) => JSON.stringify(message)).join('\n'))
    const fake = fakeQueryFactory({ scriptsDir: cwd, script: 'tasks', record: () => undefined, releases: new FakeReleases() })
    const query = await fake({ cwd, settings: { model: null, effort: null, permissionMode: 'default' }, prompt: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) } } as never)
    const messages = query[Symbol.asyncIterator]()
    for (const message of played) expect(((await messages.next()).value as { type: string }).type).toBe(message.type)
    const moved = await Promise.all(['back', 'moved', 'ended', 'answered', 'running'].map((id) => query.backgroundTasks!(id)))
    expect(moved).toEqual([false, false, false, false, true])
    query.close()
  })
})
