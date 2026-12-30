// One system notification of an item of the Assistant for the two Machines of a pair (worfy-assistant-home ticket 07;
// ADR-0129): the home asks the other Machine first, and that one shows it when the person used it last. Two link services on
// the bench (test/contract/link-bench.ts), 127.0.0.1 only, with the real RemoteCalls, link adapter and handler; the notes,
// the time without input and the focus of each Machine stand in. The link breaks off at a step of the handler, not after a time.
import type { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantNotices } from '../../src/main/assistant/window/notices'
import { reaches, tellThere, ToldHere } from '../../src/main/assistant/home/tell'
import { NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import { assistantHomeViewHandlers, NOT_FROM_HOME } from '../../src/main/ipc/assistant-home-view'
import type { HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { ASSISTANT_NOTE_TITLE, type AssistantView, type WindowItem } from '../../src/shared/assistant/window'
import { assistantHomeTell } from '../../src/shared/ipc/assistant-home-view'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/', getVersion: () => '0.0.0' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {
    static isSupported = () => false
  },
}))

/** What a Machine shows and how the person uses it; `showing`: what happens as it shows a note. */
const screen = (idle: number) => ({ idle, front: false, allowed: true, shown: [] as string[], click: (): void => undefined, showing: (): void => undefined, opened: 0 })
type Screen = ReturnType<typeof screen>
const partsOf = (of: Screen) => ({
  focused: () => of.front,
  allowed: () => of.allowed,
  reveal: () => void (of.opened += 1),
  show: (note: { title: string; body: string }, onClick: () => void) => {
    expect(note.title).toBe(ASSISTANT_NOTE_TITLE)
    of.shown.push(note.body)
    of.click = onClick
    of.showing()
  },
})
const viewOf = (...ids: string[]): AssistantView =>
  ({ on: true, workHours: true, items: ids.map((id) => ({ id, title: `The Run ${id} stopped`, projectName: 'shop', urgent: true, state: 'new' }) as WindowItem) }) as unknown as AssistantView

let bench: LinkBench
/** `checks`: how often it looked whether the PC answers; `within`: how long it waits for that; `checked`: what happens after a good answer. */
let mac: Screen & { machine: BenchMachine; calls: RemoteCalls; checks: number; within: number; checked: () => void | Promise<void> }
/** `asked`: how many calls reached its handler; `step`: what happens as it looks how long it was not used. */
let pc: Screen & { machine: BenchMachine; record: HomeRecord | null; told: ToldHere; asked: number; step: () => void; knows: boolean }
/** The ids the home keeps in its file. */
let kept: string[]
let asked: Promise<unknown>[]

const pcTold = (): ToldHere =>
  new ToldHere({
    ...partsOf(pc),
    idleSeconds: () => {
      pc.step()
      return pc.idle
    },
  })
const module = (): HandlerModule =>
  assistantHomeViewHandlers({
    record: () => pc.record,
    tell: (note) => {
      pc.asked += 1
      return pc.told.tell(note)
    },
  } as Parameters<typeof assistantHomeViewHandlers>[0]).filter((handler) => pc.knows || handler.channel.name !== assistantHomeTell.name)

/** worfy on the Mac, from its start: what it told of before is in `kept`. */
function notices(): AssistantNotices {
  const there = tellThere({
    partner: () => pc.machine.service.machine.id,
    idleSeconds: () => mac.idle,
    reached: async (machine) => {
      mac.checks += 1
      const good = await reaches(mac.machine.service, machine, mac.within)
      if (good) await mac.checked()
      return good
    },
    noteFor: (item) => (item.id.startsWith('demo') ? null : { itemId: `mac/${item.id}`, body: `masked ${item.id}` }),
    call: (machine, input, goes) => mac.calls.call(machine, assistantHomeTell.name, input, { once: goes }),
  })
  return new AssistantNotices({
    ...partsOf(mac),
    told: { read: () => kept, write: (ids) => void kept.push(...ids) },
    there: (item) => {
      const answer = there(item)
      if (answer !== null) asked.push(answer)
      return answer
    },
  })
}
/** The Mac looks at its items, and what came of it is there. */
async function look(ids: string[] = ['run-1'], on = notices()): Promise<void> {
  on.look(viewOf(...ids))
  await Promise.all(asked)
  await new Promise((resolve) => setImmediate(resolve))
}
const online = (): Promise<void> => vi.waitFor(() => expect(mac.calls.machines()).toMatchObject([{ online: true }]), { timeout: ms(10_000) })
async function connect(level: AccessLevel = 'all'): Promise<void> {
  pc.machine.service.settings.set({ projectsAccess: true, machines: { [mac.machine.service.machine.id]: level } })
  await mac.machine.service.connect(pc.machine.service.machine.id)
  await online()
}
const cut = (): void => mac.machine.service.connectionTo(pc.machine.service.machine.id)?.terminate()
/** The PC falls asleep: its side of the connection stays open and reads nothing any more. Answers what wakes it. */
function asleep(): () => void {
  const { ws } = pc.machine.service.connectionTo(mac.machine.service.machine.id) as unknown as { ws: { _socket: Socket } }
  ws._socket.pause()
  return () => void ws._socket.resume()
}
const shown = (): { mac: string[]; pc: string[] } => ({ mac: mac.shown, pc: pc.shown })
const [ON_MAC, ON_PC, NOWHERE] = [
  { mac: ['shop: The Run run-1 stopped'], pc: [] },
  { mac: [], pc: ['masked run-1'] },
  { mac: [], pc: [] },
]

beforeEach(async () => {
  bench = new LinkBench({ continueWithinMs: 200, ipcModules: { './link.ts': () => import('../../src/main/ipc/link').then((each) => each.default), './assistant-home-view.ts': () => Promise.resolve(module()) } })
  // Each reads what the test set for the PC before its service starts.
  pc = { ...screen(5), record: null, asked: 0, step: () => undefined, knows: true } as typeof pc
  kept = []
  asked = []
})
afterEach(async () => {
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

/** The Assistant of the pair works on the Mac; the person used the PC last, 5 s ago. */
async function pair(): Promise<void> {
  const [a, b] = [await bench.machine('mac'), await bench.machine('pc')]
  await bench.link(a, b)
  mac = Object.assign(screen(60), { machine: a, calls: new RemoteCalls(a.service, { continueWithinMs: 200, warn: () => undefined }), checks: 0, within: ms(10_000), checked: () => undefined })
  pc.machine = b
  pc.record = { partner: a.service.machine.id, home: a.service.machine.id, on: true, version: 1 }
  pc.told = pcTold()
}

describe('where the one notification shows', () => {
  it('on the Machine used last, with the text its Project lets out; a click opens the Assistant there', async () => {
    await pair()
    await connect()
    await look()
    expect(shown()).toEqual(ON_PC)
    pc.click()
    expect([pc.opened, mac.opened]).toEqual([1, 0])
  })

  it.each([
    ['the home was used last', () => void (pc.idle = 61), ON_MAC],
    ['both were used at the same time', () => void (pc.idle = 60), ON_MAC],
    ['worfy is in front there, where the person is', () => void (pc.front = true), NOWHERE],
    ['worfy is in front there, but the person is at the home', () => void Object.assign(pc, { front: true, idle: 61 }), ON_MAC],
    ['worfy is in front at the home, and the person is there', () => void ((pc.idle = 61), (mac.front = true)), NOWHERE],
    ['worfy is in front at the home, without the person', () => void (mac.front = true), ON_PC],
    ['they are off on the PC', () => void (pc.allowed = false), ON_MAC],
    ['they are off at the home', () => void (mac.allowed = false), ON_PC],
    ['they are off on both', () => void ((mac.allowed = false), (pc.allowed = false)), NOWHERE],
  ])('%s', async (_, set, expected) => {
    await pair()
    await connect()
    set()
    await look()
    expect(shown()).toEqual(expected)
    // Once for good: at the next look, and after a restart of worfy at the home and on the PC.
    pc.told = pcTold()
    await look()
    expect([shown(), pc.asked]).toEqual([expected, 1])
  })

  it('an item the PC may not know of shows at the home alone, and nothing is asked', async () => {
    await pair()
    await connect()
    await look(['demo-1'])
    expect([shown(), pc.asked]).toEqual([{ mac: ['shop: The Run demo-1 stopped'], pc: [] }, 0])
  })

  it('the person is at the home this very second: it shows there, and nothing is asked', async () => {
    await pair()
    await connect()
    Object.assign(pc, { idle: 0 })
    mac.idle = 0
    await look()
    expect([shown(), mac.checks, pc.asked]).toEqual([ON_MAC, 0, 0])
  })

  it('the person comes back to the home while it looks whether the PC answers: it shows there, and nothing is told to the PC', async () => {
    await pair()
    await connect()
    mac.checked = () => void (mac.idle = 0)
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
  })

  it.each<[string, (view: AssistantView) => AssistantView, object]>([
    ['was snoozed', (view) => ({ ...view, items: view.items.map((item) => ({ ...item, state: 'snoozed' })) }) as AssistantView, NOWHERE],
    ['is urgent no more', (view) => ({ ...view, items: view.items.map((item) => ({ ...item, urgent: false })) }), NOWHERE],
    ['is gone', (view) => ({ ...view, items: [] }), NOWHERE],
    ['waits, and the Assistant was turned off', (view) => ({ ...view, on: false }), NOWHERE],
    ['is of the PC, which cannot be asked now', (view) => ({ ...view, items: view.items.map((item) => ({ ...item, unavailable: true })) }), ON_MAC],
  ])('what the PC did not show the home shows only when it still waits: the item %s meanwhile', async (_, change, expected) => {
    await pair()
    await connect()
    const on = notices()
    pc.idle = 61
    pc.step = () => on.look(change(viewOf('run-1')))
    await look(['run-1'], on)
    expect([shown(), pc.asked]).toEqual([expected, 1])
  })

  it('worfy at the home ends while it asks: the item was told of nowhere, so it is after the next start (worfy-polish ticket 599)', async () => {
    await pair()
    await connect()
    await new Promise<void>((reached) => {
      mac.checked = () => (reached(), new Promise<void>(() => undefined))
      notices().look(viewOf('run-1'))
    })
    expect([shown(), kept]).toEqual([NOWHERE, []])
    mac.checked = () => undefined
    asked = []
    await look()
    expect([shown(), kept]).toEqual([ON_PC, ['run-1']])
  })

  it.each<[string, (view: AssistantView) => AssistantView]>([
    ['was turned off, or moved to the PC', (view) => ({ ...view, on: false })],
    ['had the item snoozed', (view) => ({ ...view, items: view.items.map((item) => ({ ...item, state: 'snoozed' })) }) as AssistantView],
  ])('the Assistant %s while the home asked: the item shows once it waits here again', async (_, change) => {
    await pair()
    await connect()
    const on = notices()
    pc.idle = 61
    pc.step = () => on.look(change(viewOf('run-1')))
    await look(['run-1'], on)
    // What moves to the PC with the Assistant does not say that the item was told of.
    expect([shown(), kept]).toEqual([NOWHERE, []])
    pc.step = () => undefined
    await look(['run-1'], on)
    expect([shown(), kept]).toEqual([ON_MAC, ['run-1']])
  })

  it('two items at once: each shows once, where it should', async () => {
    await pair()
    await connect()
    await look(['run-1', 'demo-1', 'run-2'])
    expect(shown()).toEqual({ mac: ['shop: The Run demo-1 stopped'], pc: ['masked run-1', 'masked run-2'] })
  })

  it('a home that could not keep what it told of asks again after a restart: the PC does not show it twice', async () => {
    await pair()
    await connect()
    await look()
    kept.length = 0
    pc.idle = 61
    await look()
    expect([shown(), pc.asked]).toEqual([ON_PC, 2])
  })
})

describe('the connection', () => {
  it('there was none, and none comes: the home shows it itself', async () => {
    await pair()
    mac.within = 50
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
  })

  it.each([
    ['the notifications of both are on', true],
    ['they are off at the home', false],
  ])('it is away for a moment as the item comes, and %s: the PC shows it all the same (worfy-polish ticket 599)', async (_, allowed) => {
    await pair()
    await connect()
    mac.allowed = allowed
    cut()
    await vi.waitFor(() => expect(mac.calls.machines()).toMatchObject([{ online: false }]), { timeout: ms(10_000) })
    const looked = look()
    await connect()
    await looked
    expect([shown(), mac.checks, pc.asked]).toEqual([ON_PC, 1, 1])
  })

  it('it breaks off while the home looks whether the PC answers, and comes back: the PC shows it', async () => {
    await pair()
    await connect()
    const wake = asleep()
    const looked = look()
    await vi.waitFor(() => expect(mac.checks).toBe(1), { timeout: ms(10_000) })
    cut()
    wake()
    await vi.waitFor(() => expect(mac.calls.machines()).toMatchObject([{ online: false }]), { timeout: ms(10_000) })
    await connect()
    await looked
    expect([shown(), mac.checks, pc.asked]).toEqual([ON_PC, 1, 1])
  })

  // Node warns of a leak from eleven listeners of one event on.
  it.each([
    ['comes back', true],
    ['does not', false],
  ])('twelve items wait for a connection that %s with one listener, and leave none (worfy-polish ticket 599)', async (_, back) => {
    await pair()
    await connect()
    cut()
    await vi.waitFor(() => expect(mac.calls.machines()).toMatchObject([{ online: false }]), { timeout: ms(10_000) })
    const { service } = mac.machine
    const before = service.listenerCount('connected')
    const answers = Array.from({ length: 12 }, (_each, index) => reaches(service, pc.machine.service.machine.id, back && index > 0 ? ms(10_000) : 50))
    expect(service.listenerCount('connected')).toBe(before + 1)
    // The first gives up; the others wait on.
    expect(await answers[0]).toBe(false)
    if (back) await connect()
    expect(await Promise.all(answers)).toEqual(answers.map((_each, index) => back && index > 0))
    expect(service.listenerCount('connected')).toBe(before)
  })

  it('it broke off before the call and does not come back: the home shows it itself', async () => {
    await pair()
    await connect()
    mac.within = 50
    cut()
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
  })

  it('it breaks off after the PC answered and before the call, and does not come back: the home shows it itself', async () => {
    await pair()
    await connect()
    mac.checked = cut
    await look()
    expect([shown(), mac.checks, pc.asked]).toEqual([ON_MAC, 1, 0])
  })

  it.each([0, 3])('the PC sleeps and its connection still counts as open, the home was used %i s ago: the home shows it, once', async (idle) => {
    await pair()
    await connect()
    mac.idle = idle
    mac.within = 300
    const wake = asleep()
    const looked = look()
    // As after a change of network, or once the home woke up itself.
    mac.machine.service.checkConnections(50)
    await looked
    expect([shown(), mac.checks, pc.asked]).toEqual([ON_MAC, idle === 0 ? 0 : 1, 0])
    wake()
    await mac.machine.service.connect(pc.machine.service.machine.id)
    await online()
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
  })

  it('the PC sleeps and nothing has cut the connection yet: the home waits a short time alone, and the late answer changes nothing', async () => {
    await pair()
    await connect()
    mac.within = 50
    const wake = asleep()
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
    expect(mac.machine.service.isConnected(pc.machine.service.machine.id)).toBe(true)
    wake()
    // Goes after what waited in the connection.
    await mac.calls.call(pc.machine.service.machine.id, 'assistantHome.steps', { messageIds: [] })
    expect([shown(), pc.asked]).toEqual([ON_MAC, 0])
  })

  /** The answer of the PC is lost once: the connection breaks off as it shows the note, or before it decides. */
  const LOST: [string, () => void][] = [
    ['as the PC shows it', () => void (pc.showing = () => ((pc.showing = () => undefined), cut()))],
    ['before the PC decides', () => void (pc.step = () => ((pc.step = () => undefined), cut()))],
  ]
  const isOffline = (): Promise<void> => vi.waitFor(() => expect(mac.calls.machines()).toMatchObject([{ online: false }]), { timeout: ms(10_000) })

  it.each(LOST)('it breaks off %s, and comes back: the PC is asked once more, and knows that it showed it', async (_, at) => {
    await pair()
    await connect()
    at()
    const looked = look()
    await isOffline()
    await connect()
    await looked
    expect([shown(), pc.asked]).toEqual([ON_PC, 2])
  })

  it.each(LOST)('it breaks off %s, and a new worfy there knows nothing of it: rather twice than never', async (_, at) => {
    await pair()
    await connect()
    at()
    const looked = look()
    await isOffline()
    pc.told = pcTold()
    await connect()
    await looked
    expect([shown(), pc.asked]).toEqual([{ mac: [], pc: ['masked run-1', 'masked run-1'] }, 2])
  })

  it.each(LOST)('it breaks off %s, and does not come back: the home shows it too', async (_, at) => {
    await pair()
    await connect()
    mac.within = 300
    at()
    await look()
    expect([shown(), pc.asked]).toEqual([{ ...ON_PC, ...{ mac: ON_MAC.mac } }, 1])
  })

  it('the PC ends before it shows it: the home does (worfy-polish ticket 599)', async () => {
    await pair()
    await connect()
    mac.within = 300
    pc.step = () => {
      cut()
      throw new Error('worfy ended')
    }
    await look()
    expect([shown(), pc.asked]).toEqual([ON_MAC, 1])
  })

  it('answers outside the contract do not say that it was shown: the home shows it', async () => {
    await pair()
    const calls = vi.fn((_machine: string, _input: unknown, goes: () => void) => (goes(), Promise.resolve({ ok: false as const, error: 'assistantHome.tell: PC answered outside the contract' })))
    const tell = tellThere({ partner: () => 'pc', idleSeconds: () => 60, reached: () => Promise.resolve(true), noteFor: () => ({ itemId: 'a', body: 'b' }), call: calls })
    expect(await tell(viewOf('a').items[0]!)).toBe(false)
    expect(calls).toHaveBeenCalledTimes(2)
  })

  it('a worfy there that does not know the channel yet: the home shows it itself, as without a connection', async () => {
    pc.knows = false
    await pair()
    await connect()
    await look()
    expect(shown()).toEqual(ON_MAC)
  })
})

describe('who may', () => {
  it('Read only is enough; with access Off the home shows it itself', async () => {
    await pair()
    await connect('read')
    await look()
    expect(shown()).toEqual(ON_PC)
    pc.machine.service.settings.setLevel(mac.machine.service.machine.id, 'off')
    await look(['run-2'])
    expect(shown()).toEqual({ mac: ['shop: The Run run-2 stopped'], pc: ON_PC.pc })
  })

  it('a third Machine with Full access shows nothing here, nor does the other one of the pair while the Assistant works here', async () => {
    await pair()
    const laptop = await bench.machine('laptop')
    await bench.link(laptop, pc.machine)
    const { id } = pc.machine.service.machine
    pc.machine.service.settings.set({ projectsAccess: true })
    pc.machine.service.settings.setLevel(laptop.service.machine.id, 'all')
    await laptop.service.connect(id)
    const note = { idleSeconds: 60, title: ASSISTANT_NOTE_TITLE, body: 'Hello', itemId: 'laptop/1' }
    const refused = (why: string) => ({ ok: false, error: expect.stringContaining(why) as string })
    expect(await new RemoteCalls(laptop.service).call(id, assistantHomeTell.name, note)).toEqual(refused(NOT_THE_PAIR))
    await connect()
    pc.record = { ...pc.record!, home: id }
    expect(await mac.calls.call(id, assistantHomeTell.name, note)).toEqual(refused(NOT_FROM_HOME))
    pc.record = null
    expect(await mac.calls.call(id, assistantHomeTell.name, note)).toEqual(refused(NOT_THE_PAIR))
    expect([shown(), pc.asked]).toEqual([NOWHERE, 0])
  })
})
