// Permission requests of a Session through the `agent.*` IPC channels, on the fake agent (ticket 21):
// canUseTool asks the renderer (`permission_request`), `agent.permission` answers it. "Allow" lets
// one call through, "Always allow" that command (file, host; worfy-polish ticket 253) until the end of
// this Session only, "Deny" tells the
// model the user refused; Interrupt, closing the Session and a crash of Claude Code refuse a request
// nobody answered.
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { notStartedText, PermissionGate } from '../../src/main/agent/permissions'
import { quotingNotice, shownNotice } from '../../src/shared/agent/quoting-notices'
import { UNATTENDED_MODE_MESSAGE } from '../../src/main/agent/session-settings'
import { SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import type { YesEnd } from '../../src/main/agent/session/types'
import { agentHandlers } from '../../src/main/ipc/agent'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { CANCELLED_MESSAGE, claudeCanUseTool, claudeProductWriteAsker, DENIED_MESSAGE, productWriteOptions, QUESTION_DECLINED_MESSAGE, UNATTENDED_DENIED_MESSAGE } from '../../src/main/vendors/claude/session'
import { productGuard } from '../../src/main/vendors/claude/options'
import { NOT_STARTED, NOT_STARTED_MESSAGE } from '../../src/main/vendors/session'
import type { AgentEvent, AgentEventEnvelope } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS, type SessionSettings } from '../../src/shared/agent/settings'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { APP_URL } from '../app-url'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const fixtures = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
type PermissionCall = Extract<FakeCall, { kind: 'permission' }>

let cwd: string
let registries: SessionRegistry[] = []

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'worfy-permissions-'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function harness(script: string | ((request: QueryRequest) => string), settingsHome?: string, scriptsDir = fixtures, change: (request: QueryRequest) => QueryRequest = (request) => request) {
  const calls: FakeCall[] = []
  const factory = fakeQueryFactory({ scriptsDir, script, record: (call) => calls.push(call), settingsHome })
  const registry = new SessionRegistry((request) => factory(change(request)))
  registries.push(registry)
  const handlers = new Map<string, Listener>()
  const ipc: IpcMainLike = { handle: (channel, listener) => handlers.set(channel, listener) }
  await registerIpc(ipc, { modules: { './agent.ts': () => Promise.resolve(agentHandlers(() => registry, undefined, (send) => send(sender))) }, isTrustedSender: (url) => url === APP_URL })
  const received: AgentEventEnvelope[] = []
  const sender = { isDestroyed: () => false, send: (_channel: string, payload: unknown) => received.push(payload as AgentEventEnvelope), once: () => undefined }
  const call = async (channel: string, input?: unknown): Promise<IpcResult<unknown>> => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`no handler for ${channel}`)
    return (await listener({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
  const ok = async <T>(channel: string, input?: unknown): Promise<T> => {
    const result = await call(channel, input)
    if (!result.ok) throw new Error(result.error)
    return result.value as T
  }
  /** Events of one Session (by any of its ids), or of all. */
  const events = (sessionIds?: readonly string[]): AgentEvent[] =>
    received.filter((each) => sessionIds === undefined || sessionIds.includes(each.sessionId)).map((each) => each.event)
  const ofType = <T extends AgentEvent['type']>(type: T, sessionIds?: readonly string[]) =>
    events(sessionIds).filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
  const permissions = () => calls.filter((each): each is PermissionCall => each.kind === 'permission')
  /** Starts a Session in `default` mode, where Claude Code asks before tools; answers its first id. */
  const start = async (resume?: string) => {
    const { sessionId } = await ok<{ sessionId: string }>('agent.start', resume === undefined ? { cwd } : { cwd, resume })
    await vi.waitFor(() => expect(registry.get(sessionId).state).toBe('idle'))
    await ok('agent.configure', { sessionId, change: { permissionMode: 'default' } })
    return sessionId
  }
  /**
   * Starts a Session the way Autopilot does (worfy-daily ticket 02): unattended, over the picks
   * saved for its Node (`default` mode unless given); answers its first id.
   */
  const startUnattended = async (settings: SessionSettings = { ...DEFAULT_SETTINGS, permissionMode: 'default' }) => {
    const session = registry.start(cwd, undefined, (sessionId, event) => received.push({ sessionId, event }), settings, { unattended: true })
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    return session.id
  }
  /** The ids a Session's events came under: its temporary id and, after its first turn, its SDK id. */
  const idsOf = (sessionId: string): string[] => {
    const session = registry.get(sessionId)
    return [...new Set([sessionId, session.id])]
  }
  return { call, ok, calls, permissions, registry, events, ofType, start, startUnattended, idsOf, received }
}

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

/**
 * A scripts folder of the test's own, in the Session's temporary cwd: `permission` as in the
 * fixtures, and `permission-then-crash` — the same turn with its two Bash calls, after whose
 * `result` Claude Code dies while idle, between turns.
 */
async function scriptsWithCrashAfterTurn(): Promise<string> {
  const dir = join(cwd, 'scripts')
  await mkdir(dir)
  const permission = await readFile(join(fixtures, 'permission.jsonl'), 'utf8')
  await writeFile(join(dir, 'permission.jsonl'), permission)
  const lines = permission.split('\n').filter((line) => line.trim() !== '')
  await writeFile(join(dir, 'permission-then-crash.jsonl'), [...lines, JSON.stringify({ fake: 'crash', error: 'Claude Code process exited with code 1' })].join('\n') + '\n')
  return dir
}

describe('a permission request', () => {
  it('Interrupt refuses the open request, and the Session goes idle', async () => {
    const h = await harness('permission-interrupt')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'clean up' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('needs_permission'))
    const [request] = h.ofType('permission_request')
    expect(request).toMatchObject({ toolName: 'Bash', input: { command: 'rm -rf build' } })

    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })

    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.ofType('permission_resolved')).toEqual([{ type: 'permission_resolved', requestId: request?.requestId, decision: 'cancelled' }])
    expect(h.permissions()).toEqual([
      { kind: 'permission', toolName: 'Bash', input: { command: 'rm -rf build', description: 'Remove the build folder' }, result: { behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true } },
    ])
    const [result] = h.ofType('result')
    expect(result?.interrupted).toBe(true)
    // Answering a request that is gone changes nothing.
    expect(await h.ok('agent.permission', { sessionId: id, requestId: request?.requestId, decision: 'allow' })).toEqual({ answered: false })
  })

  it('"Allow" lets one call through, "Deny" tells the model the user refused; the turn goes on', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const first = h.ofType('permission_request')[0]
    expect(first).toMatchObject({ subject: 'Bash', toolName: 'Bash', input: { command: 'mkdir -p build/one', description: 'Create the build folder' } })
    expect(first?.options.map((option) => option.id)).toEqual(['allow', 'always_allow', 'deny'])
    expect(h.registry.get(id).state).toBe('needs_permission')

    expect(await h.ok('agent.permission', { sessionId: id, requestId: first?.requestId, decision: 'allow' })).toEqual({ answered: true })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2))
    const second = h.ofType('permission_request')[1]
    expect(second).toMatchObject({ toolName: 'Bash', input: { command: 'ls -la build' } })

    expect(await h.ok('agent.permission', { sessionId: id, requestId: second?.requestId, decision: 'deny' })).toEqual({ answered: true })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))

    expect(h.permissions().map((each) => each.result)).toEqual([
      // The input goes on unchanged; nothing is written to the permission settings.
      { behavior: 'allow', updatedInput: { command: 'mkdir -p build/one', description: 'Create the build folder' } },
      { behavior: 'deny', message: DENIED_MESSAGE },
    ])
    expect(h.ofType('permission_resolved').map((each) => each.decision)).toEqual(['allow', 'deny'])
    // The model gets the refusal as the tool's error.
    const denied = h.ofType('tool_result').find((each) => each.toolUseId === 'toolu_fake_perm_2')
    expect(denied).toMatchObject({ isError: true, content: DENIED_MESSAGE })
    expect(h.ofType('result')).toHaveLength(1)
    // The state went busy → needs_permission → busy → needs_permission → busy → idle.
    const states = h.ofType('state').map((each) => each.state)
    expect(states.slice(states.indexOf('busy'))).toEqual(['busy', 'needs_permission', 'busy', 'needs_permission', 'busy', 'idle'])
  })

  it('"Always allow" covers that command for the rest of this Session only: not another command, not another Session, not after Resume', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const first = h.ofType('permission_request')[0]
    expect(first?.options.find((option) => option.id === 'always_allow')?.label).toBe('Always allow this command')
    await h.ok('agent.permission', { sessionId: id, requestId: first?.requestId, decision: 'always_allow' })
    // The second Bash call, another command, asks.
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2))
    const second = h.ofType('permission_request')[1]
    expect(second).toMatchObject({ subject: 'Bash', input: { command: 'ls -la build' } })
    expect(h.registry.get(id).state).toBe('needs_permission')
    await h.ok('agent.permission', { sessionId: id, requestId: second?.requestId, decision: 'always_allow' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.permissions().map((each) => each.result.behavior)).toEqual(['allow', 'allow'])
    expect(h.permissions().every((each) => !('updatedPermissions' in each.result))).toBe(true)

    // The next turn of the same Session, the same two commands, asks for nothing.
    await h.ok('agent.send', { sessionId: id, text: 'again' })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(2))
    expect(h.ofType('permission_request')).toHaveLength(2)
    expect(h.permissions().map((each) => each.result.behavior)).toEqual(['allow', 'allow', 'allow', 'allow'])
    const sdkId = h.registry.get(id).sdkId
    expect(sdkId).not.toBeNull()

    // Another Session asks again.
    const other = await h.start()
    await h.ok('agent.send', { sessionId: other, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request', h.idsOf(other))).toHaveLength(1))
    await h.ok('agent.close', { sessionId: other })

    // So does the first Session, resumed after it was closed.
    await h.ok('agent.close', { sessionId: id })
    const resumed = await h.start(sdkId ?? undefined)
    await h.ok('agent.send', { sessionId: resumed, text: 'build it' })
    await vi.waitFor(() => expect(h.registry.get(resumed).state).toBe('needs_permission'))
    expect(h.registry.get(resumed).sdkId).toBe(sdkId)
  })

  it('"Always allow" changes no settings file of the Project or of ~/.claude (mtime)', async () => {
    // The fake agent writes these files the way Claude Code would if an answer carried
    // `updatedPermissions` (fake-query.ts); its ~/.claude is a temporary directory.
    const home = join(cwd, 'claude-home')
    await mkdir(join(cwd, '.claude'))
    await mkdir(home)
    const files = [join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json'), join(home, 'settings.json'), join(home, 'settings.local.json')]
    for (const file of files) await writeFile(file, '{}\n')
    const mtimes = async () => Promise.all(files.map(async (file) => [(await stat(file)).mtimeMs, await readFile(file, 'utf8')]))
    const before = await mtimes()

    const h = await harness('permission', home)
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[0]?.requestId, decision: 'always_allow' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2))
    await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[1]?.requestId, decision: 'always_allow' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))

    expect(await mtimes()).toEqual(before)
  })

  it('closing the Session refuses the open request', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    await h.ok('agent.close', { sessionId: id })
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1))
    expect(h.permissions()[0]?.result).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
    expect(h.ofType('permission_resolved').map((each) => each.decision)).toEqual(['cancelled'])
    expect(h.ofType('state').at(-1)?.state).toBe('closed')
  })

  it('"Always allow" covers only the command it was given: another Bash command and Write in the same Session still ask', async () => {
    const h = await harness('permission-two-tools')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build and write notes' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[0]?.requestId, decision: 'always_allow' })

    // The second Bash call, another command, asks; so does the Write call after it.
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2))
    const bash = h.ofType('permission_request')[1]
    expect(bash).toMatchObject({ toolName: 'Bash', input: { command: 'ls -la build' } })
    await h.ok('agent.permission', { sessionId: id, requestId: bash?.requestId, decision: 'allow' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(3))
    const write = h.ofType('permission_request')[2]
    expect(write).toMatchObject({ toolName: 'Write', input: { content: 'done' } })
    expect(write?.options.find((option) => option.id === 'always_allow')?.label).toBe('Always allow edits of this file')
    expect(h.registry.get(id).state).toBe('needs_permission')
    expect(h.permissions().map((each) => [each.toolName, each.result.behavior])).toEqual([
      ['Bash', 'allow'],
      ['Bash', 'allow'],
    ])

    await h.ok('agent.permission', { sessionId: id, requestId: write?.requestId, decision: 'allow' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.permissions().map((each) => each.toolName)).toEqual(['Bash', 'Bash', 'Write'])
  })

  // worfy-polish ticket 256: the second and the third call of the tool carry suppressAlwaysAllowRule, as Claude
  // Code sets it when the call must have an answer of its own.
  it('"Always allow" of a tool never answers its request that Claude Code says must not be remembered', async () => {
    const scripts = join(cwd, 'scripts')
    await mkdir(scripts)
    const lines = (await readFile(join(fixtures, 'permission.jsonl'), 'utf8')).split('\n').filter((line) => line.trim() !== '')
    const mcp = (n: number) => JSON.stringify({ fake: 'permission', toolName: 'mcp__github__create_issue', toolUseId: `toolu_fake_mcp_${n}`, input: { title: `issue ${n}` } })
    const isCall = (line: string) => (JSON.parse(line) as { fake?: string }).fake === 'permission'
    const at = lines.findIndex(isCall)
    const rest = lines.filter((line) => !isCall(line))
    await writeFile(join(scripts, 'mcp.jsonl'), [...rest.slice(0, at), mcp(1), mcp(2), mcp(3), mcp(4), ...rest.slice(at)].join('\n') + '\n')
    const h = await harness('mcp', undefined, scripts, (request) => ({
      ...request,
      canUseTool: (tool, input, options) =>
        request.canUseTool(tool, input, { ...options, suppressAlwaysAllowRule: options.toolUseID === 'toolu_fake_mcp_2' || options.toolUseID === 'toolu_fake_mcp_3' }),
    }))
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'file the issues' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[0]?.requestId, decision: 'always_allow' })
    for (const count of [2, 3]) {
      await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(count))
      const request = h.ofType('permission_request')[count - 1]
      expect(request).toMatchObject({ input: { title: `issue ${count}` } })
      expect(request?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
      expect((await h.call('agent.permission', { sessionId: id, requestId: request?.requestId, decision: 'always_allow' })).ok).toBe(false)
      expect(h.registry.get(id).state).toBe('needs_permission')
      await h.ok('agent.permission', { sessionId: id, requestId: request?.requestId, decision: count === 2 ? 'allow' : 'deny' })
    }
    // The fourth call may be remembered, and is: neither answer in between took the first one back.
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.ofType('permission_request')).toHaveLength(3)
    expect(h.permissions().map((each) => each.result.behavior)).toEqual(['allow', 'allow', 'deny', 'allow'])
  })

  it('in bypassPermissions Claude Code asks nothing', async () => {
    const h = await harness('permission')
    const { sessionId } = await h.ok<{ sessionId: string }>('agent.start', { cwd })
    await vi.waitFor(() => expect(h.registry.get(sessionId).state).toBe('idle'))
    await h.ok('agent.send', { sessionId, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1))
    expect(h.ofType('permission_request')).toEqual([])
    expect(h.permissions()).toEqual([])
  })
})

// The real SDK is not known to abort canUseTool's signal on interrupt, close or a crash (ticket 06
// did not check it). Here the fake agent leaves the signal alone, so only the Session's own refusal
// (PermissionGate.cancelAll in session.ts) can end the request.
describe('the Session refuses an open request itself, whatever Claude Code does with the signal', () => {
  const cancelled = { behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true }

  it('on Interrupt: the request is cancelled and the Session goes idle', async () => {
    const h = await harness('permission-kept-signal')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'clean up' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('needs_permission'))
    const requestId = h.ofType('permission_request')[0]?.requestId

    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.ofType('permission_resolved')).toEqual([{ type: 'permission_resolved', requestId, decision: 'cancelled' }])
    expect(h.permissions().map((each) => each.result)).toEqual([cancelled])
  })

  it('on close: the request is cancelled before the Session closes', async () => {
    const h = await harness('permission-kept-signal')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'clean up' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('needs_permission'))

    await h.ok('agent.close', { sessionId: id })
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1))
    expect(h.permissions()[0]?.result).toEqual(cancelled)
    expect(h.ofType('permission_resolved').map((each) => each.decision)).toEqual(['cancelled'])
    expect(h.ofType('state').at(-1)?.state).toBe('closed')
  })

  it('when Claude Code dies: the request is cancelled and the Session shows the error', async () => {
    const h = await harness('permission-crash')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'release' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('error'))
    expect(h.ofType('permission_request')).toHaveLength(1)
    expect(h.ofType('permission_resolved').map((each) => each.decision)).toEqual(['cancelled'])
    await vi.waitFor(() => expect(h.permissions().map((each) => each.result)).toEqual([cancelled]))
    const states = h.ofType('state').map((each) => each.state)
    expect(states.slice(states.indexOf('busy'))).toEqual(['busy', 'needs_permission', 'error'])
  })
})

// A crash of Claude Code and the next send start a new process for the same Session (session.ts,
// begin()), with the same PermissionGate. What the user refused stays refused there; the new
// process asks again and runs nothing until the user answers.
describe('after Claude Code died and the Session was started again by the next send', () => {
  const cancelled = { behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true }
  const starts = (calls: readonly FakeCall[]) => calls.filter((each): each is Extract<FakeCall, { kind: 'start' }> => each.kind === 'start')
  /** What a tool of the fake agent reported as run, rather than refused. */
  const ran = (h: Awaited<ReturnType<typeof harness>>) => h.ofType('tool_result').filter((each) => !each.isError)

  it('a call refused because Claude Code died does not run in the new process: the next call asks, in the mode the user picked', async () => {
    const h = await harness((request) => (request.resume === undefined ? 'permission-crash' : 'permission'))
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'release' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('error'))
    await vi.waitFor(() => expect(h.permissions().map((each) => each.result)).toEqual([cancelled]))

    await h.ok('agent.send', { sessionId: id, text: 'go on' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('needs_permission'))
    // The new process resumes the SDK session in the user's mode, gets only the new message, and
    // its first Bash call waits for the user: no answer was given for it.
    expect(starts(h.calls).map((each) => [each.resume, each.settings.permissionMode])).toEqual([
      [null, 'bypassPermissions'],
      [h.registry.get(id).sdkId, 'default'],
    ])
    expect(messagesPerProcess(h.calls)).toEqual([['release'], ['go on']])
    expect(h.ofType('permission_request').map((each) => each.input)).toMatchObject([{ command: 'make release' }, { command: 'mkdir -p build/one' }])
    expect(h.permissions().map((each) => each.result)).toEqual([cancelled])
    expect(ran(h)).toEqual([])

    // Deny refuses it, and the next call asks again.
    const [, second] = h.ofType('permission_request')
    await h.ok('agent.permission', { sessionId: id, requestId: second?.requestId, decision: 'deny' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(3))
    expect(h.permissions().map((each) => each.result)).toEqual([cancelled, { behavior: 'deny', message: DENIED_MESSAGE }])
    expect(ran(h)).toEqual([])
  })

  it('"Deny" is not remembered as anything else: after a crash between turns the same tool asks again, and nothing runs by itself', async () => {
    const scripts = await scriptsWithCrashAfterTurn()
    const h = await harness((request) => (request.resume === undefined ? 'permission-then-crash' : 'permission'), undefined, scripts)
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'push the release' })
    for (const count of [1, 2]) {
      await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(count))
      await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[count - 1]?.requestId, decision: 'deny' })
    }
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('error'))
    expect(h.ofType('result')).toHaveLength(1)

    await h.ok('agent.send', { sessionId: id, text: 'try again' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('needs_permission'))
    expect(h.ofType('permission_request')).toHaveLength(3)
    expect(h.permissions().map((each) => each.result.behavior)).toEqual(['deny', 'deny'])
    expect(messagesPerProcess(h.calls)).toEqual([['push the release'], ['try again']])
    expect(ran(h)).toEqual([])
  })

  // Decided in this ticket (worfy-reliability 01): "Always allow" lasts until the Session ends, as the
  // permission card says; a crash does not end the Session, so the list stays (permissions.ts).
  // Closing the Session and resuming it starts with an empty list (the test of "Always allow" above).
  it('"Always allow" given before the crash still covers its commands in the new process of the same Session, and nothing else', async () => {
    const scripts = await scriptsWithCrashAfterTurn()
    const h = await harness((request) => (request.resume === undefined ? 'permission-then-crash' : 'permission'), undefined, scripts)
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    for (const count of [1, 2]) {
      await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(count))
      await h.ok('agent.permission', { sessionId: id, requestId: h.ofType('permission_request')[count - 1]?.requestId, decision: 'always_allow' })
    }
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('error'))

    await h.ok('agent.send', { sessionId: id, text: 'build it again' })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(2))
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.ofType('permission_request')).toHaveLength(2)
    expect(h.permissions().map((each) => [each.toolName, each.result.behavior])).toEqual([
      ['Bash', 'allow'],
      ['Bash', 'allow'],
      ['Bash', 'allow'],
      ['Bash', 'allow'],
    ])
    expect(messagesPerProcess(h.calls)).toEqual([['build it'], ['build it again']])
    // The Session's own gate holds the two commands alone: any other command or tool still asks.
    const session = h.registry.get(id) as unknown as { permissions: PermissionGate }
    expect(session.permissions.alwaysAllowed()).toEqual(['Bash\u0000mkdir -p build/one', 'Bash\u0000ls -la build'])
  })

  it('an unattended Session started again after a crash still refuses every call at once', async () => {
    const requests: QueryRequest[] = []
    const h = await harness((request) => {
      requests.push(request)
      return request.resume === undefined ? 'crash' : 'turn'
    })
    const id = await h.startUnattended()
    await h.ok('agent.send', { sessionId: id, text: 'work' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('error'))
    await h.ok('agent.send', { sessionId: id, text: 'again' })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1))

    expect(requests.map((request) => [request.unattended, request.settings.permissionMode])).toEqual([
      [true, 'bypassPermissions'],
      [true, 'bypassPermissions'],
    ])
    const answer = await requests[1]?.canUseTool('Bash', { command: 'git push' }, { signal: new AbortController().signal })
    expect(answer).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE })
    expect(h.ofType('permission_request')).toEqual([])
    expect(h.ofType('refused_dialog')).toMatchObject([{ dialog: 'permission_request', subject: 'Bash' }])
  })
})

describe('agent.requests: the open requests for a window that did not see them go out (worfy-product-session ticket 30)', () => {
  it('answers the open permission request as its event went out, and nothing once it is answered', async () => {
    const h = await harness('permission')
    const id = await h.start()
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [] })
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const [sent] = h.ofType('permission_request')
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [sent] })
    await h.ok('agent.permission', { sessionId: id, requestId: sent?.requestId, decision: 'allow' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(2))
    const second = h.ofType('permission_request')[1]
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [second] })
    await h.ok('agent.permission', { sessionId: id, requestId: second?.requestId, decision: 'deny' })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [] })
  })

  // The second question of the script carries a Subagent's agentID, as Claude Code gives it: the same gate as the
  // Session's own question, which an Interrupt clears whole.
  it('answers an open question with answer options; Interrupt leaves none', async () => {
    const h = await harness('product-question')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'who comes first?' })
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(1))
    await h.ok('agent.answerQuestion', { sessionId: id, requestId: h.ofType('question_request')[0]?.requestId, answers: [{ selected: ['Small teams'], other: null }] })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    await h.ok('agent.send', { sessionId: id, text: 'ask the critic' })
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(2))
    const asked = h.ofType('question_request')[1]
    expect(h.registry.get(id).state).toBe('needs_permission')
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [asked] })
    await h.ok('agent.interrupt', { sessionId: id })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(await h.ok('agent.requests', { sessionId: id })).toEqual({ requests: [] })
  })
})

describe('agent.permission at the IPC boundary', () => {
  it('refuses a decision it does not know and a request id of the wrong type', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const requestId = h.ofType('permission_request')[0]?.requestId

    for (const input of [
      { sessionId: id, requestId, decision: 'maybe' },
      { sessionId: id, requestId, decision: 1 },
      { sessionId: id, requestId: 42, decision: 'allow' },
      { sessionId: id, requestId: '', decision: 'allow' },
    ]) {
      expect((await h.call('agent.permission', input)).ok).toBe(false)
    }
    expect(h.registry.get(id).state).toBe('needs_permission')
  })

  it('gives the Session only the parsed request id and decision, extra keys dropped', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const requestId = h.ofType('permission_request')[0]?.requestId
    const session = h.registry.get(id)
    const answer = vi.spyOn(session, 'answerPermission')

    const result = await h.call('agent.permission', { sessionId: id, requestId, decision: 'allow', updatedPermissions: [{ destination: 'userSettings' }] })
    expect(result).toEqual({ ok: true, value: { answered: true } })
    expect(answer).toHaveBeenCalledWith(requestId, 'allow')
  })

  it('sends the renderer the request without the SDK keys it does not describe', async () => {
    const h = await harness('permission')
    const id = await h.start()
    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toHaveLength(1))
    const request = h.ofType('permission_request')[0]
    expect(Object.keys(request ?? {}).sort()).toEqual(['blockedPath', 'description', 'input', 'options', 'requestId', 'subject', 'suggestions', 'title', 'toolName', 'toolUseId', 'type'])
    // Only what a suggestion is and where it would write: worfy applies none of them.
    expect(request?.suggestions).toEqual([
      { type: 'addRules', destination: 'localSettings' },
      { type: 'setMode', destination: 'session' },
    ])
  })
})

describe('PermissionGate', () => {
  const options = (signal = new AbortController().signal, extra: Record<string, unknown> = {}) => ({ signal, ...extra })

  it('refuses at once a request whose signal is already aborted, and one aborted while open', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const aborted = new AbortController()
    aborted.abort()
    expect(await claudeCanUseTool(gate)('Bash', { command: 'ls' }, options(aborted.signal))).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
    expect(events).toEqual([])

    const later = new AbortController()
    const answer = claudeCanUseTool(gate)('Bash', { command: 'ls' }, options(later.signal))
    expect(gate.pending).toBe(1)
    later.abort()
    expect(await answer).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
    expect(gate.pending).toBe(0)
    expect(events.map((event) => event.type)).toEqual(['permission_request', 'permission_resolved'])
  })

  it('"Always allow" also allows the requests for the same command already open, and no other command\'s or tool\'s', async () => {
    const events: AgentEvent[] = []
    const counts: number[] = []
    const gate = new PermissionGate((event) => events.push(event), (pending) => counts.push(pending))
    const first = claudeCanUseTool(gate)('Bash', { command: 'ls' }, options())
    const second = claudeCanUseTool(gate)('Bash', { command: 'ls', description: 'List again' }, options())
    const other = claudeCanUseTool(gate)('Bash', { command: 'pwd' }, options())
    const write = claudeCanUseTool(gate)('Write', { file_path: '/tmp/x' }, options())
    const ids = events.flatMap((event) => (event.type === 'permission_request' ? [event.requestId] : []))
    expect(gate.pending).toBe(4)

    expect(gate.answer(ids[0] ?? '', 'always_allow')).toBe(true)
    expect(await first).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } })
    expect(await second).toEqual({ behavior: 'allow', updatedInput: { command: 'ls', description: 'List again' } })
    expect(gate.pending).toBe(2)
    expect(events.filter((event) => event.type === 'permission_resolved')).toEqual([
      { type: 'permission_resolved', requestId: ids[0], decision: 'always_allow' },
      { type: 'permission_resolved', requestId: ids[1], decision: 'always_allow' },
    ])
    expect(counts.at(-1)).toBe(2)
    // The other command and the Write request still wait for their own answers.
    expect(gate.answer(ids[1] ?? '', 'allow')).toBe(false)
    expect(gate.answer(ids[2] ?? '', 'allow')).toBe(true)
    expect(await other).toEqual({ behavior: 'allow', updatedInput: { command: 'pwd' } })
    expect(gate.answer(ids[3] ?? '', 'deny')).toBe(true)
    expect(await write).toEqual({ behavior: 'deny', message: DENIED_MESSAGE })
  })

  it('a request with nothing to remember (`remember: null`) is neither answered from memory nor kept in it, even with an option that would be', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const ask = (remember?: string | null) =>
      gate.ask({
        subject: 'Tool',
        ...(remember === undefined ? {} : { remember }),
        toolName: 'Tool',
        toolUseId: null,
        input: {},
        title: null,
        description: null,
        blockedPath: null,
        suggestions: [],
        options: [{ id: 'always', label: 'Always', kind: 'allow_always' }],
        signal: new AbortController().signal,
      })
    const ids = () => events.flatMap((event) => (event.type === 'permission_request' ? [event.requestId] : []))
    void ask(null)
    void ask(null)
    gate.answer(ids()[0] ?? '', 'always')
    expect(gate.alwaysAllowed()).toEqual([])
    expect(gate.pending).toBe(1)
    void ask()
    expect(ids()).toHaveLength(3)
    gate.answer(ids()[2] ?? '', 'always')
    expect(gate.alwaysAllowed()).toEqual(['Tool'])
    expect(gate.pending).toBe(1)
    void ask(null)
    expect(ids()).toHaveLength(4)
    expect(await ask()).toBe('always')
    gate.cancelAll()
  })

  describe('what comes before a "yes" (worfy-polish ticket 504)', () => {
    /** A gate whose "yes" waits for `finish`, with one request open for the call `t1`. */
    const held = () => {
      const events: AgentEvent[] = []
      const asked: (string | null)[] = []
      let finish: (may: YesEnd | Error) => void = () => undefined
      let over: AbortSignal | null = null
      const gate = new PermissionGate((event) => events.push(event), () => undefined, undefined, undefined, (toolUseId, signal) => {
        over = signal
        // The record of live Sessions has the end of the request by now: it follows the events.
        expect(events.at(-1)).toMatchObject({ type: 'permission_resolved' })
        asked.push(toolUseId)
        return new Promise((resolve, reject) => {
          finish = (may) => (may instanceof Error ? reject(may) : resolve(may))
        })
      })
      const withdrawn = new AbortController()
      let given: string | null = null
      const answer = claudeCanUseTool(gate)('Bash', { command: 'git push' }, { signal: withdrawn.signal, toolUseID: 't1' })
      void answer.then((result) => (given = result.behavior))
      const request = events.find((event) => event.type === 'permission_request')
      return { gate, asked, events, withdrawn, answer, requestId: request?.requestId ?? '', given: () => given, finish: (may: YesEnd | Error) => finish(may), over: () => over?.aborted, notices: () => events.flatMap((event) => (event.type === 'notice' ? [event.text] : [])) }
    }
    const turns = () => new Promise((done) => setTimeout(done, 5))

    it('the agent gets the "yes" only once that is done', async () => {
      const at = held()
      expect(at.gate.answer(at.requestId, 'allow')).toBe(true)
      expect(at.gate.pending).toBe(0)
      await turns()
      expect(at.asked).toEqual(['t1'])
      expect(at.given()).toBeNull()
      at.finish('go')
      expect(await at.answer).toEqual({ behavior: 'allow', updatedInput: { command: 'git push' } })
    })

    it('"Always allow" waits for it too; a "Deny" and a cancel wait for nothing', async () => {
      const always = held()
      always.gate.answer(always.requestId, 'always_allow')
      await turns()
      expect(always.asked).toEqual(['t1'])
      expect(always.given()).toBeNull()

      const denied = held()
      denied.gate.answer(denied.requestId, 'deny')
      expect(await denied.answer).toEqual({ behavior: 'deny', message: DENIED_MESSAGE })
      const cancelled = held()
      cancelled.gate.cancelAll()
      expect(await cancelled.answer).toMatchObject({ behavior: 'deny', message: CANCELLED_MESSAGE })
      expect([...denied.asked, ...cancelled.asked]).toEqual([])
    })

    it('it failed: the call does not start, the turn goes on, and the agent and the person read why', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      for (const end of ['failed', new Error('the disk is gone')] as const) {
        const at = held()
        at.gate.answer(at.requestId, 'allow')
        at.finish(end)
        // No `interrupt`: that would stop the turn, and nobody asked for it.
        expect(await at.answer).toEqual({ behavior: 'deny', message: NOT_STARTED_MESSAGE })
        expect(at.notices()).toEqual([expect.stringContaining('worfy did not start "git push"')])
        // It quotes the command, so whoever shows it spells its hidden characters out (worfy-polish ticket 511).
        expect(at.events.filter((event) => event.type === 'notice')).toMatchObject([{ kind: 'notification', quotes: true }])
        expect(at.notices()[0]).toContain('could not save its record of this Session')
      }
      expect(error).toHaveBeenCalledTimes(1)
      error.mockRestore()
    })

    it('the line to the person claims no words to the agent, which Codex does not get, and quotes the command as it came: Masking reads it before the window spells its hidden characters out (worfy-polish ticket 511)', () => {
      const text = notStartedText({ subject: 'x', toolName: 'commandExecution', toolUseId: 't1', input: { command: 'git push \u202Eniam' }, title: null, description: null, blockedPath: null, suggestions: [], options: [], signal: new AbortController().signal })
      expect(text).toContain('worfy did not start "git push \u202Eniam"')
      expect(shownNotice(quotingNotice(text))).toContain('worfy did not start "git push \\u202Eniam", though')
      expect(text).toContain('Nothing was run, and the turn goes on')
      expect(text).not.toMatch(/agent (was told|reads)/u)
    })

    it('worfy quits: a cancel, with no word of a failure', async () => {
      const at = held()
      at.gate.answer(at.requestId, 'allow')
      at.finish('cancel')
      expect(await at.answer).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
      expect(at.notices()).toEqual([])
    })

    const ends: [string, (at: ReturnType<typeof held>) => void][] = [
      ['an Interrupt, a Clear or a close', (at) => at.gate.cancelAll()],
      ['the end of the thread that asked', (at) => at.gate.cancelOf((agent) => agent === null)],
      ['the withdrawal by its Vendor', (at) => at.withdrawn.abort()],
      ['the quit', (at) => at.gate.dropYes()],
    ]
    for (const [what, end] of ends) {
      it(`${what} ends the wait at once, as a cancel; what comes later changes nothing`, async () => {
        const at = held()
        at.gate.answer(at.requestId, 'allow')
        expect(at.over()).toBe(false)
        end(at)
        expect(await at.answer).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })
        expect(at.over()).toBe(true)
        at.finish('failed')
        await turns()
        expect(at.notices()).toEqual([])
      })
    }

    it('the end of another thread, and of the parked requests, leaves it waiting', async () => {
      const at = held()
      at.gate.answer(at.requestId, 'allow')
      at.gate.cancelOf((agent) => agent === 'a-1')
      at.gate.releaseParked()
      await turns()
      expect(at.given()).toBeNull()
      at.finish('go')
      expect(await at.answer).toMatchObject({ behavior: 'allow' })
    })

    it("a Product Session's write outside its folder says the same", async () => {
      const ask = claudeProductWriteAsker({ unattended: false, permissions: { ask: () => Promise.resolve(NOT_STARTED), askQuestions: () => Promise.reject(new Error('no question')) } })
      const target = { path: '/repo/a.md', folder: '/repo' }
      expect(await ask({ toolName: 'Write', toolUseId: 't1', input: {}, target, alwaysOffered: true, signal: new AbortController().signal })).toBe('not-started')
      const repo = await realpath(cwd)
      const guard = productGuard(join(repo, 'docs', 'product'), repo, process.platform, { list: null, closed: [], ask: () => Promise.resolve('not-started') })
      expect(await guard('Write', { file_path: join(repo, 'src', 'a.ts') }, repo, { toolUseId: 't1', signal: new AbortController().signal })).toEqual({ allow: false, reason: NOT_STARTED_MESSAGE })
    })
  })

  it('tells of a request from the middle of a call in its event (worfy-polish ticket 504)', () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const ask = { subject: 'npm login', toolName: 'Bash', toolUseId: 't1', input: {}, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' as const }], signal: new AbortController().signal }
    void gate.ask({ ...ask, begun: true })
    void gate.ask(ask)
    expect(events.map((event) => (event.type === 'permission_request' ? event.begun : 'other'))).toEqual([true, undefined])
    gate.cancelAll()
  })

  it('does not offer "Always allow" when Claude Code says it must not, and refuses that answer', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const answer = claudeCanUseTool(gate)('Bash', { command: 'ls' }, options(undefined, { suppressAlwaysAllowRule: true }))
    const request = events[0]
    expect(request?.type === 'permission_request' ? request.options.map((option) => option.id) : []).toEqual(['allow', 'deny'])
    const requestId = request?.type === 'permission_request' ? request.requestId : ''
    expect(() => gate.answer(requestId, 'always_allow')).toThrow(/does not offer/)
    expect(gate.answer(requestId, 'allow')).toBe(true)
    expect(await answer).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } })
    // The tool is not remembered: the next call asks again.
    void claudeCanUseTool(gate)('Bash', { command: 'pwd' }, options())
    expect(gate.pending).toBe(1)
    gate.cancelAll()
  })
})

describe('an unattended Session (Autopilot, worfy-daily ticket 02)', () => {
  it('refuses a change of its permission mode with a reason over IPC; the mode stays bypassPermissions', async () => {
    const h = await harness('permission')
    const id = await h.startUnattended()

    const refused = await h.call('agent.configure', { sessionId: id, change: { permissionMode: 'default' } })
    expect(refused).toEqual({ ok: false, error: `agent.configure failed: ${UNATTENDED_MODE_MESSAGE}` })
    expect(h.registry.get(id).settings.permissionMode).toBe('bypassPermissions')
    // A change that carries a mode is refused whole: its model is not applied either.
    expect(await h.call('agent.configure', { sessionId: id, change: { model: 'opus', permissionMode: 'plan' } })).toEqual({ ok: false, error: `agent.configure failed: ${UNATTENDED_MODE_MESSAGE}` })
    expect(h.registry.get(id).settings).toEqual({ model: null, effort: null, permissionMode: 'bypassPermissions' })
    expect(h.calls.filter((each) => each.kind === 'setPermissionMode' || each.kind === 'setModel')).toEqual([])
  })

  it('starts in bypassPermissions even when its Node saved another mode, and asks nothing in a turn', async () => {
    const h = await harness('permission')
    const id = await h.startUnattended({ model: 'sonnet', effort: 'high', permissionMode: 'plan' })
    expect(h.registry.get(id).unattended).toBe(true)
    expect(h.registry.get(id).settings).toEqual({ model: 'sonnet', effort: 'high', permissionMode: 'bypassPermissions' })
    expect(h.calls.filter((each) => each.kind === 'start')).toEqual([{ kind: 'start', resume: null, settings: { model: 'sonnet', effort: 'high', permissionMode: 'bypassPermissions' } }])
    expect(h.ofType('settings')[0]?.settings.permissionMode).toBe('bypassPermissions')

    await h.ok('agent.send', { sessionId: id, text: 'build it' })
    await vi.waitFor(() => expect(h.ofType('result')).toHaveLength(1))
    expect(h.ofType('permission_request')).toEqual([])
    expect(h.permissions()).toEqual([])
    expect(h.ofType('refused_dialog')).toEqual([])
  })

  it('still takes a change of model or effort, and a change to bypassPermissions itself', async () => {
    const h = await harness('turn')
    const id = await h.startUnattended()
    expect(await h.ok('agent.configure', { sessionId: id, change: { model: 'opus', effort: 'low' } })).toEqual({ model: 'opus', effort: 'low', permissionMode: 'bypassPermissions' })
    expect(await h.ok('agent.configure', { sessionId: id, change: { permissionMode: 'bypassPermissions' } })).toEqual({ model: 'opus', effort: 'low', permissionMode: 'bypassPermissions' })
  })

  it('leaves an ordinary Session free to change its mode, as before', async () => {
    const h = await harness('turn')
    const id = await h.start()
    expect(h.registry.get(id).unattended).toBe(false)
    expect(h.registry.get(id).settings.permissionMode).toBe('default')
    expect(h.calls).toContainEqual({ kind: 'setPermissionMode', mode: 'default' })
  })

  it('answers canUseTool with a refusal at once: the gate opens no request, subscribers get refused_dialog', async () => {
    const requests: QueryRequest[] = []
    const h = await harness((request) => {
      requests.push(request)
      return 'turn'
    })
    const observed: AgentEvent[] = []
    h.registry.observe((_sessionId, event) => observed.push(event))
    const id = await h.startUnattended()
    const [request] = requests
    expect(request?.unattended).toBe(true)

    const answer = await request?.canUseTool('Bash', { command: 'rm -rf build' }, { signal: new AbortController().signal })
    expect(answer).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE })
    const refused = { type: 'refused_dialog', dialog: 'permission_request', subject: 'Bash', message: UNATTENDED_DENIED_MESSAGE }
    expect(h.ofType('refused_dialog')).toEqual([refused])
    expect(observed.filter((each) => each.type === 'refused_dialog')).toEqual([refused])
    expect(h.ofType('permission_request')).toEqual([])
    expect(h.ofType('state').map((each) => each.state)).not.toContain('needs_permission')
    expect(h.registry.get(id).state).toBe('idle')
  })

  it('tells the model why Claude Code asked, and gives refused_dialog the Subagent and the reason', async () => {
    const requests: QueryRequest[] = []
    const h = await harness((request) => {
      requests.push(request)
      return 'turn'
    })
    await h.startUnattended()
    const [request] = requests
    const reason = 'rm -rf with a target that cannot be resolved; this requires explicit approval and cannot be auto-allowed by permission rules'
    const options = { signal: new AbortController().signal, decisionReason: reason, agentID: 'agent-a1b2c3' }

    const answer = await request?.canUseTool('Bash', { command: 'rm -rf "$TARGET"' }, options)
    const message = `${UNATTENDED_DENIED_MESSAGE}\nrefused because: ${reason}; follow the reason above: give a literal, resolvable target`
    expect(answer).toEqual({ behavior: 'deny', message })
    expect(h.ofType('refused_dialog')).toEqual([{ type: 'refused_dialog', dialog: 'permission_request', subject: 'Bash', message, agent: 'agent-a1b2c3', reason }])
  })

  it('keeps the old refusal word for word when Claude Code gives no reason: no reason and no agent in refused_dialog', async () => {
    const requests: QueryRequest[] = []
    const h = await harness((request) => {
      requests.push(request)
      return 'turn'
    })
    await h.startUnattended()
    const [request] = requests
    // A blank reason is no reason; an agent without a reason is still named.
    const answer = await request?.canUseTool('Bash', { command: 'rm -rf build' }, { signal: new AbortController().signal, decisionReason: '  ', agentID: 'agent-x' })
    expect(answer).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE })
    expect(h.ofType('refused_dialog')).toStrictEqual([{ type: 'refused_dialog', dialog: 'permission_request', subject: 'Bash', message: UNATTENDED_DENIED_MESSAGE, agent: 'agent-x' }])
  })

  it('gives an ordinary Session the gate: its canUseTool waits for the user', async () => {
    const requests: QueryRequest[] = []
    const h = await harness((request) => {
      requests.push(request)
      return 'turn'
    })
    const id = await h.start()
    const [request] = requests
    expect(request?.unattended).toBe(false)
    void request?.canUseTool('Bash', { command: 'ls' }, { signal: new AbortController().signal })
    await vi.waitFor(() => expect(h.ofType('permission_request')).toMatchObject([{ toolName: 'Bash', input: { command: 'ls' } }]))
    expect(h.ofType('refused_dialog')).toEqual([])
    // Closing the Session refuses the open request, so nothing is left waiting.
    await h.ok('agent.close', { sessionId: id })
  })
})

// Questions with answer options (Claude Code's AskUserQuestion, worfy-ui ticket 17) on the fake
// agent's `question` line, which copies what the real Claude Code does
// (test/contract/ask-user-question-sdk.test.ts): it asks in every mode, bypassPermissions included.
describe('a question (AskUserQuestion, worfy-ui ticket 17)', () => {
  type QuestionRequest = Extract<AgentEvent, { type: 'question_request' }>
  const DATABASE = 'Which database should the cache use?'
  const LAYOUT = 'Which layout should the report use?'
  const CHECKS = 'Which checks should run first?'

  /** Starts a Session in its own mode — bypassPermissions, a new Session's — and sends one message. */
  async function asked(h: Awaited<ReturnType<typeof harness>>, count = 1): Promise<{ id: string; request: QuestionRequest }> {
    const { sessionId } = await h.ok<{ sessionId: string }>('agent.start', { cwd })
    await vi.waitFor(() => expect(h.registry.get(sessionId).state).toBe('idle'))
    expect(h.registry.get(sessionId).settings.permissionMode).toBe('bypassPermissions')
    await h.ok('agent.send', { sessionId, text: 'set up the cache' })
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(count))
    return { id: sessionId, request: h.ofType('question_request')[count - 1]! }
  }

  it('arrives as a question request, not a permission request; one option goes to canUseTool as `answers`, and the model reads it', async () => {
    const h = await harness('question')
    const { id, request } = await asked(h)
    expect(h.ofType('permission_request')).toEqual([])
    expect(request).toEqual({
      type: 'question_request',
      requestId: request.requestId,
      toolUseId: 'toolu_fake_question_1',
      questions: [
        {
          question: DATABASE,
          header: 'Database',
          multiSelect: false,
          options: [
            { label: 'Postgres', description: 'The server the app already runs', preview: null },
            { label: 'SQLite', description: 'A file next to the app', preview: null },
          ],
        },
      ],
    })
    expect(h.registry.get(id).state).toBe('needs_permission')

    expect(await h.ok('agent.answerQuestion', { sessionId: id, requestId: request.requestId, answers: [{ selected: ['SQLite'], other: null }] })).toEqual({ answered: true })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    const [call] = h.permissions()
    expect(call?.toolName).toBe('AskUserQuestion')
    expect(call?.result).toEqual({ behavior: 'allow', updatedInput: { questions: (call?.input as { questions: unknown }).questions, answers: { [DATABASE]: 'SQLite' } } })
    expect(h.ofType('question_resolved')).toEqual([{ type: 'question_resolved', requestId: request.requestId, outcome: 'answered', answers: { [DATABASE]: 'SQLite' } }])
    expect(h.ofType('tool_result').find((each) => each.toolUseId === 'toolu_fake_question_1')).toMatchObject({
      isError: false,
      content: `Your questions have been answered: "${DATABASE}"="SQLite". You can now continue with these answers in mind.`,
    })
    // Answering it again changes nothing.
    expect(await h.ok('agent.answerQuestion', { sessionId: id, requestId: request.requestId, answers: [{ selected: ['Postgres'], other: null }] })).toEqual({ answered: false })
  })

  it('multiSelect labels go in the options\' order joined by ", ", the "Other" text last; previews reach the renderer', async () => {
    const h = await harness('question')
    const { id, request: first } = await asked(h)
    await h.ok('agent.answerQuestion', { sessionId: id, requestId: first.requestId, answers: [{ selected: ['Postgres'], other: null }] })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    await h.ok('agent.send', { sessionId: id, text: 'and the report' })
    await vi.waitFor(() => expect(h.ofType('question_request')).toHaveLength(2))
    const second = h.ofType('question_request')[1]!
    expect(second.questions.map((each) => [each.header, each.multiSelect])).toEqual([
      ['Layout', false],
      ['Checks', true],
    ])
    expect(second.questions[0]?.options[0]?.preview).toBe('| Ticket | State |\n| --- | --- |\n| 17 | open |')

    await h.ok('agent.answerQuestion', {
      sessionId: id,
      requestId: second.requestId,
      answers: [
        { selected: ['Cards'], other: null },
        { selected: ['Unit tests', 'Lint'], other: '  Format check ' },
      ],
    })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    const answers = { [LAYOUT]: 'Cards', [CHECKS]: 'Lint, Unit tests, Format check' }
    expect(h.permissions()[1]?.result).toMatchObject({ behavior: 'allow', updatedInput: { answers } })
    expect(h.ofType('question_resolved')[1]).toMatchObject({ outcome: 'answered', answers })
    // "Format check" is no option: the model reads the answers as the user's own words.
    expect(h.ofType('tool_result').find((each) => each.toolUseId === 'toolu_fake_question_2')?.content).toBe(
      `The user answered: "${LAYOUT}"="Cards", "${CHECKS}"="Lint, Unit tests, Format check". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.`,
    )
  })

  it('"Decline" refuses the call: the model reads the refusal as the tool\'s error', async () => {
    const h = await harness('question')
    const { id, request } = await asked(h)
    expect(await h.ok('agent.answerQuestion', { sessionId: id, requestId: request.requestId, answers: null })).toEqual({ answered: true })
    await vi.waitFor(() => expect(h.registry.get(id).state).toBe('idle'))
    expect(h.permissions()[0]?.result).toEqual({ behavior: 'deny', message: QUESTION_DECLINED_MESSAGE })
    expect(h.ofType('question_resolved')).toEqual([{ type: 'question_resolved', requestId: request.requestId, outcome: 'declined', answers: {} }])
    expect(h.ofType('tool_result').find((each) => each.toolUseId === 'toolu_fake_question_1')).toMatchObject({ isError: true, content: QUESTION_DECLINED_MESSAGE })
  })

  it('Interrupt cancels the open question; closing the Session does too', async () => {
    const h = await harness('question')
    const { id, request } = await asked(h)
    expect(await h.ok('agent.interrupt', { sessionId: id })).toEqual({ interrupted: true })
    await vi.waitFor(() => expect(h.ofType('question_resolved')).toHaveLength(1))
    expect(h.ofType('question_resolved')[0]).toEqual({ type: 'question_resolved', requestId: request.requestId, outcome: 'cancelled', answers: {} })
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1))
    expect(h.permissions()[0]?.result).toEqual({ behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true })

    const other = await harness('question')
    const { id: closing, request: open } = await asked(other)
    other.registry.get(closing).close()
    await vi.waitFor(() => expect(other.ofType('question_resolved')).toEqual([{ type: 'question_resolved', requestId: open.requestId, outcome: 'cancelled', answers: {} }]))
  })

  it('refuses picks that do not answer every question with its own options, and keeps the question open', async () => {
    const h = await harness('question')
    const { id, request } = await asked(h)
    const requestId = request.requestId
    for (const answers of [
      [{ selected: ['MySQL'], other: null }],
      [{ selected: [], other: null }],
      [{ selected: [], other: '   ' }],
      [{ selected: ['Postgres', 'SQLite'], other: null }],
      [{ selected: ['SQLite'], other: 'and Redis' }],
      [{ selected: ['SQLite'], other: null }, { selected: ['SQLite'], other: null }],
    ]) {
      const result = await h.call('agent.answerQuestion', { sessionId: id, requestId, answers })
      expect(result.ok, JSON.stringify(answers)).toBe(false)
    }
    for (const input of [
      { sessionId: id, requestId, answers: [] },
      { sessionId: id, requestId, answers: [{ selected: 'SQLite', other: null }] },
      { sessionId: id, requestId: '', answers: null },
    ]) {
      expect((await h.call('agent.answerQuestion', input)).ok, JSON.stringify(input)).toBe(false)
    }
    // A question is not a permission request: "Allow" would give the model no answer.
    expect((await h.call('agent.permission', { sessionId: id, requestId, decision: 'allow' })).ok).toBe(false)
    expect(h.registry.get(id).state).toBe('needs_permission')
    expect(h.ofType('question_resolved')).toEqual([])
    expect(h.permissions()).toEqual([])

    const session = h.registry.get(id)
    const answer = vi.spyOn(session, 'answerQuestion')
    expect(await h.ok('agent.answerQuestion', { sessionId: id, requestId, answers: [{ selected: ['SQLite'], other: null, extra: 1 }], decision: 'allow' })).toEqual({ answered: true })
    expect(answer).toHaveBeenCalledWith(requestId, [{ selected: ['SQLite'], other: null }])
  })

  it('an unattended Session refuses the question at once, as any request: no question request', async () => {
    const h = await harness('question')
    await h.startUnattended()
    const [sessionId] = h.registry.list().map((each) => each.sessionId)
    await h.ok('agent.send', { sessionId, text: 'set up the cache' })
    await vi.waitFor(() => expect(h.ofType('refused_dialog')).toHaveLength(1))
    expect(h.ofType('refused_dialog')[0]).toMatchObject({ dialog: 'permission_request', subject: 'AskUserQuestion', message: UNATTENDED_DENIED_MESSAGE })
    expect(h.ofType('question_request')).toEqual([])
    await vi.waitFor(() => expect(h.permissions()[0]?.result).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE }))
  })
})

describe('PermissionGate and questions', () => {
  const options = () => ({ signal: new AbortController().signal })
  const QUESTIONS = [{ question: 'Pick?', header: 'Pick', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }]

  it('an AskUserQuestion input it cannot read as questions goes the ordinary way, as a permission request', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    void claudeCanUseTool(gate)('AskUserQuestion', { questions: 'not a list' }, options())
    void claudeCanUseTool(gate)('AskUserQuestion', { questions: [QUESTIONS[0], QUESTIONS[0]] }, options())
    expect(events.map((event) => event.type)).toEqual(['permission_request', 'permission_request'])
    gate.cancelAll()
  })

  it('a question never offers "Always allow", and "Always allow" given to AskUserQuestion before never answers a question', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const odd = claudeCanUseTool(gate)('AskUserQuestion', { questions: 'odd' }, options())
    const oddId = events[0]?.type === 'permission_request' ? events[0].requestId : ''
    expect(gate.answer(oddId, 'always_allow')).toBe(true)
    await odd

    const asked = claudeCanUseTool(gate)('AskUserQuestion', { questions: QUESTIONS }, options())
    const request = events.find((event) => event.type === 'question_request')
    expect(request).toBeDefined()
    expect(gate.pending).toBe(1)
    const requestId = request?.type === 'question_request' ? request.requestId : ''
    expect(() => gate.answer(requestId, 'always_allow')).toThrow(/question/)
    expect(gate.answerQuestion(requestId, [{ selected: ['B'], other: null }])).toBe(true)
    expect(await asked).toEqual({ behavior: 'allow', updatedInput: { questions: QUESTIONS, answers: { 'Pick?': 'B' } } })
  })

  it('"Always allow" on an unreadable AskUserQuestion call leaves an open question of a parallel Subagent waiting', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const question = claudeCanUseTool(gate)('AskUserQuestion', { questions: QUESTIONS }, options())
    // The same tool, with input worfy cannot show as questions: an ordinary permission request.
    const odd = claudeCanUseTool(gate)('AskUserQuestion', { questions: 'odd' }, options())
    const oddRequest = events.find((event) => event.type === 'permission_request')
    const questionRequest = events.find((event) => event.type === 'question_request')
    expect(oddRequest).toMatchObject({ toolName: 'AskUserQuestion' })
    expect(gate.answer(oddRequest?.type === 'permission_request' ? oddRequest.requestId : '', 'always_allow')).toBe(true)
    expect(await odd).toEqual({ behavior: 'allow', updatedInput: { questions: 'odd' } })
    // The question of the same tool is not settled by that "Always allow": it still waits for its answer.
    expect(gate.pending).toBe(1)
    expect(events.filter((event) => event.type === 'question_resolved')).toEqual([])
    const requestId = questionRequest?.type === 'question_request' ? questionRequest.requestId : ''
    expect(gate.answerQuestion(requestId, [{ selected: ['A'], other: null }])).toBe(true)
    expect(await question).toEqual({ behavior: 'allow', updatedInput: { questions: QUESTIONS, answers: { 'Pick?': 'A' } } })
  })
})

// A Product Session's write outside its folder (worfy-polish ticket 82): the question goes on the Session's
// gate like any permission request — Allow once / Always allow in <folder> / Deny, with `productWrite` —
// and its «Always allow» is the Project's list, not the gate's: the gate neither answers it from its own
// list nor learns a subject from it. While the Session is unattended no one is asked.
describe("the question about a Product Session's write outside its folder", () => {
  const target = { path: '/repo/context/strong/brief.md', folder: '/repo/context/strong' }
  const question = (signal = new AbortController().signal, alwaysOffered = true) => ({ toolName: 'Write', toolUseId: 'toolu_w', input: { file_path: target.path, content: 'x' }, target, alwaysOffered, signal })
  const opened = (events: AgentEvent[]) => events.filter((event): event is Extract<AgentEvent, { type: 'permission_request' }> => event.type === 'permission_request')

  it('at Auto-approval All is a yes for this one write, told with the file and its folder; no card, and the list learns nothing (worfy-polish ticket 497)', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined, undefined, () => true)
    expect(await claudeProductWriteAsker({ permissions: gate, unattended: false })(question())).toBe('once')
    expect(events).toEqual([{ type: 'auto_approval', mode: 'all', outcome: 'allow', rule: 'mode-all', tool: 'Write', targets: [target.path], command: null, toolUseId: 'toolu_w', productWrite: target }])
    expect(gate.alwaysAllowed()).toEqual([])
  })

  it('opens a permission request with the three answers, the file and productWrite; each answer maps to its own', async () => {
    for (const [optionId, expected] of [['allow', 'once'], ['always_allow_folder', 'always'], ['deny', 'deny']] as const) {
      const events: AgentEvent[] = []
      const gate = new PermissionGate((event) => events.push(event), () => undefined)
      const answer = claudeProductWriteAsker({ permissions: gate, unattended: false })(question())
      const [request] = opened(events)
      expect(request).toMatchObject({
        subject: 'Write',
        toolName: 'Write',
        toolUseId: 'toolu_w',
        title: `Product Session wants to write ${target.path}`,
        blockedPath: target.path,
        productWrite: target,
        options: productWriteOptions(target.folder, true),
      })
      expect(request?.options.map((option) => option.label)).toEqual(['Allow once', `Always allow in ${target.folder}`, 'Deny'])
      expect(gate.answer(request?.requestId ?? '', optionId)).toBe(true)
      expect(await answer).toBe(expected)
    }
  })

  it("a Subagent's question outlives the end of the turn, the main thread's does not (worfy-polish ticket 408)", async () => {
    const gate = new PermissionGate(() => undefined, () => undefined)
    const ask = claudeProductWriteAsker({ permissions: gate, unattended: false })
    const own = ask(question())
    void ask({ ...question(), agent: 'a1b2' })
    gate.cancelOf((agent) => agent === null)
    expect(await own).toBe('cancelled')
    expect(gate.pending).toBe(1)
    gate.cancelOf((agent) => agent === 'a1b2')
    expect(gate.pending).toBe(0)
  })

  it('offers no «Always allow» outside a Project, and an Interrupt cancels the question', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const controller = new AbortController()
    const answer = claudeProductWriteAsker({ permissions: gate, unattended: false })(question(controller.signal, false))
    expect(opened(events)[0]?.options.map((option) => option.id)).toEqual(['allow', 'deny'])
    controller.abort()
    expect(await answer).toBe('cancelled')
  })

  it('an unattended Session is never asked, and one given back to a person is', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const opts = { permissions: gate, unattended: true }
    const asker = claudeProductWriteAsker(opts)
    expect(await asker(question())).toBe('unattended')
    expect(events).toEqual([])
    opts.unattended = false
    void asker(question())
    expect(opened(events)).toHaveLength(1)
  })

  it("keeps the gate's own «Always allow» apart: a remembered Write never answers the question, and its «Always allow in» teaches the gate nothing", async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const asker = claudeProductWriteAsker({ permissions: gate, unattended: false })
    // "Always allow" Write in this Session, by the ordinary request…
    const ordinary = claudeCanUseTool(gate)('Write', { file_path: '/repo/docs/product/a.md' }, { signal: new AbortController().signal })
    expect(gate.answer(opened(events)[0]?.requestId ?? '', 'always_allow')).toBe(true)
    await ordinary
    // …does not answer the question about a write outside the folder: it is asked.
    const outside = asker(question())
    expect(gate.pending).toBe(1)
    // An ordinary Write request opened next to it is not settled by «Always allow in <folder>», nor is the
    // question settled by the gate's list.
    expect(gate.answer(opened(events)[1]?.requestId ?? '', 'always_allow_folder')).toBe(true)
    expect(await outside).toBe('always')
    expect(gate.alwaysAllowed()).toEqual(['Write\u0000/repo/docs/product/a.md'])
    const next = asker(question())
    expect(gate.pending).toBe(1)
    expect(gate.answer(opened(events)[2]?.requestId ?? '', 'deny')).toBe(true)
    expect(await next).toBe('deny')
  })

  it('«Always allow in <folder>» does not let an ordinary Write of this Session through: that one is still asked', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const outside = claudeProductWriteAsker({ permissions: gate, unattended: false })(question())
    expect(gate.answer(opened(events)[0]?.requestId ?? '', 'always_allow_folder')).toBe(true)
    expect(await outside).toBe('always')
    expect(gate.alwaysAllowed()).toEqual([])
    const ordinary = claudeCanUseTool(gate)('Write', { file_path: '/repo/docs/product/a.md' }, { signal: new AbortController().signal })
    expect(gate.pending).toBe(1)
    expect(gate.answer(opened(events)[1]?.requestId ?? '', 'deny')).toBe(true)
    expect(await ordinary).toEqual({ behavior: 'deny', message: DENIED_MESSAGE })
  })

  it('an open question is not settled by an ordinary «Always allow» of the same tool', async () => {
    const events: AgentEvent[] = []
    const gate = new PermissionGate((event) => events.push(event), () => undefined)
    const outside = claudeProductWriteAsker({ permissions: gate, unattended: false })(question())
    const ordinary = claudeCanUseTool(gate)('Write', { file_path: '/repo/docs/product/a.md' }, { signal: new AbortController().signal })
    expect(gate.answer(opened(events)[1]?.requestId ?? '', 'always_allow')).toBe(true)
    await ordinary
    expect(gate.pending).toBe(1)
    expect(gate.answer(opened(events)[0]?.requestId ?? '', 'allow')).toBe(true)
    expect(await outside).toBe('once')
  })
})
