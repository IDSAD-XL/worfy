// The sockets of the Link by their numbers: who opened one gets what comes over it, in order, and nothing of another.
import type { Opened, Wire, WireEvents } from './wire'

export interface Heard {
  message(text: string): void
  /** The other side is there: a pong, or a part of a long message. */
  sign(part: boolean): void
  /** Once, also after a close of our own. */
  closed(code: number | null, why: string): void
}

export interface Socket {
  readonly opened: Promise<Opened>
  /** What came before this is told at once: a computer speaks first, and the news of the opening may take longer. */
  listen(heard: Heard): void
  send(text: string): void
  ping(): void
  /** Also ends an opening that is not over. */
  close(code?: number, reason?: string): void
}

export type Dial = (to: { address: string; path: string; within: number; computer: string | null }) => Socket

/** LINK_PROTOCOL_VERSION of worfy (src/main/link/messages.ts); test/links.test.ts holds the two together. */
export const PROTOCOL = 3
export const PAIR_PATH = '/link/pair'
export const CONNECT_PATH = '/link/connect'

export function createDial(wire: Wire): Dial {
  const open = new Map<number, (tell: (heard: Heard) => void) => void>()
  let next = 1
  const pass = <E extends 'message' | 'part' | 'pong' | 'closed'>(name: E, act: (heard: Heard, event: Parameters<WireEvents[E]>[0]) => void): void => {
    wire.addListener(name, ((event: Parameters<WireEvents[E]>[0]) => open.get(event.socket)?.((heard) => act(heard, event))) as WireEvents[E])
  }
  pass('message', (heard, { text }) => heard.message(text))
  pass('part', (heard) => heard.sign(true))
  pass('pong', (heard) => heard.sign(false))
  pass('closed', (heard, { code, why }) => heard.closed(code, why))

  return ({ address, path, within, computer }) => {
    const socket = next++
    let heard: Heard | null = null
    const early: ((heard: Heard) => void)[] = []
    open.set(socket, (tell) => (heard === null ? early.push(tell) : tell(heard)))
    const opened = wire.open(socket, { address, path, protocol: PROTOCOL, within, computer }).catch((error: unknown): Opened => ({ how: 'unreachable', why: wordsOf(error) }))
    void opened.then(({ how }) => {
      if (how !== 'open') open.delete(socket)
    })
    return {
      opened,
      listen(to) {
        // The number is free once its end is told.
        heard = {
          ...to,
          closed: (code, why) => {
            open.delete(socket)
            to.closed(code, why)
          },
        }
        for (const tell of early.splice(0)) tell(heard)
      },
      send: (text) => wire.send(socket, text),
      ping: () => wire.ping(socket),
      close: (code = 1000, reason = '') => wire.close(socket, code, reason),
    }
  }
}

/** Expo puts "Calling the 'open' function has failed -> Caused by: " before the words of a Swift error. */
export const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('Caused by: ').at(-1) ?? ''

/** iOS stops the timers of an app that is not in front, and lets them all go off when it is back. */
const ASLEEP_MS = 2_000

/** A timer that a stay in the background does not use up: one that goes off much too late begins again. Returns what stops it. */
export function alarm(wait: number, act: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const set = (): void => {
    const due = Date.now() + wait
    timer = setTimeout(() => (Date.now() - due > ASLEEP_MS ? set() : act()), wait)
  }
  set()
  return () => clearTimeout(timer)
}
