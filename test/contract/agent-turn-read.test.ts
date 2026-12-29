// An old turn of a Session read from its files (worfy-agent-turn ticket 04; src/main/usage/transcript-index/turns.ts):
// in the worker thread of the transcript index, bundled as the app bundles it, the turn is found in the Session's
// transcript by its time — by halving the file, as the Flight Recorder finds a Wave's prompt — and its Subagents' files
// give their steps; the window gets the finished model, not the events, through `claudeHome.agentTurn`, and its
// subscription is pushed at most once a second. A Codex Session's turn is read by a short `codex app-server` (the fake
// one) only when the person asks, with Codex's start, end and duration of the turn. The fake plays only the shapes of
// the recordings of the pinned Codex (test/contract/codex-compat.test.ts), which hold no Subagent item of thread/read:
// a Codex Subagent as one lane with no steps is a unit test (test/unit/codex-history.test.ts). Everything runs in the
// test's own folders; the Claude home is only read.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { sessionStatesFolder } from '../../src/main/agent/session-states'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { readNewLines } from '../../src/main/claude-home/tail'
import { claudeHomeHandlers, ClaudeHomeSubscriptions } from '../../src/main/ipc/claude-home'
import type { HandlerModule } from '../../src/main/ipc/index'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { localTurnIndex, readAgentTurn, TURN_ARGUMENT_MAX, type AgentTurnPort } from '../../src/main/usage/transcript-index/turns'
import { codexAskStarter, type StartCodex } from '../../src/main/vendors/codex/account'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexTurnReader, type CodexTurnReader } from '../../src/main/vendors/codex/history'
import type { CodexSessions } from '../../src/main/vendors/codex/sessions-on-canvas'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import type { AgentTurnAnswer, TurnQuestion } from '../../src/shared/ipc/claude-home'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { projectDir } from './claude-home-fixture'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'

const REPO = join(import.meta.dirname, '..', '..')
const ROOT = '/repo/example'
const SESSION = 'aaaaaaaa-0000-4000-8000-000000000001'
const AGENT_1 = 'a00000000000r0001'
const AGENT_2 = 'a00000000000r0002'
const FIXTURE = readFileSync(join(REPO, 'test', 'fixtures', 'agent-turn', 'report-sections.jsonl'), 'utf8')
const time = (iso: string): number => Date.parse(iso)
const TURN_1 = time('2026-12-01T10:00:00.000Z')
const TURN_2 = time('2026-12-01T10:02:00.000Z')
const line = (record: unknown): string => `${JSON.stringify(record)}\n`
/** The least time between two pushes of a turn: a second (the spec of worfy-agent-turn, the worker of the index). */
const SECOND = 1000

let base: string
let workerFile: string
const closers: (() => Promise<void> | void)[] = []

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-agent-turn-read-')))
  // The worker with no watch: every question lists and states anew.
  workerFile = (await bundleIndexWorker(base, UNWATCHED_INDEX_WORKER)).file
})
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})
afterAll(() => removeTestTree(base))

let homes = 0
/** A Claude home with the Session of the fixture: two background Subagents, the second one ends after the next message. */
function claudeHome(before = '', after = ''): { home: string; transcript: string; subagents: string } {
  homes += 1
  const home = join(base, `home-${homes}`)
  const folder = join(home, 'projects', projectDir(ROOT))
  const subagents = join(folder, SESSION, 'subagents')
  mkdirSync(subagents, { recursive: true })
  const transcript = join(folder, `${SESSION}.jsonl`)
  writeFileSync(transcript, before + FIXTURE + after)
  writeFileSync(join(subagents, `agent-${AGENT_1}.jsonl`), subagentRecords(AGENT_1, 'Grep', { pattern: 'parseTranscriptLine' }, time('2026-12-01T10:00:03.000Z')))
  writeFileSync(join(subagents, `agent-${AGENT_2}.jsonl`), subagentRecords(AGENT_2, 'Read', { file_path: '/repo/example/test/contract/transcript-parse.test.ts' }, time('2026-12-01T10:00:05.000Z')))
  return { home, transcript, subagents }
}

/** A Subagent's own transcript: its prompt, one call of `tool` with its result, and its answer. */
function subagentRecords(agentId: string, tool: string, input: unknown, at: number): string {
  const base = { isSidechain: true, agentId, sessionId: SESSION, cwd: ROOT }
  const iso = (ms: number): string => new Date(at + ms).toISOString()
  const toolUseId = `toolu_${agentId}_1`
  return (
    line({ ...base, type: 'user', uuid: `${agentId}-1`, timestamp: iso(0), message: { role: 'user', content: 'Look it up.' } }) +
    line({ ...base, type: 'assistant', uuid: `${agentId}-2`, timestamp: iso(1000), message: { id: `msg_${agentId}_1`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: toolUseId, name: tool, input }] } }) +
    line({ ...base, type: 'user', uuid: `${agentId}-3`, timestamp: iso(1500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'found it' }] } }) +
    line({ ...base, type: 'assistant', uuid: `${agentId}-4`, timestamp: iso(2000), message: { id: `msg_${agentId}_2`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done.' }] } })
  )
}

/** Turns of filler: a message of the person and an answer of `padding` characters each, `stepMs` apart from `from`. */
function filler(from: number, turns: number, stepMs: number, padding: number): string {
  const parts: string[] = []
  const pad = 'x'.repeat(padding)
  for (let n = 0; n < turns; n++) {
    const at = from + n * stepMs
    const base = { isSidechain: false, sessionId: SESSION, cwd: ROOT }
    parts.push(
      line({ ...base, type: 'user', uuid: `filler-${from}-${n}-q`, timestamp: new Date(at).toISOString(), message: { role: 'user', content: `Question ${n}` } }) +
        line({ ...base, type: 'assistant', uuid: `filler-${from}-${n}-a`, timestamp: new Date(at + 1000).toISOString(), message: { id: `msg_filler_${from}_${n}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: pad }] } }),
    )
  }
  return parts.join('')
}

/** The transcript index of `home` in its worker thread, as the app runs it. */
function workerOf(home: string): WorkerIndex {
  const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home } }))
  closers.push(() => index.close())
  return index
}

describe('an old turn read in the worker thread of the transcript index', () => {
  it('reads the turn and the files of its two Subagents, one of which ends after the next message, and gives the finished model', async () => {
    const { home, transcript } = claudeHome()
    const answer = await workerOf(home).port.agentTurn(transcript, { at: TURN_1 })

    expect(answer).toMatchObject({ found: true, vendor: 'claude', next: TURN_2 })
    const turn = answer.turn!
    expect(turn.prompt).toBe('Map the parser.')
    expect(turn.start).toBe(TURN_1)
    // The report of the first Subagent, before the next message, starts a section of the turn.
    expect(turn.sections.map((section) => section.origin)).toEqual([{ kind: 'human' }, { kind: 'report', taskId: AGENT_1, toolUseId: 'toolu_r_agent1' }])
    expect(turn.sections[0]!.calls.map((call) => call.name)).toEqual(['Agent', 'Agent'])
    expect(turn.sections[1]!.calls.map((call) => call.argument)).toEqual(['/repo/example/src/shared/transcript/parse.ts'])
    // The second ends after the person's next message: its end is read on past that message, and it is marked.
    expect(turn.subagents.map(({ taskId, end, afterTurnEnd }) => ({ taskId, end, afterTurnEnd }))).toEqual([
      { taskId: AGENT_1, end: time('2026-12-01T10:01:00.000Z'), afterTurnEnd: false },
      { taskId: AGENT_2, end: time('2026-12-01T10:03:00.000Z'), afterTurnEnd: true },
    ])
    // Each Subagent's steps come from its own file, as turns of the model.
    expect(answer.subagents.map(({ taskId, agentId, turns }) => ({ taskId, agentId, steps: turns?.flatMap((each) => each.sections.flatMap((section) => section.calls.map((call) => `${call.name} ${call.argument}`))) }))).toEqual([
      { taskId: AGENT_1, agentId: AGENT_1, steps: ['Grep parseTranscriptLine'] },
      { taskId: AGENT_2, agentId: AGENT_2, steps: ['Read /repo/example/test/contract/transcript-parse.test.ts'] },
    ])
    // The model, not the events: no call carries its input.
    for (const section of turn.sections) for (const call of section.calls) expect(call).not.toHaveProperty('input')
  })

  it('finds the turn by the id of the record of its message, and the next turn by its time', async () => {
    const { home, transcript } = claudeHome()
    const port = workerOf(home).port
    const byUuid = await port.agentTurn(transcript, { uuid: 'r0000000-0000-4000-8000-000000000001' })
    expect(byUuid.turn?.start).toBe(TURN_1)
    const next = await port.agentTurn(transcript, { at: byUuid.next! })
    expect(next).toMatchObject({ found: true, next: null })
    expect(next.turn?.prompt).toBe('Now the tests.')
    // Its report section is the Subagent of the turn before, which reported after this message.
    expect(next.turn?.sections.map((section) => section.origin.kind)).toEqual(['human', 'report'])
    expect(next.turn?.subagents).toEqual([])
  })

  it('a turn that is not there, and a Session file that is not there, are not found', async () => {
    const { home, transcript } = claudeHome()
    const port = workerOf(home).port
    expect(await port.agentTurn(transcript, { at: time('2026-12-01T11:00:00.000Z') })).toEqual({ found: false, vendor: 'claude', turn: null, next: null, subagents: [] })
    expect(await port.agentTurn(transcript, { uuid: 'no-such-record' })).toMatchObject({ found: false })
    expect(await port.agentTurn(join(home, 'projects', 'none.jsonl'), { at: TURN_1 })).toMatchObject({ found: false })
  })

  it('finds a turn in the middle of a large file by its time: what it reads is a small part of the file', async () => {
    // A day of turns before, more after: the turn's records lie past the middle of a file of megabytes.
    const before = filler(TURN_1 - 24 * 60 * 60_000, 4000, 20_000, 1500)
    const after = filler(time('2026-12-01T10:05:00.000Z'), 4000, 20_000, 1500)
    const { transcript } = claudeHome(before, after)
    const size = statSync(transcript).size
    expect(size).toBeGreaterThan(10 * 1024 * 1024)
    let bytes = 0
    const answer = await readAgentTurn(transcript, { at: TURN_1 }, {
      tail: async (file, cursor, options) => {
        const chunk = await readNewLines(file, cursor, options)
        bytes += chunk.bytesRead
        return chunk
      },
    })
    expect(answer.turn?.prompt).toBe('Map the parser.')
    expect(answer.next).toBe(TURN_2)
    expect(answer.turn?.subagents.map((subagent) => subagent.afterTurnEnd)).toEqual([false, true])
    expect(bytes).toBeLessThan(size / 4)
  })

  it('cuts a long argument and result line of a call for the window', async () => {
    const long = `${'y'.repeat(TURN_ARGUMENT_MAX * 2)}`
    const tail = line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'user', uuid: 'long-q', timestamp: '2026-12-01T10:10:00.000Z', message: { role: 'user', content: 'Run it.' } }) +
      line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'assistant', uuid: 'long-c', timestamp: '2026-12-01T10:10:01.000Z', message: { id: 'msg_long', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_long', name: 'Bash', input: { command: long } }] } }) +
      line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'user', uuid: 'long-r', timestamp: '2026-12-01T10:10:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_long', content: long }] } })
    const { transcript } = claudeHome('', tail)
    const answer = await readAgentTurn(transcript, { at: time('2026-12-01T10:10:00.000Z') })
    const call = answer.turn!.sections[0]!.calls[0]!
    expect(call.argument).toHaveLength(TURN_ARGUMENT_MAX)
    expect(call.resultLine).toHaveLength(TURN_ARGUMENT_MAX)
  })

  it('takes the journal of states of the Session (worfy-agent-turn ticket 07): the wait on the call it held and the numbers of each section; with no journal, none', async () => {
    const { home, transcript } = claudeHome()
    const folder = join(base, `states-${homes}`)
    mkdirSync(folder)
    const usage = { inputTokens: 10, outputTokens: 900, cacheCreationInputTokens: 4000, cacheReadInputTokens: 60_000 }
    const result = (at: string, durationMs: number, costUsd: number, totalUsd: number) => ({ at: time(at), kind: 'result', durationMs, numTurns: 2, isError: false, interrupted: false, costUsd, totalUsd, usage })
    const wait = (phase: 'start' | 'end', at: string) => ({ at: time(at), kind: 'wait', phase, requestId: 'req-1', toolUseId: 'toolu_r_read1', ask: 'permission' })
    const journal = [
      { at: TURN_1 - 1000, kind: 'state', state: 'starting' },
      result('2026-12-01T10:00:06.500Z', 6400, 0.2, 0.2),
      wait('start', '2026-12-01T10:01:02.050Z'),
      wait('end', '2026-12-01T10:01:02.150Z'),
      result('2026-12-01T10:01:04.500Z', 4300, 0.05, 0.25),
    ]
    writeFileSync(join(folder, `${SESSION}.jsonl`), journal.map(line).join(''))
    const port = workerOf(home).port

    const turn = (await port.agentTurn(transcript, { at: TURN_1 }, folder)).turn!
    expect(turn.journal).toBe(true)
    expect(turn.sections[1]!.waits).toEqual([{ start: time('2026-12-01T10:01:02.050Z'), end: time('2026-12-01T10:01:02.150Z'), toolUseId: 'toolu_r_read1' }])
    expect(turn.sections.map((section) => section.numbers)).toEqual([
      { durationMs: 6400, numTurns: 2, tokens: { input: 10, output: 900, cacheCreation: 4000, cacheRead: 60_000 }, costUsd: 0.2 },
      { durationMs: 4300, numTurns: 2, tokens: { input: 10, output: 900, cacheCreation: 4000, cacheRead: 60_000 }, costUsd: 0.05 },
    ])

    // A Session with no journal file — one from before the journal — has no waits and no numbers, and says so.
    const none = (await port.agentTurn(transcript, { at: TURN_1 }, join(base, 'no-states'))).turn!
    expect(none.journal).toBe(false)
    expect(none.waits).toEqual([])
    expect(none.sections.map((section) => section.numbers)).toEqual([null, null])
    // The read writes nothing.
    expect(readdirSync(folder)).toEqual([`${SESSION}.jsonl`])
  })

  // worfy-polish 537: worfy went down while a permission waited, and the wait of that turn grew for ever.
  it('ends a wait with no end of its own as Work track does, and the call it held with it', async () => {
    const tail =
      line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'user', uuid: 'down-q', timestamp: '2026-12-01T10:10:00.000Z', message: { role: 'user', content: 'Push it.' } }) +
      line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'assistant', uuid: 'down-c', timestamp: '2026-12-01T10:10:01.000Z', message: { id: 'msg_down', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_down', name: 'Bash', input: { command: 'git push' } }] } })
    const { home, transcript } = claudeHome('', tail)
    const at = time('2026-12-01T10:10:00.000Z')
    const [asked, down, again] = [at + 1500, at + 2000, at + 24 * 60 * 60_000]
    const before = [
      { at: at - 1000, kind: 'state', state: 'starting' },
      { at, kind: 'state', state: 'busy' },
      { at: asked, kind: 'wait', phase: 'start', requestId: 'req-1', toolUseId: 'toolu_down', ask: 'permission' },
      { at: down, kind: 'state', state: 'needs_permission' },
    ]
    const read = async (lines: unknown[], live?: boolean) => {
      const folder = mkdtempSync(join(base, 'states-down-'))
      writeFileSync(join(folder, `${SESSION}.jsonl`), lines.map(line).join(''))
      const turn = (await workerOf(home).port.agentTurn(transcript, { at }, folder, live)).turn!
      return { wait: turn.waits.map((wait) => [wait.start, wait.end]), call: turn.sections[0]!.calls[0]!.end }
    }
    // Started again a day later: the wait and the call end at the last sign of life before.
    expect(await read([...before, { at: again, kind: 'state', state: 'starting' }], true)).toEqual({ wait: [[asked, down]], call: down })
    // The Session closed: there.
    expect(await read([...before, { at: down + 500, kind: 'state', state: 'closed' }], true)).toEqual({ wait: [[asked, down + 500]], call: down + 500 })
    // Never started again: the wait ends with the journal; while the app runs the Session it goes on.
    expect((await read(before)).wait).toEqual([[asked, down]])
    expect(await read(before, true)).toEqual({ wait: [[asked, null]], call: null })
  })

  it('marks the quiet stretches of a turn read from files: 10 minutes or more with no record of the turn, no wait for the person and no Subagent running', async () => {
    const record = (uuid: string, at: string, role: 'user' | 'assistant', content: unknown) =>
      line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: role, uuid, timestamp: at, message: role === 'assistant' ? { id: `msg_${uuid}`, role, model: 'claude-opus-5-5', content } : { role, content } })
    const bash = (id: string, command: string, at: string, done: string) =>
      record(`${id}-c`, at, 'assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command } }]) + record(`${id}-r`, done, 'user', [{ type: 'tool_result', tool_use_id: id, content: 'ok' }])
    const tail =
      record('quiet-q', '2026-12-01T10:10:00.000Z', 'user', 'Run the suite, then push.') +
      // 15 minutes with no record: quiet.
      bash('toolu_q_test', 'pnpm test', '2026-12-01T10:10:01.000Z', '2026-12-01T10:25:01.000Z') +
      // 15 minutes waiting for the person's permission: no quiet.
      bash('toolu_q_push', 'git push', '2026-12-01T10:25:03.000Z', '2026-12-01T10:40:03.000Z') +
      // 2 minutes: too short to be quiet.
      bash('toolu_q_lint', 'pnpm lint', '2026-12-01T10:40:05.000Z', '2026-12-01T10:42:05.000Z') +
      record('quiet-a', '2026-12-01T10:42:06.000Z', 'assistant', [{ type: 'text', text: 'Pushed.' }])
    const { home, transcript } = claudeHome('', tail)
    const folder = join(base, `states-${homes}`)
    mkdirSync(folder)
    const wait = (phase: 'start' | 'end', at: string) => ({ at: time(at), kind: 'wait', phase, requestId: 'req-push', toolUseId: 'toolu_q_push', ask: 'permission' })
    writeFileSync(join(folder, `${SESSION}.jsonl`), [{ at: TURN_1 - 1000, kind: 'state', state: 'starting' }, wait('start', '2026-12-01T10:25:04.000Z'), wait('end', '2026-12-01T10:40:00.000Z')].map(line).join(''))
    const port = workerOf(home).port
    const at = time('2026-12-01T10:10:00.000Z')

    const turn = (await port.agentTurn(transcript, { at }, folder)).turn!
    expect(turn.quiet).toEqual([{ start: time('2026-12-01T10:10:01.000Z'), end: time('2026-12-01T10:25:01.000Z') }])
    // Without the journal the 15 minutes of `git push` may be a wait for the person: no stretch is called quiet.
    expect((await port.agentTurn(transcript, { at }, join(base, 'no-states'))).turn!.quiet).toEqual([])
  })

  it('a journal that cannot be read leaves the turn readable, with no journal', async () => {
    const { home, transcript } = claudeHome()
    const folder = join(base, `states-${homes}`)
    // A folder where the Session's file should be: reading it fails (EISDIR).
    mkdirSync(join(folder, `${SESSION}.jsonl`), { recursive: true })
    const answer = await workerOf(home).port.agentTurn(transcript, { at: TURN_1 }, folder)
    expect(answer.found).toBe(true)
    expect(answer.turn?.prompt).toBe('Map the parser.')
    expect(answer.turn?.journal).toBe(false)
  })
})

/** The scheduler's clock: the test moves it, and each due timer runs. It stands still while a read goes on. */
class Clock {
  private at = 0
  private next = 1
  private readonly timers = new Map<number, { at: number; run: () => void }>()
  now = (): number => this.at
  setTimeout = (run: () => void, wait: number): unknown => {
    const id = this.next++
    this.timers.set(id, { at: this.at + wait, run })
    return id
  }
  clearTimeout = (id: unknown): void => void this.timers.delete(id as number)
  async advance(wait: number): Promise<void> {
    const until = this.at + wait
    for (;;) {
      const due = [...this.timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
      if (due === undefined) break
      this.timers.delete(due[0])
      this.at = Math.max(this.at, due[1].at)
      due[1].run()
      await settled()
    }
    this.at = until
  }
}

/** The reads of the scheduler under way. */
const reads = new Set<Promise<void>>()
/** A scheduler on `clock` whose reads are known, so that the clock waits for them (as in push-channels.test.ts). */
function schedulerOn(clock: Clock): PushScheduler {
  const push = new PushScheduler(clock)
  const own = push as unknown as { read: (...args: unknown[]) => Promise<void> }
  const read = own.read.bind(push)
  own.read = (...args) => {
    const under = read(...args)
    reads.add(under)
    void under.then(() => reads.delete(under))
    return under
  }
  return push
}
/** Waits until the reads a timer set going have ended, however long the files take, and what they sent is out. */
async function settled(): Promise<void> {
  while (reads.size > 0) await Promise.all(reads)
  await new Promise((done) => setImmediate(done))
}

class Client extends EventEmitter {
  readonly sent: { channel: string; at: number; payload: Record<string, unknown> }[] = []
  constructor(
    readonly id: number,
    private readonly clock: Clock,
  ) {
    super()
  }
  send(channel: string, payload: Record<string, unknown>): void {
    this.sent.push({ channel: channel.slice(IPC_CHANNEL_PREFIX.length), at: this.clock.now(), payload })
  }
  isDestroyed(): boolean {
    return false
  }
}

async function call<T>(handlers: HandlerModule, channel: string, sender: unknown, input: unknown): Promise<T> {
  const handler = handlers.find((each) => each.channel.name === channel)
  if (handler === undefined) throw new Error(`no handler of ${channel}`)
  return (await handler.handle(input, { event: { sender } as never })) as T
}

/** A Codex part whose last list named the thread `listed`. */
const codexListing = (listed: string): CodexSessions => ({
  sessions: () => ({ sessions: [], available: true, loading: false }),
  settled: () => Promise.resolve([]),
  transcript: () => Promise.resolve(null),
  cached: () => [{ id: listed, cwd: ROOT, title: null, updatedAt: null, origin: 'worfy' }],
})

/** The `claudeHome` handlers over `home`, with the turns read by `turns` and Codex's by `codexTurns`. */
function handlersOf(home: string, push: PushScheduler, turns: AgentTurnPort, codex?: { sessions: CodexSessions; turns: CodexTurnReader }): HandlerModule {
  const registry = new ClaudeHomeRegistry({ home, listWorktrees: async (root) => [root], isAlive: async () => true })
  closers.push(() => push.dispose())
  return claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), undefined, () => [{ path: ROOT }], undefined, undefined, codex?.sessions, undefined, push, undefined, turns, codex?.turns)
}

describe('`claudeHome.agentTurn` and its subscription', () => {
  it('main builds no model: it gives the index the transcript and the question, and the window its answer', async () => {
    const { home, transcript } = claudeHome()
    const asked: { path: string; question: TurnQuestion; journal: string | null | undefined }[] = []
    const canned: AgentTurnAnswer = { found: true, vendor: 'claude', turn: null, next: null, subagents: [] }
    const turns: AgentTurnPort = { agentTurn: async (path, question, journal) => (asked.push({ path, question, journal }), canned) }
    const handlers = handlersOf(home, new PushScheduler(), turns)
    expect(await call(handlers, 'claudeHome.agentTurn', { id: 1 }, { projectRoot: ROOT, sessionId: SESSION, turn: { at: TURN_1 } })).toBe(canned)
    // The folder of the journals of states (worfy-agent-turn ticket 07) goes with them: the index reads the Session's journal there.
    expect(asked).toEqual([{ path: transcript, question: { at: TURN_1 }, journal: sessionStatesFolder() }])
  })

  it('pushes the turn again as its files grow, never twice within a second', async () => {
    const { home, transcript, subagents } = claudeHome()
    const clock = new Clock()
    const push = schedulerOn(clock)
    // A read of a loaded machine takes its time; what it read is pushed all the same.
    const slow: AgentTurnPort = {
      agentTurn: async (...asked) => {
        await new Promise((done) => setTimeout(done, 50))
        return localTurnIndex.agentTurn(...asked)
      },
    }
    const handlers = handlersOf(home, push, slow)
    const client = new Client(1, clock)
    const input = { projectRoot: ROOT, sessionId: SESSION, turn: { at: TURN_2 } }
    const first = await call<{ version: number; result: { ok: boolean; value: AgentTurnAnswer } }>(handlers, 'claudeHome.watchAgentTurn', client, input)
    expect(first.result.value.turn?.prompt).toBe('Now the tests.')
    // The turn runs on: every 100 ms the Session writes a call of its own, and a Subagent writes a step.
    for (let n = 0; n < 40; n++) {
      const at = new Date(time('2026-12-01T10:03:10.000Z') + n * 1000).toISOString()
      await appendFile(transcript, line({ isSidechain: false, sessionId: SESSION, cwd: ROOT, type: 'assistant', uuid: `grow-${n}`, timestamp: at, message: { id: `msg_grow_${n}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: `toolu_grow_${n}`, name: 'Bash', input: { command: `step ${n}` } }] } }))
      await appendFile(join(subagents, `agent-${AGENT_2}.jsonl`), line({ isSidechain: true, agentId: AGENT_2, sessionId: SESSION, cwd: ROOT, type: 'assistant', uuid: `${AGENT_2}-grow-${n}`, timestamp: at, message: { id: `msg_${AGENT_2}_grow_${n}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `step ${n}` }] } }))
      touchSession(push, SESSION)
      await clock.advance(100)
    }
    await clock.advance(2 * SECOND)
    const pushed = client.sent.filter((each) => each.channel === 'claudeHome.agentTurnPushed')
    expect(pushed.length).toBeGreaterThanOrEqual(3)
    for (let n = 1; n < pushed.length; n++) expect(pushed[n]!.at - pushed[n - 1]!.at).toBeGreaterThanOrEqual(SECOND)
    // The last push has every call the Session wrote, as a model.
    const last = (pushed.at(-1)!.payload as { result: { value: AgentTurnAnswer } }).result.value
    expect(last.turn?.sections.flatMap((section) => section.calls).filter((each) => each.name === 'Bash')).toHaveLength(40)
    await call(handlers, 'claudeHome.unwatchAgentTurn', client, input)
  })

  it("a Codex Session's turn is read from Codex only when asked, never for a subscription", async () => {
    const { home } = claudeHome()
    const asked: string[] = []
    const answer: AgentTurnAnswer = { found: true, vendor: 'codex', turn: null, next: null, subagents: [] }
    const codexTurns: CodexTurnReader = { turn: async (id) => (asked.push(id), answer) }
    // A thread the last list of the Project's Codex Sessions did not name is not read through the Project.
    const other = handlersOf(home, new PushScheduler(), localTurnIndex, { sessions: codexListing('thr-other'), turns: codexTurns })
    expect(await call(other, 'claudeHome.agentTurn', { id: 1 }, { projectRoot: ROOT, sessionId: 'thr-turns', turn: { at: 1 } })).toMatchObject({ found: false })
    expect(asked).toEqual([])
    const listed = handlersOf(home, new PushScheduler(), localTurnIndex, { sessions: codexListing('thr-turns'), turns: codexTurns })
    expect(await call(listed, 'claudeHome.agentTurn', { id: 1 }, { projectRoot: ROOT, sessionId: 'thr-turns', turn: { at: 1 } })).toBe(answer)
    expect(asked).toEqual(['thr-turns'])
    const client = new Client(2, new Clock())
    const watched = await call<{ result: { ok: boolean; value: AgentTurnAnswer } }>(listed, 'claudeHome.watchAgentTurn', client, { projectRoot: ROOT, sessionId: 'thr-turns', turn: { at: 1 } })
    expect(watched.result.value.found).toBe(false)
    expect(asked).toEqual(['thr-turns'])
  })
})

const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const children: ChildProcess[] = []
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
})

/** The reader of Codex turns over the fake app-server playing `script`, with a Codex home of the test's own. */
function codexOn(script: string): { reader: CodexTurnReader; codexHome: string; started: ChildProcess[] } {
  const cwd = mkdtempSync(join(base, 'codex-cwd-'))
  const codexHome = mkdtempSync(join(base, 'codex-home-'))
  const started: ChildProcess[] = []
  const starter = codexAskStarter({
    runtime: RUNTIME,
    appPath: REPO,
    cwd,
    clientVersion: '9.9.9',
    env: { ...process.env, CODEX_HOME: codexHome, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: join(cwd, 'codex.log') },
    spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
      const child = spawn(scriptNode(), [...args], options)
      children.push(child)
      started.push(child)
      return child
    },
    log: () => undefined,
  })
  const start: StartCodex = (onEvent) => starter(onEvent)
  return { reader: codexTurnReader({ start, codexHomes: async () => [codexHome] }), codexHome, started }
}

describe('an old turn of a Codex Session, on the fake app-server', () => {
  const seconds = (s: number): number => s * 1000

  it("gives the turn Codex's start, end and duration, read by thread/read with its turns", async () => {
    const codex = codexOn('turn-times')
    const answer = await codex.reader.turn('thr_turns', { at: 1793000000400 })
    expect(answer).toMatchObject({ found: true, vendor: 'codex', next: 1793000100200 })
    const turn = answer.turn!
    expect(turn.prompt).toBe('Review the branch.')
    expect(turn.start).toBe(seconds(1793000000))
    expect(turn.end).toBe(seconds(1793000090))
    expect(turn.sections).toHaveLength(1)
    expect(turn.sections[0]!.result).toEqual({ subtype: 'completed', isError: false, durationMs: 90_000, interrupted: false })
    expect(turn.sections[0]!.calls.map((call) => `${call.name} ${call.argument}`)).toEqual(['commandExecution git diff main'])
    expect(answer.subagents).toEqual([])
    // The process is closed after the answer, and nothing is written into the Codex home.
    await Promise.all(codex.started.map((child) => (hasExited(child) ? undefined : new Promise((done) => child.once('exit', done)))))
    expect(readdirSync(codex.codexHome)).toEqual([])
  })

  it('an interrupted turn has its end and duration, and is marked interrupted', async () => {
    const answer = await codexOn('turn-times').reader.turn('thr_turns', { uuid: 'user_2' })
    expect(answer.turn?.prompt).toBe('Stop there.')
    expect(answer.turn?.start).toBe(seconds(1793000100))
    expect(answer.turn?.end).toBe(seconds(1793000110))
    expect(answer.turn?.sections.at(-1)?.result).toEqual({ subtype: 'interrupted', isError: false, durationMs: 10_000, interrupted: true })
    expect(answer.next).toBeNull()
  })
})
