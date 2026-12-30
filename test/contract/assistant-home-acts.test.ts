// The Assistant of a pair acts in the Projects of the other Machine (worfy-assistant-home ticket 04; ADR-0129, point 7).
// The Assistant works on the Mac; the PC does what is done there: its app's own wiring over a temporary data folder, started
// in the order of src/main/index.ts (the record of the pair, the attention core, the closed list for the pair, the switch of
// the Assistant), with fresh modules at each start, as a new process. The Mac calls it through the real link adapter
// (src/main/link/ipc-adapter.ts) and the real handlers.
//
// The Sessions of the PC stand in and record what they get, as do the Limits and the Session of the Assistant's model; no
// Claude Code starts. Time is the test's: it goes on only when a test waits for a state or sets it.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { CONTINUE_SESSION_TEXT, WAKE_ORCHESTRATOR_TEXT, type ActionJournalLine, type ActionResult, type ClosedAction } from '../../src/shared/assistant/actions'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import { ASSISTANT_CHECK_DEFAULTS } from '../../src/shared/assistant/schedule/settings'
import type { ServeInput } from '../../src/shared/ipc/assistant-home-acts'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { ATTENTION_FILE, attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore } from '../../src/main/assistant/duties/memory'
import { NOT_SERVED, NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import { digestOf, idOn } from '../../src/main/assistant/home/ids'
import { joinedCore, joinedProjects } from '../../src/main/assistant/home/joined-core'
import { followEscalations, PartnerItems, type PartnerFile } from '../../src/main/assistant/home/partner-items'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import type { PartnerAccess } from '../../src/main/assistant/home/access'
import { actThere, PartnerServe, scheduleInForce } from '../../src/main/assistant/home/serve'
import { runWakeLoop } from '../../src/main/assistant/wake/loop'
import { memoryWakeStore, WakePlanner, type AssistantWake } from '../../src/main/assistant/wake/planner'
import { ITEM_GONE } from '../../src/main/assistant/window/view'
import type { EventSink } from '../../src/main/agent/session/types'
import { NOT_READ_THERE } from '../../src/main/ipc/assistant-home'
import { OTHER_VERSION } from '../../src/main/ipc/assistant-home-acts'
import { readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { removeTestTree } from '../remove'

interface FakeSession {
  state: 'idle' | 'busy'
  cwd: string
  sent: string[]
}
/** What stands in on the PC: the link, the live Sessions, the Orchestrators and the Assistant's model. */
const pc = vi.hoisted(() => ({
  link: undefined as unknown,
  linkListeners: new Set<() => void>(),
  sinks: new Set<unknown>(),
  sessions: new Map<string, unknown>(),
  orchestrators: new Map<string, string>(),
  /** Why the Assistant's model woke, if the Assistant works on the PC. */
  wakes: [] as string[],
}))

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
vi.mock('../../src/main/agent/app-registry', async (original) => {
  const live = (id: string): FakeSession | undefined => pc.sessions.get(id) as FakeSession | undefined
  const of = (id: string) => {
    const session = live(id)
    if (session === undefined) return undefined
    return {
      ...{ unattended: false, backgroundTasks: () => [], queued: () => ({ items: [], paused: false }), removeQueued: () => false, notice: () => undefined, openRequests: () => [], controls: () => ({ quietSince: null }) },
      state: session.state,
      info: () => ({ cwd: session.cwd }),
      send: (text: string) => {
        session.sent.push(text)
        session.state = 'busy'
        return 'sent'
      },
    }
  }
  const registry = {
    masking: null,
    observe: (sink: unknown) => {
      pc.sinks.add(sink)
      return () => pc.sinks.delete(sink)
    },
    isDeparting: () => false,
    vendorOf: () => 'claude',
    find: of,
    get: (id: string) => {
      const session = of(id)
      if (session === undefined) throw new Error(`No live Session ${id}`)
      return session
    },
  }
  return { ...(await original<object>()), sharedRegistry: () => registry }
})
vi.mock('../../src/main/agent/app-orchestrators', async (original) => ({
  ...(await original<object>()),
  sharedOrchestratorContinue: () => ({ sessionOf: (project: string) => pc.orchestrators.get(project) ?? null, wait: () => null }),
}))
vi.mock('../../src/main/agent/limits', async (original) => {
  const limits = { snapshot: () => ({ windows: {} }), windowsOf: () => null, subscribe: () => () => undefined }
  return { ...(await original<object>()), appLimits: () => limits, appAccountLimits: () => ({ subscribe: () => () => undefined, of: () => limits, forAccounts: () => limits }) }
})
vi.mock('../../src/main/assistant/session/runner', async (original) => ({
  ...(await original<object>()),
  AssistantSessions: class {
    wake(wake: AssistantWake): Promise<never> {
      pc.wakes.push(wake.reason)
      return new Promise(() => undefined)
    }
    stop(): void {}
  },
}))
// No workflow of the Projects is read: that starts the person's shell.
vi.mock('../../src/main/workflow/waits-notify', async (original) => ({ ...(await original<object>()), followWorkflows: () => () => undefined }))
vi.mock('../../src/main/assistant/intro/app', () => ({ appAssistantIntro: () => ({ owe: () => undefined, started: () => Promise.resolve(), arrived: () => undefined, offer: () => ({ card: false, notice: false }) }) }))

const [MAC, PC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
/** A Project of the Mac, one of the PC, and the Demo project of the PC, which never leaves it. */
const [SHOP, DOCS, DEMO] = ['shop-0a1b2c3d', 'docs-9a8b7c6d', 'demo-5e6f7a8b']
/** The Orchestrator of the PC's Project, and a Session on its Canvas. */
const [ORCH, CANVAS] = ['orch-1', 'canvas-1']
const MIN = 60_000
const HOUR = 60 * MIN
/** A Tuesday, inside the work hours. */
const T0 = Date.parse('2026-11-24T10:00:00Z')
const WORK = { days: ['mon', 'tue', 'wed', 'thu', 'fri'] as ('mon' | 'tue' | 'wed' | 'thu' | 'fri')[], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }

let temp: string
const quits: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-acts-'))
  vi.stubEnv('WORFY_DATA_DIR', join(temp, 'pc'))
  Object.assign(pc, { link: undefined, wakes: [] })
  for (const kept of [pc.linkListeners, pc.sinks, pc.sessions, pc.orchestrators]) kept.clear()
})
afterEach(() => {
  for (const quit of quits.splice(0).reverse()) quit()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  removeTestTree(temp)
})

/** A file of the PC's data folder, null when it is not there. */
const pcFile = <T>(...path: string[]): T | null => {
  const file = join(temp, 'pc', ...path)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null
}
const pcPut = (value: unknown, ...path: string[]): void => {
  mkdirSync(join(temp, 'pc', ...path.slice(0, -1)), { recursive: true })
  writeFileSync(join(temp, 'pc', ...path), JSON.stringify(value))
}
const pcJournal = (): ActionJournalLine[] => pcFile<{ lines: ActionJournalLine[] }>('assistant', 'journal.json')?.lines ?? []
const sentTo = (id: string): string[] => (pc.sessions.get(id) as FakeSession).sent
/** What a Session says, as the registry tells it to all who follow. */
const says = (id: string, event: Record<string, unknown>): void => {
  for (const sink of [...pc.sinks] as EventSink[]) sink(id, { at: Date.now(), ...event } as AgentEvent)
}

/** A Session of the PC in `project` starts a turn. */
function open(id: string, project: string): void {
  if (!pc.sessions.has(id)) pc.sessions.set(id, { state: 'busy', cwd: join(temp, project), sent: [] } satisfies FakeSession)
  says(id, { type: 'init', sdkSessionId: id, model: 'claude-opus-5-5', permissionMode: 'default', apiKeySource: 'none', cwd: join(temp, project), claudeCodeVersion: null, slashCommands: [] })
  says(id, { type: 'state', state: 'busy', error: null })
}
/** Its turn ends, with `error` or well. */
function endTurn(id: string, error: string | null = null): void {
  ;(pc.sessions.get(id) as FakeSession).state = 'idle'
  const usage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }
  says(id, { type: 'result', subtype: error === null ? 'success' : 'error_during_execution', isError: error !== null, error, text: error, costUsd: 0, durationMs: 1, numTurns: 1, usage, terminalReason: null, interrupted: false })
  says(id, { type: 'state', state: 'idle', error: null })
}
/** Its turn is refused by the 5-hour window, which resets at `reset`. */
function refuse(id: string, reset: number): void {
  says(id, { type: 'limits', vendor: 'claude', windows: [], status: { text: 'rejected', state: null, windowId: 'five_hour', resetsAt: reset / 1000 } })
  endTurn(id, "You've hit your 5-hour limit")
}

/** The other Machine's service of the link, as the PC's app sees it, and the wire the Mac calls over. */
class Wire extends EventEmitter {
  readonly machine = { id: PC, name: 'PC' }
  online = false
  epoch = 0
  level: AccessLevel = 'all'
  readonly settings = { levelOf: () => this.level }
  /** The records the PC sent the Mac, and what the Mac asked of it. */
  readonly told: (HomeRecord | null)[] = []
  readonly calls: { channel: string; input: unknown }[] = []
  onEvent: () => void = () => undefined
  onChanged: () => void = () => undefined
  /** The PC's end; null while its worfy does not run. */
  adapter: { call(peer: Peer, channel: string, input: unknown): Promise<IpcResult<unknown>>; peer(machineId: string, level: AccessLevel, push?: () => void): Peer } | null = null
  private mac: Peer | null = null
  private take: (payload: { record: HomeRecord | null }, from: { machineId: string }) => void | Promise<void> = () => undefined

  linkedMachines = () => [{ id: MAC, name: 'Mac' }, { id: LAPTOP, name: 'Laptop' }]
  linkedComputers = this.linkedMachines
  // What the PC knows of the Mac is of no account here: only the Mac calls.
  connectionTo = () => undefined
  isLinked = () => true
  accepts = () => this.online
  registerMessage = (message: { name: string }, handler: typeof this.take) => void (message.name === 'assistant-home' && (this.take = handler))
  sendMessage = (_id: string, _message: unknown, payload: { record: HomeRecord | null }) => void this.told.push(payload.record)

  connect(): void {
    this.epoch += 1
    this.online = true
    this.mac = this.adapter!.peer(MAC, this.level, () => this.onEvent())
    this.onChanged()
  }

  drop(): void {
    this.online = false
    this.mac?.close()
    this.mac = null
    this.onChanged()
  }

  /** The person changes what the Mac may do on the PC. */
  setLevel(level: AccessLevel): void {
    this.level = level
    this.mac?.setAccess(level)
    this.epoch += 1
    this.emit('settings', {})
    this.onChanged()
  }

  /** The record as the Mac sends it: seen from there, its partner is the PC. */
  come = async (record: HomeRecord): Promise<void> => this.take({ record: { ...record, partner: PC } }, { machineId: MAC })

  call = async (channel: string, input: unknown): Promise<IpcResult<unknown>> => {
    this.calls.push({ channel, input: structuredClone(input) })
    if (this.mac === null || this.adapter === null) return { ok: false, error: `${channel}: PC is unreachable` }
    return this.adapter.call(this.mac, channel, input)
  }

  served = (): ServeInput[] => this.calls.flatMap((each) => (each.channel === 'assistantHome.serve' ? [each.input as ServeInput] : []))
}
type Peer = { setAccess(level: AccessLevel): void; close(): void }

/** worfy starts on the PC. `quit` ends it, as its process would. */
async function startPc(wire: Wire) {
  vi.resetModules()
  pc.sinks.clear()
  pc.linkListeners.clear()
  pc.link = wire
  const [{ startAssistantHome, appAssistantHome, useMover }, { startAttentionCore, appAttentionCore }, { startPairServing }, { startAssistantSwitch }, { appClosedList }, { appDuties }, { appSettingsStore }, { createLinkIpc, LinkPeer }] = await Promise.all([
    import('../../src/main/assistant/home/app'),
    import('../../src/main/assistant/core/app'),
    import('../../src/main/assistant/home/serve-app'),
    import('../../src/main/assistant/session/switch'),
    import('../../src/main/assistant/actions/app'),
    import('../../src/main/assistant/duties/app'),
    import('../../src/main/settings/store'),
    import('../../src/main/link/ipc-adapter'),
  ])
  const power = { on: () => undefined, removeListener: () => undefined }
  // What moves is the subject of assistant-home-move.test.ts.
  useMover({ takeSet: () => Promise.resolve(), moving: () => null })
  const stops = [startAssistantHome(), startAttentionCore(), startPairServing(power), startAssistantSwitch(power)]
  const ipc = await createLinkIpc({
    modules: {
      './assistant-home.ts': () => import('../../src/main/ipc/assistant-home').then((module) => module.default),
      './assistant-home-acts.ts': () => import('../../src/main/ipc/assistant-home-acts').then((module) => module.default),
    },
    isLinked: () => true,
  })
  wire.adapter = {
    call: (peer, channel, input) => ipc.call(peer as never, channel, input, 'PC'),
    peer: (machineId, level, push = () => undefined) => {
      const peer = new LinkPeer({ machineId, describe: () => machineId, push, local: () => ({ id: PC, name: 'PC', protocol: 1, build: 'test' }), warn: () => undefined })
      peer.setAccess(level)
      return peer
    },
  }
  let over = false
  const quit = (): void => {
    if (over) return
    over = true
    wire.drop()
    wire.adapter = null
    for (const stop of stops.reverse()) stop()
  }
  quits.push(quit)
  return {
    quit,
    home: appAssistantHome(),
    core: appAttentionCore()!,
    list: appClosedList,
    duties: appDuties(),
    settings: appSettingsStore(),
    itemOf: (sessionId: string): AttentionItem => appAttentionCore()!.items(DOCS).findLast((item) => item.subject.id === sessionId)!,
  }
}

/** The Mac, the home: its duties, what it knows of the PC, and the decision to wake its model. A second start reads the same files. */
function startMac(wire: Wire, files = { partner: null as PartnerFile | null, wake: memoryWakeStore() }) {
  const dir = join(temp, 'mac')
  const now = (): number => Date.now()
  const state = { record: { partner: PC, home: MAC, on: true, version: 1 } as HomeRecord, schedule: scheduleInForce({}) }
  const later = (run: () => void, ms: number): (() => void) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  }
  const partner = new PartnerItems({
    partner: () => (MAC === state.record.home ? PC : null),
    link: () => ({ name: 'PC', online: wire.online, refuses: wire.level === 'off', epoch: wire.epoch }),
    call: (_machine, channel, input) => wire.call(channel, input),
    store: { read: () => structuredClone(files.partner), write: (file) => void (files.partner = structuredClone(file)) },
    later,
    log: () => undefined,
  })
  const own = new AttentionCore({ now, store: attentionFileStore(attentionPaths((project) => join(dir, project), dir)), projects: () => [SHOP] })
  const core = joinedCore(own, partner)
  const projects = (): string[] => joinedProjects([{ id: SHOP, name: 'shop', path: join(temp, SHOP) }], partner).map((project) => project.id)
  const duties = new Duties({ now, store: memoryFileStore(assistantMemoryPath(dir)), projects, away: (id) => partner.away(id) })
  const items = (): AttentionItem[] => [null, ...projects()].flatMap((scope) => core.items(scope))
  const access = (): PartnerAccess => (!wire.online ? 'offline' : wire.level === 'all' ? 'full' : wire.level === 'read' ? 'read-only' : 'off')
  const calls = { record: () => state.record, link: () => ({ name: 'PC', access: access(), epoch: wire.epoch }), call: (_machine: string, channel: string, input: unknown) => wire.call(channel, input) }
  // When the two hold one record is asked over real link services: test/contract/assistant-home-serve-link.test.ts.
  const serve = new PartnerServe({ ...calls, agreed: () => true, settings: () => ({ duties: duties.shared(), assistantSchedule: state.schedule }), later, log: () => undefined })
  const woke: AssistantWake[] = []
  const planner = new WakePlanner({ now, items, visible: (each) => duties.visible(each), away: (id) => partner.away(id), workHours: () => WORK, limits: () => ({ windows: {} }), ledger: { automaticWakesToday: () => 0, noteWake: () => undefined }, store: files.wake })
  const loop = runWakeLoop({ planner, now, onWake: (wake) => {
    woke.push(wake)
    // Its Session answers at once: a wake without an answer counts as not told and comes again.
    queueMicrotask(() => planner.settle(wake.id, { answered: true }))
  }, changes: [(listener) => core.subscribe(listener)], log: () => undefined })
  const stops = [duties.onSaved(() => serve.look()), followEscalations(partner, (id) => void loop.escalate(id)), () => loop.stop(), () => partner.stop(), () => serve.stop()]
  const quit = (): void => {
    for (const stop of stops.splice(0)) stop()
  }
  quits.push(quit)
  wire.onEvent = () => partner.changedThere(PC)
  wire.onChanged = () => {
    partner.look()
    serve.look()
  }
  return {
    ...{ files, own, duties, partner, items, serve, state, quit },
    /** The wakes of the model for an item the closed list of the PC did not help with. */
    urgent: () => woke.filter((wake) => wake.reason === 'urgent').map((wake) => wake.items.map((item) => item.id)),
    act: (action: ClosedAction, item: AttentionItem): Promise<ActionResult> => actThere(calls, action, idOn(PC, digestOf(item.id))),
  }
}

/** The two Machines run and know they are a pair; the Mac has Full access on the PC, and is not connected yet. */
async function pair(before: readonly string[] = []) {
  for (const project of [...before, DOCS, DEMO]) mkdirSync(join(temp, project))
  const first = before.map((id) => ({ id, name: id, path: join(temp, id) }))
  pcPut({ projects: [...first, { id: DOCS, name: 'docs', path: join(temp, DOCS) }, { id: DEMO, name: 'demo', path: join(temp, DEMO), localOnly: true }], activeId: DOCS }, 'projects.json')
  pcPut({ partner: MAC, home: MAC, on: true, version: 1 } satisfies HomeRecord, 'assistant', 'home.json')
  pc.orchestrators.set(DOCS, ORCH)
  const wire = new Wire()
  return { wire, pc: await startPc(wire), mac: startMac(wire) }
}
type World = Awaited<ReturnType<typeof pair>>

const mode = (world: World, chosen: 'ask' | 'self'): void => world.mac.duties.configure('work-stalled', { modes: { 'wake-orchestrator': chosen, 'continue-session': chosen } })
/** The PC has the duties of the Mac. */
const connected = async (world: World): Promise<void> => {
  world.wire.connect()
  await until(() => expect(world.pc.list()).not.toBeNull())
}
/** The Orchestrator of the PC ended its turn and stands for longer than «Work stands» allows; main's own pass has not looked yet. */
function orchestratorStands(world: World, running: World['pc'] = world.pc): AttentionItem {
  open(ORCH, DOCS)
  endTurn(ORCH)
  vi.setSystemTime(Date.now() + 16 * MIN)
  running.core.tick()
  return running.itemOf(ORCH)
}
/** Waits for a state, while the clock goes on. */
async function until(check: () => void): Promise<void> {
  for (let step = 0; ; step += 1) {
    try {
      return check()
    } catch (error) {
      if (step === 60) throw error
    }
    await vi.advanceTimersByTimeAsync(5_000)
    await new Promise((done) => setImmediate(done))
  }
}
/** Main's own pass has looked since: it looks right after a change and once a minute. */
const passes = (): Promise<unknown> => vi.advanceTimersByTimeAsync(3 * MIN)

describe('an action asked for by the Assistant', () => {
  it('is done on the Machine of the Project, once: its main wrote the text and its journal the line, and the answer names the item by its digest alone', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    const item = orchestratorStands(world)
    const result = await world.mac.act('wake-orchestrator', item)
    expect(result).toMatchObject({ ok: true, line: { action: 'wake-orchestrator', by: 'assistant', item: digestOf(item.id), itemText: null, outcome: 'done', text: WAKE_ORCHESTRATOR_TEXT } })
    expect(world.wire.calls.at(-1)).toEqual({ channel: 'assistantHome.act', input: { version: 1, action: 'wake-orchestrator', itemId: digestOf(item.id) } })
    await passes()
    expect(sentTo(ORCH)).toEqual([WAKE_ORCHESTRATOR_TEXT])
    expect(pcJournal()).toEqual([expect.objectContaining({ by: 'assistant', item: item.id, itemText: item.text, sessionId: ORCH, outcome: 'done' })])
    // The Session works: a second one is refused by the checks there, and the reason comes back.
    expect(await world.mac.act('wake-orchestrator', item)).toMatchObject({ ok: false, reason: expect.any(String) })
    expect(sentTo(ORCH)).toHaveLength(1)
  })

  it('does not run in the mode `ask`, neither by the Assistant nor by main there', async () => {
    const world = await pair()
    mode(world, 'ask')
    await connected(world)
    const item = orchestratorStands(world)
    expect(await world.mac.act('wake-orchestrator', item)).toMatchObject({ ok: false, reason: 'mode', line: { mode: 'ask' } })
    await passes()
    expect(sentTo(ORCH)).toEqual([])
  })

  it('takes no field but its own: a text for the Session does not pass the schema', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    const item = orchestratorStands(world)
    const input = { version: 1, action: 'wake-orchestrator', itemId: digestOf(item.id) }
    expect(await world.wire.call('assistantHome.act', { ...input, text: 'git push --force' })).toMatchObject({ ok: false })
    expect(await world.wire.call('assistantHome.act', { ...input, action: 'autopilot-start' })).toMatchObject({ ok: false })
    expect([sentTo(ORCH), pcJournal()]).toEqual([[], []])
    expect(await world.wire.call('assistantHome.act', input)).toMatchObject({ ok: true })
  })

  it('is refused at the seventh wake of a day by the count of that Machine, which outlives its restart', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    for (let wake = 1; wake <= 6; wake += 1) {
      expect(await world.mac.act('wake-orchestrator', orchestratorStands(world)), String(wake)).toMatchObject({ ok: true })
    }
    expect(await world.mac.act('wake-orchestrator', orchestratorStands(world))).toMatchObject({ ok: false, reason: 'cap' })
    world.pc.quit()
    const again = await startPc(world.wire)
    world.wire.connect()
    expect(await world.mac.act('wake-orchestrator', orchestratorStands(world, again))).toMatchObject({ ok: false, reason: 'cap' })
    expect(sentTo(ORCH)).toHaveLength(6)
  })

  it('reaches no item of a Project that stays on its Machine, nor one that is gone', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    pc.orchestrators.set(DEMO, 'demo-1')
    open('demo-1', DEMO)
    endTurn('demo-1')
    vi.setSystemTime(Date.now() + 16 * MIN)
    world.pc.core.tick()
    const [hidden] = world.pc.core.items(DEMO)
    expect(hidden).toBeDefined()
    await expect(world.mac.act('wake-orchestrator', hidden!)).rejects.toThrow(ITEM_GONE)
    await expect(world.mac.act('wake-orchestrator', { ...hidden!, id: 'gone' })).rejects.toThrow(ITEM_GONE)
    expect(sentTo('demo-1')).toEqual([])
  })

  it('a Project there whose items cannot be read costs the others neither the duties of the home nor an action, and is named (worfy-polish ticket 580)', async () => {
    const BROKEN = 'broken-4d3c2b1a'
    // A folder in the place of its file: no read of it goes well, on any system.
    mkdirSync(join(temp, 'pc', BROKEN, ATTENTION_FILE), { recursive: true })
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const world = await pair([BROKEN])
    mode(world, 'self')
    await connected(world)
    expect(world.pc.duties.shared().duties['work-stalled']?.modes).toEqual({ 'wake-orchestrator': 'self', 'continue-session': 'self' })
    const item = orchestratorStands(world)
    expect(await world.mac.act('wake-orchestrator', item)).toMatchObject({ ok: true, line: { item: digestOf(item.id), outcome: 'done' } })
    expect(sentTo(ORCH)).toEqual([WAKE_ORCHESTRATOR_TEXT])
    // The item may be one of that Project: nobody can say that it is gone.
    await expect(world.mac.act('wake-orchestrator', { ...item, id: 'gone' })).rejects.toThrow(NOT_READ_THERE)
    expect(world.mac.partner.notRead()).toEqual([idOn(PC, BROKEN)])
    said.mockRestore()
  })
})

describe('main of the Machine that acts refuses, and nothing goes to a Session or into its duties', () => {
  /** Everything that would let it act holds but what `change` does; answers what the Mac gets for both channels. */
  const refused = async (change: (world: World) => void | Promise<void>, over: { as?: string; version?: number } = {}) => {
    const world = await pair()
    mode(world, 'ask')
    await connected(world)
    const item = orchestratorStands(world)
    world.mac.quit()
    const memory = pcFile('assistant', 'memory.json')
    await change(world)
    const told = world.wire.told.length
    // As a call that is under way when the access changes: the connection itself lets it pass, unless its own level is lower.
    const peer = world.wire.adapter!.peer(over.as ?? MAC, over.as === undefined ? world.wire.level : 'all')
    const version = over.version ?? 1
    const serve = await world.wire.adapter!.call(peer, 'assistantHome.serve', { version, duties: { duties: { 'work-stalled': { modes: { 'wake-orchestrator': 'self' }, counters: { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }, streak: 0 } }, rules: [], items: {} }, assistantSchedule: {} })
    const act = await world.wire.adapter!.call(peer, 'assistantHome.act', { version, action: 'wake-orchestrator', itemId: digestOf(item.id) })
    await passes()
    expect(sentTo(ORCH)).toEqual([])
    expect(pcFile('assistant', 'memory.json')).toEqual(memory)
    return { world, answers: [serve, act].map((answer) => (answer.ok ? 'done' : answer.error)), told: world.wire.told.slice(told) }
  }
  const both = (reason: string) => [expect.stringContaining(reason), expect.stringContaining(reason)]

  it('Read only', async () => {
    expect((await refused((world) => world.wire.setLevel('read'))).answers).toEqual(both(readOnlyRefusal('PC')))
  })

  it('Off', async () => {
    const { answers } = await refused((world) => world.wire.setLevel('off'))
    expect(answers).not.toContain('done')
  })

  it('an older version of the record: the Mac gets the one in force', async () => {
    const { answers, told } = await refused((world) => world.wire.come({ partner: MAC, home: MAC, on: true, version: 2 }))
    expect(answers).toEqual(both(OTHER_VERSION))
    expect(told[0]).toMatchObject({ home: MAC, version: 2 })
  })

  it('a newer one', async () => {
    expect((await refused(() => undefined, { version: 2 })).answers).toEqual(both(OTHER_VERSION))
  })

  it('a third Machine with Full access', async () => {
    expect((await refused(() => undefined, { as: LAPTOP })).answers).toEqual(both(NOT_THE_PAIR))
  })

  it('no pair any more', async () => {
    expect((await refused((world) => void world.wire.emit('unlinked', { id: MAC }))).answers).toEqual(both(NOT_THE_PAIR))
  })

  it('the Assistant turned off at the home', async () => {
    expect((await refused((world) => world.wire.come({ partner: MAC, home: MAC, on: false, version: 2 }), { version: 2 })).answers).toEqual(both(NOT_SERVED))
  })

  it('the access lowered, whatever the connection still lets pass', async () => {
    expect((await refused((world) => {
      world.wire.level = 'read'
      world.wire.emit('settings', {})
      world.wire.level = 'all'
      vi.spyOn(world.wire.settings, 'levelOf').mockReturnValue('read')
    })).answers).toEqual(both(NOT_SERVED))
  })
})

describe('the closed list of that Machine goes on by itself', () => {
  it('without the home: a Session continues once after the reset of the Limits, also when worfy started there again meanwhile', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    world.wire.drop()
    const reset = T0 + 2 * HOUR
    open(CANVAS, DOCS)
    refuse(CANVAS, reset)
    await passes()
    expect(sentTo(CANVAS)).toEqual([])
    vi.setSystemTime(reset + 5 * MIN)
    await until(() => expect(sentTo(CANVAS)).toHaveLength(1))
    await passes()
    expect(sentTo(CANVAS)).toEqual([expect.stringContaining(CONTINUE_SESSION_TEXT.slice(0, 20))])
    expect(pcJournal()).toEqual([expect.objectContaining({ action: 'continue-session', by: 'main', sessionId: CANVAS, outcome: 'done' })])

    world.pc.quit()
    await startPc(world.wire)
    open(CANVAS, DOCS)
    refuse(CANVAS, reset + 5 * HOUR)
    vi.setSystemTime(reset + 5 * HOUR + 5 * MIN)
    await until(() => expect(sentTo(CANVAS)).toHaveLength(2))
    expect(world.wire.online).toBe(false)
  })

  it('what it did not help with wakes the model of the home once, after they connect again', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    world.wire.drop()
    orchestratorStands(world)
    await until(() => expect(sentTo(ORCH)).toHaveLength(1))
    const item = orchestratorStands(world)
    await until(() => expect(pcJournal().map((line) => line.outcome)).toEqual(['done', 'escalated']))
    expect(world.mac.urgent()).toEqual([])

    world.wire.connect()
    const id = idOn(PC, digestOf(item.id))
    await until(() => expect(world.mac.urgent()).toEqual([expect.arrayContaining([id])]))
    // The same line is read again: by another read, over another connection, and after a restart of worfy at the home.
    world.pc.core.ingest({ source: 'ticket-waits', id: 'demo/1', revision: '1', projectId: DOCS, subject: { kind: 'ticket', id: 'demo/1', label: 'demo/1' }, kind: 'waits', text: 'Ticket demo/1 waits' })
    await until(() => expect(world.mac.items().map((each) => each.text)).toContain('Ticket demo/1 waits'))
    world.wire.drop()
    world.wire.connect()
    await passes()
    expect(world.mac.urgent()).toEqual([expect.arrayContaining([id])])
    world.mac.quit()
    const again = startMac(world.wire, world.mac.files)
    world.wire.onChanged()
    await passes()
    expect(again.items().map((each) => each.id)).toContain(id)
    expect(again.urgent()).toEqual([])
  })

  it('while they are connected, that line of its journal alone wakes the model of the home', async () => {
    const world = await pair()
    mode(world, 'ask')
    await connected(world)
    const item = orchestratorStands(world)
    await passes()
    expect(world.mac.urgent()).toEqual([])
    world.pc.list()!.escalate(item.id)
    await until(() => expect(world.mac.urgent()).toEqual([expect.arrayContaining([idOn(PC, digestOf(item.id))])]))
  })

  it('stops when the access is lowered to Read only and goes on when it is Full access again, without a restart', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    world.wire.setLevel('read')
    expect(world.pc.list()).toBeNull()
    orchestratorStands(world)
    await passes()
    expect([sentTo(ORCH), pcJournal()]).toEqual([[], []])
    world.wire.drop()
    world.wire.setLevel('all')
    await until(() => expect(sentTo(ORCH)).toEqual([WAKE_ORCHESTRATOR_TEXT]))
  })

  it('does not start before the home gave its duties, stops when the Assistant is turned off there, and waits for them anew after the pair', async () => {
    const world = await pair()
    expect(world.pc.list()).toBeNull()
    await connected(world)
    expect(pcFile('assistant', 'served.json')).toEqual({ home: MAC, version: 1 })
    await world.wire.come({ partner: MAC, home: MAC, on: false, version: 2 })
    expect(world.pc.list()).toBeNull()
    world.wire.emit('unlinked', { id: MAC })
    expect([world.pc.list(), pcFile('assistant', 'served.json')]).toEqual([null, null])
  })

  it('turned off and on again at the home, it waits for the duties sent since, also over a restart: the person may have lowered a mode meanwhile', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    await world.wire.come({ partner: MAC, home: MAC, on: false, version: 2 })
    world.wire.drop()
    mode(world, 'ask')
    await world.wire.come({ partner: MAC, home: MAC, on: true, version: 3 })
    expect(world.pc.list()).toBeNull()
    world.pc.quit()
    const again = await startPc(world.wire)
    orchestratorStands(world, again)
    await passes()
    expect([again.list(), sentTo(ORCH)]).toEqual([null, []])
    world.mac.state.record = { partner: PC, home: MAC, on: true, version: 3 }
    world.wire.connect()
    await until(() => expect(again.list()).not.toBeNull())
    await passes()
    expect([sentTo(ORCH), pcFile('assistant', 'served.json')]).toEqual([[], { home: MAC, version: 3 }])
  })
})

describe('an item the Assistant read is done', () => {
  const stopped = (revision: string) => ({ source: 'autopilot', id: 'run-1:stopped', revision, projectId: DOCS, subject: { kind: 'run', id: 'run-1', label: 'Autopilot · docs' }, kind: 'run-stopped', text: 'The Run stopped' }) as const
  const items = (world: World): AttentionItem[] => world.pc.core.items(DOCS).filter((item) => item.source === 'autopilot')

  it('closes on its Machine with the why, refuses no proposal of its duty, and opens again on a new event', async () => {
    const world = await pair()
    await connected(world)
    const own = world.pc.core.ingest(stopped('1'))!
    const id = idOn(PC, digestOf(own.id))
    const here = (): AttentionItem | undefined => world.mac.items().find((item) => item.id === id)
    await until(() => expect(here()).toBeDefined())
    // Shown to the person: a dismissed one would count as declined now.
    const counters = () => world.mac.duties.look(world.mac.items()).duties.find((duty) => duty.id === here()!.duty)!.counters
    expect(counters()).toMatchObject({ shown: 1, declined: 0 })
    await world.mac.partner.close(id, here()!.state, 'The Run was started again')
    expect(items(world)).toMatchObject([{ state: 'closed', closedBy: 'assistant', closedWhy: 'The Run was started again' }])
    await until(() => expect(here()).toMatchObject({ state: 'closed', closedWhy: 'The Run was started again' }))
    expect(counters()).toMatchObject({ shown: 1, declined: 0 })
    world.pc.core.ingest(stopped('2'))
    await until(() => expect(here()?.state).toBe('new'))
    expect(items(world)).toHaveLength(1)
  })

  it('is closed by its Machine alone when that one can check it itself, with a why and Full access alone', async () => {
    const world = await pair()
    mode(world, 'ask')
    await connected(world)
    const session = orchestratorStands(world)
    const run = world.pc.core.ingest(stopped('1'))!
    const mark = async (item: AttentionItem, over: Record<string, unknown> = { to: 'closed', why: 'Done' }): Promise<unknown> => {
      const answer = await world.wire.call('assistantHome.mark', { itemId: digestOf(item.id), from: item.state, ...over })
      return answer.ok ? answer.value : answer.error
    }
    expect(await mark(session)).toMatch(/closes an item of session itself/u)
    expect(await mark(run, { to: 'closed' })).toMatch(/why goes with closed/u)
    expect(await mark(run, { to: 'dismissed', why: 'Done' })).toMatch(/why goes with closed/u)
    world.wire.setLevel('read')
    expect(await mark(run)).toBe(readOnlyRefusal('PC'))
    expect([session, run].map((item) => world.pc.core.items(DOCS).find((each) => each.id === item.id)?.state)).toEqual([session.state, run.state])
  })

  it.each([
    ['is off', { home: MAC, on: false }],
    ['works on that Machine', { home: PC, on: true }],
  ])('is not closed for the pair while the Assistant %s; the person of the other Machine may still mark it', async (_what, record) => {
    const world = await pair()
    await connected(world)
    const run = world.pc.core.ingest(stopped('1'))!
    await world.wire.come({ partner: MAC, version: 2, ...record })
    const mark = { itemId: digestOf(run.id), from: run.state }
    expect(await world.wire.call('assistantHome.mark', { ...mark, to: 'closed', why: 'Done' })).toMatchObject({ ok: false, error: expect.stringContaining(NOT_SERVED) })
    expect(items(world)).toMatchObject([{ state: run.state }])
    expect(await world.wire.call('assistantHome.mark', { ...mark, to: 'dismissed' })).toEqual({ ok: true, value: { state: 'dismissed' } })
  })
})

describe('the duties of the home', () => {
  const proposal = { id: 'p-1', title: 'Look at docs', why: 'It waits', item: null, prepare: null, createdAt: T0, updatedAt: T0 }
  const commitment = { id: 'c-1', text: 'Tell of the build', due: null, at: T0 }

  it('are in force on the other Machine at once, in place of its own; its proposals and commitments stay', async () => {
    pcPut({ duties: { 'work-stalled': { thresholdMinutes: 90, enabled: false, counters: { shown: 1, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }, streak: 0 } }, rules: [], items: {}, proposals: [proposal], commitments: [commitment] }, 'assistant', 'memory.json')
    pcPut({ assistantSchedule: { checks: { slack: { enabled: true, intervalMinutes: 5 } } } }, 'app-settings.json')
    const world = await pair()
    expect(world.pc.duties.thresholdMs('work-stalled')).toBe(90 * MIN)
    const heard = vi.fn()
    world.pc.duties.onChange(heard)
    world.mac.state.schedule = scheduleInForce({ assistantSchedule: { workHours: WORK, checks: { 'main-ci': { enabled: true } } } })
    await connected(world)
    expect([world.pc.duties.thresholdMs('work-stalled'), world.pc.duties.enabled('work-stalled')]).toEqual([15 * MIN, true])
    expect(heard).toHaveBeenCalled()
    expect(world.pc.settings.get().assistantSchedule).toEqual({ workHours: WORK, checks: { ...ASSISTANT_CHECK_DEFAULTS, 'main-ci': { ...ASSISTANT_CHECK_DEFAULTS['main-ci'], enabled: true } } })

    world.mac.duties.configure('work-stalled', { thresholdMinutes: 40 })
    await until(() => expect(world.pc.duties.thresholdMs('work-stalled')).toBe(40 * MIN))
    expect(pcFile('assistant', 'memory.json')).toMatchObject({ duties: { 'work-stalled': { thresholdMinutes: 40 } }, proposals: [proposal], commitments: [commitment] })
  })

  // worfy-assistant-home ticket 05: a Project no Linked machine sees.
  it('leave in force on the other Machine what is of its Demo project, which the home never sees', async () => {
    const counters = { shown: 1, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }
    const rule = { id: 'rule-demo', duty: 'work-stalled', projectId: DEMO, source: 'autopilot', kind: 'run-stopped', text: 'Do not show it in demo', createdAt: T0, from: 'x' }
    // Of one that was removed from the list since: nobody knows whether the home saw it.
    const removed = { ...rule, id: 'rule-removed', projectId: 'gone-3c4d5e6f', text: 'Do not show it there' }
    // Chosen for the Demo project alone, and for it and another one.
    pcPut({ duties: { 'work-stalled': { projects: [DEMO], counters, streak: 0 }, 'waits-for-user': { projects: [DOCS, DEMO], counters, streak: 0 } }, rules: [rule, removed], items: {} }, 'assistant', 'memory.json')
    const world = await pair()
    // As the home has them after a move from here: the first off, for it was sent as none of its Projects.
    world.mac.duties.configure('work-stalled', { enabled: false })
    world.mac.duties.configure('waits-for-user', { projects: [idOn(PC, DOCS)] })
    await connected(world)
    await until(() => expect(world.pc.duties.shared()).toMatchObject({ duties: { 'work-stalled': { projects: [DEMO] }, 'waits-for-user': { projects: [DOCS, DEMO] } }, rules: [rule, removed] }))
    expect(world.pc.duties.enabled('work-stalled')).toBe(true)
    // It does not take the place of what the home chose for a Project both see.
    world.mac.duties.configure('work-stalled', { enabled: true, projects: [idOn(PC, DOCS)] })
    await until(() => expect(world.pc.duties.shared().duties['work-stalled']).toMatchObject({ projects: [DOCS, DEMO], enabled: true }))
    expect(JSON.stringify(world.wire.served())).not.toContain('demo')
  })

  it('go with what is of the other Machine alone: no item of the home, whose id may hold the text of a source', async () => {
    const world = await pair()
    mode(world, 'ask')
    const own = world.mac.own.ingest({ source: 'autopilot', id: 'a private text:stopped', revision: '1', projectId: SHOP, at: T0, subject: { kind: 'run', id: 'run-1', label: 'a private text' }, kind: 'run-stopped', text: 'a private text' })!
    await connected(world)
    const there = orchestratorStands(world)
    await until(() => expect(world.mac.items().map((item) => item.id)).toEqual(expect.arrayContaining([own.id, idOn(PC, digestOf(there.id))])))
    world.mac.duties.look(world.mac.items().map((item) => ({ ...item, duty: 'work-stalled' })))
    await until(() => expect(Object.keys(world.wire.served().at(-1)!.duties.items)).toContain(idOn(PC, digestOf(there.id))))
    await until(() => expect(Object.keys(pcFile<{ items: object }>('assistant', 'memory.json')!.items)).toContain(there.id))
    expect(Object.keys(world.mac.duties.shared().items)).toContain(own.id)
    expect(JSON.stringify(world.wire.served())).not.toContain(own.id)
  })

  it('a duty chosen for the Projects of the home alone covers none on the other Machine; one for its Project covers it', async () => {
    const world = await pair()
    mode(world, 'self')
    world.mac.duties.configure('work-stalled', { projects: [SHOP] })
    await connected(world)
    const item = orchestratorStands(world)
    expect(await world.mac.act('wake-orchestrator', item)).toMatchObject({ ok: false, reason: 'no-item' })
    await passes()
    expect(sentTo(ORCH)).toEqual([])
    world.mac.duties.configure('work-stalled', { projects: [SHOP, idOn(PC, DOCS)] })
    await until(() => expect(sentTo(ORCH)).toEqual([WAKE_ORCHESTRATOR_TEXT]))
  })
})

describe('the Assistant moves to the other Machine', () => {
  it('and starts there with the closed list and its escalation, in place of the one for the pair', async () => {
    const world = await pair()
    mode(world, 'self')
    await connected(world)
    const forPair = world.pc.list()
    world.mac.state.record = { partner: PC, home: PC, on: true, version: 2 }
    await world.wire.come({ partner: MAC, home: PC, on: true, version: 2 })
    expect(world.pc.list()).not.toBeNull()
    expect(world.pc.list()).not.toBe(forPair)
    expect(pcFile('assistant', 'served.json')).toBeNull()
    orchestratorStands(world)
    await until(() => expect(sentTo(ORCH)).toHaveLength(1))
    orchestratorStands(world)
    await until(() => expect(pcJournal().at(-1)?.outcome).toBe('escalated'))
    // Its own model, here.
    await until(() => expect(pc.wakes).toContain('urgent'))
    // The Mac may ask nothing here any more.
    expect(await world.wire.call('assistantHome.act', { version: 2, action: 'wake-orchestrator', itemId: digestOf(world.pc.itemOf(ORCH).id) })).toMatchObject({ ok: false, error: expect.stringContaining(NOT_SERVED) })
  })

  it('and back: the closed list for the pair waits for the duties of the home', async () => {
    const world = await pair()
    await connected(world)
    await world.wire.come({ partner: MAC, home: PC, on: true, version: 2 })
    world.pc.home.handOver()
    expect(world.pc.list()).toBeNull()
    world.mac.state.record = { partner: PC, home: MAC, on: true, version: 3 }
    world.mac.serve.look()
    await until(() => expect(world.pc.list()).not.toBeNull())
  })
})
