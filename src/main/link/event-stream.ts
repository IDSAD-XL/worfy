// The events of one LinkPeer to its Linked machine, over one connection after another (worfy-polish
// ticket 190). What a window of the Linked machine subscribed to here is tied to the peer's clients
// (ipc-adapter.ts), and those went with the connection: a connection that broke off and came back a
// second later made every window that shows this Machine load again.
//
// Now the peer outlives its connection for CONTINUE_WITHIN_MS (service.ts, LinkSide). Its events are
// numbered, and the last KEPT_EVENTS_BYTES of them are kept, sent or not: what was on its way when
// the connection broke off is lost with it. The Linked machine asks over its next connection to go on
// after the last event it got (CONTINUE_CALL), and gets the rest. When it cannot — too late, too
// many events, another process, another access level — it is told so, and its windows load again.
// It does not ask when the drop left one of its writes without an answer (remote-calls.ts).
//
// Compatibility. `hello` names the stream of its connection; a build before this ticket names none,
// is asked for none, and its clients go with their connection. It drops the two fields an event
// carries (`s`, the stream, and `n`, the number), and gets no CONTINUE_CALL.
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { EventMark, LinkConnection } from './connection'

/**
 * How long a drop may last for the windows to go on. Longer than the dials a drop leads to: the first
 * comes after 1 s, the second 2 s later (connections.ts), and each step of one may take a few seconds
 * on a loaded machine. Short enough that a Machine that has really gone keeps no Terminal, Project or
 * watcher open here for long.
 */
export const CONTINUE_WITHIN_MS = 10_000

/** How much of the last events a peer keeps, in bytes of their frames. */
export const KEPT_EVENTS_BYTES = 4 * 1024 * 1024

/**
 * The call, answered by the link service itself and not by an IPC handler: "go on with `stream` over
 * this connection; `received` is the number of the last event I got". Answers whether it does.
 */
export const CONTINUE_CALL = 'link.continue'
export const continueInputSchema = z.object({ stream: z.string().min(1).max(100), received: z.number().int().nonnegative() })

const newId = (): string => randomBytes(9).toString('base64url')

export class EventStream {
  private current = newId()
  private last = 0
  private kept: { n: number; text: string; bytes: number }[] = []
  private keptBytes = 0

  constructor(private connection: LinkConnection) {}

  /** The name of the stream, as `hello` says it and every event carries it. */
  get id(): string {
    return this.current
  }

  /** The connection the stream goes over now. */
  get over(): LinkConnection {
    return this.connection
  }

  event(channel: string, payload: unknown): void {
    this.connection.event(channel, payload, this.mark())
  }

  deliver(channel: string, payload: unknown, out: () => void): boolean {
    return this.connection.deliver(channel, payload, out, this.mark())
  }

  /** Whether everything after event `received` is still here. */
  canContinue(received: number): boolean {
    return received <= this.last && received >= (this.kept[0]?.n ?? this.last + 1) - 1
  }

  /** The stream goes over `connection` from now on, beginning with the events after `received`. */
  moveTo(connection: LinkConnection, received: number): void {
    this.connection = connection
    for (const event of this.kept) if (event.n > received) connection.sendText(event.text)
  }

  /** A new stream, whose name the other side does not know yet: nobody goes on with the old one. The numbers go on. */
  restart(): void {
    this.current = newId()
    this.kept = []
    this.keptBytes = 0
  }

  private mark(): EventMark {
    const n = this.last + 1
    return {
      s: this.current,
      n,
      keep: (text, bytes) => {
        this.last = n
        this.kept.push({ n, text, bytes })
        this.keptBytes += bytes
        while (this.keptBytes > KEPT_EVENTS_BYTES) this.keptBytes -= this.kept.shift()?.bytes ?? this.keptBytes
      },
    }
  }
}
