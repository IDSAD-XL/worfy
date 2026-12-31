// The Wire of the app over worfy's own link code, for tests in Node: the phone is a LinkService that says `ios`, the computer
// another one, both on 127.0.0.1 (test/contract/link-bench.ts). The Swift module has the same calls.
import type { BenchMachine, LinkBench } from '../../test/contract/link-bench'
import { parseLinkAddress } from '../../src/shared/ipc/link'
import type { PairedComputer, Wire, WireEvents } from '../src/link/transport'

export async function nodeWire(bench: LinkBench, label = 'phone'): Promise<{ wire: Wire; phone: BenchMachine }> {
  const phone = await bench.machine(label, { platform: 'ios' })
  const heard: { [E in keyof WireEvents]: Set<WireEvents[E]> } = { state: new Set(), message: new Set() }
  const say: WireEvents['state'] = (event) => heard.state.forEach((listener) => listener(event))
  let paired: (PairedComputer & { id: string }) | null = null
  phone.service.on('disconnected', () => say({ state: 'failed', why: 'The computer closed the connection' }))
  const wire: Wire = {
    current: () => Promise.resolve(paired),
    async pair(address, code) {
      const typed = parseLinkAddress(address)
      if (!typed.ok) throw new Error(typed.error)
      const { id, name } = await phone.service.pair({ ...typed.address, code })
      paired = { id, name, address }
    },
    async connect() {
      if (paired === null) return
      const { id } = paired
      try {
        if (!phone.service.isConnected(id)) await phone.service.connect(id)
        phone.service.connectionTo(id)?.on('frame', (frame) => {
          if (frame.t === 'event') heard.message.forEach((listener) => listener({ channel: frame.channel, json: JSON.stringify(frame.payload ?? null) }))
        })
        say({ state: 'on', why: '' })
      } catch (error) {
        say({ state: 'failed', why: String(error) })
      }
    },
    disconnect: () => Promise.resolve(),
    async forget() {
      if (paired !== null) phone.service.revoke(paired.id)
      paired = null
    },
    async invoke(channel, input) {
      if (paired === null) throw new Error('Not connected')
      const result = await phone.service.call(paired.id, channel, input === null ? undefined : JSON.parse(input))
      if (!result.ok) throw new Error(result.error)
      return JSON.stringify(result.value ?? null)
    },
    addListener(name, listener) {
      heard[name].add(listener)
      return { remove: () => heard[name].delete(listener) }
    },
  }
  return { wire, phone }
}
