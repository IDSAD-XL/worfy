// The trash of ticket 30 end to end in main: src/main/ipc/trash.ts registered through registerIpc
// (the same wrapper the app uses) over a mocked `electron`, the shared Layout store, and a temporary
// WORFY_DATA_DIR. A deleted Card moves with its files and data to <Project data folder>/trash/<label>/
// and comes back from there; entries older than three days are deleted when the app starts; nothing
// outside WORFY_DATA_DIR is ever touched (ADR-0005).
import fs, { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { TRASH_KEEP_MS, type TrashEntry } from '../../src/shared/ipc/trash'
import { layoutNodeSchema, type LayoutNode, type LayoutOpInput } from '../../src/shared/layout/types'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { CardDataStore } from '../../src/main/cards/data'
import { LayoutStore } from '../../src/main/layout/store'
import { diskTrashFs, TrashStore } from '../../src/main/layout/trash'
import { trashReason } from '../../src/renderer/canvas/history'
import { MOVE_RETRIES, MOVE_RETRY_MS, moveWhenFree, type MoveOptions } from '../../src/main/storage/move'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree, saveLayoutNow } from '../remove'

const PROJECT = 'demo-0a1b2c3d'
const DAY = 24 * 60 * 60 * 1000

const electron = vi.hoisted(() => {
  const sent: { channel: string; payload: unknown }[] = []
  const window = { isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } }
  return { sent, window }
})

vi.mock('electron', () => ({
  app: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => [electron.window], fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}))

// The Sessions worfy runs on Session Nodes: which Node runs one is all the trash asks.
const sessions = vi.hoisted(() => ({ views: [] as { projectId: string; nodeId: string; state: string }[] }))
vi.mock('../../src/main/agent/app-node-sessions', () => ({
  sharedNodeSessions: () => ({ list: (projectId: string) => sessions.views.filter((view) => view.projectId === projectId) }),
}))
// The Masking of the app's Sessions: the table of the closed Session `s1` hides one word, chosen by hand.
const HIDDEN = 'Nightjar'
vi.mock('../../src/main/agent/app-registry', () => ({
  sharedRegistry: () => ({
    get: () => undefined,
    find: () => undefined,
    vendorOf: () => undefined,
    masking: {
      settings: () => ({ level: 'secrets' }),
      store: {
        table: ({ vendor, id }: { vendor: string; id: string }) => PlaceholderTable.restore({ values: vendor === 'claude' && id === 's1' ? { '‹WORD_1›': HIDDEN } : {}, foreign: [] }),
        saveTable: () => undefined,
      },
    },
  }),
}))
// The real move, wrapped so a test can see that a store built without `move` goes through it.
vi.mock('../../src/main/storage/move', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/move')>()
  return { ...real, moveWhenFree: vi.fn(real.moveWhenFree) }
})

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let dataDir: string
let repo: string
let claudeHome: string
let handlers: Map<string, Listener>
let layout: LayoutStore

/** Loads src/main/ipc/trash.ts afresh, as an app start does, over the current data dir. */
async function start(): Promise<void> {
  // The Layout store of the start before this one may still hold its last change back. It is
  // written now: left to its timer, it was written a quarter of a second later into whatever data
  // folder a test had by then, and made the folder of a finished test again (seen with the test of
  // worfy-windows ticket 44 in this file: one worfy-trash-* folder left in the temporary folder).
  ;(layout as LayoutStore | undefined)?.flushAll()
  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  process.env.WORFY_CLAUDE_HOME = claudeHome
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    {
      modules: { './trash.ts': () => import('../../src/main/ipc/trash').then((module) => module.default) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
  layout = (await import('../../src/main/layout/store')).layoutStore()
}

/** `sender`: a window by default; a client of a link connection has a string id (src/main/link/caller.ts). */
async function call(channel: string, input?: unknown, sender: object = {}): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function value<T>(channel: string, input?: unknown, sender?: object): Promise<T> {
  const result = await call(channel, input, sender)
  if (!result.ok) throw new Error(`${channel} failed: ${result.error}`)
  return result.value as T
}

const put = (nodeId: string) => value<TrashEntry>('trash.put', { projectId: PROJECT, nodeId })
const restore = (label: string) => value<TrashEntry>('trash.restore', { projectId: PROJECT, label })
const list = async () => (await value<{ entries: TrashEntry[] }>('trash.list', { projectId: PROJECT })).entries

const projectDir = () => join(dataDir, PROJECT)
const cardDir = (cardId: string) => join(projectDir(), 'cards', cardId)
const cardDataFile = (cardId: string) => join(projectDir(), 'card-data', `${cardId}.json`)
const trashDir = () => join(projectDir(), 'trash')
const nodeOf = (id: string): LayoutNode | undefined => layout.get(PROJECT).layout.nodes.find((node) => node.id === id)
const create = (node: Record<string, unknown>) => layout.apply(PROJECT, { op: 'create', node } as LayoutOpInput)

/** A TrashStore over this test's data folder, as src/main/ipc/trash.ts builds it, that moves files through `move`. */
function storeMovingWith(move: (from: string, to: string) => void): TrashStore {
  return new TrashStore({
    dataDirOf: () => projectDir(),
    cardPaths: (_projectId, cardId) => ({ folder: cardDir(cardId), data: cardDataFile(cardId) }),
    layout,
    move,
  })
}

/** A move that records every call and moves for real, except at the call numbers in `failAt` (from 1): those throw. */
function recordedMove(failAt: number[]) {
  const calls: { from: string; to: string }[] = []
  const move = (from: string, to: string): void => {
    calls.push({ from, to })
    if (failAt.includes(calls.length)) throw Object.assign(new Error(`EIO: i/o error, rename '${from}'`), { code: 'EIO' })
    renameSync(from, to)
  }
  return { calls, move }
}

/** A Card with two files and stored data, and its Node with tags and a place of its own. */
function makeCard(cardId: string, nodeExtra: Record<string, unknown> = {}): void {
  mkdirSync(join(cardDir(cardId), 'assets'), { recursive: true })
  writeFileSync(join(cardDir(cardId), 'index.html'), `<title>Card ${cardId}</title><p>hello</p>`)
  writeFileSync(join(cardDir(cardId), 'assets', 'app.js'), 'console.log(1)')
  mkdirSync(join(projectDir(), 'card-data'), { recursive: true })
  writeFileSync(cardDataFile(cardId), JSON.stringify({ count: 7, items: ['a', 'b'] }))
  create({ id: cardId, kind: 'card', x: 40, y: -30, w: 360, h: 280, tags: ['keep'], ...nodeExtra })
}

/** Every file under `dir` with its mtime and content, to prove a call left the folder as it was. */
function snapshot(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else result[relative(dir, path)] = `${statSync(path).mtimeMs} ${readFileSync(path, 'utf8')}`
    }
    result[`${relative(dir, current)}/`] = String(statSync(current).mtimeMs)
  }
  walk(dir)
  return result
}

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-trash-')))
  dataDir = join(scratch, 'data')
  repo = join(scratch, 'repo')
  claudeHome = join(scratch, 'claude')
  // A repository and a Claude home with files whose names a careless path join could reach.
  mkdirSync(join(repo, 'cards', 'c1'), { recursive: true })
  writeFileSync(join(repo, 'cards', 'c1', 'index.html'), 'repository file')
  writeFileSync(join(repo, 'README.md'), 'repo')
  mkdirSync(join(claudeHome, 'projects', 'x'), { recursive: true })
  writeFileSync(join(claudeHome, 'projects', 'x', 's.jsonl'), '{}\n')
  const old = new Date('2026-01-01T00:00:00Z')
  for (const path of [join(repo, 'cards', 'c1', 'index.html'), join(repo, 'README.md'), join(claudeHome, 'projects', 'x', 's.jsonl')]) utimesSync(path, old, old)
  mkdirSync(projectDir(), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }], activeId: PROJECT }))
  electron.sent.length = 0
  sessions.views = []
  await start()
})

afterEach(async () => {
  vi.useRealTimers()
  // The clean-up of the start, a timer, has run: after a test that waits for nothing it would find no data folder.
  await new Promise((done) => setTimeout(done, 0))
  // Before the folder goes: the Layout store saves a moment after the last change, and a save
  // that came after the removal made the folder again.
  await saveLayoutNow()
  delete process.env.WORFY_DATA_DIR
  delete process.env.WORFY_CLAUDE_HOME
  removeTestTree(scratch)
})

describe('trash: a Card and its data', () => {
  it('a deleted Card is restored from the trash with its files, its data and its Node as they were', async () => {
    makeCard('c1')
    const before = nodeOf('c1')
    const files = snapshot(cardDir('c1'))

    const entry = await put('c1')
    expect(entry).toMatchObject({ nodeId: 'c1', kind: 'card', title: 'Card c1', hasFiles: true })
    // Gone from the Canvas and from the Card folders, kept in the Project's trash.
    expect(nodeOf('c1')).toBeUndefined()
    expect(existsSync(cardDir('c1'))).toBe(false)
    expect(existsSync(cardDataFile('c1'))).toBe(false)
    expect(readdirSync(trashDir())).toEqual([entry.label])
    expect(await list()).toEqual([entry])

    const restored = await restore(entry.label)
    expect(restored).toEqual(entry)
    expect(nodeOf('c1')).toEqual(before)
    expect(readFileSync(join(cardDir('c1'), 'index.html'), 'utf8')).toBe('<title>Card c1</title><p>hello</p>')
    expect(readFileSync(join(cardDir('c1'), 'assets', 'app.js'), 'utf8')).toBe('console.log(1)')
    expect(JSON.parse(readFileSync(cardDataFile('c1'), 'utf8'))).toEqual({ count: 7, items: ['a', 'b'] })
    expect(Object.keys(snapshot(cardDir('c1'))).sort()).toEqual(Object.keys(files).sort())
    // The entry is used up.
    expect(readdirSync(trashDir())).toEqual([])
    expect(await list()).toEqual([])
  })

  // Windows refuses to move a folder while another process has a file in it open (EPERM), and an
  // antivirus, the indexer or the Card's own page being read again holds one for a moment. The
  // Delete key right after a Restore met that on the GitHub runner (trash-undo.spec.ts). The busy
  // file is a rename that answers EPERM twice, so the case runs on every system and waits for no clock.
  // Its page may live on for a moment: in the tab Pinned Card, or in another window (worfy-polish ticket 393).
  it('a Card whose page saves once more after the deletion leaves no data behind, and is restored as it was', async () => {
    makeCard('c1')
    const { label } = await put('c1')
    expect(() => new CardDataStore(projectDir).set(PROJECT, 'c1', { count: 8 })).toThrow(/was deleted/)
    expect(existsSync(cardDataFile('c1'))).toBe(false)

    await restore(label)
    expect(existsSync(join(cardDir('c1'), 'index.html'))).toBe(true)
    expect(JSON.parse(readFileSync(cardDataFile('c1'), 'utf8'))).toEqual({ count: 7, items: ['a', 'b'] })
  })

  it('a Card whose folder is busy for a moment is still deleted: its move is tried again', () => {
    makeCard('c1')
    let busy = 2
    const renames: string[] = []
    const waits: number[] = []
    const rename = (from: string, to: string): void => {
      renames.push(from)
      if (from === cardDir('c1') && busy-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: 'EPERM' })
      renameSync(from, to)
    }
    const store = storeMovingWith((from, to) => moveWhenFree(from, to, { platform: 'win32', rename, wait: (ms) => void waits.push(ms) }))

    const entry = store.put(PROJECT, 'c1')
    expect(renames).toEqual([cardDir('c1'), cardDir('c1'), cardDir('c1'), cardDataFile('c1')])
    expect(waits).toEqual([MOVE_RETRY_MS, MOVE_RETRY_MS])
    expect(entry).toMatchObject({ nodeId: 'c1', hasFiles: true })
    expect(nodeOf('c1')).toBeUndefined()
    expect(existsSync(cardDir('c1'))).toBe(false)
    expect(readFileSync(join(trashDir(), entry.label, 'card', 'index.html'), 'utf8')).toBe('<title>Card c1</title><p>hello</p>')
  })

  it('trash.put moves the Card through moveWhenFree, the move that waits out a busy folder on Windows', async () => {
    makeCard('c1')
    vi.mocked(moveWhenFree).mockClear()

    await put('c1')
    // The state files are written with the same move, each from its temporary file.
    const moved = vi.mocked(moveWhenFree).mock.calls.map(([from]) => from)
    expect(moved.filter((from) => !from.endsWith('.tmp'))).toEqual([cardDir('c1'), cardDataFile('c1')])
  })

  it('a put whose second move fails moves the Card folder back with the same move and leaves no entry', () => {
    makeCard('c1')
    const moves = recordedMove([2])

    expect(() => storeMovingWith(moves.move).put(PROJECT, 'c1')).toThrow(/EIO/)
    const entryDir = dirname(moves.calls[0]?.to ?? '')
    expect(moves.calls).toEqual([
      { from: cardDir('c1'), to: join(entryDir, 'card') },
      { from: cardDataFile('c1'), to: join(entryDir, 'card-data.json') },
      // The rollback.
      { from: join(entryDir, 'card'), to: cardDir('c1') },
    ])
    expect(readFileSync(join(cardDir('c1'), 'index.html'), 'utf8')).toBe('<title>Card c1</title><p>hello</p>')
    expect(readFileSync(join(cardDir('c1'), 'assets', 'app.js'), 'utf8')).toBe('console.log(1)')
    expect(JSON.parse(readFileSync(cardDataFile('c1'), 'utf8'))).toEqual({ count: 7, items: ['a', 'b'] })
    expect(nodeOf('c1')).toBeDefined()
    expect(readdirSync(trashDir())).toEqual([])
  })

  it('a restore whose second move fails moves the Card folder back into the entry with the same move; the entry stays', () => {
    makeCard('c1')
    // Calls 1 and 2 are the put; 3 brings the folder back, 4 (the data file) fails.
    const moves = recordedMove([4])
    const store = storeMovingWith(moves.move)
    const entry = store.put(PROJECT, 'c1')
    const entryDir = join(trashDir(), entry.label)

    expect(() => store.restore(PROJECT, entry.label)).toThrow(/EIO/)
    expect(moves.calls.slice(2)).toEqual([
      { from: join(entryDir, 'card'), to: cardDir('c1') },
      { from: join(entryDir, 'card-data.json'), to: cardDataFile('c1') },
      // The rollback.
      { from: cardDir('c1'), to: join(entryDir, 'card') },
    ])
    expect(existsSync(cardDir('c1'))).toBe(false)
    expect(existsSync(cardDataFile('c1'))).toBe(false)
    expect(readFileSync(join(entryDir, 'card', 'index.html'), 'utf8')).toBe('<title>Card c1</title><p>hello</p>')
    expect(JSON.parse(readFileSync(join(entryDir, 'card-data.json'), 'utf8'))).toEqual({ count: 7, items: ['a', 'b'] })
    expect(nodeOf('c1')).toBeUndefined()
    expect(store.list(PROJECT)).toEqual([entry])
  })

  it('a Node showing a Card under another id (data.cardId) takes that Card along', async () => {
    makeCard('c2', { id: 'node-of-c2', data: { cardId: 'c2' } })
    const entry = await put('node-of-c2')
    expect(entry.hasFiles).toBe(true)
    expect(existsSync(cardDir('c2'))).toBe(false)
    await restore(entry.label)
    expect(existsSync(join(cardDir('c2'), 'index.html'))).toBe(true)
    expect(nodeOf('node-of-c2')?.data).toEqual({ cardId: 'c2' })
  })

  it('a Card still shown by another Node keeps its files; only the deleted Node goes to the trash', async () => {
    makeCard('c3')
    create({ id: 'second', kind: 'card', x: 0, y: 0, w: 360, h: 280, data: { cardId: 'c3' } })
    const entry = await put('second')
    expect(entry.hasFiles).toBe(false)
    expect(existsSync(join(cardDir('c3'), 'index.html'))).toBe(true)
    expect(existsSync(cardDataFile('c3'))).toBe(true)
    expect(nodeOf('c3')).toBeDefined()
    expect(nodeOf('second')).toBeUndefined()
  })

  it('a Card without files or data goes to the trash as a Node alone', async () => {
    create({ id: 'empty', kind: 'card', x: 0, y: 0, w: 360, h: 280 })
    const entry = await put('empty')
    expect(entry).toMatchObject({ hasFiles: false, title: null })
    await restore(entry.label)
    expect(nodeOf('empty')).toBeDefined()
    expect(existsSync(cardDir('empty'))).toBe(false)
  })

  it('a note keeps its text in the trash and comes back with it', async () => {
    create({ id: 'n1', kind: 'note', x: 5, y: 6, w: 220, h: 120, data: { text: 'first line\nsecond' } })
    const entry = await put('n1')
    expect(entry).toMatchObject({ kind: 'note', title: 'first line', hasFiles: false })
    await restore(entry.label)
    expect(nodeOf('n1')).toMatchObject({ x: 5, y: 6, data: { text: 'first line\nsecond' } })
  })

  it('lists the newest entry first and tells every window when the trash changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-05T10:00:00Z'))
    create({ id: 'a', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    create({ id: 'b', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    await put('a')
    vi.setSystemTime(new Date('2026-10-05T10:00:05Z'))
    await put('b')
    expect((await list()).map((entry) => entry.nodeId)).toEqual(['b', 'a'])
    const notices = electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}trash.changed`)
    expect(notices.map((message) => message.payload)).toEqual([{ projectId: PROJECT }, { projectId: PROJECT }])
  })
})

describe('trash: what cannot be deleted', () => {
  it('the Orchestrator, a HANDOFF Node, Tickets, Epic frames and a running Session are refused, and nothing moves', async () => {
    create({ id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 400, h: 300, locked: true })
    create({ id: 'handoff', kind: 'handoff', x: 0, y: 0, w: 400, h: 300, locked: true })
    create({ id: 'epic:alpha', kind: 'epic-frame', x: 0, y: 0, w: 1, h: 1, locked: true })
    create({ id: 'ticket-state', kind: 'ticket', x: 0, y: 0, w: 1, h: 1 })
    create({ id: 'locked-note', kind: 'note', x: 0, y: 0, w: 220, h: 120, locked: true })
    create({ id: 'live', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } })
    sessions.views = [{ projectId: PROJECT, nodeId: 'live', state: 'busy' }]
    const before = layout.get(PROJECT).layout

    for (const nodeId of ['orch', 'handoff', 'epic:alpha', 'ticket-state', 'locked-note', 'live', 'ticket:alpha/3', 'missing']) {
      const result = await call('trash.put', { projectId: PROJECT, nodeId })
      expect(result.ok, nodeId).toBe(false)
    }
    const refused = await call('trash.put', { projectId: PROJECT, nodeId: 'live' })
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('Session') })
    expect(layout.get(PROJECT).layout).toEqual(before)
    expect(existsSync(trashDir()) ? readdirSync(trashDir()) : []).toEqual([])
  })

  it('a Session Node whose Session is closed, or that shows a Session started outside worfy, is deleted; the Session is not touched', async () => {
    create({ id: 'closed', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } })
    create({ id: 'external', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 's2' } })
    sessions.views = [{ projectId: PROJECT, nodeId: 'closed', state: 'closed' }]
    await put('closed')
    await put('external')
    expect(nodeOf('closed')).toBeUndefined()
    expect(nodeOf('external')).toBeUndefined()
  })

  it('restore of a Session is refused while another Node has the Session, wherever it is, and the entry stays (worfy-polish ticket 536)', async () => {
    const own = { kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } }
    create({ id: 'first', ...own })
    const entry = await put('first')
    const refused = (): Promise<unknown> => call('trash.restore', { projectId: PROJECT, label: entry.label })
    // Continued in a terminal, or shown from the history: a Node with an id of its own.
    create({ id: 'session:s1', ...own, data: { origin: 'external', sessionId: 's1' } })
    expect(await refused()).toMatchObject({ ok: false, error: expect.stringMatching(/This Session has another Node on the Canvas already$/) })
    layout.apply(PROJECT, { op: 'hide', id: 'session:s1', hidden: true })
    expect(await refused()).toMatchObject({ ok: false, error: expect.stringMatching(/has another Node that is hidden: show that one$/) })
    layout.apply(PROJECT, { op: 'hide', id: 'session:s1', hidden: false })
    layout.apply(PROJECT, { op: 'archive', batch: 'b1', nodes: [{ id: 'session:s1', rule: 'idle' }] })
    expect(await refused()).toMatchObject({ ok: false, error: expect.stringMatching(/has another Node in the Archive: restore that one$/) })
    expect(nodeOf('first')).toBeUndefined()
    expect(await list()).toEqual([entry])

    // Another Session, and a Node of another kind that names this one, are no reason.
    layout.apply(PROJECT, { op: 'remove', id: 'session:s1' })
    create({ id: 'session:s2', ...own, data: { origin: 'external', sessionId: 's2' } })
    create({ id: 'browser', kind: 'browser', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 's1' } })
    await restore(entry.label)
    expect(nodeOf('first')?.data).toEqual({ origin: 'worfy', sessionId: 's1' })
  })

  it.each([
    ['the Orchestrator', { id: 'other', kind: 'orchestrator', x: 0, y: 0, w: 400, h: 300, locked: true, data: { sessionId: 's1' } }],
    ['a hidden Node', { id: 'other', kind: 'session', x: 0, y: 0, w: 300, h: 120, hidden: true, data: { origin: 'external', sessionId: 's1' } }],
  ])('a Session Node deleted beside another Node of its Session comes back beside it: %s (worfy-polish ticket 536)', async (_what, other) => {
    create(other)
    create({ id: 'first', kind: 'session', x: 600, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } })
    const entry = await put('first')
    await restore(entry.label)
    expect(nodeOf('first')).toMatchObject({ kind: 'session', data: { sessionId: 's1' } })
    expect(nodeOf('other')).toBeDefined()

    // One that came later is a reason, and the message is about that one.
    const again = await put('first')
    create({ id: 'later', kind: 'session', x: 0, y: 600, w: 300, h: 120, data: { origin: 'external', sessionId: 's1' } })
    expect(await call('trash.restore', { projectId: PROJECT, label: again.label })).toMatchObject({ ok: false, error: expect.stringMatching(/This Session has another Node on the Canvas already$/) })
    expect(nodeOf('first')).toBeUndefined()
  })

  it('two Nodes of one Session deleted one after the other both come back, in either order; two that were never there together do not (worfy-polish ticket 536)', async () => {
    const own = { kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } }
    create({ id: 'a', ...own })
    create({ id: 'b', ...own, x: 600 })
    let [a, b] = [await put('a'), await put('b')]
    await restore(a.label)
    await restore(b.label)
    ;[a, b] = [await put('a'), await put('b')]
    await restore(b.label)
    await restore(a.label)
    expect([nodeOf('a')?.id, nodeOf('b')?.id]).toEqual(['a', 'b'])

    for (const id of ['a', 'b']) layout.apply(PROJECT, { op: 'remove', id })
    create({ id: 'c', ...own })
    const c = await put('c')
    create({ id: 'd', ...own })
    const d = await put('d')
    await restore(c.label)
    expect(await call('trash.restore', { projectId: PROJECT, label: d.label })).toMatchObject({ ok: false, error: expect.stringMatching(/another Node on the Canvas already$/) })
  })

  it('an entry of a worfy that did not write which Nodes were there is restored as that worfy did (worfy-polish ticket 536)', async () => {
    create({ id: 'first', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } })
    const { label } = await put('first')
    const file = join(trashDir(), label, 'entry.json')
    const { beside, ...older } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(beside).toEqual([])
    writeFileSync(file, JSON.stringify(older))
    create({ id: 'other', kind: 'session', x: 600, y: 0, w: 300, h: 120, data: { origin: 'external', sessionId: 's1' } })
    await restore(label)
    expect(nodeOf('first')).toBeDefined()
  })

  it('restore is refused while the Node id or the Card id is taken again, and the entry stays', async () => {
    makeCard('c4')
    const entry = await put('c4')
    // A new Card with the same id was written meanwhile.
    mkdirSync(cardDir('c4'), { recursive: true })
    writeFileSync(join(cardDir('c4'), 'index.html'), 'newer')
    expect(await call('trash.restore', { projectId: PROJECT, label: entry.label })).toMatchObject({ ok: false })
    expect(readFileSync(join(cardDir('c4'), 'index.html'), 'utf8')).toBe('newer')
    expect(nodeOf('c4')).toBeUndefined()
    expect(await list()).toEqual([entry])

    removeTestTree(cardDir('c4'))
    create({ id: 'c4', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    expect(await call('trash.restore', { projectId: PROJECT, label: entry.label })).toMatchObject({ ok: false })
    expect(existsSync(cardDir('c4'))).toBe(false)
    expect(await list()).toEqual([entry])
  })
})

describe('trash: a restore and the Layout on the disk (worfy-polish ticket 445)', () => {
  const layoutFile = (dir = projectDir()) => join(dir, 'layout.json')
  const onDisk = (dir = projectDir()): LayoutNode[] => (JSON.parse(readFileSync(layoutFile(dir), 'utf8')) as { nodes: LayoutNode[] }).nodes
  /** The Layout and the trash over `dir`, as a start of the app has them; nothing is written by a timer. */
  function storesOver(dir: string, options: ConstructorParameters<typeof LayoutStore>[1] = {}, removeTree = diskTrashFs.removeTree) {
    const own = new LayoutStore(() => dir, { delayMs: DAY, maxDelayMs: DAY, ...options })
    const trash = new TrashStore({
      dataDirOf: () => dir,
      cardPaths: (_projectId, cardId) => ({ folder: join(dir, 'cards', cardId), data: join(dir, 'card-data', `${cardId}.json`) }),
      layout: own,
      fs: { ...diskTrashFs, removeTree },
    })
    return { own, trash }
  }
  const note = { id: 'n1', kind: 'note', x: 10, y: 20, w: 220, h: 120, data: { text: 'The only copy' } } as unknown as LayoutNode
  const opened: LayoutStore[] = []
  afterEach(() => {
    // Their timers are a day long: written now, so none is left behind.
    for (const each of opened.splice(0)) each.flushAll()
  })

  it('a Note is in layout.json before its entry leaves the trash, whatever the Layout still waited to write', async () => {
    const { own, trash } = storesOver(projectDir())
    opened.push(own)
    own.apply(PROJECT, { op: 'create', node: note })
    const { label } = trash.put(PROJECT, 'n1')
    own.apply(PROJECT, { op: 'create', node: { ...note, id: 'other', x: 900 } })
    const changes: string[] = []
    own.onChange(({ op }) => void changes.push(`${op.op}: ${onDisk().map((each) => each.id).join()}`))
    trash.restore(PROJECT, label)
    // No flush: this is what a crash right after the Restore finds.
    expect(onDisk().find((each) => each.id === 'n1')).toMatchObject({ x: 10, y: 20, data: { text: 'The only copy' } })
    expect(onDisk().map((each) => each.id).sort()).toEqual(['n1', 'other'])
    expect(changes).toEqual(['create: other,n1'])
    expect(readdirSync(trashDir())).toEqual([])
  })

  it('a layout.json that cannot be written: the Restore is refused with the reason, and the entry, the Card and its data stay in the trash', async () => {
    makeCard('c9')
    const card = await put('c9')
    create(note as unknown as Record<string, unknown>)
    const text = await put('n1')
    layout.flushAll()
    const before = snapshot(trashDir())
    // A folder stands where the file goes: no write can replace it, on any system.
    const aside = join(scratch, 'layout.json')
    renameSync(layoutFile(), aside)
    mkdirSync(join(layoutFile(), 'in the way'), { recursive: true })
    const changes: unknown[] = []
    const off = layout.onChange((change) => void changes.push(change))
    for (const entry of [card, text]) {
      const refused = await call('trash.restore', { projectId: PROJECT, label: entry.label })
      expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('The Canvas could not be saved, so nothing was changed') })
    }
    off()
    expect(changes).toEqual([])
    expect(layout.get(PROJECT).layout.nodes).toEqual([])
    expect(Object.keys(snapshot(trashDir()))).toEqual(Object.keys(before))
    expect(existsSync(cardDir('c9'))).toBe(false)
    expect((await list()).map((each) => each.label).sort()).toEqual([card.label, text.label].sort())

    // Once the file can be written, the same entries come back.
    removeTestTree(layoutFile())
    renameSync(aside, layoutFile())
    await restore(card.label)
    await restore(text.label)
    expect(onDisk().map((each) => each.id).sort()).toEqual(['c9', 'n1'])
    expect(readFileSync(join(cardDir('c9'), 'index.html'), 'utf8')).toContain('hello')
  })

  it.each(['card', 'note'])('a crash at any moment of a Restore of a %s loses nothing: the next start restores the entry or has the Node, never both twice', (kind) => {
    const crashes: string[] = []
    /** Copies the data folder as it is now: what the start after a crash at this moment finds. */
    const crash = () => {
      const dir = join(scratch, `crash-${crashes.length}`)
      cpSync(projectDir(), dir, { recursive: true })
      crashes.push(dir)
    }
    let watch = false
    const { own, trash } = storesOver(
      projectDir(),
      {
        write: (file, value) => {
          if (watch) crash()
          writeFileSync(file, JSON.stringify(value))
          if (watch) crash()
        },
      },
      (path) => {
        if (watch) crash()
        removeTestTree(path)
      },
    )
    opened.push(own)
    if (kind === 'card') {
      mkdirSync(cardDir('n1'), { recursive: true })
      writeFileSync(join(cardDir('n1'), 'index.html'), '<title>Mine</title>')
      mkdirSync(dirname(cardDataFile('n1')), { recursive: true })
      writeFileSync(cardDataFile('n1'), '{"count":7}')
    }
    own.apply(PROJECT, { op: 'create', node: { ...note, kind } })
    const { label } = trash.put(PROJECT, 'n1')
    own.flush(PROJECT)
    watch = true
    trash.restore(PROJECT, label)
    watch = false
    expect(crashes.length).toBeGreaterThanOrEqual(3)

    for (const dir of crashes) {
      const after = storesOver(dir)
      opened.push(after.own)
      const here = () => after.own.get(PROJECT).layout.nodes.filter((each) => each.id === 'n1')
      if (here().length === 0) after.trash.restore(PROJECT, label)
      else expect(() => after.trash.restore(PROJECT, label)).toThrow(kind === 'card' ? 'is restored already' : 'is on the Canvas again')
      expect(here()).toHaveLength(1)
      expect(here()[0]!.data.text).toBe('The only copy')
      if (kind === 'card') {
        expect(readFileSync(join(dir, 'cards', 'n1', 'index.html'), 'utf8')).toBe('<title>Mine</title>')
        expect(readFileSync(join(dir, 'card-data', 'n1.json'), 'utf8')).toBe('{"count":7}')
      }
    }
  })

  it('the entry a crash left at the very end of a Restore goes at the next start: the Card is on the Canvas alone (worfy-polish ticket 521)', () => {
    const { own, trash } = storesOver(projectDir(), {}, () => {
      throw new Error('crashed')
    })
    opened.push(own)
    mkdirSync(cardDir('n1'), { recursive: true })
    writeFileSync(join(cardDir('n1'), 'index.html'), '<title>Mine</title>')
    own.apply(PROJECT, { op: 'create', node: { ...note, kind: 'card' } })
    const { label } = trash.put(PROJECT, 'n1')
    expect(() => trash.restore(PROJECT, label)).toThrow('crashed')
    const after = storesOver(projectDir())
    opened.push(after.own)
    expect(after.trash.list(PROJECT)).toHaveLength(1)
    expect(after.trash.purge(PROJECT)).toEqual({ removed: [], putBack: [label], refused: [] })
    expect(after.trash.list(PROJECT)).toEqual([])
    expect(readFileSync(join(cardDir('n1'), 'index.html'), 'utf8')).toBe('<title>Mine</title>')
  })
})

describe('trash: a crash in the middle of a deletion (worfy-polish ticket 521)', () => {
  const NOW = Date.UTC(2026, 9, 5, 12)
  const IMAGE = `${'a'.repeat(32)}.png`
  /** The files of the Node, by their path in the data folder, with what is in them. */
  const FILES: Record<'card' | 'image', Record<string, string>> = {
    card: { [join('cards', 'n1', 'index.html')]: '<title>Mine</title>', [join('card-data', 'n1.json')]: '{"count":7}' },
    image: { [join('images', IMAGE)]: 'picture' },
  }
  const opened: LayoutStore[] = []
  afterEach(() => {
    for (const each of opened.splice(0)) each.flushAll()
  })
  /** The Layout and the trash over the data folder `dir` at the time `now`, as a start of the app has them. */
  function startOver(dir: string, now: number, move: (from: string, to: string) => void = renameSync, write?: (file: string, value: unknown) => void) {
    const own = new LayoutStore(() => dir, { delayMs: DAY, maxDelayMs: DAY, ...(write === undefined ? {} : { write }) })
    opened.push(own)
    const trash = new TrashStore({
      dataDirOf: () => dir,
      cardPaths: (_projectId, cardId) => ({ folder: join(dir, 'cards', cardId), data: join(dir, 'card-data', `${cardId}.json`) }),
      layout: own,
      now: () => now,
      move,
    })
    return { own, trash }
  }
  const node = (kind: 'card' | 'image') => ({ id: 'n1', kind, x: 10, y: 20, w: 220, h: 120, data: kind === 'image' ? { file: IMAGE } : {} }) as unknown as LayoutNode
  /** The Canvas of `dir` with the Node and its files, on the disk. */
  function fill(dir: string, kind: 'card' | 'image') {
    for (const [name, text] of Object.entries(FILES[kind])) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
    writeFileSync(join(dir, 'layout.json'), JSON.stringify({ nodes: [node(kind)], viewport: { x: 0, y: 0, zoom: 1 } }))
  }
  const inPlace = (dir: string, kind: 'card' | 'image') => Object.entries(FILES[kind]).every(([name, text]) => existsSync(join(dir, name)) && readFileSync(join(dir, name), 'utf8') === text)

  it.each(['card', 'image'] as const)('at any moment of the deletion of a %s: the next start has it on the Canvas or in the Trash, whole, and three days take nothing nobody could see', (kind) => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, kind)
    const crashes: string[] = []
    /** What a crash now leaves behind; `crash()` stands before and after each step the deletion takes on the disk. */
    const crash = () => {
      const copy = join(scratch, `cut-${crashes.length}`)
      cpSync(dir, copy, { recursive: true })
      crashes.push(copy)
    }
    const { own, trash } = startOver(
      dir,
      NOW,
      (from, to) => {
        crash()
        renameSync(from, to)
        crash()
      },
      (file, value) => {
        crash()
        writeFileSync(file, JSON.stringify(value))
        crash()
      },
    )
    const { label } = trash.put(PROJECT, 'n1')
    own.flush(PROJECT)
    expect(crashes).toHaveLength((Object.keys(FILES[kind]).length + 1) * 2)

    const ends = crashes.map((copy) => {
      const next = startOver(copy, NOW + 1000)
      expect(next.trash.purge(PROJECT).refused).toEqual([])
      const listed = next.trash.list(PROJECT).map((each) => each.label)
      const shown = next.own.get(PROJECT).layout.nodes.some((each) => each.id === 'n1')
      // One of the two, and with all its files: those on the Canvas are in their place, those in the Trash come back from it.
      expect(shown).toBe(listed.length === 0)
      if (shown) expect(inPlace(copy, kind)).toBe(true)
      else expect(listed).toEqual([label])
      // Four days later the Canvas still has them.
      const late = startOver(copy, NOW + 4 * DAY)
      expect(late.trash.purge(PROJECT).removed).toEqual(shown ? [] : [label])
      expect(inPlace(copy, kind)).toBe(shown)
      return shown ? 'Canvas' : 'Trash'
    })
    // Only once layout.json is without the Node is it deleted.
    expect(ends).toEqual([...ends.slice(0, -1).map(() => 'Canvas'), 'Trash'])
  })

  it('a Restore cut before its Node was on the Canvas keeps the entry, however old: once more, it brings everything back', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    const { label } = trash.put(PROJECT, 'n1')
    own.flush(PROJECT)
    const crashes: string[] = []
    const crash = () => {
      const copy = join(scratch, `cut-restore-${crashes.length}`)
      cpSync(dir, copy, { recursive: true })
      crashes.push(copy)
    }
    startOver(dir, NOW, (from, to) => {
      renameSync(from, to)
      crash()
    }).trash.restore(PROJECT, label)
    // After the first file, and after both, the Node on no Canvas yet.
    expect(crashes).toHaveLength(2)
    for (const copy of crashes) {
      const late = startOver(copy, NOW + 4 * DAY)
      expect(late.trash.purge(PROJECT)).toEqual({ removed: [], putBack: [], refused: [{ label, error: expect.objectContaining({ message: expect.stringContaining('a crash cut its Restore short') as string }) }] })
      expect(late.trash.restore(PROJECT, label).label).toBe(label)
      expect(inPlace(copy, 'card')).toBe(true)
      expect(late.own.get(PROJECT).layout.nodes.map((each) => each.id)).toEqual(['n1'])
      expect(late.trash.purge(PROJECT)).toEqual({ removed: [], putBack: [], refused: [] })
    }
  })

  it('one the first start after it cannot put back stays whole, however old, and the next one puts it back', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { trash } = startOver(dir, NOW)
    const { label } = trash.put(PROJECT, 'n1')
    const held = startOver(dir, NOW + 4 * DAY, () => {
      throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' })
    })
    expect(held.trash.purge(PROJECT)).toEqual({ removed: [], putBack: [], refused: [{ label, error: expect.objectContaining({ cause: expect.objectContaining({ code: 'EBUSY' }) }) }] })
    expect(held.trash.list(PROJECT).map((each) => each.label)).toEqual([label])
    expect(startOver(dir, NOW + 5 * DAY).trash.purge(PROJECT)).toEqual({ removed: [], putBack: [label], refused: [] })
    expect(inPlace(dir, 'card')).toBe(true)
  })

  it('a Card made anew under the id of a deleted one keeps its own files, and the entry of the one before stays', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    const { label } = trash.put(PROJECT, 'n1')
    own.apply(PROJECT, { op: 'create', node: node('card') })
    mkdirSync(join(dir, 'cards', 'n1'), { recursive: true })
    writeFileSync(join(dir, 'cards', 'n1', 'index.html'), '<title>Another</title>')
    expect(trash.purge(PROJECT)).toEqual({ removed: [], putBack: [], refused: [] })
    expect(readFileSync(join(dir, 'cards', 'n1', 'index.html'), 'utf8')).toBe('<title>Another</title>')
    expect(existsSync(join(dir, 'card-data', 'n1.json'))).toBe(false)
    expect(readFileSync(join(dir, 'trash', label, 'card', 'index.html'), 'utf8')).toBe('<title>Mine</title>')
    // It is no Restore cut short: the entry has all its files, and goes after its three days.
    own.flush(PROJECT)
    expect(startOver(dir, NOW + 4 * DAY).trash.purge(PROJECT)).toEqual({ removed: [label], putBack: [], refused: [] })
    expect(readFileSync(join(dir, 'cards', 'n1', 'index.html'), 'utf8')).toBe('<title>Another</title>')
  })

  it('a Note under the id of a deleted Card gets none of its files', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    trash.put(PROJECT, 'n1')
    own.apply(PROJECT, { op: 'create', node: { ...node('card'), kind: 'note', data: { text: 'x' } } })
    expect(trash.purge(PROJECT).putBack).toEqual([])
    expect(existsSync(join(dir, 'cards', 'n1'))).toBe(false)
  })

  it('an old entry the Trash never listed is not deleted with its files, and is named; one with nothing in it goes', () => {
    const labels = ['1-00000001', '1-00000002', '1-00000003', '1-00000004']
    const [none, damaged, empty, half] = labels as [string, string, string, string]
    for (const label of labels) mkdirSync(join(trashDir(), label), { recursive: true })
    // What the build before this one left after a crash: the files moved, entry.json not written.
    mkdirSync(join(trashDir(), none, 'card'))
    writeFileSync(join(trashDir(), none, 'card', 'index.html'), 'x')
    writeFileSync(join(trashDir(), damaged, 'entry.json'), '{"trashedAt":')
    // A crash in the middle of the write of entry.json, before any file moved.
    writeFileSync(join(trashDir(), half, '.entry.json.1.0.tmp'), '{"tra')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { trash } = startOver(projectDir(), NOW)
      for (let start = 0; start < 2; start++) {
        const { removed, refused } = trash.purge(PROJECT)
        expect(removed.sort()).toEqual(start === 0 ? [empty, half] : [])
        expect(refused.map((each) => each.label).sort()).toEqual([none, damaged])
      }
      expect(existsSync(join(trashDir(), none, 'card', 'index.html'))).toBe(true)
      expect(readdirSync(join(trashDir(), damaged))).toEqual([expect.stringMatching(/^entry\.json\.unreadable-/)])
      expect(() => trash.restore(PROJECT, damaged)).toThrow(`its files stay in worfy's data folder, in trash/${damaged}`)
      expect(() => trash.restore(PROJECT, empty)).toThrow('it was restored, or deleted after 3 days')
    } finally {
      vi.mocked(console.warn).mockRestore()
    }
  })

  it('files the system does not let worfy look at are not taken for gone: the entry with the only copy stays', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    const { label } = trash.put(PROJECT, 'n1')
    const entry = join(dir, 'trash', label)
    // Its Node is on the Canvas, so the entry goes once its files are back in their place.
    own.apply(PROJECT, { op: 'create', node: node('card') })
    const real = fs.lstatSync
    const look = vi.spyOn(fs, 'lstatSync').mockImplementation(((path: string, options?: never) => {
      if (String(path).startsWith(join(entry, 'card'))) throw Object.assign(new Error(`EIO: i/o error, lstat '${path}'`), { code: 'EIO' })
      return real(path, options)
    }) as typeof fs.lstatSync)
    syncBuiltinESMExports()
    try {
      expect(trash.purge(PROJECT)).toEqual({ removed: [], putBack: [], refused: [{ label, error: expect.objectContaining({ code: 'EIO' }) }] })
      expect(() => trash.restore(PROJECT, label)).toThrow('EIO')
    } finally {
      look.mockRestore()
      syncBuiltinESMExports()
    }
    expect(trash.purge(PROJECT).putBack).toEqual([label])
    expect(inPlace(dir, 'card')).toBe(true)
  })

  it.each(['cannot be read now', 'was set aside after the deletion'])('an old entry with files stays while the Layout %s: whether its Node was still on the Canvas is not known; one without files goes', (how) => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    own.apply(PROJECT, { op: 'create', node: { ...node('card'), id: 'n2', kind: 'note', x: 900, data: { text: 'x' } } })
    const card = trash.put(PROJECT, 'n1')
    const words = trash.put(PROJECT, 'n2')
    const lost = how.startsWith('was')
    /** The purge of a start at `now`, over a Layout with no Nodes, or none that reads. */
    const purgeAt = (now: number, nodes: LayoutNode[] | null) =>
      new TrashStore({ dataDirOf: () => dir, cardPaths: (_projectId, cardId) => ({ folder: join(dir, 'cards', cardId), data: join(dir, 'card-data', `${cardId}.json`) }), layout: own, nodes: () => nodes, now: () => now }).purge(PROJECT)
    const aside = (at: number): string => join(dir, `layout.json.unreadable-${new Date(at).toISOString().replace(/[:.]/gu, '-')}-1`)
    if (lost) writeFileSync(aside(NOW + 1000), '{"nodes":')
    expect(purgeAt(NOW + 4 * DAY, lost ? [] : null)).toEqual({ removed: [words.label], putBack: [], refused: [{ label: card.label, error: expect.objectContaining({ message: expect.stringContaining('layout.json cannot be read, or was set aside after this deletion') as string }) }] })
    expect(existsSync(join(dir, 'trash', card.label, 'card', 'index.html'))).toBe(true)
    // One set aside before the deletion says nothing against it.
    if (lost) renameSync(aside(NOW + 1000), aside(NOW - 1000))
    expect(purgeAt(NOW + 4 * DAY, []).removed).toEqual([card.label])
  })

  it('a Restore of an entry whose file is neither in it nor in its place says which, and puts nothing back', () => {
    const dir = join(scratch, 'live')
    mkdirSync(dir)
    fill(dir, 'card')
    const { own, trash } = startOver(dir, NOW)
    const { label } = trash.put(PROJECT, 'n1')
    unlinkSync(join(dir, 'trash', label, 'card-data.json'))
    expect(() => trash.restore(PROJECT, label)).toThrow(`"card-data.json" of entry ${label} is neither in the Trash nor in its place`)
    expect(() => trash.restore(PROJECT, label)).toThrow(`in trash/${label}, until 3 days after the deletion`)
    expect(existsSync(join(dir, 'cards', 'n1'))).toBe(false)
    expect(existsSync(join(dir, 'trash', label, 'card', 'index.html'))).toBe(true)
    expect(own.get(PROJECT).layout.nodes).toEqual([])
    own.flush(PROJECT)
    expect(startOver(dir, NOW + 4 * DAY).trash.purge(PROJECT).removed).toEqual([label])
  })

  it('the start of the app puts back what a crash cut, tells every window, and does not read the Layout for its archive', async () => {
    // The clean-up of the start in beforeEach is over first: left waiting, it would do the work of the one under test.
    await new Promise((done) => setTimeout(done, 0))
    makeCard('c1')
    layout.flushAll()
    const before = snapshot(cardDir('c1'))
    const saved = readFileSync(join(projectDir(), 'layout.json'), 'utf8')
    await put('c1')
    layout.flushAll()
    // The process ended before the Layout without the Node was written.
    writeFileSync(join(projectDir(), 'layout.json'), saved)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    electron.sent.length = 0
    await start()
    await vi.waitFor(() => expect(warned).toHaveBeenCalledWith(expect.stringContaining('a crash cut the deletion or the restore of 1 Node(s)')))
    warned.mockRestore()
    expect(readdirSync(trashDir())).toEqual([])
    expect(snapshot(cardDir('c1'))).toEqual(before)
    expect(existsSync(cardDataFile('c1'))).toBe(true)
    expect(electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}trash.changed`)).toHaveLength(1)
    expect(layout.peek(PROJECT)).toBeUndefined()
    expect(nodeOf('c1')).toBeDefined()
  })
})

describe('trash: a layout.json another process holds for a moment, on Windows (worfy-polish ticket 445)', () => {
  /** The moves of this test are those of Windows; the rename onto layout.json meets a busy file `times` times. */
  async function busyLayout(times: number) {
    const real = await vi.importActual<typeof import('../../src/main/storage/move')>('../../src/main/storage/move')
    const waits: number[] = []
    let left = times
    const options: MoveOptions = {
      platform: 'win32',
      wait: (ms) => void waits.push(ms),
      rename: (from, to) => {
        if (to === join(projectDir(), 'layout.json') && left-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: 'EPERM' })
        renameSync(from, to)
      },
    }
    vi.mocked(moveWhenFree).mockImplementation((from, to) => real.moveWhenFree(from, to, options))
    return { waits, put: () => vi.mocked(moveWhenFree).mockImplementation(real.moveWhenFree) }
  }

  it('a Restore waits it out in the steps of the other moves of the trash, and is done', async () => {
    makeCard('c1')
    const { label } = await put('c1')
    const busy = await busyLayout(2)
    try {
      await restore(label)
    } finally {
      busy.put()
    }
    expect(busy.waits).toEqual([MOVE_RETRY_MS, MOVE_RETRY_MS])
    expect(JSON.parse(readFileSync(join(projectDir(), 'layout.json'), 'utf8'))).toMatchObject({ nodes: [{ id: 'c1' }] })
    expect(await list()).toEqual([])
  })

  it('one held for longer refuses the Restore after a bounded wait; the entry stays whole and no temporary file is left', async () => {
    makeCard('c1')
    const entry = await put('c1')
    const busy = await busyLayout(Infinity)
    try {
      expect(await call('trash.restore', { projectId: PROJECT, label: entry.label })).toMatchObject({ ok: false, error: expect.stringContaining('The Canvas could not be saved') })
    } finally {
      busy.put()
    }
    expect(busy.waits).toEqual(Array.from({ length: MOVE_RETRIES }, () => MOVE_RETRY_MS))
    expect(await list()).toEqual([entry])
    expect(existsSync(join(trashDir(), entry.label, 'card', 'index.html'))).toBe(true)
    expect(readdirSync(projectDir()).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('trash: the name of a Session (worfy-polish ticket 418)', () => {
  const LINKED = { id: 'link:alpha/1' }
  const session = (id: string, sessionId: string) => create({ id, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId } })
  const putNamed = (nodeId: string, title: string, sender?: object) => value<TrashEntry>('trash.put', { projectId: PROJECT, nodeId, title }, sender)
  const entryFile = (label: string) => join(trashDir(), label, 'entry.json')

  it('an entry keeps the name the Session had on the Canvas: after a restart too, and its Restore says it', async () => {
    session('session:s1', 's1')
    session('session:s2', 's2')
    const entry = await putNamed('session:s1', 'Fix the login')
    expect(entry).toMatchObject({ nodeId: 'session:s1', kind: 'session', title: 'Fix the login' })
    expect((await put('session:s2')).title).toBeNull()
    await start()
    expect((await list()).map(({ nodeId, title }) => [nodeId, title]).sort()).toEqual([['session:s1', 'Fix the login'], ['session:s2', null]])
    expect((await restore(entry.label)).title).toBe('Fix the login')
    expect(nodeOf('session:s1')?.data).toEqual({ origin: 'worfy', sessionId: 's1' })
  })

  it.each([
    ['one of more lines', '\n  Fix the login \nand more', 'Fix the login'],
    ['a very long one', 'x'.repeat(5000), 'x'.repeat(200)],
    ['a blank one', ' \n ', null],
  ])('a name is kept as one line of at most 200 characters, a blank one as none: %s', async (_what, title, kept) => {
    session('session:s1', 's1')
    expect((await putNamed('session:s1', title)).title).toBe(kept)
  })

  it('a Terminal has no name, and a Note is called by its own text, whatever the caller says', async () => {
    create({ id: 't1', kind: 'terminal', x: 0, y: 0, w: 480, h: 280 })
    create({ id: 'n1', kind: 'note', x: 0, y: 0, w: 220, h: 120, data: { text: 'Buy milk' } })
    expect((await putNamed('t1', 'zsh')).title).toBeNull()
    expect((await putNamed('n1', 'Something else')).title).toBe('Buy milk')
  })

  it('an entry of the worfy before this one has no name and is restored as before; that worfy reads a new entry', async () => {
    session('session:s1', 's1')
    const { label } = await putNamed('session:s1', 'Fix the login')
    const stored = JSON.parse(readFileSync(entryFile(label), 'utf8')) as Record<string, unknown>
    // storedEntrySchema of src/main/layout/trash.ts as it was before the name was kept.
    const before = z.object({
      trashedAt: z.number().int().nonnegative(),
      node: layoutNodeSchema,
      card: z.object({ cardId: z.string(), files: z.boolean(), data: z.boolean(), title: z.string().nullable() }).nullable(),
      image: z.object({ file: z.string(), moved: z.boolean() }).nullable().optional(),
    })
    const read = before.parse(stored)
    expect(read.node).toMatchObject({ id: 'session:s1', kind: 'session' })
    writeFileSync(entryFile(label), JSON.stringify(read))
    expect((await list()).map(({ title }) => title)).toEqual([null])
    await restore(label)
    expect(nodeOf('session:s1')).toBeDefined()
  })

  it('a Linked machine reads the name masked by the table of the Session, in each answer; this Machine as it is', async () => {
    session('session:s1', 's1')
    const masked = 'Call ‹WORD_1› back'
    const { label } = await putNamed('session:s1', `Call ${HIDDEN} back`)
    expect((await list()).map(({ title }) => title)).toEqual([`Call ${HIDDEN} back`])
    expect((await value<{ entries: TrashEntry[] }>('trash.list', { projectId: PROJECT }, LINKED)).entries.map(({ title }) => title)).toEqual([masked])
    expect((await value<TrashEntry>('trash.restore', { projectId: PROJECT, label }, LINKED)).title).toBe(masked)
    expect((await putNamed('session:s1', `Call ${HIDDEN} back`, LINKED)).title).toBe(masked)
    expect((await list()).map(({ title }) => title)).toEqual([`Call ${HIDDEN} back`])
  })

  it('a name of a Node that does not say its Session is masked by the detectors of the Project', async () => {
    create({ id: 'session:s3', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: {} })
    // Put together at run time, so no file of the repository holds a key-shaped string.
    const token = ['ghp', 'R8kT'.repeat(9)].join('_')
    expect((await putNamed('session:s3', `Rotate ${token}`, LINKED)).title).toMatch(/^Rotate ‹/)
  })

  it('a value the cut of a long name split does not reach a Linked machine in part', async () => {
    session('session:s1', 's1')
    // As the window shows a title of more than 200 characters (oneLineTitle, src/main/claude-home/registry.ts).
    const shown = `${'word '.repeat(39)}${HIDDEN.slice(0, 4)}…`
    expect(shown).toHaveLength(200)
    expect((await putNamed('session:s1', shown)).title).toBe(shown)
    const { entries } = await value<{ entries: TrashEntry[] }>('trash.list', { projectId: PROJECT }, LINKED)
    expect(entries[0]?.title).toBe(`${'word '.repeat(39)}…`)
  })

  it('also when the list cut the name before an emoji, one character shorter; a whole name of that length keeps its last word', async () => {
    session('session:s1', 's1')
    session('session:s2', 's2')
    const before = `${'word '.repeat(37)}abcd `
    const cut = `${before}${HIDDEN}…`
    expect(cut).toHaveLength(199)
    await putNamed('session:s1', cut)
    const whole = `${'word '.repeat(39)}${'x'.repeat(4)}`
    expect(whole).toHaveLength(199)
    await putNamed('session:s2', whole)
    const { entries } = await value<{ entries: TrashEntry[] }>('trash.list', { projectId: PROJECT }, LINKED)
    expect(entries.map(({ title }) => title).sort()).toEqual([`${before}…`, whole].sort())
  })
})

describe('trash: what a refusal says', () => {
  /** main's refusal, and the same as the window shows it for a Node the person knows by `title`. */
  const refusal = async (channel: string, input: object, about: Parameters<typeof trashReason>[1]) => {
    const result = await call(channel, { projectId: PROJECT, ...input })
    if (result.ok) throw new Error(`${channel} was not refused`)
    return { main: result.error, shown: trashReason(result.error, about) }
  }

  it('main names the id, for the log, and the window the kind and the title in its place, with what to do', async () => {
    create({ id: 'n1', kind: 'note', x: 0, y: 0, w: 220, h: 120, data: { text: 'Buy milk' } })
    const entry = await put('n1')
    expect(await refusal('trash.put', { nodeId: 'n1' }, { entry })).toEqual({
      main: 'trash.put failed: Node n1 is no longer on the Canvas: there is nothing to delete',
      shown: 'Note “Buy milk” is no longer on the Canvas: there is nothing to delete',
    })
    create({ id: 'n1', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    expect(await refusal('trash.restore', { label: entry.label }, { entry })).toEqual({
      main: 'trash.restore failed: Node n1 is on the Canvas again; delete it, then restore this one from the Trash',
      shown: 'Note “Buy milk” is on the Canvas again; delete it, then restore this one from the Trash',
    })
    layout.apply(PROJECT, { op: 'remove', id: 'n1' })
    await restore(entry.label)
    expect(await refusal('trash.restore', { label: entry.label }, { entry })).toEqual({
      main: `trash.restore failed: The Trash no longer has entry ${entry.label}: it was restored, or deleted after 3 days`,
      shown: 'The Trash no longer has Note “Buy milk”: it was restored, or deleted after 3 days',
    })
  })

  it('an entry a crash left after its Restore: the Card is said to be restored already, and the entry goes from the trash and from every window', async () => {
    makeCard('c7')
    const entry = await put('c7')
    const stale = join(trashDir(), entry.label, 'entry.json')
    const text = readFileSync(stale, 'utf8')
    await restore(entry.label)
    mkdirSync(dirname(stale), { recursive: true })
    writeFileSync(stale, text)
    electron.sent.length = 0
    const files = snapshot(cardDir('c7'))

    expect(await refusal('trash.restore', { label: entry.label }, { entry })).toEqual({
      main: 'trash.restore failed: Node c7 is restored already and is on the Canvas; its old entry has left the Trash',
      shown: 'Card “Card c7” is restored already and is on the Canvas; its old entry has left the Trash',
    })
    expect(await list()).toEqual([])
    expect(electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}trash.changed`)).toHaveLength(1)
    expect(nodeOf('c7')).toBeDefined()
    expect(snapshot(cardDir('c7'))).toEqual(files)
    expect(existsSync(cardDataFile('c7'))).toBe(true)
  })

  it('so do a running Session, a locked Node and a Card written again', async () => {
    create({ id: 'session:s1', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { origin: 'worfy', sessionId: 's1' } })
    sessions.views = [{ projectId: PROJECT, nodeId: 'session:s1', state: 'busy' }]
    expect((await refusal('trash.put', { nodeId: 'session:s1' }, { node: nodeOf('session:s1'), title: 'Fix the login' })).shown).toBe('Session “Fix the login” has a running Session; close it before deleting the Node')
    create({ id: 'locked', kind: 'note', x: 0, y: 0, w: 220, h: 120, locked: true })
    expect((await refusal('trash.put', { nodeId: 'locked' }, { node: nodeOf('locked') })).shown).toBe('this Note (note) is locked and cannot be deleted')
    makeCard('c6')
    const card = await put('c6')
    mkdirSync(cardDir('c6'), { recursive: true })
    expect((await refusal('trash.restore', { label: card.label }, { entry: card })).shown).toBe('Card “Card c6” exists again; delete it before restoring')
  })
})

describe('trash: the IPC boundary', () => {
  it('refuses inputs of the wrong type and labels that name another folder', async () => {
    create({ id: 'n', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    for (const input of [{ projectId: PROJECT, nodeId: 7 }, { projectId: PROJECT }, { projectId: 1, nodeId: 'n' }]) {
      expect(await call('trash.put', input)).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') })
    }
    for (const label of ['..', '../cards', '1-abc', '123-0123456789', 'cards', '1700000000000-0123abcd/..']) {
      expect(await call('trash.restore', { projectId: PROJECT, label })).toMatchObject({ ok: false, error: expect.stringContaining('invalid input') })
    }
    expect(nodeOf('n')).toBeDefined()
  })

  it('answers with the declared keys only: the stored Node and file paths stay in main', async () => {
    makeCard('c5')
    const result = await call('trash.put', { projectId: PROJECT, nodeId: 'c5', extra: 'ignored' })
    expect(result.ok).toBe(true)
    const entry = (result as { value: Record<string, unknown> }).value
    expect(Object.keys(entry).sort()).toEqual(['hasFiles', 'kind', 'label', 'nodeId', 'title', 'trashedAt'])
    const { entries } = await value<{ entries: Record<string, unknown>[] }>('trash.list', { projectId: PROJECT })
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual(['hasFiles', 'kind', 'label', 'nodeId', 'title', 'trashedAt'])
  })
})

describe('trash: three days', () => {
  it('entries older than three days are deleted when the app starts, younger ones stay', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = new Date('2026-10-05T12:00:00Z').getTime()
    vi.setSystemTime(now - TRASH_KEEP_MS - 1000)
    makeCard('old')
    const old = await put('old')
    vi.setSystemTime(now - TRASH_KEEP_MS + 60_000)
    create({ id: 'young', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    const young = await put('young')
    expect(readdirSync(trashDir()).sort()).toEqual([old.label, young.label].sort())

    // The app starts again three days later.
    vi.setSystemTime(now)
    await start()
    await vi.waitFor(() => expect(readdirSync(trashDir())).toEqual([young.label]))
    expect((await list()).map((entry) => entry.nodeId)).toEqual(['young'])
    // The old Card's files are gone with its entry, and were never put back.
    expect(existsSync(cardDir('old'))).toBe(false)
    expect(existsSync(cardDataFile('old'))).toBe(false)
  })

  // worfy-windows ticket 44. The first entry whose removal failed ended the cleanup of its Project,
  // and the entries after it stayed. Here the removal of one entry is refused by a folder in its
  // Card that cannot be listed: off Windows a tree is looked through before anything of it is
  // removed, and what cannot be looked at ends the removal with nothing removed. (A volume mounted
  // in a Card folder is refused the same way; test/unit/trash-mounted.test.ts has it over a model.)
  // Not on Windows, where a mode keeps nobody out; not for root, whom no mode keeps out.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('an old entry that cannot be removed stays whole and is named; the other old entries are deleted all the same', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = new Date('2026-10-05T12:00:00Z').getTime()
    const entries: TrashEntry[] = []
    for (const [index, cardId] of ['before', 'held', 'after'].entries()) {
      vi.setSystemTime(now - TRASH_KEEP_MS - 60_000 + index * 1000)
      makeCard(cardId)
      entries.push(await put(cardId))
    }
    const [before, held, after] = entries as [TrashEntry, TrashEntry, TrashEntry]
    const closed = join(trashDir(), held.label, 'card', 'closed')
    mkdirSync(closed)
    writeFileSync(join(closed, 'inner.txt'), 'x')
    chmodSync(closed, 0o000)
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      vi.setSystemTime(now)
      electron.sent.length = 0
      await start()
      await vi.waitFor(() => expect(readdirSync(trashDir())).toEqual([held.label]))
      // Every window is told once that the trash of the Project changed: two entries went, one
      // stayed (worfy-windows ticket 47; a refusal does not keep the notice from the others).
      const notices = electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}trash.changed`)
      expect(notices.map((message) => message.payload)).toEqual([{ projectId: PROJECT }])
      expect(existsSync(join(trashDir(), before.label))).toBe(false)
      expect(existsSync(join(trashDir(), after.label))).toBe(false)
      // Nothing of the entry is gone: it is still listed, and can still be restored.
      expect(readdirSync(join(trashDir(), held.label)).sort()).toEqual(['card', 'card-data.json', 'entry.json'])
      expect(readdirSync(join(trashDir(), held.label, 'card')).sort()).toEqual(['assets', 'closed', 'index.html'])
      expect((await list()).map((entry) => entry.nodeId)).toEqual(['held'])
      // Named by every start of the application, and by nothing else. The start of beforeEach has
      // its cleanup still waiting when this test begins, so here it may be named twice.
      expect(said.mock.calls.length).toBeGreaterThan(0)
      for (const call of said.mock.calls) {
        expect(call).toEqual([`[trash] could not delete entry ${held.label} from the trash of ${PROJECT}; it is left there`, expect.objectContaining({ code: 'EACCES', path: closed })])
      }
    } finally {
      said.mockRestore()
      chmodSync(closed, 0o755)
    }
    // And restored it is: the Card comes back with everything it held, and the entry is gone.
    await restore(held.label)
    expect(readdirSync(cardDir('held')).sort()).toEqual(['assets', 'closed', 'index.html'])
    expect(readFileSync(join(cardDir('held'), 'closed', 'inner.txt'), 'utf8')).toBe('x')
    expect(readFileSync(join(cardDir('held'), 'index.html'), 'utf8')).toBe('<title>Card held</title><p>hello</p>')
    expect(existsSync(cardDataFile('held'))).toBe(true)
    expect(nodeOf('held')).toMatchObject({ id: 'held', kind: 'card' })
    expect(readdirSync(trashDir())).toEqual([])
    expect(await list()).toEqual([])
  })

  it('a stray file or folder in the trash that is not an entry is left alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // A real old entry next to the strays: its going away shows that the cleanup has run.
    create({ id: 'old', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    const old = await put('old')
    mkdirSync(join(trashDir(), 'not-an-entry'), { recursive: true })
    writeFileSync(join(trashDir(), 'notes.txt'), 'x')
    expect(readdirSync(trashDir()).sort()).toEqual([old.label, 'not-an-entry', 'notes.txt'].sort())
    vi.setSystemTime(Date.now() + 10 * DAY)
    await start()
    await vi.waitFor(() => expect(existsSync(join(trashDir(), old.label))).toBe(false))
    expect(await list()).toEqual([])
    expect(readdirSync(trashDir()).sort()).toEqual(['not-an-entry', 'notes.txt'])
  })
})

describe('trash: only WORFY_DATA_DIR', () => {
  it('delete, restore and the start-up cleanup leave the repository and the Claude home as they were', async () => {
    const repoBefore = snapshot(repo)
    const claudeBefore = snapshot(claudeHome)
    vi.useFakeTimers({ toFake: ['Date'] })
    makeCard('c1')
    create({ id: 'n', kind: 'note', x: 0, y: 0, w: 220, h: 120 })
    const card = await put('c1')
    await put('n')
    await restore(card.label)
    await put('c1')
    vi.setSystemTime(Date.now() + 4 * DAY)
    await start()
    await vi.waitFor(async () => expect(await list()).toEqual([]))
    layout.flushAll()
    expect(snapshot(repo)).toEqual(repoBefore)
    expect(snapshot(claudeHome)).toEqual(claudeBefore)
  })
})
