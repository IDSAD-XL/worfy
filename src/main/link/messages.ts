// What travels over a link connection (main ↔ main), apart from the IPC contract of src/shared/ipc:
// the frame format, the version of the link protocol, and the link's own service messages.
//
// Service messages are the extension point other modules use (worfy-link tickets 13, 14, 15): a
// module registers its message by name with a zod schema and a handler on the link service
// (LinkService.registerMessage), and sends it to a Machine by id (LinkService.sendMessage). The
// receiving side parses the payload with its own schema; a payload outside it never reaches the
// handler. This ticket defines two: `hello` and `revoked`. A message added after ADR-0079 goes only to a
// Machine whose `hello` names it in `accepts` (LinkService.accepts). Service messages are not IPC channels
// and are not in the list of channels open to Linked machines (ipc-adapter.ts).
import { z } from 'zod'
import { LINK_PLATFORMS } from '../../shared/ipc/link'
import type { OwnerCheckPlatform } from '../../shared/projects/action-templates'

/**
 * The version of the link protocol; a peer that speaks another one is refused before the handshake.
 * 2: B introduces itself in the fourth pairing message, after A's key confirmation (pairing.ts).
 * 3: a screen marks its terminal's answers to the program (`reply` of `terminal.input`), and main
 *    answers the cursor-position requests itself and drops a marked answer to them (worfy-windows
 *    ticket 39): a screen of protocol 2 sends its answers unmarked, and the shell would get two.
 *    A pairing made under 2 stays: the version is in the key confirmation of a new pairing only.
 */
export const LINK_PROTOCOL_VERSION = 3

/** The handshake header that carries the protocol version (an integer). */
export const LINK_PROTOCOL_HEADER = 'x-worfy-link-protocol'

/** The largest WebSocket message either side takes while pairing: the pairing frames are a few hundred bytes. */
export const PAIRING_MAX_PAYLOAD = 64 * 1024

/** The largest WebSocket message either side takes on an established connection (ws allows 100 MiB by default). */
export const LINK_MAX_PAYLOAD = 16 * 1024 * 1024

/** Paths of the two WebSocket endpoints. */
export const PAIR_PATH = '/link/pair'
export const CONNECT_PATH = '/link/connect'

const ipcResultSchema = z.union([z.object({ ok: z.literal(true), value: z.unknown().optional() }), z.object({ ok: z.literal(false), error: z.string() })])

/** One frame of an established connection (pairing has its own frames, pairing.ts). */
export const frameSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('msg'), name: z.string().min(1).max(200), payload: z.unknown().optional() }),
  z.object({ t: z.literal('call'), id: z.number().int().nonnegative(), channel: z.string().min(1).max(200), input: z.unknown().optional() }),
  z.object({ t: z.literal('result'), id: z.number().int().nonnegative(), result: ipcResultSchema }),
  z.object({
    t: z.literal('event'),
    channel: z.string().min(1).max(200),
    payload: z.unknown().optional(),
    /** The stream of the event and its number there (event-stream.ts); absent from a build before worfy-polish ticket 190. */
    s: z.string().min(1).max(100).optional(),
    n: z.number().int().positive().optional(),
  }),
])

export type Frame = z.output<typeof frameSchema>

/** A service message: a name and the schema of its payload. */
export interface LinkMessage<S extends z.ZodType = z.ZodType> {
  readonly name: string
  readonly schema: S
}

export function defineLinkMessage<S extends z.ZodType>(name: string, schema: S): LinkMessage<S> {
  return { name, schema }
}

/** The platform `hello` names for a Node.js `process.platform`: worfy itself runs on a computer alone. */
export function linkPlatform(platform: NodeJS.Platform = process.platform): OwnerCheckPlatform {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux'
}

/** The most names `accepts` of `hello` carries (ADR-0079, point 1). */
export const MAX_ACCEPTS = 200

/** The most addresses `addresses` of `hello` carries: a computer with every adapter and virtual switch has fewer. */
export const MAX_ADDRESSES = 50

/**
 * The push subscriptions, by their `watch…` channel, whose changes this build takes as patches (src/shared/push.ts,
 * pushPatchFields): its main parses the patch form of their events, and its windows make the answer of it
 * (src/renderer/push.ts). `patches` of `hello` names them (worfy-polish ticket 248).
 */
export const PATCHED_PUSHES: readonly string[] = ['claudeHome.watchSubagents', 'home.watch']

/** Who this Machine is, sent by both sides as the first frame of every connection. */
export const helloMessage = defineLinkMessage(
  'hello',
  z.object({
    id: z.uuid(),
    name: z.string().min(1).max(200),
    protocol: z.number().int().positive(),
    build: z.string().min(1).max(200),
    /** The port this Machine's server listens on; null when it is not listening. */
    port: z.number().int().min(1).max(65535).nullable(),
    /**
     * The service messages this Machine handles: the names registered on its link service (ADR-0079).
     * Absent from a build before it: such a Machine gets only the messages that were there before.
     */
    accepts: z.array(z.string().min(1).max(200)).max(MAX_ACCEPTS).optional(),
    /**
     * The platform this Machine runs on (worfy-acceptance ticket 07): the Acceptance view of a Mac shows the build of
     * the PC for an item checked on Windows. Absent from a build before it; a build before it drops the field. A value
     * this build does not know is dropped too, so the rest of the `hello` still counts. `ios` is a phone (worfy-mobile
     * ticket 02); a build before that ticket drops it and takes the phone for a computer.
     */
    platform: z.enum(LINK_PLATFORMS).optional().catch(undefined),
    /**
     * The stream of this Machine's events over this connection (worfy-polish ticket 190, event-stream.ts): after a short
     * drop the other side asks to go on with it. Absent from a build before it, which cannot; a build before it drops the field.
     */
    stream: z.string().min(1).max(100).optional().catch(undefined),
    /**
     * The push subscriptions this Machine takes as patches (PATCHED_PUSHES, worfy-polish ticket 248): the other side sends
     * it only what changed of their answers. Absent from a build before it, which is sent each answer whole; a build
     * before it drops the field. A list it cannot read counts as none.
     */
    patches: z.array(z.string().min(1).max(200)).max(MAX_ACCEPTS).optional().catch(undefined),
    /**
     * Where this Machine answers, `host:port` each (LinkService.addresses): in the local network and through Tailscale
     * (worfy-mobile ticket 02). Only a phone is told them, over its own connection: nobody dials it, so it has to find
     * the computer by itself, at home and away. Never in a log.
     */
    addresses: z.array(z.string().min(1).max(300)).max(MAX_ADDRESSES).optional().catch(undefined),
  }),
)

/** The sender has forgotten the receiver: the receiver forgets the sender too (ADR-0052, point 9). */
export const revokedMessage = defineLinkMessage('revoked', z.object({}))

export type MessageHandler<S extends z.ZodType> = (payload: z.output<S>, from: { machineId: string }) => void | Promise<void>

interface Registered {
  schema: z.ZodType
  handle: (payload: unknown, from: { machineId: string }) => void | Promise<void>
}

/** The service messages one link service knows; each name once. */
export class MessageRegistry {
  private readonly messages = new Map<string, Registered>()

  register<S extends z.ZodType>(message: LinkMessage<S>, handle: MessageHandler<S>): void {
    if (this.messages.has(message.name)) throw new Error(`link message ${message.name} is registered more than once`)
    this.messages.set(message.name, { schema: message.schema, handle: handle as Registered['handle'] })
  }

  /** The names registered, in the order of registration: what `accepts` of `hello` announces. */
  names(): string[] {
    return [...this.messages.keys()]
  }

  /** The payload, parsed with the schema this side registered; throws when it is not. */
  outgoing<S extends z.ZodType>(message: LinkMessage<S>, payload: z.input<S>): z.output<S> {
    const parsed = message.schema.safeParse(payload)
    if (!parsed.success) throw new Error(`link message ${message.name}: the payload does not match its schema`)
    return parsed.data
  }

  /**
   * Runs the handler of an incoming message. An unknown name or a payload outside the schema is
   * dropped with a warning that names the message and the Machine, never the payload.
   */
  async dispatch(name: string, payload: unknown, from: { machineId: string }, warn: (message: string) => void): Promise<void> {
    const registered = this.messages.get(name)
    if (registered === undefined) {
      warn(`[link] Machine ${from.machineId} sent an unknown message ${name}; dropped`)
      return
    }
    const parsed = registered.schema.safeParse(payload)
    if (!parsed.success) {
      warn(`[link] Machine ${from.machineId} sent message ${name} outside its schema; dropped`)
      return
    }
    try {
      await registered.handle(parsed.data, from)
    } catch (error) {
      warn(`[link] the handler of message ${name} from Machine ${from.machineId} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
