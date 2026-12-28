// The decision to wake the Assistant (worfy-assistant ticket 06; spec, implementation decisions, the attention core,
// the decision on waking; owner's decisions 13 and 21). Code of main, no model: the items of the attention core
// (ticket 03), the clock, the work hours (ticket 04) and the Limits come in; a decision to wake goes out, and the
// Session of the Assistant (ticket 10) starts on it.
//
// - Urgent wakes at once, at any hour: an Autopilot Run stopped not by the user (isUrgentStop of
//   src/shared/assistant/attention.ts, ticket 23; the window reads urgency by the same rule), or work stands and the
//   closed list of actions did not help (escalate(), called by the closed list, ticket 08).
// - Non-urgent items wait and go in one batch in work hours: BATCH_GATHER_MS after the oldest of them came, and not
//   sooner than BATCH_SPACING_MS after the previous wake. Outside work hours they wait for the morning.
// - The morning: at most one wake per working day, at the first moment of work hours worfy sees (09:00, or when the
//   Mac wakes later), and only when items came before the day's work hours began (worfy-polish ticket 370). It carries
//   them, so no batch follows it. The text of Summary is not its work: src/main/assistant/summary/ writes that.
// - A message of the user wakes the model at once, without the checks below, and is not counted (ticket 05).
// - Before each automatic wake: the Limits and the daily limit (assistantWakeGate, ticket 05). A held wake stays
//   due and is looked at again when the gate says it may go (`until`); it is counted only when it goes.
//
// An item the user put out of sight — its duty is off, paused or narrowed to other Projects, or a rule of a dislike hides
// it — wakes nothing and is not handed over (worfy-polish 446; `visible`). Back in sight, it waits as any other.
//
// Each item is told once: the number of its events goes into the planner's file, so a restart, a repeat look or a later
// wake does not carry it again; a new event glued into it makes it pending again. It counts as told once a Session
// answered the wake that carried it (worfy-polish 519), a message of the user as an automatic wake:
//
// - Until then the wake is under way, in the file too: its items go with no other wake, and wait again after any other end
//   (settle), as they do when worfy ended during it (the next planner finds it in the file).
// - They wait for the reset of the Limits that refused, else BATCH_SPACING_MS, before an automatic wake takes them again; a
//   message of the user takes them at once.
// - WAKE_TRIES_MAX tries that broke on their own account, and an item is given up: it counts as told, with a line in the
//   log, or one no Session can read would use up the daily limit. The Limits, the network, the service and the sign-in are
//   on nobody's account: such a try is not counted. An item a Session broke on goes with no message of the user.
import { z } from 'zod'
import type { LimitsState } from '../../../shared/agent/limits'
import { isUrgentStop, OPEN_STATES, type AttentionItem } from '../../../shared/assistant/attention'
import { inWorkHours, machineTimeZone, nextWorkHoursStart, workWindowStartOf, type WorkHours } from '../../../shared/assistant/schedule/work-hours'
import { limitsCheck } from '../../agent/limits-gate'
import { assistantWakeGate, type WakeVerdict } from '../budget/wake-gate'
import { dayOf } from '../core/attention-core'

/** How long a batch gathers items after the oldest of them came. Decided without the owner (ticket 06, result). */
export const BATCH_GATHER_MS = 15 * 60_000
/** The least time between a batch and the wake before it. Decided without the owner (ticket 06, result). */
export const BATCH_SPACING_MS = 60 * 60_000
/** How many wakes may break on an item before it is given up. Decided without the owner (worfy-polish 519, result). */
export const WAKE_TRIES_MAX = 3

export type WakeReason = 'urgent' | 'batch' | 'morning' | 'user'

/** A decision to wake the model: ticket 10 starts a new Session of the Assistant on it. */
export interface AssistantWake {
  type: 'wake'
  /** The id the usage ledger notes the wake by (AssistantUsageLedger.noteWake). */
  id: string
  reason: WakeReason
  at: number
  /** The items handed over with the wake, oldest first; a message of the user may carry none. */
  items: AttentionItem[]
}

/** An automatic wake that was due and that the Limits or the daily limit hold. */
export interface WakeHeld {
  type: 'held'
  reason: Exclude<WakeReason, 'user'>
  verdict: Exclude<WakeVerdict, { ok: true }>
}

export type WakeDecision = AssistantWake | WakeHeld

/** How the Session of a wake ended. */
export type WakeEnd =
  | { answered: true }
  | {
      answered: false
      /** For the log: worfy's own words, none of a Session or of other people. */
      why: string
      /** The cause is outside the items: the Limits, the network, the service, the sign-in. */
      outside: boolean
      /** When the Limits that refused reset, ms; null when they did not, or it is not known. */
      until: number | null
    }

const wakeUnderWaySchema = z.object({
  /** AssistantWake.id. */
  id: z.string(),
  at: z.number(),
  /** Each item it carries: how many of its events, and since when it was pending (null: it was not, the closed list escalated it). */
  items: z.record(z.string(), z.object({ events: z.number().int().nonnegative(), since: z.number().nullable() })),
  /** The escalated items it answers for. */
  escalated: z.array(z.string()),
  /** The day whose morning wake it is; null for any other. */
  morningDay: z.string().nullable(),
})
type WakeUnderWay = z.infer<typeof wakeUnderWaySchema>

export const wakeStateSchema = z.object({
  /** When the planner first ran: a stop older than that is not urgent, it goes with the morning. */
  since: z.number(),
  /** The id of each item a Session was told of, and how many of its events. */
  delivered: z.record(z.string(), z.number().int().nonnegative()),
  /** The items the closed list did not help with, waiting for an urgent wake. */
  escalated: z.array(z.string()),
  /** The last wake of any reason, by the planner's clock. */
  lastWakeAt: z.number().nullable(),
  /** The local day (of the work hours' zone) of the last morning wake, `2026-11-25`. */
  morningDay: z.string().nullable(),
  /**
   * When each pending item became pending, by the planner's clock: a batch gathers from that moment, not from the
   * item's latest event, which moves with every event glued into it.
   */
  pendingSince: z.record(z.string(), z.number()),
  /** The wakes no Session answered yet, oldest first. This field and the next are absent in a file written before worfy-polish 519. */
  underWay: z.array(wakeUnderWaySchema).optional(),
  /** The items of a wake that got no answer: how many broke on their account, and before when no automatic wake takes them. */
  again: z.record(z.string(), z.object({ tries: z.number().int().nonnegative(), notBefore: z.number() })).optional(),
})
export type WakeState = z.infer<typeof wakeStateSchema>

export interface WakeStore {
  read(): WakeState | undefined
  write(state: WakeState): void
}

export function memoryWakeStore(initial?: WakeState): WakeStore {
  let saved = initial === undefined ? undefined : structuredClone(initial)
  return {
    read: () => (saved === undefined ? undefined : structuredClone(saved)),
    write: (state) => void (saved = structuredClone(state)),
  }
}

export interface WakePlannerOptions {
  now: () => number
  /** Every item of the attention core: the Machine's and each Project's. */
  items: () => readonly AttentionItem[]
  /** `items` without those the user put out of sight (Duties.visible); all of them when absent. */
  visible?: (items: readonly AttentionItem[]) => readonly AttentionItem[]
  /**
   * Whether an item may be old, or missing from `items` though it is there: its Machine cannot be asked now. It wakes nothing
   * then, and what is kept of it stays, so that it does not wake the model anew once that Machine is back. Never, when absent.
   */
  away?: (id: string) => boolean
  workHours: () => WorkHours
  limits: () => LimitsState
  /** The usage ledger of ticket 05: it counts the automatic wakes of the day. */
  ledger: { automaticWakesToday(): number; noteWake(id: string, urgent: boolean): void }
  store: WakeStore
  /** The daily limit of automatic wakes the user chose (worfy-assistant ticket 15), read at each look; ASSISTANT_DAILY_WAKE_LIMIT when absent. */
  dailyWakeLimit?: () => number
  /** Where a wake that got no answer, and a file or a ledger that cannot be written, are told of; console.warn when absent. */
  log?: (message: string, error?: unknown) => void
}

const isOpen = (item: AttentionItem): boolean => OPEN_STATES.includes(item.state)

export class WakePlanner {
  private state: WakeState
  /** The verdict of the last held wake: the next look is due when it lets go. */
  private held: WakeHeld | null = null
  /** The file does not hold the state: the next look writes it. So `since` outlives a restart before the first wake. */
  private unwritten: boolean

  constructor(private readonly options: WakePlannerOptions) {
    const saved = options.store.read()
    this.unwritten = saved === undefined
    this.state = saved ?? { since: options.now(), delivered: {}, escalated: [], lastWakeAt: null, morningDay: null, pendingSince: {} }
    for (const wake of this.underWay) {
      this.unwritten = true
      this.state = this.takenBack(wake, { answered: false, why: 'worfy ended during it', outside: false, until: null }, Math.min(wake.at, options.now()))
    }
  }

  private get underWay(): readonly WakeUnderWay[] {
    return this.state.underWay ?? []
  }

  private log(message: string, error?: unknown): void {
    if (this.options.log !== undefined) this.options.log(message, error)
    else if (error === undefined) console.warn(message)
    else console.warn(message, error)
  }

  /** Whether a wake is due now; if it is and the gate lets it go, it is noted and handed out. */
  evaluate(): WakeDecision | null {
    const now = this.options.now()
    const hours = this.options.workHours()
    const items = this.options.items()
    const pending = this.pending(items)
    this.track(pending, now)
    const ready = pending.filter((item) => this.notBefore(item.id) <= now)
    const escalated = this.visible(items.filter((item) => isOpen(item) && this.state.escalated.includes(item.id) && this.notBefore(item.id) <= now))
    const urgent = escalated.length > 0 || ready.some((item) => isUrgentStop(item) && item.updatedAt >= this.state.since)
    let reason: Exclude<WakeReason, 'user'> | null = null
    if (urgent) reason = 'urgent'
    else if (inWorkHours(now, hours)) {
      if (this.morningDue(ready, now, hours)) reason = 'morning'
      else if (ready.length > 0 && now >= this.batchDueAt(ready, now)) reason = 'batch'
    }
    if (reason === null) {
      this.held = null
      return null
    }
    const verdict = assistantWakeGate({ limits: this.options.limits(), urgent, wakesToday: this.options.ledger.automaticWakesToday(), limit: this.options.dailyWakeLimit?.(), now })
    if (!verdict.ok) {
      this.held = { type: 'held', reason, verdict }
      return this.held
    }
    this.held = null
    const { wake, next } = this.handOver(reason, now, items, [...escalated, ...ready.filter((item) => !escalated.includes(item))])
    this.save(next)
    // The items are handed over already: a ledger that cannot write loses the count, not the wake.
    try {
      this.options.ledger.noteWake(wake.id, urgent)
    } catch (error) {
      this.log('[assistant] a wake was not noted in the usage ledger', error)
    }
    return wake
  }

  /** The closed list did not help with item `id` (work still stands): it wakes the model at once. */
  escalate(id: string): WakeDecision | null {
    const item = this.options.items().find((each) => each.id === id)
    if (item === undefined || !isOpen(item)) return null
    if (!this.state.escalated.includes(id)) this.save({ ...this.state, escalated: [...this.state.escalated, id] })
    return this.evaluate()
  }

  /**
   * The user wrote to the Assistant: the model wakes now, with what is pending; no gate, not counted. Never throws: the
   * message goes without the items when they cannot be read, and when the file cannot be written.
   */
  userMessage(): AssistantWake {
    const now = this.options.now()
    let items: readonly AttentionItem[] | null = null
    let carried: AttentionItem[] = []
    try {
      items = this.options.items()
      carried = this.pending(items).filter((item) => (this.state.again?.[item.id]?.tries ?? 0) === 0)
    } catch (error) {
      this.log('[assistant] a message of the user goes without the items that wait: they could not be read', error)
    }
    const { wake, next } = this.handOver('user', now, items, carried)
    this.keep(next)
    return wake
  }

  /** The Session of the wake `id` ended: its items are told, or wait again. Never throws. */
  settle(id: string, end: WakeEnd): void {
    const wake = this.underWay.find((each) => each.id === id)
    if (wake !== undefined) this.keep(this.takenBack(wake, end, this.options.now()))
  }

  /** When the next wake may be due by the clock alone; null when only a new item can make one due. */
  nextCheckAt(): number | null {
    if (this.held !== null) return this.held.verdict.until
    const now = this.options.now()
    const hours = this.options.workHours()
    const pending = this.pending(this.options.items())
    // Of those that wait to be told again an urgent one wakes outside work hours too.
    const again = Math.min(...[...pending.map((item) => item.id), ...this.state.escalated].map((id) => this.notBefore(id)).filter((at) => at > now))
    if (!inWorkHours(now, hours)) return Math.min(nextWorkHoursStart(now, hours), again)
    const ready = pending.filter((item) => this.notBefore(item.id) <= now)
    if (this.morningDue(ready, now, hours)) return now
    const next = Math.min(ready.length > 0 ? this.batchDueAt(ready, now) : Number.POSITIVE_INFINITY, again)
    return next === Number.POSITIVE_INFINITY ? null : next
  }

  /** The open items in sight with events no wake carries or told of, oldest first; seen, snoozed and dismissed ones wait for the user. */
  private pending(items: readonly AttentionItem[]): AttentionItem[] {
    const known = (id: string): number => Math.max(this.state.delivered[id] ?? 0, ...this.underWay.map((wake) => wake.items[id]?.events ?? 0))
    return this.visible(items.filter((item) => item.state === 'new' && known(item.id) < item.events)).sort((a, b) => a.updatedAt - b.updatedAt)
  }

  /** Before when no automatic wake takes the item: one that carried it got no answer. */
  private notBefore(id: string): number {
    return this.state.again?.[id]?.notBefore ?? Number.NEGATIVE_INFINITY
  }

  /** Asked only of the items that would wake or go along: `delivered` is kept by every item of the core, in sight or not. */
  private visible(all: AttentionItem[]): AttentionItem[] {
    const items = all.filter((item) => !this.away(item.id))
    return items.length === 0 || this.options.visible === undefined ? items : [...this.options.visible(items)]
  }

  private away(id: string): boolean {
    return this.options.away?.(id) ?? false
  }

  /** Notes when each pending item became pending and forgets the ones that no longer are; writes the file when it does not hold the state. */
  private track(pending: readonly AttentionItem[], now: number): void {
    const since = Object.fromEntries(pending.map((item) => [item.id, this.state.pendingSince[item.id] ?? Math.min(now, item.updatedAt)]))
    for (const [id, at] of Object.entries(this.state.pendingSince)) if (since[id] === undefined && this.away(id)) since[id] = at
    const known = Object.keys(this.state.pendingSince)
    const changed = known.length !== Object.keys(since).length || pending.some((item) => this.state.pendingSince[item.id] === undefined)
    if (changed || this.unwritten) this.save({ ...this.state, pendingSince: since })
  }

  private batchDueAt(pending: readonly AttentionItem[], now: number): number {
    // A time past `now` (the clock went back) counts as `now`.
    const oldest = Math.min(now, ...pending.map((item) => this.state.pendingSince[item.id] ?? item.updatedAt))
    const last = this.state.lastWakeAt === null ? Number.NEGATIVE_INFINITY : Math.min(now, this.state.lastWakeAt)
    return Math.max(oldest + BATCH_GATHER_MS, last + BATCH_SPACING_MS)
  }

  /** Whether an item waits since before the work hours `now` is in, and today's morning wake has not gone. */
  private morningDue(pending: readonly AttentionItem[], now: number, hours: WorkHours): boolean {
    const day = this.morningDayOf(now, hours)
    if (day === this.state.morningDay || this.underWay.some((wake) => wake.morningDay === day)) return false
    const start = workWindowStartOf(now, hours) ?? now
    return pending.some((item) => (this.state.pendingSince[item.id] ?? item.updatedAt) < start)
  }

  /** The day of the work hours `now` is in: a window across midnight belongs to the day it starts on. */
  private morningDayOf(now: number, hours: WorkHours): string {
    return dayOf(workWindowStartOf(now, hours) ?? now, hours.timeZone ?? machineTimeZone())
  }

  /**
   * The file first, then memory: a write that throws leaves the wake due, so it is tried again. The usage ledger is
   * written after it (evaluate), and its failure does not undo the wake.
   */
  private save(next: WakeState): void {
    this.options.store.write(next)
    this.state = next
    this.unwritten = false
  }

  /** Memory first, for what happened already whatever the disk says: a write that fails is made by the next look. */
  private keep(next: WakeState): void {
    this.state = next
    try {
      this.save(next)
    } catch (error) {
      this.unwritten = true
      this.log('[assistant] the file of the decision to wake was not written: the next look writes it', error)
    }
  }

  /** The state once `wake` ended: what it carried is told, or waits again from `now` on, or is given up. */
  private takenBack(wake: WakeUnderWay, end: WakeEnd, now: number): WakeState {
    const { state } = this
    const delivered = { ...state.delivered }
    const pendingSince = { ...state.pendingSince }
    const again = { ...state.again }
    const escalated = new Set(state.escalated)
    // Refusals worfy knows of hold every wake by themselves (assistantWakeGate), and no longer than they last.
    const held = !end.answered && end.until !== null && !limitsCheck(this.options.limits(), 'on-demand', now).ok
    const notBefore = end.answered || held ? now : (end.until ?? now + BATCH_SPACING_MS)
    let [back, givenUp] = [0, 0]
    for (const [id, { events, since }] of Object.entries(wake.items)) {
      const tries = (again[id]?.tries ?? 0) + (end.answered || end.outside ? 0 : 1)
      delete again[id]
      if (end.answered || tries >= WAKE_TRIES_MAX) {
        delivered[id] = Math.max(delivered[id] ?? 0, events)
        if (!end.answered) givenUp += 1
        continue
      }
      back += 1
      if (tries > 0 || notBefore > now) again[id] = { tries, notBefore }
      if (since !== null) pendingSince[id] = Math.min(since, pendingSince[id] ?? since)
      if (wake.escalated.includes(id)) escalated.add(id)
    }
    if (!end.answered) {
      const when = held ? 'once the Limits let it go' : `not before ${new Date(notBefore).toISOString()}`
      this.log(`[assistant] the wake ${wake.id} got no answer (${end.why}): ${back} of its items wait again, for an automatic wake ${when}${givenUp > 0 ? `; ${givenUp} given up after ${WAKE_TRIES_MAX} tries` : ''}`)
    }
    return {
      ...state,
      delivered,
      pendingSince,
      again,
      escalated: [...escalated],
      morningDay: (end.answered ? wake.morningDay : null) ?? state.morningDay,
      underWay: this.underWay.filter((each) => each !== wake),
    }
  }

  /** The wake with `carried`, and the state with it under way. `items`: null when they could not be read, so what is kept of them stays. */
  private handOver(reason: WakeReason, now: number, items: readonly AttentionItem[] | null, carried: AttentionItem[]): { wake: AssistantWake; next: WakeState } {
    const { state } = this
    const present = items === null ? null : new Set(items.map((item) => item.id))
    // Items the core dropped (ATTENTION_KEEP_DAYS) leave the file too.
    const kept = <T>(record: Readonly<Record<string, T>> = {}): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => present === null || present.has(id) || this.away(id)))
    const handed = new Set(carried.map((item) => item.id))
    // An urgent wake takes every open escalated item in sight; one out of sight stays, to wake when it is back.
    const escalates = items === null ? null : new Set(items.filter((item) => reason !== 'urgent' || (isOpen(item) && !handed.has(item.id))).map((item) => item.id))
    const wake: AssistantWake = { type: 'wake', id: `${reason}-${now}`, reason, at: now, items: carried.map((item) => structuredClone(item)) }
    const started: WakeUnderWay = {
      id: wake.id,
      at: now,
      items: Object.fromEntries(carried.map((item) => [item.id, { events: item.events, since: state.pendingSince[item.id] ?? null }])),
      escalated: reason === 'urgent' ? state.escalated.filter((id) => handed.has(id)) : [],
      morningDay: reason === 'morning' ? this.morningDayOf(now, this.options.workHours()) : null,
    }
    const next: WakeState = {
      ...state,
      delivered: kept(state.delivered),
      again: kept(state.again),
      pendingSince: Object.fromEntries(Object.entries(state.pendingSince).filter(([id]) => !handed.has(id))),
      escalated: state.escalated.filter((id) => escalates === null || escalates.has(id) || this.away(id)),
      lastWakeAt: now,
      // A message that carried nothing has nothing to give back.
      underWay: carried.length === 0 ? [...this.underWay] : [...this.underWay, started],
    }
    return { wake, next }
  }
}
