// The attention core (worfy-assistant ticket 03; spec, the solution, layer 1, and implementation decisions, the attention core): events of every
// Project of this Machine become items, without a model. It is the bus of events main did not have: the sources
// (sources.ts) hand it their events, and it keeps
//
// - one item per event: a repeat — the same source, id and revision — gives nothing, after a restart too;
// - one item per subject per day: the events of one PR, Ticket, Session or Run in one local day are glued into it (each
//   scheduled run that needs a person is a subject of its own). A source may keep apart two things that both hold: a
//   request of a Session that still waits and the end of its turn (Glue, worfy-polish ticket 417);
// - «nothing happened»: a source names a condition («this Session ended its turn; nothing since») and when it is due;
//   when nothing came on the subject by then, the condition gives one item. The same condition never gives a second;
//   a changed one (a new revision) gives a new item and makes the open one of the old revision stale;
// - the items in the Project's data folder (store.ts), so they live through a restart; a source that reads its state
//   again at the start (the Tickets that wait, the PR inbox, the Autopilot journal) catches up on what came while worfy
//   was closed, and the keys taken drop what was there before. An item that takes no event for ATTENTION_KEEP_DAYS is
//   dropped with the keys of that time, so the file stays bounded; a state still true then (a Ticket that still waits)
//   comes back as a new item at the next read of its source.
//
// - a message of an outside source is one message wherever it lies: read again with another Project, or its time in another
//   form, it is a repeat, and a changed one stays where the first is (worfy-polish 533). One an earlier build kept under
//   another id goes on under that (formerId, worfy-polish 564);
// - a write the disk refused is tried again at the next tick, and at the next check of its source (rewrite).
//
// Input: events, the clock, the settings (the time zone of the day) and the Limits (as events of their source).
// Output: items. Waking the model is ticket 06. The duty of an item (ticket 07) is the one its event names, else
// the one `dutyOf` answers (src/main/assistant/duties/); the duties listen to the items taken (onItem).
import { OPEN_STATES, type AttentionEvent, type AttentionItem, type AttentionSource, type AttentionState, type AttentionSubject, type SourceMessage } from '../../../shared/assistant/attention'
import { SOURCE_CHECK_KINDS } from '../../../shared/assistant/schedule/settings'
import { siteOf, topicOf } from '../../../shared/assistant/source-items'
import type { AttentionCondition, AttentionFile, AttentionStore } from './store'

/**
 * How long an item that takes no event is kept, open or not, and the key of an event taken: 14 days, the period of the
 * events measurement of the proactive-runtime map (docs/product/proactive-runtime/). It bounds the file, and how far back
 * a source reads past events at the start (catchUpFrom). Decided without the owner (ticket 03, result section).
 */
export const ATTENTION_KEEP_DAYS = 14

const DAY_MS = 24 * 60 * 60_000

export interface AttentionSettings {
  /** The time zone the day of the gluing is counted in (an IANA name). */
  timeZone: string
}

/** A «nothing happened» condition as a source names it. */
export interface AttentionExpectation extends Omit<AttentionEvent, 'at'> {
  /** How long nothing may happen on the subject, from `from` (the clock's now when absent). */
  quietMs: number
  from?: number
  /**
   * The source sees that the condition holds but not since when, so `revision` is only the oldest state it sees: a
   * condition of this id that waits, or that raised an item nothing ended, stays as it is.
   */
  ongoing?: boolean
}

export interface AttentionCoreOptions {
  now: () => number
  store: AttentionStore
  /** Read at each event; the machine's time zone when absent. */
  settings?: () => AttentionSettings
  /** The Projects whose conditions tick() looks at, besides the Machine's own. */
  projects: () => readonly string[]
  /** Where a Project whose file failed in tick() is told of; console.warn when absent. */
  log?: (message: string, error: unknown) => void
  /** The duty of an event that names none; every item's duty is null when absent. */
  dutyOf?: (event: Omit<AttentionEvent, 'at'>) => string | null
}

/** Which of the subject's items of one day takes an event; without it, the first one does. */
export interface Glue {
  /** The item tells of the same kind of thing: it takes the event. */
  same(item: AttentionItem): boolean
  /** An event of another kind leaves the item alone: what it tells of still holds, or the person put it away. */
  apart(item: AttentionItem): boolean
}

/** What becomes of an open item: it stays, it closes, or it stays and tells of something else that still holds. */
export type Verdict = 'keep' | 'close' | Pick<AttentionEvent, 'kind' | 'revision' | 'text' | 'whole'>

export type AttentionListener = (scope: string | null, items: readonly AttentionItem[]) => void

const sameSubject = (a: AttentionSubject, b: AttentionSubject): boolean => a.kind === b.kind && a.id === b.id && a.run === b.run
const keyOf = (source: AttentionSource | 'condition', id: string, revision: string): string => `${source}\0${id}\0${revision}`
/** Two reads of one message tell its time alike to the second: a call may leave the fraction out. */
const SAME_TIME_MS = 1000

/**
 * Whether `file` took the message of `event` as it is: its id at its time, in whatever form of ISO 8601 (a build before
 * worfy-polish 533 kept the call's own). The id of a Slack message holds its time, so a time read otherwise changes nothing.
 */
function tookMessage(file: AttentionFile, event: AttentionEvent): boolean {
  if (file.seen[keyOf(event.source, event.id, event.revision)] !== undefined) return true
  const head = keyOf(event.source, event.id, '')
  const at = Date.parse(event.revision)
  return Object.keys(file.seen).some((key) => key.startsWith(head) && (event.source === 'slack' || Math.abs(Date.parse(key.slice(head.length)) - at) < SAME_TIME_MS))
}

/** Messages of one id on two sites are two messages: two Jira sites may each have an `OPS-7`. */
const glueOfMessage = (message: SourceMessage): Glue => {
  const same = (item: AttentionItem): boolean => item.message !== undefined && siteOf(item.message) === siteOf(message)
  return { same, apart: (item) => !same(item) }
}

/** What AttentionCore.messages() gives. */
export interface AttentionMessages {
  items: AttentionItem[]
  seen: Record<string, number>
}
const isMessage = (item: AttentionItem): boolean => item.message !== undefined
/** Whether `key` is that of an event of a source of messages (keyOf). */
const isMessageKey = (key: string): boolean => SOURCE_CHECK_KINDS.some((kind) => key.startsWith(`${kind}\0`))

/** The scope in the ids of its items:`<scope>|<subject>|…`. */
export const scopeName = (scope: string | null): string => scope ?? 'machine'
const isOpen = (item: AttentionItem): boolean => OPEN_STATES.includes(item.state)

const formats = new Map<string, Intl.DateTimeFormat>()
/** The local day of `at` in `timeZone`, `2026-10-25`: a day of 23 or 25 hours is one day too. */
export function dayOf(at: number, timeZone: string): string {
  let format = formats.get(timeZone)
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    formats.set(timeZone, format)
  }
  return format.format(at)
}

export class AttentionCore {
  private readonly scopes = new Map<string | null, AttentionFile>()
  private readonly listeners = new Set<AttentionListener>()
  private readonly takers = new Set<(item: AttentionItem) => void>()
  /** The scopes that failed at the last tick(), for one line in the log each. */
  private readonly failing = new Set<string | null>()
  /** How many batch() calls are running; while above 0, a changed scope is only marked in `dirty`. */
  private batching = 0
  private readonly dirty = new Set<string | null>()
  /** The scopes whose last write failed: what memory holds of them is not on the disk yet. */
  private readonly unwritten = new Set<string | null>()

  constructor(private readonly options: AttentionCoreOptions) {}

  /**
   * Runs `take` and writes each scope it changed once, at its end (a batch inside a batch: at the end of the outer
   * one); the listeners are told once per scope then. A source that hands over many events at once (the first read of
   * a Project's workflow) runs in a batch: the file is written once, not once per item (worfy-polish 151). Inside the
   * batch the core answers at once from memory, and each item still goes to the takers (onItem) as it is taken.
   * What `take` changed before it threw is written too; the throw goes on to the caller, and a write that fails then
   * is logged, so it does not hide the source's error.
   */
  batch<T>(take: () => T): T {
    this.batching += 1
    let result: T
    try {
      result = take()
    } catch (error) {
      this.batching -= 1
      if (this.batching === 0) {
        try {
          this.flush()
        } catch (writeError) {
          ;(this.options.log ?? ((message, cause) => console.warn(message, cause)))('[assistant] the attention core could not write a batch whose source failed', writeError)
        }
      }
      throw error
    }
    this.batching -= 1
    if (this.batching === 0) this.flush()
    return result
  }

  /** Writes every scope a batch changed; a scope whose write fails costs only itself, and the first failure is thrown after the rest. */
  private flush(): void {
    let failure: { error: unknown } | undefined
    for (const scope of [...this.dirty]) {
      this.dirty.delete(scope)
      const file = this.scopes.get(scope)
      if (file === undefined) continue
      try {
        this.write(scope, file)
      } catch (error) {
        failure ??= { error }
      }
    }
    if (failure !== undefined) throw failure.error
  }

  private timeZone(): string {
    return this.options.settings?.().timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }

  private load(scope: string | null): AttentionFile {
    let file = this.scopes.get(scope)
    if (file === undefined) {
      const saved = this.options.store.read(scope)
      file = saved ?? { since: this.options.now(), items: [], seen: {}, conditions: [] }
      this.scopes.set(scope, file)
      // Written at once (in a batch: at its end): `since` has to outlive a run that gave the scope no item.
      if (saved === undefined) {
        if (this.batching > 0) this.dirty.add(scope)
        else this.put(scope, file)
      }
    }
    return file
  }

  private save(scope: string | null, file: AttentionFile): void {
    if (this.batching > 0) this.dirty.add(scope)
    else this.write(scope, file)
  }

  private write(scope: string | null, file: AttentionFile): void {
    const oldest = this.options.now() - ATTENTION_KEEP_DAYS * DAY_MS
    file.items = file.items.filter((item) => item.updatedAt >= oldest)
    file.seen = Object.fromEntries(Object.entries(file.seen).filter(([, at]) => at >= oldest))
    this.put(scope, file)
    for (const listener of this.listeners) listener(scope, file.items)
  }

  private put(scope: string | null, file: AttentionFile): void {
    this.unwritten.add(scope)
    this.options.store.write(scope, file)
    this.unwritten.delete(scope)
  }

  /**
   * Writes again each scope that holds an item of `source` and whose last write failed; throws the first failure after the
   * rest. A check asks it before it says how far it read: what only memory holds is lost with a restart (worfy-polish 533).
   */
  rewrite(source: AttentionSource): void {
    this.batch(() => {
      for (const scope of this.unwritten) if (this.scopes.get(scope)?.items.some((item) => item.source === source) === true) this.dirty.add(scope)
    })
  }

  /** The Machine and every Project, `first` before them. */
  private everyScope(first: string | null): Set<string | null> {
    return new Set([first, null, ...this.options.projects()])
  }

  /** The file of `scope`; undefined when it cannot be read now, which tick() tells in the log. */
  private readable(scope: string | null): AttentionFile | undefined {
    try {
      return this.load(scope)
    } catch {
      return this.scopes.get(scope)
    }
  }

  /**
   * The event of an outside message in the scope its message lies in already, else in its own; null for a message taken
   * before. The call names the Project of a message anew at each read, so the message is looked for in every scope.
   */
  private placed(event: AttentionEvent, glue: Glue): AttentionEvent | null {
    let home: string | null | undefined
    for (const scope of this.everyScope(event.projectId)) {
      const file = this.readable(scope)
      if (file === undefined) continue
      if (tookMessage(file, event)) return null
      if (home === undefined && file.items.some((item) => sameSubject(item.subject, event.subject) && glue.same(item))) home = scope
    }
    return home === undefined ? event : { ...event, projectId: home }
  }

  /** The event under the id an earlier build gave its message, when an item of the message's own site has it. */
  private underFormerId(event: AttentionEvent, glue: Glue): AttentionEvent {
    const { formerId } = event
    if (formerId === undefined) return event
    const subject = { ...event.subject, id: formerId }
    const known = [...this.everyScope(event.projectId)].some((scope) => this.readable(scope)?.items.some((item) => sameSubject(item.subject, subject) && glue.same(item)) === true)
    return known ? { ...event, id: formerId, subject } : event
  }

  /**
   * A message is news of every other one of its topic (an issue, a thread): the snoozed ones take its revision, whose
   * change ends a snooze «until something changes» (../window/view.ts). Answers the scopes it changed.
   */
  private stir(event: AttentionEvent): (string | null)[] {
    const topic = event.message === undefined ? null : topicOf(event.message)
    if (topic === null) return []
    return [...this.everyScope(event.projectId)].filter((scope) => {
      const waiting = (this.readable(scope)?.items ?? []).filter((item) => item.state === 'snoozed' && item.source === event.source && item.message !== undefined && topicOf(item.message) === topic)
      for (const item of waiting) item.revision = event.revision
      return waiting.length > 0
    })
  }

  /** The items of a Project (null: of the Machine), oldest first. */
  items(scope: string | null): readonly AttentionItem[] {
    return [...this.load(scope).items]
  }

  /**
   * The messages of outside sources of no Project, which belong to the Assistant and go with it to the other Machine of a
   * pair (worfy-assistant-home ticket 05), and the keys of all messages taken here: a read there that goes over the same time
   * brings none of them anew. Those of the Projects `but` stay.
   */
  messages(but: (projectId: string) => boolean = () => false): AttentionMessages {
    const items = structuredClone(this.load(null).items.filter(isMessage))
    const seen: Record<string, number> = {}
    for (const scope of this.everyScope(null)) {
      if (scope !== null && but(scope)) continue
      for (const [key, at] of Object.entries(this.readable(scope)?.seen ?? {})) if (isMessageKey(key)) seen[key] = Math.max(at, seen[key] ?? 0)
    }
    return { items, seen }
  }

  /** Puts `messages` in place of those of no Project here. */
  takeMessages({ items, seen }: AttentionMessages): void {
    const file = this.load(null)
    file.items = [...file.items.filter((item) => !isMessage(item)), ...structuredClone(items)]
    file.seen = { ...file.seen, ...seen }
    this.save(null, file)
  }

  /** The messages of no Project went with the Assistant: none is left here that could come back a second time. Their keys stay. */
  dropMessages(): void {
    const file = this.load(null)
    const rest = file.items.filter((item) => !isMessage(item))
    if (rest.length === file.items.length) return
    file.items = rest
    this.save(null, file)
  }

  /**
   * From when a source that reads past events back (the Autopilot journal) takes them: since the core first kept the
   * scope, and no further back than ATTENTION_KEEP_DAYS, whose keys are gone.
   */
  catchUpFrom(scope: string | null): number {
    return Math.max(this.load(scope).since, this.options.now() - ATTENTION_KEEP_DAYS * DAY_MS)
  }

  subscribe(listener: AttentionListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Called with the item each event taken made or was glued into, and with each item a «nothing happened» condition raised; not with a repeat. */
  onItem(listener: (item: AttentionItem) => void): () => void {
    this.takers.add(listener)
    return () => this.takers.delete(listener)
  }

  /** Takes one event: a new item, the item it was glued into (`glue` says which), or null for a repeat. */
  ingest(given: AttentionEvent, givenGlue?: Glue): AttentionItem | null {
    const glue = givenGlue ?? (given.message === undefined ? undefined : glueOfMessage(given.message))
    const event = given.message === undefined || glue === undefined ? given : this.placed(this.underFormerId(given, glue), glue)
    if (event === null) return null
    // The other scopes a message stirs are written before it is taken: were one refused after it, the message would be a
    // repeat after a restart, and the snooze it ends would never end.
    for (const scope of this.stir(event)) if (scope !== event.projectId) this.save(scope, this.load(scope))
    const file = this.load(event.projectId)
    const key = keyOf(event.source, event.id, event.revision)
    if (file.seen[key] !== undefined) return null
    const now = this.options.now()
    const at = event.at ?? now
    file.seen[key] = now
    // Something happened on the subject: its pending condition ends, and an open «nothing happened» item is stale.
    this.endConditions(file, event.subject)
    for (const item of file.items) if (item.condition !== undefined && isOpen(item) && sameSubject(item.subject, event.subject)) item.state = 'stale'
    const day = dayOf(at, this.timeZone())
    const today = file.items.filter((item) => item.condition === undefined && sameSubject(item.subject, event.subject) && dayOf(item.startedAt, this.timeZone()) === day)
    const glued = glue === undefined ? today[0] : (today.find((item) => glue.same(item)) ?? today.find((item) => !glue.apart(item)))
    let item: AttentionItem
    if (glued !== undefined) {
      Object.assign(glued, {
        source: event.source,
        kind: event.kind,
        text: event.text,
        revision: event.revision,
        updatedAt: now,
        lastAt: Math.max(glued.lastAt ?? glued.startedAt, at),
        events: glued.events + 1,
        duty: this.dutyOf(event),
      })
      if (event.pr !== undefined) glued.pr = event.pr
      if (event.message !== undefined) glued.message = event.message
      // The reason belongs to the latest event: a stop gives it, any later line of the Run takes it away.
      if (event.stopReason !== undefined) glued.stopReason = event.stopReason
      else delete glued.stopReason
      if (event.whole !== undefined) glued.whole = event.whole
      else delete glued.whole
      // A dismissed or snoozed item stays so; a seen, closed or stale one asks again, and the why of a close goes with it.
      if (glued.state === 'seen' || glued.state === 'closed' || glued.state === 'stale') {
        glued.state = 'new'
        delete glued.closedBy
        delete glued.closedWhy
      }
      item = glued
    } else {
      item = { ...this.fresh(event, at, now), events: 1, ...(event.message === undefined ? {} : { message: event.message }) }
      file.items.push(item)
    }
    // Inside a batch the takers run before the file is written; outside one also when the write failed, since the event is
    // no news to them once the file is written again. If no write ever succeeds, the event's key is not on disk, and after
    // a restart the event is taken again and handed to the takers again. That is safe while every taker is
    // idempotent: the only one, a Project's rules (duties/app.ts), names a condition by the rule, subject and
    // revision, and expect() replaces a condition of the same id and never re-arms a raised one.
    try {
      this.save(event.projectId, file)
    } finally {
      for (const taker of this.takers) taker(item)
    }
    return item
  }

  /**
   * The cause of the subject's open items went away (a person answered, the Ticket no longer waits): they close, but for
   * those `verdict` keeps, and its pending conditions end.
   */
  resolve(scope: string | null, subject: AttentionSubject, verdict?: (item: AttentionItem) => Verdict): void {
    const file = this.load(scope)
    const ended = this.endConditions(file, subject)
    if (this.judge(file, subject, verdict) || ended) this.save(scope, file)
  }

  /** One thing about the subject went away by itself: its open items as `verdict` says; the pending conditions stay. */
  review(scope: string | null, subject: AttentionSubject, verdict: (item: AttentionItem) => Verdict): void {
    const file = this.load(scope)
    if (this.judge(file, subject, verdict)) this.save(scope, file)
  }

  /**
   * What the subject waited for is over in its source — a PR no whole search of the PR inbox finds (merged, closed, or
   * missed by that one search; worfy-polish 172), a PR that left the groups that need the user, a check that passes, a
   * Limits window that allows work (worfy-polish 446): its open items close as in resolve(), and the source's keys of it —
   * those whose event id starts with `idPrefix` — are dropped, so the same event, seen again, opens the item again. An
   * item the person dismissed takes that event and stays so, as after any event of its day (ingest).
   */
  resolveGone(scope: string | null, subject: AttentionSubject, source: AttentionSource, idPrefix: string): void {
    const file = this.load(scope)
    const ended = this.endConditions(file, subject)
    let changed = this.judge(file, subject) || ended
    const head = `${source}\0${idPrefix}`
    for (const key of Object.keys(file.seen)) {
      if (!key.startsWith(head)) continue
      delete file.seen[key]
      changed = true
    }
    if (changed) this.save(scope, file)
  }

  /** Names a «nothing happened» condition; one already raised with this revision is not armed again. */
  expect(expectation: AttentionExpectation): void {
    const { quietMs, from, ongoing = false, ...condition } = expectation
    const file = this.load(condition.projectId)
    const raised = file.items.filter((item) => item.condition === condition.id)
    const stands = (item: AttentionItem): boolean => isOpen(item) || (item.state === 'dismissed' && item.over !== true)
    if (ongoing && (file.conditions.some((each) => each.id === condition.id) || raised.some(stands))) return
    if (file.seen[keyOf('condition', condition.id, condition.revision)] !== undefined) return
    // It holds anew: what a dismissed item told of is over.
    for (const item of raised) if (item.state === 'dismissed') item.over = true
    const next: AttentionCondition = { ...condition, dueAt: (from ?? this.options.now()) + quietMs }
    file.conditions = [...file.conditions.filter((each) => each.id !== condition.id), next]
    this.save(condition.projectId, file)
  }

  /** Drops the pending «nothing happened» condition `id` of `scope`; the items it already raised stay as they are. */
  disarm(scope: string | null, id: string): void {
    const file = this.load(scope)
    const pending = file.conditions.filter((each) => each.id !== id)
    if (pending.length === file.conditions.length) return
    file.conditions = pending
    this.save(scope, file)
  }

  /** Raises the conditions that are due: after a sleep of the Mac or a restart, each gives its one item. */
  tick(): void {
    const now = this.options.now()
    for (const scope of [null, ...this.options.projects()]) {
      // One scope whose file fails (no permission, a full disk) costs only its own conditions.
      try {
        this.raise(scope, now)
        if (this.unwritten.has(scope)) this.write(scope, this.load(scope))
        this.failing.delete(scope)
      } catch (error) {
        if (this.failing.has(scope)) continue
        this.failing.add(scope)
        ;(this.options.log ?? ((message, cause) => console.warn(message, cause)))(`[assistant] the attention core could not look at the conditions of ${scope ?? 'the Machine'}`, error)
      }
    }
  }

  private raise(scope: string | null, now: number): void {
    const file = this.load(scope)
    const due = file.conditions.filter((condition) => condition.dueAt <= now)
    if (due.length === 0) return
    file.conditions = file.conditions.filter((condition) => condition.dueAt > now)
    const raised: AttentionItem[] = []
    for (const condition of due) {
      file.seen[keyOf('condition', condition.id, condition.revision)] = now
      for (const item of file.items) if (item.condition === condition.id && isOpen(item)) item.state = 'stale'
      const item: AttentionItem = { ...this.fresh(condition, condition.dueAt, now), events: 1, condition: condition.id }
      file.items.push(item)
      raised.push(item)
    }
    // After the save, also a failed one: a listener may name a condition of its own (a rule of a Project), which writes the file again.
    try {
      this.save(scope, file)
    } finally {
      for (const item of raised) for (const taker of this.takers) taker(item)
    }
  }

  /**
   * The Assistant closed an open item it read was done (worfy-polish 172, `item_close` of worfy-app): `closed`, with who
   * and why in the item. Answers the item, or null when `scope` has no open item `id`. A new event of its subject opens
   * it again, as after any close.
   */
  close(scope: string | null, id: string, by: { by: 'assistant'; why: string }): AttentionItem | null {
    const file = this.load(scope)
    const item = file.items.find((each) => each.id === id)
    if (item === undefined || !isOpen(item)) return null
    Object.assign(item, { state: 'closed', closedBy: by.by, closedWhy: by.why })
    this.save(scope, file)
    return { ...item }
  }

  /** Changes the state of an item (the user saw, snoozed or dismissed it). */
  mark(scope: string | null, id: string, state: AttentionState): void {
    const file = this.load(scope)
    const item = file.items.find((each) => each.id === id)
    if (item === undefined || item.state === state) return
    item.state = state
    this.save(scope, file)
  }

  private dutyOf(event: Omit<AttentionEvent, 'at'>): string | null {
    return event.duty ?? this.options.dutyOf?.(event) ?? null
  }

  private fresh(event: Omit<AttentionEvent, 'at'>, at: number, now: number): Omit<AttentionItem, 'events'> {
    const id = [scopeName(event.projectId), event.subject.kind, event.subject.id, event.kind, at].join('|')
    return {
      id,
      source: event.source,
      projectId: event.projectId,
      subject: event.subject,
      kind: event.kind,
      text: event.text,
      ...(event.whole === undefined ? {} : { whole: event.whole }),
      startedAt: at,
      lastAt: at,
      updatedAt: now,
      revision: event.revision,
      state: 'new',
      duty: this.dutyOf(event),
      ...(event.pr === undefined ? {} : { pr: event.pr }),
      ...(event.stopReason === undefined ? {} : { stopReason: event.stopReason }),
    }
  }

  /** Ends the subject's conditions, pending or told of by an item the person dismissed; answers whether there was one. */
  private endConditions(file: AttentionFile, subject: AttentionSubject): boolean {
    const pending = file.conditions.filter((condition) => !sameSubject(condition.subject, subject))
    const told = file.items.filter((item) => item.condition !== undefined && item.state === 'dismissed' && item.over !== true && sameSubject(item.subject, subject))
    const ended = pending.length !== file.conditions.length || told.length > 0
    file.conditions = pending
    for (const item of told) item.over = true
    return ended
  }

  /** Does with each open item of the subject what `verdict` says; closes it without one. Answers whether any changed. */
  private judge(file: AttentionFile, subject: AttentionSubject, verdict: (item: AttentionItem) => Verdict = () => 'close'): boolean {
    let changed = false
    for (const item of file.items) {
      if (!isOpen(item) || !sameSubject(item.subject, subject)) continue
      const next = verdict(item)
      if (next === 'keep') continue
      changed = true
      if (next === 'close') {
        item.state = 'closed'
        continue
      }
      // No news of the subject: the state stays, and so does the revision of a snoozed item, whose change ends a snooze
      // «until it changes» (../window/view.ts).
      Object.assign(item, { kind: next.kind, text: next.text }, item.state === 'snoozed' ? {} : { revision: next.revision })
      if (next.whole === undefined) delete item.whole
      else item.whole = next.whole
    }
    return changed
  }
}
