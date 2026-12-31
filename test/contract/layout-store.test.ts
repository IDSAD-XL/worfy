// The Layout of a Project end to end in main: src/main/ipc/layout.ts registered through
// registerIpc (the same wrapper the app uses) over a mocked `electron`, the shared store from
// src/main/layout/store.ts called directly as later parts of main (MCP tools) will call it, and a
// temporary WORFY_DATA_DIR. main is the only writer of layout.json (ADR-0003).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { layoutSchema, type Layout, type LayoutOpInput, type LayoutState } from '../../src/shared/layout/types'
import type { LayoutChange, LayoutStore } from '../../src/main/layout/store'
import { freePlace, freeShift } from '../../src/shared/layout/free-place'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree, saveLayoutNow } from '../remove'
import { findScriptNode } from '../script-node'
import { assertTemporaryStableCopy } from '../update-stub'

const PROJECT = 'demo-0a1b2c3d'

const electron = vi.hoisted(() => {
  const sent: { channel: string; payload: unknown }[] = []
  const quitListeners: (() => void)[] = []
  const window = { isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } }
  return { sent, quitListeners, window }
})

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') electron.quitListeners.push(listener)
    },
  },
  BrowserWindow: { getAllWindows: () => [electron.window], fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}))

// The trash's handlers (worfy-link ticket 07) ask which Node runs a Session; none does here.
vi.mock('../../src/main/agent/app-node-sessions', () => ({ sharedNodeSessions: () => ({ list: () => [] }) }))

// The real move, wrapped so a test can give it the platform and the renames of Windows.
vi.mock('../../src/main/storage/move', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/move')>()
  return { ...real, moveWhenFree: vi.fn(real.moveWhenFree) }
})

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let dataDir: string
let repo: string
let handlers: Map<string, Listener>
let store: LayoutStore

/**
 * Loads src/main/ipc/layout.ts afresh, as an app start does, over the current data dir; with
 * `trash`, src/main/ipc/trash.ts too, and with `projects`, src/main/ipc/projects.ts.
 */
async function start({ trash = false, projects = false }: { trash?: boolean; projects?: boolean } = {}): Promise<void> {
  // The store of the start before this one may still hold a change back, and saveLayoutNow() in
  // afterEach reaches the store of the last start alone. Left to its timer, the save came after the
  // folder was gone and made it again (worfy-windows ticket 32). It is written now.
  ;(store as LayoutStore | undefined)?.flushAll()
  vi.resetModules()
  electron.quitListeners.length = 0
  process.env.WORFY_DATA_DIR = dataDir
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    {
      modules: {
        './layout.ts': () => import('../../src/main/ipc/layout').then((module) => module.default),
        ...(trash ? { './trash.ts': () => import('../../src/main/ipc/trash').then((module) => module.default) } : {}),
        ...(projects ? { './projects.ts': () => import('../../src/main/ipc/projects').then((module) => module.default) } : {}),
      },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
  // The same module instance the handlers use: vi.resetModules() above cleared the cache once.
  store = (await import('../../src/main/layout/store')).layoutStore()
}

/**
 * Calls a handler as a window of this Machine does; with `sender`, as that client does (a string id
 * is a client without a window, such as a Linked machine's, src/main/link/caller.ts).
 */
async function call(channel: string, input?: unknown, sender: { id?: string } = {}): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

/** The value of a call that must succeed. */
async function value(channel: string, input?: unknown): Promise<LayoutState> {
  const result = await call(channel, input)
  if (!result.ok) throw new Error(`${channel} failed: ${result.error}`)
  return result.value as LayoutState
}

const apply = (op: unknown, projectId: string = PROJECT) => call('layout.apply', { projectId, op })
const applied = (op: unknown, projectId: string = PROJECT) => value('layout.apply', { projectId, op })
const note = (id: string, extra: Record<string, unknown> = {}) =>
  ({ op: 'create', node: { id, kind: 'note', x: 0, y: 0, w: 220, h: 120, data: { text: id }, ...extra } }) as LayoutOpInput

const layoutFile = (projectId: string = PROJECT) => join(dataDir, projectId, 'layout.json')
/** layout.json as it is on disk, parsed with the schema; fails the test when it does not match. */
const onDisk = (projectId: string = PROJECT): Layout => layoutSchema.parse(JSON.parse(readFileSync(layoutFile(projectId), 'utf8')))
const nodeOf = (layout: Layout, id: string) => layout.nodes.find((node) => node.id === id)

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-layout-')))
  dataDir = join(scratch, 'data')
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }], activeId: PROJECT }))
  electron.sent.length = 0
  await start()
})

afterEach(async () => {
  vi.useRealTimers()
  // Before the folder goes: the Layout store saves a moment after the last change, and a save
  // that came after the removal made the folder again.
  await saveLayoutNow()
  // A test that ends with a write that cannot succeed leaves the store trying again: its next try
  // finds the folder gone, makes it again and succeeds.
  for (const { projectId } of store.unsaved()) store.forget(projectId)
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('layout store: parallel writes', () => {
  it('100 parallel moves from the renderer and from a direct store call leave a valid layout.json where the last move of each Node wins', async () => {
    const ids = ['a', 'b', 'c', 'd']
    for (const id of ids) await applied(note(id))

    // The order main actually applied the moves in, whoever sent them.
    const order: { id: string; x: number; y: number }[] = []
    store.onChange(({ op }) => {
      if (op.op === 'move') order.push({ id: op.id, x: op.x, y: op.y })
    })

    // Places far apart: none of them is corrected for an overlap (ADR-0038), so the last move is where the Node is.
    const moves = Array.from({ length: 100 }, (_, n) => ({ op: 'move' as const, id: ids[n % ids.length] ?? 'a', x: n * 1000 + 1, y: n * -700 - 1 }))
    const results = await Promise.all(
      moves.map(async (move, n) => {
        if (n % 2 === 0) return apply(move)
        // A direct caller in main: queued behind the same microtasks the IPC calls go through.
        await Promise.resolve()
        store.apply(PROJECT, move)
        return { ok: true as const, value: null }
      }),
    )
    expect(results.every((result) => result.ok)).toBe(true)
    expect(order).toHaveLength(100)

    store.flushAll()
    const saved = onDisk()
    expect(saved.nodes.map((node) => node.id).sort()).toEqual(ids)
    for (const id of ids) {
      const last = order.filter((move) => move.id === id).at(-1)
      expect(nodeOf(saved, id)).toMatchObject({ x: last?.x, y: last?.y, w: 220, h: 120 })
    }
    // What main holds and what it last told the windows is the same Layout as on disk.
    expect(store.get(PROJECT).layout).toEqual(saved)
    const lastBroadcast = electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}layout.changed`).at(-1)
    expect((lastBroadcast?.payload as LayoutState).layout).toEqual(saved)
  })
})

describe('layout store: operations', () => {
  it('create, move, resize, hide, patchData and remove change the Layout and every change is broadcast', async () => {
    let state = await applied(note('n1', { tags: ['x'] }))
    expect(state.projectId).toBe(PROJECT)
    expect(state.layout.nodes).toEqual([
      { id: 'n1', kind: 'note', x: 0, y: 0, w: 220, h: 120, hidden: false, locked: false, pinned: false, tags: ['x'], data: { text: 'n1' } },
    ])

    state = await applied({ op: 'move', id: 'n1', x: 40, y: -16 })
    expect(nodeOf(state.layout, 'n1')).toMatchObject({ x: 40, y: -16 })

    state = await applied({ op: 'resize', id: 'n1', w: 300, h: 180 })
    expect(nodeOf(state.layout, 'n1')).toMatchObject({ x: 40, y: -16, w: 300, h: 180 })
    // Resizing from the top-left corner moves the Node too.
    state = await applied({ op: 'resize', id: 'n1', x: 20, y: -30, w: 320, h: 194 })
    expect(nodeOf(state.layout, 'n1')).toMatchObject({ x: 20, y: -30, w: 320, h: 194 })

    state = await applied({ op: 'hide', id: 'n1', hidden: true })
    expect(nodeOf(state.layout, 'n1')?.hidden).toBe(true)

    state = await applied({ op: 'patchData', id: 'n1', data: { color: 'blue' } })
    expect(nodeOf(state.layout, 'n1')?.data).toEqual({ text: 'n1', color: 'blue' })

    state = await applied({ op: 'remove', id: 'n1' })
    expect(state.layout.nodes).toEqual([])

    const broadcasts = electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}layout.changed`)
    expect(broadcasts.map((message) => (message.payload as LayoutState).revision)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect((broadcasts.at(-1)?.payload as LayoutState).layout).toEqual(state.layout)
  })

  it('create without an id gets a fresh id from main; a second create with a taken id is refused', async () => {
    const state = await applied({ op: 'create', node: { kind: 'note', x: 1, y: 2, w: 100, h: 50 } })
    const [created] = state.layout.nodes
    expect(created?.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(created).toMatchObject({ kind: 'note', x: 1, y: 2, w: 100, h: 50, hidden: false, locked: false, pinned: false, tags: [], data: {} })

    const again = await apply(note(created?.id ?? ''))
    expect(again).toEqual({ ok: false, error: expect.stringMatching(/already has a Node with id/) })
  })

  it('remove of a locked Node is refused with a clear error, while move and resize of it pass', async () => {
    await applied(note('orchestrator', { locked: true }))

    const removed = await apply({ op: 'remove', id: 'orchestrator' })
    expect(removed).toEqual({ ok: false, error: expect.stringMatching(/Node orchestrator is locked and cannot be removed/) })
    // Refused also when main itself asks, not only over IPC.
    expect(() => store.apply(PROJECT, { op: 'remove', id: 'orchestrator' })).toThrow(/locked and cannot be removed/)

    expect(nodeOf((await applied({ op: 'move', id: 'orchestrator', x: 5, y: 6 })).layout, 'orchestrator')).toMatchObject({ x: 5, y: 6 })
    expect(nodeOf((await applied({ op: 'resize', id: 'orchestrator', w: 400, h: 300 })).layout, 'orchestrator')).toMatchObject({ w: 400, h: 300 })
    expect(store.get(PROJECT).layout.nodes).toHaveLength(1)
  })

  it('an operation on a Node that is not there is refused, and nothing changes', async () => {
    await applied(note('n1'))
    const before = store.get(PROJECT)
    for (const op of [
      { op: 'move', id: 'ghost', x: 1, y: 1 },
      { op: 'resize', id: 'ghost', w: 10, h: 10 },
      { op: 'hide', id: 'ghost', hidden: true },
      { op: 'remove', id: 'ghost' },
      { op: 'patchData', id: 'ghost', data: {} },
    ]) {
      expect(await apply(op)).toEqual({ ok: false, error: expect.stringMatching(/no Node with id ghost/) })
    }
    expect(store.get(PROJECT)).toEqual(before)
  })

  it('patchData with textOver is refused when the text is another one by now, and nothing changes', async () => {
    const write = (text: string, textOver?: string[]) => apply({ op: 'patchData', id: 'n1', data: { text }, ...(textOver === undefined ? {} : { textOver }) })
    await applied(note('n1', { data: { text: 'theirs' } }))
    const before = store.get(PROJECT)
    electron.sent.length = 0
    for (const over of [[], ['seen'], ['seen', '']]) expect(await write('mine', over)).toEqual({ ok: false, error: expect.stringMatching(/changed elsewhere/) })
    expect(store.get(PROJECT)).toEqual(before)
    expect(electron.sent).toEqual([])
    // Over a text the writer knows, over the same text, and over an empty one, which has nothing to lose.
    expect(await write('mine', ['seen', 'theirs'])).toMatchObject({ ok: true })
    // The other windows hear of the write without the texts it could replace.
    expect(electron.sent.map((message) => (message.payload as { op?: unknown }).op)).toStrictEqual([{ op: 'patchData', id: 'n1', data: { text: 'mine' } }])
    expect(await write('mine', [])).toMatchObject({ ok: true })
    expect(await write('', ['mine'])).toMatchObject({ ok: true })
    expect(await write('again', ['seen'])).toMatchObject({ ok: true })
    // Without it, as an older worfy on a Linked machine sends it: written over anything.
    expect(await write('over it')).toMatchObject({ ok: true })
    expect(nodeOf(store.get(PROJECT).layout, 'n1')?.data).toEqual({ text: 'over it' })
  })

  it('a Project that is not in the list has no Layout', async () => {
    expect(await call('layout.get', { projectId: 'nope-00000000' })).toEqual({ ok: false, error: expect.stringMatching(/No Project with id nope-00000000/) })
    expect(await apply(note('n1'), 'nope-00000000')).toMatchObject({ ok: false })
    expect(existsSync(join(dataDir, 'nope-00000000'))).toBe(false)
  })

  it('a Project removed from the list is refused even though its Layout is already in memory', async () => {
    await applied(note('n1'))
    store.flushAll()
    const written = readFileSync(layoutFile(), 'utf8')

    // The same projects store the layout store asks: vi.resetModules() in start() cleared the cache once.
    ;(await import('../../src/main/projects/store')).projectStore().remove(PROJECT)
    expect(await call('layout.get', { projectId: PROJECT })).toEqual({ ok: false, error: expect.stringMatching(new RegExp(`No Project with id ${PROJECT}`)) })
    expect(await apply({ op: 'move', id: 'n1', x: 5, y: 5 })).toEqual({ ok: false, error: expect.stringMatching(new RegExp(`No Project with id ${PROJECT}`)) })
    store.flushAll()
    expect(readFileSync(layoutFile(), 'utf8')).toBe(written)
  })
})

// The Layout is written a moment after the last change (LAYOUT_SAVE_DELAY_MS), and the write asks
// the list of Projects for the file. A change still waiting when its Project left the list was
// never written: the write found no Project, logged that, and every quit logged it again
// (worfy-windows ticket 31). projects.remove writes it first and then forgets the Layout.
describe('layout store: projects.remove of a Project with a change not yet written', () => {
  let gitRepo: string
  let id: string
  let errors: MockInstance<typeof console.error>
  /** What the Layout store logged as an error. */
  const layoutErrors = () => errors.mock.calls.filter(([message]) => String(message).startsWith('[layout]'))

  beforeEach(async () => {
    // projects.add reads which Harness the Claude home has; not the one of the machine running the test.
    vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
    vi.stubEnv('WORFY_HARNESS_HOME', '')
    gitRepo = join(scratch, 'auberge')
    mkdirSync(gitRepo)
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: gitRepo, env })
    gitRepo = realpathSync(gitRepo)
    await start({ projects: true })
    const added = await call('projects.add', { path: gitRepo })
    if (!added.ok) throw new Error(`projects.add failed: ${added.error}`)
    id = (added.value as { project: { id: string } }).project.id
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    errors.mockRestore()
    vi.unstubAllEnvs()
  })

  it('the change is in layout.json once projects.remove answers; quitting writes and logs nothing after that', async () => {
    await applied(note('n1'), id)
    store.flushAll()
    // A second change, still waiting for its write, and the Project leaves the list at once.
    await applied({ op: 'move', id: 'n1', x: 7000, y: 9000 }, id)
    expect(await call('projects.remove', { id })).toMatchObject({ ok: true })

    expect(nodeOf(onDisk(id), 'n1')).toMatchObject({ x: 7000, y: 9000 })
    expect(layoutErrors()).toEqual([])

    // Nothing is left to write: a write after this point would make the file again.
    removeTestTree(layoutFile(id))
    expect(electron.quitListeners.length).toBeGreaterThan(0)
    for (const listener of electron.quitListeners) listener()
    expect(existsSync(layoutFile(id))).toBe(false)
    expect(layoutErrors()).toEqual([])
  })

  it('added again in the same run, the Project\'s Layout is read from layout.json, not from memory', async () => {
    await applied(note('n1'), id)
    expect(await call('projects.remove', { id })).toMatchObject({ ok: true })

    // The file changes while the Project is out of the list (a backup put back, another copy of worfy).
    const saved = onDisk(id)
    writeFileSync(layoutFile(id), JSON.stringify({ ...saved, nodes: saved.nodes.map((node) => ({ ...node, x: node.x + 5000 })) }))

    expect(await call('projects.add', { path: gitRepo })).toMatchObject({ ok: true })
    const n1 = nodeOf((await value('layout.get', { projectId: id })).layout, 'n1')
    expect(n1?.x).toBe((nodeOf(saved, 'n1')?.x ?? 0) + 5000)
    expect(layoutErrors()).toEqual([])
  })

  it('added again in the same run, the Layout goes on after the last revision a screen saw, so the screen takes it', async () => {
    await applied(note('n1'), id)
    await applied({ op: 'move', id: 'n1', x: 100, y: 0 }, id)
    const last = (await applied({ op: 'move', id: 'n1', x: 200, y: 0 }, id)).revision
    expect(await call('projects.remove', { id })).toMatchObject({ ok: true })
    expect(await call('projects.add', { path: gitRepo })).toMatchObject({ ok: true })

    // A screen keeps the Layout it last saw and drops a state with a lower revision (useLayout.ts).
    const read = await value('layout.get', { projectId: id })
    expect(read.revision).toBeGreaterThan(last)
    expect(nodeOf(read.layout, 'n1')).toMatchObject({ x: 200, y: 0 })
    expect((await applied({ op: 'move', id: 'n1', x: 300, y: 0 }, id)).revision).toBe(read.revision + 1)
  })

  it('a Linked machine\'s projects.remove of the active Project is still refused, and its Layout stays in memory as it was', async () => {
    await applied(note('n1'), id)
    const before = (await applied({ op: 'move', id: 'n1', x: 100, y: 0 }, id)).revision
    const refused = await call('projects.remove', { id }, { id: 'link:mac/1' })
    expect(refused).toEqual({ ok: false, error: expect.stringMatching(/is the active Project of this Machine/) })

    // The same entry, not one read again: a forget on the refused path would read the file anew, one revision on.
    expect((await value('layout.get', { projectId: id })).revision).toBe(before)
    expect(nodeOf((await applied({ op: 'move', id: 'n1', x: 3000, y: 4000 }, id)).layout, 'n1')).toMatchObject({ x: 3000, y: 4000 })
    store.flushAll()
    expect(nodeOf(onDisk(id), 'n1')).toMatchObject({ x: 3000, y: 4000 })
    expect(layoutErrors()).toEqual([])
  })
})

describe('layout store: schema at the boundary', () => {
  it.each([
    ['a move with a string coordinate', { op: 'move', id: 'n1', x: '10', y: 0 }],
    ['a resize to zero width', { op: 'resize', id: 'n1', w: 0, h: 10 }],
    ['an unknown operation', { op: 'teleport', id: 'n1' }],
    // The camera is each screen's own (src/main/layout/viewports.ts, worfy-link ticket 06), not a Layout operation.
    ['a setViewport', { op: 'setViewport', viewport: { x: 12, y: 34, zoom: 1.5 } }],
    ['a create without a kind', { op: 'create', node: { x: 0, y: 0, w: 10, h: 10 } }],
    ['a hide without the flag', { op: 'hide', id: 'n1' }],
  ])('refuses %s, over IPC and from a direct call', async (_name, op) => {
    await applied(note('n1'))
    const before = store.get(PROJECT)
    expect(await apply(op)).toEqual({ ok: false, error: expect.stringMatching(/layout\.apply: invalid input/) })
    expect(() => store.apply(PROJECT, op as LayoutOpInput)).toThrow(/invalid layout operation/)
    expect(store.get(PROJECT)).toEqual(before)
  })

  it('drops keys the schema does not declare, from an IPC call, a direct call and the file on disk', async () => {
    const viaIpc = await applied({ ...note('n1', { evil: 1 }), extra: true })
    expect(Object.keys(nodeOf(viaIpc.layout, 'n1') ?? {}).sort()).toEqual(['data', 'h', 'hidden', 'id', 'kind', 'locked', 'pinned', 'tags', 'w', 'x', 'y'])

    const direct = store.apply(PROJECT, { op: 'move', id: 'n1', x: 3, y: 4, sneaky: 'yes' } as unknown as LayoutOpInput)
    expect(nodeOf(direct.layout, 'n1')).not.toHaveProperty('sneaky')

    store.apply(PROJECT, { ...note('n2', { evil: 2 }), extra: 1 } as unknown as LayoutOpInput)
    expect(nodeOf(store.get(PROJECT).layout, 'n2')).not.toHaveProperty('evil')

    store.flushAll()
    const raw = JSON.parse(readFileSync(layoutFile(), 'utf8')) as { nodes: Record<string, unknown>[] } & Record<string, unknown>
    expect(Object.keys(raw).sort()).toEqual(['nodes', 'viewport'])
    for (const node of raw.nodes) expect(node).not.toHaveProperty('evil')

    // A file written by someone else with extra keys is read through the schema too.
    writeFileSync(layoutFile(), JSON.stringify({ ...raw, junk: 1, nodes: raw.nodes.map((node) => ({ ...node, junk: 2 })) }))
    await start()
    const reread = await value('layout.get', { projectId: PROJECT })
    expect(reread.layout).not.toHaveProperty('junk')
    for (const node of reread.layout.nodes) expect(node).not.toHaveProperty('junk')
  })

  it('keeps a Node of an unknown kind as it is, so the canvas can show a placeholder for it', async () => {
    writeFileSync(
      layoutFile(),
      JSON.stringify({
        nodes: [
          { id: 'u', kind: 'from-the-future', x: 1, y: 2, w: 30, h: 40, hidden: false, locked: false, pinned: false, tags: [], data: { anything: [1, 2] } },
          { id: 'n', kind: 'note', x: 0, y: 0, w: 220, h: 120 },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    )
    const state = await value('layout.get', { projectId: PROJECT })
    expect(state.layout.nodes.map((node) => node.kind)).toEqual(['from-the-future', 'note'])
    expect(nodeOf(state.layout, 'u')?.data).toEqual({ anything: [1, 2] })
    // Fields added after a file was written get their defaults.
    expect(nodeOf(state.layout, 'n')).toMatchObject({ hidden: false, locked: false, pinned: false, tags: [], data: {} })
  })

  it('sets an unreadable layout.json aside and starts from an empty Layout', async () => {
    writeFileSync(layoutFile(), '{ not json')
    const state = await value('layout.get', { projectId: PROJECT })
    expect(state.layout).toEqual({ nodes: [], viewport: { x: 0, y: 0, zoom: 1 } })
    expect(readdirSync(join(dataDir, PROJECT)).some((name) => name.startsWith('layout.json.unreadable-'))).toBe(true)
  })
})

describe('layout store: what an older version kept and this one drops (ADR-0037)', () => {
  const SESSION = 'b2c3d4e5-0000-4000-8000-000000000001'
  const OLD = new Date('2026-10-01T00:00:00Z')

  it('removes Ticket offsets from the Epic frames and the subagent-tree Nodes once, with one log line; the frame keeps x, y and collapsed; a second read writes nothing', async () => {
    const before = {
      nodes: [
        { id: 'epic:worfy-mvp', kind: 'epic-frame', x: 30, y: -20, w: 1, h: 1, hidden: false, locked: true, pinned: false, tags: [], data: { collapsed: true, 'offset:3': { dx: 5, dy: 6 }, 'offset:12': { dx: 1, dy: 2 } } },
        { id: 'epic:demo', kind: 'epic-frame', x: 7, y: 8, w: 1, h: 1, hidden: false, locked: true, pinned: false, tags: [], data: { collapsed: false } },
        { id: `subagents:${SESSION}`, kind: 'subagent-tree', x: 0, y: 0, w: 1, h: 1, hidden: false, locked: true, pinned: false, tags: [], data: { 'offset:toolu_1': { dx: 5, dy: 6 } } },
        { id: 'n1', kind: 'note', x: 40, y: 40, w: 220, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: { text: 'kept', 'offset:3': 'a note may hold any key' } },
      ],
      viewport: { x: 1, y: 2, zoom: 1 },
    }
    writeFileSync(layoutFile(), JSON.stringify(before))
    utimesSync(layoutFile(), OLD, OLD)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const state = await value('layout.get', { projectId: PROJECT })
      expect(state.revision).toBe(0)
      expect(state.layout.nodes.map((node) => node.id)).toEqual(['epic:worfy-mvp', 'epic:demo', 'n1'])
      expect(nodeOf(state.layout, 'epic:worfy-mvp')).toMatchObject({ kind: 'epic-frame', x: 30, y: -20, data: { collapsed: true } })
      expect(nodeOf(state.layout, 'epic:worfy-mvp')!.data).toEqual({ collapsed: true })
      expect(nodeOf(state.layout, 'epic:demo')).toEqual(layoutSchema.parse(before).nodes[1])
      // Only the frames lose `offset:*` keys.
      expect(nodeOf(state.layout, 'n1')!.data).toEqual({ text: 'kept', 'offset:3': 'a note may hold any key' })
      expect(state.layout.viewport).toEqual(before.viewport)
      // One line for the Project, naming what went.
      expect(info.mock.calls.map((args) => String(args[0]))).toEqual([expect.stringMatching(new RegExp(`^\\[layout\\] ${PROJECT}: removed 2 Ticket offset\\(s\\) from Epic frames and 1 Subagent tree Node\\(s\\)`))])
      // Written right away, not as an operation: nothing broadcast, nothing for ⌘Z.
      expect(onDisk()).toEqual(state.layout)
      expect(statSync(layoutFile()).mtimeMs).toBeGreaterThan(OLD.getTime())
      expect(electron.sent).toEqual([])

      // The next start reads a clean file and neither writes it nor logs.
      utimesSync(layoutFile(), OLD, OLD)
      const written = readFileSync(layoutFile(), 'utf8')
      info.mockClear()
      await start()
      expect((await value('layout.get', { projectId: PROJECT })).layout).toEqual(state.layout)
      store.flushAll()
      expect(statSync(layoutFile()).mtimeMs).toBe(OLD.getTime())
      expect(readFileSync(layoutFile(), 'utf8')).toBe(written)
      expect(info).not.toHaveBeenCalled()
    } finally {
      info.mockRestore()
    }
  })

  // worfy-changes-view ticket 08: the Changes of a Ticket open over the whole window, no longer as a Node.
  it('removes the Changes Nodes once, with one log line; the other Nodes stay; a second read writes nothing', async () => {
    const before = {
      nodes: [
        { id: 'changes:demo/3', kind: 'changes', x: 500, y: 0, w: 960, h: 640, hidden: false, locked: false, pinned: false, tags: [], data: { ticket: { epic: 'demo', num: 3 }, scope: { kind: 'uncommitted' } } },
        { id: 'n1', kind: 'note', x: 40, y: 40, w: 220, h: 120, hidden: false, locked: false, pinned: false, tags: [], data: { text: 'kept' } },
        { id: 'changes:demo/4', kind: 'changes', x: 0, y: 2000, w: 960, h: 640, hidden: true, locked: false, pinned: false, tags: [], data: { ticket: { epic: 'demo', num: 4 } } },
      ],
      viewport: { x: 1, y: 2, zoom: 1 },
    }
    writeFileSync(layoutFile(), JSON.stringify(before))
    utimesSync(layoutFile(), OLD, OLD)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const state = await value('layout.get', { projectId: PROJECT })
      expect(state.layout.nodes.map((node) => node.id)).toEqual(['n1'])
      expect(info.mock.calls.map((args) => String(args[0]))).toEqual([expect.stringMatching(new RegExp(`^\\[layout\\] ${PROJECT}: removed 2 Changes Node\\(s\\)`))])
      expect(onDisk()).toEqual(state.layout)
      expect(statSync(layoutFile()).mtimeMs).toBeGreaterThan(OLD.getTime())
      expect(electron.sent).toEqual([])

      utimesSync(layoutFile(), OLD, OLD)
      const written = readFileSync(layoutFile(), 'utf8')
      info.mockClear()
      await start()
      expect((await value('layout.get', { projectId: PROJECT })).layout).toEqual(state.layout)
      store.flushAll()
      expect(statSync(layoutFile()).mtimeMs).toBe(OLD.getTime())
      expect(readFileSync(layoutFile(), 'utf8')).toBe(written)
      expect(info).not.toHaveBeenCalled()
    } finally {
      info.mockRestore()
    }
  })

  it('a Layout with Ticket offsets, a Subagent tree and a Changes Node logs one line for all three', async () => {
    writeFileSync(
      layoutFile(),
      JSON.stringify({
        nodes: [
          { id: 'epic:demo', kind: 'epic-frame', x: 3, y: 4, w: 1, h: 1, locked: true, data: { collapsed: false, 'offset:3': { dx: 1, dy: 1 } } },
          { id: `subagents:${SESSION}`, kind: 'subagent-tree', x: 0, y: 0, w: 1, h: 1, locked: true, data: {} },
          { id: 'changes:demo/3', kind: 'changes', x: 900, y: 900, w: 960, h: 640, data: { ticket: { epic: 'demo', num: 3 } } },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    )
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const state = await value('layout.get', { projectId: PROJECT })
      expect(state.layout.nodes.map((node) => node.id)).toEqual(['epic:demo'])
      expect(info.mock.calls.map((args) => String(args[0]))).toEqual([
        expect.stringMatching(new RegExp(`^\\[layout\\] ${PROJECT}: removed 1 Ticket offset\\(s\\) from Epic frames and 1 Subagent tree Node\\(s\\) and 1 Changes Node\\(s\\)`)),
      ])
    } finally {
      info.mockRestore()
    }
  })

  it('leaves a Layout with nothing to drop as it is on disk', async () => {
    writeFileSync(layoutFile(), JSON.stringify({ nodes: [{ id: 'epic:demo', kind: 'epic-frame', x: 3, y: 4, w: 1, h: 1, locked: true, data: { collapsed: true } }], viewport: { x: 0, y: 0, zoom: 1 } }))
    utimesSync(layoutFile(), OLD, OLD)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      expect((await value('layout.get', { projectId: PROJECT })).layout.nodes[0]).toMatchObject({ x: 3, y: 4, data: { collapsed: true } })
      store.flushAll()
      expect(statSync(layoutFile()).mtimeMs).toBe(OLD.getTime())
      expect(info).not.toHaveBeenCalled()
    } finally {
      info.mockRestore()
    }
  })
})

describe('savedNodes: the Nodes for the work of the start-up (worfy-polish ticket 521)', () => {
  it('are those of layout.json, read without the store, and those of the store once it holds the Layout', async () => {
    const { savedNodes } = await import('../../src/main/layout/store')
    const read = () => savedNodes(PROJECT, join(dataDir, PROJECT))?.map((node) => node.id) ?? null
    expect(read()).toBeNull()
    writeFileSync(layoutFile(), JSON.stringify({ nodes: [{ id: 'saved', kind: 'note', x: 0, y: 0, w: 220, h: 120, data: { text: 'x' } }], viewport: { x: 0, y: 0, zoom: 1 } }))
    expect(read()).toEqual(['saved'])
    expect(store.peek(PROJECT)).toBeUndefined()
    // Held, with a change that is not on the disk yet.
    await applied(note('held', { x: 900 }))
    expect(onDisk().nodes.map((node) => node.id)).toEqual(['saved'])
    expect(read()).toEqual(['saved', 'held'])
  })

  it('are not known of a file that does not parse, which stays as it is; one the system refuses throws', async () => {
    const { savedNodes } = await import('../../src/main/layout/store')
    const read = () => savedNodes(PROJECT, join(dataDir, PROJECT))
    for (const text of ['{"nodes":', '{"nodes":[{"id":7}]}']) {
      writeFileSync(layoutFile(), text)
      expect(read()).toBeNull()
      expect(readdirSync(join(dataDir, PROJECT))).toEqual(['layout.json'])
    }
    // A folder in its place: a read of it is refused on every system.
    unlinkSync(layoutFile())
    mkdirSync(layoutFile())
    expect(read).toThrow(/EISDIR|EPERM|EACCES/)
  })
})

describe('layout store: saving', () => {
  // Review of PR #485 (worfy-windows ticket 59): start() of this file writes what the store of the
  // start before still holds back, and no test saw it go. Left to its timer, that save came after
  // afterEach had removed the folder, and made it again.
  it('a new start() of this file writes the change the store of the start before still held back', async () => {
    const earlier = store
    await applied(note('held'))
    expect(existsSync(layoutFile())).toBe(false)
    await start()
    expect(store).not.toBe(earlier)
    // At once, not a save delay later: the store of the earlier start has written it.
    expect(nodeOf(onDisk(), 'held')).toBeDefined()
  })

  it('debounces writes: a burst of operations is one write, after the burst', async () => {
    vi.useFakeTimers()
    const { LayoutStore, LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
    const writes: Layout[] = []
    const local = new LayoutStore(() => join(dataDir, PROJECT), { write: (_file, layout) => writes.push(layout) })

    // Six operations half a quiet period apart: 750 ms, shorter than LAYOUT_SAVE_MAX_DELAY_MS
    // (a longer stream is written while it goes on, the test below).
    local.apply(PROJECT, note('n1'))
    for (let n = 0; n < 6; n++) {
      local.apply(PROJECT, { op: 'move', id: 'n1', x: n, y: n })
      vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS / 2)
    }
    expect(writes).toHaveLength(0)

    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
    expect(writes).toHaveLength(1)
    expect(nodeOf(writes[0] as Layout, 'n1')).toMatchObject({ x: 5, y: 5 })

    // Nothing pending: no second write.
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS * 10)
    expect(writes).toHaveLength(1)
  })

  it('with no quiet period writes before the operation is answered, and once for each', async () => {
    const { LayoutStore } = await import('../../src/main/layout/store')
    const writes: Layout[] = []
    const local = new LayoutStore(() => join(dataDir, PROJECT), { delayMs: 0, write: (_file, layout) => writes.push(layout) })
    local.apply(PROJECT, note('n1'))
    expect(writes).toHaveLength(1)
    local.apply(PROJECT, { op: 'move', id: 'n1', x: 5, y: 5 })
    expect(writes.map((each) => nodeOf(each, 'n1')?.x)).toEqual([expect.any(Number), 5])
    local.flushAll()
    expect(writes).toHaveLength(2)
  })

  it('writes the pending Layout at once when the app quits', async () => {
    await applied(note('n1'))
    await applied({ op: 'move', id: 'n1', x: 77, y: 88 })
    expect(existsSync(layoutFile())).toBe(false)

    expect(electron.quitListeners).toHaveLength(1)
    for (const listener of electron.quitListeners) listener()
    expect(nodeOf(onDisk(), 'n1')).toMatchObject({ x: 77, y: 88 })
  })

  it('a failed write keeps the Layout unsaved: the next flush writes it again, and the quit handler writes it too', async () => {
    vi.useFakeTimers()
    const { LayoutStore, LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
    const writes: Layout[] = []
    let failures = 1
    const local = new LayoutStore(() => join(dataDir, PROJECT), {
      write: (_file, layout) => {
        if (failures > 0) {
          failures -= 1
          throw new Error('ENOSPC: no space left on device')
        }
        writes.push(layout)
      },
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      local.apply(PROJECT, note('n1'))
      local.apply(PROJECT, { op: 'move', id: 'n1', x: 7, y: 9 })
      // The debounced write fails: it is logged and nothing is written.
      vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
      expect(writes).toHaveLength(0)
      expect(logged).toHaveBeenCalledWith(expect.stringMatching(/could not save the Layout of/), expect.any(Error))

      // No further operation: quitting still writes the current Layout.
      local.flushAll()
      expect(writes).toHaveLength(1)
      expect(nodeOf(writes[0] as Layout, 'n1')).toMatchObject({ x: 7, y: 9 })

      // Saved now: nothing more to write.
      local.flushAll()
      expect(writes).toHaveLength(1)
    } finally {
      logged.mockRestore()
    }
  })

  it('operations with no quiet period between them are still written, LAYOUT_SAVE_MAX_DELAY_MS at the latest after the first one', async () => {
    vi.useFakeTimers()
    const { LayoutStore, LAYOUT_SAVE_DELAY_MS, LAYOUT_SAVE_MAX_DELAY_MS } = await import('../../src/main/layout/store')
    const started = Date.now()
    const writes: { at: number; layout: Layout }[] = []
    const local = new LayoutStore(() => join(dataDir, PROJECT), { write: (_file, layout) => writes.push({ at: Date.now() - started, layout }) })

    // Twelve operations 100 ms apart (1.1 s from the first to the last): each comes before the
    // quiet period ends, so without the bound nothing was written while they came.
    local.apply(PROJECT, note('n1'))
    for (let n = 1; n < 12; n++) {
      vi.advanceTimersByTime(100)
      local.apply(PROJECT, { op: 'move', id: 'n1', x: n, y: n })
    }
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes[0]?.at).toBeLessThanOrEqual(LAYOUT_SAVE_MAX_DELAY_MS)

    // When they stop, the last one is written after the usual quiet period, and nothing after that.
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
    expect(nodeOf(writes.at(-1)?.layout as Layout, 'n1')).toMatchObject({ x: 11, y: 11 })
    const count = writes.length
    vi.advanceTimersByTime(LAYOUT_SAVE_MAX_DELAY_MS * 2)
    expect(writes).toHaveLength(count)
  })

  it('the bound holds for every stretch of a long stream, not only the first: 2.5 s of operations give a second write by 2 × LAYOUT_SAVE_MAX_DELAY_MS', async () => {
    vi.useFakeTimers()
    const { LayoutStore, LAYOUT_SAVE_MAX_DELAY_MS } = await import('../../src/main/layout/store')
    const started = Date.now()
    const writes: number[] = []
    const local = new LayoutStore(() => join(dataDir, PROJECT), { write: () => writes.push(Date.now() - started) })

    // One operation every 100 ms for 2.5 s; the one at 1000 ms comes right after the first write.
    local.apply(PROJECT, note('n1'))
    for (let n = 1; n <= 25; n++) {
      vi.advanceTimersByTime(100)
      local.apply(PROJECT, { op: 'move', id: 'n1', x: n, y: n })
    }
    // Exactly one write per stretch, at its bound: a deadline set anew by every operation wrote
    // about ten times a second after the first, and one left over after a write wrote early.
    expect(writes).toEqual([LAYOUT_SAVE_MAX_DELAY_MS, 2 * LAYOUT_SAVE_MAX_DELAY_MS])
    local.flushAll()
  })

  it('a write after a quiet period drops the bound of the operations it wrote: the next stream gets its own LAYOUT_SAVE_MAX_DELAY_MS', async () => {
    vi.useFakeTimers()
    const { LayoutStore, LAYOUT_SAVE_DELAY_MS, LAYOUT_SAVE_MAX_DELAY_MS } = await import('../../src/main/layout/store')
    const started = Date.now()
    const writes: number[] = []
    const local = new LayoutStore(() => join(dataDir, PROJECT), { write: () => writes.push(Date.now() - started) })

    // One operation, written after the quiet period.
    local.apply(PROJECT, note('n1'))
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
    expect(writes).toEqual([LAYOUT_SAVE_DELAY_MS])
    // Then one every 100 ms for 1.5 s: the bound counts from the first of them. The bound of the
    // first operation, left running after its write, wrote this stream early.
    for (let n = 1; n <= 15; n++) {
      vi.advanceTimersByTime(100)
      local.apply(PROJECT, { op: 'move', id: 'n1', x: n, y: n })
    }
    expect(writes).toEqual([LAYOUT_SAVE_DELAY_MS, LAYOUT_SAVE_DELAY_MS + 100 + LAYOUT_SAVE_MAX_DELAY_MS])
    local.flushAll()
  })

  it('forget() of a Layout whose write failed says the unsaved changes are lost, after the failed write said so', async () => {
    vi.useFakeTimers()
    const { LayoutStore } = await import('../../src/main/layout/store')
    let attempts = 0
    const local = new LayoutStore(() => join(dataDir, PROJECT), {
      write: () => {
        attempts += 1
        throw new Error('EACCES: permission denied')
      },
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      local.apply(PROJECT, note('n1'))
      local.flush(PROJECT)
      local.forget(PROJECT)
      expect(logged.mock.calls.map(([message]) => String(message))).toEqual([
        `[layout] could not save the Layout of ${PROJECT}`,
        `[layout] the Layout of ${PROJECT} had unsaved changes when its Project left the list; they are lost`,
      ])
      expect(attempts).toBe(1)

      // Forgotten: no timer and no quit writes it again.
      vi.advanceTimersByTime(10_000)
      local.flushAll()
      expect(attempts).toBe(1)
    } finally {
      logged.mockRestore()
    }
  })

  it('a restarted main reads the Layout back, and it is written only into the data folder', async () => {
    // A layout.json saved with a camera, as worfy wrote it before each screen kept its own
    // (worfy-link ticket 06): the camera is read and written back as it was.
    writeFileSync(layoutFile(), JSON.stringify({ nodes: [], viewport: { x: -50, y: 25, zoom: 0.5 } }))
    await start()
    expect((await value('layout.get', { projectId: PROJECT })).layout.viewport).toEqual({ x: -50, y: 25, zoom: 0.5 })
    await applied(note('n1'))
    await applied({ op: 'move', id: 'n1', x: 120, y: 64 })
    store.flushAll()
    expect(onDisk().viewport).toEqual({ x: -50, y: 25, zoom: 0.5 })

    await start()
    const state = await value('layout.get', { projectId: PROJECT })
    expect(state.revision).toBe(0)
    expect(nodeOf(state.layout, 'n1')).toMatchObject({ x: 120, y: 64 })
    expect(state.layout.viewport).toEqual({ x: -50, y: 25, zoom: 0.5 })

    // The Project's repository is never written (ADR-0005).
    expect(readdirSync(repo)).toEqual([])
    expect(readdirSync(join(dataDir, PROJECT))).toEqual(['layout.json'])
  })

  it('each Project has its own Layout', async () => {
    const other = 'other-11111111'
    writeFileSync(
      join(dataDir, 'projects.json'),
      JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }, { id: other, name: 'other', path: repo }], activeId: PROJECT }),
    )
    await start()
    await applied(note('mine'))
    await applied(note('theirs'), other)
    expect((await value('layout.get', { projectId: PROJECT })).layout.nodes.map((node) => node.id)).toEqual(['mine'])
    expect((await value('layout.get', { projectId: other })).layout.nodes.map((node) => node.id)).toEqual(['theirs'])
    store.flushAll()
    expect(onDisk(other).nodes.map((node) => node.id)).toEqual(['theirs'])
  })

  it('a Browser keeps its size from a resize and its page viewport (`data.viewport`) across a restart; «Fit to card» writes null', async () => {
    // worfy-browser ticket 18: the frame is resized like any Node, and the page viewport is a key of
    // its data, changed by `patchData` as the address is.
    const browser = { op: 'create', node: { id: 'b1', kind: 'browser', x: 0, y: 0, w: 640, h: 440, data: { url: 'http://127.0.0.1/page.html', profile: 'default' } } }
    await applied(browser)
    await applied({ op: 'resize', id: 'b1', x: -10, y: 20, w: 420, h: 300 })
    await applied({ op: 'patchData', id: 'b1', data: { viewport: { w: 1440, h: 900 } } })
    store.flushAll()
    expect(nodeOf(onDisk(), 'b1')).toMatchObject({ x: -10, y: 20, w: 420, h: 300, data: { url: 'http://127.0.0.1/page.html', profile: 'default', viewport: { w: 1440, h: 900 } } })

    await start()
    expect(nodeOf((await value('layout.get', { projectId: PROJECT })).layout, 'b1')).toMatchObject({ w: 420, h: 300, data: { viewport: { w: 1440, h: 900 } } })

    await applied({ op: 'patchData', id: 'b1', data: { viewport: null } })
    store.flushAll()
    await start()
    const after = nodeOf((await value('layout.get', { projectId: PROJECT })).layout, 'b1')
    expect(after?.data).toEqual({ url: 'http://127.0.0.1/page.html', profile: 'default', viewport: null })
    expect(after).toMatchObject({ w: 420, h: 300 })
  })
})

// ── Nodes never overlap (ADR-0038) ─────────────────────────────────────────

/** The gap two Nodes on the plane keep (ADR-0038, decision 25). */
const GAP = 16
type Box = { id: string; x: number; y: number; w: number; h: number }
/** How far apart two boxes are along the axis they are separated on; negative when they overlap. */
const separation = (a: Box, b: Box): number => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h))
/** Pairs of Nodes on the plane closer than the gap. */
function crowded(layout: Layout): string[] {
  const plane = layout.nodes.filter((node) => !node.hidden && !node.pinned && !['epic-frame', 'ticket', 'subagent', 'subagent-tree'].includes(node.kind))
  const pairs: string[] = []
  for (const [i, a] of plane.entries()) for (const b of plane.slice(i + 1)) if (separation(a, b) < GAP) pairs.push(`${a.id}~${b.id}`)
  return pairs
}
const card = (id: string, x: number, y: number) => ({ op: 'create', node: { id, kind: 'card', x, y, w: 300, h: 200, data: { title: id } } }) as LayoutOpInput

// worfy-polish ticket 464: an operation counts before layout.json is written, so a write that fails is said and tried again.
describe('layout store: a Layout that cannot be written', () => {
  const OTHER = 'other-0e1f2a3b'
  const WHERE = join('home', 'user', 'data')
  /** An error of the file system as Node gives it: its text names the file. */
  const refusal = (code: string) => Object.assign(new Error(`${code}: refused, open '${join(WHERE, 'layout.json')}'`), { code })
  let logged: MockInstance<typeof console.error>

  beforeEach(() => {
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => logged.mockRestore())

  /** A store whose writes of the Projects in `full` fail with ENOSPC; `told` is what it says of its saving. */
  async function storeOverFull(full: Set<string>) {
    const { LayoutStore } = await import('../../src/main/layout/store')
    const started = Date.now()
    const tries: { at: number; projectId: string }[] = []
    const written = new Map<string, Layout>()
    const told: unknown[] = []
    const local = new LayoutStore((id) => join(dataDir, id), {
      write: (file, layout) => {
        const projectId = file.includes(OTHER) ? OTHER : PROJECT
        tries.push({ at: Date.now() - started, projectId })
        if (full.has(projectId)) throw refusal('ENOSPC')
        written.set(projectId, layout)
      },
    })
    local.onSaving((saving) => told.push(saving))
    return { local, tries, written, told }
  }

  it('the write is tried again by itself after a growing pause, and the store says the failure once and the save once', async () => {
    vi.useFakeTimers()
    const { LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
    const { SAVE_RETRY_MS } = await import('../../src/main/layout/save-retry')
    const full = new Set([PROJECT])
    const { local, tries, written, told } = await storeOverFull(full)
    local.apply(PROJECT, note('n1'))
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
    expect(told).toEqual([{ projectId: PROJECT, state: 'failed', reason: 'the disk is full' }])

    // Nobody touches the Canvas: 5 s, then 10 s, then 20 s.
    vi.advanceTimersByTime(7 * SAVE_RETRY_MS)
    expect(tries.map(({ at }) => at)).toEqual([0, 1, 3, 7].map((pauses) => LAYOUT_SAVE_DELAY_MS + pauses * SAVE_RETRY_MS))
    expect(told).toHaveLength(1)

    full.clear()
    vi.advanceTimersByTime(8 * SAVE_RETRY_MS)
    expect(nodeOf(written.get(PROJECT)!, 'n1')).toBeDefined()
    expect(told).toEqual([{ projectId: PROJECT, state: 'failed', reason: 'the disk is full' }, { projectId: PROJECT, state: 'saved' }])
    // Written: no further try.
    const count = tries.length
    vi.advanceTimersByTime(100 * SAVE_RETRY_MS)
    expect(tries).toHaveLength(count)
  })

  it('the pause stops growing at its longest, and an edit in between neither moves the next try nor says the failure again', async () => {
    vi.useFakeTimers()
    const { LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
    const { SAVE_RETRY_MS, SAVE_RETRY_MAX_MS } = await import('../../src/main/layout/save-retry')
    const { local, tries, told } = await storeOverFull(new Set([PROJECT]))
    local.apply(PROJECT, note('n1'))
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
    for (let n = 0; n < 3; n++) {
      local.apply(PROJECT, { op: 'move', id: 'n1', x: 1000 * n, y: 0 })
      vi.advanceTimersByTime(1000)
    }
    vi.advanceTimersByTime(SAVE_RETRY_MS - 3000)
    // The first write, one per edit, and the try 5 s after the first.
    expect(tries.map(({ at }) => at - LAYOUT_SAVE_DELAY_MS)).toEqual([0, 250, 1250, 2250, SAVE_RETRY_MS])
    expect(told).toHaveLength(1)

    vi.advanceTimersByTime(6 * SAVE_RETRY_MAX_MS)
    const last = tries.slice(-2).map(({ at }) => at)
    expect(last[1]! - last[0]!).toBe(SAVE_RETRY_MAX_MS)
    local.forget(PROJECT)
  })

  it('after a save the next failure starts from the first pause again', async () => {
    vi.useFakeTimers()
    const { SAVE_RETRY_MS } = await import('../../src/main/layout/save-retry')
    const full = new Set([PROJECT])
    const { local, tries } = await storeOverFull(full)
    local.apply(PROJECT, note('n1'))
    local.flush(PROJECT)
    vi.advanceTimersByTime(3 * SAVE_RETRY_MS)
    full.clear()
    local.flush(PROJECT)
    full.add(PROJECT)
    local.apply(PROJECT, { op: 'move', id: 'n1', x: 900, y: 0 })
    local.flush(PROJECT)
    const failedAt = tries.at(-1)!.at
    vi.advanceTimersByTime(SAVE_RETRY_MS)
    expect(tries.at(-1)!.at - failedAt).toBe(SAVE_RETRY_MS)
    local.forget(PROJECT)
  })

  it('of two Projects only the one whose write fails is said and tried again', async () => {
    vi.useFakeTimers()
    const { LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
    const { SAVE_RETRY_MS } = await import('../../src/main/layout/save-retry')
    const { local, tries, written, told } = await storeOverFull(new Set([OTHER]))
    local.apply(PROJECT, note('n1'))
    local.apply(OTHER, note('n2'))
    vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS + SAVE_RETRY_MS)
    expect(written.has(PROJECT)).toBe(true)
    expect(tries.map(({ projectId }) => projectId)).toEqual([PROJECT, OTHER, OTHER])
    expect(told).toEqual([{ projectId: OTHER, state: 'failed', reason: 'the disk is full' }])
    expect(local.unsaved()).toEqual([{ projectId: OTHER, reason: 'the disk is full' }])
    local.forget(OTHER)
    expect(told.at(-1)).toEqual({ projectId: OTHER, state: 'dropped' })
    expect(vi.getTimerCount()).toBe(0)
    expect(local.unsaved()).toEqual([])
  })

  it('another reason is said anew; a reason never holds the path of the file', async () => {
    const { saveFailure } = await import('../../src/main/layout/save-retry')
    const { LayoutStore } = await import('../../src/main/layout/store')
    let code = 'ENOSPC'
    const told: { state: string; reason?: string }[] = []
    const local = new LayoutStore((id) => join(dataDir, id), {
      write: () => {
        throw refusal(code)
      },
    })
    local.onSaving((saving) => told.push(saving))
    local.apply(PROJECT, note('n1'))
    local.flush(PROJECT)
    local.flush(PROJECT)
    code = 'EROFS'
    local.flush(PROJECT)
    local.forget(PROJECT)
    expect(told.map(({ state, reason }) => reason ?? state)).toEqual(['the disk is full', 'the disk is read-only', 'dropped'])
    for (const each of ['ENOSPC', 'EDQUOT', 'EROFS', 'EACCES', 'EPERM', 'EBUSY', 'EIO']) expect(saveFailure(refusal(each)), each).not.toContain(WHERE)
    expect(saveFailure(new Error(`refusing to write ${WHERE}`))).toBe('worfy could not write its file')
  })

  it('a restore from the trash that writes the Layout first ends the failure too', async () => {
    const full = new Set([PROJECT])
    const { local, told } = await storeOverFull(full)
    local.apply(PROJECT, note('n1'))
    local.flush(PROJECT)
    full.clear()
    local.apply(PROJECT, note('n2'), null, { saveFirst: true })
    expect(told.at(-1)).toEqual({ projectId: PROJECT, state: 'saved' })
    expect(local.unsaved()).toEqual([])
  })

  // Windows: the target of the rename is held open by another program.
  describe('a file busy on Windows', () => {
    /** A store of this Machine as Windows: the rename of a Project in `busy` is refused as many times as it says; `waits` are the pauses. */
    async function storeOnWindows(busy: Map<string, number>) {
      const move = await import('../../src/main/storage/move')
      const { LayoutStore } = await import('../../src/main/layout/store')
      const waits: number[] = []
      const written: string[] = []
      const rename = (file: string): void => {
        const left = busy.get(file) ?? 0
        if (left > 0) {
          busy.set(file, left - 1)
          throw refusal('EPERM')
        }
        written.push(file)
      }
      const real = vi.mocked(move.moveWhenFree).getMockImplementation()!
      vi.mocked(move.moveWhenFree).mockImplementation((from, to, options) => real(from, to, { ...options, platform: 'win32', rename }))
      const local = new LayoutStore((id) => id, {
        write: (file, _layout, moved) => (moved ?? rename)(file, file),
        sleep: (ms) => waits.push(ms),
      })
      return { local, waits, written, move, putBack: () => vi.mocked(move.moveWhenFree).mockImplementation(real) }
    }
    const file = (projectId: string) => join(projectId, 'layout.json')

    it('the quit waits until the file is free', async () => {
      const busy = new Map([[file(PROJECT), 3]])
      const { local, waits, written, move, putBack } = await storeOnWindows(busy)
      try {
        local.apply(PROJECT, note('n1'))
        local.flushAll()
        expect(waits).toEqual([move.MOVE_RETRY_MS, move.MOVE_RETRY_MS, move.MOVE_RETRY_MS])
        expect(written).toEqual([file(PROJECT)])
      } finally {
        putBack()
      }
    })

    it('the quit waits QUIT_WAIT_MS at most for all Projects together, and tries every one', async () => {
      const { QUIT_WAIT_MS } = await import('../../src/main/layout/store')
      const ids = ['a', 'b', 'c', 'd', 'e']
      const busy = new Map(ids.map((id) => [file(id), Infinity]))
      const { local, waits, written, putBack } = await storeOnWindows(busy)
      try {
        for (const id of [...ids, 'free']) local.apply(id, note('n1'))
        local.flushAll()
        expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(QUIT_WAIT_MS)
        expect(written).toEqual([file('free')])
      } finally {
        for (const id of ids) local.forget(id)
        putBack()
      }
    })

    // The shells, the link and the Integrations each hold the quit and quit again: `will-quit` comes several times.
    it('the limit holds for the whole quit: a flushAll that comes again waits only what is left, and still tries', async () => {
      const { QUIT_WAIT_MS } = await import('../../src/main/layout/store')
      const busy = new Map([[file(PROJECT), Infinity]])
      const { local, waits, written, move, putBack } = await storeOnWindows(busy)
      const waited = () => waits.reduce((sum, ms) => sum + ms, 0)
      try {
        local.apply(PROJECT, note('n1'))
        local.flushAll()
        expect(waited()).toBe(move.MOVE_RETRIES * move.MOVE_RETRY_MS)
        expect(waited()).toBeLessThan(QUIT_WAIT_MS)
        for (let n = 0; n < 3; n++) local.flushAll()
        expect(waited()).toBe(QUIT_WAIT_MS)
        busy.clear()
        local.flushAll()
        expect(written).toEqual([file(PROJECT)])
      } finally {
        local.forget(PROJECT)
        putBack()
      }
    })

    it('saveAll before a quit has waits of its own: Cancel leaves the quit after it its whole second (worfy-polish ticket 472)', async () => {
      const { QUIT_WAIT_MS } = await import('../../src/main/layout/store')
      const ids = ['a', 'b', 'c']
      const busy = new Map(ids.map((id) => [file(id), Infinity]))
      const { local, waits, putBack } = await storeOnWindows(busy)
      const waited = () => waits.reduce((sum, ms) => sum + ms, 0)
      try {
        for (const id of ids) local.apply(id, note('n1'))
        expect(local.saveAll().map(({ projectId }) => projectId)).toEqual(ids)
        expect(waited()).toBe(QUIT_WAIT_MS)
        local.flushAll()
        expect(waited()).toBe(2 * QUIT_WAIT_MS)
        busy.clear()
        expect(local.saveAll()).toEqual([])
      } finally {
        putBack()
      }
    })

    it('a save waits once for a file held for a moment, so nothing is said; while it lasts, the tries do not wait', async () => {
      vi.useFakeTimers()
      const { LAYOUT_SAVE_DELAY_MS } = await import('../../src/main/layout/store')
      const { SAVE_RETRY_MS } = await import('../../src/main/layout/save-retry')
      const busy = new Map([[file(PROJECT), 2]])
      const { local, waits, move, putBack } = await storeOnWindows(busy)
      const told: string[] = []
      local.onSaving(({ state }) => told.push(state))
      try {
        local.apply(PROJECT, note('n1'))
        vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS)
        expect(waits).toHaveLength(2)
        expect(told).toEqual([])

        busy.set(file(PROJECT), Infinity)
        waits.length = 0
        local.apply(PROJECT, { op: 'move', id: 'n1', x: 900, y: 0 })
        vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS + 3 * SAVE_RETRY_MS)
        expect(told).toEqual(['failed'])
        expect(waits).toHaveLength(move.MOVE_RETRIES)
      } finally {
        local.forget(PROJECT)
        putBack()
      }
    })
  })

  describe('told to the windows', () => {
    const savings = () => electron.sent.filter(({ channel }) => channel === `${IPC_CHANNEL_PREFIX}layout.saving`).map(({ payload }) => payload)
    /** The write of layout.json cannot succeed: a folder with a file in it stands in its place. */
    const block = (projectId: string = PROJECT) => {
      removeTestTree(layoutFile(projectId))
      mkdirSync(layoutFile(projectId))
      writeFileSync(join(layoutFile(projectId), 'in-the-way'), '')
    }

    it('layout.saving names the Project and the reason, without a path; a window opened later asks; the save is told too', async () => {
      await applied(note('n1'))
      block()
      vi.useFakeTimers()
      const { SAVE_RETRY_MS } = await import('../../src/main/layout/save-retry')
      store.flush(PROJECT)
      expect(savings()).toEqual([{ projectId: PROJECT, state: 'failed', name: 'demo', reason: expect.any(String) }])
      expect(JSON.stringify(savings())).not.toContain('layout.json')
      expect(JSON.stringify(savings())).not.toContain('worfy-layout-')
      expect(await call('layout.unsaved')).toEqual({ ok: true, value: [expect.objectContaining({ projectId: PROJECT, name: 'demo' })] })

      // A try after a failed save does not go through the move that waits: main would stand still for it.
      const { moveWhenFree } = await import('../../src/main/storage/move')
      vi.mocked(moveWhenFree).mockClear()
      removeTestTree(layoutFile())
      vi.advanceTimersByTime(SAVE_RETRY_MS)
      expect(moveWhenFree).not.toHaveBeenCalled()
      expect(nodeOf(onDisk(), 'n1')).toBeDefined()
      expect(savings().at(-1)).toEqual({ projectId: PROJECT, state: 'saved', name: 'demo' })
      expect(await call('layout.unsaved')).toEqual({ ok: true, value: [] })
    })

    it('a quit writes the change that still waits, asks with the name of the Project when that fails, and asks nothing once it is written (worfy-polish ticket 472)', async () => {
      const { saveCanvases, unsavedCanvases } = await import('../../src/main/layout/unsaved')
      const { QuitGrace } = await import('../../src/main/quit-grace')
      const steps: string[] = []
      const grace = new QuitGrace({
        depart: () => void steps.push('depart'),
        halt: () => Promise.resolve(),
        record: () => Promise.resolve(),
        calls: { open: () => [], observe: () => () => undefined },
        unsaved: saveCanvases,
        show: () => undefined,
        quit: () => void steps.push('quit'),
      })
      await applied(note('n1'))
      block()
      // Not tried yet, so nothing is known to have failed.
      expect(unsavedCanvases()).toEqual([])
      grace.beforeQuit({ preventDefault: () => undefined })
      expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: [{ projectId: PROJECT, name: 'demo', reason: expect.any(String) }] })
      expect(JSON.stringify(grace.view)).not.toContain('layout.json')
      expect(unsavedCanvases()).toHaveLength(1)
      grace.answer(false)
      expect(steps).toEqual([])

      removeTestTree(layoutFile())
      grace.beforeQuit({ preventDefault: () => undefined })
      expect(grace.asking).toBe(false)
      expect(steps).toEqual(['depart'])
      expect(nodeOf(onDisk(), 'n1')).toBeDefined()
    })

    it('a version that cannot write a Canvas is rolled back once the person agrees to the loss (worfy-polish ticket 472)', async () => {
      const { saveCanvases, unsavedCanvases } = await import('../../src/main/layout/unsaved')
      const { QuitGrace } = await import('../../src/main/quit-grace')
      const { IdleWatch } = await import('../../src/main/update/idle')
      const { helperScript, previousPaths, Restarts } = await import('../../src/main/update/restart')
      const dir = join(scratch, 'update')
      const target = join(scratch, 'Applications', process.platform === 'win32' ? 'worfy-stable' : 'worfy-stable.app')
      assertTemporaryStableCopy(target)
      const previous = previousPaths(process.platform, target)
      mkdirSync(previous.copy, { recursive: true })
      writeFileSync(previous.metadata, JSON.stringify({ commit: 'c'.repeat(40) }))
      mkdirSync(dirname(helperScript(dir)), { recursive: true })
      writeFileSync(helperScript(dir), '// stands in for scripts/install-stable.mjs; never run by this test\n')
      const grace = new QuitGrace({
        depart: () => undefined,
        halt: () => Promise.resolve(),
        record: () => Promise.resolve(),
        calls: { open: () => [], observe: () => () => undefined },
        unsaved: saveCanvases,
        show: () => undefined,
        quit: () => undefined,
      })
      const spawned: string[][] = []
      const restarts = new Restarts({
        dir,
        stateFile: () => join(dir, 'state.json'),
        target: () => target,
        pid: 4242,
        env: () => Promise.resolve({ PATH: dirname(findScriptNode(process.env)), PATHEXT: '.COM;.EXE;.BAT;.CMD' }),
        running: () => ({ commit: 'a'.repeat(40), version: '0.5.0+aaaaaaa' }),
        idle: new IdleWatch({
          sources: { sessions: () => [], autopilot: () => [], unsaved: unsavedCanvases, saveCanvases: () => void saveCanvases(), asking: () => grace.asking },
          observe: () => () => undefined,
        }),
        client: { compare: () => Promise.reject(new Error('a roll back asks GitHub nothing')) },
        mayLose: (action) => grace.mayLeave(action),
        quit: () => undefined,
        spawn: (_file, args) => {
          spawned.push([...args])
          return { pid: 777, on: () => undefined, unref: () => undefined }
        },
      })
      await applied(note('n1'))
      block()
      const answered = restarts.rollback(() => Promise.resolve(true))
      await vi.waitFor(() => expect(grace.view).toEqual({ stage: 'asking', action: 'rollback', canvases: [{ projectId: PROJECT, name: 'demo', reason: expect.any(String) }] }))
      expect(spawned).toEqual([])
      grace.answer(true)
      expect(await answered).toEqual({ outcome: 'quitting' })
      expect(spawned).toHaveLength(1)
      expect(spawned[0]).toContain('--rollback')
    })

    it('a Project that left the list is not named among the Canvases that are not saved (worfy-polish ticket 472)', async () => {
      const { saveCanvases, unsavedCanvases } = await import('../../src/main/layout/unsaved')
      const { projectStore } = await import('../../src/main/projects/store')
      await applied(note('n1'))
      block()
      expect(saveCanvases()).toEqual([{ projectId: PROJECT, name: 'demo', reason: expect.any(String) }])
      const find = vi.spyOn(projectStore(), 'find').mockReturnValue(undefined)
      try {
        // The store still holds the failed write; only the list has no name for it any more.
        expect(store.unsaved()).toHaveLength(1)
        expect(unsavedCanvases()).toEqual([])
        expect(saveCanvases()).toEqual([])
      } finally {
        find.mockRestore()
      }
    })

    it('projects.remove is refused with the reason while the Layout cannot be written; the Project and its Canvas stay', async () => {
      await start({ projects: true })
      await applied(note('n1'))
      block()
      const refused = await call('projects.remove', { id: PROJECT })
      expect(refused).toEqual({ ok: false, error: expect.stringContaining('The Canvas of the Project could not be saved: ') })
      expect(JSON.stringify(refused)).not.toContain('layout.json')
      expect(nodeOf((await value('layout.get', { projectId: PROJECT })).layout, 'n1')).toBeDefined()

      // The disk is back: the removal writes the Canvas and goes through.
      removeTestTree(layoutFile())
      expect(await call('projects.remove', { id: PROJECT })).toMatchObject({ ok: true, value: { projects: [] } })
      expect(nodeOf(onDisk(), 'n1')).toBeDefined()
    })

    it('projects.remove with loseCanvas removes the Project all the same: the failure is over in the windows, and nothing is tried again', async () => {
      await start({ projects: true })
      await applied(note('n1'))
      block()
      expect(await call('projects.remove', { id: PROJECT })).toMatchObject({ ok: false })
      vi.useFakeTimers()
      const { SAVE_RETRY_MAX_MS } = await import('../../src/main/layout/save-retry')
      const removed = call('projects.remove', { id: PROJECT, loseCanvas: true })
      expect(await removed).toMatchObject({ ok: true, value: { projects: [] } })
      expect(savings().at(-1)).toEqual({ projectId: PROJECT, state: 'dropped' })
      removeTestTree(layoutFile())
      vi.advanceTimersByTime(2 * SAVE_RETRY_MAX_MS)
      expect(existsSync(layoutFile())).toBe(false)
    })
  })
})

describe('layout store: Nodes never overlap (ADR-0038)', () => {
  const OLD = new Date('2026-10-01T00:00:00Z')
  const CARD = { x: 0, y: 0, w: 300, h: 200 }

  /** A Card at (0, 0), a Node pinned to the screen and a hidden Node over it: neither of the last two takes part. */
  async function fixture(): Promise<{ pinned: unknown; hidden: unknown }> {
    await applied(card('card', CARD.x, CARD.y))
    await applied(note('pinned', { x: 50, y: 50, pinned: true }))
    const { layout } = await applied(note('hidden', { x: 40, y: 40, hidden: true }))
    return { pinned: nodeOf(layout, 'pinned'), hidden: nodeOf(layout, 'hidden') }
  }

  /** After the operation: no two Nodes on the plane closer than the gap, the Card where it was, the pinned and hidden Nodes untouched. */
  function expectClear(layout: Layout, untouched: { pinned: unknown; hidden: unknown }): void {
    expect(crowded(layout)).toEqual([])
    expect(nodeOf(layout, 'card')).toMatchObject(CARD)
    expect(nodeOf(layout, 'pinned')).toEqual(untouched.pinned)
    expect(nodeOf(layout, 'hidden')).toEqual(untouched.hidden)
  }

  it('a move of a Note onto a Card puts the Note on the nearest free place, at least 16 px off the Card, and the Card stays', async () => {
    await applied(card('card', 0, 0))
    await applied(note('note', { x: 1000, y: 0 }))
    const { layout } = await applied({ op: 'move', id: 'note', x: 40, y: 40 })
    expect(crowded(layout)).toEqual([])
    expect(nodeOf(layout, 'card')).toMatchObject({ x: 0, y: 0, w: 300, h: 200 })
    // The same place the shared function gives for the same input (test/unit/free-place.test.ts).
    expect(nodeOf(layout, 'note')).toMatchObject({ x: 40, y: 216 })
    expect(nodeOf(layout, 'note')).toMatchObject(freePlace({ x: 40, y: 40, w: 220, h: 120 }, [CARD]))
  })

  it('create onto the Card', async () => {
    const untouched = await fixture()
    const { layout } = await applied(note('new', { x: 40, y: 40 }))
    expectClear(layout, untouched)
    expect(nodeOf(layout, 'new')).toMatchObject({ x: 40, y: 216 })
  })

  it('move onto the Card', async () => {
    const untouched = await fixture()
    await applied(note('note', { x: 1000, y: 0 }))
    const { layout } = await applied({ op: 'move', id: 'note', x: 40, y: 40 })
    expectClear(layout, untouched)
  })

  it('resize into the Card on the right stops the right edge 16 px short of it; the left edge stays', async () => {
    const untouched = await fixture()
    await applied(note('note', { x: -400, y: 0, w: 200, h: 120 }))
    const { layout } = await applied({ op: 'resize', id: 'note', w: 900, h: 120 })
    expectClear(layout, untouched)
    expect(nodeOf(layout, 'note')).toMatchObject({ x: -400, y: 0, w: 400 - GAP, h: 120 })
  })

  it('resize into the Card on the left stops the left edge 16 px short of it; the right edge stays', async () => {
    const untouched = await fixture()
    await applied(note('note', { x: 400, y: 0, w: 200, h: 120 }))
    // Dragged by the left edge: x moves with it.
    const { layout } = await applied({ op: 'resize', id: 'note', x: 100, y: 0, w: 500, h: 120 })
    expectClear(layout, untouched)
    expect(nodeOf(layout, 'note')).toMatchObject({ x: 300 + GAP, y: 0, w: 600 - 300 - GAP, h: 120 })
  })

  it('hide with hidden: false of a Node hidden over the Card', async () => {
    const untouched = await fixture()
    await applied(note('note', { x: 40, y: 40, hidden: true }))
    const { layout } = await applied({ op: 'hide', id: 'note', hidden: false })
    expectClear(layout, untouched)
    expect(nodeOf(layout, 'note')).toMatchObject({ hidden: false, x: 40, y: 216 })
  })

  it('pin with pinned: false onto the Card', async () => {
    const untouched = await fixture()
    await applied(note('note', { x: 600, y: 600, pinned: true }))
    const { layout } = await applied({ op: 'pin', id: 'note', pinned: false, x: 40, y: 40, w: 220, h: 120 })
    expectClear(layout, untouched)
    expect(nodeOf(layout, 'note')).toMatchObject({ pinned: false, x: 40, y: 216 })
  })

  it('moveMany onto the Card shifts the whole group and keeps the Nodes where they are to each other', async () => {
    const untouched = await fixture()
    await applied(note('a', { x: 1000, y: 0 }))
    await applied(note('b', { x: 1240, y: 0 }))
    const { layout } = await applied({ op: 'moveMany', moves: [{ id: 'a', x: 40, y: 40 }, { id: 'b', x: 280, y: 40 }] })
    expectClear(layout, untouched)
    const a = nodeOf(layout, 'a')!
    const b = nodeOf(layout, 'b')!
    expect([b.x - a.x, b.y - a.y]).toEqual([240, 0])
    expect(a).toMatchObject({ x: 40 + freeShift([{ x: 40, y: 40, w: 220, h: 120 }, { x: 280, y: 40, w: 220, h: 120 }], [CARD]).dx })
  })

  it('moveMany of two neighbours by +100 px on x puts them exactly 100 px further, though the first lands where the second was', async () => {
    await applied(note('a', { x: 0, y: 0 }))
    await applied(note('b', { x: 240, y: 0 }))
    const { layout } = await applied({ op: 'moveMany', moves: [{ id: 'a', x: 100, y: 0 }, { id: 'b', x: 340, y: 0 }] })
    expect(nodeOf(layout, 'a')).toMatchObject({ x: 100, y: 0 })
    expect(nodeOf(layout, 'b')).toMatchObject({ x: 340, y: 0 })
  })

  it('moveMany is refused for a pinned Node, a missing Node and a Node named twice, and changes nothing', async () => {
    await applied(note('a', { x: 0, y: 0 }))
    await applied(note('p', { x: 500, y: 0, pinned: true }))
    const before = store.get(PROJECT).layout
    expect(await apply({ op: 'moveMany', moves: [{ id: 'a', x: 1, y: 1 }, { id: 'p', x: 2, y: 2 }] })).toMatchObject({ ok: false, error: expect.stringContaining('pinned') })
    expect(await apply({ op: 'moveMany', moves: [{ id: 'a', x: 1, y: 1 }, { id: 'gone', x: 2, y: 2 }] })).toMatchObject({ ok: false, error: expect.stringContaining('gone') })
    expect(await apply({ op: 'moveMany', moves: [{ id: 'a', x: 1, y: 1 }, { id: 'a', x: 2, y: 2 }] })).toMatchObject({ ok: false })
    expect(await apply({ op: 'moveMany', moves: [] })).toMatchObject({ ok: false })
    expect(store.get(PROJECT).layout).toEqual(before)
  })

  it('patchData and tag do not move a Node', async () => {
    await applied(card('card', 0, 0))
    await applied(note('note', { x: 400, y: 0 }))
    const before = nodeOf(store.get(PROJECT).layout, 'note')
    await applied({ op: 'patchData', id: 'note', data: { text: 'x' } })
    const { layout } = await applied({ op: 'tag', id: 'note', add: ['t'] })
    expect(nodeOf(layout, 'note')).toMatchObject({ x: before!.x, y: before!.y })
  })

  it('the HANDOFF Node shown again when HANDOFF.md comes back goes to a free place; the Orchestrator at (40, 40) stays', async () => {
    const base = { hidden: false, locked: true, pinned: false, tags: [] }
    writeFileSync(
      layoutFile(),
      JSON.stringify({
        nodes: [
          { id: 'orch', kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, ...base, data: {} },
          { id: 'handoff', kind: 'handoff', x: 40, y: 40, w: 360, h: 320, ...base, hidden: true, data: { missing: true } },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    )
    await start()
    const { syncHandoffNode } = await import('../../src/main/ipc/docs')
    syncHandoffNode(PROJECT, true)
    const { layout } = store.get(PROJECT)
    expect(nodeOf(layout, 'orch')).toMatchObject({ x: 40, y: 40 })
    expect(nodeOf(layout, 'handoff')).toMatchObject({ hidden: false, data: { missing: false } })
    expect(crowded(layout)).toEqual([])
  })

  it('reading a saved Layout moves B (created later) off A to the nearest free place, A stays, one log line names B, from and to; a second read writes nothing; nothing is broadcast', async () => {
    const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }
    writeFileSync(
      layoutFile(),
      JSON.stringify({
        nodes: [
          { id: 'A', kind: 'card', x: 0, y: 0, w: 300, h: 200, ...base },
          { id: 'B', kind: 'note', x: 40, y: 40, w: 220, h: 120, ...base },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    )
    utimesSync(layoutFile(), OLD, OLD)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const state = await value('layout.get', { projectId: PROJECT })
      expect(state.revision).toBe(0)
      expect(nodeOf(state.layout, 'A')).toMatchObject({ x: 0, y: 0 })
      expect(nodeOf(state.layout, 'B')).toMatchObject({ x: 40, y: 216 })
      expect(info.mock.calls.map((args) => String(args[0]))).toEqual([`[layout] ${PROJECT}: moved Node B from (40, 40) to (40, 216) off the Nodes created before it; Nodes never overlap (ADR-0038)`])
      expect(onDisk()).toEqual(state.layout)
      expect(statSync(layoutFile()).mtimeMs).toBeGreaterThan(OLD.getTime())
      // Not an operation: nothing broadcast, so nothing reaches the renderer's ⌘Z history.
      expect(electron.sent).toEqual([])

      utimesSync(layoutFile(), OLD, OLD)
      info.mockClear()
      await start()
      expect((await value('layout.get', { projectId: PROJECT })).layout).toEqual(state.layout)
      store.flushAll()
      expect(statSync(layoutFile()).mtimeMs).toBe(OLD.getTime())
      expect(info).not.toHaveBeenCalled()
    } finally {
      info.mockRestore()
    }
  })

  it('correcting one operation and reading a Layout of 500 Nodes take less than 1 s together', async () => {
    const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }
    // 500 Nodes on a grid, every tenth one dropped onto its neighbour.
    const nodes = Array.from({ length: 500 }, (_, index) => {
      const column = index % 25
      const row = Math.floor(index / 25)
      const onNeighbour = index % 10 === 9
      return { id: `n${index}`, kind: 'note', x: column * 260 - (onNeighbour ? 200 : 0), y: row * 160 + (onNeighbour ? 30 : 0), w: 220, h: 120, ...base }
    })
    writeFileSync(layoutFile(), JSON.stringify({ nodes, viewport: { x: 0, y: 0, zoom: 1 } }))
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const started = performance.now()
      const read = store.get(PROJECT)
      const readMs = performance.now() - started
      const moveStarted = performance.now()
      const { layout } = store.apply(PROJECT, { op: 'move', id: 'n0', x: 3000, y: 1500 })
      const moveMs = performance.now() - moveStarted
      console.log(`[perf] 500 Nodes: read with overlap removal ${readMs.toFixed(1)} ms (${info.mock.calls.length} moved), one corrected move ${moveMs.toFixed(1)} ms`)
      // Only the 50 dropped Nodes: a moved Node keeps clear of the later ones too.
      expect(info.mock.calls.length).toBe(50)
      expect(crowded(read.layout)).toEqual([])
      expect(crowded(layout)).toEqual([])
      expect(readMs + moveMs).toBeLessThan(1000)
    } finally {
      info.mockRestore()
    }
  })
})

// worfy-link ticket 07: a change carries the screen that sent it, so a screen's ⌘Z can tell its own
// changes from another screen's (src/renderer/canvas/history.ts).
describe('layout store: the screen a change comes from', () => {
  const SCREEN = 'screen-a'
  const changed = () => electron.sent.filter((message) => message.channel === `${IPC_CHANNEL_PREFIX}layout.changed`).map((message) => message.payload as LayoutChange)

  it('apply with a screen puts it into the LayoutChange; without one the screen is null', async () => {
    const changes: LayoutChange[] = []
    store.onChange((change) => changes.push(change))
    await applied(note('n1'))
    await value('layout.apply', { projectId: PROJECT, op: { op: 'move', id: 'n1', x: 400, y: 0 }, screen: SCREEN })
    store.apply(PROJECT, { op: 'move', id: 'n1', x: 800, y: 0 })
    expect(changes.map(({ screen, op, revision }) => ({ screen, op: op.op, revision }))).toEqual([
      { screen: null, op: 'create', revision: 1 },
      { screen: SCREEN, op: 'move', revision: 2 },
      { screen: null, op: 'move', revision: 3 },
    ])
  })

  it('layout.changed carries the screen and the operation', async () => {
    await applied(note('n1'))
    await value('layout.apply', { projectId: PROJECT, op: { op: 'tag', id: 'n1', add: ['x'] }, screen: SCREEN })
    const [created, tagged] = changed()
    expect(created).toMatchObject({ projectId: PROJECT, revision: 1, screen: null, op: { op: 'create', node: { id: 'n1', kind: 'note' } } })
    expect(tagged).toMatchObject({ projectId: PROJECT, revision: 2, screen: SCREEN, op: { op: 'tag', id: 'n1', add: ['x'], remove: [] } })
    expect(tagged?.layout).toEqual(store.get(PROJECT).layout)
  })

  it('an invalid screen is refused and changes nothing', async () => {
    await applied(note('n1'))
    for (const screen of ['', 'x'.repeat(101), 7]) {
      expect(await call('layout.apply', { projectId: PROJECT, op: { op: 'move', id: 'n1', x: 1, y: 1 }, screen })).toMatchObject({ ok: false })
    }
    expect(store.get(PROJECT).revision).toBe(1)
  })

  it('trash.put and trash.restore with a screen give a layout.changed with it; without one, null', async () => {
    await start({ trash: true })
    await applied(note('n1'))
    await applied(note('n2', { x: 400 }))
    electron.sent.length = 0
    const put = await call('trash.put', { projectId: PROJECT, nodeId: 'n1', screen: SCREEN })
    expect(put.ok).toBe(true)
    const label = (put as { value: { label: string } }).value.label
    expect(await call('trash.restore', { projectId: PROJECT, label, screen: SCREEN })).toMatchObject({ ok: true })
    expect(await call('trash.put', { projectId: PROJECT, nodeId: 'n2' })).toMatchObject({ ok: true })
    expect(changed().map(({ screen, op }) => ({ screen, op: op.op }))).toEqual([
      { screen: SCREEN, op: 'remove' },
      { screen: SCREEN, op: 'create' },
      { screen: null, op: 'remove' },
    ])
  })
})

describe('layout store: a Session’s Browsers are asked for unsaved changes before it leaves (ADR-0078, Amendments 2026-10-22)', () => {
  const session = { op: 'create', node: { id: 'session:a', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 'a', origin: 'external', source: 'terminal', cwd: '/p' } } } as LayoutOpInput
  const browser = (id: string, x: number) => ({ op: 'create', node: { id, kind: 'browser', x, y: 600, w: 640, h: 440, data: { profile: 'p', openedBy: 'a' } } }) as LayoutOpInput
  /** The Browsers whose page answered that it has a beforeunload handler. */
  let unsaved: Set<string>
  let asked: string[][]

  beforeEach(async () => {
    await start({ trash: true })
    await applied(session)
    await applied(browser('a1', 0))
    await applied(browser('a2', 1000))
    unsaved = new Set()
    asked = []
    // As src/main/browser/live.ts answers: a page is asked over CDP, which takes a moment; the
    // user typed into a1, and nobody asked it before.
    store.setBrowserKeeper(
      (_projectId, nodeId) => unsaved.has(nodeId),
      async (_projectId, nodeIds) => {
        asked.push([...nodeIds])
        await new Promise((resolve) => setTimeout(resolve, 5))
        if (nodeIds.includes('a1')) unsaved.add('a1')
      },
    )
  })

  it('layout.apply of a Hide asks the pages first: a page never asked before keeps its Browser', async () => {
    const after = await applied({ op: 'hide', id: 'session:a', hidden: true })
    expect(asked).toEqual([['a1', 'a2']])
    expect(nodeOf(after.layout, 'a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf(after.layout, 'a2')).toBeUndefined()
  })

  it('layout.apply of a Remove asks first too; an operation that takes no Session off the Canvas asks nothing', async () => {
    await applied({ op: 'move', id: 'session:a', x: 0, y: 200 })
    await applied({ op: 'hide', id: 'a2', hidden: true })
    expect(asked).toEqual([])
    const after = await applied({ op: 'remove', id: 'session:a' })
    expect(asked).toEqual([['a1', 'a2']])
    expect(nodeOf(after.layout, 'a1')).toBeDefined()
  })

  it('trash.put of the Session Node asks first; its `keep` leaves the Browsers it names whatever the pages say', async () => {
    expect(await call('trash.put', { projectId: PROJECT, nodeId: 'session:a' })).toMatchObject({ ok: true })
    expect(asked).toEqual([['a1', 'a2']])
    const { layout } = store.get(PROJECT)
    expect(nodeOf(layout, 'a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf(layout, 'a2')).toBeUndefined()
  })

  it('trash.put hands its `keep` on to the Layout: the Browsers it names stay with the user though no page holds changes', async () => {
    store.setBrowserKeeper(() => false)
    expect(await call('trash.put', { projectId: PROJECT, nodeId: 'session:a', keep: ['a2'] })).toMatchObject({ ok: true })
    const { layout } = store.get(PROJECT)
    expect(nodeOf(layout, 'a1')).toBeUndefined()
    expect(nodeOf(layout, 'a2')?.data).not.toHaveProperty('openedBy')
  })

  it('a `keep` of a Hide leaves its Browsers with the user though no page holds changes (the ⇧⌘Z of a step that kept them)', async () => {
    store.setBrowserKeeper(() => false)
    const after = await applied({ op: 'hide', id: 'session:a', hidden: true, keep: ['a2'] })
    expect(nodeOf(after.layout, 'a1')).toBeUndefined()
    expect(nodeOf(after.layout, 'a2')?.data).not.toHaveProperty('openedBy')
  })
})
