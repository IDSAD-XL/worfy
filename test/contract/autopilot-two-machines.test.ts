// Two machines press on one Project's Autopilot at once (worfy-polish ticket 495): a start or a Resume waits for the
// Orchestrator to open, and meanwhile the other machine presses «Checked, include» or starts another Epic. The answer
// reaches the Run that starts, and a refusal names the Epic that starts. On faultRun() (autopilot-faults-setup.ts).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Autopilot, AutopilotDeps } from '../../src/main/autopilot/run'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { EPIC, faultRun, PROJECT, until, type FaultRun, type FaultScript } from './autopilot-faults-setup'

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
const UNTIL_INTERRUPT: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut]

const MARK = { epic: EPIC, ticket: 1, actions: ['git push origin demo/01'] }
const waves = (h: FaultRun): string[] => h.messages().flatMap((text) => text.split('\n').filter((line) => /^\s*\/(?:worfy:)?epic-wave\b/u.test(line)))
const depsOf = (autopilot: Autopilot): AutopilotDeps => (autopilot as unknown as { deps: AutopilotDeps }).deps

/** A Run cut off by a quit in Wave 1, whose implementer of Ticket 01 held `git push` without a result; worfy started again. */
async function cutOffWithHeldPush(): Promise<FaultRun> {
  const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once' })
  expect(await h.start()).toEqual({ refusal: null })
  await until(() => waves(h).length === 1 && h.journal(1).filter((event) => event.kind === 'ticket-status' && event.state === 'claimed').length === 2, 'Wave 1')
  h.autopilot.suspendAll()
  await h.autopilot.recordKilled()
  await h.registry.haltAll(100)
  await h.autopilot.recordQuit('quit')
  const session = (h.journal(1).find((event) => event.kind === 'wave-started') as Extract<JournalEvent, { kind: 'wave-started' }>).session!
  writeFileSync(join(h.transcripts, `${session}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: session, timestamp: '2026-11-18T09:59:00.000Z', message: { role: 'user', content: waves(h)[0] } })}\n`)
  mkdirSync(join(h.transcripts, session, 'subagents'), { recursive: true })
  const implementer = [
    { type: 'user', isSidechain: true, agentId: 'impl01', sessionId: session, timestamp: '2026-11-18T10:00:00.000Z', message: { role: 'user', content: `Implement the ticket .scratch/${EPIC}/issues/01-ticket-1.md` } },
    { type: 'assistant', isSidechain: true, agentId: 'impl01', sessionId: session, timestamp: '2026-11-18T10:20:00.000Z', message: { id: 'm-1', role: 'assistant', content: [{ type: 'tool_use', id: 't-held', name: 'Bash', input: { command: 'git push origin demo/01', description: 'Push' } }] } },
  ]
  appendFileSync(join(h.transcripts, session, 'subagents', 'agent-impl01.jsonl'), implementer.map((line) => JSON.stringify(line)).join('\n') + '\n')
  h.restartApp()
  h.setMarks('none')
  return h
}

/** The same Run, continued and then stopped: Ticket 01 is left to a person with its mark, 02 is resumable. */
async function stoppedWithMark(): Promise<FaultRun> {
  const h = await cutOffWithHeldPush()
  await h.autopilot.continueCutOff(PROJECT)
  await until(() => waves(h).length === 2 && h.kinds(1).at(-1) === 'wave-started', 'the Wave of the continued Run')
  await h.autopilot.forceStop(PROJECT)
  expect(h.state()).toMatchObject({ resumable: [2], unknownSideEffects: [MARK] })
  return h
}

/** A call of the test's Autopilot that waits: `asked` once it began, and it goes on at `open()`. */
interface Held {
  asked: () => boolean
  open: () => void
}

/** The next opening of the Orchestrator for a Run waits for the test. */
function slowOrchestrator(h: FaultRun): Held {
  let open = (): void => undefined
  let asked = false
  const gate = new Promise<void>((done) => (open = done))
  const real = h.orchestrators.setUnattended.bind(h.orchestrators)
  vi.spyOn(h.orchestrators, 'setUnattended').mockImplementation(async (...args: Parameters<typeof real>) => {
    if (args[1]) {
      asked = true
      await gate
    }
    return real(...args)
  })
  return { asked: () => asked, open: () => open() }
}

/** Another Epic of the Project, with its Ticket 01 claimed and 02 open. */
function addEpic(h: FaultRun, epic: string): void {
  const folder = join(h.repo, '.scratch', epic)
  mkdirSync(join(folder, 'issues'), { recursive: true })
  writeFileSync(join(folder, 'spec.md'), `# ${epic}\n`)
  for (const num of ['01', '02']) writeFileSync(join(folder, 'issues', `${num}-bill.md`), `# ${num} — Bill\n\nType: task\nStatus: ${num === '01' ? 'claimed' : 'open'}\nBlocked by: —\n`)
}

const wavesStarted = (h: FaultRun, n: number): JournalEvent[] => h.journal(n).filter((event) => event.kind === 'wave-started')

describe('«Checked, include» while a start of another machine is under way (worfy-polish ticket 495)', () => {
  it.each([
    ['', false],
    // The new Run has read the claim before (worfy-polish ticket 511).
    [', also when the person claimed it anew right before', true],
  ])('the Orchestrator is opening: the new Run has no mark and takes the Ticket in its Wave%s', async (_what, anew) => {
    const h = await stoppedWithMark()
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, EPIC)
    await until(slow.asked, 'the Orchestrator to be asked for')
    if (anew) {
      const file = join(h.repo, '.scratch', EPIC, 'issues', '01-ticket-1.md')
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^Status: .*$/mu, 'Status: claimed 2026-11-05T10:30Z'))
    }
    const included = await h.autopilot.includeChecked(PROJECT, EPIC, 1)
    expect(included.unknownSideEffects).toBeUndefined()
    slow.open()
    expect((await starting).unknownSideEffects).toBeUndefined()
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
    expect(h.state()).toMatchObject({ resumable: [1, 2] })
    expect(h.state().unknownSideEffects).toBeUndefined()
  })

  it('the start is reading what the Run before left: the same', async () => {
    const h = await stoppedWithMark()
    const deps = depsOf(h.autopilot)
    const read = deps.pastRuns!
    let open = (): void => undefined
    let asked = false
    const gate = new Promise<void>((done) => (open = done))
    // The journals as they were before the press, given to the start after it.
    vi.spyOn(deps, 'pastRuns').mockImplementationOnce(async (projectId) => {
      const runs = await read(projectId)
      asked = true
      await gate
      return runs
    })
    const starting = h.autopilot.start(PROJECT, EPIC)
    await until(() => asked, 'the journals to be read')
    await h.autopilot.includeChecked(PROJECT, EPIC, 1)
    open()
    expect((await starting).unknownSideEffects).toBeUndefined()
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('after a restart of worfy, with the mark in the last state only: the same', async () => {
    const h = await stoppedWithMark()
    h.restartApp()
    expect(await h.autopilot.continueCutOff(PROJECT)).toMatchObject({ unknownSideEffects: [MARK] })
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, EPIC)
    await until(slow.asked, 'the Orchestrator to be asked for')
    await h.autopilot.includeChecked(PROJECT, EPIC, 1)
    slow.open()
    expect((await starting).unknownSideEffects).toBeUndefined()
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ wave: 1, tickets: ['01', '02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('pressed before the start, written after it: the Run that goes on by then has no mark, and the Ticket waits for its next Wave', async () => {
    const h = await stoppedWithMark()
    h.restartApp()
    await h.autopilot.continueCutOff(PROJECT)
    const deps = depsOf(h.autopilot)
    const reopen = deps.reopenJournal!
    let open = (): void => undefined
    const gate = new Promise<void>((done) => (open = done))
    vi.spyOn(deps, 'reopenJournal').mockImplementationOnce(async (run) => {
      await gate
      return reopen(run)
    })
    const including = h.autopilot.includeChecked(PROJECT, EPIC, 1)
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ wave: 1, tickets: ['02'] }])
    open()
    expect((await including).unknownSideEffects).toBeUndefined()
    await h.autopilot.forceStop(PROJECT)
    expect(h.state()).toMatchObject({ resumable: [1, 2] })
  })

  it('a start of another Epic takes no Ticket of this one', async () => {
    const h = await stoppedWithMark()
    addEpic(h, 'billing')
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, 'billing')
    await until(slow.asked, 'the Orchestrator to be asked for')
    expect((await h.autopilot.includeChecked(PROJECT, EPIC, 1)).unknownSideEffects).toBeUndefined()
    slow.open()
    await starting
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ epic: 'billing', tickets: ['02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('the Run before left a Ticket 01 of two Epics of its queue: the start of the second one keeps the mark of its own', async () => {
    const h = await stoppedWithMark()
    addEpic(h, 'billing')
    // The same Run as it would have gone on to billing, and was discarded there with a push of its Ticket 01 without a result.
    const journal = await depsOf(h.autopilot).reopenJournal!(h.state().run!)
    await journal.append({ kind: 'epic-started', index: 2, of: 2 }, 'billing')
    await journal.append({ kind: 'unknown-side-effects', ticket: '01', actions: ['git push origin billing/01'] }, 'billing')
    await journal.append({ kind: 'run-stopped', reason: 'discarded', tickets: ['01'] }, 'billing')
    const own = { epic: 'billing', ticket: 1, actions: ['git push origin billing/01'] }
    h.restartApp()
    expect(await h.autopilot.continueCutOff(PROJECT)).toMatchObject({ epic: 'billing', unknownSideEffects: [MARK, own] })
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, 'billing')
    await until(slow.asked, 'the Orchestrator to be asked for')
    expect((await h.autopilot.includeChecked(PROJECT, EPIC, 1)).unknownSideEffects).toEqual([own])
    slow.open()
    expect((await starting).unknownSideEffects).toEqual([own])
    await until(() => wavesStarted(h, 2).length === 1, 'the Wave of the new Run')
    expect(wavesStarted(h, 2)).toMatchObject([{ epic: 'billing', tickets: ['02'] }])
    await h.autopilot.forceStop(PROJECT)
  })

  it('Continue waits for the Orchestrator: the continued Run holds the mark itself, so it takes the Ticket in its next Wave', async () => {
    const h = await cutOffWithHeldPush()
    const slow = slowOrchestrator(h)
    const continuing = h.autopilot.continueCutOff(PROJECT)
    await until(slow.asked, 'the Orchestrator to be asked for')
    expect(h.state().unknownSideEffects).toEqual([MARK])
    expect((await h.autopilot.includeChecked(PROJECT, EPIC, 1)).unknownSideEffects).toBeUndefined()
    slow.open()
    expect((await continuing).unknownSideEffects).toBeUndefined()
    await until(() => wavesStarted(h, 1).length === 2, 'the Wave of the continued Run')
    expect(wavesStarted(h, 1).at(-1)).toMatchObject({ wave: 2, tickets: ['01', '02'] })
    await h.autopilot.forceStop(PROJECT)
  })
})

describe('a second start while one is under way names the Epic that starts (worfy-polish ticket 495)', () => {
  const refusalOf = (start: Promise<unknown>): Promise<string | null> => start.then(() => null, (error: Error) => error.message)

  it('no Run before it', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed' })
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, EPIC)
    await until(slow.asked, 'the Orchestrator to be asked for')
    const refusal = await refusalOf(h.autopilot.start(PROJECT, 'billing'))
    slow.open()
    await starting
    expect(refusal).toBe(`Autopilot is already running in this Project (Epic ${EPIC}): stop it first`)
    // Once it goes on, the same words.
    expect(await refusalOf(h.autopilot.start(PROJECT, 'billing'))).toBe(refusal)
    await h.autopilot.forceStop(PROJECT)
  })

  it('a stopped Run of another Epic before it is not named', async () => {
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'none', secondEpic: true })
    await h.autopilot.start(PROJECT, 'demo-b')
    await h.autopilot.forceStop(PROJECT)
    const slow = slowOrchestrator(h)
    const starting = h.autopilot.start(PROJECT, EPIC)
    await until(slow.asked, 'the Orchestrator to be asked for')
    const refusal = await refusalOf(h.autopilot.start(PROJECT, 'demo-b'))
    slow.open()
    await starting
    expect(refusal).toContain(`(Epic ${EPIC})`)
    await h.autopilot.forceStop(PROJECT)
  })

  it('a Run a restart cut off is being continued: a start and a second Resume both read its Epic', async () => {
    const h = await cutOffWithHeldPush()
    await h.autopilot.readCutOffs([PROJECT])
    const deps = depsOf(h.autopilot)
    const held = deps.heldTickets!
    let open = (): void => undefined
    let asked = false
    const gate = new Promise<void>((done) => (open = done))
    vi.spyOn(deps, 'heldTickets').mockImplementationOnce(async (each) => {
      asked = true
      await gate
      return held(each)
    })
    const resuming = h.autopilot.resumeCutOff(PROJECT)
    await until(() => asked, 'the calls of the cut-off Wave to be read')
    const second = await refusalOf(h.autopilot.resumeCutOff(PROJECT))
    const other = await refusalOf(h.autopilot.start(PROJECT, 'billing'))
    open()
    await resuming
    expect(second).toContain(`(Epic ${EPIC})`)
    expect(other).toContain(`(Epic ${EPIC})`)
    await h.autopilot.forceStop(PROJECT)
  })
})
