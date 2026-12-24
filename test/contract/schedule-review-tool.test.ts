// The tool that starts a review draft exists only in the Session of a scheduled run (worfy-polish ticket 372): its launch
// carries the way (scheduleLaunch), the Session registry and the Claude driver hand it to the query, and the query gives
// Claude Code the server `worfy-review` with its instructions — only while the Session is unattended and has the guard of
// its writes to GitHub. No other Session gets it: a person's, an Agent review, an Autopilot one, a Product Session; and once
// the run gave its Session to a person, no process of it started later has it. The Agent SDK's query() is a stand-in, so
// no Claude Code starts.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { canvasRunSessions, scheduleLaunch } from '../../src/main/schedules/run'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { REVIEW_SERVER_NAME } from '../../src/shared/agent/mcp-status'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const mocks = vi.hoisted(() => ({ query: vi.fn(), agentEnv: vi.fn() }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))
// The real SDK, except query(): it records the options a Session would start Claude Code with.
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({ ...(await importOriginal<object>()), query: mocks.query }))
vi.mock('../../src/main/agent/env', () => ({ agentEnv: mocks.agentEnv }))

const PROJECT = 'demo-000006b0'
const WAIT = { timeout: ms(10_000) }
let scratch: string
let repo: string
let registry: SessionRegistry | null = null

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-review-tool-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mocks.query.mockReset().mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true, value: undefined }) }) }))
  mocks.agentEnv.mockReset().mockResolvedValue({ env: { HOME: join(scratch, 'home'), PATH: '/usr/bin' }, from: 'login-shell' })
})
afterEach(async () => {
  await registry?.closeAll()
  registry = null
  removeTestTree(scratch)
})

const pushGuard = () => ({ allow: true }) as const
const startReview = (): Promise<string> => Promise.resolve('started')

describe('the server worfy-review', () => {
  interface Options {
    mcpServers?: Record<string, unknown>
    systemPrompt: { append?: string }
  }
  /** The options Claude Code would start with for `request`. */
  async function options(request: Partial<QueryRequest>): Promise<Options> {
    const { sdkQueryFactory } = await import('../../src/main/vendors/claude/query')
    const factory = sdkQueryFactory(
      () => Promise.resolve(null),
      () => Promise.resolve([]),
      { browser: () => Promise.resolve(null), skills: () => Promise.resolve(null), autoCompactWindow: () => null, productFolder: () => Promise.resolve(join(repo, 'docs', 'product')), integrations: () => Promise.resolve([]) },
    )
    await factory({
      prompt: (async function* () {})(),
      cwd: repo,
      resume: undefined,
      stderr: () => undefined,
      settings: DEFAULT_SETTINGS,
      canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'not in this test' }),
      ...request,
    })
    return (mocks.query.mock.calls.at(-1) as [{ options: Options }])[0].options
  }

  it('is given to a scheduled run, with its instructions after those of a run', async () => {
    const given = await options({ unattended: true, pushGuard, startReview })
    expect(given.mcpServers?.[REVIEW_SERVER_NAME]).toMatchObject({ type: 'sdk', name: REVIEW_SERVER_NAME })
    expect(given.systemPrompt.append).toMatch(/run of a worfy Schedule[^]*# worfy Review mode[^]*`review_draft_start`/)
    // The number the text names is the number worfy counts by.
    const { RUN_REVIEWS_MAX } = await import('../../src/main/schedules/reviews')
    expect(given.systemPrompt.append).toContain(`One run starts at most ${RUN_REVIEWS_MAX} reviews.`)
  })

  it.each<[string, Partial<QueryRequest>]>([
    ['a Session of a person', {}],
    ['a Session of a person that was given the way by mistake', { startReview }],
    ['a run given to a person', { unattended: false, pushGuard, startReview }],
    ['an Autopilot Session', { unattended: true, orchestrator: true }],
    ['an unattended Session without the guard of its writes to GitHub', { unattended: true, startReview }],
    ['a Product Session', { kind: 'product', startReview }],
    ['a run worfy gave no way to start reviews', { unattended: true, pushGuard }],
  ])('is not given to %s', async (_what, request) => {
    const given = await options(request)
    expect(given.mcpServers ?? {}).not.toHaveProperty(REVIEW_SERVER_NAME)
    expect(given.systemPrompt.append ?? '').not.toContain('worfy Review mode')
  })
})

describe('the way to start a review draft', () => {
  const approval: ScheduleApproval = {
    runTemp: '/nowhere/run-temp',
    launch: { mode: () => 'on', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'allow', rule: 'inside-worktree', hint: null, targets: [] }) },
    judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
    close: () => Promise.resolve(),
  }

  it("reaches the agent of a run's Session, and no process of it once a person has it; a person's Session has none", async () => {
    const requests: QueryRequest[] = []
    const play = fakeQueryFactory({ scriptsDir: join(process.cwd(), 'test', 'fixtures', 'agent-scripts'), script: 'turn' })
    const claude = claudeSessions((request) => {
      requests.push(request)
      return play(request)
    })
    const sessions = new SessionRegistry({ sessionsOf: () => claude })
    registry = sessions
    const nodes = new NodeSessions({
      layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
      projectPath: () => repo,
      registry: sessions,
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      claude: () => Promise.resolve({ live: [], history: [] }),
      isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
      broadcast: () => undefined,
      publish: () => undefined,
    })
    const run = await canvasRunSessions(nodes)({ projectId: PROJECT, cwd: repo, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval, null, { run: 'run-1', start: startReview }), text: 'Review.' })
    await vi.waitFor(() => expect(requests).toHaveLength(1), WAIT)
    expect(requests[0]).toMatchObject({ unattended: true, startReview })
    expect(requests[0]?.pushGuard).toBeDefined()
    expect(requests[0]?.environment).toMatchObject({ WORFY_SCHEDULED_RUN: '1', WORFY_SCHEDULED_RUN_ID: 'run-1' })

    await vi.waitFor(() => expect(sessions.get(run.sessionId()).state).toBe('idle'), WAIT)
    await run.giveBack()
    await sessions.get(run.sessionId()).restart()
    await vi.waitFor(() => expect(requests).toHaveLength(2), WAIT)
    expect(requests[1]).not.toHaveProperty('startReview')

    const mine = nodes.create(PROJECT)
    sessions.get(mine.sessionId).send('Hello.')
    await vi.waitFor(() => expect(requests).toHaveLength(3), WAIT)
    expect(requests[2]).not.toHaveProperty('startReview')
  })
})
