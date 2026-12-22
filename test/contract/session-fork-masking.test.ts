// The Masking table of a Session made by «Fork from here» (worfy-polish ticket 304): NodeSessions.fork over the real
// Claude driver (its worker thread, the Agent SDK's forkSession), the app's Masking (appSessionMasking) and its one store,
// the real Layout store and Session registry on the fake agent. Every path is in a temporary folder of its own.
// The key is put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeCall } from '../../src/main/agent/fake-query'
import type { NodeSessionsDeps } from '../../src/main/agent/node-sessions'
import type { Session, SessionRegistry } from '../../src/main/agent/session'
import type { MaskedSession, MaskingStore } from '../../src/main/masking/store'
import { FORK_REFUSALS } from '../../src/shared/ipc/sessions'
import { MODEL_LINE } from '../../src/shared/masking/model-line'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleForkWorker } from './fork-worker-bundle'

/** The built worker, and whether main can remove a file. */
const disk = vi.hoisted(() => ({ worker: '', removes: true }))
vi.mock('../../src/main/vendors/claude/fork-worker?modulePath', () => ({
  get default() {
    return disk.worker
  },
}))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const rm = (...args: Parameters<typeof fs.rm>) => (disk.removes ? fs.rm(...args) : Promise.reject(new Error('EBUSY')))
  return { ...fs, rm, default: { ...fs, rm } }
})
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '1.2.3', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const PROJECT = 'demo-0000000d'
const SOURCE = 'f0000000-0000-4000-8000-0000000000f1'
const NODE = 'node-source'
const OF_SOURCE: MaskedSession = { vendor: 'claude', id: SOURCE }

const ANNA = 'anna.made-up@example.com'
const BORIS = 'boris.made-up@example.org'
const CLARA = 'clara.made-up@example.net'
/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
const WITH_EMAIL: ProjectMasking = { level: 'secrets', categories: { contacts: true }, mode: 'mask' }

let built: string
let scratch: string
let home: string
let repo: string
let registries: SessionRegistry[] = []
/** Everything main wrote to its log. */
let logged: unknown[][] = []

/** The uuid of record `n` of the source transcript. */
const id = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** The folder of the source's transcript: the only one of the Claude home. */
const folder = (): string => join(home, 'projects', readdirSync(join(home, 'projects'))[0]!)
const files = (): string[] => readdirSync(folder()).sort()
const sourceText = (): string => readFileSync(join(folder(), `${SOURCE}.jsonl`), 'utf8')

/** The transcript of the source: what the model got, placeholders in it. The first masked message is the third. */
const TALK: readonly [type: 'user' | 'assistant', text: string][] = [
  ['user', 'hello'],
  ['assistant', 'hello to you'],
  ['user', `write to ‹EMAIL_1›\n\n${MODEL_LINE}`],
  ['assistant', 'wrote to ‹EMAIL_1›'],
  ['user', 'and to ‹EMAIL_2›'],
  ['assistant', 'wrote to ‹EMAIL_2›'],
]

async function writeSource(): Promise<void> {
  const { projectDirName } = await import('../../src/main/claude-home/registry')
  const at = join(home, 'projects', projectDirName(repo))
  mkdirSync(at, { recursive: true })
  const lines = TALK.map(([type, text], index) =>
    JSON.stringify({
      type,
      uuid: id(index + 1),
      parentUuid: index === 0 ? null : id(index),
      sessionId: SOURCE,
      timestamp: `2026-12-01T10:00:0${index}.000Z`,
      cwd: repo,
      isSidechain: false,
      message:
        type === 'user'
          ? { role: 'user', content: text }
          : { id: `msg_${index}`, model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } },
    }),
  )
  writeFileSync(join(at, `${SOURCE}.jsonl`), `${lines.join('\n')}\n`)
}

/** Lists the folder as a Project that masks keys and emails. */
async function listed(): Promise<void> {
  const { projectStore } = await import('../../src/main/projects/store')
  const { readProjectSettings, writeProjectSettings } = await import('../../src/main/projects/settings')
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe' })
  const added = await projectStore().add(repo)
  if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
  const dataDir = projectStore().dataDir(added.project.id)
  writeProjectSettings(dataDir, { ...readProjectSettings(dataDir), masking: WITH_EMAIL })
}

const appStore = async (): Promise<MaskingStore> => (await import('../../src/main/masking/store')).appMaskingStore()
const storeFile = (): string => join(scratch, 'data', 'masking', 'store.json')
/** The Sessions with a table on disk. */
const tables = (): string[] =>
  Object.keys((JSON.parse(readFileSync(storeFile(), 'utf8')) as { secrets: Record<string, string> }).secrets)
    .filter((key) => key.startsWith('table:'))
    .sort()
const valuesOf = async (sessionId: string): Promise<Record<string, string>> => (await appStore()).table({ vendor: 'claude', id: sessionId }).snapshot().values

/** The table of the source as its messages left it. */
const OF_BOTH = { '‹EMAIL_1›': ANNA, '‹EMAIL_2›': BORIS }
async function savedTable(): Promise<void> {
  const store = await appStore()
  const table = store.table(OF_SOURCE)
  for (const email of [ANNA, BORIS]) table.placeholderFor('EMAIL', email)
  store.saveTable(OF_SOURCE, table)
}

/** A store over the app's entries whose `broken` operation the disk refuses. */
async function brokenStore(...broken: ('set' | 'delete')[]): Promise<MaskingStore> {
  const [{ MaskingStore }, { FileSecretStore }] = await Promise.all([import('../../src/main/masking/store'), import('../../src/main/link/secrets')])
  const secrets = new FileSecretStore(storeFile(), 'masking')
  for (const name of broken) secrets[name] = () => { throw new Error(`no ${name}`) }
  return new MaskingStore(storeFile(), { secrets })
}

/** One run of the app on the fake agent. */
async function app(options: { fork?: Partial<NonNullable<NodeSessionsDeps['fork']>>; vendor?: 'claude' | 'codex' } = {}) {
  const [{ NodeSessions }, { LayoutStore }, { SessionRegistry }, { fakeQueryFactory }, { SessionSettingsStore }, { claudeHistory }, { appSessionMasking }] = await Promise.all([
    import('../../src/main/agent/node-sessions'),
    import('../../src/main/layout/store'),
    import('../../src/main/agent/session'),
    import('../../src/main/agent/fake-query'),
    import('../../src/main/agent/session-settings'),
    import('../../src/main/vendors/claude/history'),
    import('../../src/main/agent/app-registry'),
  ])
  const data = (projectId: string): string => join(scratch, 'canvas', projectId)
  mkdirSync(data(PROJECT), { recursive: true })
  writeFileSync(
    join(data(PROJECT), 'layout.json'),
    JSON.stringify({ nodes: [{ id: NODE, kind: 'session', x: 700, y: 80, w: 340, h: 220, data: { origin: 'worfy', vendor: options.vendor ?? 'claude', sessionId: SOURCE } }] }),
  )
  const layout = new LayoutStore(data, { delayMs: 0 })
  const calls: FakeCall[] = []
  const factory = fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'turn', record: (call) => calls.push(call) })
  const registry = new SessionRegistry(factory, undefined, undefined, {}, null, appSessionMasking())
  registries.push(registry)
  /** What the windows got: events and views. */
  const sent: unknown[] = []
  const history = [{ sessionId: SOURCE, cwd: repo }]
  const sessions = new NodeSessions({
    layout,
    projectPath: () => repo,
    registry,
    settings: new SessionSettingsStore(data),
    claude: () => Promise.resolve({ live: [], history }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: (_sessionId, event) => void sent.push(event),
    publish: (view) => void sent.push(view),
    fork: {
      copier: (vendor) => (vendor === 'claude' ? claudeHistory.fork : undefined),
      live: (sessionId) => registry.find(sessionId),
      tables: await appStore(),
      ...options.fork,
    },
  })
  const live = (sessionId: string): Session => {
    const session = registry.find(sessionId)
    if (session === undefined) throw new Error(`${sessionId} does not run`)
    return session
  }
  const messages = (): string[] => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
  const idle = (session: Session) => vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ms(2000) })
  return {
    sessions,
    layout,
    calls,
    sent,
    live,
    /** Forks `from` up to message `n` and answers the live copy, its id and its Node. */
    async fork(n: number, from = SOURCE): Promise<{ id: string; nodeId: string; session: Session }> {
      const made = await sessions.fork(PROJECT, from, id(n))
      const copy = made.sdkSessionId!
      history.push({ sessionId: copy, cwd: repo })
      return { id: copy, nodeId: made.nodeId, session: live(copy) }
    },
    /** What the agent gets for `text`. */
    async say(session: Session, text: string): Promise<string> {
      const count = messages().length
      await idle(session)
      session.send(text)
      await vi.waitFor(() => expect(messages()).toHaveLength(count + 1), { timeout: ms(2000) })
      await idle(session)
      return messages()[count]!
    },
    nodes: (): string[] => layout.get(PROJECT).layout.nodes.map((node) => node.id),
    /** The Nodes with saved picks. */
    picks(): string[] {
      try {
        return Object.keys((JSON.parse(readFileSync(join(data(PROJECT), 'session-settings.json'), 'utf8')) as { nodes: object }).nodes)
      } catch {
        return []
      }
    },
  }
}

beforeAll(async () => {
  built = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-fork-masking-worker-')))
  disk.worker = join(built, 'fork-worker.mjs')
  await bundleForkWorker(disk.worker)
}, ms(30_000))
afterAll(() => removeTestTree(built))

beforeEach(async () => {
  // The app's stores are made once per module instance: new ones for each test and repeat.
  vi.resetModules()
  disk.removes = true
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-fork-masking-')))
  home = join(scratch, 'claude-home')
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('CODEX_HOME', join(scratch, 'codex-home'))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(scratch, 'elsewhere'))
  logged = []
  for (const name of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, name).mockImplementation((...args) => void logged.push(args))
  await writeSource()
})

afterEach(() => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** `value` as text, an error's message, stack and causes included. */
const spelled = (value: unknown): string =>
  JSON.stringify(value, (_key, each: unknown) => (each instanceof Error ? { message: each.message, stack: each.stack, cause: each.cause } : each)) ?? ''

function expectNoValue(...where: unknown[]): void {
  for (const value of [ANNA, BORIS, KEY]) expect(spelled(where)).not.toContain(value)
}

describe('the copy of a masked Session', () => {
  it('knows the values of the history it took over: a former placeholder opens, and a known value keeps it', async () => {
    await listed()
    await savedTable()
    const h = await app()
    const copy = await h.fork(6)
    const { masker, id: under } = copy.session.inputMasking()!
    expect.soft(await valuesOf(copy.id)).toEqual(OF_BOTH)
    expect.soft(masker.preview('ask ‹EMAIL_2›', under, { reveal: ['‹EMAIL_2›'] })).toContain(`ask ${BORIS}`)
    expect(await h.say(copy.session, `ask ${BORIS}`)).toContain('ask ‹EMAIL_2›')
  })

  it('gives a new value a free number, never one that stands for another in the history', async () => {
    await listed()
    await savedTable()
    const h = await app()
    expect(await h.say((await h.fork(6)).session, `and ${CLARA}`)).toContain('and ‹EMAIL_3›')
  })

  it('is masked in a folder of no Project, as a resumed Session is', async () => {
    await savedTable()
    const h = await app()
    expect(await h.say((await h.fork(6)).session, `the key ${KEY}`)).toContain('the key ‹API_KEY_1›')
  })

  it('has a table of its own: neither changes the other, and a fork of the fork goes on from its own', async () => {
    await listed()
    await savedTable()
    const h = await app()
    const copy = await h.fork(6)
    await h.say(copy.session, `and ${CLARA}`)
    expect(await valuesOf(SOURCE)).toEqual(OF_BOTH)

    await h.sessions.start(PROJECT, NODE)
    await h.say(h.live(SOURCE), 'and dora.made-up@example.com')
    expect(await valuesOf(copy.id)).toEqual({ ...OF_BOTH, '‹EMAIL_3›': CLARA })

    const { recordUuid } = readFileSync(join(folder(), `${copy.id}.jsonl`), 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { uuid?: string; message?: unknown })
      .filter((record) => record.message !== undefined)
      .map(({ uuid }) => ({ recordUuid: uuid! }))
      .at(-1)!
    const second = await h.sessions.fork(PROJECT, copy.id, recordUuid)
    expect(await valuesOf(second.sdkSessionId!)).toEqual({ ...OF_BOTH, '‹EMAIL_3›': CLARA })
  })

  it('of a Session that runs has what that one masked up to now', async () => {
    await listed()
    const h = await app()
    await h.sessions.start(PROJECT, NODE)
    await h.say(h.live(SOURCE), `write to ${ANNA}`)
    h.live(SOURCE).inputMasking()!.masker.paste(BORIS, SOURCE)
    expect(await valuesOf((await h.fork(6)).id)).toEqual(OF_BOTH)
  })

  it('of an archived Session has its table too', async () => {
    await listed()
    await savedTable()
    const h = await app()
    h.layout.apply(PROJECT, { op: 'archive', nodes: [{ id: NODE, rule: 'idle' }], batch: 'b1' })
    expect(await valuesOf((await h.fork(6)).id)).toEqual(OF_BOTH)
  })

  it('that ends before the first masked message has the whole table, and its model is told what a placeholder is, once', async () => {
    await listed()
    await savedTable()
    const h = await app()
    const copy = await h.fork(2)
    expect(await valuesOf(copy.id)).toEqual(OF_BOTH)
    // Its first message with a placeholder; the values are all known, so nothing else is written to the table.
    expect(await h.say(copy.session, `ask ${BORIS}`)).toBe(`ask ‹EMAIL_2›\n\n${MODEL_LINE}`)
    expect(await h.say(copy.session, `ask ${ANNA}`)).toBe('ask ‹EMAIL_1›')
    copy.session.close()
    await h.sessions.start(PROJECT, copy.nodeId)
    expect(await h.say(h.live(copy.id), `ask ${ANNA}`)).toBe('ask ‹EMAIL_1›')
  })

  it('that was closed before its first masked message still tells the model on the next start, whatever was pasted before', async () => {
    await listed()
    await savedTable()
    const h = await app()
    const copy = await h.fork(2)
    copy.session.inputMasking()!.masker.paste(CLARA, copy.id)
    copy.session.close()
    await h.sessions.start(PROJECT, copy.nodeId)
    expect(await h.say(h.live(copy.id), `ask ${CLARA}`)).toBe(`ask ‹EMAIL_3›\n\n${MODEL_LINE}`)
  })

  it('has its table before there is a Node or a process of it', async () => {
    await listed()
    await savedTable()
    const h = await app()
    const store = await appStore()
    const seen: unknown[] = []
    h.layout.onChange(({ op, layout }) => {
      if (op.op !== 'create') return
      const copy = layout.nodes.find((node) => node.id !== NODE)?.data.sessionId as string
      seen.push([h.calls.length, store.table({ vendor: 'claude', id: copy }).snapshot().values])
    })
    await h.fork(6)
    expect(seen).toEqual([[0, OF_BOTH]])
  })

  it('no value reaches a log, an event or a view', async () => {
    await listed()
    await savedTable()
    const h = await app()
    await h.say((await h.fork(6)).session, `ask ${ANNA}`)
    expectNoValue(logged, h.sent)
  })
})

it('a Session without a table forks as before: the copy has none, and is not masked in a folder of no Project', async () => {
  const h = await app()
  const copy = await h.fork(6)
  expect(await h.say(copy.session, `the key ${KEY}`)).toBe(`the key ${KEY}`)
  expect(existsSync(storeFile())).toBe(false)
})

it('a Codex Session is refused as before, and no table is made', async () => {
  await savedTable()
  const h = await app({ vendor: 'codex' })
  await expect(h.sessions.fork(PROJECT, SOURCE, id(6))).rejects.toThrow(FORK_REFUSALS.vendor)
  expect(tables()).toEqual([`table:claude:${SOURCE}`])
})

describe('a fork refused for its table', () => {
  /** Forks, expects the refusal `words`, and that there is no Node, no picks, no transcript but the source's, unchanged. */
  async function refused(h: Awaited<ReturnType<typeof app>>, words: string, left: readonly string[] = [`${SOURCE}.jsonl`]): Promise<void> {
    const before = sourceText()
    const error: unknown = await h.sessions.fork(PROJECT, SOURCE, id(6)).then(
      () => null,
      (refusal: unknown) => refusal,
    )
    expect(error).toMatchObject({ message: words })
    expect(h.nodes()).toEqual([NODE])
    expect(h.picks()).toEqual([])
    expect(h.calls).toEqual([])
    if (left.length === 1) expect(files()).toEqual(left)
    expect(sourceText()).toBe(before)
    expectNoValue(error, logged, h.sent)
  }

  it('a store that cannot be read: nothing is copied at all', async () => {
    mkdirSync(storeFile(), { recursive: true })
    const copier = vi.fn()
    await refused(await app({ fork: { copier: () => copier } }), FORK_REFUSALS.table)
    expect(copier).not.toHaveBeenCalled()
  })

  it.each([
    ['cut short', `{"version":1,"values":{"‹EMAIL_1›":"${ANNA}"`],
    ['of a later worfy', JSON.stringify({ version: 2, values: { '‹EMAIL_1›': ANNA } })],
  ])('a table %s: nothing is copied at all', async (_what, entry) => {
    mkdirSync(dirname(storeFile()), { recursive: true })
    writeFileSync(storeFile(), JSON.stringify({ version: 1, secrets: { [`table:claude:${SOURCE}`]: entry } }))
    const copier = vi.fn()
    await refused(await app({ fork: { copier: () => copier } }), FORK_REFUSALS.table)
    expect(copier).not.toHaveBeenCalled()
  })

  it('a table that cannot be written: the copied transcript goes', async () => {
    await savedTable()
    await refused(await app({ fork: { tables: await brokenStore('set') } }), FORK_REFUSALS.table)
    expect(tables()).toEqual([`table:claude:${SOURCE}`])
  })

  it('a Node that cannot be made: the table goes too', async () => {
    await savedTable()
    const h = await app()
    vi.spyOn(h.layout, 'apply').mockImplementation(() => { throw new Error('no Node') })
    await refused(h, 'no Node')
    expect(tables()).toEqual([`table:claude:${SOURCE}`])
  })

  it('says its own reason also when neither the transcript nor the table can be removed, with a line in the log for each', async () => {
    await savedTable()
    disk.removes = false
    const h = await app({ fork: { tables: await brokenStore('delete') } })
    vi.spyOn(h.layout, 'apply').mockImplementation(() => { throw new Error('no Node') })
    await refused(h, 'no Node', [])
    expect(spelled(logged)).toContain('EBUSY')
    expect(spelled(logged)).toContain('no delete')
  })
})
