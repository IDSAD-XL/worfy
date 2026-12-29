// The duties of the home and the record of the pair on one connection (worfy-assistant-home ticket 04; ADR-0129, point 7):
// two real link services in one process (test/contract/link-bench.ts), 127.0.0.1 only, each with its agreement of
// src/main/assistant/home/agreement.ts. The Mac is the home, with PartnerServe; the PC has the real handlers of
// src/main/ipc/assistant-home-acts.ts and PairServing. The closed list stands in: it notes by which duties it started.
//
// The PC takes the duties under the version of the record it holds, so they must come after the record. The retry of a
// refused call is kept, never run: a test that needs one fails.
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followHomeLink, HomeAgreement } from '../../src/main/assistant/home/agreement'
import { homeRecordFile, homeRecordPath } from '../../src/main/assistant/home/app'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import { accessOfMachine } from '../../src/main/assistant/home/access'
import { PairServing, PartnerServe } from '../../src/main/assistant/home/serve'
import { servedFile, servedPath } from '../../src/main/assistant/home/serve-app'
import { assistantHomeActsHandlers, OTHER_VERSION } from '../../src/main/ipc/assistant-home-acts'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { AppSettingsStore } from '../../src/main/settings/store'
import { assistantOn } from '../../src/shared/assistant/settings'
import { NO_MASKING } from '../no-masking'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(5_000), interval: 5 })
const idOf = (machine: BenchMachine): string => machine.service.machine.id

let bench: LinkBench
const stops: (() => void)[] = []
let handlers: Parameters<typeof assistantHomeActsHandlers>[0]
beforeEach(() => {
  bench = new LinkBench({ ipcModules: { './assistant-home-acts.ts': () => Promise.resolve(assistantHomeActsHandlers(handlers)) } })
})
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) stop()
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

/** The agreement of `machine` over its files and its link, as src/main/assistant/home/app.ts wires it. */
function agreementOf(machine: BenchMachine, partner: BenchMachine, home: BenchMachine) {
  const store = homeRecordFile(homeRecordPath(machine.dataDir))
  store.write({ partner: idOf(partner), home: idOf(home), on: true, version: 1 })
  const settings = new AppSettingsStore(join(machine.dataDir, 'app-settings.json'))
  settings.set({ assistant: { on: machine === home } })
  const agreement = new HomeAgreement({ store, works: () => assistantOn(settings.set({})), setWorks: (on) => void settings.set({ assistant: { on } }), log: () => undefined })
  settings.on('changed', () => agreement.settingsChanged())
  agreement.start()
  return { agreement, turn: (on: boolean) => void settings.set({ assistant: { on } }) }
}

/** The pair, connected; `pauseAfter` stands for what the person chose of the duties. */
async function pair() {
  // The handlers are asked for as each service starts, and answer calls much later.
  handlers = {
    home: { record: () => pc.agreement.record(), servesPair: () => pc.agreement.servesPair(), tell: (id) => pc.agreement.tell(id) },
    core: () => ({ items: () => [] }),
    projects: () => [],
    duties: { shared: () => ({ duties: {}, rules: [], items: {} }), replace: ({ pauseAfter }) => void (inForce = pauseAfter ?? 0) },
    setSchedule: () => undefined,
    taken: (served) => serving.taken(served),
    closedList: () => null,
    moving: () => false,
    mayRead: () => true,
    reads: () => Promise.reject(new Error('nothing is read')),
    sessions: () => NO_MASKING,
  }
  const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
  await bench.link(a, b)
  b.service.settings.set({ projectsAccess: true, machines: { [idOf(a)]: 'all' } })

  let inForce = 0
  /** By which duties the closed list of the PC started, in order, and whether it runs. */
  const started: number[] = []
  let runs = false
  const pc = agreementOf(b, a, a)
  const serving = new PairServing({
    home: pc.agreement,
    works: () => false,
    store: servedFile(servedPath(b.dataDir)),
    start: () => {
      started.push(inForce)
      runs = true
      return () => void (runs = false)
    },
    log: () => undefined,
  })

  const mac = agreementOf(a, b, a)
  const chosen = { pauseAfter: 3 }
  /** What each `serve` was answered on the Mac, in order: 'taken', or the reason it was not. */
  const answers: string[] = []
  const calls = new RemoteCalls(a.service)
  new RemoteCalls(b.service)
  const serve = new PartnerServe({
    record: () => mac.agreement.record(),
    agreed: () => mac.agreement.agreed(),
    link: (id) => {
      const machine = calls.machines().find((each) => each.id === id)
      return { name: 'pc', access: accessOfMachine(machine), epoch: machine?.epoch ?? 0 }
    },
    call: async (machine, channel, input) => {
      const result = await calls.call(machine, channel, input)
      answers.push(result.ok ? 'taken' : result.error)
      return result
    },
    settings: () => ({ duties: { duties: {}, rules: [], items: {}, pauseAfter: chosen.pauseAfter }, assistantSchedule: {} }),
    later: () => () => undefined,
    log: () => undefined,
  })
  calls.on('changed', () => serve.look())
  stops.push(pc.agreement.onChange(() => serving.look()), mac.agreement.onChange(() => serve.look()), followHomeLink(pc.agreement, b.service), followHomeLink(mac.agreement, a.service), () => serve.stop(), () => serving.stop())

  const connect = async (): Promise<void> => {
    if (!a.service.isConnected(idOf(b))) await a.service.connect(idOf(b))
  }
  await connect()
  // The answer too: the PC starts before the Mac has it.
  await until(() => expect([started, runs, answers]).toEqual([[3], true, ['taken']]))
  const connected = (): boolean[] => [a.service.isConnected(idOf(b)), b.service.isConnected(idOf(a))]
  /** The `serve` calls the PC refused for the record: they came before it. */
  const early = (): string[] => answers.filter((each) => each.includes(OTHER_VERSION))
  return { mac, pc, chosen, early, started, runs: () => runs, connect, cut: () => a.service.connectionTo(idOf(b))?.terminate(), connected }
}

it('the Assistant turned off, a mode changed, and on again: the other Machine starts by the new duties, at once', async () => {
  const world = await pair()
  world.mac.turn(false)
  await until(() => expect(world.runs()).toBe(false))
  world.chosen.pauseAfter = 7
  world.mac.turn(true)
  await until(() => expect(world.runs()).toBe(true))
  // Quicker than any answer: off and on in one breath.
  world.mac.turn(false)
  world.chosen.pauseAfter = 9
  world.mac.turn(true)
  await until(() => expect([world.pc.agreement.record()?.version, world.runs()]).toEqual([5, true]))
  expect([world.started, world.early()]).toEqual([[3, 7, 9], []])
})

it('a new pair over the same connection, which the other Machine writes first (ticket 05): the duties go once this one has it too', async () => {
  const world = await pair()
  const [mac, pc] = [world.mac.agreement, world.pc.agreement]
  const [macHears, pcHears] = [vi.spyOn(mac, 'receive'), vi.spyOn(pc, 'receive')]
  const write = (agreement: HomeAgreement, record: HomeRecord | null): void => {
    agreement['keep'](record)
    agreement['settle']()
  }
  const [ofMac, ofPc] = [mac.record()!, pc.record()!]
  write(pc, null)
  await until(() => expect(pcHears).toHaveBeenCalledWith(ofPc.partner, null))
  expect([mac.record(), world.runs()]).toEqual([null, false])
  // The Mac asks it for the pair, and has no answer yet.
  mac.asks(ofMac.partner)
  write(pc, ofPc)
  await until(() => expect(macHears).toHaveBeenCalledWith(ofMac.partner, ofPc))
  world.chosen.pauseAfter = 7
  write(mac, ofMac)
  await until(() => expect(world.runs()).toBe(true))
  expect([world.started, world.early()]).toEqual([[3, 7], []])
})

it('turned off, a mode changed, and on again while the two are not connected: the new duties come right after the record, once they are', async () => {
  const world = await pair()
  world.cut()
  await until(() => expect(world.connected()).toEqual([false, false]))
  world.mac.turn(false)
  world.chosen.pauseAfter = 7
  world.mac.turn(true)
  await world.connect()
  await until(() => expect([world.pc.agreement.record()?.version, world.runs()]).toEqual([3, true]))
  expect([world.started, world.early()]).toEqual([[3, 7], []])
})
