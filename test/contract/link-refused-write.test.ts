// A Machine is taken though the disk refuses the write of link/linked.json (worfy-polish ticket 523): it is full, or on
// Windows an antivirus holds the file. Where a Machine was last seen is kept in memory and written at the next
// connection. And an error of any other kind while a connection is taken closes it: the other Machine never shows this
// one online with nobody to answer. Real link services on 127.0.0.1 (test/contract/link-bench.ts); a refused write is a
// folder in the file's place, which no system lets a file be renamed over.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkService } from '../../src/main/link/service'
import { LinkedMachineStore } from '../../src/main/link/store'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

let bench: LinkBench

beforeEach(() => {
  bench = new LinkBench()
})

afterEach(async () => {
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
  vi.restoreAllMocks()
})

const fileOf = (machine: BenchMachine): string => join(machine.dataDir, 'link', 'linked.json')

/** Has the disk refuse every write of `file` until the function it answers is called. */
function refuseWrites(file: string): () => void {
  renameSync(file, `${file}.kept`)
  mkdirSync(file)
  writeFileSync(join(file, 'held'), '')
  return () => {
    removeTestTree(file)
    renameSync(`${file}.kept`, file)
  }
}

const savedAddress = (machine: BenchMachine): string => (JSON.parse(readFileSync(fileOf(machine), 'utf8')) as { machines: { address: string }[] }).machines[0]!.address
const shownAddress = (machine: BenchMachine): string => machine.service.linkedMachines()[0]!.address
const connected = (from: BenchMachine, to: BenchMachine, state: boolean): Promise<void> => expect.poll(() => from.service.isConnected(to.service.machine.id), { timeout: ms(5_000) }).toBe(state)

/** The Mac linked to the PC, which sees it come from `seen.address`; no connection is open. */
async function pair(): Promise<{ mac: BenchMachine; pc: BenchMachine; seen: { address: string }; drop: () => Promise<void> }> {
  const seen = { address: '10.0.0.7' }
  const mac = await bench.machine('mac')
  const pc = await bench.machine('pc', { addressesOf: () => ({ remote: seen.address, local: '10.0.0.1' }) })
  await bench.link(mac, pc)
  const drop = async (): Promise<void> => {
    mac.service.connectionTo(pc.service.machine.id)?.close()
    await connected(mac, pc, false)
    await connected(pc, mac, false)
  }
  await drop()
  return { mac, pc, seen, drop }
}

describe('a Machine that connects from a new address', () => {
  it('while linked.json cannot be written: both answer calls, the journal says why, and the next connection saves the address', async () => {
    const { mac, pc, seen, drop } = await pair()
    const [macId, pcId] = [mac.service.machine.id, pc.service.machine.id]
    expect(savedAddress(pc)).toBe('10.0.0.7')
    const allow = refuseWrites(fileOf(pc))
    seen.address = '10.0.0.8'
    await mac.service.connect(pcId)
    await connected(pc, mac, true)
    expect(await mac.service.call(pcId, 'link.ping')).toMatchObject({ ok: true })
    expect(await pc.service.call(macId, 'link.ping')).toMatchObject({ ok: true })
    expect(shownAddress(pc)).toBe('10.0.0.8')
    expect(bench.captured.filter((line) => line.includes(`where Machine ${macId}`) && line.includes('could not be saved'))).not.toEqual([])

    await drop()
    allow()
    expect(savedAddress(pc)).toBe('10.0.0.7')
    // From the same address: nothing new to say, and still it is written now.
    await mac.service.connect(pcId)
    await connected(pc, mac, true)
    await expect.poll(() => savedAddress(pc), { timeout: ms(5_000) }).toBe('10.0.0.8')
  })

  it('any other error while it is taken closes the connection, on both sides, and the next one works', async () => {
    const { mac, pc } = await pair()
    const pcId = pc.service.machine.id
    const failing = vi.spyOn(pc.service as unknown as { certificateProved: LinkService['stop'] }, 'certificateProved').mockImplementation(() => {
      throw new Error('a listener failed')
    })
    await mac.service.connect(pcId).catch(() => undefined)
    await connected(mac, pc, false)
    expect(pc.service.isConnected(mac.service.machine.id)).toBe(false)
    expect(bench.captured.join('\n')).toContain('could not be taken and is closed: a listener failed')
    failing.mockRestore()
    await mac.service.connect(pcId)
    await connected(pc, mac, true)
    expect(await mac.service.call(pcId, 'link.ping')).toMatchObject({ ok: true })
  })
})

it('an address set by hand is used, and other connections to the Machine closed, while linked.json cannot be written', async () => {
  const { mac, pc } = await pair()
  // It is remembered at an address where it no longer is.
  ;(mac.service as unknown as { store: LinkedMachineStore }).store.touch(pc.service.machine.id, { address: '127.0.0.9' })
  const allow = refuseWrites(fileOf(mac))
  await mac.service.setAddress(pc.service.machine.id, { host: '127.0.0.1', port: bench.portOf(pc) })
  expect(shownAddress(mac)).toBe('127.0.0.1')
  expect(mac.service.isConnected(pc.service.machine.id)).toBe(true)
  allow()
})

describe('linking while linked.json cannot be written', () => {
  const tokensOf = (machine: BenchMachine): Record<string, string> => {
    const { secrets } = JSON.parse(readFileSync(join(machine.dataDir, 'link', 'secrets.json'), 'utf8')) as { secrets: Record<string, string> }
    return Object.fromEntries(Object.entries(secrets).filter(([key]) => key.startsWith('outgoing:')))
  }

  it('linking again links nothing: the earlier link keeps its token and its connection, and works', async () => {
    const { mac, pc, drop } = await pair()
    const [macId, pcId] = [mac.service.machine.id, pc.service.machine.id]
    await mac.service.connect(pcId)
    await connected(pc, mac, true)
    const tokens = tokensOf(pc)
    const allow = refuseWrites(fileOf(pc))
    await expect(bench.link(mac, pc)).rejects.toThrow()
    expect(tokensOf(pc)).toEqual(tokens)
    expect(await mac.service.call(pcId, 'link.ping')).toMatchObject({ ok: true })
    allow()
    await drop()
    // The PC shows its own token: the Mac answered another one with 401, and the PC forgot the link.
    ;(pc.service as unknown as { store: LinkedMachineStore }).store.touch(macId, { address: '127.0.0.1' })
    await pc.service.connect(macId)
    await connected(pc, mac, true)
    expect(await pc.service.call(macId, 'link.ping')).toMatchObject({ ok: true })
  })

  it('a first link leaves no token behind', async () => {
    const [mac, pc] = [await bench.machine('mac'), await bench.machine('pc')]
    mkdirSync(join(fileOf(pc), 'held'), { recursive: true })
    await expect(bench.link(mac, pc)).rejects.toThrow()
    expect(pc.service.linkedMachines()).toEqual([])
    expect(tokensOf(pc)).toEqual({})
  })
})

describe('a link that goes while linked.json cannot be written', () => {
  it('Remove says so, and the access of the Machine is off all the same', async () => {
    const { mac, pc } = await pair()
    const macId = mac.service.machine.id
    pc.service.settings.set({ projectsAccess: true, machines: { [macId]: 'all' } })
    const allow = refuseWrites(fileOf(pc))
    expect(() => pc.service.revoke(macId)).toThrow()
    expect(pc.service.settings.levelOf(macId)).toBe('off')
    // Still in the list: Remove again takes it out.
    expect(pc.service.linkedMachines().map(({ id }) => id)).toEqual([macId])
    allow()
    pc.service.revoke(macId)
    expect(pc.service.linkedMachines()).toEqual([])
  })

  it('the other Machine did not keep the link, and this one cannot drop it: linking failed here too, the journal says why', async () => {
    const [mac, pc] = [await bench.machine('mac'), await bench.machine('pc')]
    const failed: string[] = []
    pc.service.on('pairing-failed', ({ message }) => failed.push(message))
    mkdirSync(join(fileOf(mac), 'held'), { recursive: true })
    const remove = vi.spyOn(LinkedMachineStore.prototype, 'remove').mockImplementation(() => {
      throw new Error('the disk is full')
    })
    const unhandled: unknown[] = []
    const note = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', note)
    try {
      await expect(bench.link(mac, pc)).rejects.toThrow()
      await expect.poll(() => failed, { timeout: ms(5_000) }).toEqual([expect.stringContaining('the other Machine did not keep the link')])
      await expect.poll(() => bench.captured.join('\n'), { timeout: ms(5_000) }).toContain('the disk is full')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', note)
      remove.mockRestore()
    }
  })
})

describe('the list of Linked machines', () => {
  it('a refused touch() is written by the next change of any kind; a refused put() and remove() still throw and change nothing', async () => {
    const { pc } = await pair()
    const [record] = JSON.parse(readFileSync(fileOf(pc), 'utf8')).machines
    const dir = join(pc.dataDir, 'copy')
    mkdirSync(dir)
    const file = join(dir, 'linked.json')
    writeFileSync(file, JSON.stringify({ version: 1, machines: [record] }))
    const warned: string[] = []
    const store = new LinkedMachineStore(dir, (message) => warned.push(message))
    const other = { ...record, id: '0d6f4c9e-1111-4222-8333-944455556666', name: 'other' }
    let allow = refuseWrites(file)
    store.touch(record.id, { address: '10.0.0.9' })
    expect(warned).toHaveLength(1)
    expect(() => store.put(other)).toThrow()
    expect(() => store.remove(record.id)).toThrow()
    expect(store.list().map(({ id, address }) => [id, address])).toEqual([[record.id, '10.0.0.9']])
    allow()
    store.put(other)
    expect(new LinkedMachineStore(dir).list()).toEqual(store.list())
    expect(store.get(record.id)!.address).toBe('10.0.0.9')

    // Written once: with nothing new the file is left alone again.
    allow = refuseWrites(file)
    store.touch(record.id, { address: '10.0.0.9' })
    expect(warned).toHaveLength(1)
    allow()
  })
})
