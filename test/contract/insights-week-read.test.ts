// The key of the owner and the reading of their weeks (worfy-insights ticket 12): the real handlers over a data folder of their own, and
// the Worker of insights-server/ over the stand-in for its database, asked in this process. No request leaves it.
import { timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import worker, { type Env } from '../../insights-server/src/index'
import { LocalD1 } from '../../insights-server/test/d1'
import { closedReason } from '../../src/main/assistant/calls/closed'
import { Collector } from '../../src/main/insights/collect'
import { NO_KEY, OwnerWeeks, WEEKS_KEPT } from '../../src/main/insights/week/weeks'
import { insightsWeekHandlers } from '../../src/main/ipc/insights-week'
import { registerIpc, type ModuleLoader } from '../../src/main/ipc/index'
import { createLinkIpc, LinkPeer, notOpenRefusal } from '../../src/main/link/ipc-adapter'
import type { Week } from '../../src/shared/insights/week'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { insightsWeekChanged, type WeekRead } from '../../src/shared/ipc/insights-week'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.4.0', getAppPath: () => '/app', getPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

const KEY = 'an-invented-key-of-the-owner-0123456789'
const NOBODY = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }
const sample = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/insights/week.json'), 'utf8')) as Week

type Listener = (event: IpcMainInvokeEvent, input: unknown) => Promise<IpcResult<unknown>>
let root: string
let folder: string
let env: Env
let logged: MockInstance[]
let told: boolean[]
let listeners: Map<string, Listener>
let weeks: OwnerWeeks
let address: URL | null
let asked: { url: string; init: RequestInit }[]
/** What stands for the server; the Worker itself unless a test says otherwise. */
let server: (url: string, init: RequestInit) => Promise<Response>

const modules: Record<string, ModuleLoader> = { week: () => Promise.resolve(insightsWeekHandlers(() => weeks, (has) => void told.push(has))) }
const start = (): OwnerWeeks =>
  new OwnerWeeks({
    folder,
    address: () => address,
    version: () => '0.4.0+2f35685',
    through: {
      fetch: (url, init) => {
        asked.push({ url: String(url), init: init! })
        return server(String(url), init!)
      },
    },
  })

beforeEach(async () => {
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-22T12:00:00Z') })
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-week-')))
  folder = join(root, 'insights', 'week')
  env = { DB: new LocalD1(), OWNER_KEY: KEY, GITHUB_REPO: 'someone/private-errors' }
  address = new URL('https://insights.example.com/')
  asked = []
  told = []
  server = (url, init) => worker.fetch(new Request(url, { headers: init.headers! }), env)
  weeks = start()
  listeners = new Map()
  await registerIpc({ handle: (name, listener) => void listeners.set(name, listener as Listener) }, {
    modules,
    isTrustedSender: () => true,
  })
})
afterEach(() => {
  if (existsSync(folder)) chmodSync(folder, 0o700)
  removeTestTree(root)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const answers: IpcResult<unknown>[] = []
async function call<T>(name: string, input?: unknown): Promise<IpcResult<T>> {
  const answer = (await listeners.get(`${IPC_CHANNEL_PREFIX}insights.week.${name}`)!({ senderFrame: { url: 'app://worfy/index.html' } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
  answers.push(answer)
  return answer
}
async function read(week: string | null = null): Promise<WeekRead> {
  const answer = await call<WeekRead>('read', week)
  if (!answer.ok) throw new Error(answer.error)
  return answer.value
}
const setKey = (key: string | null): Promise<IpcResult<void>> => call('setKey', key)
const has = async (): Promise<unknown> => {
  const answer = await call<boolean>('has')
  return answer.ok ? answer.value : answer.error
}
const gives = (over: Partial<Week> & Record<string, unknown> = {}): void => void (server = () => Promise.resolve(Response.json({ ...sample, ...over })))
const lost = (): void => void (server = () => Promise.reject(new TypeError(`fetch failed for ${KEY}`)))

describe('the key', () => {
  it('is kept for this person alone, and every window hears of it; Remove deletes it and the numbers', async () => {
    expect(await has()).toBe(false)
    expect(await setKey(`  ${KEY}\n`)).toEqual({ ok: true, value: undefined })
    expect([await has(), told]).toEqual([true, [true]])
    if (process.platform !== 'win32') expect([statSync(folder).mode & 0o777, statSync(join(folder, 'key.json')).mode & 0o777]).toEqual([0o700, 0o600])
    // The next start of worfy.
    weeks = start()
    expect(await has()).toBe(true)
    await read()
    expect(readdirSync(folder).sort()).toEqual(['key.json', 'numbers.json'])
    if (process.platform !== 'win32') expect(statSync(join(folder, 'numbers.json')).mode & 0o777).toBe(0o600)
    // What an earlier start could not read may hold the key too.
    writeFileSync(join(folder, 'key.json.unreadable-2027'), KEY)
    expect(await setKey(null)).toEqual({ ok: true, value: undefined })
    expect([await has(), told, existsSync(folder)]).toEqual([false, [true, false], false])
  })

  it.each(['', '   ', KEY.slice(0, 31), `${KEY} ${KEY}`, `${KEY}\u00e9`, `${KEY}\nx: y`])('that is none is refused, and not said again: %j', async (key) => {
    const refused = await setKey(key)
    expect(refused).toMatchObject({ ok: false })
    expect(JSON.stringify(refused)).toContain(NO_KEY)
    if (key.trim() !== '') expect(JSON.stringify(refused)).not.toContain(key.trim())
    expect([await has(), told, existsSync(folder)]).toEqual([false, [false], false])
  })

  it('that the disk does not take is not kept, and the window is told so', async () => {
    mkdirSync(join(folder, 'key.json'), { recursive: true })
    writeFileSync(join(folder, 'key.json', 'in the way'), '')
    const refused = await setKey(KEY)
    expect(refused).toMatchObject({ ok: false })
    expect(JSON.stringify(refused)).not.toContain(KEY)
  })

  it('goes into one header of one request, and nowhere else', async () => {
    await setKey(KEY)
    await read()
    await read('2027-W06')
    expect(asked.map(({ url }) => url)).toEqual(['https://insights.example.com/v1/week', 'https://insights.example.com/v1/week?week=2027-W06'])
    for (const { init } of asked) {
      expect(init).toMatchObject({ redirect: 'error', headers: { 'user-agent': 'worfy/0.4.0+2f35685', authorization: `Bearer ${KEY}` } })
      expect([init.method, init.body]).toEqual([undefined, undefined])
    }
    lost()
    await read()
    server = () => Promise.resolve(new Response(KEY, { status: 500 }))
    await read()
    server = () => Promise.resolve(new Response(KEY))
    await read()
    await setKey(`${KEY} x`)
    // The count of worfy's own errors writes the Report beside it.
    const app = { build: 1, version: '0.4.0+2f35685', platform: 'darwin' as const, osMajor: 26, arch: 'arm64' as const, vendors: [] }
    const collector = new Collector({ folder: join(root, 'insights'), diagnostics: root, processGone: join(root, 'process-gone.jsonl'), appFolder: '/app', app: () => app, names: () => Promise.resolve(NOBODY), namesNow: () => NOBODY })
    collector.look()
    // The count leaves out the label of its own lines; under another one it takes them.
    for (const spy of logged) for (const [line] of spy.mock.calls) collector.take({ at: Date.now(), build: '1', level: 'warn', label: 'week', text: `[week] ${String(line)}` })
    collector.take({ at: Date.now(), build: '1', level: 'warn', label: 'week', text: '[week] it is counted' })
    await vi.waitFor(() => expect(readFileSync(join(root, 'insights', 'day.json'), 'utf8')).toContain('it is counted'), { timeout: ms(10_000) })
    collector.stop()
    const texts = [JSON.stringify(answers), JSON.stringify(logged.flatMap((spy) => spy.mock.calls)), readFileSync(join(root, 'insights', 'day.json'), 'utf8'), readFileSync(join(folder, 'numbers.json'), 'utf8')]
    expect(texts.join('\n')).not.toContain(KEY)
  })
})

describe('the numbers of a week', () => {
  beforeEach(() => setKey(KEY))

  it('come from the server, with the repository of the issues; an empty week is one too', async () => {
    const fresh = await read()
    expect(fresh).toMatchObject({ problem: null, read: '2027-02-22T12:00:00.000Z', numbers: { week: '2027-W07', running: '2027-W08', repo: 'someone/private-errors', installs: { sent: 0 }, errors: { total: 0, top: [] } } })
    expect((await read('2027-W06')).numbers?.week).toBe('2027-W06')
  })

  it('stay without a network: the last week that has ended, a week by its name, and none for one never read', async () => {
    gives({ week: '2027-W07' })
    await read()
    gives({ week: '2027-W05' })
    vi.setSystemTime('2027-02-22T13:00:00Z')
    await read('2027-W05')
    // Read while it went on.
    gives({ week: '2027-W08', running: '2027-W08' })
    await read('2027-W08')
    lost()
    weeks = start()
    expect(await read()).toMatchObject({ problem: { kind: 'offline' }, read: '2027-02-22T12:00:00.000Z', numbers: { week: '2027-W07' } })
    expect(await read('2027-W05')).toMatchObject({ problem: { kind: 'offline' }, read: '2027-02-22T13:00:00.000Z', numbers: { week: '2027-W05' } })
    expect(await read('2027-W04')).toEqual({ problem: { kind: 'offline' }, read: null, numbers: null })
  })

  it('are read anew each time, and half a year of them is kept, the newest', async () => {
    gives({ installs: { ...sample.installs, sent: 5 } })
    await read()
    gives({ installs: { ...sample.installs, sent: 6 } })
    expect((await read()).numbers?.installs.sent).toBe(6)
    for (let number = 1; number <= WEEKS_KEPT; number += 1) {
      gives({ week: `2026-W${String(number + 20).padStart(2, '0')}` })
      await read(`2026-W${number + 20}`)
    }
    const { weeks: kept } = JSON.parse(readFileSync(join(folder, 'numbers.json'), 'utf8')) as { weeks: { numbers: Week }[] }
    expect(kept.map(({ numbers }) => numbers.week)).toEqual(['2027-W07', ...Array.from({ length: WEEKS_KEPT - 1 }, (_, index) => `2026-W${46 - index}`)])
    expect(kept[0]!.numbers.installs.sent).toBe(6)
  })

  it('stay when the server does not take the key any more', async () => {
    gives()
    await read()
    server = (url, init) => worker.fetch(new Request(url, { headers: init.headers! }), { ...env, OWNER_KEY: `another-${KEY}` })
    expect(await read()).toMatchObject({ problem: { kind: 'refused' }, numbers: { week: '2027-W07' } })
    expect(await has()).toBe(true)
  })

  it('of a newer server are read without what this worfy does not know', async () => {
    gives({ spare: { deep: 1 }, features: { used: [{ feature: 'telepathy', installs: 2, days: 3 }], nobody: [] } as never })
    const { problem, numbers } = await read()
    expect([problem, numbers?.features.used]).toEqual([null, [{ feature: 'telepathy', installs: 2 }]])
    expect(numbers).not.toHaveProperty('spare')
  })

  it.each([
    [404, '', { kind: 'no-week' }],
    [500, '', { kind: 'answer', status: 500 }],
    [429, '', { kind: 'answer', status: 429 }],
    [200, '<html>', { kind: 'answer', status: null }],
    [200, '{"week":"2027-W07"}', { kind: 'answer', status: null }],
  ])('are not there when it answers %d %j', async (status, body, problem) => {
    server = () => Promise.resolve(new Response(body, { status }))
    expect(await read()).toEqual({ problem, read: null, numbers: null })
    expect(readdirSync(folder)).toEqual(['key.json'])
  })

  it('are not asked for without an address, nor without a key', async () => {
    address = null
    expect(await read()).toEqual({ problem: { kind: 'no-server' }, read: null, numbers: null })
    address = new URL('https://insights.example.com')
    await setKey(null)
    expect(await read()).toEqual({ problem: { kind: 'refused' }, read: null, numbers: null })
    expect(asked).toEqual([])
  })

  it('that come after the key was removed are neither shown nor written', async () => {
    let answer: (response: Response) => void = () => undefined
    server = () => new Promise((resolve) => (answer = resolve))
    const late = read()
    await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: ms(10_000) })
    await setKey(null)
    answer(Response.json(sample))
    expect((await late).numbers).toBeNull()
    expect(existsSync(folder)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('are shown all the same when the disk does not take them', async () => {
    gives()
    chmodSync(folder, 0o500)
    expect((await read()).numbers?.week).toBe('2027-W07')
    expect(String(logged[2]!.mock.calls[0]![0])).toMatch(/^\[insights\] the week could not be kept/)
  })

  it('that were damaged on the disk are set aside, and the server is asked as before', async () => {
    gives()
    writeFileSync(join(folder, 'numbers.json'), '{"v":1,"weeks":[{')
    expect((await read()).numbers?.week).toBe('2027-W07')
    lost()
    expect((await read()).numbers?.week).toBe('2027-W07')
  })
})

describe('the channels', () => {
  it('are closed for a Linked machine and for the Assistant', async () => {
    const linked = await createLinkIpc({ modules, isLinked: () => true })
    const peer = new LinkPeer({ machineId: 'b2c3d4e5-0000-4000-8000-000000000002', describe: () => 'linked', push: () => undefined, local: () => ({ id: 'a', name: 'desk', protocol: 1, build: '1' }), warn: () => undefined })
    peer.setAccess('all')
    await setKey(KEY)
    // Every channel the module answers, so one that is added later stands here too.
    const names = [...listeners.keys()].map((name) => name.slice(IPC_CHANNEL_PREFIX.length))
    expect(names.sort()).toEqual(['insights.week.has', 'insights.week.read', 'insights.week.setKey'])
    for (const name of names) {
      expect(await linked.call(peer, name, null, 'desk'), name).toEqual({ ok: false, error: notOpenRefusal(name) })
      expect(closedReason(name), name).not.toBeNull()
    }
    expect([await has(), asked]).toEqual([true, []])
    expect([insightsWeekChanged.access, closedReason(insightsWeekChanged.name) === null]).toEqual(['local', false])
  })
})
