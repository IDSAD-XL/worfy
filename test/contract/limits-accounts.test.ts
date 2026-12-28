// The Limits of two Vendor accounts (worfy-accounts ticket 07; the spec's test decisions, Seam 3): over a temporary
// WORFY_DATA_DIR, the SDK events of the Sessions of two Projects on two Claude accounts, the status line bridge run from
// the folders of the two accounts, and the Limits wait of an Autopilot run of each Project. Nothing mixes: each account
// keeps its own files, and a wait reads the window of its Project's account. The accounts are made up, of example.com.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LIMITS_FILE, LimitsByAccount, limitsFileOf, STATUSLINE_FILE, statuslineFileOf } from '../../src/main/agent/limits'
import { projectLimitsDeps, projectSettingsAccountOf } from '../../src/main/agent/project-limits'
import type { QueryHandle, QueryRequest } from '../../src/main/agent/session'
import { LimitsWait } from '../../src/main/autopilot/limits-wait'
import { writeProjectVendorAccounts } from '../../src/main/projects/settings'
import type { LimitWindow } from '../../src/shared/agent/limits'
import { RESUME_MARGIN_MS } from '../../src/shared/autopilot/resume-at'
import { firstVendorAccountId, type VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const MJS = join(__dirname, '..', '..', 'scripts', 'statusline-bridge.mjs')
const SPAWN_TIMEOUT_MS = ms(20_000)
const NOW = Date.UTC(2026, 9, 5, 5, 0)
/** The resets of the 5-hour window of the first account and of the Work one: an hour apart. */
const RESET_FIRST = 1791184200
const RESET_WORK = RESET_FIRST + 3600
const WORK = 'work0000example'

const ACCOUNTS: VendorAccount[] = [
  { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: { email: 'me@example.com', organization: null }, addedAt: null },
  { id: WORK, vendor: 'claude', label: 'Work', folder: '/Users/someone/.claude-work', signIn: { email: 'me@example.com', organization: 'Example Org' }, addedAt: '2026-12-01T00:00:00.000Z' },
  { id: 'codex-first', vendor: 'codex', label: null, folder: null, signIn: null, addedAt: null },
]

let scratch: string
let dataDir: string
let projectsDir: string
const open: LimitsByAccount[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-limits-accounts-')))
  dataDir = join(scratch, 'data')
  projectsDir = join(scratch, 'projects')
  mkdirSync(dataDir)
})

afterEach(() => {
  for (const limits of open.splice(0)) limits.stop()
  removeTestTree(scratch)
})

function limitsByAccount(): LimitsByAccount {
  const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => ACCOUNTS })
  open.push(limits)
  return limits
}

/** A refusal of the 5-hour window that resets at `resetsAt` (Unix seconds), as Claude Code sends it. */
const rejected = (resetsAt: number): unknown => ({
  type: 'rate_limit_event',
  rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt } } },
  uuid: '00000000-0000-4000-8000-000000000009',
  session_id: '00000000-0000-4000-8000-000000000003',
})

function fakeQuery(messages: unknown[]): QueryHandle {
  return {
    async interrupt() {},
    close() {},
    accountInfo: async () => ({}),
    setModel: async () => undefined,
    setPermissionMode: async () => undefined,
    applyFlagSettings: async () => undefined,
    supportedModels: async () => [],
    async *[Symbol.asyncIterator]() {
      yield* messages
    },
  }
}

/** Plays `messages` through a Session started in `cwd` of the observed factory. */
async function play(limits: LimitsByAccount, cwd: string, messages: unknown[], account?: string): Promise<void> {
  const accountOf = (folder: string): string | null => (folder.startsWith('/work/') ? WORK : null)
  const handle = await limits.observe(async () => fakeQuery(messages), accountOf)({ cwd, account } as QueryRequest)
  for await (const message of handle) void message
}

describe('the Limits of two Claude accounts', () => {
  it('keep the rate_limit_events of the Sessions of each account apart, each in its own file', async () => {
    const limits = limitsByAccount()
    await play(limits, '/personal/repo', [rejected(RESET_FIRST)])
    await play(limits, '/work/repo', [rejected(RESET_WORK)])

    expect(limits.of('claude-first').snapshot().windows.five_hour?.resetsAt).toBe(RESET_FIRST)
    expect(limits.of(WORK).snapshot().windows.five_hour?.resetsAt).toBe(RESET_WORK)
    // The first account keeps the files it had before there were accounts.
    expect(limitsFileOf('claude-first')).toBe(LIMITS_FILE)
    expect(limitsFileOf(WORK)).toBe(`limits-${WORK}.json`)
    expect(JSON.parse(readFileSync(join(dataDir, LIMITS_FILE), 'utf8')).windows.five_hour.resetsAt).toBe(RESET_FIRST)
    expect(JSON.parse(readFileSync(join(dataDir, limitsFileOf(WORK)), 'utf8')).windows.five_hour.resetsAt).toBe(RESET_WORK)

    // A new start reads each account's file back.
    const again = limitsByAccount()
    expect(again.of(WORK).snapshot().windows.five_hour?.resetsAt).toBe(RESET_WORK)
    expect(again.of(null).snapshot().windows.five_hour?.resetsAt).toBe(RESET_FIRST)
  })

  it('a Session goes on under the account it was started under: its events are of that one, whatever its Project names by then (worfy-polish ticket 447)', async () => {
    const limits = limitsByAccount()
    await play(limits, '/work/repo', [rejected(RESET_FIRST)], 'claude-first')
    expect(limits.of('claude-first').snapshot().windows.five_hour?.resetsAt).toBe(RESET_FIRST)
    expect(limits.of(WORK).snapshot().windows.five_hour).toBeUndefined()
    await play(limits, '/personal/repo', [rejected(RESET_WORK)], WORK)
    expect(limits.of(WORK).snapshot().windows.five_hour?.resetsAt).toBe(RESET_WORK)
    expect(limits.of('claude-first').snapshot().windows.five_hour?.resetsAt).toBe(RESET_FIRST)
  })

  it('show a row per account with its label, and never an e-mail', async () => {
    const limits = limitsByAccount()
    await play(limits, '/work/repo', [rejected(RESET_WORK)])
    const view = limits.view()
    expect(view.accounts?.map(({ account, label }) => [account, label])).toEqual([
      ['claude-first', 'Personal'],
      [WORK, 'Work'],
    ])
    expect(view.accounts?.[1]?.claude?.windows.five_hour?.resetsAt).toBe(RESET_WORK)
    expect(view.claude.windows.five_hour).toBeUndefined()
    expect(JSON.stringify(view)).not.toContain('example.com')
  })

  it('show no rows while each Vendor has one account', () => {
    const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => ACCOUNTS.filter((account) => account.id !== WORK) })
    open.push(limits)
    expect(limits.view().accounts).toBeUndefined()
  })

  it('read the status line bridge of each account folder from that account file only', () => {
    const bridge = (args: string[], usedPercentage: number): void => {
      const input = JSON.stringify({ session_id: 's', rate_limits: { five_hour: { used_percentage: usedPercentage, resets_at: RESET_WORK } } })
      const result = spawnSync(scriptNode(), [MJS, ...args], { input, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: process.env.PATH ?? '', HOME: scratch, USERPROFILE: scratch, WORFY_DATA_DIR: dataDir } })
      expect(result.status).toBe(0)
    }
    bridge([], 20)
    bridge(['--worfy-account', WORK], 70)
    expect(statuslineFileOf(null)).toBe(STATUSLINE_FILE)
    expect(existsSync(join(dataDir, STATUSLINE_FILE))).toBe(true)
    expect(existsSync(join(dataDir, statuslineFileOf(WORK)))).toBe(true)

    const limits = limitsByAccount()
    limits.of(null).readStatusline()
    limits.of(WORK).readStatusline()
    expect(limits.of(null).snapshot().windows.five_hour?.utilization).toBe(0.2)
    expect(limits.of(WORK).snapshot().windows.five_hour?.utilization).toBe(0.7)
  })

  it('refuse an account the bridge cannot name a file after, writing nothing', () => {
    const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 5, resets_at: RESET_WORK } } })
    const result = spawnSync(scriptNode(), [MJS, '--worfy-account', '../x', '--worfy-limits-only'], { input, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { PATH: process.env.PATH ?? '', HOME: scratch, USERPROFILE: scratch, WORFY_DATA_DIR: dataDir } })
    expect(result.status).toBe(2)
    expect(existsSync(join(dataDir, STATUSLINE_FILE))).toBe(false)
  })
})

describe('the Limits wait of an Autopilot run', () => {
  it('waits for the reset of the window of its Project account', async () => {
    const limits = limitsByAccount()
    await play(limits, '/personal/repo', [rejected(RESET_FIRST)])
    await play(limits, '/work/repo', [rejected(RESET_WORK)])
    const dir = (projectId: string): string => join(projectsDir, projectId)
    mkdirSync(dir('work-project'), { recursive: true })
    mkdirSync(dir('own-project'), { recursive: true })
    writeProjectVendorAccounts(dir('work-project'), { claude: WORK })
    const deps = projectLimitsDeps(limits, projectSettingsAccountOf(dir))

    const waitOf = (projectId: string): LimitsWait => new LimitsWait({ ...deps, observeSession: () => () => undefined, send: () => undefined, now: () => NOW }, projectId)
    // The refusal names its window but no reset time: the wait takes it from the Limits of the Project's account.
    const hit = { window: 'five_hour', resetsAt: null }
    expect(waitOf('work-project').plan(hit)).toMatchObject({ kind: 'at', at: RESET_WORK * 1000 + RESUME_MARGIN_MS })
    expect(waitOf('own-project').plan(hit)).toMatchObject({ kind: 'at', at: RESET_FIRST * 1000 + RESUME_MARGIN_MS })
  })
})

// worfy-polish ticket 583: the Session goes on under the account it was started under.
describe('the Project moves to another account during a wait', () => {
  const HOUR = 3_600_000
  const waitOn = (limits: LimitsByAccount, clock: () => number, asked: string[] = []) => {
    // The Project names Work by now; the Session that waits runs under the first account.
    const deps = projectLimitsDeps(limits, () => WORK)
    const looks: (() => boolean)[] = []
    const wait = new LimitsWait(
      {
        ...deps,
        waiting: () => ({ ...limits.forAccounts((vendor) => firstVendorAccountId(vendor)), refresh: (_older, vendor) => (asked.push(`waiting ${vendor}`), Promise.resolve()) }),
        observeSession: () => () => undefined,
        send: () => undefined,
        now: clock,
        schedule: (_at, _fire, sooner) => (looks.push(sooner!), () => undefined),
      },
      'project',
    )
    return { wait, over: () => looks.at(-1)!() }
  }

  it('waits by the window of the account it began on, and news of the other account do not end it', () => {
    let now = NOW
    const limits = new LimitsByAccount({ dataDir, now: () => now, watch: null, accounts: () => ACCOUNTS })
    open.push(limits)
    limits.of(null).recordSdkMessage(rejected(RESET_WORK))
    const { wait, over } = waitOn(limits, () => now)
    const plan = wait.plan({ window: 'five_hour', resetsAt: null })
    expect(plan).toMatchObject({ kind: 'at', at: RESET_WORK * 1000 + RESUME_MARGIN_MS })
    wait.wait(RESET_WORK * 1000 + RESUME_MARGIN_MS, () => undefined)
    const free = [{ window: 'five_hour', state: { utilization: 0.1, resetsAt: RESET_WORK, status: 'allowed', receivedAt: NOW + 1000, source: 'sdk' } }]
    now += 1000
    limits.of(WORK).record(free)
    expect(over()).toBe(false)
    limits.of(null).record(free)
    expect(over()).toBe(true)
  })

  it('on Codex it reads the windows of that account anew, and waits on while one of them is used up', async () => {
    const limits = limitsByAccount()
    const window: LimitWindow = { vendor: 'codex', id: 'primary', label: '5h', usedPercent: 100, windowMinutes: 300, resetsAt: (NOW + HOUR) / 1000, state: 'reached', receivedAt: NOW, source: 'read' }
    limits.of(null).setWindows('codex', [window])
    limits.of(WORK).setWindows('codex', [{ ...window, usedPercent: 1, state: 'ok' }])
    const asked: string[] = []
    const { wait } = waitOn(limits, () => NOW, asked)
    const usage = { refresh: (_older: number, vendor?: string, projectId?: string) => (asked.push(`${projectId} ${vendor}`), Promise.resolve()) }
    expect(await wait.stillRefused('codex', usage)).toEqual({ window: 'primary', resetsAt: window.resetsAt })
    expect(asked).toEqual(['waiting codex'])
    // The budget of the next Wave, a new Session, still reads the Project's account.
    expect(wait.windowsOf('codex')[0]?.usedPercent).toBe(1)
  })
})

describe('the Limits of two Codex accounts', () => {
  const CODEX_WORK = 'codexwork0000example'
  const CODEX_ACCOUNTS: VendorAccount[] = [...ACCOUNTS, { id: CODEX_WORK, vendor: 'codex', label: 'Work', folder: '/accounts/codex-work', signIn: null, addedAt: '2026-12-01T00:00:00.000Z' }]
  /** The windows of Codex as its driver reads them, with the 5-hour one used `usedPercent`. */
  const codexWindows = (usedPercent: number): LimitWindow[] => [
    { vendor: 'codex', id: 'primary', label: '5h', usedPercent, windowMinutes: 300, resetsAt: RESET_FIRST, state: 'ok', receivedAt: NOW, source: 'read' },
  ]

  it('give a Project the Codex windows of the Codex account it names, and another Project those of the first account', () => {
    const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => CODEX_ACCOUNTS })
    open.push(limits)
    limits.of(null).setWindows('codex', codexWindows(10))
    limits.of(CODEX_WORK).setWindows('codex', codexWindows(90))
    const deps = projectLimitsDeps(limits, (projectId, vendor) => (projectId === 'work' && vendor === 'codex' ? CODEX_WORK : firstVendorAccountId(vendor)))

    expect(deps.windows('codex', 'work')?.map((window) => window.usedPercent)).toEqual([90])
    expect(deps.windows('codex', 'own')?.map((window) => window.usedPercent)).toEqual([10])
  })

  it('keep the first Codex account on the Machine Limits and its files, as the first Claude account is', () => {
    const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => CODEX_ACCOUNTS })
    open.push(limits)
    expect(limits.of(firstVendorAccountId('codex'))).toBe(limits.of(null))
    expect(limitsFileOf('codex-first')).toBe(LIMITS_FILE)
    expect(statuslineFileOf('codex-first')).toBe(STATUSLINE_FILE)
  })
})
