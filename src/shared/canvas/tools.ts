// The tools of the canvas MCP server `worfy-canvas` (ADR-0003): the only way an agent changes a
// Project's Layout, and the Orchestrator's way to start Autopilot from a chat after a person
// confirms it (autopilot_start, worfy-flight-recorder ticket 23, ADR-0091), and an agent's way to propose a
// change of a merge-condition field of its Project's Profile for the owner to accept (profile_propose,
// worfy-profile-proposal ticket 02). This is a public
// contract between the agent and the app; change it together with the agent instructions
// (src/main/mcp/agent-instructions.md).
//
// Schemas are zod raw shapes, as the SDK's tool() takes them. The server (src/main/mcp/canvas-server.ts)
// parses the arguments again with the same shapes, so keys a shape does not declare never reach
// the Layout whoever calls the handler. Descriptions are short on purpose: every Session carries
// them in its context next to the user's own MCP servers (ticket 06).
import { z } from 'zod'
import { MAX_QUEUE_EPICS } from '../autopilot/epic-queue'
import { PROFILE_PROPOSABLE_FIELDS } from '../ipc/profile-edit'
import { nodeIdSchema } from '../layout/types'

export const CANVAS_SERVER_NAME = 'worfy-canvas'

/** Sizes an agent may give a Node, in canvas units. */
export const TOOL_SIZE_MIN = 40
export const TOOL_SIZE_MAX = 4000
/** How far from the origin an agent may put a Node. */
export const TOOL_COORDINATE_LIMIT = 100_000

export const CARD_KIND = 'card'
export const NOTE_KIND = 'note'
export const CARD_SIZE = { w: 360, h: 280 }
export const NOTE_SIZE = { w: 220, h: 120 }
/** Space left between a new Node and its neighbours. */
export const PLACEMENT_GAP = 40

const coordinate = z.number().min(-TOOL_COORDINATE_LIMIT).max(TOOL_COORDINATE_LIMIT)
const size = z.number().min(TOOL_SIZE_MIN).max(TOOL_SIZE_MAX)
const title = z.string().trim().min(1).max(200)
/** The longest text of a note a tool writes, and the longest it gives whole (list_nodes with `id`). */
export const NOTE_TEXT_MAX = 20_000
/** How much of each note's text the list of all Nodes holds; a longer one is cut and marked. */
export const NOTE_LIST_TEXT_MAX = 2000
/** How much text of all notes together that list holds: a longer answer is put into a file by Claude Code and loses its middle in Codex. */
export const NOTE_LIST_BUDGET = 20_000
const noteText = z.string().max(NOTE_TEXT_MAX)

/** `<epic>` or `<epic>/<NN>`: the same Epic and number forms the workflow model uses. */
const TARGET = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\/(\d{1,6}))?$/u

export interface LinkTarget {
  epic: string
  /** null for a link to the Epic itself. */
  num: number | null
}

/** `worfy-mvp` → the Epic, `worfy-mvp/07` → its Ticket 7; anything else → null. */
export function parseLinkTarget(value: string): LinkTarget | null {
  const match = TARGET.exec(value.trim())
  if (!match) return null
  const [, epic, digits] = match
  return { epic: epic!, num: digits === undefined ? null : Number(digits) }
}

export const linkTargetSchema = z.object({ epic: z.string().min(1), num: z.number().int().nonnegative().nullable() })

/** An Epic's name in the form the workflow model uses (TARGET without the Ticket). */
const EPIC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u
/** The most Tickets autopilot_start may name. */
export const AUTOPILOT_TICKETS_MAX = 100
/** The longest reason profile_propose takes: the card shows it whole, as plain text. */
export const PROFILE_PROPOSE_REASON_MAX = 500
/** The longest value profile_propose takes: `workflow.ci_batch_run` is a shell command, and the card shows it whole. */
export const PROFILE_PROPOSE_VALUE_MAX = 1000

/** A Ticket's number as the user says it ("05") or as a number (5); never 0. */
const ticketNumber = z.union([
  z
    .string()
    .trim()
    .regex(/^\d{1,6}$/u, 'a Ticket number such as "05"')
    .refine((value) => Number(value) > 0, 'Ticket numbers start at 1'),
  z.number().int().min(1).max(999_999),
])

const epicName = z.string().trim().min(1).max(200).regex(EPIC_NAME, 'an Epic name such as "worfy-mvp"')

/** What autopilot_start starts (worfy-autopilot-queue ticket 15): the queue of Epics, the first first, and the named Tickets of a queue of one. */
export interface AutopilotStartTarget {
  epic: string
  /** The queue, when it has more than one Epic; absent: `epic` alone. */
  epics?: string[]
  tickets?: number[]
}

/**
 * The start autopilot_start asks for: `epic`, or the queue `epics` (1 to MAX_QUEUE_EPICS, each Epic
 * once), never both and never neither; `tickets` only with one Epic. Throws the refusal in words.
 */
export function autopilotStartTarget(args: { epic?: string | undefined; epics?: readonly string[] | undefined; tickets?: readonly (string | number)[] | undefined }): AutopilotStartTarget {
  if (args.epic !== undefined && args.epics !== undefined) throw new Error('Give either epic or epics, not both')
  const queue = args.epics ?? (args.epic === undefined ? [] : [args.epic])
  if (queue.length === 0) throw new Error('Give the Epic to start: epic, or epics for a queue of Epics')
  const twice = queue.find((epic, at) => queue.indexOf(epic) !== at)
  if (twice !== undefined) throw new Error(`Epic ${twice} is named twice in epics`)
  const tickets = autopilotTicketNums(args.tickets)
  if (tickets !== undefined && queue.length > 1) throw new Error('tickets are named only with one Epic, not with a queue of Epics')
  return { epic: queue[0]!, ...(queue.length > 1 ? { epics: [...queue] } : {}), ...(tickets === undefined ? {} : { tickets }) }
}

/** The numbers of autopilot_start's `tickets`, without repeats, in the order given; undefined for the whole Epic. */
export function autopilotTicketNums(tickets: readonly (string | number)[] | undefined): number[] | undefined {
  return tickets === undefined ? undefined : [...new Set(tickets.map(Number))]
}

export const canvasToolShapes = {
  list_nodes: { id: nodeIdSchema.optional() },
  create_card: { title, x: coordinate.optional(), y: coordinate.optional(), w: size.optional(), h: size.optional() },
  create_note: { text: noteText, x: coordinate.optional(), y: coordinate.optional(), w: size.optional(), h: size.optional() },
  update_node: { id: nodeIdSchema, title: title.optional(), text: noteText.optional(), textVersion: z.string().optional() },
  move_node: { id: nodeIdSchema, x: coordinate, y: coordinate },
  resize_node: { id: nodeIdSchema, w: size, h: size },
  hide_node: { id: nodeIdSchema, hidden: z.boolean().default(true) },
  link_card: {
    id: nodeIdSchema,
    target: z.string().refine((value) => parseLinkTarget(value) !== null, 'expected <epic> or <epic>/<NN>'),
    remove: z.boolean().default(false),
  },
  autopilot_start: {
    // Exactly one of the two (autopilotStartTarget): an object schema cannot say so to the agent.
    epic: epicName.optional(),
    epics: z.array(epicName).min(1).max(MAX_QUEUE_EPICS).optional(),
    tickets: z.array(ticketNumber).min(1).max(AUTOPILOT_TICKETS_MAX).optional(),
  },
  // worfy-profile-proposal ticket 02: the field is checked against PROFILE_PROPOSABLE_FIELDS by the handler, so a
  // refusal names the list. No Project: the Session's own is the only one it changes.
  profile_propose: {
    field: z.string(),
    value: z.string().max(PROFILE_PROPOSE_VALUE_MAX).nullable(),
    reason: z.string().trim().min(1).max(PROFILE_PROPOSE_REASON_MAX),
  },
} satisfies Record<string, z.ZodRawShape>

export type CanvasToolName = keyof typeof canvasToolShapes
export const CANVAS_TOOL_NAMES = Object.keys(canvasToolShapes) as CanvasToolName[]

/** The parsed arguments of each tool. */
export type CanvasToolArgs = { [Name in CanvasToolName]: z.output<z.ZodObject<(typeof canvasToolShapes)[Name]>> }

/**
 * The tools whose undeclared keys are refused rather than dropped: profile_propose, so an agent that names a
 * Project of its own is told the tool takes none instead of having its proposal go to the Session's Project.
 * Only the calls that reach this parse with their keys refuse them (Codex over HTTP, any direct caller): the Claude
 * Agent SDK parses a tool's arguments with `z.object(shape)` first and drops the undeclared keys itself.
 */
const STRICT_TOOLS: ReadonlySet<CanvasToolName> = new Set(['profile_propose'])

/** Parses a tool's arguments: wrong types are refused, undeclared keys dropped (refused for STRICT_TOOLS). */
export function parseToolArgs<Name extends CanvasToolName>(name: Name, args: unknown): z.ZodSafeParseResult<CanvasToolArgs[Name]> {
  const schema = z.object(canvasToolShapes[name])
  return (STRICT_TOOLS.has(name) ? schema.strict() : schema).safeParse(args) as z.ZodSafeParseResult<CanvasToolArgs[Name]>
}

/** Nodes never overlap (ADR-0038): main moves a Node off its neighbours, and the answer says where it is. */
const CORRECTED = ' If taken: nearest free place; the answer has the real x/y/w/h.'

export const canvasToolDescriptions: Record<CanvasToolName, string> = {
  list_nodes: 'List the canvas Nodes: id, kind, title, x/y (screen px if pinned), size, hidden, locked; a note\'s text, textVersion; if textCut, call with its id.',
  create_card:
    'Create a Card: a folder for a self-contained HTML app. Returns its id, folder and index.html path; write the files there with Write. Placed next to your Session\'s Node unless x/y are given.' + CORRECTED,
  create_note: 'Create a text note on the canvas.' + CORRECTED,
  update_node: 'Change a Card\'s title or a note\'s whole text; text needs the textVersion you read in list_nodes.',
  move_node: 'Move a Node to x/y (canvas units).' + CORRECTED,
  resize_node: 'Resize a Node; an edge that runs into another Node stops 16 px short of it.' + CORRECTED,
  hide_node: 'Hide a Node (hidden=false shows it again). Locked Nodes cannot be hidden. Nodes cannot be deleted.',
  link_card: 'Link a Card to an Epic ("<epic>") or a Ticket ("<epic>/<NN>"); remove=true unlinks.',
  autopilot_start:
    'Start worfy Autopilot on an Epic of this Project, only when the user asks in words to run it on autopilot, autonomously or automatically. ' +
    'Give epic, or epics for a queue of Epics run one after another in that order (up to ' + String(MAX_QUEUE_EPICS) + '), never both. ' +
    'For named Tickets of one Epic ("run 05 and 06 on autopilot") give tickets: ["05", "06"]; without tickets the whole Epic runs. ' +
    'The user confirms in a dialog first, so the call may wait up to 10 minutes; for a queue the dialog names only its first Epic, so tell the user the whole queue in the chat before the call; a refusal says why. Refused in an unattended (Autopilot) Session and while a run goes on.',
  profile_propose:
    "Propose a new value of a Profile field of this Session's Project for the owner to accept: only " + PROFILE_PROPOSABLE_FIELDS.join(', ') + '. ' +
    'value null removes the field; reason: up to ' + String(PROFILE_PROPOSE_REASON_MAX) + ' characters. ' +
    'Written only when the owner clicks Accept in a card: the call may wait up to 10 minutes, and the answer says what happened. ' +
    'Refused in an unattended (Autopilot) or Product Session: then name the change and the reason in your report.',
}

/** A Node as list_nodes reports it. */
export interface ListedNode {
  id: string
  kind: string
  title: string | null
  x: number
  y: number
  w: number
  h: number
  hidden: boolean
  locked: boolean
  /** Pinned to the screen: `x` and `y` are pixels of the window, not a place on the canvas. Only on a pinned Node. */
  pinned?: true
  /** A note's text, from list_nodes only; its beginning when `textCut`. */
  text?: string
  /** `text` is cut: the note has `textLength` characters. */
  textCut?: true
  textLength?: number
  /** Names the note's text as it is now; update_node takes it as the proof that the agent has read that text. Never given with a cut text. */
  textVersion?: string
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w + PLACEMENT_GAP && b.x < a.x + a.w + PLACEMENT_GAP && a.y < b.y + b.h + PLACEMENT_GAP && b.y < a.y + a.h + PLACEMENT_GAP

/**
 * Where a new Node of size w×h goes when the agent gives no place: to the right of `anchor` (the
 * calling Session's Node), going down until it overlaps nothing; without an anchor, to the right
 * of everything visible. `others` are the visible Nodes.
 */
export function placeNear(others: readonly Rect[], anchor: Rect | null, w: number, h: number): { x: number; y: number } {
  if (anchor === null) {
    if (others.length === 0) return { x: 0, y: 0 }
    const right = Math.max(...others.map((node) => node.x + node.w))
    const top = Math.min(...others.map((node) => node.y))
    return { x: right + PLACEMENT_GAP, y: top }
  }
  const x = anchor.x + anchor.w + PLACEMENT_GAP
  for (let step = 0; step < 50; step += 1) {
    const candidate = { x, y: anchor.y + step * (h + PLACEMENT_GAP), w, h }
    if (!others.some((node) => overlaps(candidate, node))) return { x: candidate.x, y: candidate.y }
  }
  return { x, y: anchor.y }
}
