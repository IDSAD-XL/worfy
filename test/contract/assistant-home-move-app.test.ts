// The move of the Assistant in the app's own wiring (worfy-assistant-home ticket 05; ADR-0129): src/main/assistant/home/
// move-app.ts and the default handlers of src/main/ipc/assistant-home-move.ts over a temporary data folder, started in the
// order of src/main/index.ts with fresh modules, as a new process. The PC is the running app; the Mac is the wire: what it
// answers, and what it calls through the real link adapter. The steps of a move, their crashes and what each file holds are
// the subject of assistant-home-move.test.ts.
//
// The Limits and the Session of the Assistant's model stand in; no Claude Code starts, and no source is read.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectRuleDutyId } from '../../src/shared/assistant/duties'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { HomeSettings } from '../../src/shared/ipc/assistant-home-move'
import { idOn } from '../../src/main/assistant/home/ids'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import { ms } from '../time-scale'
import { removeTestTree } from '../remove'

const pc = vi.hoisted(() => ({ link: undefined as unknown, calls: undefined as unknown, linkListeners: new Set<() => void>(), model: [] as string[] }))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined, getPreferredSystemLanguages: () => ['en'] },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  webContents: { fromId: () => undefined },
  Notification: class {
    static isSupported = () => false
  },
}))
vi.mock('../../src/main/link/service', async (original) => ({
  ...(await original<object>()),
  appLinkService: () => pc.link,
  onAppLinkStart: (listener: () => void) => {
    pc.linkListeners.add(listener)
    return () => pc.linkListeners.delete(listener)
  },
}))
vi.mock('../../src/main/link/remote-calls', async (original) => {
  const calls = () => pc.calls as { call(machine: string, channel: string, input: unknown): Promise<IpcResult<unknown>> }
  return { ...(await original<object>()), appRemoteCalls: () => pc.calls, callOn: (machine: string, channel: string, input: unknown) => calls().call(machine, channel, input) }
})
vi.mock('../../src/main/agent/limits', async (original) => {
  const limits = { snapshot: () => ({ windows: {} }), windowsOf: () => null, subscribe: () => () => undefined }
  return { ...(await original<object>()), appLimits: () => limits, appAccountLimits: () => ({ subscribe: () => () => undefined, of: () => limits, forAccounts: () => limits }) }
})
vi.mock('../../src/main/assistant/session/app', async (original) => ({
  ...(await original<object>()),
  startAssistant: () => {
    pc.model.push('start')
    return () => void pc.model.push('stop')
  },
}))
// No workflow of the Projects is read: that starts the person's shell.
vi.mock('../../src/main/workflow/waits-notify', async (original) => ({ ...(await original<object>()), followWorkflows: () => () => undefined }))
vi.mock('../../src/main/assistant/intro/app', () => ({ appAssistantIntro: () => ({ owe: () => undefined, started: () => Promise.resolve(), arrived: () => undefined, offer: () => ({ card: false, notice: false }) }) }))

const [MAC, PC] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
/** A Project of the Mac, one of the PC, and the Demo project of the PC, which never leaves it. */
const [SHOP, DOCS, DEMO] = ['shop-0a1b2c3d', 'docs-9a8b7c6d', 'demo-5e6f7a8b']
const T0 = Date.now()

let temp: string
const quits: (() => void)[] = []
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-move-app-'))
  vi.stubEnv('WORFY_DATA_DIR', join(temp, 'pc'))
  Object.assign(pc, { link: undefined, calls: undefined, model: [] })
  pc.linkListeners.clear()
})
afterEach(() => {
  for (const quit of quits.splice(0).reverse()) quit()
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

const file = <T>(...path: string[]): T | null => {
  const at = join(temp, 'pc', ...path)
  return existsSync(at) ? (JSON.parse(readFileSync(at, 'utf8')) as T) : null
}
function put(value: unknown, ...path: string[]): void {
  mkdirSync(join(temp, 'pc', ...path.slice(0, -1)), { recursive: true })
  writeFileSync(join(temp, 'pc', ...path), JSON.stringify(value))
}
const record = (): HomeRecord | null => file('assistant', 'home.json')
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000) })

const rule = (id: string, projectId: string, text = `Do not show it in ${projectId}`) => ({ id, duty: 'work-stalled', projectId, source: 'autopilot', kind: 'run-stopped', text, createdAt: T0, from: 'x' })
const memory = (over: object = {}) => ({ duties: {}, rules: [], items: {}, ...over })
const said = (text: string) => ({ snoozes: [], ratings: [], conversation: [{ id: `said-${text}`, at: T0, who: 'you', text, state: 'done', reason: 'user', rating: null }] })
/** What the Mac gives. */
const macSet = { memory: memory({ pauseAfter: 7, rules: [rule('rule-mac', SHOP)] }), window: said('mac'), messages: { items: [], seen: {} }, marks: { slack: { startedAt: 5, succeededAt: 5 } }, dailyWakeLimit: 11, assistantSchedule: { checks: { slack: { enabled: true, intervalMinutes: 60, sleepOutsideWorkHours: true } } } }

/** worfy starts on the PC with the Mac linked and connected. */
async function start() {
  vi.resetModules()
  const answers: Record<string, (input: unknown) => IpcResult<unknown>> = {}
  const asked: { channel: string; input: unknown }[] = []
  const told: (HomeRecord | null)[] = []
  let take: (payload: { record: HomeRecord | null }, from: { machineId: string }) => void | Promise<void> = () => undefined
  pc.link = Object.assign(new EventEmitter(), {
    machine: { id: PC, name: 'PC' },
    localMachine: () => ({ id: PC, name: 'PC' }),
    settings: { levelOf: () => 'all' },
    linkedMachines: () => [{ id: MAC, name: 'Mac' }],
    linkedComputers: () => [{ id: MAC, name: 'Mac' }],
    connectionTo: () => undefined,
    isLinked: () => true,
    accepts: () => true,
    registerMessage: (message: { name: string }, handler: typeof take) => void (message.name === 'assistant-home' && (take = handler)),
    sendMessage: (_id: string, _message: unknown, payload: { record: HomeRecord | null }) => void told.push(payload.record),
  })
  pc.calls = Object.assign(new EventEmitter(), {
    machines: () => [{ id: MAC, name: 'Mac', online: true, sharing: 'yes', readOnly: false, epoch: 1 }],
    call: (_machine: string, channel: string, input: unknown) => {
      asked.push({ channel, input })
      return Promise.resolve(answers[channel]?.(input) ?? { ok: false, error: `${channel}: not here` })
    },
  })
  const [{ startAssistantHome }, { startAttentionCore }, { startPairServing }, { startHomeMove }, { startAssistantSwitch }, { appDuties }, { appAssistantWindow }, { appSettingsStore }, { createLinkIpc, LinkPeer }, { projectStore }, handlers] = await Promise.all([
    import('../../src/main/assistant/home/app'),
    import('../../src/main/assistant/core/app'),
    import('../../src/main/assistant/home/serve-app'),
    import('../../src/main/assistant/home/move-app'),
    import('../../src/main/assistant/session/switch'),
    import('../../src/main/assistant/duties/app'),
    import('../../src/main/assistant/window/app'),
    import('../../src/main/settings/store'),
    import('../../src/main/link/ipc-adapter'),
    import('../../src/main/projects/store'),
    import('../../src/main/ipc/assistant-home-move').then((module) => module.default),
  ])
  const power = { on: () => undefined, removeListener: () => undefined }
  const stops = [startAssistantHome(), startAttentionCore(), startPairServing(power), startHomeMove(), startAssistantSwitch(power)]
  quits.push(() => {
    for (const stop of stops.reverse()) stop()
  })
  const ipc = await createLinkIpc({ modules: { './assistant-home-move.ts': () => Promise.resolve(handlers) }, isLinked: () => true })
  const peer = new LinkPeer({ machineId: MAC, describe: () => 'Mac', push: () => undefined, local: () => ({ id: PC, name: 'PC', protocol: 1, build: 'test' }), warn: () => undefined })
  peer.setAccess('all')
  /** The window of the PC calls its own main. */
  const own = async (channel: string, input?: unknown): Promise<unknown> => {
    const handler = handlers.find((each) => each.channel.name === channel)!
    return handler.handle(input as never, { event: { sender: {} } } as never)
  }
  return {
    ...{ answers, asked, told, own, duties: appDuties(), window: appAssistantWindow(), settings: appSettingsStore(), projects: projectStore() },
    call: (channel: string, input?: unknown) => ipc.call(peer, channel, input, 'PC'),
    /** The Mac says that it has no pair with this Machine. */
    lets: () => take({ record: null }, { machineId: MAC }),
    /** The record as the Mac sends it. */
    come: (next: HomeRecord) => take({ record: { ...next, partner: PC } }, { machineId: MAC }),
  }
}

beforeEach(() => {
  for (const project of [DOCS, DEMO]) mkdirSync(join(temp, project))
  put({ projects: [{ id: DOCS, name: 'docs', path: join(temp, DOCS) }, { id: DEMO, name: 'demo', path: join(temp, DEMO), localOnly: true }], activeId: DOCS }, 'projects.json')
})

describe('the move in the running app', () => {
  it('to this Machine: it asks for the set, puts it in place in the files and in the process, and starts the Assistant last', async () => {
    put({ partner: MAC, home: MAC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    put(memory({ rules: [rule('rule-pc', DOCS)] }), 'assistant', 'memory.json')
    put(said('pc'), 'assistant', 'window.json')
    const app = await start()
    // What the process holds of the files before the move.
    expect(app.duties.rules().map((each) => each.id)).toEqual(['rule-pc'])
    expect(app.window.view()).toBeDefined()
    app.answers['assistantHome.set'] = (input) => {
      expect(pc.model).toEqual([])
      return { ok: true, value: { ...(input as object), set: macSet } }
    }
    await app.come({ partner: PC, home: PC, on: true, version: 4 })
    await until(() => expect(pc.model).toEqual(['start']))
    expect(app.asked.filter((each) => each.channel === 'assistantHome.set')).toEqual([{ channel: 'assistantHome.set', input: { version: 4 } }])
    expect(record()).toMatchObject({ partner: MAC, home: PC, version: 4 })
    expect(app.duties.rules()).toEqual([expect.objectContaining({ id: 'rule-mac', projectId: idOn(MAC, SHOP) })])
    expect(app.settings.get()).toMatchObject({ assistant: { on: true, dailyWakeLimit: 11 }, assistantSchedule: { checks: { slack: { intervalMinutes: 60 } } } })
    expect(file<{ slack: object }>('assistant-check-marks.json')).toMatchObject({ slack: { succeededAt: 5 } })
    // The next change writes over what came, not over what was here.
    app.duties.setPauseAfter(9)
    expect(file('assistant', 'memory.json')).toMatchObject({ pauseAfter: 9, rules: [{ id: 'rule-mac' }] })
  })

  it('a Project whose items cannot be read costs no more than its own: the move goes on, and what its Demo project has stays', async () => {
    put({ partner: MAC, home: MAC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    put(memory({ rules: [rule('rule-demo', DEMO)] }), 'assistant', 'memory.json')
    // A folder in place of the file of the items: it is there, and no read of it succeeds.
    mkdirSync(join(temp, 'pc', DOCS, 'assistant-items.json'), { recursive: true })
    const app = await start()
    app.answers['assistantHome.set'] = (input) => ({ ok: true, value: { ...(input as object), set: macSet } })
    await app.come({ partner: PC, home: PC, on: true, version: 4 })
    await until(() => expect(pc.model).toEqual(['start']))
    expect(app.duties.rules().map((each) => each.id)).toEqual(['rule-mac', 'rule-demo'])
  })

  it('a set of a newer worfy is not taken in part: nothing is written, and the Mac is told that this worfy is the old one', async () => {
    put({ partner: MAC, home: MAC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    put(memory({ rules: [rule('rule-pc', DOCS)] }), 'assistant', 'memory.json')
    const app = await start()
    app.answers['assistantHome.set'] = (input) => ({ ok: true, value: { ...(input as object), set: { ...macSet, window: { ...macSet.window, polls: [] } } } })
    await app.come({ partner: PC, home: PC, on: true, version: 4 })
    await until(() => expect(app.asked.at(-1)).toEqual({ channel: 'assistantHome.stuck', input: { version: 4, reason: 'Update worfy on PC' } }))
    expect(file('assistant', 'memory.json')).toMatchObject({ rules: [{ id: 'rule-pc' }] })
    expect(pc.model).toEqual([])
    expect(await app.own('assistant.pair')).toMatchObject({ pair: { moving: 'here', problem: 'Update worfy on PC' } })
  })

  it('away from it: the click stops the Assistant and gives the set to the Mac; the talk of the model goes', async () => {
    put({ partner: MAC, home: PC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    put(memory({ rules: [rule('rule-pc', DOCS)] }), 'assistant', 'memory.json')
    put({ conversation: null, news: [{ at: T0, reason: 'batch', text: 'news' }], newsLeftOut: 0 }, 'assistant', 'chat.json')
    const app = await start()
    app.settings.set({ assistant: { on: true } })
    await until(() => expect(pc.model).toEqual(['start']))
    const { version } = record()!
    expect(await app.own('assistant.pair')).toEqual({
      self: process.platform === 'win32' ? 'PC' : 'Mac',
      on: true,
      pair: { machine: { id: MAC, name: 'Mac' }, here: true, version, online: true, moving: null, problem: null, move: null, separate: null },
      machines: [],
    })
    expect((await app.call('assistantHome.set', { version })).ok).toBe(false)
    await app.own('assistant.pairChange', { op: 'move', seen: { machineId: MAC, here: true, version } })
    expect(pc.model).toEqual(['start', 'stop'])
    const moved = { home: MAC, version: version + 1 }
    expect(record()).toMatchObject({ ...moved, moving: true })
    expect(app.told.at(-1)).toMatchObject(moved)
    const given = await app.call('assistantHome.set', { version: moved.version })
    expect(given).toMatchObject({ ok: true, value: { version: moved.version, set: { memory: { rules: [{ id: 'rule-pc' }] } } } })
    expect(file('assistant', 'chat.json')).toMatchObject({ news: [] })
  })

  it('a pair made by the Mac: what this Machine had is put aside first', async () => {
    put(memory({ rules: [rule('rule-pc', DOCS)] }), 'assistant', 'memory.json')
    const app = await start()
    app.settings.set({ assistant: { on: true } })
    expect(await app.call('assistantHome.join', { version: 1, on: true })).toEqual({ ok: true, value: { ok: true } })
    expect(record()).toMatchObject({ partner: MAC, home: MAC, version: 1 })
    expect(app.settings.get().assistant?.on).toBe(false)
    expect(file('assistant', 'before-pair', 'memory.json')).toMatchObject({ rules: [{ id: 'rule-pc' }] })
  })

  // worfy-polish ticket 591.
  it('the Mac did not hear that this Machine agreed: Settings and the section name it, and the switch ends that', async () => {
    const app = await start()
    app.settings.set({ assistant: { on: true } })
    await app.call('assistantHome.join', { version: 1, on: true })
    await app.lets()
    expect(file('assistant', 'home.json')).toEqual({ offFor: MAC })
    expect(await app.own('assistant.pair')).toMatchObject({ on: false, pair: null, offFor: 'Mac' })
    expect(app.window.view()).toMatchObject({ on: false, offFor: 'Mac' })
    const heard = vi.fn()
    app.window.subscribe(heard)
    app.settings.set({ assistant: { on: true } })
    await until(() => expect(heard).toHaveBeenCalled())
    expect([file('assistant', 'home.json'), await app.own('assistant.pair')]).toEqual([null, expect.not.objectContaining({ offFor: 'Mac' })])
    expect(app.window.view()).not.toHaveProperty('offFor')
  })

  it('away and back: the record holds what stayed of a removed Project, and the way back brings it though the Project is there again', async () => {
    put({ partner: MAC, home: PC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    const cards = [{ id: 'card-demo', title: 'Look', why: 'Why', item: null, prepare: { projectId: DEMO, text: 'Look at it' }, createdAt: T0, updatedAt: T0 }]
    put(memory({ rules: [rule('rule-pc', DOCS)], proposals: cards }), 'assistant', 'memory.json')
    put({ version: 1, assistant: { on: true } }, 'app-settings.json')
    const app = await start()
    const removed = vi.spyOn(app.projects, 'list').mockReturnValue(app.projects.list().filter(({ id }) => id !== DOCS))
    expect(await app.call('assistantHome.settings')).toMatchObject({ ok: true, value: { staying: 1 } })
    await app.own('assistant.pairChange', { op: 'move', seen: { machineId: MAC, here: true, version: 3 } })
    expect(await app.call('assistantHome.set', { version: 4 })).toMatchObject({ ok: true, value: { set: { memory: { rules: [], proposals: [] } } } })
    expect(record()).toMatchObject({ home: MAC, version: 4, left: { rules: ['rule-pc'], cards: ['card-demo'] } })
    removed.mockRestore()
    app.answers['assistantHome.set'] = (input) => ({ ok: true, value: { ...(input as object), set: macSet } })
    await app.come({ partner: PC, home: PC, on: true, version: 5 })
    await until(() => expect(record()).toEqual({ partner: MAC, home: PC, on: true, version: 5 }))
    expect(app.duties.rules().map((each) => each.id).sort()).toEqual(['rule-mac', 'rule-pc'])
    expect(file('assistant', 'memory.json')).toMatchObject({ proposals: cards })
  })

  it('a start without a pair clears up what an ended one left', async () => {
    put(memory({ rules: [rule('rule-mac', idOn(MAC, SHOP)), rule('rule-pc', DOCS)] }), 'assistant', 'memory.json')
    const app = await start()
    expect(app.duties.rules().map((each) => each.id)).toEqual(['rule-pc'])
  })
})

describe('Settings → Assistant for the other Machine of the pair', () => {
  it('has the Projects, the duties and the rules of this one by their names on the way out, but not those of a Project that stays here', async () => {
    put({ partner: MAC, home: PC, on: true, version: 3 } satisfies HomeRecord, 'assistant', 'home.json')
    const secret = `ghp_${'a'.repeat(36)}`
    put(memory({ duties: { [projectRuleDutyId(DOCS, 'release')]: { counters: { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }, streak: 0 } }, rules: [rule('rule-pc', DOCS, `Do not show ${secret}`), rule('rule-demo', DEMO)] }), 'assistant', 'memory.json')
    const app = await start()
    app.settings.set({ assistant: { on: true, dailyWakeLimit: 33, chat: 'own-data' } })
    const answer = await app.call('assistantHome.settings')
    if (!answer.ok) throw new Error(answer.error)
    const view = answer.value as HomeSettings
    expect(view.choice.assistant).toMatchObject({ on: true, dailyWakeLimit: 33, chat: 'own-data' })
    expect(view.projects).toEqual([{ id: idOn(PC, DOCS), name: 'docs' }])
    expect(view.rules.map((each) => each.id)).toEqual(['rule-pc'])
    expect(JSON.stringify(view)).not.toContain(secret)
    expect(JSON.stringify(view)).not.toContain(DEMO)
  })

  it('is given to a Machine of the pair alone', async () => {
    const app = await start()
    expect((await app.call('assistantHome.settings')).ok).toBe(false)
  })
})
