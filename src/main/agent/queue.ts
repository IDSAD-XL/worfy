// The message queue of a Session (ticket 19). A message the user sends while a turn runs does not
// go to Claude Code: it waits here, and the Session takes the next one after each turn's `result`.
// Interrupt holds the queue (`paused`): its messages stay, and go only when the user asks for them
// ("Send queued"). A crash, a restart of worfy and others hold it too: only an Interrupt marks it (`interrupted`), so that the
// list does not tell of one nobody made. Only messages already in the queue are held: an empty queue is never held, so
// what the user queues after the held messages are sent or removed goes on its own again. One message may
// stand in a held queue and not be held (QueueEntry.goes): it goes by itself, past the held ones. The
// queue lives in main, so switching the window between the Canvas and the
// Session view never loses it; it does not outlive the Session, except that the Orchestrator's
// Session hands it to the Session that replaces it when Autopilot gives the Orchestrator back.
//
// A queued message keeps its attachments (ticket 20); the snapshot the windows get shows the
// message as Claude Code will get its text (messageText), without the bytes of its images.
import { randomUUID } from 'node:crypto'
import { messageText, type Attachment } from '../../shared/agent/attachments'
import type { AgentEvent, QueuedMessage, QueueSnapshot } from '../../shared/agent/events'
import type { CarriedMasking } from './session/masking'

export type { QueuedMessage, QueueSnapshot }

/** Whose message it is, and what for. */
export interface MessageMarks {
  /** worfy's own message, not a person's (SendOptions.own). */
  own?: boolean | undefined
  /** The Autopilot run that sent it (SendOptions.run). */
  run?: string | undefined
  /** A person let it go with "Send queued": it goes as their message, whoever wrote it. */
  asked?: boolean | undefined
  /**
   * A person's, kept as theirs when it does not go, but one worfy sends beside the work the Session has: it waited in the
   * queue of before a restart (deliverRestart, continuity.ts), or asks to save docs/product (SendOptions.beside).
   */
  beside?: boolean | undefined
  /** It waited in the queue of before a restart: with `beside`, and a person's unless it is worfy's `own`. */
  waited?: boolean | undefined
  /** The version of the Update it is the word of (SendOptions.update). */
  update?: string | undefined
  /** The Epic whose Wave it is, of "Run wave" (SendOptions.wave). */
  wave?: string | undefined
  /** It is the text of "Process gate queue" (SendOptions.gateQueue). */
  gateQueue?: true | undefined
}

/** What the queue, the `prompt` event and the record of live Sessions say of a Wave, or a "Process gate queue", a person sent. */
export const waveMark = ({ wave, gateQueue }: Pick<MessageMarks, 'wave' | 'gateQueue'>): { wave?: string; gateQueue?: true } => ({ ...(wave === undefined ? {} : { wave }), ...(gateQueue === undefined ? {} : { gateQueue }) })

/** Those of `messages` a person sent, or let worfy keep for them: its own, and a run's, are about the conversation they went to. */
export const personsOf = <T extends MessageMarks>(messages: readonly T[]): T[] => messages.filter(({ own, run }) => own !== true && run === undefined)

/** What the `prompt` event says of a message beside its text: `own`, worfy goes on with the work the Session has, whose words they are (`waited`), and the Update it tells of. */
export type PromptMarks = Pick<Extract<AgentEvent, { type: 'prompt' }>, 'own' | 'waited' | 'update'>
export const promptMarks = ({ own, beside, waited, run, asked, update }: MessageMarks): PromptMarks =>
  (own === true || beside === true) && run === undefined && asked !== true ? { own: true, ...(waited === true && own !== true ? { waited: true as const } : {}), ...(update === undefined ? {} : { update }) } : {}

export interface QueuedMarks extends PromptMarks {
  id: string
  held: boolean
  /** A message of an Autopilot run, unless a person let it go with "Send queued". */
  run?: true | undefined
}

/** A message in the queue, as it will be sent. */
export interface QueueEntry extends MessageMarks {
  id: string
  text: string
  attachments: readonly Attachment[]
  /** The input field's Masking choice (worfy-prompt-privacy ticket 06); `text` keeps the placeholders of Send as is. */
  masking?: CarriedMasking | undefined
  /** Not held with the messages before it: written after them, when a message goes at once, it waits only for a report (Session.awaitsReport). */
  goes?: boolean | undefined
}

/** The messages of a queue that goes to another one: held or not, as in QueueSnapshot. */
export interface TakenQueue extends Pick<QueueSnapshot, 'paused' | 'interrupted'> {
  items: readonly QueueEntry[]
}

/** The mark of an Interrupt for a queue put together of `queues`: kept when one held any of them that brings messages. */
export const interruptIn = (queues: readonly (Pick<QueueSnapshot, 'interrupted'> & { items: readonly unknown[] })[]): Pick<QueueSnapshot, 'interrupted'> => (queues.some((queue) => queue.interrupted === true && queue.items.length > 0) ? { interrupted: true } : {})

export class MessageQueue {
  private items: QueueEntry[] = []
  private held = false
  /** Whether an Interrupt held it; false while it is not held. */
  private interrupted = false

  /** `onChange` gets every new state of the queue, as a copy. */
  constructor(private readonly onChange: (snapshot: QueueSnapshot) => void) {}

  get size(): number {
    return this.items.length
  }

  get paused(): boolean {
    return this.held
  }

  /** How many of its messages a person sent (personsOf). */
  get persons(): number {
    return personsOf(this.items).length
  }

  snapshot(): QueueSnapshot {
    return { items: this.items.map((item) => ({ id: item.id, text: messageText(item.text, item.attachments), ...(item.run === undefined ? {} : { run: item.run }), ...(item.own === true ? { own: true as const } : {}), ...waveMark(item) })), ...this.hold }
  }

  private get hold(): Pick<QueueSnapshot, 'paused' | 'interrupted'> {
    return { paused: this.held, ...(this.held && this.interrupted ? { interrupted: true } : {}) }
  }

  /** Each message, oldest first: whether it is held, whether a run sent it, and what its `prompt` event will say. */
  get marks(): QueuedMarks[] {
    const held = this.heldIds()
    return this.items.map((item) => ({ id: item.id, held: held.has(item.id), ...promptMarks(item), ...(item.run === undefined || item.asked === true ? {} : { run: true as const }) }))
  }

  /** Puts a message at the end of the queue. */
  add(text: string, attachments: readonly Attachment[] = [], masking?: CarriedMasking, marks: MessageMarks = {}, goes = false): QueuedMessage {
    const item: QueueEntry = { id: randomUUID(), text, attachments: [...attachments], ...(masking === undefined ? {} : { masking }), ...marks, ...(goes ? { goes } : {}) }
    this.items = [...this.items, item]
    this.changed()
    return { id: item.id, text: messageText(text, attachments) }
  }

  /** Takes a message out before it is sent; false when it is not (or no longer) in the queue. */
  remove(id: string): boolean {
    const rest = this.items.filter((item) => item.id !== id)
    if (rest.length === this.items.length) return false
    this.keep(rest)
    return true
  }

  /** The message take() gives next, left in the queue; none while every message is held, or there is none. */
  get first(): QueueEntry | undefined {
    return this.held ? this.items.find((item) => item.goes === true) : this.items[0]
  }

  /** The oldest message that is not held, taken out of the queue. */
  take(): QueueEntry | undefined {
    const first = this.first
    if (first !== undefined) this.keep(this.items.filter((item) => item !== first))
    return first
  }

  /** The queue is `rest` now, held only while a message in it is. */
  private keep(rest: QueueEntry[]): void {
    this.items = rest
    this.held = this.held && rest.some((item) => item.goes !== true)
    this.changed()
  }

  /** Holds every message in the queue: take() gives nothing until resume(). An empty queue is not held. `interrupted`: an Interrupt does. */
  pause(interrupted = false): void {
    if (this.items.length === 0) return
    const known = !interrupted || (this.held && this.interrupted)
    if (this.held && this.first === undefined && known) return
    this.interrupted = interrupted || (this.held && this.interrupted)
    this.held = true
    this.items = this.items.map((item) => ({ ...item, goes: false }))
    this.changed()
  }

  /**
   * Takes every message out, with whether they were held: for a Session that replaces this one
   * (Autopilot hands the Orchestrator back, worfy-daily ticket 04). The queue is left empty.
   */
  takeAll(): TakenQueue & { items: QueueEntry[] } {
    const taken = { items: this.items, ...this.hold }
    if (this.items.length === 0) return taken
    this.items = []
    this.held = false
    this.changed()
    return taken
  }

  /** The held entries, for adopt(). */
  heldIds(): ReadonlySet<string> {
    return new Set(this.held ? this.items.filter((item) => item.goes !== true).map((item) => item.id) : [])
  }

  /** Puts messages taken from another queue (takeAll) before this one's, but behind its entries of `after`; held as they were there, with all of this one's but those that go by themselves; none of them does. */
  adopt(taken: TakenQueue, after: ReadonlySet<string> = new Set()): void {
    if (taken.items.length === 0) return
    const at = this.items.findLastIndex((item) => after.has(item.id)) + 1
    this.items = [...this.items.slice(0, at), ...taken.items.map((item) => ({ ...item, goes: false })), ...this.items.slice(at)]
    this.interrupted = (this.held && this.interrupted) || (taken.paused && taken.interrupted === true)
    this.held = this.held || taken.paused
    this.changed()
  }

  /** "Send queued" of a person: the held messages go again, each as one they asked for. */
  resume(): void {
    if (!this.held) return
    this.held = false
    this.items = this.items.map((item) => ({ ...item, asked: true }))
    this.changed()
  }

  private changed(): void {
    this.onChange(this.snapshot())
  }
}
