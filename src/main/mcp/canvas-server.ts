// The canvas MCP server `worfy-canvas` (ADR-0003): every Session of worfy gets one. canvasServer()
// describes it in worfy's terms (src/main/vendors/mcp.ts); for Claude Code the Claude driver serves
// it in process (createCanvasServer, src/main/vendors/claude/mcp.ts), and for Codex worfy main serves it
// over HTTP on 127.0.0.1 (canvasBindingForSession, src/main/mcp/http-server.ts; worfy-multi-vendor
// ticket 33). The agent writes a Card's files itself; everything that changes
// the Layout goes through these tools, which call the same LayoutStore.apply() the renderer's
// IPC calls, so the agent's and the user's changes take one path and are checked the same way.
//
// A refused call (unknown Node, a Node of another Project, a size out of bounds, a locked Node to
// hide, a Ticket that does not exist) is a tool error with a message, never an exception. There
// is no tool that removes a Node.
//
// update_node replaces a note's whole text, so it takes the `textVersion` of the text it replaces, which
// list_nodes gives only with a whole text: a text the agent has not read, or one the user has changed
// since, is refused with the text as it is now (worfy-polish ticket 337). ⌘Z does not take back an agent's
// change (ADR-0016), so the answer holds the replaced text.
//
// `autopilot_start` (worfy-flight-recorder ticket 23, ADR-0091) changes no Layout: it asks a person to
// confirm a start of Autopilot and then starts it as the command typed in a chat does
// (src/main/autopilot/chat-confirm.ts). A Session that runs unattended is refused without a dialog.
// It names one Epic or a queue of them (`epics`, worfy-autopilot-queue ticket 15), never both.
//
// `profile_propose` (worfy-profile-proposal ticket 02) changes no Layout either: it asks the owner, through the
// Session's own asker (ProfileChangeAsker), to accept a new value of one field of PROFILE_PROPOSABLE_FIELDS in the
// Profile of the Session's Project, and on Accept writes it through `bin/profile-set` as Edit profile does: the
// value is read and checked before the card, and written with `--expect` of the fingerprint read. A Product
// Session, and a Session without an asker or nobody to answer it, is refused: the agent names the change in its report.
//
// canvasForSession() binds a server to the Project a Session works in and watches the Session's
// messages for file writes into a Card's folder: the last Session that wrote there is kept in the
// Card Node's data (`lastEditor`), so it survives a restart (ticket 26 reads it).
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync } from 'node:fs'
import * as nativePath from 'node:path'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import type { AgentEvent } from '../../shared/agent/events'
import { PROFILE_PROPOSABLE_FIELDS, type ProfileProposableField } from '../../shared/ipc/profile-edit'
import type { SessionKind } from '../../shared/ipc/sessions'
import { sdkMessageToEvents } from '../../shared/vendors/claude/events'
import {
  CANVAS_SERVER_NAME,
  CANVAS_TOOL_NAMES,
  CARD_KIND,
  CARD_SIZE,
  NOTE_KIND,
  NOTE_LIST_BUDGET,
  NOTE_LIST_TEXT_MAX,
  NOTE_SIZE,
  NOTE_TEXT_MAX,
  autopilotStartTarget,
  canvasToolDescriptions,
  canvasToolShapes,
  linkTargetSchema,
  parseLinkTarget,
  parseToolArgs,
  placeNear,
  type AutopilotStartTarget,
  type CanvasToolArgs,
  type CanvasToolName,
  type LinkTarget,
  type ListedNode,
} from '../../shared/canvas/tools'
import { cardEditedBy, cardOfPath } from '../../shared/cards/last-editor'
import { EPIC_ARRANGEMENT_ID, EPIC_ARRANGEMENT_KIND, SOURCE_NODE_KINDS, SUBAGENT_KIND, SUBAGENT_TREE_KIND, isSourceNodeId, isSubagentNodeId, onThePlane } from '../../shared/layout/derived'
import { isArchived, type LayoutNode, type LayoutOpInput, type LayoutState } from '../../shared/layout/types'
import type { WorkflowModel } from '../../shared/workflow/types'
import { appAutopilotStarter, CONFIRM_WAIT_MS, type AutopilotStarter } from '../autopilot/chat-confirm'
import { harnessScriptEnv } from '../harness/script-env'
import type { ProfileSetRunner } from '../ipc/pipeline'
import { layoutStore } from '../layout/store'
import { projectForCwd } from '../projects/project-of-folder'
import { projectStore, runGit, type StoredProject } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { projectLayouts } from '../workflow/folder'
import { readWorkflow, type EpicStatusRunner, type ReaderOptions } from '../workflow/reader'
import instructionsTemplate from './agent-instructions.md?raw'
import { leadsToRemoteSync, type LinkFsSync, type PathRules } from '../remote-links'
import { removeTree } from '../storage/remove'
import { claudeMcpServer, type ClaudeMcpServer } from '../vendors/claude/mcp'
import type { CanvasAttachment } from '../vendors/claude/options'
import type { McpCallExtra, McpServer } from '../vendors/mcp'

export interface CardsFolderOptions {
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules
  links?: LinkFsSync
  /** Whether something is at a path, by lstat; replaced in tests. */
  there?: (path: string) => boolean
}

const lstatThere = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/**
 * True when the Cards folder must not be asked about: a link on the way to it leads off the
 * machine, or cannot be checked (remote-links.ts; worfy-windows ticket 20). The folder is the
 * only place the walk may end in: also when it lies on a share itself.
 */
export function cardsFolderAway(cardsDir: string, options: CardsFolderOptions = {}): boolean {
  return leadsToRemoteSync(cardsDir, [cardsDir], { paths: options.paths ?? nativePath, links: options.links })
}

/**
 * Whether a new Card may not have this id because of what is on the disk: something lies at
 * `<Cards folder>/<id>`. The look is lstat — a link there is something, wherever it leads, and is
 * not followed. With a Cards folder that must not be asked about, the disk is not looked at.
 */
export function cardIdTaken(cardsDir: string, id: string, options: CardsFolderOptions = {}): boolean {
  if (cardsFolderAway(cardsDir, options)) return false
  return (options.there ?? lstatThere)((options.paths ?? nativePath).join(cardsDir, id))
}

/** The part of the LayoutStore the tools use. */
export interface CanvasLayout {
  get(projectId: string): LayoutState
  apply(projectId: string, op: LayoutOpInput): LayoutState
  /** Asks the pages of a leaving Session's Browsers for unsaved changes first (LayoutStore.askBrowsersFirst). */
  askBrowsersFirst?(projectId: string, op: LayoutOpInput): Promise<void>
}

export type CanvasWorkflow = Pick<WorkflowModel, 'epics' | 'tickets' | 'error'>

/** What one server works on: one Project, seen from one Session. */
export interface CanvasContext {
  projectId: string
  /** `<Project data folder>/cards`; Card `<id>` is the folder `<cardsDir>/<id>/`. */
  cardsDir: string
  layout: CanvasLayout
  /** Reads the Project's Epics and Tickets, to check link_card targets. */
  workflow: () => Promise<CanvasWorkflow>
  /** The calling Session's SDK id once known: its Node is where new Nodes go. */
  sessionId: () => string | null
  /** Starts Autopilot once a person confirms it (autopilot_start); without it the tool refuses. */
  autopilotStart?: AutopilotStarter
  /** The calling Session is a Product Session (worfy-product-session ticket 02): autopilot_start refuses with PRODUCT_AUTOPILOT_MESSAGE. */
  product?: boolean
  /** The root of the Project: profile_propose reads and writes the Profile `bin/profile-set -C <root>` finds. */
  projectRoot?: string
  /** Asks the owner to accept a proposed change of the Profile (profile_propose); without it the tool refuses. */
  profileChange?: ProfileChangeAsker
  /** `bin/profile-set`; the app's when absent. */
  profileSet?: ProfileSetRunner
}

/** A change of one field of the Profile an agent proposes: `current` is what `--read` gave, never the agent's word. */
export interface ProfileChangeProposal {
  field: ProfileProposableField
  current: unknown
  proposed: string | null
  reason: string
}

/**
 * Shows the owner a proposal in the Session and waits for the answer: `accept` or `decline` from the owner,
 * `cancelled` when `signal` aborts (PROFILE_PROPOSE_WAIT_MS) or the Session closes, `unattended` when nobody can
 * answer (an Autopilot or Schedule Session). Built over the Session's PermissionGate by its Vendor driver
 * (worfy-profile-proposal tickets 03 and 04).
 */
export type ProfileChangeAsker = (proposal: ProfileChangeProposal, signal: AbortSignal) => Promise<'accept' | 'decline' | 'cancelled' | 'unattended'>

/** How long profile_propose waits for the owner: as long as autopilot_start's dialog. */
export const PROFILE_PROPOSE_WAIT_MS = CONFIRM_WAIT_MS

/** What profile_propose answers where nobody can accept a proposal: a Product Session, no asker, an unattended Session. */
export const NO_PROFILE_CHANGE_MESSAGE = 'This Session cannot propose a Profile change: put the field, the value and the reason into your report.'
export const PROFILE_CHANGE_DECLINED = 'Declined by the owner; nothing written.'
export const PROFILE_CHANGE_NO_ANSWER = 'No answer (10 minutes, or the Session closed); nothing written: name the change in your report.'
export const PROFILE_CHANGE_CONFLICT = 'The Profile changed since the card was shown; nothing written.'
export const PROFILE_CHANGE_BUSY = 'Another change of the Profile is being written; nothing written.'

const isProposable = (field: string): field is ProfileProposableField => (PROFILE_PROPOSABLE_FIELDS as readonly string[]).includes(field)
/** A Profile value as the tool's answer and the proposal's card show it: a string as it is, anything else as JSON. */
export const shownValue = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))

/** The app's `bin/profile-set`, loaded on the first proposal, as the IPC handlers run it. */
const appProfileSet: ProfileSetRunner = async (args, stdin) => (await import('../ipc/pipeline')).profileSetRunner(claudeHome(), harnessScriptEnv)(args, stdin)

/**
 * The asker's answer, or `cancelled` once the wait ends, whether the asker heeds its signal or not: after
 * PROFILE_PROPOSE_WAIT_MS, or when the agent's call is cancelled (`call`, the MCP call's signal). An answer that
 * comes as the wait ends is no answer either: no agent waits for its write any more.
 */
async function askOwner(ask: ProfileChangeAsker, proposal: ProfileChangeProposal, call?: AbortSignal): Promise<Awaited<ReturnType<ProfileChangeAsker>>> {
  if (call?.aborted === true) return 'cancelled'
  const controller = new AbortController()
  const stop = (): void => controller.abort()
  const timer = setTimeout(stop, PROFILE_PROPOSE_WAIT_MS)
  call?.addEventListener('abort', stop, { once: true })
  const stopped = new Promise<'cancelled'>((resolve) => controller.signal.addEventListener('abort', () => resolve('cancelled'), { once: true }))
  try {
    const asked = ask(proposal, controller.signal)
    // A rejection after the wait ended has no one to read it.
    asked.catch(() => undefined)
    const answer = await Promise.race([asked, stopped])
    return controller.signal.aborted ? 'cancelled' : answer
  } finally {
    clearTimeout(timer)
    call?.removeEventListener('abort', stop)
  }
}

/** What autopilot_start answers where nothing can start Autopilot. */
export const NO_AUTOPILOT_MESSAGE = 'Autopilot cannot be started from this Session.'
/** What autopilot_start answers a Product Session, which never starts Autopilot. */
export const PRODUCT_AUTOPILOT_MESSAGE =
  'A Product Session does not start Autopilot: it advises and drafts Epics. Ask the Orchestrator of the Project to run the Epic.'

export interface ToolResult {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

/** A refusal the agent should read; anything else thrown is reported the same way. */
class ToolError extends Error {}

const text = (value: unknown, isError = false): ToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
})

const titleOf = (node: LayoutNode): string | null => {
  if (typeof node.data.title === 'string') return node.data.title
  if (typeof node.data.text === 'string') return node.data.text.split('\n', 1)[0]?.slice(0, 80) ?? null
  return null
}

const listed = (node: LayoutNode): ListedNode => ({
  id: node.id,
  kind: node.kind,
  title: titleOf(node),
  x: node.x,
  y: node.y,
  w: node.w,
  h: node.h,
  hidden: node.hidden,
  locked: node.locked,
  ...(node.pinned ? { pinned: true as const } : {}),
})

const noteTextOf = (node: LayoutNode): string => (typeof node.data.text === 'string' ? node.data.text : '')
const versionOf = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 12)

/** A Node as list_nodes gives it: a note with up to `max` characters of its text, and the text's version when that is all of it. */
const read = (node: LayoutNode, max: number): ListedNode => {
  if (node.kind !== NOTE_KIND) return listed(node)
  const whole = noteTextOf(node)
  if (whole.length <= max) return { ...listed(node), text: whole, textVersion: versionOf(whole) }
  // Not half of a surrogate pair at the cut.
  return { ...listed(node), text: whole.slice(0, max).replace(/[\uD800-\uDBFF]$/u, ''), textCut: true, textLength: whole.length }
}

/**
 * How much of each note's text the list of `nodes` holds, so that all of them stay within NOTE_LIST_BUDGET: what the
 * short notes leave is shared evenly by the longer ones, so each note shows its beginning.
 */
const listTextMax = (nodes: readonly LayoutNode[]): number => {
  const lengths = nodes.filter((node) => node.kind === NOTE_KIND).map((node) => noteTextOf(node).length).sort((a, b) => a - b)
  let left = NOTE_LIST_BUDGET
  for (const [index, length] of lengths.entries()) {
    const share = Math.floor(left / (lengths.length - index))
    if (length > share) return Math.min(share, NOTE_LIST_TEXT_MAX)
    left -= length
  }
  return NOTE_LIST_TEXT_MAX
}

const linksOf = (node: LayoutNode): LinkTarget[] => z.array(linkTargetSchema).catch([]).parse(node.data.links)
const formatLink = (link: LinkTarget): string => (link.num === null ? link.epic : `${link.epic}/${String(link.num).padStart(2, '0')}`)

/** `signal`: the agent's cancel of the call, when its server passes one (profile_propose closes its card on it). */
type Handlers = { [Name in CanvasToolName]: (args: CanvasToolArgs[Name], signal?: AbortSignal) => unknown }

function handlers(context: CanvasContext): Handlers {
  const { projectId, layout } = context
  // Epic frames and Tickets are laid out from the workflow, Subagents from their Session's
  // transcript (shared/layout/derived.ts): the Layout Node of an Epic frame or of a Session's
  // Subagent tree is the renderer's saved offsets, not a Node on the canvas, so the tools neither
  // list nor change it. An archived Node (ADR-0076) is off the Canvas until the user brings it
  // back: the tools neither list nor change it either, so an agent never works on a Node the user
  // does not see.
  const nodes = (): LayoutNode[] => layout.get(projectId).layout.nodes.filter((node) => !SOURCE_NODE_KINDS.includes(node.kind) && !isArchived(node))
  const nodeOf = (id: string): LayoutNode => {
    const node = nodes().find((each) => each.id === id)
    if (node) return node
    const stored = layout.get(projectId).layout.nodes.find((each) => each.id === id)
    if (stored !== undefined && isArchived(stored) && !SOURCE_NODE_KINDS.includes(stored.kind)) {
      throw new ToolError(`Node ${id} is archived: it is off the canvas until the user brings it back from the archive, and it cannot be changed until then.`)
    }
    if (isSubagentNodeId(id) || stored?.kind === SUBAGENT_KIND || stored?.kind === SUBAGENT_TREE_KIND) {
      throw new ToolError(`${id} is a Subagent of a Session: it is laid out from the Session's transcript and only the user moves it. A Card cannot be linked to it.`)
    }
    if (id === EPIC_ARRANGEMENT_ID || stored?.kind === EPIC_ARRANGEMENT_KIND) {
      throw new ToolError(`${id} is not a Node: it is the Canvas's internal record of how the Epic frames are arranged (their order and number of columns). It is not drawn, and neither it nor a Card can be linked to it or changed through these tools.`)
    }
    if (isSourceNodeId(id) || stored) {
      throw new ToolError(`${id} is an Epic frame or a Ticket: they are laid out from the workflow and only the user moves them. Link a Card to them with link_card.`)
    }
    throw new ToolError(`This Project's canvas has no Node with id ${id}. Call list_nodes for the ids.`)
  }
  const apply = (op: LayoutOpInput, id: string): ListedNode => {
    layout.apply(projectId, op)
    return listed(nodeOf(id))
  }
  const freshId = (prefix: string): string => {
    for (;;) {
      const id = `${prefix}-${randomUUID().slice(0, 8)}`
      // Every Node of the Layout counts, an archived one too: its id is still taken.
      if (!layout.get(projectId).layout.nodes.some((node) => node.id === id) && !cardIdTaken(context.cardsDir, id)) return id
    }
  }
  /** x/y as given, or a free place next to the calling Session's Node. */
  const place = (args: { x?: number | undefined; y?: number | undefined }, w: number, h: number): { x: number; y: number } => {
    if (args.x !== undefined && args.y !== undefined) return { x: args.x, y: args.y }
    // A pinned Node keeps pixels of the screen, not a place on the plane: it is no anchor and no obstacle (worfy-polish ticket 536).
    const visible = nodes().filter(onThePlane)
    const sessionId = context.sessionId()
    const anchor = sessionId === null ? undefined : visible.find((node) => node.data.sessionId === sessionId)
    const spot = placeNear(visible, anchor ?? null, w, h)
    return { x: args.x ?? spot.x, y: args.y ?? spot.y }
  }

  return {
    list_nodes: (args) => {
      if (args.id !== undefined) return [read(nodeOf(args.id), NOTE_TEXT_MAX)]
      const all = nodes()
      const max = listTextMax(all)
      return all.map((node) => read(node, max))
    },

    create_card: (args) => {
      if (cardsFolderAway(context.cardsDir)) throw new ToolError("The folder of this Project's Cards leads off this machine, or cannot be checked: a Card cannot be made there.")
      const id = freshId(CARD_KIND)
      const w = args.w ?? CARD_SIZE.w
      const h = args.h ?? CARD_SIZE.h
      const folder = join(context.cardsDir, id)
      mkdirSync(folder, { recursive: true })
      try {
        const node = apply({ op: 'create', node: { id, kind: CARD_KIND, ...place(args, w, h), w, h, data: { title: args.title } } }, id)
        return { ...node, folder, index: join(folder, 'index.html') }
      } catch (error) {
        removeTree(folder)
        throw error
      }
    },

    create_note: (args) => {
      const id = freshId(NOTE_KIND)
      const w = args.w ?? NOTE_SIZE.w
      const h = args.h ?? NOTE_SIZE.h
      const node = apply({ op: 'create', node: { id, kind: NOTE_KIND, ...place(args, w, h), w, h, data: { text: args.text } } }, id)
      return { ...node, textVersion: versionOf(args.text) }
    },

    update_node: (args) => {
      const node = nodeOf(args.id)
      if (node.kind === CARD_KIND) {
        if (args.text !== undefined) throw new ToolError(`${node.id} is a Card: it has a title, not text. Its content is the files in its folder.`)
        if (args.title === undefined) throw new ToolError('Nothing to update: give title.')
        return apply({ op: 'patchData', id: node.id, data: { title: args.title } }, node.id)
      }
      if (node.kind === NOTE_KIND) {
        if (args.title !== undefined) throw new ToolError(`${node.id} is a note: it has text, not a title.`)
        if (args.text === undefined) throw new ToolError('Nothing to update: give text.')
        const before = noteTextOf(node)
        if (before.length > NOTE_TEXT_MAX) {
          throw new ToolError(`Not written: note ${node.id} has ${before.length} characters, more than the ${NOTE_TEXT_MAX} a tool reads or writes, so only the user can change it.`)
        }
        // An empty note has nothing to lose.
        if (before !== '' && args.textVersion !== versionOf(before)) {
          throw new ToolError(
            `Not written: text replaces the whole note, and ${args.textVersion === undefined ? 'no textVersion was given' : 'the textVersion given is not of its current text'}. ` +
              `Keep what the user wrote and give textVersion ${versionOf(before)}, which is of the current text:\n\n${before}`,
          )
        }
        const written = apply({ op: 'patchData', id: node.id, data: { text: args.text } }, node.id)
        return { ...written, textVersion: versionOf(args.text), ...(before === '' ? {} : { replacedText: before }) }
      }
      throw new ToolError(`Only Cards and notes can be updated; ${node.id} is a ${node.kind}.`)
    },

    move_node: (args) => apply({ op: 'move', id: nodeOf(args.id).id, x: args.x, y: args.y }, args.id),

    resize_node: (args) => apply({ op: 'resize', id: nodeOf(args.id).id, w: args.w, h: args.h }, args.id),

    hide_node: async (args) => {
      const checked = (): LayoutNode => {
        const node = nodeOf(args.id)
        if (args.hidden && node.locked) throw new ToolError(`Node ${node.id} (${node.kind}) is locked: it can be moved and resized, not hidden.`)
        return node
      }
      const op: LayoutOpInput = { op: 'hide', id: checked().id, hidden: args.hidden }
      // Hiding a Session Node may take its Browsers with it: their pages are asked for unsaved
      // changes first (src/main/layout/store.ts); the Node is read again after the wait.
      await layout.askBrowsersFirst?.(projectId, op)
      return apply({ ...op, id: checked().id }, args.id)
    },

    link_card: async (args) => {
      if (nodeOf(args.id).kind !== CARD_KIND) throw new ToolError(`${args.id} is not a Card; only Cards can be linked.`)
      const target = parseLinkTarget(args.target)
      if (target === null) throw new ToolError('target must be <epic> or <epic>/<NN>.')
      if (!args.remove) {
        const model = await context.workflow()
        if (model.error) throw new ToolError(`Could not read the workflow to check ${args.target}: ${model.error.message}`)
        const epicKnown = model.epics.some((epic) => epic.epic === target.epic) || model.tickets.some((ticket) => ticket.epic === target.epic)
        if (!epicKnown) throw new ToolError(`This Project has no Epic ${target.epic}.`)
        if (target.num !== null && !model.tickets.some((ticket) => ticket.epic === target.epic && ticket.num === target.num)) {
          throw new ToolError(`Epic ${target.epic} has no Ticket ${String(target.num).padStart(2, '0')}.`)
        }
      }
      // Read again after the await: the Node may have changed or gone meanwhile.
      const node = nodeOf(args.id)
      const same = (link: LinkTarget) => link.epic === target.epic && link.num === target.num
      const current = linksOf(node)
      const links = args.remove ? current.filter((link) => !same(link)) : current.some(same) ? current : [...current, target]
      layout.apply(projectId, { op: 'patchData', id: node.id, data: { links } })
      return { id: node.id, links: links.map(formatLink) }
    },

    autopilot_start: async (args) => {
      if (context.product === true) throw new ToolError(PRODUCT_AUTOPILOT_MESSAGE)
      if (context.autopilotStart === undefined) throw new ToolError(NO_AUTOPILOT_MESSAGE)
      let target: AutopilotStartTarget
      try {
        target = autopilotStartTarget(args)
      } catch (error) {
        throw new ToolError(`Invalid arguments for autopilot_start: ${error instanceof Error ? error.message : String(error)}`)
      }
      return context.autopilotStart({ projectId, ...target, session: context.sessionId() })
    },

    profile_propose: async (args, signal) => {
      const { field, value, reason } = args
      if (!isProposable(field)) throw new ToolError(`${field} cannot be proposed: profile_propose takes only ${PROFILE_PROPOSABLE_FIELDS.join(', ')}.`)
      const ask = context.product === true ? undefined : context.profileChange
      const root = context.projectRoot
      if (ask === undefined || root === undefined) throw new ToolError(NO_PROFILE_CHANGE_MESSAGE)
      const run = context.profileSet ?? appProfileSet
      // Loaded here, not with this module: the IPC handlers' module graph stays out of every Session's canvas.
      const chain = await import('../ipc/profile-edit')
      const now = await chain.readProfileField(run, root, field)
      if (now.value === value) return `Already set: ${field} = ${shownValue(value)}; nothing to propose.`
      // A value the schema refuses never reaches the card: the owner sees only a change Accept can write.
      const problem = await chain.checkProfileField(run, root, field, value)
      if (problem !== null) throw new ToolError(`Not proposed: ${problem}; nothing written.`)
      const answer = await askOwner(ask, { field, current: now.value, proposed: value, reason }, signal)
      if (answer === 'decline') return PROFILE_CHANGE_DECLINED
      if (answer === 'cancelled') return PROFILE_CHANGE_NO_ANSWER
      if (answer !== 'accept') throw new ToolError(NO_PROFILE_CHANGE_MESSAGE)
      // One try, with the fingerprint of the read the card showed: a value the owner did not see is never written over.
      const written = await chain.writeProfileField(run, root, field, value, now.fingerprint)
      if (written.status === 'conflict') throw new ToolError(PROFILE_CHANGE_CONFLICT)
      if (written.status === 'busy') throw new ToolError(PROFILE_CHANGE_BUSY)
      if (written.status === 'invalid') throw new ToolError(`The Profile refused the value: ${written.reason}; nothing written.`)
      return `Written: ${field} = ${shownValue(value)}`
    },
  }
}

export type CanvasToolCaller = (name: CanvasToolName, args: unknown, signal?: AbortSignal) => Promise<ToolResult>

/**
 * The tools of one context as one function: parse the arguments, apply, answer. Never throws.
 * The MCP server checks the arguments against the same shapes first; parsing here again keeps
 * undeclared keys and wrong types out for any other caller. `signal`: the agent's cancel of the call.
 */
export function canvasToolCaller(context: CanvasContext): CanvasToolCaller {
  const table = handlers(context)
  return async (name, args, signal) => {
    const parsed = parseToolArgs(name, args)
    if (!parsed.success) return text(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`, true)
    try {
      const handler = table[name] as (input: unknown, signal?: AbortSignal) => unknown
      return text(await handler(parsed.data, signal))
    } catch (error) {
      return text(error instanceof Error ? error.message : String(error), true)
    }
  }
}

/** The server of one context in worfy's terms: every canvas tool, answered by canvasToolCaller. */
export function canvasServer(context: CanvasContext): McpServer {
  const call = canvasToolCaller(context)
  return {
    name: CANVAS_SERVER_NAME,
    version: '1.0.0',
    tools: CANVAS_TOOL_NAMES.map((name) => ({ name, description: canvasToolDescriptions[name], shape: canvasToolShapes[name] as z.ZodRawShape, call: (args: unknown, extra?: McpCallExtra) => call(name, args, extra?.signal) })),
  }
}

/** The server for one Claude Session. The Claude driver loads the SDK on first use, as the Session itself does. */
export const createCanvasServer = (context: CanvasContext): Promise<ClaudeMcpServer> => claudeMcpServer(canvasServer(context))

/** The agent instructions appended to the system prompt, for a Project's Cards folder. */
export function agentInstructions(cardsDir: string): string {
  return instructionsTemplate.replaceAll('{{cardsDir}}', cardsDir)
}

interface RecorderOptions {
  projectId: string
  cardsDir: string
  cwd: string
  layout: CanvasLayout
  sessionId: () => string | null
}

/** Records the Session, once its id is known, as the last editor of Card `cardId`, if the Card has a Node. */
function noteEditor(options: RecorderOptions, cardId: string): void {
  const sessionId = options.sessionId()
  if (sessionId === null) return
  try {
    const node = options.layout.get(options.projectId).layout.nodes.find((each) => each.id === cardId && each.kind === CARD_KIND)
    if (node && node.data.lastEditor !== sessionId) options.layout.apply(options.projectId, { op: 'patchData', id: cardId, data: { lastEditor: sessionId } })
  } catch (error) {
    console.warn(`[canvas] could not record the last editor of Card ${cardId}`, error)
  }
}

/** Records, from a Session's events, the Session that wrote into a Card's folder. */
function editRecorder(options: RecorderOptions): (events: readonly AgentEvent[]) => void {
  return (events) => {
    if (options.sessionId() === null) return
    for (const event of events) {
      if (event.type !== 'tool_use') continue
      const cardId = cardEditedBy({ cwd: options.cwd, name: event.name, input: event.input }, options.cardsDir)
      if (cardId !== null) noteEditor(options, cardId)
    }
  }
}

/**
 * Records the Session that wrote into a Card's folder in the Card Node's data. Called with every
 * SDK message of the Session.
 */
export function cardEditRecorder(options: RecorderOptions): (message: unknown) => void {
  const record = editRecorder(options)
  return (message) => record(sdkMessageToEvents(message))
}

/** `query` with `onMessage` called for every message it yields; everything else is untouched. */
export function observeMessages<T extends object>(query: T, onMessage: (message: unknown) => void): T {
  return new Proxy(query, {
    get(target, property) {
      if (property === Symbol.asyncIterator) {
        return () => {
          const inner = (target as unknown as AsyncIterable<unknown>)[Symbol.asyncIterator]()
          const iterator: AsyncIterator<unknown> = {
            next: async () => {
              const result = await inner.next()
              if (!result.done) {
                try {
                  onMessage(result.value)
                } catch (error) {
                  console.warn('[canvas] a message observer threw', error)
                }
              }
              return result
            },
          }
          if (inner.return) iterator.return = (value?: unknown) => inner.return!(value)
          if (inner.throw) iterator.throw = (error?: unknown) => inner.throw!(error)
          return iterator
        }
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

/**
 * The main repository root of the git working tree holding `folder`, the way the Project list
 * resolves a folder the user adds (src/main/projects/store.ts): a linked worktree's common git
 * folder is `<root>/.git`. null when `folder` is not in a git working tree.
 */
export async function repositoryRoot(folder: string): Promise<string | null> {
  try {
    const commonDir = await runGit(['-C', folder, 'rev-parse', '--path-format=absolute', '--git-common-dir'])
    if (basename(commonDir) === '.git') return dirname(commonDir)
    const toplevel = await runGit(['-C', folder, 'rev-parse', '--show-toplevel'])
    return toplevel || null
  } catch {
    return null
  }
}

/** The canvas of one Session: what its options get, and the watcher of its messages. */
export interface CanvasSession {
  attachment: CanvasAttachment
  /** Wraps the Session's query so file writes into Cards are recorded. */
  observe<T extends object>(query: T): T
}

export interface CanvasDeps {
  projects: () => readonly StoredProject[]
  dataDir: (projectId: string) => string
  layout: CanvasLayout
  workflow: (root: string) => Promise<CanvasWorkflow>
  /** The repository root of a folder outside every Project root (a linked worktree elsewhere). */
  repositoryRoot?: (folder: string) => Promise<string | null>
  /** The tool autopilot_start of every Session; without it the tool refuses. */
  autopilotStart?: AutopilotStarter
  /** `bin/profile-set` of profile_propose; the app's when absent. */
  profileSet?: ProfileSetRunner
}

/** The app's autopilot_start: one for every Session, so a Project has one dialog at a time. */
let sharedStarter: AutopilotStarter | null = null
const appStarter: AutopilotStarter = (request) => (sharedStarter ??= appAutopilotStarter())(request)

/**
 * The workflow the tools check their targets against: the read of the window's list (readWorkflow), from the
 * Project's main branch with the statuses of its Ticket worktrees over it, the local-green exception included
 * (ADR-0107) — not the working tree of the folder. `run` replaces epic-status in tests.
 */
export async function canvasWorkflow(options: ReaderOptions, run?: EpicStatusRunner): Promise<CanvasWorkflow> {
  return (await readWorkflow(options, run)).model
}

/** The app's dependencies; exported for the wiring test (test/contract/harness-script-wiring.test.ts). */
export const appDeps = (): CanvasDeps => ({
  projects: () => projectStore().list(),
  dataDir: (projectId) => projectStore().dataDir(projectId),
  layout: layoutStore(),
  // The layout from the app's cache, as the documents and the checks take it: no `profile` run per call.
  workflow: async (root) => canvasWorkflow({ root, claudeHome: claudeHome(), env: harnessScriptEnv, layout: await projectLayouts().get(root) }),
  autopilotStart: appStarter,
})

/**
 * What a Session's canvas is found by: its cwd, the Vendor session it resumes, and its SessionKind — a
 * Product Session gets no autopilot_start (worfy-product-session ticket 02) and no profile_propose asker —, and
 * the asker its driver builds over the Session's PermissionGate (worfy-profile-proposal tickets 03 and 04).
 */
export interface CanvasRequest {
  cwd: string
  resume: string | undefined
  kind?: SessionKind | undefined
  profileChange?: ProfileChangeAsker | undefined
}

export type CanvasResolver = (request: CanvasRequest) => Promise<CanvasSession | null>

/** The Project of a Session's cwd: by path, else through git for a linked worktree outside the root. */
async function projectOfSession(deps: CanvasDeps, cwd: string): Promise<StoredProject | undefined> {
  const byPath = projectForCwd(deps.projects(), cwd)
  if (byPath) return byPath
  const root = await (deps.repositoryRoot ?? repositoryRoot)(cwd)
  // Read the list again after the await: a Project removed meanwhile is not attached.
  return root === null ? undefined : projectForCwd(deps.projects(), root)
}

/** The canvas of one Session before a driver serves it: the server in worfy's terms and the Session's id. */
interface SessionCanvas {
  projectId: string
  cardsDir: string
  server: McpServer
  sessionId: () => string | null
  setSessionId(id: string): void
}

/** The Project of a Session's cwd, its Cards folder (made here) and the server bound to both; null outside every Project. */
async function sessionCanvas(request: CanvasRequest, deps: CanvasDeps): Promise<SessionCanvas | null> {
  const project = await projectOfSession(deps, request.cwd)
  if (!project) return null
  const cardsDir = join(deps.dataDir(project.id), 'cards')
  // Not through a link that leads off the machine: create_card then says why no Card is made.
  if (!cardsFolderAway(cardsDir)) mkdirSync(cardsDir, { recursive: true })
  let sessionId: string | null = request.resume ?? null
  const server = canvasServer({
    projectId: project.id,
    cardsDir,
    layout: deps.layout,
    workflow: () => deps.workflow(project.path),
    sessionId: () => sessionId,
    // A Product Session never starts Autopilot: it gets no starter, and the tool refuses (PRODUCT_AUTOPILOT_MESSAGE).
    ...(deps.autopilotStart === undefined || request.kind === 'product' ? {} : { autopilotStart: deps.autopilotStart }),
    ...(request.kind === 'product' ? { product: true } : {}),
    // The Project's root, where profile_propose writes; a Product Session gets no asker, and the tool refuses.
    projectRoot: project.path,
    ...(request.profileChange === undefined || request.kind === 'product' ? {} : { profileChange: request.profileChange }),
    ...(deps.profileSet === undefined ? {} : { profileSet: deps.profileSet }),
  })
  return {
    projectId: project.id,
    cardsDir,
    server,
    sessionId: () => sessionId,
    setSessionId: (id) => {
      sessionId = id
    },
  }
}

/**
 * The canvas for a Session starting in `cwd`; null when `cwd` is in no Project, and the Session
 * then runs without canvas tools. Makes the Project's Cards folder, which the Session may write.
 */
export const canvasForSession = async (request: CanvasRequest, deps: CanvasDeps = appDeps()): Promise<CanvasSession | null> => {
  const canvas = await sessionCanvas(request, deps)
  if (canvas === null) return null
  const { projectId, cardsDir } = canvas
  const server = await claudeMcpServer(canvas.server)
  const record = editRecorder({ projectId, cardsDir, cwd: request.cwd, layout: deps.layout, sessionId: canvas.sessionId })
  return {
    attachment: { server, cardsDir, instructions: agentInstructions(cardsDir) },
    observe: (query) =>
      observeMessages(query, (message) => {
        const events = sdkMessageToEvents(message)
        // The same rule as the Session's own id (src/main/agent/session.ts): each turn's init
        // carries it, and a resumed Session may get a new one there.
        for (const event of events) if (event.type === 'init') canvas.setSessionId(event.sdkSessionId)
        record(events)
      }),
  }
}

/**
 * The canvas of one Session for a driver that serves the server its own way (Codex, over HTTP:
 * src/main/mcp/http-server.ts), in worfy's terms only. The driver tells it the Session's id and the
 * files the Session wrote.
 */
export interface CanvasBinding {
  server: McpServer
  cardsDir: string
  /** The agent instructions of the Project's Cards folder (agentInstructions). */
  instructions: string
  /** The Session's id from now on: each turn's init names it, and a resumed Session may get a new one. */
  setSessionId(id: string): void
  /**
   * Records the Session as the last editor of each Card whose folder holds one of `paths` (a relative
   * path is read against the Session's cwd), as canvasForSession records Claude Code's file writes.
   */
  wrote(paths: readonly string[]): void
}

/** The canvas binding of a Session starting in `cwd`, found as canvasForSession finds it; null outside every Project. */
export async function canvasBindingForSession(request: CanvasRequest, deps: CanvasDeps = appDeps()): Promise<CanvasBinding | null> {
  const canvas = await sessionCanvas(request, deps)
  if (canvas === null) return null
  const { projectId, cardsDir } = canvas
  const options: RecorderOptions = { projectId, cardsDir, cwd: request.cwd, layout: deps.layout, sessionId: canvas.sessionId }
  return {
    server: canvas.server,
    cardsDir,
    instructions: agentInstructions(cardsDir),
    setSessionId: canvas.setSessionId,
    wrote: (paths) => {
      for (const path of paths) {
        const cardId = cardOfPath(path, cardsDir, request.cwd)
        if (cardId !== null) noteEditor(options, cardId)
      }
    },
  }
}
