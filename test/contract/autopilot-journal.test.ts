// The Autopilot run journal on disk (src/main/autopilot/journal.ts) over a temporary
// WORFY_DATA_DIR: one line per event, one file per run, a line appended from outside, the list of
// a Project's runs, and no write anywhere but the data folder.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ESTIMATE_RUNS, journalDir, listRuns, onJournalLine, openRun, readAlive, readPastRuns, readRecentRuns, readRun, reopenRun } from '../../src/main/autopilot/journal'
import type { AutopilotDeps } from '../../src/main/autopilot/run'
import { JOURNAL_EVENT_KINDS, type JournalEventFields } from '../../src/shared/autopilot/journal'
import { removeTestTree } from '../remove'
import { faultRun, PROJECT as FAULT_PROJECT, type FaultRun } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// node:fs/promises as it is, except that readFile and appendFile are spies: two tests make one
// call fail, the way a file removed mid-listing or a full disk would.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, readFile: vi.fn(actual.readFile), appendFile: vi.fn(actual.appendFile) }
})
const fsp = await import('node:fs/promises')

const PROJECT = 'Auberge-1a2b3c4d'
const OTHER_PROJECT = 'worfy-5e6f7a8b'
const EPIC = 'worfy-daily'

let scratch: string
let dataDir: string
let projectDir: string
let claudeHome: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-journal-')))
  dataDir = join(scratch, 'data')
  projectDir = join(scratch, 'project')
  claudeHome = join(scratch, 'claude-home')
  // The module reads WORFY_DATA_DIR from process.env through dataRoot(), as in the app.
  vi.stubEnv('WORFY_DATA_DIR', dataDir)
  vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.mocked(fsp.readFile).mockClear()
  vi.mocked(fsp.appendFile).mockClear()
  removeTestTree(scratch)
})

/** A clock that returns `start`, then one second later on every call. */
function ticking(start: number): () => Date {
  let next = start
  return () => {
    const date = new Date(next)
    next += 1000
    return date
  }
}

const suffixes = (...values: string[]): (() => string) => {
  const queue = [...values]
  return () => queue.shift() ?? 'ffffff'
}

const T0 = Date.UTC(2026, 9, 6, 1, 0)
const rawLines = (file: string): string[] => readFileSync(file, 'utf8').split('\n').slice(0, -1)

/** One event of every kind after run-started, as Autopilot will append them. */
const appended: JournalEventFields[] = [
  { kind: 'orchestrator-busy', turn: true, queued: 1, tasks: [{ id: 'task-0', type: 'local_agent', description: 'Look into the flaky test' }] },
  { kind: 'orchestrator-free' },
  { kind: 'harness-behind', harness: '0.1.0+abcdef1', main: 'origin/main', commits: 2 },
  { kind: 'forecast', mode: 'start-window', waves: 2, tickets: 3, uncounted: 0, samples: 5, low: 0.04, high: 0.09, fit: 2, week: { utilization: 0.4, resetsAt: '2026-10-09T09:00:00.000Z' }, durationP90Ms: 3_000_000, durationSamples: 5, window: { from: 23, to: 7 } },
  { kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
  { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-10-06T01:02Z' },
  { kind: 'narrow-round', ticket: '02', outcome: 'rejected', text: 'NARROW: REJECTED: src/a.ts:1 still open' },
  { kind: 'ticket-continued', ticket: '01', attempt: 1, of: 2, cause: 'wave-unfinished' },
  { kind: 'ticket-set-aside', ticket: '02', cause: 'no-progress', attempts: 2 },
  { kind: 'wave-finished', wave: 1, tickets: ['01', '02'] },
  { kind: 'queue-changed', added: ['worfy-retry'] },
  { kind: 'queue-edited', add: [], remove: ['worfy-retry'] },
  { kind: 'epic-finished', outcome: 'done' },
  { kind: 'epic-started', index: 2, of: 2 },
  { kind: 'start-window', reason: 'outside', until: '2026-10-06T20:00:00.000Z', text: 'Outside the start window 23:00–07:00: Autopilot continues at 23:00' },
  { kind: 'budget-stop', cause: 'five-hour', share: 0.0925, used: 0.04, need: 0.06, until: '2026-10-06T05:02:00.000Z', text: "The 5-hour Limits are used, today's share is not: Autopilot continues at 05:02" },
  { kind: 'limits-hit', window: 'five_hour', resetsAt: '2026-10-06T06:00:00.000Z' },
  { kind: 'waiting-until', until: '2026-10-06T06:01:00.000Z' },
  { kind: 'resumed' },
  { kind: 'turn-retry', attempt: 1, of: 5, error: 'api-500', message: 'API Error: 500', until: '2026-10-06T06:02:00.000Z' },
  { kind: 'retry-refused', reason: 'cap' },
  { kind: 'session-error', session: 'abc-123', message: 'spawn ENOENT' },
  { kind: 'refused-dialog', session: null, what: 'AskUserQuestion' },
  { kind: 'auto-approval', session: 'abc-123', agent: 'agent-impl-07', vendor: 'claude', mode: 'shadow', outcome: 'would-allow', rule: 'files-inside-roots', tool: 'Bash', targets: ['~/repo/.claude/worktrees/07/build'], command: 'rm -rf build' },
  { kind: 'guard-deny', session: 'abc-123', rule: 'uncommitted-work', tool: 'Bash', command: 'git reset --hard', refusedAt: '2026-10-06T06:01:30.000Z' },
  { kind: 'human-input', source: 'worfy', what: 'Send queued' },
  { kind: 'background-tasks', tasks: [] },
  { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01'], held: ['03'] },
  { kind: 'gate-queue', text: '/worfy:gate-queue' },
  { kind: 'gate-queue-finished' },
  { kind: 'run-stopped', reason: 'user-stop', tasks: [{ id: 'task-1', type: 'local_agent', description: 'Implement 01' }], actual: { share: 0.1, waves: 1, counted: 1 } },
  { kind: 'orchestrator-returned' },
  { kind: 'tasks-killed', reason: 'app-quit', tasks: [{ id: 'task-2', type: 'local_bash', description: null }] },
  { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01'], wait: null },
  { kind: 'run-continued', after: 'crash' },
  { kind: 'continue-refused', after: 'crash', cutAt: '2026-10-06T01:00:00.000Z', message: 'Autopilot is already running Epic demo of this repository on Studio' },
  { kind: 'unknown-side-effects', ticket: '01', actions: ['gh pr merge 41'] },
  { kind: 'side-effects-checked', ticket: '01' },
]

describe('openRun and append', () => {
  it('writes every kind of event as one JSON line in <WORFY_DATA_DIR>/autopilot/<run>.jsonl', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0), suffix: suffixes('a1b2c3') })
    for (const fields of appended) await journal.append(fields)

    expect(journal.run).toBe('2026-10-06T01-00-00-000Z-a1b2c3')
    expect(journal.file).toBe(join(dataDir, 'autopilot', '2026-10-06T01-00-00-000Z-a1b2c3.jsonl'))
    expect(journalDir()).toBe(join(dataDir, 'autopilot'))

    const lines = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(lines.map((line) => line.kind)).toEqual([...JOURNAL_EVENT_KINDS])
    lines.forEach((line, index) => {
      expect(line).toEqual({
        ...(index === 0 ? { kind: 'run-started' } : appended[index - 1]),
        at: new Date(T0 + index * 1000).toISOString(),
        run: journal.run,
        project: PROJECT,
        epic: EPIC,
      })
    })
    expect(await readRun(journal.run)).toEqual({ events: lines, skipped: 0 })
  })

  it('writes the queue of a run in run-started, and each line with the Epic it is about; the run\'s first without one (worfy-autopilot-queue ticket 14)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC, epics: [EPIC, 'worfy-retry'] }, { now: ticking(T0), suffix: suffixes('a1b2c3') })
    await journal.append({ kind: 'epic-finished', outcome: 'done' })
    await journal.append({ kind: 'epic-started', index: 2, of: 2 }, 'worfy-retry')
    await journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'] }, 'worfy-retry')
    const lines = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(lines.map((line) => [line.kind, line.epic])).toEqual([
      ['run-started', EPIC],
      ['epic-finished', EPIC],
      ['epic-started', 'worfy-retry'],
      ['wave-started', 'worfy-retry'],
    ])
    expect(lines[0]).toMatchObject({ epics: [EPIC, 'worfy-retry'] })
    // One Epic: no `epics`, as before the ticket.
    const one = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0), suffix: suffixes('d4e5f6') })
    expect(JSON.parse(rawLines(one.file)[0]!)).not.toHaveProperty('epics')
  })

  it('opens two runs as two files', async () => {
    const options = { now: ticking(T0), suffix: suffixes('aaaaaa', 'bbbbbb') }
    const first = await openRun({ project: PROJECT, epic: EPIC }, options)
    const second = await openRun({ project: PROJECT, epic: EPIC }, options)
    await first.append({ kind: 'run-stopped', reason: 'stopped by the user' })
    await second.append({ kind: 'resumed' })

    expect(first.file).not.toBe(second.file)
    expect(readdirSync(join(dataDir, 'autopilot')).sort()).toEqual([`${first.run}.jsonl`, `${second.run}.jsonl`])
    expect(rawLines(first.file).map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'run-stopped'])
    expect(rawLines(second.file).map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'resumed'])
  })

  it('never reuses the file of an existing run: the same id is retried with a new suffix', async () => {
    const now = () => new Date(T0)
    const first = await openRun({ project: PROJECT, epic: EPIC }, { now, suffix: suffixes('abcabc') })
    const second = await openRun({ project: PROJECT, epic: EPIC }, { now, suffix: suffixes('abcabc', 'defdef') })
    expect(second.run).toBe('2026-10-06T01-00-00-000Z-defdef')
    expect(rawLines(first.file)).toHaveLength(1)
  })

  it('opens the file of the run id it is given, and refuses one that is not a run id (worfy-auto-approve ticket 04)', async () => {
    const run = '2026-10-06T01-00-00-000Z-a1b2c3'
    const journal = await openRun({ project: PROJECT, epic: EPIC, run }, { now: () => new Date(T0), suffix: suffixes('ffffff') })
    expect(journal.run).toBe(run)
    expect(readdirSync(join(dataDir, 'autopilot'))).toEqual([`${run}.jsonl`])
    await expect(openRun({ project: PROJECT, epic: EPIC, run: '../escape' }, { now: () => new Date(T0) })).rejects.toThrow('not a run id')
    await expect(openRun({ project: PROJECT, epic: EPIC, run }, { now: () => new Date(T0) })).rejects.toThrow()
    expect(readdirSync(join(dataDir, 'autopilot'))).toEqual([`${run}.jsonl`])
  })

  it('keeps the call order of appends that were not awaited one by one', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const waves = Array.from({ length: 40 }, (_, index) => index + 1)
    await Promise.all(waves.map((wave) => journal.append({ kind: 'wave-started', wave, tickets: [] })))
    const written = rawLines(journal.file).slice(1).map((line) => (JSON.parse(line) as { wave: number }).wave)
    expect(written).toEqual(waves)
  })

  it('a failed write rejects that append only; the next one is still written', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    vi.mocked(fsp.appendFile).mockRejectedValueOnce(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }))
    const failed = journal.append({ kind: 'resumed' })
    const next = journal.append({ kind: 'run-stopped', reason: 'epic-done' })
    await expect(failed).rejects.toThrow(/no space/)
    await next
    expect(rawLines(journal.file).map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'run-stopped'])
  })

  it('tells each listener of a line once it is written; a listener that throws costs neither the append nor the next listener (worfy-assistant ticket 03)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const heard: { kind: string; onDisk: boolean }[] = []
    const stopThrowing = onJournalLine(() => {
      throw new Error('listener broke')
    })
    const stopHearing = onJournalLine((event) => heard.push({ kind: event.kind, onDisk: rawLines(journal.file).some((line) => line.includes('"run-stopped"')) }))
    try {
      await expect(journal.append({ kind: 'run-stopped', reason: 'epic-done', secret: 'x' } as unknown as JournalEventFields)).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledWith('[autopilot] a journal line listener failed', expect.any(Error))
    } finally {
      stopThrowing()
      stopHearing()
      warn.mockRestore()
    }
    expect(heard).toEqual([{ kind: 'run-stopped', onDisk: true }])
    expect(rawLines(journal.file).map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'run-stopped'])
    // Unsubscribed: the next line is heard by no one.
    await journal.append({ kind: 'resumed' })
    expect(heard).toHaveLength(1)
  })

  it('a listener hears the event as it was written, not the raw one', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const heard: unknown[] = []
    const stop = onJournalLine((event) => heard.push(event))
    try {
      await journal.append({ kind: 'run-stopped', reason: 'epic-done', secret: 'x' } as unknown as JournalEventFields)
    } finally {
      stop()
    }
    expect(heard).toEqual([JSON.parse(rawLines(journal.file)[1]!)])
  })

  it('refuses an event outside the format and writes the parsed event, not the raw one', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    await expect(journal.append({ kind: 'coffee-break' } as unknown as JournalEventFields)).rejects.toThrow(/journal/)
    await expect(journal.append({ kind: 'wave-started', wave: 'one', tickets: [] } as unknown as JournalEventFields)).rejects.toThrow(/journal/)
    // Undeclared keys are dropped, and the common fields cannot be overridden by the producer.
    await journal.append({ kind: 'run-stopped', reason: 'epic-done', secret: 'x', project: 'elsewhere' } as unknown as JournalEventFields)

    const lines = rawLines(journal.file)
    expect(lines).toHaveLength(2)
    const last = JSON.parse(lines[1]!) as Record<string, unknown>
    expect(last).toEqual({ kind: 'run-stopped', reason: 'epic-done', at: new Date(T0 + 3000).toISOString(), run: journal.run, project: PROJECT, epic: EPIC })
  })

  it('a reopened run ends a torn last line first, so its own next line stays readable (mutation-2026-12-13-r5 ticket 01)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0), suffix: suffixes('a1b2c3') })
    await journal.append({ kind: 'resumed' })
    // The app was killed in the middle of writing a line: the file ends without a newline.
    appendFileSync(journal.file, '{"at":"2026-12-13T10:00:00.000Z","kind":')

    const reopened = await reopenRun(journal.run, { now: ticking(T0 + 60_000) })
    await reopened.append({ kind: 'run-continued', after: 'crash' })

    const read = await readRun(journal.run)
    expect(read?.events.map((event) => event.kind)).toEqual(['run-started', 'resumed', 'run-continued'])
    expect(read?.skipped).toBe(1)
  })
})

const appendFile = vi.mocked(fsp.appendFile).getMockImplementation()!

/** The first `times` writes of a `kind` line fail as on a full disk: `kept` of the line (half by default) is in the file. */
function failWrites(kind: string, times: number, kept = 0.5): void {
  let left = times
  vi.mocked(fsp.appendFile).mockImplementation(async (file, data, options) => {
    if (left === 0 || typeof data !== 'string' || !data.includes(`"kind":"${kind}"`)) return appendFile(file, data, options)
    left -= 1
    await appendFile(file, data.slice(0, data.length * kept), options)
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
  })
}

afterEach(() => {
  vi.mocked(fsp.appendFile).mockImplementation(appendFile)
})

describe('a journal line that could not be written whole (worfy-polish ticket 273)', () => {
  it('the next append starts a line of its own: only the torn line is lost', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    failWrites('wave-started', 2)
    await expect(journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'] })).rejects.toThrow('no space left')
    // The second write fails too: the third still begins on a line of its own.
    await expect(journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'] })).rejects.toThrow('no space left')
    await journal.append({ kind: 'run-stopped', reason: 'user-force-stop' })
    await journal.append({ kind: 'orchestrator-returned' })

    const read = await readRun(journal.run)
    expect(read?.events.map((event) => event.kind)).toEqual(['run-started', 'run-stopped', 'orchestrator-returned'])
    expect(read?.skipped).toBe(2)
    expect(readFileSync(journal.file, 'utf8')).not.toContain('\n\n')
  })

  it('a write that failed with nothing in the file leaves no blank line', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    failWrites('resumed', 1, 0)
    await expect(journal.append({ kind: 'resumed' })).rejects.toThrow('no space left')
    await journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    expect(rawLines(journal.file).map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'run-stopped'])
  })

  it('a file that cannot be read after the failure costs a blank line at most, never the next line', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    failWrites('resumed', 1)
    await expect(journal.append({ kind: 'resumed' })).rejects.toThrow('no space left')
    vi.mocked(fsp.readFile).mockRejectedValueOnce(new Error('input/output error'))
    await journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    expect(await readRun(journal.run)).toMatchObject({ events: [{ kind: 'run-started' }, { kind: 'run-stopped' }], skipped: 1 })
  })

  it('without a failure the file has one line per event and no blank one, from its first line on', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    await journal.append({ kind: 'resumed' })
    await journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    const lines = readFileSync(journal.file, 'utf8').split('\n')
    expect(lines.pop()).toBe('')
    expect(lines.map((line) => (JSON.parse(line) as { kind: string }).kind)).toEqual(['run-started', 'resumed', 'run-stopped'])
  })

  it('a torn line right before the run-stopped of a Force stop does not take it along: the next start of the app leaves the Run stopped', async () => {
    const h = faultRun({ scripts: ['autopilot-fault-held'], marks: 'none', prs: false })
    expect(await h.start()).toEqual({ refusal: null })
    // No other line comes between the torn one and run-stopped.
    await h.untilRun(1, () => h.kinds(1).at(-1) === 'wave-started', 'Wave 1')
    failWrites('session-error', 1)
    const run = h.autopilot as unknown as { runs: Map<string, unknown>; write: (run: unknown, fields: JournalEventFields) => Promise<void> }
    await run.write(run.runs.get(FAULT_PROJECT), { kind: 'session-error', session: null, message: 'lost' })
    await h.autopilot.forceStop(FAULT_PROJECT)
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
    expect((await h.restartApp().continueCutOff(FAULT_PROJECT)).cutOff).toBeUndefined()
    expect(h.kinds(1)).not.toContain('run-continued')
  })
})

// worfy-polish ticket 611: a shutdown of Windows.
describe('a journal that writes at once', () => {
  const kinds = (file: string): string[] => rawLines(file).map((line) => (JSON.parse(line) as { kind: string }).kind)

  it('has the lines that waited and each later one in the file as the call returns, each once, and its listeners hear them in order', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const heard: string[] = []
    const stop = onJournalLine((event) => heard.push(event.kind))
    const waited = [journal.append({ kind: 'orchestrator-free' }), journal.append({ kind: 'resumed' })]
    journal.writeAtOnce()
    expect(kinds(journal.file)).toEqual(['run-started', 'orchestrator-free', 'resumed'])
    const last = journal.append({ kind: 'run-suspended', cause: 'shutdown', wave: 1, tickets: ['01'], wait: null })
    const all = ['run-started', 'orchestrator-free', 'resumed', 'run-suspended']
    expect(kinds(journal.file)).toEqual(all)
    await Promise.all([...waited, last])
    stop()
    expect(kinds(journal.file)).toEqual(all)
    expect(heard).toEqual(all.slice(1))
    expect(fsp.appendFile).not.toHaveBeenCalled()
  })

  it('ends a line that was cut off before its own', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    failWrites('resumed', 1)
    await expect(journal.append({ kind: 'resumed' })).rejects.toThrow('no space left')
    journal.writeAtOnce()
    await journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    expect(await readRun(journal.run)).toMatchObject({ events: [{ kind: 'run-started' }, { kind: 'run-stopped' }], skipped: 1 })
  })

  it('rejects a line the disk refuses, and writes the next one', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    journal.writeAtOnce()
    // A folder in the place of the file.
    const text = readFileSync(journal.file)
    rmSync(journal.file)
    mkdirSync(journal.file)
    await expect(journal.append({ kind: 'resumed' })).rejects.toThrow()
    rmdirSync(journal.file)
    writeFileSync(journal.file, text)
    await journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    expect(kinds(journal.file)).toEqual(['run-started', 'run-stopped'])
  })
})

describe('a stop the run cannot write to its journal (audit-2026-12-21 ticket 09)', () => {
  const NOT_WRITTEN = "The stop of the Run could not be written to its journal: the next start of worfy may continue the Run"

  const started = async (): Promise<FaultRun> => {
    const h = faultRun({ marks: 'none', prs: false })
    expect(await h.start()).toEqual({ refusal: null })
    return h
  }
  const cutOff = async (h: FaultRun): Promise<boolean> => (await h.restartApp().continueCutOff(FAULT_PROJECT)).cutOff !== undefined || h.kinds(1).includes('run-continued')

  it('run-stopped: written again on a line of its own after a failed write; the next start of the app does not continue the Run', async () => {
    const h = await started()
    failWrites('run-stopped', 1)
    expect(await h.autopilot.forceStop(FAULT_PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', message: null })
    expect(h.journal(1).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
    expect(await cutOff(h)).toBe(false)
  })

  it('run-stopped: after a second failed write the message of the stopped state says so', async () => {
    const h = await started()
    failWrites('run-stopped', 2)
    expect(await h.autopilot.forceStop(FAULT_PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', message: NOT_WRITTEN })
    expect(h.kinds(1)).not.toContain('run-stopped')
    // As the message says: the journal reads as cut off.
    expect(await cutOff(h)).toBe(true)
  })

  it('run-suspended: written again after a failed write; after a second one the message says so', async () => {
    const quit = async (h: FaultRun): Promise<void> => {
      h.autopilot.suspendAll()
      await h.autopilot.recordQuit('update')
    }
    const once = await started()
    failWrites('run-suspended', 1)
    await quit(once)
    expect(once.journal(1).at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'update' })
    expect(once.state().message).toBeNull()

    const twice = await started()
    failWrites('run-suspended', 2)
    await quit(twice)
    expect(twice.kinds(1)).not.toContain('run-suspended')
    expect(twice.state().message).toBe(NOT_WRITTEN)
  })

  it('a start that fails after run-started: its error says that the stop is not written, after the reason', async () => {
    const h = faultRun({ marks: 'none', prs: false })
    const { deps } = h.autopilot as unknown as { deps: AutopilotDeps }
    vi.spyOn(deps, 'watchWorkflow').mockRejectedValueOnce(new Error('the workflow watch cannot open'))
    failWrites('run-stopped', 2)
    expect(await h.start()).toEqual({ refusal: `the workflow watch cannot open. ${NOT_WRITTEN}` })
  })

  it('another line that cannot be written is not written again, and the state does not speak of it', async () => {
    const h = await started()
    failWrites('session-error', 1)
    const run = h.autopilot as unknown as { runs: Map<string, unknown>; write: (run: unknown, fields: JournalEventFields) => Promise<void> }
    await run.write(run.runs.get(FAULT_PROJECT), { kind: 'session-error', session: null, message: 'lost' })
    expect(h.kinds(1)).not.toContain('session-error')
    expect((await h.autopilot.forceStop(FAULT_PROJECT)).message).toBeNull()
  })
})

describe('the mark that a run is alive (worfy-polish ticket 444)', () => {
  it('says the time of the last mark beside the journal, and is neither a line nor a run', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    expect(await readAlive(journal.run)).toBeNull()
    await journal.alive()
    await journal.alive()
    expect(await readAlive(journal.run)).toBe(new Date(T0 + 2000).toISOString())
    expect(rawLines(journal.file)).toHaveLength(1)
    expect(readdirSync(journalDir()).sort()).toEqual([`${journal.run}.alive`, `${journal.run}.jsonl`])
    expect((await listRuns(PROJECT)).map((each) => each.run)).toEqual([journal.run])
  })

  it('goes with the run-stopped of the run, also when it was asked just before, and is not made again after it', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    void journal.alive()
    const stopped = journal.append({ kind: 'run-stopped', reason: 'user-stop' })
    await journal.alive()
    await stopped
    expect(readdirSync(journalDir())).toEqual([`${journal.run}.jsonl`])
  })

  it('one that is no time says nothing; a name that is not a run id is refused', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    writeFileSync(join(journalDir(), `${journal.run}.alive`), '')
    expect(await readAlive(journal.run)).toBeNull()
    await expect(readAlive('../x')).rejects.toThrow('not a run id')
  })
})

describe('readRun', () => {
  it('reads a human-input line an observer appended between two lines of worfy, in file order', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    await journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'] })
    // The observer: a shell append, by the format in the comment of the shared module.
    appendFileSync(
      journal.file,
      `{"kind":"human-input","source":"observer","what":"clicked Allow on a Keychain dialog","at":"2026-10-06T04:00:30+03:00","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"}\n`,
    )
    await journal.append({ kind: 'wave-finished', wave: 1, tickets: ['01'] })

    const parsed = await readRun(journal.run)
    expect(parsed?.skipped).toBe(0)
    expect(parsed?.events.map((event) => (event.kind === 'human-input' ? `human-input:${event.source}` : event.kind))).toEqual([
      'run-started',
      'wave-started',
      'human-input:observer',
      'wave-finished',
    ])
  })

  it('reads a file whose last line was cut off and one with an unknown kind, and counts the skipped lines', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    appendFileSync(journal.file, `{"kind":"coffee-break","at":"2026-10-06T01:00:01Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"}\n`)
    await journal.append({ kind: 'resumed' })
    appendFileSync(journal.file, `{"kind":"run-stopped","reason":"ep`)

    const parsed = await readRun(journal.run)
    expect(parsed?.events.map((event) => event.kind)).toEqual(['run-started', 'resumed'])
    expect(parsed?.skipped).toBe(2)
  })

  it('reads a run-stopping line and skips, and counts, one without inWork (worfy-week ticket 18)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const head = `"at":"2026-10-06T01:00:01Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"`
    appendFileSync(journal.file, `{"kind":"run-stopping",${head},"reason":"user-stop","wave":1,"tickets":["01","02"],"inWork":["01"]}\n`)
    appendFileSync(journal.file, `{"kind":"run-stopping",${head},"reason":"user-stop","wave":1,"tickets":["01","02"]}\n`)

    const parsed = await readRun(journal.run)
    expect(parsed?.events.map((event) => event.kind)).toEqual(['run-started', 'run-stopping'])
    expect(parsed?.events[1]).toMatchObject({ reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01'] })
    expect(parsed?.skipped).toBe(1)
  })

  it('writes refused-dialog with the Subagent and the reason, and reads an old line without them (worfy-polish ticket 26)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    await journal.append({ kind: 'refused-dialog', session: 'abc-123', what: 'permission_request Bash', agent: 'agent-impl-07', reason: 'rm -rf with a target that cannot be resolved (~/x)' })
    const head = `"at":"2026-10-06T01:00:02Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"`
    appendFileSync(journal.file, `{"kind":"refused-dialog",${head},"session":null,"what":"card_ask card-7"}\n`)

    const parsed = await readRun(journal.run)
    expect(parsed?.skipped).toBe(0)
    expect(parsed?.events.slice(1)).toEqual([
      expect.objectContaining({ kind: 'refused-dialog', session: 'abc-123', what: 'permission_request Bash', agent: 'agent-impl-07', reason: 'rm -rf with a target that cannot be resolved (~/x)' }),
      expect.objectContaining({ kind: 'refused-dialog', session: null, what: 'card_ask card-7' }),
    ])
    expect(parsed?.events[2]).not.toHaveProperty('agent')
    expect(parsed?.events[2]).not.toHaveProperty('reason')
  })

  it('writes the history of a Run (worfy-flight-recorder ticket 11): who started it, its named Tickets, the Session of a Wave, ticket-status and gate-queue-finished; listRuns and readRun read them', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC, by: 'command', tickets: ['01', '02'] }, { now: ticking(T0), suffix: suffixes('a1b2c3') })
    const history: JournalEventFields[] = [
      { kind: 'wave-started', wave: 1, tickets: ['01', '02'], session: '6f1c2a3b-0000-4000-8000-000000000001' },
      { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-10-06T01:01Z' },
      { kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-10-06T01:02Z', reason: 'needs the owner', waits: 'owner' },
      { kind: 'ticket-status', ticket: '01', state: 'done', statusAt: '2026-10-06T01:03Z' },
      { kind: 'wave-finished', wave: 1, tickets: ['01', '02'] },
      { kind: 'gate-queue', text: '/worfy:gate-queue' },
      { kind: 'gate-queue-finished' },
      { kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['02'] },
    ]
    for (const fields of history) await journal.append(fields)

    expect(journal.file).toBe(join(dataDir, 'autopilot', `${journal.run}.jsonl`))
    const lines = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(lines[0]).toEqual({ kind: 'run-started', at: new Date(T0).toISOString(), run: journal.run, project: PROJECT, epic: EPIC, by: 'command', tickets: ['01', '02'] })
    expect(lines.slice(1)).toEqual(history.map((fields, index) => ({ ...fields, at: new Date(T0 + (index + 1) * 1000).toISOString(), run: journal.run, project: PROJECT, epic: EPIC })))
    expect(await readRun(journal.run)).toEqual({ events: lines, skipped: 0 })
    expect((await listRuns(PROJECT)).map((run) => run.run)).toEqual([journal.run])

    // A run opened without `by` or named Tickets writes neither, as before ticket 11.
    const plain = await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0 + 60_000), suffix: () => 'bbbbbb' })
    expect(JSON.parse(rawLines(plain.file)[0]!)).not.toHaveProperty('by')
    expect(JSON.parse(rawLines(plain.file)[0]!)).not.toHaveProperty('tickets')
    expect(JSON.parse(rawLines(plain.file)[0]!)).not.toHaveProperty('mode')
    // The Run mode goes into run-started (worfy-resource-planner ticket 05).
    const window = await openRun({ project: PROJECT, epic: EPIC, by: 'button', mode: 'start-window' }, { now: () => new Date(T0 + 120_000), suffix: () => 'cccccc' })
    expect(JSON.parse(rawLines(window.file)[0]!)).toMatchObject({ kind: 'run-started', by: 'button', mode: 'start-window' })
    expect((await readRun(window.run))?.events[0]).toMatchObject({ kind: 'run-started', mode: 'start-window' })
    expect((await listRuns(PROJECT)).map((run) => run.run)).toEqual([window.run, plain.run, journal.run])
  })

  it('writes the Vendor account of the Orchestrator in run-started, with its fingerprint when known, and none for a start that names none (worfy-accounts ticket 06)', async () => {
    const work = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }
    const journal = await openRun({ project: PROJECT, epic: EPIC, vendor: 'claude', account: work }, { now: () => new Date(T0), suffix: () => 'dddddd' })
    expect(JSON.parse(rawLines(journal.file)[0]!)).toMatchObject({ kind: 'run-started', vendor: 'claude', account: work.account, signInFingerprint: work.signInFingerprint })
    const first = await openRun({ project: PROJECT, epic: EPIC, account: { account: 'claude-first', signInFingerprint: null } }, { now: () => new Date(T0 + 60_000), suffix: () => 'eeeeee' })
    expect(JSON.parse(rawLines(first.file)[0]!)).toMatchObject({ account: 'claude-first' })
    expect(JSON.parse(rawLines(first.file)[0]!)).not.toHaveProperty('signInFingerprint')
    const none = await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0 + 120_000), suffix: () => 'ffffff' })
    expect(JSON.parse(rawLines(none.file)[0]!)).not.toHaveProperty('account')
    await journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'], account: work.account, signInFingerprint: work.signInFingerprint })
    expect((await readRun(journal.run))?.events[1]).toMatchObject({ kind: 'wave-started', account: work.account, signInFingerprint: work.signInFingerprint })
  })

  it('writes wave-started and wave-finished with limits, reads old lines without them, and a wrong limits drops only that field (worfy-throughput ticket 40)', async () => {
    const limits = {
      five_hour: { utilization: 0.12, receivedAt: '2026-10-06T00:58:00.000Z', resetsAt: '2026-10-06T04:00:00.000Z' },
      seven_day: { utilization: 0.41, receivedAt: '2026-10-06T00:58:00.000Z', resetsAt: null },
    }
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    await journal.append({ kind: 'wave-started', wave: 1, tickets: ['01'], limits })
    await journal.append({ kind: 'wave-finished', wave: 1, tickets: ['01'], limits: { five_hour: null, seven_day: { ...limits.seven_day, utilization: 0.44 } } })
    const head = (second: number) => `"at":"2026-10-06T01:00:0${second}Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"`
    // A line written before ticket 40, and two with a limits value outside the format.
    appendFileSync(journal.file, `{"kind":"wave-started",${head(3)},"wave":2,"tickets":["02"]}\n`)
    appendFileSync(journal.file, `{"kind":"wave-finished",${head(4)},"wave":2,"tickets":["02"],"limits":{"seven_day":{"utilization":"41%"}}}\n`)
    appendFileSync(journal.file, `{"kind":"wave-started",${head(5)},"wave":3,"tickets":["03"],"limits":"full"}\n`)
    appendFileSync(journal.file, `{"kind":"wave-finished",${head(6)},"wave":3,"tickets":["03"]}\n`)

    // As written: the field is on the line, one JSON object.
    const written = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(written[1]).toMatchObject({ kind: 'wave-started', limits })

    const parsed = await readRun(journal.run)
    expect(parsed?.skipped).toBe(0)
    const waves = parsed!.events.slice(1)
    expect(waves.map((event) => event.kind)).toEqual(['wave-started', 'wave-finished', 'wave-started', 'wave-finished', 'wave-started', 'wave-finished'])
    expect(waves[0]).toMatchObject({ wave: 1, limits })
    expect(waves[1]).toMatchObject({ wave: 1, limits: { five_hour: null, seven_day: { utilization: 0.44 } } })
    for (const event of waves.slice(2)) expect((event as { limits?: unknown }).limits).toBeUndefined()
    expect(waves.slice(2).map((event) => (event as { wave: number }).wave)).toEqual([2, 2, 3, 3])
  })

  it('writes forecast and run-stopped.actual and reads them back; a line before ticket 07 reads as before, an actual of another shape as none (worfy-resource-planner ticket 07)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC, mode: 'fastest' }, { now: ticking(T0) })
    const forecast = { kind: 'forecast', mode: 'fastest', waves: 2, tickets: 3, uncounted: 1, samples: 4, low: null, high: null, fit: null, week: null, durationP90Ms: null, durationSamples: 4 } as const
    await journal.append(forecast)
    await journal.append({ kind: 'run-stopped', reason: 'user-force-stop', actual: { share: 0.04, waves: 2, counted: 1 } })
    const head = (second: number) => `"at":"2026-10-06T01:00:0${second}Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"`
    // A run-stopped written before ticket 07, and one whose actual is outside the format.
    appendFileSync(journal.file, `{"kind":"run-stopped",${head(3)},"reason":"epic-done"}\n`)
    appendFileSync(journal.file, `{"kind":"run-stopped",${head(4)},"reason":"epic-done","actual":{"share":"4%","waves":2,"counted":1}}\n`)

    const written = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(written[1]).toEqual({ ...forecast, at: new Date(T0 + 1000).toISOString(), run: journal.run, project: PROJECT, epic: EPIC })
    const parsed = await readRun(journal.run)
    expect(parsed?.skipped).toBe(0)
    expect(parsed!.events.map((event) => event.kind)).toEqual(['run-started', 'forecast', 'run-stopped', 'run-stopped', 'run-stopped'])
    expect(parsed!.events[1]).toMatchObject(forecast)
    expect(parsed!.events[2]).toMatchObject({ reason: 'user-force-stop', actual: { share: 0.04, waves: 2, counted: 1 } })
    for (const event of parsed!.events.slice(3)) expect((event as { actual?: unknown }).actual).toBeUndefined()
    expect(parsed!.events.slice(3).map((event) => (event as { reason: string }).reason)).toEqual(['epic-done', 'epic-done'])
  })

  it('writes budget-stop and reads it back; a line with an unknown cause or a share below 0 is skipped (worfy-throughput ticket 41)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const stop = { kind: 'budget-stop', cause: 'daily-share', share: 0.1125, used: 0.12, need: 0.03, until: '2026-10-07T00:00:00.000Z', text: "Today's share of the Limits is used: Autopilot continues at 00:00" } as const
    await journal.append(stop)
    await journal.append({ kind: 'waiting-until', until: stop.until })
    const head = (second: number) => `"at":"2026-10-06T01:00:0${second}Z","run":"${journal.run}","project":"${PROJECT}","epic":"${EPIC}"`
    appendFileSync(journal.file, `{"kind":"budget-stop",${head(3)},"cause":"weekly","share":0.1,"used":0,"need":0,"until":"2026-10-07T00:00:00.000Z","text":"x"}\n`)
    appendFileSync(journal.file, `{"kind":"budget-stop",${head(4)},"cause":"five-hour","share":-0.1,"used":0,"need":0,"until":"2026-10-07T00:00:00.000Z","text":"x"}\n`)

    const written = rawLines(journal.file).map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(written[1]).toEqual({ ...stop, at: new Date(T0 + 1000).toISOString(), run: journal.run, project: PROJECT, epic: EPIC })
    const parsed = await readRun(journal.run)
    expect(parsed?.skipped).toBe(2)
    expect(parsed!.events.slice(1).map((event) => event.kind)).toEqual(['budget-stop', 'waiting-until'])
    expect(parsed!.events[1]).toMatchObject(stop)
  })

  it('returns undefined for a run without a file and refuses a name that is not a run id', async () => {
    expect(await readRun('2026-10-06T01-00-00-000Z-000000')).toBeUndefined()
    mkdirSync(join(dataDir, 'autopilot'), { recursive: true })
    writeFileSync(join(scratch, 'outside.jsonl'), '')
    await expect(readRun('../../outside')).rejects.toThrow(/run id/)
  })
})

describe('listRuns', () => {
  it("lists a Project's runs from newest to oldest, whatever the order they were opened in", async () => {
    const open = (project: string, start: number, suffix: string) => openRun({ project, epic: EPIC }, { now: () => new Date(start), suffix: () => suffix })
    const middle = await open(PROJECT, T0 + 60_000, 'bbbbbb')
    const oldest = await open(PROJECT, T0, 'aaaaaa')
    const newest = await open(PROJECT, T0 + 120_000, 'cccccc')
    await open(OTHER_PROJECT, T0 + 90_000, 'dddddd')

    const runs = await listRuns(PROJECT)
    expect(runs.map((run) => run.run)).toEqual([newest.run, middle.run, oldest.run])
    expect(runs[0]).toEqual({ run: newest.run, project: PROJECT, epic: EPIC, epics: [EPIC], startedAt: new Date(T0 + 120_000).toISOString(), file: newest.file })
    expect((await listRuns(OTHER_PROJECT)).map((run) => run.project)).toEqual([OTHER_PROJECT])
  })

  it("readRecentRuns gives the events of the Project's newest runs, at most the limit, for the Wave estimate (worfy-throughput ticket 40)", async () => {
    expect(ESTIMATE_RUNS).toBe(30)
    const open = (project: string, start: number, suffix: string) => openRun({ project, epic: EPIC }, { now: () => new Date(start), suffix: () => suffix })
    const oldest = await open(PROJECT, T0, 'aaaaaa')
    const newest = await open(PROJECT, T0 + 120_000, 'cccccc')
    await newest.append({ kind: 'wave-started', wave: 1, tickets: ['01'] })
    await open(OTHER_PROJECT, T0 + 90_000, 'dddddd')

    const all = await readRecentRuns(PROJECT)
    expect(all.map((events) => events[0]?.run)).toEqual([newest.run, oldest.run])
    expect(all[0]!.map((event) => event.kind)).toEqual(['run-started', 'wave-started'])
    expect((await readRecentRuns(PROJECT, { limit: 1 })).map((events) => events[0]?.run)).toEqual([newest.run])
    expect(await readRecentRuns('nobody-00000000')).toEqual([])
  })

  it("readPastRuns gives the events of every run of the Project, newest first, past the 30 of the Wave estimate; a strict read fails on a journal that cannot be read (worfy-polish ticket 567)", async () => {
    const runs: string[] = []
    for (let n = 0; n <= ESTIMATE_RUNS; n += 1) runs.unshift((await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0 + n * 1000) })).run)
    await openRun({ project: OTHER_PROJECT, epic: EPIC }, { now: () => new Date(T0) })
    expect((await readPastRuns(PROJECT)).map((events) => events.map((event) => `${event.run} ${event.kind}`))).toEqual(runs.map((run) => [`${run} run-started`]))
    expect(await readPastRuns('nobody-00000000')).toEqual([])
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(fsp.readFile).mockImplementation(async (file, options) =>
      String(file).includes(runs.at(-1)!) ? Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })) : actual.readFile(file, options as BufferEncoding),
    )
    try {
      await expect(readPastRuns(PROJECT, { strict: true })).rejects.toThrow('EACCES')
    } finally {
      vi.mocked(fsp.readFile).mockImplementation(actual.readFile as typeof fsp.readFile)
    }
  })

  it('leaves out files that are not run journals or have no readable line', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    const dir = join(dataDir, 'autopilot')
    writeFileSync(join(dir, 'notes.jsonl'), readFileSync(journal.file))
    writeFileSync(join(dir, `${journal.run}.json`), readFileSync(journal.file))
    writeFileSync(join(dir, '2026-10-06T00-00-00-000Z-000000.jsonl'), '{"kind":"run-st')
    expect((await listRuns(PROJECT)).map((run) => run.run)).toEqual([journal.run])
  })

  it('skips a file removed between listing the folder and reading it', async () => {
    const kept = await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0), suffix: () => 'aaaaaa' })
    const removed = await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0 + 1000), suffix: () => 'bbbbbb' })
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(fsp.readFile).mockImplementation(async (file, options) => {
      if (String(file) === removed.file) rmSync(removed.file)
      return actual.readFile(file, options as BufferEncoding)
    })
    try {
      expect((await listRuns(PROJECT)).map((run) => run.run)).toEqual([kept.run])
    } finally {
      vi.mocked(fsp.readFile).mockImplementation(actual.readFile as typeof fsp.readFile)
    }
  })

  // worfy-polish ticket 518: the folder holds the journals of every Project.
  it('a journal the system refuses to read is left out with one line in the log; a strict read fails', async () => {
    const kept = await openRun({ project: PROJECT, epic: EPIC }, { now: () => new Date(T0), suffix: () => 'aaaaaa' })
    const refused = await openRun({ project: OTHER_PROJECT, epic: EPIC }, { now: () => new Date(T0 + 1000), suffix: () => 'bbbbbb' })
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const denied = (): Error => Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    vi.mocked(fsp.readFile).mockImplementation(async (file, options) => (String(file) === refused.file ? Promise.reject(denied()) : actual.readFile(file, options as BufferEncoding)))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect((await listRuns(PROJECT)).map((run) => run.run)).toEqual([kept.run])
      expect((await readRecentRuns(PROJECT)).map((events) => events[0]?.run)).toEqual([kept.run])
      expect(warn.mock.calls.map(([line]) => line)).toEqual([`[autopilot] ${refused.run}.jsonl could not be read and is left out of the runs`])
      await expect(readRecentRuns(PROJECT, { strict: true })).rejects.toThrow('EACCES')
    } finally {
      warn.mockRestore()
      vi.mocked(fsp.readFile).mockImplementation(actual.readFile as typeof fsp.readFile)
    }
  })

  it('returns no runs and creates nothing when the journal folder does not exist', async () => {
    expect(await listRuns(PROJECT)).toEqual([])
    expect(existsSync(dataDir)).toBe(false)
  })
})

describe('writes only to WORFY_DATA_DIR', () => {
  /** Every file and folder under `root`, with its content and modification time. */
  function snapshot(root: string): Record<string, string> {
    const out: Record<string, string> = {}
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        const stat = statSync(path)
        const key = relative(root, path)
        if (entry.isDirectory()) {
          out[`${key}/`] = String(stat.mtimeMs)
          walk(path)
        } else {
          out[key] = `${stat.mtimeMs} ${readFileSync(path, 'base64')}`
        }
      }
    }
    walk(root)
    return out
  }

  it('leaves a Project folder and WORFY_CLAUDE_HOME exactly as they were', async () => {
    for (const dir of [join(projectDir, '.scratch', EPIC, 'issues'), join(projectDir, 'docs', 'adr'), join(claudeHome, 'projects', 'p')]) {
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(join(projectDir, 'HANDOFF.md'), '# handoff\n')
    writeFileSync(join(projectDir, '.scratch', EPIC, 'issues', '01-x.md'), 'Status: open\n')
    writeFileSync(join(claudeHome, 'projects', 'p', 'session.jsonl'), '{}\n')
    const before = { project: snapshot(projectDir), claudeHome: snapshot(claudeHome), scratch: readdirSync(scratch).sort() }

    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0) })
    for (const fields of appended) await journal.append(fields)
    await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0 + 60_000) })
    await listRuns(PROJECT)
    await readRun(journal.run)

    expect({ project: snapshot(projectDir), claudeHome: snapshot(claudeHome), scratch: readdirSync(scratch).sort() }).toEqual({
      ...before,
      scratch: [...before.scratch, 'data'].sort(),
    })
    // Keys come from relative(), so they carry the separator of the system; a folder key ends in "/".
    expect(Object.keys(snapshot(dataDir)).every((path) => path === 'autopilot/' || path.startsWith(`autopilot${sep}`))).toBe(true)
  })
})
