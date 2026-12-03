// The Schedules of a Linked machine (worfy-schedules ticket 10; Q17 of the grilling, Q3 of the spec, ADR-0066). Two
// Machines on the link bench (test/contract/link-bench.ts, 127.0.0.1 only): A calls over the connection, B keeps the
// Schedules. B serves the app's own module of the `schedules` domain (src/main/ipc/schedules.ts, its default export): the
// store over a temporary data folder, the Project list of that folder, and the name of the caller from B's link service.
//
// - Read only: A reads the list and a history; the call of `schedules.pause` gets ADR-0066's refusal and pauses nothing.
// - Full access: A pauses; the reason names A as B's list of Linked machines does, whatever the call carries; A hears of
//   the change; nothing about it is logged. The pause ends only on B.
//
// Every Project, Schedule and text is invented. Never run here: a real Claude Code or Agent SDK, Bonjour.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addClient } from '../../src/main/broadcast'
import type { ModuleLoader } from '../../src/main/ipc/index'
import { notOpenRefusal, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import type { LinkService } from '../../src/main/link/service'
import { scheduleStore } from '../../src/main/schedules/store'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-schedules-linked-')))
  process.env.WORFY_DATA_DIR = path.join(scratch, 'data')
  return { scratch }
})

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}))

/** The app's link service: B's of the bench, undefined while it has not started. */
const app = vi.hoisted(() => ({ service: undefined as unknown }))
vi.mock('../../src/main/link/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/link/service')>()),
  appLinkService: () => app.service as LinkService | undefined,
}))

const SHOP = 'shop-0000000a'
const dataDir = join(env.scratch, 'data')
const schedulesFile = join(dataDir, 'schedules', 'schedules.json')
mkdirSync(dataDir, { recursive: true })
writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: SHOP, name: 'shop', path: join(env.scratch, 'shop') }], activeId: SHOP }))

const fields = (name: string): ScheduleFields => ({
  name,
  projectId: SHOP,
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.',
  rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-01-05T07:40', timeZone: 'Europe/Berlin' },
  limits: 'global',
})

const modules: Record<string, ModuleLoader> = {
  './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default),
  './schedules.ts': () => import('../../src/main/ipc/schedules').then((module) => module.default),
}

let bench: LinkBench
let a: BenchMachine
let b: BenchMachine
/** The IPC events A got from B. */
let received: { channel: string; payload: unknown }[]
let id: string
let count = 0

beforeEach(async () => {
  bench = new LinkBench({ ipcModules: modules, addClient })
  a = await bench.machine('alpha')
  b = await bench.machine('beta')
  app.service = b.service
  await bench.link(a, b)
  received = []
  a.service.on('ipc-event', ({ channel, payload }) => void received.push({ channel, payload }))
  await a.service.connect(b.service.machine.id)
  count += 1
  id = scheduleStore().create(fields(`audit ${count}`), { kind: 'form' }).id
})

afterEach(async () => {
  app.service = undefined
  await bench.close()
})

afterAll(() => {
  removeTestTree(env.scratch)
})

/** A calls `channel` on B over the connection. */
const callB = (channel: string, input?: unknown): Promise<IpcResult<unknown>> => a.service.call(b.service.machine.id, channel, input)

const setAccess = (level: AccessLevel): void => {
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: level } })
}

/** Why B's Schedule is paused, as its file keeps it. */
const pausedOnB = (): unknown => (JSON.parse(readFileSync(schedulesFile, 'utf8')) as { schedules: { id: string; paused: unknown }[] }).schedules.find((each) => each.id === id)?.paused

describe('Read only', () => {
  it('A reads the Schedules and a history; the pause gets the refusal of ADR-0066, before its input is read, and pauses nothing', async () => {
    setAccess('read')
    expect(await callB('schedules.list')).toMatchObject({ ok: true, value: { schedules: expect.arrayContaining([expect.objectContaining({ id, state: 'Active', paused: null })]) as unknown } })
    expect(await callB('schedules.history', { id })).toEqual({ ok: true, value: { runs: [] } })
    const before = readFileSync(schedulesFile, 'utf8')
    for (const input of [{ id }, { not: 'an id' }]) expect(await callB('schedules.pause', input)).toEqual({ ok: false, error: readOnlyRefusal('beta') })
    expect(readFileSync(schedulesFile, 'utf8')).toBe(before)
  })

  it('a level lowered from Full access refuses the next pause', async () => {
    setAccess('all')
    expect((await callB('schedules.list')).ok).toBe(true)
    setAccess('read')
    expect(await callB('schedules.pause', { id })).toEqual({ ok: false, error: readOnlyRefusal('beta') })
    expect(pausedOnB()).toBeNull()
  })
})

describe('Full access', () => {
  it('A pauses: the reason names A as B knows it, whatever the call carries, A hears of it, and nothing is logged', async () => {
    setAccess('all')
    // The connection has an open client of `project` events on B once a `project` call is answered.
    expect((await callB('schedules.list')).ok).toBe(true)
    const logged = bench.captured.length
    expect(await callB('schedules.pause', { id, machine: 'Forged', reason: { kind: 'linked', machine: 'Forged' }, paused: { kind: 'user' } })).toEqual({ ok: true, value: {} })
    expect(b.service.linkedMachines().map(({ name }) => name)).toEqual(['alpha'])
    expect(pausedOnB()).toEqual({ kind: 'linked', machine: 'alpha' })
    expect(await callB('schedules.list')).toMatchObject({ value: { schedules: expect.arrayContaining([expect.objectContaining({ id, state: 'Paused', next: null, paused: { kind: 'linked', machine: 'alpha' } })]) as unknown } })
    await vi.waitFor(() => expect(received).toContainEqual({ channel: 'schedules.changed', payload: { projectId: SHOP } }), { timeout: ms(5_000) })
    expect(bench.captured.slice(logged)).toEqual([])
  })

  it('the name is the one of the Machine whose connection the call came over, and B keeps the first reason', async () => {
    const c = await bench.machine('gamma')
    await bench.link(c, b)
    await c.service.connect(b.service.machine.id)
    b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'all', [c.service.machine.id]: 'all' } })
    expect(await c.service.call(b.service.machine.id, 'schedules.pause', { id })).toEqual({ ok: true, value: {} })
    expect(pausedOnB()).toEqual({ kind: 'linked', machine: 'gamma' })
    expect((await callB('schedules.pause', { id })).ok).toBe(true)
    expect(pausedOnB()).toEqual({ kind: 'linked', machine: 'gamma' })
  })

  it('while the app has no link service to ask for the name, the pause still lands', async () => {
    setAccess('all')
    app.service = undefined
    expect((await callB('schedules.pause', { id })).ok).toBe(true)
    expect(pausedOnB()).toEqual({ kind: 'linked', machine: 'a linked machine' })
  })

  it('A neither resumes nor changes it: those channels are not open to it, and only B ends the pause', async () => {
    setAccess('all')
    expect((await callB('schedules.pause', { id })).ok).toBe(true)
    const before = readFileSync(schedulesFile, 'utf8')
    for (const name of ['create', 'update', 'accept', 'resume', 'delete', 'runNow']) {
      expect(await callB(`schedules.${name}`, { id, fields: fields('other'), from: { kind: 'form' } })).toEqual({ ok: false, error: notOpenRefusal(`schedules.${name}`) })
    }
    expect(readFileSync(schedulesFile, 'utf8')).toBe(before)
    scheduleStore().resume(id)
    expect(pausedOnB()).toBeNull()
  })
})
