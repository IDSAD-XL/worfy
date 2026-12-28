// The faults of the processes of an Autopilot Run (worfy-faults ticket 03; the scenarios table of its
// spec): the Claude Code process of the Orchestrator dies while its implementers write in the
// background, and an implementer ends with task_notification `failed` while its Ticket stays
// `claimed` or goes back to `open`. Each scenario runs on faultRun() (autopilot-faults-setup.ts) —
// the real Autopilot over the fake agent and a temporary git Project — and ends with checkRecovery
// (test/autopilot-invariants.ts). The implementers are the Subagents of
// test/fixtures/agent-scripts/autopilot-background.jsonl, seen through task_started and
// task_notification.
import type { ChildProcess } from 'node:child_process'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { QueryRequest } from '../../src/main/agent/session'
import { STOP_TEXT } from '../../src/main/autopilot/run'
import { QUIET_HUNG_MS } from '../../src/shared/autopilot/cycle'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { checkRecovery } from '../autopilot-invariants'
import { ms } from '../time-scale'
import { EPIC, faultRun, LIMITS_RESET_MS, PROJECT, until, type FaultRun, type FaultScript } from './autopilot-faults-setup'
import type { StubKind } from './claude-process-stub'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** The lines of the Wave's command in what the Orchestrator got: `/epic-wave …` or `/worfy:epic-wave …`. */
const waveCommands = (h: FaultRun): string[] => h.messages().flatMap((text) => text.split('\n').filter((line) => /^\s*\/(?:worfy:)?epic-wave\b/u.test(line)))

/** What the default Run wave template sends for a Wave of the Epic (ADR-0033). */
const WAVE_1 = '/epic-wave Ticket-ы 01, 02 эпика demo'
const WAVE_OF_01 = '/epic-wave Ticket-ы 01 эпика demo'

/** The Status: lines the test writes for the Orchestrator. */
const CLAIMED = 'claimed — 2026-11-05'
const DONE = 'done — 2026-11-05'
const OPEN = 'open'

/** A turn that ends when the test releases `turn`. */
const HELD_TURN: Readonly<Record<string, unknown>>[] = [
  { fake: 'wait_message' },
  { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', apiKeySource: 'none', claude_code_version: '2.1.0', slash_commands: [], output_style: 'default', skills: [], plugins: [], uuid: '00000000-0000-4000-8000-000000000d01' },
  { fake: 'wait_release', name: 'turn' },
  { type: 'result', subtype: 'success', is_error: false, result: 'Later.', total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d02' },
]

/** How long a run settles before wave-unfinished here: long enough to tell from an at-once stop. */
const SETTLE_MS = ms(150)

/** The ticket-status states the run journaled for `ticket`, in order. */
const statusLines = (events: readonly JournalEvent[], ticket: string): string[] =>
  events.flatMap((event) => (event.kind === 'ticket-status' && event.ticket === ticket ? [event.state] : []))

/** The ids of the live tasks of the run's last background-tasks line. */
const lastTasks = (h: FaultRun, n = 1): string[] => {
  const last = h.journal(n).findLast((event) => event.kind === 'background-tasks')
  return last?.kind === 'background-tasks' ? last.tasks.map((task) => task.id) : []
}

/** Every faultRun of this file, for the check that it left no stub process alive. */
const runs: FaultRun[] = []

afterAll(() => {
  // autopilot-faults-setup.ts stops every run and kills every stub process after each test.
  for (const h of runs) expect(h.processes?.alive() ?? 0).toBe(0)
})

/**
 * A Claude process stub behind every query that exits when its stdin ends; the processes of the
 * unattended Orchestrator Sessions are kept in `unattended`, as each Session learns of its own (the
 * stub picks the kind before it spawns, so the Session's `spawned` is wrapped by then).
 */
function stubs(): { kind: (n: number, request: QueryRequest) => StubKind; unattended: ChildProcess[] } {
  const unattended: ChildProcess[] = []
  return {
    unattended,
    kind: (_n, request) => {
      if (request.unattended === true) {
        const told = request.spawned
        request.spawned = (child) => {
          unattended.push(child as ChildProcess)
          told?.(child)
        }
      }
      return 'exit-at-once'
    },
  }
}

describe('Autopilot faults of the processes (worfy-faults ticket 03)', () => {
  it('Claude Code of the Orchestrator dies while both implementers write: session-error, the Run stops, a new start goes to a new Session and sends its Wave once', async () => {
    const processes = stubs()
    // The Run's Orchestrator dies; the new start's Orchestrator holds its Wave turn until the Force stop.
    const h = faultRun({ scripts: ['autopilot-fault-orchestrator-died', 'autopilot-fault-held'], marks: 'none', processes: processes.kind })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => lastTasks(h).length === 2, 'both implementers to start')
    // The Orchestrator claimed Ticket 01 for its implementer before it died.
    h.setStatus(1, CLAIMED)
    await until(() => statusLines(h.journal(1), '01').length === 1, 'the claim of 01 in the journal')

    // The death, as Claude Code dies: its process is gone, then the SDK's message stream throws.
    const orchestrator = processes.unattended[0]!
    const gone = new Promise<void>((done) => orchestrator.once('exit', () => done()))
    orchestrator.kill('SIGKILL')
    await gone
    h.releases.release('die')
    await h.stopped(1)

    // The Tickets of the Wave the error interrupted stay resumable, as after a Force stop (worfy-retry ticket 14).
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'session-error', wave: 1, backgroundTasks: 0, resumable: [1, 2] })
    const first = h.journal(1)
    expect(first.find((event) => event.kind === 'run-stopped')).toMatchObject({ reason: 'session-error' })
    expect(first.flatMap((event) => (event.kind === 'session-error' ? [event.message] : []))).toEqual([expect.stringMatching(/^Claude Code process exited with code 1\b/u)])
    // The run waits for no task of the dead process: the set is emptied before the error.
    expect(lastTasks(h)).toEqual([])
    expect(first.findIndex((event) => event.kind === 'background-tasks' && event.tasks.length === 0)).toBeLessThan(first.findIndex((event) => event.kind === 'session-error'))
    expect(waveCommands(h)).toEqual([WAVE_1])
    expect(statusLines(first, '01')).toEqual(['claimed'])

    // A new start goes through on a new Orchestrator Session, and its Wave command goes once.
    expect(await h.startAgain()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length >= 2 && h.kinds(2).includes('wave-started'), 'the Wave of the new Run')
    expect(h.journal(2)[0]).toMatchObject({ kind: 'run-started', epic: EPIC })
    // 01 is still claimed by the dead implementer: the Wave the session-error interrupted is resumable,
    // so the new Run's Wave names 01 along with the ready 02 (worfy-retry ticket 14, ADR-0050).
    expect(h.journal(2).filter((event) => event.kind === 'wave-started')).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
    const unattended = h.queries().filter((query) => query.unattended)
    expect(unattended).toHaveLength(2)
    expect(unattended[1]!.messages.filter((text) => /^\s*\/(?:worfy:)?epic-wave\b/mu.test(text))).toHaveLength(1)
    expect(waveCommands(h)).toEqual([WAVE_1, WAVE_1])

    expect(checkRecovery(h.recovery({ stop: 'session-error', errorText: /^Claude Code process exited with code 1\b/u, waves: 2 }))).toEqual([])
  })

  it('an implementer fails and its Ticket stays claimed: the run settles settleMs, then continues the Ticket in the next Wave (worfy-stuck-agents ticket 05)', async () => {
    // The continuation goes to a new Orchestrator Session, which holds its turn until the Force stop.
    const h = faultRun({ scripts: ['autopilot-fault-implementer-failed', 'autopilot-fault-held'], marks: 'claimed', processes: 'exit-at-once', settleMs: SETTLE_MS })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    // The Wave's command claimed 01 and 02; both implementers run. Later Waves claim nothing more.
    await until(() => lastTasks(h).length === 2 && statusLines(h.journal(1), '02').length === 1, 'both implementers and both claims')
    h.setMarks('none')
    h.releases.release('failed')
    await until(() => lastTasks(h).length === 1, 'the failed implementer to end')
    // The second implementer's Ticket is merged; 01 stays claimed.
    h.setStatus(2, DONE)
    await until(() => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.releases.release('completed')
    await until(() => lastTasks(h).length === 0, 'the last implementer to end')
    const lastTaskEnded = Date.parse(h.journal(1).findLast((event) => event.kind === 'background-tasks')!.at)
    // wave-started is journaled once the Session took the Wave's text; Claude Code reads it from its stdin
    // later, so the test waits for the command it got too before the Force stop closes the Session.
    await until(() => h.journal(1).filter((event) => event.kind === 'wave-started').length === 2 && waveCommands(h).length >= 2, 'the continuation of 01')

    const first = h.journal(1)
    const continued = first.find((event) => event.kind === 'ticket-continued')
    expect(continued).toMatchObject({ ticket: '01', attempt: 1, of: 2, cause: 'wave-unfinished' })
    // It settled first: the settle starts after the last turn, which comes after the last task ended,
    // so a continuation at once (no settling) lands well inside settleMs of that line.
    expect(Date.parse(continued!.at) - lastTaskEnded).toBeGreaterThanOrEqual(SETTLE_MS)
    expect(first.filter((event) => event.kind === 'wave-started')).toMatchObject([
      { wave: 1, tickets: ['01', '02'] },
      { wave: 2, tickets: ['01'], continuation: { attempt: 1, of: 2, cause: 'wave-unfinished' } },
    ])
    // Wave 1 is not finished: its Ticket goes on in the continuation.
    expect(first.map((event) => event.kind)).not.toContain('wave-finished')
    await h.autopilot.forceStop(PROJECT)
    expect(h.journal(1).find((event) => event.kind === 'run-stopped')).toMatchObject({ reason: 'user-force-stop' })
    expect(waveCommands(h)).toEqual([WAVE_1, WAVE_OF_01])
    expect(statusLines(first, '01')).toEqual(['claimed'])
    expect(statusLines(first, '02')).toEqual(['claimed', 'done'])

    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', waves: 2 }))).toEqual([])
  })

  it('an implementer fails and the Orchestrator gives its Ticket back to open: the next Wave holds only that Ticket, not no-progress', async () => {
    // The second Wave starts a new Orchestrator Session, which holds its turn until the Force stop.
    const h = faultRun({ scripts: ['autopilot-fault-implementer-failed', 'autopilot-fault-held'], marks: 'claimed', processes: 'exit-at-once', settleMs: SETTLE_MS })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => lastTasks(h).length === 2 && statusLines(h.journal(1), '02').length === 1, 'both implementers and both claims')
    h.releases.release('failed')
    await until(() => lastTasks(h).length === 1, 'the failed implementer to end')
    h.setStatus(1, OPEN)
    h.setStatus(2, DONE)
    await until(() => statusLines(h.journal(1), '01').length === 2 && statusLines(h.journal(1), '02').length === 2, 'open of 01 and done of 02 in the journal')
    h.releases.release('completed')
    await until(() => waveCommands(h).length >= 2 && h.journal(1).filter((event) => event.kind === 'wave-started').length === 2, 'the second Wave')

    const first = h.journal(1)
    expect(first.filter((event) => event.kind === 'wave-started')).toMatchObject([
      { wave: 1, tickets: ['01', '02'] },
      { wave: 2, tickets: ['01'] },
    ])
    expect(first.find((event) => event.kind === 'wave-finished')).toMatchObject({ wave: 1 })
    expect(h.state()).toMatchObject({ status: 'running', wave: 2 })
    await h.autopilot.forceStop(PROJECT)
    expect(h.journal(1).find((event) => event.kind === 'run-stopped')).toMatchObject({ reason: 'user-force-stop' })
    expect(waveCommands(h)).toEqual([WAVE_1, WAVE_OF_01])

    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', waves: 2 }))).toEqual([])
  })
})

describe('the process of the Orchestrator dies before it begins the turn (worfy-polish ticket 279)', () => {
  /** Claude Code takes the message and dies once the test releases `die`, before its `init`: no turn began. */
  const DIES_FIRST: FaultScript = [{ fake: 'wait_message' }, { fake: 'wait_release', name: 'die' }, { fake: 'crash', error: 'Claude Code process exited with code 1' }]

  /** The queue of the Session `id` as each `queue` event showed it: its texts, and whether it is held. */
  function queues(h: FaultRun) {
    const seen: { texts: string[]; paused: boolean }[] = []
    h.registry.observe((_id, event) => {
      if (event.type === 'queue') seen.push({ texts: event.items.map((item) => item.text), paused: event.paused })
    })
    return seen
  }

  /** The Session of the Project's Orchestrator now. */
  const session = async (h: FaultRun) => h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)

  it("Wave 1's command: it does not come back to the queue and does not go after the Run; the person's message queued behind it stays, held, for the person", async () => {
    const h = faultRun({ scripts: [DIES_FIRST], marks: 'none' })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length === 1 && h.kinds(1).includes('wave-started'), 'Wave 1 to reach the process')
    const seen = queues(h)
    const running = await session(h)
    running.send('and look at the logs')
    h.releases.release('die')
    await h.stopped(1)
    expect(h.state()).toMatchObject({ reason: 'session-error' })
    // The Wave never came back to a queue, so no one could send it from there.
    expect(seen.filter((queue) => queue.texts.includes(WAVE_1))).toEqual([])

    const given = await session(h)
    expect(given.unattended).toBe(false)
    expect(given.queued()).toMatchObject({ items: [{ text: 'and look at the logs' }], paused: true })
    // "Send queued" sends the person's message, and no Wave after it.
    given.sendQueued()
    await until(() => h.messages().includes('and look at the logs'), "the person's message")
    await until(() => given.queued().items.length === 0 && given.state === 'idle', 'its turn to end')
    expect(waveCommands(h)).toEqual([WAVE_1])
  })

  it("the person's message whose turn never began goes back to the queue of the Run's Session, held, first, with no notice that it is lost", async () => {
    // The first turn is the Wave's; the second is the person's, which the process takes and dies.
    const h = faultRun({ scripts: [[...HELD_TURN, ...DIES_FIRST]], marks: 'none', processes: 'exit-at-once' })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length === 1 && h.kinds(1).includes('wave-started'), 'Wave 1 to reach the process')
    const notices: string[] = []
    h.registry.observe((_id, event) => {
      if (event.type === 'notice') notices.push(event.text)
    })
    const running = await session(h)
    running.send('how is it going?')
    running.send('and look at the logs')
    h.releases.release('turn')
    await until(() => h.messages().includes('how is it going?'), "the person's message to reach the process")
    h.releases.release('die')
    await h.stopped(1)
    expect((await session(h)).queued()).toMatchObject({ items: [{ text: 'how is it going?' }, { text: 'and look at the logs' }], paused: true })
    expect(notices.filter((text) => text.includes('not sent again'))).toEqual([])
  })

  it("a person's message with the text of the Wave that has begun stays in the queue", async () => {
    const h = faultRun({ scripts: ['autopilot-fault-orchestrator-died'], marks: 'none' })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => lastTasks(h).length === 2, 'both implementers to start')
    ;(await session(h)).send(WAVE_1)
    h.releases.release('die')
    await h.stopped(1)
    expect((await session(h)).queued()).toMatchObject({ items: [{ text: WAVE_1 }], paused: true })
  })

  it("the Run's continuation after a retry: the Run takes it out of the queue, and the person's message stays", async () => {
    const apiError = { ...HELD_TURN.at(-1), is_error: true, result: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', terminal_reason: 'api_error', stop_reason: 'stop_sequence' }
    const h = faultRun({ scripts: [[...HELD_TURN.slice(0, -1), apiError, ...DIES_FIRST]], marks: 'none', autoContinue: true })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length === 1 && h.kinds(1).includes('wave-started'), 'Wave 1 to reach the process')
    h.releases.release('turn')
    await until(() => h.state().status === 'waiting' && h.state().resumesAt !== null, 'the retry to wait')
    h.clock.advanceTo(h.state().resumesAt!)
    await until(() => h.messages().length === 2, 'the continuation to reach the process')
    ;(await session(h)).send('and look at the logs')
    h.releases.release('die')
    await h.stopped(1)
    expect((await session(h)).queued()).toMatchObject({ items: [{ text: 'and look at the logs' }], paused: true })
  })
})

describe('a stopped Run takes every message it queued out of the queue (worfy-polish ticket 298)', () => {
  const [, INIT] = HELD_TURN
  const COMMON = { session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d03' }
  /** The turn of the Wave, refused by the Limits until LIMITS_RESET_MS. */
  const REFUSED: Readonly<Record<string, unknown>>[] = [
    { fake: 'wait_message' },
    INIT!,
    { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: LIMITS_RESET_MS / 1000, rateLimitType: 'five_hour', isUsingOverage: false }, ...COMMON },
    { ...HELD_TURN.at(-1), is_error: true, result: "You've hit your limit · resets 7:10am (UTC)", terminal_reason: 'api_error', stop_reason: 'stop_sequence' },
  ]
  const interrupted = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, parent_tool_use_id: null, ...COMMON }
  const cut = { ...HELD_TURN.at(-1), subtype: 'error_during_execution', is_error: true, errors: [], result: undefined }
  /** The person's turn: it dies once the test releases `die`, or ends when it is interrupted. */
  const DIES: FaultScript = [...REFUSED, { fake: 'wait_message' }, INIT!, { fake: 'wait_release', name: 'die' }, { fake: 'crash', error: 'Claude Code process exited with code 1' }]
  const UNTIL_INTERRUPT: FaultScript = [...REFUSED, { fake: 'wait_message' }, INIT!, { fake: 'wait_interrupt' }, interrupted, cut]

  const session = async (h: FaultRun) => h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
  const texts = (from: Awaited<ReturnType<typeof session>>): string[] => from.queued().items.map((item) => item.text)
  /** What another part of worfy sends (the Assistant, an Update): its own, but not the Run's. */
  const ELSEWHERE = 'worfy: the Assistant passes on a message'

  /** Wave 1 waits for the Limits; the person's turn runs, and the Run's continuation stands in the queue behind it, then a message of the person and one of another part of worfy. */
  async function continuationBehindPerson(script: FaultScript, options: { quietHungMs?: number } = {}): Promise<{ h: FaultRun; running: Awaited<ReturnType<typeof session>> }> {
    const h = faultRun({ scripts: [script], marks: 'claimed', processes: 'exit-at-once', prs: false, ...options })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'waiting' && h.state().resumesAt !== null, 'the wait for the Limits')
    const running = await session(h)
    // A minute before the reset, so that the person's turn is not quiet for long when the wait ends.
    h.clock.advanceTo(h.state().resumesAt! - 60_000)
    running.send('how is it going?')
    await until(() => h.messages().includes('how is it going?'), "the person's turn")
    h.clock.advanceTo(h.state().resumesAt!)
    await until(() => texts(running).length === 1, 'the continuation to be queued')
    expect(texts(running)[0]).toMatch(/^Continue from where you stopped/u)
    running.send('and look at the logs')
    running.send(ELSEWHERE, [], { own: true })
    return { h, running }
  }

  const STOPS: readonly { name: string; script: FaultScript; reason: string; quietHungMs?: number; stop: (h: FaultRun, running: Awaited<ReturnType<typeof session>>) => Promise<unknown> | void }[] = [
    { name: 'Force stop', script: UNTIL_INTERRUPT, reason: 'user-force-stop', stop: (h) => h.autopilot.forceStop(PROJECT) },
    { name: "the death of the Orchestrator's process", script: DIES, reason: 'session-error', stop: (h) => h.releases.release('die') },
    { name: "an Interrupt of the person's turn", script: UNTIL_INTERRUPT, reason: 'interrupted', stop: (_h, running) => running.interrupt() },
    {
      name: "Stop, then an Interrupt of the person's turn",
      script: UNTIL_INTERRUPT,
      reason: 'interrupted',
      stop: async (h, running) => {
        await h.autopilot.stop(PROJECT)
        await until(() => texts(running).includes(STOP_TEXT), 'the stop message to be queued')
        await running.interrupt()
      },
    },
    { name: 'a turn that hangs', script: DIES, reason: 'turn-hung', quietHungMs: QUIET_HUNG_MS, stop: (h) => h.clock.advance(QUIET_HUNG_MS + 60_000) },
  ]

  for (const { name, script, reason, stop, ...options } of STOPS) {
    it(`${name}: the continuation behind the person's turn leaves the queue; the person's message and another part's stay in their order`, async () => {
      const { h, running } = await continuationBehindPerson(script, options)
      await stop(h, running)
      await h.stopped(1)
      expect(h.state()).toMatchObject({ reason })
      expect(texts(await session(h))).toEqual(['and look at the logs', ELSEWHERE])
      // Nothing of the Run went meanwhile either: the Orchestrator got the Wave and the person's message alone.
      expect(h.messages()).toEqual([WAVE_1, 'how is it going?'])
    })
  }

  it("the «×» of the continuation in the chat (worfy-polish ticket 535): the Run stops and says why, its Tickets go to the next Run; the person's message taken out before it changes nothing", async () => {
    const { h, running } = await continuationBehindPerson(UNTIL_INTERRUPT)
    const [continuation, person] = running.queued().items
    expect(running.removeQueued(person!.id)).toBe(true)
    await until(() => texts(running).length === 2, "the person's message to leave the queue")
    expect(h.state().status).not.toBe('stopped')
    expect(running.removeQueued(continuation!.id)).toBe(true)
    await h.stopped(1)
    expect(h.state()).toMatchObject({ reason: 'user-stop', message: "Autopilot's message was removed from the Orchestrator's queue, so the run stopped", resumable: [1, 2] })
    // The person's turn was not interrupted, and what stood behind the continuation stays.
    expect(running.state).toBe('busy')
    expect(texts(await session(h))).toEqual([ELSEWHERE])
  })

  it("the continuation goes when the person's turn ends (worfy-polish ticket 535): it left the queue for the agent, so the Run goes on", async () => {
    const continued = [{ fake: 'wait_message' }, INIT!, { fake: 'wait_release', name: 'end' }, HELD_TURN.at(-1)!]
    const h = faultRun({ scripts: [[...REFUSED, ...HELD_TURN, ...continued, { fake: 'wait_message' }, INIT!, { fake: 'wait_interrupt' }, interrupted, cut]], marks: 'claimed', processes: 'exit-at-once', prs: false })
    runs.push(h)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'waiting' && h.state().resumesAt !== null, 'the wait for the Limits')
    const running = await session(h)
    h.clock.advanceTo(h.state().resumesAt! - 60_000)
    running.send('how is it going?')
    await until(() => h.messages().includes('how is it going?'), "the person's turn")
    h.clock.advanceTo(h.state().resumesAt!)
    await until(() => texts(running).length === 1, 'the continuation to be queued')
    h.releases.release('turn')
    await until(() => h.messages().length === 3, 'the continuation to reach the agent')
    h.setStatus(1, DONE)
    h.setStatus(2, DONE)
    // The Run goes through what has happened in order: the end of the person's turn, which reads the Tickets, then the queue.
    await until(() => ['01', '02'].every((ticket) => statusLines(h.journal(1), ticket).at(-1) === 'done'), 'both to be done in the journal')
    h.releases.release('end')
    // The end of the continuation's turn ends the Wave, and the Run sends the next one.
    await h.untilRun(1, () => waveCommands(h).length === 2, 'Wave 2')
    expect(h.kinds(1)).not.toContain('run-stopped')
    await h.autopilot.forceStop(PROJECT)
  })
})
