// Sessions worfy runs on Session Nodes (ticket 18; contract in src/shared/ipc/sessions.ts).
//
// "New session" places a new live Node and starts a new Session in the Project's root. Resume
// continues a finished Session on the Session Node that names it — a read-only Node of ticket 14
// becomes live — or on a new Node, in the cwd the rule of Resume (resume.ts) gives. The Node's data
// keeps `origin: 'worfy'`, the Vendor and the Vendor's session id once its agent reports it
// (ADR-0010); the rest lives in memory as the Node's view and goes to the windows on `sessions.changed`.
//
// Each Session runs on its Vendor's driver (worfy-multi-vendor ticket 23): "New session" on the Vendor
// it names, else on the Project's `defaultVendor`, else on Claude Code; Start and Resume on the Vendor
// of the Node, and Claude Code for a Node saved without one. A Vendor this build does not run, or one
// nobody is signed in to, is refused with the reason before a Node is made.
//
// A Session may be of a kind (worfy-product-session ticket 01): "New session" of kind `product` makes
// a Product Session, whose Node keeps the kind in its data next to the Vendor. Every start of the Node
// (Start, Resume, after a restart) launches it with that kind (SessionLaunch.kind). A Product Session
// runs on Claude Code only: another Vendor is refused before a Node is made, and a saved Node of a
// kind this build does not know, or of a Product Session on another Vendor, is refused before it starts.
// Closing a Product Session's Node, or archiving it (the automatic archive and the user's alike: both are an
// `archive` operation of the Layout), ends its conversation: main then gives the save signal of the Node's
// Project (productEnded, src/main/product/save-signal.ts; worfy-product-session ticket 04), as `product_save`
// does. The signal itself sends the same changes once, so a Close and a later archive make one message.
// A Product Session also has a narrator (narrator.ts, worfy-product-session ticket 32): it reads the Session's
// events and sends the live summary of the running turn to the windows as `narration` events, under the
// Session's id; the Session itself never sees them.
//
// The model, effort and permission mode picked on a Node are kept like the Orchestrator's
// (session-settings.ts, worfy-daily ticket 23): each `settings` event of the Node's Session saves
// them under the Node id, and every start of the Node — New session, Start, Resume, after a restart
// of worfy — passes them to the registry.
//
// Like the Orchestrator, these Sessions belong to the app, not to a window: their events go to
// every window, and they stop when the app quits (app-registry.ts).
//
// After a restart of worfy (worfy-continuity ticket 05, continuity.ts) a Session cut off in a turn is started
// again through start() and given one continuation message; one worfy does not continue by itself keeps a
// closed view with `restart` — the chip «Interrupted by restart» and Continue — and its next start delivers it.
//
// A Session records the Vendor account it runs under beside its Vendor (worfy-accounts ticket 06, ADR-0125): the
// account the Project uses when the Session starts (`account`), kept in the Node's data and given to every process of
// the Session through its launch. Before every resume — Resume, Start, Continue after a restart, a scheduled run's
// continuation, Fork from here — the record is checked against the Project's account now (resume.ts); another one is
// refused before anything starts, and the Node stays readable: a New session starts the conversation over.
//
// When another conversation begins on a Node (`/clear`), the Node's manual Binding goes along with it: the user bound the
// Node, and the Node stayed (`bindings`; worfy-polish ticket 422). So do the Session's Browsers and Snippet terminals
// (`nextConversation`; ticket 439).
import { randomUUID } from 'node:crypto'
import type { AgentEvent } from '../../shared/agent/events'
import { DEFAULT_SETTINGS, sameSettings, type SessionSettings } from '../../shared/agent/settings'
import type { McpServerRow } from '../../shared/agent/mcp-status'
import type { LiveSession } from '../../shared/ipc/claude-home'
import { ORCHESTRATOR_KIND, readOrchestratorData } from '../../shared/ipc/orchestrator'
import { continuedSessionAccount, readSessionAccount, sameSessionAccount, sessionAccountFields, sessionAccountPatch, type SessionAccount } from '../../shared/vendors/account'
import { signInHint, UNNAMED_VENDOR, VENDOR_IDS, vendorIdSchema, type VendorId } from '../../shared/vendors/vendor'
import {
  FORK_REFUSALS,
  isProductSessionNode,
  LIVE_SESSION_HEIGHT,
  LIVE_SESSION_WIDTH,
  PRODUCT_SESSION_VENDOR,
  PRODUCT_SESSION_VENDOR_MESSAGE,
  RESUME_LABELS,
  SESSION_NODE_KIND,
  sessionKindSchema,
  type ResumeVerdict,
  type ReturnedMessage,
  type SessionKind,
  type SessionModels,
  type SessionNodeView,
  type SessionVendors,
  type WorfySessionNodeData,
} from '../../shared/ipc/sessions'
import { isArchived, type LayoutNode, type LayoutOpInput, type LayoutState } from '../../shared/layout/types'
import type { BindingStore } from '../layout/bindings'
import type { LayoutChange } from '../layout/store'
import type { MaskedSession, MaskingStore } from '../masking/store'
import type { RegistryRoot } from '../claude-home/registry'
import { placeDownFrom, placeNewNode } from '../layout/place'
import type { AccountPart } from '../vendors/account'
import type { HistoryPart } from '../vendors/history'
import { deliverRestart, NodeGoneError, queueAlone, type RestartDelivery, type RestartMark } from './continuity'
import { interruptIn } from './queue'
import { closeRefusal, queueRefusal, resumeVerdict, type AccountCheck } from './resume'
import { takeQueues, type TakeQueue } from './returned-queue'
import type { EventSink, Session, SessionRegistry } from './session'
import { ATTENDED, type SessionLaunch } from './session-settings'
import { ScheduledTurnRefused } from './session/process'

export interface NodeSessionsDeps {
  layout: {
    get(projectId: string): LayoutState
    /** `options.sessionStays`: see LayoutStore.apply. */
    apply(projectId: string, op: LayoutOpInput, screen?: string | null, options?: { sessionStays?: boolean }): LayoutState
    /** Every applied operation, whoever sent it (LayoutStore.onChange): an archive of a Product Session's Node is watched. */
    onChange?(listener: (change: LayoutChange) => void): () => void
  }
  /** The Project's repository root; throws for a Project that is not in the list. */
  projectPath(projectId: string): string
  /** The Project's Vendor of a new Session (its settings' `defaultVendor`); Claude Code when absent or when it throws. */
  defaultVendor?(projectId: string): VendorId | undefined
  /**
   * Why a new Session of `vendor` cannot start now — nobody is signed in to it, it did not answer —
   * or null when it can. Absent: never refused.
   */
  vendorRefusal?(vendor: VendorId): Promise<string | null>
  /**
   * What the home of `vendor` knows of the Project's Sessions, for the rule of Resume of a Session of
   * that Vendor: its live processes and each Session's cwd. Absent: `claude` for every Vendor.
   */
  vendorSessions?(vendor: VendorId, projectRoot: RegistryRoot): Promise<KnownSessions>
  /**
   * The Vendor account the Project uses for `vendor` now (worfy-accounts ticket 05) as a Session records it: a new
   * Session runs under it, and a Session recorded under another one is not resumed (worfy-accounts ticket 06). Absent:
   * no account is recorded or checked.
   */
  account?(projectId: string, vendor: VendorId): SessionAccount
  /** `offerOf` absent: no Vendor names its models before a Session. */
  registry: Pick<SessionRegistry, 'start' | 'list' | 'leavingPids'> & Partial<Pick<SessionRegistry, 'offerOf'>>
  /** Where the picked model, effort and permission mode of a Node are kept (session-settings.ts). */
  settings: {
    read(projectId: string, nodeId: string): SessionSettings | undefined
    write(projectId: string, nodeId: string, settings: SessionSettings): void
    remove(projectId: string, nodeId: string): void
  }
  /** The stored Bindings (BindingStore): the manual one of a Node follows it to its next conversation. Absent: none is copied. */
  bindings?: Pick<BindingStore, 'carryManual'>
  /** Conversation `to` begins on the Node of `from` (`/clear`): what else of the Session goes along (next-conversation.ts). */
  nextConversation?(projectId: string, from: string, to: string): void
  /**
   * What the Claude home knows of the Project's Sessions: live processes and each transcript's cwd.
   * The root is `local` for a call of this Machine's own; otherwise it is judged strictly (RegistryRoot).
   */
  claude(projectRoot: RegistryRoot): Promise<KnownSessions>
  isDirectory(path: string): Promise<boolean>
  /** Gets every event of every Session here, e.g. to send it to the windows. */
  broadcast: EventSink
  /** Gets every new view, e.g. to send it to the windows. */
  publish(view: SessionNodeView): void
  /**
   * A Product Session of Project `projectId` ended: its Node's Close, or an archive of its Node
   * (worfy-product-session ticket 04). The save signal of its `docs/product` changes. Absent: nothing.
   */
  productEnded?(projectId: string): void
  /**
   * The live summary of a Product Session's turns (worfy-product-session ticket 32, narrator.ts): made when a
   * Product Session starts, given each of its events, closed with it. `emit` sends the lines to show. Absent: none.
   */
  narrator?(emit: (lines: readonly string[], first: number) => void): NarratorFeed
  /**
   * What a restart left of the Node (interrupted()) is given to its Session, or a person dropped it: its record in
   * live-sessions.json is done with (LiveSessions.release). `rest`: the Session refused the queue, which still waits for
   * the next start of the Node, without the message (LiveSessions.keep). `run`: it was what a person wrote to a scheduled
   * run (RestartMark.run; LiveSessions.releaseRun). Called at once, before anything else is written.
   */
  restartSettled?(projectId: string, nodeId: string, rest: boolean, run: boolean): void
  /**
   * When the Session of a mark of the Node (`run`: a scheduled run's) was last active before the restart, by its record in
   * live-sessions.json (LiveSessions.leftAt); null when no record says. The queue of the older one goes first.
   */
  restartAge?(projectId: string, nodeId: string, run: boolean): number | null
  /** What «Fork from here» asks (fork(), worfy-polish ticket 180). Absent: every fork is refused. */
  fork?: ForkDeps
}

export interface ForkDeps {
  /** What copies a transcript of the Vendor up to a message (HistoryPart.fork); undefined for a Vendor that cannot. */
  copier(vendor: VendorId): HistoryPart['fork']
  /** The live Session that runs the Vendor session, whoever started it (a Node, the Orchestrator). */
  live(sessionId: string): Pick<Session, 'settings' | 'unattended' | 'mcpTurnedOff'> | undefined
  /** The Masking tables of the Sessions: the copy gets one of its own (worfy-polish ticket 304). */
  tables: Pick<MaskingStore, 'copyTable' | 'dropTable'>
}

/** What a scheduled run starts its Session with (NodeSessions.startScheduled). */
export interface ScheduledStart {
  /** The run's worktree. */
  cwd: string
  vendor: VendorId
  /** The exact model the Schedule was accepted with. */
  model: string
  /** Unattended, with the run's approval policy. */
  launch: SessionLaunch
  /** The first message: the accepted text, exactly. */
  text: string
  /** Gets each event of the Session, under the id it comes with. */
  events(sessionId: string, event: AgentEvent): void
}

/** What a fork takes over from the Session it was forked from. */
interface ForkedFrom {
  settings: SessionSettings
  /** The MCP servers turned off for that Session. */
  mcpOff: readonly McpServerRow[]
}

/** What a Session's narrator is given: its events, and the end of the Session. */
export interface NarratorFeed {
  event(event: AgentEvent): void
  close(): void
}

/** What a Vendor's home knows of a Project's Sessions: live processes, and each one's cwd. */
export interface KnownSessions {
  live: readonly LiveSession[]
  /**
   * Each Session's cwd; the Vendor account whose folder holds its transcript (absent: the first account's) and its
   * Vendor (absent: Claude Code) where the home tells them.
   */
  history: readonly { sessionId: string; cwd?: string | undefined; account?: string | undefined; vendor?: string | undefined }[]
  /** Where a Session the history lacks may be, for the refusal of Resume (resumeVerdict); absent: nothing to say. */
  elsewhere?: string | undefined
}

/** One Session started for a Node. */
interface Run {
  projectId: string
  nodeId: string
  session: Session | null
  /** The SDK session: resumed, or reported by Claude Code. */
  sdkSessionId: string | null
  /** The picks last saved for the Node, or read when it started. */
  settings: SessionSettings
  /** The live summary of a Product Session's turns; null for any other Session. */
  narrator: NarratorFeed | null
  /** The id the Session's events last came under: the narrator's lines go under it too. */
  sessionId: string | null
}

/** Equal plain data: a view's fields are strings, numbers, null and plain objects of them (`restart`). */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/** Whether two views of a Node differ in nothing but their version. */
const sameButVersion = (a: Omit<SessionNodeView, 'version'>, b: Omit<SessionNodeView, 'version'>): boolean => same({ ...a, version: 0 }, { ...b, version: 0 })

/** Data of a Session Node that worfy runs. */
const isWorfyNode = (node: LayoutNode): boolean => node.kind === SESSION_NODE_KIND && node.data.origin === 'worfy'

/** `name` as a Vendor this build runs; throws with the reason for any other. */
function knownVendor(name: string): VendorId {
  const parsed = vendorIdSchema.safeParse(name)
  if (!parsed.success) throw new Error(`${name} is not a Vendor this build of worfy runs`)
  return parsed.data
}

/** The Vendor a Session of `kind` must run on; undefined when any Vendor may run it. */
const kindVendor = (kind: SessionKind | undefined): VendorId | undefined => (kind === 'product' ? PRODUCT_SESSION_VENDOR : undefined)

/** Why a Session of `kind` cannot run on `vendor`, or null when it can. */
function kindRefusal(kind: SessionKind | undefined, vendor: VendorId): string | null {
  const only = kindVendor(kind)
  return only === undefined || only === vendor ? null : PRODUCT_SESSION_VENDOR_MESSAGE
}

/** `name` as a SessionKind this build runs; throws with the reason for any other. */
function knownKind(name: string): SessionKind {
  const parsed = sessionKindSchema.safeParse(name)
  if (!parsed.success) throw new Error(`${name} is not a kind of Session this build of worfy runs`)
  return parsed.data
}

/** The session id a Node keeps in its data; null when it keeps none (yet). */
function keptSession(node: LayoutNode): string | null {
  const saved: unknown = node.data.sessionId
  return typeof saved === 'string' && saved !== '' ? saved : null
}

/**
 * The Vendor and the kind of the Session on `node`. Throws, naming the Node, for a Vendor or a kind this
 * build does not run (a later worfy's) and for a kind its Vendor cannot run.
 */
function launchOf(node: LayoutNode): { vendor: VendorId; kind: SessionKind | undefined } {
  const savedVendor: unknown = node.data.vendor
  const savedKind: unknown = isWorfyNode(node) ? node.data.kind : undefined
  try {
    const vendor = savedVendor === undefined ? UNNAMED_VENDOR : knownVendor(String(savedVendor))
    const kind = savedKind === undefined ? undefined : knownKind(String(savedKind))
    const refusal = kindRefusal(kind, vendor)
    if (refusal !== null) throw new Error(refusal)
    return { vendor, kind }
  } catch (error) {
    throw new Error(`The Session of ${node.id} cannot start: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

/** How long the sign-in check of a Vendor may take before New session goes on without its answer. */
export const SIGN_IN_CHECK_MS = 15_000

/**
 * A vendorRefusal over the Vendors' account parts: a Vendor nobody is signed in to is refused. A check
 * that fails or does not answer in `timeoutMs` refuses nothing: the Session then reports the Vendor's
 * own error, as before the check. A Vendor once found signed in is not asked again in this run of the
 * app, and a Vendor of `trusted` is never asked.
 */
export function signInRefusal(
  account: (vendor: VendorId) => Pick<AccountPart, 'check'>,
  options: { trusted?: ReadonlySet<VendorId>; timeoutMs?: number; log?: (message: string, error: unknown) => void } = {},
): (vendor: VendorId) => Promise<string | null> {
  const signedIn = new Set<VendorId>(options.trusted)
  return async (vendor) => {
    if (signedIn.has(vendor)) return null
    let connections
    try {
      connections = await account(vendor).check(AbortSignal.timeout(options.timeoutMs ?? SIGN_IN_CHECK_MS))
    } catch (error) {
      ;(options.log ?? ((message, cause) => console.warn(message, cause)))(`[sessions] could not check the sign-in to ${vendor}; starting the Session anyway`, error)
      return null
    }
    if (!connections.some((connection) => connection.signedIn)) return signInHint(vendor)
    signedIn.add(vendor)
    return null
  }
}

/** Whether two marks are of one kind: what continuity.ts kept of a Session, or what a person wrote to a scheduled run. */
const sameKind = (one: RestartMark, other: RestartMark): boolean => (one.run === true) === (other.run === true)

/** The kind of a mark of a Node, as NodeSessions.settled has it. */
const kindOf = (nodeId: string, run: boolean): string => `${run ? 'run' : 'session'} ${nodeId}`

/** What the marks of one Node give its Session at once: their queues one behind the other, held when one of them is. */
function joined(deliveries: readonly RestartDelivery[]): RestartDelivery {
  const queues = deliveries.map((delivery) => delivery.queue)
  // One start of worfy made them all: each names the same time.
  const time = deliveries.find((delivery) => delivery.time !== undefined)?.time
  return {
    text: deliveries.find((delivery) => delivery.text !== null)?.text ?? null,
    queue: {
      items: queues.flatMap((queue) => queue.items),
      paused: queues.some((queue) => queue.paused),
      ...interruptIn(queues),
      lostImages: queues.reduce((count, queue) => count + queue.lostImages, 0),
    },
    before: deliveries.flatMap((delivery) => delivery.before),
    after: deliveries.flatMap((delivery) => delivery.after),
    ...(time === undefined ? {} : { time }),
  }
}

export class NodeSessions {
  /** The current run of each Node, while its Session is not closed. */
  private readonly runs = new Map<string, Run>()
  /** The last view of each Node that ran a Session in this run of the app. */
  private readonly views = new Map<string, SessionNodeView>()
  /**
   * Starts and Resumes still reading the Claude home, by `node:<id>` and `session:<SDK id>`. A second
   * one for the same Node or Session (a double click) gets the first one's answer instead of
   * starting a second Session that the registry would refuse.
   */
  private readonly inFlight = new Map<string, Promise<SessionNodeView>>()
  /**
   * What each Node a restart cut off, and worfy did not continue, gets when its Session starts (interrupted()), the older
   * first (oldestFirst): at most one mark of continuity.ts and one of a scheduled run (RestartMark.run), each a record of
   * its own in live-sessions.json (worfy-polish ticket 480).
   */
  private readonly marks = new Map<string, readonly RestartMark[]>()
  /**
   * The marks that were given, or dropped by a Resume from History, by their Node and kind (kindOf): one of that kind that
   * comes late gives nothing twice, and one of the other kind is not lost with it.
   */
  private readonly settled = new Set<string>()
  private version = 0

  constructor(private readonly deps: NodeSessionsDeps) {
    if (deps.productEnded !== undefined) deps.layout.onChange?.((change) => this.archived(change))
  }

  /**
   * "New session": a new Node with a new Session of `vendor`, or of the Project's `defaultVendor`
   * without it; of `kind` when given, and then on the Vendor that kind runs on without a `vendor`.
   * Refused with the reason, before any Node is made, for a Vendor this build does not run, for one
   * the kind cannot run on, and for one that cannot start a Session now (vendorRefusal).
   */
  async open(projectId: string, vendor?: string, kind?: SessionKind): Promise<SessionNodeView> {
    this.deps.projectPath(projectId)
    const id = vendor === undefined ? (kindVendor(kind) ?? this.defaultVendor(projectId)) : knownVendor(vendor)
    const refusal = kindRefusal(kind, id) ?? (await this.deps.vendorRefusal?.(id)) ?? null
    if (refusal !== null) throw new Error(refusal)
    return this.create(projectId, undefined, id, kind)
  }

  /**
   * What the Vendor picker of "New session" offers (worfy-multi-vendor ticket 24): every Vendor this
   * build runs, the Project's `defaultVendor` first, each with the reason a Session of it cannot start
   * now (vendorRefusal) or null. The checks run together.
   */
  async vendors(projectId: string): Promise<SessionVendors> {
    this.deps.projectPath(projectId)
    const first = this.defaultVendor(projectId)
    const order = [first, ...VENDOR_IDS.filter((each) => each !== first)]
    const choices = await Promise.all(order.map(async (vendor) => ({ vendor, refusal: (await this.deps.vendorRefusal?.(vendor)) ?? null })))
    return { defaultVendor: first, choices }
  }

  /**
   * What a new Session of the Project can run on before there is one (`sessions.models`, worfy-mobile ticket 20): the Vendors in
   * the order of the picker, each with what it offers (SessionRegistry.offerOf). A Vendor whose Session lives is signed
   * in: nothing of it is asked.
   */
  async models(projectId: string): Promise<SessionModels> {
    this.deps.projectPath(projectId)
    const first = this.defaultVendor(projectId)
    const vendors = await Promise.all(
      [first, ...VENDOR_IDS.filter((each) => each !== first)].map(async (vendor) => {
        const { models, efforts, live } = (await this.deps.registry.offerOf?.(vendor, this.accountOf(projectId, vendor))) ?? { models: [], efforts: [], live: false }
        return { vendor, refusal: live ? null : ((await this.deps.vendorRefusal?.(vendor)) ?? null), models, efforts }
      }),
    )
    return { defaultVendor: first, vendors }
  }

  /**
   * A new Node, placed where it covers no other, with a new Session of `vendor` (the Project's
   * `defaultVendor` by default) in the Project's root. With `near` ("Ship ticket", worfy-daily ticket
   * 28) the Node goes on the first clear spot at `near.x`, from `near.y` down; without it, where every
   * Node main makes goes (`placeNewNode`). With `kind`, the Node's data keeps it.
   */
  create(projectId: string, near?: { x: number; y: number }, vendor: VendorId = this.defaultVendor(projectId), kind?: SessionKind): SessionNodeView {
    const root = this.deps.projectPath(projectId)
    const { layout } = this.deps.layout.get(projectId)
    const size = { w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT }
    const { x, y } = near ? placeDownFrom(layout.nodes, size, near) : placeNewNode(layout.nodes, size)
    const account = this.accountOf(projectId, vendor)
    const before = new Set(layout.nodes.map((node) => node.id))
    const after = this.deps.layout.apply(projectId, {
      op: 'create',
      node: {
        kind: SESSION_NODE_KIND,
        x,
        y,
        w: LIVE_SESSION_WIDTH,
        h: LIVE_SESSION_HEIGHT,
        data: { origin: 'worfy', vendor, ...(kind === undefined ? {} : { kind }), ...sessionAccountFields(account) } satisfies WorfySessionNodeData,
      },
    })
    const created = after.layout.nodes.find((node) => !before.has(node.id))
    if (!created) throw new Error(`the Session Node of ${projectId} was not created`)
    return this.launch(projectId, created.id, root, undefined, vendor, account, kind)
  }

  /**
   * Starts the Session behind a worfy Node that runs none: its saved session resumed, or a new one. A Node a restart
   * of worfy cut off and worfy did not continue (interrupted()) gets, once its Session starts, the message, the queue
   * and the notice lines continuity.ts kept for it: Continue is Resume plus restartText (worfy-continuity ticket 05).
   * `cutOff` is the session a restart cut off on the Node (its record in live-sessions.json): resumed when the Node
   * keeps no session id of its own, as a crash may come before layout.json is written; the mark keeps it for Continue.
   */
  async start(projectId: string, nodeId: string, cutOff?: string): Promise<SessionNodeView> {
    const running = this.running(nodeId)
    if (running) return running
    const root = this.deps.projectPath(projectId)
    const node = this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === nodeId)
    if (!node || !isWorfyNode(node)) throw new Error(`${nodeId} is not a Session Node of worfy`)
    const { vendor, kind } = launchOf(node)
    const saved = keptSession(node) ?? cutOff ?? this.marks.get(nodeId)?.find((mark) => mark.sessionId !== null)?.sessionId ?? null
    // A Node with no conversation yet starts a new one under the Project's account now.
    const view =
      saved === null
        ? this.launch(projectId, nodeId, root, undefined, vendor, this.accountOf(projectId, vendor), kind)
        : await this.once([`node:${nodeId}`, `session:${saved}`], () => this.resumeOn(projectId, root, node, saved, vendor, kind))
    this.deliverMark(projectId, nodeId)
    return view
  }

  /**
   * Starts the Node's Session as start() does and answers the live Session (continuity.ts sends its message into
   * it). Rejects when the Session did not start.
   */
  async started(projectId: string, nodeId: string, cutOff?: string): Promise<Session> {
    await this.start(projectId, nodeId, cutOff)
    const session = this.runs.get(nodeId)?.session
    if (session === null || session === undefined) throw new Error(`The Session of ${nodeId} did not start`)
    return session
  }

  /**
   * A restart of worfy cut off the Session of the Node and worfy did not continue it by itself (continuity.ts): its
   * view, closed, carries `restart` — the Node shows «Interrupted by restart» and Continue — until it starts again.
   * A Session that runs already, started by hand, gets the queue alone, held, and the line that says why; so does the next
   * one of a Node that got its mark of the other kind. A Node that got its mark gets no other of that kind, and one without
   * a live Session keeps a mark of each; a second one of a kind takes the place of the first. Throws for a Node that is gone
   * or archived: it shows no chip. What a person wrote to a scheduled run (`mark.run`) waits at an archived Node too, for
   * the day it is back.
   */
  interrupted(projectId: string, nodeId: string, mark: RestartMark): void {
    const kept = this.marks.get(nodeId) ?? []
    const given = (run: boolean): boolean => this.settled.has(kindOf(nodeId, run))
    if (given(mark.run === true)) {
      // One still there is what its Session refused: it waits for the next start.
      if (!kept.some((each) => sameKind(each, mark))) this.deps.restartSettled?.(projectId, nodeId, false, mark.run === true)
      return
    }
    const live = this.runs.has(nodeId)
    // On its way to the Session that is starting (start()).
    if (live && kept.some((each) => sameKind(each, mark))) return
    // A person went on there since the restart: its message comes too late.
    const wentOn = live || given(mark.run !== true)
    const now = wentOn ? { ...mark, delivery: queueAlone(mark.delivery, mark.delivery.before) } : mark
    const marks = this.oldestFirst(projectId, nodeId, [...kept.filter((each) => !sameKind(each, mark)), now])
    if (live) {
      this.marks.set(nodeId, marks)
      // Beside what this Session refused, it waits for the next one too.
      if (!given(mark.run !== true) || kept.length === 0) this.deliverMark(projectId, nodeId)
      return
    }
    const node = this.nodeOnCanvas(projectId, nodeId, mark.run === true)
    const saved = keptSession(node) ?? mark.sessionId
    const vendor = node.data.vendor === undefined ? UNNAMED_VENDOR : knownVendor(String(node.data.vendor))
    const kind = typeof node.data.kind === 'string' ? knownKind(node.data.kind) : undefined
    this.marks.set(nodeId, marks)
    this.setView({
      projectId,
      nodeId,
      vendor,
      ...(kind === undefined ? {} : { kind }),
      // Without a session to resume, the placeholder a start has before its Session has an id (launch).
      sessionId: saved ?? `starting-${nodeId}`,
      sdkSessionId: saved,
      state: 'closed',
      error: null,
      cwd: this.deps.projectPath(projectId),
      model: null,
      restart: { at: mark.at, reason: mark.reason },
    })
  }

  /**
   * The marks of one Node, that of the Session active longer ago first (restartAge): mostly the run's, as a person opens its
   * Node after the restart that cut it off, but a run may go on after that and be cut off again. The run's first when no
   * record says. The order they come in is only that of the checks at this start.
   */
  private oldestFirst(projectId: string, nodeId: string, marks: readonly RestartMark[]): RestartMark[] {
    const age = (mark: RestartMark): number | null => this.deps.restartAge?.(projectId, nodeId, mark.run === true) ?? null
    return [...marks].sort((one, other) => {
      const [first, second] = [age(one), age(other)]
      return (first === null || second === null ? 0 : first - second) || Number(other.run === true) - Number(one.run === true)
    })
  }

  /** The session id the Session Node keeps in layout.json; null when it keeps none yet. Throws for another Node, and for an archived one. */
  keptSessionOf(projectId: string, nodeId: string): string | null {
    return keptSession(this.nodeOnCanvas(projectId, nodeId))
  }

  /** The Session Node a restart may have left something of; throws NodeGoneError when it is gone, or the archive took it off the Canvas (`archived`: that one too). */
  private nodeOnCanvas(projectId: string, nodeId: string, archived = false): LayoutNode {
    const node = this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === nodeId)
    if (!node || !isWorfyNode(node)) throw new NodeGoneError(`${nodeId} is not a Session Node of worfy`)
    if (!archived && isArchived(node)) throw new NodeGoneError(`${nodeId} is archived`)
    return node
  }

  /** Whether the Node still keeps what interrupted() gave it: its Session has not started since. */
  keepsRestart(nodeId: string): boolean {
    return this.marks.has(nodeId) && !this.runs.has(nodeId)
  }

  /**
   * Gives the Session that just started on the Node what its marks kept for it after the restart, once. What the
   * Session refused, the queues without the message, waits for the Node's next start.
   */
  private deliverMark(projectId: string, nodeId: string): void {
    const marks = this.marks.get(nodeId)
    const session = this.runs.get(nodeId)?.session
    const last = marks?.at(-1)
    if (marks === undefined || last === undefined || session === null || session === undefined) return
    this.marks.delete(nodeId)
    for (const mark of marks) this.settled.add(kindOf(nodeId, mark.run === true))
    const refused = deliverRestart(session, joined(marks.map((mark) => mark.delivery)))
    for (const mark of marks) this.deps.restartSettled?.(projectId, nodeId, refused !== null, mark.run === true)
    if (refused === null) return
    console.warn(`[sessions] could not give ${nodeId} its message and queue after the restart: ${refused.reason}`)
    // The line that says why once, not with each of them.
    this.marks.set(nodeId, marks.map((mark, index) => ({ ...mark, delivery: queueAlone(mark.delivery, index === 0 ? refused.rest.before : []) })))
    // Closed meanwhile: the Node shows the chip again, with this reason.
    if (!this.runs.has(nodeId)) this.setView({ ...this.view(nodeId), restart: { at: last.at, reason: refused.reason } })
  }

  /**
   * Continues a finished Session on the Session Node that names it, on that Node's Vendor and of its
   * kind, or on a new Node: a Session no Node names is one of the Claude home's.
   */
  async resume(projectId: string, sessionId: string): Promise<SessionNodeView> {
    const root = this.deps.projectPath(projectId)
    const node = this.deps.layout.get(projectId).layout.nodes.find((each) => each.kind === SESSION_NODE_KIND && each.data.sessionId === sessionId)
    if (node) {
      const running = this.running(node.id)
      if (running) return running
    }
    const { vendor, kind } = node ? launchOf(node) : { vendor: UNNAMED_VENDOR, kind: undefined }
    const view = await this.once([`session:${sessionId}`, ...(node ? [`node:${node.id}`] : [])], () => this.resumeOn(projectId, root, node, sessionId, vendor, kind))
    // Resumed from History, not by Continue: the restart's message and queue are stale now, and a later start must
    // not deliver them. What a person wrote to a scheduled run is none of them: no agent ever had it.
    const marks = this.marks.get(view.nodeId) ?? []
    const ofRun = marks.filter((mark) => mark.run === true)
    if (ofRun.length < marks.length) {
      this.marks.delete(view.nodeId)
      if (ofRun.length > 0) this.marks.set(view.nodeId, ofRun)
      this.settled.add(kindOf(view.nodeId, false))
      this.deps.restartSettled?.(projectId, view.nodeId, false, false)
    }
    this.deliverMark(projectId, view.nodeId)
    return view
  }

  /**
   * «Fork from here» (worfy-polish ticket 180): a new Session Node that continues the Session `sessionId` from its
   * message `messageId`. The Vendor's driver copies the transcript up to there, and the new Node resumes the copy as
   * Resume would, in the cwd of the source, on its Vendor. Neither the source's Node nor its process nor its transcript
   * is touched, so it may run, or be archived.
   *
   * The fork may do no more than its source: it starts with the model, effort and permission mode the source runs
   * with, or the saved ones of its Node, without the MCP servers turned off for it; what "Always allow" covers is not
   * copied. So only a Session of worfy is forked — a Session Node's or the Orchestrator's (a plain, attended Session
   * then) — as for one started elsewhere worfy knows no permission mode. Everything that may refuse comes before the
   * Node is made.
   *
   * The copy gets the Masking table of its source, whole (worfy-polish ticket 304): its history holds placeholders. A
   * live source's is the saved one, as a Session that knows its id saves each value as it masks it. The table is read
   * before anything is copied and saved before the Node is made; without it there is no fork.
   */
  async fork(projectId: string, sessionId: string, messageId: string): Promise<SessionNodeView> {
    const root = this.deps.projectPath(projectId)
    return this.once([`fork:${projectId}:${sessionId}:${messageId}`], async () => {
      const node = this.deps.layout.get(projectId).layout.nodes.find((each) => (isWorfyNode(each) ? keptSession(each) === sessionId : each.kind === ORCHESTRATOR_KIND && readOrchestratorData(each.data).sessionId === sessionId))
      if (node === undefined) throw new Error(FORK_REFUSALS.notWorfy)
      if (isProductSessionNode(node)) throw new Error(FORK_REFUSALS.product)
      const { vendor } = launchOf(node)
      const copy = this.deps.fork?.copier(vendor)
      if (copy === undefined) throw new Error(FORK_REFUSALS.vendor)
      // `local` for any caller, as resumeOn says. The source may run: its process goes on writing its own transcript.
      const recorded = (await this.deps.claude({ path: root, local: true })).history.find((each) => each.sessionId === sessionId)
      // No Fork from here between two accounts (worfy-accounts ticket 06): the copy would go on under the Project's.
      const check = this.accountCheck(projectId, vendor, readSessionAccount(isWorfyNode(node) ? node.data : readOrchestratorData(node.data)))
      const verdict = await resumeVerdict({ sessionId, projectRoot: root, live: [], running: [], recorded, isDirectory: this.deps.isDirectory, account: check?.input })
      if (!verdict.resumable) throw new Error(verdict.reason === 'account' ? FORK_REFUSALS.account : verdict.label)
      const live = this.deps.fork?.live(sessionId)
      const settings = (live?.unattended === false ? live.settings : this.deps.settings.read(projectId, node.id)) ?? DEFAULT_SETTINGS
      const mcpOff = live?.mcpTurnedOff() ?? []
      const saveTable = this.tableCopy({ vendor, id: sessionId })
      // The picks are kept before there is a Node: one without its own would start in the default permission mode.
      const nodeId = randomUUID()
      this.deps.settings.write(projectId, nodeId, settings)
      const account = check === null ? null : check.account
      const copied = await copy(sessionId, root, messageId, (copyId) => {
        saveTable(copyId)
        try {
          this.addNode(projectId, { origin: 'worfy', vendor, sessionId: copyId, ...sessionAccountFields(account) }, nodeId)
        } catch (refusal) {
          this.dropTable({ vendor, id: copyId })
          throw refusal
        }
      }).catch((refusal: unknown) => {
        // No Node comes of it: its picks go too.
        try {
          this.deps.settings.remove(projectId, nodeId)
        } catch (error) {
          console.warn(`worfy: the picks of a refused fork stay in session-settings.json (Node ${nodeId}):`, error)
        }
        throw refusal
      })
      return this.launch(projectId, nodeId, verdict.cwd, copied, vendor, account, undefined, { settings, mcpOff })
    })
  }

  /** The Masking table of `source` as read now, to save for its fork; refused in words when it cannot be read, or then written. */
  private tableCopy(source: MaskedSession): (copyId: string) => void {
    const orRefuse = <T>(act: () => T): T => {
      try {
        return act()
      } catch (cause) {
        console.warn(`[sessions] could not copy the Masking table of ${source.id} for a fork`, cause)
        throw new Error(FORK_REFUSALS.table, { cause })
      }
    }
    const save = orRefuse(() => this.deps.fork?.tables.copyTable(source))
    return (copyId) => orRefuse(() => save?.(copyId))
  }

  /** Drops the table of a fork that came to nothing. One that stays has no transcript: the store prunes it later. */
  private dropTable(copy: MaskedSession): void {
    try {
      this.deps.fork?.tables.dropTable(copy)
    } catch (error) {
      console.warn(`[sessions] the Masking table of a refused fork stays until it is pruned (Session ${copy.id})`, error)
    }
  }

  /**
   * The verdict of Resume for each Session: one read of the Claude home for all of them. `local`
   * for a caller of this Machine; a Linked machine's call (the default) learns nothing of a Session
   * whose cwd is unknown (RegistryRoot).
   */
  async resumable(projectId: string, sessionIds: readonly string[], local = false): Promise<Record<string, ResumeVerdict>> {
    const root = this.deps.projectPath(projectId)
    const { known: claude, live } = await this.outsideWorfy(() => this.deps.claude(local ? { path: root, local: true } : root))
    const running = this.runningIds()
    const nodes = this.deps.layout.get(projectId).layout.nodes
    const verdicts: Record<string, ResumeVerdict> = {}
    for (const sessionId of new Set(sessionIds)) {
      const recorded = claude.history.find((each) => each.sessionId === sessionId)
      // The account check (worfy-accounts ticket 06): the worfy Node's record, else the folder of the transcript.
      const node = nodes.find((each) => isWorfyNode(each) && keptSession(each) === sessionId)
      const vendor = vendorIdSchema.catch(UNNAMED_VENDOR).parse(node?.data.vendor ?? recorded?.vendor)
      verdicts[sessionId] = await resumeVerdict({
        sessionId,
        projectRoot: root,
        live,
        running,
        recorded,
        isDirectory: this.deps.isDirectory,
        account: this.accountCheck(projectId, vendor, node === undefined ? null : readSessionAccount(node.data))?.input,
      })
    }
    return verdicts
  }

  /** The views of the Project's Nodes whose Session runs, or ran in this run of the app. */
  list(projectId: string): SessionNodeView[] {
    return [...this.views.values()].filter((view) => view.projectId === projectId)
  }

  /**
   * Closes the Session behind a Node; refused during a turn, and while more background tasks of it live than the
   * `endTasks` the person agreed to end (closeRefusal). `take` gets a person's messages that wait in its queue, in their
   * order, and what it makes of them is the answer; when it throws, the queue stays and the Session does not close.
   * Without `take` such messages refuse the close (queueRefusal).
   */
  close(nodeId: string, endTasks = 0, take?: TakeQueue): ReturnedMessage[] {
    const run = this.runs.get(nodeId)
    const view = this.views.get(nodeId)
    if (!run || !view) throw new Error(`No live Session on ${nodeId}`)
    const { session } = run
    const refusal = session === null ? null : (closeRefusal(session, 'closing it', endTasks) ?? (take === undefined ? queueRefusal(session) : null))
    if (refusal !== null) throw new Error(refusal)
    const returned = session === null || take === undefined ? [] : takeQueues([session], take).flat()
    session?.close()
    if (view.kind === 'product') this.productEnded(run.projectId, nodeId)
    return returned
  }

  /** An archive that took a Product Session's Node off the Canvas: the save signal of the Node's Project, once per operation. */
  private archived(change: LayoutChange): void {
    if (change.op.op !== 'archive') return
    const ids = new Set(change.op.nodes.map((each) => each.id))
    const product = change.layout.nodes.find((node) => ids.has(node.id) && isProductSessionNode(node))
    if (product !== undefined) this.productEnded(change.projectId, product.id)
  }

  /** Gives the save signal of Project `projectId`; a failure is logged, the Close or the archive goes on. */
  private productEnded(projectId: string, nodeId: string): void {
    try {
      this.deps.productEnded?.(projectId)
    } catch (error) {
      // The Session ended either way; only the request to save its files is lost.
      console.warn(`[sessions] could not give the save signal of the Product Session on ${nodeId}`, error)
    }
  }

  private running(nodeId: string): SessionNodeView | null {
    const view = this.views.get(nodeId)
    return this.runs.has(nodeId) && view !== undefined ? view : null
  }

  /**
   * Every id of every Session worfy runs: the registry's, and the SDK session each one runs or
   * resumes — a resumed Session (the Orchestrator after a restart) is listed under a temporary id
   * until its first turn.
   */
  private runningIds(): Set<string> {
    const ids = new Set<string>()
    for (const info of this.deps.registry.list()) {
      ids.add(info.sessionId)
      if (info.sdkSessionId !== null) ids.add(info.sdkSessionId)
    }
    return ids
  }

  /**
   * What `read` knows of the Sessions, and the live processes of it that are not worfy's own: one of a Session worfy
   * closed lives on for some seconds and is no terminal (worfy-polish ticket 539). The next process on its conversation
   * waits for it (SessionRegistry.start). Its pid is taken before the read too: it may exit, or be closed, meanwhile.
   */
  private async outsideWorfy(read: () => Promise<KnownSessions>): Promise<{ known: KnownSessions; live: KnownSessions['live'] }> {
    const before = this.deps.registry.leavingPids()
    const known = await read()
    const own = new Set([...before, ...this.deps.registry.leavingPids()])
    return { known, live: known.live.filter((each) => !own.has(each.pid)) }
  }

  /** Runs `start` unless a start under one of `keys` is in flight; then answers that one. */
  private once(keys: readonly string[], start: () => Promise<SessionNodeView>): Promise<SessionNodeView> {
    for (const key of keys) {
      const current = this.inFlight.get(key)
      if (current) return current
    }
    const promise = start().finally(() => {
      for (const key of keys) if (this.inFlight.get(key) === promise) this.inFlight.delete(key)
    })
    for (const key of keys) this.inFlight.set(key, promise)
    return promise
  }

  private async resumeOn(projectId: string, root: string, node: LayoutNode | undefined, sessionId: string, vendor: VendorId, kind: SessionKind | undefined): Promise<SessionNodeView> {
    // `local` for any caller: a resume needs the access to write, which gives a Linked machine a
    // Terminal in the Project as well (ADR-0052), so a strict read would guard nothing.
    const projectRoot = { path: root, local: true }
    const { known, live } = await this.outsideWorfy(() => (this.deps.vendorSessions ? this.deps.vendorSessions(vendor, projectRoot) : this.deps.claude(projectRoot)))
    const recorded = known.history.find((each) => each.sessionId === sessionId)
    // The record of the account is the worfy Node's; a read-only Node's Session has its folder's (resume.ts).
    const check = this.accountCheck(projectId, vendor, node !== undefined && isWorfyNode(node) ? readSessionAccount(node.data) : null)
    const verdict = await resumeVerdict({
      sessionId,
      projectRoot: root,
      live,
      running: this.runningIds(),
      recorded,
      elsewhere: known.elsewhere,
      isDirectory: this.deps.isDirectory,
      account: check?.input,
    })
    if (!verdict.resumable) throw new Error(verdict.label)
    const account = check === null ? null : check.account
    // The Node as the Layout has it now: the reads above take a while, and Remove is open meanwhile. A Session launched
    // for a Node that is gone would run where nothing shows it, and a second Resume would be refused as already open.
    const now = node && this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === node.id)
    if (node && !now) throw new NodeGoneError(`${node.id} was removed from the Canvas before its Session resumed`)
    return this.launch(projectId, this.liveNode(projectId, now, sessionId, vendor, account), verdict.cwd, sessionId, vendor, account, kind)
  }

  /** The Vendor account the Project uses for `vendor` now; null when the app records none (deps.account absent). */
  private accountOf(projectId: string, vendor: VendorId): SessionAccount | null {
    return this.deps.account?.(projectId, vendor) ?? null
  }

  /**
   * The check of the account before a resume (resumeVerdict's `account`) of a Session of `vendor` whose Node records
   * `session`, and the account it goes on under once the check passed; null when the app records no account.
   */
  private accountCheck(projectId: string, vendor: VendorId, session: SessionAccount | null): { input: AccountCheck; account: SessionAccount } | null {
    const project = this.accountOf(projectId, vendor)
    if (project === null) return null
    // A transcript's folder names no fingerprint: only the Node's record can add one to the Project's.
    return { input: { vendor, session, project }, account: continuedSessionAccount(session, project) }
  }

  /**
   * The id of a worfy Node for the Session: the Node itself when worfy runs it already; a read-only
   * Node turns into one in place (same id, same place, live size, its flags kept; a locked one is
   * refused); else a new Node.
   * An archived Node comes back onto the Canvas first: Resume is the user's work with it, and the
   * `restore` sets its `touchedAt`, so the automatic archive does not take it again at once.
   */
  private liveNode(projectId: string, found: LayoutNode | undefined, sessionId: string, vendor: VendorId, account: SessionAccount | null): string {
    const data: WorfySessionNodeData = { origin: 'worfy', vendor, sessionId, ...sessionAccountFields(account) }
    // A read-only Node turns live by `remove` and `create`, and `remove` is refused for a locked
    // Node: refused here, before anything changes (an archived one is not restored first).
    if (found && !isWorfyNode(found) && found.locked) throw new Error(`${found.id} is locked and cannot be turned into a live Session Node`)
    const node = found && isArchived(found) ? this.restored(projectId, found.id) : found
    if (node && isWorfyNode(node)) return node.id
    if (node) {
      // The Session stays on the Canvas through the swap: its Browsers stay too, in its Family
      // (they name the Session, not the Node), and its control of them goes on.
      this.deps.layout.apply(projectId, { op: 'remove', id: node.id }, null, { sessionStays: true })
      this.deps.layout.apply(projectId, {
        op: 'create',
        node: {
          id: node.id,
          kind: SESSION_NODE_KIND,
          x: node.x,
          y: node.y,
          w: Math.max(node.w, LIVE_SESSION_WIDTH),
          h: Math.max(node.h, LIVE_SESSION_HEIGHT),
          hidden: node.hidden,
          pinned: node.pinned,
          tags: node.tags,
          ...(node.keep === undefined ? {} : { keep: node.keep }),
          ...(node.touchedAt == null ? {} : { touchedAt: node.touchedAt }),
          data,
        },
      })
      return node.id
    }
    const id = randomUUID()
    this.addNode(projectId, data, id)
    return id
  }

  /** A new live Session Node `id` where every Node main makes goes. */
  private addNode(projectId: string, data: WorfySessionNodeData, id: string): void {
    const size = { w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT }
    this.deps.layout.apply(projectId, { op: 'create', node: { id, kind: SESSION_NODE_KIND, ...placeNewNode(this.deps.layout.get(projectId).layout.nodes, size), ...size, data } })
  }

  /** Brings an archived Node back onto the Canvas; the Node as main has it after the `restore`. */
  private restored(projectId: string, id: string): LayoutNode | undefined {
    const { layout } = this.deps.layout.apply(projectId, { op: 'restore', ids: [id] })
    return layout.nodes.find((each) => each.id === id)
  }

  /**
   * The Session of a scheduled run (worfy-schedules ticket 06; ADR-0118, item 8): a new Node of `start.vendor` on the
   * Project's Canvas, placed where every Node main makes goes, whose Session starts in `start.cwd` — the run's worktree
   * — with the run's launch (unattended, its approval policy) on `start.model`, and gets `start.text` as its first
   * message at once — worfy's own (SendOptions.own): no person wrote it, so it never waits in the queue as theirs. The Node
   * keeps the model as its pick, so a person who takes the Session over keeps it too.
   * `start.events` gets each event of the Session before the windows do. Answers the Node, the live Session and the
   * give-back: the Session attended from then on, in the Node's own picks (Session.becomeAttended). Throws, leaving the
   * Node closed with the reason, when the Session cannot start or refuses the message (ScheduledTurnRefused).
   */
  startScheduled(projectId: string, start: ScheduledStart): { nodeId: string; session: Session; giveBack(): Promise<void> } {
    this.deps.projectPath(projectId)
    const { layout } = this.deps.layout.get(projectId)
    const size = { w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT }
    const account = this.accountOf(projectId, start.vendor)
    const before = new Set(layout.nodes.map((node) => node.id))
    const after = this.deps.layout.apply(projectId, {
      op: 'create',
      node: { kind: SESSION_NODE_KIND, ...placeNewNode(layout.nodes, size), ...size, data: { origin: 'worfy', vendor: start.vendor, ...sessionAccountFields(account) } satisfies WorfySessionNodeData },
    })
    const created = after.layout.nodes.find((node) => !before.has(node.id))
    if (!created) throw new Error(`the Session Node of ${projectId} was not created`)
    const nodeId = created.id
    this.deps.settings.write(projectId, nodeId, { ...DEFAULT_SETTINGS, model: start.model })
    this.launch(projectId, nodeId, start.cwd, undefined, start.vendor, account, undefined, undefined, { launch: start.launch, events: start.events })
    const session = this.scheduledTurn(nodeId, start.text)
    return { nodeId, session, giveBack: () => session.becomeAttended(this.savedSettings(projectId, nodeId)).then(() => undefined) }
  }

  /**
   * The Session of a scheduled run a restart of worfy cut off, continued on its Node (worfy-schedules ticket 06;
   * ADR-0108): `start.sessionId` resumed in `start.cwd` — the run's worktree — with the launch the run opened again
   * (unattended, its approval policy), never the attended launch of a plain resume; `start.text` is its message, worfy's own.
   * Answers as startScheduled. Throws when the Node is no Session Node of worfy, runs a Session already, or the Session
   * cannot start.
   */
  resumeScheduled(
    projectId: string,
    start: Pick<ScheduledStart, 'cwd' | 'vendor' | 'launch' | 'text' | 'events'> & { nodeId: string; sessionId: string },
  ): { nodeId: string; session: Session; giveBack(): Promise<void> } {
    const { nodeId } = start
    if (this.runs.has(nodeId)) throw new Error(`${nodeId} runs a Session already`)
    const node = this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === nodeId)
    if (!node || !isWorfyNode(node)) throw new Error(`${nodeId} is not a Session Node of worfy`)
    // Never continued under another account than its Node records (worfy-accounts ticket 06): the run ends Interrupted.
    const recorded = readSessionAccount(node.data)
    const project = this.accountOf(projectId, start.vendor)
    if (project !== null && !sameSessionAccount(recorded, project, start.vendor)) throw new Error(RESUME_LABELS.account)
    const account = project === null ? null : continuedSessionAccount(recorded, project)
    this.launch(projectId, nodeId, start.cwd, start.sessionId, start.vendor, account, undefined, undefined, { launch: start.launch, events: start.events })
    const session = this.scheduledTurn(nodeId, start.text)
    return { nodeId, session, giveBack: () => session.becomeAttended(this.savedSettings(projectId, nodeId)).then(() => undefined) }
  }

  /**
   * Gives the Session a scheduled run just started on `nodeId` its message. One that refuses it is closed, as no turn of the
   * run would come: ScheduledTurnRefused.
   */
  private scheduledTurn(nodeId: string, text: string): Session {
    const session = this.runs.get(nodeId)?.session
    if (session === null || session === undefined) throw new Error(`The Session of ${nodeId} did not start`)
    try {
      session.send(text, [], { own: true })
    } catch (error) {
      session.close()
      const refused = new ScheduledTurnRefused(error, session.exited())
      this.setView({ ...this.view(nodeId), state: 'closed', error: refused.message })
      throw refused
    }
    return session
  }

  private launch(
    projectId: string,
    nodeId: string,
    cwd: string,
    resume: string | undefined,
    vendor: VendorId,
    account: SessionAccount | null,
    kind?: SessionKind,
    fork?: ForkedFrom,
    scheduled?: Pick<ScheduledStart, 'launch' | 'events'>,
  ): SessionNodeView {
    if (account !== null) this.recordAccount(projectId, nodeId, account)
    const run: Run = { projectId, nodeId, session: null, sdkSessionId: resume ?? null, settings: fork?.settings ?? this.savedSettings(projectId, nodeId), narrator: null, sessionId: null }
    if (kind === 'product') run.narrator = this.narrator(run)
    this.runs.set(nodeId, run)
    // The registry reports `starting` before start() returns: the view must exist by then.
    const ofKind = kind === undefined ? {} : { kind }
    this.setView({ projectId, nodeId, vendor, ...ofKind, sessionId: `starting-${nodeId}`, sdkSessionId: resume ?? null, state: 'starting', error: null, cwd, model: null })
    // A plain Session is attended; one of a kind is attended too. A scheduled run's Session takes the run's launch
    // (startScheduled). Every one carries its Node and the account it records.
    const base: SessionLaunch = scheduled?.launch ?? (kind !== undefined ? { ...ATTENDED, kind } : fork !== undefined ? { ...ATTENDED, mcpOff: fork.mcpOff } : ATTENDED)
    const launch: SessionLaunch = { ...base, node: { projectId, nodeId }, ...(account === null ? {} : { account }) }
    const sink = (sessionId: string, event: AgentEvent): void => {
      if (scheduled !== undefined) {
        try {
          scheduled.events(sessionId, event)
        } catch (error) {
          console.warn('[sessions] the scheduled run failed on an event of its Session', error)
        }
      }
      this.onEvent(run, sessionId, event)
    }
    try {
      run.session = this.deps.registry.start(cwd, resume, sink, run.settings, launch, undefined, vendor)
    } catch (error) {
      this.runs.delete(nodeId)
      run.narrator?.close()
      // Closed, not `error`: no Session runs, so the Node can be removed or started again.
      this.setView({ ...this.view(nodeId), state: 'closed', error: error instanceof Error ? error.message : String(error) })
      throw error
    }
    this.setView({ ...this.view(nodeId), sessionId: run.session.id })
    return this.view(nodeId)
  }

  private onEvent(run: Run, sessionId: string, event: AgentEvent): void {
    run.sessionId = sessionId
    if (this.runs.get(run.nodeId) === run) this.apply(run, sessionId, event)
    this.send(sessionId, event)
    try {
      run.narrator?.event(event)
      // The Session is gone: so is its narrator.
      if (event.type === 'state' && event.state === 'closed') run.narrator?.close()
    } catch (error) {
      console.warn('[sessions] the live summary failed on an event', error)
    }
  }

  private send(sessionId: string, event: AgentEvent): void {
    try {
      this.deps.broadcast(sessionId, event)
    } catch (error) {
      console.warn('[sessions] could not send an event to the windows', error)
    }
  }

  /** The narrator of a Product Session's run, when the app gives one: its lines go to the windows as `narration`. */
  private narrator(run: Run): NarratorFeed | null {
    if (this.deps.narrator === undefined) return null
    try {
      return this.deps.narrator((lines, first) => {
        if (run.sessionId !== null) this.send(run.sessionId, { type: 'narration', lines: [...lines], first })
      })
    } catch (error) {
      console.warn('[sessions] could not make the live summary of a Product Session', error)
      return null
    }
  }

  private apply(run: Run, sessionId: string, event: AgentEvent): void {
    const next = { ...this.view(run.nodeId), sessionId }
    if (event.type === 'init') {
      next.sdkSessionId = event.sdkSessionId
      next.cwd = event.cwd
      next.model = event.model
      if (run.sdkSessionId !== event.sdkSessionId) {
        // Before the Node names the new conversation, so it is never seen, or left by a crash, without its Binding.
        if (run.sdkSessionId !== null) this.carryOver(run, run.sdkSessionId, event.sdkSessionId)
        run.sdkSessionId = event.sdkSessionId
        this.patch(run, { sessionId: event.sdkSessionId })
      }
    } else if (event.type === 'state') {
      next.state = event.state
      next.error = event.error
      if (event.state === 'closed') this.runs.delete(run.nodeId)
    } else if (event.type === 'background_tasks') {
      next.backgroundTasks = event.tasks.length
    } else if (event.type === 'settings') {
      // The start's own event saves only picks the Session corrected (a haiku saved before ticket 07).
      if (!sameSettings(run.settings, event.settings)) {
        run.settings = event.settings
        this.saveSettings(run, event.settings)
      }
    }
    this.setView(next)
  }

  /** The Project's Vendor of a new Session; Claude Code when it has none or it cannot be read, so New session goes on. */
  private defaultVendor(projectId: string): VendorId {
    try {
      return this.deps.defaultVendor?.(projectId) ?? UNNAMED_VENDOR
    } catch (error) {
      console.warn(`[sessions] could not read the Vendor of ${projectId}; starting Claude Code`, error)
      return UNNAMED_VENDOR
    }
  }

  /** The Node's saved picks; the defaults when there are none or they cannot be read, so the start goes on. */
  private savedSettings(projectId: string, nodeId: string): SessionSettings {
    try {
      return this.deps.settings.read(projectId, nodeId) ?? DEFAULT_SETTINGS
    } catch (error) {
      console.warn(`[sessions] could not read the saved settings of ${nodeId}; starting with the defaults`, error)
      return DEFAULT_SETTINGS
    }
  }

  private saveSettings(run: Run, settings: SessionSettings): void {
    try {
      this.deps.settings.write(run.projectId, run.nodeId, settings)
    } catch (error) {
      // The live Session keeps the picks; only its next start loses them.
      console.warn(`[sessions] could not save the settings of ${run.nodeId}`, error)
    }
  }

  /** Writes `account` into the data of Node `nodeId` when the data names another one, or none. */
  private recordAccount(projectId: string, nodeId: string, account: SessionAccount): void {
    const node = this.deps.layout.get(projectId).layout.nodes.find((each) => each.id === nodeId)
    const patch = node === undefined ? null : sessionAccountPatch(node.data, account)
    if (patch === null) return
    try {
      this.deps.layout.apply(projectId, { op: 'patchData', id: nodeId, data: patch })
    } catch (error) {
      // The live Session keeps its account; only the record of the Node is behind.
      console.warn(`[sessions] could not record the account of ${nodeId}`, error)
    }
  }

  /** Copies the manual Binding of the Node's conversation `from` to `to`, which began on the Node after it; its Browsers and Snippet terminals go along. */
  private carryOver(run: Run, from: string, to: string): void {
    try {
      this.deps.bindings?.carryManual(run.projectId, from, to)
    } catch (error) {
      // The Session goes on; only the Node's new conversation is not bound.
      console.warn(`[sessions] could not keep the manual Binding of ${run.nodeId} for its new conversation`, error)
    }
    try {
      this.deps.nextConversation?.(run.projectId, from, to)
    } catch (error) {
      console.warn(`[sessions] could not keep the Browsers and terminals of ${run.nodeId} for its new conversation`, error)
    }
  }

  private patch(run: Run, data: Partial<WorfySessionNodeData>): void {
    try {
      this.deps.layout.apply(run.projectId, { op: 'patchData', id: run.nodeId, data })
    } catch (error) {
      // The Node was removed, or its Project left the list, while the Session still reported.
      console.warn(`[sessions] could not update the Node ${run.nodeId}`, error)
    }
  }

  private view(nodeId: string): SessionNodeView {
    const view = this.views.get(nodeId)
    if (view === undefined) throw new Error(`${nodeId} has no view`)
    return view
  }

  /**
   * Keeps and sends the Node's new view with the next version. A view equal to the last one but for its version is
   * neither kept nor sent (worfy-polish ticket 217): every event of a Session comes here, every text delta of a
   * streaming answer too, and most change nothing a window shows. So the version grows only with a real change, the
   * kept view stays the last one sent, and `sessions.views` answers it with the version the windows already have.
   */
  private setView(view: Omit<SessionNodeView, 'version'>): void {
    const last = this.views.get(view.nodeId)
    if (last !== undefined && sameButVersion(last, view)) return
    this.version += 1
    const next: SessionNodeView = { ...view, version: this.version }
    this.views.set(view.nodeId, next)
    try {
      this.deps.publish(next)
    } catch (error) {
      console.warn('[sessions] could not send a view to the windows', error)
    }
  }
}
