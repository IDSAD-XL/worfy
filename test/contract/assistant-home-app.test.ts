// Who reads what of the record of where the Assistant works, in the app's own wiring (worfy-assistant-home ticket 01;
// ADR-0129; the table of readers in the ticket): the record, the scheduler of checks, the check of the CI of the main
// branches, the switch of the Assistant and its introduction, started in the order of src/main/index.ts over a temporary
// data folder. Each start of worfy has fresh modules, as a new process. The link, the Sessions of the Assistant and the
// Limits stand in; no Claude Code starts.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import type { AppSettingsStore } from '../../src/main/settings/store'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { removeTestTree } from '../remove'

const app = vi.hoisted(() => ({
  link: undefined as unknown,
  linkListeners: new Set<() => void>(),
  /** The starts and stops of the Assistant, and what it said in its Chat. */
  calls: [] as string[],
  /** The checks that ran, by kind. */
  checks: [] as string[],
  disarmed: 0,
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined, getPreferredSystemLanguages: () => ['en'] },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))
vi.mock('../../src/main/link/service', async (original) => ({
  ...(await original<object>()),
  appLinkService: () => app.link,
  onAppLinkStart: (listener: () => void) => {
    app.linkListeners.add(listener)
    return () => app.linkListeners.delete(listener)
  },
}))
vi.mock('../../src/main/agent/limits', async (original) => ({ ...(await original<object>()), appLimits: () => ({ snapshot: () => ({ windows: {} }), subscribe: () => () => undefined }) }))
vi.mock('../../src/main/assistant/session/app', () => ({
  startAssistant: () => {
    app.calls.push('start')
    return () => void app.calls.push('stop')
  },
}))
vi.mock('../../src/main/assistant/window/app', () => ({ appAssistantWindow: () => ({ changed: () => undefined, noteAssistantMessage: () => void app.calls.push('says') }) }))
vi.mock('../../src/main/vendors/claude/connector-check', async (original) => ({ ...(await original<object>()), listConnectors: () => Promise.resolve([]) }))
vi.mock('../../src/main/assistant/duties/main-ci-check', async (original) => ({
  ...(await original<object>()),
  mainCiCheck: () => ({
    run: () => {
      app.checks.push('main-ci')
      return Promise.resolve()
    },
    disarm: () => void (app.disarmed += 1),
  }),
}))

const MAC = 'mac'
const PC = 'pc'
let data: string
const stops: (() => void)[] = []

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'worfy-assistant-home-'))
  vi.stubEnv('WORFY_DATA_DIR', data)
  Object.assign(app, { link: undefined, calls: [], checks: [], disarmed: 0 })
  app.linkListeners.clear()
})
afterEach(() => {
  quit()
  vi.unstubAllEnvs()
  removeTestTree(data)
})

function quit(): void {
  for (const stop of stops.splice(0).reverse()) stop()
}

const file = (name: string): string => join(data, ...name.split('/'))
const recordFile = (): HomeRecord | null => (existsSync(file('assistant/home.json')) ? (JSON.parse(readFileSync(file('assistant/home.json'), 'utf8')) as HomeRecord) : null)
function put(record: HomeRecord): void {
  mkdirSync(file('assistant'), { recursive: true })
  writeFileSync(file('assistant/home.json'), JSON.stringify(record))
}
const record = (home: string, change: Partial<HomeRecord> = {}): HomeRecord => ({ partner: PC, home, on: true, version: 5, ...change })

/** worfy starts, as src/main/index.ts starts it, without the link; `on` is `assistant.on` as its file holds it, with every check turned on; `before` runs before any part of worfy follows the settings. */
async function start(on?: boolean, before: (settings: AppSettingsStore) => void = () => undefined) {
  vi.resetModules()
  const [{ appSettingsStore }, { appAssistantHome, startAssistantHome, useMover }, { checkScheduler, startCheckScheduler }, { sourceChecks }, { startDuties }, { startAssistantSwitch }, { appAssistantIntro }] = await Promise.all([
    import('../../src/main/settings/store'),
    import('../../src/main/assistant/home/app'),
    import('../../src/main/assistant/schedule/app'),
    import('../../src/main/assistant/sources/app'),
    import('../../src/main/assistant/duties/app'),
    import('../../src/main/assistant/session/switch'),
    import('../../src/main/assistant/intro/app'),
  ])
  const always = { enabled: true, sleepOutsideWorkHours: false }
  const settings = appSettingsStore()
  if (on !== undefined) settings.set({ assistant: { on }, assistantSchedule: { checks: { slack: always, jira: always, 'main-ci': always } } })
  const power = { on: () => undefined, removeListener: () => undefined }
  before(settings)
  // What moves is the subject of assistant-home-move.test.ts.
  useMover({ takeSet: () => Promise.resolve(), moving: () => null })
  stops.push(startAssistantHome())
  stops.push(startCheckScheduler(power))
  for (const kind of ['slack', 'jira'] as const) {
    stops.push(
      sourceChecks().register(kind, () => {
        app.checks.push(kind)
        return Promise.resolve()
      }),
    )
  }
  stops.push(startDuties({ onItem: () => () => undefined } as never))
  stops.push(startAssistantSwitch(power))
  return { settings, home: appAssistantHome(), scheduler: checkScheduler(), intro: appAssistantIntro(), click: (next: boolean) => settings.set({ assistant: { on: next } }), works: () => settings.get().assistant?.on ?? false }
}

/** The link starts with the PC linked and connected; `come` is a record from it. */
function startLink(level: AccessLevel) {
  let access = level
  let handle: (payload: { record: HomeRecord | null }, from: { machineId: string }) => void | Promise<void> = () => undefined
  const sent: (HomeRecord | null)[] = []
  const service = Object.assign(new EventEmitter(), {
    machine: { id: MAC, name: 'Mac' },
    settings: { levelOf: () => access },
    linkedMachines: () => [{ id: PC, name: 'PC' }],
    linkedComputers: () => [{ id: PC, name: 'PC' }],
    isLinked: (id: string) => id === PC,
    accepts: () => true,
    registerMessage: (_message: unknown, handler: typeof handle) => void (handle = handler),
    sendMessage: (_id: string, _message: unknown, payload: { record: HomeRecord | null }) => {
      sent.push(payload.record)
      link.onSend()
    },
  })
  const link = {
    sent,
    onSend: (): void => undefined,
    setLevel: (next: AccessLevel) => {
      access = next
      service.emit('settings', {})
    },
    /** The record as the PC sends it. */
    come: async (home: string, change: Partial<HomeRecord> = {}) => handle({ record: { partner: MAC, home, on: true, version: 6, ...change } }, { machineId: PC }),
  }
  app.link = service
  for (const listener of app.linkListeners) listener()
  return link
}

describe('who reads what', () => {
  it('without a record all is as before: on, everything runs here; off, nothing does; no file is made', async () => {
    const worfy = await start(true)
    expect(app.calls).toContain('start')
    expect([...app.checks].sort()).toEqual(['jira', 'main-ci', 'slack'])
    startLink('all')
    worfy.click(false)
    expect(app.calls).toContain('stop')
    expect(app.disarmed).toBeGreaterThan(0)
    for (const kind of ['slack', 'jira', 'main-ci'] as const) expect(worfy.scheduler.whyNotNow(kind)).toBe('assistant-off')
    expect(recordFile()).toBeNull()
  })

  it('without a record and never turned on: nothing runs, and the Assistant is offered', async () => {
    const { intro } = await start(false)
    startLink('all')
    expect([app.calls, app.checks]).toEqual([[], []])
    expect(intro.offer().owed).toBe(true)
  })

  it('at the home of a pair: the switch, Slack, Jira and the CI of the main branches run', async () => {
    put(record(MAC))
    await start(true)
    expect(app.calls).toEqual(['start'])
    expect([...app.checks].sort()).toEqual(['jira', 'main-ci', 'slack'])
  })

  it('on the other Machine with Full access: the CI of the main branches runs, Slack, Jira and the Assistant do not', async () => {
    put(record(PC))
    const { scheduler, intro, home } = await start(false)
    expect(app.checks).toEqual([])
    startLink('all')
    expect(app.checks).toEqual(['main-ci'])
    expect(home.servesPair()).toBe(true)
    expect(app.calls).toEqual([])
    expect([scheduler.whyNotNow('slack'), scheduler.whyNotNow('jira')]).toEqual(['assistant-off', 'assistant-off'])
    expect(scheduler.nextRun('main-ci')).not.toBeNull()
    // The offer to turn it on is not made: the pair has its Assistant.
    expect(intro.offer().owed).toBe(false)
  })

  it('access lowered to Read only stops the CI check there without a restart, and drops what it armed; raised, it goes on', async () => {
    put(record(PC))
    const { scheduler, settings } = await start(false)
    const link = startLink('all')
    await vi.waitFor(() => expect(scheduler.running('main-ci')).toBe(false))
    const before = app.disarmed
    link.setLevel('read')
    expect(scheduler.nextRun('main-ci')).toBeNull()
    expect(scheduler.whyNotNow('main-ci')).toBe('assistant-off')
    expect(app.disarmed).toBeGreaterThan(before)
    link.setLevel('all')
    expect(scheduler.nextRun('main-ci')).not.toBeNull()
    // While it is read, a change of another setting drops nothing it armed.
    const after = app.disarmed
    settings.set({ assistant: { dailyWakeLimit: 7 } })
    expect(app.disarmed).toBe(after)
  })

  it('turned off at the home, the CI check on the other Machine stops too, by the record alone', async () => {
    put(record(PC))
    const { scheduler } = await start(false)
    const link = startLink('all')
    await vi.waitFor(() => expect(scheduler.running('main-ci')).toBe(false))
    await link.come(PC, { on: false })
    expect(scheduler.nextRun('main-ci')).toBeNull()
    expect(app.disarmed).toBeGreaterThan(0)
  })

  it('a worfy from before the record reads `assistant.on`: true at the home, false on the other Machine', async () => {
    put(record(MAC))
    const worfy = await start(true)
    const link = startLink('all')
    expect(JSON.parse(readFileSync(file('app-settings.json'), 'utf8'))).toMatchObject({ assistant: { on: true } })
    worfy.home.handOver()
    expect(JSON.parse(readFileSync(file('app-settings.json'), 'utf8'))).toMatchObject({ assistant: { on: false } })
    expect(link.sent.at(-1)).toMatchObject({ home: PC, version: 6 })
    expect(app.calls).toEqual(['start', 'stop'])
  })
})

it('settings that cannot be read at the start are not the person turning the Assistant off: the record stays, and is not sent', async () => {
  put(record(MAC))
  // A folder in place of the file: the read fails as on a disk that refuses, and the app goes on with the defaults.
  mkdirSync(file('app-settings.json'))
  await start()
  const link = startLink('all')
  expect(recordFile()).toEqual(record(MAC))
  expect(link.sent).toEqual([])
})

describe('a listener of the settings that throws before the switch of the Assistant hears', () => {
  /** It has followed the settings since before worfy's own parts do; `armed`: its next call throws. */
  const thrower = { armed: false }
  const follow = (settings: { on(event: 'changed', listener: () => void): unknown }): void => {
    settings.on('changed', () => {
      if (!thrower.armed) return
      thrower.armed = false
      throw new Error('a listener failed')
    })
  }

  it('in a move away: the Assistant stops here before the other Machine is told', async () => {
    put(record(MAC))
    const { home, works } = await start(true, follow)
    const link = startLink('read')
    thrower.armed = true
    const told = link.sent.length
    expect(() => home.handOver()).toThrow('a listener failed')
    expect([works(), app.calls, link.sent.length]).toEqual([false, ['start'], told])
    let callsWhenTold: string[] = []
    link.onSend = () => void (callsWhenTold = [...app.calls])
    // The retry, or any change before it.
    home.settingsChanged()
    expect(callsWhenTold).toEqual(['start', 'stop'])
    expect(link.sent.at(-1)).toMatchObject({ home: PC, version: 6 })
  })

  it('at a click of the person: the record has it, for the record hears first', async () => {
    put(record(MAC))
    const { click } = await start(true, follow)
    thrower.armed = true
    expect(() => click(false)).toThrow('a listener failed')
    expect(recordFile()).toEqual(record(MAC, { on: false, version: 6 }))
    expect(app.calls).toEqual(['start', 'stop'])
  })
})

describe('a crash between the record and `assistant.on`', () => {
  it('at the next start nothing is checked and nothing starts on the other Machine, before the link and after it', async () => {
    put(record(PC))
    const worfy = await start(true)
    expect(worfy.works()).toBe(false)
    startLink('read')
    expect(app.checks).toEqual([])
    expect(app.calls).toEqual([])
    expect(recordFile()).toEqual(record(PC))
  })

  it('src/main/index.ts brings the two in step before the scheduler of checks and before the switch', () => {
    const index = readFileSync('src/main/index.ts', 'utf8')
    const at = (call: string): number => {
      expect(index.split(call)).toHaveLength(2)
      return index.indexOf(call)
    }
    const home = at("onQuit(unlessCheckCopy('startAssistantHome', () => startAssistantHome()))")
    expect(home).toBeLessThan(at("onQuit(unlessCheckCopy('startCheckScheduler', () => startCheckScheduler(powerMonitor)))"))
    expect(home).toBeLessThan(at("onQuit(unlessCheckCopy('startAssistantSwitch', () => startAssistantSwitch(powerMonitor)))"))
  })

  it('a turn of the switch on the other Machine is taken back before anything starts', async () => {
    put(record(PC))
    const worfy = await start(false)
    startLink('read')
    worfy.click(true)
    expect(worfy.works()).toBe(false)
    expect(app.calls).toEqual([])
    expect(app.checks).toEqual([])
    expect(recordFile()).toEqual(record(PC))
  })
})

describe('the introduction', () => {
  const introduction = (): unknown => (existsSync(file('assistant/intro.json')) ? (JSON.parse(readFileSync(file('assistant/intro.json'), 'utf8')) as { introduction: unknown }).introduction : null)

  it('a move here starts the Assistant without it, now and at the next start of worfy', async () => {
    put(record(PC))
    await start(false)
    const link = startLink('read')
    await link.come(MAC)
    expect(recordFile()).toEqual(record(MAC, { version: 6 }))
    expect(app.calls).toEqual(['start'])
    expect(introduction()).toBe('done')
    quit()
    app.link = undefined
    await start()
    expect(app.calls).toEqual(['start', 'stop', 'start'])
  })

  it('a move onto a Machine that still owes it takes the debt away: it does not come at the next start either', async () => {
    put(record(PC))
    writeFileSync(file('assistant/intro.json'), JSON.stringify({ version: 1, offer: 'accepted', noticeShown: true, introduction: 'owed' }))
    await start(false)
    expect(introduction()).toBe('owed')
    const link = startLink('read')
    await link.come(MAC)
    expect(introduction()).toBe('done')
    quit()
    app.link = undefined
    await start()
    expect(app.calls).toEqual(['start', 'stop', 'start'])
  })

  it('a click of the person at the home brings it, and is a new record', async () => {
    put(record(MAC, { on: false }))
    const worfy = await start(false)
    const link = startLink('read')
    worfy.click(true)
    await vi.waitFor(() => expect(introduction()).toBe('done'))
    expect(app.calls).toEqual(['start', 'says', 'says', 'says'])
    expect(recordFile()).toEqual(record(MAC, { version: 6 }))
    expect(link.sent.at(-1)).toEqual(record(MAC, { version: 6 }))
  })
})
