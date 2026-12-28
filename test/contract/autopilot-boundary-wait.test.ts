// A Run that waits before a Wave — for the Start window or the budget — while the workflow goes on without it
// (worfy-polish ticket 444). After the wait it reads the workflow again and decides as at the end of a Wave: with
// nothing left to send the Epic is over and the queue goes on. And a Ticket the last Wave left claimed, whose
// continuation waits there, stays the Run's: whatever ends the Run meanwhile, its `run-stopped` names the Ticket and the
// next Run takes it. After a crash in such a wait the mark that the run was alive says when it was cut off, not its last
// line, hours older. Each scenario runs on faultRun() (autopilot-faults-setup.ts).
//
// The first Session plays HELD: the turn of Wave 1 ends only when the test lets it, after the test has moved the clock
// past the end of the Start window, or the week's number past the day's share. Without PR reads, for the reason
// autopilot-faults-ladder.test.ts gives.
import { appendFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { nextLocalDayStart } from '../../src/shared/autopilot/budget'
import type { AutopilotDeps, AutopilotStartOptions } from '../../src/main/autopilot/run'
import { ms } from '../time-scale'
import { AGENT_SCRIPTS, EPIC, EPIC_B, faultRun, PROJECT, START_MS, until, type FaultRun, type FaultRunOptions, type FaultScript } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// The Start window and the budget's day are local time: read in UTC here.
let zone: string | undefined
beforeEach(() => {
  zone = process.env.TZ
  process.env.TZ = 'UTC'
})
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const DONE = 'done — 2026-11-05'
const CLAIMED = 'claimed — 2026-11-05'
const SCRIPT = 'autopilot-set-aside'
const WAVE_1_TURN = 'wave-1-turn'
const DIE = 'die'
/** How long a run settles before it continues a Ticket still in work: short, real time (autopilot-faults-ladder.test.ts). */
const SETTLE_MS = ms(150)

/** SCRIPT with its first turn held before its result until `turn`; then Claude Code dies, idle, at DIE, or with `goesOn` plays the rest of SCRIPT. */
const heldUntil = (turn: string, goesOn = false): FaultScript => {
  const lines = readFileSync(join(AGENT_SCRIPTS, `${SCRIPT}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  const result = lines.findIndex((line) => line.type === 'result')
  return [
    ...lines.slice(0, result),
    { fake: 'wait_release', name: turn },
    lines[result]!,
    ...(goesOn ? lines.slice(result + 1) : [{ fake: 'wait_release', name: DIE }, { fake: 'crash', error: 'Claude Code process exited with code 1' }]),
  ]
}
const HELD = heldUntil(WAVE_1_TURN)
/** The held turn of a person's message, which comes while the run asks a continuation. */
const PERSON_TURN = 'person-turn'
/** HELD, then a second turn, a person's, held until PERSON_TURN; it leaves a background task alive with `task`, which ends with the third one. That one is held until LATER_TURN, a fourth answers worfy's words about a Stop. */
const heldTwice = (task = false): FaultScript => {
  const lines = heldUntil(WAVE_1_TURN, true) as Record<string, unknown>[]
  const second = lines.findLastIndex((line) => line.fake === 'wait_message')
  const result = lines.findLastIndex((line) => line.type === 'result')
  const started = { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'task_person_1', task_type: 'local_agent', description: 'Ticket 01 again' }], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000050301' }
  return [...lines.slice(0, result), { fake: 'wait_release', name: PERSON_TURN }, ...(task ? [started] : []), ...lines.slice(result), ...lines.slice(second, result), { fake: 'wait_release', name: LATER_TURN }, ...(task ? [{ ...started, tasks: [] }] : []), ...lines.slice(result), ...lines.slice(second)]
}
/** The held turn of a later Session: of the second Epic's Wave, or of a continuation. */
const LATER_TURN = 'later-turn'
const HELD_LATER = heldUntil(LATER_TURN)
/** The turns of `script` after its first one, for the Session after that of Wave 1. */
const afterWave1 = (script: FaultScript): FaultScript => {
  const lines = script as Record<string, unknown>[]
  return lines.slice(lines.findIndex((line, at) => at > 0 && line.fake === 'wait_message'))
}

/** The run starts at 06:10, inside the window; the turn of Wave 1 ends at 07:30, outside it. */
const WINDOW = { from: 23, to: 7 }
const CLOSED_AT = Date.UTC(2026, 9, 5, 7, 30)
const OPENS_AT = Date.UTC(2026, 9, 5, 23, 0)

const ofKind = <K extends JournalEvent['kind']>(events: readonly JournalEvent[], kind: K): Extract<JournalEvent, { kind: K }>[] =>
  events.filter((event): event is Extract<JournalEvent, { kind: K }> => event.kind === kind)
const statusLines = (events: readonly JournalEvent[], ticket: string): string[] => ofKind(events, 'ticket-status').flatMap((event) => (event.epic === EPIC && event.ticket === ticket ? [event.state] : []))
/** The Waves the journal of run `n` says, each with its Epic, and the continuation it carries. */
const waves = (h: FaultRun, n = 1) => ofKind(h.journal(n), 'wave-started').map(({ epic, tickets, continuation }) => ({ epic, tickets, ...(continuation === undefined ? {} : { continuation }) }))
const end = (h: FaultRun) => ofKind(h.journal(1), 'run-stopped').at(-1)

const run = (options: FaultRunOptions = {}): FaultRun => faultRun({ scripts: [HELD, SCRIPT], settleMs: SETTLE_MS, prs: false, window: WINDOW, ...options })

/** Starts the run; Wave 1 of Tickets 01 and 02 goes, and its turn is held. */
async function wave1(h: FaultRun, options: AutopilotStartOptions): Promise<void> {
  await h.autopilot.start(PROJECT, EPIC, options)
  await h.untilRun(1, () => statusLines(h.journal(1), '01').length === 1 && statusLines(h.journal(1), '02').length === 1, 'the Tickets of Wave 1')
}

/** Starts the run; Wave 1 goes, its turn held, with no Ticket claimed. */
async function wave1Goes(h: FaultRun): Promise<void> {
  await h.autopilot.start(PROJECT, EPIC, {})
  await h.untilRun(1, () => waves(h).length === 1, 'Wave 1')
}

/** Wave 1 finishes both its Tickets, and Wave 2, of 03, waits for the Start window. */
async function wave2Waits(h: FaultRun, epics?: string[]): Promise<void> {
  await wave1(h, { mode: 'start-window', ...(epics === undefined ? {} : { epics }) })
  h.clock.advanceTo(CLOSED_AT)
  h.releases.release(WAVE_1_TURN)
  await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait for the Start window')
}

/** Wave 1 finishes 02 and leaves 01 claimed: its continuation, which nothing ready joins, waits for the Start window. */
async function continuationWaits(h: FaultRun, epics?: string[]): Promise<void> {
  await wave1(h, { mode: 'start-window', ...(epics === undefined ? {} : { epics }) })
  h.setMarks('none')
  h.setStatus(2, DONE)
  await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
  h.clock.advanceTo(CLOSED_AT)
  h.releases.release(WAVE_1_TURN)
  await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
  expect(ofKind(h.journal(1), 'ticket-continued')).toMatchObject([{ ticket: '01', cause: 'wave-unfinished' }])
}

describe('a Run whose last ready Ticket is closed while it waits before the Wave (worfy-polish ticket 444)', () => {
  it('for the Start window: the Epic is over, and the next Epic of the queue begins', async () => {
    const h = run({ secondEpic: true, marks: 'done' })
    await wave2Waits(h, [EPIC, EPIC_B])
    h.setStatus(3, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of the second Epic')
    expect(waves(h)).toEqual([
      { epic: EPIC, tickets: ['01', '02'] },
      { epic: EPIC_B, tickets: ['01'] },
    ])
    expect(ofKind(h.journal(1), 'epic-finished')).toMatchObject([{ epic: EPIC, outcome: 'done' }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('for the budget: the same', async () => {
    const h = run({ secondEpic: true, marks: 'done', budget: { enabled: true, reserve: 0.15 } })
    const week = (utilization: number) => h.tracker.record([{ window: 'seven_day', state: { utilization, resetsAt: Date.UTC(2026, 9, 12, 9) / 1000, status: null, receivedAt: h.clock.now, source: 'usage' } }])
    week(0.3)
    await wave1(h, { mode: 'budget-aware', epics: [EPIC, EPIC_B] })
    week(0.45)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait for the budget')
    expect(h.kinds(1)).toContain('budget-stop')
    h.setStatus(3, DONE)
    h.clock.advanceTo(nextLocalDayStart(START_MS))
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of the second Epic')
    expect(waves(h).at(-1)).toEqual({ epic: EPIC_B, tickets: ['01'] })
    expect(ofKind(h.journal(1), 'epic-finished')).toMatchObject([{ epic: EPIC, outcome: 'done' }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('in the last Epic of the queue: the run stops as at the end of its last Wave, not with send-failed', async () => {
    const h = run({ marks: 'done' })
    await wave2Waits(h)
    h.setStatus(3, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'no-ready-wave' })
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', message: null, resumable: [] })
  })

  it('an Epic taken off the queue during the last Wave does not begin after the wait', async () => {
    const h = run({ secondEpic: true, marks: 'claimed' })
    await wave1(h, { mode: 'start-window', epics: [EPIC, EPIC_B] })
    await h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continuation')
    h.setStatus(1, DONE)
    h.setStatus(3, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(waves(h)).toHaveLength(1)
    expect(ofKind(h.journal(1), 'epic-finished')).toMatchObject([{ epic: EPIC_B, outcome: 'removed' }])
    expect(end(h)).toMatchObject({ reason: 'no-ready-wave' })
  })

  it.each(['user-stop', 'user-force-stop'] as const)('a click just as the wait ends stops the run with its own reason: %s', async (reason) => {
    const h = run({ secondEpic: true, marks: 'done' })
    await wave2Waits(h, [EPIC, EPIC_B])
    h.setStatus(3, DONE)
    h.clock.advanceTo(OPENS_AT)
    await (reason === 'user-stop' ? h.autopilot.stop(PROJECT) : h.autopilot.forceStop(PROJECT))
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason })
    expect(waves(h)).toHaveLength(1)
  })

  // With nothing left to send the run reads the workflow once more to judge the Epic, and then begins the next one.
  it.each(['user-stop', 'user-force-stop'] as const)('a click during that read stops the queue with its own reason: %s', async (reason) => {
    const h = run({ secondEpic: true, marks: 'done' })
    await wave2Waits(h, [EPIC, EPIC_B])
    h.setStatus(3, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '03').length === 1, 'done of 03 in the journal')
    let reads = 0
    h.onWorkflowRead(() => {
      reads += 1
      if (reads === 2) void (reason === 'user-stop' ? h.autopilot.stop(PROJECT) : h.autopilot.forceStop(PROJECT))
    })
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason })
    expect(h.state()).toMatchObject({ reason })
    expect(waves(h)).toHaveLength(1)
    expect(ofKind(h.journal(1), 'epic-started')).toEqual([])
  })

  it.each(['user-stop', 'user-force-stop'] as const)('a click just as the wait ends keeps its reason when the workflow does not read then: %s', async (reason) => {
    const h = run({ marks: 'done' })
    await wave2Waits(h)
    h.failWorkflow('The checkout is gone')
    h.clock.advanceTo(OPENS_AT)
    await (reason === 'user-stop' ? h.autopilot.stop(PROJECT) : h.autopilot.forceStop(PROJECT))
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason })
    expect(h.state()).toMatchObject({ reason, message: null })
  })

  it('a Wave that cannot be sent after the wait still stops the run with send-failed', async () => {
    const h = run({ secondEpic: true, marks: 'done' })
    await wave2Waits(h, [EPIC, EPIC_B])
    vi.spyOn(h.launcher, 'autopilotWave').mockRejectedValue(new Error('The template does not read'))
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'send-failed' })
    expect(ofKind(h.journal(1), 'epic-finished')).toEqual([])
  })

  it('a workflow that cannot be read after the wait stops the run with workflow-error', async () => {
    const h = run({ secondEpic: true, marks: 'done' })
    await wave2Waits(h, [EPIC, EPIC_B])
    h.failWorkflow('The checkout is gone')
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'workflow-error' })
    expect(waves(h)).toHaveLength(1)
  })
})

describe('a continuation that waits before its Wave (worfy-polish ticket 444)', () => {
  it('goes after the wait, though no Ticket is ready beside it', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the continuation')
    expect(waves(h).at(-1)).toEqual({ epic: EPIC, tickets: ['01'], continuation: { attempt: 1, of: 2, cause: 'wave-unfinished' } })
    // With worfy's line about it, and the status line says so.
    expect(h.messages().at(-1)).toContain('Continuation 1 of 2 for ticket 01')
    expect(h.state().continuing).toEqual({ tickets: [1], attempt: 1, of: 2 })
    await h.autopilot.forceStop(PROJECT)
  })

  it('one of its two Tickets done meanwhile: the line names the one that goes, and so does the status (worfy-polish ticket 484)', async () => {
    const h = run({ marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    h.setMarks('none')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-continued').map((event) => event.ticket)).toEqual(['01', '02'])
    h.setStatus(2, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the continuation')
    expect(waves(h).at(-1)).toMatchObject({ epic: EPIC, tickets: ['01'], continuation: { attempt: 1 } })
    expect(h.messages().at(-1)).toContain('Continuation 1 of 2 for ticket 01: still claimed')
    expect(h.state().continuing).toEqual({ tickets: [1], attempt: 1, of: 2 })
    await h.autopilot.forceStop(PROJECT)
  })

  it('its Tickets at different attempts, and the one further on done meanwhile: the line names the attempt of the one that goes (worfy-polish ticket 484)', async () => {
    const h = run({ scripts: [HELD, heldUntil(LATER_TURN), SCRIPT], marks: 'none' })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(1, () => waves(h).length === 1, 'Wave 1')
    h.setStatus(1, CLAIMED)
    await h.untilRun(1, () => statusLines(h.journal(1), '01').length === 1, 'the claim of 01')
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => waves(h).length === 2, 'the first continuation')
    h.setStatus(2, CLAIMED)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 1, 'the claim of 02')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(LATER_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-continued').map(({ ticket, attempt }) => ({ ticket, attempt }))).toEqual([{ ticket: '01', attempt: 1 }, { ticket: '01', attempt: 2 }, { ticket: '02', attempt: 1 }])
    h.setStatus(1, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 3, 'the second continuation')
    expect(waves(h).at(-1)).toMatchObject({ epic: EPIC, tickets: ['02'], continuation: { attempt: 1 } })
    expect(h.messages().at(-1)).toContain('Continuation 1 of 2 for ticket 02: still claimed')
    expect(h.state().continuing).toEqual({ tickets: [2], attempt: 1, of: 2 })
    await h.autopilot.forceStop(PROJECT)
  })

  it('its Ticket done meanwhile: what it held back goes as a Wave of its own, no continuation', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.setStatus(1, DONE)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of 03')
    expect(waves(h).at(-1)).toEqual({ epic: EPIC, tickets: ['03'] })
    expect(h.messages().join('\n')).not.toContain('Continuation')
    await h.autopilot.forceStop(PROJECT)
  })

  /** The run of `h` has stopped with `reason`: its run-stopped names 01, and the next run — of the same app, or after a restart — takes it. */
  async function nextRunTakes01(h: FaultRun, reason: string, restart: boolean): Promise<void> {
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason, tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
    if (restart) h.restartApp()
    expect(await h.start()).toEqual({ refusal: null })
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of the next run')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  }

  it.each([false, true])('Force stop: the next run takes its Ticket (after a restart of worfy: %s)', async (restart) => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    await h.autopilot.forceStop(PROJECT)
    await nextRunTakes01(h, 'user-force-stop', restart)
  })

  it.each([false, true])('Stop: the next run takes its Ticket, which nobody works on (after a restart of worfy: %s)', async (restart) => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    await h.autopilot.stop(PROJECT)
    await nextRunTakes01(h, 'user-stop', restart)
  })

  it('the Orchestrator\'s Session dies: the next run takes its Ticket', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.releases.release(DIE)
    await nextRunTakes01(h, 'session-error', false)
  })

  it('the quit of worfy: run-suspended names its Ticket, and the continued Run takes it', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    expect(h.journal(1).at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01'] })
    // No Wave is in work: the quit reads no statuses and does not wait for them (worfy-polish ticket 511).
    expect(h.journal(1).at(-1)).not.toHaveProperty('read')
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued Run')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of the continued Run')
    expect(waves(h).at(-1)).toMatchObject({ epic: EPIC, tickets: ['01'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it('its Ticket done and the next one blocked by the end of the wait of the continued Run: the run stops on the blocked one and leaves none', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued Run')
    h.setStatus(1, DONE)
    h.setStatus(3, 'blocked 2026-11-05T10:00Z', { reason: 'a decision', waits: 'owner' })
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'blocked-tickets', tickets: ['03'] })
    expect(h.state().resumable).toEqual([])
  })

  it('its Ticket done meanwhile and the Wave waits again: the status no longer says that it is continued', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.setStatus(1, DONE)
    // Past the whole next window: the wait is over outside it, and the Wave of 03 waits for the one after.
    h.clock.advanceTo(CLOSED_AT + 25 * 60 * 60_000)
    await h.untilRun(1, () => h.state().status === 'waiting' && ofKind(h.journal(1), 'waiting-until').length === 2, 'the second wait')
    expect(h.state()).not.toHaveProperty('continuing')
    expect(waves(h)).toHaveLength(1)
    await h.autopilot.forceStop(PROJECT)
    expect(end(h)).not.toHaveProperty('tickets')
  })

  // The Waves of an Epic are counted from 1: Wave 1 of the second Epic is not the Wave the restart cut off in the first.
  it.each(['user-stop', 'user-force-stop'] as const)('in an Epic begun after worfy restarted in Wave 1 of the one before: %s leaves its Ticket to the next run', async (reason) => {
    const h = run({ scripts: [HELD, heldUntil(LATER_TURN)], secondEpic: true, marks: 'done' })
    await wave1(h, { mode: 'start-window', epics: [EPIC, EPIC_B] })
    h.setMarks('none')
    h.setStatus(3, DONE)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of the second Epic')
    const ticket = join(h.repo, '.scratch', EPIC_B, 'issues', '01-ticket-1.md')
    writeFileSync(ticket, readFileSync(ticket, 'utf8').replace('Status: open', 'Status: claimed 2026-11-05T10:00Z'))
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(LATER_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-continued')).toMatchObject([{ epic: EPIC_B, ticket: '01', cause: 'wave-unfinished' }])
    await (reason === 'user-stop' ? h.autopilot.stop(PROJECT) : h.autopilot.forceStop(PROJECT))
    await h.stopped(1)
    expect(end(h)).toMatchObject({ epic: EPIC_B, reason, tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
    await h.restartApp().start(PROJECT, EPIC_B)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of the next run')
    expect(waves(h, 2)).toEqual([{ epic: EPIC_B, tickets: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([false, true])('a red main stops the run before the first continuation: the next run takes its Ticket (worfy-polish ticket 484; after a restart of worfy: %s)', async (restart) => {
    const h = run({ marks: 'claimed' })
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.redMain()
    h.releases.release(WAVE_1_TURN)
    await nextRunTakes01(h, 'main-red', restart)
    expect(ofKind(h.journal(1), 'ticket-continued')).toEqual([])
  })

  /** Wave 1 leaves 01 claimed; the run reads that main is red, and `click` comes during that read. Answers once the run has ended. */
  async function clickedOnRedMain(h: FaultRun, click: () => Promise<unknown>): Promise<void> {
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.redMain()
    let clicked: Promise<unknown> | undefined
    h.onMainRead(() => (clicked ??= click()))
    h.releases.release(WAVE_1_TURN)
    await h.stopped(1)
    await clicked
    expect(ofKind(h.journal(1), 'ticket-continued')).toEqual([])
    expect(waves(h)).toHaveLength(1)
  }

  // A Force stop names every Ticket of the Wave it ended, as anywhere; the next run takes those still in work.
  it.each([
    ['user-stop', ['01'], [1], false],
    ['user-stop', ['01'], [1], true],
    ['user-force-stop', ['01', '02'], [1, 2], false],
    ['user-force-stop', ['01', '02'], [1, 2], true],
  ] as const)('%s clicked while the run reads that main is red: the run ends as the person asked, names %j, and the next one takes its Ticket (worfy-polish 493; resumable %j, after a restart of worfy: %s)', async (reason, tickets, resumable, restart) => {
    const h = run({ marks: 'claimed' })
    await clickedOnRedMain(h, () => (reason === 'user-stop' ? h.autopilot.stop(PROJECT) : h.autopilot.forceStop(PROJECT)))
    expect(end(h)).toMatchObject({ reason, tickets })
    expect(h.state().resumable).toEqual(resumable)
    if (restart) h.restartApp()
    expect(await h.start()).toEqual({ refusal: null })
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of the next run')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  /** worfy crashed between `run-stopping` and `run-stopped`: the journal of run 1 without the lines from its `run-stopped` on; `old` — as the version before wrote it. */
  function crashedBeforeItsEnd(h: FaultRun, old = false): void {
    const file = join(h.dataRoot, 'autopilot', `${h.journal(1)[0]!.run}.jsonl`)
    const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>)
    const kept = lines.slice(0, lines.findIndex((line) => line.kind === 'run-stopped'))
    if (old) for (const line of kept) if (line.kind === 'run-stopping') delete line.left
    writeFileSync(file, kept.map((line) => `${JSON.stringify(line)}\n`).join(''))
    expect(h.kinds(1)).toContain('run-stopping')
    expect(h.kinds(1)).not.toContain('run-stopped')
  }

  it('that Stop, and worfy crashes before the end of the run is written: the next start ends it, and the next run takes its Ticket (worfy-polish 499)', async () => {
    const h = run({ marks: 'claimed' })
    await clickedOnRedMain(h, () => h.autopilot.stop(PROJECT))
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ reason: 'user-stop', tickets: [], inWork: [], left: ['01'] }])
    crashedBeforeItsEnd(h)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1] })
    await nextRunTakes01(h, 'user-stop', false)
  })

  /** A status line of the run's journal, after its last one: the watch saw it before the crash. */
  const claimedAfter = (h: FaultRun, tickets: readonly string[]): void => {
    const file = join(h.dataRoot, 'autopilot', `${h.journal(1)[0]!.run}.jsonl`)
    const last = h.journal(1).at(-1)!
    for (const ticket of tickets) appendFileSync(file, `${JSON.stringify({ at: last.at, run: last.run, project: last.project, epic: EPIC, kind: 'ticket-status', ticket, state: 'claimed', statusAt: '2026-11-05T10:30Z' })}\n`)
  }

  it('a Stop of a run that sent no Wave since a restart of worfy, both its Tickets claimed anew after the line of the Stop, and a crash: the next run takes none (worfy-polish 509)', async () => {
    const h = run({ marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ tickets: ['01', '02'] })
    crashedBeforeItsEnd(h)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: ['01', '02'] }])
    claimedAfter(h, ['01', '02'])
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    expect(end(h)).not.toHaveProperty('tickets')
  })

  it.each([
    ['the continuation of the Wave', false],
    ['the continuation of the Wave', true],
    ['the cut-off Wave of a run that went on after a restart', false],
    ['the cut-off Wave of a run that went on after a restart', true],
  ])('%s waits for the Start window and somebody claims its Tickets anew: a Stop leaves none of them to the next run (worfy-polish 509; a crash before the end is written: %s)', async (of, crash) => {
    const h = run({ marks: 'claimed' })
    const nums = of === 'the continuation of the Wave' ? [1] : [1, 2]
    if (nums.length === 1) await continuationWaits(h)
    else {
      await wave1(h, { mode: 'start-window' })
      h.autopilot.suspendAll()
      await h.registry.haltAll(100)
      await h.autopilot.recordQuit('quit')
      h.clock.advanceTo(CLOSED_AT)
      await h.restartApp().continueCutOff(PROJECT)
      await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    }
    const before = statusLines(h.journal(1), '01').length
    for (const num of nums) h.setStatus(num, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(1, () => statusLines(h.journal(1), '01').length === before + 1 && (nums.length === 1 || statusLines(h.journal(1), '02').length === before + 1), 'the new claims in the journal')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ reason: 'user-stop', left: [] }])
    if (crash) {
      crashedBeforeItsEnd(h)
      await h.restartApp().continueCutOff(PROJECT)
    }
    expect(end(h)).toMatchObject({ reason: 'user-stop' })
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
  })

  it('the claim of the Wave itself, which the watch had not said when the run asked the continuation, is not a new one: the next run takes the Ticket (worfy-polish 509)', async () => {
    const h = run({ marks: 'none' })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(1, () => waves(h).length === 1, 'Wave 1')
    h.clock.advanceTo(CLOSED_AT)
    setQuietly(h, '02-ticket-2.md', DONE)
    setQuietly(h, '01-ticket-1.md', 'claimed 2026-11-05T10:00Z')
    expect(statusLines(h.journal(1), '01')).toEqual([])
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    // What the run decided by is in its journal.
    expect(statusLines(h.journal(1), '01')).toEqual(['claimed'])
    expect(statusLines(h.journal(1), '02')).toEqual(['done'])
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'user-stop', tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
  })

  // The claim lies in the worktree branch, and the branch cannot be read: the Ticket looks open, as the checkout has it.
  it.each([
    ['as the run goes on after a restart', false],
    ['as the run goes on after a restart', true],
    ['as the run asks the continuation', false],
    ['as the run asks the continuation', true],
  ])('the worktree branch of a Ticket cannot be read %s, and later it can: its claim is not a new one, and a Stop leaves it to the next run (worfy-polish 509; claimed anew after that: %s)', async (when, anew) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    const restart = when === 'as the run goes on after a restart'
    await wave1(h, { mode: 'start-window' })
    h.setMarks('none')
    if (!restart) {
      h.setStatus(2, DONE)
      await h.untilRun(1, () => statusLines(h.journal(1), '02').at(-1) === 'done', 'done of 02 in the journal')
    }
    h.clock.advanceTo(CLOSED_AT)
    if (restart) {
      h.autopilot.suspendAll()
      await h.registry.haltAll(100)
      await h.autopilot.recordQuit('quit')
    }
    unread.push(1)
    setQuietly(h, '01-ticket-1.md', 'open')
    if (restart) await h.restartApp().continueCutOff(PROJECT)
    else h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && statusLines(h.journal(1), '01').at(-1) === 'open', 'the wait, 01 unread')
    unread.length = 0
    h.setStatus(1, CLAIMED)
    await h.untilRun(1, () => statusLines(h.journal(1), '01').at(-1) === 'claimed', 'the claim of 01, read')
    if (anew) {
      const before = statusLines(h.journal(1), '01').length
      h.setStatus(1, 'claimed 2026-11-05T10:30Z')
      await h.untilRun(1, () => statusLines(h.journal(1), '01').length === before + 1, 'the new claim of 01')
    }
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    const left = [...(anew ? [] : [1]), ...(restart ? [2] : [])]
    const named = left.map((num) => `0${num}`)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: named }])
    expect(end(h)?.tickets ?? []).toEqual(named)
    expect(h.state().resumable).toEqual(left)
  })

  it.each(['before the Stop', 'at the last reads of the end'])('the worktree branch of the Ticket of a waiting continuation cannot be read %s: the Stop leaves it to the next run (worfy-polish 509)', async (when) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    await continuationWaits(h)
    unread.push(1)
    if (when === 'before the Stop') {
      h.setStatus(1, 'open')
      await h.untilRun(1, () => statusLines(h.journal(1), '01').at(-1) === 'open', '01 unread')
    } else setQuietly(h, '01-ticket-1.md', 'open')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(statusLines(h.journal(1), '01').at(-1)).toBe('open')
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: ['01'] }])
    expect(end(h)).toMatchObject({ reason: 'user-stop', tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
  })

  it('the same crash in a journal of the version before, whose run-stopping names no such Ticket: it is read as before (worfy-polish 499)', async () => {
    const h = run({ marks: 'claimed' })
    await clickedOnRedMain(h, () => h.autopilot.stop(PROJECT))
    crashedBeforeItsEnd(h, true)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    expect(end(h)).not.toHaveProperty('tickets')
  })

  it('a Stop while the continuation waits, and the same crash in a journal of the version before: the next run takes its Ticket, as before (worfy-polish 499)', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    crashedBeforeItsEnd(h, true)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1] })
    await nextRunTakes01(h, 'user-stop', false)
  })

  it.each([1, 2])('Stop during the turn of Wave %i, then a crash: its Tickets are a person\'s, and the next run takes none of them (worfy-polish 499)', async (wave) => {
    // The turn after the stopped one answers worfy's words about the Stop.
    const h = run({ scripts: wave === 1 ? [heldUntil(WAVE_1_TURN, true), SCRIPT] : [HELD, heldUntil(LATER_TURN, true)], marks: 'claimed' })
    await wave1(h, {})
    if (wave === 2) {
      // Wave 2 is the continuation of 01: it has gone, so somebody works on that Ticket again.
      h.setMarks('none')
      h.setStatus(2, DONE)
      await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
      h.releases.release(WAVE_1_TURN)
      await h.untilRun(1, () => waves(h).length === 2, 'the continuation of 01')
    }
    const stopped = h.autopilot.stop(PROJECT)
    await h.untilRun(1, () => h.kinds(1).includes('run-stopping'), 'the Stop in the journal')
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ wave, inWork: wave === 1 ? ['01', '02'] : ['01'] }])
    expect(ofKind(h.journal(1), 'run-stopping')[0]).not.toHaveProperty('left')
    h.releases.release(wave === 1 ? WAVE_1_TURN : LATER_TURN)
    await stopped
    await h.stopped(1)
    crashedBeforeItsEnd(h)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    expect(end(h)).not.toHaveProperty('tickets')
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
  })

  /**
   * Wave 1 leaves 01 claimed; a person writes to the Orchestrator as the run asks its continuation, so that Wave waits in the
   * Session's queue behind the person's turn, held until PERSON_TURN.
   */
  async function continuationQueued(h: FaultRun): Promise<void> {
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    let sent: string | undefined
    h.onMainRead(() => (sent ??= session.send('What is left?')))
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => waves(h).length === 2, 'the continuation of 01')
    expect(sent).toBe('sent')
    expect(session.queued().items.map((item) => item.text).join()).toContain('Continuation 1 of 2 for ticket 01')
  }

  it.each([false, true])('Stop while its Wave still waits in the Session\'s queue: the next run takes its Ticket (worfy-polish 503; after a restart of worfy: %s)', async (restart) => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    await h.autopilot.stop(PROJECT)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ reason: 'user-stop', tickets: [], inWork: [], left: ['01'] }])
    expect(h.messages().join('\n')).not.toContain('Continuation')
    h.releases.release(PERSON_TURN)
    await nextRunTakes01(h, 'user-stop', restart)
  })

  it('that Stop, and worfy crashes before the end of the run is written: the next start ends it, and the next run takes its Ticket (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    h.releases.release(PERSON_TURN)
    crashedBeforeItsEnd(h)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1] })
    await nextRunTakes01(h, 'user-stop', false)
  })

  it('that Ticket claimed again while its Wave waited in the queue: somebody works on it, and the next run does not take it (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    h.setStatus(1, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(1, () => statusLines(h.journal(1), '01').length === 2, 'the second claim of 01')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(ofKind(h.journal(1), 'run-stopping')[0]).not.toHaveProperty('left')
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
    h.releases.release(PERSON_TURN)
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
  })

  it('Stop once the turn of that Wave has begun: its Ticket is a person\'s, and the next run does not take it (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    h.releases.release(PERSON_TURN)
    await h.untilRun(1, () => h.messages().at(-1)!.includes('Continuation 1 of 2'), 'the turn of the continuation')
    const stopped = h.autopilot.stop(PROJECT)
    await h.untilRun(1, () => h.kinds(1).includes('run-stopping'), 'the Stop in the journal')
    h.releases.release(LATER_TURN)
    await stopped
    await h.stopped(1)
    expect(ofKind(h.journal(1), 'run-stopping')[0]).not.toHaveProperty('left')
    expect(end(h)).toMatchObject({ reason: 'user-stop' })
    expect(end(h)).not.toHaveProperty('tickets')
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
  })

  it('a Wave that came back the same waits in the queue: its Tickets are open, so a Stop names none, and one claimed after it is not taken (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'none' })
    await wave1Goes(h)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    let sent: string | undefined
    h.onMainRead(() => (sent ??= session.send('What is left?')))
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => waves(h).length === 2, 'the continuation')
    expect(sent).toBe('sent')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(end(h)).not.toHaveProperty('tickets')
    h.releases.release(PERSON_TURN)
    h.setStatus(1, CLAIMED)
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of the next run')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  /** continuationQueued, a Stop, and the person's turn ends with its background task alive in the Session the next run takes over. */
  async function stoppedWithLiveTask(h: FaultRun): Promise<void> {
    await continuationQueued(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    h.releases.release(PERSON_TURN)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    await until(() => session.state === 'idle' && session.backgroundTasks().length === 1, 'the end of the turn, its task alive')
  }

  /** stoppedWithLiveTask, then the next run, whose first Wave has 02 alone: 01 is held for the task. */
  async function heldInWave1(h: FaultRun, options: AutopilotStartOptions = {}): Promise<void> {
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC, options)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').includes('claimed'), 'the claim of 02 in run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
  }

  it.each([
    ['no-ready-wave', DONE],
    ['blocked-tickets', 'blocked — 2026-11-05'],
  ])('a task of the turn ahead of that Wave lives on: it may work on the Ticket, so the next run, which takes the Session over, holds it and says why (worfy-polish 503; %s)', async (reason, status) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await stoppedWithLiveTask(h)
    h.setStatus(2, status)
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
    expect(h.state()).toMatchObject({ reason, message: 'Ticket 01 is held: a background task of the Orchestrator\'s Session still runs and may work on it ("Ticket 01 again")' })
    // Not lost: a run that sent no Wave leaves it to the one after.
    expect(h.state().resumable).toEqual([1])
  })

  it('a run over named Tickets that does not name it holds nothing: the Ticket stays for a run of the whole Epic (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    await h.autopilot.start(PROJECT, EPIC, { tickets: [2] })
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of 02')
    expect(ofKind(h.journal(2), 'wave-started')[0]).not.toHaveProperty('held')
    await h.autopilot.forceStop(PROJECT)
    expect(h.state().resumable).toContain(1)
  })

  it('the task ends during the Wave without that Ticket: the next Wave of the same run takes it (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    h.setStatus(2, DONE)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').at(-1) === 'done', 'done of 02 in run 2')
    h.releases.release(LATER_TURN)
    await h.untilRun(2, () => waves(h, 2).length === 2, 'the second Wave of run 2')
    expect(waves(h, 2)[1]).toEqual({ epic: EPIC, tickets: ['01'] })
    expect(ofKind(h.journal(2), 'wave-started')[1]).not.toHaveProperty('held')
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([false, true])('that run ends while the task still lives: the Ticket goes on to the run after it (worfy-polish 503; after a restart of worfy: %s)', async (restart) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(2)
    expect(h.state().resumable).toEqual([1, 2])
    if (restart) h.restartApp()
    await h.start()
    await h.untilRun(3, () => waves(h, 3).length === 1, 'the Wave of run 3')
    expect(waves(h, 3)).toEqual([{ epic: EPIC, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the quit of worfy during the Wave without that Ticket: the run that goes on takes it (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(2, () => waves(h, 2).length === 2, 'the Wave of the continued run')
    expect(waves(h, 2)[1]).toEqual({ epic: EPIC, tickets: ['01', '02'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([
    ['its first Wave takes the Ticket', false],
    ['claimed again after that, the Ticket is somebody\'s', true],
  ])('the task ends while that run waits for the Start window: %s (worfy-polish 503)', async (_what, claimed) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    h.clock.advanceTo(CLOSED_AT)
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    expect(session.send('Is it done?')).toBe('sent')
    h.releases.release(LATER_TURN)
    await until(() => session.state === 'idle' && session.backgroundTasks().length === 0, 'the end of the task')
    if (claimed) {
      h.setStatus(1, 'claimed 2026-11-05T10:30Z')
      await h.untilRun(2, () => statusLines(h.journal(2), '01').length === 1, 'the second claim of 01')
    }
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: claimed ? ['02'] : ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the Wave with that Ticket waits for the Start window, and it is claimed again: somebody works on it, and no Wave goes (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h, { mode: 'start-window' })
    h.setStatus(2, DONE)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').at(-1) === 'done', 'done of 02 in run 2')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(LATER_TURN)
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait before the Wave of 01')
    h.setStatus(1, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(2, () => statusLines(h.journal(2), '01').length === 1, 'the second claim of 01')
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
    expect(h.state()).toMatchObject({ reason: 'no-ready-wave', message: null, resumable: [] })
  })

  it('that run discarded after the quit of worfy: the Ticket stays for the next run (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    const next = h.restartApp()
    await next.readCutOffs([PROJECT])
    expect(await next.discardCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'discarded', resumable: [1, 2] })
  })

  it.each([false, true])('that Ticket claimed again while it is held: somebody works on it, and no run takes it (worfy-polish 503; after a restart of worfy: %s)', async (restart) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    h.setStatus(1, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(2, () => statusLines(h.journal(2), '01').length === 1, 'the second claim of 01')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(2)
    expect(h.state().resumable).toEqual([2])
    if (restart) h.restartApp()
    await h.start()
    await h.untilRun(3, () => waves(h, 3).length === 1, 'the Wave of run 3')
    expect(waves(h, 3)).toEqual([{ epic: EPIC, tickets: ['02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the first Wave of a run waits in the queue with the Ticket the run before left: a Stop leaves it to the next one (worfy-polish 503)', async () => {
    const h = run({ scripts: [HELD, heldUntil(LATER_TURN)], marks: 'claimed' })
    await continuationWaits(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    // Run 2 waits for the Start window with 01; a person's turn runs when the window opens.
    h.setMarks('none')
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    expect(session.send('What is left?')).toBe('sent')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    await h.autopilot.stop(PROJECT)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'run-stopped')).toMatchObject([{ reason: 'user-stop', tickets: ['01'] }])
    expect(h.state().resumable).toEqual([1])
    h.releases.release(LATER_TURN)
  })

  it('the Session closes while that Wave waits in its queue: the end names no Ticket, for only a Stop leaves them to the next run (worfy-polish 503)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    await h.registry.haltAll(100)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'session-closed' })
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
  })

  // The last reads of the end say it, after the line of the Stop has named the Ticket.
  it.each([false, true])('a Stop while the continuation waits, its Ticket done and the watch has not said so: the run leaves none (worfy-polish 509; worfy crashes before the end of the run is written: %s)', async (crash) => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    setQuietly(h, '01-ticket-1.md', DONE)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: ['01'] }])
    expect(statusLines(h.journal(1), '01').at(-1)).toBe('done')
    if (crash) {
      crashedBeforeItsEnd(h)
      await h.restartApp().continueCutOff(PROJECT)
    }
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    expect(end(h)).not.toHaveProperty('tickets')
  })

  /** The Ticket's file says `status`, and the watch has not told the run yet. */
  const setQuietly = (h: FaultRun, name: string, status: string, epic = EPIC): void => {
    const file = join(h.repo, '.scratch', epic, 'issues', name)
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/mu, `Status: ${status}`))
  }

  /** While the run waits for the Start window a person asks the Orchestrator for more, and that turn ends with a background task alive. */
  async function taskDuringTheWait(h: FaultRun): Promise<void> {
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    expect(session.send('Go on with Ticket 01')).toBe('sent')
    h.releases.release(PERSON_TURN)
    await until(() => session.state === 'idle' && session.backgroundTasks().length === 1, 'the end of the turn, its task alive')
  }

  it('a person starts a background task while the first Wave of a run waits for the Start window: the Wave goes without the Ticket the run before left, and the next one takes it once the task has ended (worfy-polish 508)', async () => {
    const h = run({ scripts: [HELD, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await continuationWaits(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    h.setStatus(2, 'open')
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    await taskDuringTheWait(h)
    h.setMarks('claimed')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').includes('claimed'), 'the claim of 02 in run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    // The state says so while it lasts: which Ticket is held and for what task, the same in the state sent to the windows (worfy-polish 511).
    const held = { tickets: [1], tasks: [expect.objectContaining({ description: 'Ticket 01 again' })] }
    expect(h.state().held).toMatchObject(held)
    expect(h.states.at(-1)?.held).toMatchObject(held)
    h.setStatus(2, DONE)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').at(-1) === 'done', 'done of 02 in run 2')
    h.releases.release(LATER_TURN)
    await h.untilRun(2, () => waves(h, 2).length === 2, 'the second Wave of run 2')
    expect(waves(h, 2)[1]).toEqual({ epic: EPIC, tickets: ['01'] })
    // Its Wave took it: the windows are told that nothing is held.
    await until(() => h.states.at(-1) !== undefined && h.states.at(-1)?.held === undefined, 'a state with nothing held')
    // Nor did a state between the end of the task and that Wave say that it waits for nothing.
    expect(h.states.filter((state) => state.held?.tasks.length === 0)).toEqual([])
    await h.autopilot.forceStop(PROJECT)
    expect(h.state().held).toBeUndefined()
  })

  it.each([
    ['no-ready-wave', false],
    ['no-ready-wave', true],
    ['blocked-tickets', true],
  ])('a person starts one while a continuation waits for it, and nothing else is ready: the run stops and says why, and the next one takes the Ticket (worfy-polish 508; %s, after a restart of worfy: %s)', async (reason, restart) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await continuationWaits(h)
    await taskDuringTheWait(h)
    // Blocked by hand: no Ticket the run was to take.
    if (reason === 'blocked-tickets') h.setStatus(2, 'blocked — 2026-11-05')
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    expect(waves(h)).toHaveLength(1)
    expect(end(h)).toMatchObject({ reason, held: ['01'] })
    expect(h.state()).toMatchObject({ reason, message: 'Ticket 01 is held: a background task of the Orchestrator\'s Session still runs and may work on it ("Ticket 01 again")', resumable: [1] })
    // The run is over: `message` says it, and no chip does.
    expect(h.state().held).toBeUndefined()
    if (restart) {
      await h.registry.haltAll(100)
      h.restartApp()
    } else h.releases.release(LATER_TURN)
    const session = restart ? null : h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    if (session !== null) {
      expect(session.send('Is it done?')).toBe('sent')
      await until(() => session.state === 'idle' && session.backgroundTasks().length === 0, 'the end of the task')
    }
    h.setMarks('none')
    expect(await h.start()).toEqual({ refusal: null })
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([false, true])('the Ticket held is done, and the watch has not said so when the run stops: nothing is said to be held (worfy-polish 508; another Epic follows: %s)', async (another) => {
    const h = run({ scripts: [heldTwice(true), HELD_LATER], marks: 'claimed', secondEpic: another })
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC, another ? { epics: [EPIC, EPIC_B] } : {})
    await h.untilRun(2, () => statusLines(h.journal(2), '02').includes('claimed'), 'the claim of 02 in run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    setQuietly(h, '01-ticket-1.md', DONE)
    setQuietly(h, '02-ticket-2.md', DONE)
    setQuietly(h, '03-ticket-3.md', DONE)
    h.releases.release(LATER_TURN)
    if (another) await h.untilRun(2, () => waves(h, 2).length === 2, 'the Wave of the second Epic')
    else await h.stopped(2)
    expect(h.state().message).toBeNull()
    expect(h.states.map((state) => state.message).filter((message) => message?.includes('held') === true)).toEqual([])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the Ticket held is merged and its done mark waits: the next Epic of the queue does not take its own claimed Ticket of that number (worfy-polish 508)', async () => {
    const h = run({ scripts: [heldTwice(true), HELD_LATER], marks: 'claimed', secondEpic: true })
    setQuietly(h, '01-ticket-1.md', CLAIMED, EPIC_B)
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC, { epics: [EPIC, EPIC_B] })
    await h.untilRun(2, () => statusLines(h.journal(2), '02').includes('claimed'), 'the claim of 02 in run 2')
    setQuietly(h, '01-ticket-1.md', `${CLAIMED}\nDone pending: 41`)
    setQuietly(h, '02-ticket-2.md', DONE)
    setQuietly(h, '03-ticket-3.md', DONE)
    h.releases.release(LATER_TURN)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'epic-started')).toMatchObject([{ epic: EPIC_B }])
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
  })

  /** The Session of Wave `n` of run `of` has the transcript of an implementer of Ticket `num`, cut off in `git push`; its file was last written `before` ms before that Wave began. */
  function implementerCut(h: FaultRun, of: number, num: number, before: number): void {
    const wave = ofKind(h.journal(of), 'wave-started').at(-1)!
    writeFileSync(join(h.transcripts, `${wave.session!}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: wave.session, timestamp: wave.at, message: { role: 'user', content: wave.text } })}\n`)
    const dir = join(h.transcripts, wave.session!, 'subagents')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `agent-impl0${num}.jsonl`)
    const line = { isSidechain: true, agentId: `impl0${num}`, sessionId: wave.session, timestamp: wave.at }
    const lines = [
      { ...line, type: 'user', message: { role: 'user', content: `Implement the ticket .scratch/${EPIC}/issues/0${num}-ticket-${num}.md` } },
      { ...line, type: 'assistant', message: { id: `m-${num}`, role: 'assistant', content: [{ type: 'tool_use', id: `t-${num}`, name: 'Bash', input: { command: 'git push', description: 'Push' } }] } },
    ]
    writeFileSync(file, lines.map((each) => `${JSON.stringify(each)}\n`).join(''))
    const at = new Date(Date.parse(wave.at) - before)
    utimesSync(file, at, at)
  }

  async function quits(h: FaultRun): Promise<void> {
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
  }

  // A long call writes nothing until its result: the task was alive as the Wave began, whenever it wrote last.
  it.each([
    ['since the Wave began', -1000],
    ['before it', 60_000],
  ])('the quit of worfy cuts the task of the Ticket held in a git push, its transcript last written %s: the run that goes on marks the Ticket and leaves it out (worfy-polish 508)', async (_when, before) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    implementerCut(h, 2, 1, before)
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(2, () => waves(h, 2).length === 2, 'the Wave of the continued run')
    expect(waves(h, 2)[1]).toEqual({ epic: EPIC, tickets: ['02'] })
    expect(ofKind(h.journal(2), 'unknown-side-effects')).toMatchObject([{ ticket: '01', actions: ['git push'] }])
    expect(h.state().unknownSideEffects).toEqual([{ epic: EPIC, ticket: 1, actions: ['git push'] }])
    await h.autopilot.forceStop(PROJECT)
    expect(h.state().resumable).toEqual([2])
  })

  it('that run is cut off again before its next Wave: the Ticket keeps its mark and is not taken (worfy-polish 508)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h, { mode: 'start-window' })
    implementerCut(h, 2, 1, 0)
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(2, () => h.state().status === 'waiting', 'the wait of the continued run')
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(2, () => h.state().status === 'waiting', 'the wait of the run continued again')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 2, 'its Wave')
    expect(waves(h, 2)[1]).toEqual({ epic: EPIC, tickets: ['02'] })
    expect(ofKind(h.journal(2), 'unknown-side-effects')).toHaveLength(1)
    await h.autopilot.forceStop(PROJECT)
  })

  /** Run 1 was cut off in Wave 1 with a `git push` of Ticket 02, went on, and waits for the Start window: 02 is marked. */
  async function markedInTheWait(h: FaultRun): Promise<void> {
    await wave1(h, { mode: 'start-window' })
    implementerCut(h, 1, 2, 0)
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    expect(h.state().unknownSideEffects).toMatchObject([{ ticket: 2 }])
  }

  it('a Stop of a run that went on after a restart and sent no Wave since, a Ticket of its cut-off Wave done and the watch has not said so: the run leaves the other one (worfy-polish 509)', async () => {
    const h = run({ marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    setQuietly(h, '01-ticket-1.md', DONE)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'user-stop', tickets: ['02'] })
    expect(h.state().resumable).toEqual([2])
  })

  // The person's word on the Ticket outlives the run and the app: no task started since holds it.
  it('a Ticket given back by Checked, include, a restart of worfy before its Wave, and then a task: the Wave takes that Ticket and leaves out the other (worfy-polish 508)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the run continued again')
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'its Wave')
    expect(ofKind(h.journal(1), 'wave-started')[1]).toMatchObject({ tickets: ['02'], held: ['01'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([
    ['starts', false],
    ['is cut off before its Wave, too, and goes on', true],
  ])('a Ticket given back by Checked, include after its run was stopped; the next run %s, and then a task: its Wave takes that Ticket and leaves out the other (worfy-polish 508)', async (_what, cutAgain) => {
    const h = run({ scripts: [HELD, SCRIPT, ...(cutAgain ? [SCRIPT] : []), afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await quits(h)
    const next = h.restartApp()
    await next.readCutOffs([PROJECT])
    await next.discardCutOff(PROJECT)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().resumable).toEqual([1, 2])
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    if (cutAgain) {
      await quits(h)
      await h.restartApp().continueCutOff(PROJECT)
      await h.untilRun(2, () => h.state().status === 'waiting', 'the wait of run 2 continued')
    }
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('a Ticket given back by Checked, include that its Wave took and left claimed: a task started before the continuation holds it as any other (worfy-polish 508)', async () => {
    const day = 24 * 3_600_000
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, heldTwice(true), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the run continued again')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'its Wave')
    expect(waves(h)[1]).toEqual({ epic: EPIC, tickets: ['01', '02'] })
    h.clock.advanceTo(CLOSED_AT + day)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => ofKind(h.journal(1), 'ticket-continued').length === 2 && h.state().status === 'waiting', 'the wait of the continuation')
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT + day)
    await h.stopped(1)
    expect(waves(h)).toHaveLength(2)
    expect(end(h)).toMatchObject({ reason: 'no-ready-wave', held: ['01', '02'] })
  })

  it('a Ticket given back by Checked, include, and claimed again before the Wave of the next run: it is somebody\'s, and no Wave takes it or holds it (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await quits(h)
    const next = h.restartApp()
    await next.readCutOffs([PROJECT])
    await next.discardCutOff(PROJECT)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    h.setStatus(2, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(2, () => statusLines(h.journal(2), '02').length === 1, 'the second claim of 02')
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'run-stopped')).toMatchObject([{ reason: 'no-ready-wave', held: ['01'] }])
    expect(h.state().resumable).toEqual([1])
  })

  // Its journal has no status of the Ticket: the one before has the claim the person saw.
  it('a Ticket given back by Checked, include after a run that never saw its status change, and claimed again before the next one: it is somebody\'s (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await quits(h)
    const app = h.restartApp()
    await app.readCutOffs([PROJECT])
    await app.discardCutOff(PROJECT)
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    await taskDuringTheWait(h)
    await h.autopilot.stop(PROJECT)
    await h.stopped(2)
    expect(statusLines(h.journal(2), '02')).toEqual([])
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().resumable).toEqual([1, 2])
    setQuietly(h, '02-ticket-2.md', 'claimed 2026-11-05T10:30Z')
    await h.start()
    await h.stopped(3)
    expect(waves(h, 3)).toEqual([])
    expect(ofKind(h.journal(3), 'run-stopped')).toMatchObject([{ reason: 'no-ready-wave', held: ['01'] }])
    expect(h.state().resumable).toEqual([1])
  })

  // The run has read what the one before left by then: only the press itself tells it.
  it.each([false, true])('a Ticket given back by Checked, include while the next run waits for its Orchestrator, and then a task: its Wave takes that Ticket and leaves out the other (worfy-polish 509; claimed anew before that: %s)', async (anew) => {
    const h = run({ scripts: [HELD, SCRIPT, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await quits(h)
    const app = h.restartApp()
    await app.readCutOffs([PROJECT])
    await app.discardCutOff(PROJECT)
    // Claimed anew before the start: the press takes the claim the person sees (worfy-polish 511).
    if (anew) setQuietly(h, '02-ticket-2.md', 'claimed 2026-11-05T10:30Z')
    let open = (): void => undefined
    let asked = false
    const opening = new Promise<void>((done) => (open = done))
    const real = h.orchestrators.setUnattended.bind(h.orchestrators)
    vi.spyOn(h.orchestrators, 'setUnattended').mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      asked = true
      await opening
      return real(...args)
    })
    const starting = h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => asked, 'the Orchestrator to be asked for')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    open()
    await starting
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('a Ticket claimed anew before Checked, include: the person gives the Ticket back as it is then, and the Wave takes it (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    h.setStatus(2, 'claimed 2026-11-05T10:30Z')
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'the second claim of 02')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'its Wave')
    expect(waves(h)[1]).toEqual({ epic: EPIC, tickets: ['01', '02'] })
    await h.autopilot.forceStop(PROJECT)
  })

  // The word was on the claim of then: a new one is somebody's, and the run has no more to do with the Ticket.
  it.each([
    ['and that run goes on', 'goes on'],
    ['before a Stop and the next run', 'stop'],
    ['between a Stop and the next run', 'stopped'],
    ['before a restart of worfy', 'restart'],
    ['while worfy is closed', 'closed'],
  ])('a Ticket given back by Checked, include and then claimed again, %s: it is somebody\'s, neither taken nor held (worfy-polish 511)', async (_what, when) => {
    const restarts = when === 'restart' || when === 'closed'
    const h = run({ scripts: [HELD, ...(restarts ? [SCRIPT] : []), afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    const again = 'claimed 2026-11-05T10:30Z'
    if (when !== 'stopped' && when !== 'closed') {
      h.setStatus(2, again)
      await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'the second claim of 02')
    }
    if (restarts) {
      await quits(h)
      if (when === 'closed') setQuietly(h, '02-ticket-2.md', again)
      await h.restartApp().continueCutOff(PROJECT)
      await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the run continued again')
    }
    await taskDuringTheWait(h)
    const last = when.startsWith('stop') ? 2 : 1
    if (last === 2) {
      await h.autopilot.stop(PROJECT)
      await h.stopped(1)
      if (when === 'stopped') setQuietly(h, '02-ticket-2.md', again)
      await h.start()
    } else h.clock.advanceTo(OPENS_AT)
    await h.stopped(last)
    expect(waves(h, last)).toHaveLength(last === 2 ? 0 : 1)
    expect(ofKind(h.journal(last), 'run-stopped')).toMatchObject([{ reason: 'no-ready-wave', held: ['01'] }])
    expect(h.state().resumable).toEqual([1])
  })

  it('an open Ticket the run before left, whose worktree branch cannot be read, may be claimed there: it is held for a live task as a claimed one is (worfy-polish 508)', async () => {
    const unread: number[] = []
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed', unread })
    await stoppedWithLiveTask(h)
    unread.push(1)
    setQuietly(h, '01-ticket-1.md', 'open')
    h.setStatus(2, 'open')
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('that run is cut off with the Ticket of its Wave done: the Ticket held is marked all the same (worfy-polish 508)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    h.setStatus(2, DONE)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').at(-1) === 'done', 'done of 02 in run 2')
    implementerCut(h, 2, 1, 0)
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(2, () => ofKind(h.journal(2), 'unknown-side-effects').length > 0 || waves(h, 2).length === 2, 'the mark, or a Wave')
    expect(ofKind(h.journal(2), 'unknown-side-effects')).toMatchObject([{ ticket: '01', actions: ['git push'] }])
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
  })

  /** Run 2 waits for the Start window with Ticket 02 for its Wave, and holds Ticket 01 for the task of the Session it took over. */
  async function heldBeforeWave1(h: FaultRun): Promise<void> {
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    h.clock.advanceTo(CLOSED_AT)
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(2, () => h.state().status === 'waiting' && h.kinds(2).at(-1) === 'waiting-until', 'the wait of run 2')
  }

  /** The Session's tasks as `alive` says of what the run's cycle has decided: a moment within one step of the run, which no script of the Session can hit. */
  async function tasksBy(h: FaultRun, alive: (cycle: { phase: string; included?: readonly number[] }) => boolean): Promise<void> {
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    const tasks = session.backgroundTasks()
    expect(tasks).toHaveLength(1)
    const { runs } = h.autopilot as unknown as { runs: Map<string, { cycle: { phase: string; included?: readonly number[] } }> }
    vi.spyOn(session, 'backgroundTasks').mockImplementation(() => (alive(runs.get(PROJECT)!.cycle) ? tasks : []))
  }

  it('the task is over as the run decides on the Wave, and another starts before it goes: the Wave leaves the Ticket out (worfy-polish 508)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldBeforeWave1(h)
    let another = false
    await tasksBy(h, (cycle) => (another ||= cycle.included?.includes(1) === true))
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(another).toBe(true)
    expect(ofKind(h.journal(2), 'wave-started')).toMatchObject([{ tickets: ['02'], held: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  /** The Session's background task lives until the run, its Wave decided, reads the Start window for it. */
  async function taskEndsBeforeSending(h: FaultRun): Promise<() => boolean> {
    let over = false
    const { deps, runs } = h.autopilot as unknown as { deps: AutopilotDeps; runs: Map<string, { held: ReadonlySet<number> }> }
    const read = deps.runSettings!
    vi.spyOn(deps, 'runSettings').mockImplementation(() => {
      over ||= runs.get(PROJECT)!.held.size > 0
      return read()
    })
    await tasksBy(h, () => !over)
    return () => over
  }

  it('the task ends once the run has decided on the Wave and before it goes: that Wave takes the Ticket (worfy-polish 509)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldBeforeWave1(h)
    const over = await taskEndsBeforeSending(h)
    expect(over()).toBe(false)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(over()).toBe(true)
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['01', '02'] }])
    expect(ofKind(h.journal(2), 'wave-started')[0]).not.toHaveProperty('held')
    await h.autopilot.forceStop(PROJECT)
  })

  it('the same before a Wave that is not the first of the run: it goes to one new Session, not to a second one after an empty one (worfy-polish 509)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await continuationWaits(h)
    h.setStatus(2, 'open')
    await h.untilRun(1, () => statusLines(h.journal(1), '02').at(-1) === 'open', '02 open again')
    await taskDuringTheWait(h)
    const over = await taskEndsBeforeSending(h)
    const sessions = vi.spyOn(h.orchestrators, 'newUnattendedSession')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the second Wave')
    expect(over()).toBe(true)
    expect(waves(h)[1]).toMatchObject({ tickets: ['01', '02'] })
    // Asked with the task alive it answers null, and the run keeps its Session; without the task there is one new Session, that of the Wave.
    const got = await Promise.all(sessions.mock.results.map((result) => result.value as ReturnType<typeof h.orchestrators.newUnattendedSession>))
    expect(got.flatMap((view) => (view === null ? [] : [view.sessionId]))).toEqual([(await h.orchestrators.open(PROJECT)).sessionId])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the task ends while the run asks for the new Session of a later Wave: that Wave takes the Ticket (worfy-polish 509)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await continuationWaits(h)
    h.setStatus(2, 'open')
    await h.untilRun(1, () => statusLines(h.journal(1), '02').at(-1) === 'open', '02 open again')
    await taskDuringTheWait(h)
    let over = false
    await tasksBy(h, () => !over)
    const { runs } = h.autopilot as unknown as { runs: Map<string, { held: ReadonlySet<number> }> }
    const ask = h.orchestrators.newUnattendedSession.bind(h.orchestrators)
    vi.spyOn(h.orchestrators, 'newUnattendedSession').mockImplementation(async (projectId) => {
      const view = await ask(projectId)
      over ||= runs.get(PROJECT)!.held.size > 0
      return view
    })
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the second Wave')
    expect(over).toBe(true)
    expect(waves(h)[1]).toMatchObject({ tickets: ['01', '02'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it('the same, and the Ticket is claimed again, which the watch has not said yet: somebody works on it, and the Wave leaves it out (worfy-polish 509)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldBeforeWave1(h)
    await taskEndsBeforeSending(h)
    setQuietly(h, '01-ticket-1.md', 'claimed 2026-11-05T10:30Z')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
    await h.autopilot.forceStop(PROJECT)
    expect(h.state().resumable).toEqual([2])
  })

  // Whose Ticket 01 is once Wave 1, whose claim it had, is over: what the watch reads of it while the run waits, and whether
  // the next Wave takes it, a Stop leaves it to the next run, and that run takes it. The same rule on the lines alone, for
  // every chain: test/unit/autopilot-claims.test.ts.
  const ANEW = 'claimed 2026-11-05T10:30Z'
  const BLOCKED = 'blocked — 2026-11-05'
  const CHAINS: readonly [chain: string, statuses: readonly string[], begins: 'restart' | 'continuation', wave: boolean, left: boolean, next: boolean][] = [
    ['nothing changed', [], 'restart', true, true, true],
    ['unread', ['unread'], 'continuation', true, true, true],
    ['unread, then its claim', ['unread', CLAIMED], 'restart', true, true, true],
    ['claimed anew', [ANEW], 'continuation', false, false, false],
    ['claimed anew', [ANEW], 'restart', false, false, false],
    ['unread, then claimed anew', ['unread', ANEW], 'continuation', false, false, false],
    ['unread, then claimed anew', ['unread', ANEW], 'restart', false, false, false],
    ['claimed anew, then unread', [ANEW, 'unread'], 'continuation', false, false, false],
    ['closed, then claimed anew', [DONE, ANEW], 'continuation', false, false, false],
    ['closed in its branch, then unread', [DONE, 'unread'], 'restart', false, false, false],
    // Open, any Wave takes it, and a stop has nothing to say.
    ['opened again', ['open'], 'continuation', true, false, true],
    ['opened again, then claimed', ['open', ANEW], 'restart', false, false, false],
    ['blocked, then unread', [BLOCKED, 'unread'], 'continuation', false, false, false],
    ['blocked, then its claim again', [BLOCKED, CLAIMED], 'restart', true, true, true],
  ]

  /** The run waits for the Start window with Ticket 01 on its hands, and the watch reads each of `statuses` of it. */
  async function readInTheWait(h: FaultRun, unread: number[], begins: 'restart' | 'continuation', statuses: readonly string[]): Promise<void> {
    if (begins === 'continuation') await continuationWaits(h)
    else {
      await wave1(h, { mode: 'start-window' })
      h.setMarks('none')
      await quits(h)
      h.clock.advanceTo(CLOSED_AT)
      await h.restartApp().continueCutOff(PROJECT)
      await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    }
    for (const status of statuses) {
      const before = statusLines(h.journal(1), '01').length
      unread.length = 0
      if (status === 'unread') unread.push(1)
      h.setStatus(1, status === 'unread' ? 'open' : status)
      await h.untilRun(1, () => statusLines(h.journal(1), '01').length === before + 1, `the status ${status}`)
    }
  }

  it.each(CHAINS)('Ticket 01 %s (%j) in the wait after a %s: whether the next Wave takes it: %s (worfy-polish 511)', async (_chain, statuses, begins, wave) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    await readInTheWait(h, unread, begins, statuses)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2 || end(h) !== undefined, 'the next Wave, or the end')
    expect(waves(h).slice(1).flatMap((each) => each.tickets)).toEqual([...(wave ? ['01'] : []), ...(begins === 'restart' ? ['02'] : [])])
    await h.autopilot.forceStop(PROJECT)
  })

  it.each(CHAINS)('Ticket 01 %s (%j) in the wait after a %s, then a Stop: whether it leaves the Ticket, and the next run takes it: %s, %s, %s (worfy-polish 511)', async (_chain, statuses, begins, _wave, left, next) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    await readInTheWait(h, unread, begins, statuses)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    const named = [...(left ? ['01'] : []), ...(begins === 'restart' ? ['02'] : [])]
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: named }])
    expect(end(h)?.tickets ?? []).toEqual(named)
    expect(h.state().resumable).toEqual(named.map(Number))
    // The branch is read again: it has the last claim that was made there.
    if (unread.length > 0) {
      unread.length = 0
      setQuietly(h, '01-ticket-1.md', statuses.findLast((status) => status !== 'unread') ?? CLAIMED)
    }
    h.setMarks('none')
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1 || h.kinds(2).includes('run-stopped'), 'the Wave of the next run, or its end')
    expect(waves(h, 2).flatMap((each) => each.tickets)).toEqual([...(next ? ['01'] : []), ...(begins === 'restart' ? ['02'] : [])])
    await h.autopilot.forceStop(PROJECT)
  })

  // No watch follows the Tickets then: the run compares the claim it finds with the one its journal, or the one before, has.
  it.each([
    ['while worfy is closed', 'closed'],
    ['between a Stop and the next run', 'stopped'],
    ['in the wait, which only the read at its end says', 'wait'],
  ])('Ticket 01 is claimed anew %s: no Wave takes it, and Ticket 02 goes (worfy-polish 511)', async (_what, when) => {
    const h = run({ marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    h.setMarks('none')
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    if (when === 'closed') setQuietly(h, '01-ticket-1.md', ANEW)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    if (when === 'stopped') await h.autopilot.stop(PROJECT)
    if (when !== 'closed') setQuietly(h, '01-ticket-1.md', ANEW)
    const last = when === 'stopped' ? 2 : 1
    if (last === 2) {
      await h.stopped(1)
      expect(end(h)).toMatchObject({ tickets: ['01', '02'] })
      await h.start()
    } else h.clock.advanceTo(OPENS_AT)
    await h.untilRun(last, () => waves(h, last).length === (last === 2 ? 1 : 2), 'the Wave')
    expect(waves(h, last).at(-1)).toEqual({ epic: EPIC, tickets: ['02'] })
    await h.autopilot.forceStop(PROJECT)
    expect(h.state().resumable).toEqual([2])
  })

  /** worfy was killed: the journal of run 1 without its `run-suspended` and what the quit wrote since the `from` lines before it. */
  function killed(h: FaultRun, from: number): void {
    const file = join(h.dataRoot, 'autopilot', `${h.journal(1)[0]!.run}.jsonl`)
    const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '')
    expect(lines.length).toBeGreaterThan(from)
    writeFileSync(file, lines.slice(0, from).map((line) => `${line}\n`).join(''))
    expect(h.kinds(1)).not.toContain('run-suspended')
  }

  // A Wave that goes on with a Ticket claims it anew (skill ship-ticket). Where no read of the run saw that claim, the Ticket is the
  // run's all the same: one of its own that nobody takes any more is lost without a word.
  const UNSEEN: readonly [what: string, how: 'grace' | 'unanswered' | 'garbled' | 'shutdown' | 'crash' | 'force' | 'blind' | 'stale'][] = [
    ['in the grace of a quit, when the run reads nothing', 'grace'],
    ['before a quit that cannot read the workflow', 'unanswered'],
    ['before a quit that finds no Status it knows in the Ticket, half written say', 'garbled'],
    ['before a shutdown of the system, which reads nothing', 'shutdown'],
    ['before worfy crashes', 'crash'],
    ['before a Force stop', 'force'],
    ['with its worktree branch unread at the last read of the Wave', 'blind'],
    ['with that branch unread, which shows the claim before', 'stale'],
  ]

  it.each(UNSEEN.flatMap(([what, how]) => [[1, what, how], [2, what, how]] as const))('Wave %i claims Ticket 01 anew %s: the next Wave takes it (worfy-polish 511)', async (wave, _what, how) => {
    const unread: number[] = []
    const h = run({ scripts: wave === 1 ? [HELD, SCRIPT, SCRIPT] : [HELD, HELD_LATER, SCRIPT, SCRIPT], marks: 'claimed', unread })
    if (wave === 1) {
      await wave1(h, {})
      h.setMarks('none')
    } else {
      await continuationWaits(h)
      h.clock.advanceTo(OPENS_AT)
      await h.untilRun(1, () => waves(h).length === 2, 'the continuation')
    }
    const lines = h.journal(1).length
    const next = async (): Promise<void> => {
      if (how === 'crash') killed(h, lines)
      await h.restartApp().continueCutOff(PROJECT)
    }
    if (how === 'force') {
      setQuietly(h, '01-ticket-1.md', ANEW)
      await h.autopilot.forceStop(PROJECT)
      expect(h.state().resumable).toContain(1)
      await h.start()
    } else if (how === 'blind' || how === 'stale') {
      unread.push(1)
      if (how === 'blind') {
        h.setStatus(1, 'open')
        await h.untilRun(1, () => statusLines(h.journal(1), '01').at(-1) === 'open', '01 unread')
      }
      if (how === 'blind') setQuietly(h, '01-ticket-1.md', ANEW)
      await quits(h)
      expect(ofKind(h.journal(1), 'run-suspended')).toMatchObject([{ read: true }])
      if (how === 'stale') setQuietly(h, '01-ticket-1.md', ANEW)
      unread.length = 0
      await next()
    } else {
      h.autopilot.suspendAll()
      h.setStatus(1, ANEW)
      const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
      const read = deps.workflow
      const unanswered =
        how === 'unanswered'
          ? vi.spyOn(deps, 'workflow').mockRejectedValue(new Error('git does not answer'))
          : how === 'garbled'
            ? vi.spyOn(deps, 'workflow').mockImplementation(async (root) => {
                const model = await read(root)
                return { ...model, tickets: model.tickets.map((ticket) => (ticket.num === 1 ? { ...ticket, state: 'none' as const, statusAt: null } : ticket)) }
              })
            : null
      if (how !== 'shutdown') await h.registry.haltAll(100)
      await h.autopilot.recordQuit(how === 'shutdown' ? 'shutdown' : 'quit')
      if (how === 'shutdown') await h.registry.haltAll(100)
      unanswered?.mockRestore()
      expect(ofKind(h.journal(1), 'run-suspended').map((line) => line.read)).toEqual([how === 'grace' || how === 'crash' ? true : undefined])
      await next()
    }
    const last = how === 'force' ? 2 : 1
    const of = (n: number) => waves(h, n).slice(last === 1 ? wave : 0)
    await h.untilRun(last, () => of(last).length === 1 || h.kinds(last).includes('run-stopped'), 'the next Wave, or the end')
    expect(of(last).flatMap((each) => each.tickets)).toContain('01')
    // The run that goes on says the new claim once.
    if (how === 'crash') {
      const events = h.journal(1)
      expect(statusLines(events.slice(events.findIndex((event) => event.kind === 'run-continued')), '01')).toHaveLength(1)
    }
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([true, false])('the Wave claims Ticket 01 anew and its last read cannot read the worktree branch, which shows the claim before: the continuation takes it (worfy-polish 511; worfy restarts in the wait: %s)', async (restart) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    await wave1(h, { mode: 'start-window' })
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    unread.push(1)
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-status').at(-1)).toMatchObject({ ticket: '01', state: 'claimed', unread: true })
    if (restart) await quits(h)
    unread.length = 0
    setQuietly(h, '01-ticket-1.md', ANEW)
    if (restart) await h.restartApp().continueCutOff(PROJECT)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2 || end(h) !== undefined, 'the continuation, or the end')
    expect(waves(h)[1]?.tickets).toContain('01')
    await h.autopilot.forceStop(PROJECT)
  })

  it.each(['restart', 'force'])('the claim of Ticket 01 was in no line of its Wave (%s); the run that goes on reads it, and a claim after that, before another restart, is somebody\'s (worfy-polish 511)', async (how) => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'none' })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(1, () => waves(h).length === 1, 'Wave 1')
    setQuietly(h, '01-ticket-1.md', CLAIMED)
    const last = how === 'force' ? 2 : 1
    if (how === 'force') {
      await h.autopilot.forceStop(PROJECT)
      h.clock.advanceTo(CLOSED_AT)
      await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    } else {
      const lines = h.journal(1).length
      await quits(h)
      killed(h, lines)
      h.clock.advanceTo(CLOSED_AT)
      await h.restartApp().continueCutOff(PROJECT)
    }
    await h.untilRun(last, () => h.state().status === 'waiting' && statusLines(h.journal(last), '01').length === 1, 'the wait, the claim of 01 in the journal')
    h.setStatus(1, ANEW)
    await h.untilRun(last, () => statusLines(h.journal(last), '01').length === 2, 'the new claim')
    await quits(h)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(last, () => h.state().status === 'waiting', 'the wait of the run continued again')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(last, () => waves(h, last).length === 3 - last, 'its Wave')
    expect(waves(h, last).at(-1)?.tickets).toEqual(['02'])
    await h.autopilot.forceStop(PROJECT)
  })

  // Neither run watches the Tickets then: the press reads the status itself.
  it.each([
    ['no run goes on', false],
    ['worfy has restarted since', true],
  ])('a person claims the marked Ticket, then presses Checked, include, and %s: the next Wave takes it, as the window says (worfy-polish 511)', async (_what, restart) => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    setQuietly(h, '02-ticket-2.md', ANEW)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().resumable).toEqual([1, 2])
    expect(h.journal(1).slice(-2)).toMatchObject([{ kind: 'ticket-status', ticket: '02', state: 'claimed', statusAt: '2026-11-05T10:30Z' }, { kind: 'side-effects-checked', ticket: '02' }])
    if (restart) h.restartApp()
    h.setMarks('none')
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1 || h.kinds(2).includes('run-stopped'), 'the Wave of the next run, or its end')
    expect(waves(h, 2)[0]?.tickets ?? []).toEqual(['01', '02'])
    await h.autopilot.forceStop(PROJECT)
  })

  it('a person claims the marked Ticket and presses Checked, include while the next run waits for its Orchestrator, which has read the claim before: that run takes it after its wait (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    let asked = false
    let open = (): void => undefined
    const gate = new Promise<void>((done) => (open = done))
    const real = h.orchestrators.setUnattended.bind(h.orchestrators)
    vi.spyOn(h.orchestrators, 'setUnattended').mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      asked = true
      await gate
      return real(...args)
    })
    const starting = h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => asked, 'the Orchestrator to be asked for')
    setQuietly(h, '02-ticket-2.md', ANEW)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    open()
    await starting
    await h.untilRun(2, () => h.state().status === 'waiting', 'the wait for the window')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(2, () => waves(h, 2).length === 1 || h.kinds(2).includes('run-stopped'), 'its Wave, or its end')
    expect(waves(h, 2)[0]?.tickets).toEqual(['01', '02'])
    await h.autopilot.forceStop(PROJECT)
  })

  it('Checked, include in a run that took the mark over: its own journal says the status then (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, HELD, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of the next run')
    expect(statusLines(h.journal(2), '02')).toEqual([])
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.journal(2).slice(-2)).toMatchObject([{ kind: 'ticket-status', ticket: '02', state: 'claimed' }, { kind: 'side-effects-checked', ticket: '02' }])
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([
    [true, 'throws'],
    [false, 'throws'],
    [false, 'answers with an error'],
  ])('Checked, include while the workflow cannot be read: the mark stays, and the state says why (worfy-polish 511; a run goes on: %s, the read %s)', async (goesOn, how) => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    if (!goesOn) {
      await h.autopilot.forceStop(PROJECT)
      await h.stopped(1)
    }
    const before = h.state().message
    if (goesOn) expect(before).not.toBeNull()
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    const read = vi.spyOn(deps, 'workflow')
    if (how === 'throws') read.mockRejectedValueOnce(new Error('git does not answer'))
    else read.mockResolvedValueOnce({ root: h.repo, epics: [], tickets: [], error: { code: 'failed', message: 'git does not answer' }, branchErrors: [] })
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state()).toMatchObject({ unknownSideEffects: [{ ticket: 2 }], message: expect.stringContaining('Could not include Ticket 02: ') as unknown as string })
    expect(h.state().message).toContain('git does not answer')
    expect(h.kinds(1)).not.toContain('side-effects-checked')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().unknownSideEffects).toBeUndefined()
    expect(h.kinds(1).filter((kind) => kind === 'side-effects-checked')).toHaveLength(1)
    // The failure goes with the mark, and what it stood over is there again (worfy-polish 517).
    expect(h.state().message).toBe(before)
    await h.autopilot.forceStop(PROJECT)
  })

  it('Checked, include fails in a run that goes on, and the run stops: the words stay in its last state, and go once the Ticket is included (worfy-polish 517)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    vi.spyOn(deps, 'workflow').mockRejectedValueOnce(new Error('git does not answer'))
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    const failed = h.state().message
    expect(failed).toContain('Could not include Ticket 02: ')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    expect(h.state()).toMatchObject({ status: 'stopped', message: failed })
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state()).toMatchObject({ message: null, resumable: [1, 2] })
  })

  it('Checked, include of another Ticket leaves the words of the one that failed (worfy-polish 517)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    implementerCut(h, 1, 1, 0)
    implementerCut(h, 1, 2, 0)
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.stopped(1)
    expect(h.state().unknownSideEffects).toHaveLength(2)
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    vi.spyOn(deps, 'workflow').mockRejectedValueOnce(new Error('git does not answer')).mockRejectedValueOnce(new Error('git does not answer'))
    await h.autopilot.includeChecked(PROJECT, EPIC, 1)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    const failed = h.state().message
    expect(failed).toContain('Could not include Ticket 02: ')
    await h.autopilot.includeChecked(PROJECT, EPIC, 1)
    expect(h.state()).toMatchObject({ message: failed, unknownSideEffects: [{ ticket: 2 }] })
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().message).toBeNull()
  })

  it('Checked, include fails in the wait, and the wait ends: what the Wave says stands, and the Ticket included later changes nothing of it (worfy-polish 517)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    vi.spyOn(deps, 'workflow').mockRejectedValueOnce(new Error('git does not answer'))
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().message).toContain('Could not include Ticket 02: ')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'its Wave')
    const said = h.state().message
    expect(said).toContain('Wave 2 started without the window check')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().message).toBe(said)
    await h.autopilot.forceStop(PROJECT)
  })

  it('Checked, include fails after a stop, and another run goes and stops: the Ticket included then does not bring back what the run before said (worfy-polish 517)', async () => {
    const h = run({ scripts: [HELD, afterWave1(heldTwice(true)), SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    const said = h.state().message
    expect(said).toContain('Ticket 01 again')
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    vi.spyOn(deps, 'workflow').mockRejectedValueOnce(new Error('git does not answer'))
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().message).toContain('Could not include Ticket 02: ')
    // The task ends in the person's next turn, and the next run takes Ticket 01.
    expect(h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!).send('And now?')).toBe('sent')
    h.releases.release(LATER_TURN)
    await until(() => h.state().backgroundTasks === 0, 'the end of the task')
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1, 'the Wave of run 2')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(2)
    expect(h.state()).toMatchObject({ message: null, unknownSideEffects: [{ ticket: 2 }] })
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    expect(h.state().unknownSideEffects).toBeUndefined()
    expect(h.state().message).toBeNull()
  })

  it('a task of a stopped run ends after Checked, include: the state stays as the press left it, with no mark (worfy-polish 517)', async () => {
    const h = run({ scripts: [HELD, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await taskDuringTheWait(h)
    // Ticket 01 is held for the task and 02 has the mark: the run stops by itself, and its Session goes on.
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(1)
    await until(() => h.state().backgroundTasks === 1, 'the count of the task')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    const included = h.state()
    expect(included.unknownSideEffects).toBeUndefined()
    // The task ends in the person's next turn.
    expect(h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!).send('And now?')).toBe('sent')
    h.releases.release(LATER_TURN)
    await until(() => h.state().backgroundTasks === 0, 'the end of the task')
    expect(h.state()).toEqual({ ...included, backgroundTasks: 0, revision: expect.any(Number) as unknown as number })
  })

  it.each([false, true])('a Ticket given back by Checked, include is blocked and its claim comes back in the wait: the next Wave takes it, or holds it as any other for a live task (%s) (worfy-polish 511)', async (task) => {
    const h = run({ scripts: task ? [HELD, afterWave1(heldTwice(true)), SCRIPT] : [HELD, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    h.setStatus(2, BLOCKED)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').at(-1) === 'blocked', 'blocked')
    h.setStatus(2, CLAIMED)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').at(-1) === 'claimed', 'claimed')
    if (task) await taskDuringTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2 || end(h) !== undefined, 'its Wave')
    expect(waves(h)[1]?.tickets).toEqual(task ? undefined : ['01', '02'])
    if (task) expect(end(h)?.held?.toSorted()).toEqual(['01', '02'])
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([false, true])('a Ticket held for a task is blocked and its claim comes back in the wait: it is held again, and goes once the task has ended (worfy-polish 511; after a restart of worfy: %s)', async (restart) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT, SCRIPT], marks: 'claimed' })
    await heldInWave1(h, { mode: 'start-window' })
    expect(h.state().held).toMatchObject({ tickets: [1] })
    h.setMarks('none')
    h.setStatus(1, BLOCKED)
    await h.untilRun(2, () => statusLines(h.journal(2), '01').at(-1) === 'blocked', 'blocked')
    await until(() => h.state().held === undefined, 'a state with nothing held')
    h.setStatus(1, CLAIMED)
    await h.untilRun(2, () => statusLines(h.journal(2), '01').at(-1) === 'claimed', 'claimed')
    await until(() => h.state().held !== undefined, 'the state that says it is held')
    if (restart) {
      await quits(h)
      await h.restartApp().continueCutOff(PROJECT)
    } else await h.autopilot.forceStop(PROJECT)
    if (restart) {
      await h.untilRun(2, () => waves(h, 2).length === 2, 'the Wave of the run that goes on')
      expect(waves(h, 2)[1]?.tickets).toEqual(['01', '02'])
      await h.autopilot.forceStop(PROJECT)
    } else expect(h.state().resumable).toEqual([1, 2])
  })

  it('a Ticket given back by Checked, include during a Wave is claimed anew, which only the read at the end of that Wave says: the next one leaves it (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT, HELD_LATER, SCRIPT, SCRIPT], marks: 'claimed' })
    await markedInTheWait(h)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'Wave 2')
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    h.setMarks('none')
    h.setStatus(1, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '01').at(-1) === 'done', 'done')
    setQuietly(h, '02-ticket-2.md', ANEW)
    h.releases.release(LATER_TURN)
    await h.untilRun(1, () => waves(h).length === 3 || end(h) !== undefined, 'Wave 3, or the end')
    expect(waves(h)[2]?.tickets ?? []).not.toContain('02')
    expect(ofKind(h.journal(1), 'ticket-status').at(-1)).toMatchObject({ ticket: '02', statusAt: '2026-11-05T10:30Z' })
    await h.autopilot.forceStop(PROJECT)
  })

  it('the worktree branch of a Ticket held for a task cannot be read for a while: it stays held, and the next run gets it (worfy-polish 511)', async () => {
    const unread: number[] = []
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed', unread })
    await heldInWave1(h)
    unread.push(1)
    h.setStatus(1, 'open')
    await h.untilRun(2, () => statusLines(h.journal(2), '01').at(-1) === 'open', '01 unread')
    unread.length = 0
    h.setStatus(1, CLAIMED)
    await h.untilRun(2, () => statusLines(h.journal(2), '01').at(-1) === 'claimed', '01 read again')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'run-stopped')).toMatchObject([{ held: ['01'] }])
    expect(h.state().resumable).toEqual([1, 2])
  })

  it('the Wave of a continuation waits in the queue of the Session with the worktree branch of its Ticket unread: a Stop leaves the Ticket to the next run (worfy-polish 511)', async () => {
    const unread: number[] = []
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed', unread })
    await continuationQueued(h)
    unread.push(1)
    h.setStatus(1, 'open')
    await h.untilRun(1, () => statusLines(h.journal(1), '01').at(-1) === 'open', '01 unread')
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'user-stop', tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
  })

  it('the Ticket held is opened again: nothing is held any more, and the state says so at once (worfy-polish 511)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldInWave1(h)
    expect(h.state().held).toMatchObject({ tickets: [1] })
    h.setMarks('none')
    h.setStatus(1, 'open')
    await h.untilRun(2, () => statusLines(h.journal(2), '01').at(-1) === 'open', '01 open')
    await until(() => h.states.at(-1)?.held === undefined, 'a state with nothing held')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'run-stopped')[0]).not.toHaveProperty('held')
  })

  it('the Ticket the run before left is claimed anew, and its background task lives: the next run never says that it holds it (worfy-polish 511)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await stoppedWithLiveTask(h)
    h.setStatus(2, 'open')
    setQuietly(h, '01-ticket-1.md', ANEW)
    h.setMarks('claimed')
    await h.start()
    await h.untilRun(2, () => statusLines(h.journal(2), '02').includes('claimed'), 'the claim of 02 in run 2')
    expect(waves(h, 2)).toEqual([{ epic: EPIC, tickets: ['02'] }])
    expect(ofKind(h.journal(2), 'wave-started')[0]).not.toHaveProperty('held')
    expect(h.states.filter((state) => state.held !== undefined)).toEqual([])
    await h.autopilot.forceStop(PROJECT)
  })

  it('one of the two Tickets of a continuation is claimed anew in the wait, which only the read at its end says: the line names the other alone (worfy-polish 511)', async () => {
    const h = run({ scripts: [HELD, SCRIPT], marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    h.setMarks('none')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-continued')).toHaveLength(2)
    setQuietly(h, '01-ticket-1.md', ANEW)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the continuation')
    expect(waves(h)[1]).toMatchObject({ epic: EPIC, tickets: ['02'] })
    expect(h.messages().at(-1)).toContain('Continuation 1 of 2 for ticket 02: still claimed')
    expect(h.state().continuing).toMatchObject({ tickets: [2] })
    await h.autopilot.forceStop(PROJECT)
  })

  // The turn of that Wave has begun: a claim made in it is the Wave's own, as in any other.
  it('the Wave of a continuation that waited in the queue of the Session begins, and claims its Ticket again: the Ticket is still the run\'s (worfy-polish 511)', async () => {
    const h = run({ scripts: [heldTwice(), SCRIPT], marks: 'claimed' })
    await continuationQueued(h)
    h.releases.release(PERSON_TURN)
    await until(() => h.messages().join('\n').includes('Continuation'), 'the turn of the continuation')
    h.setStatus(1, ANEW)
    await h.untilRun(1, () => statusLines(h.journal(1), '01').length === 2, 'the second claim of 01')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
    await nextRunTakes01(h, 'user-force-stop', false)
  })

  // The two last lines of a Stop are neighbours: `run-stopping`, the last reads, `run-stopped`.
  it.each([
    ['open: its branch could not be read', CLAIMED, 'unread', true],
    ['its claim, the branch unread as the Stop came', 'unread', CLAIMED, true],
    ['a new claim', CLAIMED, ANEW, false],
    ['a new claim, the branch unread as the Stop came', 'unread', ANEW, false],
  ])('the last reads of a Stop say of Ticket 01: %s; worfy crashes before the end is written, and the next run knows whose it is (worfy-polish 511)', async (_what, before, last, takes) => {
    const unread: number[] = []
    const h = run({ marks: 'claimed', unread })
    await readInTheWait(h, unread, 'continuation', before === 'unread' ? ['unread'] : [])
    if (last === 'unread') unread.push(1)
    else unread.length = 0
    setQuietly(h, '01-ticket-1.md', last === 'unread' ? 'open' : last)
    await h.autopilot.stop(PROJECT)
    await h.stopped(1)
    crashedBeforeItsEnd(h)
    expect(ofKind(h.journal(1), 'run-stopping')).toMatchObject([{ left: ['01'] }])
    // The crash came after the last reads: their line is there.
    expect(h.kinds(1).at(-1)).toBe('ticket-status')
    unread.length = 0
    setQuietly(h, '01-ticket-1.md', last === 'unread' ? CLAIMED : last)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: takes ? [1] : [] })
    await h.start()
    await h.untilRun(2, () => waves(h, 2).length === 1 || h.kinds(2).includes('run-stopped'), 'the Wave of the next run, or its end')
    expect(waves(h, 2).flatMap((each) => each.tickets)).toEqual(takes ? ['01'] : [])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the task ends during the last reads of a run that found no Wave for it: nothing is said to run still, and the next run takes the Ticket (worfy-polish 508)', async () => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldBeforeWave1(h)
    h.setStatus(2, DONE)
    await h.untilRun(2, () => statusLines(h.journal(2), '02').at(-1) === 'done', 'done of 02 in run 2')
    await tasksBy(h, (cycle) => cycle.phase !== 'stopped')
    h.clock.advanceTo(OPENS_AT)
    await h.stopped(2)
    expect(ofKind(h.journal(2), 'run-stopped')).toMatchObject([{ reason: 'no-ready-wave', held: ['01'] }])
    expect(h.state()).toMatchObject({ message: null, resumable: [1] })
  })

  it.each([false, true])('a Stop while the Ticket is held: the end names it, and does not say the run stopped for it (worfy-polish 508; the quit of worfy overtakes the Stop: %s)', async (quit) => {
    const h = run({ scripts: [heldTwice(true), SCRIPT], marks: 'claimed' })
    await heldBeforeWave1(h)
    if (quit) {
      void h.autopilot.stop(PROJECT)
      h.autopilot.suspendAll()
      await h.registry.haltAll(100)
      await h.autopilot.recordQuit('quit')
    } else {
      await h.autopilot.stop(PROJECT)
      await h.stopped(2)
      expect(h.state().message).toBeNull()
    }
    expect(ofKind(h.journal(2), 'run-stopped')).toMatchObject([{ reason: 'user-stop', held: ['01'] }])
    // Before the last reads of the end, for a crash during them.
    if (!quit) expect(ofKind(h.journal(2), 'run-stopping')).toMatchObject([{ held: ['01'] }])
    if (quit) h.restartApp()
    h.setMarks('none')
    await h.start()
    await h.untilRun(3, () => waves(h, 3).length === 1, 'the Wave of run 3')
    // Without a quit the task still runs.
    expect(ofKind(h.journal(3), 'wave-started')).toMatchObject([quit ? { tickets: ['01', '02'] } : { tickets: ['02'], held: ['01'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('a Ticket given back by Checked, include beside a Ticket held for a task: the Wave takes the first and leaves out the second (worfy-polish 508)', async () => {
    const h = run({ scripts: [HELD, afterWave1(heldTwice(true)), SCRIPT], marks: 'claimed' })
    await wave1(h, { mode: 'start-window' })
    implementerCut(h, 1, 2, 0)
    await quits(h)
    h.clock.advanceTo(CLOSED_AT)
    await h.restartApp().continueCutOff(PROJECT)
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued run')
    expect(h.state().unknownSideEffects).toMatchObject([{ ticket: 2 }])
    await taskDuringTheWait(h)
    await h.autopilot.includeChecked(PROJECT, EPIC, 2)
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'its Wave')
    expect(ofKind(h.journal(1), 'wave-started')[1]).toMatchObject({ tickets: ['02'], held: ['01'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it.each([false, true])('worfy crashes after main was read red and before the end of the run is written, with no Stop: the run goes on and takes its Ticket, or a Discard leaves it to the next one (worfy-polish 508; discarded: %s)', async (discarded) => {
    const h = run({ marks: 'claimed' })
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.redMain()
    h.releases.release(WAVE_1_TURN)
    await h.stopped(1)
    const file = join(h.dataRoot, 'autopilot', `${h.journal(1)[0]!.run}.jsonl`)
    writeFileSync(file, h.journal(1).filter((event) => event.kind !== 'run-stopped').map((event) => `${JSON.stringify(event)}\n`).join(''))
    const next = h.restartApp()
    if (discarded) {
      await next.readCutOffs([PROJECT])
      expect(await next.discardCutOff(PROJECT)).toMatchObject({ reason: 'discarded', resumable: [1] })
      return
    }
    await next.continueCutOff(PROJECT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of the continued run')
    expect(waves(h)[1]).toEqual({ epic: EPIC, tickets: ['01'] })
    await h.autopilot.forceStop(PROJECT)
  })

  it('that Ticket blocked by a person before the next run: it is not taken (worfy-polish 493)', async () => {
    const h = run({ marks: 'claimed' })
    await clickedOnRedMain(h, () => h.autopilot.stop(PROJECT))
    h.setStatus(1, 'blocked 2026-11-05T10:00Z', { reason: 'taken by hand', waits: 'owner' })
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
  })

  it('Stop during a Wave: its Tickets are a person\'s, and the next run takes none of them (worfy-polish 493)', async () => {
    // The second turn of the Session answers worfy's words about the Stop.
    const h = run({ scripts: [heldUntil(WAVE_1_TURN, true), SCRIPT], marks: 'claimed' })
    await wave1(h, {})
    const stopped = h.autopilot.stop(PROJECT)
    h.releases.release(WAVE_1_TURN)
    await stopped
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'user-stop' })
    expect(end(h)).not.toHaveProperty('tickets')
    await h.start()
    await h.stopped(2)
    expect(waves(h, 2)).toEqual([])
  })

  it('Stop clicked while the run reads that main is red before a set-aside: the run ends with user-stop, and nothing is set aside (worfy-polish 493)', async () => {
    const h = run({ scripts: [HELD, SCRIPT], marks: 'claimed' })
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    // Main is read before each of the two continuations, then before the set-aside: only that read finds it red.
    let reads = 0
    let stopped: Promise<unknown> | undefined
    h.onMainRead(() => {
      reads += 1
      if (reads < 3) return
      h.redMain()
      stopped ??= h.autopilot.stop(PROJECT)
    })
    h.releases.release(WAVE_1_TURN)
    await h.stopped(1)
    await stopped
    expect(reads).toBe(3)
    expect(ofKind(h.journal(1), 'ticket-continued')).toHaveLength(2)
    expect(h.kinds(1)).not.toContain('ticket-set-aside')
    expect(end(h)).toMatchObject({ reason: 'user-stop' })
  })

  it('a red main when a Wave came back the same: its Tickets are open, so the run names none', async () => {
    const h = run({ marks: 'none' })
    await wave1Goes(h)
    h.redMain()
    h.releases.release(WAVE_1_TURN)
    await h.stopped(1)
    expect(end(h)).toMatchObject({ reason: 'main-red' })
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
  })

  it('a red main at its second continuation: that one does not go, and the run names its Ticket', async () => {
    const h = run({ scripts: [HELD, heldUntil(LATER_TURN)], marks: 'claimed' })
    await wave1(h, {})
    h.setMarks('none')
    h.setStatus(2, DONE)
    await h.untilRun(1, () => statusLines(h.journal(1), '02').length === 2, 'done of 02 in the journal')
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => waves(h).length === 2, 'the first continuation')
    h.redMain()
    h.releases.release(LATER_TURN)
    await h.stopped(1)
    expect(ofKind(h.journal(1), 'ticket-continued')).toHaveLength(1)
    expect(end(h)).toMatchObject({ reason: 'main-red', tickets: ['01'] })
    expect(h.state().resumable).toEqual([1])
  })

  it('a wait with no continuation leaves none: Force stop before Wave 2 names no Ticket', async () => {
    const h = run({ marks: 'done' })
    await wave2Waits(h)
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
  })

  it('a Wave that came back the same leaves its Tickets open: a Force stop during its wait names none', async () => {
    const h = run({ marks: 'none' })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await h.untilRun(1, () => waves(h).length === 1, 'Wave 1')
    h.clock.advanceTo(CLOSED_AT)
    h.releases.release(WAVE_1_TURN)
    await h.untilRun(1, () => h.state().status === 'waiting' && h.kinds(1).at(-1) === 'waiting-until', 'the wait of the continuation')
    expect(ofKind(h.journal(1), 'ticket-continued')).toMatchObject([{ cause: 'no-progress' }, { cause: 'no-progress' }])
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    expect(end(h)).not.toHaveProperty('tickets')
    expect(h.state().resumable).toEqual([])
  })

  it('its Ticket opened again meanwhile goes as the continuation all the same', async () => {
    const h = run({ marks: 'claimed' })
    await continuationWaits(h)
    h.setStatus(1, 'open')
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave of 01')
    expect(waves(h).at(-1)).toMatchObject({ epic: EPIC, tickets: ['01'], continuation: { attempt: 1 } })
    await h.autopilot.forceStop(PROJECT)
  })
})

describe('a crash of worfy while a Run waits (worfy-polish ticket 444)', () => {
  const HOUR = 60 * 60_000
  const journalFile = (h: FaultRun): string => join(h.dataRoot, 'autopilot', `${h.journal(1)[0]!.run}.jsonl`)
  const markFile = (h: FaultRun): string => journalFile(h).replace(/\.jsonl$/u, '.alive')

  /**
   * A Run that waits for the Start window, killed after it marked itself alive: its journal without the quit's line, every
   * line `hours` old by now, since the Run wrote none while it waited.
   */
  async function killedInTheWait(hours: number): Promise<FaultRun> {
    const h = run({ marks: 'done', aliveEveryMs: 20 })
    await wave2Waits(h)
    const lines = h.kinds(1).length
    await until(() => existsSync(markFile(h)), 'the mark that the run is alive')
    // The mark is no line of the journal.
    expect(h.kinds(1)).toHaveLength(lines)
    h.autopilot.suspendAll()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    const kept = h.journal(1).filter((event) => event.kind !== 'run-suspended')
    writeFileSync(journalFile(h), kept.map((event) => JSON.stringify({ ...event, at: new Date(Date.parse(event.at) - hours * HOUR).toISOString() }) + '\n').join(''))
    return h
  }

  it('its last line is hours old, its mark is not: the Run goes on by itself, in the wait it was in', async () => {
    const h = await killedInTheWait(3)
    expect((await h.restartApp().continueCutOff(PROJECT)).cutOff).toBeUndefined()
    await h.untilRun(1, () => h.state().status === 'waiting', 'the wait of the continued Run')
    expect(h.state()).toMatchObject({ waitingFor: 'start-window' })
    expect(ofKind(h.journal(1), 'run-continued')).toMatchObject([{ after: 'crash' }])
    h.clock.advanceTo(OPENS_AT)
    await h.untilRun(1, () => waves(h).length === 2, 'the Wave after the wait')
    await h.autopilot.forceStop(PROJECT)
  })

  it('marked alive more than an hour ago, it waits for a person, cut off since the mark', async () => {
    const h = await killedInTheWait(6)
    const marked = Date.now() - 2 * HOUR
    writeFileSync(markFile(h), `${new Date(marked).toISOString()}\n`)
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'crash', at: marked } })
  })

  it('with a mark that does not read its last line says when, as before', async () => {
    const h = await killedInTheWait(3)
    writeFileSync(markFile(h), '')
    expect(await h.restartApp().continueCutOff(PROJECT)).toMatchObject({ status: 'stopped', cutOff: { after: 'crash', at: Date.parse(h.journal(1).at(-1)!.at) } })
  })

  it('a Run that ended leaves no mark', async () => {
    const h = run({ marks: 'done', aliveEveryMs: 20 })
    await wave2Waits(h)
    await until(() => existsSync(markFile(h)), 'the mark that the run is alive')
    await h.autopilot.forceStop(PROJECT)
    await h.stopped(1)
    // Longer than a few of its beats.
    await new Promise((done) => setTimeout(done, 100))
    expect(existsSync(markFile(h))).toBe(false)
  })
})
