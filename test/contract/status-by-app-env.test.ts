// WORFY_STATUS_BY_APP=1 (src/main/agent/session.ts, worfy-adaptive-rules ticket 15): worfy builds the status block of
// the Orchestrator only, so only the Orchestrator's launch carries the variable — attended and unattended, on Claude
// Code and on Codex, beside the variables of an Autopilot run. A plain Session (a Session Node's launch) and a
// scheduled run (scheduleLaunch) start without it, and it is not one of the guard's variables (guardVariables), which
// every Session gets. Real Orchestrators and Session registry over both real drivers: Claude Code's fake agent (what
// the driver is asked to start, QueryRequest.environment) and the fake Codex app-server (the environment its process
// is spawned with).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaunchApproval } from '../../src/main/agent/auto-approve/run-approval'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, STATIC_CLAUDE_PARTS, STATUS_BY_APP_VARIABLE, type QueryRequest } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { ATTENDED, SessionSettingsStore, type SessionLaunch } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { scheduleLaunch } from '../../src/main/schedules/run'
import { sessionOptions, type RuntimeInfo } from '../../src/main/vendors/claude/options'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { guardVariables, SCHEDULED_RUN_VARIABLE } from '../../src/main/vendors/session'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { withoutSessionVariables } from '../session-variables'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const PROJECT = 'demo-00000015'
/** The variables of an Autopilot run or a scheduled run (worfy-auto-approve ticket 04): its TMPDIR. */
const RUN_ENV = { TMPDIR: '/run-temp' }
/** The fake Codex app-server answers within the contract test's own limit, as in app-orchestrators.test.ts. */
const UNTIL = { timeout: ms(15_000), interval: 20 }

let scratch: string
let repo: string
let registry: SessionRegistry
/** What each start of a Claude Code process asked the fake agent for, in order. */
let requests: QueryRequest[]
/** The environment each fake Codex app-server process was spawned with, in order. */
let codexEnvs: NodeJS.ProcessEnv[]
const children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-status-by-app-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
  requests = []
  codexEnvs = []
  const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'turn' })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      // The run may itself be a gate an Orchestrator started, with WORFY_STATUS_BY_APP=1 in its environment.
      env: { ...withoutSessionVariables(process.env), WORFY_CODEX_SCRIPT: 'turn', WORFY_CODEX_LOG: join(scratch, 'codex.log') },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        codexEnvs.push({ ...options.env })
        const child = spawn(scriptNode(), [...args], options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'codex' ? codex : claude), partsOf: () => STATIC_CLAUDE_PARTS })
})

afterEach(async () => {
  registry.closeAll()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The policy of a run: Auto-approval On, the run's variables, every request allowed. */
const runApproval: LaunchApproval = {
  mode: () => 'on',
  environment: () => RUN_ENV,
  judge: () => Promise.resolve({ outcome: 'allow', rule: 'test', hint: null, targets: [] }),
}

/** The app's Orchestrators on `vendor`, over the test's registry. */
function orchestrators(vendor: VendorId): Orchestrators {
  return new Orchestrators({
    layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
    projectPath: () => repo,
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    vendor: () => vendor,
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    broadcast: () => undefined,
    publish: () => undefined,
  })
}

/** The runtime the SDK options are built for: not packaged, so no bundled Claude Code is looked for. */
const OPTIONS_RUNTIME: RuntimeInfo = { packaged: false, resourcesPath: '/nowhere', platform: process.platform, arch: process.arch }

/**
 * The environment Claude Code's process gets for `request`: the `env` of the SDK options the driver builds from it
 * (sessionOptions over the fields src/main/vendors/claude/query.ts passes, its sessionEnv), over a login shell's HOME.
 */
function claudeProcessEnv(request: QueryRequest): Readonly<Record<string, string | undefined>> {
  const options = sessionOptions({
    cwd: request.cwd,
    env: { HOME: '/home/someone' },
    runtime: OPTIONS_RUNTIME,
    unattended: request.unattended,
    environment: request.environment,
    epic: request.epic,
    guardLog: request.guardLog,
    kind: request.kind,
  })
  return options.env ?? {}
}

/** The whole environment each process of `vendor` started with, in order. */
function starts(vendor: VendorId): Readonly<Record<string, string | undefined>>[] {
  return vendor === 'claude' ? requests.map(claudeProcessEnv) : codexEnvs
}

/** A Session of `vendor` started with `launch`, outside any Orchestrator. */
function startSession(vendor: VendorId, launch: SessionLaunch): void {
  registry.start(repo, undefined, () => undefined, DEFAULT_SETTINGS, launch, undefined, vendor)
}

/** A scheduled run's launch (src/main/schedules/run.ts) over the test's run policy. */
function scheduledLaunch(): SessionLaunch {
  const approval: ScheduleApproval = {
    runTemp: RUN_ENV.TMPDIR,
    launch: runApproval,
    judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'deny', rule: 'test', hint: null, targets: [] } }),
    close: () => Promise.resolve(),
  }
  return scheduleLaunch(approval)
}

describe.each(['claude', 'codex'] as const)('WORFY_STATUS_BY_APP on %s (worfy-adaptive-rules ticket 15)', (vendor) => {
  it("the Orchestrator's attended start carries it, and its unattended start carries it beside the run's variables", async () => {
    const hub = orchestrators(vendor)
    await hub.open(PROJECT)
    await vi.waitFor(() => expect(starts(vendor)).toHaveLength(1), UNTIL)
    expect(starts(vendor)[0]?.[STATUS_BY_APP_VARIABLE]).toBe('1')
    // What the Session gave the Claude driver over the login shell's environment: the variable alone.
    if (vendor === 'claude') expect(requests[0]?.environment).toEqual({ [STATUS_BY_APP_VARIABLE]: '1' })

    await hub.setUnattended(PROJECT, true, runApproval)
    await vi.waitFor(() => expect(starts(vendor)).toHaveLength(2), UNTIL)
    expect(starts(vendor)[1]).toMatchObject({ ...RUN_ENV, [STATUS_BY_APP_VARIABLE]: '1' })
    if (vendor === 'claude') expect(requests[1]?.environment).toEqual({ ...RUN_ENV, [STATUS_BY_APP_VARIABLE]: '1' })
  })

  it("a plain Session (a Session Node's launch) and a scheduled run start without it", async () => {
    startSession(vendor, ATTENDED)
    await vi.waitFor(() => expect(starts(vendor)).toHaveLength(1), UNTIL)
    startSession(vendor, scheduledLaunch())
    await vi.waitFor(() => expect(starts(vendor)).toHaveLength(2), UNTIL)

    const [plain, scheduled] = starts(vendor)
    expect(plain).not.toHaveProperty(STATUS_BY_APP_VARIABLE)
    // The scheduled run did get its own variables: the start is the run's, only the Orchestrator's variable is not there.
    expect(scheduled).toMatchObject({ ...RUN_ENV, [SCHEDULED_RUN_VARIABLE]: '1' })
    expect(scheduled).not.toHaveProperty(STATUS_BY_APP_VARIABLE)
  })
})

describe("the guard's variables (guardVariables)", () => {
  it('never carry WORFY_STATUS_BY_APP: every Session gets them', () => {
    expect(guardVariables(false, {})).not.toHaveProperty(STATUS_BY_APP_VARIABLE)
    expect(guardVariables(true, {})).not.toHaveProperty(STATUS_BY_APP_VARIABLE)
    expect(guardVariables(true, { WORFY_DATA_DIR: '/data' })).not.toHaveProperty(STATUS_BY_APP_VARIABLE)
  })
})
