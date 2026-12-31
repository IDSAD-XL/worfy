// Calls and events of worfy over the Link, typed and checked by the channels of worfy itself, src/shared/ipc. What carries them
// is a Wire: the Swift module on a phone, src/demo/ in a UI test, worfy's own client in the tests of Node. No React Native here.
import type { z } from 'zod'
import type { EventChannel, InvokeChannel } from '../../../src/shared/ipc/channels'

export type WireState = 'off' | 'connecting' | 'on' | 'failed'

/** A type, not an interface: Expo asks for one that has an index. */
export type WireEvents = {
  state(event: { state: WireState; why: string }): void
  /** An event of worfy by its channel, or a message of the Link itself as `msg.<name>`. */
  message(event: { channel: string; json: string }): void
}

export interface PairedComputer {
  name: string
  address: string
}

export interface Wire {
  /** The paired computer; null without one. */
  current(): Promise<PairedComputer | null>
  /** Pairs and keeps the link; the error says in words why not. */
  pair(address: string, code: string): Promise<void>
  /** Ends with the event `state`, `on` or `failed`: a computer that is off is no error of the call. */
  connect(): Promise<void>
  disconnect(): Promise<void>
  forget(): Promise<void>
  /** `input` and the answer are JSON; null for a channel that takes nothing. */
  invoke(channel: string, input: string | null): Promise<string>
  addListener<E extends keyof WireEvents>(name: E, heard: WireEvents[E]): { remove(): void }
}

/** The answer of worfy did not have the shape this app knows: the two are of different versions. */
export class ContractError extends Error {
  override readonly name = 'ContractError'
}

/** Expo puts "Calling the 'pair' function has failed → Caused by: " before the words of a Swift error. */
export const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('Caused by: ').at(-1) ?? ''

async function plain<T>(call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (error) {
    throw new Error(wordsOf(error), { cause: error })
  }
}

export function createTransport(wire: Wire) {
  return {
    current: () => wire.current(),
    pair: (address: string, code: string) => plain(wire.pair(address, code)),
    connect: () => wire.connect(),
    disconnect: () => wire.disconnect(),
    forget: () => wire.forget(),

    /** Asks worfy on `channel`: `call(linkPing, undefined)`. */
    async call<N extends string, I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<N, I, O>, input: z.input<I>): Promise<z.output<O>> {
      const given = channel.input.parse(input)
      const json = await plain(wire.invoke(channel.name, given === undefined ? null : JSON.stringify(given)))
      const value: unknown = JSON.parse(json)
      // A channel that answers nothing comes back as null: JSON has no undefined.
      const answer = channel.output.safeParse(value === null && channel.output.safeParse(undefined).success ? undefined : value)
      if (!answer.success) throw new ContractError(`worfy answered ${channel.name} in a form this app does not know`, { cause: answer.error })
      return answer.data
    },

    /** Hears the events of `channel`; one of another shape is left out. Returns what stops it. */
    on<N extends string, P extends z.ZodType>(channel: EventChannel<N, P>, heard: (payload: z.output<P>) => void): () => void {
      const listener = wire.addListener('message', (event) => {
        if (event.channel !== channel.name) return
        const payload = channel.payload.safeParse(JSON.parse(event.json))
        if (payload.success) heard(payload.data)
      })
      return () => listener.remove()
    },

    onState(heard: WireEvents['state']): () => void {
      const listener = wire.addListener('state', heard)
      return () => listener.remove()
    },
  }
}
export type Transport = ReturnType<typeof createTransport>
