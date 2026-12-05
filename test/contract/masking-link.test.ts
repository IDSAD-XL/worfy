// The real values of Masking stay on this Machine (worfy-prompt-privacy ticket 08; the epic's spec, Seam 2, Link).
// The events of a Session carry placeholders only; the chat of a window on this Machine reads the table
// "placeholder → value" of its Session through `agent.maskingTable`, a `local` channel. A Linked machine hears the
// same events and calls the same `project` channels, through the link adapter (src/main/link/ipc-adapter.ts), but
// never reaches the table: no real value gets there. A new store over the same file stands for a restart of worfy.
// The input field's Masking (ticket 06) is the same: its channels are `local`, and a Linked machine cannot send a
// placeholder as is, which would open a real value of the table to the agent and to the events it hears.
// The history a chat reads from the agent's own transcript (ticket 10) holds what the model got: a value opened by
// Send as is, a key in a tool's result. Read by a Linked machine — the transcript, a Subagent's, a Codex thread, the
// search's snippet, a Session's title, the count of Find — it is masked by the Session's table and the Project's
// detectors; a window of this Machine reads it as before.
//
// The real agent handlers run over a stand-in Session registry (no Claude Code, no Codex), a store in a temporary
// folder, and a link peer without a network: what the adapter would send over the connection is kept here.
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventSink, SessionRegistry } from '../../src/main/agent/session'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import type { Client } from '../../src/main/clients'
import { agentHandlers, MASKING_STAYS_HERE } from '../../src/main/ipc/agent'
import { bindingsHandlers, type VendorBindingSignals } from '../../src/main/ipc/bindings'
import type { BindingStore } from '../../src/main/layout/bindings'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { NO_CODEX_SESSIONS, type CodexSessions } from '../../src/main/vendors/codex/sessions-on-canvas'
import { codexSubagentTree, type CodexSubagents } from '../../src/main/vendors/codex/subagents'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { APP_URL, INDEX_HTML } from '../app-url'
import { createLinkIpc, LinkPeer, notOpenRefusal, type LinkIpcAdapter } from '../../src/main/link/ipc-adapter'
import { MaskingStore, maskingFile, type MaskedSession } from '../../src/main/masking/store'
import type { AgentEvent } from '../../src/shared/agent/events'
import { EMPTY_AGENT_SIGNALS } from '../../src/shared/binding/resolve'
import { agentMaskAlways, agentMaskingInput, agentMaskingTable, agentMaskPaste, agentMaskPiece, agentMaskPreview, agentMaskReview } from '../../src/shared/ipc/agent'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

const env = await vi.hoisted(async () => {
  // Before any module of main is imported: nothing here may reach worfy's own data folder or the Claude home.
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-masking-link-env-')))
  process.env.WORFY_DATA_DIR = path.join(scratch, 'data')
  process.env.WORFY_CLAUDE_HOME = path.join(scratch, 'claude-home')
  return { scratch }
})

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}))

/** Made-up values; the key is put together at run time, so no file of the repository holds a key-shaped string. */
const KEY = ['sk', 'ant', 'api03', 'Q7mZ'.repeat(12)].join('-')
const EMAIL = 'anna.made-up@example.com'
const SESSION: MaskedSession = { vendor: 'claude', id: '0d6f4c9e-1111-4222-8333-944455556666' }
const MACHINE = 'alpha-machine'
const WINDOW_URL = 'app://worfy/index.html'

let root: string
let file: string
let repo: string
let keyPlaceholder: string
let emailPlaceholder: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-link-')))
  file = maskingFile(join(root, 'data'))
  repo = join(root, 'demo')
  mkdirSync(repo, { recursive: true })
  // What ticket 03's Session.send leaves behind: the Session's table, saved.
  const first = new MaskingStore(file)
  const table = first.table(SESSION)
  keyPlaceholder = table.placeholderFor('API_KEY', KEY)
  emailPlaceholder = table.placeholderFor('EMAIL', EMAIL)
  first.saveTable(SESSION, table)
})

afterEach(() => {
  removeTestTree(root)
  sentToSession.length = 0
})

afterAll(() => {
  removeTestTree(env.scratch)
})

/** The messages the stand-in Session was given, with the input field's Masking choices (ticket 06). */
const sentToSession: { text: string; choice: unknown }[] = []

/**
 * A Session registry that starts nothing: its one Session is SESSION, and its sink is the agent handlers'. Its input
 * field's Masking (ticket 06) is a real SessionMasker over `store`, at level `secrets`, its table under SESSION.
 */
function standInRegistry(store: MaskingStore): { registry: SessionRegistry; sink: () => EventSink } {
  let sink: EventSink | undefined
  const masker = new SessionMasker({ settings: () => ({ level: 'secrets' }), store, copiesDir: join(root, 'masked') }, SESSION.vendor, repo, SESSION.id)
  const session = {
    id: SESSION.id,
    cwd: '',
    openRequests: () => [],
    commands: async () => [],
    inputMasking: () => ({ masker, id: SESSION.id }),
    send: (text: string, _attachments: unknown, choice: unknown) => void sentToSession.push({ text, choice }),
  }
  const registry = {
    start: (cwd: string, _resume: string | undefined, events: EventSink) => {
      session.cwd = cwd
      sink = events
      return session
    },
    get: (id: string) => {
      if (id !== SESSION.id) throw new Error(`No Session ${id}`)
      return session
    },
    list: () => [{ sessionId: SESSION.id, cwd: session.cwd, state: 'idle' as const }],
    noteInput: () => undefined,
  } as unknown as SessionRegistry
  return {
    registry,
    sink: () => {
      if (sink === undefined) throw new Error('no Session started')
      return sink
    },
  }
}

type Listener = (event: IpcMainInvokeEvent, input: unknown) => Promise<IpcResult<unknown>>

interface Bench {
  /** Calls a channel as a window of this Machine does. */
  window: (channel: string, input: unknown) => Promise<IpcResult<unknown>>
  /** The window's listener of a channel, to call with another sender. */
  windowListener: (channel: string) => Listener
  /** Calls a channel as the Linked machine does, through the link adapter. */
  linked: (channel: string, input: unknown) => Promise<IpcResult<unknown>>
  adapter: LinkIpcAdapter
  peer: LinkPeer
  /** The events the window got. */
  windowEvents: { channel: string; payload: unknown }[]
  /** The events the link adapter sent over the connection to the Linked machine. */
  linkedEvents: { channel: string; payload: unknown }[]
  sink: () => EventSink
}

async function bench(store: MaskingStore): Promise<Bench> {
  const { registry, sink } = standInRegistry(store)
  const windowEvents: Bench['windowEvents'] = []
  const linkedEvents: Bench['linkedEvents'] = []
  const windowSender = { id: 1, send: (channel: string, payload: unknown) => windowEvents.push({ channel, payload }) }
  const peer = new LinkPeer({
    machineId: MACHINE,
    describe: () => MACHINE,
    push: (channel, payload) => linkedEvents.push({ channel, payload }),
    local: () => ({ id: 'beta-machine', name: 'beta', protocol: 1, build: 'test' }),
    warn: () => undefined,
  })
  peer.setAccess('all')
  const modules = {
    './agent.ts': async () =>
      agentHandlers(
        () => registry,
        { target: (cwd) => ({ projectRoot: repo, cwd, attachmentsDir: join(root, 'attachments') }), pickFiles: async () => [], imagesDir: () => join(root, 'images') },
        // Every client of the app: the window, and the Linked machine's client while its access is on.
        (send) => {
          send(windowSender)
          const linked = peer.projectClient
          if (linked !== null) send(linked)
        },
        () => [{ path: repo }],
        undefined,
        undefined,
        () => store,
      ),
  }
  const listeners = new Map<string, Listener>()
  const windowIpc: IpcMainLike = { handle: (channel, listener) => void listeners.set(channel, listener as Listener) }
  await registerIpc(windowIpc, { modules, isTrustedSender: (url) => url === WINDOW_URL })
  const adapter = await createLinkIpc({ modules, isLinked: (id) => id === MACHINE })
  const windowListener = (channel: string): Listener => {
    const listener = listeners.get(IPC_CHANNEL_PREFIX + channel)
    if (listener === undefined) throw new Error(`no window listener of ${channel}`)
    return listener
  }
  return {
    window: (channel, input) => windowListener(channel)({ senderFrame: { url: WINDOW_URL }, sender: windowSender } as unknown as IpcMainInvokeEvent, input),
    windowListener,
    linked: (channel, input) => adapter.call(peer, channel, input, 'beta'),
    adapter,
    peer,
    windowEvents,
    linkedEvents,
    sink,
  }
}

const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false })

/** Whether any of `values` holds a real value of the table. */
const leaks = (values: readonly unknown[]): string[] => {
  const text = JSON.stringify(values)
  return [KEY, EMAIL].filter((value) => text.includes(value))
}

describe('a Linked machine', () => {
  it('hears the events of a Session with placeholders only, while the window of this Machine reads the real values through the local channel', async () => {
    const b = await bench(new MaskingStore(file))
    expect(await b.window('agent.start', { cwd: repo })).toEqual({ ok: true, value: { sessionId: SESSION.id } })
    b.sink()(SESSION.id, prompt(`deploy with ${keyPlaceholder}`))
    b.sink()(SESSION.id, says(`Done; the report went to ${emailPlaceholder}.`))

    const linkedAgentEvents = b.linkedEvents.filter((event) => event.channel === 'agent.event')
    expect(linkedAgentEvents).toHaveLength(2)
    expect(JSON.stringify(linkedAgentEvents)).toContain(keyPlaceholder)
    expect(leaks(b.linkedEvents)).toEqual([])
    // The window hears the same placeholders: the real values come by the table alone.
    expect(leaks(b.windowEvents)).toEqual([])

    expect(await b.window('agent.maskingTable', SESSION)).toEqual({ ok: true, value: { values: { [keyPlaceholder]: KEY, [emailPlaceholder]: EMAIL } } })
  })

  it('gets no real value in the answers of the project channels of the Session', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    b.sink()(SESSION.id, prompt(`deploy with ${keyPlaceholder}`))
    const answers = [await b.linked('agent.list', undefined), await b.linked('agent.requests', { sessionId: SESSION.id }), await b.linked('agent.commands', { sessionId: SESSION.id })]
    for (const answer of answers) expect(answer.ok).toBe(true)
    expect(leaks(answers)).toEqual([])
  })

  it('cannot call the table channel: it is local, the link adapter never registers it and refuses it by name', async () => {
    expect(agentMaskingTable.access).toBe('local')
    const b = await bench(new MaskingStore(file))
    expect(b.adapter.channels()).not.toContain('agent.maskingTable')
    // The agent module's project channels are there: the table is left out by its mark, not by a missing module.
    expect(b.adapter.channels()).toContain('agent.list')
    for (const level of ['all', 'read'] as const) {
      b.peer.setAccess(level)
      const answer = await b.linked('agent.maskingTable', SESSION)
      expect(answer).toEqual({ ok: false, error: notOpenRefusal('agent.maskingTable') })
      expect(leaks([answer])).toEqual([])
    }
  })

  it('is refused by the handler itself, should a call of a client without a window ever reach it', async () => {
    const b = await bench(new MaskingStore(file))
    const linkedClient = b.peer.projectClient
    expect(linkedClient).not.toBeNull()
    const answer = await b.windowListener('agent.maskingTable')({ senderFrame: { url: WINDOW_URL }, sender: linkedClient } as unknown as IpcMainInvokeEvent, SESSION)
    expect(answer.ok).toBe(false)
    expect(leaks([answer])).toEqual([])
  })
})

describe('the table channel after a restart', () => {
  it('answers the same values from a new store over the same file', async () => {
    const before = await (await bench(new MaskingStore(file))).window('agent.maskingTable', SESSION)
    const after = await (await bench(new MaskingStore(file))).window('agent.maskingTable', SESSION)
    expect(after).toEqual({ ok: true, value: { values: { [keyPlaceholder]: KEY, [emailPlaceholder]: EMAIL } } })
    expect(after).toEqual(before)
  })

  it('answers no values for a Session without a table, nor for the same id of another Vendor', async () => {
    const b = await bench(new MaskingStore(file))
    expect(await b.window('agent.maskingTable', { vendor: 'claude', id: 'another-session' })).toEqual({ ok: true, value: { values: {} } })
    expect(await b.window('agent.maskingTable', { vendor: 'codex', id: SESSION.id })).toEqual({ ok: true, value: { values: {} } })
  })
})

describe('the input field of worfy-prompt-privacy ticket 06', () => {
  const FIELD_CHANNELS = [agentMaskingInput, agentMaskPaste, agentMaskPiece, agentMaskAlways, agentMaskPreview, agentMaskReview]
  const inputs: Record<string, unknown> = {
    'agent.maskingInput': { sessionId: SESSION.id },
    'agent.maskPaste': { sessionId: SESSION.id, text: `token ${KEY}` },
    'agent.maskPiece': { sessionId: SESSION.id, value: 'Nightjar' },
    'agent.maskAlways': { sessionId: SESSION.id, placeholder: '‹API_KEY_1›' },
    'agent.maskPreview': { sessionId: SESSION.id, text: 'see ‹API_KEY_1›', masking: { reveal: ['‹API_KEY_1›'] } },
    'agent.maskReview': { sessionId: SESSION.id, text: `token ${KEY}`, categories: ['secrets'] },
  }

  it('masks a paste into the table and answers its values to a window of this Machine', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    expect(await b.window('agent.maskPaste', { sessionId: SESSION.id, text: `token ${KEY}` })).toEqual({ ok: true, value: { text: `token ${keyPlaceholder}` } })
    expect(await b.window('agent.maskingInput', { sessionId: SESSION.id })).toEqual({
      ok: true,
      value: { settings: { level: 'secrets', mode: 'mask' }, values: { [keyPlaceholder]: KEY, [emailPlaceholder]: EMAIL } },
    })
  })

  it('answers the review of a long paste to a window of this Machine and writes nothing into the table (ticket 07)', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    const before = await b.window('agent.maskingInput', { sessionId: SESSION.id })
    const text = `token ${KEY} for ${EMAIL}`
    const key = { start: 6, end: 6 + KEY.length }
    expect(await b.window('agent.maskReview', { sessionId: SESSION.id, text, categories: ['secrets'] })).toEqual({
      ok: true,
      value: {
        found: [
          { ...key, category: 'secrets' },
          { start: text.indexOf(EMAIL), end: text.length, category: 'contacts' },
        ],
        planned: [{ ...key, category: 'secrets', placeholder: keyPlaceholder }],
      },
    })
    expect(await b.window('agent.maskingInput', { sessionId: SESSION.id })).toEqual(before)
  })

  it('has local channels only: the link adapter never registers them, refuses them by name, and the handlers refuse a client without a window', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    const linkedClient = b.peer.projectClient
    for (const channel of FIELD_CHANNELS) {
      expect(channel.access).toBe('local')
      expect(b.adapter.channels()).not.toContain(channel.name)
      const answer = await b.linked(channel.name, inputs[channel.name])
      expect(answer).toEqual({ ok: false, error: notOpenRefusal(channel.name) })
      const direct = await b.windowListener(channel.name)({ senderFrame: { url: WINDOW_URL }, sender: linkedClient } as unknown as IpcMainInvokeEvent, inputs[channel.name])
      expect(direct.ok).toBe(false)
      expect(leaks([answer, direct])).toEqual([])
    }
  })

  it('takes Send as is from a window of this Machine, and refuses it to a Linked machine', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    const message = { sessionId: SESSION.id, text: `deploy with ${keyPlaceholder}`, masking: { reveal: [keyPlaceholder] } }
    expect((await b.window('agent.send', message)).ok).toBe(true)
    expect(sentToSession).toEqual([{ text: message.text, choice: { reveal: [keyPlaceholder] } }])
    const linked = await b.linked('agent.send', message)
    expect(linked).toEqual({ ok: false, error: expect.stringContaining(MASKING_STAYS_HERE) })
    expect(sentToSession).toHaveLength(1)
    // A Linked machine's message without choices goes as before.
    expect((await b.linked('agent.send', { sessionId: SESSION.id, text: 'hello' })).ok).toBe(true)
    expect(sentToSession[1]).toEqual({ text: 'hello', choice: {} })
  })
})

describe('the history of a Session read from the agent’s own transcript (worfy-prompt-privacy ticket 10)', () => {
  /** A key no one masked: the agent read it with a tool. Put together at run time, as KEY is. */
  const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
  const CODEX: MaskedSession = { vendor: 'codex', id: '7e1d2c3b-4a59-4687-9876-a5b4c3d2e1f0' }
  const AGENT = 'a1b2c3'
  /** A Session of the Project whose transcript holds only Binding signals. */
  const BOUND = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'
  const at = '2026-12-01T00:00:00.000Z'
  const line = (record: object): string => JSON.stringify({ timestamp: at, cwd: repo, gitBranch: 'main', isSidechain: false, sessionId: SESSION.id, ...record })
  const userSays = (uuid: string, content: unknown): string => line({ type: 'user', uuid, message: { role: 'user', content } })
  const agentSays = (uuid: string, content: unknown[]): string => line({ type: 'assistant', uuid, message: { id: `msg-${uuid}`, role: 'assistant', model: 'claude', content } })
  /**
   * What the model got: KEY opened by Send as is, TOKEN in the output of a tool, EMAIL in the agent's answer; the
   * Agent tool's result, which `claudeHome.subagents` reads, holds TOKEN and EMAIL too.
   */
  const records = (): string =>
    [
      userSays('u1', `deploy with ${KEY}`),
      agentSays('a1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'cat .env' } }]),
      userSays('u2', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: `GITHUB_TOKEN=${TOKEN}` }]),
      agentSays('a3', [{ type: 'tool_use', id: 'toolu_2', name: 'Agent', input: { description: 'check the deploy', subagent_type: 'general-purpose', prompt: 'check it' } }]),
      userSays('u3', [{ type: 'tool_result', tool_use_id: 'toolu_2', content: `Checked: ${TOKEN} works, mailed ${EMAIL}` }]),
      agentSays('a2', [{ type: 'text', text: `Deployed; the report went to ${EMAIL}.` }]),
    ].join('\n') + '\n'
  /** The Subagent tree Codex gives for its thread: the same values in a description and a summary. */
  const codexTree: SubagentInfo[] = [
    {
      id: 'call_7',
      agentId: 'thread-7',
      toolUseId: 'call_7',
      parentAgentId: null,
      name: null,
      subagentType: 'worker',
      model: null,
      description: `deploy with ${KEY}`,
      status: 'done',
      background: false,
      startedAt: 1,
      durationMs: 1,
      summary: `mailed ${EMAIL}`,
      verdict: null,
      depth: 1,
      transcript: false,
      children: [],
    },
  ]
  const codexSubagents: CodexSubagents = { tree: async (_root, id) => (id === CODEX.id ? codexTree : null) }
  /** A thread of Codex, as the Codex driver reads it: the same values. */
  const codexEvents = (): AgentEvent[] => [
    prompt(`deploy with ${KEY}`),
    { type: 'tool_result', toolUseId: 'call_1', content: `GITHUB_TOKEN=${TOKEN}`, isError: false, parentToolUseId: null },
    says(`Deployed; the report went to ${EMAIL}.`),
  ]
  const codex: CodexSessions = {
    sessions: () => ({
      sessions: [{ sessionId: CODEX.id, title: `deploy with ${KEY}`, size: 1, modifiedAt: 1, live: false, vendor: 'codex' }],
      available: true,
      loading: false,
    }),
    settled: async () => [],
    transcript: async (_root, id) => (id === CODEX.id ? codexEvents() : null),
    cached: () => [{ id: CODEX.id, cwd: repo, title: `deploy with ${KEY}`, updatedAt: 1, origin: 'worfy' }],
  }

  /** The Binding signals of the Codex thread, as its history gives them: TOKEN in the claim's command, KEY in a skill's arguments. */
  const codexBinding: VendorBindingSignals = {
    session: async (_root, id) =>
      id === CODEX.id
        ? { ...EMPTY_AGENT_SIGNALS, claim: { epic: 'demo-epic', num: 4, command: `GITHUB_TOKEN=${TOKEN} ticket claim demo-epic 04` }, skill: { name: 'epic-wave', args: `demo-epic with ${KEY}` } }
        : null,
  }

  /** Every real value a Linked machine must not get, of those `values` hold. */
  const realIn = (values: readonly unknown[]): string[] => {
    const text = JSON.stringify(values)
    return [KEY, EMAIL, TOKEN].filter((value) => text.includes(value))
  }

  /** `withCodex: false` — a Project without Codex, as most are: the answer of `claudeHome.sessions` has no Codex part. */
  async function history({ withCodex = true }: { withCodex?: boolean } = {}) {
    const home = join(root, 'claude-home')
    const folder = join(home, 'projects', projectDirName(repo))
    mkdirSync(join(folder, SESSION.id, 'subagents'), { recursive: true })
    mkdirSync(join(home, 'sessions'), { recursive: true })
    writeFileSync(join(folder, `${SESSION.id}.jsonl`), records())
    writeFileSync(join(folder, SESSION.id, 'subagents', `agent-${AGENT}.jsonl`), records())
    // The Codex thread's table holds KEY and EMAIL too: Send as is opened them there.
    const store = new MaskingStore(file)
    const table = store.table(CODEX)
    table.placeholderFor('API_KEY', KEY)
    table.placeholderFor('EMAIL', EMAIL)
    store.saveTable(CODEX, table)

    const registry = new ClaudeHomeRegistry({ home, listWorktrees: async () => [repo], isAlive: async () => false })
    const subscriptions = new ClaudeHomeSubscriptions(registry, new Set())
    const push = new PushScheduler()
    const masking = async () => ({ settings: () => ({ level: 'secrets' as const }), store })
    const handlers = new Map<string, Listener>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener as Listener) }
    await registerIpc(ipc, {
      modules: {
        './claude-home.ts': async () =>
          claudeHomeHandlers(registry, subscriptions, undefined, () => [{ path: repo }], undefined, undefined, withCodex ? codex : NO_CODEX_SESSIONS, codexSubagents, push, masking),
        './bindings.ts': async () => bindingsHandlers(() => ({}) as BindingStore, () => registry, undefined, () => [{ path: repo }], () => [codexBinding], push, masking),
      },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    })
    /** What each client heard: the pushes of its subscriptions. */
    const heard = new Map<string | number, { channel: string; payload: unknown }[]>()
    const client = (id: string | number): Client => {
      heard.set(id, [])
      return { id, send: (channel: string, payload: unknown) => void heard.get(id)?.push({ channel, payload }), isDestroyed: () => false, once: () => undefined } as unknown as Client
    }
    const call =
      (sender: Client) =>
      async (channel: string, input: unknown): Promise<unknown> => {
        const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
        if (listener === undefined) throw new Error(`no handler for ${channel}`)
        const answer = await listener({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)
        if (!answer.ok) throw new Error(`${channel}: ${answer.error}`)
        return answer.value
      }
    const LINKED = 'link:alpha-machine/1'
    return {
      store,
      folder,
      push,
      linked: call(client(LINKED)),
      window: call(client(7)),
      /** The pushes of `channel` the Linked machine heard. */
      linkedHeard: (channel: string) => (heard.get(LINKED) ?? []).filter((each) => each.channel === IPC_CHANNEL_PREFIX + channel).map((each) => each.payload),
      close: async () => {
        push.dispose()
        await subscriptions.closeAll()
      },
    }
  }

  /** The placeholder of `value` in the table of `session`, as the store keeps it now. */
  const placeholderOf = (store: MaskingStore, session: MaskedSession, value: string): string =>
    Object.entries(store.table(session).snapshot().values).find(([, real]) => real === value)?.[0] ?? `no placeholder of ${value.slice(0, 3)}…`

  it('gives a Linked machine the transcript with placeholders only — the table’s, and a new one for the key in a tool’s result — and a window the records as they are', async () => {
    const h = await history()
    try {
      const reads = [
        { projectRoot: repo, sessionId: SESSION.id },
        { projectRoot: repo, sessionId: SESSION.id, back: { bytes: 64 * 1024 } },
      ]
      for (const read of reads) {
        const linked = (await h.linked('claudeHome.transcript', read)) as { events: AgentEvent[]; offsets: number[] }
        expect(realIn([linked])).toEqual([])
        expect(JSON.stringify(linked)).toContain(keyPlaceholder)
        expect(JSON.stringify(linked)).toContain(emailPlaceholder)
        // The key no one masked was found by the Project's detectors and went into the Session's table.
        expect(JSON.stringify(linked)).toContain(placeholderOf(h.store, SESSION, TOKEN))
        // The same events, in the same places: only their texts changed.
        const window = (await h.window('claudeHome.transcript', read)) as typeof linked
        expect(linked.offsets).toEqual(window.offsets)
        expect(linked.events.map((event) => event.type)).toEqual(window.events.map((event) => event.type))
        expect(realIn([window])).toEqual([KEY, EMAIL, TOKEN])
      }
      const subagent = { projectRoot: repo, sessionId: SESSION.id, agentId: AGENT }
      const linked = await h.linked('claudeHome.subagentTranscript', subagent)
      expect(realIn([linked])).toEqual([])
      expect(JSON.stringify(linked)).toContain(keyPlaceholder)
      expect(realIn([await h.window('claudeHome.subagentTranscript', subagent)])).toEqual([KEY, EMAIL, TOKEN])
    } finally {
      await h.close()
    }
  })

  it('does the same for a Codex thread, by the thread’s own table', async () => {
    const h = await history()
    try {
      // The list of the Project's Codex Sessions names the thread first, as the window's would.
      await h.window('claudeHome.sessions', { projectRoot: repo })
      const read = { projectRoot: repo, sessionId: CODEX.id }
      const linked = await h.linked('claudeHome.transcript', read)
      expect(realIn([linked])).toEqual([])
      expect(JSON.stringify(linked)).toContain(placeholderOf(h.store, CODEX, KEY))
      expect(JSON.stringify(linked)).toContain(placeholderOf(h.store, CODEX, TOKEN))
      expect(realIn([await h.window('claudeHome.transcript', read)])).toEqual([KEY, EMAIL, TOKEN])
    } finally {
      await h.close()
    }
  })

  it('gives a Linked machine no real value in the search’s snippet, a Session’s title or the count of Find, and no answer that tells a value is there', async () => {
    const h = await history()
    try {
      const sessions = (await h.linked('claudeHome.sessions', { projectRoot: repo })) as { history: { sessionId: string; title?: string }[] }
      expect(sessions.history.map((session) => session.sessionId).sort()).toEqual([SESSION.id, CODEX.id].sort())
      expect(realIn([sessions])).toEqual([])
      expect(sessions.history.find((session) => session.sessionId === SESSION.id)?.title).toBe(`deploy with ${keyPlaceholder}`)
      expect(realIn([await h.window('claudeHome.sessions', { projectRoot: repo })])).toEqual([KEY])

      const found = (await h.linked('claudeHome.search', { projectRoot: repo, query: 'deploy with' })) as { hits: { sessionId: string; snippet: string }[] }
      expect(found.hits.map((hit) => hit.sessionId).sort()).toEqual([SESSION.id, CODEX.id].sort())
      expect(realIn([found])).toEqual([])
      expect(found.hits.find((hit) => hit.sessionId === SESSION.id)?.snippet).toBe(`deploy with ${keyPlaceholder}`)
      expect(realIn([await h.window('claudeHome.search', { projectRoot: repo, query: 'deploy with' })])).toEqual([KEY])
      // A piece of a real value finds nothing for a Linked machine; a window finds both Sessions by it.
      const piece = KEY.slice(0, 20)
      expect(await h.linked('claudeHome.search', { projectRoot: repo, query: piece })).toEqual({ hits: [], limited: false })
      expect(((await h.window('claudeHome.search', { projectRoot: repo, query: piece })) as { hits: unknown[] }).hits).toHaveLength(2)

      // Find counts what the Session view searches: the messages, not a tool's result.
      for (const query of [piece, EMAIL]) {
        const find = { projectRoot: repo, sessionId: SESSION.id, query, before: 1_000_000 }
        expect(await h.linked('claudeHome.transcriptFind', find)).toEqual({ found: true, hits: [], total: 0, skipped: 0 })
        expect(((await h.window('claudeHome.transcriptFind', find)) as { total: number }).total).toBe(1)
        expect(await h.linked('claudeHome.transcriptFind', { ...find, agentId: AGENT })).toEqual({ found: true, hits: [], total: 0, skipped: 0 })
      }
    } finally {
      await h.close()
    }
  })

  it('masks the titles of a Project without Codex too', async () => {
    const h = await history({ withCodex: false })
    try {
      const sessions = (await h.linked('claudeHome.sessions', { projectRoot: repo })) as { history: { sessionId: string; title?: string }[] }
      expect(sessions.history.map((session) => session.title)).toEqual([`deploy with ${keyPlaceholder}`])
      expect(realIn([await h.window('claudeHome.sessions', { projectRoot: repo })])).toEqual([KEY])
    } finally {
      await h.close()
    }
  })

  it('gives a Linked machine the Subagents of a Session — the Agent tool’s result, a Subagent’s answer, a Codex tree — masked, asked and pushed, and a window as they are', async () => {
    const h = await history()
    try {
      const claude = { projectRoot: repo, sessionId: SESSION.id }
      // A task-notification's status is text a person could type too.
      appendFileSync(
        join(h.folder, `${SESSION.id}.jsonl`),
        `${userSays('u5', `<task-notification><task-id>${AGENT}</task-id><tool-use-id>toolu_2</tool-use-id><status>failed at ${TOKEN}</status><summary>done</summary></task-notification>`)}\n`,
      )
      expect(JSON.stringify(await h.window('claudeHome.subagents', claude))).toContain(`failed at ${TOKEN}`)
      expect(JSON.stringify(await h.window('claudeHome.transcript', claude))).toContain(`failed at ${TOKEN}`)
      expect(JSON.stringify(await h.linked('claudeHome.transcript', claude))).toContain(`failed at ${placeholderOf(h.store, SESSION, TOKEN)}`)
      const asked = await h.linked('claudeHome.subagents', claude)
      expect(JSON.stringify(asked)).toContain(`failed at ${placeholderOf(h.store, SESSION, TOKEN)}`)
      expect(realIn([asked])).toEqual([])
      expect(JSON.stringify(asked)).toContain(emailPlaceholder)
      expect(JSON.stringify(asked)).toContain(placeholderOf(h.store, SESSION, TOKEN))
      expect(realIn([await h.window('claudeHome.subagents', claude)])).toEqual([EMAIL, TOKEN])

      const pushed = await h.linked('claudeHome.watchSubagents', claude)
      expect(realIn([pushed])).toEqual([])
      expect(JSON.stringify(pushed)).toContain(emailPlaceholder)
      // A later push, after the Subagent wrote a new answer, is masked the same way.
      appendFileSync(join(h.folder, SESSION.id, 'subagents', `agent-${AGENT}.jsonl`), `${agentSays('a9', [{ type: 'text', text: `Mailed ${EMAIL} again with ${TOKEN}.` }])}\n`)
      touchSession(h.push, SESSION.id)
      await vi.waitFor(() => expect(JSON.stringify(h.linkedHeard('claudeHome.subagentsPushed'))).toContain('again with'))
      expect(realIn(h.linkedHeard('claudeHome.subagentsPushed'))).toEqual([])
      expect(JSON.stringify(h.linkedHeard('claudeHome.subagentsPushed'))).toContain(`Mailed ${emailPlaceholder} again`)
      await h.linked('claudeHome.unwatchSubagents', claude)

      // The list of the Project's Codex Sessions names the thread first, as the window's would.
      await h.window('claudeHome.sessions', { projectRoot: repo })
      const codexAsk = { projectRoot: repo, sessionId: CODEX.id }
      const tree = await h.linked('claudeHome.subagents', codexAsk)
      expect(realIn([tree])).toEqual([])
      expect(JSON.stringify(tree)).toContain(placeholderOf(h.store, CODEX, KEY))
      expect(JSON.stringify(tree)).toContain(placeholderOf(h.store, CODEX, EMAIL))
      // The fields that name or link a Subagent stay as they are.
      expect((tree as { tree: SubagentInfo[] }).tree[0]).toMatchObject({ id: 'call_7', agentId: 'thread-7', subagentType: 'worker', status: 'done' })
      expect(realIn([await h.window('claudeHome.subagents', codexAsk)])).toEqual([KEY, EMAIL])
    } finally {
      await h.close()
    }
  })

  /** A short value masked by hand: its placeholder is longer than the value. */
  const PIECE = 'Vq9'
  /** A text whose every placeholder is whole: none was cut in two. */
  const WHOLE = /^(?:[^‹›]|‹[A-Z][A-Z_]*_\d+›)*$/u
  const pieceIn = (store: MaskingStore, session: MaskedSession): void => {
    const table = store.table(session)
    table.placeholderFor('SECRET', PIECE)
    store.saveTable(session, table)
  }

  it('cuts a Subagent text that masking made longer to its limit, never inside a placeholder, so a Linked machine still gets the tree', async () => {
    const h = await history()
    const description = codexTree[0]?.description ?? null
    try {
      pieceIn(h.store, SESSION)
      pieceIn(h.store, CODEX)
      // The Agent tool's result is cut to 4000 characters, a Codex tree's description to 160.
      appendFileSync(
        join(h.folder, `${SESSION.id}.jsonl`),
        [
          agentSays('a4', [{ type: 'tool_use', id: 'toolu_4', name: 'Agent', input: { description: 'long check', subagent_type: 'general-purpose', prompt: 'check' } }]),
          userSays('u4', [{ type: 'tool_result', tool_use_id: 'toolu_4', content: `${PIECE} `.repeat(1200) }]),
        ].join('\n') + '\n',
      )
      if (codexTree[0] !== undefined) codexTree[0].description = `${PIECE} `.repeat(125)

      // A Subagent's last answer up to 4000, its meta's description and name up to 500, a workflow agent's result up
      // to 4000, and the end of a task — its status and summary up to 500, its result up to 4000.
      const short = `${PIECE} `.repeat(125)
      const long = `${PIECE} `.repeat(1000)
      const subagents = join(h.folder, SESSION.id, 'subagents')
      writeFileSync(join(subagents, 'agent-long1.jsonl'), `${agentSays('l1', [{ type: 'text', text: long }])}\n`)
      writeFileSync(join(subagents, 'agent-long1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: short, name: short }))
      mkdirSync(join(subagents, 'workflows', 'wf_cut1'), { recursive: true })
      writeFileSync(join(subagents, 'workflows', 'wf_cut1', 'journal.jsonl'), `${JSON.stringify({ type: 'result', agentId: 'wlong1', result: long })}\n`)
      appendFileSync(
        join(h.folder, `${SESSION.id}.jsonl`),
        `${userSays('u6', `<task-notification><task-id>long1</task-id><tool-use-id>toolu_4</tool-use-id><status>${short}</status><summary>${short}</summary><result>${long}</result></task-notification>`)}\n`,
      )

      type Answer = {
        signals: { kind: string; toolUseId?: string; agentId?: string; text?: string; status?: string; summary?: string; result?: string }[]
        files: { agentId: string; finalText: string | null; meta: { description?: string; name?: string } | null; workflow: { result: string | null } | null }[]
      }
      const asked = (await h.linked('claudeHome.subagents', { projectRoot: repo, sessionId: SESSION.id })) as Answer
      /** `text` is cut to `limit`, just before a placeholder, and keeps none of the hidden piece. */
      const fits = (text: string | null | undefined, limit: number): void => {
        expect(text?.length).toBeGreaterThan(limit - 12)
        expect(text?.length).toBeLessThanOrEqual(limit)
        expect(text).toMatch(WHOLE)
        expect(text).not.toContain(PIECE)
      }
      fits(asked.signals.find((signal) => signal.kind === 'result' && signal.toolUseId === 'toolu_4')?.text, 4000)
      const finished = asked.signals.find((signal) => signal.kind === 'finished' && signal.agentId === 'long1')
      fits(finished?.status, 500)
      fits(finished?.summary, 500)
      fits(finished?.result, 4000)
      const file = asked.files.find((each) => each.agentId === 'long1')
      fits(file?.finalText, 4000)
      fits(file?.meta?.description, 500)
      fits(file?.meta?.name, 500)
      fits(asked.files.find((each) => each.agentId === 'wlong1')?.workflow?.result, 4000)

      await h.window('claudeHome.sessions', { projectRoot: repo })
      const tree = (await h.linked('claudeHome.subagents', { projectRoot: repo, sessionId: CODEX.id })) as { tree: SubagentInfo[] }
      // A Codex tree's description is a first line read whole, cut as summaryLine cuts it: to 160, its last character `…`.
      const cut = tree.tree[0]?.description ?? ''
      expect(cut).toMatch(/…$/u)
      fits(cut.slice(0, -1), 159)
    } finally {
      if (codexTree[0] !== undefined) codexTree[0].description = description
      await h.close()
    }
  })

  it('gives a Linked machine the Binding signals — a `ticket claim` command, a skill’s arguments — masked, asked and pushed, and cut to their limits', async () => {
    const h = await history()
    try {
      const bound: MaskedSession = { vendor: 'claude', id: BOUND }
      pieceIn(h.store, bound)
      const command = `GITHUB_TOKEN=${TOKEN} ticket claim demo-epic 03 && echo ${`${PIECE} `.repeat(150)}`
      writeFileSync(
        join(h.folder, `${BOUND}.jsonl`),
        [
          agentSays('b1', [{ type: 'tool_use', id: 'toolu_b1', name: 'Bash', input: { command } }]),
          agentSays('b2', [{ type: 'tool_use', id: 'toolu_b2', name: 'Skill', input: { skill: 'worfy:epic-wave', args: `demo-epic with ${KEY}` } }]),
        ].join('\n') + '\n',
      )
      const ask = { projectRoot: repo, sessionId: BOUND }
      type Signals = { session: { claim: { epic: string; num: number; command: string } | null; skill: { name: string; args: string } | null } }
      const asked = (await h.linked('bindings.signals', ask)) as Signals
      expect(realIn([asked])).toEqual([])
      expect(asked.session.claim).toMatchObject({ epic: 'demo-epic', num: 3 })
      expect(asked.session.claim?.command).toContain(placeholderOf(h.store, bound, TOKEN))
      expect(asked.session.claim?.command.length).toBeLessThanOrEqual(500)
      expect(asked.session.claim?.command).toMatch(WHOLE)
      expect(asked.session.claim?.command).not.toContain(PIECE)
      expect(asked.session.skill).toEqual({ name: 'epic-wave', args: `demo-epic with ${placeholderOf(h.store, bound, KEY)}` })
      const window = (await h.window('bindings.signals', ask)) as Signals
      expect(realIn([window])).toEqual([KEY, TOKEN])
      expect(window.session.claim?.command).toContain(PIECE)

      const pushed = await h.linked('bindings.watchSignals', ask)
      expect(realIn([pushed])).toEqual([])
      expect(JSON.stringify(pushed)).toContain(placeholderOf(h.store, bound, KEY))
      // A later push, after a new skill call, is masked the same way.
      appendFileSync(join(h.folder, `${BOUND}.jsonl`), `${agentSays('b3', [{ type: 'tool_use', id: 'toolu_b3', name: 'Skill', input: { skill: 'worfy:epic-wave', args: `demo-epic again ${TOKEN}` } }])}\n`)
      touchSession(h.push, BOUND)
      await vi.waitFor(() => expect(JSON.stringify(h.linkedHeard('bindings.signalsPushed'))).toContain('demo-epic again'))
      expect(realIn(h.linkedHeard('bindings.signalsPushed'))).toEqual([])
      expect(JSON.stringify(h.linkedHeard('bindings.signalsPushed'))).toContain(`demo-epic again ${placeholderOf(h.store, bound, TOKEN)}`)
      await h.linked('bindings.unwatchSignals', ask)

      // A Codex thread has no Claude transcript: its signals come from its history, masked by the thread's own table.
      const codexAsk = { projectRoot: repo, sessionId: CODEX.id }
      const codexSignals = (await h.linked('bindings.signals', codexAsk)) as Signals
      expect(realIn([codexSignals])).toEqual([])
      expect(codexSignals.session.claim).toEqual({ epic: 'demo-epic', num: 4, command: `GITHUB_TOKEN=${placeholderOf(h.store, CODEX, TOKEN)} ticket claim demo-epic 04` })
      expect(codexSignals.session.skill).toEqual({ name: 'epic-wave', args: `demo-epic with ${placeholderOf(h.store, CODEX, KEY)}` })
      expect(realIn([await h.window('bindings.signals', codexAsk)])).toEqual([KEY, TOKEN])
    } finally {
      await h.close()
    }
  })

  /** A value hidden by hand in the Session's table: no detector knows it, nor any piece of it. */
  const HAND = 'Zr7pLm4qWx'
  /** `head`, then filler, then `value` from 5 characters before `limit`: a cut at the limit would split `value`. */
  const across = (head: string, limit: number, value: string): string => `${head}${'.'.repeat(limit - 5 - head.length)}${value} and on`
  /** The values of which `answer` holds the first 5 characters. */
  const pieces = (answer: unknown): string[] => [TOKEN, HAND].filter((value) => JSON.stringify(answer).includes(value.slice(0, 5)))

  it('masks a text before it is cut to its limit: a value across the cut leaves no piece of it for a Linked machine, and a window still gets the text cut to the limit', async () => {
    const h = await history()
    try {
      const bound: MaskedSession = { vendor: 'claude', id: BOUND }
      for (const session of [SESSION, bound]) {
        const table = h.store.table(session)
        table.placeholderFor('SECRET', HAND)
        h.store.saveTable(session, table)
      }
      // The Agent tool's result is cut at 4000, its description at 500, a Subagent's last answer at 4000 and a task's summary at 500.
      appendFileSync(
        join(h.folder, `${SESSION.id}.jsonl`),
        [
          agentSays('x1', [{ type: 'tool_use', id: 'toolu_x1', name: 'Agent', input: { description: across('', 500, HAND), subagent_type: 'general-purpose', prompt: 'check' } }]),
          userSays('x2', [{ type: 'tool_result', tool_use_id: 'toolu_x1', content: across('', 4000, TOKEN) }]),
          userSays('x3', `<task-notification><task-id>x1</task-id><tool-use-id>toolu_x1</tool-use-id><status>completed</status><summary>${across('', 500, TOKEN)}</summary></task-notification>`),
        ].join('\n') + '\n',
      )
      writeFileSync(join(h.folder, SESSION.id, 'subagents', 'agent-x1.jsonl'), `${agentSays('x4', [{ type: 'text', text: across('', 4000, HAND) }])}\n`)
      // The claim's command is cut at 500, a skill's arguments at 1000.
      writeFileSync(
        join(h.folder, `${BOUND}.jsonl`),
        [
          agentSays('x5', [{ type: 'tool_use', id: 'toolu_x5', name: 'Bash', input: { command: across('ticket claim demo-epic 03 && echo ', 500, TOKEN) } }]),
          agentSays('x6', [{ type: 'tool_use', id: 'toolu_x6', name: 'Skill', input: { skill: 'worfy:epic-wave', args: across('demo-epic ', 1000, HAND) } }]),
        ].join('\n') + '\n',
      )
      const claude = { projectRoot: repo, sessionId: SESSION.id }
      const ask = { projectRoot: repo, sessionId: BOUND }

      expect(pieces(await h.linked('claudeHome.subagents', claude))).toEqual([])
      expect(pieces(await h.linked('claudeHome.watchSubagents', claude))).toEqual([])
      await h.linked('claudeHome.unwatchSubagents', claude)
      const signals = (await h.linked('bindings.signals', ask)) as { session: { claim: { command: string } | null; skill: { args: string } | null } }
      expect(pieces(signals)).toEqual([])
      expect(signals.session.claim?.command).toMatch(/^ticket claim demo-epic 03 && echo \.+$/)
      expect(pieces(await h.linked('bindings.watchSignals', ask))).toEqual([])
      await h.linked('bindings.unwatchSignals', ask)

      // This Machine's window reads the real text, cut to the same limits.
      const window = (await h.window('claudeHome.subagents', claude)) as { signals: { kind: string; toolUseId?: string; text?: string; description?: string | null }[]; files: { agentId: string; finalText: string | null }[] }
      expect(window.signals.find((signal) => signal.kind === 'result' && signal.toolUseId === 'toolu_x1')?.text).toHaveLength(4000)
      expect(window.signals.find((signal) => signal.kind === 'call' && signal.toolUseId === 'toolu_x1')?.description).toHaveLength(500)
      expect(window.files.find((file) => file.agentId === 'x1')?.finalText).toHaveLength(4000)
      const windowSignals = (await h.window('bindings.signals', ask)) as { session: { claim: { command: string } | null; skill: { args: string } | null } }
      expect(windowSignals.session.claim?.command).toHaveLength(500)
      expect(windowSignals.session.skill?.args).toHaveLength(1000)
    } finally {
      await h.close()
    }
  })

  it('takes a Codex tree’s first lines after masking: a value whose spelling the line’s cleaning would change, or that spans two lines, leaves no piece of it', async () => {
    const h = await history()
    const before = [...codexTree]
    try {
      /** Hidden by hand in the thread's table: a value with `_` at both ends, and one over two lines. */
      const UNDER = '_Wb5nQx8_'
      const SPLIT = 'Mf3kTr\nYp6wLd'
      const table = h.store.table(CODEX)
      table.placeholderFor('SECRET', UNDER)
      table.placeholderFor('SECRET', SPLIT)
      h.store.saveTable(CODEX, table)
      // The tree as the Codex part reads it (codexSubagentTree): a Subagent whose task starts with UNDER and whose answer starts with SPLIT.
      const child = 'thread-9'
      const spawn = { parent_thread_id: CODEX.id, depth: 1, agent_path: null, agent_nickname: 'Ada', agent_role: 'explorer' }
      const sub = { id: child, parentThreadId: CODEX.id, preview: `${UNDER} check the deploy`, status: { type: 'idle' }, createdAt: 1, updatedAt: 2, turns: [], agentNickname: 'Ada', agentRole: 'explorer', model: null, source: { subAgent: { thread_spawn: spawn } } } as unknown as Thread
      const wait = { type: 'collabAgentToolCall', id: 'call_wait', tool: 'wait', status: 'completed', senderThreadId: CODEX.id, receiverThreadIds: [child], prompt: null, model: null, reasoningEffort: null, agentsStates: { [child]: { status: 'completed', message: `${SPLIT} is the key\nmore` } }, startedAtMs: 3000, completedAtMs: 9000 } as unknown as ThreadItem
      const top = { id: CODEX.id, parentThreadId: null, preview: '', status: { type: 'idle' }, createdAt: 1, updatedAt: 2, source: 'vscode', turns: [{ id: 'turn_1', items: [wait], status: 'completed', startedAt: 1, completedAt: null, durationMs: null }] } as unknown as Thread
      codexTree.splice(0, codexTree.length, ...codexSubagentTree(top, [top, sub], new Map()))

      await h.window('claudeHome.sessions', { projectRoot: repo })
      const ask = { projectRoot: repo, sessionId: CODEX.id }
      const linked = (await h.linked('claudeHome.subagents', ask)) as { tree: SubagentInfo[] }
      expect(['Wb5nQx8', 'Mf3kTr', 'Yp6wLd'].filter((piece) => JSON.stringify(linked).includes(piece))).toEqual([])
      expect(linked.tree[0]).toMatchObject({ description: `${placeholderOf(h.store, CODEX, UNDER)} check the deploy`, summary: `${placeholderOf(h.store, CODEX, SPLIT)} is the key` })
      // A window reads the lines as the tree shows them.
      const window = (await h.window('claudeHome.subagents', ask)) as { tree: SubagentInfo[] }
      expect(window.tree[0]).toMatchObject({ description: 'Wb5nQx8_ check the deploy', summary: 'Mf3kTr' })
    } finally {
      codexTree.splice(0, codexTree.length, ...before)
      await h.close()
    }
  })

  it('cuts a Session’s title after masking: a value across the cut leaves no piece of it in the history or the search, and a window gets the title cut as before', async () => {
    const h = await history()
    try {
      const titled = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b'
      // The title is the first prompt, cut at 200 characters (199 and `…`).
      writeFileSync(join(h.folder, `${titled}.jsonl`), `${userSays('t1', across('zebra-quartz ', 199, TOKEN))}\n`)
      type Titles = { history: { sessionId: string; title?: string }[] }
      const sessions = (await h.linked('claudeHome.sessions', { projectRoot: repo })) as Titles
      const title = sessions.history.find((session) => session.sessionId === titled)?.title ?? ''
      expect(title).toMatch(/^zebra-quartz \.+…$/u)
      expect(pieces(sessions)).toEqual([])
      const found = (await h.linked('claudeHome.search', { projectRoot: repo, query: 'zebra-quartz' })) as { hits: { sessionId: string; title?: string }[] }
      expect(found.hits.map((hit) => hit.sessionId)).toEqual([titled])
      expect(pieces(found)).toEqual([])

      const window = (await h.window('claudeHome.sessions', { projectRoot: repo })) as Titles
      expect(window.history.find((session) => session.sessionId === titled)?.title).toBe(`${across('zebra-quartz ', 199, TOKEN).slice(0, 199)}…`)
      const windowFound = (await h.window('claudeHome.search', { projectRoot: repo, query: 'zebra-quartz' })) as { hits: { title?: string }[] }
      expect(windowFound.hits[0]?.title).toHaveLength(200)
    } finally {
      await h.close()
    }
  })
})
