// A scheduled run on Codex (worfy-schedules ticket 06; ADR-0118, item 8): the run starts its Session on the Canvas of
// the Project through the seam of the Vendors, and the fake app-server of Codex (WORFY_CODEX=fake, which
// test/setup-contract.ts sets) gets exactly the accepted text as the first message, an unattended thread — Full access,
// no approvals — in the run's worktree, and the run's own mark WORFY_SCHEDULED_RUN next to WORFY_UNATTENDED. The end of
// the turn is the run's Done. Over the real Layout store, Session registry and Node Sessions; the worktree and the
// policy are stand-ins (the worktree with real git: schedule-worktree.test.ts).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { canvasRunSessions, ScheduledRuns } from '../../src/main/schedules/run'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { SCHEDULED_RUN_VARIABLE, UNATTENDED_VARIABLE } from '../../src/main/vendors/session'
import type { Schedule } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const AGENT_SCRIPTS = join(REPO, 'test', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000006a'
const SCHEDULE_ID = '6a0c2d4e-1f3b-4a5c-8d7e-9f0a1b2c3d4e'
const ANSWER_MS = ms(10_000)
/** Spaces at its ends, a blank line and a quote: what was accepted, to the character. */
const PROMPT = '  Review the open PRs.\n\nSay "nothing" when there are none.  '

let scratch: string
let worktree: string
let registry: SessionRegistry | null = null
const children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-sch06-codex-')))
  worktree = join(scratch, 'repo', '.claude', 'worktrees', 'schedule-review-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  registry?.closeAll()
  registry = null
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const schedule: Schedule = {
  id: SCHEDULE_ID,
  name: 'PR review',
  projectId: PROJECT,
  vendor: 'codex',
  model: 'gpt-5.5-codex',
  modelAlias: null,
  prompt: PROMPT,
  rule: { freq: 'DAILY', interval: 1, byDay: [], byMonthDay: [], byHour: [7], byMinute: [40], count: null, until: null, start: '2026-12-01T07:40', timeZone: 'Europe/Berlin' } as unknown as Schedule['rule'],
  limits: 'global',
  slug: 'review',
  handledUntil: 0,
  paused: null,
  consent: { fingerprint: 'f', acceptedAt: 0, from: { kind: 'form' } },
}

/** The policy of the run, in Off: it adds nothing to the environment but the run's own mark. */
const approval: ScheduleApproval = {
  runTemp: '/nowhere/run-temp',
  launch: { mode: () => 'off', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'deny', rule: 'off', hint: null, targets: [] }) },
  judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
  close: () => Promise.resolve(),
}

describe('a scheduled run on Codex', () => {
  it('the fake app-server gets exactly the accepted text, unattended, in the run\'s worktree', async () => {
    const log = join(scratch, 'codex.log')
    const spawned: SpawnOptions[] = []
    const codex = codexSessions(() =>
      Promise.resolve({
        runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
        appPath: REPO,
        clientVersion: '9.9.9',
        env: { ...process.env, WORFY_CODEX_SCRIPT: 'turn', WORFY_CODEX_LOG: log },
        spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
          spawned.push(options)
          const child = spawn(scriptNode(), args, options)
          children.push(child)
          return child
        },
        log: () => undefined,
      }),
    )
    const claude = claudeSessions(fakeQueryFactory({ scriptsDir: AGENT_SCRIPTS, script: 'turn' }))
    registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'claude' ? claude : codex) })
    const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
    const sessions = new NodeSessions({
      layout,
      projectPath: () => join(scratch, 'repo'),
      registry,
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      claude: () => Promise.resolve({ live: [], history: [] }),
      isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
      broadcast: () => undefined,
      publish: () => undefined,
    })
    const runs = new ScheduledRuns({
      store: { get: () => schedule, history: () => [], putRun: () => undefined, pause: () => schedule, dropConsent: () => schedule },
      project: () => ({ name: 'demo', root: join(scratch, 'repo') }),
      model: (each) => Promise.resolve(each.model),
      consentHolds: () => true,
      mayStart: () => ({ ok: true }),
      worktrees: {
        isRepository: () => Promise.resolve(true),
        make: () => Promise.resolve({ path: worktree, branch: 'schedule/review/2026-12-04-0740', base: 'abc', offline: false }),
        removeIfClean: () => Promise.resolve(false),
      },
      worktreeInUse: () => Promise.resolve(null),
      sessionLiveIn: () => false,
      removeTemp: () => Promise.resolve(),
      approval: () => Promise.resolve(approval),
      startSession: canvasRunSessions(sessions),
      attention: { raise: () => undefined, resolve: () => undefined },
      notify: () => undefined,
      now: () => Date.UTC(2026, 11, 4, 6, 40),
    })

    const { line, ended } = await runs.start(SCHEDULE_ID, 'scheduled', Date.UTC(2026, 11, 4, 6, 40))
    expect(line.nodeId).not.toBeNull()
    const node = layout.get(PROJECT).layout.nodes.find((each) => each.id === line.nodeId)
    expect(node?.data).toMatchObject({ origin: 'worfy', vendor: 'codex' })

    const codexLog = (): { method?: string; params?: Record<string, unknown> }[] => {
      try {
        return readFileSync(log, 'utf8').trim().split('\n').filter((each) => each !== '').map((each) => JSON.parse(each) as { method?: string; params?: Record<string, unknown> })
      } catch {
        return []
      }
    }
    await vi.waitFor(() => expect(codexLog().some((each) => each.method === 'turn/start')).toBe(true), { timeout: ANSWER_MS })
    const threadStart = codexLog().find((each) => each.method === 'thread/start')
    expect(threadStart?.params).toMatchObject({ cwd: worktree, approvalPolicy: 'never', sandbox: 'danger-full-access' })
    const turnStart = codexLog().find((each) => each.method === 'turn/start')
    const texts = (turnStart?.params?.input as { type: string; text?: string }[]).filter((item) => item.type === 'text').map((item) => item.text)
    expect(texts).toEqual([PROMPT])
    expect(spawned[0]?.env).toMatchObject({ [UNATTENDED_VARIABLE]: '1', [SCHEDULED_RUN_VARIABLE]: '1' })

    expect((await ended).outcome).toEqual({ kind: 'done' })
  })
})
