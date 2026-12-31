// The Project machine stays awake while Linked machines work with its Projects (worfy-link ticket
// 14; the owner's decision Q5 in .scratch/worfy-link/spec.md).
//
// One Electron powerSaveBlocker of type 'prevent-app-suspension' — the system does not sleep, the
// display may go dark: a Linked machine needs this Machine's Projects, not its screen. It is held
// while all three hold:
// - at least one Linked machine with access is connected, over a connection either side opened (an
//   open connection has passed the token and certificate checks, service.ts);
// - access is on for it: "Linked machines can work with my Projects" is on and its own level is
//   `read` or `all` (worfy-link ticket 18) — a Machine that only reads needs this one awake too;
//   without access a Linked machine has nothing to do here;
// - "Keep this computer awake while linked machines are connected" is on (settings.ts; on by default).
// One blocker for all connections, not one each. It is released in the same turn any of the three
// stops holding — the last connection closed, the Machine revoked, a switch turned off — and on
// `will-quit` (power.ts). An Autopilot run holds its own 'prevent-display-sleep' blocker
// (src/main/autopilot/power.ts); neither touches the other's. With the lid closed the Mac sleeps
// anyway, as for Autopilot.
//
// A phone (worfy-mobile ticket 13) is away most of the time and comes when its person opens worfy on it, so the
// computer has to be awake before that. PhoneKeepAwake holds one more blocker of its own, of the same type, while all
// three hold:
// - at least one phone is linked with Full access, connected or not;
// - the computer is not on battery (Electron's powerMonitor; a computer without a battery never is);
// - "Keep this computer awake for my iPhone" is on (settings.ts; on by default).
// A connected phone counts for the first blocker too, as any Linked machine with access.
import { EventEmitter } from 'node:events'
import { isPhone, type PhoneAwake } from '../../shared/ipc/link'
import { KeepAwake, type KeepAwakeType } from '../autopilot/power'
import type { LinkService } from './service'

export const LINK_KEEP_AWAKE_TYPE: KeepAwakeType = 'prevent-app-suspension'

/** The part of the link service the keep-awake follows. */
type Followed = Pick<LinkService, 'on' | 'off' | 'linkedMachines' | 'settings'>

/** The events after which the three conditions are read again. */
const EVENTS = ['connected', 'disconnected', 'unlinked', 'settings'] as const

/** What holds a blocker: power.ts's KeepAwake, or a test's own. */
export interface Blocker {
  readonly held: boolean
  start(): void
  stop(): void
}

export class LinkKeepAwake {
  private readonly update = (): void => this.apply()
  private stopped = false

  constructor(
    private readonly service: Followed,
    private readonly blocker: Blocker = new KeepAwake(undefined, LINK_KEEP_AWAKE_TYPE),
  ) {
    for (const event of EVENTS) service.on(event, this.update)
    this.apply()
  }

  /** Whether the link holds its blocker now. */
  get held(): boolean {
    return this.blocker.held
  }

  /** Whether the three conditions hold now. */
  wanted(): boolean {
    const { keepAwake } = this.service.settings.get()
    return keepAwake && this.service.linkedMachines().some((machine) => machine.connected && this.service.settings.levelOf(machine.id) !== 'off')
  }

  /** Releases the blocker and follows the service no more (the link stops). */
  stop(): void {
    this.stopped = true
    for (const event of EVENTS) this.service.off(event, this.update)
    this.blocker.stop()
  }

  private apply(): void {
    if (!this.stopped && this.wanted()) this.blocker.start()
    else this.blocker.stop()
  }
}

/** The part of Electron's powerMonitor the phone's keep-awake reads; tests pass an EventEmitter with it. */
export interface PowerSource {
  isOnBatteryPower(): boolean
  on(event: 'on-ac' | 'on-battery' | 'resume', listener: () => void): unknown
  removeListener(event: 'on-ac' | 'on-battery' | 'resume', listener: () => void): unknown
}

/** The events after which the phones and their access are read again; `hello` is where a Machine says it is a phone. */
const PHONE_EVENTS = ['linked', 'unlinked', 'hello', 'settings'] as const

/** When the power is read again; `resume`: the plug may have been pulled or put back during the sleep. */
const POWER_EVENTS = ['on-ac', 'on-battery', 'resume'] as const

export class PhoneKeepAwake extends EventEmitter<{ changed: [] }> {
  private readonly update = (): void => this.apply()
  private readonly onPower = (): void => {
    this.apply()
    // The windows hear of the link's own changes from the service; of the power, from here alone.
    this.emit('changed')
  }
  private stopped = false

  constructor(
    private readonly service: Pick<LinkService, 'on' | 'off' | 'linkedMachines' | 'settings'>,
    private readonly power: PowerSource,
    private readonly blocker: Blocker = new KeepAwake(undefined, LINK_KEEP_AWAKE_TYPE),
  ) {
    super()
    for (const event of PHONE_EVENTS) service.on(event, this.update)
    for (const event of POWER_EVENTS) power.on(event, this.onPower)
    this.apply()
  }

  /** Whether the phone's blocker is held now. */
  get held(): boolean {
    return this.blocker.held
  }

  /** What Settings → Machines says of it; undefined while no phone is linked. */
  state(): PhoneAwake | undefined {
    const phones = this.service.linkedMachines().filter(({ platform }) => isPhone(platform))
    if (phones.length === 0) return undefined
    const on = this.service.settings.get().phoneAwake !== false
    if (!phones.some(({ id }) => this.service.settings.levelOf(id) === 'all')) return { on, now: 'no-access' }
    if (!on) return { on, now: 'off' }
    return { on, now: this.power.isOnBatteryPower() ? 'battery' : 'awake' }
  }

  /** Releases the blocker and follows the service and the power no more (the link stops). */
  stop(): void {
    this.stopped = true
    for (const event of PHONE_EVENTS) this.service.off(event, this.update)
    for (const event of POWER_EVENTS) this.power.removeListener(event, this.onPower)
    this.blocker.stop()
  }

  private apply(): void {
    if (!this.stopped && this.state()?.now === 'awake') this.blocker.start()
    else this.blocker.stop()
  }
}
