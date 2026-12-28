// The Masking table of a Node's next Session (worfy-polish ticket 308). The draft of an input field and a queue stay with
// the Node and hold placeholders, so a new Session there goes on from the table of the last one: a placeholder keeps its
// value, and a new value gets a number of its own. Four ways: a new Session in the place of the current one, a Session
// that had no turn before a restart of worfy, a queue handed over, and one that Close gave back to the field (ticket 568). Over the real Orchestrators, NodeSessions, Layout
// store and Session registry, Claude Code on the fake agent and Codex on the fake app-server, each over its real driver.
// A second app() over the same folder stands for a restart of worfy. What a draft is here: a text main masked for the
// field (SessionMasker.paste), kept by the test as the renderer keeps it.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recheck } from '../../src/main/agent/attachments'
import { returnedForLinked } from '../../src/main/agent/client-events'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import { MODEL_LINE } from '../../src/main/agent/session/masking'
import { hasExited, type ScheduledTurnRefused } from '../../src/main/agent/session/process'
import { ATTENDED, SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { SessionPart } from '../../src/main/vendors/session'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const REPO_ROOT = join(import.meta.dirname, '..', '..')
const FIXTURES = join(REPO_ROOT, 'test', 'fixtures')
const PROJECT = 'demo-0000000d'
const OTHER_PROJECT = 'other-0000000e'
const WAIT = { timeout: ms(10_000) }
const HOUR = 60 * 60_000

const ALICE = 'alice.made-up@example.com'
const BOB = 'bob.made-up@example.org'
const CAROL = 'carol.made-up@example.net'
const CONTACTS: MaskingSettings = { level: 'secretsContacts' }
const withLine = (text: string): string => `${text}\n\n${MODEL_LINE}`

let scratch: string
let repo: string
/** The app-servers started so far: each new thread has an id of its own. */
let threads: number
const registries: SessionRegistry[] = []
const children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-next-')))
  repo = join(scratch, 'repo')
  for (const dir of [repo, join(scratch, 'claude-home'), join(scratch, 'codex-scripts')]) mkdirSync(dir)
  threads = 0
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  await stopAll()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** Closes every Session and waits for the app-servers; a Session still starting first gets its own, which would outlive the test. */
async function stopAll(): Promise<void> {
  await vi.waitFor(() => expect(registries.flatMap((registry) => registry.list()).map((session) => session.state)).not.toContain('starting'), WAIT)
  for (const registry of registries.splice(0)) registry.closeAll()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
}

/** The script of the next app-server: a new thread `thr_fake_<n>`, or thread `resumed` again. */
function codexScript(resumed?: string): string {
  const thread = resumed ?? `thr_fake_${String((threads += 1))}`
  const source = readFileSync(join(FIXTURES, 'codex-scripts', `${resumed === undefined ? 'masking-three-turns' : 'masking-resume'}.jsonl`), 'utf8')
  const name = `${resumed === undefined ? 'new' : 'again'}-${thread}`
  writeFileSync(join(scratch, 'codex-scripts', `${name}.jsonl`), source.replaceAll('thr_fake_1', thread))
  return name
}

interface AppOptions {
  /** What a resume waits for before the agent answers that it knows no such session. */
  resumeRefused?: Promise<void>
  masking?: MaskingSettings
}

/** One run of worfy over the test's folder, its Sessions on `vendor`. */
function app(vendor: VendorId, options: AppOptions = {}) {
  const store = new MaskingStore(maskingFile(join(scratch, 'data')))
  const sent: string[] = []
  const claude = claudeSessions(
    fakeQueryFactory({
      scriptsDir: join(FIXTURES, 'agent-scripts'),
      script: 'masking-three-turns',
      record: (call) => {
        if (call.kind === 'message') sent.push(call.text)
      },
    }),
  )
  const log = join(scratch, `codex-${String(threads)}.log`)
  const codexOf = (script: () => string): SessionPart =>
    codexSessions(() =>
      Promise.resolve({
        runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
        appPath: REPO_ROOT,
        clientVersion: '9.9.9',
        env: { ...process.env, WORFY_CODEX_SCRIPT: script(), WORFY_CODEX_SCRIPTS: join(scratch, 'codex-scripts'), WORFY_CODEX_LOG: log },
        spawnProcess: (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
          const child = spawn(scriptNode(), args, spawnOptions)
          children.push(child)
          return child
        },
        log: () => undefined,
      }),
    )
  const fresh = codexOf(() => codexScript())
  const codex: SessionPart = { ...fresh, start: (start) => fresh.start(start), resume: (id, start) => codexOf(() => codexScript(id)).resume(id, start) }
  const part = vendor === 'claude' ? claude : codex
  const refused = options.resumeRefused
  const sessionsOf: SessionPart =
    refused === undefined ? part : { ...part, start: (start) => part.start(start), resume: async (id) => refused.then(() => Promise.reject(new Error(`No conversation found with session ID ${id}`))) }
  const registry = new SessionRegistry({ sessionsOf: () => sessionsOf }, undefined, undefined, {}, null, {
    settings: () => options.masking ?? CONTACTS,
    store,
    copiesDir: join(scratch, 'data', 'attachments', 'masked'),
  })
  registries.push(registry)
  const dirOf = (projectId: string): string => {
    mkdirSync(join(scratch, 'canvas', projectId), { recursive: true })
    return join(scratch, 'canvas', projectId)
  }
  const layout = new LayoutStore(dirOf, { delayMs: 0 })
  const deps = { layout, projectPath: () => repo, registry, settings: new SessionSettingsStore(dirOf), broadcast: () => undefined, publish: () => undefined }
  const orchestrators = new Orchestrators({ ...deps, vendor: () => vendor, transcript: () => Promise.resolve({ model: null, statusBlock: null }) })
  const nodes = new NodeSessions({ ...deps, defaultVendor: () => vendor, claude: () => Promise.resolve({ live: [], history: [] }), isDirectory: () => Promise.resolve(true) })
  /** What Codex was given, over the processes of this run. */
  const codexSent = (): string[] =>
    (existsSync(log) ? readFileSync(log, 'utf8') : '')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as { method?: string; params?: { input?: { text?: string }[] } })
      .filter((each) => each.method === 'turn/start')
      .map((each) => (each.params?.input ?? []).map((item) => item.text ?? '').join('\n'))
  const given = (): string[] => (vendor === 'claude' ? sent : codexSent())
  const orchestrator = (projectId = PROJECT): Session => {
    const session = orchestrators.liveSession(projectId)
    if (session === null) throw new Error('the Orchestrator has no Session')
    return session
  }
  return {
    store,
    layout,
    orchestrators,
    nodes,
    registry,
    given,
    orchestrator,
    /** The live Session of Node `nodeId`. */
    onNode(nodeId: string): Session {
      const view = nodes.list(PROJECT).find((each) => each.nodeId === nodeId)
      if (view === undefined) throw new Error(`${nodeId} shows no Session`)
      return registry.get(view.sessionId)
    },
    /** What the agent gets for the message `send` sends, once its turn is over. */
    async turn(session: Session, send: () => void): Promise<string> {
      await vi.waitFor(() => expect(session.state).toBe('idle'), WAIT)
      const before = given().length
      send()
      await vi.waitFor(() => {
        expect(given()).toHaveLength(before + 1)
        expect(session.state).toBe('idle')
      }, WAIT)
      return given()[before]!
    },
    /** worfy quits. */
    async quit(): Promise<void> {
      layout.flushAll()
      await stopAll()
    },
  }
}

const masking = (session: Session): NonNullable<ReturnType<Session['inputMasking']>> => {
  const found = session.inputMasking()
  if (found === null) throw new Error('the Session masks nothing')
  return found
}
/** A paste into the field of `session`: what the field and its draft hold. */
const paste = (session: Session, text: string): string => masking(session).masker.paste(text, masking(session).id)
/** The real values the field and the chat of `session` show. */
const shown = (session: Session): Record<string, string> => masking(session).masker.values(masking(session).id)
/** A text file outside the Project, as the input field attaches it. */
function attachedFile(text: string): { kind: 'file'; name: string; path: string; size: number; copied: boolean } {
  const path = join(mkdtempSync(join(scratch, 'outside-')), 'notes.txt')
  writeFileSync(path, text)
  return { kind: 'file', name: 'notes.txt', path, size: Buffer.byteLength(text), copied: true }
}
/** The path of the attached file in what the agent got. */
const attachedPath = (given: string): string => /Attached files: (\S+)/u.exec(given)![1]!
const saved = (): Record<string, string> => (existsSync(maskingFile(join(scratch, 'data'))) ? (JSON.parse(readFileSync(maskingFile(join(scratch, 'data')), 'utf8')) as { secrets: Record<string, string> }).secrets : {})

describe.each(['claude', 'codex'] as const)('the next Session of a Node, on %s', (vendor) => {
  it.each([
    ['had a turn', true],
    ['had none', false],
  ])('a draft goes to the New Orchestrator Session with its value, when the Session before %s', async (_what, talked) => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    if (talked) await h.turn(first, () => first.send('hello, nothing hidden here'))
    const draft = paste(first, `write to ${ALICE}`)
    expect(draft).toBe('write to ‹EMAIL_1›')

    await h.orchestrators.newConversation(PROJECT)
    const next = h.orchestrator()
    expect(next).not.toBe(first)
    // In the store from the start: a Linked machine that reads the Session's history masks by the same table.
    expect(h.store.table({ vendor, id: next.id }).snapshot().values).toEqual({ '‹EMAIL_1›': ALICE })
    expect(shown(next)).toEqual({ '‹EMAIL_1›': ALICE })
    expect(paste(next, `and to ${BOB}`)).toBe('and to ‹EMAIL_2›')
    // Send as is: the model gets the value the field showed, and the other one stays hidden.
    expect(masking(next).masker.preview(`${draft} and to ‹EMAIL_2›`, masking(next).id, { reveal: ['‹EMAIL_1›'] })).toBe(withLine(`write to ${ALICE} and to ‹EMAIL_2›`))
    expect(await h.turn(next, () => next.send(`${draft} and to ‹EMAIL_2›`, [], { reveal: ['‹EMAIL_1›'] }))).toBe(withLine(`write to ${ALICE} and to ‹EMAIL_2›`))
    // Under the Vendor's id too, which Codex tells with the first turn.
    expect(h.store.table({ vendor, id: next.sdkId! }).snapshot().values).toEqual({ '‹EMAIL_1›': ALICE, '‹EMAIL_2›': BOB })
    // The former Session's table is as it was.
    expect(shown(first)).toEqual({ '‹EMAIL_1›': ALICE })
  })

  it('an own word met in a link first is shown and sent as it is written, in the next Session too (worfy-polish ticket 571)', async () => {
    const client = 'Caf\u00e9 Zorblax'
    const h = app(vendor, { masking: { level: 'secrets', ownWords: [client] } })
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    const link = `open https://example.com/?q=${encodeURIComponent(client)}`
    expect(await h.turn(first, () => first.send(link))).toBe(withLine('open https://example.com/?q=\u2039WORD_1\u203a'))
    expect(paste(first, `call ${client}`)).toBe('call \u2039WORD_2\u203a')
    await h.orchestrators.newConversation(PROJECT)
    const next = h.orchestrator()
    expect(shown(next)).toEqual({ '\u2039WORD_1\u203a': encodeURIComponent(client), '\u2039WORD_2\u203a': client })
    expect(await h.turn(next, () => next.send(`call ${client}`))).toBe(withLine('call \u2039WORD_2\u203a'))
    expect(await h.turn(next, () => next.send(link))).toBe('open https://example.com/?q=\u2039WORD_1\u203a')
  })

  it('a draft passes a Session nothing was masked in', async () => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    const draft = paste(first, `write to ${ALICE}`)
    // Codex names the Session with its first turn: what comes after it goes over too.
    await h.turn(first, () => first.send('hello, nothing hidden here'))
    expect(paste(first, CAROL)).toBe('‹EMAIL_2›')
    await h.orchestrators.newConversation(PROJECT)
    await h.orchestrators.newConversation(PROJECT)
    const third = h.orchestrator()
    expect(paste(third, BOB)).toBe('‹EMAIL_3›')
    expect(await h.turn(third, () => third.send(draft, [], { reveal: ['‹EMAIL_1›'] }))).toBe(`write to ${ALICE}`)
  })

  it('a Session that had no turn before a restart: the Node finds its table, which the prune left', async () => {
    const before = app(vendor)
    const { nodeId } = await before.nodes.open(PROJECT)
    const draft = paste(before.onNode(nodeId), `write to ${ALICE}`)
    await before.orchestrators.open(PROJECT)
    const toOrchestrator = paste(before.orchestrator(), `ask ${CAROL}`)
    await before.quit()

    // No agent wrote a transcript of either, and worfy stood closed for longer than a fresh table is kept.
    expect(await new MaskingStore(maskingFile(join(scratch, 'data')), { now: () => Date.now() + 2 * HOUR }).pruneWithoutHistory(() => Promise.resolve(false), () => true)).toEqual([])

    const h = app(vendor)
    await h.nodes.start(PROJECT, nodeId)
    const again = h.onNode(nodeId)
    expect(shown(again)).toEqual({ '‹EMAIL_1›': ALICE })
    expect(paste(again, BOB)).toBe('‹EMAIL_2›')
    expect(await h.turn(again, () => again.send(`${draft} and ‹EMAIL_2›`, [], { reveal: ['‹EMAIL_1›'] }))).toBe(withLine(`write to ${ALICE} and ‹EMAIL_2›`))

    await h.orchestrators.open(PROJECT)
    const orchestrator = h.orchestrator()
    expect(shown(orchestrator)).toEqual({ '‹EMAIL_1›': CAROL })
    expect(await h.turn(orchestrator, () => orchestrator.send(toOrchestrator, [], { reveal: ['‹EMAIL_1›'] }))).toBe(`ask ${CAROL}`)
  })

  it('a queue handed to a new Session keeps its values: the saved conversation is gone', async () => {
    const before = app(vendor)
    await before.orchestrators.open(PROJECT)
    const old = before.orchestrator()
    await before.turn(old, () => old.send(`mail ${ALICE}`))
    await before.quit()

    let refuse: () => void = () => undefined
    const h = app(vendor, { resumeRefused: new Promise((done) => (refuse = done)) })
    await h.orchestrators.open(PROJECT)
    const failed = h.orchestrator()
    failed.send(`write to ${ALICE}`)
    failed.send(`and to ${ALICE}`, [], { reveal: ['‹EMAIL_1›'] })
    refuse()
    await vi.waitFor(() => expect(h.orchestrator()).not.toBe(failed), WAIT)
    const next = h.orchestrator()
    expect(next.queued()).toMatchObject({ paused: true, items: [{ text: 'write to ‹EMAIL_1›' }, { text: 'and to ‹EMAIL_1›' }] })
    expect(paste(next, `now to ${BOB}`)).toBe('now to ‹EMAIL_2›')
    await vi.waitFor(() => expect(next.state).toBe('idle'), WAIT)
    next.sendQueued()
    await vi.waitFor(() => expect(h.given()).toHaveLength(2), WAIT)
    // The second message was to go as is, and the value is the one the person saw as they sent it.
    expect(h.given()).toEqual([withLine('write to ‹EMAIL_1›'), `and to ${ALICE}`])
    expect(shown(next)).toEqual({ '‹EMAIL_1›': ALICE, '‹EMAIL_2›': BOB })
  })

  it('a queued message whose attached file alone was masked has the line for the model in the new Session', async () => {
    const before = app(vendor)
    await before.orchestrators.open(PROJECT)
    const old = before.orchestrator()
    await before.turn(old, () => old.send('hello, nothing hidden here'))
    await before.quit()

    let refuse: () => void = () => undefined
    const h = app(vendor, { resumeRefused: new Promise((done) => (refuse = done)) })
    await h.orchestrators.open(PROJECT)
    const failed = h.orchestrator()
    failed.send('read the notes', [attachedFile(`client: ${ALICE}\n`)])
    failed.send('read the plan', [attachedFile('nothing hidden here\n')])
    refuse()
    await vi.waitFor(() => expect(h.orchestrator()).not.toBe(failed), WAIT)
    const next = h.orchestrator()
    await vi.waitFor(() => expect(next.state).toBe('idle'), WAIT)
    next.sendQueued()
    await vi.waitFor(() => expect(h.given()).toHaveLength(2), WAIT)
    const [notes, plan] = h.given()
    expect(readFileSync(attachedPath(notes!), 'utf8')).toBe('client: ‹EMAIL_1›\n')
    expect(notes).toContain(withLine('read the notes'))
    expect(plan).not.toContain(MODEL_LINE)
  })

  // worfy-polish ticket 568.
  it('a queue that «New Orchestrator Session» takes along keeps its values, its files and its Send as is; nothing of it goes before «Send queued»', async () => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    await h.turn(first, () => first.send(`mail ${ALICE}`))
    const { masker, id } = masking(first)
    const notes = masker.message(`read the notes for ${ALICE}`, [attachedFile(`client: ${BOB}\n`)], id)
    first.adoptQueue({
      items: [
        { id: 'q1', ...notes },
        { id: 'q2', text: 'and write to ‹EMAIL_1›', attachments: [], masking: { reveal: ['‹EMAIL_1›'], maskedIn: { masker, id } } },
      ],
      paused: true,
    })
    const before = h.given().length
    await h.orchestrators.newConversation(PROJECT)
    const next = h.orchestrator()
    expect(next).not.toBe(first)
    expect(next.queued()).toMatchObject({ paused: true, items: [{ id: 'q1' }, { id: 'q2', text: 'and write to ‹EMAIL_1›' }] })
    await vi.waitFor(() => expect(next.state).toBe('idle'), WAIT)
    expect(h.given()).toHaveLength(before)
    next.sendQueued()
    await vi.waitFor(() => expect(h.given()).toHaveLength(before + 2), WAIT)
    const [read, write] = h.given().slice(before)
    expect(read).toContain('read the notes for ‹EMAIL_1›')
    expect(readFileSync(attachedPath(read!), 'utf8')).toBe('client: ‹EMAIL_2›\n')
    expect(write).toBe(`and write to ${ALICE}`)
    expect(shown(next)).toEqual({ '‹EMAIL_1›': ALICE, '‹EMAIL_2›': BOB })
  })

  it('a queue that Close gives back holds placeholders, and its masked file goes with the message to the next Session of the Node', async () => {
    const h = app(vendor)
    const { nodeId } = await h.nodes.open(PROJECT)
    const first = h.onNode(nodeId)
    await vi.waitFor(() => expect(first.state).toBe('idle'), WAIT)
    const { masker, id } = masking(first)
    first.adoptQueue({ items: [{ id: 'q1', ...masker.message(`read the notes for ${ALICE}`, [attachedFile(`client: ${BOB}\n`)], id) }], paused: true })
    const [returned] = h.nodes.close(nodeId, 0, (_session, waiting) => waiting.map(({ text, attachments }) => ({ text, attachments: attachments.map((attachment) => ({ attachment })) })))
    expect(first.state).toBe('closed')
    expect(returned!.text).toBe('read the notes for ‹EMAIL_1›')
    // What agent.send does with what the window hands back.
    const attachment = await recheck(returned!.attachments[0]!.attachment, { projectRoot: repo, cwd: repo, attachmentsDir: join(scratch, 'elsewhere'), maskedDir: join(scratch, 'data', 'attachments', 'masked') })
    await h.nodes.start(PROJECT, nodeId)
    const again = h.onNode(nodeId)
    const given = await h.turn(again, () => again.send(returned!.text, [attachment]))
    expect(given).toContain(withLine('read the notes for ‹EMAIL_1›'))
    expect(readFileSync(attachedPath(given), 'utf8')).toBe('client: ‹EMAIL_2›\n')
    expect(shown(again)).toEqual({ '‹EMAIL_1›': ALICE, '‹EMAIL_2›': BOB })
  })

  it('a queue that Close gives back to a Linked machine names no value: a file whose path has one is named in the text', async () => {
    const h = app(vendor)
    const { nodeId } = await h.nodes.open(PROJECT)
    const session = h.onNode(nodeId)
    await vi.waitFor(() => expect(session.state).toBe('idle'), WAIT)
    const image = { kind: 'image', name: `${ALICE}.png`, mediaType: 'image/png', size: 8, data: 'iVBORw0KGgo=' } as const
    const plain = { kind: 'file', name: 'plan.txt', path: join(repo, 'plan.txt'), size: 1, copied: false } as const
    const named = { kind: 'file', name: 'notes.txt', path: join(repo, CAROL, 'notes.txt'), size: 1, copied: false } as const
    const [message] = returnedForLinked(h.registry, session, [{ text: `ask ${BOB}`, attachments: [image, plain, named].map((attachment) => ({ attachment })) }])
    expect(JSON.stringify(message)).not.toMatch(/made-up/u)
    expect(message!.attachments.map(({ attachment }) => attachment.kind)).toEqual(['image', 'file'])
    expect(message!.attachments[1]).toEqual({ attachment: plain })
    expect(message!.text).toMatch(/^ask ‹EMAIL_\d›\n\nAttached files: .*‹EMAIL_\d›/u)
  })

  it('a queue a restart kept: a message whose attached file alone was masked has the line, one with a file as it is has none', async () => {
    const before = app(vendor)
    const { nodeId } = await before.nodes.open(PROJECT)
    const { masker, id } = masking(before.onNode(nodeId))
    const notes = masker.message('read the notes', [attachedFile(`client: ${ALICE}\n`)], id)
    const plan = masker.message('read the plan', [attachedFile('nothing hidden here\n')], id)
    await before.quit()

    const h = app(vendor)
    const items = [plan, notes].map(({ text, attachments }, index) => ({ id: `q${String(index)}`, text, attachments }))
    h.nodes.interrupted(PROJECT, nodeId, { at: 1, reason: 'cut off', sessionId: null, delivery: { text: null, queue: { items, paused: true, lostImages: 0 }, before: [], after: [] } })
    const session = await h.nodes.started(PROJECT, nodeId)
    await vi.waitFor(() => expect(session.state).toBe('idle'), WAIT)
    session.sendQueued()
    await vi.waitFor(() => expect(h.given()).toHaveLength(2), WAIT)
    expect(h.given()[0]).not.toContain(MODEL_LINE)
    expect(h.given()[1]).toContain(withLine('read the notes'))
  })

  it('the line for the model is due in a Session that took a table over, after a turn without a placeholder and a restart', async () => {
    const before = app(vendor)
    await before.orchestrators.open(PROJECT)
    const first = before.orchestrator()
    // The first Session's model has had the line; the next one's has not.
    expect(await before.turn(first, () => first.send(`mail ${ALICE}`))).toBe(withLine('mail ‹EMAIL_1›'))
    const draft = paste(first, `write to ${ALICE}`)
    await before.orchestrators.newConversation(PROJECT)
    const next = before.orchestrator()
    expect(await before.turn(next, () => next.send('hello, nothing hidden here'))).toBe('hello, nothing hidden here')
    const id = next.sdkId
    await before.quit()

    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const resumed = h.orchestrator()
    expect(await h.turn(resumed, () => resumed.send(draft))).toBe(withLine('write to ‹EMAIL_1›'))
    expect(resumed.sdkId).toBe(id)
    expect(await h.turn(resumed, () => resumed.send(draft))).toBe('write to ‹EMAIL_1›')
  })

  it('a queue a restart kept for a Node whose Session had no id yet', async () => {
    const before = app(vendor)
    const { nodeId } = await before.nodes.open(PROJECT)
    const text = paste(before.onNode(nodeId), `write to ${ALICE}`)
    await before.quit()

    const h = app(vendor)
    h.nodes.interrupted(PROJECT, nodeId, { at: 1, reason: 'cut off', sessionId: null, delivery: { text: null, queue: { items: [{ id: 'q1', text, attachments: [] }], paused: true, lostImages: 0 }, before: [], after: [] } })
    const session = await h.nodes.started(PROJECT, nodeId)
    expect(session.queued().items).toMatchObject([{ text: 'write to ‹EMAIL_1›' }])
    expect(shown(session)).toEqual({ '‹EMAIL_1›': ALICE })
    expect(paste(session, BOB)).toBe('‹EMAIL_2›')
  })

  it('a draft of a new Session of Autopilot goes back with the conversation resumed after it', async () => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    await h.turn(first, () => first.send(`mail ${ALICE}`))
    await h.orchestrators.setUnattended(PROJECT, true)
    // The next Wave's Session, without a turn yet: the Node still names the first conversation.
    await h.orchestrators.newUnattendedSession(PROJECT)
    const draft = paste(h.orchestrator(), `write to ${BOB}`)
    expect(draft).toBe('write to ‹EMAIL_2›')

    await h.orchestrators.setUnattended(PROJECT, false)
    const back = h.orchestrator()
    expect(back.sdkId).toBe(first.sdkId)
    expect(shown(back)).toEqual({ '‹EMAIL_1›': ALICE, '‹EMAIL_2›': BOB })
    expect(paste(back, CAROL)).toBe('‹EMAIL_3›')
    expect(await h.turn(back, () => back.send(draft, [], { reveal: ['‹EMAIL_2›'] }))).toBe(`write to ${BOB}`)
  })

  it('the line for the model is due in a conversation resumed after another Session, after a turn without a placeholder and a restart', async () => {
    const before = app(vendor)
    await before.orchestrators.open(PROJECT)
    const first = before.orchestrator()
    await before.turn(first, () => first.send('hello, nothing hidden here'))
    await before.orchestrators.setUnattended(PROJECT, true)
    await before.orchestrators.newUnattendedSession(PROJECT)
    const draft = paste(before.orchestrator(), `write to ${ALICE}`)
    // The conversation takes the table over under the id it has already, on Codex too.
    await before.orchestrators.setUnattended(PROJECT, false)
    const back = before.orchestrator()
    expect(back.sdkId).toBe(first.sdkId)
    expect(await before.turn(back, () => back.send('hello again'))).toBe('hello again')
    await before.quit()

    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const resumed = h.orchestrator()
    expect(await h.turn(resumed, () => resumed.send(draft))).toBe(withLine('write to ‹EMAIL_1›'))
    expect(resumed.sdkId).toBe(first.sdkId)
  })

  it('no other Session gets the table: a fresh Node, a scheduled run, another Project, a Session of no Node', async () => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    paste(h.orchestrator(), ALICE)
    const { nodeId } = await h.nodes.open(PROJECT)
    paste(h.onNode(nodeId), CAROL)

    const fresh = h.onNode((await h.nodes.open(PROJECT)).nodeId)
    const run = h.nodes.startScheduled(PROJECT, { cwd: repo, vendor, model: 'default', launch: ATTENDED, text: 'nightly check', events: () => undefined }).session
    await h.orchestrators.open(OTHER_PROJECT)
    const loose = h.registry.start(repo, undefined, () => undefined, undefined, undefined, undefined, vendor)
    for (const session of [fresh, run, h.orchestrator(OTHER_PROJECT), loose]) {
      expect(shown(session)).toEqual({})
      expect(paste(session, BOB)).toBe('‹EMAIL_1›')
    }
  })

  it('a scheduled run whose message is not sent, as the Masking settings cannot be read, leaves no Session behind and says why (worfy-polish ticket 427)', async () => {
    let broken = true
    // Read at each message, as the settings of the Project are.
    const h = app(vendor, {
      get masking(): MaskingSettings {
        if (broken) throw new Error('settings.json cannot be read')
        return CONTACTS
      },
    })
    const start = { cwd: repo, vendor, model: 'default', launch: ATTENDED, text: `nightly check of ${ALICE}`, events: () => undefined }
    const refused = 'Not sent: worfy could not read the Masking settings of the Project: settings.json cannot be read'
    let error: unknown
    try {
      h.nodes.startScheduled(PROJECT, start)
    } catch (thrown) {
      error = thrown
    }
    expect(error).toMatchObject({ message: refused })
    // What the run waits for before it removes the worktree: the process, still being started when the message was refused,
    // came and went. The fake Claude Code has none.
    await (error as ScheduledTurnRefused).exited
    expect(children.map(hasExited)).toEqual(vendor === 'codex' ? [true] : [])
    expect(h.nodes.list(PROJECT)).toEqual([expect.objectContaining({ state: 'closed', error: refused })])
    await vi.waitFor(() => expect(h.registry.list()).toEqual([]), WAIT)
    expect(h.given()).toEqual([])
    broken = false
    h.nodes.startScheduled(PROJECT, start)
    await vi.waitFor(() => expect(h.given()).toEqual([withLine('nightly check of ‹EMAIL_1›')]), WAIT)
  })

  it('a Node where nothing was masked starts its next Session as before: nothing is saved', async () => {
    const h = app(vendor)
    await h.orchestrators.open(PROJECT)
    const first = h.orchestrator()
    await h.turn(first, () => first.send('hello, nothing hidden here'))
    await h.orchestrators.newConversation(PROJECT)
    const next = h.orchestrator()
    await h.turn(next, () => next.send('hello again'))
    expect(saved()).toEqual({})
    expect(paste(next, ALICE)).toBe('‹EMAIL_1›')
  })
})

it('the Orchestrator moves to another Vendor: its draft keeps its value', async () => {
  const before = app('claude')
  await before.orchestrators.open(PROJECT)
  const old = before.orchestrator()
  await before.turn(old, () => old.send(`mail ${ALICE}`))
  await before.quit()

  const h = app('codex')
  await h.orchestrators.open(PROJECT)
  expect(shown(h.orchestrator())).toEqual({ '‹EMAIL_1›': ALICE })
  expect(paste(h.orchestrator(), BOB)).toBe('‹EMAIL_2›')
})
