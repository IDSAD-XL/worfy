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
//   (settle), as they do when worfy ended during it (the next planner finds it in the file), which is no failure.
// - After a failure all that waits to be told again waits together: for the reset of the Limits that refused, else
//   BATCH_SPACING_MS; an answer to any wake or message ends that. A new item does not wait with them.
// - A Session that broke for no cause outside its items (WakeEnd) may have broken on any of them: they go one by one from
//   then on, one Session at a time. Once one broke a Session alone, the others go together again.
// - An item that broke WAKE_TRIES_MAX Sessions alone is given up: it counts as told, with a line in the log, or one no
//   Session can read would use up the daily limit. Not while other items broke Sessions too and none answered since: what
//   hits every item in a row is a cause outside them.
// - The first wake after the pause of an outside cause is a try: the daily limit neither holds nor counts it, unless its
//   Session answers or breaks. So a night without a network leaves the wakes of the day.
// - A message of the user takes at once what a cause outside kept back, never an item a Session broke on.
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
/** How many Sessions may break on an item alone before it is given up. Decided without the owner (worfy-polish 519, result). */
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
      /**
       * `outside`: the Limits, the network, the service, the sign-in, a Claude Code that does not start; `item`: the Session
       * broke, maybe on one of its items; `worfy`: worfy ended it, which says nothing of either.
       */
      cause: 'outside' | 'item' | 'worfy'
      /** When the Limits that refused reset, ms; null when they did not, or it is not known. */
      until: number | null
    }

const wakeUnderWaySchema = z.object({
  /** AssistantWake.id. */
  id: z.string(),
  reason: z.enum(['urgent', 'batch', 'morning', 'user']),
  /** Each item it carries: how many of its events, and since when it was pending (null: it was not, the closed list escalated it). */
  items: z.record(z.string(), z.object({ events: z.number().int().nonnegative(), since: z.number().nullable() })),
  /** Those of them the closed list escalated. */
  escalated: z.array(z.string()),
  /** The day whose morning wake it is; null for any other. */
  morningDay: z.string().nullable(),
  /** A try after an outside cause: the daily limit counts it once it ends otherwise than by such a cause. */
  uncounted: z.boolean(),
})
type WakeUnderWay = z.infer<typeof wakeUnderWaySchema>

const wakeTroubleSchema = z.object({
  /** When the last failure was, and before when no automatic wake takes the items of `again`, by the planner's clock. */
  at: z.number(),
  until: z.number(),
  /** The last failure was by an outside cause. */
  outside: z.boolean(),
  /** The items of the wakes that broke since a Session last answered. */
  broke: z.array(z.string()),
})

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
  /** The wakes no Session answered yet, oldest first. This field and the next two are absent in a file written before worfy-polish 519. */
  underWay: z.array(wakeUnderWaySchema).optional(),
  /** The items that wait after a failure: how many Sessions each broke alone, and whether it goes alone now. */
  again: z.record(z.string(), z.object({ tries: z.number().int().nonnegative(), alone: z.boolean() })).optional(),
  /** The failures since a Session last answered; absent when it did. */
  trouble: wakeTroubleSchema.optional(),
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
      this.state = this.takenBack(wake, { why: 'worfy ended during it', cause: 'worfy', until: null }, options.now())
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
    this.rewind(now)
    const items = this.options.items()
    this.track(this.pending(items), now)
    const due = this.due(items, now)
    if (due === null) {
      this.held = null
      return null
    }
    const { reason, carried } = due
    const urgent = reason === 'urgent'
    const uncounted = this.state.trouble?.outside === true && !this.paused(now) && !this.underWay.some((wake) => wake.uncounted)
    const verdict = assistantWakeGate({ limits: this.options.limits(), urgent, wakesToday: uncounted ? 0 : this.options.ledger.automaticWakesToday(), limit: this.options.dailyWakeLimit?.(), now })
    if (!verdict.ok) {
      this.held = { type: 'held', reason, verdict }
      return this.held
    }
    this.held = null
    const { wake, next } = this.handOver(reason, now, items, carried, uncounted)
    this.save(next)
    if (!uncounted) this.note(wake.id, urgent)
    return wake
  }

  /** Counts a wake. Its items are handed over already: a ledger that cannot write loses the count, not the wake. */
  private note(id: string, urgent: boolean): void {
    try {
      this.options.ledger.noteWake(id, urgent)
    } catch (error) {
      this.log('[assistant] a wake was not noted in the usage ledger', error)
    }
  }

  /** The wake that is due now, by the items alone: those that go together before one that goes alone, of these the least tried first. */
  private due(items: readonly AttentionItem[], now: number): { reason: Exclude<WakeReason, 'user'>; carried: AttentionItem[] } | null {
    const hours = this.options.workHours()
    const again = this.state.again ?? {}
    const { ready, escalated } = this.ready(items, now)
    const all = [...escalated, ...ready.filter((item) => !escalated.includes(item))]
    // What the one before it ends with says whether it goes at all.
    const alone = this.underWay.length > 0 ? [] : all.filter((item) => again[item.id]?.alone === true).sort((a, b) => again[a.id]!.tries - again[b.id]!.tries)
    for (const carried of [all.filter((item) => again[item.id]?.alone !== true), ...alone.map((item) => [item])]) {
      if (carried.length === 0) continue
      if (carried.some((item) => escalated.includes(item) || (isUrgentStop(item) && item.updatedAt >= this.state.since))) return { reason: 'urgent', carried }
      if (!inWorkHours(now, hours)) continue
      if (this.morningDue(carried, now, hours)) return { reason: 'morning', carried }
      // One that goes alone waited for its batch already.
      if (alone.includes(carried[0]!) || now >= this.batchDueAt(carried, now)) return { reason: 'batch', carried }
    }
    return null
  }

  /** What an automatic wake may take now: the pending items, and the escalated ones, but for those that wait after a failure. */
  private ready(items: readonly AttentionItem[], now: number): { ready: AttentionItem[]; escalated: AttentionItem[] } {
    const waits = (item: AttentionItem): boolean => this.paused(now) && this.state.again?.[item.id] !== undefined
    return {
      ready: this.pending(items).filter((item) => !waits(item)),
      escalated: this.visible(items.filter((item) => isOpen(item) && this.state.escalated.includes(item.id) && !waits(item))),
    }
  }

  private paused(now: number): boolean {
    return this.state.trouble !== undefined && now < this.state.trouble.until
  }

  /** The clock went back: a time noted ahead of it counts as `now` and is written so, or it would stay as far ahead at each look. */
  private rewind(now: number): void {
    const { since, lastWakeAt, pendingSince, trouble } = this.state
    if (since <= now && (lastWakeAt ?? now) <= now && (trouble?.at ?? now) <= now && Object.values(pendingSince).every((at) => at <= now)) return
    this.state = {
      ...this.state,
      since: Math.min(now, since),
      lastWakeAt: lastWakeAt === null ? null : Math.min(now, lastWakeAt),
      pendingSince: Object.fromEntries(Object.entries(pendingSince).map(([id, at]) => [id, Math.min(now, at)])),
      trouble: trouble === undefined || trouble.at <= now ? trouble : { ...trouble, at: now, until: now + trouble.until - trouble.at },
    }
    this.unwritten = true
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
      carried = this.pending(items).filter((item) => {
        const { tries = 0, alone = false } = this.state.again?.[item.id] ?? {}
        return tries === 0 && !alone
      })
    } catch (error) {
      this.log('[assistant] a message of the user goes without the items that wait: they could not be read', error)
    }
    const { wake, next } = this.handOver('user', now, items, carried, false)
    this.keep(next)
    return wake
  }

  /** The Session of the wake `id` ended: its items are told, or wait again. Never throws. */
  settle(id: string, end: WakeEnd): void {
    const wake = this.underWay.find((each) => each.id === id)
    if (wake === undefined) {
      // A message of the user that carried nothing: what kept the others back is over all the same.
      if (end.answered && this.state.trouble !== undefined) this.keep({ ...this.state, trouble: undefined })
      return
    }
    const next = end.answered ? this.told(wake) : this.takenBack(wake, end, this.options.now())
    this.keep(next)
    if (wake.uncounted && next.trouble?.outside !== true) this.note(wake.id, wake.reason === 'urgent')
  }

  /** When the next wake may be due by the clock alone; null when only a new item can make one due. */
  nextCheckAt(): number | null {
    const now = this.options.now()
    const items = this.options.items()
    const { trouble, again = {}, escalated } = this.state
    const pending = this.pending(items)
    const waiting = this.paused(now) && [...pending.map((item) => item.id), ...escalated].some((id) => again[id] !== undefined)
    // Those that wait to be told again: an urgent one wakes outside work hours too, a try goes past the daily limit.
    const retry = waiting ? trouble!.until : Number.POSITIVE_INFINITY
    if (this.held !== null) return Math.min(this.held.verdict.until, retry)
    if (this.due(items, now) !== null) return now
    const hours = this.options.workHours()
    if (!inWorkHours(now, hours)) return Math.min(nextWorkHoursStart(now, hours), retry)
    const together = this.ready(items, now).ready.filter((item) => again[item.id]?.alone !== true)
    const next = Math.min(together.length > 0 ? this.batchDueAt(together, now) : Number.POSITIVE_INFINITY, retry)
    return next === Number.POSITIVE_INFINITY ? null : next
  }

  /** The open items in sight with events no wake carries or told of, oldest first; seen, snoozed and dismissed ones wait for the user. */
  private pending(items: readonly AttentionItem[]): AttentionItem[] {
    const known = (id: string): number => Math.max(this.state.delivered[id] ?? 0, ...this.underWay.map((wake) => wake.items[id]?.events ?? 0))
    return this.visible(items.filter((item) => item.state === 'new' && known(item.id) < item.events)).sort((a, b) => a.updatedAt - b.updatedAt)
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
    const oldest = Math.min(now, ...pending.map((item) => this.state.pendingSince[item.id] ?? item.updatedAt))
    const last = this.state.lastWakeAt === null ? Number.NEGATIVE_INFINITY : this.state.lastWakeAt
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

  /** The state once a Session answered `wake`: what it carried is told, and nothing waits for a failure any more. */
  private told(wake: WakeUnderWay): WakeState {
    const { state } = this
    const delivered = { ...state.delivered }
    for (const [id, { events }] of Object.entries(wake.items)) delivered[id] = Math.max(delivered[id] ?? 0, events)
    return {
      ...state,
      delivered,
      again: Object.fromEntries(Object.entries(state.again ?? {}).filter(([id]) => wake.items[id] === undefined)),
      escalated: state.escalated.filter((id) => wake.items[id] === undefined),
      morningDay: wake.morningDay ?? state.morningDay,
      trouble: undefined,
      underWay: this.underWay.filter((each) => each !== wake),
    }
  }

  /** The state once `wake` ended without an answer: what it carried waits again from `now` on, or is given up. */
  private takenBack(wake: WakeUnderWay, end: Omit<Extract<WakeEnd, { answered: false }>, 'answered'>, now: number): WakeState {
    const { state } = this
    const ids = Object.keys(wake.items)
    const pendingSince = { ...state.pendingSince }
    for (const [id, { since }] of Object.entries(wake.items)) if (since !== null) pendingSince[id] = Math.min(since, pendingSince[id] ?? since)
    const back: WakeState = { ...state, pendingSince, escalated: [...new Set([...state.escalated, ...wake.escalated])], underWay: this.underWay.filter((each) => each !== wake) }
    const say = (rest: string): void => this.log(`[assistant] the wake ${wake.id} got no answer (${end.why}): ${rest}`)
    if (end.cause === 'worfy') {
      say(`${ids.length} of its items wait again`)
      return back
    }
    const again = { ...state.again }
    const broke = new Set(state.trouble?.broke)
    let { cause } = end
    if (cause === 'outside') for (const id of ids) again[id] ??= { tries: 0, alone: false }
    else {
      // The words of the user may have broken it as well: it charges no item.
      const culprit = ids.length === 1 && wake.reason !== 'user' ? ids[0]! : null
      if (culprit !== null) for (const [id, { tries }] of Object.entries(again)) if (tries === 0) again[id] = { tries, alone: false }
      for (const id of ids) {
        broke.add(id)
        again[id] = { tries: (again[id]?.tries ?? 0) + (id === culprit ? 1 : 0), alone: true }
      }
      if (culprit !== null && again[culprit]!.tries >= WAKE_TRIES_MAX) {
        if (![...broke].some((id) => id !== culprit && again[id] !== undefined)) {
          say(`its item is given up after ${WAKE_TRIES_MAX} tries`)
          const { [culprit]: gone, ...others } = again
          const { [culprit]: since, ...waiting } = pendingSince
          return { ...back, pendingSince: waiting, escalated: back.escalated.filter((id) => id !== culprit), again: others, delivered: { ...state.delivered, [culprit]: Math.max(state.delivered[culprit] ?? 0, wake.items[culprit]!.events) }, trouble: undefined }
        }
        cause = 'outside'
      }
    }
    // Refusals worfy knows of hold every wake by themselves (assistantWakeGate), and no longer than they last.
    const held = end.until !== null && !limitsCheck(this.options.limits(), 'on-demand', now).ok
    const until = held ? now : (end.until ?? now + BATCH_SPACING_MS)
    say(`${ids.length} of its items wait again, for an automatic wake ${held ? 'once the Limits let it go' : `not before ${new Date(until).toISOString()}`}`)
    return { ...back, again, trouble: { at: now, until, outside: cause === 'outside', broke: [...broke] } }
  }

  /** The wake with `carried`, and the state with it under way. `items`: null when they could not be read, so what is kept of them stays. */
  private handOver(reason: WakeReason, now: number, items: readonly AttentionItem[] | null, carried: AttentionItem[], uncounted: boolean): { wake: AssistantWake; next: WakeState } {
    const { state } = this
    const present = items === null ? null : new Set(items.map((item) => item.id))
    // Items the core dropped (ATTENTION_KEEP_DAYS) leave the file too.
    const kept = <T>(record: Readonly<Record<string, T>> = {}): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => present === null || present.has(id) || this.away(id)))
    const handed = new Set(carried.map((item) => item.id))
    // An urgent wake leaves no closed one; one out of sight stays, to wake when it is back.
    const escalates = items === null ? null : new Set(items.filter((item) => reason !== 'urgent' || isOpen(item)).map((item) => item.id))
    // One the user put away since is no longer waiting.
    const waits = items === null ? null : new Set(items.filter((item) => item.state === 'new' || state.escalated.includes(item.id)).map((item) => item.id))
    const wake: AssistantWake = { type: 'wake', id: `${reason}-${now}`, reason, at: now, items: carried.map((item) => structuredClone(item)) }
    const started: WakeUnderWay = {
      id: wake.id,
      reason,
      items: Object.fromEntries(carried.map((item) => [item.id, { events: item.events, since: state.pendingSince[item.id] ?? null }])),
      escalated: state.escalated.filter((id) => handed.has(id)),
      morningDay: reason === 'morning' ? this.morningDayOf(now, this.options.workHours()) : null,
      uncounted,
    }
    const next: WakeState = {
      ...state,
      delivered: kept(state.delivered),
      again: Object.fromEntries(Object.entries(state.again ?? {}).filter(([id]) => waits === null || waits.has(id) || this.away(id))),
      pendingSince: Object.fromEntries(Object.entries(state.pendingSince).filter(([id]) => !handed.has(id))),
      escalated: state.escalated.filter((id) => !handed.has(id) && (escalates === null || escalates.has(id) || this.away(id))),
      lastWakeAt: now,
      // A message that carried nothing has nothing to give back.
      underWay: carried.length === 0 ? [...this.underWay] : [...this.underWay, started],
    }
    return { wake, next }
  }
}
