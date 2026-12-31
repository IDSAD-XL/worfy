// What a phone hears of the chats of this Machine (worfy-mobile ticket 18). `agent.follow` narrows the events of
// `agent.event` to the Sessions its caller names, and `brief` cuts the inputs and the output of tools, there and in
// `claudeHome.transcript`. Nobody who never called it notices: a window, an older worfy at the other end of a Link. What
// waits for the person comes whole from every Session.
//
// The real handlers run over a stand-in registry of two Sessions, a Claude home in a temporary folder, and link peers
// without a network: what the adapter would send over each connection is kept here. No Claude Code and no Codex starts.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textForLinked } from '../../src/main/agent/client-events'
import type { EventSink, SessionRegistry } from '../../src/main/agent/session'
import { followSessions, hears } from '../../src/main/agent/follow'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { ClientRegistry, type Client } from '../../src/main/clients'
import { agentHandlers } from '../../src/main/ipc/agent'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { PushScheduler } from '../../src/main/push/scheduler'
import { NO_CODEX_SESSIONS } from '../../src/main/vendors/codex/sessions-on-canvas'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { InvokeOutput } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

const env = await vi.hoisted(async () => {
  // Before any module of main is imported: nothing here may reach worfy's own data folder or the Claude home.
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-agent-follow-env-')))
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

const WINDOW_URL = 'app://worfy/index.html'
/** The most characters of a tool's input or output a brief event holds. */
const BRIEF = 2000
/** A word of the Project's own list: Masking hides it from every Linked machine. */
const HIDDEN = 'nightingale-harbour'
const ONE = '0d6f4c9e-1111-4222-8333-000000000001'
const TWO = '0d6f4c9e-1111-4222-8333-000000000002'
const CODEX = '0199a7c2-0000-7000-8000-000000000003'

type Listener = (event: IpcMainInvokeEvent, input: unknown) => Promise<IpcResult<unknown>>
type Heard = { sessionId: string; event: AgentEvent }
type Transcript = InvokeOutput<'claudeHome.transcript'>

let root: string
let repo: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-agent-follow-')))
  repo = join(root, 'demo')
  mkdirSync(repo, { recursive: true })
})

afterEach(() => removeTestTree(root))
afterAll(() => removeTestTree(env.scratch))

const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false })
const piece = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })
const called = (id: string, name: string, input: unknown): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null })
const gave = (toolUseId: string, content: string): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError: false, parentToolUseId: null })
const LONG = 'line of a build log\n'.repeat(1000)
const permission: OpenRequestEvent = {
  type: 'permission_request',
  requestId: 'r1',
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId: 't1',
  input: { command: LONG },
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
}
const question: OpenRequestEvent = {
  type: 'question_request',
  requestId: 'q1',
  toolUseId: 't2',
  questions: [{ question: 'Which build?', header: 'Build', multiSelect: false, options: [{ label: 'The last one', description: LONG, preview: LONG }] }],
}

/** A phone, or a computer with an older worfy: what came over its connection, and its calls. */
interface Linked {
  peer: LinkPeer
  heard: Heard[]
  call: (channel: string, input: unknown) => Promise<IpcResult<unknown>>
  follow: (sessions: string[], brief?: boolean) => Promise<IpcResult<unknown>>
}

/** The records of a transcript, one a line, as Claude Code writes them. */
function transcriptOf(sessionId: string, blocks: readonly { role: 'user' | 'assistant'; content: unknown }[]): string {
  return blocks
    .map(({ role, content }, at) => JSON.stringify({ isSidechain: false, sessionId, cwd: repo, type: role, uuid: `u${at}`, timestamp: new Date(1_790_000_000_000 + at * 1000).toISOString(), message: { id: `msg_${at}`, model: 'claude-opus-5-5', role, content } }) + '\n')
    .join('')
}

async function bench({ codex = [] as AgentEvent[] } = {}) {
  const store = new MaskingStore(maskingFile(join(root, 'data')))
  const settings = () => ({ level: 'secrets' as const, ownWords: [HIDDEN] })
  const session = (id: string) => {
    const masker = new SessionMasker({ settings, store, copiesDir: join(root, 'masked') }, 'claude', repo, id)
    return { id, sdkId: id, cwd: repo, openRequests: () => [permission, question], inputMasking: () => ({ masker, id }) }
  }
  const live = new Map([ONE, TWO].map((id) => [id, session(id)]))
  let sink: EventSink | undefined
  const registry = {
    start: (_cwd: string, _resume: string | undefined, events: EventSink) => {
      sink = events
      return live.get(ONE)
    },
    // As SessionRegistry: `get` knows every id a Session ever had, `find` the ones it has now.
    get: (id: string) => {
      const found = live.get(id)
      if (found === undefined) throw new Error(`No live Session ${id}`)
      return found
    },
    find: (id: string) => [...live.values()].find((each) => each.id === id || each.sdkId === id),
    list: () => [],
    noteInput: () => undefined,
    masking: { settings, store, copiesDir: join(root, 'masked') },
    vendorOf: () => 'claude',
  } as unknown as SessionRegistry

  const windowHeard: Heard[] = []
  const windowSender = { id: 1, isDestroyed: () => false, once: () => undefined, send: (channel: string, payload: unknown) => channel.endsWith('agent.event') && windowHeard.push(payload as Heard) } as unknown as Client
  const clients = new ClientRegistry(() => [windowSender])

  const home = join(root, 'claude-home')
  const folder = join(home, 'projects', projectDirName(repo))
  mkdirSync(folder, { recursive: true })
  mkdirSync(join(home, 'sessions'), { recursive: true })
  const homeRegistry = new ClaudeHomeRegistry({ home, listWorktrees: async () => [repo], isAlive: async () => false })
  const modules = {
    './agent.ts': async () =>
      agentHandlers(
        () => registry,
        { target: (cwd) => ({ projectRoot: repo, cwd, attachmentsDir: join(root, 'attachments') }), pickFiles: async () => [], imagesDir: () => join(root, 'images') },
        (send) => clients.broadcast(send),
        () => [{ path: repo }],
        undefined,
        undefined,
        () => store,
      ),
    './claude-home.ts': async () =>
      claudeHomeHandlers(
        homeRegistry,
        new ClaudeHomeSubscriptions(homeRegistry, new Set()),
        undefined,
        () => [{ path: repo }],
        undefined,
        undefined,
        { ...NO_CODEX_SESSIONS, transcript: async (_root: string, id: string) => (id === CODEX ? codex : null) },
        undefined,
        new PushScheduler(),
        async () => ({ settings, store }),
      ),
  }
  const listeners = new Map<string, Listener>()
  const windowIpc: IpcMainLike = { handle: (channel, listener) => void listeners.set(channel, listener as Listener) }
  await registerIpc(windowIpc, { modules, isTrustedSender: (url) => url === WINDOW_URL })
  const adapter = await createLinkIpc({ modules, isLinked: () => true })
  const window = (channel: string, input: unknown) => listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: WINDOW_URL }, sender: windowSender } as unknown as IpcMainInvokeEvent, input)
  await window('agent.start', { cwd: repo })

  /** A new connection of Machine `machineId`, with access on. */
  const connect = (machineId: string, level: 'all' | 'read' = 'all'): Linked => {
    const heard: Heard[] = []
    const peer = new LinkPeer({
      machineId,
      describe: () => machineId,
      push: (channel, payload) => channel === 'agent.event' && heard.push(payload as Heard),
      local: () => ({ id: 'beta-machine', name: 'beta', protocol: 3, build: 'test' }),
      addClient: (client) => clients.add(client),
      warn: () => undefined,
    })
    peer.setAccess(level)
    const call = (channel: string, input: unknown) => adapter.call(peer, channel, input, 'beta')
    return { peer, heard, call, follow: (sessions, brief = false) => call('agent.follow', { sessions, brief }) }
  }
  return {
    registry,
    window,
    windowHeard,
    connect,
    send: (sessionId: string, event: AgentEvent) => sink!(sessionId, event),
    /** The Session under `from` goes by `to` from now on, and says so. */
    rename: (from: string, to: string, newConversation: boolean) => {
      const renamed = live.get(from)!
      renamed.id = to
      renamed.sdkId = to
      live.set(to, renamed)
      sink!(to, { type: 'renamed', from, newConversation })
    },
    /** The Session `id` closes, and a new one goes on with its conversation. */
    restart: (id: string) => {
      const closed = live.get(id)
      for (const [each, at] of live) if (at === closed) live.delete(each)
      live.set(id, session(id))
    },
    /** Writes the transcript of Session ONE. */
    write: (blocks: Parameters<typeof transcriptOf>[1]) => writeFileSync(join(folder, `${ONE}.jsonl`), transcriptOf(ONE, blocks)),
    writeSubagent: (agentId: string, blocks: Parameters<typeof transcriptOf>[1]) => {
      mkdirSync(join(folder, ONE, 'subagents'), { recursive: true })
      writeFileSync(join(folder, ONE, 'subagents', `agent-${agentId}.jsonl`), transcriptOf(ONE, blocks))
    },
  }
}

const OK = { ok: true, value: {} }
const kinds = (heard: readonly Heard[]): string[] => heard.map(({ sessionId, event }) => `${sessionId === ONE ? 'one' : sessionId === TWO ? 'two' : sessionId} ${event.type}`)
/** The value of an answer that must be one. */
const valueOf = <T,>(answer: IpcResult<unknown>): T => {
  if (!answer.ok) throw new Error(answer.error)
  return answer.value as T
}

describe('agent.follow', () => {
  it('a client that never called it hears every Session, whole: a window, and an older worfy over a Link', async () => {
    const b = await bench()
    const old = b.connect('older')
    const phone = b.connect('phone')
    expect(await phone.follow([TWO], true)).toEqual(OK)
    const sent: Heard[] = [
      { sessionId: ONE, event: says('Reading the log') },
      { sessionId: ONE, event: called('t1', 'Write', { file_path: 'a.txt', content: LONG }) },
      { sessionId: TWO, event: gave('t1', LONG) },
      { sessionId: TWO, event: says('Done') },
    ]
    for (const { sessionId, event } of sent) b.send(sessionId, event)
    expect(b.windowHeard).toEqual(sent)
    expect(old.heard).toEqual(sent)
    expect(kinds(phone.heard)).toEqual(['two tool_result', 'two text'])
  })

  it('two phones follow different Sessions, and each hears its own; a new call takes the place of the last one', async () => {
    const b = await bench()
    const [first, second] = [b.connect('first-phone'), b.connect('second-phone')]
    await first.follow([ONE])
    await second.follow([TWO])
    b.send(ONE, says('from one'))
    b.send(TWO, says('from two'))
    expect(kinds(first.heard)).toEqual(['one text'])
    expect(kinds(second.heard)).toEqual(['two text'])
    await first.follow([TWO])
    b.send(ONE, says('from one again'))
    b.send(TWO, says('from two again'))
    expect(kinds(first.heard)).toEqual(['one text', 'two text'])
    expect(kinds(second.heard)).toEqual(['two text', 'two text'])
  })

  it('what waits for the person comes whole from every Session, and so does what became of it', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([], true)
    const resolved: AgentEvent[] = [
      { type: 'permission_resolved', requestId: 'r1', decision: 'allow' },
      { type: 'question_resolved', requestId: 'q1', outcome: 'answered', answers: { 'Which build?': LONG } },
    ]
    for (const event of [permission, question, ...resolved, says('not followed'), gave('t1', LONG)]) b.send(ONE, event)
    expect(phone.heard.map(({ event }) => event)).toEqual([permission, question, ...resolved])
    // A phone that comes later asks for them: whole too.
    expect(valueOf(await phone.call('agent.requests', { sessionId: ONE }))).toEqual({ requests: [permission, question] })
  })

  it('ends with the connection and with a change of the access level: the next one hears every Session again', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([ONE], true)
    phone.peer.close()
    const again = b.connect('phone')
    b.send(TWO, gave('t1', LONG))
    expect(phone.heard).toEqual([])
    expect(again.heard).toEqual([{ sessionId: TWO, event: gave('t1', LONG) }])

    await again.follow([ONE])
    again.peer.setAccess('read')
    b.send(TWO, says('heard'))
    expect(kinds(again.heard)).toEqual(['two tool_result', 'two text'])
  })

  it('is open to read-only access, and refused to a window of this Machine, which hears every Session', async () => {
    const b = await bench()
    const phone = b.connect('phone', 'read')
    expect(await phone.follow([ONE])).toEqual(OK)
    expect(await b.window('agent.follow', { sessions: [ONE], brief: true })).toMatchObject({ ok: false })
    b.send(TWO, says('heard here'))
    expect(kinds(b.windowHeard)).toEqual(['two text'])
    expect(phone.heard).toEqual([])
  })

  it('goes on with a Session that gets another id: its own in place of the temporary one, and a new one after /clear', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([ONE])
    b.rename(ONE, 'its-own-id', false)
    b.send('its-own-id', says('under its own id'))
    b.rename('its-own-id', 'after-clear', true)
    b.send('after-clear', says('a new conversation'))
    b.send(TWO, says('another Session'))
    expect(kinds(phone.heard)).toEqual(['its-own-id renamed', 'its-own-id text', 'after-clear renamed', 'after-clear text'])
  })

  it('a Session that closed and was started again under its own id is still followed', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([ONE])
    b.rename(ONE, 'its-own-id', false)
    // The registry forgets every id of the closed Session; the next one has the last id alone.
    b.restart('its-own-id')
    b.send('its-own-id', says('after the restart'))
    expect(kinds(phone.heard)).toEqual(['its-own-id renamed', 'its-own-id text'])
  })

  it('a Session followed before it runs is heard once it does', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    expect(await phone.follow(['not-running'])).toEqual(OK)
    b.send(ONE, says('another Session'))
    b.rename(ONE, 'not-running', false)
    expect(kinds(phone.heard)).toEqual(['not-running renamed'])
    // Two ids that name no live Session are not one Session.
    const client = {}
    followSessions(client, ['not-running'], false)
    expect(hears(client, 'closed-already', says('late'), () => undefined)).toBe('none')
  })

  it('a chat opened in the middle of an answer gets the text of it so far, masked', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([TWO])
    b.send(ONE, piece(`The first line names ${HIDDEN}.\nThe second line.\n`))
    expect(phone.heard).toEqual([])
    await phone.follow([ONE])
    b.send(ONE, piece('The third line.\nAnd'))
    const text = phone.heard.map(({ event }) => (event.type === 'delta' ? event.text : '')).join('')
    expect(text).toMatch(/^The first line names ‹WORD_1›\.\nThe second line\.\n/)
  })

  it('a value read in a Session nobody follows is hidden in what comes of it later: a request, a question, the text of Needs you', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([TWO])
    const password = 'Vq9tramLk77'
    b.send(ONE, gave('t1', `DB_HOST=db.example.com\nDB_PASSWORD=${password}\n`))
    for (let step = 0; step < 1000; step++) b.send(ONE, says(`Step ${step}`))
    const command = `echo ${password} | docker login --password-stdin`
    b.send(ONE, { ...permission, input: { command } })
    b.send(ONE, { type: 'question_request', requestId: 'q1', toolUseId: 't2', questions: [{ question: `Use ${password}?`, header: 'Login', multiSelect: false, options: [{ label: 'Yes', description: command, preview: null }] }] })
    expect(kinds(phone.heard)).toEqual(['one permission_request', 'one question_request'])
    expect(JSON.stringify(phone.heard)).toContain('‹PASSWORD_1›')
    expect(JSON.stringify(phone.heard)).not.toContain(password)
    expect(textForLinked(b.registry, { id: ONE, cwd: repo }, (mask) => mask(command))).toBe('echo ‹PASSWORD_1› | docker login --password-stdin')
  })

  it('takes at most 20 Sessions', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    const ids = Array.from({ length: 21 }, (_, at) => `session-${at}`)
    expect(await phone.follow(ids.slice(1))).toEqual(OK)
    expect(await phone.follow(ids)).toMatchObject({ ok: false })
  })
})

describe('an answer still being written', () => {
  const line = (n: number): string => `Line ${n} of ${HIDDEN}.\n`
  const masked = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, at) => `Line ${from + at} of ‹WORD_1›.\n`).join('')
  const written = (heard: readonly Heard[]): string => heard.map(({ event }) => (event.type === 'delta' ? event.text : '')).join('')
  /** Lines `from` to `to`, each in two pieces. */
  const write = (b: Awaited<ReturnType<typeof bench>>, from: number, to: number): void => {
    for (let n = from; n <= to; n++) for (const part of [line(n).slice(0, 12), line(n).slice(12)]) b.send(ONE, piece(part))
  }

  it('comes from its beginning to a phone that opens the chat in the middle, while a second computer hears it all', async () => {
    const b = await bench()
    const computer = b.connect('computer')
    const phone = b.connect('phone')
    await phone.follow([TWO])
    write(b, 1, 4)
    expect(phone.heard).toEqual([])
    await phone.follow([ONE])
    write(b, 5, 6)
    // The last line is held back, as for everyone: a value may go on in the next one.
    expect(written(phone.heard)).toBe(masked(1, 5))
    expect(written(computer.heard)).toBe(masked(1, 5))
  })

  it('comes from its beginning again to a phone that went to another chat and came back', async () => {
    const b = await bench()
    b.connect('computer')
    const phone = b.connect('phone')
    await phone.follow([ONE])
    write(b, 1, 3)
    expect(written(phone.heard)).toBe(masked(1, 2))
    await phone.follow([TWO])
    write(b, 4, 5)
    await phone.follow([ONE])
    phone.heard.length = 0
    write(b, 6, 7)
    expect(written(phone.heard)).toBe(masked(1, 6))
  })

  it('comes to a second computer in the same pieces whatever a phone does', async () => {
    const heardBy = async (withPhone: boolean): Promise<Heard[]> => {
      const b = await bench()
      const phone = withPhone ? b.connect('phone') : null
      const computer = b.connect('computer')
      await phone?.follow([TWO])
      write(b, 1, 3)
      await phone?.follow([ONE], true)
      write(b, 4, 5)
      await phone?.follow([])
      write(b, 6, 7)
      b.send(ONE, says(Array.from({ length: 7 }, (_, at) => line(at + 1)).join('')))
      return computer.heard
    }
    const alone = await heardBy(false)
    expect(alone.map(({ event }) => (event.type === 'delta' ? event.text : event.type))).toEqual([1, 2, 3, 4, 5, 6].map((n) => masked(n, n)).concat('text'))
    expect(await heardBy(true)).toEqual(alone)
  })

  it('comes from its beginning over a new connection: what went to the lost one is not missing', async () => {
    const b = await bench()
    const before = b.connect('phone')
    write(b, 1, 3)
    before.peer.close()
    const after = b.connect('phone')
    write(b, 4, 5)
    expect(written(after.heard)).toBe(masked(1, 4))
  })

  it('waits for its end where a line that went out reads otherwise by now, and comes as it reads now to a phone that opens the chat', async () => {
    const b = await bench()
    const computer = b.connect('computer')
    const phone = b.connect('phone')
    await phone.follow([TWO])
    b.send(ONE, piece('Ask Kestrel.\nSecond.\n'))
    expect(await b.window('agent.maskPiece', { sessionId: ONE, value: 'Kestrel' })).toMatchObject({ ok: true })
    await phone.follow([ONE])
    b.send(ONE, piece('Third.\n'))
    expect(written(computer.heard)).toBe('Ask Kestrel.\n')
    expect(written(phone.heard)).toBe('Ask ‹SECRET_1›.\nSecond.\n')
  })

  it('stops for a phone that opens the chat once a value over several lines may have begun', async () => {
    const b = await bench()
    const computer = b.connect('computer')
    const phone = b.connect('phone')
    await phone.follow([TWO])
    write(b, 1, 3)
    expect(await b.window('agent.maskPiece', { sessionId: ONE, value: 'Nightjar plan\nstep one: Lisbon\nstep two: Porto' })).toMatchObject({ ok: true })
    b.send(ONE, piece('Nightjar plan\nstep one: Lisbon\n'))
    await phone.follow([ONE])
    b.send(ONE, piece('step two: Porto\nThe end.\nMore.\n'))
    expect(written(phone.heard)).toBe('')
    expect(written(computer.heard)).toBe(masked(1, 2))
  })
})

describe('brief', () => {
  /** The events a phone that follows ONE with `brief` gets of `events`. */
  const heardOf = async (...events: AgentEvent[]): Promise<AgentEvent[]> => {
    const b = await bench()
    const phone = b.connect('phone')
    await phone.follow([ONE], true)
    for (const event of events) b.send(ONE, event)
    return phone.heard.map(({ event }) => event)
  }

  it('cuts the output of a tool to 2 000 characters and says how many are missing; a shorter one and the words of the agent stay', async () => {
    const plain = [gave('t2', 'x'.repeat(BRIEF)), called('t3', 'Bash', { command: 'pnpm test' }), says(LONG), { type: 'thinking', text: LONG, messageId: 'm2', parentToolUseId: null } as const]
    expect(await heardOf(gave('t1', LONG), ...plain)).toEqual([{ ...gave('t1', LONG.slice(0, BRIEF)), cut: LONG.length - BRIEF }, ...plain])
  })

  it('cuts the long texts of an input and leaves the short ones whole', async () => {
    const input = { file_path: 'src/a-long-name.ts', edits: [{ old_string: 'a'.repeat(5000), new_string: 'b'.repeat(400), replace_all: true }] }
    const [event] = await heardOf(called('t1', 'MultiEdit', input))
    const left = BRIEF - 400 - input.file_path.length
    expect(event).toEqual({ ...called('t1', 'MultiEdit', { ...input, edits: [{ ...input.edits[0], old_string: 'a'.repeat(left) }] }), cut: 5000 - left })
  })

  it('an input of a thousand small parts keeps its own fields, and one of a thousand fields none', async () => {
    const [parts, fields] = await heardOf(
      called('t1', 'mcp__sheet__fill', { sheet: 'Totals', cells: Array.from({ length: 1000 }, (_, at) => at * 1000) }),
      called('t2', 'mcp__sheet__fill', Object.fromEntries(Array.from({ length: 1000 }, (_, at) => [`cell ${at}`, at]))),
    )
    expect(parts).toMatchObject({ input: { sheet: 'Totals' }, cut: expect.any(Number) })
    expect(fields).toMatchObject({ input: {}, cut: expect.any(Number) })
  })

  it('never cuts the questions of a call that asks the person', async () => {
    const ask = called('t1', 'AskUserQuestion', { questions: question.type === 'question_request' ? question.questions : [] })
    expect(await heardOf(ask)).toEqual([ask])
  })

  it('cuts after Masking and at whole characters: no part of a hidden value and no half of an emoji shows at the cut', async () => {
    for (let before = BRIEF - HIDDEN.length; before < BRIEF; before += 3) {
      const text = `${'x'.repeat(before - 1)} ${HIDDEN} ${'y'.repeat(BRIEF)}`
      const events = await heardOf(gave('t1', text), called('t2', 'Write', { content: text }))
      for (const event of events) {
        expect(JSON.stringify(event)).not.toContain('nigh')
        expect(event).toMatchObject({ cut: expect.any(Number) })
      }
      const shown = events[0]?.type === 'tool_result' ? events[0].content : ''
      expect(shown.replace(/ ‹WORD_1›.*$/, '').trimEnd()).toBe('x'.repeat(before - 1))
    }
    const [emoji] = await heardOf(gave('t1', `${'x'.repeat(BRIEF - 1)}\u{1F98A}${'y'.repeat(9)}`))
    expect(emoji).toMatchObject({ content: 'x'.repeat(BRIEF - 1), cut: 11 })
  })

  it('cuts a text of an input at whole characters and never inside a placeholder', async () => {
    const input = async (content: string): Promise<unknown> => {
      const [event] = await heardOf(called('t1', 'Write', { content }))
      return event?.type === 'tool_use' ? event.input : null
    }
    expect(await input(`${'x'.repeat(BRIEF - 1)}\u{1F98A}${'y'.repeat(9)}`)).toEqual({ content: 'x'.repeat(BRIEF - 1) })
    expect(await input(`${'x'.repeat(BRIEF - 4)} ${HIDDEN} ${'y'.repeat(9)}`)).toEqual({ content: `${'x'.repeat(BRIEF - 4)} ` })
  })

  it('a bracket like the one of a placeholder cuts nothing off by itself', async () => {
    const screen = `‹ Back\n${'x'.repeat(2 * BRIEF)}`
    expect(await heardOf(gave('t1', screen))).toEqual([{ ...gave('t1', screen.slice(0, BRIEF)), cut: screen.length - BRIEF }])
  })

  it('is one client’s own: the next one gets the event whole', async () => {
    const b = await bench()
    const phone = b.connect('phone')
    const computer = b.connect('computer')
    await phone.follow([ONE], true)
    b.send(ONE, gave('t1', LONG))
    expect(phone.heard).toMatchObject([{ event: { cut: LONG.length - BRIEF } }])
    expect(computer.heard).toEqual([{ sessionId: ONE, event: gave('t1', LONG) }])
  })

  /** One turn of an invented Session: a file read, a build, an edit, and what the agent said of them. */
  const turn = [
    { role: 'user' as const, content: 'Fix the build' },
    { role: 'assistant' as const, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm build' } }] },
    { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 't1', content: `${'x'.repeat(BRIEF - 6)} ${HIDDEN} ${LONG}` }] },
    { role: 'assistant' as const, content: [{ type: 'tool_use', id: 't2', name: 'Write', input: { file_path: 'src/a.ts', content: LONG } }] },
    { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 't2', content: 'File written' }] },
    { role: 'assistant' as const, content: [{ type: 'text', text: 'The build is green.' }] },
  ]
  const back = { bytes: 1024 * 1024 }

  it('claudeHome.transcript answers the same events as the live chat, cut; without it nothing changes', async () => {
    const b = await bench()
    b.write(turn)
    const phone = b.connect('phone')
    const ask = { projectRoot: repo, sessionId: ONE, back }
    const whole = valueOf<Transcript>(await phone.call('claudeHome.transcript', ask))
    const brief = valueOf<Transcript>(await phone.call('claudeHome.transcript', { ...ask, brief: true }))
    expect(JSON.stringify(whole)).not.toContain('"cut"')
    expect({ ...brief, events: [] }).toEqual({ ...whole, events: [] })
    expect(brief.events.map(({ type }) => type)).toEqual(whole.events.map(({ type }) => type))
    expect(JSON.stringify(brief)).not.toContain('nigh')
    const cut = brief.events.filter((event) => 'cut' in event)
    expect(cut.map((event) => (event.type === 'tool_result' ? event.toolUseId : event.type === 'tool_use' ? event.id : ''))).toEqual(['t1', 't2'])
    expect(JSON.stringify(brief).length).toBeLessThan(JSON.stringify(whole).length / 5)

    await phone.follow([ONE], true)
    for (const event of whole.events) b.send(ONE, event)
    expect(phone.heard.map(({ event }) => event)).toEqual(brief.events)
  })

  it('the rest of a cut text is read from the line of its event, without `brief`', async () => {
    const b = await bench()
    b.write(turn)
    const phone = b.connect('phone')
    const ask = { projectRoot: repo, sessionId: ONE }
    const brief = valueOf<Transcript>(await phone.call('claudeHome.transcript', { ...ask, back, brief: true }))
    const at = brief.events.findIndex((event) => event.type === 'tool_use' && event.id === 't2')
    const rest = valueOf<Transcript>(await phone.call('claudeHome.transcript', { ...ask, cursor: { offset: brief.offsets![at], fileId: brief.cursor.fileId }, maxBytes: 1 }))
    expect(rest.reset).toBe(false)
    expect(rest.events[0]).toMatchObject({ type: 'tool_use', id: 't2', input: { file_path: 'src/a.ts', content: LONG } })
  })

  it('a Subagent and a Codex thread are cut too, and a window that asks for it', async () => {
    const thread = [called('t1', 'shell', { command: 'pnpm build' }), gave('t1', LONG)]
    const b = await bench({ codex: thread })
    b.write(turn)
    b.writeSubagent('a1b2c3', turn)
    const phone = b.connect('phone')
    const cuts = (answer: IpcResult<unknown>): number => valueOf<Transcript>(answer).events.filter((event) => 'cut' in event).length
    expect(cuts(await phone.call('claudeHome.subagentTranscript', { projectRoot: repo, sessionId: ONE, agentId: 'a1b2c3', back, brief: true }))).toBe(2)
    expect(cuts(await phone.call('claudeHome.transcript', { projectRoot: repo, sessionId: CODEX, back, brief: true }))).toBe(1)
    expect(cuts(await b.window('claudeHome.transcript', { projectRoot: repo, sessionId: ONE, back, brief: true }))).toBe(2)

    // The rest of a cut text of a Codex thread: read on from the number of its event.
    const rest = valueOf<Transcript>(await phone.call('claudeHome.transcript', { projectRoot: repo, sessionId: CODEX, cursor: { offset: 1, fileId: valueOf<Transcript>(await phone.call('claudeHome.transcript', { projectRoot: repo, sessionId: CODEX, back, brief: true })).cursor.fileId } }))
    expect(rest.events).toEqual([thread[1]])
  })

  it('a Subagent and a Codex thread are cut after Masking: no part of a hidden value shows at the cut', async () => {
    const b = await bench({ codex: [gave('t1', `${'x'.repeat(BRIEF - 6)} ${HIDDEN} ${LONG}`)] })
    b.write(turn)
    b.writeSubagent('a1b2c3', turn)
    const phone = b.connect('phone')
    const outputs = (answer: IpcResult<unknown>): string[] => valueOf<Transcript>(answer).events.flatMap((event) => (event.type === 'tool_result' && event.cut !== undefined ? [event.content] : []))
    const shown = [`${'x'.repeat(BRIEF - 6)} `]
    expect(outputs(await phone.call('claudeHome.subagentTranscript', { projectRoot: repo, sessionId: ONE, agentId: 'a1b2c3', back, brief: true }))).toEqual(shown)
    expect(outputs(await phone.call('claudeHome.transcript', { projectRoot: repo, sessionId: CODEX, back, brief: true }))).toEqual(shown)
  })
})
