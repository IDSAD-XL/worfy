// The name of a Session started outside worfy, in the Layout a Linked machine gets (worfy-polish ticket 424). Its Node
// keeps the name in `data.name`, and Claude Code often makes it of the first prompt, so it may hold a value the Masking
// of the Project hides. The real layout handlers and the real store run over a mocked `electron` and a temporary data
// folder, for a window of this Machine and for clients of a link; the Masking of the app's Sessions is a stand-in whose
// settings and tables a test sets, and the masking itself is the real one.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { LayoutChangeEvent } from '../../src/shared/ipc/layout'
import type { Layout, LayoutNode, LayoutOpInput, LayoutState } from '../../src/shared/layout/types'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable, type PlaceholderTableSnapshot } from '../../src/shared/masking/placeholders'
import type { LayoutStore } from '../../src/main/layout/store'
import { removeTestTree, saveLayoutNow } from '../remove'

const PROJECT = 'demo-0a1b2c3d'

const electron = vi.hoisted(() => ({ windows: [] as unknown[] }))
vi.mock('electron', () => ({
  app: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => electron.windows, fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}))

/** What the Sessions are masked with: the Project's settings, and the values of each Session's table by the Session's id. */
const masking = vi.hoisted(() => ({
  settings: (): MaskingSettings | null => null,
  tables: {} as Record<string, Record<string, string>>,
  /** The same of Codex's Sessions; `tables` holds Claude Code's. */
  codexTables: {} as Record<string, Record<string, string>>,
  /** What the tables of `tables` keep beside the values, by the Session's id. */
  notes: {} as Record<string, Pick<PlaceholderTableSnapshot, 'rests' | 'sought'>>,
}))
vi.mock('../../src/main/agent/app-registry', () => ({
  sharedRegistry: () => ({
    get: () => undefined,
    find: () => undefined,
    vendorOf: () => undefined,
    masking: {
      settings: () => masking.settings(),
      store: {
        table: ({ vendor, id }: { vendor: string; id: string }) => PlaceholderTable.restore({ values: (vendor === 'codex' ? masking.codexTables : masking.tables)[id] ?? {}, foreign: [], ...(vendor === 'codex' ? {} : masking.notes[id]) }),
        saveTable: () => undefined,
      },
    },
  }),
}))

// The app's archiver, which src/main/index.ts starts: here it archives what it is told to.
vi.mock('../../src/main/layout/archive', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/layout/archive')>()),
  runningArchiver: () => ({ archiveFromScreen: async (projectId: string, op: LayoutOpInput, screen: string | null) => store.apply(projectId, op, screen) }),
}))

/** A made-up client on the Project's own word list, in the name of a Session. */
const HIDDEN = 'Nightjar'
const NAME = `Call ${HIDDEN} back`
const MASKED = /^Call ‹[A-Z_]+_1› back$/

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown
interface Heard {
  channel: string
  payload: LayoutChangeEvent
}

let scratch: string
let handlers: Map<string, Listener>
let store: LayoutStore
/** What the window of this Machine heard, and what the Linked machine did. */
let atWindow: Heard[]
let atLinked: Heard[]
let linked: object

function client(id: number | string, heard: Heard[]) {
  const self = { id, send: (channel: string, payload: unknown) => void heard.push({ channel, payload: payload as LayoutChangeEvent }), isDestroyed: () => false, once: () => self }
  return self
}

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-linked-names-')))
  const dataDir = join(scratch, 'data')
  const repo = join(scratch, 'demo')
  mkdirSync(repo)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }], activeId: PROJECT }))
  process.env.WORFY_DATA_DIR = dataDir
  masking.settings = () => ({ level: 'secrets', ownWords: [HIDDEN] })
  masking.tables = {}
  masking.codexTables = {}
  masking.notes = {}
  atWindow = []
  atLinked = []
  electron.windows = [{ isDestroyed: () => false, webContents: client(1, atWindow) }]
  vi.resetModules()
  const { registerIpc } = await import('../../src/main/ipc/index')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => void handlers.set(channel, listener as Listener) },
    { modules: { './layout.ts': () => import('../../src/main/ipc/layout').then((module) => module.default) }, isTrustedSender: () => true },
  )
  const { addClient } = await import('../../src/main/broadcast')
  const machine = client('link:alpha/1', atLinked)
  addClient(machine)
  linked = machine
  store = (await import('../../src/main/layout/store')).layoutStore()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await saveLayoutNow()
  delete process.env.WORFY_DATA_DIR
  electron.windows = []
  removeTestTree(scratch)
})

const WINDOW = { id: 1 }

async function call<T = LayoutState>(channel: string, input: object, sender: object): Promise<T> {
  const event = { senderFrame: { url: 'app://worfy' }, sender } as unknown as IpcMainInvokeEvent
  const result = (await handlers.get(IPC_CHANNEL_PREFIX + channel)!(event, { projectId: PROJECT, ...input })) as IpcResult<T>
  if (!result.ok) throw new Error(`${channel} failed: ${result.error}`)
  return result.value
}

const outside = (sessionId: string, name?: string, extra: Partial<LayoutNode> = {}) =>
  ({
    op: 'create',
    node: { id: `session:${sessionId}`, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId, origin: 'external', source: 'terminal', cwd: '/repos/shop', ...(name === undefined ? {} : { name }) }, ...extra },
  }) satisfies LayoutOpInput
const nodeOf = (layout: Layout, sessionId = 's1') => layout.nodes.find((node) => node.id === `session:${sessionId}`)
const nameOf = (layout: Layout, sessionId = 's1') => nodeOf(layout, sessionId)?.data.name
const seenBy = async (sender: object, sessionId = 's1') => nameOf((await call('layout.get', {}, sender)).layout, sessionId)
const lastOf = (heard: Heard[]): LayoutChangeEvent => heard.filter(({ channel }) => channel === `${IPC_CHANNEL_PREFIX}layout.changed`).at(-1)!.payload

describe('the name of an outside Session in the Layout a Linked machine gets', () => {
  it('layout.get: masked for a Linked machine, as it is for a window; the Layout itself keeps the name', async () => {
    store.apply(PROJECT, outside('s1', NAME))
    expect(await seenBy(linked)).toMatch(MASKED)
    expect(await seenBy(WINDOW)).toBe(NAME)
    expect(nameOf(store.get(PROJECT).layout)).toBe(NAME)
    store.flushAll()
    expect(readFileSync(store.file(PROJECT), 'utf8')).toContain(NAME)
  })

  it('layout.changed: masked in the Layout and in the operation that brings the Node', () => {
    store.apply(PROJECT, outside('s1', NAME))
    const there = lastOf(atLinked)
    expect(nameOf(there.layout)).toMatch(MASKED)
    expect(there.op.op === 'create' && there.op.node.data.name).toMatch(MASKED)
    expect(JSON.stringify(there)).not.toContain(HIDDEN)
    const here = lastOf(atWindow)
    expect(nameOf(here.layout)).toBe(NAME)
    expect(here.op.op === 'create' && here.op.node.data.name).toBe(NAME)
    store.apply(PROJECT, { op: 'move', id: 'session:s1', x: 40, y: 50 })
    expect(nameOf(lastOf(atLinked).layout)).toMatch(MASKED)
  })

  it('layout.changed: a patch of the name is masked in the operation too; one of other data, and of a Note, goes as it is', () => {
    store.apply(PROJECT, outside('s1', NAME))
    store.apply(PROJECT, { op: 'create', node: { id: 'n1', kind: 'note', x: 500, y: 0, w: 220, h: 120, data: { text: '' } } })
    const patched = (id: string, data: Record<string, unknown>, heard: Heard[]): unknown => {
      store.apply(PROJECT, { op: 'patchData', id, data })
      const { op } = lastOf(heard)
      return op.op === 'patchData' ? op.data : null
    }
    expect(patched('session:s1', { name: `Mail ${HIDDEN}`, placed: 'binding' }, atLinked)).toEqual({ name: expect.stringMatching(/^Mail ‹[A-Z_]+_1›$/), placed: 'binding' })
    expect(patched('session:s1', { name: `Write to ${HIDDEN}` }, atWindow)).toEqual({ name: `Write to ${HIDDEN}` })
    expect(patched('session:s1', { cwd: '/repos/bakery' }, atLinked)).toEqual({ cwd: '/repos/bakery' })
    expect(patched('n1', { text: NAME, name: NAME }, atLinked)).toEqual({ text: NAME, name: NAME })
  })

  it('the answers of layout.apply, an archive too, and of layout.restoreBatch are masked', async () => {
    store.apply(PROJECT, outside('s1', NAME))
    expect(nameOf((await call('layout.apply', { op: { op: 'move', id: 'session:s1', x: 40, y: 50 } }, linked)).layout)).toMatch(MASKED)
    expect(nameOf((await call('layout.apply', { op: { op: 'move', id: 'session:s1', x: 60, y: 50 } }, WINDOW)).layout)).toBe(NAME)
    const archived = await call('layout.apply', { op: { op: 'archive', batch: 'b1', nodes: [{ id: 'session:s1', rule: 'idle' }] } }, linked)
    expect(nodeOf(archived.layout)?.archived?.batch).toBe('b1')
    expect(nameOf(archived.layout)).toMatch(MASKED)
    expect(nameOf((await call('layout.restoreBatch', { batch: 'b1' }, linked)).layout)).toMatch(MASKED)
  })

  it('a value only the table of the Session knows is hidden by its placeholder there', async () => {
    masking.settings = () => ({ level: 'off' })
    masking.tables = { s1: { '‹PASSWORD_4›': 'blue-kettle-77' } }
    store.apply(PROJECT, outside('s1', 'Try blue-kettle-77 again'))
    store.apply(PROJECT, outside('s2', 'Try blue-kettle-77 again', { y: 400 }))
    expect(await seenBy(linked, 's1')).toBe('Try ‹PASSWORD_4› again')
    expect(await seenBy(linked, 's2')).toBe('Try blue-kettle-77 again')
  })

  it.each([
    ['a Project with Masking off', { level: 'off' } satisfies MaskingSettings, NAME],
    ['a name without a hidden value', { level: 'secrets', ownWords: [HIDDEN] } satisfies MaskingSettings, 'Fix the login'],
  ])('%s: the name goes as it is', async (_what, settings, name) => {
    masking.settings = () => settings
    store.apply(PROJECT, outside('s1', name))
    expect(nameOf(lastOf(atLinked).layout)).toBe(name)
    expect(await seenBy(linked)).toBe(name)
  })

  it('a Session without a name gets none, and the text of a Note and the title of a Card go as they are', async () => {
    store.apply(PROJECT, outside('s1'))
    store.apply(PROJECT, { op: 'create', node: { id: 'n1', kind: 'note', x: 500, y: 0, w: 220, h: 120, data: { text: NAME } } })
    store.apply(PROJECT, { op: 'create', node: { id: 'c1', kind: 'card', x: 1000, y: 0, w: 220, h: 120, data: { title: NAME, name: NAME } } })
    const { layout } = await call('layout.get', {}, linked)
    expect(nodeOf(layout)?.data).not.toHaveProperty('name')
    expect(layout.nodes.find(({ id }) => id === 'n1')?.data).toEqual({ text: NAME })
    expect(layout.nodes.find(({ id }) => id === 'c1')?.data).toEqual({ title: NAME, name: NAME })
  })

  it('a value the cut of a long name split does not go there in part', async () => {
    // As the history gives a title of more than 200 characters (oneLineTitle, src/main/claude-home/registry.ts).
    const cut = `${'word '.repeat(39)}${HIDDEN.slice(0, 4)}…`
    expect(cut).toHaveLength(200)
    store.apply(PROJECT, outside('s1', cut))
    store.apply(PROJECT, outside('s2', 'Look at this…', { y: 400 }))
    expect(await seenBy(linked)).toBe(`${'word '.repeat(39)}…`)
    expect(await seenBy(linked, 's2')).toBe('Look at this…')
  })

  it('also when the cut stopped before an emoji and gave 199 characters; a whole name of that length keeps its last word', async () => {
    const { oneLineTitle } = await import('../../src/main/claude-home/registry')
    const { cutMasked } = await import('../../src/main/agent/session/masking')
    const word = `${HIDDEN}🦊Works`
    masking.settings = () => ({ level: 'secrets', ownWords: [word] })
    const before = `${'word '.repeat(37)}abcd `
    const cut = oneLineTitle(`${before}${word} and more`, cutMasked)
    expect(cut).toBe(`${before}${HIDDEN}…`)
    expect(cut).toHaveLength(199)
    store.apply(PROJECT, outside('s1', cut))
    expect(await seenBy(linked)).toBe(`${before}…`)
    for (const [at, length] of [199, 200].entries()) {
      const whole = `${'word '.repeat(39)}${'x'.repeat(length - 195)}`
      expect(whole).toHaveLength(length)
      store.apply(PROJECT, outside(`whole${length}`, whole, { y: 400 * (at + 1) }))
      expect(await seenBy(linked, `whole${length}`)).toBe(whole)
    }
  })

  it('a read-only Linked machine gets neither the name nor the address of a Browser', async () => {
    const { LinkSender } = await import('../../src/main/link/ipc-adapter')
    const heard: Heard[] = []
    const reader = new LinkSender('beta', 'project', (channel, payload) => void heard.push({ channel, payload: payload as LayoutChangeEvent }), () => ({ id: 'x', name: 'x', protocol: 1, build: 'x' }), true)
    const { addClient } = await import('../../src/main/broadcast')
    addClient(reader)
    store.apply(PROJECT, outside('s1', NAME))
    store.apply(PROJECT, { op: 'create', node: { id: 'b1', kind: 'browser', x: 500, y: 0, w: 420, h: 300, data: { url: 'http://localhost:3000/' } } })
    for (const { layout } of [await call('layout.get', {}, reader), heard.at(-1)!.payload]) {
      expect(nameOf(layout)).toMatch(MASKED)
      expect(layout.nodes.find(({ id }) => id === 'b1')?.data).toEqual({})
    }
  })

  it('says so in place of a name it could not mask, and the change still goes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { HistoryMasker } = await import('../../src/main/agent/session/masking')
    const broken = vi.spyOn(HistoryMasker.prototype, 'text').mockImplementation(() => {
      throw new Error('no masking today')
    })
    store.apply(PROJECT, outside('s1', NAME))
    expect(nameOf(lastOf(atLinked).layout)).toBe('Not shown here: worfy could not mask this text')
    expect(nameOf(lastOf(atWindow).layout)).toBe(NAME)
    // Tried again at the next change, not kept.
    broken.mockRestore()
    store.apply(PROJECT, { op: 'move', id: 'session:s1', x: 40, y: 50 })
    expect(nameOf(lastOf(atLinked).layout)).toMatch(MASKED)
  })

  it('while the settings cannot be read the name is not shown, a value of the table in it or not, and it is masked again once they can', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const read = masking.settings
    masking.settings = () => {
      throw new Error('settings.json cannot be read')
    }
    store.apply(PROJECT, outside('s1', `Notes of ${HIDDEN}`))
    expect(nameOf(lastOf(atLinked).layout)).toBe('Not shown here: worfy could not mask this text')
    masking.tables = { s1: { '‹WORD_1›': HIDDEN } }
    store.apply(PROJECT, { op: 'move', id: 'session:s1', x: 40, y: 50 })
    expect(nameOf(lastOf(atLinked).layout)).toBe('Not shown here: worfy could not mask this text')
    expect(nameOf(lastOf(atWindow).layout)).toBe(`Notes of ${HIDDEN}`)
    masking.settings = read
    store.apply(PROJECT, { op: 'move', id: 'session:s1', x: 50, y: 60 })
    expect(nameOf(lastOf(atLinked).layout)).toBe('Notes of ‹WORD_1›')
  })

  it('a table that cannot be read takes the name, not the Layout, from a Linked machine', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    Object.defineProperty(masking.tables, 's1', {
      get: () => {
        throw new Error('the store cannot be read')
      },
    })
    store.apply(PROJECT, outside('s1', NAME))
    expect(nameOf(lastOf(atLinked).layout)).toBe('Not shown here: worfy could not mask this text')
    expect(await seenBy(linked)).toBe('Not shown here: worfy could not mask this text')
  })
})

describe('what is masked again', () => {
  /** Counts the names the masker is given. */
  async function maskedNames() {
    const { HistoryMasker } = await import('../../src/main/agent/session/masking')
    return vi.spyOn(HistoryMasker.prototype, 'text')
  }
  const move = (x: number) => store.apply(PROJECT, { op: 'move', id: 'session:s1', x, y: 50 })

  it('a move masks no name again; a new name is masked alone', async () => {
    store.apply(PROJECT, outside('s1', NAME))
    store.apply(PROJECT, outside('s2', `Mail ${HIDDEN}`, { y: 400 }))
    const text = await maskedNames()
    for (const x of [10, 20, 30]) move(x)
    expect(await seenBy(linked, 's2')).toMatch(/^Mail ‹/)
    expect(text).not.toHaveBeenCalled()
    store.apply(PROJECT, { op: 'patchData', id: 'session:s2', data: { name: `Write to ${HIDDEN}` } })
    expect(text.mock.calls.map(([each]) => each)).toEqual([`Write to ${HIDDEN}`])
    expect(nameOf(lastOf(atLinked).layout, 's2')).toMatch(/^Write to ‹/)
  })

  it('nothing is masked while no Linked machine listens and none asks', async () => {
    const { clients } = await import('../../src/main/broadcast')
    vi.spyOn(clients, 'broadcast').mockImplementation((send) => send(client(1, atWindow)))
    const text = await maskedNames()
    store.apply(PROJECT, outside('s1', NAME))
    await seenBy(WINDOW)
    expect(text).not.toHaveBeenCalled()
  })

  it('a word put on the list later, or a value the Session has got in its table since, is hidden from the next change on', () => {
    masking.settings = () => ({ level: 'secrets' })
    store.apply(PROJECT, outside('s1', NAME))
    store.apply(PROJECT, outside('s2', 'Try blue-kettle-77 again', { y: 400 }))
    expect(nameOf(lastOf(atLinked).layout)).toBe(NAME)
    masking.settings = () => ({ level: 'secrets', ownWords: [HIDDEN] })
    move(10)
    expect(nameOf(lastOf(atLinked).layout)).toMatch(MASKED)
    masking.tables = { s2: { '‹PASSWORD_4›': 'blue-kettle-77' } }
    move(20)
    expect(nameOf(lastOf(atLinked).layout, 's2')).toBe('Try ‹PASSWORD_4› again')
  })

  it('a new value in the table of a Codex Session is hidden from the next change on too', () => {
    store.apply(PROJECT, outside('s1', 'Try blue-kettle-77 again'))
    expect(nameOf(lastOf(atLinked).layout)).toBe('Try blue-kettle-77 again')
    masking.codexTables = { s1: { '‹PASSWORD_4›': 'blue-kettle-77' } }
    move(10)
    expect(nameOf(lastOf(atLinked).layout)).toBe('Try ‹PASSWORD_4› again')
  })

  it('a value the table had already is hidden from the next change on once it is looked for everywhere (worfy-polish ticket 459)', () => {
    // `DB_PASS=kestrel` alone hides the word nowhere else; `X_KEY=kestrel` after it does. `|production` only followed a password until it was hidden by hand.
    masking.tables = { s1: { '‹PASSWORD_1›': 'kestrel' }, s2: { '‹PASSWORD_1›': 'kestrel', '‹PASSWORD_2›': '|production' } }
    masking.notes = { s2: { rests: { '‹PASSWORD_2›': ['‹PASSWORD_1›'] } } }
    store.apply(PROJECT, outside('s1', 'Move the kestrel to staging'))
    store.apply(PROJECT, outside('s2', 'The job |production is up', { y: 400 }))
    expect(nameOf(lastOf(atLinked).layout, 's1')).toBe('Move the kestrel to staging')
    expect(nameOf(lastOf(atLinked).layout, 's2')).toBe('The job |production is up')
    masking.notes = { s1: { sought: ['‹PASSWORD_1›'] } }
    move(10)
    expect(nameOf(lastOf(atLinked).layout, 's1')).toBe('Move the ‹PASSWORD_1› to staging')
    expect(nameOf(lastOf(atLinked).layout, 's2')).toBe('The job ‹PASSWORD_2› is up')
  })
})

describe('a Node that comes back from a Linked machine', () => {
  /** Remove on the Linked machine, then its ⌘Z: it sends the Node whole, as it saw it (src/renderer/canvas/history.ts). */
  async function removeAndUndo(): Promise<Layout> {
    const kept = nodeOf((await call('layout.get', {}, linked)).layout)!
    await call('layout.apply', { op: { op: 'remove', id: kept.id }, screen: 'there' }, linked)
    expect(nodeOf(store.get(PROJECT).layout)).toBeUndefined()
    return (await call('layout.apply', { op: { op: 'create', node: kept }, screen: 'there' }, linked)).layout
  }

  it('⌘Z of a Remove puts the real name back into the Layout, and the Linked machine still reads it masked', async () => {
    store.apply(PROJECT, outside('s1', NAME))
    const before = nodeOf(store.get(PROJECT).layout)
    expect(nameOf(await removeAndUndo())).toMatch(MASKED)
    expect(nodeOf(store.get(PROJECT).layout)).toEqual(before)
    expect(nameOf(lastOf(atWindow).layout)).toBe(NAME)
    const { op } = lastOf(atLinked)
    expect(op.op === 'create' && op.node.data.name).toMatch(MASKED)
  })

  it('two Sessions whose names look alike once masked get each its own name back', async () => {
    masking.settings = () => ({ level: 'secrets', ownWords: [HIDDEN, 'Wagtail'] })
    const names = { s1: NAME, s2: 'Call Wagtail back' }
    store.apply(PROJECT, outside('s1', names.s1))
    store.apply(PROJECT, outside('s2', names.s2, { y: 400 }))
    const { layout } = await call('layout.get', {}, linked)
    expect(nameOf(layout, 's1')).toMatch(MASKED)
    expect(nameOf(layout, 's2')).toBe(nameOf(layout, 's1'))
    for (const id of ['s1', 's2']) await call('layout.apply', { op: { op: 'remove', id: `session:${id}` } }, linked)
    for (const id of ['s1', 's2']) await call('layout.apply', { op: { op: 'create', node: nodeOf(layout, id)! } }, linked)
    for (const id of ['s1', 's2'] as const) expect(nameOf(store.get(PROJECT).layout, id)).toBe(names[id])
  })

  it('also when the name there was cut, or could not be masked', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const cut = `${'word '.repeat(39)}${HIDDEN.slice(0, 4)}…`
    store.apply(PROJECT, outside('s1', cut))
    await removeAndUndo()
    expect(nameOf(store.get(PROJECT).layout)).toBe(cut)
    const { HistoryMasker } = await import('../../src/main/agent/session/masking')
    vi.spyOn(HistoryMasker.prototype, 'text').mockImplementation(() => {
      throw new Error('no masking today')
    })
    store.apply(PROJECT, { op: 'patchData', id: 'session:s1', data: { name: NAME } })
    await removeAndUndo()
    expect(nameOf(store.get(PROJECT).layout)).toBe(NAME)
  })

  it('a new Node from there with a placeholder main did not send is saved without the name; any other name is kept', async () => {
    await call('layout.apply', { op: outside('s1', 'Call ‹WORD_1› back') }, linked)
    expect(nodeOf(store.get(PROJECT).layout)?.data).toEqual({ sessionId: 's1', origin: 'external', source: 'terminal', cwd: '/repos/shop' })
    await call('layout.apply', { op: outside('s2', 'Fix the login', { y: 400 }) }, linked)
    expect(nameOf(store.get(PROJECT).layout, 's2')).toBe('Fix the login')
    await call('layout.apply', { op: outside('s4', 'Not shown here: worfy could not mask this text', { y: 1200 }) }, linked)
    expect(nodeOf(store.get(PROJECT).layout, 's4')?.data).not.toHaveProperty('name')
    // A window of this Machine reads names as they are: what it sends is the name.
    await call('layout.apply', { op: outside('s3', 'Call ‹WORD_1› back', { y: 800 }) }, WINDOW)
    expect(nameOf(store.get(PROJECT).layout, 's3')).toBe('Call ‹WORD_1› back')
  })
})
