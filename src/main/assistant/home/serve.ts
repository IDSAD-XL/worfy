// The Assistant in the Projects of the other Machine of its pair (worfy-assistant-home ticket 04; ADR-0129, point 7). What
// is done there is done by that Machine's main, with its own closed list of actions and its own checks.
//
// - PartnerServe, on the home: gives the other Machine the duties and the schedule of the checks when the two connect, when
//   the other one gives Full access and after each change of them and of the record of the pair, once the other Machine
//   holds that record (HomeAgreement.agreed). A call that fails is made again SERVE_RETRY_MS later; one that a worfy from
//   before this channel refused, only over another connection.
// - PairServing, on the other Machine: runs the closed list while it serves the pair (HomeAgreement.servesPair) and has
//   taken the settings of this home under the record in force. So after each new record (the Assistant turned off and on
//   again, say) it waits for them: the person may have changed them meanwhile. It asks nothing of the home, so it goes on
//   while the home sleeps and after a restart: assistant/served.json says whose settings are in force, and under which record.
// - actThere, on the home: one action of the closed list on an item there.
import { z } from 'zod'
import type { ActionResult, ClosedAction } from '../../../shared/assistant/actions'
import type { DutyMemory } from '../../../shared/assistant/duty-memory'
import { CHECK_KINDS, checkSettingsOf, workHoursOf, type AssistantScheduleChoice, type AssistantScheduleSettings } from '../../../shared/assistant/schedule/settings'
import { assistantHomeAct, assistantHomeServe, type ServeInput } from '../../../shared/ipc/assistant-home-acts'
import { shownReason, type IpcResult } from '../../../shared/ipc/channels'
import { LINK_LOST_ANSWER, NOT_KNOWN_THERE, type LinkedMachineInfo } from '../../../shared/ipc/linked'
import { notOpenRefusal } from '../../link/ipc-adapter'
import { idOn } from './ids'
import { isHomeHere, type HomeRecord } from './record'

/** How long after a call that failed the settings are sent again, in ms. */
export const SERVE_RETRY_MS = 60_000

/** What the Assistant may do in the Projects of the other Machine now, as this one knows it; `unknown`: not said yet. */
export type PartnerAccess = 'full' | 'read-only' | 'off' | 'offline' | 'unknown'

export function accessOfMachine(machine: Pick<LinkedMachineInfo, 'online' | 'sharing' | 'readOnly'> | undefined): PartnerAccess {
  if (machine === undefined || !machine.online) return 'offline'
  if (machine.sharing === 'no') return 'off'
  if (machine.readOnly) return 'read-only'
  return machine.sharing === 'yes' ? 'full' : 'unknown'
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The duties for Machine `partner`. Of the items the counters took only its own go: the id of one of this Machine may hold
 * a source's text, and is of no use there.
 */
export function dutiesFor(partner: string, memory: DutyMemory): DutyMemory {
  const there = idOn(partner, '')
  return {
    ...memory,
    rules: memory.rules.map((rule) => (rule.from.startsWith(there) ? rule : { ...rule, from: '' })),
    items: Object.fromEntries(Object.entries(memory.items).filter(([id]) => id.startsWith(there))),
  }
}

/** The work hours and the checks in force, each field given: a field left out would keep what the other Machine had. */
export function scheduleInForce(settings: AssistantScheduleSettings): AssistantScheduleChoice {
  return { workHours: workHoursOf(settings), checks: Object.fromEntries(CHECK_KINDS.map((kind) => [kind, checkSettingsOf(settings, kind)])) }
}

/** What the home knows of the pair and of the link to the other Machine. */
export interface PartnerCallDeps {
  record(): HomeRecord | null
  link(machineId: string): { name: string; access: PartnerAccess; epoch: number }
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(machineId: string, channel: string, input: unknown): Promise<IpcResult<unknown>>
}

export interface PartnerServeDeps extends PartnerCallDeps {
  /** Whether the other Machine holds the record in force here (HomeAgreement.agreed). */
  agreed(): boolean
  /** The duties (Duties.shared) and the schedule in force; throws while they cannot be read. */
  settings(): Pick<ServeInput, 'duties' | 'assistantSchedule'>
  later?(run: () => void, ms: number): () => void
  log?(message: string): void
}

function laterByTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

export class PartnerServe {
  /** What the other Machine took last in this pair, and over which connection. */
  private taken: string | null = null
  /** The input its worfy does not know, which is not sent again, and the connection over which it does not know the channel. */
  private unknown: { key: string; epoch: number | null } | null = null
  /** Another one after each end of a pair: the answer to a call from before it says nothing of the next pair. */
  private pair = {}
  private calling = false
  private cancelRetry: (() => void) | null = null
  private problem: string | null = null
  private stopped = false
  private readonly log: (message: string) => void

  constructor(private readonly deps: PartnerServeDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The pair, the link, the duties or the settings changed: what the other Machine has not taken yet goes there. Never throws. */
  look(): void {
    this.go(null)
  }

  /** `refused`: what was refused just now and waits for its retry; what changed meanwhile goes at once. */
  private go(refused: string | null): void {
    if (this.stopped) return
    try {
      const record = this.deps.record()
      if (record === null || !isHomeHere(record)) {
        this.taken = null
        this.pair = {}
        return
      }
      if (this.calling || !record.on || !this.deps.agreed()) return
      const { access, epoch } = this.deps.link(record.partner)
      if (access !== 'full' || this.unknown?.epoch === epoch) return
      const { duties, assistantSchedule } = this.deps.settings()
      const input: ServeInput = { version: record.version, duties: dutiesFor(record.partner, duties), assistantSchedule }
      const key = JSON.stringify([record.partner, epoch, input])
      if (key === this.taken || key === refused || key === this.unknown?.key) return
      this.calling = true
      void this.send(record.partner, input, key, epoch)
    } catch (error) {
      this.failed(messageOf(error))
    }
  }

  stop(): void {
    this.stopped = true
    this.cancelRetry?.()
    this.cancelRetry = null
  }

  private async send(partner: string, input: ServeInput, key: string, epoch: number): Promise<void> {
    const { pair } = this
    let result: IpcResult<unknown>
    try {
      result = await this.deps.call(partner, assistantHomeServe.name, input)
    } catch (error) {
      result = { ok: false, error: messageOf(error) }
    }
    this.calling = false
    if (!result.ok) {
      const notOpen = result.error === notOpenRefusal(assistantHomeServe.name)
      const older = notOpen || NOT_KNOWN_THERE.test(result.error)
      if (older) this.unknown = { key, epoch: notOpen ? epoch : null }
      this.failed(shownReason(assistantHomeServe.name, result.error), !older)
      return this.go(this.pair === pair ? key : null)
    }
    if (this.pair === pair) this.taken = key
    this.problem = null
    // What changed during the call.
    this.look()
  }

  private failed(reason: string, again = true): void {
    if (reason !== this.problem) this.log(`the other Machine did not take the duties: ${reason}`)
    this.problem = reason
    if (!again || this.stopped || this.cancelRetry !== null) return
    this.cancelRetry = (this.deps.later ?? laterByTimeout)(() => {
      this.cancelRetry = null
      this.look()
    }, SERVE_RETRY_MS)
  }
}

/** The home whose settings are in force here, and the `version` of the record they came under (assistant/served.json). */
export const servedFileSchema = z.object({ home: z.string().min(1).max(200), version: z.number().int().min(1) })
export type Served = z.output<typeof servedFileSchema>

export interface PairServingDeps {
  home: { record(): HomeRecord | null; unread(): boolean; servesPair(): boolean }
  /** Whether the Assistant works on this Machine: its own closed list runs then. */
  works(): boolean
  store: { read(): Served | null; write(served: Served | null): void }
  /** Starts the closed list; answers its stop, null when it did not start. */
  start(): (() => void) | null
  log?(message: string): void
}

export class PairServing {
  /** What the file holds; undefined until it was read. */
  private served: Served | null | undefined
  private running: (() => void) | null = null
  private readonly log: (message: string) => void

  constructor(private readonly deps: PairServingDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The settings of a home, sent under a record of the pair, are in force here: its closed list may run. Throws when that was not written. */
  taken({ home, version }: Served): void {
    if (!this.has(home, version)) {
      this.deps.store.write({ home, version })
      this.served = { home, version }
    }
    this.look()
  }

  /** The pair, the access of the home or the switch of the Assistant changed. Never throws. */
  look(): void {
    try {
      const runs = this.shouldRun()
      if (runs && this.running === null) this.running = this.deps.start()
      else if (!runs) this.stop()
    } catch (error) {
      this.stop()
      this.log(`the closed list for the other Machine's Assistant: ${messageOf(error)}`)
    }
  }

  stop(): void {
    const running = this.running
    this.running = null
    running?.()
  }

  private shouldRun(): boolean {
    const { home, works, store } = this.deps
    if (home.unread()) return false
    const record = home.record()
    if (record === null || isHomeHere(record)) {
      // The next home gives its own settings first.
      if (this.kept() !== null) {
        store.write(null)
        this.served = null
      }
      return false
    }
    return home.servesPair() && !works() && this.has(record.home, record.version)
  }

  private has(home: string, version: number): boolean {
    const served = this.kept()
    return served?.home === home && served.version === version
  }

  private kept(): Served | null {
    if (this.served === undefined) this.served = this.deps.store.read()
    return this.served
  }
}

/**
 * Has the other Machine do `action` of the closed list on its item `itemId`, as this one names it. Rejects, with the
 * reason, when that Machine did not say what became of it.
 */
export async function actThere(deps: PartnerCallDeps, action: ClosedAction, itemId: string): Promise<ActionResult> {
  const record = deps.record()
  if (record === null || !isHomeHere(record) || !itemId.startsWith(idOn(record.partner, ''))) throw new Error('The item is not of the Machine that shares this Assistant')
  const input = { version: record.version, action, itemId: itemId.slice(idOn(record.partner, '').length) }
  const result = await deps.call(record.partner, assistantHomeAct.name, input)
  const reason = (error: string): string => shownReason(assistantHomeAct.name, error)
  if (!result.ok) {
    const lost = LINK_LOST_ANSWER.test(result.error) || result.error.endsWith(' answered outside the contract')
    throw new Error(lost ? `${reason(result.error)}. It may have been done all the same: read the item again before you ask for it once more` : reason(result.error))
  }
  return assistantHomeAct.output.parse(result.value)
}
