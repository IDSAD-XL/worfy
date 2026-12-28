// The items of the other Machine of the pair over real link services (worfy-assistant-home ticket 02; ADR-0129): the
// snapshot of src/main/assistant/home/partner-items.ts over the calls of the link, and the handlers of the other Machine,
// two or three Machines in one process (test/contract/link-bench.ts), 127.0.0.1 only. What each does with the items is in
// test/contract/assistant-home-items.test.ts; here: the news that comes by itself, and a connection cut under a mark.
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import { digestOf, idOn } from '../../src/main/assistant/home/ids'
import { followPartnerItems, PartnerItems } from '../../src/main/assistant/home/partner-items'
import { MarkLost } from '../../src/main/assistant/window/view'
import { assistantHomeHandlers } from '../../src/main/ipc/assistant-home'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { AttentionState } from '../../src/shared/assistant/attention'
import { NO_MASKING } from '../no-masking'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

const DOCS = 'docs-9a8b7c6d'
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(5_000), interval: 5 })
const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

/** The Mac, the home, linked to the PC, which has one item; a Laptop is linked to the PC too. */
async function machines() {
  const linked = new Map<'mac' | 'pc', BenchMachine>()
  const macOf = (): string => idOf(linked.get('mac')!)
  /** Runs on the PC once a mark was made there, before its answer leaves. */
  const marked = { after: (): void => undefined }
  const core = (): AttentionCore => attention
  const bench: LinkBench = new LinkBench({
    ipcModules: {
      './assistant-home.ts': () =>
        Promise.resolve(
          assistantHomeHandlers({
            now: Date.now,
            record: () => ({ partner: macOf(), home: macOf(), on: true, version: 1 }),
            servesPair: () => true,
            core: () => ({
              items: (scope) => core().items(scope),
              mark: (scope, id, state) => {
                core().mark(scope, id, state)
                marked.after()
              },
              close: (scope, id, by) => core().close(scope, id, by),
              subscribe: (listener) => core().subscribe(listener),
            }),
            projects: () => [{ id: DOCS, name: 'docs', path: join(linked.get('pc')!.dataDir, 'docs') }],
            followProjects: () => () => undefined,
            rules: () => [],
            journal: () => [],
            followJournal: () => () => undefined,
            sessions: () => NO_MASKING,
          }),
        ),
    },
  })
  stops.push(async () => {
    const leaked = bench.leakedSecrets()
    await bench.close()
    expect(leaked).toEqual([])
  })
  const mac = await bench.machine('mac')
  const laptop = await bench.machine('laptop')
  const pc = await bench.machine('pc')
  linked.set('mac', mac).set('pc', pc)
  const dir = join(pc.dataDir, 'attention')
  const attention = new AttentionCore({ now: Date.now, store: attentionFileStore(attentionPaths((project) => join(dir, project), dir)), projects: () => [DOCS], dutyOf: () => null, settings: () => ({ timeZone: 'UTC' }) })
  const ask = (session: string) => attention.ingest({ source: 'session', id: `${session}:question`, revision: '1', projectId: DOCS, subject: { kind: 'session', id: session, label: session }, kind: 'question', text: `Asks: ${session}?` })!
  await bench.link(mac, pc)
  await bench.link(laptop, pc)
  const [macId, laptopId, pcId] = [idOf(mac), idOf(laptop), idOf(pc)]
  pc.service.settings.set({ projectsAccess: true, machines: { [macId]: 'all', [laptopId]: 'all' } })
  const calls = new RemoteCalls(mac.service)
  const laptopCalls = new RemoteCalls(laptop.service)
  new RemoteCalls(pc.service)
  const items = new PartnerItems({
    partner: () => pcId,
    link: (id) => {
      const machine = calls.machines().find((each) => each.id === id)
      return { name: 'pc', online: machine?.online ?? false, refuses: machine?.sharing === 'no', epoch: machine?.epoch ?? 0 }
    },
    call: (machine, channel, input) => calls.call(machine, channel, input),
    store: { read: () => null, write: () => undefined },
    log: () => undefined,
  })
  stops.push(followPartnerItems(items, calls), () => items.stop())
  return {
    pc,
    laptop,
    items,
    laptopCalls,
    pcId,
    macId,
    attention,
    ask,
    marked,
    states: () => items.items(idOn(pcId, DOCS)).map((item) => item.state),
    connect: async (machine: BenchMachine = mac) => {
      if (!machine.service.isConnected(pcId)) await machine.service.connect(pcId)
    },
    cut: () => mac.service.connectionTo(pcId)?.terminate(),
    stateOf: (id: string): AttentionState | undefined => attention.items(DOCS).find((item) => item.id === id)?.state,
  }
}
const idOf = (machine: BenchMachine): string => machine.service.machine.id

it('the items are read when the Machines connect, and again on a change there and when access comes back', async () => {
  const world = await machines()
  world.ask('one')
  await world.connect()
  await until(() => expect(world.states()).toEqual(['new']))
  world.ask('two')
  await until(() => expect(world.states()).toEqual(['new', 'new']))
  world.pc.service.settings.set({ machines: { [world.macId]: 'off' } })
  await until(() => expect(world.items.away(idOn(world.pcId, DOCS))).toBe(true))
  expect(world.states()).toHaveLength(2)
  world.ask('three')
  world.pc.service.settings.set({ machines: { [world.macId]: 'read' } })
  await until(() => expect(world.states()).toHaveLength(3))
  expect(world.items.away(idOn(world.pcId, DOCS))).toBe(false)
})

it('a connection cut after a mark was made and before its answer: not known here, until the items are read again', async () => {
  const world = await machines()
  const own = world.ask('one')
  const id = idOn(world.pcId, digestOf(own.id))
  await world.connect()
  await until(() => expect(world.items.away(id)).toBe(false))
  world.marked.after = () => {
    world.marked.after = () => undefined
    world.cut()
  }
  await expect(world.items.mark(id, 'new', 'snoozed')).rejects.toThrow(MarkLost)
  expect([world.stateOf(own.id), world.states(), world.items.away(id)]).toEqual(['snoozed', ['new'], true])
  await world.connect()
  await until(() => expect(world.items.away(id)).toBe(false))
  expect(world.states()).toEqual(['snoozed'])
  // The news goes on over the new connection.
  world.attention.mark(DOCS, own.id, 'new')
  await until(() => expect(world.states()).toEqual(['new']))
})

it('a third Linked machine with Full access is refused what the pair reads', async () => {
  const world = await machines()
  const own = world.ask('one')
  await world.connect(world.laptop)
  await until(() => expect(world.laptopCalls.machines().find((machine) => machine.id === world.pcId)?.sharing).toBe('yes'))
  for (const [channel, input] of [['assistantHome.items', undefined], ['assistantHome.mark', { itemId: digestOf(own.id), from: 'new', to: 'dismissed' }]] as const)
    expect(await world.laptopCalls.call(world.pcId, channel, input), channel).toMatchObject({ ok: false, error: expect.stringContaining(NOT_THE_PAIR) })
  expect(world.stateOf(own.id)).toBe('new')
})
