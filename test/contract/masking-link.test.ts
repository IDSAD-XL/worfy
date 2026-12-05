// The real values of Masking stay on this Machine (worfy-prompt-privacy ticket 08; the epic's spec, Seam 2, Link).
// The events of a Session carry placeholders only; the chat of a window on this Machine reads the table
// "placeholder → value" of its Session through `agent.maskingTable`, a `local` channel. A Linked machine hears the
// same events and calls the same `project` channels, through the link adapter (src/main/link/ipc-adapter.ts), but
// never reaches the table: no real value gets there. A new store over the same file stands for a restart of worfy.
// The input field's Masking (ticket 06) is the same: its channels are `local`, and a Linked machine cannot send a
// placeholder as is, which would open a real value of the table to the agent and to the events it hears.
//
// The real agent handlers run over a stand-in Session registry (no Claude Code, no Codex), a store in a temporary
// folder, and a link peer without a network: what the adapter would send over the connection is kept here.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventSink, SessionRegistry } from '../../src/main/agent/session'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { agentHandlers, MASKING_STAYS_HERE } from '../../src/main/ipc/agent'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { createLinkIpc, LinkPeer, notOpenRefusal, type LinkIpcAdapter } from '../../src/main/link/ipc-adapter'
import { MaskingStore, maskingFile, type MaskedSession } from '../../src/main/masking/store'
import type { AgentEvent } from '../../src/shared/agent/events'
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
