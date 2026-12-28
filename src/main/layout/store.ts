// The Layout of each Project's Canvas, kept in `<Project data folder>/layout.json` (ADR-0005).
// main is the only writer (ADR-0003): the renderer sends operations over IPC
// (src/main/ipc/layout.ts), the MCP tools of ticket 24 will call apply() directly, and both go
// through the same schema check here. The process applies operations one at a time, in the order
// they arrive, so the last operation on a Node wins and two callers can never interleave halfway. A
// Note's text that names the texts it may replace (`textOver`) is refused over any other one: the
// comparison and the write are one operation (worfy-polish ticket 401).
//
// The camera of the Canvas is not written here: each screen keeps its own (viewports.ts,
// worfy-link ticket 06). The `viewport` of layout.json is read as it is and written back unchanged.
//
// Nodes never overlap (ADR-0038): an operation that puts a Node on the plane — create, move,
// resize, showing a hidden Node, unpinning, moveMany — is corrected here, whoever sent it, so the
// Node keeps the gap from every other Node on the plane; the neighbours do not move. The answer
// carries the corrected place.
//
// The automatic archive (ADR-0076, archive.ts) takes Nodes off the plane with `archive` and brings
// them back with `restore`, which puts each at its old place when that is clear, else at the nearest
// clear one. Every operation the user makes on a Node — one sent with a screen: move, moveMany,
// resize, pin, hide, tag, patchData, keep — and every `touch` and `restore` set the Node's
// `touchedAt` to now, so the archive leaves a Node the user has just worked with or brought back.
// main's archive timer also sends `touch` without a screen, to start the clock of a Session Node
// whose transcript tells no time (archive.ts, sessionsWithoutClock; ADR-0076, Amendments).
// A `moveMany` of a layout command (`arrange`: Tidy up, Arrange by Epic) does not: it moves every
// Node at once, which is not work with each of them (ADR-0076, Amendments).
// The archive runs a Project when main first reads its Layout (onFirstRead), so the first archive
// of a Project comes when it is opened, not one timer tick later (ADR-0076, Amendments).
//
// A Browser a Session opened (`data.openedBy`, src/main/mcp/browser-server.ts) leaves the Canvas
// with that Session (ADR-0078, item 11; worfy-browser ticket 06): an operation that takes the last
// Node of a Session off the Canvas — `hide`, `remove` or `archive`, whoever sends it — also removes
// the Session's Browser Nodes from the Layout, in the same operation and the same revision, and the
// change names the Session (`sessionsLeft`). Showing the Session again and a `restore` do not bring
// them back; ⌘Z of the user's step does: the undo history sends them again, at their former places
// (src/renderer/canvas/history.ts; owner decision 2026-10-22, ADR-0078 Amendments). A Session that
// the archive leaves alone (pinned, Keep) keeps its Browsers from it, but not from a Hide or a
// Remove. A Browser the user opened has no `openedBy` and stays; so does a locked Browser, as a
// locked Node does under every Remove. A Browser the user took over, or whose page has unsaved
// changes (a `beforeunload` handler), stays too, as the user's own: it loses its `openedBy` and with
// it its Family (setBrowserKeeper, which src/main/browser/live.ts answers; owner decision 2026-10-22).
// main knows of unsaved changes only from asking the page, so whoever sends such an operation calls
// askBrowsersFirst() before it — the IPC of layout.apply (a window's or a Linked machine's) and of
// trash.put (src/main/ipc/layout.ts, src/main/ipc/trash.ts), the archive's timer
// (src/main/layout/archive.ts) and the canvas MCP tool hide_node (src/main/mcp/canvas-server.ts);
// the swap of a read-only Session Node for a live one is no leave (`sessionStays`); an
// operation's `keep` names Browsers to leave with the user whatever main finds (the ⇧⌘Z of a step
// that kept them).
//
// Operations change the Layout in memory at once; the file is written after a quiet period
// (LAYOUT_SAVE_DELAY_MS since the last operation) or, while operations keep coming with no quiet
// period, LAYOUT_SAVE_MAX_DELAY_MS after the first unsaved one; and right away by flush() — the IPC
// module calls flushAll() when the app quits. A restore from the trash is written before it is applied
// (ApplyOptions.saveFirst). The file's path is asked of the list of Projects at
// write time, so projects.remove writes the Layout before the Project leaves the list and forgets
// it after (worfy-windows ticket 31).
//
// An operation counts before it is on disk, so a write that fails (a full disk, no permission, a busy
// file) is said once to the listeners of onSaving(), which the windows show as a toast, and tried again
// by itself after a growing pause (save-retry.ts), besides the write of each further operation. A file
// busy for a moment on Windows is waited out by the first write that meets it, by a flush() someone
// asked for and by the quit, whose waits have one limit for all Projects (worfy-polish ticket 464).
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { freePlace, freeShift, isParticipant, obstaclesFor, stopResize } from '../../shared/layout/free-place'
import { ORCHESTRATOR_KIND } from '../../shared/ipc/orchestrator'
import { SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import { shownOnCanvas } from '../../shared/layout/derived'
import { EMPTY_LAYOUT, isArchived, layoutOpSchema, layoutSchema, replacesUnseen, type Layout, type LayoutNode, type LayoutOp, type LayoutOpInput, type LayoutState } from '../../shared/layout/types'
import { appNow } from '../clock'
import { projectStore } from '../projects/store'
import { readJsonFile, writeJsonFile, type WriteOptions } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { sleep } from '../storage/remove'
import { saveFailure, SaveRetry } from './save-retry'
import { upgradeLayout, upgradeMessages } from './upgrade'

/** How long the Layout must stay unchanged before it is written. */
export const LAYOUT_SAVE_DELAY_MS = 250

/**
 * The longest an unsaved change waits for its write while operations keep coming less than
 * LAYOUT_SAVE_DELAY_MS apart (an agent's Session, the canvas tools): what a crash can lose.
 */
export const LAYOUT_SAVE_MAX_DELAY_MS = 1000

/** How long the quit waits, for all Projects together, for files that other programs hold open on Windows. */
export const QUIT_WAIT_MS = 1000

export const LAYOUT_FILE = 'layout.json'

/**
 * How the saving of a Project's Layout goes, said on a change only: a write failed (again with another `reason`), a later
 * one succeeded, or the Project left the list and what was not written is lost.
 */
export type LayoutSaving = { projectId: string; state: 'failed'; reason: string } | { projectId: string; state: 'saved' | 'dropped' }

export interface LayoutChange extends LayoutState {
  /** The operation that made this change, after parsing. */
  op: LayoutOp
  /**
   * The screen that sent the operation (src/renderer/canvas/screen.ts), null when it came without
   * one: main itself, an agent, an automatic writer of the renderer (worfy-link ticket 07).
   */
  screen: string | null
  /** The Sessions whose last Node on the Canvas this operation took off it; their Browsers went with them. Absent — none. */
  sessionsLeft?: readonly string[]
}

export interface LayoutStoreOptions {
  /** Writes a Layout to its file; tests pass a recorder. `rename` as in WriteOptions. */
  write?: (file: string, layout: Layout, rename?: WriteOptions['rename']) => void
  delayMs?: number
  maxDelayMs?: number
  /** The clock of `touchedAt` and of an archive's `at`: main's (appNow, src/main/clock.ts) by default; tests pass their own. */
  now?: () => number
  /** The wait for a file busy on Windows; the thread sleeps by default. */
  sleep?: (ms: number) => void
}

interface Entry {
  layout: Layout
  revision: number
  /** The write after the quiet period; started again by every operation. */
  timer: ReturnType<typeof setTimeout> | undefined
  /** The write at the latest: started by the first unsaved operation, not moved by later ones. */
  deadline: ReturnType<typeof setTimeout> | undefined
  dirty: boolean
  /** Why the last write failed; null when none did since the last one that succeeded. */
  failure: string | null
  /** The next try of a write that failed. */
  retry: SaveRetry
}

const writeLayoutFile = (file: string, layout: Layout, rename?: WriteOptions['rename']): void => writeJsonFile(file, layoutSchema, layout, { rename })

/**
 * The Node at `index` of `nodes`, put where it keeps the gap from every other Node on the plane
 * (ADR-0038): at the nearest clear place, or, after a resize, with the edges that ran into a
 * neighbour stopped short of it. A Node off the plane (pinned, hidden, a node source's) stays as it
 * is and is in nobody's way.
 */
function settle(nodes: readonly LayoutNode[], index: number, before: LayoutNode | undefined, op: LayoutOp): LayoutNode {
  const node = nodes[index]!
  if (!isParticipant(node)) return node
  const obstacles = obstaclesFor(nodes, new Set([node.id]))
  if (op.op === 'resize' && before !== undefined && isParticipant(before)) return { ...node, ...stopResize(before, node, obstacles) }
  return { ...node, ...freePlace(node, obstacles) }
}

/** Moves several Nodes as one group: the group shifts as a whole off the Nodes outside it (ADR-0038). */
function moveMany(layout: Layout, op: Extract<LayoutOp, { op: 'moveMany' }>): Layout {
  const at = new Map(op.moves.map((move) => [move.id, move]))
  for (const { id } of op.moves) {
    const node = layout.nodes.find((each) => each.id === id)
    if (node === undefined) throw new Error(`The Layout has no Node with id ${id}`)
    if (node.pinned) throw new Error(`Node ${id} is pinned to the screen; unpin it before a move`)
  }
  const moved = layout.nodes.map((node) => {
    const move = at.get(node.id)
    return move === undefined ? node : { ...node, x: move.x, y: move.y }
  })
  const group = moved.filter((node) => at.has(node.id) && isParticipant(node))
  const { dx, dy } = freeShift(group, obstaclesFor(moved, new Set(at.keys())))
  if (dx === 0 && dy === 0) return { ...layout, nodes: moved }
  const shifted = new Set(group.map((node) => node.id))
  return { ...layout, nodes: moved.map((node) => (shifted.has(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node)) }
}

/** The index of each named Node; throws for an id the Layout does not have. */
function indexesOf(layout: Layout, ids: readonly string[]): number[] {
  return ids.map((id) => {
    const index = layout.nodes.findIndex((node) => node.id === id)
    if (index < 0) throw new Error(`The Layout has no Node with id ${id}`)
    return index
  })
}

/** Takes the Nodes off the plane into the archive, as one batch; a Node already archived keeps its record. */
function archive(layout: Layout, op: Extract<LayoutOp, { op: 'archive' }>, now: number): Layout {
  const indexes = indexesOf(
    layout,
    op.nodes.map((node) => node.id),
  )
  // `at` is a time main wrote before (the undo of a Restore sends it back): one in the future is refused.
  const future = op.nodes.find((node) => node.at !== undefined && node.at > now)
  if (future !== undefined) throw new Error(`The archive time of ${future.id} is in the future`)
  const nodes = [...layout.nodes]
  for (const [n, index] of indexes.entries()) {
    const node = nodes[index]!
    if (!isArchived(node)) nodes[index] = { ...node, archived: { at: op.nodes[n]!.at ?? now, rule: op.nodes[n]!.rule, batch: op.batch } }
  }
  return { ...layout, nodes }
}

/** Brings archived Nodes back: each, in the order named, at its old place when clear, else the nearest clear one (ADR-0038). */
function restore(layout: Layout, op: Extract<LayoutOp, { op: 'restore' }>): Layout {
  const indexes = indexesOf(layout, op.ids)
  const nodes = [...layout.nodes]
  for (const index of indexes) {
    const node = nodes[index]!
    if (!isArchived(node)) continue
    nodes[index] = { ...node, archived: null }
    nodes[index] = settle(nodes, index, undefined, op)
  }
  return { ...layout, nodes }
}

/** The Nodes an operation sent with a screen counts as the user's work with (ADR-0076, point 2). */
function touchedBy(op: LayoutOp, screen: string | null): string[] {
  switch (op.op) {
    case 'touch':
      return [op.id]
    case 'restore':
      return op.ids
    case 'move':
    case 'resize':
    case 'pin':
    case 'hide':
    case 'tag':
    case 'patchData':
    case 'keep':
      return screen === null ? [] : [op.id]
    case 'moveMany':
      // A layout command (Tidy up, Arrange by Epic) is not the user's work with each Node it moves.
      return screen === null || op.arrange === true ? [] : op.moves.map((move) => move.id)
    case 'create':
    case 'remove':
    case 'archive':
      return []
  }
}

/** Sets `touchedAt` of the named Nodes that are in the Layout. */
function touch(layout: Layout, ids: readonly string[], now: number): Layout {
  if (ids.length === 0) return layout
  const named = new Set(ids)
  return { ...layout, nodes: layout.nodes.map((node) => (named.has(node.id) ? { ...node, touchedAt: now } : node)) }
}

/**
 * Applies one parsed operation to a Layout; returns the new Layout. Throws when it is refused. An
 * operation that puts a Node on the plane is corrected so that the Node overlaps none (ADR-0038).
 */
function applyOp(layout: Layout, op: LayoutOp, now: number): Layout {
  if (op.op === 'moveMany') return moveMany(layout, op)
  if (op.op === 'archive') return archive(layout, op, now)
  if (op.op === 'restore') return restore(layout, op)

  if (op.op === 'create') {
    const id = op.node.id ?? randomUUID()
    if (layout.nodes.some((node) => node.id === id)) throw new Error(`The Layout already has a Node with id ${id}`)
    const nodes = [...layout.nodes, { ...op.node, id }]
    nodes[nodes.length - 1] = settle(nodes, nodes.length - 1, undefined, op)
    return { ...layout, nodes }
  }

  const index = layout.nodes.findIndex((node) => node.id === op.id)
  const current = layout.nodes[index]
  if (current === undefined) throw new Error(`The Layout has no Node with id ${op.id}`)

  if (op.op === 'remove') {
    if (current.locked) throw new Error(`Node ${op.id} is locked and cannot be removed`)
    return { ...layout, nodes: layout.nodes.filter((node) => node.id !== op.id) }
  }

  // A pinned Node's x, y, w and h are screen pixels (types.ts): a `move` or `resize` in canvas
  // units would put it somewhere else on the screen. They change only with `pin`.
  if ((op.op === 'move' || op.op === 'resize') && current.pinned) {
    throw new Error(`Node ${op.id} is pinned to the screen; unpin it before a ${op.op}`)
  }

  let next: LayoutNode
  switch (op.op) {
    case 'move':
      next = { ...current, x: op.x, y: op.y }
      break
    case 'resize':
      next = { ...current, w: op.w, h: op.h, x: op.x ?? current.x, y: op.y ?? current.y }
      break
    case 'hide':
      next = { ...current, hidden: op.hidden }
      break
    case 'patchData':
      if (op.textOver !== undefined && replacesUnseen(current.data.text, op.data.text, op.textOver)) throw new Error('The note was changed elsewhere meanwhile')
      next = { ...current, data: { ...current.data, ...op.data } }
      break
    case 'pin':
      next = { ...current, pinned: op.pinned, x: op.x, y: op.y, w: op.w, h: op.h }
      break
    case 'tag': {
      const removed = new Set(op.remove)
      const tags = [...new Set([...current.tags, ...op.add])].filter((tag) => !removed.has(tag))
      next = { ...current, tags }
      break
    }
    case 'keep':
      next = { ...current, keep: op.keep }
      break
    case 'touch':
      // touchedAt is set by apply(), as for every operation of the user.
      next = current
      break
  }
  const nodes = [...layout.nodes]
  nodes[index] = next
  // Data and tags do not move a Node; the operations that put it somewhere on the plane are corrected.
  if (op.op === 'move' || op.op === 'resize' || op.op === 'hide' || op.op === 'pin') nodes[index] = settle(nodes, index, current, op)
  return { ...layout, nodes }
}

/** The kind of a Browser Node (BROWSER_KIND of src/main/mcp/browser-server.ts and src/renderer/canvas/nodes/browser-frame.ts). */
const BROWSER_KIND = 'browser'

/** The Session a Session Node or the Orchestrator's Node shows; null for any other Node. */
export function sessionOfNode(node: LayoutNode): string | null {
  if (node.kind !== SESSION_NODE_KIND && node.kind !== ORCHESTRATOR_KIND) return null
  const id = node.data.sessionId
  return typeof id === 'string' && id !== '' ? id : null
}

/** The Nodes an operation takes off the Canvas, by id. */
function takenOff(op: LayoutOp | LayoutOpInput): string[] {
  if (op.op === 'hide') return op.hidden ? [op.id] : []
  if (op.op === 'remove') return [op.id]
  if (op.op === 'archive') return op.nodes.map((node) => node.id)
  return []
}

/** True when Browser Node `nodeId` of Project `projectId` stays with the user as its Session leaves: taken over, or unsaved changes. */
export type BrowserKeeper = (projectId: string, nodeId: string) => boolean

/** How LayoutStore.apply applies one operation. */
export interface ApplyOptions {
  /** The operation takes a Node off only to put it back at once (see apply): its Session stays, with its Browsers. */
  sessionStays?: boolean
  /**
   * layout.json is written before the operation counts: when it cannot be, apply() throws, nothing has changed and no
   * listener is told. For an operation whose only other copy goes once it is applied (a restore from the trash).
   */
  saveFirst?: boolean
}
/** Asks the pages of Browsers `nodeIds` whether they hold unsaved changes; resolves once they answered. */
export type BrowserAsker = (projectId: string, nodeIds: readonly string[]) => Promise<void>

/**
 * `after`, the Layout `op` made of `before`, without the Browsers of the Sessions it took off the
 * Canvas (ADR-0078, item 11): those named by the Session Nodes it hides, removes or archives, once no
 * other Node of theirs is on the Canvas. A locked Browser stays. A Browser `keeps` names stays as
 * the user's own: without its `openedBy`, so in no Family and driven as the user's.
 */
function leaveWithSessions(before: Layout, after: Layout, op: LayoutOp, keeps: (nodeId: string) => boolean): { layout: Layout; sessionsLeft: string[] } {
  const named = new Set(takenOff(op))
  if (named.size === 0) return { layout: after, sessionsLeft: [] }
  const taken = new Set(before.nodes.filter((node) => named.has(node.id)).flatMap((node) => sessionOfNode(node) ?? []))
  for (const node of after.nodes) {
    const session = sessionOfNode(node)
    if (session !== null && shownOnCanvas(node)) taken.delete(session)
  }
  if (taken.size === 0) return { layout: after, sessionsLeft: [] }
  const keep = op.op === 'hide' || op.op === 'remove' || op.op === 'archive' ? op.keep : undefined
  const goes = (node: LayoutNode): boolean => node.kind === BROWSER_KIND && !node.locked && typeof node.data.openedBy === 'string' && taken.has(node.data.openedBy)
  if (!after.nodes.some(goes)) return { layout: after, sessionsLeft: [...taken] }
  const nodes = after.nodes.flatMap((node): LayoutNode[] => {
    if (!goes(node)) return [node]
    if (!keeps(node.id) && !(keep?.includes(node.id) ?? false)) return []
    const data = { ...node.data }
    delete data.openedBy
    return [{ ...node, data }]
  })
  return { layout: { ...after, nodes }, sessionsLeft: [...taken] }
}

export class LayoutStore {
  private readonly entries = new Map<string, Entry>()
  /**
   * The last revision of each Layout forget() dropped. A screen keeps the Layout it last saw and
   * takes no state with a lower revision (src/renderer/canvas/useLayout.ts, the undo marks of
   * history.ts), so a Project added again in the same run goes on from here instead of from 0.
   */
  private readonly forgottenRevisions = new Map<string, number>()
  private readonly listeners = new Set<(change: LayoutChange) => void>()
  private readonly readers = new Set<(projectId: string) => void>()
  private readonly savingListeners = new Set<(saving: LayoutSaving) => void>()
  /** What is left of QUIT_WAIT_MS. */
  private quitWaitLeft = QUIT_WAIT_MS
  private readonly write: NonNullable<LayoutStoreOptions['write']>
  private readonly delayMs: number
  private readonly maxDelayMs: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => void
  /** Which Browsers of a Session that leaves the Canvas stay with the user; none until setBrowserKeeper. */
  private keepsBrowser: BrowserKeeper = () => false
  /** Asks the pages of Browsers whether they hold unsaved changes; nothing to ask until setBrowserKeeper. */
  private askBrowsers: BrowserAsker | undefined

  /**
   * `dirOf` gives a Project's data folder and throws for a Project that is not in the list.
   * Does no I/O: a Layout is read on first use.
   */
  constructor(
    private readonly dirOf: (projectId: string) => string,
    options: LayoutStoreOptions = {},
  ) {
    this.write = options.write ?? writeLayoutFile
    this.delayMs = options.delayMs ?? LAYOUT_SAVE_DELAY_MS
    this.maxDelayMs = options.maxDelayMs ?? LAYOUT_SAVE_MAX_DELAY_MS
    this.now = options.now ?? appNow
    this.sleep = options.sleep ?? sleep
  }

  file(projectId: string): string {
    return join(this.dirOf(projectId), LAYOUT_FILE)
  }

  private entry(projectId: string): Entry {
    // Asked every time, so a Project removed from the list is refused even when it is in memory.
    const file = this.file(projectId)
    let entry = this.entries.get(projectId)
    if (!entry) {
      const read = readJsonFile(file, layoutSchema) ?? EMPTY_LAYOUT
      // What this version no longer keeps goes once, and overlaps are removed, on the first read
      // (upgrade.ts, ADR-0037, ADR-0038).
      const upgraded = upgradeLayout(read)
      // After a forget the file is read again: a new state, one revision after the last one handed out.
      const forgotten = this.forgottenRevisions.get(projectId)
      const revision = forgotten === undefined ? 0 : forgotten + 1
      entry = { layout: upgraded?.layout ?? read, revision, timer: undefined, deadline: undefined, dirty: false, failure: null, retry: new SaveRetry(() => this.save(projectId)) }
      this.entries.set(projectId, entry)
      this.forgottenRevisions.delete(projectId)
      if (upgraded) {
        for (const line of upgradeMessages(projectId, upgraded)) console.info(line)
        entry.dirty = true
        this.flush(projectId)
      }
      for (const reader of this.readers) {
        try {
          reader(projectId)
        } catch (error) {
          console.error('[layout] a first-read listener threw', error)
        }
      }
    }
    return entry
  }

  /** The Project's Layout when main already holds it; undefined, without reading layout.json, when it does not. */
  peek(projectId: string): LayoutState | undefined {
    const entry = this.entries.get(projectId)
    return entry === undefined ? undefined : { projectId, layout: entry.layout, revision: entry.revision }
  }

  get(projectId: string): LayoutState {
    const { layout, revision } = this.entry(projectId)
    return { projectId, layout, revision }
  }

  /**
   * Parses `op`, applies it and schedules the write. Keys the schema does not declare are
   * dropped; an invalid or refused operation throws and changes nothing. `screen` is the screen
   * that sent it, handed on to the listeners; null for a change made without one.
   * `options.sessionStays`: the Node is removed only to be created again at once with the same id
   * and Session (a read-only Session Node turned live, src/main/agent/node-sessions.ts), so its
   * Session does not leave the Canvas and keeps its Browsers.
   */
  apply(projectId: string, op: LayoutOpInput, screen: string | null = null, options: ApplyOptions = {}): LayoutState {
    const parsed = layoutOpSchema.safeParse(op)
    if (!parsed.success) throw new Error(`invalid layout operation\n${z.prettifyError(parsed.error)}`)
    const entry = this.entry(projectId)
    const now = this.now()
    const after = applyOp(entry.layout, parsed.data, now)
    const { layout, sessionsLeft } = options.sessionStays === true ? { layout: after, sessionsLeft: [] } : leaveWithSessions(entry.layout, after, parsed.data, (nodeId) => this.keepsBrowser(projectId, nodeId))
    const next = touch(layout, touchedBy(parsed.data, screen), now)
    if (options.saveFirst === true) {
      try {
        // No later write tries again, as after a failed flush: a file busy for a moment on Windows is waited out here.
        this.write(this.file(projectId), next, (from, to) => moveWhenFree(from, to))
      } catch (error) {
        throw new Error(`The Canvas could not be saved, so nothing was changed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    entry.layout = next
    entry.revision += 1
    if (options.saveFirst === true) {
      LayoutStore.stopTimers(entry)
      this.saved(projectId, entry)
    } else {
      entry.dirty = true
      this.schedule(projectId, entry)
    }

    const state = { projectId, layout: entry.layout, revision: entry.revision }
    // The texts a Note's new one could replace were for the check alone.
    const done = { ...parsed.data }
    if (done.op === 'patchData') delete done.textOver
    for (const listener of this.listeners) {
      try {
        listener({ ...state, op: done, screen, sessionsLeft })
      } catch (error) {
        console.error('[layout] a change listener threw', error)
      }
    }
    return state
  }

  /**
   * Called once main has read a Project's layout.json into memory — its first use, or the first
   * after forget() — with the Layout already held (peek() has it). Returns the function that unsubscribes.
   */
  onFirstRead(listener: (projectId: string) => void): () => void {
    this.readers.add(listener)
    return () => this.readers.delete(listener)
  }

  /** Called after every applied operation, whoever sent it. Returns the function that unsubscribes. */
  onChange(listener: (change: LayoutChange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Called when a Project's Layout could not be written, and when that is over. Returns the function that unsubscribes. */
  onSaving(listener: (saving: LayoutSaving) => void): () => void {
    this.savingListeners.add(listener)
    return () => this.savingListeners.delete(listener)
  }

  /** The Projects whose last write failed, and why. */
  unsaved(): { projectId: string; reason: string }[] {
    return [...this.entries].flatMap(([projectId, { failure }]) => (failure === null ? [] : [{ projectId, reason: failure }]))
  }

  private tell(saving: LayoutSaving): void {
    for (const listener of this.savingListeners) {
      try {
        listener(saving)
      } catch (error) {
        console.error('[layout] a listener of the saving threw', error)
      }
    }
  }

  /**
   * From now on `keeper` tells which Browsers of a Session that leaves the Canvas stay with the user
   * (src/main/browser/live.ts answers it); returns what puts the default back: none stays.
   */
  setBrowserKeeper(keeper: BrowserKeeper, ask?: BrowserAsker): () => void {
    this.keepsBrowser = keeper
    this.askBrowsers = ask
    return () => {
      if (this.keepsBrowser !== keeper) return
      this.keepsBrowser = () => false
      this.askBrowsers = undefined
    }
  }

  /**
   * Before `op` — an operation that may take Sessions off the Canvas — asks the pages of the
   * Browsers those Sessions opened whether they hold unsaved changes, so that the keeper answers
   * from what the pages hold now. Resolves when they answered (each within its time limit); does
   * nothing for any other operation.
   */
  askBrowsersFirst(projectId: string, op: LayoutOp | LayoutOpInput): Promise<void> {
    return this.askBrowsersFor(projectId, takenOff(op))
  }

  /** askBrowsersFirst() for an operation that takes Nodes `ids` off the Canvas. */
  async askBrowsersFor(projectId: string, ids: readonly string[]): Promise<void> {
    const ask = this.askBrowsers
    const named = new Set(ids)
    if (ask === undefined || named.size === 0) return
    const { nodes } = this.entry(projectId).layout
    const sessions = new Set(nodes.filter((node) => named.has(node.id)).flatMap((node) => sessionOfNode(node) ?? []))
    if (sessions.size === 0) return
    const browsers = nodes.filter((node) => node.kind === BROWSER_KIND && !node.locked && typeof node.data.openedBy === 'string' && sessions.has(node.data.openedBy)).map((node) => node.id)
    if (browsers.length > 0) await ask(projectId, browsers)
  }

  private schedule(projectId: string, entry: Entry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => this.save(projectId), this.delayMs)
    entry.deadline ??= setTimeout(() => this.save(projectId), this.maxDelayMs)
  }

  private static stopTimers(entry: Entry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    if (entry.deadline !== undefined) clearTimeout(entry.deadline)
    entry.timer = undefined
    entry.deadline = undefined
  }

  /** The entry's Layout is on disk. */
  private saved(projectId: string, entry: Entry): void {
    entry.dirty = false
    entry.retry.stop()
    if (entry.failure === null) return
    entry.failure = null
    this.tell({ projectId, state: 'saved' })
  }

  /**
   * Writes the Project's Layout now if it has unsaved changes, and answers why it could not; null when nothing is left
   * unsaved. A failed write is logged, said and tried again by itself. `wait` waits out a file busy on Windows; without
   * it only the first failure waits: main stands still meanwhile, and edits and tries go on while the file is busy.
   */
  private save(projectId: string, wait?: (ms: number) => void): string | null {
    const entry = this.entries.get(projectId)
    if (!entry) return null
    LayoutStore.stopTimers(entry)
    if (!entry.dirty) return null
    try {
      const waits = wait !== undefined || entry.failure === null
      this.write(this.file(projectId), entry.layout, waits ? (from, to) => moveWhenFree(from, to, { wait: wait ?? this.sleep }) : undefined)
      this.saved(projectId, entry)
      return null
    } catch (error) {
      console.error(`[layout] could not save the Layout of ${projectId}`, error)
      const reason = saveFailure(error)
      entry.retry.failed()
      if (entry.failure !== reason) {
        entry.failure = reason
        this.tell({ projectId, state: 'failed', reason })
      }
      return reason
    }
  }

  /** Writes the Project's Layout now if it has unsaved changes; why it could not, else null. */
  flush(projectId: string): string | null {
    return this.save(projectId, this.sleep)
  }

  /**
   * Writes every Layout with unsaved changes now: the app quits. All the waits together take QUIT_WAIT_MS at most, over all
   * calls: a part that holds the quit (the shells, the link, the Integrations) quits again, and `will-quit` comes once more.
   */
  flushAll(): void {
    this.quitWaitLeft = this.writeAll(this.quitWaitLeft)
  }

  /**
   * Writes every Layout with unsaved changes now and answers those it could not, as unsaved() does: worfy asks before it
   * quits or restarts (worfy-polish ticket 472). Waits QUIT_WAIT_MS at most, apart from the waits of the quit itself.
   */
  saveAll(): { projectId: string; reason: string }[] {
    this.writeAll(QUIT_WAIT_MS)
    return this.unsaved()
  }

  /** Writes every Layout with unsaved changes; all the waits together take `limit` at most. Answers what is left of it. */
  private writeAll(limit: number): number {
    let left = limit
    const wait = (ms: number): void => {
      const now = Math.min(ms, left)
      left -= now
      if (now > 0) this.sleep(now)
    }
    for (const projectId of this.entries.keys()) this.save(projectId, wait)
    return left
  }

  /**
   * Drops the Project's Layout from memory, for a Project that has left the list: a later add reads
   * layout.json again, and quitting has nothing of it to write. The caller flushes first, while the
   * Project is still in the list; a change that write could not save is lost here, and said so: the
   * person agreed to it (projects.remove, `loseCanvas`).
   * The revision is kept: a later read goes on after it.
   */
  forget(projectId: string): void {
    const entry = this.entries.get(projectId)
    if (!entry) return
    LayoutStore.stopTimers(entry)
    entry.retry.stop()
    this.entries.delete(projectId)
    this.forgottenRevisions.set(projectId, entry.revision)
    if (entry.failure !== null) this.tell({ projectId, state: 'dropped' })
    if (entry.dirty) console.error(`[layout] the Layout of ${projectId} had unsaved changes when its Project left the list; they are lost`)
  }
}

let shared: LayoutStore | undefined

/** The store of the running app, over the Projects' data folders. Creating it does no I/O. */
export function layoutStore(): LayoutStore {
  shared ??= new LayoutStore((projectId) => {
    const projects = projectStore()
    return projects.dataDir(projects.get(projectId).id)
  })
  return shared
}

/**
 * The Nodes on a Project's Canvas for the work of the start-up: as the running app holds them, else those of the layout.json in
 * `dataDir`, read here without the store, whose first read would start the automatic archive of every Project. Null when
 * there is no layout.json, or one that does not parse; one the system refuses throws.
 */
export function savedNodes(projectId: string, dataDir: string): readonly LayoutNode[] | null {
  const held = layoutStore().peek(projectId)
  if (held !== undefined) return held.layout.nodes
  let text: string
  try {
    text = readFileSync(join(dataDir, LAYOUT_FILE), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    const parsed = layoutSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data.nodes : null
  } catch {
    return null
  }
}
