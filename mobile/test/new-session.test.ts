// A new chat from the phone (src/data/new-session.ts) and the menu of a chat (src/data/chat-menu.ts) against a real link service of
// worfy (chat-desk.ts): each of the three calls that begin a chat may be refused, stay without an answer, or not leave the phone.
// The text is never lost, and there is never a second chat.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { BackgroundTask } from '../../src/shared/agent/background-tasks'
import { agentConfigure, agentControls, agentInterrupt, agentModels } from '../../src/shared/ipc/agent'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { sessionsModels, sessionsNew, sessionsStart } from '../../src/shared/ipc/sessions'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { removeTestTree } from '../../test/remove'
import { ms } from '../../test/time-scale'
import { type ChatMenuStore, createChatMenu, MAYBE_INTERRUPTED } from '../src/data/chat-menu'
import { type Chats, type ChatPlace, createChats } from '../src/data/chats'
import { createDrafts, type Drafts } from '../src/data/drafts'
import { createFolders } from '../src/data/folders'
import { createHome } from '../src/data/home'
import { createNewChats, MADE_ALREADY, MADE_IS_GONE, MAYBE_MADE, type NewChats, readOffer } from '../src/data/new-session'
import { madeHome } from '../src/demo/home'
import { type Computers, createComputers } from '../src/link/computers'
import { WAITS } from '../src/link/connection'
import { createTransport, type Transport } from '../src/link/transport'
import { type ChatDesk, chatDesk, MODELS } from './chat-desk'
import { type NodeWire, nodeWire } from './node-wire'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const SHOP = 'returns-shop'
const TEXT = 'Sort the list\nby date'

interface Phone {
  computers: Computers
  drafts: Drafts
  chats: Chats
  transport: Transport
  fresh: NewChats
  /** Ends the app as iOS does. */
  end(): void
}
let dir: string
let stops: (() => unknown)[]
let desk: ChatDesk
let wire: NodeWire
let id: string

function app(over: NodeWire): Phone {
  const computers = createComputers(over, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 50, short: 0 } })
  const transport = createTransport(computers)
  const home = createHome({ computers, transport, wire: over, waits: { retry: 50, save: 20 } })
  const drafts = createDrafts({ computers, transport, wire: over, wait: 5 })
  const chats = createChats({ computers, transport, home, folders: createFolders(transport), drafts, pace: 5, retry: 50 })
  const ends = [home.start(), drafts.start(), chats.start()]
  computers.front(true)
  void computers.start()
  const end = (): void => {
    for (const one of ends.splice(0)) one()
    computers.front(false)
    over.stop()
  }
  stops.push(end)
  return { computers, drafts, chats, transport, fresh: createNewChats({ drafts, transport, chats }), end }
}
const allow = (): void => void desk.machine.service.settings.setLevel(desk.machine.service.linkedMachines()[0]!.id, 'all')
async function linked(): Promise<Phone> {
  const phone = app(wire)
  await until(() => expect(phone.computers.get().loaded).toBe(true))
  const code = await desk.bench.codeOf(desk.machine)
  expect(await phone.computers.pair(`127.0.0.1:${desk.bench.portOf(desk.machine)}`, code)).toBe('')
  await until(() => expect(phone.computers.get().computers[0]).toMatchObject({ state: 'on', access: 'off' }))
  allow()
  await until(() => expect(phone.computers.get().computers[0]).toMatchObject({ state: 'on', access: 'all' }))
  id = phone.computers.get().computers[0]!.id
  return phone
}
function goOffline(): void {
  wire.offline = true
  wire.cut()
}
async function goOnline({ computers }: Phone): Promise<void> {
  wire.offline = false
  await until(() => expect(computers.get().computers[0]).toMatchObject({ state: 'on', access: 'all' }))
}
/** The app was ended in the middle, and is opened again with what lies in its files. */
async function again(before: Phone): Promise<Phone> {
  before.end()
  const files = wire
  wire = await nodeWire(files)
  const phone = app(wire)
  await until(() => expect(phone.computers.get().computers[0]).toMatchObject({ state: 'on', access: 'all' }))
  return phone
}
const now = ({ fresh }: Phone) => fresh.get(id, SHOP)
const start = ({ fresh }: Phone): Promise<ChatPlace | null> => fresh.start(id, SHOP)
/** A chat that is asked for with a text and a model. */
async function planned(): Promise<Phone> {
  const phone = await linked()
  phone.fresh.type(id, SHOP, TEXT)
  phone.fresh.pickModel(id, SHOP, 'claude', 'sonnet', MODELS.vendors[0]!.models)
  phone.fresh.pickEffort(id, SHOP, 'claude', 'low')
  return phone
}
const made = (): number => desk.nodes.size
/** The message went to the one chat there is, and on the model that was chosen. */
async function begun(phone: Phone, at: ChatPlace | null): Promise<void> {
  expect(at).toMatchObject({ computer: id, project: SHOP, node: [...desk.nodes.keys()][0], session: null })
  await until(() => expect(desk.sent).toEqual([TEXT]))
  expect(made()).toBe(1)
  expect([...desk.lives.values()].at(-1)!.settings).toMatchObject({ model: 'sonnet', effort: 'low' })
  await until(() => expect(phone.drafts.get(at!)).toMatchObject({ text: '', sent: null, problem: '' }))
  expect(now(phone)).toMatchObject({ text: '', step: 'idle', problem: '' })
}

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-phone-new-')))
  stops = []
  wire = await nodeWire()
  desk = await chatDesk(dir, stops)
})
afterEach(async () => {
  for (const stop of stops) stop()
  const leaked = desk.bench.leakedSecrets()
  await desk.bench.close()
  removeTestTree(dir)
  expect(leaked).toEqual([])
})

describe('a new chat', () => {
  it('is made, set and told its first words, and its page knows the Session before the list does', async () => {
    const phone = await planned()
    const at = await start(phone)
    expect(phone.chats.live(at!)).toBe([...desk.lives.keys()][0])
    stops.push(phone.chats.open(at!))
    // It is neither closed nor still being read: nothing was said in it before.
    await until(() => expect(phone.chats.get(at!)).toMatchObject({ read: true, fresh: true, runs: true, problem: '' }))
    await begun(phone, at)
  })

  it('on the default of the computer needs no call for its model', async () => {
    const phone = await linked()
    phone.fresh.type(id, SHOP, TEXT)
    const at = await start(phone)
    await until(() => expect(desk.sent).toEqual([TEXT]))
    expect(at).not.toBeNull()
    expect(desk.calls('agent.configure')).toBe(0)
  })

  it('takes back an effort that the model does not have', async () => {
    const phone = await linked()
    phone.fresh.pickEffort(id, SHOP, 'claude', 'high')
    phone.fresh.pickModel(id, SHOP, 'claude', 'sonnet', MODELS.vendors[0]!.models)
    expect(now(phone).plan).toMatchObject({ model: 'sonnet', effort: null })
  })

  it('does not take an effort of the default Vendor along to another one', async () => {
    const phone = await linked()
    phone.fresh.pickEffort(id, SHOP, 'claude', 'max')
    phone.fresh.pickModel(id, SHOP, 'codex', null, [])
    expect(now(phone).plan).toMatchObject({ vendor: 'codex', model: null, effort: null })
  })

  it.each(['goes', 'is refused'])('keeps the words that stood in the field of its page already when its message %s', async (how) => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'not now')
    await start(phone)
    desk.refusals.clear()
    const there = { computer: id, project: SHOP, node: [...desk.nodes.keys()][0]!, session: null }
    phone.drafts.type(there, 'Not finished yet')
    if (how === 'is refused') desk.refusals.set('agent.send', 'The queue is full')
    const at = (await start(phone))!
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    await until(() => expect(phone.drafts.get(at).sent).toBeNull())
    expect(desk.sent).toEqual(how === 'goes' ? [TEXT] : [])
    expect(phone.drafts.get(at).text).toBe(how === 'goes' ? 'Not finished yet' : `${TEXT}\nNot finished yet`)
    await phone.drafts.save()
    expect(JSON.parse(wire.files.get('drafts.json')!)).toHaveLength(1)
  })

  it('without a word is not begun', async () => {
    const phone = await linked()
    phone.fresh.type(id, SHOP, ' \n')
    expect(await start(phone)).toBeNull()
    expect(desk.calls('sessions.new')).toBe(0)
  })

  it('that the computer refuses to make keeps the text, and the next press makes the only one', async () => {
    const phone = await planned()
    desk.refusals.set('sessions.new', 'Claude Code is not signed in')
    expect(await start(phone)).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: 'Claude Code is not signed in' })
    expect(made()).toBe(0)
    desk.refusals.clear()
    await begun(phone, await start(phone))
  })

  it('whose model is refused keeps the text and the chat, and the next press goes on with it', async () => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'sonnet is not there')
    expect(await start(phone)).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: 'The chat is made, and its model was not set: sonnet is not there' })
    desk.refusals.clear()
    await begun(phone, await start(phone))
    expect(desk.calls('sessions.new')).toBe(1)
  })

  it('that worfy does not start again gives way to another one when the person says so', async () => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'sonnet is not there')
    await start(phone)
    desk.refusals.clear()
    desk.refusals.set('sessions.start', 'its history cannot be read')
    expect(await start(phone)).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, note: MADE_ALREADY, problem: 'its history cannot be read' })
    phone.fresh.settle(id, SHOP)
    expect(await start(phone)).not.toBeNull()
    expect(desk.calls('sessions.new')).toBe(2)
    await until(() => expect(desk.sent).toEqual([TEXT]))
  })

  it('takes the default after all when its model was refused', async () => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'sonnet is not there')
    await start(phone)
    desk.refusals.clear()
    phone.fresh.pickModel(id, SHOP, 'claude', null, MODELS.vendors[0]!.models)
    phone.fresh.pickEffort(id, SHOP, 'claude', null)
    expect(await start(phone)).not.toBeNull()
    await until(() => expect(desk.sent).toEqual([TEXT]))
    expect([...desk.lives.values()][0]!.settings).toMatchObject({ model: null, effort: null })
    expect(made()).toBe(1)
  })

  it('whose message is refused has the text in the field of its own page', async () => {
    const phone = await planned()
    desk.refusals.set('agent.send', 'The queue is full')
    const at = await start(phone)
    await until(() => expect(phone.drafts.get(at!)).toMatchObject({ text: TEXT, sent: null, problem: 'The queue is full' }))
    expect(now(phone)).toMatchObject({ text: '', step: 'idle' })
    desk.refusals.clear()
    await phone.drafts.send(at!, phone.chats.live(at!)!, null)
    expect(desk.sent).toEqual([TEXT])
    expect(made()).toBe(1)
  })

  it('without an answer to the first call is not made again until the person says that there is none', async () => {
    const phone = await planned()
    let go = (): void => undefined
    desk.held.set('sessions.new', new Promise((resolve) => (go = resolve)))
    const asked = start(phone)
    await until(() => expect(desk.calls('sessions.new')).toBe(1))
    expect(now(phone).step).toBe('making')
    // A second press while it is being made.
    expect(await start(phone)).toBeNull()
    goOffline()
    expect(await asked).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'unknown', problem: MAYBE_MADE })
    go()
    await until(() => expect(made()).toBe(1))
    await goOnline(phone)
    expect(await start(phone)).toBeNull()
    expect(desk.calls('sessions.new')).toBe(1)
    phone.fresh.settle(id, SHOP)
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: '' })
    expect(await start(phone)).not.toBeNull()
    expect(desk.calls('sessions.new')).toBe(2)
  })

  it('without an answer about its model goes on with the same chat', async () => {
    const phone = await planned()
    let go = (): void => undefined
    desk.held.set('agent.configure', new Promise((resolve) => (go = resolve)))
    const asked = start(phone)
    await until(() => expect(desk.calls('agent.configure')).toBe(1))
    goOffline()
    expect(await asked).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: expect.stringContaining('Nobody knows whether its model was set') as string })
    go()
    await goOnline(phone)
    await begun(phone, await start(phone))
  })

  it('without an answer to its message does not send it again', async () => {
    const phone = await planned()
    let go = (): void => undefined
    desk.held.set('agent.send', new Promise((resolve) => (go = resolve)))
    const at = await start(phone)
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    goOffline()
    await until(() => expect(phone.drafts.get(at!).sent).toMatchObject({ text: TEXT, state: 'unknown' }))
    go()
    await goOnline(phone)
    expect(now(phone)).toMatchObject({ text: '', step: 'idle' })
    expect(made()).toBe(1)
    expect(desk.calls('agent.send')).toBe(1)
  })

  it('that never left the phone says so, and nothing is unknown', async () => {
    const phone = await planned()
    goOffline()
    await until(() => expect(phone.computers.get().computers[0]!.state).not.toBe('on'))
    expect(await start(phone)).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: 'Not connected. Your text stays here' })
    await goOnline(phone)
    await begun(phone, await start(phone))
  })

  it('is still there after the app was ended in the middle', async () => {
    const phone = await planned()
    desk.held.set('sessions.new', new Promise(() => undefined))
    void start(phone)
    await until(() => expect(desk.calls('sessions.new')).toBe(1))
    const later = await again(phone)
    await until(() => expect(now(later)).toMatchObject({ text: TEXT, step: 'unknown', plan: { model: 'sonnet', effort: 'low' } }))
    expect(await start(later)).toBeNull()
    expect(desk.calls('sessions.new')).toBe(1)
  })

  it('that was made before the app was ended is the one that goes on', async () => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'not now')
    await start(phone)
    const later = await again(phone)
    await until(() => expect(now(later)).toMatchObject({ text: TEXT, step: 'idle', plan: { made: expect.any(String) as string } }))
    desk.refusals.clear()
    // Its Session ended meanwhile: worfy starts it again, on the same Node.
    desk.lives.clear()
    await begun(later, await start(later))
  })

  it('says that Start goes on with a chat already made, also after the app was ended', async () => {
    const phone = await planned()
    expect(now(phone).note).toBe('')
    desk.refusals.set('agent.configure', 'not now')
    await start(phone)
    expect(now(phone).note).toBe(MADE_ALREADY)
    const later = await again(phone)
    await until(() => expect(now(later)).toMatchObject({ text: TEXT, problem: '', note: MADE_ALREADY }))
  })

  // `sdkSessionId` is null before the first turn of a Session (src/shared/ipc/sessions.ts); a turn without an id yet is busy.
  it.each([
    { name: 'and runs', used: { sdkSessionId: 'sdk-x' }, ends: false, starts: 0 },
    { name: 'and waits for its first answer', used: { state: 'busy' as const }, ends: false, starts: 0 },
    { name: 'and was closed', used: { sdkSessionId: 'sdk-x', state: 'closed' as const }, ends: true, starts: 0 },
    { name: 'before worfy started anew, which shows no view of it', used: { sdkSessionId: 'sdk-x' }, ends: true, starts: 1 },
  ])('leaves the chat alone that was made for it when the person went on there, $name', async ({ used, ends, starts }) => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'not now')
    await start(phone)
    desk.refusals.clear()
    const [node, view] = [...desk.nodes][0]!
    desk.nodes.set(node, { ...view, ...used })
    const settings = { ...[...desk.lives.values()][0]!.settings }
    if (ends) desk.lives.clear()
    if (starts > 0) desk.answers.set('sessions.views', { views: [] })
    const later = await again(phone)
    await until(() => expect(now(later).text).toBe(TEXT))
    later.fresh.type(id, SHOP, 'Write the release notes')
    const at = await start(later)
    expect(at!.node).not.toBe(node)
    await until(() => expect(desk.sent).toEqual(['Write the release notes']))
    expect(made()).toBe(2)
    expect(desk.calls('sessions.start')).toBe(starts)
    expect(desk.calls('agent.configure')).toBe(2)
    if (!ends) expect([...desk.lives.values()][0]!.settings).toEqual(settings)
    expect(now(later)).toMatchObject({ text: '', step: 'idle', note: '' })
  })

  it('that somebody took away at the computer is said, and made once more at the next press', async () => {
    const phone = await planned()
    desk.refusals.set('agent.configure', 'not now')
    await start(phone)
    desk.refusals.clear()
    desk.nodes.clear()
    expect(await start(phone)).toBeNull()
    expect(now(phone)).toMatchObject({ text: TEXT, step: 'idle', problem: MADE_IS_GONE })
    await begun(phone, await start(phone))
  })

  it('leaves nothing behind when the computer is forgotten while it answers', async () => {
    const phone = await planned()
    let go = (): void => undefined
    desk.held.set('sessions.new', new Promise((resolve) => (go = resolve)))
    const asked = start(phone)
    await until(() => expect(desk.calls('sessions.new')).toBe(1))
    await phone.computers.forget(id)
    go()
    expect(await asked).toBeNull()
    await phone.drafts.save()
    expect([...wire.files.values()].join('\n')).not.toMatch(/Sort the list|returns-shop/)
  })

  it('is offered no models by an older worfy, and by this one those it names', async () => {
    const phone = await linked()
    expect(await readOffer(phone.transport, id, SHOP)).toEqual(MODELS)
    desk.refusals.set('sessions.models', 'the disk is full')
    await expect(readOffer(phone.transport, id, SHOP)).rejects.toThrow('the disk is full')
    desk.refusals.set('sessions.models', 'sessions.models: not open to Linked machines')
    expect(await readOffer(phone.transport, id, SHOP)).toBeNull()
  })
})

// The app reads leniently, so an answer that worfy would never send has to be found here.
it('the made-up computer begins, sets and interrupts a chat as worfy does', () => {
  const made = (starts?: 'stumbles' | 'maybe' | 'plain') => {
    const drop = vi.fn()
    const answers = madeHome('usual', { push: () => undefined, lose: () => undefined, drop }, starts)
    const call = <I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<string, I, O>, input: z.input<I>): z.output<O> => channel.output.parse(answers.get(channel.name)!(channel.input.parse(input) as Record<string, unknown>))
    return { answers, drop, call }
  }
  const { call } = made()
  const projectId = SHOP
  expect(call(sessionsModels, { projectId }).vendors.map(({ vendor }) => vendor)).toEqual(['claude', 'codex'])
  const { nodeId, sessionId } = call(sessionsNew, { projectId })
  expect(call(sessionsStart, { projectId, nodeId })).toMatchObject({ nodeId, sessionId })
  expect(call(agentConfigure, { sessionId, change: { model: 'sonnet' } })).toMatchObject({ model: 'sonnet' })
  expect(call(agentControls, { sessionId })).toMatchObject({ settings: { model: 'sonnet' }, backgroundTasks: [] })
  expect(call(agentModels, { sessionId }).models).toHaveLength(3)
  expect(call(agentControls, { sessionId: 'live-list' })).toMatchObject({ turn: true, backgroundTasks: [{}, {}] })
  expect(() => call(agentInterrupt, { sessionId: 'live-list', endTasks: 0 })).toThrow('2 background tasks')
  expect(call(agentInterrupt, { sessionId: 'live-list', endTasks: 2 })).toEqual({ interrupted: true })
  expect(call(agentControls, { sessionId: 'live-list' })).toMatchObject({ turn: false, backgroundTasks: [] })

  const stumbles = made('stumbles')
  expect(() => stumbles.call(sessionsNew, { projectId })).toThrow('not signed in')
  const second = stumbles.call(sessionsNew, { projectId }).sessionId
  expect(() => stumbles.call(agentConfigure, { sessionId: second, change: { model: 'sonnet' } })).toThrow('not in your plan')
  expect(stumbles.call(agentConfigure, { sessionId: second, change: { model: 'sonnet' } })).toMatchObject({ model: 'sonnet' })
  const maybe = made('maybe')
  maybe.call(sessionsNew, { projectId })
  expect(maybe.drop).toHaveBeenCalledOnce()
  expect(made('plain').answers.has('sessions.models')).toBe(false)
})

describe('the menu of a chat', () => {
  const task = (taskId: string, description: string | null = `Task ${taskId}`, taskType = 'local_bash'): BackgroundTask => ({ taskId, taskType, description })
  let phone: Phone
  let menu: ChatMenuStore
  const live = () => [...desk.lives.values()][0]!
  /** A chat whose turn runs, with `tasks` in the background. */
  async function opened(tasks: BackgroundTask[] = []): Promise<void> {
    phone = await linked()
    phone.fresh.type(id, SHOP, TEXT)
    const at = (await start(phone))!
    // The page of the chat lies under the menu: it follows the Session.
    stops.push(phone.chats.open(at))
    await until(() => expect(desk.sent).toEqual([TEXT]))
    await until(() => expect(phone.chats.get(at).fresh).toBe(true))
    Object.assign(live(), { busy: true, tasks })
    menu = createChatMenu({ transport: phone.transport, chats: phone.chats }, at)
    stops.push(menu.follow())
    await menu.read()
  }
  const ends: unknown[] = []
  beforeEach(() => void ends.splice(0))
  /** What the computer is asked to end. */
  const heard = (): void => {
    const call = phone.transport.call.bind(phone.transport)
    phone.transport.call = ((computer: string, channel: { name: string }, input: unknown) => {
      if (channel.name === 'agent.interrupt') ends.push((input as { endTasks?: number }).endTasks)
      return call(computer, channel as never, input as never)
    }) as never
  }

  it('shows the model and the effort, and changes them', async () => {
    await opened()
    expect(menu.get()).toMatchObject({ settings: { model: null }, models: MODELS.vendors[0]!.models, turn: true, problem: '' })
    await menu.configure({ model: 'sonnet' })
    expect(menu.get()).toMatchObject({ settings: { model: 'sonnet' }, setting: false, refusal: '' })
    expect(live().settings.model).toBe('sonnet')
    desk.refusals.set('agent.configure', 'sonnet is not there')
    await menu.configure({ effort: 'low' })
    expect(menu.get()).toMatchObject({ settings: { model: 'sonnet', effort: null }, setting: false, refusal: 'sonnet is not there' })
    // Somebody changes it at the computer.
    desk.tell(live().id, { type: 'settings', settings: { model: null, effort: 'high', permissionMode: 'default' } })
    await until(() => expect(menu.get().settings).toMatchObject({ model: null, effort: 'high' }))
  })

  it('interrupts a turn without a question when nothing works in the background', async () => {
    await opened()
    heard()
    await menu.interrupt()
    expect(ends).toEqual([0])
    expect(menu.get()).toMatchObject({ interrupt: 'over', said: '' })
    expect(live().busy).toBe(false)
  })

  it('names what ends too, and sends how many the person agreed to', async () => {
    await opened([task('1'), task('2', null, 'local_agent')])
    heard()
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', work: { sure: true, tasks: 2, items: [{ name: 'Task 1', kind: 'command' }, { name: null, kind: 'agent' }] } })
    expect(ends).toEqual([])
    expect(live().busy).toBe(true)
    await menu.agree()
    expect(ends).toEqual([2])
    expect(menu.get().interrupt).toBe('over')
    // A second press sends nothing.
    await menu.agree()
    await menu.interrupt()
    expect(ends).toEqual([2])
  })

  it('asks anew when more works by then', async () => {
    await opened([task('1')])
    heard()
    await menu.interrupt()
    live().tasks = [task('1'), task('2')]
    await menu.agree()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', work: { tasks: 2 } })
    expect(live().busy).toBe(true)
    await menu.agree()
    expect(ends).toEqual([1, 2])
    expect(menu.get().interrupt).toBe('over')
  })

  it('asks when an older worfy does not say what works, and names no number', async () => {
    await opened()
    heard()
    desk.answers.set('agent.controls', { settings: live().settings, queue: live().queue, quietSince: null })
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', work: null, turn: null })
    await menu.agree()
    expect(ends).toEqual([undefined])
  })

  // A Codex Session's background tasks are only the agents left from an earlier turn: those of the turn stand in its tree.
  const agentOf = (agentId: string, status: SubagentInfo['status'], children: SubagentInfo[] = []): SubagentInfo => ({ id: `agent:${agentId}`, agentId, toolUseId: null, parentAgentId: null, name: null, subagentType: null, model: null, description: `Agent ${agentId}`, status, background: false, startedAt: null, durationMs: null, summary: null, verdict: null, depth: 1, transcript: false, children })
  const ofCodex = (tree?: SubagentInfo[]): void => {
    const [node, view] = [...desk.nodes][0]!
    desk.nodes.set(node, { ...view, vendor: 'codex' })
    desk.answers.set('claudeHome.subagents', { found: tree !== undefined, signals: [], files: [], ...(tree === undefined ? {} : { tree }) })
  }

  it('asks before it ends the agents of a turn of Codex, which are no background tasks', async () => {
    await opened([task('left', 'Agent left', 'local_agent')])
    ofCodex([agentOf('a', 'done', [agentOf('b', 'running')]), agentOf('left', 'running')])
    heard()
    await menu.read()
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', blind: false, work: { sure: false, tasks: 1, items: [{ name: 'Agent b', kind: 'agent' }, { name: 'Agent left', kind: 'agent' }] } })
    expect(ends).toEqual([])
    await menu.agree()
    expect(ends).toEqual([1])
  })

  it('interrupts a turn of Codex without a question when its tree names nobody at work', async () => {
    await opened()
    ofCodex([agentOf('a', 'done')])
    heard()
    await menu.read()
    await menu.interrupt()
    expect(ends).toEqual([0])
  })

  it.each(['there is no tree', 'the call is refused', 'the call stays without an answer'])('asks when the agents of a turn of Codex are not known: %s', async (how) => {
    await opened()
    ofCodex()
    if (how === 'the call is refused') desk.refusals.set('claudeHome.subagents', 'the disk is full')
    if (how === 'the call stays without an answer') desk.held.set('claudeHome.subagents', new Promise(() => undefined))
    heard()
    await menu.read()
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', blind: true, work: { tasks: 0, items: [] } })
    expect(ends).toEqual([])
    await menu.agree()
    expect(ends).toEqual([0])
  })

  it('asks when nobody says whose agent it is, and not any more once it is known', async () => {
    await opened()
    desk.refusals.set('sessions.views', 'the disk is full')
    menu = createChatMenu({ transport: phone.transport, chats: phone.chats }, { computer: id, project: SHOP, node: [...desk.nodes.keys()][0]!, session: null })
    heard()
    await menu.read()
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'asks', blind: true })
    expect(ends).toEqual([])
    desk.refusals.clear()
    menu = createChatMenu({ transport: phone.transport, chats: phone.chats }, { computer: id, project: SHOP, node: [...desk.nodes.keys()][0]!, session: null })
    await menu.interrupt()
    expect(ends).toEqual([0])
  })

  it('sends nothing again when no answer came', async () => {
    await opened()
    desk.held.set('agent.interrupt', new Promise(() => undefined))
    const asked = menu.interrupt()
    await until(() => expect(desk.calls('agent.interrupt')).toBe(1))
    goOffline()
    await asked
    expect(menu.get()).toMatchObject({ interrupt: 'unknown', said: MAYBE_INTERRUPTED })
    await goOnline(phone)
    await menu.interrupt()
    expect(desk.calls('agent.interrupt')).toBe(1)
  })

  it('says that nothing was left to interrupt', async () => {
    await opened()
    live().busy = false
    await menu.interrupt()
    expect(menu.get()).toMatchObject({ interrupt: 'over', said: 'Nothing worked any more: there was nothing left to interrupt' })
  })
})
