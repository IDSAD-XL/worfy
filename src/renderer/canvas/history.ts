// Undo and redo of the user's changes to the Layout (ticket 30): ⌘Z and ⇧⌘Z on the Canvas.
//
// main stays the only writer of the Layout (ADR-0003). Undoing a step sends its inverse operation to
// main through the same channel as every other operation, and redoing sends the operation again;
// deleting to the trash is undone by restoring the entry (src/shared/ipc/trash.ts). The inverse is
// computed from the renderer's copy of the Layout just before the operation is sent.
//
// Only what the user does on the Canvas is recorded: the Canvas's LayoutOps (Canvas.tsx, the
// LayoutOpsContext of useLayout.ts) send the user's gestures through applyRecorded(), the gestures
// on an Epic frame too — its drag and its collapse button (sources/epics.ts, worfy-week ticket 08).
// Everything else writes the Layout without a step: main itself, an agent through the canvas MCP
// tools, and the renderer's automatic writers (the Session Nodes sync, the Subagent source), which
// call applyLayoutOp() directly. An undo after them only reverts the user's own step.
//
// One history per Project, HISTORY_DEPTH steps deep: a 41st step pushes out the oldest. A new step
// clears what could be redone. Several operations made by one gesture (a drag of three Nodes, a tag
// given to the selection) are one step when they are recorded into the Group that grouped() gives.
// Such a step takes its place in the history when its first operation is recorded, not when the
// gesture ends: a gesture that waits on main keeps its place below a gesture that started later.
// An undo asked for while main has not answered the last operation yet waits for that answer (History.after),
// so ⌘Z right after a change undoes that change and not the one before it (worfy-polish ticket 536). Of a gesture of
// several operations it waits for the first one main takes, or for the end when main refuses them all. After
// ANSWER_WAIT_MS it gives up: nothing is undone, and a toast says why.
//
// ⌘Z undoes only this screen's changes (worfy-link ticket 07, ADR-0053): a window of worfy, here or
// on a Linked machine, is a screen with its own history. Each step remembers the Nodes it changes,
// which side of them (place and size, visibility, data keys, tags, existence) and the Layout's
// revision after it. A `layout.changed` from another screen (screen.ts) with a later revision that
// changes the same side of the same Node puts the step out of date; ⌘Z on such a step drops it
// without sending anything and raises the notice (a toast, toast/toasts.ts). Changes without a
// screen — main, agents, the automatic writers — leave steps alone, as before.
//
// ⌘Z and ⇧⌘Z of a step of several Nodes (a group move, an archive, a restore, a gesture of several
// operations) leave out the Nodes that are gone from the Layout and change the rest (sendLeft); the
// step keeps naming all of them, so a Node that comes back is changed by the next ⇧⌘Z or ⌘Z of it. A
// step main refuses, and one none of whose Nodes is left, is dropped with a toast that says why.
//
// A Hide, Remove or Archive that takes a Session's last Node off the Canvas takes the Browsers that
// Session opened with it, in the same operation (src/main/layout/store.ts, ADR-0078 item 11), and
// leaves those the user took over or with unsaved changes as the user's own, without `openedBy`.
// ⌘Z of such a step brings all of it back (owner decision 2026-10-22, ADR-0078 Amendments): the
// Session's own inverse first, then each Browser main removed, at its former place, and `openedBy`
// for each it left with the user, with the user's takeover when they had one (browsersBack); not for
// a Session that does not come back, its Node gone from the Layout or archived again since (broughtBack). The Session
// is known by its Node: `/clear` gives a hidden one another conversation, which gets the Browsers. ⇧⌘Z
// sends the operation again with `keep`, so the same Browsers stay with the user. The step reads
// main's own Layout and takeovers before the operation (MainNow), not the window's copy. Deleting a Session Node to the trash is the same `remove` in main, and
// its ⌘Z — restoring the entry — brings the Browsers back the same way (trashRecorded).
//
// ⌘Z of a new Terminal and ⇧⌘Z of a closed one end a shell. While a command runs in it the person is asked first
// (close-question.ts, worfy-polish ticket 562). «Keep it» leaves the step on top of its stack, so the next press asks
// again; the presses made while the question was on its way go with it.
import { IMAGE_NODE_KIND } from '../../shared/ipc/canvas-images'
import { shownReason } from '../../shared/ipc/channels'
import { otherNodeReason, stillInBatch } from '../../shared/layout/derived'
import { isArchived, type ArchiveRule, type Layout, type LayoutNode, type LayoutOpInput } from '../../shared/layout/types'
import { TERMINAL_NODE_KIND } from '../../shared/ipc/terminal'
import { trashRefusal, type TrashEntry } from '../../shared/ipc/trash'
import { kindLabel, nodeTitle } from '../find/search-index'
import { invoke, windowMachine } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'
import { showToast } from '../toast/toasts'
import { askToClose } from './close-question'
import { screenId } from './screen'

/** How many steps can be undone. */
export const HISTORY_DEPTH = 40

/** How long an undo or a redo waits for main to answer the change sent before it; a Linked machine may be silent for 30 s. */
export const ANSWER_WAIT_MS = 5000

/**
 * main's answer to one operation: the reason it refused it, or, when it applied it, the revision of
 * the Layout after it — or undefined when the channel does not tell the revision.
 */
export type SendAnswer = string | { revision: number } | undefined

/** Resolves to the reason main refused it, or to what it applied (SendAnswer). */
export type Send = (op: LayoutOpInput) => Promise<SendAnswer>

const refusalOf = (answer: SendAnswer): string | undefined => (typeof answer === 'string' ? answer : undefined)
const revisionOf = (answer: SendAnswer): number | undefined => (typeof answer === 'object' ? answer.revision : undefined)

/** One step of the history: both directions resolve to the reason they were refused, or undefined. */
export interface HistoryStep {
  undo(): Promise<string | undefined>
  redo(): Promise<string | undefined>
  /**
   * Resolves when the step is complete. A gesture's step is in the history from its first operation
   * and complete when the gesture is over; a step without it is complete when pushed.
   */
  readonly complete?: Promise<void>
  /** True when another screen changed what this step changes since it was last done or undone. */
  stale?(): boolean
  /** The Terminals whose shells `direction` ends. */
  closes?(direction: Direction): readonly string[]
  /** The step leaves the history for good; it stops following the changes of other screens. */
  drop?(): void
}

/** What undo() and redo() did: true — done; false — nothing to do or main refused; 'skipped' — out of date. */
export type StepOutcome = boolean | 'skipped'

export class History {
  private past: HistoryStep[] = []
  private future: HistoryStep[] = []
  /** Undo and redo run one at a time, in the order they were asked for. */
  private queue: Promise<unknown> = Promise.resolve()
  /** The change sent to main last (after); it is in the history once main has answered. */
  private lastSent: Promise<unknown> = Promise.resolve()
  /** How many times the person kept a Terminal: a press made before the last one does nothing (run). */
  private kept = 0

  /**
   * `skipped` hears of every step dropped as out of date, `refused` of every one refused, with the direction asked for.
   * `mayClose` is asked before a step ends the shells of Terminals (HistoryStep.closes).
   */
  constructor(
    private readonly depth: number = HISTORY_DEPTH,
    private readonly skipped: (direction: Direction) => void = () => undefined,
    private readonly refused: (direction: Direction, reason: string) => void = () => undefined,
    private readonly mayClose: (terminals: readonly string[], direction: Direction) => Promise<boolean> = () => Promise.resolve(true),
  ) {}

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  /** The step ⌘Z would undo now. */
  get latest(): HistoryStep | undefined {
    return this.past.at(-1)
  }

  /**
   * Undoes `step` alone, wherever it stands among the steps done: the Undo of a toast, which names its own action. An
   * undone step leaves the history, and so does one whose Nodes another screen changed since: false then, as for a step
   * that is not there any more, and nothing is sent. Else resolves to undefined, or to the reason it was refused: a
   * read-only screen, or main's own. A refused step stays where it was, for ⌘Z.
   */
  undoStep(step: HistoryStep): Promise<string | undefined | false> {
    const next = this.queue.then(async () => {
      if (!this.past.includes(step)) return false
      const readOnly = readOnlyNow()
      if (readOnly !== null) return readOnly
      const stale = step.stale?.() === true
      const error = stale ? undefined : await step.undo()
      if (error !== undefined) return error
      // A step pushed meanwhile may have taken this one out by the depth.
      this.past = this.past.filter((each) => each !== step)
      step.drop?.()
      return stale ? false : undefined
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  /** How many steps can be undone now. */
  get size(): number {
    return this.past.length
  }

  push(step: HistoryStep): void {
    this.past.push(step)
    if (this.past.length > this.depth) dropAll(this.past.splice(0, this.past.length - this.depth))
    this.dropRedo()
  }

  /**
   * `change`, sent to main now, is in the history once it resolves: an undo or a redo asked for before that waits for it
   * (ANSWER_WAIT_MS at most), unless a newer change was sent meanwhile. An older one that still waits holds nothing.
   */
  after<T>(change: Promise<T>): Promise<T> {
    this.lastSent = change.catch(() => undefined)
    return change
  }

  /** A change was made that belongs to a step already in the history: what was undone can no longer be redone. */
  dropRedo(): void {
    dropAll(this.future)
    this.future = []
  }

  /**
   * Undoes the latest step. Resolves to false when there was nothing to undo or main refused the
   * inverse (the Node is gone, an agent removed it): such a step is dropped, not retried, and a toast
   * says why. Resolves to 'skipped' when another screen changed the step's Nodes since (worfy-link ticket 07): the step
   * is dropped whole, nothing is sent, and the notice goes up; the next ⌘Z undoes the step below.
   *
   * When the latest step is a gesture still waiting on main, the undo waits for the gesture to be
   * over and then undoes all of it. Undoing only the operations recorded so far would let the rest
   * land afterwards and leave the Node where it never was, neither before nor after the gesture.
   */
  undo(): Promise<StepOutcome> {
    return this.run(() => this.past, 'undo', (step) => this.future.push(step))
  }

  /** Redoes the latest undone step; false when there was none or main refused it, 'skipped' as for undo(). */
  redo(): Promise<StepOutcome> {
    return this.run(() => this.future, 'redo', (step) => this.past.push(step))
  }

  clear(): void {
    dropAll(this.past)
    dropAll(this.future)
    this.past = []
    this.future = []
  }

  private run(stack: () => HistoryStep[], direction: Direction, done: (step: HistoryStep) => void): Promise<StepOutcome> {
    // From the press on, not from its turn: presses made while main is silent give up together.
    const answered = inTime(this.lastSent)
    const { kept } = this
    const next = this.queue.then(async () => {
      const known = await answered
      if (this.kept !== kept) return false
      // A read-only screen (worfy-link ticket 25) changes nothing; the steps stay for when it may again.
      if (readOnlyNow() !== null) return false
      // The step below is not the one the person means, so nothing is undone.
      if (!known) {
        this.refused(direction, NOT_ANSWERED)
        return false
      }
      // Wait until the latest step is complete; another gesture may take the top meanwhile.
      for (let top = stack().at(-1); top?.complete !== undefined; ) {
        await top.complete
        const now = stack().at(-1)
        if (now === top) break
        top = now
      }
      const step = stack().at(-1)
      if (step === undefined) return false
      const closes = step.stale?.() === true ? [] : (step.closes?.(direction) ?? [])
      if (closes.length > 0 && !(await this.mayClose(closes, direction))) {
        this.kept += 1
        return false
      }
      // Read again: a change that ended while the person was asked may stand above the step, or have dropped it.
      const at = stack().lastIndexOf(step)
      if (at === -1) return false
      stack().splice(at, 1)
      if (step.stale?.() === true) {
        step.drop?.()
        this.skipped(direction)
        return 'skipped'
      }
      const error = await step[direction]()
      if (error !== undefined) {
        console.error(`${direction} was refused:`, error)
        step.drop?.()
        this.refused(direction, error)
        return false
      }
      done(step)
      return true
    })
    this.queue = next.catch(() => undefined)
    return next
  }
}

type Direction = 'undo' | 'redo'

/** Why an undo or a redo did nothing when main was silent for ANSWER_WAIT_MS. */
const NOT_ANSWERED = 'the last change is not saved yet'

/** True once `change` is over, false when it still goes on after ANSWER_WAIT_MS. `change` does not reject. */
const inTime = (change: Promise<unknown>): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ANSWER_WAIT_MS)
    void change.then(() => {
      clearTimeout(timer)
      resolve(true)
    })
  })

const dropAll = (steps: readonly HistoryStep[]): void => {
  for (const step of steps) step.drop?.()
}

const histories = new Map<string, History>()

/** The history of a Project's Canvas, made on first use. */
export function historyOf(projectId: string): History {
  let history = histories.get(projectId)
  if (history === undefined) {
    history = new History(HISTORY_DEPTH, (direction) => showSkipped(projectId, direction), (direction, reason) => showRefused(projectId, direction, reason), async (terminals, direction) => (await askToClose(projectId, terminals, direction)) !== 'keep')
    histories.set(projectId, history)
  }
  return history
}

/** Forgets every Project's history and what other screens changed; tests start from a clean one. */
export function resetHistories(): void {
  histories.clear()
  watches.clear()
}

// ── Changes made on another screen (worfy-link ticket 07) ────────────────────────────────────────

/** The notice of a skipped step, as the toast (toast/toasts.ts) shows it. */
const SKIPPED_TEXT: Record<Direction, string> = {
  undo: 'Not undone: this Node was changed on another screen',
  redo: 'Not redone: this Node was changed on another screen',
}

/**
 * The notice that ⌘Z or ⇧⌘Z skipped a step another screen had changed since: an `info` toast of
 * the Project, one per Project, so a second skip shows afresh and starts its time again.
 */
function showSkipped(projectId: string, direction: Direction): void {
  showToast({ kind: 'info', key: `undo-skipped:${projectId}`, projectId, text: SKIPPED_TEXT[direction], testId: 'undo-skipped' })
}

/** The toast of a step that was refused. "Did not finish": the other parts of a gesture's step may be done (combine). */
function showRefused(projectId: string, direction: Direction, reason: string): void {
  const what = direction === 'undo' ? 'Undo' : 'Redo'
  showToast({ kind: 'error', key: `undo-refused:${projectId}`, projectId, text: `${what} did not finish: ${reason}`, testId: 'undo-refused' })
}

/**
 * A side of a Node an operation changes: its place and size (`move`, `moveMany`, `resize`, `pin`,
 * `restore`), its visibility (`hide`, `archive`, `restore`), one key of its data (`patchData`), its
 * tags (`tag`), its Keep flag (`keep`) or its existence (`create`, `remove`, the trash). Existence
 * meets every side: a Node removed or brought back is changed whole. A `touch` changes no side.
 */
type Side = 'place' | 'visibility' | 'tags' | 'keep' | 'existence' | `data:${string}`

/** The sides of each Node an operation changes, by Node id. */
export type Footprint = ReadonlyMap<string, ReadonlySet<Side>>

/** What `op` changes, Node by Node; nothing for a `create` without an id. */
export function footprintOf(op: LayoutOpInput): Footprint {
  const one = (id: string, ...sides: Side[]): Footprint => new Map([[id, new Set(sides)]])
  switch (op.op) {
    case 'create':
      return op.node.id === undefined ? new Map() : one(op.node.id, 'existence')
    case 'remove':
      return one(op.id, 'existence')
    case 'move':
    case 'resize':
    case 'pin':
      return one(op.id, 'place')
    case 'moveMany':
      return new Map(op.moves.map(({ id }) => [id, new Set<Side>(['place'])]))
    case 'hide':
      return one(op.id, 'visibility')
    case 'tag':
      return one(op.id, 'tags')
    case 'patchData':
      return one(op.id, ...Object.keys(op.data).map((key): Side => `data:${key}`))
    case 'archive':
      return new Map(op.nodes.map(({ id }) => [id, new Set<Side>(['visibility'])]))
    case 'restore':
      return new Map(op.ids.map((id) => [id, new Set<Side>(['visibility', 'place'])]))
    case 'keep':
      return one(op.id, 'keep')
    case 'touch':
      return new Map()
  }
}

/** True when the two change a common side of a common Node. */
function overlaps(a: Footprint, b: Footprint): boolean {
  for (const [id, sides] of a) {
    const theirs = b.get(id)
    if (theirs === undefined) continue
    if (sides.has('existence') || theirs.has('existence')) return true
    for (const side of sides) if (theirs.has(side)) return true
  }
  return false
}

/** One change of the Layout as `layout.changed` tells it. */
export interface LayoutChangeNote {
  projectId: string
  revision: number
  /** The screen that sent the operation; null without one (main, an agent, an automatic writer). */
  screen: string | null
  op: LayoutOpInput
}

interface Seen {
  revision: number
  /** True for this screen's own change. */
  own: boolean
  footprint: Footprint
}

/** How many of a Project's latest changes made with a screen are kept to compare later steps with. */
const SEEN_KEPT = 200

/**
 * The changes of one Project's Layout made with a screen, as they arrive, and the marks of the
 * steps that follow them. The latest few are kept: main's answer to a step can arrive after the
 * broadcast of another screen's change that main applied later.
 */
class Watch {
  readonly seen: Seen[] = []
  readonly marks = new Set<Mark>()

  note(change: Seen): void {
    this.seen.push(change)
    if (this.seen.length > SEEN_KEPT) this.seen.splice(0, this.seen.length - SEEN_KEPT)
    if (!change.own) for (const mark of this.marks) mark.see(change)
  }

  /** The revision of the latest change here; undefined before any. */
  latest(): number | undefined {
    return this.seen.at(-1)?.revision
  }

  /**
   * The revision of this screen's latest change of `footprint` later than `after` — the change a
   * trash call just made, which main broadcasts before it answers; undefined when it is not here.
   */
  ownRevision(footprint: Footprint, after: number | undefined): number | undefined {
    for (let index = this.seen.length - 1; index >= 0; index -= 1) {
      const change = this.seen[index]!
      if (after !== undefined && change.revision <= after) return undefined
      if (change.own && overlaps(change.footprint, footprint)) return change.revision
    }
    return undefined
  }
}

const watches = new Map<string, Watch>()

function watchOf(projectId: string): Watch {
  let watch = watches.get(projectId)
  if (watch === undefined) {
    watch = new Watch()
    watches.set(projectId, watch)
  }
  return watch
}

/**
 * What one part of a step changed and whether another screen has changed it since. `revision` is
 * the Layout's revision after the part was last done or undone; undefined when the channel did not
 * tell it, and then every change of another screen that arrives from now on counts.
 */
class Mark {
  private out = false

  constructor(
    private readonly watch: Watch,
    private readonly footprint: Footprint,
    private revision: number | undefined,
  ) {
    watch.marks.add(this)
    this.catchUp()
  }

  get stale(): boolean {
    return this.out
  }

  see(change: Seen): void {
    if (this.out || (this.revision !== undefined && change.revision <= this.revision)) return
    if (overlaps(this.footprint, change.footprint)) this.out = true
  }

  /** The part was undone or redone: the Layout's revision after that, if known. */
  moved(revision: number | undefined): void {
    this.revision = revision
    this.catchUp()
  }

  drop(): void {
    this.watch.marks.delete(this)
  }

  /** Another screen's changes that arrived before main's answer and came after it. */
  private catchUp(): void {
    if (this.revision === undefined) return
    for (const change of this.watch.seen) if (!change.own) this.see(change)
  }
}

/**
 * Hears every `layout.changed` (useLayout.ts subscribes it): a change another screen made puts the
 * steps it meets out of date. A change without a screen is not followed.
 */
export function noteLayoutChange(change: LayoutChangeNote): void {
  if (change.screen === null) return
  watchOf(change.projectId).note({ revision: change.revision, own: change.screen === screenId(), footprint: footprintOf(change.op) })
}

/** The step's undo and redo, with its mark keeping track of other screens' changes; `closes` as HistoryStep has it. */
function marked(mark: Mark, step: { undo(): Promise<SendAnswer>; redo(): Promise<SendAnswer> }, closes: (direction: Direction) => readonly string[]): HistoryStep {
  const run = async (direction: Direction): Promise<string | undefined> => {
    const answer = await step[direction]()
    const refusal = refusalOf(answer)
    if (refusal === undefined) mark.moved(revisionOf(answer))
    return refusal
  }
  return { undo: () => run('undo'), redo: () => run('redo'), stale: () => mark.stale, closes, drop: () => mark.drop() }
}

const nodeOf = (layout: Layout, id: string): LayoutNode | undefined => layout.nodes.find((node) => node.id === id)

/** The kind of a Browser Node (BROWSER_KIND of nodes/browser-frame.ts and of src/main/layout/store.ts). */
const BROWSER_KIND = 'browser'

/** The Nodes `op` takes off the Canvas, by id: those it hides, removes or archives. */
function takenOff(op: LayoutOpInput): string[] {
  if (op.op === 'hide') return op.hidden ? [op.id] : []
  if (op.op === 'remove') return [op.id]
  if (op.op === 'archive') return op.nodes.map(({ id }) => id)
  return []
}

/** What main has now, read before an operation that may take a Session's Browsers off the Canvas. */
export interface MainNow {
  layout: Layout
  /** The Browsers the user has taken over from the Session that drove them («Return control to Claude» not pressed). */
  takenOver: ReadonlySet<string>
}

/**
 * main's own Layout of the Project and its taken-over Browsers now — not the window's copy, which a
 * Browser opened a moment ago may not have reached yet; undefined when either cannot be read.
 */
export async function mainNowOf(projectId: string): Promise<MainNow | undefined> {
  const [layout, controls] = await Promise.all([invoke('layout.get', { projectId }), invoke('browser.control.list', { projectId })])
  if (!layout.ok || !controls.ok) return undefined
  return { layout: layout.value.layout, takenOver: new Set(controls.value.controls.filter((control) => control.mode === 'user').map((control) => control.nodeId)) }
}

/** The user has Browser `nodeId` taken over from Session `sessionId` again (browser.control.hold). */
export async function holdTakeover(projectId: string, nodeId: string, sessionId: string): Promise<void> {
  const result = await invoke('browser.control.hold', { projectId, nodeId, sessionId })
  if (!result.ok) console.error(`undo could not give the takeover of Browser ${nodeId} back to the user:`, result.error)
}

/** The Browsers an operation took off the Canvas with their Session, and those main left with the user. */
export interface BrowsersBack {
  /** Each Browser main removed, as it was before: at its former place; `from`, the Nodes of its Session the operation took. */
  removed: { node: LayoutNode; from: string[] }[]
  /** Each Browser main left with the user without its Session: that Session and its Nodes, and whether the user had it taken over. */
  kept: { id: string; session: string; from: string[]; takenOver: boolean }[]
}

/**
 * What `sent` did to the Browsers of the Sessions it took off the Canvas, read from main's Layout
 * `before` it applied it and the Layout `after`; `takenOver` — the Browsers the user had taken over
 * before it (MainNow). Empty for an operation that takes no Session off the Canvas or took no
 * Browser with it.
 */
export function browsersBack(before: Layout, after: Layout, sent: LayoutOpInput, takenOver: ReadonlySet<string> = new Set()): BrowsersBack {
  const back: BrowsersBack = { removed: [], kept: [] }
  const sessions = new Map<string, string[]>()
  for (const id of takenOff(sent)) {
    const session = conversationOf(nodeOf(before, id))
    if (session !== undefined) sessions.set(session, [...(sessions.get(session) ?? []), id])
  }
  for (const node of before.nodes) {
    const session = node.data.openedBy
    if (node.kind !== BROWSER_KIND || typeof session !== 'string') continue
    const from = sessions.get(session)
    if (from === undefined) continue
    const now = nodeOf(after, node.id)
    if (now === undefined) back.removed.push({ node, from })
    else if (typeof now.data.openedBy !== 'string') back.kept.push({ id: node.id, session, from, takenOver: takenOver.has(node.id) })
  }
  return back
}

/** The conversation Node `node` shows. */
function conversationOf(node: LayoutNode | undefined): string | undefined {
  const session = node?.data.sessionId
  return typeof session === 'string' && session !== '' ? session : undefined
}

/**
 * What of `back` an undo that made `layout` brings back: the Browsers of the Sessions whose Node is there again, each
 * for the conversation that Node shows now — another one after a `/clear` meanwhile. A Node that shows none any more has
 * no Session to give a Browser to: a removed one goes to main as it was, which puts it back as the user's own
 * (nodePutBack, src/main/browser/carry.ts), and a kept one stays the user's.
 */
function broughtBack({ removed, kept }: BrowsersBack, layout: Layout): BrowsersBack {
  const here = (from: readonly string[]): LayoutNode[] => layout.nodes.filter((node) => from.includes(node.id) && !isArchived(node))
  const now = (from: readonly string[]): string | undefined => here(from).map(conversationOf).find((session) => session !== undefined)
  return {
    removed: removed.flatMap(({ node, from }) => {
      if (here(from).length === 0) return []
      const session = now(from)
      return [{ node: session === undefined ? node : { ...node, data: { ...node.data, openedBy: session } }, from }]
    }),
    kept: kept.flatMap((browser) => {
      const session = now(browser.from)
      return session === undefined ? [] : [{ ...browser, session }]
    }),
  }
}

/** Where the Browsers of a step are brought back: main's Layout, and the takeover of Browsers. */
interface BringBackTo {
  send: Send
  hold?(nodeId: string, sessionId: string): Promise<void>
}

/**
 * The undo of what `back` tells: each removed Browser created again as it was, each kept one given
 * its Session back and, when the user had it taken over, the takeover too. A refusal is told to the
 * log and does not stop the rest: the Session is back by then.
 */
async function bringBack(back: BrowsersBack, to: BringBackTo): Promise<void> {
  const refused = (id: string, refusal: string | undefined): boolean => {
    if (refusal !== undefined) console.error(`undo could not bring back Browser ${id}:`, refusal)
    return refusal !== undefined
  }
  for (const { node } of back.removed) refused(node.id, refusalOf(await to.send({ op: 'create', node })))
  for (const { id, session, takenOver } of back.kept) {
    if (refused(id, refusalOf(await to.send({ op: 'patchData', id, data: { openedBy: session } })))) continue
    if (takenOver) await to.hold?.(id, session)
  }
}

/** `op` leaving Browsers `keep` with the user (keepBrowsersSchema); `op` itself when there are none. */
export function keeping(op: LayoutOpInput, keep: readonly string[] = []): LayoutOpInput {
  if (keep.length === 0) return op
  return op.op === 'hide' || op.op === 'remove' || op.op === 'archive' ? { ...op, keep: [...keep] } : op
}

/** Both directions of a recorded operation; redo may name the Browsers its Session leaves with the user. */
interface Both {
  undo(): Promise<SendAnswer>
  redo(keep?: readonly string[]): Promise<SendAnswer>
}

const keptIds = (back: BrowsersBack): string[] => back.kept.map(({ id }) => id)

/**
 * `both` of a step whose operation `sent` may take a Session's Browsers with it: undo brings back
 * `first` — browsersBack() of the operation as it was applied — after the Session's own inverse;
 * redo sends the operation again with the same Browsers left with the user (`keep`), and reads
 * afresh what then went.
 */
function withBrowsers(channel: LayoutChannel, sent: LayoutOpInput, first: BrowsersBack, both: Both): Both {
  let back = first
  return {
    async undo() {
      const answer = await both.undo()
      if (refusalOf(answer) !== undefined) return answer
      await bringBack(broughtBack(back, channel.layout()), { send: channel.send, hold: channel.hold })
      return answer
    },
    async redo() {
      const now = await channel.mainNow?.()
      const before = now?.layout ?? channel.layout()
      const answer = await both.redo(keptIds(back))
      if (refusalOf(answer) === undefined) back = browsersBack(before, channel.layout(), sent, now?.takenOver)
      return answer
    },
  }
}

/** How an operation is recorded. */
export interface RecordOptions {
  /**
   * Record a `patchData` too. By default a Node's data is not a step (a note's text has its own
   * undo); a gesture whose whole effect is a data key, as collapsing an Epic frame, asks for it.
   */
  data?: boolean
}

/**
 * The operation that reverts `op` on `layout`, or undefined when `op` is not recorded: a Node's
 * data unless `options.data` (a note's text has its own undo), a Node that is not there. A `create` must carry its id (applyRecorded() gives it one).
 * A `restore` is reverted by several operations, sent in their order.
 */
export function inverseOf(layout: Layout, op: LayoutOpInput, options: RecordOptions = {}): LayoutOpInput | LayoutOpInput[] | undefined {
  // A touch changes nothing to undo. The timer's `archive` comes from main without a screen and is
  // never recorded (ADR-0076); the user's — «Archive finished sessions now» (worfy-canvas 08) — is
  // undone by a `restore` of the Nodes it took. The user's `restore` is undone by several
  // operations: archiving the Nodes again and moving them back (restoreInverse).
  if (op.op === 'touch') return undefined
  if (op.op === 'archive') return archiveInverse(layout, op)
  if (op.op === 'restore') return restoreInverse(layout, op)
  if (op.op === 'patchData') return options.data === true ? dataInverse(layout, op) : undefined
  if (op.op === 'create') return op.node.id === undefined ? undefined : { op: 'remove', id: op.node.id }
  if (op.op === 'moveMany') {
    // The same group operation with the old places: main checks the group as a whole again (ADR-0038).
    const moves = op.moves.flatMap(({ id }) => {
      const node = nodeOf(layout, id)
      return node === undefined ? [] : [{ id, x: node.x, y: node.y }]
    })
    // The undo of a layout command (Tidy up, Arrange by Epic) is no more the user's work with each Node than the command
    // was: marked as it was, it does not start the archive's clock of every Session again (ADR-0076; worfy-polish ticket 553).
    return moves.length === 0 ? undefined : { op: 'moveMany', ...(op.arrange === true ? { arrange: true as const } : {}), moves }
  }
  const before = nodeOf(layout, op.id)
  if (before === undefined) return undefined
  switch (op.op) {
    case 'move':
      return { op: 'move', id: op.id, x: before.x, y: before.y }
    case 'resize':
      return { op: 'resize', id: op.id, w: before.w, h: before.h, x: before.x, y: before.y }
    case 'hide':
      return before.hidden === op.hidden ? undefined : { op: 'hide', id: op.id, hidden: before.hidden }
    case 'remove':
      return { op: 'create', node: before }
    case 'pin':
      return { op: 'pin', id: op.id, pinned: before.pinned, x: before.x, y: before.y, w: before.w, h: before.h }
    case 'tag': {
      const had = new Set(before.tags)
      const removed = new Set(op.remove ?? [])
      // What the operation added must go again, what it took away must come back.
      const add = [...removed].filter((tag) => had.has(tag))
      const remove = [...new Set(op.add ?? [])].filter((tag) => !had.has(tag) && !removed.has(tag))
      return add.length === 0 && remove.length === 0 ? undefined : { op: 'tag', id: op.id, add, remove }
    }
    case 'keep': {
      const had = before.keep === true
      return had === op.keep ? undefined : { op: 'keep', id: op.id, keep: had }
    }
  }
}

/**
 * What takes back an `archive` the user sent: a `restore` of the Nodes it takes off the Canvas —
 * those there and not archived yet; nothing when there is none. Each Node comes back at its place
 * when it is clear, else at the nearest clear one (ADR-0038).
 */
function archiveInverse(layout: Layout, op: Extract<LayoutOpInput, { op: 'archive' }>): LayoutOpInput | undefined {
  const ids = op.nodes.flatMap(({ id }) => {
    const node = nodeOf(layout, id)
    return node === undefined || node.archived != null ? [] : [id]
  })
  return ids.length === 0 ? undefined : { op: 'restore', ids }
}

/**
 * What takes back the Nodes a `restore` brings back: one `archive` per batch, each Node with the
 * rule and the time of its record, then a move of each to the place it had in the archive. The
 * restore may have put a Node elsewhere (its old place was taken, ADR-0038); archived first, the
 * Node is off the plane and in nobody's way, so the move puts it exactly back. Undefined when none
 * of them is archived (the restore changes nothing).
 */
function restoreInverse(layout: Layout, op: Extract<LayoutOpInput, { op: 'restore' }>): LayoutOpInput[] | undefined {
  const batches = new Map<string, { id: string; rule: ArchiveRule; at: number }[]>()
  const moves: { id: string; x: number; y: number }[] = []
  for (const id of op.ids) {
    const node = nodeOf(layout, id)
    const record = node?.archived
    if (node === undefined || record == null) continue
    const batch = batches.get(record.batch) ?? []
    batches.set(record.batch, [...batch, { id, rule: record.rule, at: record.at }])
    // A pinned Node keeps screen pixels and is not moved by a restore.
    if (!node.pinned) moves.push({ id, x: node.x, y: node.y })
  }
  if (batches.size === 0) return undefined
  const archives: LayoutOpInput[] = [...batches].map(([batch, nodes]) => ({ op: 'archive', batch, nodes }))
  if (moves.length === 0) return archives
  return [...archives, moves.length === 1 ? { op: 'move', ...moves[0]! } : { op: 'moveMany', moves }]
}

/**
 * A `patchData` that puts back the old values of the keys `op` patches. A key the Node did not have
 * comes back as null: main merges data and cannot drop a key, and a reader takes null as absent
 * (sources/epics.ts reads a `collapsed` that is not a boolean as the default). Undefined when the
 * Node is not there or `op` changes nothing.
 */
function dataInverse(layout: Layout, op: Extract<LayoutOpInput, { op: 'patchData' }>): LayoutOpInput | undefined {
  const before = nodeOf(layout, op.id)
  if (before === undefined) return undefined
  const keys = Object.keys(op.data)
  const old = (key: string): unknown => (Object.hasOwn(before.data, key) ? before.data[key] : null)
  if (keys.every((key) => JSON.stringify(old(key)) === JSON.stringify(op.data[key]))) return undefined
  return { op: 'patchData', id: op.id, data: Object.fromEntries(keys.map((key) => [key, old(key)])) }
}

/**
 * The steps of one gesture, gathered while it runs into one step of the history. That step is pushed
 * when the first of them is recorded, so it keeps its place below a gesture that started later and
 * ended sooner; it is complete when grouped() closes the group. The group is handed to every
 * operation of the gesture explicitly, so an operation of another gesture that finishes meanwhile
 * never joins it: it is a step of its own, below this one when it finishes before the first step
 * here is recorded.
 */
export class Group {
  private readonly steps: HistoryStep[] = []
  private projectId: string | undefined
  private open = true
  private finish: () => void = () => undefined
  private readonly complete = new Promise<void>((resolve) => (this.finish = resolve))
  private begun = false
  private know: () => void = () => undefined
  /** Resolves once its step is in the history, or the gesture is over without one. */
  private readonly known = new Promise<void>((resolve) => (this.know = resolve))

  /** Takes the step unless the gesture is over or the step is of another Project. */
  add(projectId: string, step: HistoryStep): boolean {
    if (!this.open) return false
    this.projectId ??= projectId
    if (this.projectId !== projectId) return false
    this.steps.push(step)
    const history = historyOf(projectId)
    if (this.steps.length === 1) {
      history.push({ ...combine(this.steps), complete: this.complete })
      this.know()
    } else history.dropRedo()
    return true
  }

  /**
   * An operation of the gesture is sent to main. From the first one on an undo waits for the step of the gesture, also
   * when main refuses that operation and the next ones are still to be sent; one that meets the step in the history
   * waits for the end of the gesture by itself (`complete`). False once the gesture is over: the operation is on its own.
   */
  sends(projectId: string): boolean {
    if (!this.open) return false
    if (!this.begun) void historyOf(projectId).after(this.known)
    this.begun = true
    return true
  }

  close(): void {
    this.open = false
    this.know()
    this.finish()
  }
}

/** Sends one change of the user (`send`); an undo asked for before main has answered waits for it (History.after). */
function sendNow<T>(projectId: string, group: Group | undefined, send: () => Promise<T>): Promise<T> {
  return group?.sends(projectId) === true ? send() : historyOf(projectId).after(send())
}

/**
 * Several steps that are undone and redone as one: undone newest first, redone in order. The list is
 * read when the step runs, so the parts a gesture records later belong to it. It is out of date when
 * one of its parts is: a gesture is skipped whole.
 */
function combine(steps: readonly HistoryStep[]): HistoryStep {
  const each = async (list: readonly HistoryStep[], direction: 'undo' | 'redo'): Promise<string | undefined> => {
    let first: string | undefined
    let gone = 0
    // Every part runs, even after one was refused; the first refusal is the step's answer. A part
    // whose Nodes are gone is left out, unless they all are.
    for (const step of list) {
      const error = await step[direction]()
      if (error === NODES_GONE) gone += 1
      else first ??= error
    }
    return first ?? (gone === list.length ? NODES_GONE : undefined)
  }
  return {
    undo: () => each([...steps].reverse(), 'undo'),
    redo: () => each(steps, 'redo'),
    stale: () => steps.some((step) => step.stale?.() === true),
    closes: (direction) => steps.flatMap((step) => step.closes?.(direction) ?? []),
    drop: () => dropAll(steps),
  }
}

/** Adds a step to the gesture's group, or to the Project's history when there is none or the group does not take it. */
export function record(projectId: string, step: HistoryStep, group?: Group): void {
  if (group?.add(projectId, step) === true) return
  historyOf(projectId).push(step)
}

/** Runs `make` with a new Group; the steps recorded into that group become one step of the history. */
export async function grouped<T>(make: (group: Group) => Promise<T>): Promise<T> {
  const group = new Group()
  try {
    return await make(group)
  } finally {
    group.close()
  }
}

/**
 * The operation one drag of Layout Nodes sends: a `move` for one Node, one `moveMany` for several.
 * One drag is one operation and one step of the history, however many Nodes it moved, and main
 * checks the dragged Nodes as one group, so none of them is put off a neighbour from the same
 * selection that has not moved yet (ADR-0038).
 */
export function dropOperation(dragged: readonly { id: string; position: { x: number; y: number } }[]): LayoutOpInput | undefined {
  const moves = dragged.map((node) => ({ id: node.id, x: node.position.x, y: node.position.y }))
  if (moves.length === 0) return undefined
  return moves.length === 1 ? { op: 'move', ...moves[0]! } : { op: 'moveMany', moves }
}

const newNodeId = (): string => crypto.randomUUID()

/** What a recorded operation goes through. */
export interface LayoutChannel {
  /** Sends one operation to main. */
  send: Send
  /** The Project's Layout as the renderer has it now (main's latest answer). */
  layout(): Layout
  /** main's own Layout and taken-over Browsers now (mainNowOf); absent — the window's copy stands in, and no takeover is known. */
  mainNow?(): Promise<MainNow | undefined>
  /** The user has Browser `nodeId` taken over from Session `sessionId` again (holdTakeover). */
  hold?(nodeId: string, sessionId: string): Promise<void>
  /** The title a Node shows that its data does not hold (a Session's); null or absent — the data tells it. */
  titleOf?(node: LayoutNode): string | null
}

type NodeInput = Extract<LayoutOpInput, { op: 'create' }>['node']

/**
 * Taking a Node away and bringing it back. What comes back is the Node as it was when it was last
 * taken away, read from the Layout at that moment: the text typed into a note after it was created
 * (patchData, not a step of its own) comes back with it. One whose Session got another Node since — not one of `before`,
 * the Nodes there as it was taken — stays away, as from the Trash: the Session is on the Canvas once.
 */
function takeAndBring(id: string, first: NodeInput, channel: LayoutChannel, before: readonly LayoutNode[] = []): { take(keep?: readonly string[]): Promise<SendAnswer>; bring(): Promise<SendAnswer> } {
  let kept: NodeInput = first
  let beside = before.map((node) => node.id)
  return {
    take(keep) {
      const { nodes } = channel.layout()
      const now = nodes.find((node) => node.id === id)
      if (now !== undefined) [kept, beside] = [now, nodes.map((node) => node.id)]
      return channel.send(keeping({ op: 'remove', id }, keep))
    },
    async bring() {
      const { nodes } = (await channel.mainNow?.())?.layout ?? channel.layout()
      return otherNodeReason(kept, nodes, beside) ?? channel.send({ op: 'create', node: kept })
    },
  }
}

/**
 * The undo of an `archive` the user sent: a `restore` of the Nodes main archived in its batch, read
 * from the Layout when the undo runs. A Node main refused (Keep, a live Session) and the timer
 * archived later in a batch of its own stays in the archive; nothing is sent when no Node is left
 * there, and the step is refused when they are all gone from the Layout.
 */
function restoreBatch(channel: LayoutChannel, op: Extract<LayoutOpInput, { op: 'archive' }>): Promise<SendAnswer> {
  const layout = channel.layout()
  const ids = stillInBatch(layout.nodes, op.batch, op.nodes.map(({ id }) => id))
  if (ids.length > 0) return channel.send({ op: 'restore', ids })
  return Promise.resolve(leftOf(op, layout) === undefined ? NODES_GONE : undefined)
}

/** Why a step none of whose Nodes is left is not undone or redone. */
const NODES_GONE = 'the Nodes it changed are no longer on the Canvas'

/** `op` for those of its Nodes that `layout` has; undefined when it has none of them. */
function leftOf(op: LayoutOpInput, layout: Layout): LayoutOpInput | undefined {
  const here = ({ id }: { id: string }): boolean => nodeOf(layout, id) !== undefined
  switch (op.op) {
    case 'create':
      return op
    case 'moveMany': {
      const moves = op.moves.filter(here)
      return moves.length === 0 ? undefined : { ...op, moves }
    }
    case 'archive': {
      const nodes = op.nodes.filter(here)
      return nodes.length === 0 ? undefined : { ...op, nodes }
    }
    case 'restore': {
      const ids = op.ids.filter((id) => here({ id }))
      return ids.length === 0 ? undefined : { ...op, ids }
    }
    default:
      return here(op) ? op : undefined
  }
}

/** main's `reason` to refuse `op`, with the title of each Node in place of its id: a person never reads an id. */
export function named(reason: string, op: LayoutOpInput, layout: Layout, channel: LayoutChannel): string {
  const nameOf = (id: string, gone = 'a Node that is gone'): string => {
    const node = nodeOf(layout, id)
    return node === undefined ? gone : `“${channel.titleOf?.(node) ?? nodeTitle(node) ?? kindLabel(node.kind)}”`
  }
  const ids = footprintOf(op)
  // As main writes them (src/main/layout/store.ts): "The Layout has no Node with id <id>", "Node <id> is …", "the archive
  // time of <id> is …". The first is a sentence of its own here: a person knows no Layout.
  const said = reason.replace(/The Layout has no Node with id ([^\s;]+)/g, (words, id: string) => (ids.has(id) ? `${nameOf(id, 'The Node')} is no longer on the Canvas` : words))
  return said.replace(/(Node with id |Node |(?<=time of ))([^\s;]+)/g, (words, _before, id: string) => (ids.has(id) ? nameOf(id) : words))
}

/**
 * Sends the undo or redo of an operation without the Nodes that are gone: main refuses the whole
 * operation for one of them. A Node may go before main answers; then main's own Layout says which are
 * left, and those are sent again. Any other refusal is the answer.
 */
async function sendLeft(channel: LayoutChannel, op: LayoutOpInput): Promise<SendAnswer> {
  let layout = channel.layout()
  let left = leftOf(op, layout)
  while (left !== undefined) {
    const answer = await channel.send(left)
    const refusal = refusalOf(answer)
    if (refusal === undefined) return answer
    layout = (await channel.mainNow?.())?.layout ?? channel.layout()
    const sent = left
    left = leftOf(sent, layout)
    if (left !== undefined && footprintOf(left).size === footprintOf(sent).size) return named(refusal, sent, layout, channel)
  }
  return NODES_GONE
}

/**
 * Sends the operations one after another; stops at the first refusal and answers with it, else with
 * the last answer. One whose Nodes are gone is passed over; NODES_GONE when they all are.
 */
async function sendInOrder(channel: LayoutChannel, ops: readonly LayoutOpInput[]): Promise<SendAnswer> {
  let last: SendAnswer = NODES_GONE
  for (const op of ops) {
    const answer = await channel.send(op)
    if (answer === NODES_GONE) continue
    if (refusalOf(answer) !== undefined) return answer
    last = answer
  }
  return last
}

/**
 * Sends an operation the user made on the Canvas and records it, into `group` when it is part of a
 * gesture. The inverse is computed from channel.layout() just before sending. A `create` without an
 * id gets one here, so that its undo can name the Node.
 */
export function applyRecorded(projectId: string, op: LayoutOpInput, channel: LayoutChannel, group?: Group, options?: RecordOptions): Promise<string | undefined> {
  return sendNow(projectId, group, () => sendAndRecord(projectId, op, channel, group, options))
}

async function sendAndRecord(projectId: string, op: LayoutOpInput, channel: LayoutChannel, group?: Group, options?: RecordOptions): Promise<string | undefined> {
  const sent: LayoutOpInput = op.op === 'create' && op.node.id === undefined ? { ...op, node: { ...op.node, id: newNodeId() } } : op
  // An operation that may take a Session's Browsers with it reads main's own Layout first (MainNow).
  const takes = takenOff(sent).length > 0
  const now = takes ? await channel.mainNow?.() : undefined
  const before = channel.layout()
  const inverse = inverseOf(before, sent, options)
  const answer = await channel.send(sent)
  const error = refusalOf(answer)
  if (error !== undefined || inverse === undefined) return error
  /** The undo and the redo go without the Nodes that are gone by then. */
  const left: LayoutChannel = { ...channel, send: (each) => sendLeft(channel, each) }
  let both: Both
  if (Array.isArray(inverse)) {
    both = { undo: () => sendInOrder(left, inverse), redo: () => left.send(sent) }
  } else if (sent.op === 'create' && inverse.op === 'remove') {
    const node = takeAndBring(inverse.id, sent.node, left)
    both = { undo: node.take, redo: node.bring }
  } else if (sent.op === 'remove' && inverse.op === 'create') {
    const node = takeAndBring(sent.id, inverse.node, left, before.nodes)
    both = { undo: node.bring, redo: node.take }
  } else if (sent.op === 'archive') {
    both = { undo: () => restoreBatch(left, sent), redo: (keep) => left.send(keeping(sent, keep)) }
  } else {
    both = { undo: () => left.send(inverse), redo: (keep) => left.send(keeping(sent, keep)) }
  }
  if (takes) both = withBrowsers(channel, sent, browsersBack(now?.layout ?? before, channel.layout(), sent, now?.takenOver), both)
  // The undo of a new Terminal and the redo of a removed one take its Node, and with it its shell.
  const [ends, node] = sent.op === 'create' ? (['undo', sent.node] as const) : (['redo', sent.op === 'remove' ? nodeOf(before, sent.id) : undefined] as const)
  const terminals = node?.kind === TERMINAL_NODE_KIND && node.id !== undefined ? [node.id] : []
  const closes = (direction: Direction): readonly string[] => (direction === ends ? terminals : [])
  record(projectId, marked(new Mark(watchOf(projectId), footprintOf(sent), revisionOf(answer)), both, closes), group)
  return undefined
}

/** What deleting to the trash and restoring from it go through; tests pass a fake. */
export interface TrashClient {
  /** `keep`: of a Session Node, the Browsers its Session opened that stay with the user (keepBrowsersSchema); `title`: its name (nameOf). */
  put(projectId: string, nodeId: string, keep?: readonly string[], title?: string): Promise<{ ok: true; value: TrashEntry } | { ok: false; error: string }>
  restore(projectId: string, label: string): Promise<{ ok: true; value: TrashEntry } | { ok: false; error: string }>
  /**
   * main's own Layout and taken-over Browsers now (mainNowOf), read around a deletion to see which
   * Browsers left with a Session (browsersBack); undefined when it cannot be read. Absent — the step
   * brings back no Browser.
   */
  mainNow?(projectId: string): Promise<MainNow | undefined>
  /** Sends one Layout operation of this screen's undo: a Browser brought back. */
  send?(projectId: string, op: LayoutOpInput): Promise<SendAnswer>
  /** The user has Browser `nodeId` taken over from Session `sessionId` again (holdTakeover). */
  hold?(projectId: string, nodeId: string, sessionId: string): Promise<void>
  /** The title a Node shows that its data does not hold (LayoutChannel.titleOf). */
  titleOf?: LayoutChannel['titleOf']
  /** The name of a Session Node's Session, for the Trash to keep; null without one, where its title is "New session" or an id. */
  nameOf?(node: LayoutNode): string | null
}

/**
 * The trash's `reason` to refuse, without the channel's name and with the Node's kind and title in place of its id, of its Card's and of its entry's
 * label: a person never reads an id. As main writes them (src/main/layout/trash.ts, src/main/ipc/trash.ts, trashRefusal);
 * an older worfy on a Linked machine says "a Node with id <id>".
 */
export function trashReason(reason: string, { node, entry, title }: { node?: LayoutNode | undefined; entry?: TrashEntry | undefined; title?: string | null | undefined }): string {
  const kind = node?.kind ?? entry?.kind
  const shown = title ?? entry?.title ?? (node && nodeTitle(node))
  const said = shownReason('trash.put', shownReason('trash.restore', reason))
  const label = kind === undefined ? 'Node' : kindLabel(kind)
  // Without a title: "no such Note", and "this Node" beside words about its Session ("A Session runs on Node <id>").
  const nameAfter = (no: string): string =>
    shown != null ? `${no}${label} “${shown}”` : no !== '' ? `${no}such ${label}` : `this ${/\bSession\b/.test(said) ? 'Node' : label}`
  const ids: unknown[] = [node?.id, node?.data.cardId, entry?.nodeId, entry?.label]
  return said.replace(/(\bno )?(?:\ba )?\b(?:(?:Node|Card)(?: with id)?|entry) (\S+?)(?=[:;]? |$)/gi, (words, no: string | undefined, id: string) => (ids.includes(id) ? nameAfter(no ?? '') : words))
}

/** Deleting and restoring as the Canvas's gestures and their undo do it: with this screen's id. */
export const ipcTrash: TrashClient = {
  put: (projectId, nodeId, keep, title) =>
    invoke('trash.put', { projectId, nodeId, screen: screenId(), ...(keep === undefined || keep.length === 0 ? {} : { keep: [...keep] }), ...(title === undefined ? {} : { title }) }),
  restore: (projectId, label) => invoke('trash.restore', { projectId, label, screen: screenId() }),
  // main's own Layout, not the window's copy: the deletion's change may not have arrived yet.
  mainNow: (projectId) => mainNowOf(projectId),
  hold: (projectId, nodeId, sessionId) => holdTakeover(projectId, nodeId, sessionId),
  // The window takes the change from `layout.changed`, which main sends to every window.
  send: async (projectId, op) => {
    const result = await invoke('layout.apply', { projectId, op, screen: screenId() })
    return result.ok ? { revision: result.value.revision } : result.error
  },
}

/**
 * Deletes a Node to the trash and records the step: undo restores the entry, redo deletes the Node
 * again (into a new entry). Resolves to the reason main refused, or undefined.
 *
 * The trash's answer has no revision. main broadcasts the Layout change before it answers, so the
 * revision of a call is that of this screen's change of the Node that arrived meanwhile
 * (Watch.ownRevision); unknown when none did.
 */
export function trashRecorded(projectId: string, nodeId: string, trash: TrashClient = ipcTrash, group?: Group): Promise<string | undefined> {
  return sendNow(projectId, group, () => putAndRecord(projectId, nodeId, trash, group))
}

async function putAndRecord(projectId: string, nodeId: string, trash: TrashClient, group?: Group): Promise<string | undefined> {
  // A read-only screen (worfy-link ticket 25) puts nothing in the trash.
  const readOnly = readOnlyNow()
  if (readOnly !== null) return readOnly
  const watch = watchOf(projectId)
  const footprint: Footprint = new Map([[nodeId, new Set<Side>(['existence'])]])
  const answerSince = (since: number | undefined): SendAnswer => {
    const revision = watch.ownRevision(footprint, since)
    return revision === undefined ? undefined : { revision }
  }
  let node: LayoutNode | undefined
  let entry: TrashEntry | undefined
  /** Deletes the Node to a new entry; what brings back the Browsers its Session took with it (browsersBack). */
  const put = async (keep?: readonly string[]): Promise<{ ok: true; label: string; back: BrowsersBack } | { ok: false; error: string }> => {
    const before = await trash.mainNow?.(projectId)
    node = (before && nodeOf(before.layout, nodeId)) ?? node
    const result = await trash.put(projectId, nodeId, keep, (node && trash.nameOf?.(node)) ?? undefined)
    if (!result.ok) return { ok: false, error: trashReason(result.error, { node, entry, title: node && trash.titleOf?.(node) }) }
    entry = result.value
    const after = before === undefined ? undefined : await trash.mainNow?.(projectId)
    const back = before === undefined || after === undefined ? { removed: [], kept: [] } : browsersBack(before.layout, after.layout, { op: 'remove', id: nodeId }, before.takenOver)
    return { ok: true, label: result.value.label, back }
  }
  const since = watch.latest()
  const first = await put()
  if (!first.ok) return first.error
  let { label, back } = first
  const mark = new Mark(watch, footprint, revisionOf(answerSince(since)))
  record(
    projectId,
    marked(mark, {
      undo: async () => {
        const since = watch.latest()
        const result = await trash.restore(projectId, label)
        // The name the Trash shows; from an older worfy, which kept none, the name the Session has now.
        if (!result.ok) return trashReason(result.error, { node, entry, title: entry?.title ?? (node && trash.nameOf?.(node)) })
        const answer = answerSince(since)
        const send = trash.send?.bind(trash)
        const hold = trash.hold?.bind(trash)
        if (send !== undefined) await bringBack(back, { send: (op) => send(projectId, op), hold: hold === undefined ? undefined : (id, session) => hold(projectId, id, session) })
        return answer
      },
      redo: async () => {
        const since = watch.latest()
        // The same Browsers stay with the user as when the step was done.
        const result = await put(keptIds(back))
        if (!result.ok) return result.error
        label = result.label
        back = result.back
        return answerSince(since)
      },
    }, (direction) => (direction === 'redo' && (node ?? entry)?.kind === TERMINAL_NODE_KIND ? [nodeId] : [])),
    group,
  )
  return undefined
}

/**
 * The Nodes of a selection the user may delete (trashRefusal); main still has the last word. On the
 * Canvas of a Linked machine an image stays: it is only shown there (worfy-canvas ticket 24).
 */
export const deletableNodes = (nodes: readonly LayoutNode[]): LayoutNode[] =>
  nodes.filter((node) => trashRefusal(node) === null && !(node.kind === IMAGE_NODE_KIND && windowMachine() !== null))

/**
 * Deletes what may be deleted of the Nodes to the Project's trash, one after another, as one step
 * of the history. Resolves to main's refusals (a Session that runs, a Node gone meanwhile); empty
 * when all went.
 */
export async function deleteToTrash(projectId: string, nodes: readonly LayoutNode[], trash: TrashClient = ipcTrash): Promise<string[]> {
  // A read-only screen (worfy-link ticket 25): one hint for the whole selection, nothing sent.
  const readOnly = readOnlyNow()
  if (readOnly !== null) return deletableNodes(nodes).length > 0 ? [readOnly] : []
  const refusals: string[] = []
  await grouped(async (group) => {
    for (const node of deletableNodes(nodes)) {
      const refusal = await trashRecorded(projectId, node.id, trash, group)
      if (refusal !== undefined) refusals.push(refusal)
    }
  })
  return refusals
}
