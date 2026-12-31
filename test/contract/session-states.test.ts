// The journal of a Session's states (worfy-agent-turn ticket 02, src/main/agent/session-states.ts): an observer of the
// Session registry writes `<WORFY_DATA_DIR>/session-states/<sessionId>.jsonl`, one file per Session, for Claude Code and
// Codex alike — each change of state, each wait for a person's answer (its start, its end and the tool call it is about),
// each `status` requesting or compacting, and each `result` with the cost of that part of the turn alone. No text goes
// there: no prompt, no tool's argument or result, no answer of the model, no decision on a permission. Files older than
// 35 days are removed at a start of worfy; main reads one Session's journal through the module (readSessionStates).
//
// Claude Code runs on the fake agent, with a script written by the test; Codex on the fake app-server (WORFY_CODEX=fake,
// which test/setup-contract.ts sets) through the spawn stand-in of the session part, as in
// test/contract/codex-mcp-status.test.ts, playing test/fixtures/codex-scripts/approval.jsonl. Both Sessions run in a real
// SessionRegistry with the journal attached as the app attaches it (journalSessionStates, src/main/agent/app-registry.ts).
// Every folder is a temporary one of the test's own.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import {
  journalSessionStates,
  journalWaits,
  processGaps,
  pruneSessionStates,
  readSessionStates,
  SESSION_STATES_KEEP_MS,
  sessionStatesFolder,
  SessionStatesJournal,
  type SessionStateLine,
} from '../../src/main/agent/session-states'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
/** How long the fakes may take to send what a test waits for. */
const ANSWER_MS = ms(10_000)
const DAY_MS = 24 * 60 * 60_000

/** Text of the fixtures that must never reach the journal. */
const PROMPT = 'PROMPT-TEXT-run the release notes for example-repo'
const ARGUMENT = 'ARGUMENT-TEXT-echo deploy example-repo'
const ANSWER = 'ANSWER-TEXT-the notes are written'

const roots: string[] = []
const registries: SessionRegistry[] = []
const journals: SessionStatesJournal[] = []
const children: ChildProcess[] = []
afterEach(async () => {
  for (const registry of registries.splice(0)) registry.closeAll()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  for (const journal of journals.splice(0)) await journal.flush()
  for (const root of roots.splice(0)) removeTestTree(root)
})

function scratch(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-session-states-')))
  roots.push(root)
  return root
}

const line = (value: unknown): string => JSON.stringify(value)
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const init = (n: number) => ({ type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', uuid: uuid(n) })
const status = (value: string | null, n: number) => ({ type: 'system', subtype: 'status', status: value, session_id: '{{session}}', uuid: uuid(n) })
const result = (totalUsd: number, n: number) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: ANSWER,
  total_cost_usd: totalUsd,
  duration_ms: 1200 + n,
  duration_api_ms: 900,
  num_turns: 2,
  usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 7, cache_read_input_tokens: 4000 },
  modelUsage: {},
  permission_denials: [],
  terminal_reason: 'completed',
  stop_reason: 'end_turn',
  session_id: '{{session}}',
  uuid: uuid(n),
})

/**
 * Two turns of Claude Code: the first asks a permission for a Bash call, goes requesting and compacting, and ends with a
 * running total of 0.5 USD; the second ends at 0.8 USD — it cost 0.3.
 */
const CLAUDE_SCRIPT = [
  { fake: 'wait_message' },
  init(1),
  status('requesting', 2),
  { fake: 'permission', toolName: 'Bash', toolUseId: 'toolu_states_1', input: { command: ARGUMENT, description: ARGUMENT } },
  status('compacting', 3),
  status(null, 4),
  { type: 'assistant', message: { id: 'msg_states_1', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text: ANSWER }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: uuid(5) },
  result(0.5, 6),
  { fake: 'wait_message' },
  init(7),
  result(0.8, 8),
]

/** A registry that runs Claude Code on the fake agent and Codex on the fake app-server, with the journal in `folder`. */
function registryWithJournal(root: string, folder: string): { registry: SessionRegistry; journal: SessionStatesJournal } {
  const scripts = join(root, 'scripts')
  mkdirSync(scripts, { recursive: true })
  writeFileSync(join(scripts, 'states.jsonl'), `${CLAUDE_SCRIPT.map(line).join('\n')}\n`)
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: scripts, script: 'states' }), { model: () => null, effort: () => null })
  const spawnProcess = (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    const child = spawn(scriptNode(), [...args], options)
    children.push(child)
    return child
  }
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: 'approval', WORFY_CODEX_LOG: join(root, 'codex.log') },
      spawnProcess,
      log: () => undefined,
      openUrl: () => Promise.resolve(),
    }),
  )
  const registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'codex' ? codex : claude) })
  registries.push(registry)
  const journal = journalSessionStates(registry, folder)
  journals.push(journal)
  return { registry, journal }
}

const kinds = (lines: SessionStateLine[]): string[] => lines.map((each) => each.kind)
const of = <K extends SessionStateLine['kind']>(lines: SessionStateLine[], kind: K): Extract<SessionStateLine, { kind: K }>[] =>
  lines.filter((each): each is Extract<SessionStateLine, { kind: K }> => each.kind === kind)

describe('the journal of a Session’s states', () => {
  it('is <WORFY_DATA_DIR>/session-states', () => {
    // An absolute folder of the test's own: on Windows a path without a drive would resolve onto the current drive.
    const root = scratch()
    expect(sessionStatesFolder({ WORFY_DATA_DIR: root })).toBe(join(root, 'session-states'))
  })

  it('a Claude Code Session: its states, the wait for the person with the call’s toolUseId, requesting and compacting, each result with its own cost — and no text', async () => {
    const root = scratch()
    const folder = join(root, 'data', 'session-states')
    const { registry, journal } = registryWithJournal(root, folder)
    const events: AgentEvent[] = []
    // Mode `default`: Claude Code asks before the Bash call (the app's default mode lets it run unasked).
    const session = registry.start(root, undefined, (_id, event) => events.push(event), { ...DEFAULT_SETTINGS, permissionMode: 'default' })
    await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ANSWER_MS })

    session.send(PROMPT)
    await vi.waitFor(() => expect(session.state).toBe('needs_permission'), { timeout: ANSWER_MS })
    const asked = events.find((event): event is Extract<AgentEvent, { type: 'permission_request' }> => event.type === 'permission_request')!
    expect(session.answerPermission(asked.requestId, asked.options[0]!.id)).toBe(true)
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'result')).toHaveLength(1), { timeout: ANSWER_MS })
    await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ANSWER_MS })
    session.send('second turn')
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'result')).toHaveLength(2), { timeout: ANSWER_MS })
    await journal.flush()

    const file = join(folder, `${session.id}.jsonl`)
    expect(existsSync(file)).toBe(true)
    const lines = await readSessionStates(session.id, folder)

    // Every change of state, in order, each with its time.
    expect(of(lines, 'state').map((each) => each.state)).toEqual(expect.arrayContaining(['busy', 'needs_permission', 'idle']))
    const states = of(lines, 'state').map((each) => each.state)
    expect(states.indexOf('needs_permission')).toBeGreaterThan(states.indexOf('busy'))
    for (const each of lines) expect(typeof each.at).toBe('number')

    // The wait for the person: start and end, with the tool call it is about.
    const waits = of(lines, 'wait')
    expect(waits.map(({ phase, toolUseId, ask }) => ({ phase, toolUseId, ask }))).toEqual([
      { phase: 'start', toolUseId: 'toolu_states_1', ask: 'permission' },
      { phase: 'end', toolUseId: 'toolu_states_1', ask: 'permission' },
    ])
    expect(waits[1]!.at).toBeGreaterThanOrEqual(waits[0]!.at)

    // `status` requesting and compacting, and their end.
    expect(of(lines, 'status').map((each) => each.status)).toEqual(['requesting', 'compacting', null])

    // Each result: duration, tokens, and the cost of that part alone — the rise of the running total.
    const results = of(lines, 'result')
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ durationMs: 1206, numTurns: 2, isError: false, interrupted: false, totalUsd: 0.5, usage: { inputTokens: 10, outputTokens: 5, cacheCreationInputTokens: 7, cacheReadInputTokens: 4000 } })
    expect(results[0]!.costUsd).toBeCloseTo(0.5, 10)
    expect(results[1]!.costUsd).toBeCloseTo(0.3, 10)
    expect(results[1]!.totalUsd).toBe(0.8)

    // No text: neither the prompt, nor the tool's argument, nor the model's answer, nor the decision on the permission.
    const raw = readFileSync(file, 'utf8')
    for (const text of [PROMPT, 'second turn', ARGUMENT, ANSWER, 'Bash', asked.options[0]!.id, '"decision"']) expect(raw).not.toContain(text)
    expect(kinds(lines).every((kind) => ['state', 'wait', 'status', 'result'].includes(kind))).toBe(true)
  })

  it('a Codex Session writes the same: its states, both approvals with their item ids, its result at no cost — and no text', async () => {
    const root = scratch()
    const folder = join(root, 'data', 'session-states')
    const { registry, journal } = registryWithJournal(root, folder)
    const events: AgentEvent[] = []
    const session = registry.start(root, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS, undefined, undefined, 'codex')
    await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ANSWER_MS })

    session.send(PROMPT)
    for (const n of [1, 2]) {
      await vi.waitFor(() => expect(events.filter((event) => event.type === 'permission_request')).toHaveLength(n), { timeout: ANSWER_MS })
      const asked = events.filter((event): event is Extract<AgentEvent, { type: 'permission_request' }> => event.type === 'permission_request')[n - 1]!
      expect(session.answerPermission(asked.requestId, asked.options[0]!.id)).toBe(true)
    }
    await vi.waitFor(() => expect(events.some((event) => event.type === 'result')).toBe(true), { timeout: ANSWER_MS })
    await journal.flush()

    const lines = await readSessionStates(session.id, folder)
    expect(of(lines, 'state').map((each) => each.state)).toEqual(expect.arrayContaining(['busy', 'needs_permission', 'idle']))
    expect(of(lines, 'wait').map(({ phase, toolUseId }) => ({ phase, toolUseId }))).toEqual([
      { phase: 'start', toolUseId: 'cmd_1' },
      { phase: 'end', toolUseId: 'cmd_1' },
      { phase: 'start', toolUseId: 'patch_1' },
      { phase: 'end', toolUseId: 'patch_1' },
    ])
    const results = of(lines, 'result')
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ costUsd: 0, isError: false })

    const raw = readFileSync(join(folder, `${session.id}.jsonl`), 'utf8')
    for (const text of [PROMPT, 'pnpm test', 'README', 'The command runs outside the sandbox.', 'Ran the tests and updated the README.']) expect(raw).not.toContain(text)
  })
})

describe('the journal, event by event', () => {
  /** A journal in a folder of its own, at a clock the test moves. */
  function journalAt(folder: string) {
    let now = 1_000
    const journal = new SessionStatesJournal(folder, () => now)
    const observe = journal.observer()
    return { journal, observe, tick: (by: number) => (now += by) }
  }
  const resultEvent = (costUsd: number): AgentEvent => ({
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: ANSWER,
    costUsd,
    durationMs: 10,
    numTurns: 1,
    usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: null,
    interrupted: false,
  })

  it('the cost of a part goes on from the file after a restart of worfy, and a smaller total counts from zero', async () => {
    const folder = join(scratch(), 'session-states')
    const first = journalAt(folder)
    first.observe('sess-a', resultEvent(1.25))
    await first.journal.flush()

    // A new run of worfy resumes the conversation: Claude Code's running total restored from the transcript.
    const second = journalAt(folder)
    second.observe('sess-a', resultEvent(1.5))
    // A fork that restored nothing starts its total again.
    second.observe('sess-a', resultEvent(0.1))
    await second.journal.flush()

    const costs = of(await readSessionStates('sess-a', folder), 'result').map((each) => each.costUsd)
    expect(costs[0]).toBeCloseTo(1.25, 10)
    expect(costs[1]).toBeCloseTo(0.25, 10)
    expect(costs[2]).toBeCloseTo(0.1, 10)
  })

  it('a result that reports no cost costs 0 and keeps the last total, in this run and after a restart', async () => {
    const folder = join(scratch(), 'session-states')
    const first = journalAt(folder)
    first.observe('sess-z', resultEvent(1))
    first.observe('sess-z', resultEvent(0))
    first.observe('sess-z', resultEvent(1.5))
    await first.journal.flush()
    const second = journalAt(folder)
    second.observe('sess-z', resultEvent(0))
    second.observe('sess-z', resultEvent(1.75))
    await second.journal.flush()

    const results = of(await readSessionStates('sess-z', folder), 'result')
    expect(results.map((each) => each.totalUsd)).toEqual([1, 1, 1.5, 1.5, 1.75])
    const costs = results.map((each) => each.costUsd)
    expect(costs[0]).toBeCloseTo(1, 10)
    expect(costs[1]).toBe(0)
    expect(costs[2]).toBeCloseTo(0.5, 10)
    expect(costs[3]).toBe(0)
    expect(costs[4]).toBeCloseTo(0.25, 10)
  })

  it('a Session renamed to its Vendor’s id keeps its lines under the new id, and its running total', async () => {
    const folder = join(scratch(), 'session-states')
    const { journal, observe, tick } = journalAt(folder)
    observe('pending-1', { type: 'state', state: 'starting', error: null })
    observe('pending-1', resultEvent(2))
    tick(5)
    observe('sdk-1', { type: 'renamed', from: 'pending-1' })
    observe('sdk-1', resultEvent(2.5))
    await journal.flush()

    expect(existsSync(join(folder, 'pending-1.jsonl'))).toBe(false)
    const lines = await readSessionStates('sdk-1', folder)
    expect(kinds(lines)).toEqual(['state', 'result', 'result'])
    expect(of(lines, 'result')[1]!.costUsd).toBeCloseTo(0.5, 10)
  })

  // worfy-polish ticket 539: the file of the conversation before moved to the new one, which left it with none.
  describe('/clear: another conversation begins in the Session', () => {
    const permission = (requestId: string): AgentEvent => ({ type: 'permission_request', requestId, toolUseId: `toolu_${requestId}` }) as AgentEvent
    const cleared = (from: string): AgentEvent => ({ type: 'renamed', from, newConversation: true })

    it('the one before keeps its lines, its open wait ends there and it reads closed; the new one has its own', async () => {
      const folder = join(scratch(), 'session-states')
      const { journal, observe, tick } = journalAt(folder)
      observe('sess-a', { type: 'state', state: 'busy', error: null })
      observe('sess-a', { type: 'status', status: 'requesting', permissionMode: null })
      observe('sess-a', permission('r1'))
      tick(5)
      observe('sess-b', cleared('sess-a'))
      tick(5)
      // The answer to the request of the conversation before comes late.
      observe('sess-b', { type: 'permission_resolved', requestId: 'r1', decision: 'deny' } as AgentEvent)
      observe('sess-b', permission('r2'))
      observe('sess-b', { type: 'permission_resolved', requestId: 'r2', decision: 'allow' } as AgentEvent)
      observe('sess-b', { type: 'state', state: 'idle', error: null })
      await journal.flush()

      expect(await readSessionStates('sess-a', folder)).toEqual([
        { at: 1_000, kind: 'state', state: 'busy' },
        { at: 1_000, kind: 'status', status: 'requesting' },
        { at: 1_000, kind: 'wait', phase: 'start', requestId: 'r1', toolUseId: 'toolu_r1', ask: 'permission' },
        { at: 1_005, kind: 'wait', phase: 'end', requestId: 'r1', toolUseId: 'toolu_r1', ask: 'permission' },
        { at: 1_005, kind: 'status', status: null },
        { at: 1_005, kind: 'state', state: 'closed' },
      ])
      expect(await readSessionStates('sess-b', folder)).toEqual([
        { at: 1_005, kind: 'state', state: 'busy' },
        { at: 1_010, kind: 'wait', phase: 'start', requestId: 'r2', toolUseId: 'toolu_r2', ask: 'permission' },
        { at: 1_010, kind: 'wait', phase: 'end', requestId: 'r2', toolUseId: 'toolu_r2', ask: 'permission' },
        { at: 1_010, kind: 'state', state: 'idle' },
      ])
    })

    it('the running total is of the process: it goes on, from memory and from the file of the conversation before', async () => {
      const folder = join(scratch(), 'session-states')
      const first = journalAt(folder)
      first.observe('sess-a', resultEvent(2))
      first.observe('sess-b', cleared('sess-a'))
      first.observe('sess-b', resultEvent(2.5))
      await first.journal.flush()
      // A new run of worfy that never saw a result of the conversation it resumed, cleared twice before the first one.
      const second = journalAt(folder)
      second.observe('sess-b', { type: 'state', state: 'busy', error: null })
      second.observe('sess-c', cleared('sess-b'))
      second.observe('sess-d', cleared('sess-c'))
      second.observe('sess-d', resultEvent(2.75))
      await second.journal.flush()

      const total = async (id: string) => of(await readSessionStates(id, folder), 'result').map((each) => [each.totalUsd, each.costUsd])
      expect(await total('sess-a')).toEqual([[2, 2]])
      expect(await total('sess-b')).toEqual([[2.5, 0.5]])
      expect(await total('sess-c')).toEqual([])
      expect(await total('sess-d')).toEqual([[2.75, 0.25]])
    })

    it('/clear first after a resume: the lines of the temporary id go to the conversation it begins', async () => {
      const folder = join(scratch(), 'session-states')
      const { journal, observe } = journalAt(folder)
      observe('pending-1', { type: 'state', state: 'starting', error: null })
      observe('sess-b', cleared('pending-1'))
      await journal.flush()
      expect(existsSync(join(folder, 'pending-1.jsonl'))).toBe(false)
      expect(await readSessionStates('sess-b', folder)).toEqual([{ at: 1_000, kind: 'state', state: 'starting' }])
    })

    // worfy-polish ticket 568: the first result after it was written with the whole cost of before the resume.
    it.each([
      ['nothing written of the process yet', false],
      ['its start written under the temporary id', true],
    ])('/clear first after a resume, %s: the running total goes on from the conversation resumed', async (_name, starts) => {
      const folder = join(scratch(), 'session-states')
      const first = journalAt(folder)
      first.observe('sess-a', resultEvent(2))
      await first.journal.flush()
      const second = journalAt(folder)
      if (starts) second.observe('pending-1', { type: 'state', state: 'starting', error: null })
      second.observe('sess-b', { type: 'renamed', from: 'pending-1', newConversation: true, after: 'sess-a' })
      second.observe('sess-b', resultEvent(2.25))
      second.observe('sess-c', cleared('sess-b'))
      second.observe('sess-c', resultEvent(3))
      await second.journal.flush()
      const total = async (id: string) => of(await readSessionStates(id, folder), 'result').map((each) => [each.totalUsd, each.costUsd])
      expect([await total('sess-a'), await total('sess-b'), await total('sess-c')]).toEqual([[[2, 2]], [[2.25, 0.25]], [[3, 0.75]]])
    })
  })

  it('a question waits for the person as a permission does; a status other than requesting or compacting, and a repeated one, are not written', async () => {
    const folder = join(scratch(), 'session-states')
    const { journal, observe, tick } = journalAt(folder)
    observe('sess-q', { type: 'question_request', requestId: 'r1', toolUseId: 'toolu_q', questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: 'first' }] }] } as AgentEvent)
    tick(2500)
    observe('sess-q', { type: 'question_resolved', requestId: 'r1', outcome: 'answered', answers: { 'Which one?': 'A' } })
    observe('sess-q', { type: 'status', status: null, permissionMode: 'acceptEdits' })
    observe('sess-q', { type: 'status', status: 'requesting', permissionMode: null })
    observe('sess-q', { type: 'status', status: 'requesting', permissionMode: null })
    observe('sess-q', { type: 'status', status: 'something-new', permissionMode: null })
    observe('sess-q', { type: 'text', text: ANSWER, messageId: 'm', parentToolUseId: null, synthetic: false })
    observe('sess-q', { type: 'tool_use', id: 't', name: 'Bash', input: { command: ARGUMENT }, parentToolUseId: null })
    observe('sess-q', { type: 'prompt', text: PROMPT })
    await journal.flush()

    const lines = await readSessionStates('sess-q', folder)
    expect(lines).toEqual([
      { at: 1_000, kind: 'wait', phase: 'start', requestId: 'r1', toolUseId: 'toolu_q', ask: 'question' },
      { at: 3_500, kind: 'wait', phase: 'end', requestId: 'r1', toolUseId: 'toolu_q', ask: 'question' },
      { at: 3_500, kind: 'status', status: 'requesting' },
    ])
    const raw = readFileSync(join(folder, 'sess-q.jsonl'), 'utf8')
    for (const text of ['Which one?', '"A"', 'answered', PROMPT, ARGUMENT, ANSWER]) expect(raw).not.toContain(text)
  })

  it('makes the folder at the first write, and again when it was deleted meanwhile', async () => {
    const folder = join(scratch(), 'session-states')
    const { journal, observe } = journalAt(folder)
    observe('sess-d', { type: 'state', state: 'busy', error: null })
    await journal.flush()
    removeTestTree(folder)
    observe('sess-d', { type: 'state', state: 'idle', error: null })
    await journal.flush()
    expect(await readSessionStates('sess-d', folder)).toEqual([{ at: 1_000, kind: 'state', state: 'idle' }])
  })

  it('reads none for a Session without a file, refuses an id that is not a plain file name, and passes over a line it cannot read', async () => {
    const folder = join(scratch(), 'session-states')
    expect(await readSessionStates('never-written', folder)).toEqual([])
    await expect(readSessionStates('../outside', folder)).rejects.toThrow()
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'sess-b.jsonl'), `not json\n${line({ at: 5, kind: 'state', state: 'idle' })}\n${line({ at: 6, kind: 'state', state: 'idle', note: 'x' })}\n{"at":7,"kind":"nope"}\n`)
    expect(await readSessionStates('sess-b', folder)).toEqual([
      { at: 5, kind: 'state', state: 'idle' },
      { at: 6, kind: 'state', state: 'idle' },
    ])
  })
})

describe('what the journal says with a line missing (worfy-polish 537)', () => {
  const state = (at: number, of: 'starting' | 'busy' | 'idle' | 'needs_permission' | 'closed' | 'error'): SessionStateLine => ({ at, kind: 'state', state: of })
  const ask = (at: number, requestId: string): SessionStateLine => ({ at, kind: 'wait', phase: 'start', requestId, toolUseId: null, ask: 'permission' })

  it('processGaps: from the end told to the next start, or from the last line before a start with none', () => {
    expect(processGaps([state(1, 'starting'), state(2, 'busy'), state(5, 'closed'), state(9, 'starting'), state(10, 'busy'), state(20, 'starting'), state(21, 'busy'), state(30, 'error'), state(31, 'closed')])).toEqual([
      { from: 5, to: 9, crash: false },
      { from: 10, to: 20, crash: true },
      { from: 30, to: null, crash: false },
    ])
    expect(processGaps([state(1, 'starting'), state(2, 'busy'), state(3, 'idle')])).toEqual([])
  })

  it('journalWaits: one request told twice before its end is one wait, from the later line', () => {
    expect(journalWaits([ask(1, 'r'), ask(4, 'r'), state(6, 'error')], true).map(({ start, end }) => [start, end])).toEqual([[4, 6]])
  })
})

describe('keeping the journal 35 days', () => {
  it('removes at a start of worfy the files last written more than 35 days ago, and keeps the rest', async () => {
    expect(SESSION_STATES_KEEP_MS).toBe(35 * DAY_MS)
    const folder = join(scratch(), 'session-states')
    mkdirSync(folder, { recursive: true })
    const now = Date.now()
    const old = join(folder, 'old.jsonl')
    const recent = join(folder, 'recent.jsonl')
    const other = join(folder, 'notes.txt')
    for (const file of [old, recent, other]) writeFileSync(file, `${line({ at: 1, kind: 'state', state: 'idle' })}\n`)
    utimesSync(old, (now - 36 * DAY_MS) / 1000, (now - 36 * DAY_MS) / 1000)
    utimesSync(recent, (now - 34 * DAY_MS) / 1000, (now - 34 * DAY_MS) / 1000)
    utimesSync(other, (now - 40 * DAY_MS) / 1000, (now - 40 * DAY_MS) / 1000)

    await pruneSessionStates(folder, now)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(recent)).toBe(true)
    // Only the journal's own files are removed.
    expect(existsSync(other)).toBe(true)
  })

  it('a missing folder is nothing to remove', async () => {
    await expect(pruneSessionStates(join(scratch(), 'none'), Date.now())).resolves.toBeUndefined()
  })
})
