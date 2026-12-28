// What a person asked of an Autopilot Run outlives a restart of worfy (worfy-polish ticket 315): a Stop and a Force stop
// a quit, an Update or a crash overtook, or the refusal of the Run's continuation did (ticket 323), the edits of the queue
// made during a Wave, and the wait for the Limits, which goes on by the path it began on — the Mac may sleep during a far
// one, and Auto-continue turned off ends it; a wait after a passing 429 stays one (ticket 419). On faultRun() (autopilot-faults-setup.ts), on the test's clock; the quit and the next start as in
// autopilot-faults-restart.test.ts. A crash is the journal without the lines the quit wrote.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { onJournalLine, reopenRun } from '../../src/main/autopilot/journal'
import type { Autopilot, AutopilotDeps, RunJournalLike } from '../../src/main/autopilot/run'
import { leftOvers, runCheckpoint } from '../../src/shared/autopilot/checkpoint'
import { formatJournalLine, journalFileName, type JournalEvent, type SuspendCause } from '../../src/shared/autopilot/journal'
import type { AutopilotState } from '../../src/shared/ipc/autopilot'
import { checkRecovery } from '../autopilot-invariants'
import { removeTestTree } from '../remove'
import { EPIC, EPIC_B, faultRun, LIMITS_RESET_MS, PROJECT, until, type FaultRun, type FaultRunOptions, type FaultScript } from './autopilot-faults-setup'

const HOUR = 3_600_000

const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', slash_commands: ['epic-wave'], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000d01' }
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const interrupted = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d02' }
const cut = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage, modelUsage: {}, permission_denials: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d03' }
const answer = { type: 'assistant', message: { id: 'msg_asked_answer', model: 'claude-opus-5-5', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Wave done.' }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d04' }
const success = { type: 'result', subtype: 'success', is_error: false, result: 'Wave done.', total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d05' }

/** Every turn runs until it is interrupted. */
const UNTIL_INTERRUPT: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut]
/** The Wave's turn ends when the test releases `wave`; the turn of STOP_TEXT behind it at once. */
const UNTIL_RELEASE: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_release', name: 'wave' }, answer, success, { fake: 'wait_message' }, init, answer, success]

const CLAIMED: FaultRunOptions = { scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' }

/** The lines of a Wave's command in what the Orchestrator got. */
const waveCommands = (h: FaultRun): string[] => h.messages().flatMap((text) => text.split('\n').filter((line) => /^\s*\/(?:worfy:)?epic-wave\b/u.test(line)))
const ofKind = <K extends JournalEvent['kind']>(h: FaultRun, kind: K, n = 1): Extract<JournalEvent, { kind: K }>[] => h.journal(n).filter((event): event is Extract<JournalEvent, { kind: K }> => event.kind === kind)
const queueOf = (state: AutopilotState): string[] => (state.queue ?? []).map(({ epic }) => epic)
const depsOf = (h: FaultRun): AutopilotDeps => (h.autopilot as unknown as { deps: AutopilotDeps }).deps

/** The steps of the quit's coordinator (quitSteps of src/main/quit-grace.ts), without its first. */
async function leave(h: FaultRun, cause: SuspendCause = 'quit'): Promise<void> {
  h.autopilot.suspendAll()
  await h.autopilot.recordKilled()
  await h.registry.haltAll(100)
  await h.autopilot.recordQuit(cause)
}

/** The journal of the Run without the last line the quit wrote (`run-suspended` or `run-stopped`), and `instead` in its place. */
function rewriteEnd(h: FaultRun, instead: (last: JournalEvent) => string = () => ''): void {
  const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
  const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '')
  const last = JSON.parse(lines.pop()!) as JournalEvent
  expect(['run-suspended', 'run-stopped']).toContain(last.kind)
  writeFileSync(file, `${lines.join('\n')}\n${instead(last)}`)
}

/** How the app goes away: a quit, an Update, a shutdown, or killed with no line of its own. */
type Departure = SuspendCause | 'crash'
async function depart(h: FaultRun, how: Departure): Promise<void> {
  await leave(h, how === 'crash' ? 'quit' : how)
  if (how === 'crash') rewriteEnd(h)
}

/** Starts the Run and waits until Wave 1 reached the Orchestrator and both its Tickets are claimed in the journal. */
async function inWave1(h: FaultRun, epics?: readonly string[]): Promise<void> {
  expect(await h.start(epics)).toEqual({ refusal: null })
  await until(() => waveCommands(h).length === 1 && ofKind(h, 'ticket-status').filter((event) => event.state === 'claimed').length === 2, 'Wave 1 to claim its Tickets')
}

/** The next start of the app, up to what continueCutOff decides; the Orchestrator claims nothing again. */
async function startApp(h: FaultRun): Promise<{ autopilot: Autopilot; state: AutopilotState }> {
  const autopilot = h.restartApp()
  h.setMarks('none')
  return { autopilot, state: await autopilot.continueCutOff(PROJECT) }
}

/** Waits until the continued Run has sent Wave `count` of the test. */
const waveSent = (h: FaultRun, count: number): Promise<void> => until(() => waveCommands(h).length === count && ofKind(h, 'wave-started').length === count, `Wave command ${count}`)

/** Some turns of the event loop, for what must not happen. */
async function settled(): Promise<void> {
  for (let tick = 0; tick < 20; tick++) await new Promise((done) => setTimeout(done, 2))
}

/** The Run ended with one `run-stopped` of `reason`, and the start of the app added no Wave, no text and no continuation. */
async function endedOnce(h: FaultRun, autopilot: Autopilot, reason: string, texts: number): Promise<void> {
  await settled()
  expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason }])
  expect(h.kinds(1)).not.toContain('run-continued')
  expect(waveCommands(h)).toHaveLength(1)
  expect(h.messages()).toHaveLength(texts)
  expect(autopilot.running(PROJECT)).toBe(false)
  expect(autopilot.claim(PROJECT)).toBe('none')
  expect(autopilot.state(PROJECT).cutOff).toBeUndefined()
}

const runOf = <T>(h: FaultRun): T => [...(h.autopilot as unknown as { runs: Map<string, T> }).runs.values()][0]!

/** The app is killed now: the journal keeps what is on the disk at this moment, and what the old app still writes is lost. */
async function killed(h: FaultRun): Promise<void> {
  const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
  const text = readFileSync(file, 'utf8')
  await leave(h)
  await settled()
  writeFileSync(file, text)
}

/** The last read of the PRs, which the end of a Run waits for, answers only at `answer`; `asked`: whether it has begun. */
function endReads(h: FaultRun): { asked: () => boolean; answer: () => void } {
  const waiting: (() => void)[] = []
  vi.spyOn(h.prs!, 'read').mockImplementation(() => new Promise((done) => waiting.push(() => done({ pulls: [] } as never))))
  return { asked: () => waiting.length > 0, answer: () => waiting.splice(0).forEach((done) => done()) }
}

/** The Orchestrator of the next continuation opens only once `open` is called. */
function holdOrchestrator(h: FaultRun): { asked: () => boolean; open: () => void } {
  const real = h.orchestrators.setUnattended.bind(h.orchestrators)
  let release: () => void = () => undefined
  let asked = false
  const held = new Promise<void>((done) => (release = done))
  vi.spyOn(h.orchestrators, 'setUnattended').mockImplementationOnce(async (...args) => {
    asked = true
    await held
    return real(...args)
  })
  return { asked: () => asked, open: () => release() }
}

describe('a Stop a restart overtook (worfy-polish ticket 315)', () => {
  for (const how of ['quit', 'update', 'shutdown', 'crash'] as const) {
    it(`Stop during the Wave, then ${how}: the Run is stopped, one run-stopped user-stop, and no new Wave goes`, async () => {
      const h = faultRun(CLAIMED)
      await inWave1(h)
      expect(await h.autopilot.stop(PROJECT)).toMatchObject({ stopping: true })
      expect(h.kinds(1)).toContain('run-stopping')
      await depart(h, how)
      expect(ofKind(h, 'run-stopped')).toHaveLength(how === 'crash' ? 0 : 1)
      const texts = h.messages().length

      const heard: string[] = []
      const unhear = onJournalLine((event) => heard.push(event.kind))
      const published = h.states.length
      const { autopilot } = await startApp(h)
      await endedOnce(h, autopilot, 'user-stop', texts)
      unhear()
      // The person hears of it once: at the quit, or at the start after a crash.
      expect(heard).toEqual(how === 'crash' ? ['run-stopped'] : [])
      const told = h.states.slice(published)
      expect(told.map(({ status, reason }) => ({ status, reason }))).toEqual(how === 'crash' ? [{ status: 'stopped', reason: 'user-stop' }] : [])
      // ADR-0051: what a graceful Stop left in work is a person's.
      expect(ofKind(h, 'run-stopped')[0]!.tickets).toBeUndefined()
      expect(checkRecovery(h.recovery({ stop: 'user-stop', waves: 1 }))).toEqual([])
    })
  }

  it('a journal of the version before: run-stopping, then run-suspended — the start ends the Run, whatever the hour rule says', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    await leave(h)
    // Cut off two hours ago: any other Run would wait for Resume or Discard.
    rewriteEnd(h, ({ run, project, epic, at }) =>
      formatJournalLine({ at: new Date(Date.parse(at) - 2 * HOUR).toISOString(), run, project, epic, kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['01', '02'], wait: null }),
    )
    const texts = h.messages().length
    const { autopilot, state } = await startApp(h)
    expect(state).toMatchObject({ status: 'stopped', reason: 'user-stop', epic: EPIC, resumable: [] })
    await endedOnce(h, autopilot, 'user-stop', texts)
  })

  it('a Stop clicked right before the quit, its step still behind another: the Run is stopped', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    const click = h.autopilot.stop(PROJECT)
    await leave(h)
    await click
    expect(h.kinds(1)).not.toContain('run-stopping')
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-stop', texts)
  })

  it('the Wave ended between the Stop and the quit, the end of the Run still reading the PRs: one run-stopped user-stop', async () => {
    const h = faultRun({ scripts: [UNTIL_RELEASE], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    let answered: (pulls: never[]) => void = () => undefined
    const read = vi.spyOn(h.prs!, 'read').mockImplementation(() => new Promise((done) => (answered = done as never)))
    h.releases.release('wave')
    await until(() => read.mock.calls.length > 0, 'the last read of the PRs')
    expect(h.kinds(1)).not.toContain('run-stopped')
    await leave(h)
    answered([])
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-stop', texts)
  })

  it('a Run that ends by itself as the quit comes, its run-stopped not on the disk yet: no run-suspended beside it', async () => {
    const h = faultRun({ scripts: [UNTIL_RELEASE], marks: 'claimed', processes: 'exit-at-once' })
    await inWave1(h)
    const { journal } = [...(h.autopilot as unknown as { runs: Map<string, { journal: RunJournalLike }> }).runs.values()][0]!
    const append = journal.append.bind(journal)
    let written: () => void = () => undefined
    const disk = new Promise<void>((done) => (written = done))
    let begun = false
    vi.spyOn(journal, 'append').mockImplementation(async (fields, epic) => {
      if (fields.kind === 'run-stopped') {
        begun = true
        await disk
      }
      return append(fields, epic)
    })
    for (const ticket of [1, 2, 3]) h.setStatus(ticket, 'done')
    h.releases.release('wave')
    await until(() => begun, 'the end of the Run')
    const quit = leave(h)
    await settled()
    written()
    await quit
    expect(h.kinds(1)).not.toContain('run-suspended')
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, ofKind(h, 'run-stopped')[0]!.reason, texts)
  })

  it('a Force stop, then a crash: its own run-stopped is the only end', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ reason: 'user-force-stop', resumable: [1, 2] })
    // Killed right after the line: what the Force stop writes behind it is lost.
    const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
    const text = readFileSync(file, 'utf8')
    writeFileSync(file, text.slice(0, text.indexOf('\n', text.indexOf('"kind":"run-stopped"')) + 1))
    expect(h.kinds(1).at(-1)).toBe('run-stopped')
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-force-stop', texts)
    expect(ofKind(h, 'run-stopped')[0]).toMatchObject({ tickets: ['01', '02'] })
  })

  it('a Force stop the quit overtakes before its step: run-stopped user-force-stop with the Tickets of the Wave, which the next Run takes along', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    const click = h.autopilot.forceStop(PROJECT)
    await leave(h)
    expect(await click).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [1, 2] })
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-force-stop', texts)
    expect(ofKind(h, 'run-stopped')[0]).toMatchObject({ tickets: ['01', '02'] })
    expect(await h.startAgain()).toEqual({ refusal: null })
    await until(() => h.journals().length === 2 && ofKind(h, 'wave-started', 2).length === 1, 'the Wave of the next Run')
    expect(ofKind(h, 'wave-started', 2)[0]).toMatchObject({ tickets: ['01', '02'] })
    await autopilot.forceStop(PROJECT)
  })

  it('a Force stop the quit overtakes while it gives the Orchestrator back: nothing follows its run-stopped, and the Run does not go on', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    vi.spyOn(h.orchestrators, 'giveBackNow').mockImplementation(() => new Promise(() => undefined))
    void h.autopilot.forceStop(PROJECT)
    await until(() => vi.mocked(h.orchestrators.giveBackNow).mock.calls.length > 0, 'the give-back of the Force stop')
    await leave(h)
    vi.restoreAllMocks()
    expect(h.kinds(1).at(-1)).toBe('run-stopped')
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-force-stop', texts)
  })

  for (const how of ['quit', 'crash'] as const) {
    it(`Cancel of the wait for the Limits, the end of the Run still reading, then ${how}: one run-stopped limits-timeout`, async () => {
      const h = faultRun({ scripts: ['autopilot-limits', UNTIL_INTERRUPT], marks: 'claimed' })
      expect(await h.start()).toEqual({ refusal: null })
      await until(() => h.state().waitingFor === 'limits', 'the wait for the Limits')
      const reads = endReads(h)
      void h.autopilot.cancelContinue(PROJECT)
      await until(reads.asked, 'the last read of the PRs')
      await (how === 'quit' ? leave(h) : killed(h))
      reads.answer()
      const texts = h.messages().length
      const { autopilot } = await startApp(h)
      await endedOnce(h, autopilot, 'limits-timeout', texts)
    })

    it(`Cancel of the wait to retry, the end of the Run still reading, then ${how}: one run-stopped turn-error`, async () => {
      const h = faultRun({ scripts: ['autopilot-retry-overloaded-5', UNTIL_INTERRUPT], marks: 'claimed', autoContinue: true })
      expect(await h.start()).toEqual({ refusal: null })
      await until(() => h.state().waitingFor === 'retry', 'the wait to retry')
      const reads = endReads(h)
      void h.autopilot.cancelContinue(PROJECT)
      await until(reads.asked, 'the last read of the PRs')
      await (how === 'quit' ? leave(h) : killed(h))
      reads.answer()
      const texts = h.messages().length
      const { autopilot } = await startApp(h)
      await endedOnce(h, autopilot, 'turn-error', texts)
    })

    it(`Stop between the turn and the next Wave, the end of the Run still reading, then ${how}: one run-stopped user-stop`, async () => {
      const h = faultRun({ scripts: [UNTIL_RELEASE], marks: 'claimed', processes: 'exit-at-once' })
      await inWave1(h)
      h.releases.release('wave')
      await until(() => runOf<{ cycle: { phase: string } }>(h).cycle.phase === 'settling', 'the end of the turn')
      const reads = endReads(h)
      void h.autopilot.stop(PROJECT)
      await until(reads.asked, 'the last read of the PRs')
      expect(ofKind(h, 'run-stopping')).toHaveLength(1)
      await (how === 'quit' ? leave(h) : killed(h))
      reads.answer()
      const texts = h.messages().length
      const { autopilot } = await startApp(h)
      await endedOnce(h, autopilot, 'user-stop', texts)
    })
  }

  it('a click on Cancel whose step is behind the quit: the Run is stopped', async () => {
    const h = faultRun({ scripts: ['autopilot-limits', UNTIL_INTERRUPT], marks: 'claimed' })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().waitingFor === 'limits', 'the wait for the Limits')
    const click = h.autopilot.cancelContinue(PROJECT)
    await leave(h)
    await click
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'limits-timeout', texts)
  })

  it('a click on Cancel with nothing to cancel is no Stop: the Run goes on after the quit', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    expect(await h.autopilot.cancelContinue(PROJECT)).toBe(false)
    await leave(h)
    const { autopilot } = await startApp(h)
    await waveSent(h, 2)
    await autopilot.forceStop(PROJECT)
  })

  it('a click on Cancel right after the wait ended by itself is no Stop: the Run goes on after the quit', async () => {
    const h = faultRun({ scripts: ['autopilot-limits', UNTIL_INTERRUPT], marks: 'claimed' })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().waitingFor === 'limits', 'the wait for the Limits')
    // The timer's step is first in the run's order, the click's behind it.
    h.clock.advanceTo(h.state().resumesAt!)
    expect(await h.autopilot.cancelContinue(PROJECT)).toBe(false)
    await leave(h)
    expect(h.kinds(1).at(-1)).toBe('run-suspended')
  })

  it('a Stop the quit overtakes while the Run waits for its Orchestrator: run-stopped start-cancelled', async () => {
    const h = faultRun(CLAIMED)
    const busy = vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] })
    expect(await h.start()).toEqual({ refusal: null })
    expect(h.state().waitingFor).toBe('orchestrator')
    const click = h.autopilot.stop(PROJECT)
    await leave(h)
    await click
    busy.mockRestore()
    const { autopilot } = await startApp(h)
    await settled()
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'start-cancelled' }])
    expect(autopilot.running(PROJECT)).toBe(false)
    expect(waveCommands(h)).toHaveLength(0)
  })

  it('the run-stopped of the quit has the share of the week the Waves took, as any run-stopped', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    runOf<{ actual: { share: number; waves: number; counted: number } }>(h).actual = { share: 1.5, waves: 1, counted: 1 }
    await h.autopilot.stop(PROJECT)
    await leave(h)
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'user-stop', actual: { share: 1.5, waves: 1, counted: 1 } }])
  })

  it('a Ticket given back by Checked, include stays for the next Run when the start ends the stopped one', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    await depart(h, 'crash')
    const journal = await reopenRun(h.journal(1)[0]!.run, { env: { WORFY_DATA_DIR: h.dataRoot } })
    await journal.append({ kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 1'] }, EPIC)
    await journal.append({ kind: 'side-effects-checked', ticket: '01' }, EPIC)
    const { state } = await startApp(h)
    expect(state).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1] })
  })

  it('the run-stopped the start writes says when the Run was cut off, not only when worfy started again', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    await depart(h, 'crash')
    const last = h.journal(1).at(-1)!
    await startApp(h)
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'user-stop', cutAt: last.at }])
  })

  for (const end of ['stop', 'forceStop'] as const) {
    it(`${end} while a continued Run opens its Orchestrator: the Orchestrator is given back, and keep-awake is not held`, async () => {
      const h = faultRun({ ...CLAIMED, secondEpic: true })
      await inWave1(h)
      await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
      await leave(h)
      const awake: string[] = []
      depsOf(h).keepAwake = () => ({ start: () => void awake.push('start'), stop: () => void awake.push('stop') })
      const orchestrator = holdOrchestrator(h)
      const next = h.restartApp()
      h.setMarks('none')
      const goesOn = next.continueCutOff(PROJECT)
      await until(orchestrator.asked, 'the Orchestrator to open')
      expect(await next[end](PROJECT)).toMatchObject({ status: 'stopped' })
      orchestrator.open()
      expect(await goesOn).toMatchObject({ status: 'stopped' })
      await settled()
      expect(h.orchestrators.liveSession(PROJECT)?.unattended ?? false).toBe(false)
      expect(awake.filter((call) => call === 'start')).toHaveLength(awake.filter((call) => call === 'stop').length)
      expect(next.running(PROJECT)).toBe(false)
      expect(ofKind(h, 'run-stopped')).toHaveLength(1)
      expect(waveCommands(h)).toHaveLength(1)
    })
  }

  it('a Stop while the Orchestrator of a continued Run opens and turns out busy: the stopped Run does not wait for it', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    let fail: () => void = () => undefined
    vi.spyOn(h.orchestrators, 'setUnattended').mockImplementationOnce(() => new Promise((_done, reject) => (fail = () => reject(new Error('busy')))))
    const next = h.restartApp()
    h.setMarks('none')
    const goesOn = next.continueCutOff(PROJECT)
    await until(() => vi.mocked(h.orchestrators.setUnattended).mock.calls.length > 0, 'the Orchestrator to open')
    await next.stop(PROJECT)
    const busy = vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] })
    fail()
    expect(await goesOn).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    busy.mockRestore()
    expect(next.running(PROJECT)).toBe(false)
    expect(h.kinds(1).at(-1)).toBe('run-stopped')
  })

  it('a Stop while a continued Run that has its Orchestrator writes its first lines: keep-awake is not held after it', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    const awake: string[] = []
    let asked = false
    let answer: () => void = () => undefined
    const deps = depsOf(h)
    deps.keepAwake = () => ({ start: () => void awake.push('start'), stop: () => void awake.push('stop') })
    deps.harnessDrift = () => {
      asked = true
      return new Promise((done) => (answer = () => done(null)))
    }
    const next = h.restartApp()
    h.setMarks('none')
    const goesOn = next.continueCutOff(PROJECT)
    await until(() => asked && h.orchestrators.liveSession(PROJECT)?.unattended === true, 'the read of the Harness')
    await next.stop(PROJECT)
    answer()
    expect(await goesOn).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    await settled()
    expect(awake.filter((call) => call === 'start')).toHaveLength(awake.filter((call) => call === 'stop').length)
    expect(h.orchestrators.liveSession(PROJECT)?.unattended ?? false).toBe(false)
    expect(waveCommands(h)).toHaveLength(1)
  })

  for (const end of ['Stop', 'quit'] as const) {
    it(`${end} once a continued Run has its Orchestrator and before its cycle begins: no wait and no Wave begins`, async () => {
      const h = faultRun({ scripts: ['autopilot-limits', UNTIL_INTERRUPT], marks: 'claimed' })
      expect(await h.start()).toEqual({ refusal: null })
      await until(() => h.state().waitingFor === 'limits', 'the wait for the Limits')
      await leave(h)
      const next = h.restartApp()
      h.setMarks('none')
      const deps = depsOf(h)
      const told = deps.onChange
      let gone: Promise<unknown> | null = null
      // The first `running` it publishes comes right before go(), in the same turn of the event loop.
      deps.onChange = (state) => {
        told?.(state)
        if (state.status !== 'running' || gone !== null) return
        if (end === 'Stop') gone = next.stop(PROJECT)
        else gone = Promise.resolve(next.suspendAll())
      }
      await next.continueCutOff(PROJECT)
      expect(gone).not.toBeNull()
      await gone
      await settled()
      // The quit may wait a minute for external calls before its last line: no timer runs meanwhile.
      expect(h.clock.pending()).toEqual([])
      if (end === 'quit') await next.recordQuit('quit')
      expect(next.running(PROJECT)).toBe(false)
      expect(waveCommands(h)).toHaveLength(1)
      expect(h.kinds(1).at(-1)).toBe(end === 'Stop' ? 'run-stopped' : 'run-suspended')
    })
  }

  it('a person starts the Epic again after the Stop: the new Run goes on over the next restart, and the stopped one gets no line', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    await depart(h, 'crash')
    h.restartApp()
    h.setMarks('none')
    // Before the start of the app came to the Project: the click ends the stopped Run first, and is not refused for it.
    h.setStatus(1, 'open')
    h.setStatus(2, 'open')
    expect(await h.startAgain()).toEqual({ refusal: null })
    await until(() => h.journals().length === 2 && ofKind(h, 'wave-started', 2).length === 1, 'the Wave of the new Run')
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'user-stop' }])
    const first = h.journals()[0]
    await leave(h)

    const { autopilot, state } = await startApp(h)
    expect(state).toMatchObject({ status: 'running', run: h.journal(2)[0]!.run })
    await until(() => ofKind(h, 'wave-started', 2).length === 2, 'the Wave of the continued new Run')
    expect(h.journals()).toHaveLength(2)
    expect(h.journals()[0]).toBe(first)
    await autopilot.forceStop(PROJECT)
  })

  it('a run-stopped that cannot be written at the start: the Run does not go on by itself, says why, and the next start ends it', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await h.autopilot.stop(PROJECT)
    await depart(h, 'crash')
    const next = h.restartApp()
    vi.spyOn(next as unknown as { reopen(): Promise<never> }, 'reopen').mockRejectedValueOnce(new Error('the disk is full'))
    const state = await next.continueCutOff(PROJECT)
    expect(state).toMatchObject({ status: 'stopped', cutOff: { after: 'crash' }, message: 'Autopilot was stopped before the restart, but its stop could not be written: the disk is full' })
    await next.pauseLifted(PROJECT)
    await settled()
    expect(waveCommands(h)).toHaveLength(1)
    const texts = h.messages().length
    const { autopilot } = await startApp(h)
    await endedOnce(h, autopilot, 'user-stop', texts)
  })
})

/**
 * The transcript of the Orchestrator's session of Wave 1 as the restart finds it: the implementer of 01 called gh pr merge
 * and got no result, so 01 is marked (Unknown side effects).
 */
function implementerOf01Holds(h: FaultRun): void {
  const session = ofKind(h, 'wave-started')[0]!.session!
  const each = { isSidechain: true, agentId: 'impl01', sessionId: session }
  const line = (value: unknown): string => `${JSON.stringify(value)}\n`
  writeFileSync(join(h.transcripts, `${session}.jsonl`), line({ type: 'user', sessionId: session, timestamp: '2026-11-18T09:59:00.000Z', message: { role: 'user', content: waveCommands(h)[0]! } }))
  mkdirSync(join(h.transcripts, session, 'subagents'), { recursive: true })
  appendFileSync(
    join(h.transcripts, session, 'subagents', 'agent-impl01.jsonl'),
    line({ ...each, type: 'user', timestamp: '2026-11-18T10:00:00.000Z', message: { role: 'user', content: `Implement the ticket .scratch/${EPIC}/issues/01-ticket-1.md` } }) +
      line({ ...each, type: 'assistant', timestamp: '2026-11-18T10:20:00.000Z', message: { id: 'm-1', role: 'assistant', content: [{ type: 'tool_use', id: 't-held', name: 'Bash', input: { command: 'gh pr merge 41 --squash', description: 'Hold the Ticket' } }] } }),
  )
}

/** The next Run a person starts takes `tickets`, claimed since Wave 1 with nobody at work on them, into its first Wave. */
async function nextRunTakes(h: FaultRun, tickets: readonly string[]): Promise<void> {
  expect(await h.start()).toEqual({ refusal: null })
  await until(() => h.journals().length === 2 && (h.kinds(2).includes('wave-started') || h.kinds(2).includes('run-stopped')), 'the next Run to send its Wave or to stop')
  expect(h.kinds(2)).not.toContain('run-stopped')
  expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ wave: 1, tickets }])
  await h.autopilot.forceStop(PROJECT)
}

describe('a Stop while worfy refuses to continue a Run (worfy-polish ticket 323)', () => {
  const REFUSED = 'the workflow watch cannot open'

  /** One step of the refusal, held by the test: `reached` once the refusal is there, `go` lets it on. */
  function gate(): { reached: () => boolean; hold: () => Promise<void>; go: () => void } {
    let go: () => void = () => undefined
    let reached = false
    const open = new Promise<void>((done) => (go = done))
    return { reached: () => reached, hold: () => ((reached = true), open), go: () => go() }
  }

  /**
   * A Run the quit cut off, whose continuation is refused once it has its Orchestrator, held `at` a step of the refusal:
   * the give-back of the Orchestrator, or the line `continue-refused` (late, as at its second try, or written).
   */
  async function refusedAt(at: 'give-back' | 'the line is late' | 'the line is written', before: (h: FaultRun) => void = () => undefined) {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    before(h)
    const step = gate()
    const deps = depsOf(h)
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error(REFUSED))
    if (at === 'give-back') {
      const real = h.orchestrators.setUnattended.bind(h.orchestrators)
      vi.spyOn(h.orchestrators, 'setUnattended').mockImplementation(async (...args) => {
        if (!args[1] && !step.reached()) await step.hold()
        return real(...args)
      })
    } else {
      const reopen = deps.reopenJournal!
      vi.spyOn(deps, 'reopenJournal').mockImplementationOnce(async (run) => {
        const journal = await reopen(run)
        return {
          run: journal.run,
          append: async (fields, epic) => {
            if (fields.kind === 'continue-refused' && at === 'the line is late') await step.hold()
            await journal.append(fields, epic)
            if (fields.kind === 'continue-refused' && at === 'the line is written') await step.hold()
          },
        }
      })
    }
    const next = h.restartApp()
    h.setMarks('none')
    const continued = next.continueCutOff(PROJECT)
    await until(step.reached, 'the refusal')
    return { h, next, continued, go: step.go }
  }

  /** The Run is over: one `run-stopped` of `reason`, nothing for a person to decide, and the next start of worfy starts nothing. */
  async function overForGood(h: FaultRun, autopilot: Autopilot, reason: string): Promise<void> {
    const texts = h.messages().length
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason }])
    expect(ofKind(h, 'run-stopping').length).toBeLessThanOrEqual(1)
    expect(autopilot.running(PROJECT)).toBe(false)
    expect(autopilot.claim(PROJECT)).toBe('none')
    expect(autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason, message: null })
    expect(autopilot.state(PROJECT).cutOff).toBeUndefined()
    expect(h.orchestrators.liveSession(PROJECT)?.unattended ?? false).toBe(false)
    const { autopilot: later, state } = await startApp(h)
    await settled()
    expect(state.cutOff).toBeUndefined()
    expect(later.running(PROJECT)).toBe(false)
    expect(ofKind(h, 'run-continued')).toHaveLength(1)
    expect(ofKind(h, 'run-stopped')).toHaveLength(1)
    expect(waveCommands(h)).toHaveLength(1)
    expect(h.messages()).toHaveLength(texts)
  }

  for (const [end, reason] of [
    ['stop', 'user-stop'],
    ['forceStop', 'user-force-stop'],
  ] as const) {
    for (const at of ['give-back', 'the line is late', 'the line is written'] as const) {
      it(`${end}, the refusal at: ${at} — the Run ends with ${reason}, and the next start of worfy starts nothing`, async () => {
        const { h, next, continued, go } = await refusedAt(at)
        const click = next[end](PROJECT)
        await settled()
        go()
        expect(await click).toMatchObject({ status: 'stopped', reason })
        expect(await continued).toMatchObject({ status: 'stopped', reason })
        // No Wave went after the restart: the Tickets of the cut-off one go to the next Run a person starts. The state
        // says it for this app, the journal's line for the one after a restart (nextRunTakes at the end).
        expect(next.state(PROJECT).resumable).toEqual([1, 2])
        expect(ofKind(h, 'run-stopped')).toMatchObject([{ tickets: ['01', '02'] }])
        // The refusal is in the journal only when its line was on its way before the click.
        expect(ofKind(h, 'continue-refused')).toHaveLength(at === 'give-back' ? 0 : 1)
        if (at !== 'the line is late') expect(h.kinds(1).at(-1)).toBe('run-stopped')
        await overForGood(h, next, reason)
        await nextRunTakes(h, ['01', '02'])
      })
    }

    it(`${end}, then a start in the same app: the next Run takes the Tickets of the cut-off Wave`, async () => {
      const { h, next, continued, go } = await refusedAt('give-back')
      const click = next[end](PROJECT)
      go()
      await Promise.all([click, continued])
      await nextRunTakes(h, ['01', '02'])
    })

    it(`${end}, then a crash before the refusal is over: the click is in the journal already, and the next start starts nothing`, async () => {
      const { h, next, continued, go } = await refusedAt('give-back')
      const click = next[end](PROJECT)
      await settled()
      const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
      const text = readFileSync(file, 'utf8')
      go()
      await Promise.all([click, continued])
      writeFileSync(file, text)
      await overForGood(h, next, reason)
      await nextRunTakes(h, ['01', '02'])
    })

    it(`${end} while the checks after the wait for the Orchestrator run, which then refuse: the Run ends as one that waited`, async () => {
      const h = faultRun(CLAIMED)
      await inWave1(h)
      await leave(h)
      const step = gate()
      const next = h.restartApp()
      h.setMarks('none')
      vi.spyOn(h.orchestrators, 'busy').mockReturnValueOnce({ turn: true, queued: 0, tasks: [] })
      const checks = next as unknown as { startChecks(): Promise<never> }
      vi.spyOn(checks, 'startChecks').mockImplementationOnce(async () => {
        await step.hold()
        throw new Error(REFUSED)
      })
      expect(await next.continueCutOff(PROJECT)).toMatchObject({ waitingFor: 'orchestrator' })
      await until(step.reached, 'the checks')
      const click = next[end](PROJECT)
      step.go()
      expect(await click).toMatchObject({ status: 'stopped', reason: 'start-cancelled' })
      expect(ofKind(h, 'continue-refused')).toEqual([])
      expect(next.state(PROJECT).resumable).toEqual([1, 2])
      await overForGood(h, next, 'start-cancelled')
      await nextRunTakes(h, ['01', '02'])
    })
  }

  it('a Stop during the refusal, a Ticket of the cut-off Wave with an external call without a result: it stays marked and out of the next Run', async () => {
    const { h, next, continued, go } = await refusedAt('give-back', implementerOf01Holds)
    const click = next.stop(PROJECT)
    go()
    await Promise.all([click, continued])
    expect(next.state(PROJECT)).toMatchObject({ resumable: [2], unknownSideEffects: [{ epic: EPIC, ticket: 1, actions: ['gh pr merge 41'] }] })
    await overForGood(h, next, 'user-stop')
    await nextRunTakes(h, ['02'])
  })

  it('a Stop, then a Force stop during the refusal: one run-stopped, of the first click', async () => {
    const { h, next, continued, go } = await refusedAt('give-back')
    const clicks = [next.stop(PROJECT), next.forceStop(PROJECT)]
    await settled()
    go()
    await Promise.all([...clicks, continued])
    await overForGood(h, next, 'user-stop')
  })

  it('a Stop during the refusal, then the quit: the quit waits for the end of the Run and adds no line', async () => {
    const { h, next, continued, go } = await refusedAt('give-back')
    const click = next.stop(PROJECT)
    next.suspendAll()
    const quit = next.recordQuit('quit')
    go()
    await Promise.all([click, continued, quit])
    expect(h.kinds(1).slice(-2)).toEqual(['run-continued', 'run-stopped'])
    await overForGood(h, next, 'user-stop')
  })

  it('no click: the refused Run stays cut off with the reason, Resume goes, and Discard ends it', async () => {
    for (const decide of ['resumeCutOff', 'discardCutOff'] as const) {
      const { h, next, continued, go } = await refusedAt('give-back')
      go()
      expect(await continued).toMatchObject({ status: 'stopped', reason: null, cutOff: { after: 'quit' }, message: REFUSED })
      expect(next.claim(PROJECT)).toBe('cut-off')
      expect(h.kinds(1).at(-1)).toBe('continue-refused')
      expect(ofKind(h, 'run-stopped')).toEqual([])
      if (decide === 'discardCutOff') expect(await next.discardCutOff(PROJECT)).toMatchObject({ status: 'stopped', reason: 'discarded' })
      else {
        expect(await next.resumeCutOff(PROJECT)).toMatchObject({ status: 'running' })
        await waveSent(h, 2)
        await next.forceStop(PROJECT)
      }
    }
  })
})

describe('a continued Run stopped before it sent a Wave (worfy-polish ticket 323)', () => {
  /** The app starts again after Wave 1 was cut off, and the continued Run waits: for its busy Orchestrator, or for the budget. */
  async function waiting(wait: 'orchestrator' | 'budget'): Promise<{ h: FaultRun; next: Autopilot; free: () => void }> {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    if (wait === 'budget') {
      const until = new Date(h.clock.now + HOUR).toISOString()
      rewriteEnd(h, ({ run, project, epic, at }) =>
        [
          { kind: 'budget-stop', cause: 'daily-share', share: 1, used: 1, need: 1, until, text: 'x' },
          { kind: 'waiting-until', until },
          { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null },
        ]
          .map((fields) => formatJournalLine({ at, run, project, epic, ...fields } as JournalEvent))
          .join(''),
      )
    }
    const next = h.restartApp()
    h.setMarks('none')
    const busy = wait === 'orchestrator' ? vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] }) : null
    await next.continueCutOff(PROJECT)
    if (busy !== null) expect(next.state(PROJECT)).toMatchObject({ waitingFor: 'orchestrator' })
    else await until(() => next.state(PROJECT).status === 'waiting', 'the wait after the start')
    return { h, next, free: () => busy?.mockRestore() }
  }

  for (const [wait, reason] of [
    ['orchestrator', 'start-cancelled'],
    ['budget', 'user-stop'],
  ] as const) {
    for (const where of ['the same app', 'the next start of worfy'] as const) {
      it(`a Stop while it waits for the ${wait}, then a start in ${where}: the next Run takes the Tickets of the cut-off Wave`, async () => {
        const { h, next, free } = await waiting(wait)
        expect(await next.stop(PROJECT)).toMatchObject({ status: 'stopped', reason, resumable: [1, 2] })
        free()
        expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason, tickets: ['01', '02'] }])
        if (where === 'the next start of worfy') await startApp(h)
        await nextRunTakes(h, ['01', '02'])
      })
    }
  }

  it('a crash between the line of its Stop and its end: the next start ends it with those Tickets', async () => {
    const { h, next } = await waiting('budget')
    await next.stop(PROJECT)
    const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
    const lines = readFileSync(file, 'utf8').split('\n')
    const stopping = lines.findIndex((each) => each.includes('"kind":"run-stopping"'))
    expect(stopping).toBeGreaterThan(0)
    writeFileSync(file, `${lines.slice(0, stopping + 1).join('\n')}\n`)
    const { state } = await startApp(h)
    expect(state).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1, 2] })
    await nextRunTakes(h, ['01', '02'])
  })

  it('its Tickets done while worfy was closed and a blocked one left: run-stopped names that one, and the next Run is given none', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    h.setStatus(1, 'done')
    h.setStatus(2, 'done')
    h.setStatus(3, 'blocked — waits for the agent of another Epic')
    const { autopilot } = await startApp(h)
    await until(() => ofKind(h, 'run-stopped').length === 1, 'the end of the continued Run')
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'blocked-tickets', tickets: ['03'] }])
    expect(ofKind(h, 'wave-started')).toHaveLength(1)
    expect(autopilot.state(PROJECT).resumable).toEqual([])
    expect(runCheckpoint(h.journal(1))?.resumable).toEqual([])
  })

  it('a Stop once it has sent a Wave leaves that Wave to a person, as any graceful Stop', async () => {
    const h = faultRun(CLAIMED)
    await inWave1(h)
    await leave(h)
    const { autopilot } = await startApp(h)
    await waveSent(h, 2)
    void autopilot.stop(PROJECT)
    await until(() => ofKind(h, 'run-stopping').length === 1, 'the Stop')
    await leave(h)
    const [stopped] = ofKind(h, 'run-stopped')
    expect(stopped).toMatchObject({ reason: 'user-stop' })
    expect(stopped!.tickets).toBeUndefined()
    expect(autopilot.state(PROJECT).resumable).toEqual([])
    expect(runCheckpoint(h.journal(1))?.resumable).toEqual([])
  })
})

describe('a Run a restart cut off before its first Wave, given the Tickets of a Force stop (worfy-polish ticket 333)', () => {
  /** The Orchestrator is busy until `free`: a Run that starts or goes on waits for it before its Wave. */
  function busy(h: FaultRun): { free: () => void } {
    const spy = vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] })
    return { free: () => spy.mockRestore() }
  }

  /** A Force stop interrupted Wave 1 with 01 and 02; the next Run, of `epic`, waits for the Orchestrator, and the app goes away. */
  async function cutOffBeforeItsWave(how: Departure, options: { epic?: string; tickets?: number[]; before?: (h: FaultRun) => Promise<void> | void } = {}): Promise<FaultRun> {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h)
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ resumable: [1, 2] })
    h.setMarks('none')
    await options.before?.(h)
    const { free } = busy(h)
    expect(await h.autopilot.start(PROJECT, options.epic ?? EPIC, options.tickets === undefined ? {} : { tickets: options.tickets })).toMatchObject({ waitingFor: 'orchestrator' })
    await leave(h, how === 'crash' ? 'quit' : how)
    if (how === 'crash') withoutLast(h, 2)
    free()
    return h
  }

  /** The journal of Run `n` without its last line, the quit's: the app was killed. */
  function withoutLast(h: FaultRun, n: number): void {
    const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(n)[0]!.run))
    const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '')
    expect((JSON.parse(lines.pop()!) as JournalEvent).kind).toBe('run-suspended')
    writeFileSync(file, `${lines.join('\n')}\n`)
  }

  const waveOrEnd = (h: FaultRun, n: number): Promise<void> => until(() => h.journals().length === n && (h.kinds(n).includes('wave-started') || h.kinds(n).includes('run-stopped')), `Run ${n} to send its Wave or to stop`)

  for (const how of ['quit', 'update', 'crash'] as const) {
    it(`${how}: the continued Run takes them into its first Wave, once`, async () => {
      const h = await cutOffBeforeItsWave(how)
      const { autopilot } = await startApp(h)
      await waveOrEnd(h, 2)
      expect(h.kinds(2)).toContain('run-continued')
      expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
      // The next restart cuts that Wave off: 01, done meanwhile, is not given again.
      h.setStatus(1, 'done')
      await until(() => ofKind(h, 'ticket-status', 2).some((event) => event.ticket === '01' && event.state === 'done'), 'the done of 01')
      await leave(h)
      expect(autopilot.running(PROJECT)).toBe(false)
      const { autopilot: later } = await startApp(h)
      await until(() => ofKind(h, 'wave-started', 2).length === 2, 'the Wave after the second restart')
      expect(ofKind(h, 'wave-started', 2)[1]).toMatchObject({ wave: 2, tickets: ['02'] })
      await later.forceStop(PROJECT)
    })
  }

  it('cut off twice before its Wave: it still takes them', async () => {
    const h = await cutOffBeforeItsWave('quit')
    const { free } = busy(h)
    const { state } = await startApp(h)
    expect(state).toMatchObject({ waitingFor: 'orchestrator' })
    await leave(h)
    free()
    const { autopilot } = await startApp(h)
    await waveOrEnd(h, 2)
    expect(ofKind(h, 'run-continued', 2)).toHaveLength(2)
    expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await autopilot.forceStop(PROJECT)
  })

  for (const where of ['the same app', 'the next start of worfy'] as const) {
    for (const end of ['stop', 'discardCutOff'] as const) {
      it(`${end} before its Wave, then a start in ${where}: the next Run takes them`, async () => {
        const h = await cutOffBeforeItsWave('quit')
        const { free } = busy(h)
        if (end === 'stop') await startApp(h)
        else {
          // Older than an hour: it waits for a person.
          h.restartApp()
          vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() + 2 * HOUR)
          expect(await h.autopilot.continueCutOff(PROJECT)).toMatchObject({ cutOff: { after: 'quit' } })
        }
        expect(await h.autopilot[end](PROJECT)).toMatchObject({ status: 'stopped', resumable: [1, 2] })
        free()
        // No Wave of its own was cut off: a Stop names no Tickets, as in a Run no restart overtook.
        if (end === 'stop') expect(ofKind(h, 'run-stopped', 2)[0]!.tickets).toBeUndefined()
        if (where === 'the next start of worfy') await startApp(h)
        expect(await h.start()).toEqual({ refusal: null })
        await waveOrEnd(h, 3)
        expect(ofKind(h, 'wave-started', 3)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
        await h.autopilot.forceStop(PROJECT)
      })
    }
  }

  it('a Ticket marked for Unknown side effects stays with the person', async () => {
    const h = await cutOffBeforeItsWave('quit', {
      before: async (each) => (await reopenRun(each.journal(1)[0]!.run, { env: { WORFY_DATA_DIR: each.dataRoot } })).append({ kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] }, EPIC),
    })
    const { autopilot } = await startApp(h)
    await waveOrEnd(h, 2)
    expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ wave: 1, tickets: ['02'] }])
    expect(await autopilot.forceStop(PROJECT)).toMatchObject({ resumable: [2], unknownSideEffects: [{ epic: EPIC, ticket: 1 }] })
  })

  it('a Run over named Tickets takes only those it names, and leaves the others to the Run after it', async () => {
    const h = await cutOffBeforeItsWave('quit', { tickets: [1] })
    const { autopilot } = await startApp(h)
    await waveOrEnd(h, 2)
    expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ wave: 1, tickets: ['01'] }])
    // The state in this app and the journals for the next one say the same.
    expect(await autopilot.forceStop(PROJECT)).toMatchObject({ resumable: [1, 2] })
    expect(leftOvers([h.journal(1), h.journal(2)])[0]).toMatchObject({ epic: EPIC, resumable: ['01', '02'] })
  })

  it('a Run of another Epic takes none of them, though it has a claimed Ticket of the same number', async () => {
    const h = await cutOffBeforeItsWave('quit', { epic: EPIC_B })
    const file = join(h.repo, '.scratch', EPIC_B, 'issues', '01-ticket-1.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace('Status: open', 'Status: claimed — 2026-11-05'))
    const { autopilot } = await startApp(h)
    await waveOrEnd(h, 2)
    expect(ofKind(h, 'wave-started', 2)).toEqual([])
    expect(ofKind(h, 'run-stopped', 2)).toMatchObject([{ epic: EPIC_B, reason: 'no-ready-wave' }])
    expect(autopilot.state(PROJECT).resumable).toEqual([])
  })
})

describe('the edits of the queue a restart overtook (worfy-polish ticket 315)', () => {
  for (const how of ['quit', 'crash'] as const) {
    it(`Remove during the Wave, then ${how}: the Epic is out of the queue after the start`, async () => {
      const h = faultRun({ ...CLAIMED, secondEpic: true })
      await inWave1(h, [EPIC, EPIC_B])
      await h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
      await depart(h, how)
      const { autopilot } = await startApp(h)
      await waveSent(h, 2)
      expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
      // After a crash the claims the Run has its Tickets by are said once more (worfy-polish ticket 511).
      const after = h.kinds(1).slice(h.kinds(1).indexOf('run-continued')).filter((kind) => kind !== 'ticket-status')
      expect(after).toEqual(['run-continued', 'queue-changed', 'epic-finished', 'wave-started'])
      expect(ofKind(h, 'queue-changed')).toMatchObject([{ removed: [EPIC_B] }])
      expect(ofKind(h, 'epic-finished')).toMatchObject([{ epic: EPIC_B, outcome: 'removed' }])
      await autopilot.forceStop(PROJECT)
      expect(checkRecovery(h.recovery({ stop: 'user-force-stop', ...(how === 'crash' ? {} : { suspended: how }), continued: how, waves: 2 }))).toEqual([])
    })

    it(`Add during the Wave, then ${how}: the Epic is at the end of the queue after the start`, async () => {
      const h = faultRun({ ...CLAIMED, secondEpic: true })
      await inWave1(h)
      await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
      await depart(h, how)
      const { autopilot } = await startApp(h)
      await waveSent(h, 2)
      expect(autopilot.state(PROJECT).queue).toEqual([
        { epic: EPIC, status: 'running' },
        { epic: EPIC_B, status: 'next' },
      ])
      expect(ofKind(h, 'queue-changed')).toMatchObject([{ added: [EPIC_B] }])
      await autopilot.forceStop(PROJECT)
    })
  }

  it('a removal taken back before the restart leaves the Epic in the queue (worfy-polish ticket 570)', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h, [EPIC, EPIC_B])
    await h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
    await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
    await depart(h, 'crash')
    const { autopilot } = await startApp(h)
    await waveSent(h, 2)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC, EPIC_B])
    expect(h.kinds(1)).not.toContain('queue-changed')
    await autopilot.forceStop(PROJECT)
  })

  it('an edit taken back before the restart does not come back', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h)
    await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
    await h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
    await depart(h, 'crash')
    const { autopilot } = await startApp(h)
    await waveSent(h, 2)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
    expect(h.kinds(1)).not.toContain('queue-changed')
    await autopilot.forceStop(PROJECT)
  })

  it('an edit made at the end of a Wave is made once: the restart after it changes nothing more', async () => {
    const h = faultRun({ scripts: ['autopilot-waves', UNTIL_INTERRUPT], secondEpic: true, processes: 'exit-at-once' })
    // Wave 1 takes 01 and 02 and is done; Wave 2 with 03 runs until the quit.
    let removed: Promise<unknown> | null = null
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt') removed ??= h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
    })
    expect(await h.start([EPIC, EPIC_B])).toEqual({ refusal: null })
    await waveSent(h, 2)
    await removed
    expect(ofKind(h, 'queue-changed')).toHaveLength(1)
    await leave(h)
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'stopped' || ofKind(h, 'wave-started').length === 3, 'the continued Run')
    expect(ofKind(h, 'queue-changed')).toHaveLength(1)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
    await autopilot.forceStop(PROJECT)
  })

  it('an Epic removed and added again between Waves is in the queue after the start', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h, [EPIC, EPIC_B])
    await leave(h)
    const journal = await reopenRun(h.journal(1)[0]!.run, { env: { WORFY_DATA_DIR: h.dataRoot } })
    await journal.append({ kind: 'queue-changed', removed: [EPIC_B] })
    await journal.append({ kind: 'epic-finished', outcome: 'removed' }, EPIC_B)
    await journal.append({ kind: 'queue-changed', added: [EPIC_B] })
    const { autopilot } = await startApp(h)
    await waveSent(h, 2)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC, EPIC_B])
    await autopilot.forceStop(PROJECT)
  })

  it('an added Epic gone from the Project at the start: the Run goes on without it, says so, and the next start does not name it again', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h)
    await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
    await leave(h)
    removeTestTree(join(h.repo, '.scratch', EPIC_B))
    const { autopilot, state } = await startApp(h)
    expect(state).toMatchObject({ status: 'running' })
    expect(state.message).toContain(`Epic ${EPIC_B}, added to the queue before the restart, was left out`)
    await waveSent(h, 2)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
    await leave(h)
    const again = await startApp(h)
    expect(again.state).toMatchObject({ status: 'running', message: null })
    await again.autopilot.forceStop(PROJECT)
  })

  it('an added Epic taken back while the continuation writes its first lines does not come back at the second restart', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h)
    await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
    await leave(h)
    const next = h.restartApp()
    h.setMarks('none')
    let taken: Promise<unknown> | null = null
    const unhear = onJournalLine((event) => {
      if (event.kind === 'run-continued') taken ??= next.editQueue(PROJECT, { remove: EPIC_B })
    })
    await next.continueCutOff(PROJECT)
    unhear()
    await taken
    await waveSent(h, 2)
    expect(queueOf(next.state(PROJECT))).toEqual([EPIC])
    await leave(h)
    const { autopilot } = await startApp(h)
    await waveSent(h, 3)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
    await autopilot.forceStop(PROJECT)
  })

  it('an added Epic that was left out is still named while the Run goes on with a wait', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h)
    await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
    await leave(h)
    const resumesAt = h.clock.now + HOUR
    rewriteEnd(h, ({ run, project, epic, at }) =>
      ['budget-stop', 'waiting-until', 'run-suspended']
        .map((kind) =>
          formatJournalLine(
            (kind === 'budget-stop'
              ? { at, run, project, epic, kind, cause: 'daily-share', share: 1, used: 1, need: 1, until: new Date(resumesAt).toISOString(), text: 'x' }
              : kind === 'waiting-until'
                ? { at, run, project, epic, kind, until: new Date(resumesAt).toISOString() }
                : { at, run, project, epic, kind, cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null }) as JournalEvent,
          ),
        )
        .join(''),
    )
    removeTestTree(join(h.repo, '.scratch', EPIC_B))
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    expect(autopilot.state(PROJECT).message).toMatch(new RegExp(`^Epic ${EPIC_B}, added to the queue before the restart, was left out: .*\\. The wait the restart cut off goes on: `, 'u'))
    h.clock.advanceTo(resumesAt)
    await waveSent(h, 2)
    expect(autopilot.state(PROJECT).message).not.toContain('The wait the restart cut off')
    await autopilot.forceStop(PROJECT)
  })

  it('a removed Epic gone from the Project at the start does not hold the Run', async () => {
    const h = faultRun({ ...CLAIMED, secondEpic: true })
    await inWave1(h, [EPIC, EPIC_B])
    await h.autopilot.editQueue(PROJECT, { remove: EPIC_B })
    await leave(h)
    removeTestTree(join(h.repo, '.scratch', EPIC_B))
    const { autopilot, state } = await startApp(h)
    expect(state).toMatchObject({ status: 'running' })
    await waveSent(h, 2)
    expect(queueOf(autopilot.state(PROJECT))).toEqual([EPIC])
    await autopilot.forceStop(PROJECT)
  })
})

describe('a far wait for the Limits a restart overtook (worfy-polish ticket 315)', () => {
  /** A Run with Auto-continue whose Wave 1 the 7-day window refused, 73 h away: its keep-awake calls and its switch. */
  async function farWait(): Promise<{ h: FaultRun; awake: string[]; autoContinue: (on: boolean) => void; resumesAt: number }> {
    const h = faultRun({ scripts: ['autopilot-limits-weekly', UNTIL_INTERRUPT], marks: 'claimed', autoContinue: true, secondEpic: true })
    const awake: string[] = []
    const listeners = new Set<() => void>()
    let on = true
    const deps = depsOf(h)
    deps.keepAwake = () => ({ start: () => void awake.push('start'), stop: () => void awake.push('stop') })
    deps.retry = {
      ...deps.retry!,
      enabled: () => on,
      observe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'waiting' && awake.at(-1) === 'stop', 'the far wait, the Mac let to sleep')
    const resumesAt = h.state().resumesAt!
    expect(resumesAt - h.clock.now).toBeGreaterThan(24 * HOUR)
    const autoContinue = (value: boolean): void => {
      on = value
      for (const listener of listeners) listener()
    }
    return { h, awake, autoContinue, resumesAt }
  }

  for (const how of ['quit', 'crash'] as const) {
    it(`${how}: after the start the Mac may sleep until 24 h before the reset, and the Run then goes on`, async () => {
      const { h, awake, resumesAt } = await farWait()
      await depart(h, how)
      awake.length = 0
      const { autopilot } = await startApp(h)
      await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
      expect(autopilot.state(PROJECT)).toMatchObject({ waitingFor: 'limits', limitsWindow: 'seven_day', resumesAt })
      await until(() => awake.at(-1) === 'stop', 'keep-awake to be let go')
      expect(autopilot.continueWait(PROJECT)).toEqual({ kind: 'limits', window: 'seven_day', until: resumesAt })

      h.clock.advanceTo(resumesAt - 24 * HOUR)
      await until(() => awake.at(-1) === 'start', 'keep-awake 24 h before the reset')
      expect(waveCommands(h)).toHaveLength(1)
      const texts = h.messages().length
      h.clock.advanceTo(resumesAt)
      await waveSent(h, 2)
      // The Wave's command in the new session, and no "continue" to a session that held no turn.
      expect(h.messages()).toHaveLength(texts + 1)
      expect(h.kinds(1).slice(-2)).toEqual(['resumed', 'wave-started'])
      await autopilot.forceStop(PROJECT)
    })
  }

  it('Auto-continue turned off during the wait after the start: the Run stops with limits-timeout, as without a restart', async () => {
    const { h, autoContinue } = await farWait()
    await leave(h)
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    autoContinue(false)
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the Run to stop')
    expect(autopilot.state(PROJECT)).toMatchObject({ reason: 'limits-timeout', message: 'Auto-continue was turned off while the run waited for a Limits reset more than 24 h away' })
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'limits-timeout' }])
    expect(waveCommands(h)).toHaveLength(1)
  })

  it('Auto-continue turned off while worfy was closed: the Run stops at the start', async () => {
    const { h, autoContinue } = await farWait()
    await leave(h)
    autoContinue(false)
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'stopped', 'the Run to stop')
    expect(ofKind(h, 'run-stopped')).toMatchObject([{ reason: 'limits-timeout' }])
  })

  it('a refusal that named no window: the window the plan found is still named after the start', async () => {
    const { h } = await farWait()
    await leave(h)
    // The refusal as an error text alone gives it.
    const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(1)[0]!.run))
    expect(ofKind(h, 'waiting-until')).toMatchObject([{ window: 'seven_day' }])
    writeFileSync(file, readFileSync(file, 'utf8').replace(/("kind":"limits-hit".*?"window":)"seven_day"/u, '$1null'))
    expect(ofKind(h, 'limits-hit')).toMatchObject([{ window: null }])
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    expect(autopilot.state(PROJECT)).toMatchObject({ waitingFor: 'limits', limitsWindow: 'seven_day' })
    await autopilot.forceStop(PROJECT)
  })

  it('the 7-day window was reset early while worfy was closed: the Run goes on at once; refused still, it waits', async () => {
    const { h } = await farWait()
    await leave(h)
    let free = false
    const { limits } = depsOf(h)
    const refusedAt = h.clock.now
    const state = limits!.state
    depsOf(h).limits = { ...limits!, state: (projectId) => (free ? { windows: { seven_day: { utilization: 0.1, resetsAt: null, status: null, receivedAt: refusedAt + 1_000, source: 'usage' } } } : state(projectId)) }
    const first = await startApp(h)
    await until(() => first.autopilot.state(PROJECT).status === 'waiting', 'the wait after the first start')
    h.clock.advance(60_000)
    await settled()
    expect(first.autopilot.state(PROJECT).status).toBe('waiting')
    await leave(h)
    free = true
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the second start')
    h.clock.advance(60_000)
    await waveSent(h, 2)
    await autopilot.forceStop(PROJECT)
  })

  it('a second restart during the wait: it stays far', async () => {
    const { h, awake, resumesAt } = await farWait()
    await leave(h)
    const second = await startApp(h)
    await until(() => second.autopilot.state(PROJECT).status === 'waiting', 'the wait after the first start')
    await leave(h)
    awake.length = 0
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting' && awake.at(-1) === 'stop', 'the far wait after the second start')
    expect(autopilot.state(PROJECT)).toMatchObject({ resumesAt })
    await autopilot.forceStop(PROJECT)
  })

  it('a Stop and an edit of the queue during the wait after the start are made at once', async () => {
    const { h } = await farWait()
    await leave(h)
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
    expect(queueOf(await autopilot.editQueue(PROJECT, { add: EPIC_B }))).toEqual([EPIC, EPIC_B])
    expect(h.kinds(1).at(-1)).toBe('queue-changed')
    expect(await autopilot.stop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
  })

  it("a person's turn during the wait, interrupted: the wait goes on, the Mac may sleep again, and the Wave goes at the reset", async () => {
    const { h, awake, resumesAt } = await farWait()
    await leave(h)
    const { autopilot } = await startApp(h)
    await until(() => autopilot.state(PROJECT).status === 'waiting' && awake.at(-1) === 'stop', 'the far wait after the start')
    const session = h.orchestrators.liveSession(PROJECT)!
    session.send('What is left?')
    await until(() => h.messages().at(-1) === 'What is left?' && awake.at(-1) === 'start', "the person's turn, with keep-awake")
    await session.interrupt()
    await until(() => session.state === 'idle' && awake.at(-1) === 'stop', 'the end of the turn')
    expect(autopilot.state(PROJECT)).toMatchObject({ status: 'waiting', waitingFor: 'limits', resumesAt })
    h.clock.advanceTo(resumesAt)
    await waveSent(h, 2)
    await autopilot.forceStop(PROJECT)
  })
})

describe('a wait after a passing 429 a restart overtook (worfy-polish ticket 419)', () => {
  /** A turn refused with `text`, after a `rejected` of the 5-hour window with `event`. */
  const refusedTurn = (text: string, event: boolean): Record<string, unknown>[] => [
    { fake: 'wait_message' },
    init,
    ...(event ? [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: LIMITS_RESET_MS / 1000 }, uuid: '00000000-0000-4000-8000-000000000d06', session_id: '{{session}}' }] : []),
    { ...success, is_error: true, result: text, terminal_reason: 'api_error' },
  ]
  const PASSING = 'API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited'

  for (const how of ['quit', 'crash'] as const) {
    it(`${how}: after the start the Run waits on until the same time, still for the API and not for the window that refused before, and then goes on`, async () => {
      // The Limits refuse the Wave first; the continuation meets the 429.
      const h = faultRun({ scripts: [[...refusedTurn("You've hit your limit", true), ...refusedTurn(PASSING, false)], UNTIL_INTERRUPT], marks: 'claimed' })
      expect(await h.start()).toEqual({ refusal: null })
      await until(() => h.state().status === 'waiting', 'the wait for the Limits')
      h.clock.advanceTo(h.state().resumesAt!)
      await until(() => h.state().rateLimited === true, 'the wait after the 429')
      const resumesAt = h.state().resumesAt!
      await depart(h, how)

      // A version before the ticket drops the keys it does not know: it waits until the same time, as for the Limits.
      const older = h.journal(1).map((event) => (event.kind === 'waiting-until' ? { ...event, cause: undefined, message: undefined } : event))
      expect(runCheckpoint(older)?.waiting).toMatchObject({ kind: 'limits', until: new Date(resumesAt).toISOString() })
      expect(runCheckpoint(h.journal(1))?.waiting).toEqual({ kind: 'limits', until: new Date(resumesAt).toISOString(), rateLimited: true })

      const { autopilot } = await startApp(h)
      await until(() => autopilot.state(PROJECT).status === 'waiting', 'the wait after the start')
      expect(autopilot.state(PROJECT)).toMatchObject({ waitingFor: 'limits', rateLimited: true, limitsWindow: null, resumesAt })
      h.clock.advanceTo(resumesAt)
      await waveSent(h, 2)
      expect(h.kinds(1).slice(-2)).toEqual(['resumed', 'wave-started'])
      await autopilot.forceStop(PROJECT)
    })
  }
})

it('the journal with an edit waiting reads the same in the version before: the line is skipped, every other one reads', async () => {
  const h = faultRun({ ...CLAIMED, secondEpic: true })
  await inWave1(h)
  await h.autopilot.editQueue(PROJECT, { add: EPIC_B })
  await leave(h)
  const edited = ofKind(h, 'queue-edited')
  expect(edited).toMatchObject([{ add: [EPIC_B], remove: [] }])
  // The version before knows no `queue-edited` and drops the line (parseJournal): the checkpoint is as without the edit.
  const before = runCheckpoint(h.journal(1).filter((event) => event.kind !== 'queue-edited'))
  expect(before).toMatchObject({ epics: [EPIC], cutOff: { after: 'quit' }, inWork: ['01', '02'] })
})
