// The message queue of a Session (ticket 19). A message the user sends while a turn runs does not
// go to Claude Code: it waits here, and the Session takes the next one after each turn's `result`.
// Interrupt holds the queue (`paused`): its messages stay, and go only when the user asks for them
// ("Send queued"). Only messages already in the queue are held: an empty queue is never held, so
// what the user queues after the held messages are sent or removed goes on its own again. The
// queue lives in main, so switching the window between the Canvas and the
// Session view never loses it; it does not outlive the Session, except that the Orchestrator's
// Session hands it to the Session that replaces it when Autopilot gives the Orchestrator back.
//
// A queued message keeps its attachments (ticket 20); the snapshot the windows get shows the
// message as Claude Code will get its text (messageText), without the bytes of its images.
import { randomUUID } from 'node:crypto'
import { messageText, type Attachment } from '../../shared/agent/attachments'
import type { QueuedMessage, QueueSnapshot } from '../../shared/agent/events'
import type { CarriedMasking } from './session/masking'

export type { QueuedMessage, QueueSnapshot }

/** A message in the queue, as it will be sent. */
export interface QueueEntry {
  id: string
  text: string
  attachments: readonly Attachment[]
  /** The input field's Masking choice (worfy-prompt-privacy ticket 06); `text` keeps the placeholders of Send as is. */
  masking?: CarriedMasking | undefined
  /** worfy's own message, not a person's (SendOptions.own). */
  own?: boolean | undefined
  /** The Autopilot run that sent it (SendOptions.run). */
  run?: string | undefined
  /** A person let it go with "Send queued": it goes as their message, whoever wrote it. */
  asked?: boolean | undefined
}

export class MessageQueue {
  private items: QueueEntry[] = []
  private held = false

  /** `onChange` gets every new state of the queue, as a copy. */
  constructor(private readonly onChange: (snapshot: QueueSnapshot) => void) {}

  get size(): number {
    return this.items.length
  }

  get paused(): boolean {
    return this.held
  }

  snapshot(): QueueSnapshot {
    return { items: this.items.map((item) => ({ id: item.id, text: messageText(item.text, item.attachments), ...(item.run === undefined ? {} : { run: item.run }) })), paused: this.held }
  }

  /** Puts a message at the end of the queue. */
  add(text: string, attachments: readonly Attachment[] = [], masking?: CarriedMasking, own = false, run?: string): QueuedMessage {
    const item: QueueEntry = { id: randomUUID(), text, attachments: [...attachments], ...(masking === undefined ? {} : { masking }), ...(own ? { own } : {}), ...(run === undefined ? {} : { run }) }
    this.items = [...this.items, item]
    this.changed()
    return { id: item.id, text: messageText(text, attachments) }
  }

  /** Takes a message out before it is sent; false when it is not (or no longer) in the queue. */
  remove(id: string): boolean {
    const rest = this.items.filter((item) => item.id !== id)
    if (rest.length === this.items.length) return false
    this.items = rest
    if (rest.length === 0) this.held = false
    this.changed()
    return true
  }

  /** The message take() gives next, left in the queue; none while the queue is held or empty. */
  get first(): QueueEntry | undefined {
    return this.held ? undefined : this.items[0]
  }

  /** The oldest message, taken out of the queue; nothing while the queue is held or empty. */
  take(): QueueEntry | undefined {
    if (this.held) return undefined
    const [first, ...rest] = this.items
    if (first === undefined) return undefined
    this.items = rest
    if (rest.length === 0) this.held = false
    this.changed()
    return first
  }

  /** Holds the messages in the queue: take() gives nothing until resume(). An empty queue is not held. */
  pause(): void {
    if (this.held || this.items.length === 0) return
    this.held = true
    this.changed()
  }

  /**
   * Takes every message out, with whether they were held: for a Session that replaces this one
   * (Autopilot hands the Orchestrator back, worfy-daily ticket 04). The queue is left empty.
   */
  takeAll(): { items: QueueEntry[]; paused: boolean } {
    const taken = { items: this.items, paused: this.held }
    if (this.items.length === 0) return taken
    this.items = []
    this.held = false
    this.changed()
    return taken
  }

  /** The entries in the queue now, for adopt(). */
  ids(): ReadonlySet<string> {
    return new Set(this.items.map((item) => item.id))
  }

  /** Puts messages taken from another queue (takeAll) before this one's, but behind its entries of `after`; held as they were there. */
  adopt(taken: { items: readonly QueueEntry[]; paused: boolean }, after: ReadonlySet<string> = new Set()): void {
    if (taken.items.length === 0) return
    const at = this.items.findLastIndex((item) => after.has(item.id)) + 1
    this.items = [...this.items.slice(0, at), ...taken.items, ...this.items.slice(at)]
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
