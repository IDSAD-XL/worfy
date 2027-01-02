// A computer with chats for the tests of the phone: a real link service (test/contract/link-bench.ts), and the real handlers of
// `agent.*` and `claudeHome.*` over a stand-in registry of Sessions and a Claude home in a temporary folder. A Session says what
// the test tells it to, live, into its file, or both, as Claude Code does. No agent starts.
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventSink, SessionRegistry } from '../../src/main/agent/session'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { type Client, ClientRegistry } from '../../src/main/clients'
import { agentHandlers } from '../../src/main/ipc/agent'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { defineHandler, emit, type HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { PushScheduler } from '../../src/main/push/scheduler'
import { CodexSessionsOnCanvas } from '../../src/main/vendors/codex/sessions-on-canvas'
import type { BackgroundTask } from '../../src/shared/agent/background-tasks'
import type { AgentEvent, OpenRequestEvent, QueueSnapshot } from '../../src/shared/agent/events'
import type { SessionSettings } from '../../src/shared/agent/settings'
import { homePushed, homeWatch, type HomeChat, type HomeProject } from '../../src/shared/ipc/home'
import { orchestratorOpen, type OrchestratorView, orchestratorView } from '../../src/shared/ipc/orchestrator'
import { type SessionModels, type SessionNodeView, sessionsModels, sessionsNew, sessionsResume, sessionsStart, sessionsViews } from '../../src/shared/ipc/sessions'
import { type BenchMachine, LinkBench } from '../../test/contract/link-bench'

/** A thing in a file and on the wire: the record of Claude Code, and the event of the live Session. */
interface Said {
  role: 'user' | 'assistant'
  id: string
  content: unknown
  event: AgentEvent
}
let messages = 0
export const says = (text: string, id = `msg_${(messages += 1)}`): Said => ({ role: 'assistant', id, content: [{ type: 'text', text }], event: { type: 'text', text, messageId: id, parentToolUseId: null, synthetic: false } })
export const calls = (id: string, name: string, input: object): Said => ({ role: 'assistant', id: `msg_of_${id}`, content: [{ type: 'tool_use', id, name, input }], event: { type: 'tool_use', id, name, input, parentToolUseId: null } })
export const gives = (id: string, content: string): Said => ({ role: 'user', id: '', content: [{ type: 'tool_result', tool_use_id: id, content }], event: { type: 'tool_result', toolUseId: id, content, isError: false, parentToolUseId: null } })
export const asks = (text: string): Said => ({ role: 'user', id: '', content: text, event: { type: 'prompt', text } })
export const piece = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })
export const DONE: AgentEvent = { type: 'result', subtype: 'success', isError: false, error: null, text: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: null, interrupted: false }

interface Live {
  id: string
  sdk: string | null
  requests: OpenRequestEvent[]
  queue: QueueSnapshot
  busy: boolean
  settings: SessionSettings
  tasks: BackgroundTask[]
}
const session = (id: string, sdk: string | null): Live => ({ id, sdk, requests: [], queue: { items: [], paused: false }, busy: false, settings: { model: null, effort: null, permissionMode: 'default' }, tasks: [] })
export const MODELS: SessionModels = {
  defaultVendor: 'claude',
  vendors: [
    {
      vendor: 'claude',
      refusal: null,
      models: [{ value: null, displayName: 'Default', efforts: ['low', 'high'] }, { value: 'sonnet', displayName: 'Sonnet', efforts: ['low'] }],
      efforts: ['low', 'high'],
    },
  ],
}

export async function chatDesk(dir: string, stops: (() => unknown)[]) {
  const repo = join(dir, 'returns-shop')
  const homeDir = join(dir, 'claude-home')
  const folder = join(homeDir, 'projects', projectDirName(repo))
  for (const one of [repo, folder, join(homeDir, 'sessions')]) mkdirSync(one, { recursive: true })

  const store = new MaskingStore(maskingFile(join(dir, 'data')))
  const settings = () => ({ level: 'secrets' as const, ownWords: [] })
  /** What reached the agent, and what became of a message: `refuse` throws, `hold` never answers, `lose` ends the connection first. */
  const sent: string[] = []
  /** Why `onSend` refused, for a test in which it should not. */
  const refused: string[] = []
  let onSend: (text: string, live: Live) => void = () => undefined
  const lives = new Map<string, Live>()
  /** One object for each, as the registry has it: whom a phone follows is compared by it. */
  const sessions = new Map<Live, ReturnType<typeof made>>()
  const sessionOf = (live: Live) => {
    const session = sessions.get(live) ?? made(live)
    sessions.set(live, session)
    return session
  }
  const made = (live: Live) => ({
    get id() {
      return live.id
    },
    get sdkId() {
      return live.sdk ?? live.id
    },
    cwd: repo,
    openRequests: () => live.requests,
    controls: () => ({ settings: live.settings, queue: live.queue, quietSince: null, turn: live.busy, backgroundTasks: live.tasks }),
    models: async () => MODELS.vendors[0]!.models,
    configure: (change: Partial<SessionSettings>) => (live.settings = { ...live.settings, ...change }),
    backgroundTasks: () => live.tasks,
    get interruptible() {
      return live.busy
    },
    interrupt: async () => {
      const was = live.busy
      live.busy = false
      return was
    },
    inputMasking: () => ({ masker: maskers.get(live)!, id: live.id }),
    send: (text: string) => {
      // First: what `onSend` throws refuses the message, and does not unsay that it came.
      sent.push(text)
      try {
        onSend(text, live)
      } catch (error) {
        refused.push(String(error))
        throw error
      }
    },
  })
  const maskers = new Map<Live, SessionMasker>()
  let sink: EventSink | undefined
  const find = (id: string): Live | undefined => [...lives.values()].find((live) => live.id === id || live.sdk === id)
  const registry = {
    start: (_cwd: string, _resume: string | undefined, events: EventSink) => {
      sink = events
      return { id: 'started' }
    },
    get: (id: string) => {
      const live = lives.get(id) ?? find(id)
      if (live === undefined) throw new Error(`No live Session ${id}`)
      return sessionOf(live)
    },
    find: (id: string) => {
      const live = find(id)
      return live && sessionOf(live)
    },
    list: () => [],
    noteInput: () => undefined,
    masking: { settings, store, copiesDir: join(dir, 'masked') },
    vendorOf: () => 'claude',
  } as unknown as SessionRegistry

  const clients = new ClientRegistry(() => [])
  const phones = new Set<Client>()
  const push = new PushScheduler()
  const claudeHome = new ClaudeHomeRegistry({ home: homeDir, listWorktrees: async () => [repo], isAlive: async () => false })
  const subscriptions = new ClaudeHomeSubscriptions(claudeHome, new Set(), push)
  const counts = new Map<string, number>()

  // ---- The list of the Projects: one Project, whose chats are the test's.
  let version = 1
  let project: HomeProject = { id: 'returns-shop', name: 'returns-shop', path: repo, paused: false, at: 5, asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [] }
  const list: HandlerModule = [
    defineHandler(homeWatch, (_input, { event }) => {
      phones.add(event.sender as unknown as Client)
      return { version, result: { ok: true as const, value: { projects: [project] } } }
    }),
    defineHandler(sessionsResume, ({ sessionId }): SessionNodeView => {
      if (resumeRefusal !== '') throw new Error(resumeRefusal)
      return starts(`node-${sessionId}`, sessionId)
    }),
    defineHandler(sessionsNew, () => starts(`node-new-${(counts.get('sessions.new') ?? 0).toString()}`, null)),
    defineHandler(sessionsStart, ({ nodeId }) => {
      const view = nodes.get(nodeId)
      if (view === undefined) throw new Error(`${nodeId} is not a Session Node of worfy`)
      return lives.has(view.sessionId) ? view : starts(nodeId, view.sdkSessionId)
    }),
    defineHandler(sessionsModels, () => MODELS),
    defineHandler(sessionsViews, () => ({ views: [...nodes.values()] })),
    defineHandler(orchestratorView, () => ({ view: null })),
    defineHandler(orchestratorOpen, (): OrchestratorView => {
      const { nodeId, sdkSessionId } = project.orchestrator!
      const live = session(`starting-${randomUUID()}`, sdkSessionId)
      add(live)
      return { projectId: 'returns-shop', nodeId, sessionId: live.id, state: 'starting', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 }
    }),
  ]
  let resumeRefusal = ''
  /** The Nodes of the Sessions that were started here. */
  const nodes = new Map<string, SessionNodeView>()
  function starts(nodeId: string, sdk: string | null): SessionNodeView {
    const live = session(`starting-${randomUUID()}`, sdk)
    add(live)
    const view: SessionNodeView = { projectId: 'returns-shop', nodeId, vendor: 'claude', sessionId: live.id, sdkSessionId: sdk, state: 'starting', error: null, cwd: repo, model: null, version: 1 }
    nodes.set(nodeId, view)
    return view
  }
  /** `rounds`: the words of the round of questions each Session waits with, as worfy names it among the things that wait. */
  function show(chats: Partial<HomeChat>[], rounds: Readonly<Record<string, string>> = {}): void {
    version += 1
    const all = chats.map((chat): HomeChat => ({ nodeId: 'node', sessionId: null, sdkSessionId: null, kind: 'session', title: 'A chat', state: 'idle', at: 5, now: null, tasks: 0, ...chat }))
    const waits = Object.entries(rounds).map(([sessionId, text]): HomeProject['asks'][number] => ({ id: `session:${sessionId}:poll`, kind: 'session-question', verb: 'Answer', title: 'A chat', text, since: 5, target: { kind: 'session', sessionId }, answerHere: false, sent: null }))
    project = { ...project, asks: waits, orchestrator: all.find(({ kind }) => kind === 'orchestrator') ?? null, live: all.filter(({ kind }) => kind !== 'orchestrator') }
    for (const phone of phones) emit(phone, homePushed, { version, result: { ok: true, value: { projects: [project] } } })
  }

  const agent = agentHandlers(
    () => registry,
    { target: (cwd) => ({ projectRoot: repo, cwd, attachmentsDir: join(dir, 'attachments') }), pickFiles: async () => [], imagesDir: () => join(dir, 'images') },
    (send) => clients.broadcast(send),
    () => [{ path: repo }],
    undefined,
    undefined,
    () => store,
  )
  /** The threads of Codex by their ids. It lists them a moment after it is asked, and worfy gives only one it has listed. */
  const threads = new Map<string, AgentEvent[]>()
  const codex = new CodexSessionsOnCanvas({
    history: {
      list: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        return [...threads.keys()].map((id) => ({ id, cwd: repo, title: 'A chat of Codex', updatedAt: 5, origin: 'worfy' as const }))
      },
      read: async (id) => (threads.get(id) ?? []).map((event) => ({ event, sidechain: false })),
    },
    roots: async () => [repo],
    pollMs: 100,
  })
  const files = claudeHomeHandlers(claudeHome, subscriptions, undefined, () => [{ path: repo }], undefined, undefined, codex, undefined, push, async () => ({ settings, store }))
  /** Every handler counts its calls, and waits for `held` when the test holds its channel. */
  const held = new Map<string, Promise<void>>()
  /** What a channel answers in place of its handler. */
  const answers = new Map<string, unknown>()
  /** Why a channel refuses, before its handler does a thing. */
  const refusals = new Map<string, string>()
  /** What happens at the computer when a channel has its answer and it is not on its way yet. */
  const late = new Map<string, () => unknown>()
  const counted = (module: HandlerModule): HandlerModule =>
    module.map((one) => ({
      ...one,
      handle: async (...given: Parameters<typeof one.handle>) => {
        counts.set(one.channel.name, (counts.get(one.channel.name) ?? 0) + 1)
        await held.get(one.channel.name)
        const refusal = refusals.get(one.channel.name)
        if (refusal !== undefined) throw new Error(refusal)
        const answer = answers.has(one.channel.name) ? (answers.get(one.channel.name) as never) : await one.handle(...given)
        await late.get(one.channel.name)?.()
        return answer
      },
    }))
  const bench = new LinkBench({
    ipcModules: { './home.ts': () => Promise.resolve(counted(list)), './agent.ts': () => Promise.resolve(counted(agent)), './claude-home.ts': () => Promise.resolve(counted(files)) },
    addClient: (client) => clients.add(client),
  })
  const machine: BenchMachine = await bench.machine('desk', { platform: 'mac' })
  machine.service.settings.set({ projectsAccess: true })
  new RemoteCalls(machine.service)
  stops.push(() => push.dispose())
  // `agent.start` hands the sink of the events over, as the window of this Machine does.
  const start = agent.find(({ channel }) => channel.name === 'agent.start')!
  await start.handle({ cwd: repo } as never, { event: { sender: { id: 1, isDestroyed: () => false, once: () => undefined, send: () => undefined } } } as never)

  function add(live: Live): void {
    lives.set(live.id, live)
    maskers.set(live, new SessionMasker({ settings, store, copiesDir: join(dir, 'masked') }, 'claude', repo, live.id))
  }
  let written = 0
  const fileOf = (id: string): string => join(folder, `${id}.jsonl`)
  const record = (id: string, { role, id: message, content }: Said): string =>
    `${JSON.stringify({ isSidechain: false, sessionId: id, cwd: repo, type: role, uuid: `u${(written += 1)}`, timestamp: new Date(1_790_000_000_000 + written * 1000).toISOString(), message: { ...(message === '' ? {} : { id: message }), model: 'claude-opus-5-6', role, content } })}\n`
  return {
    bench,
    machine,
    repo,
    sent,
    refused,
    counts,
    held,
    answers,
    refusals,
    late,
    threads,
    nodes,
    lives,
    show,
    set onSend(act: (text: string, live: Live) => void) {
      onSend = act
    },
    set resumeRefusal(words: string) {
      resumeRefusal = words
    },
    /** A Session that runs. */
    run(id: string, sdk: string | null = id): Live {
      const live = session(id, sdk)
      add(live)
      return live
    },
    /** The Session with the id `id` of either kind ends, and says so. */
    end(id: string): void {
      const live = find(id)
      if (live === undefined) throw new Error(`No live Session ${id}`)
      sink?.(live.id, { type: 'state', state: 'closed', error: null })
      for (const [name, one] of lives) if (one === live) lives.delete(name)
    },
    /** The Session gets another id, and says so. */
    rename(live: Live, to: string, newConversation = false): void {
      const from = live.id
      live.id = to
      live.sdk = to
      lives.set(to, live)
      sink?.(to, { type: 'renamed', from, ...(newConversation ? { newConversation } : {}) })
    },
    /** What the agent says or does now, live alone. */
    tell: (id: string, ...events: (AgentEvent | Said)[]): void => events.forEach((event) => sink?.(id, 'event' in event ? (event as Said).event : (event as AgentEvent))),
    /** The same into the file alone. */
    write: (id: string, ...all: Said[]): void => appendFileSync(fileOf(id), all.map((one) => record(id, one)).join('')),
    /** Both, as it is when a phone listens. */
    both(id: string, ...all: Said[]): void {
      for (const one of all) {
        appendFileSync(fileOf(id), record(id, one))
        sink?.(id, one.event)
      }
    },
    /** Another file under the same name. */
    replace(id: string, ...all: Said[]): void {
      writeFileSync(`${fileOf(id)}.new`, all.map((one) => record(id, one)).join(''))
      renameSync(`${fileOf(id)}.new`, fileOf(id))
    },
    calls: (channel: string): number => counts.get(channel) ?? 0,
  }
}
export type ChatDesk = Awaited<ReturnType<typeof chatDesk>>
