// IPC over a link connection (ADR-0052, point 5): the same handlers the windows use, registered by
// registerIpc on an IpcMainLike that is not Electron's ipcMain. A call frame {id, channel, input}
// is answered with the handler's IpcResult — {ok, value} or {ok:false, error} — as a window gets it, but for the words
// of what the handler threw, which are masked (worfy-polish ticket 290).
//
// Trust: registerIpc's wrap() accepts a call only when isTrustedSender(event.senderFrame.url)
// holds. A network call has no frame, so the event this adapter builds carries the URL
// `worfy-link://<machineId>`, and the adapter registers with an isTrustedSender of its own that
// passes only a Machine on the list of Linked machines (option (a) of worfy-link ticket 01: the
// windows' check stays as it is; the token check before the handshake is what put the Machine id
// there).
//
// Access (worfy-link ticket 08; ADR-0052, point 6). Every channel carries an access mark
// (src/shared/ipc/channels.ts). Only `link` and `project` channels are registered here at all;
// `desktop`, `local` and any name the adapter does not know answer {ok:false} "not open to Linked
// machines" before the input is parsed, and no handler runs. `project` channels answer by the access
// level of the calling Machine (worfy-link ticket 18; ADR-0066; settings.ts): `off` — every call but
// a `link` one is refused with "access is off"; `read` — a `project` channel marked `write`
// (src/shared/ipc/channels.ts, ChannelUse) is refused with "access is read-only", before its input is
// parsed, and its handler never runs; `all` — every `project` channel answers.
//
// Who calls. Each connection has a LinkPeer with two clients without a window (src/main/clients.ts):
// - `link` — the sender of `link` calls, always there; it hears `link` events only;
// - `project` — the sender of `project` calls, made when access is switched on and added to main's
//   clients, so the broadcasts of `project` events reach the Linked machine; switching access off
//   destroys it, and every hub, Terminal and Session that held it lets go (its `destroyed`). Any
//   change of the level — `read` to `all` or back — destroys it too and makes a new one, so what the
//   old one subscribed to or followed (`agent.follow`, src/main/agent/follow.ts) is gone and the Linked machine
//   subscribes again. A call already running
//   finishes; the next one is checked by the new level. The connection itself stays.
// A client sends on only the events of its own mark, looked up by name; a name no loaded module
// declares is not sent. So `view.changed`, `notify.open` or `link.changed` never
// leave over the connection, whoever broadcasts them. A read-only `project` client sends on only the
// events marked `read`: `terminal.output` stays on this Machine.
import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { accessOf, failureReason, handlerFailure, IPC_CHANNEL_PREFIX, LINKED_MACHINE_ACCESS, useOf, type ChannelAccess, type ChannelUse, type InvokeChannel, type IpcResult } from '../../shared/ipc/channels'
import type { AccessLevel } from '../../shared/ipc/link'
import type { Client } from '../clients'
import { registerIpc, type IpcMainLike, type ModuleLoader } from '../ipc/index'
import { errorForLinked, localProjectIn, localProjectRefusal } from './caller'

export const LINK_FRAME_SCHEME = 'worfy-link:'

/** The frame URL of a call from Machine `machineId`. */
export const linkFrameUrl = (machineId: string): string => `worfy-link://${machineId}`

/** What `link.ping` answers about this Machine. */
export interface LocalMachine {
  id: string
  name: string
  protocol: number
  build: string
}

/** The refusal of a channel a Linked machine may never call (ticket 01's text). */
export const notOpenRefusal = (channel: string): string => `${channel}: not open to Linked machines`

/** The refusal of every call but a `link` one while access is off. */
export const accessOffRefusal = (machineName: string): string => `Linked machines cannot work with the Projects of ${machineName}: access is off`

/** The refusal of a `write` channel while the calling Machine's access is read-only (worfy-link ticket 18). */
export const readOnlyRefusal = (machineName: string): string => `Linked machines can only view the Projects of ${machineName}: access is read-only`

/**
 * The ids of link clients follow the rule for clients without a window (src/main/clients.ts):
 * "link:<machineId>/<n>", n counting up in this process, so a client made after another one —
 * access switched on again, a second connection — never takes an old id over.
 */
let nextClientNumber = 1

/** Which Machine answers for a link sender: one process may run several link services (tests). */
const localMachines = new WeakMap<object, () => LocalMachine>()

/** This Machine as seen by the handler of a call: set for link senders, undefined for windows. */
export function localMachineOf(event: { sender?: unknown }): LocalMachine | undefined {
  const sender = event.sender
  if (typeof sender !== 'object' || sender === null) return undefined
  return localMachines.get(sender)?.()
}

/**
 * The `event.sender` of a call over the link: what handlers take from a window's webContents —
 * `send`, `id`, `isDestroyed()` and the 'destroyed' event. `send` pushes an IPC event frame to
 * the Linked machine, for events of the sender's own mark only.
 */
export class LinkSender extends EventEmitter implements Client {
  readonly id: string
  private destroyed = false

  constructor(
    readonly machineId: string,
    /** The mark of the events this sender passes on: `link` or `project`. */
    readonly hears: ChannelAccess,
    private readonly push: (channel: string, payload: unknown) => void,
    local: () => LocalMachine,
    /** A `project` sender of a Machine with read-only access: it passes on `read` events only. */
    readonly readOnly = false,
    /** LinkPeerOptions.deliver. */
    private readonly deliverEvent?: NonNullable<LinkPeerOptions['deliver']>,
    /** LinkPeerOptions.takesPatches. */
    private readonly takes?: NonNullable<LinkPeerOptions['takesPatches']>,
    /** LinkPeerOptions.isPhone. */
    private readonly phone?: NonNullable<LinkPeerOptions['isPhone']>,
  ) {
    super()
    this.id = `link:${machineId}/${nextClientNumber++}`
    localMachines.set(this, local)
  }

  send(channel: string, ...args: unknown[]): void {
    const name = this.passes(channel, args[0])
    if (name !== null) this.push(name, args[0])
  }

  /** As `send`; what becomes of it: Client.deliver (src/main/clients.ts). */
  deliver(channel: string, payload: unknown, out: () => void): boolean {
    const name = this.passes(channel, payload)
    if (name !== null && this.deliverEvent !== undefined) return this.deliverEvent(name, payload, out)
    if (name !== null) this.push(name, payload)
    out()
    return true
  }

  /** Client.takesPatches: what the Linked machine said in its `hello` (worfy-polish ticket 248); false without a word of it. */
  takesPatches(watch: string): boolean {
    return this.takes?.(watch) ?? false
  }

  /** Whether the Linked machine says now that it is a phone (isPhone of src/shared/ipc/link.ts); false without a word of it. */
  get isPhone(): boolean {
    return this.phone?.() ?? false
  }

  /** The name an event goes out under; null — it stays on this Machine. */
  private passes(channel: string, payload: unknown): string | null {
    if (this.destroyed) return null
    const name = channel.startsWith(IPC_CHANNEL_PREFIX) ? channel.slice(IPC_CHANNEL_PREFIX.length) : channel
    // Unknown names are closed: only a channel declared with this sender's mark goes out.
    if (accessOf(name) !== this.hears) return null
    // Read-only: an event not marked `read` (Terminal output) stays here, as does an unknown mark.
    if (this.readOnly && useOf(name) !== 'read') return null
    // An event of a Project local to this Machine (the Demo project) stays here (caller.ts).
    return localProjectIn(name, payload) === null ? name : null
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  /** The connection closed or access went off: subscribers holding this sender let go of it. */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }
}

export interface LinkPeerOptions {
  /** The Linked machine on the other end. */
  machineId: string
  /** Its id and name for the log, as the service names a Machine. */
  describe: () => string
  /** Sends an IPC event frame over the connection. */
  push: (channel: string, payload: unknown) => void
  /** Sends one whose sender hears what becomes of it (LinkConnection.deliver); `push`, taken as out at once, without it. */
  deliver?: (channel: string, payload: unknown, out: () => void) => boolean
  /** Whether the Machine takes the changes of the push subscription `watch` as patches (Client.takesPatches); never, without it. */
  takesPatches?: (watch: string) => boolean
  /** Whether the Machine says now that it is a phone (LinkSender.isPhone); a computer, without it. */
  isPhone?: () => boolean
  local: () => LocalMachine
  /** Adds the `project` client to main's clients (src/main/broadcast.ts); none in tests that do not need broadcasts. */
  addClient?: (client: Client) => void
  warn: (message: string) => void
}

/** The clients of one connection: its `link` sender, and its `project` client while access is on. */
export class LinkPeer {
  readonly link: LinkSender
  private project: LinkSender | null = null
  private closed = false

  constructor(private readonly options: LinkPeerOptions) {
    const { machineId, push, local } = options
    this.link = new LinkSender(machineId, 'link', push, local)
  }

  get machineId(): string {
    return this.options.machineId
  }

  /** The `project` client; null while access is off. */
  get projectClient(): LinkSender | null {
    return this.project
  }

  /**
   * Follows the access level of this connection's Machine: `off` destroys the `project` client;
   * `read` and `all` keep it while the level stays, and replace it with a fresh one when it changes.
   */
  setAccess(level: AccessLevel): void {
    if (this.closed) return
    if (level === 'off') {
      this.dropProject()
      return
    }
    const readOnly = level === 'read'
    if (this.project !== null) {
      if (this.project.readOnly === readOnly) return
      this.dropProject()
    }
    const { machineId, push, local, deliver, takesPatches, isPhone } = this.options
    const client = new LinkSender(machineId, 'project', push, local, readOnly, deliver, takesPatches, isPhone)
    this.project = client
    try {
      this.options.addClient?.(client)
    } catch (error) {
      this.options.warn(`[link] the connection of Machine ${this.options.describe()} could not join main's clients: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** The connection closed: both clients go. */
  close(): void {
    this.closed = true
    this.dropProject()
    this.link.destroy()
  }

  private dropProject(): void {
    const project = this.project
    this.project = null
    project?.destroy()
  }

  /** Logs a refused call with the channel and the Machine; never the input. */
  refused(channel: string, why: string): void {
    // The name comes from the network: quoted and cut, so it cannot forge a line of the log.
    this.options.warn(`[link] ${JSON.stringify(channel.slice(0, 120))} from Machine ${this.options.describe()} refused: ${why}`)
  }
}

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

/** An IpcMainLike that keeps the wrapped handlers and answers call frames with them. */
export class LinkIpcAdapter implements IpcMainLike {
  private readonly listeners = new Map<string, { listener: Listener; access: ChannelAccess; use: ChannelUse | null }>()

  handle(channel: string, listener: Listener, definition: InvokeChannel): void {
    this.listeners.set(channel, { listener, access: definition.access, use: definition.use })
  }

  /** The channel names registered here, for tests. */
  channels(): string[] {
    return [...this.listeners.keys()].map((channel) => channel.slice(IPC_CHANNEL_PREFIX.length))
  }

  /**
   * Answers one call from `peer`'s Machine. A `link` channel runs always; anything else needs
   * access on (else "access is off"), then a registered `project` channel (else "not open"), then,
   * with read-only access, a channel marked `read` (else "access is read-only").
   */
  async call(peer: LinkPeer, channel: string, input: unknown, machineName: string): Promise<IpcResult<unknown>> {
    const registered = this.listeners.get(IPC_CHANNEL_PREFIX + channel)
    // A name declared again with another mark since it was registered counts as closed (channels.ts).
    const entry = registered !== undefined && accessOf(channel) === registered.access ? registered : undefined
    let sender: LinkSender | null
    if (entry?.access === 'link') {
      sender = peer.link
    } else {
      sender = peer.projectClient
      if (sender === null) {
        peer.refused(channel, 'access is off')
        return { ok: false, error: accessOffRefusal(machineName) }
      }
      if (entry?.access !== 'project') {
        peer.refused(channel, 'not open to Linked machines')
        return { ok: false, error: notOpenRefusal(channel) }
      }
      // The level of the client the call came in on: one already running finishes by its own.
      if (sender.readOnly && entry.use !== 'read') {
        peer.refused(channel, 'access is read-only')
        return { ok: false, error: readOnlyRefusal(machineName) }
      }
    }
    // A Project local to this Machine does not exist for a Linked machine (caller.ts): a call that
    // names it is refused before its input is parsed, and no handler runs.
    const local = localProjectIn(channel, input)
    if (local !== null) {
      peer.refused(channel, 'a Project local to this Machine')
      return { ok: false, error: localProjectRefusal(local.name) }
    }
    const event = { senderFrame: { url: linkFrameUrl(peer.machineId) }, sender } as unknown as IpcMainInvokeEvent
    const result = (await entry.listener(event, input)) as IpcResult<unknown>
    if (result.ok) return result
    // What the handler threw may quote the agent, git or a file: masked (caller.ts). The other refusals are worfy's own words.
    const reason = failureReason(channel, result.error)
    return reason === result.error ? result : { ok: false, error: handlerFailure(channel, errorForLinked(input, reason)) }
  }
}

/**
 * Registers the IPC handlers of `link` and `project` channels on a fresh adapter. `isLinked`
 * decides trust: only a frame URL `worfy-link://<id>` of a Machine that is linked right now passes.
 */
export async function createLinkIpc(options: { modules?: Record<string, ModuleLoader>; isLinked: (machineId: string) => boolean }): Promise<LinkIpcAdapter> {
  const adapter = new LinkIpcAdapter()
  await registerIpc(adapter, {
    ...(options.modules === undefined ? {} : { modules: options.modules }),
    // The mark of the definition, and the one every declaration of the name agrees on (channels.ts):
    // a name declared twice with two marks is not registered.
    channels: (channel) => LINKED_MACHINE_ACCESS.includes(channel.access) && accessOf(channel.name) === channel.access,
    isTrustedSender: (url) => {
      if (!URL.canParse(url)) return false
      const parsed = new URL(url)
      return parsed.protocol === LINK_FRAME_SCHEME && parsed.pathname === '' && options.isLinked(parsed.hostname)
    },
  })
  return adapter
}
