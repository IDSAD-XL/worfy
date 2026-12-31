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
// What a live Session sends (audit-2026-12-21 ticket 11): its events, side answers, open requests, queue and MCP servers
// hold what the agent read itself. The Linked machine gets each masked as the history is; the window gets it as it is.
//
// The real agent handlers run over a stand-in Session registry (no Claude Code, no Codex), a store in a temporary
// folder, and a link peer without a network: what the adapter would send over the connection is kept here.
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventSink, SessionRegistry } from '../../src/main/agent/session'
import type { SendOptions } from '../../src/main/agent/session/run'
import { notStartedText, PermissionGate } from '../../src/main/agent/permissions'
import { MODEL_LINE, NOT_SHOWN, SessionMasker } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import type { Client } from '../../src/main/clients'
import { agentHandlers, MASKING_STAYS_HERE } from '../../src/main/ipc/agent'
import { bindingsHandlers, type VendorBindingSignals } from '../../src/main/ipc/bindings'
import type { BindingStore } from '../../src/main/layout/bindings'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { claudeCanUseTool } from '../../src/main/vendors/claude/session'
import { NO_CODEX_SESSIONS, type CodexSessions } from '../../src/main/vendors/codex/sessions-on-canvas'
import { approvalAsk, mcpToolAsk, type CodexApprovalRequest, type McpElicitation } from '../../src/main/vendors/codex/approvals'
import { toolResult } from '../../src/main/vendors/codex/items'
import { codexSubagentTree, type CodexSubagents } from '../../src/main/vendors/codex/subagents'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import type { PermissionAsk } from '../../src/main/vendors/session'
import { mcpInputNotice, quotingNotice, shownNotice } from '../../src/shared/agent/quoting-notices'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { visibleLines } from '../../src/shared/visible'
import { APP_URL, INDEX_HTML } from '../app-url'
import { createLinkIpc, LinkPeer, notOpenRefusal, type LinkIpcAdapter } from '../../src/main/link/ipc-adapter'
import { MaskingStore, maskingFile, type MaskedSession } from '../../src/main/masking/store'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import type { QuestionPick } from '../../src/shared/agent/questions'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { SideReply } from '../../src/shared/agent/side-question'
import { EMPTY_AGENT_SIGNALS } from '../../src/shared/binding/resolve'
import { agentMaskAlways, agentMaskingInput, agentMaskingTable, agentMaskPaste, agentMaskPiece, agentMaskPreview, agentMaskReview } from '../../src/shared/ipc/agent'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'
import { inZone } from '../zone'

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

/** How many texts the shared markdown was read for (src/shared/markdown/visible-text.ts), and how many transcripts of their own answers were written. */
const texts = vi.hoisted(() => ({ read: 0, run: 0 }))
vi.mock('remark-parse', async (original) => {
  const { default: parse } = await original<{ default: (this: { parser?: unknown }, ...rest: unknown[]) => void }>()
  return {
    default(this: { parser?: (...args: unknown[]) => unknown }, ...rest: unknown[]) {
      parse.apply(this, rest)
      const real = this.parser!
      this.parser = (...args) => {
        texts.read += 1
        return real(...args)
      }
    },
  }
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
  askedAside.length = 0
})

afterAll(() => {
  removeTestTree(env.scratch)
})

/** What the stand-in Session answers from now on (audit-2026-12-21 ticket 11); a test sets the parts it reads. */
interface Answers {
  requests: OpenRequestEvent[]
  side: Promise<SideReply>
  servers: McpServerRow[]
  queue: { id: string; text: string }[]
  /** The Vendor's id of the Session; null while a Codex thread has none. */
  vendorId: string | null
  /** The id the Session goes by after `/clear`; none before. */
  renamedTo?: string
  /** The Project's own word list. */
  ownWords: string[]
  /** What the Session does with an action on MCP servers; it is given the names it got. */
  act: (names: readonly string[]) => { servers: McpServerRow[] | null; error: string | null }
}

/** The messages the stand-in Session was given, with the input field's Masking choices (ticket 06). */
const sentToSession: { text: string; choice: unknown }[] = []
/** The side questions it was asked, with those choices (worfy-polish ticket 309). */
const askedAside: { question: string; choice: unknown }[] = []

/**
 * A Session registry that starts nothing: its one Session is SESSION, and its sink is the agent handlers'. Its input
 * field's Masking (ticket 06) is a real SessionMasker over `store`, at level `secrets`, its table under SESSION.
 */
function standInRegistry(store: MaskingStore): { registry: SessionRegistry; sink: () => EventSink; answers: Answers; answered: unknown[] } {
  const answers: Answers = { requests: [], side: Promise.resolve({ answer: '', error: null }), servers: [], queue: [], vendorId: SESSION.id, ownWords: [], act: () => ({ servers: [], error: null }) }
  const answered: unknown[] = []
  let sink: EventSink | undefined
  const masker = new SessionMasker({ settings: () => ({ level: 'secrets' }), store, copiesDir: join(root, 'masked') }, SESSION.vendor, repo, SESSION.id)
  const session = {
    id: SESSION.id,
    cwd: '',
    openRequests: () => answers.requests,
    askAside: (question: string, choice: unknown) => {
      askedAside.push({ question, choice })
      return { reply: answers.side }
    },
    mcp: async () => answers.servers,
    mcpAction: async (name: string) => answers.act([name]),
    mcpAllowAll: async (names: readonly string[]) => answers.act(names),
    controls: () => ({ settings: DEFAULT_SETTINGS, queue: { items: answers.queue, paused: false }, quietSince: null, backgroundTasks: answers.queue.map(({ id, text }) => ({ taskId: id, taskType: 'local_bash', description: text })) }),
    // As Session.answerQuestion: what is not masked yet is masked here.
    answerQuestion: (requestId: string, picks: readonly QuestionPick[] | null, { masked = false } = {}): boolean => {
      answered.push({ requestId, picks: masked ? picks : (picks?.map((pick) => ({ ...pick, other: session.maskedAnswer(pick.other) })) ?? null) })
      return true
    },
    maskedAnswer: (other: string | null) => (other === null ? null : masker.paste(other, answers.vendorId)),
    commands: async () => [],
    inputMasking: () => ({ masker, id: answers.vendorId }),
    send: (text: string, _attachments: unknown, { onText, ...choice }: SendOptions) => {
      sentToSession.push({ text, choice })
      onText?.(text)
    },
  }
  const registry = {
    start: (cwd: string, _resume: string | undefined, events: EventSink) => {
      session.cwd = cwd
      sink = events
      return session
    },
    get: (id: string) => {
      if (id !== SESSION.id && id !== answers.renamedTo) throw new Error(`No Session ${id}`)
      return session
    },
    find: (id: string) => (id === SESSION.id ? session : undefined),
    list: () => [{ sessionId: SESSION.id, cwd: session.cwd, state: 'idle' as const }],
    noteInput: () => undefined,
    masking: { settings: () => ({ level: 'secrets', ownWords: answers.ownWords }), store, copiesDir: join(root, 'masked') },
    vendorOf: () => SESSION.vendor,
  } as unknown as SessionRegistry
  return {
    registry,
    answers,
    answered,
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
  answers: Answers
  /** The answers to questions the stand-in Session was given. */
  answered: unknown[]
}

async function bench(store: MaskingStore): Promise<Bench> {
  const { registry, sink, answers, answered } = standInRegistry(store)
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
    answers,
    answered,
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

describe('what a live Session sends (audit-2026-12-21 ticket 11)', () => {
  /** A key no one masked: the agent read it with a tool. Put together at run time, as KEY is. */
  const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
  const SECRET_TEXT = `used ${KEY} and ${TOKEN}`
  const started = async (store = new MaskingStore(file)): Promise<Bench> => {
    const b = await bench(store)
    expect((await b.window('agent.start', { cwd: repo })).ok).toBe(true)
    return b
  }
  const eventsOf = (events: Bench['linkedEvents'], channel = 'agent.event'): unknown[] =>
    events.filter((each) => each.channel.endsWith(channel)).map((each) => (channel === 'agent.event' ? (each.payload as { event: AgentEvent }).event : each.payload))
  const valuesNow = (): Record<string, string> => new MaskingStore(file).table(SESSION).snapshot().values
  /** `value` with both keys as the placeholders the Session's table gives them now. */
  const masked = <T,>(value: T): T => {
    const placeholder = Object.entries(valuesNow()).find(([, real]) => real === TOKEN)?.[0] ?? 'no placeholder of TOKEN'
    return JSON.parse(JSON.stringify(value).replaceAll(KEY, keyPlaceholder).replaceAll(TOKEN, placeholder)) as T
  }
  const permission: OpenRequestEvent = {
    type: 'permission_request',
    requestId: 'r1',
    subject: `Bash: ${SECRET_TEXT}`,
    toolName: 'Bash',
    toolUseId: 't1',
    input: { command: `curl ${SECRET_TEXT}`, nested: [{ [`key ${KEY}`]: SECRET_TEXT }] },
    title: SECRET_TEXT,
    description: SECRET_TEXT,
    blockedPath: `/tmp/${KEY}`,
    suggestions: [{ type: 'addRules', destination: SECRET_TEXT }],
    options: [
      { id: 'allow', label: 'Allow', kind: 'allow' },
      { id: 'always_allow', label: `Always allow ${SECRET_TEXT}`, kind: 'allow_always' },
    ],
    parked: { rule: 'outside', targets: [SECRET_TEXT] },
    productWrite: { path: `/tmp/${KEY}`, folder: `/tmp/${KEY}` },
    reason: SECRET_TEXT,
  }
  const question: OpenRequestEvent = {
    type: 'question_request',
    requestId: 'q1',
    toolUseId: 't2',
    questions: [{ question: `Which key? ${SECRET_TEXT}`, header: KEY, multiSelect: false, options: [{ label: `the ${TOKEN}`, description: SECRET_TEXT, preview: SECRET_TEXT }, { label: 'none', description: '', preview: null }] }],
  }

  /** One event of each kind, with both keys in every text of the agent's; null: a kind that has no such text. A new kind does not compile until it is here. */
  const KINDS: { [Type in AgentEvent['type']]: Extract<AgentEvent, { type: Type }> | null } = {
    prompt: { type: 'prompt', text: SECRET_TEXT, attachments: [{ kind: 'file', name: `${KEY}.txt`, ext: 'txt' }] },
    queue: { type: 'queue', items: [{ id: 'm1', text: SECRET_TEXT }], paused: false },
    settings: null,
    context: {
      type: 'context',
      usage: { percentage: 1, totalTokens: 1, windowTokens: 2, autoCompactThreshold: null, autoCompactEnabled: true, breakdown: { parts: [{ part: 'other', name: SECRET_TEXT, tokens: 1, items: [{ name: SECRET_TEXT, tokens: 1 }] }], freeTokens: null } },
    },
    cache: null,
    mcp: { type: 'mcp', servers: [{ name: 'jira', status: 'failed', tools: null, error: SECRET_TEXT, source: 'user', sourceWord: null, note: SECRET_TEXT, actions: ['reconnect'] }] },
    narration: { type: 'narration', lines: [SECRET_TEXT], first: 0 },
    permission_request: permission,
    permission_resolved: null,
    question_request: question,
    question_resolved: { type: 'question_resolved', requestId: 'q1', outcome: 'answered', answers: { [`Which key? ${SECRET_TEXT}`]: `the ${TOKEN}` } },
    refused_dialog: { type: 'refused_dialog', dialog: 'permission_request', subject: 'Bash', message: SECRET_TEXT, reason: SECRET_TEXT },
    auto_approval: { type: 'auto_approval', mode: 'on', outcome: 'hard-deny', rule: 'outside', tool: 'Bash', targets: [SECRET_TEXT], command: SECRET_TEXT, reason: SECRET_TEXT },
    init: {
      type: 'init',
      sdkSessionId: SESSION.id,
      model: 'claude-sonnet-5',
      permissionMode: 'default',
      apiKeySource: 'none',
      cwd: '/work/demo',
      claudeCodeVersion: '2.0.0',
      slashCommands: ['help'],
      pluginErrors: [{ plugin: 'demo@inline', type: 'load', message: SECRET_TEXT }],
    },
    renamed: null,
    account: null,
    text: { type: 'text', text: SECRET_TEXT, messageId: 'm1', parentToolUseId: null, synthetic: false },
    thinking: { type: 'thinking', text: SECRET_TEXT, messageId: 'm1', parentToolUseId: null },
    // Its own tests below: a piece of a text is not masked alone.
    delta: null,
    tool_use: { type: 'tool_use', id: 't1', name: 'Bash', input: { command: SECRET_TEXT, env: { [KEY]: [SECRET_TEXT] } }, parentToolUseId: null, messageId: 'm1' },
    tool_result: { type: 'tool_result', toolUseId: 't1', content: `GITHUB=${TOKEN}\nother ${KEY}`, isError: false, parentToolUseId: null },
    hook: { type: 'hook', hookEvent: 'Stop', hookName: 'gate', exitCode: 2, outcome: 'error', stdout: SECRET_TEXT, stderr: SECRET_TEXT },
    notice: { type: 'notice', kind: 'notification', text: SECRET_TEXT, title: SECRET_TEXT, details: SECRET_TEXT, action: 'open-health' },
    subagent: { type: 'subagent', phase: 'finished', taskId: 'a1', toolUseId: 't1', description: SECRET_TEXT, subagentType: 'worker', status: 'done', summary: SECRET_TEXT, result: SECRET_TEXT, taskType: 'local_agent' },
    background_tasks_changed: { type: 'background_tasks_changed', tasks: [{ taskId: 'a1', taskType: 'local_bash', description: SECRET_TEXT, ambient: false }] },
    task_activity: null,
    alive: null,
    quiet: null,
    background_tasks: { type: 'background_tasks', tasks: [{ taskId: 'a1', taskType: 'local_bash', description: SECRET_TEXT }] },
    command: { type: 'command', name: '/deploy', args: SECRET_TEXT },
    title: { type: 'title', source: 'ai', title: SECRET_TEXT },
    limits: null,
    limit_reached: null,
    status: null,
    commands: null,
    result: {
      type: 'result',
      subtype: 'success',
      isError: false,
      error: SECRET_TEXT,
      text: SECRET_TEXT,
      costUsd: 0,
      durationMs: 1,
      numTurns: 1,
      usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: null,
      interrupted: false,
    },
    state: { type: 'state', state: 'error', error: SECRET_TEXT },
    unknown: null,
  }

  it.each(Object.values(KINDS).filter((event) => event !== null))('an event of kind $type goes to the Linked machine with placeholders, and to the window as it is', async (event) => {
    const b = await started()
    b.sink()(SESSION.id, event)
    expect(eventsOf(b.windowEvents)).toEqual([event])
    // The key the detectors found is in the Session's table now, so the window's chat can show it behind its placeholder.
    expect(Object.values(valuesNow())).toContain(KEY)
    expect(eventsOf(b.linkedEvents)).toEqual([masked(event)])
    expect(JSON.stringify(b.linkedEvents)).not.toContain(TOKEN)
    expect(leaks(b.linkedEvents)).toEqual([])
  })

  // worfy-polish ticket 437.
  it('a password in the arguments of a tool goes to the Linked machine as a placeholder the Session’s table knows, in the call and in its request', async () => {
    const b = await started()
    const input = { user: 'app', login: { password: 'kestrel-mews-9' } }
    const hidden = { user: 'app', login: { password: '‹PASSWORD_1›' } }
    b.sink()(SESSION.id, { type: 'tool_use', id: 't1', name: 'mcp__db__connect', input, parentToolUseId: null })
    b.sink()(SESSION.id, { ...(permission as Extract<OpenRequestEvent, { type: 'permission_request' }>), toolName: 'mcp__db__connect', input })
    expect(eventsOf(b.windowEvents)).toMatchObject([{ input }, { input }])
    expect(eventsOf(b.linkedEvents)).toMatchObject([{ input: hidden }, { input: hidden }])
    expect(valuesNow()).toMatchObject({ '‹PASSWORD_1›': 'kestrel-mews-9' })
    // Known from then on, wherever it stands.
    b.sink()(SESSION.id, says('connected with kestrel-mews-9'))
    expect(eventsOf(b.linkedEvents).at(-1)).toEqual(says('connected with ‹PASSWORD_1›'))
  })

  it('why the Vendor asks: a word or a key right after a hidden character or a terminal code is masked too (worfy-polish ticket 507)', async () => {
    const b = await started()
    b.answers.ownWords = ['Borealis']
    const gate = new PermissionGate((event) => b.sink()(SESSION.id, event), () => undefined)
    const params = { threadId: 't', turnId: 'u', itemId: 'i', startedAtMs: 1, command: 'git push', cwd: repo, reason: 'Push to \u200BBorealis' }
    const request = { id: 1, method: 'item/commandExecution/requestApproval', params } as unknown as CodexApprovalRequest
    const { signal } = new AbortController()
    void gate.ask({ ...approvalAsk(request, undefined), signal })
    void claudeCanUseTool(gate)('Bash', { command: 'git push' }, { signal, decisionReason: `guard: \u001B[1m${KEY}\u001B[22m is in the command` })
    expect(eventsOf(b.linkedEvents)).toMatchObject([{ description: 'Push to \u200B‹WORD_1›' }, { reason: `guard: ${keyPlaceholder} is in the command` }])
    gate.cancelAll()
  })

  it('the question about a call of an MCP tool on Codex: a word right after a hidden character is masked in the names and in the question (worfy-polish ticket 509)', async () => {
    const b = await started()
    b.answers.ownWords = ['Borealis']
    const gate = new PermissionGate((event) => b.sink()(SESSION.id, event), () => undefined)
    const asks = (serverName: string, message: string): void => {
      const params = { threadId: 't', turnId: 'u', serverName, mode: 'form', message, requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', tool_params: {} } }
      void gate.ask({ ...mcpToolAsk({ id: 1, method: 'mcpServer/elicitation/request', params } as unknown as McpElicitation, []), signal: new AbortController().signal })
    }
    asks('x\u200BBorealis', 'Allow the x MCP server to run tool "read\u200BBorealis"?')
    asks('mail', 'Send it to \u200BBorealis?')
    expect(eventsOf(b.linkedEvents)).toMatchObject([
      { title: 'Codex wants to call the tool read\u200B‹WORD_1› of the MCP server x\u200B‹WORD_1›' },
      { title: 'Codex wants to call a tool of the MCP server mail', description: 'Send it to \u200B‹WORD_1›?' },
    ])
    gate.cancelAll()
  })

  it('the time a notice names comes to the Linked machine as a number, which writes it by its own clock (worfy-polish ticket 603)', async () => {
    const b = await started()
    const at = Date.UTC(2026, 11, 30, 21, 32)
    b.sink()(SESSION.id, { type: 'notice', kind: 'notification', text: 'worfy: waiting for the Limits, they reset at 23:32', time: { at, words: '23:32' } })
    const [event] = eventsOf(b.linkedEvents) as Extract<AgentEvent, { type: 'notice' }>[]
    expect(event).toMatchObject({ text: 'worfy: waiting for the Limits, they reset at 23:32', time: { at, words: '23:32' } })
    expect(inZone('America/New_York', () => shownNotice(event!))).toBe('worfy: waiting for the Limits, they reset at 16:32')
  })

  it.each([[['Borealis']], [['Borealis', 'worfy', 'MCP']]])('a declined form, a file change and a call that was not started: a word right after a hidden character is masked, and the Linked machine shows what was hidden, with the Own words %j (worfy-polish ticket 511)', async (ownWords) => {
    const b = await started()
    b.answers.ownWords = ownWords
    const changes = [
      { path: '/p/\u200BBorealis.md', kind: { type: 'update', move_path: '/p/\u202EBorealis' }, diff: '' },
      { path: '/p/x\nBorealis\r', kind: { type: 'add' }, diff: '' },
    ]
    const notStarted: PermissionAsk = { subject: 'x', toolName: 'Bash', toolUseId: null, input: { command: 'git push \u200BBorealis' }, title: null, description: null, blockedPath: null, suggestions: [], options: [], signal: new AbortController().signal }
    const events: AgentEvent[] = [
      toolResult({ type: 'fileChange', id: 'f', status: 'completed', changes } as unknown as ThreadItem)!,
      quotingNotice(mcpInputNotice('x\u200BBorealis\n')),
      quotingNotice(notStartedText(notStarted)),
    ]
    for (const event of events) b.sink()(SESSION.id, event)
    // As the transcript of either Machine shows them (src/shared/chat/fold.ts, test/unit/quoting-notices.test.tsx).
    const shown = (sent: readonly AgentEvent[]): string[] =>
      sent.flatMap((event) => (event.type === 'tool_result' ? [visibleLines(event.content)] : event.type === 'notice' ? [shownNotice(event).replace(/"?,? (?:asked|though).*/u, '')] : []))
    const lines = (word: string): string[] => [
      `update /p/\\u200B${word}.md → /p/\\u202E${word}\nadd /p/x\\u{A}${word}\\u{D}`,
      `The MCP server x\\u200B${word}\\u000A`,
      `worfy did not start "git push \\u200B${word}`,
    ]
    expect(shown(eventsOf(b.windowEvents) as AgentEvent[])).toEqual(lines('Borealis'))
    // Masking changes the words of worfy's own too: it does not hide that the notice quotes.
    const own = (text: string): string => text.replace(/‹WORD_[2-9]›/gu, () => 'x')
    expect(shown(eventsOf(b.linkedEvents) as AgentEvent[]).map(own)).toEqual(lines('‹WORD_1›').map((line) => (ownWords.length === 1 ? line : line.replace(/MCP|worfy/u, 'x'))))
    expect(JSON.stringify(b.linkedEvents)).not.toContain('Borealis')
  })

  it('a password around a word of the Project’s list the Session’s table has goes to the Linked machine whole', async () => {
    const b = await started()
    b.answers.ownWords = ['Acme']
    b.sink()(SESSION.id, says('for Acme'))
    b.sink()(SESSION.id, { type: 'tool_result', toolUseId: 't1', content: 'DB_PASSWORD=Acme-2024-prod', isError: false, parentToolUseId: null })
    expect(eventsOf(b.linkedEvents)).toMatchObject([{ text: 'for ‹WORD_1›' }, { content: 'DB_PASSWORD=‹PASSWORD_1›' }])
  })

  it('keeps the ids a Linked machine answers with and worfy’s own words, though a person hid the same words by hand', async () => {
    const store = new MaskingStore(file)
    const table = store.table(SESSION)
    const words = ['r1', 'q1', 'm1', 'allow', 'high', 'default', 'user', 'failed', 'answered', 'on', 'hard-deny', 'outside', 'permission_request', 'window', '5m', 'other', SESSION.id, 'pending-1']
    for (const word of words) table.hide(word)
    store.saveTable(SESSION, table)
    const b = await started(store)
    const events: AgentEvent[] = [
      { type: 'queue', items: [{ id: 'm1', text: 'm1' }], paused: false },
      { type: 'settings', settings: { model: 'default', effort: 'high', permissionMode: 'default' } },
      { type: 'context', usage: { percentage: 1, totalTokens: 1, windowTokens: 2, autoCompactThreshold: null, autoCompactEnabled: true, breakdown: { parts: [{ part: 'other', name: 'x', tokens: 1, items: [] }], freeTokens: null } } },
      { type: 'cache', source: 'resume', contextTokens: 1, warm: null, sinceLastResponseMs: null, lifetime: '5m', model: null },
      { type: 'mcp', servers: [{ name: 'jira', status: 'failed', tools: null, error: null, source: 'user', sourceWord: null, actions: [] }] },
      { type: 'permission_request', requestId: 'r1', subject: 'x', toolName: 'x', toolUseId: null, input: {}, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'x', kind: 'allow' }] },
      { type: 'permission_resolved', requestId: 'r1', decision: 'allow' },
      { type: 'question_resolved', requestId: 'q1', outcome: 'answered', answers: {} },
      { type: 'refused_dialog', dialog: 'permission_request', subject: 'x', message: 'x' },
      { type: 'auto_approval', mode: 'on', outcome: 'hard-deny', rule: 'outside', tool: 'x', targets: [], command: null, answer: 'allow' },
      { type: 'renamed', from: 'pending-1', newConversation: true },
      { type: 'limit_reached', vendor: 'user', windowId: 'window', resetsAt: null, reason: 'window' },
    ]
    for (const event of events) b.sink()(SESSION.id, event)
    const [queue, ...others] = eventsOf(b.linkedEvents)
    expect(queue).toEqual({ type: 'queue', items: [{ id: 'm1', text: expect.stringMatching(/^‹SECRET_\d+›$/u) }], paused: false })
    expect(others).toEqual(events.slice(1))
  })

  it('an event whose masking fails stays on this Machine with a line in the log, and the window and the next events go on', async () => {
    const store = new MaskingStore(file)
    const b = await started(store)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      Object.defineProperty(b.answers, 'vendorId', {
        configurable: true,
        get: () => {
          throw new Error('the Session does not answer')
        },
      })
      expect(() => b.sink()(SESSION.id, says(SECRET_TEXT))).not.toThrow()
      expect(eventsOf(b.windowEvents)).toEqual([says(SECRET_TEXT)])
      expect(b.linkedEvents).toEqual([])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('agent.event was not sent to a Linked machine'), expect.any(Error))
      expect(leaks(warn.mock.calls.map((call) => call.map(String)))).toEqual([])
      Object.defineProperty(b.answers, 'vendorId', { value: SESSION.id })
      b.sink()(SESSION.id, says('again'))
      expect(eventsOf(b.linkedEvents)).toEqual([says('again')])
    } finally {
      warn.mockRestore()
    }
  })

  it('with a table that cannot be read each event goes with no text in it, a permission request to answer among them (worfy-polish ticket 459)', async () => {
    const store = new MaskingStore(file)
    const b = await started(store)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const table = vi.spyOn(store, 'table').mockImplementation(() => {
      throw new Error('the store does not answer')
    })
    try {
      const request: AgentEvent = { type: 'permission_request', requestId: 'r1', subject: SECRET_TEXT, toolName: 'Bash', toolUseId: null, input: { command: SECRET_TEXT }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }] }
      b.sink()(SESSION.id, says(SECRET_TEXT))
      b.sink()(SESSION.id, request)
      expect(eventsOf(b.linkedEvents)).toEqual([
        says(NOT_SHOWN),
        { ...request, subject: NOT_SHOWN, toolName: expect.any(String), input: { 'Not shown 1': NOT_SHOWN }, options: [{ id: 'allow', label: expect.any(String), kind: 'allow' }] },
      ])
      expect(leaks([b.linkedEvents, warn.mock.calls.map((call) => call.map(String))])).toEqual([])
      expect(eventsOf(b.windowEvents)).toEqual([says(SECRET_TEXT), request])
    } finally {
      table.mockRestore()
      warn.mockRestore()
    }
  })

  it('with a table that cannot be written an event goes masked all the same (worfy-polish ticket 459)', async () => {
    const store = new MaskingStore(file)
    const b = await started(store)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const save = vi.spyOn(store, 'saveTable').mockImplementation(() => {
      throw new Error('ENOSPC')
    })
    try {
      b.sink()(SESSION.id, says(SECRET_TEXT))
      expect(eventsOf(b.linkedEvents)).toEqual([says(`used ${keyPlaceholder} and ‹API_KEY_2›`)])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('were not saved'), expect.any(Error))
      expect(leaks(warn.mock.calls.map((call) => call.map(String)))).toEqual([])
    } finally {
      save.mockRestore()
      warn.mockRestore()
    }
  })

  it('a Session whose Vendor has not named it yet is masked by the table it keeps in memory, and nothing is saved', async () => {
    const b = await started()
    b.answers.vendorId = null
    const before = valuesNow()
    const piece = (await b.window('agent.maskPiece', { sessionId: SESSION.id, value: 'Nightjar' })) as { value: { placeholder: string } }
    b.sink()(SESSION.id, says(`Nightjar, ${TOKEN}`))
    expect(eventsOf(b.linkedEvents)).toEqual([says(`${piece.value.placeholder}, ‹API_KEY_1›`)])
    // A plain word a detector found there stays in the other texts, and the one hidden by hand does not (worfy-polish ticket 512).
    await b.window('agent.maskPaste', { sessionId: SESSION.id, text: "API_KEY='meadow'" })
    b.sink()(SESSION.id, says('a Nightjar over the meadow'))
    expect(eventsOf(b.linkedEvents).at(-1)).toEqual(says(`a ${piece.value.placeholder} over the meadow`))
    expect(valuesNow()).toEqual(before)
  })

  it('masks nothing while no Linked machine listens', async () => {
    const store = new MaskingStore(file)
    const b = await started(store)
    b.peer.setAccess('off')
    const table = vi.spyOn(store, 'table')
    b.sink()(SESSION.id, says(SECRET_TEXT))
    expect(table).not.toHaveBeenCalled()
    expect(eventsOf(b.windowEvents)).toEqual([says(SECRET_TEXT)])
  })

  describe('a text still being written', () => {
    const delta = (text: string, parentToolUseId: string | null = null, kind: 'text' | 'thinking' = 'text'): AgentEvent => ({ type: 'delta', kind, text, parentToolUseId })
    /** What the Linked machine got of the pieces, joined as its window joins them. */
    const heard = (b: Bench, parentToolUseId: string | null = null): string =>
      (eventsOf(b.linkedEvents) as AgentEvent[]).flatMap((event) => (event.type === 'delta' && event.parentToolUseId === parentToolUseId ? [event.text] : [])).join('')
    /** Whether any 8 characters in a row of `value` stand in what the Linked machine got. */
    const pieceOf = (b: Bench, value: string): boolean => {
      const got = JSON.stringify(b.linkedEvents)
      return Array.from({ length: value.length - 7 }, (_, at) => value.slice(at, at + 8)).some((piece) => got.includes(piece))
    }

    it.each([
      ['a value of the table', () => KEY],
      ['a key the detectors find', () => TOKEN],
    ])('%s cut between two pieces reaches the Linked machine in neither, and the window gets the pieces at once', async (_name, value) => {
      const b = await started()
      const whole = `First line.\nThe key is ${value()} here.\nThird line.\nFourth`
      const cut = whole.indexOf(value()) + 12
      const pieces = [whole.slice(0, cut), whole.slice(cut, cut + 9), whole.slice(cut + 9)].map((text) => delta(text))
      for (const piece of pieces) b.sink()(SESSION.id, piece)
      expect(eventsOf(b.windowEvents)).toEqual(pieces)
      // The whole lines but the last of them, before the block ends.
      expect(heard(b)).toMatch(/^First line\.\nThe key is ‹API_KEY_\d+› here\.\n$/u)
      expect(pieceOf(b, value())).toBe(false)
      b.sink()(SESSION.id, says(whole))
      expect(eventsOf(b.linkedEvents).at(-1)).toEqual(masked(says(whole)))
    })

    it('a Linked machine that connects in the middle of a value gets no rest of it', async () => {
      const b = await started()
      b.peer.setAccess('off')
      b.sink()(SESSION.id, delta(`The key is ${TOKEN.slice(0, 20)}`))
      b.peer.setAccess('all')
      b.sink()(SESSION.id, delta(`${TOKEN.slice(20)}\nnext\n`))
      expect(heard(b)).toMatch(/^The key is ‹API_KEY_\d+›\n$/u)
      expect(pieceOf(b, TOKEN)).toBe(false)
    })

    it('a private key written line by line sends none of its lines, and leaves nothing of them in the table', async () => {
      const b = await started()
      const before = valuesNow()
      const body = ['MIIEow', 'IBAAKC'].map((head) => head + 'Ab3x'.repeat(14))
      const lines = ['Here it is:', ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' '), ...body, ['-----END RSA', 'PRIVATE KEY-----'].join(' '), 'Keep it safe.', 'Bye.', '']
      for (const line of lines) b.sink()(SESSION.id, delta(`${line}\n`))
      expect(heard(b)).toBe('Here it is:\n‹PRIVATE_KEY_1›\nKeep it safe.\nBye.\n')
      expect(valuesNow()).toEqual(before)
    })

    it('a value over several lines, hidden by hand, sends none of them', async () => {
      const store = new MaskingStore(file)
      const table = store.table(SESSION)
      table.hide('Nightjar plan\nstep one: Lisbon\nstep two: Porto')
      store.saveTable(SESSION, table)
      const b = await started(store)
      for (const line of ['Intro', 'The plan:', 'Nightjar plan', 'step one: Lisbon', 'step two: Porto', 'end', 'end']) b.sink()(SESSION.id, delta(`${line}\n`))
      expect(heard(b)).toBe('Intro\n')
    })

    it('a short value of the table hides no letters of the words around it, though a piece ends right after it (worfy-polish ticket 361)', async () => {
      const store = new MaskingStore(file)
      const table = store.table(SESSION)
      for (const value of ['b', 'ab12']) table.placeholderFor('PASSWORD', value)
      store.saveTable(SESSION, table)
      const b = await started(store)
      // `ab12` ends a piece twice: a word that goes on in the next piece, then the value itself.
      const pieces = ['The b', 'atch of a Sub', 'agent.\ncurl -u a:b', ' x\nid ab12', '3\nkey ab12', '\nlast\n', 'more']
      for (const piece of pieces) {
        b.sink()(SESSION.id, delta(piece))
        // Until the line is whole, nothing tells `ab12` from the start of `ab123`: neither goes out.
        expect(JSON.stringify(b.linkedEvents)).not.toMatch(/ab12(?!3)/u)
      }
      expect(heard(b)).toMatch(/^The batch of a Subagent\.\ncurl -u a:‹PASSWORD_\d+› x\nid ab123\nkey ‹PASSWORD_\d+›\n$/u)
      const said = says(pieces.join(''))
      b.sink()(SESSION.id, said)
      expect(eventsOf(b.linkedEvents).at(-1)).toMatchObject({ text: expect.stringMatching(/^The batch of a Subagent\.\ncurl -u a:‹PASSWORD_\d+› x\nid ab123\nkey ‹PASSWORD_\d+›\nlast\nmore$/u) })
    })

    it('keeps the texts of the Session, of a Subagent and of the thinking apart, and starts each block anew', async () => {
      const b = await started()
      b.sink()(SESSION.id, delta(`main ${TOKEN.slice(0, 20)}`))
      b.sink()(SESSION.id, delta('sub one\nsub two\n', 'agent-1'))
      b.sink()(SESSION.id, delta('thought\nmore\n', null, 'thinking'))
      // A text Claude Code wrote itself does not end the block being written.
      b.sink()(SESSION.id, { type: 'text', text: 'note', messageId: 'm0', parentToolUseId: null, synthetic: true })
      b.sink()(SESSION.id, delta(`${TOKEN.slice(20)}\nnext\n`))
      expect(heard(b, 'agent-1')).toBe('sub one\n')
      expect(heard(b)).toMatch(/^thought\nmain ‹API_KEY_\d+›\n$/u)
      b.sink()(SESSION.id, says('done'))
      const before = heard(b).length
      b.sink()(SESSION.id, delta('new block\nits second line\n'))
      expect(heard(b).slice(before)).toBe('new block\n')
      expect(pieceOf(b, TOKEN)).toBe(false)
      // A turn that ended in the middle of a line leaves nothing for the next one.
      b.sink()(SESSION.id, delta('half a line'))
      b.sink()(SESSION.id, KINDS.result!)
      const ended = heard(b).length
      b.sink()(SESSION.id, delta('next turn\nits second line\n'))
      expect(heard(b).slice(ended)).toBe('next turn\n')
    })

    it('a message sent while the agent writes does not cut its text: the rest of a value does not go out alone', async () => {
      const b = await started()
      b.sink()(SESSION.id, delta(`read ${TOKEN.slice(0, 20)}`))
      b.sink()(SESSION.id, KINDS.prompt!)
      b.sink()(SESSION.id, delta(`${TOKEN.slice(20)}\nmore\n`))
      expect(heard(b)).toMatch(/^read ‹API_KEY_\d+›\n$/u)
      expect(pieceOf(b, TOKEN)).toBe(false)
    })

    it('the end of the Session’s turn leaves the text of a Subagent in the background whole, and its own end lets it go', async () => {
      const b = await started()
      b.sink()(SESSION.id, delta(`sub ${TOKEN.slice(0, 20)}`, 'agent-1'))
      b.sink()(SESSION.id, KINDS.result!)
      b.sink()(SESSION.id, KINDS.prompt!)
      b.sink()(SESSION.id, delta(`${TOKEN.slice(20)}\nmore\n`, 'agent-1'))
      expect(heard(b, 'agent-1')).toMatch(/^sub ‹API_KEY_\d+›\n$/u)
      expect(pieceOf(b, TOKEN)).toBe(false)
      const before = heard(b, 'agent-1').length
      b.sink()(SESSION.id, { ...KINDS.subagent!, toolUseId: 'agent-1' })
      b.sink()(SESSION.id, delta('anew\nagain\n', 'agent-1'))
      expect(heard(b, 'agent-1').slice(before)).toBe('anew\n')
    })

    it('`/clear` in the middle of a value leaves the text of a Subagent whole: its rest does not go out alone (worfy-polish ticket 459)', async () => {
      const b = await started()
      b.answers.renamedTo = '1e7a5d8f-2222-4333-8444-a55566667777'
      b.sink()(SESSION.id, delta(`first\nsub ${TOKEN.slice(0, 20)}`, 'agent-1'))
      b.sink()(b.answers.renamedTo, { type: 'renamed', from: SESSION.id, newConversation: true })
      b.sink()(b.answers.renamedTo, delta(`${TOKEN.slice(20)}\nmore\n`, 'agent-1'))
      expect(heard(b, 'agent-1')).toMatch(/^first\nsub ‹API_KEY_\d+›\n$/u)
      expect(pieceOf(b, TOKEN)).toBe(false)
      // Nothing of it is left under the old id.
      b.sink()(SESSION.id, delta('anew\nagain\n', 'agent-1'))
      expect(heard(b, 'agent-1')).toMatch(/›\nanew\n$/u)
    })

    it.each(['closed', 'error'] as const)('a Session in state %s lets go of every text it was writing', async (state) => {
      const b = await started()
      for (const parent of [null, 'agent-1']) b.sink()(SESSION.id, delta('half a line', parent))
      b.sink()(SESSION.id, { type: 'state', state, error: null })
      for (const parent of [null, 'agent-1']) b.sink()(SESSION.id, delta('anew\nagain\n', parent))
      expect(heard(b)).toBe('anew\n')
      expect(heard(b, 'agent-1')).toBe('anew\n')
    })
  })

  it('a side answer and the error of one go to the Linked machine with placeholders, and to the window as they are', async () => {
    for (const reply of [{ answer: SECRET_TEXT, error: null }, { answer: null, error: SECRET_TEXT }] satisfies SideReply[]) {
      const b = await started()
      b.answers.side = Promise.resolve(reply)
      expect(await b.linked('agent.sideQuestion', { sessionId: SESSION.id, id: 's1', question: 'which key?' })).toEqual({ ok: true, value: { refused: null } })
      const answer = { sessionId: SESSION.id, id: 's1', ...reply }
      await vi.waitFor(() => expect(eventsOf(b.windowEvents, 'agent.sideAnswer')).toEqual([answer]))
      expect(eventsOf(b.linkedEvents, 'agent.sideAnswer')).toEqual([masked(answer)])
      expect(leaks(b.linkedEvents)).toEqual([])
    }
  })

  it('the open requests, the queue and the MCP servers a Linked machine asks for hold placeholders, and a window gets them as they are', async () => {
    const b = await started()
    b.answers.requests = [permission, question]
    b.answers.queue = [{ id: 'm1', text: SECRET_TEXT }]
    b.answers.servers = KINDS.mcp?.servers ?? []
    for (const channel of ['agent.requests', 'agent.controls', 'agent.mcp']) {
      const window = await b.window(channel, { sessionId: SESSION.id })
      expect(leaks([window])).toEqual([KEY])
      const linked = await b.linked(channel, { sessionId: SESSION.id })
      expect(linked).toEqual(masked(window))
      expect(leaks([linked])).toEqual([])
      expect(JSON.stringify(linked)).not.toContain(TOKEN)
    }
  })

  it('an option picked on the Linked machine by its masked label reaches the Session with the label the agent offered', async () => {
    const b = await started()
    b.answers.requests = [permission, question]
    const shown = (await b.linked('agent.requests', { sessionId: SESSION.id })) as { value: { requests: Extract<OpenRequestEvent, { type: 'question_request' }>[] } }
    const label = shown.value.requests[1]!.questions[0]!.options[0]!.label
    expect(label).toMatch(/^the ‹API_KEY_\d+›$/u)
    const answer = (selected: string[]) => ({ sessionId: SESSION.id, requestId: 'q1', answers: [{ selected, other: null }] })
    expect((await b.linked('agent.answerQuestion', answer([label]))).ok).toBe(true)
    expect((await b.linked('agent.answerQuestion', answer(['no such option']))).ok).toBe(true)
    expect((await b.window('agent.answerQuestion', answer([`the ${TOKEN}`]))).ok).toBe(true)
    expect(b.answered).toEqual([`the ${TOKEN}`, 'no such option', `the ${TOKEN}`].map((each) => ({ requestId: 'q1', picks: [{ selected: [each], other: null }] })))
  })

  describe('an answer typed on a Linked machine (worfy-polish ticket 272)', () => {
    const typed = (other: string) => ({ sessionId: SESSION.id, requestId: 'q1', answers: [{ selected: [], other }] })
    const placeholderOf = async (b: Bench): Promise<string> => {
      const shown = JSON.stringify(await b.linked('agent.requests', { sessionId: SESSION.id }))
      return shown.match(/the (‹API_KEY_\d+›)/u)![1]!
    }

    it('reaches the agent with the value where it names one the question holds, as if it was typed here', async () => {
      const b = await started()
      b.answers.requests = [question]
      const name = await placeholderOf(b)
      expect((await b.linked('agent.answerQuestion', typed(`use ${name}, not ${keyPlaceholder}; ${name} is newer`))).ok).toBe(true)
      expect((await b.window('agent.answerQuestion', typed(`use ${name}`))).ok).toBe(true)
      expect(b.answered).toEqual([
        { requestId: 'q1', picks: [{ selected: [], other: `use ${TOKEN}, not ${KEY}; ${TOKEN} is newer` }] },
        // A window shows the values: what the person of this Machine types is theirs, whatever it looks like.
        { requestId: 'q1', picks: [{ selected: [], other: `use ${name}` }] },
      ])
    })

    it('goes unmasked by «Send as is» of a window here, and never by one of a Linked machine (worfy-polish ticket 437)', async () => {
      const b = await started()
      b.answers.requests = [question]
      const asIs = { ...typed(`use ${KEY}`), asIs: true as const }
      expect(await b.linked('agent.answerQuestion', asIs)).toMatchObject({ ok: false })
      expect(b.answered).toEqual([])
      expect((await b.window('agent.answerQuestion', typed(`use ${KEY}`))).ok).toBe(true)
      expect((await b.window('agent.answerQuestion', asIs)).ok).toBe(true)
      expect(b.answered).toEqual([
        { requestId: 'q1', picks: [{ selected: [], other: expect.stringMatching(/^use ‹API_KEY_\d+›$/u) }] },
        { requestId: 'q1', picks: [{ selected: [], other: `use ${KEY}` }] },
      ])
    })

    it('a value the question does not hold reaches the agent masked, and one it holds as the agent wrote it (worfy-polish ticket 290)', async () => {
      const b = await started()
      b.answers.requests = [question]
      const other = ['ghp', 'Zt4W'.repeat(9)].join('_')
      expect((await b.linked('agent.answerQuestion', typed(`use ${other}, not ${TOKEN}`))).ok).toBe(true)
      expect(b.answered).toEqual([{ requestId: 'q1', picks: [{ selected: [], other: expect.stringMatching(new RegExp(`^use ‹API_KEY_\\d+›, not ${TOKEN}$`, 'u')) as string }] }])
    })

    it('keeps the placeholder of a value that is hidden from the agent: written so by the agent itself, or not in the question', async () => {
      const b = await started()
      b.answers.requests = [{ ...question, questions: [{ question: `Is ${keyPlaceholder} the live key?`, header: '', multiSelect: false, options: [{ label: 'yes', description: '', preview: null }] }] }]
      const text = `${keyPlaceholder} is, mail ${emailPlaceholder}, ask ‹API_KEY_77›`
      expect((await b.linked('agent.answerQuestion', typed(text))).ok).toBe(true)
      expect(b.answered).toEqual([{ requestId: 'q1', picks: [{ selected: [], other: text }] }])
    })

    it('finds a value shown in the second question or in an option alone, and each question’s own options', async () => {
      const b = await started()
      const option = (label: string) => ({ label, description: '', preview: null })
      const about = (text: string, labels: string[]) => ({ question: text, header: '', multiSelect: false, options: labels.map(option) })
      const other = ['ghp', 'Zt4W'.repeat(9)].join('_')
      b.answers.requests = [{ ...question, questions: [about('Which one?', [`use ${TOKEN}`, 'none']), about('And then?', [`drop ${other}`, `keep ${TOKEN}`])] }]
      const shown = JSON.stringify(await b.linked('agent.requests', { sessionId: SESSION.id }))
      const [first, second] = [shown.match(/use (‹API_KEY_\d+›)/u)![1]!, shown.match(/drop (‹API_KEY_\d+›)/u)![1]!]
      expect(first).not.toBe(second)
      const answers = [{ selected: [`use ${first}`], other: `not ${second}` }, { selected: [`drop ${second}`, `keep ${first}`], other: `${first}, ${second}` }]
      expect((await b.linked('agent.answerQuestion', { sessionId: SESSION.id, requestId: 'q1', answers })).ok).toBe(true)
      expect(b.answered).toEqual([{ requestId: 'q1', picks: [{ selected: [`use ${TOKEN}`], other: `not ${other}` }, { selected: [`drop ${other}`, `keep ${TOKEN}`], other: `${TOKEN}, ${other}` }] }])
    })

    it('finds its value though the own word list changed since the question was shown', async () => {
      const b = await started()
      b.answers.ownWords = ['Nightjar']
      b.answers.requests = [{ ...question, questions: [{ question: 'Tell Nightjar?', header: '', multiSelect: false, options: [{ label: 'Nightjar', description: '', preview: null }, { label: 'Kestrel', description: '', preview: null }] }] }]
      expect(JSON.stringify(await b.linked('agent.requests', { sessionId: SESSION.id }))).toContain('Tell ‹WORD_1›?')
      b.answers.ownWords = ['Kestrel']
      const answer = (selected: string[], other: string | null) => ({ sessionId: SESSION.id, requestId: 'q1', answers: [{ selected, other }] })
      // Shown as a name then, shown as it is then: both reach the Session as the agent wrote them.
      expect((await b.linked('agent.answerQuestion', answer(['‹WORD_1›'], '‹WORD_1› knows'))).ok).toBe(true)
      expect((await b.linked('agent.answerQuestion', answer(['Kestrel'], null))).ok).toBe(true)
      expect(b.answered).toEqual([
        { requestId: 'q1', picks: [{ selected: ['Nightjar'], other: 'Nightjar knows' }] },
        { requestId: 'q1', picks: [{ selected: ['Kestrel'], other: null }] },
      ])
    })
  })

  it('a label two options share once masked is refused, and the Session gets no guess', async () => {
    const b = await started()
    b.answers.ownWords = ['acme']
    b.answers.requests = [{ ...question, questions: [{ question: 'Whose?', header: '', multiSelect: false, options: ['Acme', 'ACME', 'nobody'].map((label) => ({ label, description: '', preview: null })) }] }]
    const answer = (selected: string[]) => ({ sessionId: SESSION.id, requestId: 'q1', answers: [{ selected, other: null }] })
    expect(await b.linked('agent.answerQuestion', answer(['‹WORD_1›']))).toEqual({ ok: false, error: expect.stringContaining('‹WORD_1› names more than one thing') })
    expect(b.answered).toEqual([])
    expect((await b.linked('agent.answerQuestion', answer(['nobody']))).ok).toBe(true)
  })

  describe('an action on MCP servers whose names hold a word of the Project’s list', () => {
    const row = (name: string): McpServerRow => ({ name, status: 'connected', tools: 1, error: null, source: 'user', sourceWord: null, actions: ['turn-off', 'sign-in', 'allow'] })
    /** The Session's servers `names`, and the names each action gave the Session. */
    const withServers = async (...names: string[]) => {
      const b = await started()
      b.answers.ownWords = ['acme']
      b.answers.servers = names.map(row)
      const got: (readonly string[])[] = []
      b.answers.act = (asked) => {
        got.push(asked)
        return { servers: names.map(row), error: `${asked.join(', ')} did not start: ${SECRET_TEXT}` }
      }
      return { b, got }
    }
    const calls = (names: string[]): [string, object][] => [
      ['agent.mcpAction', { name: names[0], action: 'turn-off' }],
      ['agent.mcpAction', { name: names[0], action: 'sign-in' }],
      ['agent.mcpAllowAll', { names }],
    ]

    it('from a Linked machine by the names it was shown reaches the Session with the real ones, and the answer is masked', async () => {
      const { b, got } = await withServers('acme-jira', 'wiki')
      const shown = ((await b.linked('agent.mcp', { sessionId: SESSION.id })) as { value: { servers: McpServerRow[] } }).value.servers.map((each) => each.name)
      expect(shown).toEqual(['‹WORD_1›-jira', 'wiki'])
      for (const [channel, input] of calls(shown)) {
        const answer = await b.linked(channel, { sessionId: SESSION.id, ...input })
        expect(answer).toMatchObject({ ok: true, value: { servers: [{ name: '‹WORD_1›-jira', actions: ['turn-off', 'sign-in', 'allow'] }, { name: 'wiki' }] } })
        expect(JSON.stringify(answer)).toContain(`did not start: used ${keyPlaceholder}`)
        expect(JSON.stringify(answer)).not.toMatch(/acme/iu)
        expect(leaks([answer])).toEqual([])
        expect(JSON.stringify(answer)).not.toContain(TOKEN)
      }
      expect(got).toEqual([['acme-jira'], ['acme-jira'], ['acme-jira', 'wiki']])
    })

    it('the end of an action asked for again from a Linked machine is masked too, also of an action not known there', async () => {
      const { b, got } = await withServers('acme-jira', 'wiki')
      const actionId = '11111111-1111-4111-8111-111111111111'
      const first = await b.linked('agent.mcpAction', { sessionId: SESSION.id, name: '‹WORD_1›-jira', action: 'sign-in', actionId })
      const end = await b.linked('agent.mcpAction', { sessionId: SESSION.id, actionId, follow: true })
      expect(end).toEqual(first)
      expect(JSON.stringify(end)).toContain(`did not start: used ${keyPlaceholder}`)
      const unknown = await b.linked('agent.mcpAction', { sessionId: SESSION.id, actionId: '22222222-2222-4222-8222-222222222222', follow: true })
      for (const answer of [end, unknown]) {
        expect(answer).toMatchObject({ ok: true, value: { servers: [{ name: '‹WORD_1›-jira' }, { name: 'wiki' }] } })
        expect(JSON.stringify(answer)).not.toMatch(/acme/iu)
        expect(leaks([answer])).toEqual([])
        expect(JSON.stringify(answer)).not.toContain(TOKEN)
      }
      expect(got).toEqual([['acme-jira']])
      expect(await b.window('agent.mcpAction', { sessionId: SESSION.id, actionId, follow: true })).toMatchObject({ ok: true, value: { servers: [{ name: 'acme-jira' }, { name: 'wiki' }] } })
    })

    it('from a window goes by the names as they are, and so does the answer', async () => {
      const { b, got } = await withServers('acme-jira', 'wiki')
      for (const [channel, input] of calls(['acme-jira', 'wiki'])) {
        const answer = await b.window(channel, { sessionId: SESSION.id, ...input })
        expect(answer).toMatchObject({ ok: true, value: { servers: [{ name: 'acme-jira' }, { name: 'wiki' }], error: expect.stringContaining(`acme-jira`) } })
        expect(leaks([answer])).toEqual([KEY])
      }
      // Nothing is looked up for a window: what it names is what the Session gets.
      await b.window('agent.mcpAction', { sessionId: SESSION.id, name: '‹WORD_1›-jira', action: 'turn-off' })
      expect(got).toEqual([['acme-jira'], ['acme-jira'], ['acme-jira', 'wiki'], ['‹WORD_1›-jira']])
    })

    it('two servers that look alike once masked: a Linked machine is refused, and nothing is done', async () => {
      const { b, got } = await withServers('acme-jira', 'Acme-jira', 'wiki')
      for (const [channel, input] of calls(['‹WORD_1›-jira', 'wiki'])) {
        expect(await b.linked(channel, { sessionId: SESSION.id, ...input })).toEqual({ ok: false, error: expect.stringContaining('‹WORD_1›-jira names more than one thing') })
      }
      expect(got).toEqual([])
    })

    it('an action that fails tells a Linked machine why without the real name, and a window with it', async () => {
      const { b } = await withServers('acme-jira')
      b.answers.act = ([name]) => {
        throw new Error(`${name} could not be written`)
      }
      const input = (name: string) => ({ sessionId: SESSION.id, name, action: 'allow' })
      expect(await b.linked('agent.mcpAction', input('‹WORD_1›-jira'))).toEqual({ ok: false, error: expect.stringContaining('‹WORD_1›-jira could not be written') })
      expect(await b.window('agent.mcpAction', input('acme-jira'))).toEqual({ ok: false, error: expect.stringContaining('acme-jira could not be written') })
    })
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

  // worfy-polish ticket 359: a round of comments finds its message by this text.
  it('answers the text the agent got to a caller that asks for it: a Linked machine gets it masked, and an older one, which does not ask, nothing', async () => {
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    const message = { sessionId: SESSION.id, text: `deploy with ${KEY}`, answerText: true }
    expect(await b.window('agent.send', message)).toEqual({ ok: true, value: { text: message.text } })
    const linked = await b.linked('agent.send', message)
    expect(linked).toEqual({ ok: true, value: { text: `deploy with ${keyPlaceholder}` } })
    expect(leaks([linked])).toEqual([])
    expect(await b.linked('agent.send', { sessionId: SESSION.id, text: 'hello' })).toEqual({ ok: true, value: undefined })
    expect(sentToSession).toHaveLength(3)
  })

  it.each([
    ['Send as is', () => ({ reveal: [keyPlaceholder] })],
    ['a level', () => ({ override: { level: 'off', mode: 'mask' }, reveal: [] })],
  ])('takes %s of a side question from a window of this Machine, and refuses it to a Linked machine (worfy-polish ticket 309)', async (_name, choice) => {
    const masking = choice()
    const b = await bench(new MaskingStore(file))
    await b.window('agent.start', { cwd: repo })
    const aside = { sessionId: SESSION.id, id: 'q1', question: `what is ${keyPlaceholder}`, masking }
    expect(await b.window('agent.sideQuestion', aside)).toEqual({ ok: true, value: { refused: null } })
    expect(askedAside).toEqual([{ question: aside.question, choice: masking }])
    expect(await b.linked('agent.sideQuestion', aside)).toEqual({ ok: false, error: expect.stringContaining(MASKING_STAYS_HERE) })
    expect(askedAside).toHaveLength(1)
    // Its question without choices is asked as before.
    expect(await b.linked('agent.sideQuestion', { sessionId: SESSION.id, id: 'q2', question: 'which port?' })).toEqual({ ok: true, value: { refused: null } })
    expect(askedAside[1]).toEqual({ question: 'which port?', choice: undefined })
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
  async function history({ withCodex = true, elsewhere = null }: { withCodex?: boolean; elsewhere?: string | null } = {}) {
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
          claudeHomeHandlers(registry, subscriptions, undefined, () => [{ path: repo }], undefined, undefined, withCodex ? { ...codex, elsewhere: async () => elsewhere } : NO_CODEX_SESSIONS, codexSubagents, push, masking),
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

  it.each([
    ['Claude Code', SESSION],
    ['Codex', CODEX],
  ])('a Session of %s without a table, read by a Linked machine and resumed here: its first message with a placeholder has the line for the model, the next one not (worfy-polish ticket 306)', async (_name, read) => {
    const h = await history()
    try {
      // Masking was off when the Session ran: nothing was masked, and its model never had the line.
      h.store.dropTable(read)
      if (read === CODEX) await h.window('claudeHome.sessions', { projectRoot: repo })
      await h.linked('claudeHome.transcript', { projectRoot: repo, sessionId: read.id })
      const placeholder = placeholderOf(h.store, read, TOKEN)
      expect(placeholder).toMatch(/^‹API_KEY_\d›$/)

      // After a restart, as Session.send gives a message to the driver.
      const resumed = () => new SessionMasker({ settings: () => ({ level: 'secrets' }), store: new MaskingStore(file), copiesDir: join(root, 'masked') }, read.vendor, repo, read.id)
      const give = (masker: SessionMasker, text: string): string => {
        const given = masker.forDriver(masker.message(text, [], read.id).text, [], read.id)
        masker.turnBegan(read.id)
        return given
      }
      const masker = resumed()
      expect(masker.preview(`rotate ${TOKEN}`, read.id)).toBe(`rotate ${placeholder}\n\n${MODEL_LINE}`)
      expect(give(masker, 'hello')).toBe('hello')
      expect(give(masker, `rotate ${TOKEN}`)).toBe(`rotate ${placeholder}\n\n${MODEL_LINE}`)
      expect(give(masker, `again ${TOKEN}`)).toBe(`again ${placeholder}`)
      expect(give(resumed(), `again ${TOKEN}`)).toBe(`again ${placeholder}`)
    } finally {
      await h.close()
    }
  })

  it('gives a Linked machine where Codex looked with the value in the folder masked, saves it in no table, and gives a window the folder', async () => {
    const said = (key: string): string => `Codex looked in /work/${key}; older conversations are in ~/.codex`
    const h = await history({ elsewhere: said(TOKEN) })
    try {
      const { codexElsewhere } = (await h.linked('claudeHome.sessions', { projectRoot: repo })) as { codexElsewhere?: string }
      expect(realIn([codexElsewhere])).toEqual([])
      expect(codexElsewhere).toMatch(/^Codex looked in /)
      expect(codexElsewhere).toMatch(/older conversations are in ~\/\.codex$/)
      expect(Object.keys(h.store.table({ vendor: 'codex', id: '' }).snapshot().values)).toEqual([])
      expect(await h.window('claudeHome.sessions', { projectRoot: repo })).toMatchObject({ codexElsewhere: said(TOKEN) })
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

  it('counts the real value behind a placeholder of the file for a window, the placeholder with asModel, and no value for a Linked machine (worfy-polish ticket 524)', async () => {
    const h = await history()
    const said = ['log', 'warn', 'error'].map((name) => vi.spyOn(console, name as 'log').mockImplementation(() => undefined))
    try {
      writeFileSync(
        join(h.folder, `${SESSION.id}.jsonl`),
        `${JSON.stringify({ type: 'user', uuid: 'u1', cwd: repo, message: { role: 'user', content: `mail ${emailPlaceholder}, then ${emailPlaceholder}` } })}\n`,
      )
      const find = (query: string, more: object = {}) => ({ projectRoot: repo, sessionId: SESSION.id, query, before: 1_000_000, ...more })
      const name = emailPlaceholder.slice(1, -1)
      const window = async (query: string, more?: object) => ((await h.window('claudeHome.transcriptFind', find(query, more))) as { total: number }).total
      expect([await window(EMAIL), await window(name)]).toEqual([2, 0])
      expect([await window(EMAIL, { asModel: true }), await window(name, { asModel: true })]).toEqual([0, 2])
      const linked = async (query: string) => ((await h.linked('claudeHome.transcriptFind', find(query))) as { total: number }).total
      expect([await linked(EMAIL), await linked(name)]).toEqual([0, 2])
      // A table that cannot be read shows the placeholders in the chat, and find counts them.
      vi.spyOn(h.store, 'values').mockImplementation(() => {
        throw new Error('the table cannot be read')
      })
      expect([await window(EMAIL), await window(name)]).toEqual([0, 2])
      expect(realIn(said.flatMap((spy) => spy.mock.calls.map((call) => call.map(String))))).toEqual([])
    } finally {
      vi.restoreAllMocks()
      await h.close()
    }
  })

  it('reads the markdown of each answer once for all the letters of a find, and anew when the table changes (worfy-polish ticket 524)', async () => {
    const h = await history()
    try {
      const ANSWERS = 200
      const run = (texts.run += 1)
      const answers = Array.from({ length: ANSWERS }, (_, at) => agentSays(`w${at}`, [{ type: 'text', text: `Answer ${run}.${at}: **${emailPlaceholder}**` }]))
      writeFileSync(join(h.folder, `${SESSION.id}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'u1', cwd: repo, message: { role: 'user', content: 'go' } })}\n${answers.join('\n')}\n`)
      const total = async (query: string) => ((await h.window('claudeHome.transcriptFind', { projectRoot: repo, sessionId: SESSION.id, query, before: 1_000_000 })) as { total: number }).total
      texts.read = 0
      for (const length of [4, 5, 6, EMAIL.length]) expect(await total(EMAIL.slice(0, length))).toBe(ANSWERS)
      expect(texts.read).toBe(ANSWERS)
      // A message sent meanwhile saves the table again: with the same values nothing is read anew, with one more all is.
      h.store.saveTable(SESSION, h.store.table(SESSION))
      expect(await total(EMAIL)).toBe(ANSWERS)
      expect(texts.read).toBe(ANSWERS)
      const table = h.store.table(SESSION)
      table.placeholderFor('EMAIL', 'olga.made-up@example.com')
      h.store.saveTable(SESSION, table)
      expect(await total(EMAIL)).toBe(ANSWERS)
      expect(texts.read).toBe(2 * ANSWERS)
    } finally {
      await h.close()
    }
  })

  it('with a table that cannot be written a Linked machine gets every answer all the same, masked, and the log says so (worfy-polish ticket 475)', async () => {
    const h = await history()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // The Codex Sessions of the Project are named first, as the window's list would.
    await h.window('claudeHome.sessions', { projectRoot: repo })
    writeFileSync(
      join(h.folder, `${BOUND}.jsonl`),
      [
        userSays('b0', `rotate ${TOKEN}`),
        agentSays('b1', [{ type: 'tool_use', id: 'toolu_b1', name: 'Bash', input: { command: `GITHUB_TOKEN=${TOKEN} ticket claim demo-epic 03` } }]),
      ].join('\n') + '\n',
    )
    const save = vi.spyOn(h.store, 'saveTable').mockImplementation(() => {
      throw new Error('ENOSPC')
    })
    try {
      const claude = { projectRoot: repo, sessionId: SESSION.id }
      const thread = { projectRoot: repo, sessionId: CODEX.id }
      const bound = { projectRoot: repo, sessionId: BOUND }
      const calls: [string, object, string][] = [
        ['claudeHome.transcript', claude, '‹API_KEY_2›'],
        ['claudeHome.transcript', { ...claude, back: { bytes: 64 * 1024 } }, '‹API_KEY_2›'],
        ['claudeHome.transcript', thread, '‹API_KEY_2›'],
        ['claudeHome.subagentTranscript', { ...claude, agentId: AGENT }, '‹API_KEY_2›'],
        ['claudeHome.subagents', claude, '‹API_KEY_2›'],
        ['claudeHome.subagents', thread, '‹API_KEY_1›'],
        ['claudeHome.watchSubagents', claude, '‹API_KEY_2›'],
        ['claudeHome.sessions', { projectRoot: repo }, 'rotate ‹API_KEY_1›'],
        ['claudeHome.search', { projectRoot: repo, query: 'rotate' }, 'rotate ‹API_KEY_1›'],
        ['bindings.signals', bound, 'GITHUB_TOKEN=‹API_KEY_1› ticket claim'],
        ['bindings.signals', thread, 'GITHUB_TOKEN=‹API_KEY_2› ticket claim'],
        ['bindings.watchSignals', bound, 'GITHUB_TOKEN=‹API_KEY_1› ticket claim'],
      ]
      for (const [channel, input, shown] of calls) {
        const answer = JSON.stringify(await h.linked(channel, input))
        expect(answer, channel).toContain(shown)
        expect(realIn([answer]), channel).toEqual([])
      }
      const find = { ...claude, query: TOKEN.slice(0, 20), before: 1_000_000 }
      expect(await h.linked('claudeHome.transcriptFind', find)).toEqual({ found: true, hits: [], total: 0, skipped: 0 })
      expect(save).toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('were not saved'), expect.any(Error))
      expect(realIn(warn.mock.calls.map((call) => call.map(String)))).toEqual([])
      // The window reads the records as they are, as ever.
      expect(realIn([await h.window('claudeHome.transcript', claude)])).toEqual([KEY, EMAIL, TOKEN])
      await h.linked('claudeHome.unwatchSubagents', claude)
      await h.linked('bindings.unwatchSignals', bound)
    } finally {
      save.mockRestore()
      warn.mockRestore()
      await h.close()
    }
  })

  it('with a table that can be neither written nor read a Linked machine gets no text of the Session (worfy-polish ticket 475)', async () => {
    const h = await history()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const fail = (): never => {
      throw new Error('EIO')
    }
    const spies = [vi.spyOn(h.store, 'saveTable').mockImplementation(fail), vi.spyOn(h.store, 'table').mockImplementation(fail)]
    try {
      const answer = await h.linked('claudeHome.transcript', { projectRoot: repo, sessionId: SESSION.id })
      expect(JSON.stringify(answer)).toContain(NOT_SHOWN)
      expect(realIn([answer])).toEqual([])
    } finally {
      for (const spy of spies) spy.mockRestore()
      warn.mockRestore()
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
    table.hide(PIECE)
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
        table.hide(HAND)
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
      table.hide(UNDER)
      table.hide(SPLIT)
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

  it('leaves the words of a title, a snippet and the transcript whole when a password of one letter lies in the saved table (worfy-polish ticket 361)', async () => {
    const h = await history()
    try {
      const titled = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c'
      writeFileSync(join(h.folder, `${titled}.jsonl`), `${userSays('t1', 'batch of a Subagent')}\n${userSays('t2', 'curl -u a:b for the batch')}\n`)
      const session: MaskedSession = { vendor: 'claude', id: titled }
      const table = h.store.table(session)
      const placeholder = table.placeholderFor('PASSWORD', 'b')
      h.store.saveTable(session, table)
      type Titles = { history: { sessionId: string; title?: string }[] }
      const sessions = (await h.linked('claudeHome.sessions', { projectRoot: repo })) as Titles
      expect(sessions.history.find((each) => each.sessionId === titled)?.title).toBe('batch of a Subagent')
      const found = (await h.linked('claudeHome.search', { projectRoot: repo, query: 'Subagent' })) as { hits: { sessionId: string; title?: string }[] }
      expect(found.hits.find((hit) => hit.sessionId === titled)?.title).toBe('batch of a Subagent')
      const read = JSON.stringify(await h.linked('claudeHome.transcript', { projectRoot: repo, sessionId: titled }))
      expect(read).toContain('batch of a Subagent')
      expect(read).toContain(`curl -u a:${placeholder} for the batch`)
    } finally {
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
