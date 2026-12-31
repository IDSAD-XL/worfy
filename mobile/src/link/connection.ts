// One open connection to a linked computer: the frames of worfy (frameSchema of src/main/link/messages.ts), the calls that wait
// for an answer, and the sign of life. It ends as a whole only when the computer is silent; a call without an answer fails alone.
import { z } from 'zod'
import { jsonOf } from './pairing'
import { alarm, type Socket } from './sockets'

const result = z.union([z.object({ ok: z.literal(true), value: z.unknown().optional() }), z.object({ ok: z.literal(false), error: z.string() })])
export type Result = z.output<typeof result>
const frameSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('msg'), name: z.string(), payload: z.unknown().optional() }),
  z.object({ t: z.literal('call'), id: z.number(), channel: z.string() }),
  z.object({ t: z.literal('result'), id: z.number(), result }),
  z.object({ t: z.literal('event'), channel: z.string(), payload: z.unknown().optional(), s: z.string().optional(), n: z.number().optional() }),
])
export interface Told {
  channel: string
  payload?: unknown
  /** The stream of the event and its number there (src/main/link/event-stream.ts). */
  s?: string | undefined
  n?: number | undefined
}

/** How long the phone waits for a computer, in ms. A test takes shorter ones. */
export interface Waits {
  /** For a socket to open, and then for the first word of the computer. */
  open: number
  /** For each answer while they pair, as worfy does. */
  step: number
  /** For the answer to a call. */
  answer: number
  /** Between two pings, and for a sign of life after one. */
  pause: number
  pong: number
  /** For the sign of life when the app comes back to the front, or into another network. */
  front: number
  /** Within it a connection that broke off is gone on with; CONTINUE_WITHIN_MS of worfy. */
  short: number
  /** The first pause between two tries, and the longest. */
  retry: number
  longest: number
  /** For the computer to let go of a phone that forgets it. */
  forget: number
}
export const WAITS: Waits = { open: 10_000, step: 15_000, answer: 30_000, pause: 20_000, pong: 10_000, front: 4_000, short: 10_000, retry: 1_000, longest: 30_000, forget: 2_000 }

/** The call went out and no answer came: nobody knows whether the computer did it. `ended`: its connection is gone. */
export class Unanswered extends Error {
  override readonly name = 'Unanswered'
  constructor(
    message: string,
    readonly ended: boolean,
  ) {
    super(message)
  }
}

export class Connection {
  private readonly calls = new Map<number, { done: (result: Result) => void; fail: (error: Error) => void; stop: () => void }>()
  private next = 1
  private over = false
  private stopWatch = (): void => undefined
  /** When the computer gave the last sign of life. */
  heardAt = Date.now()
  /** When the last part of a long message came or went: while one is on its way, no call is late. */
  private partAt = 0

  constructor(
    private readonly socket: Socket,
    private readonly waits: Waits,
    /** `silent`: the phone waited for a sign of life, and none came. */
    private readonly on: { message(name: string, payload: unknown): void; event(event: Told): void; ended(code: number | null, why: string, silent: boolean): void },
  ) {
    this.rest()
  }

  /** After this it hears; before it, it may speak. */
  listen(): void {
    this.socket.listen({
      message: (text) => this.take(text),
      sign: (part) => {
        this.heardAt = Date.now()
        if (part) this.partAt = this.heardAt
      },
      closed: (code, why) => this.finish(code, why),
    })
  }

  say(name: string, payload: unknown): void {
    this.send({ t: 'msg', name, payload })
  }

  call(channel: string, input: unknown, answer = this.waits.answer): Promise<Result> {
    if (this.over) return Promise.reject(new Unanswered('The connection is closed', true))
    const id = this.next++
    return new Promise((done, fail) => {
      const wait = (ms: number): (() => void) =>
        alarm(ms, () => {
          const left = this.partAt + answer - Date.now()
          const call = this.calls.get(id)
          if (call === undefined) return
          if (left > 0) call.stop = wait(left)
          else {
            this.calls.delete(id)
            fail(new Unanswered(`The computer did not answer in ${answer / 1000} s`, false))
          }
        })
      this.calls.set(id, { done, fail, stop: wait(answer) })
      this.send({ t: 'call', id, channel, input })
    })
  }

  /** Asks for a sign of life now; without one in `within` the connection ends. */
  check(within: number): void {
    if (this.over) return
    this.stopWatch()
    const asked = Date.now()
    this.socket.ping()
    this.stopWatch = alarm(within, () => {
      if (this.heardAt >= asked) this.rest()
      else this.end(1001, 'The computer does not answer any more', true)
    })
  }

  /** Ends it from this side. */
  end(code: number, why: string, silent = false): void {
    if (this.over) return
    // In this order: the socket may tell of its end at once, and the reason is the one given here.
    this.finish(null, why, silent)
    this.socket.close(code)
  }

  private rest(): void {
    this.stopWatch = alarm(this.waits.pause, () => this.check(this.waits.pong))
  }

  private send(frame: object): void {
    this.socket.send(JSON.stringify(frame))
  }

  private take(text: string): void {
    if (this.over) return
    this.heardAt = Date.now()
    const json = jsonOf(text)
    if (json === undefined) return this.end(1002, 'The computer sent something this app cannot read')
    const frame = frameSchema.safeParse(json)
    // A kind of frame a later worfy may have.
    if (!frame.success) return
    switch (frame.data.t) {
      case 'msg':
        return this.on.message(frame.data.name, frame.data.payload)
      case 'event':
        return this.on.event(frame.data)
      case 'call':
        return this.send({ t: 'result', id: frame.data.id, result: { ok: false, error: 'a phone answers no calls' } })
      case 'result': {
        const call = this.calls.get(frame.data.id)
        this.calls.delete(frame.data.id)
        call?.stop()
        return call?.done(frame.data.result)
      }
    }
  }

  private finish(code: number | null, why: string, silent = false): void {
    if (this.over) return
    this.over = true
    this.stopWatch()
    const open = [...this.calls.values()]
    this.calls.clear()
    for (const call of open) {
      call.stop()
      call.fail(new Unanswered(why, true))
    }
    this.on.ended(code, why, silent)
  }
}
