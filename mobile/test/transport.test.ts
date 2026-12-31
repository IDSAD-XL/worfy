// Calls of the app by the channels of worfy: against a real LinkService, against the made-up computer, and what happens to an
// answer or an event of another shape.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { eventChannel, invokeChannel } from '../../src/shared/ipc/channels'
import { linkPing, linkState } from '../../src/shared/ipc/link'
import { projectsList } from '../../src/shared/ipc/projects'
import { LinkBench } from '../../test/contract/link-bench'
import { ms } from '../../test/time-scale'
import { createDemo, DEMO_CODE } from '../src/demo/computer'
import { createComputer } from '../src/link/computer'
import { ContractError, createTransport, type Wire, type WireEvents, wordsOf } from '../src/link/transport'
import { nodeWire } from './node-wire'

let bench: LinkBench | undefined
afterEach(async () => {
  expect(bench?.leakedSecrets() ?? []).toEqual([])
  await bench?.close()
  bench = undefined
})

/** A Wire that answers `value` and lets the test send its events. */
function stand(value: string): { wire: Wire; asked: [string, string | null][]; send: (channel: string, json: string) => void } {
  const asked: [string, string | null][] = []
  const { addListener, ...demo } = createDemo()
  let send: (event: { channel: string; json: string }) => void = () => undefined
  const wire: Wire = {
    ...demo,
    invoke: async (channel, input) => {
      asked.push([channel, input])
      return value
    },
    addListener: (name, heard) => {
      if (name !== 'message') return addListener(name, heard)
      send = heard as typeof send
      return { remove: () => (send = () => undefined) }
    },
  }
  return { wire, asked, send: (channel, json) => send({ channel, json }) }
}

describe('a real worfy', () => {
  it('is linked by its code and says its name', { timeout: ms(20_000) }, async () => {
    bench = new LinkBench()
    const desk = await bench.machine('desk', { platform: 'mac' })
    const { wire, phone } = await nodeWire(bench)
    const computer = createComputer(createTransport(wire))
    await computer.start()
    expect(computer.get()).toMatchObject({ paired: null, state: 'off', machine: null })

    const code = await bench.codeOf(desk)
    const address = `127.0.0.1:${bench.portOf(desk)}`
    expect(await computer.pair(address, code === '000000' ? '111111' : '000000')).toContain('the code did not match')
    expect(computer.get().paired).toBeNull()

    // A wrong code burns the one the computer shows: it shows another.
    await vi.waitFor(() => expect(desk.service.pairingCode()?.code ?? code).not.toBe(code), { timeout: ms(10_000) })
    expect(await computer.pair(address, await bench.codeOf(desk))).toBe('')
    await vi.waitFor(() => expect(computer.get().machine).toEqual({ id: desk.service.machine.id, name: 'desk', protocol: 3, build: '0.2.0+bench' }), { timeout: ms(10_000) })
    expect(computer.get()).toMatchObject({ state: 'on', why: '', paired: { name: 'desk', address } })
    expect(desk.service.linkedMachines()).toMatchObject([{ id: phone.service.machine.id, platform: 'ios' }])

    await computer.forget()
    expect(computer.get().paired).toBeNull()
    computer.stop()
  })

  it('refuses a channel while access is off, in its own words', { timeout: ms(20_000) }, async () => {
    bench = new LinkBench({
      ipcModules: { './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default), './projects.ts': () => import('../../src/main/ipc/projects').then((module) => module.default) },
    })
    const desk = await bench.machine('desk')
    const { wire } = await nodeWire(bench)
    const transport = createTransport(wire)
    // Access is off on a new Machine until its person switches it on.
    const code = await bench.codeOf(desk)
    await transport.pair(`127.0.0.1:${bench.portOf(desk)}`, code)
    await transport.connect()
    await expect(transport.call(projectsList, undefined)).rejects.toThrow('access is off')
  })
})

describe('the made-up computer', () => {
  it('answers through the same contract, and only with its own code', async () => {
    const computer = createComputer(createTransport(createDemo(null)))
    await computer.start()
    expect(await computer.pair('192.0.2.20:51234', '000000')).toBe('Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code')
    expect(await computer.pair('192.0.2.20:51234', DEMO_CODE)).toBe('')
    await vi.waitFor(() => expect(computer.get().machine?.name).toBe('Studio Mac'))
    await expect(createTransport(createDemo()).call(linkPing, undefined)).rejects.toThrow('Not connected')
  })
})

describe('the contract', () => {
  const add = invokeChannel('test.add', z.object({ a: z.number(), b: z.number().default(1) }), z.object({ sum: z.number() }), 'link')
  const nothing = invokeChannel('test.nothing', z.void(), z.void(), 'link')
  const told = eventChannel('test.told', z.object({ word: z.string() }), 'link')

  it('checks what goes out and what comes back', async () => {
    const { wire, asked } = stand('{"sum":3,"new":true}')
    const transport = createTransport(wire)
    expect(await transport.call(add, { a: 2 })).toEqual({ sum: 3 })
    expect(asked).toEqual([['test.add', '{"a":2,"b":1}']])
    await expect(transport.call(add, { a: 'two' } as never)).rejects.toThrow()
    expect(asked).toHaveLength(1)
  })

  it('takes null for the answer of a channel that answers nothing', async () => {
    const { wire, asked } = stand('null')
    expect(await createTransport(wire).call(nothing, undefined)).toBeUndefined()
    expect(asked).toEqual([['test.nothing', null]])
  })

  it('names the channel whose answer it does not know', async () => {
    const call = createTransport(stand('{"total":3}').wire).call(add, { a: 2 })
    await expect(call).rejects.toThrow(ContractError)
    await expect(call).rejects.toThrow('worfy answered test.add in a form this app does not know')
  })

  it('hears the events of its channel until it stops, and leaves out one of another shape', () => {
    const { wire, send } = stand('null')
    const heard: string[] = []
    const stop = createTransport(wire).on(told, ({ word }) => heard.push(word))
    send('test.told', '{"word":"one"}')
    send('test.told', '{"ward":"two"}')
    send(linkState.name, '{"word":"three"}')
    expect(heard).toEqual(['one'])
    stop()
    send('test.told', '{"word":"four"}')
    expect(heard).toEqual(['one'])
  })

  it('shows the words of a Swift error without those of Expo', () => {
    expect(wordsOf(new Error("Calling the 'pair' function has failed\n\u2192 Caused by: The code has six digits"))).toBe('The code has six digits')
    expect(wordsOf('off')).toBe('off')
  })
})

describe('the computer of the app', () => {
  it('forgets what it heard when the connection ends, and an answer that comes after that says nothing', async () => {
    let answer: (json: string) => void = () => undefined
    const demo = createDemo()
    const computer = createComputer(createTransport({ ...demo, invoke: () => new Promise((resolve) => (answer = resolve)) }))
    await computer.start()
    expect(computer.get()).toMatchObject({ state: 'on', machine: null })
    await demo.disconnect()
    answer(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', name: 'Late', protocol: 3, build: '1' }))
    await new Promise((resolve) => setImmediate(resolve))
    expect(computer.get()).toMatchObject({ state: 'off', machine: null })
  })

  it('shows why a connection ended and nothing it knew by it, and connects again when asked', async () => {
    const demo = createDemo()
    let tell: WireEvents['state'] = () => undefined
    const wire: Wire = {
      ...demo,
      addListener: (name, heard) => {
        if (name === 'state') tell = heard as typeof tell
        return demo.addListener(name, heard)
      },
    }
    const computer = createComputer(createTransport(wire))
    await computer.start()
    await vi.waitFor(() => expect(computer.get().machine?.name).toBe('Studio Mac'), { timeout: ms(10_000) })
    await demo.disconnect()
    expect(computer.get()).toMatchObject({ state: 'off', machine: null })
    // What the Swift module says when the computer falls silent.
    tell({ state: 'failed', why: 'The computer does not answer any more' })
    expect(computer.get()).toMatchObject({ state: 'failed', why: 'The computer does not answer any more', machine: null })
    await computer.connect()
    await vi.waitFor(() => expect(computer.get()).toMatchObject({ state: 'on', why: '', machine: { name: 'Studio Mac' } }), { timeout: ms(10_000) })
  })

  it('says why the computer did not answer', async () => {
    const computer = createComputer(createTransport(stand('{"name":""}').wire))
    await computer.start()
    await vi.waitFor(() => expect(computer.get().why).toBe('worfy answered link.ping in a form this app does not know'))
  })
})
