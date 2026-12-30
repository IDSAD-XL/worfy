// Calls to the channels of a Linked machine, for the windows of this Machine and for other parts of
// main (worfy-link ticket 09; ADR-0052, point 5; ADR-0053). One RemoteCalls per link service.
//
// What goes. Only `project` and `desktop` channels (their access mark, src/shared/ipc/channels.ts):
// the Linked machine applies its own checks of worfy-link ticket 08 — access on, `desktop` refused,
// paths inside its Projects — on its side; nothing here goes around them.
//
// The contract holds both ways. What comes back from the Linked machine — the answer of a call and
// every event — is parsed with the schema of the channel as this Machine declares it
// (definitionOf, src/shared/ipc/channels.ts) before it goes on to a window, as main's own answers
// (wrap) and events (emit, src/main/ipc/index.ts) are: an answer outside the schema becomes
// {ok:false}, an event outside it is dropped with a warning that names the channel, never its
// content. A Linked machine that is not what it should be cannot hand a window anything else.
//
// One connection per Machine. Both sides dial each other, so two connections to one Machine may
// be open at once, and the Linked machine broadcasts its events over both. Calls go over one of
// them, the "current" one, and only the events that come over it are passed on: what a call
// subscribed to on the Linked machine (docs, workflow, a Terminal) is tied to the connection it
// came over. When the current connection closes and another one takes over, or a Machine is
// reached again, the `epoch` of the Machine changes: what was subscribed through the old one is
// gone, and a window that shows the Machine loads again.
//
// A short drop (worfy-polish ticket 190). When the next connection comes within continueWithinMs of
// the loss, this side first asks the Linked machine to go on over it with the client of the old one
// (event-stream.ts). Until it answers, calls wait and events of the new connection are held. It
// does: the epoch stays, the windows notice nothing, and the events of the gap come first. It does
// not: a new epoch, as above. In the gap a call waits for the next connection, in the order of the
// calls; a read the drop left without an answer is asked again, once. A drop that left a write
// without an answer is none of this: whether it ran is not known, and what the window does next may
// hang on it (the keys of a Terminal go one call each). Such a drop starts a new epoch, and the calls
// made in it answer "unreachable" at once, as they did before this ticket. The writes of
// RENEWED_WRITES do not count: an idle Canvas always may have one on its way. A Linked machine of a
// build before this ticket names no stream, and nothing of this happens.
//
// Sharing. Whether a Linked machine lets this one work with its Projects is its switch "Linked
// machines can work with my Projects" and the level it set for this Machine (worfy-link ticket 18):
// off, read-only or all, which only it knows. It says so in the service message `projects-access`
// when a connection opens and whenever its settings change; a call refused with "access is off"
// says it is off too (a Linked machine of an older build sends no level). The level comes from the
// message only, never from the text of a refusal. Sharing coming back on, and a change between
// read-only and all, change the epoch as well: the Linked machine made a new client for this one
// (worfy-link ticket 08), and the old subscriptions are gone.
//
// Logs: no token, address or certificate of a Machine goes anywhere from here; the renderer gets
// Machine ids alone (src/shared/ipc/linked.ts).
import { EventEmitter } from 'node:events'
import { z } from 'zod'
import { accessOf, definitionOf, type IpcContract, type IpcResult } from '../../shared/ipc/channels'
import { accessLevelSchema, type AccessLevel } from '../../shared/ipc/link'
import { noAnswer, outsideContract, unreachable, type LinkedMachineInfo } from '../../shared/ipc/linked'
import type { LinkConnection } from './connection'
import { CONTINUE_WITHIN_MS } from './event-stream'
import { defineLinkMessage } from './messages'
import { appLinkService, type LinkService } from './service'

/**
 * A Linked machine tells this one whether it shares its Projects (see the top of this file): `on`
 * for a build before worfy-link ticket 18, and `level` since; a build that knows only `on` ignores
 * `level`, and one that gets no `level` reads `on` as all.
 */
export const projectsAccessMessage = defineLinkMessage('projects-access', z.object({ on: z.boolean(), level: accessLevelSchema.optional() }))

/** Whether `channel` is called on the Machine of a Project: a `project` or `desktop` channel. */
export function callsOnProjectMachine(channel: string): boolean {
  const access = accessOf(channel)
  return access === 'project' || access === 'desktop'
}

/**
 * The writes a drop may lose without a new epoch. Each is said again by the window itself, whatever became of the one
 * before, replaces what that one said, and changes nothing that stays:
 * - `browser.screen` — what the window shows: every BROWSER_SCREEN_RENEW_MS (useReportScreen, src/renderer/canvas/overlays/BrowserLayer.tsx);
 *   the Linked machine forgets one after LINKED_SCREEN_MS (src/main/browser/sleep.ts).
 * - `browser.frames.watch` — which frames it watches: as often (useBrowserFrames, src/renderer/browser/frames.ts); the
 *   Linked machine ends one after FRAMES_WATCH_MS (src/main/browser/screencast.ts).
 */
export const RENEWED_WRITES = ['browser.screen', 'browser.frames.watch'] as const satisfies readonly (keyof IpcContract)[]
const renewed: ReadonlySet<string> = new Set(RENEWED_WRITES)

/** The refusal of ticket 08 while access is off (ipc-adapter.ts, accessOffRefusal). */
const ACCESS_OFF = /^Linked machines cannot work with the Projects of .+: access is off$/

/** How LinkConnection.call fails when the connection is gone (connection.ts). */
const CONNECTION_LOST = /^(call \d+: the connection to the Linked machine closed|.+: the Linked machine is not connected)$/
/** How LinkConnection.call fails when the answer does not come in time. */
const NO_ANSWER = /^.+: the Linked machine did not answer in time$/

export interface RemoteEvent {
  machine: string
  channel: string
  payload: unknown
}

/** An event as it came, before its schema. */
interface Received {
  channel: string
  payload: unknown
  stream?: string
  n?: number
}

/** The connection of the calls broke off, and the Linked machine may go on over the next one. */
interface Lost {
  stream: string
  /** The number of the last event that came. */
  received: number
  /** Set by `timer` alone, continueWithinMs after the loss: the wall clock may be set back in a drop. */
  expired: boolean
  timer: NodeJS.Timeout
}

interface Tracked {
  connection: LinkConnection | undefined
  /** The number of the last event that came over the stream of `connection`. */
  received: number
  /** Set from the loss of the connection until the Linked machine said whether it goes on. */
  lost: Lost | null
  /** Asked over `connection` whether the Linked machine goes on: the events held meanwhile. */
  asking: { held: Received[] } | null
  /** The calls that wait for a connection, or for that answer, in their order. */
  waiting: (() => void)[]
  sharing: LinkedMachineInfo['sharing']
  /** The level the Linked machine last said; null until it said one. */
  level: AccessLevel | null
  /** How many times it said its level: an answer to a call from before the last one says nothing of the access now. */
  told: number
  epoch: number
}

/** See RemoteCalls.call. */
export interface CallOptions {
  gone?: () => boolean
  once?: () => void
}

export interface RemoteCallsEvents {
  /** An event of a Linked machine's `project` channel, over its current connection. */
  event: [RemoteEvent]
  /** What machines() answers changed. */
  changed: []
}

export class RemoteCalls extends EventEmitter<RemoteCallsEvents> {
  private readonly tracked = new Map<string, Tracked>()
  /** How many writes went over a connection and have no answer, a late one included. */
  private readonly unanswered = new WeakMap<LinkConnection, number>()
  /** One counter for every Machine, so an epoch never comes back. */
  private epochs = 0

  private readonly warn: (message: string) => void
  private readonly continueWithinMs: number

  constructor(
    private readonly service: LinkService,
    /**
     * `warn`: warnings for the worfy log, never with a payload; console.warn by default.
     * `continueWithinMs`: how long a drop may last for the windows to go on.
     */
    options: { warn?: (message: string) => void; continueWithinMs?: number } = {},
  ) {
    super()
    this.continueWithinMs = options.continueWithinMs ?? CONTINUE_WITHIN_MS
    this.warn = options.warn ?? ((message) => console.warn(message))
    service.registerMessage(projectsAccessMessage, ({ on, level }, { machineId }) => this.setLevel(machineId, level ?? (on ? 'all' : 'off')))
    service.on('connected', ({ id }) => {
      this.follow(id)
      this.tellAccess(id)
    })
    service.on('disconnected', ({ id }) => this.follow(id))
    // Its build and platform came (or changed): machines() says them.
    service.on('hello', ({ id }) => {
      if (service.isLinked(id)) this.emit('changed')
    })
    service.on('unlinked', ({ id }) => {
      const tracked = this.tracked.get(id)
      if (tracked === undefined) return
      this.tracked.delete(id)
      this.settle(tracked)
      this.emit('changed')
    })
    service.on('settings', () => {
      for (const machine of service.linkedMachines()) if (machine.connected) this.tellAccess(machine.id)
    })
    service.on('ipc-event', ({ machineId, connection, ...received }) => {
      if (connection !== this.current(machineId)) return
      const { asking } = this.track(machineId)
      if (asking === null) this.receive(machineId, received)
      else asking.held.push(received)
    })
    // Connections opened before this object was made heard nothing of this Machine's switch.
    for (const machine of service.linkedMachines()) {
      if (!machine.connected) continue
      this.follow(machine.id)
      this.tellAccess(machine.id)
    }
  }

  /** The Linked machines this Machine knows anything about beyond the link state. */
  machines(): LinkedMachineInfo[] {
    return this.service.linkedMachines().map((machine) => {
      const tracked = this.track(machine.id)
      const connection = this.current(machine.id)
      // What it said in the `hello` of the connection the calls use (worfy-acceptance ticket 07).
      // No connection: offline, and nothing it said counts (announced() would fall back to another connection).
      const announced = connection === undefined ? undefined : this.service.announced(machine.id, connection)
      return {
        id: machine.id,
        online: connection !== undefined,
        sharing: tracked.sharing,
        readOnly: tracked.sharing === 'yes' && tracked.level === 'read',
        epoch: tracked.epoch,
        ...(announced === undefined ? {} : { build: announced.build }),
        ...(announced?.platform === undefined ? {} : { platform: announced.platform }),
      }
    })
  }

  /**
   * Calls `channel` on Linked machine `machine` over its current connection; resolves with its
   * IpcResult and never rejects. Only `project` and `desktop` channels go. `gone`: whether the window
   * that called has gone meanwhile; a call that waited for a connection does not run then. `once`: a read that does
   * something there which must not be done twice: it is not asked again after a drop, and `once` is told right before it goes.
   */
  call(machine: string, channel: string, input: unknown, options: CallOptions = {}): Promise<IpcResult<unknown>> {
    return this.attempt(machine, channel, input, options, true)
  }

  private async attempt(machine: string, channel: string, input: unknown, options: CallOptions, first: boolean): Promise<IpcResult<unknown>> {
    const definition = definitionOf(channel)
    if (definition?.kind !== 'invoke' || !callsOnProjectMachine(channel)) {
      return { ok: false, error: `${channel}: a channel of this Machine; it is not called on a Linked machine` }
    }
    const record = this.service.linkedMachines().find((candidate) => candidate.id === machine)
    if (record === undefined) return { ok: false, error: `${channel}: Machine ${machine} is not linked` }
    let connection = this.ready(machine)
    while (connection === 'wait') {
      // Woken by a frame, a close or the timer, never in the same turn.
      await new Promise<void>((resolve) => this.track(machine).waiting.push(resolve))
      connection = this.ready(machine)
    }
    // From here to the call nothing waits: the connection cannot close in between.
    if (connection === undefined) return { ok: false, error: unreachable(channel, record.name) }
    if (options.gone?.() === true) return { ok: false, error: `${channel}: the window is gone` }
    const { epoch, told } = this.track(machine)
    const write = definition.use !== 'read'
    const counts = write && !renewed.has(channel)
    if (counts) this.countWrite(connection, 1)
    options.once?.()
    const result = await connection.call(channel, input)
    if (counts && (result.ok || !(CONNECTION_LOST.test(result.error) || NO_ANSWER.test(result.error)))) this.countWrite(connection, -1)
    if (!result.ok) {
      // Asked again over the next connection, when the Machine goes on there or may yet.
      if (first && !write && options.once === undefined && CONNECTION_LOST.test(result.error) && this.goesOn(machine, connection, epoch)) return this.attempt(machine, channel, input, options, false)
      if (ACCESS_OFF.test(result.error) && this.track(machine).told === told) this.setSharing(machine, 'no')
      // The connection's own words name no Machine and a call number (connection.ts); a window
      // shows these, so they say which Machine is gone, the way a call with no connection does.
      if (CONNECTION_LOST.test(result.error)) return { ok: false, error: unreachable(channel, record.name) }
      if (NO_ANSWER.test(result.error)) return { ok: false, error: noAnswer(channel, record.name) }
      return result
    }
    // Access went off while the call ran there: its answer came all the same, and the next call is refused. A refusal
    // above may come late the same way, when access went on meanwhile.
    if (this.track(machine).told === told) this.setSharing(machine, 'yes')
    // The answer must fit the channel's output schema, as wrap() holds main's own answers to it.
    const parsed = await definition.output.safeParseAsync(result.value)
    if (!parsed.success) {
      this.warn(`[link] Machine ${machine} answered ${JSON.stringify(channel)} outside its schema; refused`)
      return { ok: false, error: outsideContract(channel, record.name) }
    }
    return { ok: true, value: parsed.data }
  }

  private track(id: string): Tracked {
    let tracked = this.tracked.get(id)
    if (tracked === undefined) {
      tracked = { connection: undefined, received: 0, lost: null, asking: null, waiting: [], sharing: 'unknown', level: null, told: 0, epoch: 0 }
      this.tracked.set(id, tracked)
    }
    return tracked
  }

  /** The connection calls to `id` go over; picks another one when it closed. */
  private current(id: string): LinkConnection | undefined {
    const tracked = this.track(id)
    if (tracked.connection?.isOpen === true) return tracked.connection
    const before = tracked.connection
    const next = this.service.connectionTo(id)
    if (next === before) return next
    if (before !== undefined) this.lose(tracked, before)
    tracked.connection = next
    if (next !== undefined) {
      next.once('close', () => this.follow(id))
      const { lost } = tracked
      if (lost !== null && !lost.expired) {
        tracked.asking = { held: [] }
        void this.ask(id, tracked, next, lost)
      } else this.startAfresh(tracked, next)
    }
    this.emit('changed')
    return next
  }

  /** The connection `before`, which the calls went over, closed. */
  private lose(tracked: Tracked, before: LinkConnection): void {
    tracked.asking = null
    if (tracked.lost !== null) {
      // Closed while it was asked: the next one is asked the same, in what is left of the time.
      if (tracked.lost.expired) this.settle(tracked)
      return
    }
    const stream = this.service.streamOf(before)
    if (stream === undefined || (this.unanswered.get(before) ?? 0) > 0) return
    const lost: Lost = {
      stream,
      received: tracked.received,
      expired: false,
      timer: setTimeout(() => {
        lost.expired = true
        this.wake(tracked)
      }, this.continueWithinMs),
    }
    lost.timer.unref()
    tracked.lost = lost
  }

  /** The drop is over, one way or the other: the calls that wait look again. */
  private settle(tracked: Tracked): void {
    clearTimeout(tracked.lost?.timer)
    tracked.lost = null
    tracked.asking = null
    this.wake(tracked)
  }

  private wake(tracked: Tracked): void {
    for (const go of tracked.waiting.splice(0)) go()
  }

  /** Asks over `connection` whether the Linked machine goes on there, and passes on what came meanwhile. */
  private async ask(id: string, tracked: Tracked, connection: LinkConnection, lost: Lost): Promise<void> {
    const goesOn = await this.service.continueOver(connection, lost.stream, lost.received)
    // Closed meanwhile (lose), or no longer linked.
    if (tracked.connection !== connection || this.tracked.get(id) !== tracked || tracked.asking === null) return
    const { held } = tracked.asking
    if (goesOn) this.settle(tracked)
    else this.startAfresh(tracked, connection)
    // The client the Linked machine had made for this connection heard the same broadcasts: its events are left out.
    const stream = this.service.streamOf(connection)
    for (const received of held) if (received.stream === undefined || received.stream === stream) this.receive(id, received)
    this.emit('changed')
  }

  /** `connection` carries the calls with nothing from before; events that came over it while another one did count as received. */
  private startAfresh(tracked: Tracked, connection: LinkConnection): void {
    tracked.received = this.service.receivedOver(connection)
    tracked.epoch = ++this.epochs
    this.settle(tracked)
  }

  private countWrite(connection: LinkConnection, by: 1 | -1): void {
    this.unanswered.set(connection, (this.unanswered.get(connection) ?? 0) + by)
  }

  /** Whether the Machine goes on after `connection`, over which a call was made in `epoch`, or may yet. */
  private goesOn(id: string, connection: LinkConnection, epoch: number): boolean {
    // Notices a close that has not been told yet.
    const now = this.current(id)
    const { lost, epoch: epochNow } = this.track(id)
    return (lost !== null && !lost.expired) || (now !== undefined && now !== connection && epochNow === epoch)
  }

  /** The connection a call to `id` goes over now; 'wait' while the next one is due; undefined when there is none. */
  private ready(id: string): LinkConnection | 'wait' | undefined {
    const connection = this.current(id)
    const { asking, lost } = this.track(id)
    if (asking !== null) return 'wait'
    if (connection === undefined && lost !== null && !lost.expired) return 'wait'
    return connection
  }

  private receive(machineId: string, { channel, payload, n }: Received): void {
    if (n !== undefined) this.track(machineId).received = n
    // This side's own declaration decides: a name it does not know, or a channel of its own, stays
    // out; the payload must fit the channel's schema, as emit() holds main's own events to it.
    const definition = definitionOf(channel)
    if (definition?.kind !== 'event' || definition.access !== 'project') return
    const parsed = definition.payload.safeParse(payload)
    if (!parsed.success) {
      this.warn(`[link] Machine ${machineId} sent event ${JSON.stringify(channel)} outside its schema; dropped`)
      return
    }
    this.emit('event', { machine: machineId, channel, payload: parsed.data })
  }

  /** A connection to `id` opened or closed. */
  private follow(id: string): void {
    if (!this.service.isLinked(id)) return
    this.current(id)
    this.emit('changed')
  }

  private setSharing(id: string, sharing: 'yes' | 'no'): void {
    if (!this.service.isLinked(id)) return
    const tracked = this.track(id)
    if (tracked.sharing === sharing) return
    // Back on after off: the Linked machine made a new client for this one; start afresh.
    if (tracked.sharing === 'no' && sharing === 'yes') tracked.epoch = ++this.epochs
    tracked.sharing = sharing
    if (sharing === 'no') tracked.level = 'off'
    this.emit('changed')
  }

  /** The level Linked machine `id` said it gives this one. */
  private setLevel(id: string, level: AccessLevel): void {
    if (!this.service.isLinked(id)) return
    const tracked = this.track(id)
    tracked.told++
    const before = tracked.level
    if (before === level) return
    tracked.level = level
    // Read-only to all or back: the Linked machine made a new client for this one; start afresh.
    // From off, setSharing below starts afresh itself.
    if ((before === 'read' && level === 'all') || (before === 'all' && level === 'read')) tracked.epoch = ++this.epochs
    if (level === 'off') this.setSharing(id, 'no')
    else if (tracked.sharing !== 'yes') this.setSharing(id, 'yes')
    // setSharing announces only when sharing itself changed.
    else this.emit('changed')
  }

  /** Tells Linked machine `id` whether, and how far, this Machine shares its Projects with it. */
  private tellAccess(id: string): void {
    const level = this.service.settings.levelOf(id)
    try {
      this.service.sendMessage(id, projectsAccessMessage, { on: level !== 'off', level })
    } catch (error) {
      // Closed meanwhile: it hears it on the next connection.
      this.warn(`[link] could not tell Machine ${id} whether this one shares its Projects: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

let appCalls: { service: LinkService; calls: RemoteCalls } | undefined

/** The app's RemoteCalls over the app's link service; undefined while the link has not started. */
export function appRemoteCalls(): RemoteCalls | undefined {
  const service = appLinkService()
  if (service === undefined) return undefined
  if (appCalls?.service !== service) appCalls = { service, calls: new RemoteCalls(service) }
  return appCalls.calls
}

/**
 * Calls `channel` on Linked machine `machine` from main (worfy-link ticket 10 reads Card files this
 * way); `{ok:false}` while the link has not started.
 */
export function callOn(machine: string, channel: string, input?: unknown, options?: CallOptions): Promise<IpcResult<unknown>> {
  const calls = appRemoteCalls()
  if (calls === undefined) return Promise.resolve({ ok: false, error: `${channel}: the link service has not started` })
  return calls.call(machine, channel, input, options)
}
