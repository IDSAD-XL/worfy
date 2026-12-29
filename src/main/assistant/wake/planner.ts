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
//   BATCH_SPACING_MS, and longer once more than SEARCH_BREAKS_MAX groups in a row broke (pauseAfter); an answer to any
//   wake or message ends that. A new item does not wait with them.
// - A Session that broke for no cause outside its items (WakeEnd) may have broken on any of them: they go in groups of half
//   the size, one Session at a time, until one of them is alone; of groups of one size, the one with an urgent item first.
// - An item that broke a Session alone goes after those that did not, and waits by itself, longer each time (ownPause); in
//   the night it leaves the groups that wait for the morning a wake each.
// - An item that broke WAKE_TRIES_MAX Sessions alone goes once in TRY_AGAIN_MS at most, and only while half of the day's
//   wakes are left, so that one no Session can read leaves them to the others; the user hears of it once (WakeStuck).
// - An answer to a message of the user ends the own wait of one item, the one tried longest ago, not the rule of the half.
// - The first wake after the pause of an outside cause is a try: the daily limit does not hold it, and counts it by how
//   it ended: not when such a cause ended it again. So a night without a network leaves the wakes of the day.
// - A message of the user takes at once what a cause outside kept back, never an item a Session broke on.
import { z } from 'zod'
import type { LimitsState } from '../../../shared/agent/limits'
import { isUrgentStop, OPEN_STATES, type AttentionItem } from '../../../shared/assistant/attention'
import { ASSISTANT_DAILY_WAKE_LIMIT, nextLocalMidnight } from '../../../shared/assistant/budget'
import { inWorkHours, machineTimeZone, nextWorkHoursStart, workWindowStartOf, type WorkHours } from '../../../shared/assistant/schedule/work-hours'
import { limitsCheck } from '../../agent/limits-gate'
import { assistantWakeGate, type WakeVerdict } from '../budget/wake-gate'
import { dayOf } from '../core/attention-core'

/** How long a batch gathers items after the oldest of them came. Decided without the owner (ticket 06, result). */
export const BATCH_GATHER_MS = 15 * 60_000
/** The least time between a batch and the wake before it. Decided without the owner (ticket 06, result). */
export const BATCH_SPACING_MS = 60 * 60_000
/** How many Sessions may break on an item alone, an hour or two apart (ownPause), before it goes once in TRY_AGAIN_MS. Both decided without the owner (worfy-polish 519, result). */
export const WAKE_TRIES_MAX = 3
export const TRY_AGAIN_MS = 24 * 60 * 60_000
/**
 * How many groups in a row may break, an hour apart, before the pause of all grows: halving finds one bad item among 64 in
 * so many. Several bad ones may take more, and wait then: without an end to it, twenty bad items would take a day's wakes.
 */
export const SEARCH_BREAKS_MAX = 6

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

/** What the user is told once, until a Session answers again: the item that broke Session after Session, or null when many groups in a row broke. */
export interface WakeStuck {
  itemId: string | null
  /**
   * When it goes again, by the daily limit as it is now: `sooner`: once a day at most, and after an answer to a message of
   * the user too; `daily`: that answer changes nothing today, for the wakes are used; `never`: the limit has no half to
   * spare, so an item that broke three Sessions alone goes no more by itself.
   */
  next: 'sooner' | 'daily' | 'never'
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
  /** A try after an outside cause: counted once it ends, unless such a cause ended it. */
  uncounted: z.boolean(),
})
type WakeUnderWay = z.infer<typeof wakeUnderWaySchema>

const wakeTroubleSchema = z.object({
  /** When the last failure was, and before when no automatic wake takes the items of `again`, by the planner's clock. */
  at: z.number(),
  until: z.number(),
  /** The last failure was by an outside cause. */
  outside: z.boolean(),
  /** How many Sessions broke since one last answered, but for those with one item alone, which are on it. */
  broke: z.number().int().nonnegative(),
  /** The user was told of it (WakeStuck). */
  said: z.boolean(),
})

const wakeAgainSchema = z.object({
  /** How many Sessions it broke alone, and when it last did; null: it did not, or an answer to the user ended its wait. */
  tries: z.number().int().nonnegative(),
  at: z.number().nullable(),
  /** The most items that may go with a wake that carries it: half of those of the last Session that broke; null: any number. */
  most: z.number().int().positive().nullable(),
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
  /** The items that wait after a failure. */
  again: z.record(z.string(), wakeAgainSchema).optional(),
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

/** How long an item waits after the `tries`th Session it broke alone: the cause is its own, so the others do not wait with it. */
const ownPause = (tries: number): number => (tries < WAKE_TRIES_MAX ? BATCH_SPACING_MS * 2 ** (tries - 1) : TRY_AGAIN_MS)

/** How long all that broke wait after the `broke`th group in a row, once those are more than SEARCH_BREAKS_MAX. */
const pauseAfter = (broke: number): number => Math.min(BATCH_SPACING_MS * 2 ** Math.max(0, broke - WAKE_TRIES_MAX), TRY_AGAIN_MS)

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
      this.state = this.takenBack(wake, { why: 'worfy ended during it', cause: 'worfy', until: null }, options.now()).next
      // Its Session may have run.
      if (wake.uncounted) this.note(wake.id, wake.reason === 'urgent')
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
    const verdict = assistantWakeGate({ limits: this.options.limits(), urgent, wakesToday: uncounted ? 0 : this.options.ledger.automaticWakesToday(), limit: this.dailyLimit(), now })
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

  /** The wake that is due now, by the items alone: those no Session broke on together, then the largest group. */
  private due(items: readonly AttentionItem[], now: number): { reason: Exclude<WakeReason, 'user'>; carried: AttentionItem[] } | null {
    const hours = this.options.workHours()
    const { ready, escalated } = this.ready(items, now)
    const all = [...escalated, ...ready.filter((item) => !escalated.includes(item))]
    const most = (item: AttentionItem): number => this.mostWith(item.id)
    const urgent = (item: AttentionItem): boolean => this.urgent(item)
    const tries = (item: AttentionItem): number => this.state.again?.[item.id]?.tries ?? 0
    // What the one before it ends with says whether it goes at all.
    const halved = this.underWay.length > 0 ? [] : all.filter((item) => most(item) !== Number.POSITIVE_INFINITY).sort((a, b) => most(b) - most(a) || tries(a) - tries(b))
    const groups: AttentionItem[][] = []
    while (halved.length > 0) groups.push(halved.splice(0, Math.min(most(halved[0]!), halved.filter((item) => most(item) === most(halved[0]!)).length)))
    // Of two halves of one size the urgent one goes first; one that broke alone still goes after those that did not.
    const [size, rank] = [(group: AttentionItem[]): number => most(group[0]!), (group: AttentionItem[]): number => tries(group[0]!) * 2 - Number(group.some(urgent))]
    groups.sort((a, b) => size(b) - size(a) || b.length - a.length || rank(a) - rank(b))
    // The wakes of the day are the morning's only when work hours start before the count of the day starts anew.
    const kept = !inWorkHours(now, hours) && nextWorkHoursStart(now, hours) < nextLocalMidnight(now) ? groups.filter((group) => tries(group[0]!) === 0).length : null
    for (const [n, carried] of [all.filter((item) => most(item) === Number.POSITIVE_INFINITY), ...groups].entries()) {
      if (carried.length === 0) continue
      // An urgent one that broke alone tries at night too, but leaves each group that waits for the morning a wake.
      if (tries(carried[0]!) > 0 && kept !== null && this.wakesLeft() <= kept) continue
      if (carried.some(urgent)) return { reason: 'urgent', carried }
      if (!inWorkHours(now, hours)) continue
      if (this.morningDue(carried, now, hours)) return { reason: 'morning', carried }
      // A group waited for its batch already.
      if (n > 0 || now >= this.batchDueAt(carried, now)) return { reason: 'batch', carried }
    }
    return null
  }

  /** Whether it wakes at once, at any hour: a stop worfy saw happen, or an item the closed list did not help with. */
  private urgent(item: AttentionItem): boolean {
    return this.state.escalated.includes(item.id) || (isUrgentStop(item) && item.updatedAt >= this.state.since)
  }

  private mostWith(id: string): number {
    return this.state.again?.[id]?.most ?? Number.POSITIVE_INFINITY
  }

  /** Before when no automatic wake takes the item, after a failure. */
  private notBefore(id: string, now: number): number {
    const again = this.state.again?.[id]
    if (again === undefined) return Number.NEGATIVE_INFINITY
    const pause = this.state.trouble?.until ?? Number.NEGATIVE_INFINITY
    const spent = again.tries >= WAKE_TRIES_MAX && this.options.ledger.automaticWakesToday() >= this.shareOfBroken()
    return Math.max(pause, again.at === null ? Number.NEGATIVE_INFINITY : again.at + ownPause(again.tries), spent ? nextLocalMidnight(now) : Number.NEGATIVE_INFINITY)
  }

  /** The wakes of a day an item that broke WAKE_TRIES_MAX Sessions alone may be among: the later half is for the others. */
  private shareOfBroken(): number {
    return Math.floor(this.dailyLimit() / 2)
  }

  private dailyLimit(): number {
    return this.options.dailyWakeLimit?.() ?? ASSISTANT_DAILY_WAKE_LIMIT
  }

  private wakesLeft(): number {
    return this.dailyLimit() - this.options.ledger.automaticWakesToday()
  }

  /** What an automatic wake may take now: the pending items, and the escalated ones, but for those that wait after a failure. */
  private ready(items: readonly AttentionItem[], now: number): { ready: AttentionItem[]; escalated: AttentionItem[] } {
    const may = (item: AttentionItem): boolean => this.notBefore(item.id, now) <= now
    return {
      ready: this.pending(items).filter(may),
      escalated: this.visible(items.filter((item) => isOpen(item) && this.state.escalated.includes(item.id) && may(item))),
    }
  }

  private paused(now: number): boolean {
    return this.state.trouble !== undefined && now < this.state.trouble.until
  }

  /** The clock went back: a time noted ahead of it counts as `now` and is written so, or it would stay as far ahead at each look. */
  private rewind(now: number): void {
    const { since, lastWakeAt, pendingSince, trouble, again = {} } = this.state
    const times = [since, lastWakeAt, trouble?.at, ...Object.values(pendingSince), ...Object.values(again).map(({ at }) => at)]
    if (times.every((at) => (at ?? now) <= now)) return
    this.state = {
      ...this.state,
      since: Math.min(now, since),
      lastWakeAt: lastWakeAt === null ? null : Math.min(now, lastWakeAt),
      pendingSince: Object.fromEntries(Object.entries(pendingSince).map(([id, at]) => [id, Math.min(now, at)])),
      trouble: trouble === undefined || trouble.at <= now ? trouble : { ...trouble, at: now, until: now + trouble.until - trouble.at },
      again: Object.fromEntries(Object.entries(again).map(([id, each]) => [id, { ...each, at: each.at === null ? null : Math.min(now, each.at) }])),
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
   * A message of the user has its turn: the model wakes now, with what is pending; no gate, not counted. Never throws: the
   * message goes without the items when they cannot be read, and when the file cannot be written.
   */
  userMessage(): AssistantWake {
    const now = this.options.now()
    let items: readonly AttentionItem[] | null = null
    let carried: AttentionItem[] = []
    try {
      items = this.options.items()
      carried = this.pending(items).filter((item) => this.mostWith(item.id) === Number.POSITIVE_INFINITY)
    } catch (error) {
      this.log('[assistant] a message of the user goes without the items that wait: they could not be read', error)
    }
    const { wake, next } = this.handOver('user', now, items, carried, false)
    this.keep(next)
    return wake
  }

  /** The Session of the wake `id` ended: its items are told, or wait again. Never throws. Answers what the user is to be told of it. */
  settle(id: string, end: WakeEnd): WakeStuck | null {
    const wake = this.underWay.find((each) => each.id === id)
    if (wake === undefined) {
      // A message of the user that carried nothing: what kept the others back is over all the same.
      if (end.answered && this.state.trouble !== undefined) this.keep({ ...this.state, trouble: undefined })
      if (end.answered) this.bringForward()
      return null
    }
    const { next, stuck } = end.answered ? { next: this.told(wake), stuck: null } : this.takenBack(wake, end, this.options.now())
    this.keep(next)
    if (end.answered && wake.reason === 'user') this.bringForward()
    if (wake.uncounted && (end.answered || end.cause !== 'outside')) this.note(wake.id, wake.reason === 'urgent')
    return stuck
  }

  /** The user was answered: of the items that broke Sessions alone, the one tried longest ago waits no more. */
  private bringForward(): void {
    const { again = {}, escalated } = this.state
    const triedAt = (id: string): number | null => again[id]?.at ?? null
    if (Object.keys(again).every((id) => triedAt(id) === null)) return
    try {
      const items = this.options.items()
      const waiting = new Set([...this.pending(items), ...this.visible(items.filter((item) => isOpen(item) && escalated.includes(item.id)))])
      const [first] = [...waiting].filter((item) => triedAt(item.id) !== null).sort((a, b) => triedAt(a.id)! - triedAt(b.id)!)
      if (first !== undefined) this.keep({ ...this.state, again: { ...again, [first.id]: { ...again[first.id]!, at: null } } })
    } catch (error) {
      this.log('[assistant] no item that broke its Sessions goes sooner after the answer: the items could not be read', error)
    }
  }

  /** When the next wake may be due by the clock alone; null when only a new item can make one due. */
  nextCheckAt(): number | null {
    const now = this.options.now()
    const items = this.options.items()
    // Of those that wait to be told again: an urgent one wakes outside work hours too, a try goes past the daily limit.
    const retry = Math.min(...[...this.pending(items).map((item) => item.id), ...this.state.escalated].map((id) => this.notBefore(id, now)).filter((at) => at > now))
    if (this.held !== null) return Math.min(this.held.verdict.until, retry)
    if (this.due(items, now) !== null) return now
    const hours = this.options.workHours()
    // With the wakes of the day used nothing but a try goes before midnight.
    const first = this.wakesLeft() > 0 || this.state.trouble?.outside === true ? now : nextLocalMidnight(now)
    if (!inWorkHours(now, hours)) return Math.min(Math.max(nextWorkHoursStart(now, hours), first), retry)
    const together = this.ready(items, now).ready.filter((item) => this.mostWith(item.id) === Number.POSITIVE_INFINITY)
    const next = Math.min(together.length > 0 ? Math.max(this.batchDueAt(together, now), first) : Number.POSITIVE_INFINITY, retry)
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

  /** The state once `wake` ended without an answer: what it carried waits again from `now` on. */
  private takenBack(wake: WakeUnderWay, end: Omit<Extract<WakeEnd, { answered: false }>, 'answered'>, now: number): { next: WakeState; stuck: WakeStuck | null } {
    const { state } = this
    const ids = Object.keys(wake.items)
    const pendingSince = { ...state.pendingSince }
    for (const [id, { since }] of Object.entries(wake.items)) if (since !== null) pendingSince[id] = Math.min(since, pendingSince[id] ?? since)
    const back: WakeState = { ...state, pendingSince, escalated: [...new Set([...state.escalated, ...wake.escalated])], underWay: this.underWay.filter((each) => each !== wake) }
    const say = (rest: string): void => this.log(`[assistant] the wake ${wake.id} got no answer (${end.why}): ${ids.length} of its items wait again${rest}`)
    if (end.cause === 'worfy') {
      say('')
      return { next: back, stuck: null }
    }
    const again = { ...state.again }
    const said = state.trouble?.said ?? false
    let broke = state.trouble?.broke ?? 0
    let pause = BATCH_SPACING_MS
    let stuck: string | null | undefined
    if (end.cause === 'outside') for (const id of ids) again[id] ??= { tries: 0, at: null, most: null }
    else {
      // The words of the user may have broken it as well: it charges no item.
      const alone = ids.length === 1 && wake.reason !== 'user'
      // One known to break them says nothing of the others: they wait no longer for it.
      if (alone && (again[ids[0]!]?.tries ?? 0) >= WAKE_TRIES_MAX) {
        again[ids[0]!] = { ...again[ids[0]!]!, at: now }
        say(', that one for a day')
        return { next: { ...back, again, ...(state.trouble === undefined ? {} : { trouble: { ...state.trouble, outside: false } }) }, stuck: null }
      }
      if (!alone) broke += 1
      for (const id of ids) {
        const { tries, at } = again[id] ?? { tries: 0, at: null }
        again[id] = { tries: tries + (alone ? 1 : 0), at: alone ? now : at, most: Math.ceil(ids.length / 2) }
      }
      if (broke > SEARCH_BREAKS_MAX) pause = pauseAfter(broke)
      if (alone && again[ids[0]!]!.tries === WAKE_TRIES_MAX) stuck = ids[0]!
      else if (pause > BATCH_SPACING_MS) stuck = null
    }
    const tell = !said && stuck !== undefined
    // Refusals worfy knows of hold every wake by themselves (assistantWakeGate), and no longer than they last.
    const held = end.until !== null && !limitsCheck(this.options.limits(), 'on-demand', now).ok
    const until = held ? now : (end.until ?? now + pause)
    say(`, for an automatic wake ${held ? 'once the Limits let it go' : `not before ${new Date(until).toISOString()}`}`)
    return {
      next: { ...back, again, trouble: { at: now, until, outside: end.cause === 'outside', broke, said: said || tell } },
      stuck: tell ? { itemId: stuck!, next: this.nextTry(stuck!, wake.uncounted) } : null,
    }
  }

  /** WakeStuck.next of `itemId`; `uncounted`: the wake that broke on it is not in the ledger yet. */
  private nextTry(itemId: string | null, uncounted: boolean): WakeStuck['next'] {
    const share = this.shareOfBroken()
    if (share === 0) return 'never'
    return this.options.ledger.automaticWakesToday() + (uncounted ? 1 : 0) < (itemId === null ? this.dailyLimit() : share) ? 'sooner' : 'daily'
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
