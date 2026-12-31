// `home.watch` over real link services (worfy-mobile ticket 17): a computer with stand-ins of the app's parts
// (test/home-parts.ts), phones and a second computer in one process (test/contract/link-bench.ts), 127.0.0.1 only. A phone
// is one by the `ios` of its own `hello`, and reads what it hears as the app on it does (src/shared/home/read.ts). Here:
// the whole answer and then only the Project that changed, masked texts, who may ask, and what ends a subscription. How
// the facts are read is in test/unit/home-read.test.ts.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { homeHandlers, PHONE_ONLY } from '../../src/main/ipc/home'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { PushScheduler } from '../../src/main/push/scheduler'
import { homePushedShown, homeWatchShown, type HomeShown } from '../../src/shared/home/read'
import { patchedHome, type Home } from '../../src/shared/ipc/home'
import { doneTicket, HomeStandIn, said } from '../home-parts'
import { BY_HAND, callsOf, leaks, maskedSessions, TOKEN, type MaskedStandIn } from '../masked-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const idOf = (machine: BenchMachine): string => machine.service.machine.id
const NOTHING = {}

let dir: string
let stand: HomeStandIn
let masked: MaskedStandIn
let push: PushScheduler
let bench: LinkBench
let desk: BenchMachine

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-link-home-')))
  masked = maskedSessions(dir)
  stand = new HomeStandIn(dir, { sessions: masked.sessions })
  push = new PushScheduler()
  bench = new LinkBench({ ipcModules: { './home.ts': () => Promise.resolve(homeHandlers(push, () => stand.parts())) } })
  desk = await bench.machine('desk', { platform: 'mac' })
  desk.service.settings.set({ projectsAccess: true })
  new RemoteCalls(desk.service)
})

afterEach(async () => {
  const leaked = bench.leakedSecrets()
  await bench.close()
  push.dispose()
  removeTestTree(dir)
  expect(leaked).toEqual([])
})

/** A Machine linked to the desk with read-only access there, and what it makes of the answers it hears. `patches`: whether its `hello` names them. */
async function linked(label: string, platform: 'ios' | 'windows', patches = true) {
  const machine = await bench.machine(label, { platform })
  const own = machine.service as unknown as { sendHello(connection: { send(frame: { payload: object }): void }): void }
  const real = own.sendHello.bind(machine.service)
  if (!patches) own.sendHello = (connection) => real(Object.assign(Object.create(connection) as typeof connection, { send: (frame: { payload: object }) => connection.send({ ...frame, payload: { ...frame.payload, patches: undefined } }) }))
  await bench.link(machine, desk)
  desk.service.settings.setLevel(idOf(machine), 'read')
  const calls = new RemoteCalls(machine.service)
  /** Every payload, as it came. */
  const heard: unknown[] = []
  let shown: { version: number; value: HomeShown } | null = null
  calls.on('event', ({ channel, payload }: { channel: string; payload: unknown }) => {
    if (channel !== 'home.pushed') return
    heard.push(payload)
    const event = homePushedShown.payload.parse(payload)
    if ('patch' in event) {
      const value = shown?.version === event.since ? patchedHome(shown.value, event.patch) : null
      if (value !== null) shown = { version: event.version, value }
    } else if (event.result.ok) shown = { version: event.version, value: event.result.value }
  })
  await machine.service.connect(idOf(desk))
  await until(() => expect([desk.service.linkedMachines().find(({ id }) => id === idOf(machine))?.platform, calls.machines()[0]?.sharing]).toEqual([platform, 'yes']))
  return {
    machine,
    heard,
    call: (channel: string, input: unknown = NOTHING) => calls.call(idOf(desk), channel, input),
    async watch(): Promise<unknown> {
      const answer = await calls.call(idOf(desk), 'home.watch', NOTHING)
      if (!answer.ok) throw new Error(answer.error)
      const read = homeWatchShown.output.parse(answer.value)
      if (!read.result.ok) throw new Error(read.result.error)
      shown = { version: read.version, value: read.result.value }
      return answer.value
    },
    shown: () => shown!.value,
    project: (id: string) => shown!.value.projects.find((project) => project.id === id)!,
  }
}

describe('a phone subscribed to the Projects of a computer', () => {
  it('has the whole answer first, then only the Project that changed; what it makes of that is the answer a phone that comes now gets', async () => {
    for (const size of ['quiet', 'usual', 'busy'] as const) stand.addSized(size, 1)
    const phone = await linked('phone', 'ios')
    await phone.watch()
    expect(phone.shown().projects.map(({ id }) => id)).toEqual(['quiet-00000001', 'usual-00000001', 'busy-00000001'])
    // The Results come after the first answer.
    await until(() => expect(phone.shown().projects.every(({ results }) => results.length > 0)).toBe(true))
    const settled = phone.heard.length

    stand.tickets('usual-00000001', [doneTicket('returns', 9, 'Ninth', stand.now)])
    await until(() => expect(phone.project('usual-00000001').finished.map(({ title }) => title)).toEqual(['Ninth']))
    expect(phone.heard.slice(settled)).toEqual([{ version: expect.any(Number) as unknown, since: expect.any(Number) as unknown, patch: { projects: [0, expect.objectContaining({ id: 'usual-00000001' }), 2] } }])

    const tablet = await linked('tablet', 'ios')
    await tablet.watch()
    expect(phone.shown()).toEqual(tablet.shown())
    // One reading for both.
    expect(stand.hub.subscriberCount).toBe(1)

    // A Project goes from the list, another comes: places move, and the answers are the same again.
    stand.projects.splice(0, 1)
    stand.addSized('quiet', 7)
    stand.projectList.tell()
    await until(() => expect(phone.shown().projects.map(({ id }) => id)).toEqual(['usual-00000001', 'busy-00000001', 'quiet-00000007']))
    const late = await linked('late', 'ios')
    await late.watch()
    await until(() => expect(phone.shown()).toEqual(late.shown()))
  })

  it('a phone whose worfy takes no patches is sent the answer whole', async () => {
    for (const n of [1, 2]) stand.addSized('quiet', n)
    const phone = await linked('phone', 'ios', false)
    await phone.watch()
    stand.tickets('quiet-00000001', [doneTicket('returns', 9, 'Ninth', stand.now)])
    await until(() => expect(phone.project('quiet-00000001').finished.map(({ title }) => title)).toEqual(['Ninth']))
    expect((phone.heard.at(-1) as { result: { value: Home } }).result.value.projects.map(({ id }) => id)).toEqual(['quiet-00000001', 'quiet-00000002'])
  })

  it('reads masked texts alone, and nothing of a Project kept on the computer only, not even that there is one', async () => {
    const usual = stand.addSized('usual', 1)
    const session = usual.chats[0]!.sessionId!
    masked.add(session, usual.path)
    usual.titles.set(session, `Try ${BY_HAND}`)
    const secret = `${BY_HAND} and ${TOKEN}`
    usual.asks = { sessions: [{ id: session, title: `Try ${BY_HAND}`, requests: [{ requestId: 'r1', type: 'question', at: 1, text: `Deploy with ${secret}?` }], error: null, restart: null, product: null, poll: null }] }
    const hidden = stand.addSized('busy', 2)
    Object.assign(hidden, { localOnly: true })
    const phone = await linked('phone', 'ios')
    const answers: unknown[] = [await phone.watch()]
    stand.event(session, said(`Deployed with ${secret}`, stand.now))
    stand.tickets(usual.id, [doneTicket('returns', 9, `Rotate ${TOKEN}`, stand.now)])
    stand.event(hidden.chats[0]!.sessionId!, said(`Deployed with ${secret}`, stand.now))
    stand.tickets(hidden.id, [])
    await until(() => expect([phone.project(usual.id).finished[0]!.title, phone.project(usual.id).live.find((chat) => chat.sessionId === session)!.now]).toEqual(['Rotate ‹API_KEY_1›', 'Deployed with ‹SECRET_1› and ‹API_KEY_1›']))
    answers.push(...phone.heard)
    expect(phone.project(usual.id).asks).toMatchObject([{ known: true, title: 'Try ‹SECRET_1›', text: 'Deploy with ‹SECRET_1› and ‹API_KEY_1›?' }])
    expect(leaks(answers)).toEqual([])
    expect(JSON.stringify(answers)).not.toContain(hidden.id)
    expect(JSON.stringify(answers)).not.toContain(hidden.name)
  })
})

describe('the end of a subscription', () => {
  it.each<[string, (phone: Awaited<ReturnType<typeof linked>>) => unknown]>([
    ['its access is turned off', ({ machine }) => desk.service.settings.setLevel(idOf(machine), 'off')],
    ['it is removed', ({ machine }) => desk.service.revoke(idOf(machine))],
    ['it leaves the pages', ({ call }) => call('home.unwatch')],
    ['it goes', ({ machine }) => machine.service.stop()],
  ])('%s: nothing is listened to, read or sent any more', async (_what, end) => {
    stand.addSized('usual', 1)
    const phone = await linked('phone', 'ios')
    await phone.watch()
    await until(() => expect(phone.project('usual-00000001').results.length).toBe(4))
    expect(stand.listening).toBeGreaterThan(8)
    await end(phone)
    await until(() => expect(stand.listening).toBe(0))
    const [heard, reads] = [phone.heard.length, stand.reads.length]
    stand.speak(1)
    stand.tickets('usual-00000001', [])
    push.touch('home')
    // Longer than the second between two answers.
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect([phone.heard.length, stand.reads.length]).toEqual([heard, reads])
  })

  it('of one phone leaves the other its answers', async () => {
    stand.addSized('quiet', 1)
    const [phone, tablet] = [await linked('phone', 'ios'), await linked('tablet', 'ios')]
    await phone.watch()
    await tablet.watch()
    desk.service.settings.setLevel(idOf(phone.machine), 'off')
    stand.tickets('quiet-00000001', [doneTicket('returns', 9, 'Ninth', stand.now)])
    await until(() => expect(tablet.project('quiet-00000001').finished.map(({ title }) => title)).toEqual(['Ninth']))
    expect(await phone.call('home.watch')).toMatchObject({ ok: false })
    // Allowed again, it asks anew.
    desk.service.settings.setLevel(idOf(phone.machine), 'read')
    await phone.watch()
    expect(phone.shown()).toEqual(tablet.shown())
  })
})

describe('who may ask', () => {
  it('a linked computer and a window of this one are refused, and nothing is read for them', async () => {
    stand.addSized('usual', 1)
    const laptop = await linked('laptop', 'windows')
    desk.service.settings.setLevel(idOf(laptop.machine), 'all')
    for (const channel of ['home.watch', 'home.unwatch']) expect(await laptop.call(channel)).toEqual({ ok: false, error: expect.stringContaining(PHONE_ONLY) as unknown })
    const window = await callsOf(homeHandlers(push, () => stand.parts()))
    for (const channel of ['home.watch', 'home.unwatch']) await expect(window.here(channel, NOTHING)).rejects.toThrow(PHONE_ONLY)
    expect([stand.reads, stand.listening]).toEqual([[], 0])
  })
})
