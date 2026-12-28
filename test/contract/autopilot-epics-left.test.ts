// What the Autopilot Runs of a Project leave is kept per Epic (worfy-polish ticket 535): a Run of Epic B, also one cancelled
// before it began, neither takes the Tickets and the marks of Unknown side effects a Run of Epic A left nor drops them, in
// one launch of worfy and over a restart between them. The next Run of A takes them, unless a person did something with a
// Ticket meanwhile (src/shared/autopilot/claims.ts). On faultRun() (autopilot-faults-setup.ts): the real Autopilot over the
// journals on the disk, the fake agent and a temporary git Project.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ESTIMATE_RUNS, openRun, reopenRun } from '../../src/main/autopilot/journal'
import { journalFileName, type JournalEvent } from '../../src/shared/autopilot/journal'
import { markedStaysOut } from '../autopilot-invariants'
import { EPIC, EPIC_B, faultRun, PROJECT, until, type FaultRun, type FaultRunOptions, type FaultScript } from './autopilot-faults-setup'

const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', slash_commands: ['epic-wave'], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000e01' }
const interrupted = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000e02' }
const cut = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000e03' }
/** Every turn runs until it is interrupted. */
const UNTIL_INTERRUPT: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, cut]
const OPTIONS: FaultRunOptions = { scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once', secondEpic: true }

const ofKind = <K extends JournalEvent['kind']>(h: FaultRun, kind: K, n: number): Extract<JournalEvent, { kind: K }>[] => h.journal(n).filter((event): event is Extract<JournalEvent, { kind: K }> => event.kind === kind)
const env = (h: FaultRun) => ({ env: { WORFY_DATA_DIR: h.dataRoot } })
const wave = (h: FaultRun, n: number): Promise<void> => until(() => h.journals().length === n && h.kinds(n).includes('wave-started'), `Run ${n} to send its Wave`)
const LEFT_ON_A = [{ epic: EPIC, tickets: [1, 2] }]
const ACTIONS = ['gh pr merge 41']

/** Run 1, of Epic A: a Force stop interrupts its Wave with 01 and 02 in work. */
async function runOfA(options: FaultRunOptions = {}): Promise<FaultRun> {
  const h = faultRun({ ...OPTIONS, ...options })
  expect(await h.start()).toEqual({ refusal: null })
  await until(() => ofKind(h, 'ticket-status', 1).filter((event) => event.state === 'claimed').length === 2, 'Wave 1 to claim its Tickets')
  expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ epic: EPIC, resumable: [1, 2] })
  h.setMarks('none')
  return h
}

/** Run 2, of Epic B: its Wave is sent, or it waits for the Orchestrator, which a person holds. */
async function startB(h: FaultRun, how: 'wave' | 'waits' = 'wave'): Promise<void> {
  if (how === 'waits') vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] })
  await h.autopilot.start(PROJECT, EPIC_B)
  if (how === 'waits') expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
  else await wave(h, 2)
}

/** worfy is closed and started again: nothing but the journals is left of the Runs. */
async function restart(h: FaultRun): Promise<void> {
  h.autopilot.suspendAll()
  await h.autopilot.recordKilled()
  await h.registry.haltAll(100)
  await h.autopilot.recordQuit('quit')
  h.restartApp()
  await h.autopilot.continueCutOff(PROJECT)
}

/** The next Run of Epic A: the Tickets of its first Wave. */
async function nextOfA(h: FaultRun, n = 3): Promise<readonly string[]> {
  vi.restoreAllMocks()
  expect(await h.start()).toEqual({ refusal: null })
  await wave(h, n)
  const tickets = ofKind(h, 'wave-started', n)[0]!.tickets
  await h.autopilot.forceStop(PROJECT)
  return tickets
}

describe('a Run of another Epic between two Runs of one (worfy-polish ticket 535)', () => {
  for (const where of ['the same launch', 'the next start of worfy'] as const) {
    it(`a Run of B with a Wave, then a start of A in ${where}: B takes none of them, A takes them`, async () => {
      const h = await runOfA()
      await startB(h)
      expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ epic: EPIC_B, tickets: ['01'] }])
      expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ epic: EPIC_B, left: LEFT_ON_A })
      if (where === 'the next start of worfy') {
        await restart(h)
        // No Run of this launch: what is left on B stands there too.
        expect(h.state()).toMatchObject({ epic: null, resumable: [], left: [{ epic: EPIC_B, tickets: [1] }, ...LEFT_ON_A] })
      }
      expect(await nextOfA(h)).toEqual(['01', '02'])
    })

    it(`a Run of B cancelled before it began, then a start of A in ${where}: A takes them`, async () => {
      const h = await runOfA()
      await startB(h, 'waits')
      expect(await h.autopilot.stop(PROJECT)).toMatchObject({ status: 'stopped', epic: EPIC_B, reason: 'start-cancelled', resumable: [], left: LEFT_ON_A })
      if (where === 'the next start of worfy') await restart(h)
      expect(await nextOfA(h)).toEqual(['01', '02'])
    })
  }

  it('a quit cuts the Run of B off: it goes on after the start without them, and they are there when it ends', async () => {
    const h = await runOfA()
    await startB(h)
    await restart(h)
    await until(() => ofKind(h, 'wave-started', 2).length === 2 || h.kinds(2).includes('run-stopped'), 'the Run of B to go on')
    expect(ofKind(h, 'wave-started', 2).flatMap((event) => event.epic === EPIC_B ? [] : [event.epic])).toEqual([])
    if (h.autopilot.running(PROJECT)) await h.autopilot.forceStop(PROJECT)
    expect(h.state().left).toEqual(LEFT_ON_A)
    expect(await nextOfA(h)).toEqual(['01', '02'])
  })

  it('journals of a build that kept none of them for A: the lines are the same, and A takes its Tickets', async () => {
    const h = await runOfA()
    await startB(h)
    await h.autopilot.forceStop(PROJECT)
    // That build wrote no line of another Epic at the start of B.
    const file = join(h.dataRoot, 'autopilot', journalFileName(h.journal(2)[0]!.run))
    const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line !== '')
    const kept = lines.filter((line) => (JSON.parse(line) as JournalEvent).epic === EPIC_B)
    expect(kept.length).toBeLessThan(lines.length)
    writeFileSync(file, `${kept.join('\n')}\n`)
    await restart(h)
    expect(h.state().left).toEqual([{ epic: EPIC_B, tickets: [1] }, ...LEFT_ON_A])
    expect(await nextOfA(h)).toEqual(['01', '02'])
  })

  for (const where of ['the same launch', 'the next start of worfy'] as const) {
    it(`a person takes one of them over while B runs, and closes none: it stays with the person in ${where}`, async () => {
      const h = await runOfA()
      await startB(h)
      h.setStatus(1, 'claimed 2026-11-06T10:00Z')
      await h.autopilot.forceStop(PROJECT)
      if (where === 'the next start of worfy') await restart(h)
      expect(await nextOfA(h)).toEqual(['02'])
    })
  }

  it('one opened again before B starts, and claimed by a person while B runs, stays with the person', async () => {
    const h = await runOfA()
    h.setStatus(1, 'open')
    await startB(h)
    h.setStatus(1, 'claimed 2026-11-06T10:00Z')
    expect((await h.autopilot.forceStop(PROJECT)).left).toEqual([{ epic: EPIC, tickets: [2] }])
    expect(await nextOfA(h)).toEqual(['02'])
  })

  it('a queue of B, then A takes them along once it reaches A', async () => {
    const h = await runOfA({ secondEpic: 'done' })
    await h.autopilot.start(PROJECT, EPIC_B, { epics: [EPIC_B, EPIC] })
    await wave(h, 2)
    expect(ofKind(h, 'wave-started', 2)).toMatchObject([{ epic: EPIC, wave: 1, tickets: ['01', '02'] }])
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ epic: EPIC, resumable: [1, 2] })
  })
})

describe('many Runs between two of one Epic (worfy-polish ticket 567)', () => {
  /** More Runs of B than the Wave estimate reads: cancelled before they began, or with a Wave of their own. */
  async function manyOfB(h: FaultRun, how: 'cancelled' | 'whole'): Promise<void> {
    for (let n = 0; n <= ESTIMATE_RUNS; n += 1) {
      const journal = await openRun({ project: PROJECT, epic: EPIC_B }, env(h))
      if (how === 'whole') await journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'] })
      await journal.append({ kind: 'run-stopped', reason: how === 'whole' ? 'no-ready-wave' : 'start-cancelled' })
    }
  }

  for (const how of ['cancelled', 'whole'] as const)
    for (const where of ['the same launch', 'the next start of worfy'] as const)
      it(`${how} Runs of B, then a start of A in ${where}: the state offers the Tickets left on A, and A takes them`, async () => {
        const h = await runOfA()
        // The last Run of A before them began nothing: it hands on what the one before left.
        vi.spyOn(h.orchestrators, 'busy').mockReturnValue({ turn: true, queued: 0, tasks: [] })
        expect(await h.start()).toEqual({ refusal: null })
        expect(await h.autopilot.stop(PROJECT)).toMatchObject({ reason: 'start-cancelled', resumable: [1, 2] })
        await manyOfB(h, how)
        if (where === 'the next start of worfy') {
          await restart(h)
          expect(h.state().left).toEqual(LEFT_ON_A)
        }
        expect(await nextOfA(h, ESTIMATE_RUNS + 4)).toEqual(['01', '02'])
      })
})

describe('a Run of B cut off by a restart and discarded (worfy-polish ticket 567)', () => {
  it('the state offers what is left on A at once, and the next Run of A takes it', async () => {
    const h = await runOfA()
    await startB(h)
    h.setPaused(true)
    await restart(h)
    expect(await h.autopilot.discardCutOff(PROJECT)).toMatchObject({ epic: EPIC_B, reason: 'discarded', resumable: [1], left: LEFT_ON_A })
    expect(await nextOfA(h)).toEqual(['01', '02'])
  })
})

describe('the marks of Unknown side effects of another Epic (worfy-polish ticket 535)', () => {
  /** Run 1 left 01 marked, and Run 2, of B, goes on. */
  async function marked(): Promise<FaultRun> {
    const h = await runOfA()
    await (await reopenRun(h.journal(1)[0]!.run, env(h))).append({ kind: 'unknown-side-effects', ticket: '01', actions: ACTIONS }, EPIC)
    await startB(h)
    return h
  }

  it('a Run of B leaves the mark: the next Run of A does not take the Ticket', async () => {
    const h = await marked()
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ unknownSideEffects: [{ epic: EPIC, ticket: 1 }], left: [{ epic: EPIC, tickets: [2] }] })
    expect(await nextOfA(h)).toEqual(['02'])
    expect(h.state().unknownSideEffects).toMatchObject([{ epic: EPIC, ticket: 1, actions: ACTIONS }])
  })

  for (const when of ['while B runs', 'after B', 'after B and a restart'] as const) {
    it(`the Ticket is done ${when}: the mark goes, and does not come back from the journals (worfy-polish ticket 567)`, async () => {
      const h = await marked()
      if (when === 'while B runs') {
        h.setStatus(1, 'done 2026-11-06T10:00Z')
        await until(() => h.state().unknownSideEffects === undefined, 'the mark to go')
      }
      await h.autopilot.forceStop(PROJECT)
      if (when === 'after B and a restart') await restart(h)
      if (when !== 'while B runs') h.setStatus(1, 'done 2026-11-06T10:00Z')
      expect(await nextOfA(h)).toEqual(['02'])
      expect(h.state().unknownSideEffects).toBeUndefined()
      expect([2, 3].flatMap((n) => ofKind(h, 'ticket-status', n)).filter((event) => event.epic === EPIC && event.ticket === '01' && event.state === 'done')).toHaveLength(1)
      await restart(h)
      expect(h.state().unknownSideEffects).toBeUndefined()
      const runs = h.journals().map((text, index) => ({ number: index + 1, text, events: h.journal(index + 1) }))
      const input = h.recovery({ stop: 'user-force-stop', waves: 3 })
      expect(markedStaysOut(input, runs)).toEqual([])
    })

    it(`Checked, include ${when}: the next Run of A takes the Ticket again`, async () => {
      const h = await marked()
      if (when === 'while B runs') await h.autopilot.includeChecked(PROJECT, EPIC, 1)
      await h.autopilot.forceStop(PROJECT)
      if (when === 'after B and a restart') await restart(h)
      if (when !== 'while B runs') await h.autopilot.includeChecked(PROJECT, EPIC, 1)
      expect(h.state().unknownSideEffects).toBeUndefined()
      expect(h.state().left).toContainEqual(LEFT_ON_A[0])
      expect(await nextOfA(h)).toEqual(['01', '02'])
    })
  }
})
