// A side question (`/btw`) through `agent.sideQuestion` (worfy-polish ticket 181), on the fake agent with
// askSideQuestion() of the SDK's query added: the answer comes as `agent.sideAnswer`, nothing of it reaches the
// main conversation (no message to the agent, no event of the Session), and each Session that takes none says why.
// It is masked as a message is, by the choice of the input field when it carries one (worfy-polish ticket 309).
// The request on the wire of the real SDK: test/contract/side-question-sdk.test.ts.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { MODEL_LINE, type SessionMasking } from '../../src/main/agent/session/masking'
import { SessionRegistry, type QueryFactory } from '../../src/main/agent/session'
import { agentHandlers } from '../../src/main/ipc/agent'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { MaskingStore } from '../../src/main/masking/store'
import type { SessionHandle, SessionPart } from '../../src/main/vendors/session'
import type { AgentEventEnvelope } from '../../src/shared/agent/events'
import { NOT_RUNNING, NO_SIDE_QUESTIONS, SIDE_QUESTION_ELSEWHERE, SIDE_QUESTION_EMPTY } from '../../src/shared/agent/side-question'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { APP_URL } from '../app-url'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const SCRIPTS = join(resolve(import.meta.dirname, '..'), 'fixtures', 'agent-scripts')
const SECRET = 'what-the-person-typed-aside'

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
interface SideAnswer {
  sessionId: string
  id: string
  answer: string | null
  error: string | null
}

let cwd: string
let registries: SessionRegistry[] = []

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'worfy-side-question-'))
  vi.stubEnv('WORFY_CLAUDE_HOME', cwd)
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The fake agent's query with the SDK's askSideQuestion(), as `ask` answers it. */
function withSideQuestions(factory: QueryFactory, ask: (question: string) => Promise<unknown>): QueryFactory {
  return async (request) => Object.assign(await factory(request), { askSideQuestion: ask })
}

async function harness(options: { ask?: ((question: string) => Promise<unknown>) | null; script?: string; codex?: SessionPart; masking?: SessionMasking } = {}) {
  const calls: FakeCall[] = []
  const asked: string[] = []
  const fake = fakeQueryFactory({ scriptsDir: SCRIPTS, script: options.script ?? 'message-input', record: (call) => calls.push(call) })
  const ask = options.ask === undefined ? () => Promise.resolve({ response: 'It is the parser.', synthetic: false }) : options.ask
  const factory = ask === null ? fake : withSideQuestions(fake, (question) => (asked.push(question), ask(question)))
  const registry = new SessionRegistry(options.codex ?? factory, undefined, undefined, {}, null, options.masking)
  registries.push(registry)
  const inputs: string[] = []
  registry.observeInput((_session, what) => inputs.push(what))
  const handlers = new Map<string, Listener>()
  const ipc: IpcMainLike = { handle: (channel, listener) => handlers.set(channel, listener) }
  const received: AgentEventEnvelope[] = []
  const sideAnswers: SideAnswer[] = []
  const sender = {
    isDestroyed: () => false,
    send: (channel: string, payload: unknown) => (channel === `${IPC_CHANNEL_PREFIX}agent.sideAnswer` ? sideAnswers.push(payload as SideAnswer) : received.push(payload as AgentEventEnvelope)),
    once: () => undefined,
  }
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
  const start = async (launch?: { unattended: boolean; kind?: 'product'; orchestrator?: boolean }) => {
    const session = registry.start(cwd, undefined, (sessionId, event) => received.push({ sessionId, event }), undefined, launch as never)
    if (options.codex === undefined) await vi.waitFor(() => expect(session.state).toBe('idle'))
    return session
  }
  const question = (sessionId: string, text: string, id = 'q1') => ok<{ refused: string | null }>('agent.sideQuestion', { sessionId, id, question: text })
  return { registry, calls, asked, inputs, received, sideAnswers, call, ok, start, question }
}

const messages = (calls: readonly FakeCall[]) => calls.flatMap((each) => (each.kind === 'message' ? [each.text] : []))

describe('agent.sideQuestion', () => {
  it('answers a side question: no message reaches the agent, no event of the Session goes out, no person’s input is told', async () => {
    const h = await harness()
    const session = await h.start()
    const before = h.received.length
    expect(await h.question(session.id, 'What broke?')).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.sideAnswers).toEqual([{ sessionId: session.id, id: 'q1', answer: 'It is the parser.', error: null }]))
    expect(h.asked).toEqual(['What broke?'])
    expect(messages(h.calls)).toEqual([])
    expect(h.received.slice(before)).toEqual([])
    expect(session.state).toBe('idle')
    expect(session.queued().items).toEqual([])
    expect(h.inputs).toEqual([])
    // The next message is the first and the only one the agent gets.
    await h.ok('agent.send', { sessionId: session.id, text: 'go on' })
    await vi.waitFor(() => expect(messages(h.calls)).toEqual(['go on']))
  })

  it('answers during a turn, which goes on: no Interrupt, nothing queued', async () => {
    const h = await harness({ script: 'interrupt' })
    const session = await h.start()
    await h.ok('agent.send', { sessionId: session.id, text: 'count' })
    await vi.waitFor(() => expect(session.state).toBe('busy'))
    expect(await h.question(session.id, 'Where are you?')).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.sideAnswers).toHaveLength(1))
    expect(session.state).toBe('busy')
    expect(session.queued().items).toEqual([])
    expect(messages(h.calls)).toEqual(['count'])
  })

  it('answers while a permission request is open, which stays open and waits for its answer', async () => {
    const h = await harness({ script: 'permission' })
    const session = await h.start()
    await h.ok('agent.configure', { sessionId: session.id, change: { permissionMode: 'default' } })
    await h.ok('agent.send', { sessionId: session.id, text: 'build it' })
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    expect(await h.question(session.id, 'What is it for?')).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.sideAnswers.map((each) => each.answer)).toEqual(['It is the parser.']))
    expect(session.state).toBe('needs_permission')
    const of = (type: string) => h.received.flatMap((each) => (each.event.type === type ? [each.event] : []))
    expect(of('permission_resolved')).toEqual([])
    const [request] = of('permission_request') as { requestId: string }[]
    expect(await h.ok('agent.permission', { sessionId: session.id, requestId: request?.requestId, decision: 'allow' })).toEqual({ answered: true })
  })

  it('a Session closed while a question waits tells its windows why there is no answer', async () => {
    let fail: (error: Error) => void = () => undefined
    const h = await harness({ ask: () => new Promise((_resolve, reject) => (fail = reject)) })
    const session = await h.start()
    expect(await h.question(session.id, 'q')).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.asked).toEqual(['q']))
    session.close()
    expect(session.state).toBe('closed')
    fail(new Error('Query closed before response received'))
    await vi.waitFor(() => expect(h.sideAnswers).toEqual([{ sessionId: session.id, id: 'q1', answer: null, error: 'Query closed before response received' }]))
  })

  it('answers in a Product Session, and in the Orchestrator under Autopilot without telling the run of a person', async () => {
    const h = await harness()
    const product = await h.start({ unattended: false, kind: 'product' })
    expect(await h.question(product.id, 'one', 'p')).toEqual({ refused: null })
    const orchestrator = await h.start({ unattended: true, orchestrator: true })
    expect(await h.question(orchestrator.id, 'two', 'o')).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.sideAnswers.map((each) => each.id).sort()).toEqual(['o', 'p']))
    expect(h.inputs).toEqual([])
    expect(orchestrator.unattended).toBe(true)
    expect(messages(h.calls)).toEqual([])
  })

  it('a failed answer comes as an error; nothing of the question or the answer is in main’s log', async () => {
    const lines: string[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')))
    const h = await harness({ ask: (question) => Promise.reject(new Error(`no answer to ${question}`)) })
    const session = await h.start()
    expect(await h.question(session.id, SECRET)).toEqual({ refused: null })
    await vi.waitFor(() => expect(h.sideAnswers).toEqual([{ sessionId: session.id, id: 'q1', answer: null, error: `no answer to ${SECRET}` }]))
    await h.call('agent.send', { sessionId: session.id, text: `/btw ${SECRET}` })
    expect(lines.join('\n')).not.toContain(SECRET)
  })

  it('an empty question is refused, and nothing is asked', async () => {
    const h = await harness()
    const session = await h.start()
    expect(await h.question(session.id, '  ')).toEqual({ refused: SIDE_QUESTION_EMPTY })
    expect(h.asked).toEqual([])
    expect(h.sideAnswers).toEqual([])
  })

  it('a Session whose agent does not run, and a Claude Code without side questions, are refused', async () => {
    const h = await harness({ ask: null })
    const session = await h.start()
    expect(await h.question(session.id, 'q')).toEqual({ refused: NO_SIDE_QUESTIONS })
    const dead = await harness({ script: 'turn' })
    const gone = dead.registry.start(cwd, undefined, () => undefined)
    expect(await dead.question(gone.id, 'q')).toEqual({ refused: NOT_RUNNING })
    session.close()
    expect((await h.call('agent.sideQuestion', { sessionId: session.id, id: 'q', question: 'q' })).ok).toBe(false)
  })

  it('a Session of an agent without side questions (Codex) is refused', async () => {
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
    const h = await harness({ codex: { start: () => Promise.resolve(handle), resume: () => Promise.resolve(handle) } })
    const session = await h.start()
    await vi.waitFor(async () => expect(await h.question(session.id, 'q')).toEqual({ refused: NO_SIDE_QUESTIONS }))
  })
})

describe("the input field's Masking choice of a side question (worfy-polish ticket 309)", () => {
  /** A GitHub token of the right shape, made up and put together here. */
  const KEY = `gh${'p'}_${'q7W8e9R0'.repeat(5).slice(0, 36)}`
  const EMAIL = 'anna.made-up@example.com'
  const masked = () => {
    const store = new MaskingStore(join(cwd, 'store.json'))
    return { store, masking: { settings: () => ({ level: 'secrets' as const }), store, copiesDir: join(cwd, 'masked') } }
  }

  it("asks by the level of the shield, not the Project's, and the next one by the Project's again", async () => {
    const h = await harness({ masking: masked().masking })
    const session = await h.start()
    const ask = (question: string, masking?: unknown) => h.ok('agent.sideQuestion', { sessionId: session.id, id: 'q', question, ...(masking === undefined ? {} : { masking }) })
    await ask(`who is ${EMAIL}, with ${KEY}`, { override: { level: 'secretsContacts', mode: 'mask' } })
    await ask(`who is ${EMAIL}, with ${KEY}`, { override: { level: 'off', mode: 'mask' } })
    await ask(`who is ${EMAIL}, with ${KEY}`)
    expect(h.asked).toEqual(['who is ‹EMAIL_1›, with ‹API_KEY_1›', `who is ${EMAIL}, with ${KEY}`, `who is ${EMAIL}, with ‹API_KEY_1›`])
  })

  it('opens Send as is for the agent alone, of this Session’s table alone, and takes no line for the model from the next message', async () => {
    const { store, masking } = masked()
    const h = await harness({ masking })
    const session = await h.start()
    await h.ok('agent.maskPaste', { sessionId: session.id, text: `${KEY} of ${EMAIL}`, override: { level: 'secretsContacts', mode: 'mask' } })
    await h.ok('agent.sideQuestion', { sessionId: session.id, id: 'q', question: 'is ‹API_KEY_1› of ‹EMAIL_1› like ‹API_KEY_7›?', masking: { reveal: ['‹API_KEY_1›', '‹API_KEY_7›'] } })
    expect(h.asked).toEqual([`is ${KEY} of ‹EMAIL_1› like ‹API_KEY_7›?`])
    expect(JSON.stringify([h.received, h.sideAnswers])).not.toContain(KEY)
    expect(store.table({ vendor: 'claude', id: session.id }).valueOf('‹API_KEY_1›')).toBe(KEY)
    await h.ok('agent.send', { sessionId: session.id, text: 'use ‹API_KEY_1›' })
    await vi.waitFor(() => expect(messages(h.calls)).toEqual([`use ‹API_KEY_1›\n\n${MODEL_LINE}`]))
  })
})

describe('agent.send of a /btw message', () => {
  const image = { kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 3, data: 'AAAA' }
  it.each([
    ['alone', []],
    ['with an attachment', [image]],
  ])('%s is refused in words and reaches no agent: the answer would have nowhere to be shown', async (_name, attachments) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const h = await harness()
    const session = await h.start()
    const result = await h.call('agent.send', { sessionId: session.id, text: '/btw what broke?', attachments })
    expect(!result.ok && result.error).toContain(SIDE_QUESTION_ELSEWHERE)
    expect(h.inputs).toEqual([])
    expect(h.asked).toEqual([])
    expect(messages(h.calls)).toEqual([])
  })
})

describe('the slash menu', () => {
  it('lists /btw for a Claude Code that takes side questions, and not for one that does not', async () => {
    const h = await harness()
    const session = await h.start()
    const { commands } = await h.ok<{ commands: { name: string }[] }>('agent.commands', { sessionId: session.id })
    expect(commands.filter((each) => each.name === 'btw')).toEqual([{ name: 'btw', description: 'Ask a side question: it stays out of the conversation', argumentHint: '<question>', kind: 'command' }])
    const without = await harness({ ask: null })
    const other = await without.start()
    expect((await without.ok<{ commands: { name: string }[] }>('agent.commands', { sessionId: other.id })).commands.some((each) => each.name === 'btw')).toBe(false)
  })
})
