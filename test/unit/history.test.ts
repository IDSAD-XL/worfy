// Undo and redo of the Layout (src/renderer/canvas/history.ts, ticket 30) against main's own Layout
// store: every operation and every inverse goes through LayoutStore.apply, the code that applies
// them in the app, so an inverse that main would read differently fails here.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ANSWER_WAIT_MS, applyRecorded, browsersBack, deleteToTrash, grouped, History, historyOf, HISTORY_DEPTH, inverseOf, named, resetHistories, trashReason, trashRecorded, type Group, type LayoutChannel, type Send, type StepOutcome, type TrashClient } from '../../src/renderer/canvas/history'
import { resetToasts, TOAST_MS, toasts } from '../../src/renderer/toast/toasts'
import { screenId } from '../../src/renderer/canvas/screen'
import { carryBrowsers, nodePutBack } from '../../src/main/browser/carry'
import { LayoutStore, type LayoutChange } from '../../src/main/layout/store'
import { handlerFailure, type WorfyBridge } from '../../src/shared/ipc/channels'
import type { TrashEntry } from '../../src/shared/ipc/trash'
import { layoutNodeSchema, layoutOpSchema, type Layout, type LayoutNode, type LayoutOpInput, type LayoutState } from '../../src/shared/layout/types'

const PROJECT = 'demo-0a1b2c3d'

let store: LayoutStore
let sent: LayoutOpInput[]

/** main as the renderer reaches it: applies the operation, answers with the refusal text. */
const send: Send = (op) => {
  sent.push(op)
  try {
    store.apply(PROJECT, op)
    return Promise.resolve(undefined)
  } catch (error) {
    return Promise.resolve(error instanceof Error ? error.message : String(error))
  }
}

const layout = () => store.get(PROJECT).layout
const nodeOf = (id: string): LayoutNode | undefined => layout().nodes.find((node) => node.id === id)
/** What the Canvas sends through: main, and the Layout as main has it now. */
const channel: LayoutChannel = { send: (op) => send(op), layout: () => layout() }
/** An operation the user makes on the Canvas: recorded against the Layout as it was just before. */
const user = (op: LayoutOpInput, group?: Group) => applyRecorded(PROJECT, op, channel, group)
/** An operation an agent makes through the canvas MCP tools: main applies it directly. */
const agent = (op: LayoutOpInput) => store.apply(PROJECT, op)
const history = () => historyOf(PROJECT)
const layoutNodeOf = (fields: Partial<LayoutNode> & { id: string; kind: string }): LayoutNode => layoutNodeSchema.parse({ x: 0, y: 0, w: 220, h: 120, ...fields })
const note = (id: string, extra: Partial<LayoutNode> = {}) => store.apply(PROJECT, { op: 'create', node: { id, kind: 'note', x: 0, y: 0, w: 220, h: 120, data: { text: id }, ...extra } })

/** The toast of a skipped ⌘Z or ⇧⌘Z, undefined when none is up. */
const skippedToast = () => toasts.getState().toasts.find((toast) => toast.testId === 'undo-skipped')

/** The text of the toast of a refused ⌘Z or ⇧⌘Z, undefined when none is up. */
const refusedText = () => toasts.getState().toasts.find((toast) => toast.testId === 'undo-refused')?.text

beforeEach(() => {
  resetHistories()
  resetToasts()
  sent = []
  store = new LayoutStore(() => '/nonexistent/worfy-history-test', { write: () => undefined, delayMs: 60_000 })
})

describe('history: the stack', () => {
  it('a move is undone by ⌘Z and done again by ⇧⌘Z', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 300, y: 200 })
    expect(nodeOf('a')).toMatchObject({ x: 300, y: 200 })

    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
    expect(await history().redo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 300, y: 200 })
    expect(history().canRedo).toBe(false)
  })

  it(`keeps ${HISTORY_DEPTH} steps: after 41 moves the oldest is not undone`, async () => {
    expect(HISTORY_DEPTH).toBe(40)
    note('a')
    for (let n = 1; n <= 41; n++) await user({ op: 'move', id: 'a', x: n * 10, y: 0 })
    expect(history().size).toBe(40)

    for (let n = 0; n < 40; n++) expect(await history().undo()).toBe(true)
    // Back to where the first move put it, not to where it was before that.
    expect(nodeOf('a')).toMatchObject({ x: 10, y: 0 })
    expect(await history().undo()).toBe(false)
    expect(nodeOf('a')).toMatchObject({ x: 10, y: 0 })
  })

  it('a new step clears what could be redone', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 1, y: 1 })
    await history().undo()
    expect(history().canRedo).toBe(true)
    await user({ op: 'move', id: 'a', x: 2, y: 2 })
    expect(history().canRedo).toBe(false)
    expect(await history().redo()).toBe(false)
  })

  it('undo and redo asked for at once run one after another, in order', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 1, y: 0 })
    await user({ op: 'move', id: 'a', x: 2, y: 0 })
    const results = await Promise.all([history().undo(), history().undo(), history().redo()])
    expect(results).toEqual([true, true, true])
    expect(nodeOf('a')).toMatchObject({ x: 1, y: 0 })
  })

  it('a step whose inverse main refuses is dropped, and the next undo reaches the step before it', async () => {
    note('a')
    note('b')
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    await user({ op: 'move', id: 'b', x: 70, y: 70 })
    agent({ op: 'remove', id: 'b' })
    expect(await history().undo()).toBe(false)
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', projectId: PROJECT, text: 'Undo did not finish: the Nodes it changed are no longer on the Canvas' }])
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
  })

  it('a redo main refuses says so with the reason', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    expect(await history().undo()).toBe(true)
    expect(refusedText()).toBeUndefined()
    agent({ op: 'remove', id: 'a' })
    expect(await history().redo()).toBe(false)
    expect(refusedText()).toBe('Redo did not finish: the Nodes it changed are no longer on the Canvas')
  })

  it('an undo asked for before main answered the last change waits for it and undoes that change, not the one before (worfy-polish ticket 536)', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    let answer: () => void = () => undefined
    const slow: Send = (op) => new Promise((resolve) => (answer = () => resolve(send(op))))
    let first = true
    const change = applyRecorded(PROJECT, { op: 'move', id: 'a', x: 90, y: 90 }, { ...channel, send: (op) => (first ? ((first = false), slow(op)) : send(op)) })
    const undone = history().undo()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
    answer()
    expect(await undone).toBe(true)
    await change
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
    expect(history().size).toBe(1)
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
  })

  it('so does an undo asked for while a deletion to the Trash waits (worfy-polish ticket 536)', async () => {
    note('a')
    note('b', { x: 600 })
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    let answer: () => void = () => undefined
    const node = nodeOf('b')!
    const trash: TrashClient = {
      put: () =>
        new Promise((resolve) => {
          answer = () => {
            agent({ op: 'remove', id: 'b' })
            resolve({ ok: true, value: { label: '1-00000000', trashedAt: 1, nodeId: 'b', kind: 'note', title: 'b', hasFiles: false } })
          }
        }),
      restore: () => {
        agent({ op: 'create', node })
        return Promise.resolve({ ok: true, value: { label: '1-00000000', trashedAt: 1, nodeId: 'b', kind: 'note', title: 'b', hasFiles: false } })
      },
    }
    const gone = trashRecorded(PROJECT, 'b', trash)
    const undone = history().undo()
    await new Promise((resolve) => setTimeout(resolve, 0))
    answer()
    expect([await gone, await undone]).toEqual([undefined, true])
    expect(nodeOf('b')).toBeDefined()
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
  })

  it('a change made after the undo was asked for does not hold it (worfy-polish ticket 536)', async () => {
    note('a')
    note('b', { x: 600 })
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const undone = history().undo()
    const later = applyRecorded(PROJECT, { op: 'move', id: 'b', x: 900, y: 0 }, { ...channel, send: async (op) => (await waiting, send(op)) })
    expect(await undone).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
    release()
    await later
    expect(nodeOf('b')).toMatchObject({ x: 900 })
  })

  it('an undo asked for while a gesture of several Nodes waits, its first Node refused, waits for the whole gesture (worfy-polish ticket 536)', async () => {
    for (const [index, id] of ['a', 'b', 'c'].entries()) note(id, { x: index * 600 })
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    const answers: (() => void)[] = []
    const entry = { label: '1-00000000', trashedAt: 1, nodeId: 'c', kind: 'note', title: 'c', hasFiles: false }
    const gone = nodeOf('c')!
    const trash: TrashClient = {
      put: (_projectId, nodeId) =>
        new Promise((resolve) =>
          answers.push(() => {
            if (nodeId === 'b') return resolve({ ok: false, error: 'the disk is full' })
            agent({ op: 'remove', id: nodeId })
            resolve({ ok: true, value: entry })
          }),
        ),
      restore: () => {
        agent({ op: 'create', node: gone })
        return Promise.resolve({ ok: true, value: entry })
      },
    }
    const removed = deleteToTrash(PROJECT, [nodeOf('b')!, nodeOf('c')!], trash)
    const undone = history().undo()
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]!()
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    // The refusal of the first has left the step of the move alone.
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
    answers[1]!()
    expect(await removed).toEqual(['the disk is full'])
    expect(await undone).toBe(true)
    expect(nodeOf('c')).toBeDefined()
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
  })

  it('an undo waits a few seconds for main and then undoes nothing and says why; the presses after it wait no longer (worfy-polish ticket 536)', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => void vi.restoreAllMocks())
    note('a')
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    let answer: () => void = () => undefined
    let first = true
    const slow: Send = (op) => new Promise((resolve) => (answer = () => resolve(send(op))))
    const change = applyRecorded(PROJECT, { op: 'move', id: 'a', x: 90, y: 90 }, { ...channel, send: (op) => (first ? ((first = false), slow(op)) : send(op)) })
    const outcomes: StepOutcome[] = []
    for (let press = 0; press < 3; press += 1) void history().undo().then((outcome) => outcomes.push(outcome))
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 1)
    expect(outcomes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(outcomes).toEqual([false, false, false])
    expect(refusedText()).toBe('Undo did not finish: the last change is not saved yet')
    // Neither the change that waits nor the one before it is touched, and both can be undone once main has answered.
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
    expect(history().size).toBe(1)
    answer()
    await change
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 50, y: 50 })
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
  })

  it('a change that fails altogether does not hold the undo', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 50, y: 50 })
    const lost = applyRecorded(PROJECT, { op: 'move', id: 'a', x: 90, y: 90 }, { ...channel, send: () => Promise.reject(new Error('the connection is gone')) })
    const undone = history().undo()
    await expect(lost).rejects.toThrow('the connection is gone')
    expect(await undone).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
  })

  it("main's refusal for a Node no longer in the Layout says so in a sentence of its own (worfy-polish ticket 536)", () => {
    note('a', { data: { text: 'Buy milk' } })
    const words = (id: string): string => named(`The Layout has no Node with id ${id}`, { op: 'hide', id, hidden: true }, layout(), channel)
    expect(words('gone')).toBe('The Node is no longer on the Canvas')
    // The window has not heard yet that it went.
    expect(words('a')).toBe('“Buy milk” is no longer on the Canvas')
  })

  it('the history of one Project is not the history of another', async () => {
    note('a')
    await user({ op: 'move', id: 'a', x: 5, y: 5 })
    expect(historyOf('other-project').canUndo).toBe(false)
    expect(history().canUndo).toBe(true)
  })

  it('a refused operation is not recorded', async () => {
    note('locked', { locked: true })
    expect(await user({ op: 'remove', id: 'locked' })).toMatch(/locked/)
    expect(history().canUndo).toBe(false)
  })
})

describe('history: inverse operations', () => {
  it('create, resize, hide, remove, tag and pin are each reverted exactly by their inverse', async () => {
    note('a', { tags: ['old'] })
    const original = nodeOf('a')

    await user({ op: 'create', node: { kind: 'note', x: 10, y: 10, w: 220, h: 120, data: { text: 'new' } } })
    const created = layout().nodes.find((node) => node.id !== 'a')
    expect(created).toBeDefined()
    await user({ op: 'resize', id: 'a', w: 400, h: 300, x: -20, y: -10 })
    await user({ op: 'hide', id: 'a', hidden: true })
    await user({ op: 'tag', id: 'a', add: ['new', 'old'], remove: ['old'] })
    await user({ op: 'pin', id: 'a', pinned: true, x: 12, y: 14, w: 200, h: 100 })
    expect(nodeOf('a')).toMatchObject({ w: 200, h: 100, x: 12, y: 14, hidden: true, pinned: true, tags: ['new'] })
    await user({ op: 'remove', id: 'a' })
    expect(nodeOf('a')).toBeUndefined()

    for (let n = 0; n < 5; n++) await history().undo()
    expect(nodeOf('a')).toEqual(original)
    await history().undo()
    expect(layout().nodes.map((node) => node.id)).toEqual(['a'])

    // Redo brings the created Node back under the same id, then the rest in order.
    for (let n = 0; n < 6; n++) expect(await history().redo()).toBe(true)
    expect(nodeOf(created!.id)).toEqual(created)
    expect(nodeOf('a')).toBeUndefined()
  })

  it('a removed Node comes back with every field it had', async () => {
    note('a', { x: 33, y: 44, tags: ['t'], data: { text: 'keep me', extra: 1 } })
    const before = nodeOf('a')
    await user({ op: 'remove', id: 'a' })
    await history().undo()
    expect(nodeOf('a')).toEqual(before)
  })

  it('a note text and a no-op hide are not steps, and the camera is not a Layout operation at all', () => {
    note('a')
    // The camera is each screen's own, outside the Layout and its history (worfy-link ticket 06).
    // @ts-expect-error -- setViewport is no longer a Layout operation
    expect(() => layoutOpSchema.parse({ op: 'setViewport', viewport: { x: 1, y: 2, zoom: 1 } } satisfies LayoutOpInput)).toThrow()
    expect(inverseOf(layout(), { op: 'patchData', id: 'a', data: { text: 'x' } })).toBeUndefined()
    expect(inverseOf(layout(), { op: 'hide', id: 'a', hidden: false })).toBeUndefined()
    expect(inverseOf(layout(), { op: 'move', id: 'missing', x: 1, y: 1 })).toBeUndefined()
  })

  // worfy-week ticket 08: the collapse button of an Epic frame is a step; a note's text still is not.
  it('a data patch asked to be recorded is a step: ⌘Z puts back the old value, and null for a key the Node did not have', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'epic:a', kind: 'epic-frame', x: 0, y: 0, w: 1, h: 1, locked: true, data: {} } })
    expect(inverseOf(layout(), { op: 'patchData', id: 'epic:a', data: { collapsed: true } }, { data: true })).toEqual({ op: 'patchData', id: 'epic:a', data: { collapsed: null } })
    // Without the option the same patch is no step, and a patch that changes nothing is none either.
    expect(inverseOf(layout(), { op: 'patchData', id: 'epic:a', data: { collapsed: true } })).toBeUndefined()
    expect(inverseOf(layout(), { op: 'patchData', id: 'missing', data: { collapsed: true } }, { data: true })).toBeUndefined()

    expect(await applyRecorded(PROJECT, { op: 'patchData', id: 'epic:a', data: { collapsed: true } }, channel, undefined, { data: true })).toBeUndefined()
    expect(await applyRecorded(PROJECT, { op: 'patchData', id: 'epic:a', data: { collapsed: false } }, channel, undefined, { data: true })).toBeUndefined()
    expect(inverseOf(layout(), { op: 'patchData', id: 'epic:a', data: { collapsed: false } }, { data: true })).toBeUndefined()
    expect(history().size).toBe(2)

    expect(await history().undo()).toBe(true)
    expect(nodeOf('epic:a')?.data).toEqual({ collapsed: true })
    expect(await history().undo()).toBe(true)
    expect(nodeOf('epic:a')?.data).toEqual({ collapsed: null })
    expect(await history().redo()).toBe(true)
    expect(nodeOf('epic:a')?.data).toEqual({ collapsed: true })
    expect(await history().redo()).toBe(true)
    expect(nodeOf('epic:a')?.data).toEqual({ collapsed: false })
  })

  it('a created note keeps the text typed into it through undo and redo', async () => {
    // Double click creates the note, the user types (patchData, not a step), clicks away, ⌘Z, ⇧⌘Z.
    await user({ op: 'create', node: { kind: 'note', x: 10, y: 10, w: 220, h: 120, data: { text: '' } } })
    const id = layout().nodes[0]!.id
    await user({ op: 'patchData', id, data: { text: 'important' } })
    expect(history().size).toBe(1)
    const typed = nodeOf(id)

    expect(await history().undo()).toBe(true)
    expect(nodeOf(id)).toBeUndefined()
    expect(await history().redo()).toBe(true)
    expect(nodeOf(id)).toEqual(typed)
    expect(nodeOf(id)?.data).toEqual({ text: 'important' })
  })

  it('a removed Node brought back and changed comes back changed after redo and undo', async () => {
    note('a', { data: { text: 'first' } })
    await user({ op: 'remove', id: 'a' })
    await history().undo()
    await user({ op: 'patchData', id: 'a', data: { text: 'second' } })
    expect(await history().redo()).toBe(true)
    expect(nodeOf('a')).toBeUndefined()
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')?.data).toEqual({ text: 'second' })
  })

  it('a create gets its id before it is sent, so its undo can name it', async () => {
    await user({ op: 'create', node: { kind: 'note', x: 0, y: 0, w: 220, h: 120 } })
    const first = sent[0]
    expect(first?.op === 'create' && typeof first.node.id === 'string' && first.node.id.length > 0).toBe(true)
  })
})

/** The parts of src/renderer/canvas/useLayout.ts this file uses. */
interface UseLayoutModule {
  acceptLayoutState(state: LayoutState): void
  /** What the renderer subscribes to `layout.changed`. */
  acceptLayoutChange(change: LayoutChange): void
  applyLayoutOp(projectId: string, op: LayoutOpInput): Promise<string | undefined>
  currentLayout(projectId: string): Layout | undefined
}
// useLayout.ts imports React, which tsconfig.test.node.json leaves out of this project's files, so
// it is loaded through a computed specifier and given the signatures used here.
const useLayoutModule = (): Promise<UseLayoutModule> => import(/* @vite-ignore */ ['..', '..', 'src', 'renderer', 'canvas', 'useLayout.ts'].join('/')) as Promise<UseLayoutModule>

describe('history: the undo of a Restore (review of PR #654)', () => {
  it('a pinned Node is archived again and not moved: its x and y are screen pixels', async () => {
    note('a', { pinned: true, x: 12, y: 14 })
    note('b', { x: 400 })
    agent({ op: 'archive', batch: 'b1', nodes: [{ id: 'a', rule: 'idle', at: 1_000 }, { id: 'b', rule: 'idle', at: 1_000 }] })
    expect(inverseOf(layout(), { op: 'restore', ids: ['a', 'b'] })).toEqual([
      { op: 'archive', batch: 'b1', nodes: [{ id: 'a', rule: 'idle', at: 1_000 }, { id: 'b', rule: 'idle', at: 1_000 }] },
      { op: 'move', id: 'b', x: 400, y: 0 },
    ])
    expect(inverseOf(layout(), { op: 'restore', ids: ['a'] })).toEqual([{ op: 'archive', batch: 'b1', nodes: [{ id: 'a', rule: 'idle', at: 1_000 }] }])

    await user({ op: 'restore', ids: ['a'] })
    sent = []
    expect(await history().undo()).toBe(true)
    expect(sent.map((op) => op.op)).toEqual(['archive'])
    expect(nodeOf('a')).toMatchObject({ pinned: true, x: 12, y: 14, archived: { batch: 'b1', at: 1_000 } })
  })

  it('stops at the first operation main refuses: nothing after it is sent', async () => {
    note('a')
    note('b', { x: 400 })
    agent({ op: 'archive', batch: 'b1', nodes: [{ id: 'a', rule: 'idle' }] })
    agent({ op: 'archive', batch: 'b2', nodes: [{ id: 'b', rule: 'idle' }] })
    await user({ op: 'restore', ids: ['a', 'b'] })
    // main refuses the archive of the first batch, whose Node is there.
    channel.send = (op) => (op.op === 'archive' && op.batch === 'b1' ? (sent.push(op), Promise.resolve('no')) : send(op))
    onTestFinished(() => void (channel.send = (op) => send(op)))
    sent = []
    await history().undo()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ op: 'archive', batch: 'b1' })
    expect(nodeOf('b')?.archived ?? null).toBeNull()
  })
})

describe('history: ⌘Z of Remove brings back the Node, not a second one of its Session (worfy-polish ticket 574)', () => {
  const session = (id: string, over: Partial<LayoutNode> = {}) =>
    store.apply(PROJECT, { op: 'create', node: { id, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 'a' }, ...over } })
  const ids = () => layout().nodes.map((node) => node.id)

  it.each<[string, () => void, string]>([
    ['on the Canvas', () => undefined, 'on the Canvas already'],
    ['hidden', () => agent({ op: 'hide', id: 'again', hidden: true }), 'that is hidden: show that one'],
    ['in the Archive', () => agent({ op: 'archive', batch: 'batch-1', nodes: [{ id: 'again', rule: 'idle' }] }), 'in the Archive: restore that one'],
  ])('its Session has got another Node since, %s: none comes back, and the toast says where that one is', async (_, goes, where) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => void vi.restoreAllMocks())
    session('first')
    await user({ op: 'remove', id: 'first' })
    session('again')
    goes()
    expect(await history().undo()).toBe(false)
    expect(ids()).toEqual(['again'])
    expect(refusedText()).toBe(`Undo did not finish: This Session has another Node ${where}`)
  })

  it('main’s own Layout decides, not the copy of the window', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    onTestFinished(() => void vi.restoreAllMocks())
    session('first')
    const before = layout()
    const late: LayoutChannel = { ...channel, layout: () => before, mainNow: () => Promise.resolve({ layout: layout(), takenOver: new Set<string>() }) }
    await applyRecorded(PROJECT, { op: 'remove', id: 'first' }, late)
    session('again')
    expect(await history().undo()).toBe(false)
    expect(ids()).toEqual(['again'])
  })

  it('a Node that was there beside it is no reason, nor one of another Session or kind; again after a redo', async () => {
    session('first')
    session('beside', { x: 600, hidden: true })
    await user({ op: 'remove', id: 'first' })
    session('other', { x: 1200, data: { sessionId: 'b' } })
    note('n', { x: 1800, data: { text: '', sessionId: 'a' } })
    expect(await history().undo()).toBe(true)
    expect(ids().sort()).toEqual(['beside', 'first', 'n', 'other'])
    session('later', { x: 2400 })
    expect(await history().redo()).toBe(true)
    // «later» was beside it this time.
    expect(await history().undo()).toBe(true)
    expect(ids()).toContain('first')
  })
})

describe('history: a Session’s Browsers come back with it (owner decision 2026-10-22, ADR-0078 Amendments)', () => {
  const session = (id: string, sessionId: string, x: number) => agent({ op: 'create', node: { id, kind: 'session', x, y: 0, w: 300, h: 120, data: { sessionId } } })
  const browser = (id: string, openedBy: string | undefined, x: number, y: number) =>
    agent({ op: 'create', node: { id, kind: 'browser', x, y, w: 640, h: 440, data: openedBy === undefined ? { profile: 'p' } : { profile: 'p', openedBy } } })
  const browsers = () => layout().nodes.filter((node) => node.kind === 'browser').map((node) => node.id).sort()
  /** The Browsers main has taken over by the user, as browser.control.list tells them. */
  let takenOver: Set<string>
  /** The takeovers an undo gave back (browser.control.hold). */
  let held: [string, string][]
  /** The Canvas's channel as screenChannel makes it: main's own Layout and its takeovers, and the takeover given back. */
  const mainChannel: LayoutChannel = {
    ...channel,
    mainNow: () => Promise.resolve({ layout: layout(), takenOver: new Set(takenOver) }),
    hold: (nodeId, sessionId) => {
      held.push([nodeId, sessionId])
      takenOver.add(nodeId)
      return Promise.resolve()
    },
  }
  const userOnMain = (op: LayoutOpInput) => applyRecorded(PROJECT, op, mainChannel)

  beforeEach(() => {
    takenOver = new Set()
    held = []
    session('session:a', 'a', 0)
    session('session:b', 'b', 4000)
    browser('a1', 'a', 0, 600)
    browser('a2', 'a', 1000, 600)
    browser('b1', 'b', 4000, 600)
    browser('mine', undefined, 0, 2000)
  })

  const ops: [string, LayoutOpInput][] = [
    ['Hide', { op: 'hide', id: 'session:a', hidden: true }],
    ['Remove', { op: 'remove', id: 'session:a' }],
    ['Archive', { op: 'archive', batch: 'batch-1', nodes: [{ id: 'session:a', rule: 'idle' }] }],
  ]
  for (const [what, op] of ops) {
    it(`one ⌘Z of the user’s ${what} brings back the Session and its Browsers at their former places; ⇧⌘Z takes them again`, async () => {
      const before = layout().nodes.filter((node) => node.id === 'a1' || node.id === 'a2')
      expect(await user(op)).toBeUndefined()
      expect(browsers()).toEqual(['b1', 'mine'])
      expect(history().size).toBe(1)

      expect(await history().undo()).toBe(true)
      expect(nodeOf('session:a')).toMatchObject({ hidden: false })
      expect(nodeOf('session:a')?.archived ?? null).toBeNull()
      for (const node of before) expect(nodeOf(node.id)).toMatchObject({ x: node.x, y: node.y, w: node.w, h: node.h, data: { openedBy: 'a' } })
      expect(browsers()).toEqual(['a1', 'a2', 'b1', 'mine'])
      expect(history().canUndo).toBe(false)

      expect(await history().redo()).toBe(true)
      expect(browsers()).toEqual(['b1', 'mine'])
      expect(await history().undo()).toBe(true)
      expect(browsers()).toEqual(['a1', 'a2', 'b1', 'mine'])
    })
  }

  const both: LayoutOpInput = { op: 'archive', batch: 'batch-1', nodes: ['session:a', 'session:b'].map((id) => ({ id, rule: 'idle' })) }
  it.each([
    ['removed', { op: 'remove', id: 'session:a' }],
    ['archived again in another batch', { op: 'archive', batch: 'batch-2', nodes: [{ id: 'session:a', rule: 'idle' }] }],
  ] as [string, LayoutOpInput][])('⌘Z of an archive of two Sessions brings back only the Browsers of the one that comes back, not of the one %s since', async (_what, since) => {
    takenOver.add('a1').add('b1')
    store.setBrowserKeeper((_projectId, nodeId) => takenOver.has(nodeId))
    browser('b2', 'b', 5000, 600)
    await userOnMain(both)
    expect(browsers()).toEqual(['a1', 'b1', 'mine'])
    if (since.op === 'archive') agent({ op: 'restore', ids: ['session:a'] })
    agent(since)

    expect(await history().undo()).toBe(true)
    expect(browsers()).toEqual(['a1', 'b1', 'b2', 'mine'])
    // The one the user keeps gets no Session that is not there, nor its takeover.
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('b1')?.data).toMatchObject({ openedBy: 'b' })
    expect(held).toEqual([['b1', 'b']])
    expect(refusedText()).toBeUndefined()
  })

  it('a Browser main leaves with the user (unsaved changes) loses its Session there; ⌘Z gives it back; ⇧⌘Z keeps the same one though main would not now', async () => {
    let unsaved = true
    store.setBrowserKeeper((_projectId, nodeId) => nodeId === 'a1' && unsaved)
    expect(await userOnMain({ op: 'hide', id: 'session:a', hidden: true })).toBeUndefined()
    expect(nodeOf('a1')).toMatchObject({ x: 0, y: 600 })
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('a2')).toBeUndefined()

    expect(await history().undo()).toBe(true)
    expect(nodeOf('a1')?.data).toMatchObject({ openedBy: 'a' })
    expect(nodeOf('a2')).toMatchObject({ x: 1000, y: 600, data: { openedBy: 'a' } })
    // Not taken over: no takeover is given back.
    expect(held).toEqual([])

    // The page is saved meanwhile: main alone would take it now; the redo keeps it, as the step did.
    unsaved = false
    sent = []
    expect(await history().redo()).toBe(true)
    expect(sent[0]).toMatchObject({ op: 'hide', id: 'session:a', hidden: true, keep: ['a1'] })
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('a2')).toBeUndefined()
  })

  it('⌘Z gives a taken-over Browser back its Session and the user’s takeover; ⇧⌘Z keeps it with the user again', async () => {
    takenOver.add('a1')
    let keeps = true
    store.setBrowserKeeper((_projectId, nodeId) => nodeId === 'a1' && keeps)
    await userOnMain({ op: 'remove', id: 'session:a' })
    // main drops the takeover with the Session (src/main/browser/live.ts): the user has the Browser to themselves.
    takenOver.delete('a1')
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')

    expect(await history().undo()).toBe(true)
    expect(nodeOf('a1')?.data).toMatchObject({ openedBy: 'a' })
    expect(held).toEqual([['a1', 'a']])

    keeps = false
    expect(await history().redo()).toBe(true)
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('session:a')).toBeUndefined()
  })

  it('reads main’s Layout, not the window’s copy: a Browser the window has not heard of yet comes back too', async () => {
    // The window's copy lags: it has not got a3 yet, which main opened a moment before the Hide.
    const lagging = layout()
    browser('a3', 'a', 2000, 600)
    const stale: LayoutChannel = { ...mainChannel, layout: () => (nodeOf('session:a')?.hidden === true ? layout() : lagging) }
    expect(await applyRecorded(PROJECT, { op: 'hide', id: 'session:a', hidden: true }, stale)).toBeUndefined()
    expect(nodeOf('a3')).toBeUndefined()
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a3')).toMatchObject({ x: 2000, y: 600, data: { openedBy: 'a' } })
  })

  it('a Browser main refuses to bring back does not fail the undo: the Session and the other Browsers are back', async () => {
    expect(await user({ op: 'hide', id: 'session:a', hidden: true })).toBeUndefined()
    // An agent puts a Node with a1's id on the Canvas meanwhile: its create is refused.
    agent({ op: 'create', node: { id: 'a1', kind: 'note', x: 9000, y: 9000, w: 220, h: 120, data: {} } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await history().undo()).toBe(true)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('a1'), expect.stringMatching(/already has a Node/))
    error.mockRestore()
    expect(nodeOf('session:a')?.hidden).toBe(false)
    expect(nodeOf('a2')).toMatchObject({ data: { openedBy: 'a' } })
  })

  /** The trash as main keeps it, over the same Layout: an entry holds the Node it took off. */
  const trashOverStore = (): TrashClient => {
    const entries = new Map<string, LayoutNode>()
    let count = 0
    const entry = (label: string, node: LayoutNode): TrashEntry => ({ label, trashedAt: 1, nodeId: node.id, kind: node.kind, title: null, hasFiles: false })
    return {
      put: (_projectId, nodeId, keep) => {
        const node = nodeOf(nodeId)!
        count += 1
        const label = `${count}-0000000${count}`
        entries.set(label, node)
        agent(keep === undefined ? { op: 'remove', id: nodeId } : { op: 'remove', id: nodeId, keep: [...keep] })
        return Promise.resolve({ ok: true, value: entry(label, node) })
      },
      restore: (_projectId, label) => {
        const node = entries.get(label)!
        agent({ op: 'create', node })
        return Promise.resolve({ ok: true, value: entry(label, node) })
      },
      mainNow: () => Promise.resolve({ layout: layout(), takenOver: new Set(takenOver) }),
      send: (_projectId, op) => send(op),
      hold: (_projectId, nodeId, sessionId) => {
        held.push([nodeId, sessionId])
        return Promise.resolve()
      },
    }
  }

  it('Delete of the Session Node to the trash: one ⌘Z restores it with its Browsers at their former places; ⇧⌘Z deletes them again', async () => {
    const trash = trashOverStore()
    const before = layout().nodes.filter((node) => node.id === 'a1' || node.id === 'a2')
    expect(await deleteToTrash(PROJECT, [nodeOf('session:a')!], trash)).toEqual([])
    expect(browsers()).toEqual(['b1', 'mine'])
    expect(history().size).toBe(1)

    expect(await history().undo()).toBe(true)
    expect(nodeOf('session:a')).toBeDefined()
    for (const node of before) expect(nodeOf(node.id)).toMatchObject({ x: node.x, y: node.y, w: node.w, h: node.h, data: { openedBy: 'a' } })
    expect(await history().redo()).toBe(true)
    expect(browsers()).toEqual(['b1', 'mine'])
    expect(await history().undo()).toBe(true)
    expect(browsers()).toEqual(['a1', 'a2', 'b1', 'mine'])
  })

  it('Delete to the trash leaves a taken-over Browser with the user; ⌘Z gives it its Session and the takeover back; ⇧⌘Z keeps it again', async () => {
    takenOver.add('a1')
    let keeps = true
    store.setBrowserKeeper((_projectId, nodeId) => nodeId === 'a1' && keeps)
    await deleteToTrash(PROJECT, [nodeOf('session:a')!], trashOverStore())
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('a2')).toBeUndefined()
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a1')?.data).toMatchObject({ openedBy: 'a' })
    expect(nodeOf('a2')).toMatchObject({ x: 1000, y: 600, data: { openedBy: 'a' } })
    expect(held).toEqual([['a1', 'a']])
    keeps = false
    expect(await history().redo()).toBe(true)
    expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    expect(nodeOf('a2')).toBeUndefined()
  })

  it('a trash without a Layout to read brings no Browser back: the Session alone comes back, as before', async () => {
    const blind: TrashClient = { ...trashOverStore(), mainNow: undefined }
    await trashRecorded(PROJECT, 'session:a', blind)
    expect(await history().undo()).toBe(true)
    expect(nodeOf('session:a')).toBeDefined()
    expect(browsers()).toEqual(['b1', 'mine'])
  })

  // `/clear` in a Session whose Node is hidden (worfy-polish ticket 477): the Node goes on with another conversation.
  describe('when the hidden Session went on with another conversation meanwhile', () => {
    /** The channel with main's own answer to a `create` (src/main/ipc/layout.ts): a Browser of a conversation on no Node comes without it. */
    const app: LayoutChannel = { ...mainChannel, send: (op) => channel.send(op.op === 'create' ? { ...op, node: nodePutBack(layout(), op.node) } : op) }
    /** What main does on `/clear` (src/main/agent/node-sessions.ts): the Browsers on the Canvas, then the Node's conversation. */
    const clear = (nodeId: string, from: string, to: string): void => {
      carryBrowsers({ layout: store, live: { nextConversation: () => undefined, letGo: () => undefined } }, PROJECT, from, to)
      agent({ op: 'patchData', id: nodeId, data: { sessionId: to } })
    }

    it('⌘Z brings its Browsers back to the conversation it has now, the taken-over one with its takeover; the next ⇧⌘Z and ⌘Z too', async () => {
      takenOver.add('a2')
      store.setBrowserKeeper((_projectId, nodeId) => takenOver.has(nodeId))
      const before = nodeOf('a1')
      await applyRecorded(PROJECT, ops[0]![1], app)
      expect(browsers()).toEqual(['a2', 'b1', 'mine'])
      clear('session:a', 'a', 'a-next')

      expect(await history().undo()).toBe(true)
      expect(browsers()).toEqual(['a1', 'a2', 'b1', 'mine'])
      expect(nodeOf('a1')).toMatchObject({ x: before?.x, y: before?.y, w: before?.w, h: before?.h, data: { openedBy: 'a-next' } })
      expect(nodeOf('a2')?.data).toMatchObject({ openedBy: 'a-next' })
      expect(held).toEqual([['a2', 'a-next']])
      expect(nodeOf('b1')?.data).toMatchObject({ openedBy: 'b' })

      expect(await history().redo()).toBe(true)
      expect(browsers()).toEqual(['a2', 'b1', 'mine'])
      clear('session:a', 'a-next', 'a-last')
      expect(await history().undo()).toBe(true)
      expect(nodeOf('a1')?.data).toMatchObject({ openedBy: 'a-last' })
      expect(refusedText()).toBeUndefined()
    })

    it('the old conversation resumed on another Node gets none of them', async () => {
      await applyRecorded(PROJECT, ops[0]![1], app)
      clear('session:a', 'a', 'a-next')
      session('session:resumed', 'a', 8000)
      expect(await history().undo()).toBe(true)
      expect(nodeOf('a1')?.data).toMatchObject({ openedBy: 'a-next' })
    })

    it('a Node that names no conversation any more: its Browser comes back as the user’s own', async () => {
      await applyRecorded(PROJECT, ops[0]![1], app)
      agent({ op: 'patchData', id: 'session:a', data: { sessionId: null } })
      expect(await history().undo()).toBe(true)
      expect(browsers()).toEqual(['a1', 'a2', 'b1', 'mine'])
      expect(nodeOf('a1')?.data).not.toHaveProperty('openedBy')
    })
  })

  it('browsersBack: nothing for an operation that takes no Session off the Canvas, nor for a Session that keeps another Node there', () => {
    const now = layout()
    const none = { removed: [], kept: [] }
    expect(browsersBack(now, now, { op: 'hide', id: 'session:a', hidden: false })).toEqual(none)
    expect(browsersBack(now, now, { op: 'move', id: 'session:a', x: 1, y: 1 })).toEqual(none)
    // main took nothing (another Node of the Session is still on the Canvas): nothing to bring back.
    expect(browsersBack(now, now, { op: 'hide', id: 'session:a', hidden: true })).toEqual(none)
    // Another Session's Browser that went meanwhile is not this step's.
    const after = { ...now, nodes: now.nodes.filter((node) => node.id !== 'b1' && node.id !== 'a1') }
    expect(browsersBack(now, after, { op: 'hide', id: 'session:a', hidden: true })).toEqual({ removed: [{ node: now.nodes.find((node) => node.id === 'a1'), from: ['session:a'] }], kept: [] })
  })
})

describe('history: operations of agents', () => {
  // The renderer side as the app has it: the Canvas's channel sends through applyLayoutOp() and
  // reads currentLayout(); the automatic writers (Session Nodes sync, Epic and Subagent sources)
  // call applyLayoutOp() themselves; an agent's MCP tool call is applied by main and broadcast.
  beforeEach(() => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        if (channel !== 'layout.apply') return Promise.resolve({ ok: false, error: `no ${channel}` })
        const { projectId, op } = input as { projectId: string; op: LayoutOpInput }
        try {
          return Promise.resolve({ ok: true, value: store.apply(projectId, op) })
        } catch (error) {
          // As main's wrap() answers a handler that threw (src/main/ipc/index.ts).
          return Promise.resolve({ ok: false, error: handlerFailure(channel, error instanceof Error ? error.message : String(error)) })
        }
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
  })
  afterEach(() => {
    delete (globalThis as { worfy?: WorfyBridge }).worfy
  })

  it('what the automatic writers and an agent change is not in the user history, and an undo leaves it in place', async () => {
    const { acceptLayoutState, applyLayoutOp, currentLayout } = await useLayoutModule()
    note('mine')
    note('theirs')
    acceptLayoutState(store.get(PROJECT))
    const canvas: LayoutChannel = { send: (op) => applyLayoutOp(PROJECT, op), layout: () => currentLayout(PROJECT) ?? layout() }
    await applyRecorded(PROJECT, { op: 'move', id: 'mine', x: 100, y: 100 }, canvas)
    expect(history().size).toBe(1)

    // An automatic writer of the renderer.
    expect(await applyLayoutOp(PROJECT, { op: 'move', id: 'theirs', x: 500, y: 500 })).toBeUndefined()
    expect(await applyLayoutOp(PROJECT, { op: 'create', node: { id: 'card-by-source', kind: 'card', x: 0, y: 0, w: 360, h: 280 } })).toBeUndefined()
    // An agent through the canvas MCP tools: main applies it and broadcasts the Layout.
    acceptLayoutState(store.apply(PROJECT, { op: 'move', id: 'mine', x: 120, y: 130 }))
    expect(history().size).toBe(1)

    expect(await history().undo()).toBe(true)
    expect(nodeOf('mine')).toMatchObject({ x: 0, y: 0 })
    expect(nodeOf('theirs')).toMatchObject({ x: 500, y: 500 })
    expect(nodeOf('card-by-source')).toBeDefined()
    expect(history().canUndo).toBe(false)
  })

  it("the toast of a refused undo names no channel: the Node and main's reason alone", async () => {
    const { applyLayoutOp } = await useLayoutModule()
    note('mine', { data: { text: 'Buy milk' } })
    await applyRecorded(PROJECT, { op: 'move', id: 'mine', x: 100, y: 100 }, { send: (op) => applyLayoutOp(PROJECT, op), layout })
    agent({ op: 'pin', id: 'mine', pinned: true, x: 10, y: 10, w: 220, h: 120 })
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe('Undo did not finish: “Buy milk” is pinned to the screen; unpin it before a move')
  })
})

describe('history: a drag of several Nodes (moveMany, ADR-0038)', () => {
  it('two neighbours dragged together by +100 px on x stand exactly 100 px further; one ⌘Z brings both back, ⇧⌘Z moves both again', async () => {
    note('a', { x: 0, y: 0 })
    note('b', { x: 240, y: 0 })
    sent = []
    // `a` lands where `b` was: one move at a time would have put `a` off the `b` not yet moved.
    await user({ op: 'moveMany', moves: [{ id: 'a', x: 100, y: 0 }, { id: 'b', x: 340, y: 0 }] })
    expect(sent).toHaveLength(1)
    expect([nodeOf('a'), nodeOf('b')]).toMatchObject([{ x: 100, y: 0 }, { x: 340, y: 0 }])
    expect(history().size).toBe(1)

    expect(await history().undo()).toBe(true)
    expect([nodeOf('a'), nodeOf('b')]).toMatchObject([{ x: 0, y: 0 }, { x: 240, y: 0 }])
    expect(sent.at(-1)).toEqual({ op: 'moveMany', moves: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 240, y: 0 }] })
    expect(await history().redo()).toBe(true)
    expect([nodeOf('a'), nodeOf('b')]).toMatchObject([{ x: 100, y: 0 }, { x: 340, y: 0 }])
  })

  it('the inverse names the Nodes that are there with their old places, and there is none when none of them is', () => {
    note('a', { x: 5, y: 6 })
    expect(inverseOf(layout(), { op: 'moveMany', moves: [{ id: 'a', x: 1, y: 1 }, { id: 'gone', x: 2, y: 2 }] })).toEqual({ op: 'moveMany', moves: [{ id: 'a', x: 5, y: 6 }] })
    expect(inverseOf(layout(), { op: 'moveMany', moves: [{ id: 'gone', x: 2, y: 2 }] })).toBeUndefined()
  })
})

describe('history: the undo of one step a toast names (undoStep, worfy-polish 553)', () => {
  beforeEach(() => {
    note('a')
    note('b', { x: 400 })
  })

  it('takes back that step alone, wherever it stands, and ⌘Z goes on with the rest', async () => {
    await user({ op: 'move', id: 'a', x: 0, y: 500 })
    const step = history().latest!
    await user({ op: 'move', id: 'b', x: 400, y: 500 })
    expect(await history().undoStep(step)).toBeUndefined()
    expect([nodeOf('a')?.y, nodeOf('b')?.y]).toEqual([0, 500])
    expect(history().size).toBe(1)
    expect(await history().undo()).toBe(true)
    expect(nodeOf('b')?.y).toBe(0)
  })

  it('a step undone already is not undone again', async () => {
    await user({ op: 'move', id: 'a', x: 0, y: 500 })
    const step = history().latest!
    await history().undo()
    sent = []
    expect(await history().undoStep(step)).toBe(false)
    expect(sent).toEqual([])
  })

  it("a refusal is main's reason, and the step stays for ⌘Z", async () => {
    await user({ op: 'move', id: 'a', x: 0, y: 500 })
    const step = history().latest!
    await user({ op: 'move', id: 'b', x: 400, y: 500 })
    agent({ op: 'remove', id: 'a' })
    expect(await history().undoStep(step)).toEqual(expect.any(String))
    expect(history().size).toBe(2)
    expect(history().latest).not.toBe(step)
  })

  it('on a read-only screen it sends nothing, says why, and the step stays for when it may again', async () => {
    await user({ op: 'move', id: 'a', x: 0, y: 500 })
    const step = history().latest!
    sent = []
    const { answerReadOnly } = await import('../../src/renderer/projects/read-only-now')
    answerReadOnly(() => 'read-only access')
    try {
      expect(await history().undoStep(step)).toBe('read-only access')
      expect(sent).toEqual([])
      expect(history().latest).toBe(step)
    } finally {
      answerReadOnly(() => null)
    }
    expect(await history().undoStep(step)).toBeUndefined()
    expect(nodeOf('a')?.y).toBe(0)
  })

  it('waits for the undo asked before it: a step ⌘Z has just taken back is not undone twice', async () => {
    await user({ op: 'move', id: 'a', x: 0, y: 500 })
    const step = history().latest!
    sent = []
    const [byKey, byToast] = await Promise.all([history().undo(), history().undoStep(step)])
    expect([byKey, byToast]).toEqual([true, false])
    expect(sent).toHaveLength(1)
  })
})

describe('history: a group move one of whose Nodes is gone (worfy-polish 395)', () => {
  const tidyUp: LayoutOpInput = { op: 'moveMany', arrange: true, moves: [{ id: 'n', x: 0, y: 0 }, { id: 's', x: 300, y: 0 }, { id: 'b', x: 600, y: 0 }] }
  const xs = () => ['n', 's', 'b'].map((id) => nodeOf(id)?.x)
  const bringBack = () => note('b', { kind: 'browser', x: 600, data: { openedBy: 'S' } })

  beforeEach(() => {
    note('n', { x: 1000 })
    note('s', { kind: 'session', x: 2000, data: { sessionId: 'S' } })
    note('b', { kind: 'browser', x: 3000, data: { openedBy: 'S' } })
  })

  it('⌘Z and ⇧⌘Z of "Tidy up" move the Nodes that are left, though the archive took a Session’s Browser', async () => {
    await user(tidyUp)
    agent({ op: 'archive', batch: 'timer', nodes: [{ id: 's', rule: 'ticket-done' }] })
    expect(xs()).toEqual([0, 300, undefined])

    expect(await history().undo()).toBe(true)
    expect(xs()).toEqual([1000, 2000, undefined])
    expect(await history().redo()).toBe(true)
    expect(xs()).toEqual([0, 300, undefined])
    expect(sent.at(-1)).toMatchObject({ arrange: true })
    expect(refusedText()).toBeUndefined()
  })

  it('a Node that comes back while the step waits is moved with the rest again', async () => {
    await user(tidyUp)
    agent({ op: 'remove', id: 'b' })
    expect(await history().undo()).toBe(true)
    bringBack()
    expect(await history().redo()).toBe(true)
    expect(xs()).toEqual([0, 300, 600])
    expect(await history().undo()).toBe(true)
    expect(xs()).toEqual([1000, 2000, 3000])
  })

  it('a Node put back where others were moved from is not overlapped: the rest goes back beside it', async () => {
    await user(tidyUp)
    agent({ op: 'remove', id: 'b' })
    agent({ op: 'create', node: { id: 'new', kind: 'note', x: 1000, y: 0, w: 220, h: 120 } })
    expect(await history().undo()).toBe(true)
    expect(nodeOf('new')).toMatchObject({ x: 1000, y: 0 })
    expect(nodeOf('n')).not.toMatchObject({ x: 1000, y: 0 })
  })

  it.each([
    ['main’s own Layout', true],
    ['the window’s copy when main’s cannot be read', false],
  ])('a Node that goes before main answers is left out of a second send, by %s', async (_name, readable) => {
    let copy: Layout | undefined
    const late: LayoutChannel = {
      layout: () => copy ?? layout(),
      send: (op) => {
        // The window's copy is caught up by the refusal only when main's cannot be read.
        if (!readable) copy = undefined
        return send(op)
      },
      mainNow: () => Promise.resolve(readable ? { layout: layout(), takenOver: new Set<string>() } : undefined),
    }
    await applyRecorded(PROJECT, tidyUp, late)
    copy = layout()
    agent({ op: 'remove', id: 'b' })
    sent = []
    expect(await history().undo()).toBe(true)
    expect(sent.map((op) => op.op === 'moveMany' && op.moves.map(({ id }) => id))).toEqual([['n', 's', 'b'], ['n', 's']])
    expect(xs()).toEqual([1000, 2000, undefined])
    expect(refusedText()).toBeUndefined()
  })

  it('a group main refuses for another reason is sent once and the toast says why', async () => {
    await user(tidyUp)
    agent({ op: 'pin', id: 's', pinned: true, x: 10, y: 10, w: 220, h: 120 })
    sent = []
    expect(await history().undo()).toBe(false)
    expect(sent).toHaveLength(1)
    expect(refusedText()).toBe('Undo did not finish: “Session” is pinned to the screen; unpin it before a move')
    expect(history().canUndo).toBe(false)
  })

  it('with none of its Nodes left the step is dropped with a toast, nothing is sent, and the next ⌘Z undoes the step below', async () => {
    note('a', { y: 500 })
    await user({ op: 'move', id: 'a', x: 0, y: 900 })
    await user(tidyUp)
    for (const id of ['b', 's', 'n']) agent({ op: 'remove', id })
    sent = []
    expect(await history().undo()).toBe(false)
    expect(sent).toEqual([])
    expect(refusedText()).toBe('Undo did not finish: the Nodes it changed are no longer on the Canvas')
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 500 })
  })
})

describe('history: an archive or a restore of several Sessions one of which is gone (worfy-polish 404)', () => {
  const GONE = 'the Nodes it changed are no longer on the Canvas'
  const archive: LayoutOpInput = { op: 'archive', batch: 'now', nodes: ['a', 'b', 'c'].map((id) => ({ id, rule: 'idle' })) }
  const restore: LayoutOpInput = { op: 'restore', ids: ['a', 'b', 'c'] }
  const session = (id: string, x: number) => note(id, { kind: 'session', x, data: { sessionId: `S-${id}` } })
  /** Which of the three are archived; undefined for one that is gone. */
  const archived = () => ['a', 'b', 'c'].map((id) => nodeOf(id) && nodeOf(id)!.archived != null)
  const remove = (...ids: string[]) => ids.forEach((id) => agent({ op: 'remove', id }))

  beforeEach(() => {
    session('a', 0)
    session('b', 400)
    session('c', 800)
  })

  /** a and b archived in one batch, c in another; their places are taken, so a restore puts them elsewhere. */
  const inArchive = () => {
    agent({ op: 'archive', batch: 'b1', nodes: [{ id: 'a', rule: 'idle', at: 1_000 }, { id: 'b', rule: 'idle', at: 1_000 }] })
    agent({ op: 'archive', batch: 'b2', nodes: [{ id: 'c', rule: 'idle', at: 2_000 }] })
    for (const [id, x] of [['n1', 0], ['n2', 400], ['n3', 800]] as const) note(id, { x })
  }

  it('⌘Z and ⇧⌘Z of an archive bring back and archive the Sessions that are left', async () => {
    await user(archive)
    remove('b')
    expect(await history().undo()).toBe(true)
    expect(archived()).toEqual([false, undefined, false])
    expect(await history().redo()).toBe(true)
    expect(archived()).toEqual([true, undefined, true])
    expect(refusedText()).toBeUndefined()
  })

  it.each(['a', 'c'])('⌘Z and ⇧⌘Z of a restore archive the Sessions that are left at their old places, and bring them back, without %s', async (gone) => {
    inArchive()
    await user(restore)
    remove(gone)
    const left = ['a', 'b', 'c'].map((id) => id !== gone)
    expect(await history().undo()).toBe(true)
    expect(archived()).toEqual(left.map((here) => (here ? true : undefined)))
    expect(['a', 'b', 'c'].map((id) => nodeOf(id)?.x)).toEqual([0, 400, 800].map((x, index) => (left[index] === true ? x : undefined)))
    expect(await history().redo()).toBe(true)
    expect(archived()).toEqual(left.map((here) => (here ? false : undefined)))
    expect(refusedText()).toBeUndefined()
  })

  it.each([
    ['an archive', 'undo', archive],
    ['an archive', 'redo', archive],
    ['a restore', 'undo', restore],
    ['a restore', 'redo', restore],
  ] as const)('with none of the Sessions left %s drops its %s with a toast and sends nothing', async (_name, direction, op) => {
    if (op.op === 'restore') inArchive()
    await user(op)
    if (direction === 'redo') expect(await history().undo()).toBe(true)
    remove('a', 'b', 'c')
    sent = []
    expect(await history()[direction]()).toBe(false)
    expect(sent).toEqual([])
    expect(refusedText()).toBe(`${direction === 'undo' ? 'Undo' : 'Redo'} did not finish: ${GONE}`)
    expect([history().canUndo, history().canRedo]).toEqual([false, false])
  })

  it('a gesture of one restore per Session (Restore all) is undone and redone for the Sessions that are left', async () => {
    inArchive()
    await grouped(async (group) => {
      for (const id of ['a', 'b', 'c']) await user({ op: 'restore', ids: [id] }, group)
    })
    remove('b')
    expect(await history().undo()).toBe(true)
    expect(archived()).toEqual([true, undefined, true])
    expect(await history().redo()).toBe(true)
    expect(archived()).toEqual([false, undefined, false])
    remove('a', 'c')
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe(`Undo did not finish: ${GONE}`)
    expect(history().canUndo).toBe(false)
  })

  it('the toast of a refusal names a Session as its Node shows it, never by its id', async () => {
    inArchive()
    const titled: LayoutChannel = { ...channel, titleOf: (node) => (node.id === 'b' ? 'Fix the login' : null) }
    await applyRecorded(PROJECT, restore, titled)
    agent({ op: 'pin', id: 'b', pinned: true, x: 10, y: 10, w: 220, h: 120 })
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe('Undo did not finish: “Fix the login” is pinned to the screen; unpin it before a move')
  })
})

describe('history: one gesture, one step', () => {
  it('operations made inside grouped() are undone and redone together', async () => {
    note('a')
    note('b')
    await grouped((group) => Promise.all([user({ op: 'move', id: 'a', x: 10, y: 0 }, group), user({ op: 'move', id: 'b', x: 20, y: 0 }, group)]))
    expect(history().size).toBe(1)
    await history().undo()
    expect([nodeOf('a')?.x, nodeOf('b')?.x]).toEqual([0, 0])
    await history().redo()
    expect([nodeOf('a')?.x, nodeOf('b')?.x]).toEqual([10, 20])
  })

  it('a group undoes its parts newest first and redoes them in order', async () => {
    note('a')
    await grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      await user({ op: 'move', id: 'a', x: 20, y: 0 }, group)
    })
    expect(history().size).toBe(1)
    await history().undo()
    expect(nodeOf('a')).toMatchObject({ x: 0 })
    await history().redo()
    expect(nodeOf('a')).toMatchObject({ x: 20 })
  })

  it('a grouped undo runs every part even when one part is refused', async () => {
    note('a')
    note('b')
    await grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      await user({ op: 'move', id: 'b', x: 20, y: 0 }, group)
    })
    agent({ op: 'pin', id: 'b', pinned: true, x: 10, y: 10, w: 220, h: 120 })
    expect(await history().undo()).toBe(false)
    expect(nodeOf('a')).toMatchObject({ x: 0 })
  })

  it('an operation of another gesture that finishes while a group waits on main is a step of its own', async () => {
    note('a')
    note('b')
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    // The drag of `a` waits for main's answer; meanwhile the user resizes `b`.
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    const drag = grouped((group) => applyRecorded(PROJECT, { op: 'move', id: 'a', x: 10, y: 0 }, slow, group))
    await user({ op: 'resize', id: 'b', w: 400, h: 300, x: 0, y: 0 })
    release()
    await drag
    expect(history().size).toBe(2)

    await history().undo()
    expect(nodeOf('a')).toMatchObject({ x: 0 })
    expect(nodeOf('b')).toMatchObject({ w: 400 })
  })

  it('a gesture takes its place in the history at its first recorded operation, not when it ends', async () => {
    note('a')
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    // Gesture A moves `a` to x=10, then waits for main's answer on its second operation.
    let recorded: () => void = () => undefined
    const first = new Promise<void>((resolve) => (recorded = resolve))
    const gestureA = grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      recorded()
      await applyRecorded(PROJECT, { op: 'move', id: 'a', x: 20, y: 0 }, slow, group)
    })
    await first
    // Meanwhile gesture B moves `a` to x=50 and is over; then A is over.
    await grouped((group) => user({ op: 'move', id: 'a', x: 50, y: 0 }, group))
    release()
    await gestureA
    expect(history().size).toBe(2)

    await history().undo()
    await history().undo()
    expect(nodeOf('a')).toMatchObject({ x: 0 })
    await history().redo()
    await history().redo()
    expect(nodeOf('a')).toMatchObject({ x: 50 })
  })

  it('⌘Z while a gesture whose step is already in the history waits on main undoes the whole gesture once it is over', async () => {
    note('a')
    note('b')
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    let recorded: () => void = () => undefined
    const first = new Promise<void>((resolve) => (recorded = resolve))
    const gesture = grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      recorded()
      await applyRecorded(PROJECT, { op: 'move', id: 'b', x: 20, y: 0 }, slow, group)
    })
    await first
    let undone: StepOutcome | undefined
    const undo = history().undo().then((result) => (undone = result))
    // The undo does not touch the half-done gesture: `a` stays where the gesture put it.
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
    expect(undone).toBeUndefined()
    expect(nodeOf('a')).toMatchObject({ x: 10 })
    release()
    await gesture
    await undo
    expect(undone).toBe(true)
    expect([nodeOf('a')?.x, nodeOf('b')?.x]).toEqual([0, 0])
    expect(history().canUndo).toBe(false)
    // ⇧⌘Z brings the whole gesture back.
    expect(await history().redo()).toBe(true)
    expect([nodeOf('a')?.x, nodeOf('b')?.x]).toEqual([10, 20])
  })

  it('a waiting ⌘Z waits for a gesture that took the top while it waited, and undoes that gesture', async () => {
    note('a')
    note('b')
    const gate = () => {
      let release: () => void = () => undefined
      const waiting = new Promise<void>((resolve) => (release = resolve))
      const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
      return { release, slow }
    }
    const started = (body: (group: Group, recorded: () => void) => Promise<unknown>) => {
      let recorded: () => void = () => undefined
      const first = new Promise<void>((resolve) => (recorded = resolve))
      return { done: grouped((group) => body(group, recorded)), first }
    }
    const one = gate()
    const two = gate()
    const gestureA = started(async (group, recorded) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      recorded()
      await applyRecorded(PROJECT, { op: 'move', id: 'a', x: 20, y: 0 }, one.slow, group)
    })
    await gestureA.first
    const undo = history().undo()
    // While ⌘Z waits for A, gesture C records its first part on top of A and waits on main too.
    const gestureC = started(async (group, recorded) => {
      await user({ op: 'move', id: 'b', x: 30, y: 0 }, group)
      recorded()
      await applyRecorded(PROJECT, { op: 'move', id: 'b', x: 40, y: 0 }, two.slow, group)
    })
    await gestureC.first
    one.release()
    await gestureA.done
    two.release()
    await gestureC.done
    expect(await undo).toBe(true)
    // The ⌘Z took C, the latest step, whole; A is still done.
    expect([nodeOf('a')?.x, nodeOf('b')?.x]).toEqual([20, 0])
    expect(history().size).toBe(1)
  })

  it('⌘Z while a gesture waits on main undoes the newer finished step above it at once', async () => {
    note('a')
    note('b')
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    let recorded: () => void = () => undefined
    const first = new Promise<void>((resolve) => (recorded = resolve))
    const gesture = grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 10, y: 0 }, group)
      recorded()
      await applyRecorded(PROJECT, { op: 'move', id: 'a', x: 20, y: 0 }, slow, group)
    })
    await first
    await user({ op: 'resize', id: 'b', w: 400, h: 300, x: 0, y: 0 })
    expect(await history().undo()).toBe(true)
    expect(nodeOf('b')).toMatchObject({ w: 220 })
    expect(nodeOf('a')).toMatchObject({ x: 10 })
    release()
    await gesture
    // The rest of the gesture is a new change: the undone resize can no longer be redone.
    expect(history().canRedo).toBe(false)
    expect(await history().undo()).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0 })
  })

  it('also when the gesture sends its next part after that step (worfy-polish ticket 536)', async () => {
    note('a')
    note('b', { x: 600 })
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    let next: () => void = () => undefined
    const other = new Promise<void>((resolve) => (next = resolve))
    let sending: () => void = () => undefined
    const second = new Promise<void>((resolve) => (sending = resolve))
    const gesture = grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 0, y: 200 }, group)
      await other
      const part = applyRecorded(PROJECT, { op: 'move', id: 'a', x: 0, y: 400 }, slow, group)
      sending()
      await part
    })
    await user({ op: 'move', id: 'b', x: 900, y: 0 })
    next()
    await second
    expect(await history().undo()).toBe(true)
    expect([nodeOf('a')?.y, nodeOf('b')?.x]).toEqual([200, 600])
    release()
    await gesture
  })

  it('⌘Z before a slow gesture has its first part waits as long as the gesture goes on once that part is taken, and undoes all of it (worfy-polish ticket 536)', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    note('a')
    let quick = false
    const slow: LayoutChannel = {
      ...channel,
      send: async (op) => {
        if (!quick) await new Promise<void>((resolve) => setTimeout(resolve, ANSWER_WAIT_MS - 1000))
        return send(op)
      }
    }
    const gesture = grouped(async (group) => {
      await applyRecorded(PROJECT, { op: 'move', id: 'a', x: 0, y: 200 }, slow, group)
      await applyRecorded(PROJECT, { op: 'move', id: 'a', x: 0, y: 400 }, slow, group)
      quick = true
    })
    const undone = history().undo()
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS * 4)
    await gesture
    expect(await undone).toBe(true)
    expect(nodeOf('a')).toMatchObject({ x: 0, y: 0 })
  })

  it('⌘Z waits for a newer change, also when an older gesture sent its next part after it (worfy-polish ticket 536)', async () => {
    note('a')
    note('b', { x: 600 })
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const gesture = grouped(async (group) => {
      await user({ op: 'move', id: 'a', x: 0, y: 200 }, group)
      await user({ op: 'move', id: 'a', x: 0, y: 400 }, group)
      await waiting
    })
    let first = true
    const slow: Send = async (op) => (await waiting, send(op))
    const newer = applyRecorded(PROJECT, { op: 'move', id: 'b', x: 900, y: 0 }, { ...channel, send: (op) => (first ? ((first = false), slow(op)) : send(op)) })
    await vi.waitFor(() => expect(nodeOf('a')).toMatchObject({ y: 400 }))
    const undone = history().undo()
    release()
    expect(await undone).toBe(true)
    await Promise.all([gesture, newer])
    expect([nodeOf('a')?.y, nodeOf('b')?.x]).toEqual([400, 600])
  })

  it('a step recorded after its gesture closed is still a step', async () => {
    note('a')
    let release: () => void = () => undefined
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const slow: LayoutChannel = { send: async (op) => (await waiting, send(op)), layout: () => layout() }
    let late: Promise<unknown> = Promise.resolve()
    // The gesture does not wait for its operation: the group closes first.
    await grouped((group) => {
      late = applyRecorded(PROJECT, { op: 'move', id: 'a', x: 10, y: 0 }, slow, group)
      return Promise.resolve()
    })
    release()
    await late
    expect(history().size).toBe(1)
    await history().undo()
    expect(nodeOf('a')).toMatchObject({ x: 0 })
  })

  it('a depth of one keeps only the newest step', async () => {
    const short = new History(1)
    const calls: string[] = []
    short.push({ undo: () => (calls.push('first'), Promise.resolve(undefined)), redo: () => Promise.resolve(undefined) })
    short.push({ undo: () => (calls.push('second'), Promise.resolve(undefined)), redo: () => Promise.resolve(undefined) })
    await short.undo()
    await short.undo()
    expect(calls).toEqual(['second'])
  })

  it('a change that ends while the person is asked about a Terminal: the step asked about is undone, the new one stays; a redo asked about is gone (worfy-polish ticket 562)', async () => {
    const calls: string[] = []
    const step = (name: string) => ({
      undo: () => (calls.push(`undo ${name}`), Promise.resolve(undefined)),
      redo: () => (calls.push(`redo ${name}`), Promise.resolve(undefined)),
      closes: () => [name],
    })
    /** The person answers "Close terminal" once this change has ended. */
    let made = step('second')
    const asked: History = new History(HISTORY_DEPTH, undefined, undefined, () => {
      asked.push(made)
      return Promise.resolve(true)
    })
    asked.push(step('first'))
    await asked.undo()
    expect([calls, asked.size, asked.canRedo]).toEqual([['undo first'], 1, true])
    expect(asked.latest).toBe(made)
    made = step('third')
    expect(await asked.redo()).toBe(false)
    expect([calls, asked.size, asked.canRedo]).toEqual([['undo first'], 2, false])
  })
})

describe('history: deleting to the trash', () => {
  it('undo restores the entry, redo deletes the Node again, and the next undo restores the new entry', async () => {
    const calls: string[] = []
    let count = 0
    const entry = (label: string): TrashEntry => ({ label, trashedAt: 1, nodeId: 'c1', kind: 'card', title: null, hasFiles: true })
    const trash: TrashClient = {
      put: (_projectId, nodeId) => {
        count += 1
        const label = `${count}-0000000${count}`
        calls.push(`put ${nodeId} → ${label}`)
        return Promise.resolve({ ok: true, value: entry(label) })
      },
      restore: (_projectId, label) => {
        calls.push(`restore ${label}`)
        return Promise.resolve({ ok: true, value: entry(label) })
      },
    }
    expect(await trashRecorded(PROJECT, 'c1', trash)).toBeUndefined()
    await history().undo()
    await history().redo()
    await history().undo()
    expect(calls).toEqual(['put c1 → 1-00000001', 'restore 1-00000001', 'put c1 → 2-00000002', 'restore 2-00000002'])
  })

  it('deleting a selection of two Nodes is one step: one undo restores both', async () => {
    const calls: string[] = []
    const node = (id: string) => layoutNodeOf({ id, kind: 'note' })
    const trash: TrashClient = {
      put: (_projectId, nodeId) => {
        calls.push(`put ${nodeId}`)
        return Promise.resolve({ ok: true, value: { label: `1-${nodeId.padStart(8, '0')}`, trashedAt: 1, nodeId, kind: 'note', title: null, hasFiles: false } })
      },
      restore: (_projectId, label) => {
        calls.push(`restore ${label}`)
        return Promise.resolve({ ok: true, value: { label, trashedAt: 1, nodeId: label, kind: 'note', title: null, hasFiles: false } })
      },
    }
    expect(await deleteToTrash(PROJECT, [node('n1'), node('n2')], trash)).toEqual([])
    expect(history().size).toBe(1)
    expect(await history().undo()).toBe(true)
    expect(calls).toEqual(['put n1', 'put n2', 'restore 1-000000n2', 'restore 1-000000n1'])
    expect(history().canUndo).toBe(false)
  })

  /** main's trash (src/main/layout/trash.ts, src/main/ipc/trash.ts) refusing with `reason` once the Node was deleted. */
  const refusing = (node: LayoutNode, title: string | null, answers: { restore?: string; put?: string }, titleOf?: TrashClient['titleOf']): TrashClient => {
    const entry: TrashEntry = { label: '1766600000000-0a1b2c3d', trashedAt: 1, nodeId: node.id, kind: node.kind, title, hasFiles: false }
    const answer = (error: string | undefined): ReturnType<TrashClient['restore']> => Promise.resolve(error === undefined ? { ok: true, value: entry } : { ok: false, error })
    let puts = 0
    return {
      put: () => answer((puts += 1) > 1 ? answers.put : undefined),
      restore: () => answer(answers.restore),
      mainNow: () => Promise.resolve({ layout: { ...layout(), nodes: [node] }, takenOver: new Set() }),
      ...(titleOf === undefined ? {} : { titleOf }),
    }
  }
  const session = layoutNodeOf({ id: 'session:3f2a', kind: 'session', data: { origin: 'worfy', sessionId: '3f2a' } })
  const milk = layoutNodeOf({ id: '7c1e', kind: 'note', data: { text: '\nBuy milk\nand bread' } })
  const AGAIN = 'is on the Canvas again; delete it, then restore this one from the Trash'
  it.each([
    ['a Session by the title the Trash shows', session, 'Fix the login', undefined, `Node session:3f2a ${AGAIN}`, `Session “Fix the login” ${AGAIN}`],
    ['a Note by its first line', milk, null, undefined, `Node 7c1e ${AGAIN}`, `Note “Buy milk” ${AGAIN}`],
    ['a Card by the title of its page', layoutNodeOf({ id: 'c1', kind: 'card', data: { title: 'old', cardId: 'plan' } }), 'Plan', undefined, 'A Card with id plan exists again; delete it before restoring', 'Card “Plan” exists again; delete it before restoring'],
    ['a Node without a title by its kind', layoutNodeOf({ id: 't1', kind: 'terminal' }), null, (): null => null, `Node t1 ${AGAIN}`, `this Terminal ${AGAIN}`],
    ['an entry that is gone', milk, null, undefined, 'The Trash no longer has entry 1766600000000-0a1b2c3d: it was restored, or deleted after 3 days', 'The Trash no longer has Note “Buy milk”: it was restored, or deleted after 3 days'],
    ['the Node in the words of an older worfy', milk, null, undefined, 'The Layout has a Node with id 7c1e again; remove it before restoring', 'The Layout has Note “Buy milk” again; remove it before restoring'],
  ] as const)('the toast of a refused ⌘Z of a deletion names %s, never by its id', async (_what, node, title, titleOf, restore, says) => {
    await trashRecorded(PROJECT, node.id, refusing(node, title, { restore }, titleOf))
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe(`Undo did not finish: ${says}`)
  })

  it('a deletion sends the name of the Session to main, and a refused ⌘Z says the name the Trash shows, not one it got since', async () => {
    let name = 'Fix the login'
    const trash = refusing(session, 'Fix the login', { restore: `Node session:3f2a ${AGAIN}` }, () => 'Session 3f2a')
    const put = vi.spyOn(trash, 'put')
    await trashRecorded(PROJECT, session.id, { ...trash, put: trash.put, nameOf: () => name })
    expect(put.mock.calls).toEqual([[PROJECT, session.id, undefined, 'Fix the login']])
    name = 'Fix the sign-in'
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe(`Undo did not finish: Session “Fix the login” ${AGAIN}`)
  })

  it.each([
    ['an older worfy kept no name: by the name it has now', 'Fix the login', `Session “Fix the login” ${AGAIN}`],
    ['it has no name: without the id its Node shows', null, `this Session ${AGAIN}`],
  ])('a refused ⌘Z of the deletion of a Session whose entry has no title: %s', async (_what, name, says) => {
    const trash = refusing(session, null, { restore: `Node session:3f2a ${AGAIN}` }, () => 'Session 3f2a')
    await trashRecorded(PROJECT, session.id, { ...trash, nameOf: () => name })
    expect(await history().undo()).toBe(false)
    expect(refusedText()).toBe(`Undo did not finish: ${says}`)
  })

  it('a refused ⇧⌘Z of a deletion and a refused deletion name the Node too', async () => {
    const put = 'Node 7c1e is no longer on the Canvas: there is nothing to delete'
    await trashRecorded(PROJECT, milk.id, refusing(milk, null, { put }))
    expect(await history().undo()).toBe(true)
    expect(await history().redo()).toBe(false)
    expect(refusedText()).toBe('Redo did not finish: Note “Buy milk” is no longer on the Canvas: there is nothing to delete')
    const busy: TrashClient = { ...refusing(session, null, {}, () => 'Fix the login'), put: () => Promise.resolve({ ok: false, error: 'Node session:3f2a has a running Session; close it before deleting the Node' }) }
    expect(await trashRecorded(PROJECT, session.id, busy)).toBe('Session “Fix the login” has a running Session; close it before deleting the Node')
  })

  it.each([
    ['The trash has no entry 1766600000000-0a1b2c3d', 'The trash has no such Session', 'The trash has no Session “Fix the login”'],
    ['The Layout has no Node with id session:3f2a', 'The Layout has no such Session', 'The Layout has no Session “Fix the login”'],
    ['The Layout has a Node with id session:3f2a again; remove it before restoring', 'The Layout has this Session again; remove it before restoring', 'The Layout has Session “Fix the login” again; remove it before restoring'],
    ['A Session runs on Node session:3f2a; close the Session before deleting its Node', 'A Session runs on this Node; close the Session before deleting its Node', 'A Session runs on Session “Fix the login”; close the Session before deleting its Node'],
    ['Node session:3f2a has a running Session; close it before deleting the Node', 'this Node has a running Session; close it before deleting the Node', 'Session “Fix the login” has a running Session; close it before deleting the Node'],
  ])('a refusal, of an older worfy too, reads right without a title and with one: %s', (reason, untitled, titled) => {
    const entry: TrashEntry = { label: '1766600000000-0a1b2c3d', trashedAt: 1, nodeId: session.id, kind: 'session', title: null, hasFiles: false }
    expect(trashReason(reason, { node: session, entry })).toBe(untitled)
    expect(trashReason(reason, { node: session, entry, title: 'Fix the login' })).toBe(titled)
  })

  it.each(['trash.put: Mini is unreachable', 'trash.restore: Mini did not answer in time', 'trash.restore: Mini answered outside the contract'])("a Linked machine that is away is named without the channel: %s", (reason) => {
    expect(trashReason(reason, { node: session })).toBe(reason.slice(reason.indexOf(': ') + 2))
  })

  it('the title stands only for the ids of its own Node: another Node a refusal names keeps its id', () => {
    expect(trashReason('Node other is pinned over Node 7c1e', { node: milk })).toBe('Node other is pinned over Note “Buy milk”')
  })

  it('a refused delete is not a step', async () => {
    const trash: TrashClient = {
      put: () => Promise.resolve({ ok: false, error: 'locked' }),
      restore: () => Promise.reject(new Error('never called')),
    }
    expect(await trashRecorded(PROJECT, 'orch', trash)).toBe('locked')
    expect(history().canUndo).toBe(false)
  })
})

// worfy-link ticket 07 (ADR-0053, point 3): ⌘Z undoes only this screen's own changes. A step whose
// Node another screen (a second window, a Linked machine) changed since is skipped with a notice.
// Every change main applies reaches the renderer's `layout.changed` handler, as main broadcasts it.
describe('history: changes made on another screen', () => {
  const SCREENS = 'screens-0a1b2c3d'
  const OTHER = 'another-screen'
  let sends: LayoutOpInput[]

  const here = () => store.get(SCREENS).layout
  const at = (id: string): LayoutNode | undefined => here().nodes.find((node) => node.id === id)
  /** This screen's Canvas: the operation goes to main with this screen's id; main answers with the revision. */
  const mine: LayoutChannel = {
    send: (op) => {
      sends.push(op)
      try {
        return Promise.resolve({ revision: store.apply(SCREENS, op, screenId()).revision })
      } catch (error) {
        return Promise.resolve(error instanceof Error ? error.message : String(error))
      }
    },
    layout: () => here(),
  }
  const gesture = (op: LayoutOpInput, group?: Group) => applyRecorded(SCREENS, op, mine, group)
  /** Another window or a Linked machine changes the Layout. */
  const other = (op: LayoutOpInput) => store.apply(SCREENS, op, OTHER)
  const steps = () => historyOf(SCREENS)
  const place = (id: string) => {
    const node = at(id)
    return node && { x: node.x, y: node.y }
  }
  const make = (id: string, x: number, y = 0) => store.apply(SCREENS, { op: 'create', node: { id, kind: 'note', x, y, w: 220, h: 120, data: { text: id } } })
  /** A trash in main, as src/main/ipc/trash.ts is: the Node's removal and return carry the screen. */
  const kept = new Map<string, LayoutNode>()
  let labels = 0
  const trash: TrashClient = {
    put: (projectId, nodeId) => {
      const node = store.get(projectId).layout.nodes.find((each) => each.id === nodeId)
      if (node === undefined) return Promise.resolve({ ok: false, error: `no ${nodeId}` })
      store.apply(projectId, { op: 'remove', id: nodeId }, screenId())
      labels += 1
      const label = `${labels}-${nodeId.padStart(8, '0')}`
      kept.set(label, node)
      return Promise.resolve({ ok: true, value: { label, trashedAt: 1, nodeId, kind: node.kind, title: null, hasFiles: false } })
    },
    restore: (projectId, label) => {
      const node = kept.get(label)
      if (node === undefined) return Promise.resolve({ ok: false, error: `no ${label}` })
      store.apply(projectId, { op: 'create', node }, screenId())
      return Promise.resolve({ ok: true, value: { label, trashedAt: 1, nodeId: node.id, kind: node.kind, title: null, hasFiles: false } })
    },
  }

  beforeEach(async () => {
    sends = []
    kept.clear()
    const { acceptLayoutChange } = await useLayoutModule()
    // main's broadcast: every change, whoever made it, with its screen and operation.
    store.onChange((change) => acceptLayoutChange(change))
  })

  it('a move of N that another screen moved since is skipped: nothing is sent, the notice is up, the next ⌘Z undoes the step before', async () => {
    make('m', 0)
    make('n', 400)
    await gesture({ op: 'move', id: 'm', x: 0, y: 300 })
    await gesture({ op: 'move', id: 'n', x: 400, y: 300 })
    other({ op: 'move', id: 'n', x: 900, y: 900 })
    sends = []

    expect(await steps().undo()).toBe('skipped')
    expect(sends).toEqual([])
    expect(place('n')).toEqual({ x: 900, y: 900 })
    expect(skippedToast()).toMatchObject({ kind: 'info', projectId: SCREENS, text: 'Not undone: this Node was changed on another screen', testId: 'undo-skipped' })

    expect(await steps().undo()).toBe(true)
    expect(place('m')).toEqual({ x: 0, y: 0 })
    expect(place('n')).toEqual({ x: 900, y: 900 })
    expect(steps().canUndo).toBe(false)
    // The skipped step is gone: ⇧⌘Z redoes the move of `m` only.
    expect(await steps().redo()).toBe(true)
    expect(place('m')).toEqual({ x: 0, y: 300 })
    expect(steps().canRedo).toBe(false)
  })

  it('the notice goes away by itself after a few seconds', async () => {
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    other({ op: 'move', id: 'n', x: 500, y: 500 })
    vi.useFakeTimers()
    try {
      expect(await steps().undo()).toBe('skipped')
      expect(skippedToast()).toBeDefined()
      vi.advanceTimersByTime(TOAST_MS - 1)
      expect(skippedToast()).toBeDefined()
      vi.advanceTimersByTime(1)
      expect(skippedToast()).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('another screen tagging N leaves the move of N undoable', async () => {
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    other({ op: 'tag', id: 'n', add: ['theirs'] })
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 0 })
    expect(at('n')?.tags).toEqual(['theirs'])
    expect(skippedToast()).toBeUndefined()
  })

  it('a change of N without a screen (main, an agent, an automatic writer) leaves the step as it was before', async () => {
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    store.apply(SCREENS, { op: 'move', id: 'n', x: 700, y: 700 })
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 0 })
  })

  it('a change of N this screen made without a step leaves the step undoable', async () => {
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    store.apply(SCREENS, { op: 'move', id: 'n', x: 700, y: 700 }, screenId())
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 0 })
  })

  it('a moveMany of three Nodes is skipped whole when another screen moved one of them; none moves', async () => {
    make('a', 0)
    make('b', 300)
    make('c', 600)
    await gesture({ op: 'moveMany', moves: [{ id: 'a', x: 0, y: 400 }, { id: 'b', x: 300, y: 400 }, { id: 'c', x: 600, y: 400 }] })
    other({ op: 'move', id: 'b', x: 300, y: 900 })
    sends = []
    expect(await steps().undo()).toBe('skipped')
    expect(sends).toEqual([])
    expect([place('a'), place('b'), place('c')]).toEqual([{ x: 0, y: 400 }, { x: 300, y: 900 }, { x: 600, y: 400 }])
    expect(steps().canUndo).toBe(false)
  })

  it('a gesture of several parts is skipped whole when one part is out of date', async () => {
    make('a', 0)
    make('b', 300)
    await grouped(async (group) => {
      await gesture({ op: 'move', id: 'a', x: 0, y: 400 }, group)
      await gesture({ op: 'tag', id: 'b', add: ['mine'] }, group)
    })
    other({ op: 'tag', id: 'b', remove: ['mine'], add: ['theirs'] })
    sends = []
    expect(await steps().undo()).toBe('skipped')
    expect(sends).toEqual([])
    expect(place('a')).toEqual({ x: 0, y: 400 })
  })

  it("another screen's removal of N makes any step of N out of date", async () => {
    make('n', 0)
    await gesture({ op: 'hide', id: 'n', hidden: true })
    other({ op: 'remove', id: 'n' })
    sends = []
    expect(await steps().undo()).toBe('skipped')
    expect(sends).toEqual([])
  })

  it('the same for ⇧⌘Z: an undone move of N that another screen moved since is not redone', async () => {
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    expect(await steps().undo()).toBe(true)
    other({ op: 'move', id: 'n', x: 800, y: 0 })
    sends = []
    expect(await steps().redo()).toBe('skipped')
    expect(sends).toEqual([])
    expect(place('n')).toEqual({ x: 800, y: 0 })
    expect(skippedToast()).toMatchObject({ kind: 'info', projectId: SCREENS, text: 'Not redone: this Node was changed on another screen' })
    expect(steps().canRedo).toBe(false)
  })

  it("⇧⌘Z after another screen's removal of N: the undone step is not redone", async () => {
    make('n', 0)
    await gesture({ op: 'tag', id: 'n', add: ['mine'] })
    expect(await steps().undo()).toBe(true)
    other({ op: 'remove', id: 'n' })
    expect(await steps().redo()).toBe('skipped')
  })

  it("another screen's change that reaches this one before main's answer to the step still makes it out of date", async () => {
    make('n', 0)
    // main applies the move, then the other screen's move, and only then does its answer arrive.
    const late: LayoutChannel = {
      send: (op) => {
        const revision = store.apply(SCREENS, op, screenId()).revision
        other({ op: 'move', id: 'n', x: 600, y: 600 })
        return Promise.resolve({ revision })
      },
      layout: () => here(),
    }
    await applyRecorded(SCREENS, { op: 'move', id: 'n', x: 0, y: 300 }, late)
    expect(await steps().undo()).toBe('skipped')
    expect(place('n')).toEqual({ x: 600, y: 600 })
  })

  it("another screen's change that main applied before this screen's undo does not stop the redo, even when it arrives late", async () => {
    const { acceptLayoutChange } = await useLayoutModule()
    make('n', 0)
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    const before = store.get(SCREENS).revision
    expect(await steps().undo()).toBe(true)
    // Another screen's change no later than the undo, forwarded late (as a Linked machine may).
    acceptLayoutChange({ ...store.get(SCREENS), revision: before + 1, screen: OTHER, op: { op: 'move', id: 'n', x: 5, y: 5 } })
    expect(await steps().redo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 300 })
  })

  it("another screen's change made before the step does not make it out of date", async () => {
    make('n', 0)
    other({ op: 'move', id: 'n', x: 0, y: 100 })
    await gesture({ op: 'move', id: 'n', x: 0, y: 300 })
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 100 })
  })

  it("another screen's change made before the step does not make it out of date when main's answer carries no revision", async () => {
    // A channel that applies the operation as `mine` does but does not tell the revision (SendAnswer undefined).
    const blind: LayoutChannel = {
      send: (op) => {
        sends.push(op)
        store.apply(SCREENS, op, screenId())
        return Promise.resolve(undefined)
      },
      layout: () => here(),
    }
    make('n', 0)
    other({ op: 'move', id: 'n', x: 0, y: 100 })
    expect(await applyRecorded(SCREENS, { op: 'move', id: 'n', x: 0, y: 300 }, blind)).toBeUndefined()
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 100 })
  })

  it('a deleted Node that another screen changed after ⌘Z brought it back is not deleted again by ⇧⌘Z', async () => {
    make('n', 0)
    expect(await trashRecorded(SCREENS, 'n', trash)).toBeUndefined()
    expect(await steps().undo()).toBe(true)
    expect(at('n')).toBeDefined()
    other({ op: 'move', id: 'n', x: 500, y: 0 })
    expect(await steps().redo()).toBe('skipped')
    expect(place('n')).toEqual({ x: 500, y: 0 })
  })

  it('deleting to the trash and bringing back without another screen work as before', async () => {
    make('a', 0)
    make('b', 300)
    expect(await deleteToTrash(SCREENS, [at('a')!, at('b')!], trash)).toEqual([])
    other({ op: 'create', node: { id: 'elsewhere', kind: 'note', x: 900, y: 900, w: 220, h: 120 } })
    expect(await steps().undo()).toBe(true)
    expect([at('a'), at('b')].every((node) => node !== undefined)).toBe(true)
    expect(await steps().redo()).toBe(true)
    expect([at('a'), at('b')]).toEqual([undefined, undefined])
  })
})
