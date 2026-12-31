// Calls and events of worfy over the Link, typed and checked by the channels of worfy itself, src/shared/ipc. No React Native here.
import type { z } from 'zod'
import { type EventChannel, type InvokeChannel, shownReason } from '../../../src/shared/ipc/channels'
import type { Computers } from './computers'
import { Unanswered } from './connection'

/** The answer of worfy did not have the shape this app knows: the two are of different versions. */
export class ContractError extends Error {
  override readonly name = 'ContractError'
}

/** The connection broke off, or no answer came, after a call that changes something: it may have been done. */
export class MaybeDone extends Error {
  override readonly name = 'MaybeDone'
}

/** The computer answered that it does not do it, and why. */
export class Refused extends Error {
  override readonly name = 'Refused'
}

export type Transport = ReturnType<typeof createTransport>

export function createTransport(computers: Pick<Computers, 'call' | 'hear'>) {
  return {
    /** Asks computer `id` on `channel`: `call(id, linkPing, undefined)`. */
    async call<N extends string, I extends z.ZodType, O extends z.ZodType>(id: string, channel: InvokeChannel<N, I, O>, input: z.input<I>): Promise<z.output<O>> {
      const given = channel.input.parse(input)
      const writes = channel.use === 'write'
      const result = await computers.call(id, channel.name, given, !writes).catch((error: unknown) => {
        if (writes && error instanceof Unanswered) throw new MaybeDone('No answer came. It may have been sent: check on the computer or in the chat', { cause: error })
        throw error
      })
      if (!result.ok) throw new Refused(shownReason(channel.name, result.error))
      const answer = channel.output.safeParse(result.value)
      if (!answer.success) throw new ContractError(`worfy answered ${channel.name} in a form this app does not know`, { cause: answer.error })
      return answer.data
    },

    /** Hears the events of `channel` of computer `id`; one of another shape is left out. Returns what stops it. */
    on<N extends string, P extends z.ZodType>(id: string, channel: EventChannel<N, P>, heard: (payload: z.output<P>) => void): () => void {
      return computers.hear(id, channel.name, (event) => {
        const payload = channel.payload.safeParse(event)
        if (payload.success) heard(payload.data)
      })
    },
  }
}
