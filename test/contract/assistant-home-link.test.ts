// The record of where the Assistant works, over real link services (worfy-assistant-home ticket 01; ADR-0129): several
// Machines in one process (test/contract/link-bench.ts), each with its own data folder, its record file, its app settings
// and the agreement of src/main/assistant/home/. The pair is written into the files by hand: worfy makes none before
// ticket 05.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assistantHomeMessage, followHomeLink, HomeAgreement } from '../../src/main/assistant/home/agreement'
import { homeRecordFile, homeRecordPath } from '../../src/main/assistant/home/app'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { AppSettingsStore } from '../../src/main/settings/store'
import { assistantOn } from '../../src/shared/assistant/settings'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

let bench: LinkBench
beforeEach(() => {
  bench = new LinkBench()
})
afterEach(async () => {
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

const idOf = (machine: BenchMachine): string => machine.service.machine.id
const recordOf = (machine: BenchMachine): HomeRecord | null => {
  const file = homeRecordPath(machine.dataDir)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as HomeRecord) : null
}

/** The Assistant's part of worfy on `machine`, as src/main/assistant/home/app.ts wires it; `record` and `on` lie in its files before. */
function assistantOf(machine: BenchMachine, record: HomeRecord | null, on: boolean) {
  const store = homeRecordFile(homeRecordPath(machine.dataDir))
  if (record !== null) store.write(record)
  const settings = new AppSettingsStore(join(machine.dataDir, 'app-settings.json'))
  settings.set({ assistant: { on } })
  const agreement = new HomeAgreement({ store, works: () => assistantOn(settings.set({})), setWorks: (next) => void settings.set({ assistant: { on: next } }), log: () => undefined })
  settings.on('changed', () => agreement.settingsChanged())
  agreement.start()
  return { agreement, settings, works: () => assistantOn(settings.get()), follow: () => followHomeLink(agreement, machine.service) }
}

/** The records of a pair `a`, `b` whose Assistant works on `home`, as each keeps it. */
const pairOf = (a: BenchMachine, b: BenchMachine, home: BenchMachine, version: number): [HomeRecord, HomeRecord] => [
  { partner: idOf(b), home: idOf(home), on: true, version },
  { partner: idOf(a), home: idOf(home), on: true, version },
]

const strayMessages = (): string[] => bench.captured.filter((line) => line.includes('assistant-home'))

describe('the record over the link', () => {
  it('goes only to a Machine that names it in `accepts`: a worfy from before it gets nothing', async () => {
    const [a, old] = [await bench.machine('mac'), await bench.machine('pc')]
    await bench.link(a, old)
    const mac = assistantOf(a, pairOf(a, old, a, 3)[0], true)
    mac.follow()
    await a.service.connect(idOf(old))
    await vi.waitFor(() => expect(a.service.announced(idOf(old))).toBeDefined())
    // A turn of the switch is a new record, and it goes nowhere either.
    mac.settings.set({ assistant: { on: false } })
    expect(recordOf(a)?.version).toBe(4)
    // What was sent before this answer has arrived with it.
    expect(await a.service.call(idOf(old), 'link.ping')).toMatchObject({ ok: true })
    expect(strayMessages()).toEqual([])
  })

  it.each<AccessLevel>(['off', 'read', 'all'])('reaches the other Machine whatever access they give each other: %s', async (level) => {
    const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
    await bench.link(a, b)
    for (const [one, two] of [[a, b], [b, a]] as const) {
      one.service.settings.set({ projectsAccess: level !== 'off' })
      one.service.settings.setLevel(idOf(two), level)
    }
    // The move was cut off after the first write: the mac gave the Assistant away, the pc did not hear.
    const mac = assistantOf(a, pairOf(a, b, b, 4)[0], false)
    const pc = assistantOf(b, pairOf(a, b, a, 3)[1], false)
    mac.follow()
    pc.follow()
    await a.service.connect(idOf(b))
    await vi.waitFor(() => expect(recordOf(b)).toEqual(pairOf(a, b, b, 4)[1]))
    expect([mac.works(), pc.works()]).toEqual([false, true])
    // And back: the pc hands it over, the mac takes it.
    pc.agreement.handOver()
    await vi.waitFor(() => expect(recordOf(a)).toEqual(pairOf(a, b, a, 5)[0]))
    expect([mac.works(), pc.works()]).toEqual([true, false])
    expect(pc.agreement.servesPair()).toBe(level === 'all')
  })

  it('a link that started after the Machines connected tells the record too', async () => {
    const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
    await bench.link(a, b)
    await a.service.connect(idOf(b))
    const pc = assistantOf(b, pairOf(a, b, b, 3)[1], true)
    pc.follow()
    await vi.waitFor(() => expect(a.service.accepts(idOf(b), assistantHomeMessage)).toBe(true))
    // That this one has no pair: only it can say so.
    assistantOf(a, null, false).follow()
    await vi.waitFor(() => expect(recordOf(b)).toBeNull())
    expect(pc.works()).toBe(true)
  })

  it('a Machine without a pair sends null, which ends a pair only the other believes in; a third Machine ends none', async () => {
    const [a, b, c] = [await bench.machine('mac'), await bench.machine('pc'), await bench.machine('laptop')]
    await bench.link(a, b)
    await bench.link(c, b)
    const pc = assistantOf(b, pairOf(a, b, a, 1)[1], false)
    pc.follow()
    assistantOf(c, null, true).follow()
    await c.service.connect(idOf(b))
    await vi.waitFor(() => expect(c.service.accepts(idOf(b), assistantHomeMessage)).toBe(true))
    expect(await c.service.call(idOf(b), 'link.ping')).toMatchObject({ ok: true })
    expect(recordOf(b)).not.toBeNull()
    // The answer to `join` was lost: the mac has no record.
    const mac = assistantOf(a, null, true)
    mac.follow()
    await a.service.connect(idOf(b))
    await vi.waitFor(() => expect(recordOf(b)).toBeNull())
    expect([mac.works(), pc.works()]).toEqual([true, false])
  })

  it('Remove in Settings → Linked machines ends the pair on both; the Assistant goes on where it works', async () => {
    const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
    await bench.link(a, b)
    const [one, two] = pairOf(a, b, a, 3)
    const mac = assistantOf(a, one, true)
    const pc = assistantOf(b, two, false)
    mac.follow()
    pc.follow()
    await a.service.connect(idOf(b))
    await vi.waitFor(() => expect(b.service.isConnected(idOf(a))).toBe(true))
    b.service.revoke(idOf(a))
    await vi.waitFor(() => expect([recordOf(a), recordOf(b)]).toEqual([null, null]))
    expect([mac.works(), pc.works()]).toEqual([true, false])
    // The switch of the other Machine is its own again.
    pc.settings.set({ assistant: { on: true } })
    expect(pc.works()).toBe(true)
  })

  it('a Machine removed while this one ran an older worfy: the record goes once the link starts', async () => {
    const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
    const pc = assistantOf(b, pairOf(a, b, a, 3)[1], false)
    pc.follow()
    expect(recordOf(b)).toBeNull()
  })

  it('stopped, it follows the link no more', async () => {
    const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
    await bench.link(a, b)
    const stop = assistantOf(a, pairOf(a, b, a, 3)[0], true).follow()
    stop()
    a.service.revoke(idOf(b))
    expect(recordOf(a)).not.toBeNull()
  })
})
