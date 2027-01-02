// The `sessions` domain: Sessions worfy runs on Session Nodes of a Project (ticket 18), next to the
// Orchestrator. "New session" makes a new live Node in the Project's root; Resume continues a
// finished Session — one started in a terminal, Claude desktop or worfy — on its Node. One
// conversation is one Node: a new conversation is a new Node, the old one stays.
//
// The Node's `data` in the Layout keeps identifiers only (ADR-0010): `origin: 'worfy'`, the Vendor
// whose agent runs the Session (worfy-multi-vendor ticket 23), the kind of a Session that is not a
// plain one (a Product Session, worfy-product-session ticket 01) and, once the agent has reported it,
// the Vendor's session id. Everything else the Node shows comes from the
// live Session (its view, below, kept in memory by main) or from the transcript. Run by
// src/main/agent/node-sessions.ts, handled in src/main/ipc/sessions.ts (ADR-0006). The events of
// these Sessions go to every window on `agent.event`, and the `agent.*` channels take their ids.
import { z } from 'zod'
import { attachmentSchema, IMAGE_REF_PATTERN } from '../agent/attachments'
import { endTasksSchema, sessionState } from '../agent/events'
import { modelOptionSchema } from '../agent/settings'
import type { LayoutNode } from '../layout/types'
import { vendorIdSchema, type VendorId } from '../vendors/vendor'
import { eventChannel, invokeChannel } from './channels'

/** The `kind` of a Session Node in the Layout (the read-only ones of ticket 14 too). */
export const SESSION_NODE_KIND = 'session'

/** The id of the Session Node a window puts on the Canvas for a Session of the list. */
export const sessionNodeId = (sessionId: string): string => `session:${sessionId}`

/**
 * The kinds of Session besides a plain one (worfy-product-session ticket 01): `product` — a Product
 * Session, the Product owner's advisor. A Session without a kind is a plain one. The kind lives in the
 * Session Node's data, not in the Node's own `kind`: the Node stays a Session Node on the Canvas.
 */
export const SESSION_KINDS = ['product'] as const
export const sessionKindSchema = z.enum(SESSION_KINDS)
export type SessionKind = z.output<typeof sessionKindSchema>

/** The one Vendor a Product Session runs on (the spec of Epic worfy-product-session: Claude Code only, Codex later). */
export const PRODUCT_SESSION_VENDOR: VendorId = 'claude'
/** What a Product Session of any other Vendor is refused with. */
export const PRODUCT_SESSION_VENDOR_MESSAGE = 'Product Session runs on Claude Code only'
/**
 * What a Session Node worfy runs keeps in `data`, as main writes it (src/main/agent/node-sessions.ts):
 * identifiers only (ADR-0010) — the Vendor and the Vendor's session id, once the agent has reported
 * it. The renderer reads the Node with this schema; a read-only Node of ticket 14 has `origin: 'external'`.
 */
export const worfySessionNodeDataSchema = z.object({
  origin: z.literal('worfy'),
  /**
   * The VendorId of the Session's agent; absent on a Node saved before worfy-multi-vendor ticket 23,
   * which is Claude Code's. A value this build does not know (a later worfy's Vendor) is kept as it
   * is, and main refuses to start the Node.
   */
  vendor: z.string().min(1).optional(),
  /**
   * The SessionKind; absent on a plain Session and on a Node saved before worfy-product-session ticket
   * 01. Like `vendor`, a value this build does not know (a later worfy's kind) is kept as it is, and
   * main refuses to start the Node.
   */
  kind: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  /**
   * The Vendor account the Session runs under, and the fingerprint of its sign-in when known (sessionAccountFields,
   * worfy-accounts ticket 06, ADR-0125). Absent on a Node saved before the ticket: the first account of its Vendor.
   */
  account: z.string().min(1).max(64).optional(),
  /** null: the account's fingerprint was known and is not now. */
  signInFingerprint: z.string().min(1).nullable().optional(),
})
export type WorfySessionNodeData = z.output<typeof worfySessionNodeDataSchema>

/**
 * Whether a Layout Node is a Product Session's: a Session Node worfy runs whose data names the kind
 * `product`. main reads it for the save signal of an archived Node (src/main/agent/node-sessions.ts)
 * and to keep the Node out of the automatic archive (src/main/layout/archive.ts; ADR-0076, Amendments).
 */
export function isProductSessionNode(node: Pick<LayoutNode, 'kind' | 'data'>): boolean {
  return node.kind === SESSION_NODE_KIND && node.data.origin === 'worfy' && node.data.kind === 'product'
}

/** Size of a new live Session Node: room for the last answer and the input field. */
export const LIVE_SESSION_WIDTH = 340
export const LIVE_SESSION_HEIGHT = 220

/** Why Resume is refused; RESUME_LABELS says it to the user. */
export const resumeRefusalSchema = z.enum(['open', 'running', 'desktop', 'unknown', 'account', 'folder-missing'])
export type ResumeRefusal = z.output<typeof resumeRefusalSchema>

export const RESUME_LABELS: Readonly<Record<ResumeRefusal, string>> = {
  open: 'Already open in worfy',
  running: 'Still running in terminal',
  desktop: 'Still running in Claude desktop',
  unknown: 'No transcript of this Session',
  // worfy-accounts ticket 06 (ADR-0125): the Session was started under another Vendor account than its Project uses now.
  account: 'Started under another account',
  'folder-missing': 'Folder no longer exists',
}

/** Whether a Session can be resumed now, and in which folder (src/main/agent/resume.ts). */
export const resumeVerdictSchema = z.discriminatedUnion('resumable', [
  z.object({
    resumable: z.literal(true),
    /** The cwd the transcript records: a Session of a worktree goes on in that worktree. */
    cwd: z.string().min(1),
  }),
  z.object({ resumable: z.literal(false), reason: resumeRefusalSchema, label: z.string().min(1) }),
])
export type ResumeVerdict = z.output<typeof resumeVerdictSchema>

const projectId = z.string().min(1)
const nodeId = z.string().min(1)
/** A Session id names a transcript file: letters, digits and dashes only (as in claude-home.ts). */
const sdkSessionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/, 'not a session id')

/** What a live Session Node shows, as main has it now. */
export const sessionNodeViewSchema = z.object({
  projectId,
  nodeId,
  /** The Vendor whose agent runs the Session; Claude Code in a view of a build from before worfy-multi-vendor ticket 23. */
  vendor: vendorIdSchema.default('claude'),
  /** The SessionKind; absent on a plain Session. */
  kind: sessionKindSchema.optional(),
  /** The live Session's id for the `agent.*` channels: temporary until Claude Code reports its own. */
  sessionId: z.string().min(1),
  /** The SDK session: the one resumed, or the one Claude Code reported; null for a new one before its first turn. */
  sdkSessionId: z.string().min(1).nullable(),
  state: sessionState,
  /** Why the Session is in `error`. */
  error: z.string().nullable(),
  /** Where the Session runs: as asked, then as Claude Code reported it in system/init. */
  cwd: z.string().min(1),
  /** The model of the last system/init. */
  model: z.string().nullable(),
  /** How many background tasks of the Session live now: what Close asks about. Absent: none so far, or an older main. */
  backgroundTasks: z.number().int().nonnegative().optional(),
  /**
   * Set on a closed view while a restart of worfy cut the Session off and worfy did not continue it by itself
   * (worfy-continuity ticket 05, src/main/agent/continuity.ts): when worfy started again and why it did not continue.
   * The Node shows «Interrupted by restart» and Continue until the Session starts again.
   */
  restart: z.object({ at: z.number().int().nonnegative(), reason: z.string() }).optional(),
  /** Grows with every change of any view in this run of the app: of two views, the larger is newer. */
  version: z.number().int().nonnegative(),
})
export type SessionNodeView = z.output<typeof sessionNodeViewSchema>

/**
 * A new live Session Node with a new Session in the Project's root, on the agent of `vendor`, or of the
 * Project's `defaultVendor` without it. A Vendor this build does not run, or one nobody is signed in
 * to, is refused with the reason; so is a VendorId of a later build, which is why `vendor` is any
 * short string here rather than a VendorId. With `kind` the Session is of that SessionKind: a Product
 * Session runs on PRODUCT_SESSION_VENDOR whatever the Project's `defaultVendor`, and any other `vendor`
 * is refused with PRODUCT_SESSION_VENDOR_MESSAGE.
 */
export const sessionsNew = invokeChannel(
  'sessions.new',
  z.object({ projectId, vendor: z.string().min(1).max(64).optional(), kind: sessionKindSchema.optional() }),
  sessionNodeViewSchema,
  'project',
  'write',
)

/**
 * What the Vendor picker of "New session" offers (worfy-multi-vendor ticket 24): the Vendors in the
 * order to list them, the Project's `defaultVendor` first, each with why a Session of it cannot start
 * now (nobody is signed in to it) or null. A Vendor is any short string, as in `sessions.new`: a
 * Linked machine of a later build may run one this build does not know.
 */
export const sessionVendorsSchema = z.object({
  defaultVendor: z.string().min(1).max(64),
  choices: z.array(z.object({ vendor: z.string().min(1).max(64), refusal: z.string().nullable() })),
})
export type SessionVendors = z.output<typeof sessionVendorsSchema>

/** The Vendors "New session" of the Project can pick (above); asking may start a Vendor's process to check its sign-in. */
export const sessionsVendors = invokeChannel('sessions.vendors', z.object({ projectId }), sessionVendorsSchema, 'project', 'read')

/**
 * What a new Session of the Project can run on, before there is one (worfy-mobile ticket 20): the choices of
 * `sessions.vendors`, each with the model picker's rows and the Vendor's effort levels, lowest first. No Vendor lists its
 * models without a process of it, so they are those a live Session of the same account lists, or listed last since worfy
 * started; `models` is empty while none did, and the Session then starts on the Vendor's default. No row has a `defaultEffort`:
 * that is the level of one Session, not of a new one. Of an account it says nothing.
 */
export const sessionModelsSchema = z.object({
  defaultVendor: z.string().min(1).max(64),
  vendors: z.array(z.object({ vendor: z.string().min(1).max(64), refusal: z.string().nullable(), models: z.array(modelOptionSchema), efforts: z.array(z.string().min(1)) })),
})
export type SessionModels = z.output<typeof sessionModelsSchema>

/** What a new Session can run on (above). It starts no process to list models; the sign-in is asked as `sessions.vendors` does, and not of a Vendor whose Session lives. */
export const sessionsModels = invokeChannel('sessions.models', z.object({ projectId }), sessionModelsSchema, 'project', 'read')

/**
 * Starts the Session behind an existing worfy Session Node that runs none, on the Node's Vendor: its
 * saved session, resumed under the rule of Resume, or a new one when the Node has none yet. A Node
 * that runs one answers its view and changes nothing.
 */
export const sessionsStart = invokeChannel('sessions.start', z.object({ projectId, nodeId }), sessionNodeViewSchema, 'project', 'write')

/**
 * Continues a finished Session on its Node: the Session Node that names it (a read-only one turns
 * live), or a new one. Refused, with the verdict's label, when the rule of Resume says no.
 */
export const sessionsResume = invokeChannel('sessions.resume', z.object({ projectId, sessionId: sdkSessionId }), sessionNodeViewSchema, 'project', 'write')

/** Why «Fork from here» is refused, in the words the user sees. */
export const FORK_REFUSALS = {
  message: 'This message cannot be forked from',
  transcript: 'No transcript of this Session',
  vendor: 'Only a Session of Claude Code can be forked',
  product: 'A Product Session cannot be forked',
  notWorfy: 'Only a Session of worfy can be forked',
  // worfy-accounts ticket 06: the source was started under another Vendor account than its Project uses now.
  account: 'A Session of another account cannot be forked',
  stopped: 'The copy of the transcript stopped before it was whole',
  // worfy-polish ticket 304: the table of Masking, placeholder → value, could not be read or written.
  table: 'The masked values of this Session could not be copied',
} as const

/**
 * «Fork from here» (worfy-polish ticket 180): a new live Session Node that continues the conversation of the Session
 * `sessionId` from its message of the transcript record `messageId` (AgentEvent, `recordUuid`), that message included.
 * The source — its Node, process, transcript, draft and queue — stays as it is, so it may run. Refused in the words of
 * FORK_REFUSALS, or of Resume when its folder is gone, with nothing made.
 */
export const sessionsFork = invokeChannel(
  'sessions.fork',
  z.object({ projectId, sessionId: sdkSessionId, messageId: sdkSessionId }),
  sessionNodeViewSchema,
  'project',
  'write',
)

/** The verdict of Resume for each of the given Sessions of the Project. */
export const sessionsResumable = invokeChannel(
  'sessions.resumable',
  z.object({ projectId, sessionIds: z.array(sdkSessionId).max(500) }),
  z.object({ verdicts: z.record(z.string(), resumeVerdictSchema) }),
  'project',
  'read',
)

/** The views of the Project's live Session Nodes, for a window that opens later. */
export const sessionsViews = invokeChannel('sessions.views', z.object({ projectId }), z.object({ views: z.array(sessionNodeViewSchema) }), 'project', 'read')

/**
 * A message that waited in the queue of a Session that closed. `text`: as the queue had it, with Masking's placeholders.
 * `ref`: main keeps a copy of the image under this hash, and its `data` is left out: ten images do not fit in one answer.
 */
export const returnedMessageSchema = z.object({
  text: z.string(),
  attachments: z.array(z.object({ attachment: attachmentSchema, ref: z.string().regex(IMAGE_REF_PATTERN).optional() })),
})
export type ReturnedMessage = z.output<typeof returnedMessageSchema>

/**
 * Closes the Session behind a Node; refused while its turn works (Interrupt it first) and while more background tasks of
 * it live than `endTasks`, the number the person agreed to end. The Node stays. `takeQueue`: the caller puts a person's
 * messages that wait in the queue back into the Node's field, and gets them; without it they refuse the close (worfy-polish
 * ticket 568). The answer is undefined from a main older than that.
 */
export const sessionsClose = invokeChannel(
  'sessions.close',
  z.object({ nodeId, endTasks: endTasksSchema.optional(), takeQueue: z.boolean().optional() }),
  z.object({ messages: z.array(returnedMessageSchema) }).optional(),
  'project',
  'write',
)

/** A view changed; sent to every window. A closed Session's last view has state `closed`. */
export const sessionsChanged = eventChannel('sessions.changed', sessionNodeViewSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'sessions.new': typeof sessionsNew
    'sessions.vendors': typeof sessionsVendors
    'sessions.models': typeof sessionsModels
    'sessions.start': typeof sessionsStart
    'sessions.resume': typeof sessionsResume
    'sessions.fork': typeof sessionsFork
    'sessions.resumable': typeof sessionsResumable
    'sessions.views': typeof sessionsViews
    'sessions.close': typeof sessionsClose
    'sessions.changed': typeof sessionsChanged
  }
}
