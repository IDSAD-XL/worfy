// A permission request of a Subagent in the background outlives the turn of the main thread (worfy-polish ticket 408),
// attended and parked by Auto-approval, on the fake agent: the answer given after the turn reaches the Subagent that
// asked, and each way the Session takes such a request off by itself. The test asks as Claude Code does, through
// canUseTool of the running process with the Subagent's `agentID`, and leaves the request's signal alone unless it says so.
// Such a request does not hold off the quiet mark of the turn either (worfy-polish ticket 413), unless the turn waits for it.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaunchApproval } from '../../src/main/agent/auto-approve/run-approval'
import { PARK_EXPIRED_HINT, PARK_LIMIT_MS } from '../../src/main/agent/auto-approve/park'
import { fakeQueryFactory, FakeReleases } from '../../src/main/agent/fake-query'
import { UNKNOWN_AGENT } from '../../src/main/agent/permissions'
import { PROFILE_CHANGE_SUBJECT, profileChangeAsker } from '../../src/main/agent/profile-change'
import { NO_OUTSIDE_SIGNS, type QuietWatch } from '../../src/main/agent/session/quiet-signs'
import { SessionRegistry, type QueryRequest, type Session } from '../../src/main/agent/session'
import { sessionsOf } from '../../src/main/ipc/update'
import { idle } from '../../src/main/update/idle'
import { CANCELLED_MESSAGE, claudeSessions } from '../../src/main/vendors/claude/session'
import type { SessionStart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const ids = { session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000001' }
const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', tools: ['Bash', 'Agent'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', ...ids }
const cleared = { ...init, session_id: '00000000-0000-4000-8000-00000000c1ea' }
const task = (task_id: string, task_type = 'local_agent') => ({ task_id, task_type, description: 'Review the diff' })
const tasks = (...live: ReturnType<typeof task>[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: live, ...ids })
const ended = (task_id: string) => ({ type: 'system', subtype: 'task_notification', task_id, status: 'completed', output_file: '', summary: 'done', ...ids })
const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, ...ids }
const release = (name: string) => ({ fake: 'wait_release', name })
const message = { fake: 'wait_message' }

const CANCELLED = { behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true }

let base: string
let registry: SessionRegistry
let releases: FakeReleases
let requests: QueryRequest[]
/** What the driver got to start the Session with: its gate among it. */
let started: SessionStart | null
let events: AgentEvent[]

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-permissions-background-')))
  mkdirSync(join(base, 'project'))
  mkdirSync(join(base, 'scripts'))
  requests = []
  started = null
  events = []
  releases = new FakeReleases()
})

afterEach(() => {
  vi.useRealTimers()
  registry.closeAll()
  removeTestTree(base)
})

const PARKS: LaunchApproval = { mode: () => 'on', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'park', rule: 'outside-roots', hint: null, targets: ['/x/build'] }), parks: () => true }

/** A Session whose turn runs over `lines`; `parks`: an unattended one, whose requests Auto-approval parks; `quiet`: how it watches its turns; `waits`: its Vendor's Subagents all work beside the turn, and whether the turn waits for them now (Codex). */
async function turn(lines: unknown[], { parks = false, quiet = {} as Partial<QuietWatch>, waits = undefined as (() => boolean) | undefined } = {}): Promise<Session> {
  writeFileSync(join(base, 'scripts', 'turn.jsonl'), [message, init, ...lines].map((line) => JSON.stringify(line)).join('\n') + '\n')
  const factory = fakeQueryFactory({ scriptsDir: join(base, 'scripts'), script: 'turn', record: () => undefined, releases })
  const claude = claudeSessions((request) => {
    requests.push(request)
    return factory(request)
  }, { model: () => null, effort: () => null })
  registry = new SessionRegistry({
    start: (opts) => {
      started = opts
      const handle = claude.start(opts)
      return waits === undefined ? handle : handle.then((each) => Object.assign(each, { waitsForSubagents: waits }))
    },
    resume: (id, opts) => claude.resume(id, opts),
  }, undefined, undefined, quiet)
  const sink = (_id: string, event: AgentEvent): void => void events.push(event)
  const session = parks
    ? registry.start(join(base, 'project'), undefined, sink, DEFAULT_SETTINGS, { unattended: true, approval: PARKS })
    : registry.start(join(base, 'project'), undefined, sink, { ...DEFAULT_SETTINGS, permissionMode: 'default' })
  await vi.waitFor(() => expect(session.state).toBe('idle'))
  session.send('review it in the background')
  await vi.waitFor(() => expect(events.some((event) => event.type === 'init')).toBe(true))
  return session
}

interface Asked {
  /** What the asker got; undefined while it waits. */
  answer: () => unknown
  requestId: string
  withdraw: () => void
}

/** A Bash call the Subagent `agent` (null: the main thread) asks about, once its request is open. */
async function ask(agent: string | null, command: string): Promise<Asked> {
  const wait = new AbortController()
  let answer: unknown
  void requests[0]!.canUseTool('Bash', { command }, { signal: wait.signal, toolUseID: `toolu_${command}`, ...(agent === null ? {} : { agentID: agent }) }).then((got) => (answer = got))
  const opened = () => events.find((event) => event.type === 'permission_request' && (event.input as { command?: string }).command === command)
  await vi.waitFor(() => expect(opened()).toBeDefined())
  return { answer: () => answer, requestId: (opened() as { requestId: string }).requestId, withdraw: () => wait.abort() }
}

/** A call of `profile_propose`, as the canvas makes it: the tool is not told which thread called. */
async function propose(): Promise<Asked> {
  const wait = new AbortController()
  let answer: unknown
  void profileChangeAsker(started!)({ field: 'workflow.ci_check', current: null, proposed: 'ci-ok', reason: 'one check covers every job' }, wait.signal).then((got) => (answer = got))
  const opened = () => events.find((event) => event.type === 'permission_request' && event.subject === PROFILE_CHANGE_SUBJECT)
  await vi.waitFor(() => expect(opened()).toBeDefined())
  return { answer: () => answer, requestId: (opened() as { requestId: string }).requestId, withdraw: () => wait.abort() }
}

const results = () => events.filter((event) => event.type === 'result').length
const open = (session: Session): string[] => session.openRequests().map((request) => request.requestId)
/** Lets the turn go to its end, and what the Session does at it. */
async function endTurn(session: Session, name = 'turn'): Promise<void> {
  const before = results()
  releases.release(name)
  await vi.waitFor(() => expect(results()).toBe(before + 1))
  await vi.waitFor(() => expect(session.state).toBe('idle'))
}
const listed = (session: Session, ...live: string[]) => vi.waitFor(() => expect(session.backgroundTasks().map((each) => each.taskId)).toEqual(live))

describe('a request of a Subagent in the background waits on after the end of the turn', () => {
  it('attended: the answer given then reaches the Subagent that asked, and no other request', async () => {
    const session = await turn([tasks(task('t1'), task('t2')), release('turn'), result, release('rest')])
    await listed(session, 't1', 't2')
    const first = await ask('t1', 'rm -rf one')
    const second = await ask('t2', 'rm -rf two')
    expect(session.state).toBe('needs_permission')
    await endTurn(session)
    expect(open(session)).toEqual([first.requestId, second.requestId])
    // The Session itself is idle and takes a message; it is not free for a restart.
    expect(sessionsOf(registry)).toEqual([{ state: 'idle', backgroundTasks: 2, openRequests: 2, messageGoes: false }])

    expect(session.answerPermission(second.requestId, 'allow')).toBe(true)
    await vi.waitFor(() => expect(second.answer()).toEqual({ behavior: 'allow', updatedInput: { command: 'rm -rf two' } }))
    expect(first.answer()).toBeUndefined()
    expect(session.state).toBe('idle')
    expect(session.answerPermission(first.requestId, 'deny')).toBe(true)
    await vi.waitFor(() => expect(first.answer()).toMatchObject({ behavior: 'deny' }))
    expect(first.answer()).not.toHaveProperty('interrupt')
    expect(open(session)).toEqual([])
  })

  it("a request of the main thread ends with its turn; one of a Subagent worfy cannot place waits while any lives", async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, release('rest')])
    await listed(session, 't1')
    const own = await ask(null, 'rm -rf own')
    const nested = await ask('inside-t1', 'rm -rf nested')
    await endTurn(session)
    await vi.waitFor(() => expect(own.answer()).toEqual(CANCELLED))
    expect(open(session)).toEqual([nested.requestId])
    expect(nested.answer()).toBeUndefined()
  })

  it('a question of a Subagent, too: the answer given after the turn reaches it', async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, release('rest')])
    await listed(session, 't1')
    const questions = [{ question: 'Which cache?', header: 'Cache', multiSelect: false, options: [{ label: 'Memory', description: 'In the process' }, { label: 'Disk', description: 'In a file' }] }]
    const reply = requests[0]!.canUseTool('AskUserQuestion', { questions }, { signal: new AbortController().signal, toolUseID: 'toolu_q', agentID: 't1' })
    await vi.waitFor(() => expect(open(session)).toHaveLength(1))
    await endTurn(session)
    expect(open(session)).toHaveLength(1)
    expect(session.answerQuestion(open(session)[0] ?? '', [{ selected: ['Disk'], other: null }])).toBe(true)
    expect(await reply).toMatchObject({ behavior: 'allow', updatedInput: { answers: { 'Which cache?': 'Disk' } } })
  })

  it('a proposed Profile change, whose caller worfy does not know: it waits while a Subagent lives, and names no one', async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, release('rest')])
    await listed(session, 't1')
    const asked = await propose()
    await endTurn(session)
    expect(open(session)).toEqual([asked.requestId])
    expect(JSON.stringify([events, session.openRequests()])).not.toContain(UNKNOWN_AGENT)
    session.answerPermission(asked.requestId, 'allow')
    await vi.waitFor(() => expect(asked.answer()).toBe('accept'))
  })

  it('an agent that never listed its tasks: the request waits, and the Session is not free', async () => {
    const session = await turn([release('turn'), result, release('rest')])
    const asked = await ask('t1', 'rm -rf one')
    await endTurn(session)
    expect(open(session)).toEqual([asked.requestId])
    expect(idle({ sessions: () => sessionsOf(registry), autopilot: () => [] })).toBe(false)
    session.answerPermission(asked.requestId, 'allow')
    expect(idle({ sessions: () => sessionsOf(registry), autopilot: () => [] })).toBe(true)
  })

  it('the turn the report of another Subagent starts: needs_permission while it runs, and its end leaves the request', async () => {
    const session = await turn([tasks(task('t1'), task('t2')), release('turn'), result, release('report'), tasks(task('t2')), init, release('next'), result, release('rest')])
    await listed(session, 't1', 't2')
    const asked = await ask('t2', 'rm -rf two')
    await endTurn(session)
    releases.release('report')
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    await endTurn(session, 'next')
    expect(open(session)).toEqual([asked.requestId])
    session.answerPermission(asked.requestId, 'allow')
    await vi.waitFor(() => expect(asked.answer()).toMatchObject({ behavior: 'allow' }))
  })

  it('a message of the person starts the next turn: answered in it, the turn goes on as busy', async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, message, init, release('next'), result, release('rest')])
    await listed(session, 't1')
    const asked = await ask('t1', 'rm -rf one')
    await endTurn(session)
    expect(session.send('and the docs?')).toBe('sent')
    expect(session.state).toBe('needs_permission')
    session.answerPermission(asked.requestId, 'allow')
    expect(session.state).toBe('busy')
    await endTurn(session, 'next')
  })

  it('parked by Auto-approval: the owner answers after the turn, and the Subagent goes on', async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, release('rest')], { parks: true })
    await listed(session, 't1')
    const asked = await ask('t1', 'rm -rf one')
    await endTurn(session)
    expect(session.parkedRequests()).toBe(1)
    session.answerPermission(asked.requestId, 'allow')
    await vi.waitFor(() => expect(asked.answer()).toMatchObject({ behavior: 'allow' }))
    expect(events.flatMap((event) => (event.type === 'auto_approval' ? [event.outcome] : []))).toEqual(['park', 'park-answered'])
  })

  it('parked by Auto-approval: with no answer it ends at its 60 minutes, not before, and says so', async () => {
    const session = await turn([tasks(task('t1')), release('turn'), result, release('rest')], { parks: true })
    await listed(session, 't1')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let answer: unknown
    void requests[0]!.canUseTool('Bash', { command: 'rm -rf one' }, { signal: new AbortController().signal, toolUseID: 'toolu_1', agentID: 't1' }).then((got) => (answer = got))
    await vi.advanceTimersByTimeAsync(PARK_LIMIT_MS / 2)
    releases.release('turn')
    await vi.advanceTimersByTimeAsync(PARK_LIMIT_MS / 2 - 1000)
    expect(session.state).toBe('idle')
    expect(session.parkedRequests()).toBe(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(session.parkedRequests()).toBe(0)
    expect(answer).toMatchObject({ behavior: 'deny', message: expect.stringContaining(PARK_EXPIRED_HINT) as string })
    expect(answer).not.toHaveProperty('interrupt')
  })
})

describe('what takes such a request off', () => {
  /** A Session idle after its turn, with a request of `agent` that waits on, and what the script does when `next` is released. */
  async function waits(agent: string, live: ReturnType<typeof task>[], then: unknown[], parks = false): Promise<{ session: Session; asked: Asked }> {
    const session = await turn([tasks(...live), release('turn'), result, release('then'), ...then, release('rest')], { parks })
    await listed(session, ...live.map((each) => each.task_id))
    const asked = await ask(agent, 'rm -rf it')
    await endTurn(session)
    expect(open(session)).toEqual([asked.requestId])
    return { session, asked }
  }
  const gone = async (session: Session, asked: Asked): Promise<void> => {
    await vi.waitFor(() => expect(asked.answer()).toBeDefined())
    expect(open(session)).toEqual([])
    expect(events.filter((event) => event.type === 'permission_resolved')).toMatchObject([{ requestId: asked.requestId, decision: 'cancelled' }])
  }

  it('its Subagent leaves the list of live tasks, while another lives; the request of the other stays', async () => {
    const { session, asked } = await waits('t1', [task('t1'), task('t2')], [tasks(task('t2'))])
    const other = await ask('t2', 'rm -rf other')
    releases.release('then')
    await vi.waitFor(() => expect(asked.answer()).toBeDefined())
    expect(open(session)).toEqual([other.requestId])
    expect(other.answer()).toBeUndefined()
  })

  it('its Subagent told its end, though the list never named it (one inside another Subagent)', async () => {
    const { session, asked } = await waits('inside-t1', [task('t1')], [ended('t2'), ended('inside-t1')])
    releases.release('then')
    await gone(session, asked)
    expect(session.backgroundTasks()).toHaveLength(1)
  })

  it('a late report of an earlier run of a Subagent still at work takes nothing off', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [ended('t1'), tasks(task('t1'), task('t2'))])
    releases.release('then')
    await listed(session, 't1', 't2')
    expect(open(session)).toEqual([asked.requestId])
  })

  it('the last Subagent ended, whoever asked; a background shell that runs on asks nothing', async () => {
    const { session, asked } = await waits('inside-t1', [task('t1'), task('dev-server', 'local_bash')], [tasks(task('dev-server', 'local_bash'))])
    releases.release('then')
    await gone(session, asked)
    expect(session.backgroundTasks()).toHaveLength(1)
  })

  it('the last Subagent ended while a turn ran: at the end of that turn', async () => {
    const { session, asked } = await waits('inside-t1', [task('t1')], [init, tasks(), release('next'), result])
    releases.release('then')
    await listed(session)
    expect(open(session)).toEqual([asked.requestId])
    await endTurn(session, 'next')
    await gone(session, asked)
  })

  it('Claude Code withdraws it: the Subagent was stopped', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [])
    asked.withdraw()
    await gone(session, asked)
  })

  it('the person stops the next turn: the refusal says so', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [init, { fake: 'wait_interrupt' }, result])
    releases.release('then')
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    expect(await session.interrupt()).toBe(true)
    await gone(session, asked)
    expect(asked.answer()).toEqual(CANCELLED)
  })

  it('/clear: another conversation begins, though the Subagent still runs', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [cleared])
    releases.release('then')
    await gone(session, asked)
    expect(session.backgroundTasks()).toHaveLength(1)
    expect(events).toContainEqual(expect.objectContaining({ type: 'renamed', newConversation: true }))
  })

  it('the Session closes', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [])
    session.close()
    await gone(session, asked)
  })

  it('the agent dies', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [{ fake: 'crash', error: 'Claude Code process exited with code 1' }])
    releases.release('then')
    await gone(session, asked)
    expect(session.state).toBe('error')
  })

  describe('a proposed Profile change, whose caller worfy does not know', () => {
    /** The Session idle after its turn with the proposal open; `next`: what the script does once released. */
    async function proposed(then: unknown[], live = [task('t1')]): Promise<{ session: Session; asked: Asked }> {
      const session = await turn([tasks(...live), release('turn'), result, release('then'), ...then, release('rest')])
      await listed(session, ...live.map((each) => each.task_id))
      const asked = await propose()
      await endTurn(session)
      return { session, asked }
    }

    it('no Subagent lives: the end of the turn', async () => {
      const { session, asked } = await proposed([], [])
      await gone(session, asked)
      expect(asked.answer()).toBe('cancelled')
    })

    it.each([
      ['the last Subagent ended', [tasks()], async () => undefined],
      ['/clear', [cleared], async () => undefined],
      ['Interrupt of the next turn', [init, { fake: 'wait_interrupt' }, result], async (session: Session) => {
        await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
        expect(await session.interrupt()).toBe(true)
      }],
      ['the Session closes', [], async (session: Session) => session.close()],
    ] as const)('%s', async (_name, then, act) => {
      const { session, asked } = await proposed([...then])
      expect(open(session)).toEqual([asked.requestId])
      releases.release('then')
      await act(session)
      await gone(session, asked)
    })
  })

  it('a Force stop of the run', async () => {
    const forced = await waits('t1', [task('t1')], [], true)
    await forced.session.halt()
    await gone(forced.session, forced.asked)
  })

  it('a graceful stop of the run', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [], true)
    session.releaseParked()
    await gone(session, asked)
  })

  it('not a Restart while its Subagent is listed: it is refused, and the request stays', async () => {
    const { session, asked } = await waits('t1', [task('t1')], [])
    expect(await session.restart()).toMatchObject({ restarted: false })
    expect(open(session)).toEqual([asked.requestId])
  })

  it('a Restart of an agent that never listed its tasks', async () => {
    const session = await turn([release('turn'), result, release('rest')])
    const asked = await ask('t1', 'rm -rf it')
    await endTurn(session)
    expect(await session.restart()).toMatchObject({ restarted: true })
    await gone(session, asked)
  })
})

describe('a turn that hangs while a request of a background Subagent waits is marked quiet (worfy-polish ticket 413)', () => {
  const MIN = 60_000
  const START = 1_790_000_000_000
  let now: number
  beforeEach(() => {
    now = START
  })
  const quiet = (): Partial<QuietWatch> => ({ markMs: 10 * MIN, lookMs: 10, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve(NO_OUTSIDE_SIGNS) })
  const marks = () => events.flatMap((event) => (event.type === 'quiet' ? [event.quietSince] : []))
  const looks = () => new Promise((resolve) => setTimeout(resolve, 80))
  const watched = async (lines: unknown[], ...live: ReturnType<typeof task>[]): Promise<Session> => {
    const session = await turn([tasks(...live), release('turn'), result, ...lines, release('rest')], { quiet: quiet() })
    await listed(session, ...live.map((each) => each.task_id))
    return session
  }

  it('asked in this turn: the quiet counts from the last sign of life, and the answer neither ends it nor starts it over', async () => {
    const session = await watched([], task('t1'))
    now = START + 4 * MIN
    const asked = await ask('t1', 'rm -rf one')
    expect(session.state).toBe('needs_permission')
    now = START + 9 * MIN
    await looks()
    expect(marks()).toEqual([])
    now = START + 11 * MIN
    await vi.waitFor(() => expect(session.controls().quietSince).toBe(START))
    expect(marks()).toEqual([START])
    expect(session.state).toBe('needs_permission')
    expect(open(session)).toEqual([asked.requestId])

    session.answerPermission(asked.requestId, 'allow')
    expect(session.state).toBe('busy')
    expect(session.controls().quietSince).toBe(START)
    await endTurn(session)
    expect(session.controls().quietSince).toBeNull()
  })

  it('a turn already quiet stays so when the request comes, and the windows hear it again after the state, which ends the quiet there', async () => {
    const session = await watched([], task('t1'))
    now = START + 11 * MIN
    await vi.waitFor(() => expect(marks()).toEqual([START]))
    await ask('t1', 'rm -rf one')
    expect(session.controls().quietSince).toBe(START)
    expect(marks()).toEqual([START, START])
    expect(events.at(-1)).toMatchObject({ type: 'quiet', quietSince: START })
  })

  it('asked before this turn, by whom worfy cannot tell: the turn does not wait for it', async () => {
    const session = await watched([release('next'), init, release('second'), result], task('t1'))
    await propose()
    await endTurn(session)
    now = START + 60 * MIN
    releases.release('next')
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    now = START + 71 * MIN
    await vi.waitFor(() => expect(marks()).toEqual([START + 60 * MIN]))
  })

  it('asked before this turn, which waits for its Subagents now (Codex): the quiet is held off until it no longer does', async () => {
    let waiting = false
    const session = await turn([release('turn'), result, release('next'), init, release('second'), result, release('rest')], { quiet: quiet(), waits: () => waiting })
    await ask('thread-1', 'rm -rf one')
    await endTurn(session)
    waiting = true
    releases.release('next')
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'))
    now = START + 40 * MIN
    await looks()
    expect(marks()).toEqual([])
    waiting = false
    await looks()
    now = START + 51 * MIN
    await vi.waitFor(() => expect(marks()).toEqual([START + 40 * MIN]))
  })

  it.each([
    ['the main agent', () => ask(null, 'rm -rf own')],
    ['a Subagent that is no background task: the turn may wait for it', () => ask('in-front', 'rm -rf front')],
    ['a tool that does not say who called it', () => propose()],
  ])('a request of %s holds the quiet off, beside one of the background; once it is off, the quiet counts from there', async (_who, asks) => {
    const session = await watched([], task('t1'))
    await ask('t1', 'rm -rf one')
    const own = await asks()
    now = START + 40 * MIN
    await looks()
    expect(marks()).toEqual([])
    own.withdraw()
    await vi.waitFor(() => expect(open(session)).not.toContain(own.requestId))
    expect(session.state).toBe('needs_permission')
    await looks()
    expect(marks()).toEqual([])
    now = START + 51 * MIN
    await vi.waitFor(() => expect(marks()).toEqual([START + 40 * MIN]))
  })

  it('a request of the main agent ends a quiet that was marked', async () => {
    const session = await watched([], task('t1'))
    await ask('t1', 'rm -rf one')
    now = START + 11 * MIN
    await vi.waitFor(() => expect(marks()).toEqual([START]))
    await ask(null, 'rm -rf own')
    expect(marks()).toEqual([START, null])
    expect(session.controls().quietSince).toBeNull()
  })

  it('the event of the request says whether the turn goes on beside it, and only then', async () => {
    const session = await watched([], task('t1'))
    await ask('t1', 'rm -rf one')
    await ask(null, 'rm -rf own')
    await ask('in-front', 'rm -rf front')
    expect(session.openRequests().map((request) => request.background)).toEqual([true, undefined, undefined])
    expect(session.openRequests()[1]).not.toHaveProperty('background')
    const questions = [{ question: 'Which cache?', header: 'Cache', multiSelect: false, options: [{ label: 'Memory', description: 'In the process' }, { label: 'Disk', description: 'In a file' }] }]
    void requests[0]!.canUseTool('AskUserQuestion', { questions }, { signal: new AbortController().signal, toolUseID: 'toolu_q', agentID: 't1' })
    await vi.waitFor(() => expect(session.openRequests()[3]).toMatchObject({ type: 'question_request', background: true }))
  })
})
