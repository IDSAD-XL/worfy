// The closed list as the app wires it (startClosedList of src/main/assistant/actions/app.ts) and the pause of a Project
// (worfy-polish ticket 183): the pause is the real Project store's, over a data folder of the test, and its lift has
// main's own pass look again at once. The attention core, the duties, the Sessions and the Limits stand in; what the
// closed list refuses and sends is test/unit/assistant-closed-list.test.ts.
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { WAKE_ORCHESTRATOR_TEXT, wakeOrchestratorText } from '../../src/shared/assistant/actions'
import type { ShownItem } from '../../src/shared/assistant/duties'
import type { LimitWindow } from '../../src/shared/agent/limits'
import type { LimitsByAccount } from '../../src/main/agent/limits'
import { writeProjectVendorAccounts } from '../../src/main/projects/settings'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const PROJECT = 'demo-00000183'
const ORCH = 'orch-1'

const stand = vi.hoisted(() => ({
  shown: [] as unknown[],
  sent: [] as string[],
  looks: 0,
  /** The Project whose items cannot be read (worfy-polish ticket 519). */
  unreadable: null as string | null,
  /** The observers of the Sessions' events, and the account the Session runs under. */
  sinks: [] as ((sessionId: string, event: unknown) => void)[],
  account: null as { account: string } | null,
  /** The Vendor of every Session, and the model its next turn runs on. */
  vendor: 'claude',
  model: null as string | null,
  /** What the duties read a Session's Limits wait with (Duties.useWaits). */
  waitOf: null as ((sessionId: string) => unknown) | null,
  /** The text of a wake the duties propose. */
  wakeText: undefined as ((sessionId: string) => string) | undefined,
  /** The folder every Session runs in. */
  cwd: '/nowhere',
}))
vi.mock('../../src/main/assistant/core/app', () => ({
  appAttentionCore: () => ({
    items: (scope: string | null) => {
      if (scope !== null && scope === stand.unreadable) throw new Error('EACCES: permission denied')
      return []
    },
    subscribe: () => () => undefined,
  }),
}))
vi.mock('../../src/main/assistant/duties/app', () => ({
  appDuties: () => ({
    look: () => {
      stand.looks += 1
      return { shown: stand.shown }
    },
    useWaits: (waitOf: typeof stand.waitOf, wakeText?: (sessionId: string) => string) => void Object.assign(stand, { waitOf, wakeText }),
  }),
}))
vi.mock('../../src/main/agent/limits', async (original) => ({
  ...(await original<object>()),
  appLimits: () => ({ snapshot: () => ({ windows: [], retryAt: null, updatedAt: null }), subscribe: () => () => undefined }),
}))
vi.mock('../../src/main/agent/app-orchestrators', () => ({ sharedOrchestratorContinue: () => ({ sessionOf: () => ORCH, wait: () => null }) }))
vi.mock('../../src/main/agent/app-registry', () => ({
  sharedRegistry: () => ({
    observe: (sink: (sessionId: string, event: unknown) => void) => (stand.sinks.push(sink), () => undefined),
    vendorOf: () => stand.vendor,
    get: (id: string) => {
      if (id === PROJECT) throw new Error(`no Session ${id}`)
      return { account: stand.account, model: stand.model, info: () => ({ cwd: stand.cwd }), state: 'idle', unattended: false, backgroundTasks: () => [], send: (text: string) => (stand.sent.push(text), 'sent'), queued: () => ({ items: [], paused: false }), removeQueued: () => false, notice: () => undefined }
    },
  }),
}))

const ITEM = {
  item: { id: 'item-1', projectId: PROJECT, kind: 'session-waits', text: 'The Orchestrator is idle', subject: { kind: 'session', id: ORCH } },
  duty: 'work-stalled',
  proposals: [{ action: 'wake-orchestrator', mode: 'self', text: WAKE_ORCHESTRATOR_TEXT }],
} as unknown as ShownItem

let scratch: string
const scratches: string[] = []
let stop: (() => void) | null = null

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worfy-closed-list-app-'))
  scratches.push(scratch)
  const data = join(scratch, 'data')
  mkdirSync(join(scratch, 'repo'))
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: join(scratch, 'repo') }], activeId: PROJECT }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  stand.shown = [ITEM]
  stand.sent = []
  stand.looks = 0
  stand.unreadable = null
  stand.sinks = []
  stand.account = null
  stand.vendor = 'claude'
  stand.model = null
  stand.cwd = '/nowhere'
})

afterEach(() => {
  stop?.()
  stop = null
  vi.unstubAllEnvs()
})

// The Limits and the Project store are one per process and write into the data folder of the first test to the end: a
// folder removed after its test would be made again.
afterAll(() => {
  for (const folder of scratches.splice(0)) removeTestTree(folder)
})

describe('the closed list of the app and the pause of a Project', () => {
  it('a paused Project gets no wake from main; the lift of the pause looks again at once, and the Orchestrator is woken', async () => {
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { projectStore } = await import('../../src/main/projects/store')
    projectStore().setPaused(PROJECT, true)
    stop = startClosedList({ power: { on: () => undefined } as never })
    const request = { action: 'wake-orchestrator', itemId: 'item-1', by: 'main' } as const
    expect(appClosedList()?.check(request)).toBe('paused')
    expect(appClosedList()?.check({ ...request, by: 'user' })).toBeNull()

    const before = stand.looks
    projectStore().setPaused(PROJECT, false)
    // Sooner than the pass of each minute (AUTO_LOOK_MS).
    await vi.waitFor(() => expect(stand.looks).toBeGreaterThan(before), { timeout: ms(5000), interval: 20 })
    expect(stand.sent).toEqual([WAKE_ORCHESTRATOR_TEXT])
  })
})

describe('the closed list of the app and the duties', () => {
  it('a Project whose items cannot be read stops neither an action nor the pass of main (worfy-polish ticket 519)', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stand.unreadable = PROJECT
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    stop = startClosedList({ power: { on: () => undefined } as never })
    expect(appClosedList()?.check({ action: 'wake-orchestrator', itemId: 'item-1', by: 'user' })).toBeNull()
    expect(warned.mock.calls.filter(([message]) => String(message).includes(`the items of ${PROJECT} could not be read`))).toHaveLength(1)
    warned.mockRestore()
  })

  it("the duties read the app's Limits waits while it runs, and none after its stop (worfy-polish ticket 425)", async () => {
    const { appLimitsWaits, startClosedList } = await import('../../src/main/assistant/actions/app')
    stop = startClosedList({ power: { on: () => undefined } as never })
    const wait = { sessionId: 'canvas-1', window: null, rateLimited: true as const, since: 1, until: 2 }
    vi.spyOn(appLimitsWaits()!, 'wait').mockImplementation((id) => (id === 'canvas-1' ? wait : null))
    expect(stand.waitOf?.('canvas-1')).toBe(wait)
    expect(stand.waitOf?.('other')).toBeNull()
    stop!()
    stop = null
    expect(stand.waitOf).toBeNull()
  })
})

describe('the Limits waits of the app', () => {
  it('go by the account the Session runs under, whatever its Project names (worfy-polish ticket 583)', async () => {
    const WORK = 'work0000example'
    stand.account = { account: WORK }
    const { appLimitsWaits, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const reset = Math.floor(Date.now() / 1000) + 3 * 3600
    appAccountLimits().of(WORK).record([{ window: 'five_hour', state: { utilization: 1, resetsAt: reset, status: 'rejected', receivedAt: Date.now(), source: 'sdk' } }])
    stop = startClosedList({ power: { on: () => undefined } as never })
    for (const sink of stand.sinks) sink('canvas-1', { type: 'result', isError: true, interrupted: false, error: "You've hit your limit", text: null })
    expect(appLimitsWaits()?.wait('canvas-1')).toMatchObject({ window: 'five_hour', until: reset * 1000 + 2 * 60_000 })
    appLimitsWaits()?.resume('canvas-1')
    appAccountLimits().stop()
  })

  it('of a Session on Codex go by no window of Claude: a try in 30 minutes (worfy-polish ticket 603)', async () => {
    stand.vendor = 'codex'
    const { appLimitsWaits, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const refused = { utilization: 1, resetsAt: Math.floor(Date.now() / 1000) + 3 * 3600, status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    // A Session of another Vendor is followed with the first Claude account.
    appAccountLimits().of(null).record([{ window: 'five_hour', state: refused }])
    try {
      stop = startClosedList({ power: { on: () => undefined } as never })
      const id = `codex-${randomUUID()}`
      for (const sink of stand.sinks) sink(id, { type: 'result', isError: true, interrupted: false, error: "You've hit your usage limit", text: null })
      expect(appLimitsWaits()?.wait(id)).toMatchObject({ window: null })
      appLimitsWaits()?.resume(id)
    } finally {
      appAccountLimits().of(null).record([{ window: 'five_hour', state: { ...refused, utilization: 0, status: 'allowed', receivedAt: Date.now() + 1 } }])
      appAccountLimits().stop()
    }
  })
})

describe('the Limits a wake of the Orchestrator goes by', () => {
  it('are those of the account it runs under, whatever its Project names (worfy-polish ticket 603)', async () => {
    // The Limits outlive a repeat of this test: accounts of its own, and the first account free again at its end.
    const run = randomUUID()
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const refused = { utilization: 1, resetsAt: Math.floor(Date.now() / 1000) + 3 * 3600, status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    const request = { action: 'wake-orchestrator', itemId: 'item-1', by: 'user' } as const
    stop = startClosedList({ power: { on: () => undefined } as never })
    appAccountLimits().of(`old-${run}`).record([{ window: 'five_hour', state: refused }])
    // The Project names the first account, whose Limits are free.
    expect(appClosedList()?.check(request)).toBeNull()
    stand.account = { account: `old-${run}` }
    expect(appClosedList()?.check(request)).toBe('limits')
    // And the other way round: the account it runs under is free, that of the Project is used up.
    appAccountLimits().of(null).record([{ window: 'five_hour', state: refused }])
    stand.account = { account: `new-${run}` }
    expect(appClosedList()?.check(request)).toBeNull()
    appAccountLimits().of(null).record([{ window: 'five_hour', state: { ...refused, utilization: 0, status: 'allowed', receivedAt: Date.now() + 1 } }])
    appAccountLimits().stop()
  })

  // worfy-polish ticket 610.
  const REQUEST = { action: 'wake-orchestrator', itemId: 'item-1', by: 'main' } as const
  const inHours = (hours: number): number => Math.floor(Date.now() / 1000) + hours * 3600
  /** An Orchestrator under an account of its own, on `vendor` and `model`: what holds its wake, over the Limits `known` records. */
  async function heldBy(vendor: 'claude' | 'codex', model: string | null, known: (limits: LimitsByAccount, account: string) => void) {
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const account = `own-${randomUUID()}`
    Object.assign(stand, { vendor, model, account: { account } })
    known(appAccountLimits(), account)
    stop = startClosedList({ power: { on: () => undefined } as never })
    const answer = appClosedList()?.check(REQUEST)
    appAccountLimits().stop()
    return answer
  }

  it.each<[string, string | null, string | null]>([
    ['the week of Opus, on Sonnet', 'claude-sonnet-5-5', null],
    ['the week of Opus, on Opus', 'claude-opus-5-6', 'limits'],
    ['the week of Opus, on a model nobody knows yet', null, 'limits'],
  ])('%s: used up, it holds only who uses it', async (_what, model, refusal) => {
    const state = { utilization: 1, resetsAt: inHours(72), status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    expect(await heldBy('claude', model, (limits, account) => limits.of(account).record([{ window: 'seven_day_opus', state }]))).toBe(refusal)
  })

  it.each<['claude' | 'codex', string]>([
    ['claude', 'claude-sonnet-5-5'],
    ['codex', 'gpt-example'],
  ])('the week of Opus, used up, an Orchestrator on %s is told of it only when its Subagents may be on Opus, and the proposal shows that text', async (vendor, model) => {
    const { appClosedList } = await import('../../src/main/assistant/actions/app')
    const resetsAt = inHours(72)
    const state = { utilization: 1, resetsAt, status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    expect(await heldBy(vendor, model, (limits, account) => limits.of(account).record([{ window: 'seven_day_opus', state }]))).toBeNull()
    expect(stand.wakeText?.(ORCH)).toBe(vendor === 'claude' ? wakeOrchestratorText([{ model: 'Opus', until: resetsAt * 1000 }]) : WAKE_ORCHESTRATOR_TEXT)
    const proposed = stand.wakeText?.(ORCH)
    expect(appClosedList()?.act(REQUEST).ok).toBe(true)
    expect(stand.sent).toEqual([proposed])
    expect(appClosedList()?.check(REQUEST)).toBe(vendor === 'claude' ? 'limits' : null)
  })

  it('a Session on Codex that records no account goes by the Codex account its Project names, not by the Claude one', async () => {
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const { projectStore } = await import('../../src/main/projects/store')
    const run = randomUUID()
    const [cwd, data] = [join(scratch, 'repo'), join(scratch, 'data', PROJECT)]
    writeProjectVendorAccounts(data, { claude: `claude-${run}`, codex: `codex-${run}` })
    Object.assign(stand, { vendor: 'codex', model: 'gpt-example', cwd })
    // The store is one per process and keeps the data folder of the first test that asked for it.
    const list = vi.spyOn(projectStore(), 'list').mockReturnValue([{ id: PROJECT, name: 'repo', path: cwd }])
    const dataDir = vi.spyOn(projectStore(), 'dataDir').mockReturnValue(data)
    onTestFinished(() => (list.mockRestore(), dataDir.mockRestore()))
    appAccountLimits().of(`claude-${run}`).setWindows('codex', [codex(1, inHours(1))])
    appAccountLimits().of(`codex-${run}`).setWindows('codex', [codex(100, inHours(1))])
    stop = startClosedList({ power: { on: () => undefined } as never })
    expect(appClosedList()?.check(REQUEST)).toBe('limits')
    appAccountLimits().of(`codex-${run}`).setWindows('codex', [codex(1, inHours(1))])
    expect(appClosedList()?.check(REQUEST)).toBeNull()
    appAccountLimits().stop()
  })

  it('the week of every model holds an Orchestrator on Sonnet as before', async () => {
    const state = { utilization: 1, resetsAt: inHours(72), status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    expect(await heldBy('claude', 'claude-sonnet-5-5', (limits, account) => limits.of(account).record([{ window: 'seven_day', state }]))).toBe('limits')
  })

  const codex = (usedPercent: number, resetsAt: number | null, receivedAt = Date.now()): LimitWindow => ({ vendor: 'codex', id: 'primary', label: '5h', usedPercent, windowMinutes: 300, resetsAt, state: usedPercent >= 100 ? 'reached' : 'ok', receivedAt, source: 'read' })
  it.each<[string, LimitWindow[] | null, string | null]>([
    ['nothing is known of', null, null],
    ['have room', [codex(99, inHours(1))], null],
    ['are used up', [codex(100, inHours(1))], 'limits'],
    ['were used up until a reset that has passed', [codex(100, inHours(-1))], null],
    ['are used up with no reset time, for an hour after worfy heard of it', [codex(100, null, Date.now() - 59 * 60_000)], 'limits'],
    ['are used up with no reset time, later than that', [codex(100, null, Date.now() - 61 * 60_000)], null],
  ])('an Orchestrator on Codex goes by the windows of its own account, which %s; those of Claude are used up', async (_what, windows, refusal) => {
    const state = { utilization: 1, resetsAt: inHours(3), status: 'rejected', receivedAt: Date.now(), source: 'sdk' }
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    try {
      const answer = await heldBy('codex', 'gpt-example', (limits, account) => {
        for (const claude of [null, account]) limits.of(claude).record([{ window: 'five_hour', state }])
        limits.of(account).setWindows('codex', windows)
      })
      expect(answer).toBe(refusal)
    } finally {
      // The first account outlives the test.
      appAccountLimits().of(null).record([{ window: 'five_hour', state: { ...state, utilization: 0, status: 'allowed', receivedAt: Date.now() + 1 } }])
      appAccountLimits().stop()
    }
  })
})

// worfy-assistant-home ticket 04: on the other Machine of a pair the closed list runs for the Assistant of the home.
describe('the closed list for the other Machine of a pair and the own one', () => {
  const power = { on: () => undefined } as never

  it('one at a time: the own one takes the place of the one for the pair, whose stop then stops nothing', async () => {
    const { appClosedList, startClosedList } = await import('../../src/main/assistant/actions/app')
    const stopPair = startClosedList({ power, forPair: true })!
    const forPair = appClosedList()
    expect(startClosedList({ power, forPair: true })).toBeNull()
    const escalated: string[] = []
    stop = startClosedList({ power, escalate: (id) => void escalated.push(id) })
    const own = appClosedList()
    expect(own).not.toBeNull()
    expect(own).not.toBe(forPair)
    stopPair()
    expect(appClosedList()).toBe(own)
    expect(stand.waitOf).not.toBeNull()
    own!.escalate('item-1')
    expect(escalated).toEqual(['item-1'])
    // Neither takes the place of the own one while it runs.
    expect([startClosedList({ power, forPair: true }), startClosedList({ power })]).toEqual([null, null])
    expect(appClosedList()).toBe(own)
    stop!()
    stop = null
    expect(appClosedList()).toBeNull()
  })
})
