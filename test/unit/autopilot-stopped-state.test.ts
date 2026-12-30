// The whole state of a Project whose Autopilot does not run (worfy-polish ticket 549): before any Run, and as the next start
// of the app reads it from the journal on the disk — a Run cut off by a quit, that Run discarded, and a Run that stopped with
// a Ticket left to a person. The journal is a file as worfy 0.4 wrote it: a later version reads the same state from it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Autopilot, type AutopilotDeps } from '../../src/main/autopilot/run'
import { parseJournal, type JournalEvent } from '../../src/shared/autopilot/journal'
import { autopilotStateSchema, type AutopilotState } from '../../src/shared/ipc/autopilot'

const PROJECT = 'demo-000000a4'
const RUN = '2026-11-03T10-00-00-000Z-a1b2c3'
const SUSPENDED = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'autopilot-faults', 'suspended-mid-wave', 'run-1.jsonl'), 'utf8')
const HARNESS = { harness: '0.4.0+1111111', main: '2222222', commits: 3 }

const line = (kind: string, fields: object): string => `${JSON.stringify({ at: '2026-11-03T10:00:20.000Z', run: RUN, project: PROJECT, epic: 'demo', kind, ...fields })}\n`
/** The same Run, stopped by a Force stop, with 01 left to a person. */
const MARKED = SUSPENDED.replace(/.*"run-suspended".*\n/u, '') + line('unknown-side-effects', { ticket: '01', actions: ['gh pr merge 41'] }) + line('run-stopped', { reason: 'user-force-stop', tickets: ['02'] })

/** An Autopilot at the start of the app over `journal`; what it appends goes to `written`. The start reads no more of `deps` than this. */
function atStart(journal: string | null): { autopilot: Autopilot; written: object[] } {
  const events: JournalEvent[] = journal === null ? [] : parseJournal(journal).events
  const written: object[] = []
  const deps = {
    projectRoot: () => '/repo',
    paused: () => true,
    harnessDrift: () => Promise.resolve(HARNESS),
    pastRuns: () => Promise.resolve(events.length === 0 ? [] : [events]),
    reopenJournal: (run: string) => Promise.resolve({ run, append: (fields: object) => Promise.resolve(void written.push(fields)) }),
    heldTickets: () => Promise.resolve([]),
    workflow: () => Promise.resolve({ epics: [], tickets: [], error: null }),
  } as unknown as AutopilotDeps
  return { autopilot: new Autopilot(deps), written }
}

/** What each of these states says beside its own fields. */
const REST = { projectId: PROJECT, status: 'stopped', backgroundTasks: 0, resumesAt: null, stopping: false, ticketsInWork: 0, harnessBehind: null }
const checked = (state: AutopilotState): Omit<AutopilotState, 'revision'> => {
  expect(autopilotStateSchema.parse(state)).toEqual(state)
  const { revision, ...rest } = state
  expect(revision).toBeGreaterThanOrEqual(0)
  return rest
}

describe('the state of a Project whose Autopilot does not run', () => {
  it('before any Run, with the Harness behind once that is known', async () => {
    const { autopilot } = atStart(null)
    const none = { ...REST, epic: null, wave: 0, reason: null, message: null, resumable: [] }
    expect(checked(autopilot.state(PROJECT))).toStrictEqual(none)
    await autopilot.refreshHarness(PROJECT)
    expect(checked(autopilot.state(PROJECT))).toStrictEqual({ ...none, harnessBehind: HARNESS })
  })

  it('a Run the quit cut off, held by a pause; then discarded', async () => {
    const { autopilot, written } = atStart(SUSPENDED)
    const at = Date.parse('2026-11-03T10:00:20.000Z')
    const cut = checked(await autopilot.continueCutOff(PROJECT))
    expect(cut).toStrictEqual({ ...REST, epic: 'demo', wave: 1, reason: null, message: null, resumable: [], run: RUN, cutOff: { at, after: 'quit' } })
    expect(checked(await autopilot.discardCutOff(PROJECT))).toStrictEqual({ ...REST, epic: 'demo', wave: 1, reason: 'discarded', message: null, resumable: [1, 2], run: RUN })
    expect(written).toStrictEqual([{ kind: 'run-stopped', reason: 'discarded', tickets: ['01', '02'] }])
  })

  it('a Run that stopped with a Ticket left to a person', async () => {
    const { autopilot, written } = atStart(MARKED)
    const unknownSideEffects = [{ epic: 'demo', ticket: 1, actions: ['gh pr merge 41'] }]
    expect(checked(await autopilot.continueCutOff(PROJECT))).toStrictEqual({ ...REST, epic: 'demo', wave: 1, reason: null, message: null, resumable: [2], run: RUN, unknownSideEffects })
    expect(written).toEqual([])
  })
})
