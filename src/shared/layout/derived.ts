// Epic frames and Tickets on the Canvas are not Layout Nodes: the renderer computes them from the
// workflow model (src/renderer/canvas/sources/epics.ts, ticket 11). What the user changed by hand
// is kept in one Layout Node per Epic, of kind `epic-frame`, whose `x`/`y` are the frame's offset
// from its automatic place (not a position), whose `w`/`h` are 1 and whose `data.collapsed` says
// whether the user collapsed the frame — nothing else (ADR-0037). Such a Node is a node source's
// saved state, not a Node on the Canvas, so the canvas tools (src/main/mcp, ADR-0003) neither list
// nor change it, and refuse the ids of frames and Tickets: those are laid out from the workflow,
// and only a whole frame is moved, by the user. An agent refers to an Epic or a Ticket through
// `link_card`.

import { ORCHESTRATOR_KIND } from '../ipc/orchestrator'
import { SESSION_NODE_KIND } from '../ipc/sessions'
import { isArchived, type ArchiveRecord, type LayoutNode } from './types'

export const EPIC_FRAME_KIND = 'epic-frame'
export const TICKET_KIND = 'ticket'
/**
 * The Subagent tree of a Session (ticket 15) is drawn the same way: its Nodes (`subagent`) are
 * computed from the Session's transcript (src/renderer/canvas/sources/subagents.ts), and nothing
 * about them is saved. A Layout Node of kind `subagent-tree` kept the user's offsets of a
 * Session's Subagent Nodes in older versions; it keeps nothing now, and main removes it when it
 * reads a Layout (src/main/layout/upgrade.ts, ADR-0037).
 */
export const SUBAGENT_KIND = 'subagent'
export const SUBAGENT_TREE_KIND = 'subagent-tree'
/**
 * The Changes Node of a Ticket (worfy-changes-view ticket 03) kept the Ticket and its scope; since ticket 08 the Changes
 * open over the whole window, and main removes such a Node when it reads a Layout (src/main/layout/upgrade.ts).
 */
export const CHANGES_KIND = 'changes'
/**
 * The order of the Epic frames and their number of columns, one record per Project (ADR-0075,
 * src/renderer/canvas/epic-arrangement.ts): an invisible locked Node, not on the plane. It is an
 * internal layout record, not an Epic frame or a Ticket: the canvas tools of the MCP server say so
 * when an agent names it (src/main/mcp/canvas-server.ts).
 */
export const EPIC_ARRANGEMENT_KIND = 'epic-arrangement'
export const EPIC_ARRANGEMENT_ID = 'epic-arrangement'
/**
 * The shelf of done Epics under the frames' strip (ADR-0075, point 5): one Node per Project that
 * only the renderer draws, from the workflow model and the frames' `collapsed` flags. Nothing about
 * it is in the Layout.
 */
export const DONE_SHELF_KIND = 'done-shelf'
export const DONE_SHELF_ID = 'done-shelf'

export const epicNodeId = (epic: string): string => `epic:${epic}`

/**
 * The ids of the Nodes still archived in `batch`: of all `nodes`, or of `among` only, in its order.
 * A Node restored since, or archived again in another batch, is not one of them (ADR-0076). The
 * undo of a screen's archive (src/renderer/canvas/history.ts) and main's Undo of a timer batch
 * (src/main/layout/archive.ts, restoreBatch) restore exactly these.
 */
export function stillInBatch(nodes: readonly { id: string; archived?: ArchiveRecord | null | undefined }[], batch: string, among?: readonly string[]): string[] {
  const inBatch = new Set(nodes.filter((node) => node.archived?.batch === batch).map((node) => node.id))
  return among === undefined ? [...inBatch] : among.filter((id) => inBatch.has(id))
}

/** The Session a Session Node or the Orchestrator's Node shows; null for any other Node. */
export function sessionOfNode(node: Pick<LayoutNode, 'kind'> & { data?: LayoutNode['data'] | undefined }): string | null {
  if (node.kind !== SESSION_NODE_KIND && node.kind !== ORCHESTRATOR_KIND) return null
  const id = node.data?.sessionId
  return typeof id === 'string' && id !== '' ? id : null
}

/**
 * Why `node`, taken off the Canvas, does not come back among `nodes`: its Session was continued or shown again since, on
 * a Node of its own, and with both it is on the Canvas twice. A Node of `beside`, there as this one was taken, is no
 * reason: the person gets back what they had. For the Trash and for ⌘Z of Remove; undefined when it may come back.
 */
export function otherNodeReason(node: Parameters<typeof sessionOfNode>[0], nodes: readonly LayoutNode[], beside: readonly string[]): string | undefined {
  const session = sessionOfNode(node)
  const other = session === null ? undefined : nodes.find((each) => sessionOfNode(each) === session && !beside.includes(each.id))
  if (other === undefined) return undefined
  return `This Session has another Node ${isArchived(other) ? 'in the Archive: restore that one' : other.hidden ? 'that is hidden: show that one' : 'on the Canvas already'}`
}

export const ticketNodeId = (epic: string, num: number): string => `ticket:${epic}/${num}`

export const subagentTreeNodeId = (sessionId: string): string => `subagents:${sessionId}`
export const subagentNodeId = (sessionId: string, key: string): string => `subagent:${sessionId}/${key}`

/** Kinds that only a node source draws; a Layout Node of such a kind is not a Node on the Canvas. */
export const SOURCE_NODE_KINDS: readonly string[] = [EPIC_FRAME_KIND, TICKET_KIND, SUBAGENT_KIND, SUBAGENT_TREE_KIND, EPIC_ARRANGEMENT_KIND, DONE_SHELF_KIND]

/**
 * A Layout Node the Canvas draws: neither hidden nor archived (ADR-0076). Every place that lists
 * the Layout's Nodes to the user or to an agent — Find, the palette, the canvas tools — asks this,
 * not `hidden` alone: an archived Node is in the Layout but not on the screen.
 */
export const shownOnCanvas = (node: { hidden: boolean; archived?: ArchiveRecord | null | undefined }): boolean => !node.hidden && !isArchived(node)

/**
 * A Layout Node that takes room on the plane: one rule for main, which places new Nodes
 * (src/main/layout/place.ts), and the renderer, which keeps the Epic frames clear of them
 * (ADR-0032). A source kind keeps an offset, not a place; a pinned Node keeps screen pixels, not
 * plane coordinates; a hidden Node is not drawn, and neither is an archived one (ADR-0076).
 */
export const onThePlane = (node: { kind: string; pinned: boolean; hidden: boolean; archived?: ArchiveRecord | null | undefined }): boolean =>
  !node.pinned && shownOnCanvas(node) && !SOURCE_NODE_KINDS.includes(node.kind)

/** True for the id of a Subagent Node, or of the Layout Node that kept a Session's Subagent offsets in older versions. */
export const isSubagentNodeId = (id: string): boolean => id.startsWith('subagent:') || id.startsWith('subagents:')

/** True for the id of an Epic frame, a Ticket or a Subagent on the Canvas, whether or not the Layout has a Node for it. */
export const isSourceNodeId = (id: string): boolean => id.startsWith('epic:') || id.startsWith('ticket:') || isSubagentNodeId(id)
