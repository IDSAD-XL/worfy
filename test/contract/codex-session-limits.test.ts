// The Limits of a Codex Session (src/main/vendors/codex/session.ts, worfy-multi-vendor ticket 26) on the
// fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts sets): `account/rateLimits/updated`
// during a turn becomes a `limits` event whose windows the Session also records for the Limits panel
// (LimitsTracker.setWindows through CodexServerOptions.limits), and a turn the Limits refuse
// (`usageLimitExceeded`) gives `limit_reached` before the turn's `result`, the windows read again first.
//
// The fake runs under scriptNode() (test/script-node.ts) through the spawn stand-in of the session part,
// as in test/contract/codex-session.test.ts; what worfy sent is read from the fake's log (WORFY_CODEX_LOG).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { LimitWindow } from '../../src/shared/agent/limits'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { hasExited } from '../../src/main/agent/session/process'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { appAccountLimits, appLimits } from '../../src/main/agent/limits'
import { appServerOptions, codexSessions } from '../../src/main/vendors/codex/session'
import type { SessionHandle } from '../../src/main/vendors/session'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app', getVersion: () => '9.9.9', on: () => undefined } }))

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const ANSWER_MS = ms(10_000)

const roots: string[] = []
const handles: SessionHandle[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) handle.close()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const root of roots.splice(0)) removeTestTree(root)
})

/** A Session on the fake playing `script`: its events, the windows it recorded, and what worfy sent. */
async function session(script: string, known?: readonly LimitWindow[] | (() => readonly LimitWindow[] | null), env: Record<string, string> = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-session-limits-'))
  roots.push(root)
  const log = join(root, 'codex.log')
  const recorded: (readonly LimitWindow[])[] = []
  const part = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log, ...env },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), [...args], options)
        children.push(child)
        return child
      },
      log: () => undefined,
      limits: (windows: readonly LimitWindow[]) => recorded.push(windows),
      ...(known === undefined ? {} : { knownLimits: typeof known === 'function' ? known : () => known }),
    }),
  )
  const handle = await part.start({
    sessionId: 'worfy-session-1',
    cwd: root,
    settings: DEFAULT_SETTINGS,
    unattended: false,
    orchestrator: false,
    permissions: { ask: () => Promise.resolve(null), askQuestions: () => Promise.resolve({ outcome: 'cancelled' }) },
    refused: () => undefined,
    stderr: () => undefined,
    spawned: () => undefined,
  })
  handles.push(handle)
  const events: AgentEvent[] = []
  void (async () => {
    try {
      for await (const event of handle.events) events.push(event)
    } catch {
      // The process ended; the test looks at the events it had.
    }
  })()
  const sent = (method: string): unknown[] =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { method?: string; params?: unknown })
      .filter((message) => message.method === method)
      .map((message) => message.params)
  return { handle, events, recorded, sent }
}

async function until(events: readonly AgentEvent[], match: (event: AgentEvent) => boolean, what: string): Promise<void> {
  const deadline = Date.now() + ANSWER_MS
  while (!events.some(match)) {
    if (Date.now() > deadline) throw new Error(`not in time: ${what}; the events: ${JSON.stringify(events)}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** The Codex windows of `account/rateLimits/updated` in the scripts: 5 hours and 7 days, with these shares. */
const windows = (primary: number, secondary: number): LimitWindow[] => [
  { vendor: 'codex', id: 'primary', label: '5h', usedPercent: primary, windowMinutes: 300, resetsAt: 1793003600, state: primary >= 100 ? 'reached' : 'ok', receivedAt: expect.any(Number) as number, source: 'updated' },
  { vendor: 'codex', id: 'secondary', label: 'weekly', usedPercent: secondary, windowMinutes: 10080, resetsAt: 1793400000, state: 'ok', receivedAt: expect.any(Number) as number, source: 'updated' },
]

const limitEvents = (events: readonly AgentEvent[]): AgentEvent[] => events.filter((event) => ['limits', 'limit_reached', 'result'].includes(event.type))

describe('the Limits of a Codex Session', () => {
  it('a window used up: `limits` with the windows, recorded for the panel, then `limit_reached` for that window before the result', async () => {
    const { handle, events, recorded, sent } = await session('usage-limit-window')
    await handle.send({ text: 'Go on', attachments: [] })
    await until(events, (event) => event.type === 'result', 'the result')
    expect(limitEvents(events)).toEqual([
      { type: 'limits', vendor: 'codex', windows: windows(100, 64), status: null },
      { type: 'limit_reached', vendor: 'codex', windowId: 'primary', resetsAt: 1793003600, reason: 'window' },
      expect.objectContaining({ type: 'result', isError: true, terminalReason: 'usageLimitExceeded' }),
    ])
    expect(recorded).toEqual([windows(100, 64)])
    // The refusal asked the windows again on the Session's own app-server, as a background read.
    expect(sent('account/rateLimits/read')).toEqual([{ excludeResetCreditDetails: true }])
    // The notification is no `unknown` event any more.
    expect(events.filter((event) => event.type === 'unknown')).toEqual([])
  })

  it('a quota without a used-up window: `limit_reached` says `quota`, and the turn/completed after the error still ends the turn once', async () => {
    const { handle, events, recorded } = await session('usage-limit-quota')
    await handle.send({ text: 'Go on', attachments: [] })
    await until(events, (event) => event.type === 'result', 'the result')
    // turn/completed came right after the error, while the windows were being read: it waited for the decision.
    // A pause in which nothing more may come: the run's multiplier only lengthens it.
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(limitEvents(events)).toEqual([
      { type: 'limits', vendor: 'codex', windows: windows(30, 52), status: null },
      { type: 'limit_reached', vendor: 'codex', windowId: null, resetsAt: null, reason: 'quota' },
      expect.objectContaining({ type: 'result', isError: true }),
    ])
    expect(recorded).toEqual([windows(30, 52)])
  })

  // worfy-polish ticket 434: an update is sparse and names whose quota it is (`limitId`).
  it('an update leaves the windows it does not name: those last read, by the poll or by this Session; the quota of one model changes nothing', async () => {
    const scripts = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-session-limits-'))
    roots.push(scripts)
    const lines = readFileSync(join(REPO, 'test', 'fixtures', 'codex-scripts', 'turn.jsonl'), 'utf8').trim().split('\n')
    const at = lines.findIndex((line) => line.includes('"turn/started"')) + 1
    const update = (rateLimits: Record<string, unknown>): string => JSON.stringify({ notify: 'account/rateLimits/updated', params: { rateLimits: { limitId: 'codex', limitName: null, planType: 'plus', primary: null, secondary: null, ...rateLimits } } })
    const primary = (usedPercent: number) => ({ usedPercent, windowDurationMins: 300, resetsAt: 1793003600 })
    const sparse = [update({ primary: primary(93) }), update({ limitId: 'codex_other_model', primary: primary(0), secondary: primary(0) }), update({ secondary: { usedPercent: 44, windowDurationMins: 10080, resetsAt: 1793400000 } })]
    writeFileSync(join(scripts, 'sparse.jsonl'), [...lines.slice(0, at), ...sparse, ...lines.slice(at)].join('\n'))
    // What the app last read; it stays the same here, as this Session's `limits` goes to the test alone.
    const read = windows(18, 41).map((window) => ({ ...window, source: 'read' as const, receivedAt: 1 }))
    const shares = async (known?: readonly LimitWindow[] | (() => readonly LimitWindow[] | null)) => {
      const { handle, events, recorded } = await session('sparse', known, { WORFY_CODEX_SCRIPTS: scripts })
      await handle.send({ text: 'Go on', attachments: [] })
      await until(events, (event) => event.type === 'result', 'the result')
      expect(events.filter((event) => event.type === 'limits').map((event) => event.type === 'limits' && event.windows)).toEqual(recorded)
      return recorded.map((each) => each.map((window) => `${window.id} ${String(window.usedPercent)}`))
    }
    expect(await shares(read)).toEqual([['primary 93', 'secondary 41'], ['primary 18', 'secondary 44']])
    expect(await shares()).toEqual([['primary 93'], ['primary 93', 'secondary 44']])
    // The app forgot the windows (a sign-out): those this Session was told are the former account's.
    let asked = 0
    expect(await shares(() => (asked++ === 0 ? read : null))).toEqual([['primary 93', 'secondary 41'], ['secondary 44']])
  })

  // The app's data folder is the test's own (test/setup-contract.ts).
  it('the app gives a Codex Session the windows of its LimitsTracker, null once the user signed out, and records the Session\'s there', async () => {
    try {
      const { limits, knownLimits } = await appServerOptions()
      expect(knownLimits?.()).toBeNull()
      const [read, told] = [windows(18, 41), windows(20, 41)]
      appLimits().setWindows('codex', read)
      expect(knownLimits?.()).toBe(read)
      limits?.(told)
      expect(appLimits().windowsOf('codex')).toBe(told)
      expect(knownLimits?.()).toBe(told)
      appLimits().setWindows('codex', null)
      expect(knownLimits?.()).toBeNull()
    } finally {
      appAccountLimits().stop()
    }
  })

  // worfy-polish ticket 460. The two go together: the ticket that gives the app-server the account's CODEX_HOME
  // (worfy-accounts 08) turns this red, and then the windows go to the Session's account.
  it('a Session recorded under a second account still runs in the first one\'s CODEX_HOME, so its windows are the first account\'s', async () => {
    vi.stubEnv('WORFY_CODEX_SCRIPT', 'usage-limit-window')
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'worfy-codex-session-limits-'))
    roots.push(root)
    const homes: (string | undefined)[] = []
    try {
      const app = await appServerOptions()
      // worfy's own in a test run; compared so that a failure prints no environment.
      expect(app.env === process.env).toBe(true)
      const part = codexSessions(() =>
        Promise.resolve({
          ...app,
          runtime: RUNTIME,
          appPath: REPO,
          mcp: undefined,
          ghToken: undefined,
          log: () => undefined,
          spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
            homes.push(options.env?.CODEX_HOME)
            const child = spawn(scriptNode(), [...args], options)
            children.push(child)
            return child
          },
        }),
      )
      const handle = await part.start({
        sessionId: 'worfy-session-2',
        cwd: root,
        account: { account: 'second', signInFingerprint: null },
        settings: DEFAULT_SETTINGS,
        unattended: false,
        orchestrator: false,
        permissions: { ask: () => Promise.resolve(null), askQuestions: () => Promise.resolve({ outcome: 'cancelled' }) },
        refused: () => undefined,
        stderr: () => undefined,
        spawned: () => undefined,
      })
      handles.push(handle)
      await handle.send({ text: 'Go on', attachments: [] })
      for await (const event of handle.events) if (event.type === 'result') break
      expect(homes).toEqual([process.env.CODEX_HOME])
      expect(appLimits().windowsOf('codex')).toEqual(windows(100, 64))
    } finally {
      appLimits().setWindows('codex', null)
      appAccountLimits().stop()
      vi.unstubAllEnvs()
    }
  })

  it('a turn the Limits do not refuse gives no Limits events and records nothing', async () => {
    const { handle, events, recorded } = await session('turn')
    await handle.send({ text: 'Say hello', attachments: [] })
    await until(events, (event) => event.type === 'result', 'the result')
    expect(limitEvents(events).map((event) => event.type)).toEqual(['result'])
    expect(recorded).toEqual([])
  })
})
