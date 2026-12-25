// What the Assistant says of a request that waits on after the turn (worfy-polish ticket 417), on the app's own Session
// over the fake agent: the order of its events — a request that ends with its turn or its agent ends after them, /clear
// gives the Session another id first — is the Session's, not a stand-in's. The cases one by one are in
// test/unit/assistant-attention-sources.test.ts. The test asks as Claude Code does (permissions-background.test.ts).
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, FakeReleases } from '../../src/main/agent/fake-query'
import { NO_OUTSIDE_SIGNS } from '../../src/main/agent/session/quiet-signs'
import { SessionRegistry, type QueryRequest, type Session } from '../../src/main/agent/session'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import type { AttentionFile } from '../../src/main/assistant/core/store'
import { SESSION_WAIT_MS, sessionAttention } from '../../src/main/assistant/core/sources'
import { SessionNotes } from '../../src/main/assistant/summary/sessions'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { OPEN_STATES } from '../../src/shared/assistant/attention'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: vi.fn() } }))

const ids = { session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000001' }
const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', tools: ['Bash', 'Agent'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', ...ids }
const cleared = { ...init, session_id: '00000000-0000-4000-8000-00000000c1ea' }
const tasks = (...live: string[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: live.map((task_id) => ({ task_id, task_type: 'local_agent', description: 'Review the diff' })), ...ids })
const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, ...ids }
const release = (name: string) => ({ fake: 'wait_release', name })
const message = { fake: 'wait_message' }

const PROJECT = 'p-alpha'
const MIN = 60_000
const START = 1_790_000_000_000

let base: string
let registry: SessionRegistry
let releases: FakeReleases
let requests: QueryRequest[]
/** The files of the core: they outlive the process of worfy. */
let files: Map<string | null, string>
let now: number
/** Whether someone on the machine holds the e2e lock, which holds the quiet off (quiet-signs.ts). */
let locked: boolean
let core: AttentionCore
let notes: SessionNotes

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-assistant-waiting-')))
  mkdirSync(join(base, 'project'))
  mkdirSync(join(base, 'scripts'))
  requests = []
  files = new Map()
  now = START
  locked = false
  releases = new FakeReleases()
})

afterEach(() => {
  registry.closeAll()
  removeTestTree(base)
})

/** worfy starts: a registry and the Assistant that hears it; the agent plays `lines`. Answers the Session, `resume` or a new one, idle. */
async function start(lines: unknown[], resume?: string): Promise<Session> {
  writeFileSync(join(base, 'scripts', 'turn.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  const factory = fakeQueryFactory({ scriptsDir: join(base, 'scripts'), script: 'turn', record: () => undefined, releases })
  const claude = claudeSessions((request) => {
    requests.push(request)
    return factory(request)
  }, { model: () => null, effort: () => null })
  registry = new SessionRegistry(claude, undefined, undefined, { markMs: 10 * MIN, lookMs: 10, sleepMs: Infinity, now: () => now, outside: () => Promise.resolve({ ...NO_OUTSIDE_SIGNS, e2eLockHeld: locked }) })
  core = new AttentionCore({ now: () => now, store: { read: (scope) => (files.has(scope) ? (JSON.parse(files.get(scope)!) as AttentionFile) : undefined), write: (scope, file) => void files.set(scope, JSON.stringify(file)) }, settings: () => ({ timeZone: 'UTC' }), projects: () => [PROJECT] })
  const attention = sessionAttention(core, () => PROJECT, () => now, () => registry.isDeparting(), undefined, undefined, (id) => registry.find(id))
  // By the test's clock, not by the time the agent wrote.
  registry.observe((id, event) => attention(id, { ...event, at: now }))
  notes = new SessionNotes({ sessions: registry, projectOf: () => PROJECT, now: () => now, changed: () => undefined })
  notes.start()
  const session = registry.start(join(base, 'project'), resume, () => undefined, { ...DEFAULT_SETTINGS, permissionMode: 'default' })
  await vi.waitFor(() => expect(session.state).toBe('idle'))
  return session
}

/** A Session whose turn runs over `lines`, with the Subagents t1 and t2 in the background. */
async function turn(...lines: unknown[]): Promise<Session> {
  const session = await start([message, init, tasks('t1', 't2'), ...lines])
  session.send('review it in the background')
  await vi.waitFor(() => expect(session.backgroundTasks()).toHaveLength(2))
  return session
}

/** A call of `tool` the Subagent `agent` (null: the main thread) asks about, once its request is open; answers its id. */
async function ask(session: Session, agent: string | null, tool: string): Promise<string> {
  const before = session.openRequests().length
  void requests[0]!.canUseTool(tool, { command: 'x', file_path: join(base, 'x') }, { signal: new AbortController().signal, toolUseID: `toolu_${tool}`, ...(agent === null ? {} : { agentID: agent }) })
  await vi.waitFor(() => expect(session.openRequests()).toHaveLength(before + 1))
  return session.openRequests().at(-1)!.requestId
}

/** Lets the agent go on to `state`. */
async function goOn(session: Session, name: string, state = 'idle'): Promise<void> {
  releases.release(name)
  await vi.waitFor(() => expect(session.state).toBe(state))
}

const open = () => core.items(PROJECT).filter((item) => OPEN_STATES.includes(item.state)).map((item) => item.text)
const waiting = () => notes.list().map((note) => [note.state, note.open.map((each) => each.text)])

describe('the Assistant and a request of a background Subagent', () => {
  it('two wait on after the turn: a message of the person and the answer to one leave the item, the answer to the other closes it', async () => {
    const session = await turn(release('turn'), result, message, init, release('next'), result, release('rest'))
    const first = await ask(session, 't1', 'Bash')
    const second = await ask(session, 't2', 'Write')
    await goOn(session, 'turn')
    expect(open()).toEqual(['Needs permission: Write', 'Finished its turn'])
    expect(waiting()).toEqual([['ended', ['Bash', 'Write']]])
    now += SESSION_WAIT_MS
    core.tick()
    expect(open()).toContain('Waits for you since the end of its turn')
    session.send('and the docs?')
    expect(open()).toEqual(['Needs permission: Write'])
    session.answerPermission(second, 'allow')
    expect(open()).toEqual(['Needs permission: Bash'])
    await goOn(session, 'next')
    expect(open()).toEqual(['Needs permission: Bash', 'Finished its turn'])
    expect(waiting()).toEqual([['ended', ['Bash']]])
    session.answerPermission(first, 'allow')
    expect(open()).toEqual([])
    expect(waiting()).toEqual([['ended', []]])
  })

  it("the main agent's own request ends with its turn: its item closes, the end of the turn and the wait after it stand", async () => {
    const session = await turn(release('turn'), result, release('rest'))
    await ask(session, null, 'Bash')
    await goOn(session, 'turn')
    expect(open()).toEqual(['Finished its turn'])
    expect(waiting()).toEqual([['ended', []]])
    now += SESSION_WAIT_MS
    core.tick()
    expect(open()).toEqual(['Finished its turn', 'Waits for you since the end of its turn'])
  })

  it('the turn goes quiet while it waits: the answer leaves the quiet, the end of the turn closes it', async () => {
    const session = await turn(release('turn'), result, release('rest'))
    const asked = await ask(session, 't1', 'Bash')
    now += 11 * MIN
    await vi.waitFor(() => expect(open()).toEqual(['Needs permission: Bash', 'The turn has gone quiet']))
    session.answerPermission(asked, 'allow')
    expect(open()).toEqual(['The turn has gone quiet'])
    await goOn(session, 'turn')
    expect(open()).toEqual(['Finished its turn'])
  })

  it('a quiet held off for a while comes back, though the turn has been quiet since the same time', async () => {
    const session = await turn(release('turn'), result, release('rest'))
    now += 11 * MIN
    await vi.waitFor(() => expect(open()).toEqual(['The turn has gone quiet']))
    const since = session.controls().quietSince
    // The Session looks once a minute (QUIET_LOOK_MS), so the two events are never of one time.
    now += MIN
    locked = true
    await vi.waitFor(() => expect(open()).toEqual([]))
    now += MIN
    locked = false
    await vi.waitFor(() => expect(session.controls().quietSince).toBe(since))
    expect(open()).toEqual(['The turn has gone quiet'])
  })

  it('the agent dies: the error stands, the request is gone', async () => {
    const session = await turn(release('turn'), { fake: 'crash', error: 'Claude Code process exited with code 1' })
    await ask(session, 't1', 'Bash')
    await goOn(session, 'turn', 'error')
    expect(open()).toEqual([expect.stringContaining('exited with code 1')])
    expect(waiting()).toEqual([['error', []]])
  })

  it('worfy quits and starts: the message of the person in the resumed Session closes the item of the dead request', async () => {
    const session = await turn(release('turn'), result, release('rest'))
    const { id } = session
    await ask(session, 't1', 'Bash')
    await goOn(session, 'turn')
    registry.depart()
    await registry.haltAll(0)
    expect(open()).toEqual(['Needs permission: Bash', 'Finished its turn'])

    const resumed = await start([message, init, release('again'), result, release('rest')], id)
    // Until the agent's first `init` the Session goes by an id of its own, and the message comes under it.
    expect(resumed.id).not.toBe(id)
    expect(open()).toEqual(['Needs permission: Bash', 'Finished its turn'])
    resumed.send('go on')
    await vi.waitFor(() => expect(resumed.id).toBe(id))
    await vi.waitFor(() => expect(open()).toEqual(['Finished its turn']))
    await goOn(resumed, 'again')
    expect(open()).toEqual(['Finished its turn'])
  })

  it('/clear: the request is gone with the conversation that asked', async () => {
    const session = await turn(release('turn'), result, message, cleared, release('rest'))
    await ask(session, 't1', 'Bash')
    await goOn(session, 'turn')
    session.send('/clear')
    expect(open()).toEqual(['Needs permission: Bash'])
    await vi.waitFor(() => expect(session.openRequests()).toEqual([]))
    expect(open()).toEqual([])
    expect(waiting()).toEqual([['works', []]])
  })
})
