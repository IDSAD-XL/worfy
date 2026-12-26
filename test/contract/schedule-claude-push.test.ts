// The push of a scheduled run on Claude Code (worfy-schedules ticket 06; ADR-0118, how Q1 of the spec holds, variant
// (d)): over the real Session registry, Node Sessions and Claude driver on the fake agent (WORFY_AGENT=fake), whose
// PreToolUse hooks are the ones sessionOptions() gives Claude Code. A `git push` of the run's Session asks the run's
// judgePush and then waits for the owner on the Session's gate; once the Session is given to a person, a push of theirs
// is never put to the run's judgePush and never parked. A Session worfy continues after a restart (ADR-0108) gets the
// run's freshly opened launch, so its push waits for the owner again. A comment and a review wait the same way, and the
// folder of the Project's private skills reaches the run's Session, not an Autopilot one (worfy-polish ticket 369).
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalRequest } from '../../src/main/agent/auto-approve/policy'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { SessionRegistry } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { canvasRunResume, canvasRunSessions, scheduleLaunch, type RunSession } from '../../src/main/schedules/run'
import { sessionOptions } from '../../src/main/vendors/claude/options'
import { POST_DENIED_MESSAGE, PUSH_DENIED_MESSAGE, scheduledPushGuard, type ScheduledPush } from '../../src/main/vendors/claude/push-guard'
import { fakePreToolUse } from '../../src/main/vendors/claude/query'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { AutoApprovalMode } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const AGENT_SCRIPTS = join(REPO, 'test', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-000006b0'
const WAIT_MS = ms(10_000)
const runtime = { packaged: false, resourcesPath: '/nowhere', platform: process.platform, arch: process.arch }

let scratch: string
let worktree: string
let registry: SessionRegistry | null = null

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sch06-claude-')))
  worktree = join(scratch, 'repo', '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(() => {
  registry?.closeAll()
  registry = null
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The run's policy: its judge allows everything, judgePush puts every push to the owner, and both count their calls. */
function policy(mode: AutoApprovalMode = 'on', answer: 'ask' | 'refuse' = 'ask'): ScheduleApproval & { pushes: ApprovalRequest[] } {
  const pushes: ApprovalRequest[] = []
  return {
    pushes,
    runTemp: '/nowhere/run-temp',
    launch: { mode: () => mode, environment: () => ({}), judge: () => Promise.resolve({ outcome: 'allow', rule: 'inside-worktree', hint: null, targets: [] }) },
    judgePush: (request) => {
      pushes.push(request)
      return Promise.resolve(answer === 'refuse' ? { answer, decision: { outcome: 'hard-deny', rule: 'hard:force-push', hint: 'No force push.', targets: [] } } : { answer, decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } })
    },
    close: () => Promise.resolve(),
  }
}

/** The scripts of the fake agent with the push of schedule-push.jsonl replaced by `command`. */
function scriptsWith(command: string): string {
  const scripts = join(scratch, 'agent-scripts')
  mkdirSync(scripts)
  writeFileSync(join(scripts, 'schedule-push.jsonl'), readFileSync(join(AGENT_SCRIPTS, 'schedule-push.jsonl'), 'utf8').replaceAll('git push -u origin HEAD', command))
  return scripts
}

function setup(scriptsDir = AGENT_SCRIPTS) {
  const calls: FakeCall[] = []
  /** The extra folders Claude Code would get at each start of a Session. */
  const directories: (string[] | undefined)[] = []
  // Claude Code runs the PreToolUse hooks sessionOptions() gives it; the fake agent runs the same ones.
  const claude = claudeSessions(
    fakeQueryFactory({
      scriptsDir,
      script: 'schedule-push',
      record: (call) => calls.push(call),
      preToolUse: (request) => {
        const options = sessionOptions({ cwd: request.cwd, env: {}, runtime, unattended: request.unattended === true, privateSkills: request.privateSkills, ...(request.pushGuard === undefined ? {} : { pushGuard: request.pushGuard }) })
        directories.push(options.additionalDirectories)
        return Promise.resolve(fakePreToolUse(options.hooks))
      },
    }),
  )
  const sessions = new SessionRegistry({ sessionsOf: () => claude })
  registry = sessions
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const nodes = new NodeSessions({
    layout,
    projectPath: () => join(scratch, 'repo'),
    registry: sessions,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    claude: () => Promise.resolve({ live: [], history: [] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: () => undefined,
  })
  const events: { sessionId: string; event: AgentEvent }[] = []
  const follow = (session: RunSession): void => {
    session.observe((sessionId, event) => events.push({ sessionId, event }))
  }
  const requests = (): Extract<AgentEvent, { type: 'permission_request' }>[] => events.map(({ event }) => event).filter((event): event is Extract<AgentEvent, { type: 'permission_request' }> => event.type === 'permission_request')
  const permissions = (): Extract<FakeCall, { kind: 'permission' }>[] => calls.filter((call): call is Extract<FakeCall, { kind: 'permission' }> => call.kind === 'permission')
  const answer = (session: RunSession, n: number, option: 'allow' | 'deny'): boolean => sessions.get(session.sessionId()).answerPermission(requests()[n]!.requestId, option)
  return { nodes, sessions, events, follow, requests, permissions, answer, directories }
}

describe('a scheduled run on Claude Code: the push hook', () => {
  it("a push of the run's Session waits for the owner; once given to a person, theirs is not put to the run's policy", async () => {
    const h = setup()
    const approval = policy()
    const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval), text: 'Audit.' })
    h.follow(session)

    await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.requests()[0]).toMatchObject({ toolName: 'Bash', parked: { rule: 'git-push' } })
    expect(approval.pushes).toEqual([expect.objectContaining({ tool: 'Bash', input: expect.objectContaining({ command: 'git push -u origin HEAD' }) })])
    expect(h.answer(session, 0, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.permissions()[0]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining(PUSH_DENIED_MESSAGE) })
    await vi.waitFor(() => expect(h.events.some(({ event }) => event.type === 'result')).toBe(true), { timeout: WAIT_MS })

    await session.giveBack()
    h.sessions.get(session.sessionId()).send('Push it.')
    await vi.waitFor(() => expect(h.requests()).toHaveLength(2), { timeout: WAIT_MS })
    expect(h.requests()[1]?.parked).toBeUndefined()
    expect(approval.pushes).toHaveLength(1)
    expect(h.answer(session, 1, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(2), { timeout: WAIT_MS })
  })

  // ADR-0098, Amendment 2026-12-26 (worfy-polish ticket 497): the question about a push is a permission request, a refusal of the hook is none.
  it('Auto-approval All: a push goes through without waiting for the owner; one the hook refuses stays refused', async () => {
    const h = setup()
    const start = { projectId: PROJECT, cwd: worktree, vendor: 'claude' as const, model: 'claude-opus-5-5', text: 'Audit.' }
    const session = await canvasRunSessions(h.nodes)({ ...start, launch: scheduleLaunch(policy('all')) })
    h.follow(session)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.permissions()[0]?.result.behavior).toBe('allow')
    expect(h.requests()).toEqual([])

    await canvasRunSessions(h.nodes)({ ...start, launch: scheduleLaunch(policy('all', 'refuse')) })
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(2), { timeout: WAIT_MS })
    expect(h.permissions()[1]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining('No force push.') })
  })

  // The value of `-u` is not the program (audit-2026-12-21 ticket 02).
  it('a push behind a wrapper with an option value, `env -u X git push`, waits for the owner and is refused on Deny', async () => {
    const h = setup(scriptsWith('env -u X git push'))
    const approval = policy()
    const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval), text: 'Audit.' })
    h.follow(session)

    await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.requests()[0]).toMatchObject({ toolName: 'Bash', parked: { rule: 'git-push' } })
    expect(approval.pushes).toEqual([expect.objectContaining({ input: expect.objectContaining({ command: 'env -u X git push' }) })])
    expect(h.answer(session, 0, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.permissions()[0]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining(PUSH_DENIED_MESSAGE) })
  })

  // The review skill of the Project posts through the last of these (worfy-polish ticket 369).
  it.each(['gh pr comment 7 --body ok', 'gh pr review 7 --approve', 'gh api --method POST repos/acme/shop/pulls/7/reviews --input review-7.json'])(
    'a comment or a review of the run waits for the owner and is refused on Deny: %s',
    async (command) => {
      const h = setup(scriptsWith(command))
      const approval = policy()
      const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval, '/p/state/human-review'), text: '/human-review' })
      h.follow(session)

      await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
      expect(h.requests()[0]).toMatchObject({ toolName: 'Bash', input: { command }, parked: {} })
      expect(approval.pushes).toHaveLength(1)
      expect(h.permissions()).toEqual([])
      expect(h.answer(session, 0, 'deny')).toBe(true)
      await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
      expect(h.permissions()[0]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining(POST_DENIED_MESSAGE) })
    },
  )

  it("the folder of the Project's private skills reaches the run's Session, after a restart too, and no Autopilot one", async () => {
    const SKILLS = '/p/state/human-review'
    const h = setup()
    const start = { projectId: PROJECT, cwd: worktree, vendor: 'claude' as const, model: 'claude-opus-5-5', text: '/human-review' }
    const session = await canvasRunSessions(h.nodes)({ ...start, launch: scheduleLaunch(policy(), SKILLS) })
    await vi.waitFor(() => expect(h.directories).toEqual([[SKILLS]]), { timeout: WAIT_MS })
    const sessionId = session.sessionId()
    await session.close()
    await canvasRunResume(h.nodes, { projectId: PROJECT, nodeId: session.nodeId, sessionId, cwd: worktree, vendor: 'claude', text: 'worfy was restarted: go on.' })(scheduleLaunch(policy(), SKILLS))
    await vi.waitFor(() => expect(h.directories).toEqual([[SKILLS], [SKILLS]]), { timeout: WAIT_MS })
    // Autopilot has the policy without judgePush: a folder put into its launch by mistake goes no further.
    const { launch } = policy()
    await canvasRunSessions(h.nodes)({ ...start, launch: { unattended: true, privateSkills: SKILLS, approval: launch } })
    await vi.waitFor(() => expect(h.directories).toEqual([[SKILLS], [SKILLS], undefined]), { timeout: WAIT_MS })
  })

  // Every shell tool of Claude Code, not Bash alone (audit-2026-12-21 ticket 25). The policy knows no Monitor, so it is
  // asked about the Bash command it is: a force push through Monitor meets the hard deny of Bash.
  it.each([
    ['PowerShell', 'PowerShell', { command: 'git push -u origin HEAD', description: 'Push' }],
    ['Monitor', 'Bash', { command: 'git push -u origin HEAD 2>&1', description: 'Push', timeout_ms: 60_000 }],
  ])('a push through %s waits for the owner and is refused on Deny; the policy is asked about %s', async (tool, judged, input) => {
    const scripts = join(scratch, 'agent-scripts')
    mkdirSync(scripts)
    const lines = readFileSync(join(AGENT_SCRIPTS, 'schedule-push.jsonl'), 'utf8').split('\n').map((line) => {
      if (!line.startsWith('{"fake": "permission"')) return line
      return JSON.stringify({ ...(JSON.parse(line) as object), toolName: tool, input })
    })
    writeFileSync(join(scripts, 'schedule-push.jsonl'), lines.join('\n'))
    const h = setup(scripts)
    const approval = policy()
    const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(approval), text: 'Audit.' })
    h.follow(session)

    await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.requests()[0]).toMatchObject({ toolName: tool, parked: { rule: 'git-push' } })
    expect(approval.pushes).toEqual([{ tool: judged, input }])
    expect(h.answer(session, 0, 'deny')).toBe(true)
    await vi.waitFor(() => expect(h.permissions()).toHaveLength(1), { timeout: WAIT_MS })
    expect(h.permissions()[0]?.result).toMatchObject({ behavior: 'deny', message: expect.stringContaining(PUSH_DENIED_MESSAGE) })
  })

  it('a Monitor without a push goes through unasked: a log it follows, a pull request it reads, a WebSocket', async () => {
    const judge = vi.fn<ScheduledPush['judge']>()
    const park = vi.fn<ScheduledPush['park']>()
    const guard = scheduledPushGuard({ active: () => true, judge, park })
    for (const input of [{ command: 'tail -f a.log' }, { command: 'gh pr view 1' }, { command: 'sort < list.txt' }, { ws: { url: 'wss://example.com/feed' } }]) {
      expect(await guard('Monitor', input, worktree, { toolUseId: 't1', signal: new AbortController().signal })).toEqual({ allow: true })
    }
    expect(judge).not.toHaveBeenCalled()
    expect(park).not.toHaveBeenCalled()
  })

  it("a Session continued after a restart gets the run's freshly opened launch: its push waits for the owner again", async () => {
    const h = setup()
    const first = policy()
    const session = await canvasRunSessions(h.nodes)({ projectId: PROJECT, cwd: worktree, vendor: 'claude', model: 'claude-opus-5-5', launch: scheduleLaunch(first), text: 'Audit.' })
    h.follow(session)
    await vi.waitFor(() => expect(h.requests()).toHaveLength(1), { timeout: WAIT_MS })
    const sessionId = session.sessionId()
    await session.close()

    const fresh = policy()
    const resumed = await canvasRunResume(h.nodes, { projectId: PROJECT, nodeId: session.nodeId, sessionId, cwd: worktree, vendor: 'claude', text: 'worfy was restarted: go on.' })(scheduleLaunch(fresh))
    h.follow(resumed)
    await vi.waitFor(() => expect(h.requests()).toHaveLength(2), { timeout: WAIT_MS })
    expect(h.requests()[1]).toMatchObject({ toolName: 'Bash', parked: { rule: 'git-push' } })
    expect(fresh.pushes).toHaveLength(1)
    expect(h.sessions.get(resumed.sessionId()).unattended).toBe(true)
    expect(h.answer(resumed, 1, 'deny')).toBe(true)
  })
})
