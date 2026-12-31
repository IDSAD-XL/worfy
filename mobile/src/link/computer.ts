// The one computer this phone is linked with, and what is known of it. No React here: useComputer (use-computer.ts) draws it.
// worfy-mobile ticket 03 puts computers.ts in its place, with several.
import { linkPing } from '../../../src/shared/ipc/link'
import type { z } from 'zod'
import { type PairedComputer, type Transport, type WireState, wordsOf } from './transport'

export type Machine = z.output<typeof linkPing.output>

export interface ComputerView {
  /** undefined: not read from the Keychain yet; null: none is linked. */
  paired: PairedComputer | null | undefined
  state: WireState
  /** Why there is no connection, for the person. */
  why: string
  /** What the computer answered to `link.ping` over the connection there is now. */
  machine: Machine | null
}

export function createComputer(transport: Transport) {
  let view: ComputerView = { paired: undefined, state: 'off', why: '', machine: null }
  const listeners = new Set<() => void>()
  const change = (next: Partial<ComputerView>): void => {
    view = { ...view, ...next }
    for (const listener of listeners) listener()
  }
  /** Counts the connections: an answer that comes after its connection has ended says nothing about the next. */
  let turn = 0

  async function ask(): Promise<void> {
    const mine = turn
    try {
      const machine = await transport.call(linkPing, undefined)
      if (mine === turn) change({ machine })
    } catch (error) {
      if (mine === turn) change({ why: wordsOf(error) })
    }
  }

  const stop = transport.onState(({ state, why }) => {
    turn++
    change({ state, why, machine: null })
    if (state === 'on') void ask()
  })

  return {
    get: (): ComputerView => view,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async start(): Promise<void> {
      change({ paired: await transport.current() })
      if (view.paired) await transport.connect()
    },
    /** Empty when it worked, else what to tell the person. */
    async pair(address: string, code: string): Promise<string> {
      try {
        await transport.pair(address, code)
      } catch (error) {
        return wordsOf(error)
      }
      await this.start()
      return ''
    },
    async connect(): Promise<void> {
      if (view.paired) await transport.connect()
    },
    async forget(): Promise<void> {
      await transport.forget()
      change({ paired: null, machine: null, why: '' })
    },
    stop,
  }
}
export type Computer = ReturnType<typeof createComputer>
