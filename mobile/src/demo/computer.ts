// A made-up computer inside the app, for the UI tests and the pictures: every screen can be looked at without worfy. Started by
// WORFY_DEMO=1 in the environment of the app, which only a test sets. Each answer goes through the same contract as a real one.
import type { z } from 'zod'
import type { InvokeChannel } from '../../../src/shared/ipc/channels'
import { linkPing } from '../../../src/shared/ipc/link'
import type { PairedComputer, Wire, WireEvents } from '../link/transport'

/** An answer beside its channel: the type check holds it to the contract. */
const answer = <N extends string, I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<N, I, O>, value: z.input<O>): [string, unknown] => [channel.name, value]

/** Every ticket that adds a screen adds here what the screen reads. */
const ANSWERS = new Map<string, unknown>([answer(linkPing, { id: '11111111-1111-4111-8111-111111111111', name: 'Studio Mac', protocol: 3, build: '1.4.0+demo' })])

/** The code the made-up computer shows; every other one is wrong. */
export const DEMO_CODE = '123456'

export function createDemo(paired: PairedComputer | null = { name: 'Studio Mac', address: '192.0.2.20:51234' }): Wire {
  let computer = paired
  let on = false
  const heard: { [E in keyof WireEvents]: Set<WireEvents[E]> } = { state: new Set(), message: new Set() }
  const say: WireEvents['state'] = (event) => {
    on = event.state === 'on'
    for (const listener of heard.state) listener(event)
  }
  return {
    current: () => Promise.resolve(computer),
    async pair(address, code) {
      if (code !== DEMO_CODE) throw new Error('Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code')
      computer = { name: 'Studio Mac', address }
    },
    async connect() {
      if (computer && !on) say({ state: 'on', why: '' })
    },
    async disconnect() {
      say({ state: 'off', why: '' })
    },
    async forget() {
      computer = null
      say({ state: 'off', why: '' })
    },
    async invoke(channel) {
      if (!on) throw new Error('Not connected')
      if (!ANSWERS.has(channel)) throw new Error(`the made-up computer does not know ${channel}`)
      return JSON.stringify(ANSWERS.get(channel))
    },
    addListener(name, listener) {
      heard[name].add(listener)
      return { remove: () => heard[name].delete(listener) }
    },
  }
}
