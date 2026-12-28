// The newest Run in Needs you, read from real journals as the app reads them (worfy-polish ticket 518): the app's own
// reading (APP_JOURNAL of src/main/asks/app.ts) and the real openRun over a temporary WORFY_DATA_DIR, the real sources
// (src/main/asks/sources.ts) and hub. A journal the system refuses to read for a moment is no reason to show an older Run
// until worfy restarts. The refusal is a stand-in for node:fs/promises, so it is the same on every system; the clock is a
// fake one, and a read of the folder answers without waiting for the disk.
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AskList } from '../../src/shared/asks/asks'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir(), isPackaged: false, getAppPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, readFile: vi.fn(actual.readFile), readdir: vi.fn(actual.readdir) }
})

const fsp = await import('node:fs/promises')
const { AsksHub } = await import('../../src/main/asks/hub')
const { APP_JOURNAL } = await import('../../src/main/asks/app')
const { askSources, JOURNAL_AGAIN_MS } = await import('../../src/main/asks/sources')
const { openRun, reopenRun } = await import('../../src/main/autopilot/journal')
type Parts = import('../../src/main/asks/sources').AppAskParts

const PROJECT = 'alpha-0000000a'
const SECOND = 1000
const T0 = Date.parse('2026-12-04T12:00:00Z')

let root: string
let hub: InstanceType<typeof AsksHub>
/** Another source of the Project tells of a change. */
let otherChange: () => void
let sent: AskList[]
/** The runs whose journals the system refuses to read now. */
let refused: Set<string>
/** How often the folder of the journals was read. */
let reads: number
/** How often the list was built: each build reads the Tickets. */
let builds: number

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const titles = (list: AskList | undefined): string[] | undefined => list?.asks.map((ask) => `${ask.kind} ${ask.title}`)

/** A Run of `epic` that began at `at` and stopped with a failure. */
async function failedRun(epic: string, at: number): Promise<string> {
  const run = await openRun({ project: PROJECT, epic }, { now: () => new Date(at) })
  await run.append({ kind: 'run-stopped', reason: 'turn-error' } as never)
  return run.run
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-asks-journal-')))
  vi.stubEnv('WORFY_DATA_DIR', root)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  refused = new Set()
  reads = 0
  builds = 0
  sent = []
})

afterEach(async () => {
  hub.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(fsp.readFile).mockImplementation(actual.readFile as never)
  vi.mocked(fsp.readdir).mockImplementation(actual.readdir as never)
  vi.unstubAllEnvs()
  removeTestTree(root)
})

/** The hub over the app's journal reading and no other Ask, with one window that listens; answers its first list. */
async function start(): Promise<AskList> {
  vi.mocked(fsp.readFile).mockImplementation((async (file: string) => {
    if (refused.has(basename(file, '.jsonl'))) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    return readFileSync(file, 'utf8')
  }) as never)
  vi.mocked(fsp.readdir).mockImplementation((async (dir: string) => {
    reads += 1
    return readdirSync(dir)
  }) as never)
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: T0 })
  const silent = () => () => undefined
  const parts = {
    projects: () => [{ id: PROJECT, path: root }],
    dataDir: () => root,
    onProjectsChange: silent,
    sessions: { list: () => [], find: () => undefined, observe: silent },
    workflow: { open: () => Promise.resolve({ tickets: [] }), close: () => Promise.resolve(true), model: () => Promise.resolve({ tickets: [], error: null, build: (builds += 1) }) },
    prInbox: {
      snapshot: () => ({ enabled: false }),
      onChange: (listener: (projectId: string) => void) => {
        otherChange = () => listener(PROJECT)
        return () => undefined
      },
    },
    acceptance: () => Promise.resolve({ subscribe: () => Promise.resolve({ groups: [] }), unsubscribe: () => true }),
    autopilot: () => Promise.resolve(null),
    onAutopilotChange: silent,
    journal: APP_JOURNAL,
    schedules: { list: () => [], stateOf: () => 'Active', history: () => [], on: () => undefined, off: () => undefined },
    now: () => Date.now(),
    log: () => undefined,
  } as unknown as Parts
  hub = new AsksHub(askSources(parts), { gapMs: SECOND, now: () => Date.now() })
  hub.subscribe('window', (list) => sent.push(list))
  const first = hub.list(PROJECT)
  await pass(0)
  return first
}

describe('the newest Run while its journal cannot be read', () => {
  it('the older Run is shown and not kept: the next build reads the newest one', async () => {
    await failedRun('old-epic', T0 - 2 * SECOND)
    refused.add(await failedRun('new-epic', T0 - SECOND))
    expect(titles(await start())).toEqual(['run-failed old-epic'])

    refused.clear()
    otherChange()
    await pass(SECOND)
    expect(titles(sent.at(-1))).toEqual(['run-failed new-epic'])
    // Read whole, it is kept: a build for another reason does not read the folder, and the one asked for does not come.
    const before = { reads, builds }
    otherChange()
    await pass(2 * JOURNAL_AGAIN_MS)
    expect({ reads, builds }).toEqual({ reads: before.reads, builds: before.builds + 1 })
  })

  it('no Run can be read at all: the only one comes with the next build too', async () => {
    refused.add(await failedRun('new-epic', T0 - SECOND))
    expect(titles(await start())).toEqual([])
    refused.clear()
    otherChange()
    await pass(SECOND)
    expect(titles(sent.at(-1))).toEqual(['run-failed new-epic'])
  })

  it('nothing else changes: one more build is asked for, one only while the file stays unreadable', async () => {
    const old = await failedRun('old-epic', T0 - 2 * SECOND)
    const fresh = await failedRun('new-epic', T0 - SECOND)
    refused.add(fresh)
    await start()
    await pass(JOURNAL_AGAIN_MS - SECOND)
    const before = reads
    await pass(SECOND)
    expect(reads).toBe(before + 1)
    await pass(10 * JOURNAL_AGAIN_MS)
    expect(reads).toBe(before + 1)

    refused.clear()
    otherChange()
    await pass(SECOND)
    expect(titles(sent.at(-1))).toEqual(['run-failed new-epic'])

    // A line of a Run the hub does not hold makes it read again. Refused anew, the file gets one more try anew.
    vi.useRealTimers()
    const again = await reopenRun(old)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: T0 + 20 * JOURNAL_AGAIN_MS })
    refused.add(fresh)
    const appended = again.append({ kind: 'run-stopped', reason: 'main-red' } as never)
    await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual(['run-failed old-epic']), { timeout: JOURNAL_AGAIN_MS - SECOND, interval: 10 })
    await appended
    refused.clear()
    await pass(JOURNAL_AGAIN_MS)
    expect(titles(sent.at(-1))).toEqual(['run-failed new-epic'])
  })

  it('an unreadable journal of an older Run changes nothing: the newest one is kept', async () => {
    refused.add(await failedRun('old-epic', T0 - 2 * SECOND))
    await failedRun('new-epic', T0 - SECOND)
    expect(titles(await start())).toEqual(['run-failed new-epic'])
    const before = reads
    otherChange()
    await pass(2 * JOURNAL_AGAIN_MS)
    expect(reads).toBe(before)
  })

  it('with no window left the build asked for does not come', async () => {
    refused.add(await failedRun('new-epic', T0 - SECOND))
    await start()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    hub.unsubscribe('window')
    expect(vi.getTimerCount()).toBe(0)
  })
})
