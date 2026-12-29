// The Session lifecycle through the `agent.*` IPC channels, on the fake agent
// (test/fixtures/agent-scripts/): what the renderer sends and the events it gets back.
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { restartWouldEndTasks, SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import { defaultQuietWatch, NO_OUTSIDE_SIGNS, QUIET_LOOK_MS, type QuietPlace, type QuietWatch } from '../../src/main/agent/session/quiet-signs'
import { agentHandlers, everyClientSink } from '../../src/main/ipc/agent'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import type { AgentEvent, AgentEventEnvelope } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { APP_URL } from '../app-url'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

let cwd: string

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'worfy-project-'))
})

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/**
 * The agent handlers registered on a fake ipcMain, over a registry with the fake agent. `script`
 * picks the scenario for each query the registry starts (a resumed Session starts a new one).
 * With `registryHome` the fake agent writes its entry to <registryHome>/sessions, as Claude Code does.
 * `record` gets what every fake query was asked to do (FakeCall). `quiet`: how the Sessions watch their turns
 * for quiet (worfy-stuck-agents ticket 03); without it, the app's own watch.
 */
async function harness(script: string | ((request: QueryRequest) => string), registryHome?: string, record?: (call: FakeCall) => void, quiet?: Partial<QuietWatch>) {
  const requests: QueryRequest[] = []
  const factory = fakeQueryFactory({ scriptsDir, script, registryHome, record })
  /** close() of each query the registry started, in start order. */
  const closes: MockInstance<() => void>[] = []
  const registry = new SessionRegistry(
    async (request) => {
      requests.push(request)
      const query = await factory(request)
      closes.push(vi.spyOn(query, 'close'))
      return query
    },
    undefined,
    undefined,
    quiet,
  )
  const handlers = new Map<string, Listener>()
  const ipc: IpcMainLike = { handle: (channel, listener) => handlers.set(channel, listener) }
  /** The app's clients, as src/main/broadcast.ts sends to them: every window that is not destroyed. */
  const windows = new Set<ReturnType<typeof makeWindow>>()
  const everyWindow = (send: (target: ReturnType<typeof makeWindow>) => void) => {
    for (const window of windows) if (!window.isDestroyed()) send(window)
  }
  await registerIpc(ipc, { modules: { './agent.ts': () => Promise.resolve(agentHandlers(() => registry, undefined, everyWindow)) }, isTrustedSender: (url) => url === APP_URL })

  /** A window's webContents: one of the app's clients; it gets events and can be destroyed. */
  const makeWindow = () => {
    const window = Object.assign(new EventEmitter(), {
      destroyed: false,
      /** The events this window got, in order. */
      got: [] as AgentEventEnvelope[],
      isDestroyed: () => window.destroyed,
      send: (channel: string, payload: unknown) => {
        expect(channel).toBe(`${IPC_CHANNEL_PREFIX}agent.event`)
        window.got.push(payload as AgentEventEnvelope)
      },
      destroy: () => {
        window.destroyed = true
        window.emit('destroyed')
      },
    })
    windows.add(window)
    return window
  }
  const sender = makeWindow()
  /** What the first window got: every event of every Session goes to it as to every other window. */
  const received = sender.got
  const call = async (channel: string, input?: unknown, from: ReturnType<typeof makeWindow> = sender): Promise<IpcResult<unknown>> => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`no handler for ${channel}`)
    const event = { senderFrame: { url: APP_URL }, sender: from } as unknown as IpcMainInvokeEvent
    return (await listener(event, input)) as IpcResult<unknown>
  }
  const ok = async <T>(channel: string, input?: unknown, from?: ReturnType<typeof makeWindow>): Promise<T> => {
    const result = await call(channel, input, from)
    if (!result.ok) throw new Error(result.error)
    return result.value as T
  }
  /** Events of one Session, whichever of its ids (temporary or final) they were sent under. */
  const eventsOf = (ids: string[]): AgentEvent[] => {
    const known = new Set(ids)
    for (const { sessionId, event } of received) if (event.type === 'renamed' && known.has(event.from)) known.add(sessionId)
    return received.filter((e) => known.has(e.sessionId)).map((e) => e.event)
  }
  const states = (ids: string[]) => eventsOf(ids).flatMap((e) => (e.type === 'state' ? [e.state] : []))
  const start = async () => (await ok<{ sessionId: string }>('agent.start', { cwd })).sessionId
  return { call, ok, received, eventsOf, states, start, requests, closes, registry, sender, makeWindow }
}

const ofType = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)

/**
 * The text of every user message each Claude Code process got, one list per process in start
 * order. The processes of one Session run one after another, so a `start` opens the next list.
 */
function messagesPerProcess(calls: readonly FakeCall[]): string[][] {
  const processes: string[][] = []
  for (const call of calls) {
    if (call.kind === 'start') processes.push([])
    else if (call.kind === 'message') processes.at(-1)?.push(call.text)
  }
  return processes
}

describe('agent channels on the fake agent', () => {
  it('start → send gives busy … result … idle, under the id worfy gave the new Session from its start', async () => {
    const h = await harness('turn')
    const id = await h.start()
    // worfy-daily ticket 24: a new Session's id is the SDK session id it asks Claude Code for.
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
    expect(ofType(h.eventsOf([id]), 'account')).toEqual([{ type: 'account', loggedIn: true, subscriptionType: 'Claude Max', apiProvider: 'firstParty', tokenSource: 'claude.ai' }])

    await h.ok('agent.send', { sessionId: id, text: 'hello' })
    await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle', 'busy', 'idle']))

    const events = h.eventsOf([id])
    // The MCP rows (worfy-mcp-live) come when their ask answers, in no fixed place among the turn's events.
    const types = events.map((e) => e.type).filter((type) => type !== 'mcp')
    expect(types.slice(types.indexOf('init'))).toEqual(['init', 'status', 'delta', 'delta', 'text', 'result', 'state'])
    expect(types.indexOf('state', types.indexOf('account') + 2)).toBeLessThan(types.indexOf('result'))
    const [init] = ofType(events, 'init')
    expect(init?.sdkSessionId).toBe(id)
    expect(init?.slashCommands).toContain('ship-ticket')
    expect(init?.cwd).toBe(cwd)
    // No rename: every event carries the one id.
    expect(types).not.toContain('renamed')
    expect(new Set(h.received.map((e) => e.sessionId))).toEqual(new Set([id]))
    expect(ofType(events, 'result')).toMatchObject([{ isError: false, text: 'Hello from the fake agent', costUsd: 0.0021, interrupted: false }])

    expect(await h.ok('agent.list')).toStrictEqual([{ sessionId: id, cwd, state: 'idle' }])
    await h.ok('agent.send', { sessionId: id, text: 'again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(2))
    expect(h.states([id]).at(-1)).toBe('idle')
    expect(h.requests).toHaveLength(1)
  })

  it('a new Session asks Claude Code for its id before system/init; a resumed one asks for none', async () => {
    const h = await harness('turn')
    const id = await h.start()
    // Known before any message, so before system/init.
    expect(h.requests).toHaveLength(1)
    expect(h.requests[0]).toMatchObject({ sessionId: id, resume: undefined })
    expect(ofType(h.eventsOf([id]), 'init')).toEqual([])

    const resumed = await h.ok<{ sessionId: string }>('agent.start', { cwd, resume: 'f0000000-0000-4000-8000-000000000001' })
    expect(h.requests).toHaveLength(2)
    expect(h.requests[1]?.resume).toBe('f0000000-0000-4000-8000-000000000001')
    // The SDK refuses `sessionId` with `resume` (unless forking): it is never passed with it.
    expect(h.requests[1]?.sessionId).toBeUndefined()
    expect(resumed.sessionId).toMatch(/^pending-/)
  })

  it('a Session restarted after a crash resumes its SDK session and asks for no new id', async () => {
    const h = await harness((request) => (request.resume === undefined ? 'crash' : 'turn'))
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'work' })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))
    await h.ok('agent.send', { sessionId: id, text: 'try again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    expect(h.requests.map((request) => [request.resume, request.sessionId])).toEqual([
      [undefined, id],
      [id, undefined],
    ])
  })

  // A turn that reached Claude Code may already have acted outside (a commit, a merge): after the
  // crash worfy sends neither it nor what waited behind it into the new process by itself.
  it('a crash in the middle of a turn: the restarted process gets only the new message; the turn that went and the queued one are not sent again', async () => {
    const calls: FakeCall[] = []
    const h = await harness((request) => (request.resume === undefined ? 'crash' : 'turn'), undefined, (call) => calls.push(call))
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    const session = h.registry.get(id)
    expect(session.send('commit the fix')).toBe('sent')
    expect(session.send('then merge the PR')).toBe('queued')
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))
    expect(session.queued()).toMatchObject({ items: [{ text: 'then merge the PR' }], paused: true })

    await h.ok('agent.send', { sessionId: id, text: 'try again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    // Time for a queue that was let go by mistake to reach the process.
    await new Promise((done) => setTimeout(done, 50))
    expect(messagesPerProcess(calls)).toEqual([['commit the fix'], ['try again']])
    expect(session.queued()).toMatchObject({ items: [{ text: 'then merge the PR' }], paused: true })
    expect(h.requests.map((request) => request.resume)).toEqual([undefined, id])

    // "Send queued": the held message goes once, into the same process.
    await h.ok('agent.queueSend', { sessionId: id })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(2))
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    expect(messagesPerProcess(calls)).toEqual([['commit the fix'], ['try again', 'then merge the PR']])
    expect(session.queued()).toMatchObject({ items: [], paused: false })
    expect(h.requests).toHaveLength(2)
  })

  // audit-2026-12-21 ticket 14. `refused`: the resume fails while the message waits for the process; `dies`: the process
  // got the message and dies before the turn's init, so nobody can tell whether it took it.
  for (const [name, got] of [
    ['refused', []],
    ['dies', ['try again']],
  ] as const) {
    it(`a resume that fails (${name}) puts the message sent meanwhile first in the queue, held; it goes once, by "Send queued"`, async () => {
      const calls: FakeCall[] = []
      let resumes = 0
      const h = await harness(
        (request) => {
          if (request.resume === undefined) return 'crash'
          resumes += 1
          if (resumes > 1) return 'turn'
          if (name === 'refused') throw new Error('No conversation found')
          return 'crash-before-init'
        },
        undefined,
        (call) => calls.push(call),
      )
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
      const session = h.registry.get(id)
      session.send('commit the fix')
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))

      expect(session.send('try again')).toBe('sent')
      expect(session.send('then merge the PR')).toBe('queued')
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))
      expect(session.queued()).toMatchObject({ items: [{ text: 'try again' }, { text: 'then merge the PR' }], paused: true })
      expect(ofType(h.eventsOf([id]), 'queue').at(-1)).toMatchObject({ items: [{ text: 'try again' }, { text: 'then merge the PR' }], paused: true })
      expect(session.unconfirmed()).toEqual([])
      expect(messagesPerProcess(calls).slice(1).flat()).toEqual(got)

      await h.ok('agent.queueSend', { sessionId: id })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(2))
      expect(messagesPerProcess(calls).at(-1)).toEqual(['try again', 'then merge the PR'])
      expect(session.queued()).toMatchObject({ items: [], paused: false })
    })
  }

  it('an unattended Session whose process dies before the turn drops the message of the run, and says so; a message of the person comes back, held', async () => {
    const h = await harness('crash-before-init')
    const events: AgentEvent[] = []
    const session = h.registry.start(cwd, undefined, (_id, event) => events.push(event), undefined, { unattended: true })
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    session.send('/epic-wave demo 1', [], { own: true })
    await vi.waitFor(() => expect(session.state).toBe('error'))
    expect(session.queued().items).toEqual([])
    expect(ofType(events, 'notice').map((notice) => notice.text)).toEqual([expect.stringContaining('it was not sent again')])

    session.send('how is it going?')
    session.send('then push')
    expect(session.unconfirmed()).toEqual([{ text: 'how is it going?' }])
    await vi.waitFor(() => expect(session.queued().paused).toBe(true))
    expect(session.queued()).toMatchObject({ items: [{ text: 'how is it going?' }, { text: 'then push' }], paused: true })
    expect(ofType(events, 'notice')).toHaveLength(1)
  })

  it("worfy's own message whose process dies before the turn is not kept for the person to send; a message of the person queued behind it is, held", async () => {
    const h = await harness('crash-before-init')
    const events: AgentEvent[] = []
    const session = h.registry.start(cwd, undefined, (_id, event) => events.push(event))
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    session.send('worfy restarted', [], { own: true })
    session.send('then push')
    expect(session.unconfirmed()).toEqual([])
    await vi.waitFor(() => expect(session.state).toBe('error'))
    expect(session.queued()).toMatchObject({ items: [{ text: 'then push' }], paused: true })
    expect(ofType(events, 'notice').map((notice) => notice.text)).toEqual([expect.stringContaining('it was not sent again')])
  })

  it('a Claude Code that died before the first turn is replaced under a new id, never the one it was given', async () => {
    // Claude Code refuses a --session-id it already has a transcript for («is already in use»).
    const h = await harness(() => (h.requests.length <= 1 ? 'account-error' : 'turn'))
    const first = await h.start()
    await vi.waitFor(() => expect(h.states([first]).at(-1)).toBe('error'))
    await h.ok('agent.send', { sessionId: first, text: 'again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([first]), 'result')).toHaveLength(1))
    const second = h.requests[1]?.sessionId ?? ''
    expect(h.requests.map((request) => request.resume)).toEqual([undefined, undefined])
    expect(h.requests[0]?.sessionId).toBe(first)
    expect(second).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).not.toBe(first)
    expect(h.received.find((e) => e.event.type === 'renamed')).toEqual({ sessionId: second, event: { type: 'renamed', from: first, newConversation: false } })
    expect(ofType(h.eventsOf([first]), 'init').map((init) => init.sdkSessionId)).toEqual([second])
    expect(await h.ok('agent.list')).toStrictEqual([{ sessionId: second, cwd, state: 'idle' }])
  })

  it('the fake agent registers under the new Session’s id before system/init, and leaves the registry when closed', async () => {
    const home = await mkdtemp(join(tmpdir(), 'worfy-claude-home-'))
    try {
      const h = await harness('turn', home)
      const id = await h.start()
      const entries = async () =>
        Promise.all((await readdir(join(home, 'sessions'))).map(async (name) => ({ name, entry: JSON.parse(await readFile(join(home, 'sessions', name), 'utf8')) as Record<string, unknown> })))
      const [registered, ...more] = await entries()
      expect(more).toEqual([])
      expect(registered?.name).toMatch(/^\d+\.json$/)
      expect(registered?.entry).toMatchObject({ pid: process.pid, sessionId: id, cwd, entrypoint: 'sdk-ts' })
      expect(ofType(h.eventsOf([id]), 'init')).toEqual([])
      await h.ok('agent.close', { sessionId: id })
      expect(await entries()).toEqual([])
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })

  // `interrupt-no-reason` ends the turn without terminal_reason: the mark then comes from the
  // Session, which knows it asked for the interruption.
  it.each(['interrupt', 'interrupt-no-reason'])('interrupt in the middle of a turn (%s) ends it with an interrupted result and idle', async (script) => {
    const h = await harness(script)
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'count to ten' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(1))
    expect(h.states([id]).at(-1)).toBe('busy')

    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    const events = h.eventsOf([id])
    expect(ofType(events, 'result')).toMatchObject([{ isError: true, interrupted: true }])
    expect(ofType(events, 'notice')).toEqual([{ type: 'notice', kind: 'user', text: '[Request interrupted by user]' }])
    // Nothing to interrupt while idle.
    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: false })
  })

  // Stop came too late: the Vendor finished the turn normally, so its full answer is not shown as cut off.
  it('a turn that ends normally after interrupt is not marked interrupted', async () => {
    const h = await harness('interrupt-finished')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'count to ten' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(1))
    expect(h.states([id]).at(-1)).toBe('busy')

    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    expect(ofType(h.eventsOf([id]), 'result')).toMatchObject([{ isError: false, interrupted: false }])
  })

  it('two Sessions in one Project live independently: their events do not mix', async () => {
    let started = 0
    const h = await harness(() => (started++ === 0 ? 'turn' : 'stop-hook'))
    const first = await h.start()
    const second = await h.start()
    await vi.waitFor(() => expect([h.states([first]).at(-1), h.states([second]).at(-1)]).toEqual(['idle', 'idle']))
    await Promise.all([h.ok('agent.send', { sessionId: first, text: 'one' }), h.ok('agent.send', { sessionId: second, text: 'two' })])
    await vi.waitFor(() => expect([h.states([first]).at(-1), h.states([second]).at(-1)]).toEqual(['idle', 'idle']))

    const a = h.eventsOf([first])
    const b = h.eventsOf([second])
    const [initA] = ofType(a, 'init')
    const [initB] = ofType(b, 'init')
    expect(initA?.sdkSessionId).not.toBe(initB?.sdkSessionId)
    expect(ofType(a, 'text').map((e) => e.text)).toEqual(['Hello from the fake agent'])
    expect(ofType(b, 'text').map((e) => e.text)).toEqual(['ok', 'Running the gate to see what is failing.', 'The gate is still red; here is what failed.'])
    expect(ofType(a, 'hook')).toEqual([])
    expect(ofType(b, 'hook')).toHaveLength(2)
    expect(ofType(a, 'result')).toHaveLength(1)
    expect(ofType(b, 'result')).toHaveLength(1)
    expect((await h.ok<{ sessionId: string; cwd: string }[]>('agent.list')).map((s) => s.cwd)).toEqual([cwd, cwd])

    // Closing one leaves the other running.
    await h.ok('agent.close', { sessionId: initA?.sdkSessionId })
    expect(h.states([first]).at(-1)).toBe('closed')
    expect(await h.ok('agent.list')).toStrictEqual([{ sessionId: initB?.sdkSessionId, cwd, state: 'idle' }])
    await h.ok('agent.send', { sessionId: second, text: 'still here' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([second]), 'result')).toHaveLength(2))
    const closedSend = await h.call('agent.send', { sessionId: first, text: 'gone' })
    expect(closedSend.ok).toBe(false)
  })

  it('a message sent during a turn runs as the next turn: busy again until its own result', async () => {
    const h = await harness('turn')
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    await h.ok('agent.send', { sessionId: id, text: 'first' })
    await h.ok('agent.send', { sessionId: id, text: 'second, queued' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(2))
    expect(h.states([id])).toEqual(['starting', 'idle', 'busy', 'idle', 'busy', 'idle'])
  })

  it('a turn the Stop hook continues twice stays busy until its only result, then idle', async () => {
    const h = await harness('stop-hook')
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    await h.ok('agent.send', { sessionId: id, text: 'say ok' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))

    const events = h.eventsOf([id])
    const hooks = ofType(events, 'hook')
    expect(hooks).toHaveLength(2)
    for (const hook of hooks) expect(hook).toMatchObject({ hookEvent: 'Stop', exitCode: 2, stderr: expect.stringContaining('Гейт качества красный') as string })
    expect(ofType(events, 'notice').filter((n) => n.kind === 'synthetic')).toHaveLength(2)
    // From the send on, exactly busy then idle: no idle between the continuations.
    expect(h.states([id])).toEqual(['starting', 'idle', 'busy', 'idle'])
    const types = events.map((e) => e.type)
    expect(types.lastIndexOf('hook')).toBeLessThan(types.indexOf('result'))
    expect(events.at(-1)).toEqual({ type: 'state', state: 'idle', error: null })
    expect(ofType(events, 'result')).toMatchObject([{ isError: false, numTurns: 3 }])
  })

  it('a failed turn shows its error and leaves the Session usable; no login shows in account', async () => {
    const h = await harness('error')
    const id = await h.start()
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'account')).toHaveLength(1))
    expect(ofType(h.eventsOf([id]), 'account')).toEqual([{ type: 'account', loggedIn: false, subscriptionType: null, apiProvider: 'firstParty', tokenSource: 'none' }])
    await h.ok('agent.send', { sessionId: id, text: 'hi' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    expect(ofType(h.eventsOf([id]), 'result')).toMatchObject([{ isError: true, error: 'Not logged in · Please run /login' }])
    expect(ofType(h.eventsOf([id]), 'text')).toMatchObject([{ synthetic: true }])
    expect(h.states([id]).at(-1)).toBe('idle')
  })

  it('a crash of Claude Code puts the Session in error with the text; the next send resumes it', async () => {
    const h = await harness((request) => (request.resume === undefined ? 'crash' : 'turn'))
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'work' })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))
    const crashed = h.eventsOf([id]).at(-1)
    // The text ends with what Claude Code wrote to stderr before it died.
    expect(crashed).toEqual({ type: 'state', state: 'error', error: 'Claude Code process exited with code 1\nError: ENOSPC: no space left on device' })
    const [init] = ofType(h.eventsOf([id]), 'init')

    await h.ok('agent.send', { sessionId: id, text: 'try again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    expect(h.requests.map((r) => r.resume)).toEqual([undefined, init?.sdkSessionId])
    expect(h.states([id]).slice(-3)).toEqual(['error', 'busy', 'idle'])
    // The resumed query reports the same SDK session, the one the Session was started under: no rename.
    expect(ofType(h.eventsOf([id]), 'renamed')).toHaveLength(0)
  })

  it('Claude Code exiting without agent.close puts the Session in error', async () => {
    const h = await harness((request) => (request.resume === undefined ? 'exit' : 'turn'))
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'work' })
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('error'))
    expect(h.eventsOf([id]).at(-1)).toEqual({ type: 'state', state: 'error', error: 'Claude Code exited' })
    // Not a dead end: the next send resumes the same SDK session.
    await h.ok('agent.send', { sessionId: id, text: 'again' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    expect(h.requests).toHaveLength(2)
  })

  it('a start whose account request fails puts the Session in error, not starting forever', async () => {
    const h = await harness('account-error')
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'error']))
    expect(h.eventsOf([id]).at(-1)).toEqual({ type: 'state', state: 'error', error: 'Claude Code did not answer the account request' })
    expect(ofType(h.eventsOf([id]), 'account')).toEqual([])
  })

  // worfy-polish ticket 359: what was written on the messages of a conversation goes with its id, and stays when another begins.
  describe('`renamed` says whether the conversation is another one', () => {
    it('/clear after a turn: another one', async () => {
      const h = await harness('clear')
      const id = await h.start()
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
      expect(ofType(h.eventsOf([id]), 'renamed')).toEqual([])
      await h.ok('agent.send', { sessionId: id, text: '/clear' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(2))
      expect(ofType(h.eventsOf([id]), 'renamed')).toEqual([{ type: 'renamed', from: id, newConversation: true }])
    })

    it.each([
      ['a message after a restart: the resumed one goes on', 'turn', 'sdk-x', { newConversation: false }],
      ['/clear first after a restart: another one', 'clear-first', 'cleared-1', { newConversation: true, after: 'sdk-x' }],
    ])('%s', async (_name, script, real, said) => {
      const h = await harness(script)
      const { sessionId } = await h.ok<{ sessionId: string }>('agent.start', { cwd, resume: 'sdk-x' })
      await h.ok('agent.send', { sessionId, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([sessionId]), 'result')).toHaveLength(1))
      expect(sessionId).toMatch(/^pending-/)
      expect(h.received.filter((each) => each.event.type === 'renamed')).toEqual([{ sessionId: real, event: { type: 'renamed', from: sessionId, ...said } }])
    })
  })

  it('refuses to start a second live Session on the SDK session another one already runs', async () => {
    const h = await harness('turn')
    const resumed = await h.ok<{ sessionId: string }>('agent.start', { cwd, resume: 'sdk-x' })
    // Still under its temporary id: the SDK id is known from `resume` alone.
    const twice = await h.call('agent.start', { cwd, resume: 'sdk-x' })
    expect(!twice.ok && twice.error).toMatch(/sdk-x is already live/)

    const fresh = await h.start()
    await h.ok('agent.send', { sessionId: fresh, text: 'hello' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([fresh]), 'init')).toHaveLength(1))
    const finalId = ofType(h.eventsOf([fresh]), 'init')[0]?.sdkSessionId ?? ''
    const onLive = await h.call('agent.start', { cwd, resume: finalId })
    expect(!onLive.ok && onLive.error).toMatch(/is already live/)
    expect(h.requests).toHaveLength(2)
    expect((await h.ok<{ sessionId: string }[]>('agent.list')).map((s) => s.sessionId).sort()).toEqual([finalId, resumed.sessionId].sort())
    // Once the first one is closed, its SDK session can be resumed again.
    await h.ok('agent.close', { sessionId: resumed.sessionId })
    expect((await h.call('agent.start', { cwd, resume: 'sdk-x' })).ok).toBe(true)
  })

  it('closing the window that started a Session does not close it: its Claude Code runs on, and another window writes to it', async () => {
    const h = await harness('turn')
    const starter = h.makeWindow()
    const id = (await h.ok<{ sessionId: string }>('agent.start', { cwd }, starter)).sessionId
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    expect(h.closes).toHaveLength(1)

    starter.destroy()
    // ADR-0053, point 4: the Session belongs to the app, not to the window that asked for it.
    expect(await h.ok('agent.list')).toStrictEqual([{ sessionId: id, cwd, state: 'idle' }])
    expect(h.closes[0]).not.toHaveBeenCalled()
    await h.ok('agent.send', { sessionId: id, text: 'still there?' }, h.sender)
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    expect(h.states([id])).not.toContain('closed')
    // It closes on agent.close, from any window.
    await h.ok('agent.close', { sessionId: id }, h.sender)
    expect(h.closes[0]).toHaveBeenCalledOnce()
    expect(await h.ok('agent.list')).toEqual([])
  })

  it('every client of the broadcast gets the events of a Session from agent.start, not only the window that started it', async () => {
    const h = await harness('turn')
    const starter = h.makeWindow()
    const other = h.makeWindow()
    const id = (await h.ok<{ sessionId: string }>('agent.start', { cwd }, starter)).sessionId
    await h.ok('agent.send', { sessionId: id, text: 'hello' }, starter)
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    // One and the same stream, in the same order, for the window that started it and the ones that did not.
    expect(starter.got.length).toBeGreaterThan(0)
    expect(other.got).toStrictEqual(starter.got)
    expect(h.sender.got).toStrictEqual(starter.got)
    expect(starter.got.map((each) => each.event.type)).toContain('result')
  })

  it('a turn quiet past the mark brings quietSince to the windows; the next event of the agent brings null (worfy-stuck-agents ticket 03)', async () => {
    expect(QUIET_LOOK_MS).toBe(60_000)
    const start = 1_790_000_000_000
    let now = start
    // test/fixtures/agent-scripts/long-turn.jsonl: the turn says «Hello » and stands until the test releases it.
    const h = await harness('long-turn', undefined, undefined, { markMs: 10 * 60_000, lookMs: 20, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) })
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
    await h.ok('agent.send', { sessionId: id, text: 'hello' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta').map((e) => e.text)).toEqual(['Hello ']))
    // Nine minutes without a sign of life: no mark yet.
    now = start + 9 * 60_000
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([])

    now = start + 11 * 60_000
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([{ type: 'quiet', quietSince: start }]))
    expect(await h.ok('agent.controls', { sessionId: id })).toMatchObject({ quietSince: start })
    // Looks that find the same quiet send nothing more.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(ofType(h.eventsOf([id]), 'quiet')).toHaveLength(1)

    ;(globalThis as { worfyFakeRelease?: (name: string) => void }).worfyFakeRelease?.('turn')
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    const events = h.eventsOf([id])
    const types = events.map((e) => e.type)
    // The agent's next event ended the quiet, before the turn's end.
    expect(ofType(events, 'quiet')).toEqual([
      { type: 'quiet', quietSince: start },
      { type: 'quiet', quietSince: null },
    ])
    expect(types.lastIndexOf('quiet')).toBeLessThan(types.indexOf('delta', types.indexOf('quiet') + 1))
    expect(await h.ok('agent.controls', { sessionId: id })).toMatchObject({ quietSince: null })
    // The hidden signs of life never reach a window.
    expect(types).not.toContain('alive')
  })

  describe('what holds off the quiet mark, through the Session (worfy-stuck-agents ticket 03)', () => {
    const MIN = 60_000
    const start = 1_790_000_000_000
    const release = (name: string) => (globalThis as { worfyFakeRelease?: (name: string) => void }).worfyFakeRelease?.(name)
    /** Several looks (every 20 ms) at the clock as it is now. */
    const looks = () => new Promise((resolve) => setTimeout(resolve, 150))

    it('a hook that started and has not ended holds off the mark, as Claude Code sends nothing while a silent hook runs; once it ends the mark counts again', async () => {
      let now = start
      const places: QuietPlace[] = []
      const outside = (place: QuietPlace) => {
        places.push(place)
        return Promise.resolve(NO_OUTSIDE_SIGNS)
      }
      // test/fixtures/agent-scripts/quiet-hook.jsonl: hook_started, a delta, then the hook runs until the test releases it.
      const h = await harness('quiet-hook', undefined, undefined, { markMs: 10 * MIN, lookMs: 20, sleepMs: Infinity, now: () => now, outside })
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta').map((e) => e.text)).toEqual(['A hook runs ']))

      now = start + 11 * MIN
      await looks()
      expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([])
      // The open hook decided by the events alone: no file was read.
      expect(places).toEqual([])

      release('hook')
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta').map((e) => e.text)).toEqual(['A hook runs ', 'and ended']))
      now = start + 20 * MIN
      await looks()
      expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([])
      now = start + 22 * MIN
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([{ type: 'quiet', quietSince: start + 11 * MIN }]))

      release('turn')
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    })

    it('a hook that started after a turn ended and never ended does not hold off the quiet of the next turn', async () => {
      let now = start
      // test/fixtures/agent-scripts/quiet-stray-hook.jsonl: after each turn's result a hook starts and never ends,
      // and another hook says something (a `hook` event the test can wait for).
      const h = await harness('quiet-stray-hook', undefined, undefined, { markMs: 10 * MIN, lookMs: 20, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) })
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      release('turn')
      await h.ok('agent.send', { sessionId: id, text: 'first' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'hook')).toHaveLength(1))
      expect(h.states([id]).at(-1)).toBe('idle')

      now = start + MIN
      await h.ok('agent.send', { sessionId: id, text: 'second' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(2))
      now = start + 12 * MIN
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'quiet')).toEqual([{ type: 'quiet', quietSince: start + MIN }]))

      release('turn')
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'hook')).toHaveLength(2))
    })

    it('the files are read only past the mark, and of the background tasks only the live ones named by a tool result', async () => {
      let now = start
      const places: QuietPlace[] = []
      const outside = (place: QuietPlace) => {
        places.push(place)
        return Promise.resolve(NO_OUTSIDE_SIGNS)
      }
      // test/fixtures/agent-scripts/quiet-tasks.jsonl: task_live runs; a tool result names its output file and that of task_done.
      const h = await harness('quiet-tasks', undefined, undefined, { markMs: 10 * MIN, lookMs: 20, sleepMs: Infinity, now: () => now, outside })
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta').map((e) => e.text)).toEqual(['Two tasks run ']))
      expect(ofType(h.eventsOf([id]), 'background_tasks_changed').at(-1)?.tasks.map((task) => task.taskId)).toEqual(['task_live'])

      now = start + 9 * MIN
      await looks()
      expect(places).toEqual([])

      now = start + 11 * MIN
      await vi.waitFor(() => expect(places.length).toBeGreaterThan(0))
      // The path as the tool result names it (the fixture writes `{{cwd}}/tasks/…`), not joined with this platform's
      // separator: on Windows that is `\`, and the Session keeps the path the agent gave.
      expect(places[0]).toEqual({ cwd, taskOutputs: new Map([['task_live', `${cwd}/tasks/task_live.output`]]) })

      release('turn')
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    })
  })

  // The Session knows of a sleep by a look that comes far too late, so the clock goes a minute at a time while the
  // computer is awake and jumps while it sleeps. The tests above move theirs in jumps of awake time: `sleepMs: Infinity`.
  describe('the computer’s sleep is no quiet (worfy-polish ticket 420)', () => {
    const MIN = 60_000
    const HOUR = 60 * MIN
    const start = 1_790_000_000_000
    let now: number
    let reads: number
    let outside: () => Promise<typeof NO_OUTSIDE_SIGNS>
    beforeEach(() => {
      now = start
      reads = 0
      outside = () => Promise.resolve(NO_OUTSIDE_SIGNS)
    })
    /** Moves the clock and waits for the look after it. */
    const move = async (by: number) => {
      now += by
      const before = reads
      await vi.waitFor(() => expect(reads).toBeGreaterThan(before), { interval: 1 })
    }
    /** `minutes` awake: a look each minute. */
    const awake = async (minutes: number) => {
      for (let minute = 0; minute < minutes; minute += 1) await move(MIN)
    }
    /** A turn that says «Hello » and stands until released, watched with the app's own limits but a quick look. */
    const quietTurn = async ({ lookMs = 5, idle = 0 } = {}) => {
      const { sleepMs } = defaultQuietWatch()
      const clock = () => {
        reads += 1
        return now
      }
      const h = await harness('long-turn', undefined, undefined, { lookMs, sleepMs, now: clock, outside: () => outside() })
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      now += idle
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(1))
      const since = async () => (await h.ok<{ quietSince: number | null }>('agent.controls', { sessionId: id })).quietSince
      const marks = () => ofType(h.eventsOf([id]), 'quiet').map((event) => event.quietSince)
      const end = async () => {
        ;(globalThis as { worfyFakeRelease?: (name: string) => void }).worfyFakeRelease?.('turn')
        await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
      }
      return { since, marks, end }
    }

    it('a sleep before the first look: the turn is marked only once it was quiet for 10 minutes awake', async () => {
      const turn = await quietTurn()
      await move(8 * HOUR)
      await awake(9)
      expect(turn.marks()).toEqual([])
      await awake(1)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start + 8 * HOUR]))
      await turn.end()
    })

    it('the quiet before a sleep stays, the sleep is out of it at once, and two sleeps add up', async () => {
      const turn = await quietTurn()
      await awake(20)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start]))

      now += 8 * HOUR
      // Before any look after the wake too: Autopilot's timer may come first.
      expect(now - (await turn.since())!).toBe(20 * MIN)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start, start + 8 * HOUR]))
      expect(now - (await turn.since())!).toBe(20 * MIN)

      await awake(5)
      await move(3 * HOUR)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start, start + 8 * HOUR, start + 11 * HOUR]))
      expect(now - (await turn.since())!).toBe(25 * MIN)
      await turn.end()
      expect(turn.marks().at(-1)).toBeNull()
    })

    it('a main process busy for seconds is no sleep: looks half a minute late leave the quiet whole', async () => {
      const turn = await quietTurn()
      for (let look = 0; look < 8; look += 1) await move(90_000)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start]))
      expect(now - (await turn.since())!).toBe(12 * MIN)
      await turn.end()
    })

    it('the hours before the turn, when nothing looks, are no sleep of the turn: its quiet counts from its start', async () => {
      const turn = await quietTurn({ lookMs: 100, idle: 5 * HOUR })
      for (let look = 0; look < 7; look += 1) await move(90_000)
      await vi.waitFor(() => expect(turn.marks()).toEqual([start + 5 * HOUR]))
      await turn.end()
    })

    it('a sleep while the files are read is out of the quiet too', async () => {
      const turn = await quietTurn()
      let answer: () => void = () => undefined
      let asked = false
      outside = () => {
        asked = true
        return new Promise((resolve) => (answer = () => resolve(NO_OUTSIDE_SIGNS)))
      }
      await awake(10)
      await vi.waitFor(() => expect(asked).toBe(true))
      outside = () => Promise.resolve(NO_OUTSIDE_SIGNS)
      now += 8 * HOUR
      answer()
      await vi.waitFor(() => expect(turn.marks()).toEqual([start + 8 * HOUR]))
      await turn.end()
    })

    it('an output file that grew just before a sleep still holds the mark off after it', async () => {
      const turn = await quietTurn()
      const wrote = start + 9 * MIN
      let looked = 0
      outside = () => {
        looked += 1
        return Promise.resolve({ ...NO_OUTSIDE_SIGNS, taskOutputAt: wrote })
      }
      await awake(11)
      await move(8 * HOUR)
      looked = 0
      await vi.waitFor(() => expect(looked).toBeGreaterThan(2))
      expect(turn.marks()).toEqual([])
      await awake(8)
      await vi.waitFor(() => expect(turn.marks()).toEqual([wrote + 8 * HOUR]))
      await turn.end()
    })
  })

  // Restart of the hint line of a quiet turn (worfy-stuck-agents ticket 06): the MCP actions' Restart with the same
  // conversation (restartProcess, worfy-mcp-live 03 and 13), asked by a person for the Session itself. The order of
  // real processes under it (spawn 1, exit 1, spawn 2) is checked in test/contract/claude-mcp-turn-off.test.ts.
  describe('agent.restart (worfy-stuck-agents ticket 06)', () => {
    const release = (name: string) => (globalThis as { worfyFakeRelease?: (name: string) => void }).worfyFakeRelease?.(name)
    /** What the fake agent's processes were started to resume, in start order (`new`: nothing). */
    const starts = (calls: readonly FakeCall[]) => calls.flatMap((call) => (call.kind === 'start' ? [call.resume ?? 'new'] : []))

    it('without background tasks: the turn is interrupted, the old process closed, then one new process resumes the same conversation in the same Session', async () => {
      const calls: FakeCall[] = []
      const record = vi.fn((call: FakeCall) => calls.push(call))
      // test/fixtures/agent-scripts/interrupt.jsonl: the turn says «1 2 » and stands, silent, until it is interrupted.
      const h = await harness('interrupt', undefined, record)
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      await h.ok('agent.send', { sessionId: id, text: 'count' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta')).toHaveLength(1))

      expect(await h.ok('agent.restart', { sessionId: id })).toEqual({ restarted: true, reason: null })
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
      // The turn ended as an Interrupt ends it; the old process was closed before the new one started.
      expect(ofType(h.eventsOf([id]), 'result').at(-1)?.interrupted).toBe(true)
      expect(starts(calls)).toEqual(['new', id])
      expect(h.closes[0]).toHaveBeenCalledTimes(1)
      const secondStart = record.mock.invocationCallOrder[record.mock.calls.findLastIndex(([call]) => call.kind === 'start')]
      expect(h.closes[0]?.mock.invocationCallOrder[0]).toBeLessThan(secondStart ?? 0)
      expect(h.requests.map((request) => request.resume)).toEqual([undefined, id])
      // The same Session, under the same id: one live Session, not a second one on the conversation.
      expect(await h.ok<{ sessionId: string }[]>('agent.list')).toEqual([expect.objectContaining({ sessionId: id, state: 'idle' })])
      // The new process takes the next message.
      await h.ok('agent.send', { sessionId: id, text: 'again' })
      await vi.waitFor(() => expect(messagesPerProcess(calls)).toEqual([['count'], ['again']]))
    })

    it('with a live background task: the answer is the reason, the process and the turn stay', async () => {
      const calls: FakeCall[] = []
      // test/fixtures/agent-scripts/quiet-tasks.jsonl: task_live runs while the turn stands until the test releases it.
      const h = await harness('quiet-tasks', undefined, (call) => calls.push(call))
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'delta').map((e) => e.text)).toEqual(['Two tasks run ']))

      // A window that opens now gets the task by name: its Interrupt asks about it (worfy-polish ticket 561).
      expect(await h.ok('agent.controls', { sessionId: id })).toMatchObject({ backgroundTasks: [{ taskId: 'task_live', taskType: 'local_bash', description: 'pnpm test' }] })

      expect(await h.ok('agent.restart', { sessionId: id })).toEqual({ restarted: false, reason: restartWouldEndTasks(1) })
      expect(starts(calls)).toEqual(['new'])
      expect(h.closes[0]).not.toHaveBeenCalled()
      expect(h.states([id]).at(-1)).toBe('busy')

      release('turn')
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
      expect(ofType(h.eventsOf([id]), 'result').at(-1)?.interrupted).toBe(false)
    })

    // worfy-polish ticket 561: the person saw the question and said yes to that many tasks.
    it('with a live background task the person agreed to end: the turn is interrupted, and a new process resumes the conversation without the task', async () => {
      const calls: FakeCall[] = []
      // test/fixtures/agent-scripts/interrupt-tasks.jsonl: task_live runs beside a turn that stands until it is interrupted.
      const h = await harness('interrupt-tasks', undefined, (call) => calls.push(call))
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id])).toEqual(['starting', 'idle']))
      await h.ok('agent.send', { sessionId: id, text: 'hello' })
      await vi.waitFor(() => expect(h.registry.get(id).backgroundTasks()).toHaveLength(1))

      expect(await h.ok('agent.restart', { sessionId: id, endTasks: 0 })).toEqual({ restarted: false, reason: restartWouldEndTasks(1) })
      expect(await h.ok('agent.restart', { sessionId: id, endTasks: 1 })).toEqual({ restarted: true, reason: null })
      expect(starts(calls)).toEqual(['new', id])
      expect(h.closes[0]).toHaveBeenCalledTimes(1)
      expect(await h.ok('agent.controls', { sessionId: id })).toMatchObject({ backgroundTasks: [] })
    })

    it('an unattended Session is refused, and nothing restarts', async () => {
      const calls: FakeCall[] = []
      const h = await harness('interrupt', undefined, (call) => calls.push(call))
      const session = h.registry.start(cwd, undefined, everyClientSink((send) => send(h.sender)), undefined, { unattended: true })
      await vi.waitFor(() => expect(session.state).toBe('idle'))

      // The line of a quiet turn offers no Restart then (worfy-polish ticket 582).
      expect(await h.ok('agent.controls', { sessionId: session.id })).toMatchObject({ restarts: false })
      const result = await h.call('agent.restart', { sessionId: session.id })
      expect(result.ok).toBe(false)
      expect(!result.ok && result.error).toMatch(/unattended/u)
      expect(starts(calls)).toEqual(['new'])
      expect(h.closes[0]).not.toHaveBeenCalled()
    })

    it('a closed Session is refused', async () => {
      const h = await harness('interrupt')
      const id = await h.start()
      await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
      const session = h.registry.get(id)
      session.close()
      await expect(session.restart()).rejects.toThrow(/closed/u)
      expect(h.requests).toHaveLength(1)
    })
  })

  it('an unknown SDK message becomes an unknown event and the turn goes on', async () => {
    const h = await harness('turn')
    const id = await h.start()
    await vi.waitFor(() => expect(h.states([id]).at(-1)).toBe('idle'))
    // Feed one message the fake script does not have, through the same path a real one takes: the
    // Claude driver's handle (src/main/vendors/claude/session.ts), whose events the Session reads.
    const session = h.registry.get(id) as unknown as { run: { handle: { observe(message: unknown): void } } }
    session.run.handle.observe({ type: 'brand_new_message', session_id: 'x' })
    await vi.waitFor(() => expect(h.eventsOf([id]).at(-1)).toEqual({ type: 'unknown', sdkType: 'brand_new_message' }))
    await h.ok('agent.send', { sessionId: id, text: 'hello' })
    await vi.waitFor(() => expect(ofType(h.eventsOf([id]), 'result')).toHaveLength(1))
  })
})

describe('agent channel inputs', () => {
  it.each([
    ['a cwd of the wrong type', 'agent.start', { cwd: 42 }, /expected string/],
    ['a relative cwd', 'agent.start', { cwd: 'projects/demo' }, /absolute path/],
    ['an empty message', 'agent.send', { sessionId: 'x', text: '' }, /agent\.send: invalid input/],
    ['a session id of the wrong type', 'agent.interrupt', { sessionId: 7 }, /expected string/],
  ])('rejects %s before the handler runs', async (_label, channel, input, error) => {
    const h = await harness('turn')
    const result = await h.call(channel, input)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(error)
    expect(h.requests).toEqual([])
  })

  it('refuses a cwd that is not an existing directory', async () => {
    const h = await harness('turn')
    const result = await h.call('agent.start', { cwd: join(cwd, 'missing') })
    expect(!result.ok && result.error).toMatch(/is not a directory/)
    expect(h.requests).toEqual([])
  })

  it('answers a call for a Session that does not exist with an error', async () => {
    const h = await harness('turn')
    const result = await h.call('agent.send', { sessionId: 'pending-nope', text: 'hi' })
    expect(!result.ok && result.error).toMatch(/No live Session pending-nope/)
  })

  it('passes only the parsed input to the registry: extra keys never reach it', async () => {
    const h = await harness('turn')
    const start = vi.spyOn(h.registry, 'start')
    await h.ok('agent.start', { cwd, resume: undefined, admin: true })
    expect(start).toHaveBeenCalledWith(cwd, undefined, expect.any(Function))
  })
})

describe('agent.event payloads', () => {
  it('sends the parsed envelope: undeclared keys are stripped', () => {
    const sent: unknown[] = []
    const sink = everyClientSink((send) => send({ send: (_channel, payload) => sent.push(payload) }))
    sink('s1', { type: 'state', state: 'idle', error: null, debug: 'leak' } as AgentEvent)
    expect(sent).toStrictEqual([{ sessionId: 's1', event: { type: 'state', state: 'idle', error: null } }])
  })

  it('refuses to send an event outside the contract', () => {
    const sent: unknown[] = []
    const sink = everyClientSink((send) => send({ send: (_channel, payload) => sent.push(payload) }))
    expect(() => sink('s1', { type: 'state', state: 'sleeping', error: null } as unknown as AgentEvent)).toThrow(/invalid event payload/)
    expect(sent).toEqual([])
  })
})
