// The home of a pair with one Assistant and the Projects of the other Machine, in the app's own wiring (worfy-assistant-home
// ticket 04; ADR-0129, point 7): its duties go to the other Machine, an item that Machine's closed list did not help with
// wakes the model here, and worfy-app has actions done there. worfy starts in the order of src/main/index.ts over a
// temporary data folder, with fresh modules, as a new process.
//
// The link stands in: a list of Linked machines and the answers of the PC. So does the Session of the model; no Claude Code
// starts. What the PC does with the calls is test/contract/assistant-home-acts.test.ts.
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { ServeInput } from '../../src/shared/ipc/assistant-home-acts'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import type { AssistantWake } from '../../src/main/assistant/wake/planner'
import type { McpToolResult } from '../../src/main/vendors/mcp'
import { removeTestTree } from '../remove'

const pc = vi.hoisted(() => ({
  machine: { online: false, epoch: 0, sharing: 'yes', readOnly: false },
  link: undefined as unknown,
  calls: undefined as unknown,
  asked: [] as { machine: string; channel: string; input: unknown }[],
  items: [] as unknown[],
  journal: [] as unknown[],
  refusesServe: false,
  /** The items the model woke for, urgent wakes alone. */
  urgent: [] as string[][],
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined, getPreferredSystemLanguages: () => ['en'] },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {
    static isSupported = () => false
  },
}))
vi.mock('../../src/main/link/service', async (original) => ({ ...(await original<object>()), appLinkService: () => pc.link, onAppLinkStart: () => () => undefined }))
vi.mock('../../src/main/link/remote-calls', async (original) => ({
  ...(await original<object>()),
  appRemoteCalls: () => pc.calls,
  callOn: (machine: string, channel: string, input: unknown): Promise<IpcResult<unknown>> => {
    pc.asked.push({ machine, channel, input: structuredClone(input) })
    const { itemId, to } = (input ?? {}) as { itemId?: string; to?: string }
    const line = { at: NOON, action: 'wake-orchestrator', by: 'assistant', item: itemId, duty: 'work-stalled', projectId: DOCS, itemKind: 'waiting', itemText: null, mode: 'self', sessionId: 'orch-1', outcome: 'done', text: 'the text of its main' }
    const answers: Record<string, unknown> = {
      'assistantHome.items': { readAt: Date.now(), projects: [{ id: DOCS, name: 'docs' }], items: pc.items, rules: [], journal: pc.journal },
      'assistantHome.serve': { version: 1 },
      'assistantHome.act': { ok: true, line },
      'assistantHome.mark': { state: to },
    }
    if (channel === 'assistantHome.serve' && pc.refusesServe) return Promise.resolve({ ok: false, error: `${channel} failed: not now` })
    return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `${channel}: no answer in this test` })
  },
}))
vi.mock('../../src/main/agent/limits', async (original) => {
  const limits = { snapshot: () => ({ windows: {} }), windowsOf: () => null, subscribe: () => () => undefined }
  return { ...(await original<object>()), appLimits: () => limits, appAccountLimits: () => ({ subscribe: () => () => undefined, of: () => limits, forAccounts: () => limits }) }
})
vi.mock('../../src/main/workflow/waits-notify', async (original) => ({ ...(await original<object>()), followWorkflows: () => () => undefined }))
vi.mock('../../src/main/assistant/intro/app', () => ({ appAssistantIntro: () => ({ owe: () => undefined, started: () => Promise.resolve(), arrived: () => undefined, offer: () => ({ card: false, notice: false }) }) }))
vi.mock('../../src/main/assistant/session/runner', async (original) => ({
  ...(await original<object>()),
  AssistantSessions: class {
    // It answers at once: a wake without an answer counts as not told and comes again.
    wake(wake: AssistantWake): Promise<unknown> {
      if (wake.reason === 'urgent') pc.urgent.push(wake.items.map((item) => item.id))
      return Promise.resolve({ outcome: 'answered', text: '', trouble: null })
    }
    stop(): void {}
  },
}))
// The server as worfy describes it, with its tools to call.
vi.mock('../../src/main/vendors/claude/mcp', async (original) => ({ ...(await original<object>()), claudeMcpServer: (server: unknown) => Promise.resolve(server) }))

const [MAC, PC] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const DOCS = 'docs-9a8b7c6d'
const FAR = `${PC}/${DOCS}`
const MIN = 60_000
/** A Tuesday at noon of this computer's own time: inside the work hours of the settings, whatever the time zone. */
const NOON = new Date(2026, 10, 24, 12).getTime()

let data: string
const stops: (() => void)[] = []
const quit = (): void => {
  for (const stop of stops.splice(0).reverse()) stop()
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  data = mkdtempSync(join(tmpdir(), 'worfy-assistant-serve-'))
  vi.stubEnv('WORFY_DATA_DIR', data)
  mkdirSync(join(data, 'assistant'))
  writeFileSync(join(data, 'assistant', 'home.json'), JSON.stringify({ partner: PC, home: MAC, on: true, version: 1 }))
  writeFileSync(join(data, 'app-settings.json'), JSON.stringify({ assistant: { on: true } }))
  Object.assign(pc, { machine: { online: false, epoch: 0, sharing: 'yes', readOnly: false }, asked: [], items: [], journal: [], urgent: [], refusesServe: false })
  pc.calls = Object.assign(new EventEmitter(), { machines: () => [{ id: PC, ...pc.machine }] })
  pc.link = Object.assign(new EventEmitter(), {
    machine: { id: MAC, name: 'Mac' },
    settings: { levelOf: () => 'all' },
    linkedMachines: () => [{ id: PC, name: 'PC' }],
    linkedComputers: () => [{ id: PC, name: 'PC' }],
    isLinked: () => true,
    accepts: () => pc.machine.online,
    registerMessage: (message: { name: string }, take: typeof hears) => void (message.name === 'assistant-home' && (hears = take)),
    // The PC takes the record and says so.
    sendMessage: (_id: string, _message: unknown, { record }: { record: HomeRecord }) => void hears({ record: { ...record, partner: MAC } }, { machineId: PC }),
  })
})
let hears: (payload: { record: HomeRecord }, from: { machineId: string }) => unknown = () => undefined
afterEach(() => {
  quit()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  removeTestTree(data)
})

async function until(check: () => void): Promise<void> {
  for (let step = 0; ; step += 1) {
    try {
      return check()
    } catch (error) {
      if (step === 30) throw error
    }
    await passes()
  }
}
const passes = async (ms = 5_000): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms)
  await new Promise((done) => setImmediate(done))
}
/** The connection to the PC, or its access, is another one now. */
const now = (machine: Partial<typeof pc.machine>): void => {
  Object.assign(pc.machine, machine)
  ;(pc.calls as EventEmitter).emit('changed')
  if (pc.machine.online) (pc.link as EventEmitter).emit('hello', { id: PC })
}
const served = (): ServeInput[] => pc.asked.flatMap((each) => (each.channel === 'assistantHome.serve' ? [each.input as ServeInput] : []))

async function start() {
  vi.resetModules()
  const [{ startAssistantHome }, { startAttentionCore }, { startAssistantWindow }, { startPairServing }, { startAssistantSwitch }, { appDuties }, { appSettingsStore }, { worfyAppForSession }] = await Promise.all([
    import('../../src/main/assistant/home/app'),
    import('../../src/main/assistant/core/app'),
    import('../../src/main/assistant/window/app'),
    import('../../src/main/assistant/home/serve-app'),
    import('../../src/main/assistant/session/switch'),
    import('../../src/main/assistant/duties/app'),
    import('../../src/main/settings/store'),
    import('../../src/main/mcp/app-server'),
  ])
  const power = { on: () => undefined, removeListener: () => undefined }
  stops.push(startAssistantHome(), startAttentionCore(), startAssistantWindow(), startPairServing(power), startAssistantSwitch(power))
  return {
    duties: appDuties(),
    settings: appSettingsStore(),
    /** The tools of the model's Session, with worfy's own parts behind them. */
    tools: async () => {
      const { server } = (await worfyAppForSession({ sessionId: 'assistant' })) as unknown as { server: { tools: { name: string; call(args: unknown): Promise<McpToolResult> }[] } }
      return async (name: string, args: unknown): Promise<Record<string, unknown>> => {
        const answer = await server.tools.find((tool) => tool.name === name)!.call(args)
        const [first] = answer.content
        expect(answer.isError, JSON.stringify(first)).toBeFalsy()
        return JSON.parse((first as { text: string }).text) as Record<string, unknown>
      }
    },
  }
}

const item = (id: string, over: Partial<AttentionItem> = {}): AttentionItem => ({
  id,
  source: 'session',
  projectId: DOCS,
  subject: { kind: 'session', id: 'orch-1', label: 'docs' },
  kind: 'waiting',
  text: 'Waits for you since the end of its turn',
  startedAt: NOON - 60 * MIN,
  updatedAt: NOON - 60 * MIN,
  revision: 'r',
  state: 'new',
  duty: 'work-stalled',
  events: 1,
  ...over,
})
const escalated = (id: string, at: number): ActionJournalLine => ({ at, action: 'wake-orchestrator', by: 'main', item: id, duty: 'work-stalled', projectId: DOCS, itemKind: 'waiting', itemText: null, mode: null, sessionId: 'orch-1', outcome: 'escalated' })

it('its duties and the checks in force go to the other Machine when they connect, and after each change of them, once each', async () => {
  const mac = await start()
  await passes()
  expect(served()).toEqual([])
  now({ online: true, epoch: 1 })
  await until(() => expect(served()).toHaveLength(1))
  expect(served()[0]).toMatchObject({ version: 1, assistantSchedule: { checks: { slack: { enabled: false }, jira: { enabled: false }, 'main-ci': { enabled: false } } } })
  await passes(5 * MIN)
  expect(served()).toHaveLength(1)

  mac.duties.configure('work-stalled', { modes: { 'wake-orchestrator': 'self' } })
  await until(() => expect(served()).toHaveLength(2))
  expect(served()[1]!.duties.duties['work-stalled']).toMatchObject({ modes: { 'wake-orchestrator': 'self' } })
  mac.settings.set({ assistantSchedule: { checks: { slack: { enabled: true } } } })
  await until(() => expect(served()).toHaveLength(3))
  expect(served()[2]!.assistantSchedule.checks?.slack).toMatchObject({ enabled: true, intervalMinutes: 10 })
  // Another connection: the other Machine may have started anew.
  now({ online: false })
  now({ online: true, epoch: 2 })
  await until(() => expect(served()).toHaveLength(4))
})

it('what is of the Demo project of this Machine does not go with them (ticket 05)', async () => {
  const DEMO = 'demo-5e6f7a8b'
  mkdirSync(join(data, 'demo'))
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: DEMO, name: 'demo', path: join(data, 'demo'), localOnly: true }], activeId: DEMO }))
  const mac = await start()
  mac.duties.configure('work-stalled', { projects: [DEMO] })
  now({ online: true, epoch: 1 })
  await until(() => expect(served()).toHaveLength(1))
  expect(served()[0]!.duties.duties['work-stalled']).toMatchObject({ enabled: false })
  expect(JSON.stringify(served())).not.toContain(DEMO)
})

it('they go only with Full access, as soon as it is given, and again after a refusal', async () => {
  await start()
  now({ online: true, epoch: 1, readOnly: true })
  now({ sharing: 'no', readOnly: false })
  await passes(3 * MIN)
  expect(served()).toEqual([])
  pc.refusesServe = true
  now({ sharing: 'yes', epoch: 2 })
  await until(() => expect(served()).toHaveLength(1))
  pc.refusesServe = false
  await until(() => expect(served()).toHaveLength(2))
  await passes(5 * MIN)
  expect(served()).toHaveLength(2)
})

it('an item the closed list there did not help with wakes the model here once: not for what was so before the pair, nor again after a restart', async () => {
  Object.assign(pc, { items: [item('d1'), item('d2')], journal: [escalated('d1', NOON - 10 * MIN)] })
  await start()
  now({ online: true, epoch: 1 })
  await until(() => expect(pc.asked.map((each) => each.channel)).toContain('assistantHome.items'))
  await passes(3 * MIN)
  expect(pc.urgent).toEqual([])
  // Its clock may be behind: a line of an earlier time than the last one counts too.
  pc.journal = [...pc.journal, escalated('d2', NOON - 20 * MIN)]
  now({ online: false })
  now({ online: true, epoch: 2 })
  await until(() => expect(pc.urgent).toEqual([expect.arrayContaining([`${PC}/d2`])]))
  now({ online: false })
  now({ online: true, epoch: 3 })
  await passes(3 * MIN)
  quit()
  await start()
  await passes(3 * MIN)
  expect(pc.urgent).toHaveLength(1)
})

it("worfy-app has the closed list of the other Machine act, and its item closed there, by that Machine's names", async () => {
  Object.assign(pc, { items: [item('d1'), item('d2', { source: 'autopilot', subject: { kind: 'run', id: 'run-1', label: 'Autopilot · docs' }, kind: 'run-stopped', text: 'The Run stopped' })] })
  const mac = await start()
  mac.duties.configure('work-stalled', { modes: { 'wake-orchestrator': 'self' } })
  now({ online: true, epoch: 1 })
  const call = await mac.tools()
  await until(() => expect(served()).toHaveLength(1))
  await passes()
  expect(await call('projects_list', {})).toMatchObject({ machines: [{ thisMachine: true }, { name: 'PC', sharesAssistant: true, access: 'full', projects: [{ id: FAR }] }] })
  const { items } = (await call('items_list', {})) as { items: { id: string; source: string; machine: string }[] }
  expect(items.map((each) => [each.source, each.machine]).sort()).toEqual([['autopilot', 'PC'], ['session', 'PC']])
  const idOf = (source: string): string => items.find((each) => each.source === source)!.id
  expect(await call('action_run', { item: idOf('session'), action: 'wake-orchestrator' })).toMatchObject({ done: 'the text of its main' })
  expect(await call('item_close', { id: idOf('autopilot'), why: 'The Run was started again' })).toMatchObject({ machine: 'PC' })
  const asked = pc.asked.filter((each) => ['assistantHome.act', 'assistantHome.mark'].includes(each.channel))
  expect(asked).toEqual([
    { machine: PC, channel: 'assistantHome.act', input: { version: 1, action: 'wake-orchestrator', itemId: 'd1' } },
    { machine: PC, channel: 'assistantHome.mark', input: { itemId: 'd2', from: 'new', to: 'closed', why: 'The Run was started again' } },
  ])
})
