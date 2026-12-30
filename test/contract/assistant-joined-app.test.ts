// The items of both Machines of a pair in the app's own wiring (worfy-assistant-home ticket 02; ADR-0129): the record and
// the last snapshot lie in worfy's data folder, and the section, the decision to wake, a Session's open items, the duties
// and the handlers of `assistantHome.*` are the app's, over src/main/assistant/home/joined-app.ts. The link stands in: a
// list of Linked machines and the calls to them. No Claude Code starts. Each test has fresh modules, as a new process.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AssistantSessionsOptions } from '../../src/main/assistant/session/runner'
import type { AssistantWake } from '../../src/main/assistant/wake/planner'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const app = vi.hoisted(() => ({
  online: false,
  sharing: 'yes',
  link: undefined as unknown,
  calls: undefined as unknown,
  answer: ((_machine, channel) => Promise.resolve({ ok: false, error: `${channel}: no answer in this test` })) as (machine: string, channel: string, input?: unknown, options?: { once?: () => void }) => Promise<IpcResult<unknown>>,
  asked: [] as string[],
  sessions: null as AssistantSessionsOptions | null,
  /** What runs as the Assistant once it is started; null: it does not start. */
  assistant: null as unknown,
  /** What each look whether a Linked machine answers at all went to. */
  checked: [] as unknown[],
  /** The system notifications shown, and the seconds since the person used this computer. */
  notes: [] as { body: string }[],
  idle: 0,
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined, getPreferredSystemLanguages: () => ['en'] },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {
    static isSupported = () => true
    constructor(private readonly note: { body: string }) {}
    on(): void {}
    show(): void {
      app.notes.push(this.note)
    }
  },
  powerMonitor: { getSystemIdleTime: () => app.idle },
}))
vi.mock('../../src/main/link/service', async (original) => ({ ...(await original<object>()), appLinkService: () => app.link, onAppLinkStart: () => () => undefined }))
vi.mock('../../src/main/link/remote-calls', async (original) => ({
  ...(await original<object>()),
  appRemoteCalls: () => app.calls,
  callOn: (machine: string, channel: string, input?: unknown, options?: { once?: () => void }) => {
    app.asked.push(`${machine} ${channel}`)
    return app.answer(machine, channel, input, options)
  },
}))
vi.mock('../../src/main/agent/limits', async (original) => ({ ...(await original<object>()), appLimits: () => ({ snapshot: () => ({ windows: {} }), subscribe: () => () => undefined }) }))
vi.mock('../../src/main/assistant/summary/app', () => ({ appAssistantSummary: () => null, startAssistantSummary: () => () => undefined }))
// The Sessions of the Assistant are kept as the app made them, and none starts.
vi.mock('../../src/main/assistant/session/runner', async (original) => ({
  ...(await original<object>()),
  AssistantSessions: class {
    constructor(options: AssistantSessionsOptions) {
      app.sessions = options
    }
    stop(): void {}
  },
  composeAssistant: () => app.assistant,
}))

const [MAC, PC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const DOCS = 'docs-9a8b7c6d'
const FAR = `${PC}/${DOCS}`
const HOUR = 60 * 60_000
/** A Tuesday at noon of this computer's own time: inside the work hours of the settings, whatever the time zone. */
const NOON = new Date(2026, 10, 24, 12).getTime()

let data: string
const stops: (() => void)[] = []
const file = (name: string): string => join(data, 'assistant', name)
const put = (name: string, value: unknown): void => {
  mkdirSync(join(data, 'assistant'), { recursive: true })
  writeFileSync(file(name), JSON.stringify(value))
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] })
  data = mkdtempSync(join(tmpdir(), 'worfy-assistant-joined-'))
  vi.stubEnv('WORFY_DATA_DIR', data)
  const machines = () => [PC, LAPTOP].map((id) => ({ id, online: app.online, epoch: 1, sharing: app.sharing, readOnly: false }))
  Object.assign(app, {
    online: false,
    sharing: 'yes',
    asked: [],
    checked: [],
    sessions: null,
    assistant: null,
    notes: [],
    idle: 0,
    link: Object.assign(new EventEmitter(), {
      machine: { id: MAC, name: 'Mac' },
      localMachine: () => ({ id: MAC, name: 'Mac', protocol: 1, build: '0.4.0+aaaaaaa' }),
      settings: { levelOf: () => 'all' },
      linkedMachines: () => [{ id: PC, name: 'PC' }, { id: LAPTOP, name: 'Laptop' }],
      linkedComputers: () => [{ id: PC, name: 'PC' }, { id: LAPTOP, name: 'Laptop' }],
      isLinked: () => true,
      connectionTo: (id: string) => ({ call: (channel: string) => (app.checked.push([id, channel]), Promise.resolve({ ok: true, value: {} })) }),
      accepts: () => false,
      registerMessage: () => undefined,
    }),
    calls: Object.assign(new EventEmitter(), { machines }),
  })
})
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  removeTestTree(data)
})

const item = (id: string, over: Partial<AttentionItem> = {}): AttentionItem => ({
  id,
  source: 'rule',
  projectId: DOCS,
  subject: { kind: 'session', id: 'sess-1', label: 'docs 01' },
  kind: 'rule',
  text: 'The land is over',
  startedAt: NOON - 2 * HOUR,
  updatedAt: NOON - 2 * HOUR,
  revision: 'r',
  state: 'new',
  duty: `rule:${DOCS}/land`,
  events: 1,
  ...over,
})
const snapshot = (items: AttentionItem[]) => ({
  readAt: NOON - HOUR,
  projects: [{ id: DOCS, name: 'docs' }],
  items,
  rules: [{ projectId: DOCS, rules: [{ id: 'land', title: 'After a land', when: { task: 'land' }, quietMinutes: 10 }] }],
  journal: [],
})
const answered = (items: AttentionItem[]) => (_machine: string, channel: string) =>
  Promise.resolve<IpcResult<unknown>>(channel === 'assistantHome.items' ? { ok: true, value: snapshot(items) } : channel === 'assistantHome.mark' ? { ok: true, value: { state: 'new' } } : { ok: false, error: 'none' })

/** The Mac starts as the home of the pair, unless `home` says otherwise, in the order of src/main/index.ts. */
async function start(home: string = MAC, moving?: true) {
  put('home.json', { partner: PC, home, on: true, version: 1, moving })
  const [{ startAssistantHome }, { startAttentionCore, appAttentionCore }, { appAssistantWindow, appLinkedWaits, startAssistantWindow }, { startAssistantWake }, { appDuties }, { startAssistant }] = await Promise.all([
    import('../../src/main/assistant/home/app'),
    import('../../src/main/assistant/core/app'),
    import('../../src/main/assistant/window/app'),
    import('../../src/main/assistant/wake/app'),
    import('../../src/main/assistant/duties/app'),
    import('../../src/main/assistant/session/app'),
  ])
  stops.push(startAssistantHome(), startAttentionCore(), startAssistantWindow())
  const power = { on: () => undefined, removeListener: () => undefined }
  return {
    core: appAttentionCore()!,
    window: appAssistantWindow(),
    waits: appLinkedWaits(),
    duties: appDuties(),
    wake: () => {
      const wakes: AssistantWake[] = []
      stops.push(startAssistantWake((wake) => void wakes.push(wake), power)!.stop)
      return wakes
    },
    openItems: () => {
      startAssistant(power)
      return app.sessions!.openItems!().map((each) => each.id)
    },
  }
}
const connect = (): void => {
  app.online = true
  ;(app.calls as EventEmitter).emit('changed')
}

it('the items the file holds are in the list from the start, marked, under the rule of their Project; they wake nobody and go into no first message before the PC answers', async () => {
  put('partner-items.json', { partner: PC, snapshot: snapshot([item('d1')]) })
  const mac = await start()
  expect(mac.window.view().items).toMatchObject([{ id: `${PC}/d1`, projectId: FAR, projectName: 'docs', duty: { title: 'After a land' }, unavailable: true }])
  const wakes = mac.wake()
  expect([wakes, mac.openItems()]).toEqual([[], []])
  app.answer = answered([item('d1')])
  connect()
  await vi.waitFor(() => expect(wakes.map((wake) => wake.items.map((each) => each.id))).toEqual([[`${PC}/d1`]]))
  expect(mac.openItems()).toEqual([`${PC}/d1`])
  expect(mac.window.view().items).toEqual([expect.not.objectContaining({ unavailable: true })])
  expect(mac.duties.look([], { countShown: false }).duties.map((duty) => duty.id)).toContain(`rule:${FAR}/land`)
  // The person turns the access off on the PC: the connection stays, and no change comes over it any more.
  app.sharing = 'no'
  expect(mac.window.view().items).toMatchObject([{ id: `${PC}/d1`, unavailable: true }])
})

it("the PC's items are read into the file, its Snoozes kept here end there, and it is not asked for what waits a second time; a third Machine is", async () => {
  put('window.json', { snoozes: [{ itemId: `${PC}/d1`, scope: FAR, until: NOON - 1, revision: 'r' }], ratings: [], conversation: [] })
  app.answer = answered([item('d1', { state: 'snoozed' })])
  await start()
  connect()
  await vi.waitFor(() => expect(app.asked).toContain(`${PC} assistantHome.mark`))
  await vi.waitFor(() => expect((JSON.parse(readFileSync(file('window.json'), 'utf8')) as { snoozes: unknown[] }).snoozes).toEqual([]))
  expect((JSON.parse(readFileSync(file('partner-items.json'), 'utf8')) as { snapshot: { items: AttentionItem[] } }).snapshot.items).toMatchObject([{ id: 'd1', state: 'new' }])
  await vi.waitFor(() => expect(app.asked).toContain(`${LAPTOP} assistant.waiting`))
  expect(app.asked).not.toContain(`${PC} assistant.waiting`)
})

it('the pair over: the items of the PC and their file go, and it is a Linked machine as any other', async () => {
  put('partner-items.json', { partner: PC, snapshot: snapshot([item('d1')]) })
  const mac = await start()
  ;(app.link as EventEmitter).emit('unlinked', { id: PC })
  expect([mac.window.view().items, existsSync(file('partner-items.json'))]).toEqual([[], false])
  expect((await mac.waits.refresh()).map((machine) => machine.name)).toEqual(['PC', 'Laptop'])
})

it('a Project the PC could not read is named to the model beside those of this Machine', async () => {
  put('partner-items.json', { partner: PC, snapshot: { ...snapshot([item('d1')]), notRead: [DOCS] } })
  await start()
  const { appWorfyAppDeps } = await import('../../src/main/mcp/app-server')
  const deps = await appWorfyAppDeps()
  expect([deps.items().map((each) => each.id), deps.leftOut?.()]).toEqual([[`${PC}/d1`], [FAR]])
})

it('while the record of the pair cannot be read, a snoozed item stays so and the items of the PC count as not known', async () => {
  const mac = await start()
  const [{ appAssistantHome }, { appPartnerItems }] = await Promise.all([import('../../src/main/assistant/home/app'), import('../../src/main/assistant/home/joined-app')])
  const home = appAssistantHome()
  vi.spyOn(home, 'record').mockReturnValue(null)
  const unread = vi.spyOn(home, 'unread').mockReturnValue(true)
  const limit = mac.core.ingest({ source: 'limits', id: 'five_hour', revision: '1', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'Limits: five_hour reached' })!
  mac.core.mark(null, limit.id, 'snoozed')
  mac.window.tick()
  expect([mac.core.items(null)[0]?.state, appPartnerItems().away(FAR)]).toEqual(['snoozed', true])
  unread.mockReturnValue(false)
  mac.window.tick()
  expect([mac.core.items(null)[0]?.state, appPartnerItems().away(FAR)]).toEqual(['new', false])
})

it('the Machine where the Assistant does not work shows no items of the other one, and reads none', async () => {
  put('partner-items.json', { partner: PC, snapshot: snapshot([item('d1')]) })
  app.answer = answered([item('d1')])
  const mac = await start(PC)
  connect()
  await vi.waitFor(() => expect(app.asked).toContain(`${LAPTOP} assistant.waiting`))
  expect([mac.window.view().items, app.asked.filter((asked) => asked.includes('assistantHome.items'))]).toEqual([[], []])
})

// worfy-assistant-home ticket 03: the wiring of src/main/assistant/home/forward-app.ts; what it does is in assistant-home-view.test.ts.
it('the Machine where the Assistant does not work shows the screen of its home, as the link brings it, and why there is none', async () => {
  const screen = {
    on: true,
    projects: 1,
    items: [],
    snoozed: [],
    hidden: [],
    proposals: [],
    journal: [],
    conversation: [{ id: 'm-1', at: NOON, who: 'assistant', text: 'Hello', state: 'done', reason: 'user', rating: null }],
    summary: { since: 0, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
    usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
    workHours: true,
  }
  app.answer = (_machine, channel) => Promise.resolve<IpcResult<unknown>>(channel === 'assistantHome.open' ? { ok: true, value: { n: 1, screen } } : { ok: false, error: `${channel}: none` })
  const mac = await start(PC)
  const { appHomeForward } = await import('../../src/main/assistant/home/forward-app')
  const view = () => appHomeForward().view(mac.window.view())
  mac.core.ingest({ source: 'limits', id: 'five_hour', revision: '1', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'Limits: five_hour reached' })
  expect(view()).toMatchObject({ on: false, items: [{ title: 'Limits: five_hour reached' }], home: { here: false, machine: { id: PC, name: 'PC' }, trouble: { kind: 'offline' } } })
  connect()
  await vi.waitFor(() => expect(view()).toMatchObject({ on: true, conversation: [{ text: 'Hello' }] }))
  expect(app.asked).toContain(`${PC} assistantHome.open`)
  const event = (machine: string, n: number, projects: number) => (app.calls as EventEmitter).emit('event', { machine, channel: 'assistantHome.changed', payload: { n, screen: { ...screen, conversation: undefined, projects } } })
  event(PC, 2, 7)
  // A third Machine's event is not the home's, and an old screen does not take the place of a newer one.
  event(LAPTOP, 9, 8)
  event(PC, 1, 9)
  expect(view()).toMatchObject({ projects: 7, conversation: [{ text: 'Hello' }] })
  app.online = false
  ;(app.calls as EventEmitter).emit('changed')
  expect(view().home?.trouble).toEqual({ kind: 'offline' })
})

it('a move that the other Machine has not heard of is still under way after a restart', async () => {
  const mac = await start(PC, true)
  const { appHomeForward } = await import('../../src/main/assistant/home/forward-app')
  expect(appHomeForward().view(mac.window.view()).home?.trouble).toEqual({ kind: 'moving' })
})

it("the app's own journal tells the other Machine of a line, and the app's Schedules say which card may leave; the Demo project stays", async () => {
  const [shop, demo] = (['shop', 'demo'] as const).map((name) => ({ id: `${name}-1a2b3c4d`, name, path: join(data, name), ...(name === 'demo' ? { localOnly: true } : {}) }))
  for (const { path } of [shop!, demo!]) mkdirSync(path)
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [shop, demo], activeId: shop!.id }))
  await start()
  const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { appProposals } = await import('../../src/main/assistant/proposals/book')
  const { actionJournalFile, actionJournalPath } = await import('../../src/main/assistant/actions/journal')
  const adapter = await createLinkIpc({
    modules: {
      './assistant-home.ts': () => import('../../src/main/ipc/assistant-home').then((module) => module.default),
      './assistant-home-view.ts': () => import('../../src/main/ipc/assistant-home-view').then((module) => module.default),
    },
    isLinked: () => true,
  })
  const heard: string[] = []
  const pc = new LinkPeer({ machineId: PC, describe: () => 'PC', push: (channel) => void heard.push(channel), local: () => ({ id: MAC, name: 'Mac', protocol: 1, build: 'test' }), warn: () => undefined })
  pc.setAccess('all')
  stops.push(() => pc.close())
  expect(await adapter.call(pc, 'assistantHome.items', undefined, 'Mac')).toMatchObject({ ok: true, value: { journal: [] } })
  const journal = actionJournalFile(actionJournalPath(data), () => NOON)
  const line = (projectId: string) => ({ at: NOON, action: 'wake-orchestrator', by: 'main' as const, item: 'i-1', duty: null, projectId, itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'escalated' as const })
  journal.append(line(demo!.id))
  expect(heard).toEqual([])
  journal.append(line(shop!.id))
  expect(heard).toEqual(['assistantHome.itemsChanged'])
  expect(await adapter.call(pc, 'assistantHome.items', undefined, 'Mac')).toMatchObject({ ok: true, value: { journal: [{ projectId: shop!.id, outcome: 'escalated' }] } })

  for (const { id, name } of [shop!, demo!]) {
    const schedule = scheduleStore().create(
      { name: 'audit', projectId: id, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Audit.', rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'UTC' }, limits: 'global' },
      { kind: 'form' },
    )
    appProposals().create({ item: null, title: `Pause of ${name}`, why: 'So', prepare: null, schedule: { kind: 'change', scheduleId: schedule.id, action: 'pause' } })
  }
  const opened = await adapter.call(pc, 'assistantHome.open', undefined, 'Mac')
  expect(opened).toMatchObject({ ok: true, value: { screen: { proposals: [{ title: 'Pause of shop', scheduleThere: true }] } } })
  expect(JSON.stringify(opened)).not.toContain('demo')
})

it('the Machine where the Assistant does not work leaves its snoozed items alone, and gives its items to the home alone', async () => {
  const root = join(data, 'own')
  mkdirSync(root)
  const project = { id: 'own-1a2b3c4d', name: 'own', path: root }
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [project], activeId: project.id }))
  const mac = await start(PC)
  const { projectStore } = await import('../../src/main/projects/store')
  const { writeProjectAssistantRules } = await import('../../src/main/projects/settings')
  const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
  const { ITEM_GONE } = await import('../../src/main/assistant/window/view')
  writeProjectAssistantRules(projectStore().dataDir(project.id), [{ id: 'land', title: 'After a land', when: { task: 'land' }, quietMinutes: 10 }])
  const own = mac.core.ingest({ source: 'ticket-waits', id: 'demo/1', revision: '1', projectId: project.id, subject: { kind: 'ticket', id: 'demo/1', label: 'demo/1' }, kind: 'waits', text: 'Ticket demo/1 waits' })!
  mac.core.mark(project.id, own.id, 'snoozed')
  mac.window.tick()
  expect(mac.core.items(project.id).map((each) => each.state)).toEqual(['snoozed'])

  const adapter = await createLinkIpc({ modules: { './assistant-home.ts': () => import('../../src/main/ipc/assistant-home').then((module) => module.default) }, isLinked: () => true })
  const heard: string[] = []
  const peer = (machineId: string) => {
    const linked = new LinkPeer({ machineId, describe: () => machineId, push: (channel) => void heard.push(channel), local: () => ({ id: MAC, name: 'Mac', protocol: 1, build: 'test' }), warn: () => undefined })
    linked.setAccess('all')
    stops.push(() => linked.close())
    return linked
  }
  const pc = peer(PC)
  const answer = await adapter.call(pc, 'assistantHome.items', undefined, 'Mac')
  expect(answer).toMatchObject({ ok: true, value: { projects: [{ id: project.id }], items: [{ projectId: project.id, state: 'snoozed', text: 'Ticket demo/1 waits' }], rules: [{ projectId: project.id, rules: [{ id: 'land' }] }], journal: [] } })
  expect(await adapter.call(peer(LAPTOP), 'assistantHome.items', undefined, 'Mac')).toMatchObject({ ok: false })
  const [sent] = (answer as unknown as { value: { items: AttentionItem[] } }).value.items
  expect(await adapter.call(pc, 'assistantHome.mark', { itemId: sent!.id, from: 'snoozed', to: 'new' }, 'Mac')).toEqual({ ok: true, value: { state: 'new' } })
  expect(await adapter.call(pc, 'assistantHome.mark', { itemId: 'gone', from: 'new', to: 'seen' }, 'Mac')).toMatchObject({ ok: false, error: expect.stringContaining(ITEM_GONE) })
  expect(heard).toEqual(['assistantHome.itemsChanged'])
})

// worfy-assistant-home ticket 07: the wiring of ../../src/main/assistant/window/app.ts; the rules are in assistant-home-tell.test.ts.
it('an urgent item at the home: the PC is asked once with the time this computer was not used, and what it did not show shows here', async () => {
  const stopped = item('d1', { source: 'autopilot', subject: { kind: 'run', id: 'run-1', label: 'Autopilot' }, kind: 'run-stopped', text: 'The Run stopped', duty: 'work-stalled' })
  const told: unknown[] = []
  let shown = true
  app.answer = (machine, channel, input, options) => {
    if (channel !== 'assistantHome.tell') return answered(told.length === 0 ? [stopped] : [stopped, { ...stopped, id: 'd2' }])(machine, channel)
    options!.once!()
    told.push([machine, input])
    return Promise.resolve({ ok: true, value: { shown, inFront: false } })
  }
  Object.assign(app, { idle: 42, assistant: { stop: () => undefined, newChat: () => undefined, escalate: () => undefined, compacting: () => false } })
  await start()
  const { startAssistant } = await import('../../src/main/assistant/session/app')
  stops.push(startAssistant({ on: () => undefined, removeListener: () => undefined })!)
  connect()
  await vi.waitFor(() => expect(told).toEqual([[PC, { idleSeconds: 42, title: 'worfy Assistant', body: 'docs: The Run stopped', itemId: `${PC}/d1` }]]), { timeout: ms(10_000) })
  expect(app.notes).toEqual([])
  shown = false
  ;(app.calls as EventEmitter).emit('event', { machine: PC, channel: 'assistantHome.itemsChanged', payload: {} })
  await vi.waitFor(() => expect(app.notes).toMatchObject([{ body: 'docs: The Run stopped' }]), { timeout: ms(10_000) })
  expect(told).toHaveLength(2)
  expect(app.checked).toEqual([[PC, 'link.ping'], [PC, 'link.ping']])
})

it("what the home tells of shows by this Machine's own switch and its own time without input", async () => {
  await start(PC)
  const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
  const { appSettingsStore } = await import('../../src/main/settings/store')
  const adapter = await createLinkIpc({ modules: { './assistant-home-view.ts': () => import('../../src/main/ipc/assistant-home-view').then((module) => module.default) }, isLinked: () => true })
  const pc = new LinkPeer({ machineId: PC, describe: () => 'PC', push: () => undefined, local: () => ({ id: MAC, name: 'Mac', protocol: 1, build: 'test' }), warn: () => undefined })
  pc.setAccess('read')
  stops.push(() => pc.close())
  const tell = (itemId: string) => adapter.call(pc, 'assistantHome.tell', { idleSeconds: 42, title: 'worfy Assistant', body: itemId, itemId }, 'Mac')
  app.idle = 42
  expect(await tell('a')).toEqual({ ok: true, value: { shown: false, inFront: false } })
  app.idle = 41
  expect(await tell('b')).toEqual({ ok: true, value: { shown: true, inFront: false } })
  appSettingsStore().set({ assistant: { systemNotices: false } })
  expect(await tell('c')).toEqual({ ok: true, value: { shown: false, inFront: false } })
  expect(app.notes).toMatchObject([{ body: 'b' }])
})
