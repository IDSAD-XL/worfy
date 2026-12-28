// The Fault scenarios of a restart (worfy-continuity ticket 06): worfy quits or is killed while an Autopilot Run goes
// on, and at the next start the Run goes on — the same id, its own journal, `run-continued` — or, cut off too often,
// waits for Resume or Discard. Each runs on faultRun() (autopilot-faults-setup.ts), on the test's clock. The quit is
// the steps of the quit's coordinator (quitSteps of src/main/quit-grace.ts) without its first, which tells the
// registry that the app departs: here the same registry serves the next start, whose Sessions must send. Its grace
// and window are autopilot-faults-quit.test.ts's. restartApp() is the next start, and its continueCutOff() what the
// app does once its first window is made (continueCutOffRuns). Each ends with checkRecovery
// (test/autopilot-invariants.ts).
import { appendFileSync, cpSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { reopenRun } from '../../src/main/autopilot/journal'
import { LINK_WAIT_MS, type Autopilot, type AutopilotDeps } from '../../src/main/autopilot/run'
import { autopilotHandlers } from '../../src/main/ipc/autopilot'
import { autopilotInclude, autopilotStatusLine } from '../../src/shared/ipc/autopilot'
import { journalFileName, type JournalEvent, type SuspendCause } from '../../src/shared/autopilot/journal'
import { checkRecovery } from '../autopilot-invariants'
import { EPIC, faultRun, PROJECT, until, type FaultRun, type FaultRunOptions, type FaultScript } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', slash_commands: ['epic-wave'], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000c01' }
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const interrupted = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000c02' }
const cut = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage, modelUsage: {}, permission_denials: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000c03' }

/** Every turn runs until it is interrupted: no call outside the machine, so the quit has no grace to wait. */
const UNTIL_INTERRUPT: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut]

const WAVE_1 = `/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`

const answer = { type: 'assistant', message: { id: 'msg_restart_answer', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Wave done.' }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000c04' }
const success = { type: 'result', subtype: 'success', is_error: false, result: 'Wave done.', total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000c05' }
/** The Wave's turn ends when the test releases `wave`; a later turn runs until it is interrupted. */
const UNTIL_RELEASE: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_release', name: 'wave' }, answer, success, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut]

/** The lines of the Wave's command in what the Orchestrator got. */
const waveCommands = (h: FaultRun): string[] => h.messages().flatMap((text) => text.split('\n').filter((line) => /^\s*\/(?:worfy:)?epic-wave\b/u.test(line)))

/** A Run and its quit: the Run suspended, its Sessions halted and closed, run-suspended with `cause` written. */
function quitRun(options: FaultRunOptions) {
  const h = faultRun(options)
  const grace = {
    leave: async (cause: SuspendCause): Promise<void> => {
      h.autopilot.suspendAll()
      await h.autopilot.recordKilled()
      await h.registry.haltAll(100)
      await h.autopilot.recordQuit(cause)
    },
  }
  return { h, grace }
}

/**
 * Starts the Run and waits until Wave 1's command reached the Orchestrator and both its Tickets are claimed in the journal.
 * Both are waited for: the claims follow the Session's `prompt` event (the marks of faultRun), while the fake agent
 * records the message only when its query reads it, later; a quit in between would halt the query before it did.
 */
async function inWave1(h: FaultRun): Promise<void> {
  expect(await h.start()).toEqual({ refusal: null })
  await until(
    () => waveCommands(h).length === 1 && h.journal(1).filter((event) => event.kind === 'ticket-status' && event.state === 'claimed').length === 2,
    'Wave 1 to reach the Orchestrator and claim its Tickets',
  )
}

const runOf = (h: FaultRun): string => h.journal(1)[0]!.run
const journalFile = (h: FaultRun): string => join(h.dataRoot, 'autopilot', journalFileName(runOf(h)))

/** The journal as a killed app leaves it: every line before the run-suspended the quit wrote. */
function asIfKilled(h: FaultRun): void {
  const lines = readFileSync(journalFile(h), 'utf8').split('\n').filter((line) => line !== '')
  const kept = lines.filter((line) => (JSON.parse(line) as JournalEvent).kind !== 'run-suspended')
  expect(kept).toHaveLength(lines.length - 1)
  writeFileSync(journalFile(h), kept.join('\n') + '\n')
}

/**
 * The transcript of the Orchestrator's session of Wave 1 as the restart finds it: the implementer of 01 called `command`
 * and got no result (worfy-continuity tickets 06, 07).
 */
function implementerHolds(h: FaultRun, command: string): void {
  const session = (h.journal(1).find((event) => event.kind === 'wave-started') as Extract<JournalEvent, { kind: 'wave-started' }>).session!
  writeFileSync(join(h.transcripts, `${session}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: session, timestamp: '2026-11-18T09:59:00.000Z', message: { role: 'user', content: WAVE_1 } })}\n`)
  mkdirSync(join(h.transcripts, session, 'subagents'), { recursive: true })
  const implementer = [
    { type: 'user', isSidechain: true, agentId: 'impl01', sessionId: session, timestamp: '2026-11-18T10:00:00.000Z', message: { role: 'user', content: `Implement the ticket .scratch/${EPIC}/issues/01-ticket-1.md` } },
    {
      type: 'assistant',
      isSidechain: true,
      agentId: 'impl01',
      sessionId: session,
      timestamp: '2026-11-18T10:20:00.000Z',
      message: { id: 'm-1', role: 'assistant', content: [{ type: 'tool_use', id: 't-held', name: 'Bash', input: { command, description: 'Hold the Ticket' } }] },
    },
  ]
  appendFileSync(join(h.transcripts, session, 'subagents', 'agent-impl01.jsonl'), implementer.map((line) => JSON.stringify(line)).join('\n') + '\n')
}

/** The `wave-started` of Wave 1. */
const waveOne = (h: FaultRun) => h.journal(1).find((event) => event.kind === 'wave-started') as Extract<JournalEvent, { kind: 'wave-started' }>

/** The implementer of implementerHolds wrote its transcript last at `at`, in ms. */
function heldSince(h: FaultRun, at: number): void {
  utimesSync(join(h.transcripts, waveOne(h).session!, 'subagents', 'agent-impl01.jsonl'), new Date(at), new Date(at))
}

/** Two continuations by itself within the hour already: run-continued and run-suspended twice after the quit's line. */
async function continuedTwice(h: FaultRun): Promise<void> {
  const journal = await reopenRun(runOf(h), { env: { WORFY_DATA_DIR: h.dataRoot } })
  for (let round = 0; round < 2; round++) {
    await journal.append({ kind: 'run-continued', after: 'quit' })
    await journal.append({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null })
  }
}

describe('a Run continued after a restart of the app (worfy-continuity ticket 06)', () => {
  it('a quit in the middle of a Wave: the start continues the same Run — run-continued, one new Wave with the cut-off Tickets as resumed — and the cut-off Wave is not sent again', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'] })
    const run = runOf(h)

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    const state = await autopilot.continueCutOff(PROJECT)
    expect(state).toMatchObject({ status: 'running', epic: EPIC, run })
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    // One journal: the Run went on in its own, under its id.
    expect(h.journals()).toHaveLength(1)
    const after = h.journal(1).slice(h.journal(1).findIndex((event) => event.kind === 'run-suspended') + 1)
    expect(after.map((event) => event.kind)).toEqual(['run-continued', 'wave-started'])
    expect(after[0]).toMatchObject({ kind: 'run-continued', after: 'quit', run })
    // The Wave is numbered after the cut-off one, with 01 and 02 as resumed, in a new session with wave-brief.
    expect(after[1]).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['01', '02'] })
    expect(waveCommands(h)).toEqual([WAVE_1, WAVE_1])
    expect(h.messages().at(-1)).toContain(`wave-brief ${EPIC}`)
    expect(autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })

    const stopped = await autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ reason: 'user-force-stop', resumable: [1, 2] })
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('nothing follows run-suspended: a guard refusal the run reads as it lets its Session go after the line stays out of the journal, and the start continues the Run after quit (mutation-2026-12-13-r3 ticket 05)', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    // Every Session gets a guard file (WORFY_GUARD_LOG), as in the app, so the run follows its Orchestrator's.
    Object.assign(h.registry, { guardLogFolder: join(h.dataRoot, 'guard-log') })
    mkdirSync(join(h.dataRoot, 'guard-log'), { recursive: true })
    await inWave1(h)
    const session = (h.journal(1).find((event) => event.kind === 'wave-started') as Extract<JournalEvent, { kind: 'wave-started' }>).session!
    const guardLog = h.registry.find(session)?.guardLog ?? null
    expect(guardLog).not.toBeNull()

    // The quit's steps (quitSteps of src/main/quit-grace.ts); the guard refused once more in the Session's last moments,
    // after the halt read its file, so the run reads that line only as it lets the Session go — after run-suspended.
    h.autopilot.suspendAll()
    await h.autopilot.recordKilled()
    await h.registry.haltAll(100)
    const refusal = { time: new Date().toISOString(), rule: 'uncommitted-work', agent: null, agent_id: null, ticket: null, tool: 'Bash', command: 'git reset --hard', session: null }
    appendFileSync(guardLog!, `${JSON.stringify(refusal)}\n`)
    await h.autopilot.recordQuit('quit')

    // run-suspended stays the run's last line: the journal reads as cut off by the quit, not as anything after it.
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'] })
    const run = runOf(h)

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'running', epic: EPIC, run })
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journals()).toHaveLength(1)
    expect(h.kinds(1).slice(-3)).toEqual(['run-suspended', 'run-continued', 'wave-started'])
    expect(h.journal(1).at(-2)).toMatchObject({ kind: 'run-continued', after: 'quit', run })

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('a crash without run-suspended: the start continues the Run all the same, with run-continued after crash', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    asIfKilled(h)

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journals()).toHaveLength(1)
    // Between them the claims the Run has its Tickets by: the crash left them unknown (worfy-polish ticket 511).
    expect(h.kinds(1).filter((kind, index, kinds) => index >= kinds.indexOf('run-continued') && kind !== 'ticket-status')).toEqual(['run-continued', 'wave-started'])
    expect(h.journal(1).find((event) => event.kind === 'run-continued')).toMatchObject({ after: 'crash' })
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['01', '02'] })
    expect(waveCommands(h)).toEqual([WAVE_1, WAVE_1])

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', continued: 'crash', waves: 2 }))).toEqual([])
  })

  it('a quit during the wait for the Limits: after the start the wait goes on to its until, and no command goes before it', async () => {
    // Wave 1 goes through; the turn of Wave 2 is refused by the Limits, its Ticket 03 claimed.
    const { h, grace } = quitRun({ scripts: ['autopilot-waves', 'autopilot-limits', UNTIL_INTERRUPT] })
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt' && /epic-wave .*\b01, 02\b/u.test(event.text)) h.setMarks('claimed')
    })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'waiting' || h.state().status === 'stopped', 'the wait for the Limits')
    expect(h.state()).toMatchObject({ status: 'waiting', wave: 2 })
    await grace.leave('update')
    const suspended = h.journal(1).at(-1) as Extract<JournalEvent, { kind: 'run-suspended' }>
    expect(suspended).toMatchObject({ kind: 'run-suspended', cause: 'update', wave: 2, tickets: ['03'], wait: { kind: 'limits' } })
    const until_ = Date.parse(suspended.wait!.until!)
    const commands = waveCommands(h).length

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    const state = autopilot.state(PROJECT)
    expect(state).toMatchObject({ status: 'waiting', waitingFor: 'limits', resumesAt: until_ })
    const resumes = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(until_)
    expect(autopilotStatusLine(state, { timeZone: 'UTC' })).toBe(`waiting for limits · resumes ${resumes}`)
    // Up to the last millisecond of the wait nothing goes.
    h.clock.advance(until_ - h.clock.now - 1)
    for (let tick = 0; tick < 5; tick++) await new Promise((done) => setImmediate(done))
    expect(waveCommands(h)).toHaveLength(commands)
    expect(h.kinds(1).at(-1)).toBe('run-continued')
    h.clock.advance(1)
    await until(() => waveCommands(h).length === commands + 1 && h.kinds(1).at(-1) === 'wave-started', 'the Wave after the wait')
    expect(h.kinds(1).slice(-3)).toEqual(['run-continued', 'resumed', 'wave-started'])
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 3, tickets: ['03'] })
    expect(h.journal(1).at(-3)).toMatchObject({ kind: 'run-continued', after: 'update' })

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'update', continued: 'update', waves: 3 }))).toEqual([])
  })

  it('the same, and somebody claimed the Ticket anew during the wait, which the watch has not said yet: no Wave takes it, and the Run leaves it to nobody (worfy-polish 511)', async () => {
    const { h, grace } = quitRun({ scripts: ['autopilot-waves', 'autopilot-limits', UNTIL_INTERRUPT] })
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt' && /epic-wave .*\b01, 02\b/u.test(event.text)) h.setMarks('claimed')
    })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'waiting' || h.state().status === 'stopped', 'the wait for the Limits')
    await grace.leave('update')
    const suspended = h.journal(1).at(-1) as Extract<JournalEvent, { kind: 'run-suspended' }>
    expect(suspended).toMatchObject({ kind: 'run-suspended', tickets: ['03'], wait: { kind: 'limits' } })
    const commands = waveCommands(h).length

    const autopilot = h.restartApp()
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    // No watcher is told: the Run reads it itself once the wait is over.
    const file = join(h.repo, '.scratch', EPIC, 'issues', '03-ticket-3.md')
    const text = readFileSync(file, 'utf8')
    expect(text).toMatch(/^Status: claimed /mu)
    writeFileSync(file, text.replace(/^Status: .*$/mu, 'Status: claimed 2026-11-19T08:00Z'))
    h.clock.advance(Date.parse(suspended.wait!.until!) - h.clock.now)
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the end of the Run')
    expect(waveCommands(h)).toHaveLength(commands)
    expect(autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', resumable: [] })
  })

  it('the third start within the hour: no continuation, the line says cut off by restart, and Resume continues the Run', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    await continuedTwice(h)
    const lines = h.journal(1).length

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    const state = await autopilot.continueCutOff(PROJECT)
    expect(state).toMatchObject({ status: 'stopped', epic: EPIC, run: runOf(h), reason: null, cutOff: { after: 'quit' } })
    expect(autopilotStatusLine(state)).toMatch(/^cut off by restart · \d\d:\d\d$/u)
    // Nothing went and nothing was written; a new Run is refused while this one waits.
    expect(h.journal(1)).toHaveLength(lines)
    expect(waveCommands(h)).toEqual([WAVE_1])
    expect(await h.start()).toEqual({ refusal: `A Run of Epic ${EPIC} cut off by the restart of worfy waits: Resume or Discard it first` })
    expect(h.journals()).toHaveLength(1)

    expect(autopilot.claim(PROJECT)).toBe('cut-off')
    const resumed = await autopilot.resumeCutOff(PROJECT)
    expect(autopilot.claim(PROJECT)).toBe('owns')
    expect(resumed).toMatchObject({ status: 'running', run: runOf(h) })
    expect(resumed.cutOff).toBeUndefined()
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the resumed Run')
    expect(h.kinds(1).slice(-2)).toEqual(['run-continued', 'wave-started'])
    expect(h.journal(1).filter((event) => event.kind === 'run-continued')).toHaveLength(3)

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('a paused Project (worfy-polish ticket 183): the start does not continue the Run, it waits with the reason; resumed, it goes on by itself, once', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    // Paused while the Run goes on: the pause does not touch it.
    h.setPaused(true)
    expect(h.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
    await grace.leave('quit')

    const autopilot = h.restartApp()
    h.setMarks('none')
    // Its claim on the Orchestrator (a queue the pause held waits for its end): not known before the journals are read.
    expect(autopilot.claim(PROJECT)).toBe('unknown')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'The Project is paused: the Run goes on when the Project is resumed' })
    expect(autopilot.claim(PROJECT)).toBe('cut-off')
    expect(await autopilot.pauseLifted(PROJECT)).toMatchObject({ cutOff: { after: 'quit' } })
    expect(waveCommands(h)).toEqual([WAVE_1])

    h.setPaused(false)
    const lifted = autopilot.pauseLifted(PROJECT)
    // Its checks may still refuse it.
    expect(autopilot.claim(PROJECT)).toBe('unknown')
    expect(await lifted).toMatchObject({ status: 'running', epic: EPIC })
    expect(autopilot.claim(PROJECT)).toBe('owns')
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    await autopilot.pauseLifted(PROJECT)
    expect(waveCommands(h)).toHaveLength(2)
    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('the claim of a Run the start continues: not known until it goes on or is refused; a failed read of it leaves none', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    const refused = h.restartApp()
    const during: string[] = []
    vi.spyOn(refused as unknown as { ownChecks(): Promise<never> }, 'ownChecks').mockImplementationOnce(() => {
      during.push(refused.claim(PROJECT))
      return Promise.reject(new Error('the Epic cannot be read'))
    })
    expect(await refused.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'the Epic cannot be read' })
    expect(during).toEqual(['unknown'])
    expect(refused.claim(PROJECT)).toBe('cut-off')
    await refused.discardCutOff(PROJECT)
    expect(refused.claim(PROJECT)).toBe('none')

    const unread = h.restartApp()
    vi.spyOn(unread as unknown as { lastRun(): Promise<never> }, 'lastRun').mockRejectedValueOnce(new Error('the state cannot be told'))
    await expect(unread.continueCutOff(PROJECT)).rejects.toThrow('the state cannot be told')
    expect(unread.claim(PROJECT)).toBe('none')
  })

  it('a Run that waits for Resume by its own rule is not continued by the lift of a pause', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    h.setPaused(true)
    await continuedTwice(h)
    const capped = h.restartApp()
    expect(await capped.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: null })
    h.setPaused(false)
    expect(await capped.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' } })
    expect(waveCommands(h)).toEqual([WAVE_1])
    await capped.discardCutOff(PROJECT)
  })

  it('a Run the pause held and a person discarded is not continued by the lift', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    h.setPaused(true)
    const held = h.restartApp()
    expect(await held.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'The Project is paused: the Run goes on when the Project is resumed' })
    expect(await held.discardCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'discarded' })
    expect(held.claim(PROJECT)).toBe('none')
    h.setPaused(false)
    expect((await held.pauseLifted(PROJECT)).cutOff).toBeUndefined()
    expect(waveCommands(h)).toEqual([WAVE_1])
    expect(checkRecovery(h.recovery({ stop: 'discarded', waves: 1 }))).toEqual([])
  })

  it('a Discard of a Run the pause held that cannot be written: the lift does not continue it', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    h.setPaused(true)
    const held = h.restartApp()
    await held.continueCutOff(PROJECT)
    vi.spyOn(held as unknown as { reopen(): Promise<never> }, 'reopen').mockRejectedValueOnce(new Error('the disk is full'))
    expect(await held.discardCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'Could not discard the Run: the disk is full' })
    h.setPaused(false)
    expect(await held.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', message: 'Could not discard the Run: the disk is full' })
    expect(waveCommands(h)).toEqual([WAVE_1])
    await held.discardCutOff(PROJECT)
  })

  it('a Run the pause held is decided on once: after a Resume that failed, or a lift that failed, the next lift starts nothing more', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    /** The Run held by the pause at a new start, whose next check of its Epic fails. */
    const heldAtStart = async () => {
      h.setPaused(true)
      const autopilot = h.restartApp()
      expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ message: 'The Project is paused: the Run goes on when the Project is resumed' })
      vi.spyOn(autopilot as unknown as { ownChecks(): Promise<never> }, 'ownChecks').mockRejectedValueOnce(new Error('the Epic cannot be read'))
      return autopilot
    }
    const resumed = await heldAtStart()
    expect(await resumed.resumeCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: 'the Epic cannot be read' })
    h.setPaused(false)
    expect(await resumed.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', message: 'the Epic cannot be read' })

    const lifted = await heldAtStart()
    h.setPaused(false)
    expect(await lifted.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', message: 'the Epic cannot be read' })
    expect(await lifted.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', message: 'the Epic cannot be read' })
    expect(waveCommands(h)).toEqual([WAVE_1])
    await lifted.discardCutOff(PROJECT)
  })

  it('the third start within the hour and Discard: run-stopped with discarded and the Tickets in work, and the next Run takes them along', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    await continuedTwice(h)

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' } })
    const discarded = await autopilot.discardCutOff(PROJECT)
    expect(discarded).toMatchObject({ status: 'stopped', reason: 'discarded', resumable: [1, 2], run: runOf(h) })
    expect(discarded.cutOff).toBeUndefined()
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'discarded', tickets: ['01', '02'] })
    expect(waveCommands(h)).toEqual([WAVE_1])

    // A new Run now begins a journal of its own, and takes the discarded Wave's Tickets along.
    expect(await h.startAgain()).toEqual({ refusal: null })
    // The command goes before its wave-started line is written: wait for both.
    await until(() => waveCommands(h).length === 2 && h.journals().length === 2 && h.kinds(2).includes('wave-started'), 'the Wave of the next Run')
    expect(h.journal(2).filter((event) => event.kind === 'wave-started')).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'discarded', waves: 2 }))).toEqual([])
  })

  it('an implementer held gh pr merge without a result: after the start its Ticket is not in the Wave and stays claimed', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    // The transcript of the Orchestrator's session of Wave 1: an implementer of 01 called gh pr merge, no result.
    const session = (h.journal(1).find((event) => event.kind === 'wave-started') as Extract<JournalEvent, { kind: 'wave-started' }>).session!
    writeFileSync(join(h.transcripts, `${session}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: session, timestamp: '2026-11-18T09:59:00.000Z', message: { role: 'user', content: WAVE_1 } })}\n`)
    mkdirSync(join(h.transcripts, session, 'subagents'), { recursive: true })
    const implementer = [
      { type: 'user', isSidechain: true, agentId: 'impl01', sessionId: session, timestamp: '2026-11-18T10:00:00.000Z', message: { role: 'user', content: `Implement the ticket .scratch/${EPIC}/issues/01-ticket-1.md` } },
      {
        type: 'assistant',
        isSidechain: true,
        agentId: 'impl01',
        sessionId: session,
        timestamp: '2026-11-18T10:20:00.000Z',
        message: { id: 'm-1', role: 'assistant', content: [{ type: 'tool_use', id: 't-merge', name: 'Bash', input: { command: 'gh pr merge 41 --squash', description: 'Merge the PR' } }] },
      },
    ]
    appendFileSync(join(h.transcripts, session, 'subagents', 'agent-impl01.jsonl'), implementer.map((line) => JSON.stringify(line)).join('\n') + '\n')

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['02'] })
    expect(waveCommands(h)).toEqual([WAVE_1, `/epic-wave Ticket-ы 02 эпика ${EPIC}`])
    // 01 is left as it was: claimed, for a person.
    expect(readFileSync(join(h.repo, '.scratch', EPIC, 'issues', '01-ticket-1.md'), 'utf8')).toContain('Status: claimed')

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('an implementer held git push without a result: its Ticket is not in the Wave, the journal says unknown-side-effects with the Ticket and the command, and the state marks it (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'git push origin demo/01')

    const autopilot = h.restartApp()
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['02'] })
    const marks = h.journal(1).filter((event) => event.kind === 'unknown-side-effects')
    expect(marks).toMatchObject([{ epic: EPIC, ticket: '01', actions: ['git push origin demo/01'] }])
    // Written once the Run went on, before its next Wave.
    expect(h.kinds(1).indexOf('unknown-side-effects')).toBeGreaterThan(h.kinds(1).indexOf('run-continued'))
    expect(autopilot.state(PROJECT).unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['git push origin demo/01'] }])

    // A Force stop names its Wave (02) only: the marked Ticket is not resumable until Checked, include.
    const stopped = await autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', resumable: [2], unknownSideEffects: [{ epic: EPIC, ticket: 1 }] })
    const included = await autopilot.includeChecked(PROJECT, EPIC, 1)
    expect(included.resumable).toEqual([1, 2])
    expect(included.unknownSideEffects).toBeUndefined()
    expect(h.journal(1).filter((event) => event.kind === 'side-effects-checked')).toMatchObject([{ epic: EPIC, ticket: '01' }])
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('an implementer cut off in the same session before the Wave began holds nothing: both Tickets go on (worfy-polish ticket 421)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'git push origin demo/01')
    // The Run began 10 min before the Wave, and the implementer wrote last between the two (worfy-polish ticket 425).
    const wave = Date.parse(waveOne(h).at)
    const lines = readFileSync(journalFile(h), 'utf8').split('\n').filter((line) => line !== '')
    const earlier = lines.map((line) => JSON.parse(line) as JournalEvent).map((event) => (event.kind === 'run-started' ? { ...event, at: new Date(wave - 600_000).toISOString() } : event))
    writeFileSync(journalFile(h), earlier.map((event) => JSON.stringify(event)).join('\n') + '\n')
    expect(Date.parse(h.journal(1).find((event) => event.kind === 'run-started')!.at)).toBe(wave - 600_000)
    heldSince(h, wave - 60_000)

    const autopilot = h.restartApp()
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['01', '02'] })
    expect(h.kinds(1)).not.toContain('unknown-side-effects')
    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('a Run cut off again before its next Wave: its implementer counts from the start of the Wave, not from the last start of worfy (worfy-polish ticket 421)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'git push origin demo/01')
    const wrote = Date.parse(waveOne(h).at) + 5
    heldSince(h, wrote)
    await until(() => Date.now() > wrote, 'the time after the implementer wrote')
    const journal = await reopenRun(runOf(h), { env: { WORFY_DATA_DIR: h.dataRoot } })
    await journal.append({ kind: 'run-continued', after: 'quit' })
    await journal.append({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null })

    const autopilot = h.restartApp()
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['02'] })
    expect(h.journal(1).filter((event) => event.kind === 'unknown-side-effects')).toMatchObject([{ epic: EPIC, ticket: '01', actions: ['git push origin demo/01'] }])
    await autopilot.forceStop(PROJECT)
  })

  it('Checked, include while the continued Run goes on: the next Wave takes the Ticket along as resumed (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({
      // Wave 1's session; the Orchestrator taken again after the restart, which gets no message; Wave 2's new session,
      // whose turn ends on the release; Wave 3's.
      scripts: [UNTIL_INTERRUPT, UNTIL_INTERRUPT, UNTIL_RELEASE, UNTIL_INTERRUPT],
      marks: 'claimed',
      processes: 'exit-at-once',
    })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'gh pr merge 41 --squash')

    const autopilot = h.restartApp()
    // From the restart on the Orchestrator does each Wave it gets: its Tickets are done.
    h.setMarks('done')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).includes('wave-started') && h.journal(1).filter((event) => event.kind === 'wave-started').length === 2, 'Wave 2 of the continued Run')
    expect(autopilot.state(PROJECT).unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['gh pr merge 41'] }])

    const included = await autopilot.includeChecked(PROJECT, EPIC, 1)
    expect(included.unknownSideEffects).toBeUndefined()
    expect(h.journal(1).filter((event) => event.kind === 'side-effects-checked')).toMatchObject([{ epic: EPIC, ticket: '01' }])
    // Wave 2 ends: 02 is done, 03 still waits for 01, and 01 goes along in the next Wave.
    h.releases.release('wave')
    // The fake agent records the command only when its query reads it, after the journal line: wait for both.
    await until(() => waveCommands(h).length === 3 && h.journal(1).filter((event) => event.kind === 'wave-started').length === 3, 'Wave 3 of the continued Run')
    expect(h.journal(1).filter((event) => event.kind === 'wave-started').at(-1)).toMatchObject({ wave: 3, tickets: ['01'] })
    expect(waveCommands(h).at(-1)).toMatch(/\b01\b/u)
    expect(waveCommands(h).at(-1)).not.toMatch(/\b0[23]\b/u)

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 3 }))).toEqual([])
  })

  it('Discard of a Run whose implementer held gh pr merge without a result: the Ticket is marked before run-stopped and is not resumable; the next Run leaves it out, keeps its mark, and Checked, include through autopilot.include gives it back (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'gh pr merge 41 --squash')
    await continuedTwice(h)

    const autopilot = h.restartApp()
    // The Orchestrator after the restart claims nothing again: the Tickets are claimed already.
    h.setMarks('none')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' } })
    const discarded = await autopilot.discardCutOff(PROJECT)
    expect(discarded).toMatchObject({ status: 'stopped', reason: 'discarded', resumable: [2], run: runOf(h) })
    expect(discarded.unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['gh pr merge 41'] }])
    // The mark goes to the journal before the Discard's run-stopped: the next Run reads it from there.
    expect(h.journal(1).slice(-2)).toMatchObject([
      { kind: 'unknown-side-effects', epic: EPIC, ticket: '01', actions: ['gh pr merge 41'] },
      { kind: 'run-stopped', reason: 'discarded', tickets: ['01', '02'] },
    ])

    // The next Run takes 02 along, not 01, and its state keeps the mark.
    expect(await h.startAgain()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length === 2 && h.journals().length === 2 && h.kinds(2).includes('wave-started'), 'the Wave of the next Run')
    expect(h.journal(2).filter((event) => event.kind === 'wave-started')).toMatchObject([{ wave: 1, tickets: ['02'] }])
    expect(waveCommands(h).at(-1)).toBe(`/epic-wave Ticket-ы 02 эпика ${EPIC}`)
    expect(h.state().unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['gh pr merge 41'] }])

    // «Checked, include» as the window sends it: the channel reaches includeChecked of the app's Autopilot.
    const include = autopilotHandlers(() => h.autopilot).find((handler) => handler.channel === autopilotInclude)!
    const included = (await include.handle({ projectId: PROJECT, epic: EPIC, ticket: 1 } as never, { event: {} as never })) as ReturnType<typeof h.state>
    expect(included.unknownSideEffects).toBeUndefined()
    expect(h.journal(2).filter((event) => event.kind === 'side-effects-checked')).toMatchObject([{ epic: EPIC, ticket: '01' }])

    await h.autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'discarded', waves: 2 }))).toEqual([])
  })

  it('after a restart of the app the stopped Run keeps its mark — the state the toast reads — and Checked, include then writes to that Run\'s journal (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'git push origin demo/01')
    const first = h.restartApp()
    h.setMarks('none')
    await first.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    await first.forceStop(PROJECT)
    expect(h.kinds(1)).toContain('run-stopped')

    // The app starts again: the Run is not cut off — it stopped — and its open mark comes back from its journal.
    const next = h.restartApp()
    expect(next.state(PROJECT).unknownSideEffects).toBeUndefined()
    const state = await next.continueCutOff(PROJECT)
    expect(state).toMatchObject({ status: 'stopped', run: runOf(h), resumable: [2], unknownSideEffects: [{ epic: EPIC, ticket: 1, actions: ['git push origin demo/01'] }] })
    expect(state.cutOff).toBeUndefined()
    expect(h.journals()).toHaveLength(1)

    const included = await next.includeChecked(PROJECT, EPIC, 1)
    expect(included.resumable).toEqual([1, 2])
    expect(included.unknownSideEffects).toBeUndefined()
    expect(h.journal(1).filter((event) => event.kind === 'side-effects-checked')).toMatchObject([{ epic: EPIC, ticket: '01' }])
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('a second quit of a continued Run keeps the mark of the first: the next continuation still holds the Ticket out, with its mark, and writes no second line (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'git push origin demo/01')
    const first = h.restartApp()
    h.setMarks('none')
    await first.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'Wave 2 of the continued Run')
    await grace.leave('quit')
    expect(h.kinds(1).at(-1)).toBe('run-suspended')

    const second = h.restartApp()
    await second.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 3 && h.journal(1).filter((event) => event.kind === 'wave-started').length === 3, 'Wave 3 after the second restart')
    expect(h.journal(1).filter((event) => event.kind === 'wave-started').at(-1)).toMatchObject({ wave: 3, tickets: ['02'] })
    expect(h.journal(1).filter((event) => event.kind === 'run-continued')).toHaveLength(2)
    expect(h.journal(1).filter((event) => event.kind === 'unknown-side-effects')).toHaveLength(1)
    expect(second.state(PROJECT).unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['git push origin demo/01'] }])

    await second.forceStop(PROJECT)
    expect(second.state(PROJECT)).toMatchObject({ resumable: [2], unknownSideEffects: [{ epic: EPIC, ticket: 1 }] })
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 3 }))).toEqual([])
  })

  it('a Ticket given back by Checked, include before its Run was cut off again is not marked again for the same call: the continuation takes it along (worfy-continuity ticket 07)', async () => {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    implementerHolds(h, 'gh pr merge 41 --squash')
    // The Run went on once, marked 01, the person gave it back, and a quit came before the next Wave: the same
    // transcript still has the call without its result.
    const journal = await reopenRun(runOf(h), { env: { WORFY_DATA_DIR: h.dataRoot } })
    await journal.append({ kind: 'run-continued', after: 'quit' })
    await journal.append({ kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] }, EPIC)
    await journal.append({ kind: 'side-effects-checked', ticket: '01' }, EPIC)
    await journal.append({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null })

    const autopilot = h.restartApp()
    h.setMarks('none')
    await autopilot.continueCutOff(PROJECT)
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['01', '02'] })
    expect(h.journal(1).filter((event) => event.kind === 'unknown-side-effects')).toHaveLength(1)
    expect(autopilot.state(PROJECT).unknownSideEffects).toBeUndefined()

    await autopilot.forceStop(PROJECT)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })
})

/** The deps of `autopilot`, the same object for the Autopilot after restartApp(): a test makes one of its calls fail. */
const depsOf = (autopilot: Autopilot): AutopilotDeps => (autopilot as unknown as { deps: AutopilotDeps }).deps

describe('a start that fails after run-started (audit-2026-12-21 ticket 09)', () => {
  it('writes run-stopped with start-refused and the reason: the next start of the app does not continue the Run, and a new one starts', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    const deps = depsOf(h.autopilot)
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    // The write of run-stopped waits for the test: the start answers only once that line is in the file.
    const open = deps.journal
    let write = (): void => undefined
    let asked = (): void => undefined
    const written = new Promise<void>((resolve) => (write = resolve))
    const writing = new Promise<void>((resolve) => (asked = resolve))
    vi.spyOn(deps, 'journal').mockImplementationOnce(async (start) => {
      const journal = await open(start)
      return {
        run: journal.run,
        append: async (fields, epic) => {
          if (fields.kind === 'run-stopped') {
            asked()
            await written
          }
          await journal.append(fields, epic)
        },
      }
    })
    // What the run holds is let go right after that write: a start that does not wait for it is there in the same turn of
    // the event loop as the write itself.
    const letGo = vi.spyOn(h.autopilot as unknown as { release(run: unknown, giveBack: boolean): Promise<void> }, 'release')
    const given = vi.spyOn(h.orchestrators, 'setUnattended')
    const order: string[] = []
    const started = h.start().then((answer) => {
      order.push(`answered after ${h.kinds(1).at(-1)}`)
      return answer
    })
    await writing
    await new Promise((done) => setImmediate(done))
    expect(letGo).not.toHaveBeenCalled()
    expect(order).toEqual([])
    write()
    expect(await started).toEqual({ refusal: 'the workflow watch cannot open' })
    expect(order).toEqual(['answered after run-stopped'])
    // Then the Orchestrator goes back to the person.
    expect(given.mock.calls.map(([, unattended]) => unattended)).toEqual([true, false])
    expect(h.autopilot.anyRunning()).toBe(false)

    const autopilot = h.restartApp()
    const state = await autopilot.continueCutOff(PROJECT)
    expect(state.status).toBe('stopped')
    expect(state.cutOff).toBeUndefined()
    expect(autopilot.claim(PROJECT)).toBe('none')
    expect(waveCommands(h)).toEqual([])
    expect(h.kinds(1)).toEqual(['run-started', 'run-stopped'])
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'start-refused', message: 'the workflow watch cannot open' })

    // Nothing waits for Resume or Discard: a new Run starts in its own journal.
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => waveCommands(h).length === 1 && h.kinds(2).at(-1) === 'ticket-status', 'the Wave of the new Run')
    expect(h.journals()).toHaveLength(2)
    await autopilot.forceStop(PROJECT)
  })

  it('keeps the Tickets the Run before left: the next Run takes them along', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ reason: 'user-force-stop', resumable: [1, 2] })
    h.setMarks('none')
    vi.spyOn(depsOf(h.autopilot), 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    expect(await h.start()).toEqual({ refusal: 'the workflow watch cannot open' })

    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.kinds(3).includes('wave-started'), 'the Wave of the third Run')
    expect(h.journal(3).find((event) => event.kind === 'wave-started')).toMatchObject({ wave: 1, tickets: ['01', '02'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it('whose Session closed first keeps the one run-stopped of that end', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    vi.spyOn(depsOf(h.autopilot), 'watchWorkflow').mockImplementationOnce(async () => {
      await h.registry.haltAll(100)
      throw new Error('the workflow watch cannot open')
    })
    expect(await h.start()).toEqual({ refusal: 'the workflow watch cannot open' })
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'session-closed' }])
    expect(h.autopilot.anyRunning()).toBe(false)
    expect((await h.restartApp().continueCutOff(PROJECT)).cutOff).toBeUndefined()
  })

  it('whose Session closes while run-stopped is written gets no second one', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    type Failing = { startFailed(run: { enqueue(task: () => void): Promise<void> }, error: unknown): Promise<void> }
    const failed = vi.spyOn(h.autopilot as unknown as Failing, 'startFailed')
    const deps = depsOf(h.autopilot)
    const open = deps.journal
    vi.spyOn(deps, 'journal').mockImplementationOnce(async (start) => {
      const journal = await open(start)
      return {
        run: journal.run,
        append: async (fields, epic) => {
          await journal.append(fields, epic)
          if (fields.kind === 'run-stopped') await h.registry.haltAll(100)
        },
      }
    })
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    expect(await h.start()).toEqual({ refusal: 'the workflow watch cannot open' })
    // What the closed Session left in the run's order has run by then.
    const run = failed.mock.calls[0]![0]
    await run.enqueue(() => undefined)
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'start-refused' }])
  })
})

describe('a cut-off Run and what else happens to its Epic (audit-2026-12-21 ticket 26)', () => {
  const ORIGIN = 'git.example.com/o/r'
  const CUT_OFF_WAITS = `A Run of Epic ${EPIC} cut off by the restart of worfy waits: Resume or Discard it first`
  const ELSEWHERE = `Autopilot is already running Epic ${EPIC} of this repository on Studio`

  /**
   * A Run cut off in Wave 1 and the next start of the app. The Linked machine Studio answers the Epics of `studio` as
   * its runs; `asked` keeps this Machine's own runs as Studio would read them at each question.
   */
  async function cutOffWithStudio(edit: (h: FaultRun) => Promise<void> | void = () => undefined) {
    const { h, grace } = quitRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await grace.leave('quit')
    await edit(h)
    h.setMarks('none')
    const autopilot = h.restartApp()
    const studio: string[] = []
    const asked: ReturnType<Autopilot['runKeys']>[] = []
    const deps = depsOf(autopilot)
    deps.origin = () => Promise.resolve(ORIGIN)
    deps.linkedRuns = () => {
      asked.push(autopilot.runKeys())
      return Promise.resolve([{ machine: 'Studio', runs: studio.map((epic) => ({ epic, origin: ORIGIN })) }])
    }
    return { h, autopilot, deps, studio, asked, before: readFileSync(journalFile(h), 'utf8') }
  }

  /** The run-started line of the cut-off Run with `fields` added, as a start that had them wrote it. */
  function startedWith(h: FaultRun, fields: Record<string, unknown>): void {
    const [first, ...rest] = readFileSync(journalFile(h), 'utf8').split('\n')
    writeFileSync(journalFile(h), [JSON.stringify({ ...(JSON.parse(first!) as object), ...fields }), ...rest].join('\n'))
  }

  /** The continued Run sends its Wave; then it is stopped. */
  async function goesOn(h: FaultRun, autopilot: Autopilot): Promise<void> {
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).filter((event) => event.kind === 'run-continued')).toHaveLength(1)
    await autopilot.forceStop(PROJECT)
  }

  /** The cut-off Run waits for a person: a pause of its Project held it at the start of the app. */
  async function waitsForPerson(h: FaultRun, autopilot: Autopilot): Promise<void> {
    h.setPaused(true)
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' } })
  }

  /** The next read of the workflow waits for `release`; `reading` settles once it is asked for. */
  function holdWorkflow(deps: AutopilotDeps): { reading: Promise<void>; release: () => void } {
    const workflow = deps.workflow
    let release = (): void => undefined
    let asked = (): void => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    const reading = new Promise<void>((resolve) => (asked = resolve))
    vi.spyOn(deps, 'workflow').mockImplementationOnce(async (root) => {
      asked()
      await released
      return workflow(root)
    })
    return { reading, release }
  }

  it('the same Epic runs on a Linked machine: neither the start of the app nor Resume continues the Run, its journal stays as it was, and a Resume after that run has ended goes', async () => {
    const { h, autopilot, studio, asked, before } = await cutOffWithStudio()
    studio.push(EPIC)
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: ELSEWHERE })
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: ELSEWHERE })
    // While it asks, Studio sees this Machine's Run of the Epic; once refused, no more.
    expect(asked).toEqual([[{ epic: EPIC, origin: ORIGIN }], [{ epic: EPIC, origin: ORIGIN }]])
    expect(autopilot.runKeys()).toEqual([])
    expect(autopilot.running(PROJECT)).toBe(false)
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    expect(waveCommands(h)).toEqual([WAVE_1])

    studio.length = 0
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running', run: runOf(h) })
    await goesOn(h, autopilot)
    expect(checkRecovery(h.recovery({ stop: 'user-force-stop', suspended: 'quit', continued: 'quit', waves: 2 }))).toEqual([])
  })

  it('a queue: an Epic the Run has left that runs elsewhere does not hold it, one still ahead does', async () => {
    const { h, autopilot, studio, before } = await cutOffWithStudio((h) => {
      cpSync(join(h.repo, '.scratch', EPIC), join(h.repo, '.scratch', 'later'), { recursive: true })
      startedWith(h, { epics: ['earlier', EPIC, 'later'] })
    })
    studio.push('later')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE.replace(EPIC, 'later') })
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    studio.splice(0, 1, 'earlier')
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
  })

  it('a Run started with "Start anyway" goes on past the run elsewhere, and a Linked machine that does not answer holds none', async () => {
    const past = await cutOffWithStudio((h) => startedWith(h, { origin: ORIGIN, override: true }))
    past.studio.push(EPIC)
    expect(await past.autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(past.h, past.autopilot)

    // Its checks run again once a busy Orchestrator is free: they go past the run elsewhere too.
    const waited = await cutOffWithStudio((h) => startedWith(h, { origin: ORIGIN, override: true }))
    waited.studio.push(EPIC)
    vi.spyOn(waited.h.orchestrators, 'busy').mockReturnValueOnce({ turn: true, queued: 0, tasks: [] })
    await waited.autopilot.continueCutOff(PROJECT)
    await goesOn(waited.h, waited.autopilot)
    expect(waited.h.kinds(1)).toContain('orchestrator-free')

    const silent = await cutOffWithStudio()
    silent.deps.linkedRuns = () => Promise.resolve([{ machine: 'Studio', runs: null }])
    expect(await silent.autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'running', unasked: ['Studio'] })
    await goesOn(silent.h, silent.autopilot)
  })

  it('the app quits while the Linked machines are asked: the Run stays cut off', async () => {
    const { h, autopilot, deps, before } = await cutOffWithStudio()
    deps.linkedRuns = async () => {
      await autopilot.stopAll()
      return []
    }
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'worfy is quitting: Autopilot does not start' })
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
  })

  it('a Resume that throws leaves the Run cut off: the next Resume goes', async () => {
    const { h, autopilot, before } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    vi.spyOn(autopilot as unknown as { freshMarks(): Promise<never> }, 'freshMarks').mockRejectedValueOnce(new Error('the marks cannot be read'))
    await expect(autopilot.resumeCutOff(PROJECT)).rejects.toThrow('the marks cannot be read')
    expect(autopilot.running(PROJECT)).toBe(false)
    expect(autopilot.claim(PROJECT)).toBe('cut-off')
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
  })

  it('Discard while a Resume is under way is refused, and the Run goes on', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    const workflow = holdWorkflow(deps)
    const resumed = autopilot.resumeCutOff(PROJECT)
    await workflow.reading
    const discarded = await autopilot.discardCutOff(PROJECT).catch((error: unknown) => error)
    workflow.release()
    expect(await resumed).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
    expect(discarded).toMatchObject({ message: `The Run of Epic ${EPIC} is being resumed: it cannot be discarded now` })
  })

  it('Discard while a Resume that is then refused is under way is refused too; the next Discard works', async () => {
    const { h, autopilot, deps, studio, before } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    studio.push(EPIC)
    const workflow = holdWorkflow(deps)
    const resumed = autopilot.resumeCutOff(PROJECT)
    await workflow.reading
    await expect(autopilot.discardCutOff(PROJECT)).rejects.toThrow('it cannot be discarded now')
    workflow.release()
    expect(await resumed).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE })
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    expect(await autopilot.discardCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'discarded' })
  })

  it('Resume and a second Discard while a Discard is under way are refused: one run-stopped, no run-continued', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    const workflow = holdWorkflow(deps)
    const discarded = autopilot.discardCutOff(PROJECT)
    await workflow.reading
    const others = await Promise.all([autopilot.resumeCutOff(PROJECT), autopilot.discardCutOff(PROJECT)].map((other) => other.catch((error: unknown) => error)))
    workflow.release()
    expect(await discarded).toMatchObject({ status: 'stopped', reason: 'discarded' })
    expect(h.kinds(1).filter((kind) => kind === 'run-stopped' || kind === 'run-continued')).toEqual(['run-stopped'])
    expect(waveCommands(h)).toEqual([WAVE_1])
    const refused = { message: `The Run of Epic ${EPIC} is being discarded already` }
    expect(others).toMatchObject([refused, refused])
  })

  it('after a Discard that could not be written a Resume goes', async () => {
    const { h, autopilot } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    vi.spyOn(autopilot as unknown as { reopen(): Promise<never> }, 'reopen').mockRejectedValueOnce(new Error('the disk is full'))
    expect(await autopilot.discardCutOff(PROJECT)).toMatchObject({ message: 'Could not discard the Run: the disk is full' })
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
  })

  /** `method` of the Autopilot fails, or acts, at its next call. */
  const once = (autopilot: Autopilot, method: 'freshMarks' | 'reopen') => vi.spyOn(autopilot as unknown as Record<'freshMarks' | 'reopen', () => Promise<unknown>>, method)

  it('a continuation that throws at the start of the app leaves the Run cut off with the error: Resume goes, and so does Discard (worfy-polish ticket 287)', async () => {
    const first = await cutOffWithStudio()
    once(first.autopilot, 'freshMarks').mockRejectedValueOnce(new Error('the marks cannot be read'))
    expect(await first.autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', run: runOf(first.h), cutOff: { after: 'quit' }, message: 'the marks cannot be read' })
    expect(first.autopilot.claim(PROJECT)).toBe('cut-off')
    expect(readFileSync(journalFile(first.h), 'utf8')).toBe(first.before)
    expect(await first.autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running', message: null })
    await goesOn(first.h, first.autopilot)

    const second = await cutOffWithStudio()
    once(second.autopilot, 'freshMarks').mockRejectedValueOnce(new Error('the marks cannot be read'))
    await second.autopilot.continueCutOff(PROJECT)
    expect(await second.autopilot.discardCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'discarded' })
    expect(second.h.kinds(1).at(-1)).toBe('run-stopped')
  })

  it('the Epic starts on a Linked machine while the continued Run waits for its busy Orchestrator: the Run is cut off again, and Resume goes once that run has ended (worfy-polish ticket 287)', async () => {
    const { h, autopilot, deps, studio } = await cutOffWithStudio()
    const ask = deps.linkedRuns!
    let questions = 0
    deps.linkedRuns = () => {
      questions += 1
      if (questions === 2) studio.push(EPIC)
      return ask()
    }
    vi.spyOn(h.orchestrators, 'busy').mockReturnValueOnce({ turn: true, queued: 0, tasks: [] })
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the refusal')
    expect(autopilot.state(PROJECT)).toMatchObject({ run: runOf(h), cutOff: { after: 'quit' }, message: ELSEWHERE })
    expect(autopilot.claim(PROJECT)).toBe('cut-off')
    // The journal has no end: the Run goes on in it, not in a new one.
    expect(h.kinds(1).slice(-4)).toEqual(['run-continued', 'orchestrator-busy', 'orchestrator-free', 'continue-refused'])
    expect(await h.start()).toEqual({ refusal: CUT_OFF_WAITS })
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE })

    studio.length = 0
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running', run: runOf(h) })
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    // The Tickets of the cut-off Wave go along, as after the first continuation.
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'wave-started', wave: 2, tickets: ['01', '02'] })
    await autopilot.forceStop(PROJECT)
  })

  it('a continued Run whose Orchestrator cannot be taken is cut off again, not ended (worfy-polish ticket 287)', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio()
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    const given = vi.spyOn(h.orchestrators, 'setUnattended')
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: 'the workflow watch cannot open' })
    expect(h.kinds(1)).not.toContain('run-stopped')
    expect(autopilot.running(PROJECT)).toBe(false)
    // The Orchestrator is a person's again.
    expect(given.mock.calls.map(([, unattended]) => unattended)).toEqual([true, false])
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running', run: runOf(h) })
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    await autopilot.forceStop(PROJECT)
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
  })

  it('the app quits while the marks are read, or while the journal is opened: the Run stays cut off and its journal as it was (worfy-polish ticket 287)', async () => {
    for (const method of ['freshMarks', 'reopen'] as const) {
      const { h, autopilot, before } = await cutOffWithStudio()
      const call = (autopilot as unknown as Record<typeof method, (...args: unknown[]) => Promise<unknown>>)[method].bind(autopilot)
      once(autopilot, method).mockImplementationOnce(async (...args: unknown[]) => {
        autopilot.suspendAll()
        await autopilot.recordQuit('quit')
        return call(...args)
      })
      expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: 'worfy is quitting: Autopilot does not start' })
      expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
      expect(waveCommands(h)).toEqual([WAVE_1])
    }
  })

  it('the app quits right after run-continued is written: no Wave goes, and the quit writes run-suspended (worfy-polish ticket 287)', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio()
    const reopen = deps.reopenJournal!
    let quit: Promise<void> = Promise.resolve()
    const taken = vi.spyOn(h.orchestrators, 'setUnattended')
    vi.spyOn(deps, 'reopenJournal').mockImplementationOnce(async (run) => {
      const journal = await reopen(run)
      return {
        run: journal.run,
        append: async (fields, epic) => {
          await journal.append(fields, epic)
          if (fields.kind !== 'run-continued') return
          autopilot.suspendAll()
          quit = autopilot.recordQuit('quit')
        },
      }
    })
    await autopilot.continueCutOff(PROJECT)
    await quit
    expect(h.kinds(1).slice(-2)).toEqual(['run-continued', 'run-suspended'])
    expect(taken).not.toHaveBeenCalled()
    expect(waveCommands(h)).toEqual([WAVE_1])
  })

  it('the Run the start continues asks only once the Linked machines had their time to connect; a start of a person meanwhile is refused (worfy-polish ticket 287)', async () => {
    const { h, autopilot, studio, asked, before } = await cutOffWithStudio()
    let met = (): void => undefined
    const limits: number[] = []
    autopilot.followLink((limitMs) => {
      limits.push(limitMs)
      return new Promise<void>((resolve) => (met = resolve))
    })
    const continued = autopilot.continueCutOff(PROJECT)
    await until(() => limits.length === 1, 'the wait for the Linked machines')
    expect(limits).toEqual([LINK_WAIT_MS])
    expect(LINK_WAIT_MS).toBeLessThanOrEqual(10_000)
    expect(asked).toEqual([])
    // The state says that it goes on, and nobody is asked to decide.
    expect(autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', run: runOf(h), cutOff: { after: 'quit', goesOn: true }, message: null })
    expect(autopilot.claim(PROJECT)).toBe('unknown')
    expect(await h.start()).toEqual({ refusal: CUT_OFF_WAITS })
    // Studio connects and says it runs the Epic: the question comes after that.
    studio.push(EPIC)
    met()
    expect(await continued).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE })
    expect(autopilot.state(PROJECT).cutOff).not.toHaveProperty('goesOn')
    expect(asked).toHaveLength(1)
    expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    // A Resume is the person's: it waits for nothing.
    studio.length = 0
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    expect(limits).toHaveLength(1)
    await goesOn(h, autopilot)
  })

  it('a wait for the Linked machines that fails holds nothing, a pause or a quit during it is kept, and without a cut-off Run there is no wait (worfy-polish ticket 287)', async () => {
    const failed = await cutOffWithStudio()
    failed.autopilot.followLink(() => Promise.reject(new Error('no link')))
    expect(await failed.autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(failed.h, failed.autopilot)

    const next = failed.h.restartApp()
    const wait = vi.fn(() => Promise.resolve())
    next.followLink(wait)
    expect((await next.continueCutOff(PROJECT)).cutOff).toBeUndefined()
    expect(wait).not.toHaveBeenCalled()

    const paused = await cutOffWithStudio()
    paused.autopilot.followLink(() => {
      paused.h.setPaused(true)
      return Promise.resolve()
    })
    expect(await paused.autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: 'The Project is paused: the Run goes on when the Project is resumed' })

    const quit = await cutOffWithStudio()
    quit.autopilot.followLink(async () => {
      quit.autopilot.suspendAll()
      await quit.autopilot.recordQuit('quit')
    })
    await quit.autopilot.continueCutOff(PROJECT)
    expect(quit.asked).toEqual([])
    expect(readFileSync(journalFile(quit.h), 'utf8')).toBe(quit.before)
  })

  /** Every line of the journal, its times included, `ms` earlier: the Run was cut off that much longer ago. */
  function longerAgo(h: FaultRun, ms: number): void {
    const lines = readFileSync(journalFile(h), 'utf8').split('\n').filter((line) => line !== '')
    const earlier = lines.map((line) => {
      const event = JSON.parse(line) as JournalEvent
      return JSON.stringify({ ...event, at: new Date(Date.parse(event.at) - ms).toISOString() })
    })
    writeFileSync(journalFile(h), earlier.join('\n') + '\n')
  }

  const HOUR = 60 * 60_000
  const cutAtOf = (h: FaultRun): number => Date.parse(h.journal(1).find((event) => event.kind === 'run-suspended')!.at)
  const refusalsOf = (h: FaultRun) => h.journal(1).filter((event) => event.kind === 'continue-refused')

  /** The Orchestrator is busy at the next look at it, and Studio starts the Epic meanwhile: the continuation is refused after its wait. */
  function refusedAfterTheWait({ h, deps, studio }: Pick<Awaited<ReturnType<typeof cutOffWithStudio>>, 'h' | 'deps' | 'studio'>): void {
    studio.length = 0
    let questions = 0
    deps.linkedRuns = () => {
      questions += 1
      if (questions === 2) studio.push(EPIC)
      return Promise.resolve([{ machine: 'Studio', runs: studio.map((epic) => ({ epic, origin: ORIGIN })) }])
    }
    vi.spyOn(h.orchestrators, 'busy').mockReturnValueOnce({ turn: true, queued: 0, tasks: [] })
  }

  it('cut off 5 hours ago, resumed and refused after the wait: after the next start of the app it is still cut off since then and by the same cause, and waits for a person (worfy-polish ticket 287)', async () => {
    const cut = await cutOffWithStudio((h) => longerAgo(h, 5 * HOUR))
    const { h, autopilot, studio } = cut
    const at = cutAtOf(h)
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { at, after: 'quit' }, message: null })
    refusedAfterTheWait(cut)
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the refusal')
    expect(autopilot.state(PROJECT)).toMatchObject({ cutOff: { at, after: 'quit' }, message: ELSEWHERE })
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'continue-refused', after: 'quit', cutAt: new Date(at).toISOString(), message: ELSEWHERE })

    studio.length = 0
    const next = h.restartApp()
    expect(await next.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { at, after: 'quit' }, message: null })
    expect(next.claim(PROJECT)).toBe('cut-off')
    expect(waveCommands(h)).toEqual([WAVE_1])
    // A Resume of a person still goes, and says what cut the Run off.
    expect(await next.resumeCutOff(PROJECT)).toMatchObject({ status: 'running', run: runOf(h) })
    await until(() => waveCommands(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).filter((event) => event.kind === 'run-continued')).toMatchObject([{ after: 'quit' }, { after: 'quit' }])
    await next.forceStop(PROJECT)
  })

  it('refused at two starts of the app within the hour: the third leaves it to a person, with the first time and cause (worfy-polish ticket 287)', async () => {
    const cut = await cutOffWithStudio((h) => longerAgo(h, 10 * 60_000))
    const { h, deps, studio } = cut
    const at = cutAtOf(h)
    let autopilot = cut.autopilot
    for (const refusals of [1, 2]) {
      refusedAfterTheWait({ h, deps, studio })
      expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
      await until(() => autopilot.state(PROJECT).status === 'stopped', `refusal ${refusals}`)
      expect(autopilot.state(PROJECT).cutOff).toEqual({ at, after: 'quit' })
      expect(refusalsOf(h)).toHaveLength(refusals)
      autopilot = h.restartApp()
    }
    studio.length = 0
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { at, after: 'quit' }, message: null })
    expect(h.journal(1).filter((event) => event.kind === 'run-continued')).toHaveLength(2)
    expect(waveCommands(h)).toEqual([WAVE_1])
  })

  it('a Ticket with a call without a result is marked once, however often the continuation is refused (worfy-polish ticket 287)', async () => {
    const cut = await cutOffWithStudio((h) => implementerHolds(h, 'git push origin demo/01'))
    const { h, autopilot, studio } = cut
    refusedAfterTheWait(cut)
    await autopilot.continueCutOff(PROJECT)
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the refusal')
    studio.length = 0
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await until(() => h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
    expect(h.journal(1).filter((event) => event.kind === 'unknown-side-effects')).toMatchObject([{ ticket: '01' }])
    expect(h.journal(1).at(-1)).toMatchObject({ wave: 2, tickets: ['02'] })
    await autopilot.forceStop(PROJECT)
  })

  /** The journal of the continued Run, with `append` before each line of kind continue-refused. */
  function onRefusal(deps: AutopilotDeps, append: () => Promise<void>): void {
    const reopen = deps.reopenJournal!
    vi.spyOn(deps, 'reopenJournal').mockImplementationOnce(async (run) => {
      const journal = await reopen(run)
      return {
        run: journal.run,
        append: async (fields, epic) => {
          if (fields.kind === 'continue-refused') await append()
          await journal.append(fields, epic)
        },
      }
    })
  }

  it('the app quits while the refusal is written: the quit waits for that line, and it stays the last one (worfy-polish ticket 287)', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio()
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    let write = (): void => undefined
    let asked = (): void => undefined
    const written = new Promise<void>((resolve) => (write = resolve))
    const writing = new Promise<void>((resolve) => (asked = resolve))
    onRefusal(deps, () => (asked(), written))
    const continued = autopilot.continueCutOff(PROJECT)
    await writing
    autopilot.suspendAll()
    const quit = autopilot.recordQuit('quit').then(() => h.kinds(1).at(-1))
    write()
    expect(await quit).toBe('continue-refused')
    await continued
    expect(h.kinds(1).slice(-2)).toEqual(['run-continued', 'continue-refused'])
  })

  it('a refusal that cannot be written, tried twice: the state says so beside the reason, and keeps the time of the cut (worfy-polish ticket 287)', async () => {
    const { h, autopilot, deps } = await cutOffWithStudio((h) => longerAgo(h, 60_000))
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValue(new Error('the workflow watch cannot open'))
    const at = cutAtOf(h)
    const append = vi.fn(() => Promise.reject(new Error('the disk is full')))
    onRefusal(deps, append)
    const state = await autopilot.continueCutOff(PROJECT)
    expect(state.cutOff).toEqual({ at, after: 'quit' })
    expect(state.message).toMatch(/^the workflow watch cannot open\. .*could not be written to its journal/u)
    expect(append).toHaveBeenCalledTimes(2)
    expect(refusalsOf(h)).toEqual([])
  })

  it('an error after the lift of a pause leaves the Run cut off with it, and Resume goes (worfy-polish ticket 287)', async () => {
    const { h, autopilot } = await cutOffWithStudio()
    await waitsForPerson(h, autopilot)
    h.setPaused(false)
    once(autopilot, 'freshMarks').mockRejectedValueOnce(new Error('the marks cannot be read'))
    expect(await autopilot.pauseLifted(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' }, message: 'the marks cannot be read' })
    expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
    await goesOn(h, autopilot)
  })

  const SECOND = 'second-000000f3'
  /** Its name sorts after the first Project's Run, which stays run 1 of the harness. */
  const SECOND_RUN = '2099-11-05T10-00-00-000Z-5ec0d0'

  /** A second Project of this Machine whose last Run was cut off a minute ago, in Wave 1 of the same Epic. */
  function secondCutOff(h: FaultRun): void {
    const at = new Date(Date.now() - 60_000).toISOString()
    const common = { at, run: SECOND_RUN, project: SECOND, epic: EPIC }
    const lines = [
      { ...common, kind: 'run-started' },
      { ...common, kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
      { ...common, kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['01', '02'], wait: null },
    ]
    writeFileSync(join(h.dataRoot, 'autopilot', journalFileName(SECOND_RUN)), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  }

  it('two Projects and a Linked machine that is off: the Run of the second shows during the one wait, and no start goes past it (worfy-polish ticket 287)', async () => {
    const { h, autopilot, studio } = await cutOffWithStudio(secondCutOff)
    // Studio never connects: the wait ends at its limit, which the test holds.
    let limit = (): void => undefined
    const waits: number[] = []
    autopilot.followLink((limitMs) => {
      waits.push(limitMs)
      return new Promise<void>((resolve) => (limit = resolve))
    })
    await autopilot.readCutOffs([PROJECT, SECOND])
    const first = autopilot.continueCutOff(PROJECT)
    await until(() => waits.length === 1, 'the wait for the Linked machines')
    expect(autopilot.state(SECOND)).toMatchObject({ run: SECOND_RUN, cutOff: { after: 'update', goesOn: true } })
    // The windows were told so, of both. The Autopilot before the restart may still report its own end, which has no `cutOff`.
    for (const id of [PROJECT, SECOND]) expect(h.states.filter((state) => state.projectId === id && state.cutOff !== undefined).at(-1)?.cutOff).toMatchObject({ goesOn: true })
    await expect(autopilot.start(SECOND, EPIC)).rejects.toThrow(CUT_OFF_WAITS)
    studio.push(EPIC)
    limit()
    expect(await first).toMatchObject({ run: runOf(h), cutOff: { after: 'quit' }, message: ELSEWHERE })
    // The second goes on after the first, with no wait of its own.
    expect(await autopilot.continueCutOff(SECOND)).toMatchObject({ run: SECOND_RUN, cutOff: { after: 'update' }, message: ELSEWHERE })
    expect(waits).toHaveLength(1)
  })

  it('a start before the journal of its Project was read is refused while a cut-off Run waits there; one of two such starts of a Project without one goes (worfy-polish ticket 287)', async () => {
    const { h, autopilot } = await cutOffWithStudio(secondCutOff)
    await expect(autopilot.start(SECOND, EPIC)).rejects.toThrow(CUT_OFF_WAITS)
    // Nobody took it up yet: it waits for a person, and does not say that it goes on.
    expect(autopilot.state(SECOND).cutOff).toEqual({ at: expect.any(Number) as number, after: 'update' })
    expect(await autopilot.discardCutOff(SECOND)).toMatchObject({ reason: 'discarded' })
    // The start of the app comes to it later: a person has decided.
    expect(await autopilot.continueCutOff(SECOND)).toMatchObject({ status: 'stopped', reason: 'discarded' })

    await autopilot.continueCutOff(PROJECT)
    await goesOn(h, autopilot)
    h.restartApp()
    const starts = await Promise.all([h.start(), h.start()])
    expect(starts).toEqual([{ refusal: null }, { refusal: `Autopilot is already running in this Project (Epic ${EPIC}): stop it first` }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('a pause lifted before the Linked machines are connected: the Run waits for them, for what is left of the one wait, and is refused when Studio runs the Epic (worfy-polish ticket 287)', async () => {
    const { h, autopilot, studio, asked } = await cutOffWithStudio()
    let met = (): void => undefined
    const waits: number[] = []
    autopilot.followLink((limitMs) => {
      waits.push(limitMs)
      return new Promise<void>((resolve) => (met = resolve))
    })
    h.setPaused(true)
    await autopilot.readCutOffs([PROJECT])
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ message: 'The Project is paused: the Run goes on when the Project is resumed' })
    // The machines' time runs from the start of the app, not from the lift.
    expect(waits).toHaveLength(1)

    h.setPaused(false)
    const lifted = autopilot.pauseLifted(PROJECT)
    // A continuation begins in the same call when it does not wait.
    expect(autopilot.running(PROJECT)).toBe(false)
    expect(h.states.at(-1)).toMatchObject({ projectId: PROJECT, cutOff: { after: 'quit', goesOn: true }, message: null })
    studio.push(EPIC)
    expect(asked).toEqual([])
    met()
    expect(await lifted).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE })
    expect(waits).toHaveLength(1)
    expect(h.kinds(1)).not.toContain('run-continued')
  })

  it('what comes during the wait after the lift of a pause decides: a Discard, a new pause until its own lift, the quit (worfy-polish ticket 287)', async () => {
    for (const how of ['discard', 'pause', 'quit'] as const) {
      const { h, autopilot, before } = await cutOffWithStudio()
      let met = (): void => undefined
      autopilot.followLink(() => new Promise<void>((resolve) => (met = resolve)))
      await waitsForPerson(h, autopilot)
      h.setPaused(false)
      const lifted = autopilot.pauseLifted(PROJECT)
      if (how === 'discard') expect(await autopilot.discardCutOff(PROJECT)).toMatchObject({ reason: 'discarded' })
      if (how === 'pause') h.setPaused(true)
      if (how === 'quit') autopilot.suspendAll()
      met()
      const state = await lifted
      expect(state.status).toBe('stopped')
      expect(h.kinds(1)).not.toContain('run-continued')
      if (how === 'discard') expect(state).toMatchObject({ reason: 'discarded' })
      else expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
      if (how !== 'pause') continue
      expect(state).toMatchObject({ cutOff: { after: 'quit' }, message: 'The Project is paused: the Run goes on when the Project is resumed' })
      h.setPaused(false)
      expect(await autopilot.pauseLifted(PROJECT)).toMatchObject({ status: 'running' })
      await goesOn(h, autopilot)
    }
  })

  it('a Project added after the start of the app: a start refused for its cut-off Run tells the windows of it, for Resume or Discard; one the start of the app comes to is told only once it goes on (worfy-polish ticket 287)', async () => {
    const added = await cutOffWithStudio(secondCutOff)
    const toldOf = (h: FaultRun) => h.states.filter((state) => state.projectId === SECOND).map((state) => state.cutOff)
    await added.autopilot.readCutOffs([PROJECT])
    await expect(added.autopilot.start(SECOND, EPIC)).rejects.toThrow(CUT_OFF_WAITS)
    expect(toldOf(added.h)).toEqual([{ at: expect.any(Number) as number, after: 'update' }])
    expect(added.autopilot.claim(SECOND)).toBe('cut-off')
    expect(await added.autopilot.discardCutOff(SECOND)).toMatchObject({ reason: 'discarded' })

    const there = await cutOffWithStudio(secondCutOff)
    const read = there.autopilot.readCutOffs([PROJECT, SECOND])
    await expect(there.autopilot.start(SECOND, EPIC)).rejects.toThrow(CUT_OFF_WAITS)
    await read
    expect(toldOf(there.h)).toEqual([{ at: expect.any(Number) as number, after: 'update', goesOn: true }])

    // Added while the journals of the others were read: the start of the app comes to it all the same.
    const late = await cutOffWithStudio(secondCutOff)
    await late.autopilot.readCutOffs([PROJECT])
    late.studio.push(EPIC)
    expect(await late.autopilot.continueCutOff(SECOND)).toMatchObject({ cutOff: { after: 'update' }, message: ELSEWHERE })
  })

  it('Resume or Discard during the wait for the Linked machines decides: the start of the app does not continue the Run after it (worfy-polish ticket 287)', async () => {
    for (const how of ['resume', 'discard'] as const) {
      const { h, autopilot, studio } = await cutOffWithStudio()
      let met = (): void => undefined
      autopilot.followLink(() => new Promise<void>((resolve) => (met = resolve)))
      const continued = autopilot.continueCutOff(PROJECT)
      await until(() => autopilot.state(PROJECT).cutOff?.goesOn === true, 'the wait')
      studio.push(EPIC)
      if (how === 'resume') expect(await autopilot.resumeCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' }, message: ELSEWHERE })
      else expect(await autopilot.discardCutOff(PROJECT)).toMatchObject({ reason: 'discarded' })
      studio.length = 0
      met()
      const state = await continued
      expect(state.status).toBe('stopped')
      expect(autopilot.claim(PROJECT)).toBe(how === 'resume' ? 'cut-off' : 'none')
      expect(h.kinds(1)).not.toContain('run-continued')
      expect(waveCommands(h)).toEqual([WAVE_1])
    }
  })

  it('a Resume that throws, or a Discard that cannot be written, during the wait is a decision too: the start of the app does not continue the Run after it (worfy-polish ticket 287)', async () => {
    for (const how of ['resume', 'discard'] as const) {
      const { h, autopilot, before } = await cutOffWithStudio()
      let met = (): void => undefined
      autopilot.followLink(() => new Promise<void>((resolve) => (met = resolve)))
      const continued = autopilot.continueCutOff(PROJECT)
      await until(() => autopilot.state(PROJECT).cutOff?.goesOn === true, 'the wait')
      const failing = once(autopilot, how === 'resume' ? 'freshMarks' : 'reopen').mockRejectedValueOnce(new Error('the disk is full'))
      if (how === 'resume') await expect(autopilot.resumeCutOff(PROJECT)).rejects.toThrow('the disk is full')
      else expect(await autopilot.discardCutOff(PROJECT)).toMatchObject({ message: 'Could not discard the Run: the disk is full' })
      failing.mockRestore()
      // The windows hear that it does not go on by itself any more.
      expect(h.states.at(-1)!.cutOff).toEqual({ at: expect.any(Number) as number, after: 'quit' })
      met()
      const state = await continued
      expect(state).toMatchObject({ status: 'stopped', cutOff: { after: 'quit' } })
      expect(state.cutOff).not.toHaveProperty('goesOn')
      expect(readFileSync(journalFile(h), 'utf8')).toBe(before)
    }
  })
})
