// What is told of a Session outside its events goes to a Linked machine masked (worfy-polish ticket 272): the Asks of a
// Project (`asks.get`, `asks.changed`) and the notifications. A window and this Machine's own display get the same text
// with the real values. The app's own handlers, hub and Notifier run over a stand-in registry of Sessions whose Masking
// is real: a SessionMasker and a MaskingStore over a file of the test's own.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { everyClientSink, NOT_SHOWN, requestsForLinked, type MaskedSessions } from '../../src/main/agent/client-events'
import { PROFILE_CHANGE_OPTIONS } from '../../src/main/agent/profile-change'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { AsksHub, type ProjectAskSources } from '../../src/main/asks/hub'
import { requestOf } from '../../src/main/asks/sources'
import { asksHandlers } from '../../src/main/ipc/asks'
import { registerIpc } from '../../src/main/ipc/index'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { installNotifications, Notifier, NOTIFY_INTERVAL_MS, TicketNotes, type Note, type SharedNote, type SharedTicketNote, type TicketNote } from '../../src/main/notify'
import { claudeAlwaysScope, CLAUDE_PERMISSION_OPTIONS, productWriteOptions } from '../../src/main/vendors/claude/session'
import { CODEX_APPROVAL_OPTIONS } from '../../src/main/vendors/codex/approvals'
import { mcpCallTitle } from '../../src/shared/agent/codex-request'
import { OWN_OPTION_LABELS, type AgentEvent, type OpenRequestEvent, type PermissionOption } from '../../src/shared/agent/events'
import { ASK_KINDS, ASK_TEXT_MAX, type Ask, type AskList, type AskSourceSession, type ProductTurn } from '../../src/shared/asks/asks'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import type { Ticket } from '../../src/shared/workflow/types'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))

/** Made-up values, put together at run time, so no file of the repository holds a key-shaped string. */
const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
const fence = (word: string): string => ['-----', word, ' PRIVATE', ' KEY-----'].join('')
/** A word no detector finds: hidden by hand in the Session's table alone. */
const BY_HAND = 'Nightjar'
const PROJECT = 'demo-00000011'
const ID = '0d6f4c9e-1111-4222-8333-944455556666'
const WINDOW = 1
const LINKED = 'link:alpha/1'

let root: string
let repo: string
let store: MaskingStore
let settings: MaskingSettings
/** The live Sessions of the registry, by id, with their open requests. */
let live: Map<string, { requests: OpenRequestEvent[]; vendorId: string | null; masker: SessionMasker }>
let sessions: MaskedSessions

const addSession = (id: string, options: { vendor?: VendorId; vendorId?: string | null } = {}): void => {
  const masker = new SessionMasker(sessions.masking!, options.vendor ?? 'claude', repo, undefined)
  live.set(id, { requests: [], vendorId: options.vendorId === undefined ? id : options.vendorId, masker })
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-linked-texts-')))
  repo = join(root, 'demo')
  mkdirSync(repo)
  store = new MaskingStore(maskingFile(join(root, 'data')))
  settings = { level: 'secrets' }
  live = new Map()
  const session = (id: string) => {
    const found = live.get(id)
    return found === undefined ? undefined : { id, cwd: repo, openRequests: () => found.requests, inputMasking: () => ({ masker: found.masker, id: found.vendorId }) }
  }
  sessions = {
    get: (id: string) => session(id),
    find: (id: string) => session(id),
    vendorOf: () => 'claude',
    masking: { settings: () => settings, store, copiesDir: join(root, 'masked') },
  } as unknown as MaskedSessions
  addSession(ID)
  // «Mask» on a selection of the input field.
  live.get(ID)!.masker.maskPiece(BY_HAND, ID)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

const permission = (input: unknown, toolName = 'Bash'): OpenRequestEvent => ({
  type: 'permission_request',
  requestId: 'r1',
  subject: toolName,
  toolName,
  toolUseId: null,
  input,
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
})
const question = (text: string): OpenRequestEvent => ({
  type: 'question_request',
  requestId: 'q1',
  toolUseId: 't1',
  questions: [{ question: text, header: '', multiSelect: false, options: [{ label: 'yes', description: '', preview: null }] }],
})
/** What Codex asks as approvalAsk of src/main/vendors/codex/approvals.ts puts it. */
const codex = (input: { command: string | null; network?: unknown; stdin?: true }): OpenRequestEvent => ({
  ...(permission({ cwd: repo, ...input }, 'commandExecution') as Extract<OpenRequestEvent, { type: 'permission_request' }>),
  title: 'the title',
  description: 'the reason',
})
const values = (text: string): string[] => [TOKEN, BY_HAND, TOKEN.slice(0, 12)].filter((value) => text.includes(value))

describe('the Asks of a Project', () => {
  let hub: AsksHub
  let changed: (projectId: string | null) => void
  let read: () => ProjectAskSources
  let call: (sender: unknown) => Promise<AskList>
  const heard = new Map<number | string, AskList[]>()
  const senders = new Map<number | string, object>()

  const nothing: ProjectAskSources = { sessions: [], autopilot: null, tickets: [], pullRequests: null, readyToCheck: [], schedules: [] }
  const source = (id: string, parts: Partial<AskSourceSession> = {}): AskSourceSession => ({ id, title: id, requests: [], error: null, restart: null, product: null, poll: null, ...parts })
  /** The open requests of the live Session `id`, as the app's sources read them. */
  const asking = (id = ID): AskSourceSession => source(id, { requests: live.get(id)!.requests.map((request) => requestOf(request, 1)) })

  beforeEach(async () => {
    heard.clear()
    senders.clear()
    read = () => ({ ...nothing, sessions: [asking()] })
    hub = new AsksHub(
      {
        projects: () => [{ id: PROJECT, path: repo }],
        read: () => Promise.resolve(read()),
        listen: (listener) => {
          changed = listener
          return () => undefined
        },
        dataDir: () => join(root, 'data', PROJECT),
      },
      { gapMs: 0, now: () => Date.now() },
    )
    const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const module = asksHandlers(() => hub, () => new Set(), () => sessions)
    await registerIpc({ handle: (channel, listener) => void listeners.set(channel, listener) }, { modules: { './asks.ts': async () => module }, isTrustedSender: () => true })
    call = async (sender) => {
      const answer = (await listeners.get(`${IPC_CHANNEL_PREFIX}asks.get`)!({ senderFrame: { url: 'app://worfy/index.html' }, sender } as unknown as IpcMainInvokeEvent, { projectId: PROJECT })) as IpcResult<AskList>
      if (!answer.ok) throw new Error(answer.error)
      return answer.value
    }
  })

  afterEach(() => hub.close())

  const clientOf = (id: number | string): object => {
    let sender = senders.get(id)
    if (sender === undefined) {
      const lists: AskList[] = []
      heard.set(id, lists)
      senders.set(id, (sender = { id, isDestroyed: () => false, once: () => undefined, send: (channel: string, list: AskList) => void (channel.endsWith('asks.changed') && lists.push(list)) }))
    }
    return sender
  }
  const get = (id: number | string): Promise<AskList> => call(clientOf(id))
  /** The one Ask of the list client `id` reads now. */
  const one = async (id: number | string): Promise<Ask> => {
    const { asks } = await get(id)
    expect(asks).toHaveLength(1)
    return asks[0]!
  }

  it.each([
    ['the command of a permission request', () => permission({ command: `curl -H 'x: ${TOKEN}' ${BY_HAND}` }), `Bash: curl -H 'x: ${TOKEN}' ${BY_HAND}`, "Bash: curl -H 'x: ‹API_KEY_1›' ‹SECRET_1›"],
    ['a question', () => question(`Send ${TOKEN} to ${BY_HAND}?`), `Send ${TOKEN} to ${BY_HAND}?`, 'Send ‹API_KEY_1› to ‹SECRET_1›?'],
  ])('%s: a Linked machine reads names in the first list and in a changed one, a window the values', async (_name, request, real, masked) => {
    live.get(ID)!.requests = [request()]
    const [here, there] = [await get(WINDOW), await get(LINKED)]
    expect(here.asks.map((ask) => ask.text)).toEqual([real])
    expect(there.asks.map((ask) => ask.text)).toEqual([masked])
    // The rest of the Ask, and the list's revision, are one for both: the Linked machine answers by them.
    expect({ ...there, asks: there.asks.map((ask) => ({ ...ask, text: real })) }).toEqual(here)

    live.get(ID)!.requests = [question(`Again with ${TOKEN}?`)]
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)).toHaveLength(1))
    expect(heard.get(WINDOW)!.map((list) => list.asks[0]!.text)).toEqual([`Again with ${TOKEN}?`])
    expect(heard.get(LINKED)!.map((list) => list.asks[0]!.text)).toEqual(['Again with ‹API_KEY_1›?'])
    expect(values(JSON.stringify([there, heard.get(LINKED)]))).toEqual([])
    // Saved as a live event's are, so the chat of this Machine knows the name.
    expect(Object.values(store.table({ vendor: 'claude', id: ID }).snapshot().values)).toEqual([BY_HAND, TOKEN])
  })

  it('a round of questions a Session waits with: its titles are the agent\'s words, and a value in one is a name there (worfy-live-blocks ticket 06)', async () => {
    read = () => ({ ...nothing, sessions: [source(ID, { poll: { questions: [{ title: `Key ${TOKEN}` }, { title: BY_HAND }], since: 1 } })] })
    const here = await one(WINDOW)
    expect(here).toMatchObject({ kind: 'session-question', answerHere: false, target: { kind: 'session', sessionId: ID }, text: `2 questions: Key ${TOKEN}, ${BY_HAND}` })
    expect(await one(LINKED)).toEqual({ ...here, text: '2 questions: Key ‹API_KEY_1›, ‹SECRET_1›' })
    // An older worfy on the other Machine refuses a whole list with a kind it does not know: these are the kinds it knows.
    expect(ASK_KINDS).toEqual(['session-question', 'permission', 'run-cut-off', 'run-failed', 'session-error', 'session-cut-off', 'side-effects', 'schedule-paused', 'ticket', 'product-session', 'pull-requests', 'schedule-accept', 'checks'])
  })

  it('the name of the Session: masked there, also when the list cut it inside a value (worfy-mobile ticket 02)', async () => {
    live.get(ID)!.requests = [question('Go on?')]
    read = () => ({ ...nothing, sessions: [{ ...asking(), title: `rotate ${TOKEN}` }] })
    expect((await one(WINDOW)).title).toBe(`rotate ${TOKEN}`)
    expect((await one(LINKED)).title).toBe('rotate ‹API_KEY_1›')

    // As Claude Code names a Session by its first prompt: 200 characters, the last word a piece of a value.
    const head = `${'word '.repeat(37)}`
    const cut = `${head}${TOKEN.slice(0, 199 - head.length)}…`
    expect(cut).toHaveLength(200)
    read = () => ({ ...nothing, sessions: [{ ...asking(), title: cut }] })
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(WINDOW)!.at(-1)?.asks[0]?.title).toBe(cut))
    expect(heard.get(LINKED)!.at(-1)?.asks[0]?.title).toBe(`${head}…`)
  })

  it('the title main read from the history is whole: masked first, then cut to the length the Canvas shows (worfy-mobile ticket 02)', async () => {
    live.get(ID)!.requests = [question('Go on?')]
    // The value stands where the cut falls: cut first, a piece of it would stay.
    const head = 'word '.repeat(38)
    read = () => ({ ...nothing, sessions: [{ ...asking(), title: `${head}${TOKEN} and more` }] })
    expect((await one(WINDOW)).title).toBe(`${head}${TOKEN.slice(0, 199 - head.length)}…`)
    expect((await one(LINKED)).title).toBe(`${head}…`)
    // Without a space the title is cut all the same, and stays.
    read = () => ({ ...nothing, sessions: [{ ...asking(), title: 'x'.repeat(260) }] })
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)!.at(-1)?.asks[0]?.title).toBe(`${'x'.repeat(199)}…`))
    expect(heard.get(WINDOW)!.at(-1)?.asks[0]?.title).toBe(`${'x'.repeat(199)}…`)
  })

  it.each([
    ['of 199 characters', `${'word '.repeat(38)}goes on…`.padStart(199, 'w')],
    ['of 200 characters', `${'word '.repeat(38)}goes on…`.padStart(200, 'w')],
    ['of 200 characters without a space', `${'x'.repeat(199)}…`],
  ])('a question %s that ends with «…» keeps its last word there: only a title is cut by a list (worfy-mobile ticket 02)', async (_name, text) => {
    expect([199, 200]).toContain(text.length)
    live.get(ID)!.requests = [question(text)]
    expect((await one(WINDOW)).text).toBe(text)
    expect((await one(LINKED)).text).toBe(text)
  })

  it('masks the name of a tool and its command apart: a command that begins with a table is known as one', async () => {
    live.get(ID)!.requests = [permission({ command: 'password,id\nhunter2-Zq81,1' }, `mcp__${BY_HAND}`)]
    expect((await one(WINDOW)).text).toBe(`mcp__${BY_HAND}: password,id\nhunter2-Zq81,1`)
    expect((await one(LINKED)).text).toBe('mcp__‹SECRET_1›: password,id\n‹PASSWORD_1›,1')
  })

  it('the question about an MCP tool on Codex: masked as it came, then its hidden characters spelled out, in the Ask and in the status block (worfy-polish ticket 509)', async () => {
    const request = { ...permission({ text: 'an argument' }, 'mcp__x__read'), title: mcpCallTitle(`x\u200B${BY_HAND}\n`, 'read') } as OpenRequestEvent
    live.get(ID)!.requests = [request]
    expect((await one(WINDOW)).text).toBe(`Codex wants to call the tool read of the MCP server x\\u200B${BY_HAND}\\u000A`)
    expect((await one(LINKED)).text).toBe('Codex wants to call the tool read of the MCP server x\\u200B‹SECRET_1›\\u000A')
    const { projectStatusFacts } = await import('../../src/main/agent/app-orchestrators')
    const { ask } = projectStatusFacts({ requests: [request], tickets: null, snapshot: null, waveEpic: null })
    // A mask that hides the word at a boundary, as the detectors do: `\\u200B` spelled out before it ends in a letter.
    const mask = (text: string): string => text.replace(new RegExp(`(?<![A-Za-z0-9])${BY_HAND}`, 'gu'), '‹SECRET_1›')
    expect(ask?.(mask)).toBe('permission: Codex wants to call the tool read of the MCP server x\\u200B‹SECRET_1›\\u000A')
    expect(requestOf(request, 1).words?.(mask)).toBe('Codex wants to call the tool read of the MCP server x\\u200B‹SECRET_1›\\u000A')
  })

  it('names the network access a Codex request without a command asks for, its host masked apart from the words around it', async () => {
    const asks = (network: unknown, command: string | null = null): OpenRequestEvent => ({ ...permission({ command, cwd: repo, network }, 'commandExecution'), title: 'Codex wants to run a command', description: 'the registry' }) as OpenRequestEvent
    live.get(ID)!.requests = [asks({ host: `${BY_HAND}.example.com`, protocol: 'https' })]
    expect((await one(WINDOW)).text).toBe(`Network access to ${BY_HAND}.example.com (https)`)
    expect((await one(LINKED)).text).toBe('Network access to ‹SECRET_1›.example.com (https)')
    // Hidden by the own list, the words of the line itself stay.
    settings = { level: 'secrets', ownWords: ['network', 'access'] }
    expect((await one(LINKED)).text).toBe('Network access to ‹SECRET_1›.example.com (https)')
    // With a command the Ask is the command; without either, the request's own title as before.
    expect(requestOf(asks({ host: 'a.example.com', protocol: 'https' }, 'npm ci'), 1)).toEqual({ requestId: 'r1', type: 'permission', at: 1, text: 'npm ci', tool: 'commandExecution' })
    for (const network of [undefined, null, {}, { host: 7 }]) expect(requestOf(asks(network), 1)).toEqual({ requestId: 'r1', type: 'permission', at: 1, text: 'Codex wants to run a command' })
  })

  // worfy-polish ticket 295.
  it.each([
    ['input to a running command', { command: `${BY_HAND}\u0003`, stdin: true as const }, `Input to a running command: ${BY_HAND}\\u0003`, 'Input to a running command: ‹SECRET_1›\\u0003'],
    ['input Codex does not name', { command: null, stdin: true as const }, 'Input to a running command', 'Input to a running command'],
    ['network access', { command: null, network: { host: `one\u202E.${BY_HAND}`, protocol: 'https' } }, `Network access to one\\u202E.${BY_HAND} (https)`, 'Network access to one\\u202E.‹SECRET_1› (https)'],
  ])('says that a Codex request is for %s, hidden characters spelled out; worfy’s own words stay for a Linked machine', async (_name, input, here, there) => {
    settings = { level: 'secrets', ownWords: ['running', 'input', 'network'] }
    live.get(ID)!.requests = [codex(input)]
    expect([(await one(WINDOW)).text, (await one(LINKED)).text]).toEqual([here, there])
  })

  it('the request itself tells the card of a Linked machine that it is input to a running command', () => {
    live.get(ID)!.requests = [codex({ command: BY_HAND, stdin: true })]
    expect(requestsForLinked(sessions, sessions.get(ID))).toMatchObject([{ input: { command: '‹SECRET_1›', stdin: true } }])
  })

  it('a value the cut of the text would split is masked whole first', async () => {
    const before = 'x'.repeat(ASK_TEXT_MAX - 15)
    live.get(ID)!.requests = [question(`${before} ${TOKEN}`)]
    expect((await one(WINDOW)).text).toBe(`${before} ${TOKEN.slice(0, 13)}…`)
    const { text } = await one(LINKED)
    // The name stands across the cut too: it is left out, never cut.
    expect(text).toBe(`${before} ‹API_KEY_1›`)
    live.get(ID)!.requests = [question(`${before}xxxxx ${TOKEN}`)]
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)).toHaveLength(1))
    expect(heard.get(LINKED)![0]!.asks[0]!.text).toBe(`${before}xxxxx …`)
  })

  it('every other Ask with words of the agent, a Ticket or an error in it is masked too', async () => {
    const turn: ProductTurn = { topic: `Plan ${BY_HAND}`, lastMessage: `${fence('BEGIN')}\nline-one\n\nline-two\nline-three\n${fence('END')}\nDone with ${TOKEN}`, turnEndedAt: 5, subagents: 0, background: 0, ownerMessageAt: null, archived: false }
    const run = { id: 'run-1', epic: 'demo', stop: { reason: 'turn-error' as const, at: 1, detail: `API said ${TOKEN}` } }
    const ticket: Ticket = { epic: 'demo', num: 4, slug: 's', title: 'T', statusRaw: 'blocked', state: 'blocked', statusAt: null, waits: 'owner', blockedReason: null, question: `Is ${TOKEN} live?`, pr: null, blockedRaw: null, blockedNums: [], blockedParsed: true, files: [], filesListed: true, fromBranch: null }
    const lastRun = { id: 'l', plannedAt: 1, startedAt: 1, endedAt: 2, outcome: { kind: 'error', reason: `no ${TOKEN}` } }
    read = () => ({
      sessions: [source(ID, { error: { text: `${BY_HAND} refused ${TOKEN}`, at: 2 }, restart: { reason: `\`curl ${TOKEN}\` may or may not have run`, at: 3 }, product: turn })],
      autopilot: { last: run, cutOff: null, unknownSideEffects: [{ epic: 'demo', ticket: 9, actions: [`push ${TOKEN}`, 'ls', `echo ${TOKEN}`], at: null }] },
      tickets: [ticket],
      pullRequests: [{ group: 'needs-fix', rows: [{}, {}] }],
      readyToCheck: [],
      schedules: [{ id: 's', name: 'Nightly', state: 'Paused', paused: { kind: 'failures' }, acceptedAt: 1, lastRun }] as unknown as ProjectAskSources['schedules'],
    })
    const texts = async (id: number | string) => Object.fromEntries((await get(id)).asks.map((ask) => [ask.kind, ask.text]))
    expect(await texts(LINKED)).toEqual({
      'run-failed': "The Orchestrator's turn ended in an error: API said ‹API_KEY_1›",
      'session-error': '‹SECRET_1› refused ‹API_KEY_1›',
      'session-cut-off': '`curl ‹API_KEY_1›` may or may not have run',
      'side-effects': 'Calls without a result: push ‹API_KEY_1›; ls; echo ‹API_KEY_1›',
      'schedule-paused': 'no ‹API_KEY_1›',
      ticket: 'Is ‹API_KEY_1› live?',
      'product-session': 'Plan ‹SECRET_1›: ‹PRIVATE_KEY_1› Done with ‹API_KEY_1›',
      'pull-requests': '2 PRs need you',
    })
    expect(await texts(WINDOW)).toMatchObject({
      'session-error': `${BY_HAND} refused ${TOKEN}`,
      'product-session': `Plan ${BY_HAND}: ${fence('BEGIN')} line-one line-two`,
      ticket: `Is ${TOKEN} live?`,
      'schedule-paused': `no ${TOKEN}`,
    })
  })

  it('a word put on the own word list while a question is open is hidden in the next list; the window sees no change', async () => {
    live.get(ID)!.requests = [question('Tell Kestrel?')]
    expect((await one(LINKED)).text).toBe('Tell Kestrel?')
    const before = await get(WINDOW)
    settings = { level: 'secrets', ownWords: ['kestrel'] }
    expect((await one(LINKED)).text).toBe('Tell ‹WORD_1›?')
    // Off the list again, or Masking off: the table still hides what it hid once.
    settings = { level: 'off' }
    expect((await one(LINKED)).text).toBe('Tell ‹WORD_1›?')
    expect(await get(WINDOW)).toEqual(before)
  })

  it('a Session without an id yet is masked by its table in memory, and nothing is saved', async () => {
    addSession('pending-1', { vendorId: null })
    live.get('pending-1')!.masker.maskPiece('Kestrel', null)
    live.get('pending-1')!.requests = [question(`Kestrel or ${TOKEN}?`)]
    read = () => ({ ...nothing, sessions: [asking('pending-1')] })
    const save = vi.spyOn(store, 'saveTable')
    expect((await one(LINKED)).text).toBe('‹SECRET_1› or ‹API_KEY_1›?')
    expect(save).not.toHaveBeenCalled()
    // Closed before it had an id: its table is gone, so nothing tells what it hid.
    const kept = asking('pending-1')
    live.delete('pending-1')
    read = () => ({ ...nothing, sessions: [{ ...kept, requests: [], error: { text: 'Kestrel failed', at: 1 } }] })
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)).toHaveLength(1))
    expect(heard.get(LINKED)![0]!.asks[0]!.text).toBe(NOT_SHOWN)
  })

  it('of a closed Session is masked by the table the store keeps, of either Vendor', async () => {
    const table = store.table({ vendor: 'codex', id: 'thread-1' })
    table.hide('Kestrel')
    store.saveTable({ vendor: 'codex', id: 'thread-1' }, table)
    read = () => ({ ...nothing, sessions: [source('thread-1', { restart: { reason: '`ping Kestrel` may or may not have run', at: 1 } })] })
    expect((await one(LINKED)).text).toBe('`ping ‹SECRET_1›` may or may not have run')
  })

  it('what is found in the text of a closed Session, or of none, is not saved: no chat shows it', async () => {
    const closed = { vendor: 'codex' as const, id: 'thread-1' }
    const table = store.table(closed)
    table.hide('Kestrel')
    store.saveTable(closed, table)
    const before = readFileSync(maskingFile(join(root, 'data')), 'utf8')
    const run = { id: 'run-1', epic: 'demo', stop: { reason: 'turn-error' as const, at: 1, detail: `API said ${TOKEN}` } }
    read = () => ({ ...nothing, sessions: [source('thread-1', { restart: { reason: `ping Kestrel ${TOKEN}`, at: 1 } })], autopilot: { last: run, cutOff: null, unknownSideEffects: [] } })
    const texts = (await get(LINKED)).asks.map((ask) => ask.text)
    expect(texts).toHaveLength(2)
    expect(texts).toEqual(expect.arrayContaining(['ping ‹SECRET_1› ‹API_KEY_1›', "The Orchestrator's turn ended in an error: API said ‹API_KEY_1›"]))
    expect(Object.values(store.table(closed).snapshot().values)).toEqual(['Kestrel'])
    expect(readFileSync(maskingFile(join(root, 'data')), 'utf8')).toBe(before)
  })

  it('the command, the tool and the title of a request show their hidden characters as the card does, masked as they came (worfy-polish ticket 518)', async () => {
    const hidden = '\u202e'
    live.get(ID)!.requests = [permission({ command: `rm -rf a ${hidden}txt\n\techo ${TOKEN}` }, `Ba${hidden}sh`)]
    expect((await one(WINDOW)).text).toBe(`Ba\\u202Esh: rm -rf a \\u202Etxt\n\techo ${TOKEN}`)
    expect((await one(LINKED)).text).toBe('Ba\\u202Esh: rm -rf a \\u202Etxt\n\techo ‹API_KEY_1›')
    // The Orchestrator's status block says the same of it.
    const { projectStatusFacts } = await import('../../src/main/agent/app-orchestrators')
    const { ask } = projectStatusFacts({ requests: live.get(ID)!.requests, tickets: null, snapshot: null, waveEpic: null })
    expect(ask?.((text) => text)).toBe(`permission: Ba\\u202Esh: rm -rf a \\u202Etxt\n\techo ${TOKEN}`)
    // A value with a hidden character in it is found as it came.
    const byHand = `Night${hidden}hawk`
    live.get(ID)!.masker.maskPiece(byHand, ID)
    live.get(ID)!.requests = [{ ...(permission({}) as Extract<OpenRequestEvent, { type: 'permission_request' }>), title: `Open ${byHand}${hidden}` }]
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)?.at(-1)?.asks[0]?.text).toBe('Open ‹SECRET_2›\\u202E'), { timeout: ms(10_000) })
  })

  it('a text that cannot be masked does not go: a Linked machine reads a line without it, and the rest of the list', async () => {
    live.get(ID)!.requests = [permission({ command: `curl ${TOKEN}` })]
    read = () => ({ ...nothing, sessions: [asking()], pullRequests: [{ group: 'needs-fix', rows: [{}] }] })
    vi.spyOn(store, 'table').mockImplementation(() => {
      throw new Error('could not read the masking secrets file')
    })
    const there = await get(LINKED)
    expect(there.asks.map((ask) => [ask.kind, ask.text])).toEqual([['permission', NOT_SHOWN], ['pull-requests', '1 PR needs you']])
    expect(there.asks[0]!.target).toEqual({ kind: 'session', sessionId: ID, requestId: 'r1' })
    expect((await get(WINDOW)).asks[0]!.text).toBe(`Bash: curl ${TOKEN}`)
  })

  it('with settings that cannot be read a Linked machine reads that the text is not shown; the windows here read it', async () => {
    live.get(ID)!.requests = [question(`Send ${TOKEN}?`)]
    vi.spyOn(sessions.masking!, 'settings').mockImplementation(() => {
      throw new Error('settings.json is broken')
    })
    expect((await one(LINKED)).text).toBe(NOT_SHOWN)
    expect((await one(WINDOW)).text).toBe(`Send ${TOKEN}?`)
    // Of no Session: a word of the Project's own list is known from the settings alone, so the text does not go.
    read = () => ({ ...nothing, autopilot: { last: { id: 'run-1', epic: 'demo', stop: { reason: 'turn-error', at: 1, detail: 'Kestrel refused' } }, cutOff: null, unknownSideEffects: [] } })
    changed(PROJECT)
    await vi.waitFor(() => expect(heard.get(LINKED)?.at(-1)?.asks[0]?.kind).toBe('run-failed'))
    expect(heard.get(LINKED)!.at(-1)!.asks[0]!.text).toBe(NOT_SHOWN)
    expect((await one(WINDOW)).text).toContain('Kestrel refused')
  })
})

// worfy-polish ticket 518: a button that says «Not shown here» cannot be told from the one beside it.
describe('the buttons of a permission request on a Linked machine', () => {
  type Options = Extract<OpenRequestEvent, { type: 'permission_request' }>['options']
  const alwaysHost: Options = CLAUDE_PERMISSION_OPTIONS.map((option) => (option.kind === 'allow_always' ? { ...option, label: `Always allow host ${BY_HAND}.example` } : option))
  /** The labels of a request with `options`, as `agent.requests` and as the live event give them. */
  const labels = (options: readonly PermissionOption[]): string[] => {
    const request = { ...permission({ command: 'ls' }), options: [...options] } as OpenRequestEvent
    live.get(ID)!.requests = [request]
    const sent: { event: AgentEvent }[] = []
    everyClientSink((send) => send({ id: LINKED, send: (_channel: string, payload: { event: AgentEvent }) => void sent.push(payload) } as never), () => sessions)(ID, request)
    const [asked] = requestsForLinked(sessions, sessions.get(ID))
    expect(sent[0]?.event).toEqual(asked)
    return (asked as Extract<OpenRequestEvent, { type: 'permission_request' }>).options.map((option) => option.label)
  }
  const unreadable = () =>
    vi.spyOn(sessions.masking!, 'settings').mockImplementation(() => {
      throw new Error('settings.json is broken')
    })

  it.each<[string, readonly PermissionOption[], string[]]>([
    ['Claude Code', alwaysHost, ['Allow', 'Always allow', 'Deny']],
    ['a Product Session', productWriteOptions(`/work/${BY_HAND}`, true), ['Allow once', 'Always allow', 'Deny']],
    ['Codex', CODEX_APPROVAL_OPTIONS, ['Accept', 'Accept for this Session', 'Decline', 'Decline and stop the turn']],
    ['a Profile change', PROFILE_CHANGE_OPTIONS, ['Accept', 'Decline']],
  ])('of %s keep their words when nothing can be masked, and quote nothing', (_name, options, said) => {
    unreadable()
    expect(labels(options)).toEqual(said)
  })

  it('what a label quotes is masked, and an own word of the Project hides no word of worfy', () => {
    expect(labels(alwaysHost)).toEqual(['Allow', 'Always allow host ‹SECRET_1›.example', 'Deny'])
    settings = { level: 'secrets', ownWords: ['Deny', 'Allow'] }
    expect(labels(alwaysHost).filter((label) => label === 'Allow' || label === 'Deny')).toEqual(['Allow', 'Deny'])
  })

  it('each label a Vendor writes whole is one of OWN_OPTION_LABELS', () => {
    const scopes = [claudeAlwaysScope('Bash', { command: 'ls' }), claudeAlwaysScope('Bash', { command: 'ls', dangerouslyDisableSandbox: true }), claudeAlwaysScope('Edit', { file_path: '/a' }), claudeAlwaysScope('mcp__a__b', {})]
    const own = [...CODEX_APPROVAL_OPTIONS, ...PROFILE_CHANGE_OPTIONS, ...productWriteOptions('/a', false), ...CLAUDE_PERMISSION_OPTIONS.filter((option) => option.kind !== 'allow_always')].map((option) => option.label)
    for (const label of [...own, ...scopes.map((scope) => scope!.label)]) expect(OWN_OPTION_LABELS).toContain(label)
  })

  it('two questions that read alike once masked keep an answer each', () => {
    settings = { level: 'secrets', ownWords: ['kestrel'] }
    const event: AgentEvent = { type: 'question_resolved', requestId: 'q1', outcome: 'answered', answers: { 'Is Kestrel right?': 'yes', 'Is kestrel right?': 'no' } }
    const sent: { event: AgentEvent }[] = []
    everyClientSink((send) => send({ id: LINKED, send: (_channel: string, payload: { event: AgentEvent }) => void sent.push(payload) } as never), () => sessions)(ID, event)
    expect(Object.values((sent[0]!.event as typeof event).answers)).toEqual(['yes', 'no'])
    expect(JSON.stringify(sent)).not.toMatch(/kestrel/i)
  })
})

describe('a notification', () => {
  let shown: Note[]
  let sent: SharedNote[]
  let now: number
  let notifier: Notifier
  let linked: boolean

  beforeEach(() => {
    shown = []
    sent = []
    now = 1_000_000
    linked = true
    notifier = new Notifier(
      { focused: () => false, show: (note) => shown.push(note), open: () => undefined, now: () => now },
      { send: (note) => void (linked && sent.push(note())), sessions },
    )
  })

  const tell = (event: AgentEvent): [string | undefined, string | undefined] => {
    now += NOTIFY_INTERVAL_MS
    notifier.sessionEvent(ID, event)
    return [shown.at(-1)?.body, sent.at(-1)?.body]
  }
  const result = (text: string | null, error: string | null = null): AgentEvent => ({
    type: 'result',
    subtype: 'success',
    isError: error !== null,
    error,
    text,
    costUsd: 0,
    durationMs: 1,
    numTurns: 1,
    usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: null,
    interrupted: false,
  })
  const TWO_LINES = `${BY_HAND}\nsecond`

  it.each<[string, () => AgentEvent, string, string]>([
    ['the end of a turn', () => result(`Wrote ${TOKEN} for ${BY_HAND}`), `Wrote ${TOKEN} for ${BY_HAND}`, 'Wrote ‹API_KEY_1› for ‹SECRET_1›'],
    ['a turn that failed', () => result(null, `401 for ${TOKEN}`), `401 for ${TOKEN}`, '401 for ‹API_KEY_1›'],
    ['a command that waits', () => permission({ command: `curl ${TOKEN}` }), `Needs permission: Bash curl ${TOKEN}`, 'Needs permission: Bash curl ‹API_KEY_1›'],
    ['a call that waits', () => permission({ [BY_HAND]: [TWO_LINES], key: TOKEN }, 'mcp__x'), `Needs permission: mcp__x {"${BY_HAND}":["${BY_HAND}\\nsecond"],"key":"${TOKEN}"}`, 'Needs permission: mcp__x {"‹SECRET_1›":["‹SECRET_1›\\nsecond"],"key":"‹API_KEY_1›"}'],
    // worfy-polish ticket 437: hidden by the name it stands under, as in the request itself.
    ['a call with a password', () => permission({ user: 'app', login: { password: 'kestrel mews 9' } }, 'mcp__x'), 'Needs permission: mcp__x {"user":"app","login":{"password":"kestrel mews 9"}}', 'Needs permission: mcp__x {"user":"app","login":{"password":"‹PASSWORD_1›"}}'],
    ['a parked call', () => ({ ...permission({ command: TOKEN }, `mcp__${BY_HAND}`), parked: { rule: 'outside', targets: [] } }) as AgentEvent, `Parked: mcp__${BY_HAND} in Session`, 'Parked: mcp__‹SECRET_1› in Session'],
    ['a question', () => question(`Send ${TOKEN}?`), `Asks: Send ${TOKEN}?`, 'Asks: Send ‹API_KEY_1›?'],
    ['a turn without words', () => result('  '), 'Finished its turn', 'Finished its turn'],
  ])('of %s is shown here with the values and goes to a Linked machine with names', (_name, event, here, there) => {
    expect(tell(event())).toEqual([here, there])
  })

  // worfy-polish ticket 295: the words of the request's card and of its Ask.
  it('of a Codex request says that it is for input to a running command, or the host and the protocol of the network access it asks for', () => {
    const parked = (event: OpenRequestEvent) => ({ ...event, parked: { rule: 'unknown-tool', targets: [] } }) as AgentEvent
    const stdin = codex({ command: BY_HAND, stdin: true })
    expect(tell(stdin)).toEqual([`Needs permission: Input to a running command: ${BY_HAND}`, 'Needs permission: Input to a running command: ‹SECRET_1›'])
    const network = codex({ command: null, network: { host: `one\u202E.${BY_HAND}`, protocol: 'https' } })
    expect(tell(network)).toEqual([`Needs permission: Network access to one\\u202E.${BY_HAND} (https)`, 'Needs permission: Network access to one\\u202E.‹SECRET_1› (https)'])
    // A parked one quotes neither: its note may stand on the lock screen.
    expect(tell(parked(stdin))).toEqual(['Parked: Input to a running command in Session', 'Parked: Input to a running command in Session'])
    expect(tell(parked(network))).toEqual(['Parked: Network access in Session', 'Parked: Network access in Session'])
    // A call of an MCP tool worfy cannot name (worfy-polish ticket 414): its server, never the arguments.
    const unnamed = permission({ server: `one\u202E.${BY_HAND}`, arguments: { text: 'an argument' } }, 'mcpToolCall')
    expect(tell(unnamed)).toEqual([`Needs permission: A tool of the MCP server one\\u202E.${BY_HAND}`, 'Needs permission: A tool of the MCP server one\\u202E.‹SECRET_1›'])
    expect(tell(parked(unnamed))).toEqual([`Parked: A tool of the MCP server one\\u202E.${BY_HAND} in Session`, 'Parked: A tool of the MCP server one\\u202E.‹SECRET_1› in Session'])
    // To run a command, with network access too: as any call.
    expect(tell(codex({ command: 'ls', network: { host: 'a.example', protocol: 'https' } }))[0]).toContain('Needs permission: commandExecution {')
  })

  it('of a call of an MCP tool: the name and the arguments are masked as they came, then their hidden characters spelled out (worfy-polish ticket 511)', () => {
    settings = { level: 'secrets', ownWords: ['Borealis'] }
    const call = permission({ text: 'to \u200BBorealis' }, 'mcp__x\u202E.read\u200BBorealis')
    expect(tell(call)).toEqual([
      'Needs permission: mcp__x\\u202E.read\\u200BBorealis {"text":"to \\u200BBorealis"}',
      'Needs permission: mcp__x\\u202E.read\\u200B‹WORD_1› {"text":"to \\u200B‹WORD_1›"}',
    ])
    expect(tell({ ...call, parked: { rule: 'unknown-tool', targets: [] } } as AgentEvent)).toEqual(['Parked: mcp__x\\u202E.read\\u200BBorealis in Session', 'Parked: mcp__x\\u202E.read\\u200B‹WORD_1› in Session'])
    // The lines of a command are joined, not spelled out.
    expect(tell(permission({ command: 'git add .\n\tgit push \u202Eniam' }))[0]).toBe('Needs permission: Bash git add . git push \\u202Eniam')
  })

  it('masks a value whole before the text is cut or its lines are joined', () => {
    const [here, there] = tell(result(`${'x'.repeat(140)} ${TOKEN}`))
    expect(here).toBe(`${'x'.repeat(140)} ${TOKEN.slice(0, 18)}…`)
    expect(there).toBe(`${'x'.repeat(140)} ‹API_KEY_1›`)
    // The placeholder stands across the cut too: it is left out, never cut.
    expect(tell(result(`${'x'.repeat(152)} ${TOKEN}`))[1]).toBe(`${'x'.repeat(152)} …`)
    live.get(ID)!.masker.maskPiece('one\n  two', ID)
    expect(tell(result('say one\n  two'))).toEqual(['say one two', 'say ‹SECRET_2›'])
    // The JSON of a call escapes the line break: the value is found before.
    expect(tell(permission({ text: 'one\n  two' }, 'mcp__x'))[1]).toBe('Needs permission: mcp__x {"text":"‹SECRET_2›"}')
    // A piece hidden by hand in the line itself stands in two texts of the call: it is found in the JSON only.
    live.get(ID)!.masker.maskPiece('"kestrel","to":"mews"', ID)
    expect(tell(permission({ from: 'kestrel', to: 'mews' }, 'mcp__x'))[1]).toBe('Needs permission: mcp__x {"from":‹SECRET_3›}')
  })

  describe('of a file change that waits', () => {
    const change = (path: string, to: string | null = null) => ({ path, kind: { type: 'update', move_path: to }, diff: 'x'.repeat(400) })
    const asks = (...changes: unknown[]) => tell(permission({ changes }, 'fileChange'))
    const deep = (name: string): string => `/${'deep/'.repeat(40)}${name}`

    it('names the place a file moves to, by the end of a long path', () => {
      expect(asks(change('/r/a.ts', '/r/b.ts'))).toEqual(['Needs permission: fileChange /r/a.ts → /r/b.ts', 'Needs permission: fileChange /r/a.ts → /r/b.ts'])
      const [here, there] = asks(change(deep('old.ts'), deep('new.ts')), change('/r/c.ts'), change('/r/d.ts'))
      const end = 'deep/'.repeat(8).slice(-42)
      expect(here).toMatch(/^Needs permission: fileChange ….{42}\/old\.ts → ….{42}\/new\.ts and 2 more files$/u)
      expect(here).toContain(`${end.slice(1)}new.ts`)
      expect(there).toBe(here)
      // The move is named though it is not the first change.
      expect(asks(change('/r/c.ts'), change('/r/a.ts', '/r/b.ts'))[0]).toBe('Needs permission: fileChange /r/a.ts → /r/b.ts and 1 more file')
    })

    it('masks both paths whole before their start is cut', () => {
      const [here, there] = asks(change(deep(`${BY_HAND}/old.ts`), deep(`${TOKEN}/${'x'.repeat(30)}.ts`)))
      // The cut falls inside the value of the new path: here its end is shown, there no piece of it.
      expect(here).toContain(`${TOKEN.slice(-15)}/${'x'.repeat(30)}.ts`)
      expect(there).toMatch(/‹SECRET_1›\/old\.ts → …/u)
      expect(there).toContain(`‹API_KEY_1›/${'x'.repeat(30)}.ts`)
      expect(there).not.toContain(TOKEN.slice(-6))
    })

    it('never cuts a placeholder at the start of what is shown', () => {
      const there = asks(change('/r/a.ts', deep(`${TOKEN}/${'x'.repeat(40)}.ts`)))[1]
      expect(there).toBe(`Needs permission: fileChange /r/a.ts → …/${'x'.repeat(40)}.ts`)
    })

    it('that moves nothing shows its input, as before', () => {
      expect(asks(change('/r/a.ts'))[0]).toMatch(/^Needs permission: fileChange \{"changes":\[\{"path":"\/r\/a\.ts"/u)
      expect(tell(permission({ changes: null }, 'fileChange'))[0]).toBe('Needs permission: fileChange {"changes":null}')
      // Another tool's input of the same shape may hold more than the move.
      expect(tell(permission({ changes: [change('/r/a.ts', '/r/b.ts')], force: true }, 'mcp__x'))[0]).toContain('{"changes":')
    })
  })

  it('as the app installs them, goes to a Linked machine masked by the Sessions of its registry', () => {
    let observer: (sessionId: string, event: AgentEvent) => void = () => undefined
    const registry = { ...sessions, observe: (each: typeof observer) => ((observer = each), () => undefined) }
    const link = { send: (note: () => SharedNote) => void sent.push(note()), receive: () => () => undefined }
    const stop = installNotifications(registry, new Set(), { focused: () => false, show: (note) => shown.push(note), open: () => undefined, now: () => now }, link)
    try {
      observer(ID, question(`Send ${TOKEN} to ${BY_HAND}?`))
    } finally {
      stop()
    }
    expect(shown.map((note) => note.body)).toEqual([`Asks: Send ${TOKEN} to ${BY_HAND}?`])
    expect(sent.map((note) => note.body)).toEqual(['Asks: Send ‹API_KEY_1› to ‹SECRET_1›?'])
  })

  describe('of a Ticket that waits', () => {
    const PLACE = { id: PROJECT, name: 'demo', path: '/demo' }
    let gets: boolean
    let sentTickets: SharedTicketNote[]
    let shownTickets: TicketNote[]
    let tickets: TicketNotes

    beforeEach(() => {
      gets = true
      sentTickets = []
      shownTickets = []
      settings = { level: 'secrets', ownWords: ['kestrel'] }
      const link = { sendTicket: (note: () => SharedTicketNote) => void (gets && sentTickets.push(note())), machines: () => ({ self: 'Mac', linked: [{ id: 'pc', name: 'PC' }] }) }
      tickets = new TicketNotes({ show: (note) => shownTickets.push(note) }, link, sessions, () => [PLACE], async () => 'key')
    })

    const waits = async (body: string): Promise<[string | undefined, string | undefined]> => {
      tickets.show({ title: 'demo 04 is waiting for you', body, sessionId: null, projectRoot: PLACE.path, ticket: { epic: 'demo', num: 4 }, waits: 'owner', wait: 'w' })
      await new Promise((done) => setImmediate(done))
      return [shownTickets.at(-1)?.body, sentTickets.at(-1)?.body]
    }

    it('goes to a Linked machine with its Blocked reason masked, by the settings of the Project', async () => {
      expect(await waits(`Is ${TOKEN} for Kestrel?`)).toEqual([`Is ${TOKEN} for Kestrel?`, 'Is ‹API_KEY_1› for ‹WORD_1›?'])
      expect(sentTickets[0]).toMatchObject({ title: 'demo 04 is waiting for you', project: { id: PROJECT, name: 'demo', match: 'key' }, epic: 'demo', num: 4 })
    })

    it('masks the reason whole before its lines are joined and it is cut', async () => {
      expect((await waits('password,id\nhunter2-Zq81,1'))[1]).toBe('password,id ‹PASSWORD_1›,1')
      expect((await waits(`${'x'.repeat(140)} ${TOKEN}`))[1]).toBe(`${'x'.repeat(140)} ‹API_KEY_1›`)
    })

    it('is not masked while no Linked machine gets it, and goes without its text when masking fails', async () => {
      gets = false
      const read = vi.spyOn(sessions.masking!, 'settings')
      await waits(`Is ${TOKEN} live?`)
      expect(read).not.toHaveBeenCalled()
      gets = true
      read.mockImplementation(() => {
        throw new Error('settings.json is broken')
      })
      expect((await waits(`Is ${TOKEN} live?`))[1]).toBe(NOT_SHOWN)
    })
  })

  it('is not masked at all while no Linked machine gets it', () => {
    linked = false
    const read = vi.spyOn(store, 'table')
    expect(tell(result(`Wrote ${TOKEN}`))).toEqual([`Wrote ${TOKEN}`, undefined])
    expect(read).not.toHaveBeenCalled()
  })

  it('goes to a Linked machine without its text when masking fails', () => {
    vi.spyOn(store, 'table').mockImplementation(() => {
      throw new Error('could not read the masking secrets file')
    })
    expect(tell(question(`Send ${TOKEN}?`))).toEqual([`Asks: Send ${TOKEN}?`, NOT_SHOWN])
    expect(sent.at(-1)).toEqual({ title: 'Session', body: NOT_SHOWN, sessionId: ID, projectRoot: null })
  })

  it('of a scheduled run whose Session is closed goes by the Project’s settings; without the Project it goes without its text', () => {
    settings = { level: 'secrets', ownWords: ['kestrel'] }
    live.delete(ID)
    const note = { title: 'Nightly', body: `Failed in demo: Kestrel refused ${BY_HAND} ${TOKEN}`, sessionId: ID }
    notifier.scheduleNote({ ...note, root: repo })
    notifier.scheduleNote(note)
    expect(sent.map((each) => each.body)).toEqual(['Failed in demo: ‹WORD_1› refused ‹SECRET_1› ‹API_KEY_1›', NOT_SHOWN])
    expect(shown.map((each) => each.body)).toEqual([note.body])
  })

  it('of a Session of a terminal carries its name masked', () => {
    const session = { pid: 7, sessionId: 'terminal-1', cwd: repo, name: `rotate ${TOKEN}` }
    notifier.externalSessions(repo, [{ ...session, status: 'busy' }])
    notifier.externalSessions(repo, [{ ...session, status: 'idle' }])
    expect(shown).toEqual([{ title: `rotate ${TOKEN}`, body: 'Finished its turn', sessionId: 'terminal-1', projectRoot: repo }])
    expect(sent).toEqual([{ title: 'rotate ‹API_KEY_1›', body: 'Finished its turn', sessionId: 'terminal-1', projectRoot: repo }])
  })
})
