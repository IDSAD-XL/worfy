// The Flight Recorder service (src/main/flight-recorder/service.ts; worfy-flight-recorder ticket 17): the
// Runs of a Project from the Journals of a temporary WORFY_DATA_DIR, and the timeline of one Run from all four
// readers — the night-Run fixture (test/fixtures/flight-recorder/night-run/: its Journal, its transcripts as
// WORFY_CLAUDE_HOME, its gate logs as the Harness home, gh through the stand-in of WORFY_GH) and small Runs
// written here. The live timeline runs on a clock and a timer of the test: ten Journal lines within one
// interval give one `runs.changed`, gh is read at most once a minute, a transcript is read on from where the
// last read stopped. Nothing reaches GitHub, no real Claude Code or Agent SDK runs, git is a stand-in.
import { symlinkSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/registry'
import { readNewLines } from '../../src/main/claude-home/tail'
import { GITHUB_READ_INTERVAL_MS } from '../../src/main/flight-recorder/github'
import { FlightRecorder, RECOMPUTE_INTERVAL_MS, type FlightRecorderOptions, type RunProfile, type RunSubscriber } from '../../src/main/flight-recorder/service'
import { accountAuth, ghRunner, PrTracker } from '../../src/main/github/prs'
import type { HistoryPart } from '../../src/main/vendors/history'
import { SubagentParse, TranscriptParse } from '../../src/shared/flight-recorder/from-transcript'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { runViewSchema, type RunView } from '../../src/shared/ipc/runs'
import type { TranscriptEntry } from '../../src/shared/transcript/parse'
import { markFilePath } from '../../src/main/workflow/marks'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { writeBigTranscript } from '../big-transcript'
import { shapedSession, writeShapedSession } from './flight-recorder-shaped-transcript'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const FIXTURES = join(__dirname, '..', 'fixtures', 'flight-recorder')
const NIGHT = join(FIXTURES, 'night-run')
const STAND_IN = join(FIXTURES, 'gh-night-run.mjs')
const NIGHT_RUN = '2026-10-17T22-29-32-707Z-58e783'
const NIGHT_PROJECT = 'CanvasForAI-38cb72ec'
const NIGHT_ROOT = '/Users/someone/Stuff/CanvasForAI'
// The fixture's verdict comments are by `owner`, the anonymised owner of the repository.
const ACCOUNT = 'owner'
const MINUTE = 60_000

// A token the developer's shell exports must reach no stand-in: it logs GH_TOKEN.
beforeEach(() => {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-fr-service-')))
})
afterAll(async () => {
  await removeTestTree(base)
})

let folders = 0
async function folder(name: string): Promise<string> {
  const path = join(base, `${name}-${++folders}`)
  await mkdir(path, { recursive: true })
  return path
}

const profileOf = (over: Partial<RunProfile> = {}): RunProfile => ({ name: 'worfy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: ACCOUNT, accountReason: null, crossMachineGate: null, reason: null, ...over })

/** git as a stand-in: no repository answers anything (exit 128), so no Ticket without a PR has local verdicts. */
const noGit: NonNullable<FlightRecorderOptions['git']> = async () => ({ code: 128, stdout: '' })

/** gh through the PR tracker as the app builds it, on the stand-in; `calls()` — the `pr list` calls it got. */
async function ghWorld() {
  const dir = await folder('gh')
  const log = join(dir, 'calls.jsonl')
  const failFile = join(dir, 'fail')
  await writeFile(log, '')
  const run = ghRunner({ processEnv: { WORFY_GH: STAND_IN }, env: async () => ({ ...process.env, FR_GH_DIR: join(NIGHT, 'gh'), FR_GH_LOG: log, FR_GH_FAIL: failFile, FR_GH_ACCOUNT: ACCOUNT, FR_GH_TOKEN: 'token' }) })
  const tracker = new PrTracker({ run, auth: accountAuth({ account: () => Promise.resolve(ACCOUNT), run }) })
  const prLists = async (): Promise<number> =>
    (await readFile(log, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .filter((line) => (JSON.parse(line) as { args: string[] }).args.slice(0, 2).join(' ') === 'pr list').length
  // gh runs in a folder that exists: the night Run's root (/Users/someone/…) is only a name.
  return { gh: (_root: string, args: readonly string[]) => tracker.gh(dir, args), prLists, fail: (text: string) => writeFile(failFile, text), heal: () => rm(failFile, { force: true }) }
}

/** A subscriber that keeps what it got. */
function collector(id: number | string = 1): RunSubscriber & { views: RunView[] } {
  const views: RunView[] = []
  return { id, views, send: (view) => views.push(view) }
}

/** The timer of the test: `fire()` runs one step of the live timeline and waits for it. */
function manualTimer() {
  const state: { tick: (() => Promise<void>) | null; ms: number | null } = { tick: null, ms: null }
  const schedule: NonNullable<FlightRecorderOptions['schedule']> = (tick, ms) => {
    state.tick = tick
    state.ms = ms
    return () => {
      state.tick = null
    }
  }
  return { state, schedule, fire: async () => state.tick?.() }
}

const journalLine = (event: Record<string, unknown>): string => formatJournalLine(event as JournalEvent)

async function writeJournal(dataDir: string, run: string, events: readonly Record<string, unknown>[]): Promise<string> {
  const dir = join(dataDir, 'autopilot')
  await mkdir(dir, { recursive: true })
  const file = join(dir, `${run}.jsonl`)
  await writeFile(file, events.map(journalLine).join(''))
  return file
}

describe('the Runs of a Project', () => {
  it('lists them newest first, keeps one Epic with the filter, and never shows a Run of another Project', async () => {
    const data = await folder('data')
    const run = (day: string, suffix: string) => makeRunId(new Date(`2026-10-${day}T10:00:00.000Z`), suffix)
    const start = (id: string, project: string, epic: string, day: string) => [
      { at: `2026-10-${day}T10:00:00.000Z`, run: id, project, epic, kind: 'run-started' },
      { at: `2026-10-${day}T10:00:01.000Z`, run: id, project, epic, kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
    ]
    const [a, b, c, other] = [run('01', 'aaaaaa'), run('02', 'bbbbbb'), run('03', 'cccccc'), run('04', 'dddddd')]
    await writeJournal(data, a, start(a, 'p-1', 'alpha', '01'))
    await writeJournal(data, b, start(b, 'p-1', 'beta', '02'))
    await writeJournal(data, c, [...start(c, 'p-1', 'alpha', '03'), { at: '2026-10-03T11:00:00.000Z', run: c, project: 'p-1', epic: 'alpha', kind: 'run-stopped', reason: 'tickets-done' }])
    await writeJournal(data, other, start(other, 'p-2', 'alpha', '04'))
    const projectRoot = (id: string): string => {
      if (id !== 'p-1' && id !== 'p-2') throw new Error(`no Project ${id}`)
      return base
    }
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot, profile: async () => profileOf(), gh: async () => '[]', running: () => false, git: noGit })

    const all = await recorder.list('p-1')
    expect(all.map((item) => [item.run, item.epic])).toEqual([
      [c, 'alpha'],
      [b, 'beta'],
      [a, 'alpha'],
    ])
    expect(all[0]).toMatchObject({ startedAt: '2026-10-03T10:00:00.000Z', stoppedAt: '2026-10-03T11:00:00.000Z', reason: 'tickets-done', live: false, tickets: ['alpha/01', 'alpha/02'] })
    expect(all[2]).toMatchObject({ stoppedAt: null, reason: null })
    expect((await recorder.list('p-1', 'alpha')).map((item) => item.run)).toEqual([c, a])
    expect((await recorder.list('p-2')).map((item) => item.run)).toEqual([other])
    // A Project that is not in the list shows no Runs, though Journals name it.
    await writeJournal(data, run('05', 'eeeeee'), start(run('05', 'eeeeee'), 'p-9', 'alpha', '05'))
    await expect(recorder.list('p-9')).rejects.toThrow('no Project p-9')
    // Nor is the timeline of another Project's Run found by its id.
    await expect(recorder.view('p-1', other)).rejects.toThrow(`there is no Run ${other} of this Project`)
    await expect(recorder.view('p-1', '../escape')).rejects.toThrow('there is no Run')
  })

  it('a Run is live while Autopilot works on its Epic, it has no run-stopped and it is the newest', async () => {
    const data = await folder('data')
    const older = makeRunId(new Date('2026-10-01T10:00:00.000Z'), 'aaaaaa')
    const newer = makeRunId(new Date('2026-10-02T10:00:00.000Z'), 'bbbbbb')
    for (const [id, day] of [
      [older, '01'],
      [newer, '02'],
    ] as const)
      await writeJournal(data, id, [{ at: `2026-10-${day}T10:00:00.000Z`, run: id, project: 'p-1', epic: 'alpha', kind: 'run-started' }])
    let running = true
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf(), gh: async () => '[]', running: (project, epic) => running && project === 'p-1' && epic === 'alpha', git: noGit })
    expect((await recorder.list('p-1')).map((item) => item.live)).toEqual([true, false])
    running = false
    expect((await recorder.list('p-1')).map((item) => item.live)).toEqual([false, false])
  })

  it('a Run over a queue of Epics: the filter by its second Epic finds it, it names its Epics, and it is live while Autopilot is on its second Epic (worfy-autopilot-queue ticket 18)', async () => {
    const data = await folder('data')
    const id = makeRunId(new Date('2026-10-05T10:00:00.000Z'), 'abcdef')
    const at = (hhmm: string) => `2026-10-05T${hhmm}:00.000Z`
    const on = (epic: string, hhmm: string, kind: string, fields: Record<string, unknown> = {}) => ({ at: at(hhmm), run: id, project: 'p-1', epic, kind, ...fields })
    await writeJournal(data, id, [
      on('alpha', '10:00', 'run-started', { epics: ['alpha', 'beta'] }),
      on('alpha', '10:01', 'wave-started', { wave: 1, tickets: ['01'] }),
      on('alpha', '10:10', 'wave-finished', { wave: 1, tickets: ['01'] }),
      on('alpha', '10:10', 'queue-changed', { added: ['gamma'] }),
      on('alpha', '10:11', 'epic-finished', { outcome: 'done' }),
      on('beta', '10:11', 'epic-started', { index: 2, of: 3 }),
      on('beta', '10:12', 'wave-started', { wave: 1, tickets: ['01'] }),
    ])
    let epicNow = 'beta'
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf(), gh: async () => '[]', running: (project, epic) => project === 'p-1' && epic === epicNow, git: noGit })
    for (const epic of ['alpha', 'beta', 'gamma']) expect((await recorder.list('p-1', epic)).map((item) => item.run), epic).toEqual([id])
    expect(await recorder.list('p-1', 'delta')).toEqual([])
    const [item] = await recorder.list('p-1')
    expect(item).toMatchObject({ epic: 'alpha', epics: ['alpha', 'beta', 'gamma'], live: true, tickets: ['alpha/01', 'beta/01'] })
    // Autopilot on another Epic of the Project: not this Run.
    epicNow = 'delta'
    expect((await recorder.list('p-1')).map((each) => each.live)).toEqual([false])
    const view = await recorder.view('p-1', id)
    expect(view.epics).toEqual(['alpha', 'beta', 'gamma'])
    expect(view.timeline.spans.filter((span) => span.kind === 'wave').map((span) => span.name)).toEqual(['Wave 1 · alpha', 'Wave 1 · beta'])
  })

  describe('a Run over a queue with Ticket 01 in two Epics reads each Ticket by its own Epic (worfy-polish ticket 62)', () => {
    const at = (hhmm: string) => `2026-10-06T${hhmm}:00.000Z`
    async function queueRun(data: string): Promise<string> {
      const id = makeRunId(new Date(at('10:00')), 'fedcba')
      const on = (epic: string, hhmm: string, kind: string, fields: Record<string, unknown> = {}) => ({ at: at(hhmm), run: id, project: 'p-1', epic, kind, ...fields })
      await writeJournal(data, id, [
        on('alpha', '10:00', 'run-started', { epics: ['alpha', 'beta'] }),
        on('alpha', '10:01', 'wave-started', { wave: 1, tickets: ['01'] }),
        on('alpha', '10:02', 'ticket-status', { ticket: '01', state: 'claimed' }),
        on('alpha', '10:10', 'wave-finished', { wave: 1, tickets: ['01'] }),
        on('alpha', '10:11', 'epic-finished', { outcome: 'done' }),
        on('beta', '10:11', 'epic-started', { index: 2, of: 2 }),
        on('beta', '10:12', 'wave-started', { wave: 1, tickets: ['01'] }),
        on('beta', '10:13', 'ticket-status', { ticket: '01', state: 'claimed' }),
        on('beta', '10:20', 'wave-finished', { wave: 1, tickets: ['01'] }),
        on('beta', '10:21', 'run-stopped', { reason: 'tickets-done' }),
      ])
      return id
    }
    const ticketSpans = (view: RunView, ticket: string) => view.timeline.spans.filter((span) => span.links.ticket === ticket)

    it('the Ticket of the second Epic gets the PR of the branch its own Branch: line names', async () => {
      const data = await folder('data')
      const id = await queueRun(data)
      const asked: string[] = []
      // alpha/01 keeps its default branch; beta/01 names its own.
      const branches = async (_root: string, epic: string) => new Map([[1, epic === 'beta' ? 'beta/feature-x' : `${epic}/01`]])
      const gh = async (_root: string, args: readonly string[]): Promise<string> => {
        if (args[0] !== 'pr') return '[]'
        const head = args[args.indexOf('--head') + 1]!
        asked.push(head)
        return head === 'beta/feature-x' ? JSON.stringify([{ number: 42, headRefName: head, state: 'OPEN', createdAt: at('10:15'), commits: [] }]) : '[]'
      }
      const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf(), gh, running: () => false, git: noGit, branches })
      const view = await recorder.view('p-1', id)
      expect(asked.sort()).toEqual(['alpha/01', 'beta/feature-x'])
      expect(ticketSpans(view, 'beta/01').some((span) => span.links.pr === 42)).toBe(true)
      expect(ticketSpans(view, 'alpha/01').some((span) => span.links.pr === 42)).toBe(false)
    })

    it('a PR from somebody else\'s fork is on the timeline of the Ticket whose `PR:` line names it, and of no other (worfy-polish ticket 593)', async () => {
      const data = await folder('data')
      const id = await queueRun(data)
      const gh = async (_root: string, args: readonly string[]): Promise<string> => {
        if (args[0] === 'api') return 'octo-user\n'
        if (args[0] !== 'pr') return '[]'
        const head = args[args.indexOf('--head') + 1]!
        const number = head === 'beta/01' ? 42 : 41
        return JSON.stringify([{ number, url: `https://github.com/example/demo/pull/${number}`, headRefName: head, state: 'OPEN', createdAt: at('10:15'), commits: [], isCrossRepository: true, headRepositoryOwner: { login: 'stranger' } }])
      }
      const tickets = async () => [{ epic: 'alpha', num: 1 }, { epic: 'beta', num: 1, pr: 42 }]
      const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf(), gh, running: () => false, git: noGit, tickets })
      const view = await recorder.view('p-1', id)
      expect(view.github.state).toBe('answered')
      expect(ticketSpans(view, 'beta/01').some((span) => span.links.pr === 42)).toBe(true)
      expect(view.timeline.spans.some((span) => span.links.pr === 41)).toBe(false)
    })

    it('a PR of a fork while gh never said its account: that Ticket alone says GitHub did not answer, with the reason, the other keeps its PR (worfy-polish ticket 593)', async () => {
      const data = await folder('data')
      const id = await queueRun(data)
      const gh = async (_root: string, args: readonly string[]): Promise<string> => {
        if (args[0] === 'api') throw new Error('HTTP 403')
        if (args[0] !== 'pr') return '[]'
        const head = args[args.indexOf('--head') + 1]!
        const pr = { number: 42, headRefName: head, state: 'OPEN', createdAt: at('10:15'), commits: [], isCrossRepository: false }
        return JSON.stringify([head === 'beta/01' ? pr : { ...pr, number: 41, createdAt: at('10:05'), isCrossRepository: true, headRepositoryOwner: { login: 'octo-user' } }])
      }
      const git = vi.fn(noGit)
      const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf(), gh, running: () => false, git })
      const view = await recorder.view('p-1', id)
      expect(view.github.state).toBe('answered')
      expect(ticketSpans(view, 'beta/01').some((span) => span.links.pr === 42)).toBe(true)
      expect(view.timeline.spans.filter((span) => span.lost === 'github-no-answer').map((span) => [span.links.ticket, span.kind, span.note])).toEqual([['alpha/01', 'ci', 'gh api user did not say which account gh runs as: HTTP 403']])
      // Not a Ticket without a PR: git is asked for no verdict of it.
      expect(git.mock.calls.filter((call: unknown[]) => (call[1] as string[]).join(' ') !== 'remote get-url origin')).toEqual([])
    })

    it('the Ticket of the second Epic without a PR reads its own marks file, beta-01', async () => {
      const data = await folder('data')
      const id = await queueRun(data)
      const harnessHome = await folder('harness')
      // Both marks files are broken on purpose: the reader names each file it read in its warning, so the
      // warnings say which file each Ticket read (a Ticket without a head shows no mark on the timeline).
      const files = [markFilePath(harnessHome, 'worfy', 'alpha', '01'), markFilePath(harnessHome, 'worfy', 'beta', '01')]
      for (const file of files) {
        await mkdir(join(file, '..'), { recursive: true })
        await writeFile(file, 'not json')
      }
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome, projectRoot: () => base, profile: async () => profileOf({ mode: 'silent' }), gh: async () => '[]', running: () => false, git: noGit })
        await recorder.view('p-1', id)
        const read = files.filter((file) => warn.mock.calls.some(([message]) => String(message).includes(`the marks of ${file} `)))
        expect(read).toEqual(files)
      } finally {
        warn.mockRestore()
      }
    })

    it('a Ticket the Run only queued (status open, never worked) reads no marks file: only alpha-01 is read', async () => {
      const data = await folder('data')
      const id = makeRunId(new Date(at('10:00')), 'abcdef')
      const on = (epic: string, hhmm: string, kind: string, fields: Record<string, unknown> = {}) => ({ at: at(hhmm), run: id, project: 'p-1', epic, kind, ...fields })
      await writeJournal(data, id, [
        on('alpha', '10:00', 'run-started', { epics: ['alpha', 'beta'] }),
        on('alpha', '10:01', 'wave-started', { wave: 1, tickets: ['01'] }),
        on('alpha', '10:02', 'ticket-status', { ticket: '01', state: 'claimed' }),
        on('alpha', '10:10', 'wave-finished', { wave: 1, tickets: ['01'] }),
        on('alpha', '10:11', 'epic-finished', { outcome: 'done' }),
        on('beta', '10:11', 'epic-started', { index: 2, of: 2 }),
        on('beta', '10:12', 'wave-started', { wave: 1, tickets: ['01'] }),
        // beta/01 stays in the queue: its only status is open, the Run never worked on it.
        on('beta', '10:13', 'ticket-status', { ticket: '01', state: 'open' }),
        on('beta', '10:20', 'run-stopped', { reason: 'stopped' }),
      ])
      const harnessHome = await folder('harness')
      // Both marks files are broken on purpose: a read one is named in a warning, an unread one never is.
      const alpha = markFilePath(harnessHome, 'worfy', 'alpha', '01')
      const beta = markFilePath(harnessHome, 'worfy', 'beta', '01')
      for (const file of [alpha, beta]) {
        await mkdir(join(file, '..'), { recursive: true })
        await writeFile(file, 'not json')
      }
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome, projectRoot: () => base, profile: async () => profileOf({ mode: 'silent' }), gh: async () => '[]', running: () => false, git: noGit })
        await recorder.view('p-1', id)
        const named = (file: string) => warn.mock.calls.some(([message]) => String(message).includes(`the marks of ${file} `))
        expect(named(alpha)).toBe(true)
        expect(named(beta)).toBe(false)
      } finally {
        warn.mockRestore()
      }
    })
  })
})

describe('the timeline of the night Run', () => {
  const nightRecorder = async (gh: FlightRecorderOptions['gh'], profile: RunProfile = profileOf(), over: Partial<FlightRecorderOptions> = {}) =>
    new FlightRecorder({
      env: { WORFY_DATA_DIR: join(NIGHT, 'data'), WORFY_CLAUDE_HOME: join(NIGHT, 'claude') },
      harnessHome: join(NIGHT, 'harness'),
      projectRoot: (projectId) => {
        if (projectId !== NIGHT_PROJECT) throw new Error(`no Project ${projectId}`)
        return NIGHT_ROOT
      },
      profile: async () => profile,
      gh,
      running: () => false,
      git: noGit,
      now: () => Date.parse('2026-11-01T10:00:00Z'),
      ...over,
    })

  it('is the tree Run → Wave → Ticket → Stage → work from the Journal, the transcripts, GitHub and the gate logs, with its summary', async () => {
    const world = await ghWorld()
    const view = await (await nightRecorder(world.gh)).view(NIGHT_PROJECT, NIGHT_RUN)
    const { spans } = view.timeline
    const byId = new Map(spans.map((span) => [span.id, span]))
    const kinds = (kind: string) => spans.filter((span) => span.kind === kind)

    expect(view).toMatchObject({ projectId: NIGHT_PROJECT, run: NIGHT_RUN, epic: 'worfy-pipeline', github: { state: 'answered', account: ACCOUNT, accountReason: null }, profileReason: null })
    expect(view.timeline.live).toBe(false)
    const [run] = kinds('run')
    expect(run).toMatchObject({ parent: null, start: Date.parse('2026-10-17T22:29:32.707Z'), end: Date.parse('2026-10-18T03:17:34.592Z') })
    expect(kinds('wave').map((span) => [span.parent, span.links.wave])).toEqual([
      [run!.id, 1],
      [run!.id, 2],
    ])
    expect(kinds('ticket').map((span) => span.links.ticket).sort()).toEqual(['worfy-pipeline/03', 'worfy-pipeline/04', 'worfy-pipeline/05', 'worfy-pipeline/07'])
    for (const stage of kinds('stage')) expect(byId.get(stage.parent!)?.kind, stage.name).toBe('ticket')

    // Work of each source hangs off a Stage of its Ticket: agents (transcripts), CI (GitHub), gate runs (gate logs).
    const placed = (kind: string) => kinds(kind).filter((span) => span.lost === null && byId.get(span.parent ?? '')?.kind === 'stage')
    expect(placed('agent').length).toBeGreaterThan(0)
    expect(placed('ci').length).toBeGreaterThan(0)
    expect(placed('gate').map((span) => span.links.ticket).sort()).toEqual(['worfy-pipeline/03', 'worfy-pipeline/07'])
    const agent = placed('agent')[0]!
    const stage = byId.get(agent.parent!)!
    const ticket = byId.get(stage.parent!)!
    expect([agent.kind, stage.kind, ticket.kind, byId.get(ticket.parent!)?.kind]).toEqual(['agent', 'stage', 'ticket', 'run'])
    expect(kinds('orchestrator-turn').length).toBeGreaterThan(0)
    expect(spans.filter((span) => span.lost === 'github-no-answer')).toEqual([])

    expect(view.summary.topStages).toHaveLength(3)
    expect(view.summary.runDuration).toBe(Date.parse('2026-10-18T03:17:34.592Z') - Date.parse('2026-10-17T22:29:32.707Z'))
    expect(view.summary.work.map((row) => row.subkind)).toEqual(expect.arrayContaining(['implementer', 'ci', 'gate']))
  })

  it('is there when gh fails, with «GitHub did not answer» on the PR and CI spans; «Retry» runs gh at once and the label goes', async () => {
    const world = await ghWorld()
    await world.fail('error connecting to api.github.com')
    // The Tickets have branches and git answers: without gh's answer no Ticket counts as one without a PR.
    const git = vi.fn(async () => ({ code: 0, stdout: '' }))
    const branches = async () => new Map([3, 4, 5, 7].map((num) => [num, `worfy-pipeline/0${num}`]))
    const recorder = await nightRecorder(world.gh, profileOf(), { git, branches })
    const subscriber = collector()
    const view = await recorder.open(NIGHT_PROJECT, NIGHT_RUN, subscriber)
    expect(view.github).toMatchObject({ state: 'no-answer', reason: expect.stringContaining('error connecting to api.github.com') })
    expect(view.timeline.spans.filter((span) => span.kind === 'ticket')).toHaveLength(4)
    // The label is a CI span of each Ticket, under the Ticket: the PR stages are not known.
    const byId = new Map(view.timeline.spans.map((span) => [span.id, span]))
    const noAnswer = view.timeline.spans.filter((span) => span.lost === 'github-no-answer').map((span) => [span.kind, span.name, span.links.ticket ?? null, byId.get(span.parent ?? '')?.kind ?? null])
    expect(noAnswer).toEqual(['03', '07', '04', '05'].map((num) => ['ci', 'CI', `worfy-pipeline/${num}`, 'ticket']))
    // Only the address of the repository's page is asked of git (RunView.repoUrl), no verdict of a Ticket.
    expect(git.mock.calls.filter((call: unknown[]) => (call[1] as string[]).join(' ') !== 'remote get-url origin')).toEqual([])
    const before = await world.prLists()

    await world.heal()
    // The clock has not moved: without «Retry» the answer of the failed read stands for a minute.
    expect((await recorder.view(NIGHT_PROJECT, NIGHT_RUN)).github.state).toBe('no-answer')
    expect(await world.prLists()).toBe(before)
    const retried = await recorder.retry(NIGHT_PROJECT, NIGHT_RUN)
    expect(await world.prLists()).toBeGreaterThan(before)
    expect(retried.github.state).toBe('answered')
    expect(retried.timeline.spans.some((span) => span.lost === 'github-no-answer')).toBe(false)
    // The window that holds the Run open gets it too.
    expect(subscriber.views.map((each) => each.github.state)).toEqual(['answered'])
    recorder.dispose()
  })

  it('gives the address of the repository page from remote origin of the Project root: an SSH remote as https, without .git; null without one', async () => {
    const world = await ghWorld()
    const asked: string[] = []
    const origin = (url: string): NonNullable<FlightRecorderOptions['git']> =>
      async (cwd, args) => {
        asked.push(`${cwd}: ${args.join(' ')}`)
        return args.join(' ') === 'remote get-url origin' ? { code: 0, stdout: `${url}\n` } : { code: 128, stdout: '' }
      }
    const ssh = await (await nightRecorder(world.gh, profileOf(), { git: origin('git@github.com:someone/worfy.git') })).view(NIGHT_PROJECT, NIGHT_RUN)
    expect(ssh.repoUrl).toBe('https://github.com/someone/worfy')
    expect(asked).toContain(`${NIGHT_ROOT}: remote get-url origin`)
    const https = await (await nightRecorder(world.gh, profileOf(), { git: origin('https://ghe.example.com/team/app.git') })).view(NIGHT_PROJECT, NIGHT_RUN)
    expect(https.repoUrl).toBe('https://ghe.example.com/team/app')
    // worfy-polish 498: an alias of the ssh config is the host it stands for.
    const alias = await (await nightRecorder(world.gh, profileOf(), { git: origin('git@github.com-worfy-test:someone/worfy.git'), sshHost: async () => 'github.com' })).view(NIGHT_PROJECT, NIGHT_RUN)
    expect(alias.repoUrl).toBe('https://github.com/someone/worfy')
    // No remote origin (git fails), or one that is a folder: no address, the screen shows the PR and the commit as text.
    expect((await (await nightRecorder(world.gh)).view(NIGHT_PROJECT, NIGHT_RUN)).repoUrl).toBeNull()
    expect((await (await nightRecorder(world.gh, profileOf(), { git: origin('/srv/git/worfy.git') })).view(NIGHT_PROJECT, NIGHT_RUN)).repoUrl).toBeNull()
  })
})

// ── a live Run written here ──────────────────────────────────────────────────

const SESSION = 'aaaaaaaa-0000-4000-8000-000000000001'
const T0 = Date.parse('2026-11-01T10:00:00.000Z')
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString()
const record = (root: string, seconds: number, value: Record<string, unknown>): string => `${JSON.stringify({ timestamp: at(seconds), cwd: root, sessionId: SESSION, ...value })}\n`

/** The Orchestrator's transcript of the live Run: the Wave's prompt and the `Agent` call of impl-01. */
function orchestratorLines(root: string): string {
  return [
    record(root, 1, { type: 'user', message: { role: 'user', content: '/worfy:epic-wave tickets 01 of epic e' } }),
    record(root, 2, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Agent', input: { name: 'impl-01', subagent_type: 'worfy:implementer', run_in_background: true } }] } }),
    record(root, 2, { type: 'user', toolUseResult: { status: 'async_launched', agentId: 'a1' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Async agent launched' }] } }),
  ].join('')
}

async function liveWorld({ session = true }: { session?: boolean } = {}) {
  const data = await folder('data')
  const home = await folder('claude')
  const root = await folder('repo')
  const run = makeRunId(new Date(T0), 'eeeeee')
  const project = 'live-0a1b2c3d'
  const journal = await writeJournal(data, run, [
    { at: at(0), run, project, epic: 'e', kind: 'run-started' },
    { at: at(1), run, project, epic: 'e', kind: 'wave-started', wave: 1, tickets: ['01'], text: '/worfy:epic-wave tickets 01 of epic e', ...(session ? { session: SESSION } : {}) },
  ])
  const dir = join(home, 'projects', projectDirName(root))
  await mkdir(join(dir, SESSION, 'subagents'), { recursive: true })
  const transcript = join(dir, `${SESSION}.jsonl`)
  await writeFile(transcript, orchestratorLines(root))
  const worktree = join(root, '.claude', 'worktrees', '01')
  await mkdir(worktree, { recursive: true })
  return { data, home, root, run, project, journal, transcript, worktree, subagents: join(dir, SESSION, 'subagents') }
}

/** A pause a test opens: `wait` stops a reader at `reached` until `release`. */
function hold() {
  let release!: () => void
  let arrived!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const reached = new Promise<void>((resolve) => {
    arrived = resolve
  })
  return {
    reached,
    release,
    wait: () => {
      arrived()
      return released
    },
  }
}

/** The branches of the Tickets, read in every compute: one waits for each pause in `holds`, in turn. */
const holdingBranches =
  (holds: ReturnType<typeof hold>[]): NonNullable<FlightRecorderOptions['branches']> =>
  async () => {
    await holds.shift()?.wait()
    return new Map()
  }

/** A recorder over a live world, on the test's timer and clock. */
async function liveRecorder(world: Awaited<ReturnType<typeof liveWorld>>, timer: ReturnType<typeof manualTimer>, over: Partial<FlightRecorderOptions> = {}): Promise<FlightRecorder> {
  return new FlightRecorder({
    env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home },
    harnessHome: await folder('harness'),
    projectRoot: () => world.root,
    profile: async () => profileOf(),
    gh: async () => '[]',
    running: () => true,
    git: noGit,
    now: () => T0 + 10_000,
    schedule: timer.schedule,
    ...over,
  })
}

describe('the live timeline', () => {
  it(`recomputes on new Journal lines at most once per ${RECOMPUTE_INTERVAL_MS / 1000} s, reads gh at most once a minute, and reads a transcript on from where it stopped`, async () => {
    const world = await liveWorld()
    const gh = await ghWorld()
    const timer = manualTimer()
    let now = T0 + 10_000
    const reads: { file: string; from: number }[] = []
    const tail: typeof readNewLines = async (file, cursor, options) => {
      reads.push({ file, from: cursor?.offset ?? 0 })
      return readNewLines(file, cursor, options)
    }
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home },
      harnessHome: await folder('harness'),
      projectRoot: () => world.root,
      profile: async () => profileOf(),
      gh: gh.gh,
      running: () => true,
      git: noGit,
      now: () => now,
      schedule: timer.schedule,
      tail,
    })
    const subscriber = collector()
    const opened = await recorder.open(world.project, world.run, subscriber)
    expect(opened.timeline.live).toBe(true)
    expect(timer.state.ms).toBe(5_000)
    const ghAtOpen = await gh.prLists()
    expect(ghAtOpen).toBe(1)
    const firstRead = reads.filter((read) => read.file === world.transcript)
    expect(firstRead).toEqual([{ file: world.transcript, from: 0 }])

    // Ten Journal lines within one interval: nothing until the timer's step, then one runs.changed.
    for (let n = 0; n < 10; n++) await appendFile(world.journal, journalLine({ at: at(11 + n * 0.4), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    expect(subscriber.views).toHaveLength(0)
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    expect(subscriber.views).toHaveLength(1)
    // Nothing new: no recompute, no event.
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    expect(subscriber.views).toHaveLength(1)

    // A transcript line: read from where the last read stopped, not from the start, and only it is
    // parsed (worfy-flight-recorder ticket 27): the parse of the lines before is kept.
    const appended = vi.spyOn(TranscriptParse.prototype, 'append')
    const parsed = () => appended.mock.calls.reduce((sum, [lines]) => sum + lines.length, 0)
    const size = (await readFile(world.transcript)).length
    await appendFile(world.transcript, record(world.root, 30, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'waiting for impl-01' }] } }))
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    expect(subscriber.views).toHaveLength(2)
    expect(reads.filter((read) => read.file === world.transcript).at(-1)).toEqual({ file: world.transcript, from: size })
    expect(parsed()).toBe(1)
    // What was read before and the new line make the timeline a full read of the files makes.
    const sameAsFull = async () => {
      const live = subscriber.views.at(-1)!.timeline.spans
      expect(live.some((span) => span.kind === 'agent' && span.name === 'impl-01')).toBe(true)
      expect(live.filter((span) => span.kind === 'orchestrator-turn').length).toBeGreaterThan(0)
      expect(live).toEqual((await recorder.view(world.project, world.run)).timeline.spans)
    }
    await sameAsFull()
    // gh has not been read again within the minute, however often the timeline was recomputed.
    expect(await gh.prLists()).toBe(ghAtOpen)

    // A line half written: one step looks at it, the next ones do not until it grows again.
    await appendFile(world.transcript, '{"type":"assistant","timestamp":')
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    const afterHalf = subscriber.views.length
    for (let n = 0; n < 3; n++) {
      now += RECOMPUTE_INTERVAL_MS
      await timer.fire()
    }
    expect(subscriber.views).toHaveLength(afterHalf)

    // A minute after the read gh is read again, and the timeline goes out with its answer.
    now = T0 + 10_000 + MINUTE
    await timer.fire()
    expect(await gh.prLists()).toBe(ghAtOpen + 1)
    expect(subscriber.views).toHaveLength(afterHalf + 1)

    // The transcript replaced by another file (a rewrite, a restore): read again from its start, nothing kept of the old one.
    const replacement = `${world.transcript}.new`
    await writeFile(replacement, orchestratorLines(world.root) + record(world.root, 50, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'impl-01 is back' }] } }))
    await rename(replacement, world.transcript)
    appended.mockClear()
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    expect(subscriber.views).toHaveLength(afterHalf + 2)
    // Parsed again from its start: every line of the new file.
    expect(parsed()).toBe((await readFile(world.transcript, 'utf8')).split('\n').filter(Boolean).length)
    appended.mockRestore()
    await sameAsFull()

    // The Run stops while Autopilot still works on the Epic: the run-stopped line ends it, the last
    // timeline is not live, and the timer stops with it.
    await appendFile(world.journal, journalLine({ at: at(80), run: world.run, project: world.project, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' }))
    now += RECOMPUTE_INTERVAL_MS
    await timer.fire()
    expect(subscriber.views.at(-1)?.timeline.live).toBe(false)
    expect(timer.state.tick).toBeNull()
    recorder.dispose()
  })

  it('reads remote origin once per open Run — for the repository page and the marks file — and again only on «Retry»', async () => {
    const world = await liveWorld()
    // Ticket 01 was worked on and the Project ends without a PR: the marks file asks whether there is an origin too.
    await appendFile(world.journal, journalLine({ at: at(2), run: world.run, project: world.project, epic: 'e', kind: 'ticket-status', ticket: '01', state: 'claimed' }))
    const timer = manualTimer()
    let now = T0 + 10_000
    let origins = 0
    const git: NonNullable<FlightRecorderOptions['git']> = async (_cwd, args) => {
      if (args.join(' ') !== 'remote get-url origin') return { code: 128, stdout: '' }
      origins += 1
      return { code: 0, stdout: 'git@github.com:someone/live.git\n' }
    }
    const recorder = await liveRecorder(world, timer, { git, profile: async () => profileOf({ finish: 'local-green' }), now: () => now })
    const subscriber = collector()
    expect((await recorder.open(world.project, world.run, subscriber)).repoUrl).toBe('https://github.com/someone/live')
    expect(origins).toBe(1)
    for (let step = 0; step < 3; step++) {
      await appendFile(world.journal, journalLine({ at: at(20 + step), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
      now += RECOMPUTE_INTERVAL_MS
      await timer.fire()
    }
    expect(subscriber.views.map((view) => view.repoUrl)).toEqual(Array(3).fill('https://github.com/someone/live'))
    expect(origins).toBe(1)
    await recorder.retry(world.project, world.run)
    expect(origins).toBe(2)
    recorder.dispose()
  })

  // worfy-polish 537: the screen stood on Wave 1 of a Run that went on.
  it('a Run cut off by a restart and open on screen is followed again once Autopilot continues it; one that stopped is not looked at', async () => {
    const data = await folder('data')
    const id = makeRunId(new Date('2026-10-05T10:00:00.000Z'), 'abcdef')
    const line = (at: string, kind: string, fields: object = {}) => ({ at: `2026-10-05T${at}.000Z`, run: id, project: 'p-1', epic: 'alpha', kind, ...fields })
    const file = await writeJournal(data, id, [line('10:00:00', 'run-started'), line('10:01:00', 'wave-started', { wave: 1, tickets: ['01'] }), line('10:30:00', 'run-suspended', { cause: 'update', wave: 1, tickets: ['01'], wait: null })])
    let running = false
    const timer = manualTimer()
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: await folder('claude') },
      harnessHome: await folder('harness'),
      projectRoot: () => base,
      profile: async () => profileOf({ mode: 'silent', finish: 'local-green', account: null }),
      gh: async () => '[]',
      running: () => running,
      git: noGit,
      now: () => Date.parse('2026-10-05T10:40:00.000Z'),
      schedule: timer.schedule,
    })
    const window = collector()
    const shown = () => window.views.map(({ timeline }) => [timeline.live, timeline.spans.filter((span) => span.kind === 'wave').length])
    expect((await recorder.open('p-1', id, window)).timeline.live).toBe(false)
    await timer.fire()
    expect(shown()).toEqual([])
    // Autopilot takes the Run up before its line is in the Journal: that is enough.
    running = true
    await timer.fire()
    expect(shown()).toEqual([[true, 1]])
    await appendFile(file, [line('10:33:00', 'run-continued', { after: 'update' }), line('10:33:01', 'wave-started', { wave: 2, tickets: ['02'] })].map(journalLine).join(''))
    await timer.fire()
    expect(shown().at(-1)).toEqual([true, 2])
    // Its end is told, and then nothing of it is looked at any more.
    await appendFile(file, journalLine(line('10:39:00', 'run-stopped', { reason: 'tickets-done' })))
    await timer.fire()
    expect(shown().at(-1)).toEqual([false, 2])
    expect(timer.state.tick).toBeNull()
  })

  it('a Run cut off and continued on its journal alone is seen by the new lines', async () => {
    const data = await folder('data')
    const id = makeRunId(new Date('2026-10-05T10:00:00.000Z'), 'abcdee')
    const line = (at: string, kind: string, fields: object = {}) => ({ at: `2026-10-05T${at}.000Z`, run: id, project: 'p-1', epic: 'alpha', kind, ...fields })
    const file = await writeJournal(data, id, [line('10:00:00', 'run-started'), line('10:01:00', 'wave-started', { wave: 1, tickets: ['01'] })])
    const timer = manualTimer()
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: await folder('claude') },
      harnessHome: await folder('harness'),
      projectRoot: () => base,
      profile: async () => profileOf({ mode: 'silent', finish: 'local-green', account: null }),
      gh: async () => '[]',
      running: () => false,
      git: noGit,
      now: () => Date.parse('2026-10-05T10:40:00.000Z'),
      schedule: timer.schedule,
    })
    const window = collector()
    await recorder.open('p-1', id, window)
    // Discarded after the restart: the Journal ends with a stop, and Autopilot never worked on it here.
    await appendFile(file, journalLine(line('10:39:00', 'run-stopped', { reason: 'discarded' })))
    await timer.fire()
    expect(window.views.map(({ timeline }) => timeline.spans[0]?.reason)).toEqual(['discarded'])
    expect(timer.state.tick).toBeNull()
  })

  it('a Run cut off stays as it is while Autopilot works on a newer one of its Epic, and is let go once it cannot be computed', async () => {
    const data = await folder('data')
    const id = makeRunId(new Date('2026-10-05T10:00:00.000Z'), 'abcded')
    const newer = makeRunId(new Date('2026-10-05T10:20:00.000Z'), 'abcdec')
    const line = (run: string, at: string, kind: string, fields: object = {}) => ({ at: `2026-10-05T${at}.000Z`, run, project: 'p-1', epic: 'alpha', kind, ...fields })
    const file = await writeJournal(data, id, [line(id, '10:00:00', 'run-started'), line(id, '10:01:00', 'wave-started', { wave: 1, tickets: ['01'] })])
    await writeJournal(data, newer, [line(newer, '10:20:00', 'run-started')])
    const timer = manualTimer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let gone = false
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: await folder('claude') },
      harnessHome: await folder('harness'),
      projectRoot: () => {
        if (gone) throw new Error('the Project is gone')
        return base
      },
      profile: async () => profileOf({ mode: 'silent', finish: 'local-green', account: null }),
      gh: async () => '[]',
      running: () => true,
      git: noGit,
      now: () => Date.parse('2026-10-05T10:40:00.000Z'),
      schedule: timer.schedule,
    })
    const window = collector()
    expect((await recorder.open('p-1', id, window)).timeline.live).toBe(false)
    await timer.fire()
    expect(window.views).toEqual([])
    gone = true
    await appendFile(file, journalLine(line(id, '10:39:00', 'background-tasks', { tasks: [] })))
    await timer.fire()
    expect(window.views.map(({ error }) => error)).toEqual(['the timeline could not be recomputed: the Project is gone'])
    expect(timer.state.tick).toBeNull()
    warn.mockRestore()
  })

  it('stops the timer when the last window lets the Run go', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home }, harnessHome: await folder('harness'), projectRoot: () => world.root, profile: async () => profileOf(), gh: async () => '[]', running: () => true, git: noGit, now: () => T0 + 10_000, schedule: timer.schedule })
    await recorder.open(world.project, world.run, collector(1))
    await recorder.open(world.project, world.run, collector('link:m/1'))
    expect(recorder.close(world.project, world.run, 1)).toBe(true)
    expect(timer.state.tick).not.toBeNull()
    recorder.drop('link:m/1')
    expect(timer.state.tick).toBeNull()
    expect(recorder.close(world.project, world.run, 1)).toBe(false)
  })

  it('a window closed or dropped while the first timeline is computed holds nothing: no timer, no subscriber', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const holds: ReturnType<typeof hold>[] = []
    const recorder = await liveRecorder(world, timer, { branches: holdingBranches(holds) })
    // Dropped (its window closed, a Linked machine's access switched off) during the first compute.
    const first = hold()
    holds.push(first)
    const opening = recorder.open(world.project, world.run, collector(1))
    await first.reached
    recorder.drop(1)
    first.release()
    expect((await opening).timeline.live).toBe(true)
    expect(timer.state.tick).toBeNull()
    expect(recorder.close(world.project, world.run, 1)).toBe(false)
    // Closed during the first compute: the close finds what it closes.
    const second = hold()
    holds.push(second)
    const reopening = recorder.open(world.project, world.run, collector(2))
    await second.reached
    expect(recorder.close(world.project, world.run, 2)).toBe(true)
    second.release()
    await reopening
    expect(timer.state.tick).toBeNull()
  })

  it('two windows that open the same Run at once both get its new timelines, and each close counts', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const recorder = await liveRecorder(world, timer)
    const [a, b] = [collector(1), collector('link:m/1')]
    await Promise.all([recorder.open(world.project, world.run, a), recorder.open(world.project, world.run, b)])
    // Each open's recompute goes to the other window too.
    expect([a.views.length, b.views.length]).toEqual([1, 1])
    await appendFile(world.journal, journalLine({ at: at(11), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    await timer.fire()
    expect([a.views.length, b.views.length]).toEqual([2, 2])
    expect(recorder.close(world.project, world.run, 1)).toBe(true)
    expect(timer.state.tick).not.toBeNull()
    expect(recorder.close(world.project, world.run, 'link:m/1')).toBe(true)
    expect(timer.state.tick).toBeNull()
  })

  it('a window that joins a live Run after its run-stopped line gives the stopped timeline to the window that held it', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const recorder = await liveRecorder(world, timer)
    const a = collector(1)
    expect((await recorder.open(world.project, world.run, a)).timeline.live).toBe(true)
    await appendFile(world.journal, journalLine({ at: at(30), run: world.run, project: world.project, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' }))
    // Window B opens before the next step: its recompute reads the line the step would have.
    const joined = await recorder.open(world.project, world.run, collector(2))
    expect(joined.timeline.live).toBe(false)
    expect(a.views).toEqual([joined])
    expect(timer.state.tick).toBeNull()
  })

  it('an open that fails leaves no subscriber behind, and keeps the one the same client held', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    let gone = false
    const recorder = await liveRecorder(world, timer, {
      projectRoot: () => {
        if (gone) throw new Error('the Project is gone')
        return world.root
      },
    })
    const [a, b] = [collector(1), collector(2)]
    await recorder.open(world.project, world.run, a)
    gone = true
    await expect(recorder.open(world.project, world.run, b)).rejects.toThrow('the Project is gone')
    gone = false
    await appendFile(world.journal, journalLine({ at: at(11), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    await timer.fire()
    expect([a.views.length, b.views.length]).toEqual([1, 0])
    expect(recorder.close(world.project, world.run, 2)).toBe(false)

    // Client 1 opens the Run again (IPC makes a new subscriber per call) and that open fails: its first subscription stays.
    gone = true
    await expect(recorder.open(world.project, world.run, collector(1))).rejects.toThrow('the Project is gone')
    gone = false
    await appendFile(world.journal, journalLine({ at: at(12), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    await timer.fire()
    expect(a.views).toHaveLength(2)
    expect(recorder.close(world.project, world.run, 1)).toBe(true)
  })

  it('a step that cannot recompute ends the live timeline: the windows get the last one, not live, with the reason, and the timer stops', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let gone = false
    const recorder = await liveRecorder(world, timer, {
      projectRoot: () => {
        if (gone) throw new Error('the Project is gone')
        return world.root
      },
    })
    const subscriber = collector()
    const opened = await recorder.open(world.project, world.run, subscriber)
    expect(opened.error).toBeNull()
    gone = true
    await appendFile(world.journal, journalLine({ at: at(11), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    await timer.fire()
    expect(subscriber.views).toHaveLength(1)
    expect(subscriber.views[0]).toMatchObject({ error: 'the timeline could not be recomputed: the Project is gone', timeline: { live: false, spans: opened.timeline.spans } })
    expect(timer.state.tick).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('a Run let go while a step, a «Retry» or a join recomputes it sends nothing', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const holds: ReturnType<typeof hold>[] = []
    const recorder = await liveRecorder(world, timer, { branches: holdingBranches(holds) })
    const subscriber = collector()
    await recorder.open(world.project, world.run, subscriber)
    const held = hold()
    holds.push(held)
    await appendFile(world.journal, journalLine({ at: at(11), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    const step = timer.fire()
    await held.reached
    recorder.dispose()
    held.release()
    await step
    expect(subscriber.views).toEqual([])
    expect(timer.state.tick).toBeNull()

    // Nor does a «Retry» whose Run is let go before it ends.
    await recorder.open(world.project, world.run, subscriber)
    const again = hold()
    holds.push(again)
    const retried = recorder.retry(world.project, world.run)
    await again.reached
    recorder.dispose()
    again.release()
    expect((await retried).run).toBe(world.run)
    expect(subscriber.views).toEqual([])

    // Nor does a window join whose Run is let go before its recompute ends.
    await recorder.open(world.project, world.run, subscriber)
    const third = hold()
    holds.push(third)
    const joining = recorder.open(world.project, world.run, collector(2))
    await third.reached
    recorder.dispose()
    third.release()
    await joining
    expect(subscriber.views).toEqual([])
  })

  it('a step while a «Retry» of the Run is in flight leaves it to the next step, and two steps at once are one', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const holds: ReturnType<typeof hold>[] = []
    const recorder = await liveRecorder(world, timer, { branches: holdingBranches(holds) })
    const subscriber = collector()
    await recorder.open(world.project, world.run, subscriber)
    const held = hold()
    holds.push(held)
    const retried = recorder.retry(world.project, world.run)
    await held.reached
    // The «Retry» has read the Journal; a line comes after it.
    await appendFile(world.journal, journalLine({ at: at(30), run: world.run, project: world.project, epic: 'e', kind: 'wave-finished', wave: 1, tickets: ['01'] }))
    const step = timer.fire()
    held.release()
    await Promise.all([retried, step])
    expect(subscriber.views).toHaveLength(1)
    // The next step sees the line.
    await timer.fire()
    expect(subscriber.views).toHaveLength(2)
    expect(subscriber.views[1]!.timeline.spans).toEqual((await recorder.view(world.project, world.run)).timeline.spans)

    // Two steps at once: one recompute, one runs.changed.
    await appendFile(world.journal, journalLine({ at: at(31), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
    await Promise.all([timer.fire(), timer.fire()])
    expect(subscriber.views).toHaveLength(3)
    recorder.dispose()
  })

  it('a Subagent whose file comes after the open is seen on the next step', async () => {
    const world = await liveWorld()
    const timer = manualTimer()
    const recorder = await liveRecorder(world, timer)
    const subscriber = collector()
    const opened = await recorder.open(world.project, world.run, subscriber)
    // impl-01 was launched (the Orchestrator's transcript says so); its own file is written now.
    const agentLine = (seconds: number, value: Record<string, unknown>) => `${JSON.stringify({ timestamp: at(seconds), cwd: world.worktree, sessionId: SESSION, isSidechain: true, agentId: 'a1', ...value })}\n`
    await writeFile(join(world.subagents, 'agent-a1.jsonl'), agentLine(3, { type: 'user', message: { role: 'user', content: 'task' } }) + agentLine(9, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'working' }] } }))
    // Nothing else changed: the step comes from the new file alone.
    await timer.fire()
    expect(subscriber.views).toHaveLength(1)
    expect(subscriber.views[0]!.timeline.spans).toEqual((await recorder.view(world.project, world.run)).timeline.spans)
    expect(opened.timeline.spans.some((span) => span.kind === 'agent' && span.name === 'impl-01')).toBe(true)
    // Its next line is the only line of it parsed on the next step (worfy-flight-recorder ticket 27).
    const parsedOwn = vi.spyOn(SubagentParse.prototype, 'append')
    await appendFile(join(world.subagents, 'agent-a1.jsonl'), agentLine(12, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'still working' }] } }))
    await timer.fire()
    expect(subscriber.views).toHaveLength(2)
    expect(parsedOwn.mock.calls.reduce((sum, [lines]) => sum + lines.length, 0)).toBe(1)
    parsedOwn.mockRestore()
    expect(subscriber.views[1]!.timeline.spans).toEqual((await recorder.view(world.project, world.run)).timeline.spans)
    recorder.dispose()
  })

  it('a Wave that names no Session is tailed as any other: its transcript\'s new lines are seen on the next step', async () => {
    const world = await liveWorld({ session: false })
    const timer = manualTimer()
    const tail = vi.fn(readNewLines)
    const recorder = await liveRecorder(world, timer, { tail })
    const subscriber = collector()
    const view = await recorder.open(world.project, world.run, subscriber)
    expect(view.timeline.live).toBe(true)
    expect(view.timeline.spans.some((span) => span.kind === 'orchestrator-turn')).toBe(true)
    const size = (await stat(world.transcript)).size
    tail.mockClear()
    await appendFile(world.transcript, record(world.root, 30, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'waiting for impl-01' }] } }))
    await timer.fire()
    expect(subscriber.views).toHaveLength(1)
    expect(tail.mock.calls.filter(([file]) => file === world.transcript).map(([, cursor]) => cursor?.offset)).not.toContain(0)
    expect(tail.mock.calls.filter(([file, cursor]) => file === world.transcript && cursor?.offset === size)).not.toEqual([])
    recorder.dispose()
  })
})

// The cost of a live Run whose Orchestrator transcript is 160 MB (test/big-transcript.ts): the first
// open, a step after one appended line, and the heap the open Run holds. The numbers are printed
// with WORFY_PERF=1 only: the file takes a few seconds to write. They are in the result section of ticket 17.
describe.skipIf(process.env.WORFY_PERF !== '1')('a live Run with a 160 MB transcript', () => {
  it('opens once, then recomputes from the new lines only', { timeout: ms(300_000) }, async () => {
    const world = await liveWorld()
    const { size } = writeBigTranscript(world.transcript, { sessionId: SESSION, cwd: world.root, bytes: 160 * 1024 * 1024 })
    await appendFile(world.transcript, orchestratorLines(world.root))
    const timer = manualTimer()
    let now = T0 + 10_000
    const recorder = await liveRecorder(world, timer, { now: () => now })
    const heap = () => {
      ;(globalThis as { gc?: () => void }).gc?.()
      return process.memoryUsage().heapUsed
    }
    const before = heap()
    let started = performance.now()
    const subscriber = collector()
    await recorder.open(world.project, world.run, subscriber)
    const open = performance.now() - started
    const held = heap() - before
    const steps: number[] = []
    const blocked = monitorEventLoopDelay({ resolution: 1 })
    blocked.enable()
    for (let n = 0; n < 10; n++) {
      await appendFile(world.transcript, record(world.root, 30 + n, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `step ${n}` }] } }))
      now += RECOMPUTE_INTERVAL_MS
      started = performance.now()
      await timer.fire()
      steps.push(performance.now() - started)
    }
    blocked.disable()
    expect(subscriber.views).toHaveLength(10)
    steps.sort((a, b) => a - b)
    const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(0)
    console.info(
      `[flight-recorder] transcript ${mb(size)} MB: first open ${open.toFixed(0)} ms; a step after one line: median ${steps[5]!.toFixed(1)} ms, max ${steps[9]!.toFixed(1)} ms, the main thread held at most ${(blocked.max / 1e6).toFixed(1)} ms at a time; heap held by the open Run ${mb(held)} MB${(globalThis as { gc?: unknown }).gc === undefined ? ' (no gc: an upper bound)' : ''}`,
    )
    recorder.dispose()
  })
})

// The same on an Orchestrator Session shaped like the real one the review of ticket 17 measured
// (worfy-flight-recorder ticket 27): a transcript of about 160 MB over five days with about 1300
// agents, a Run window of 12 h holding about 110 of them, each with its own file of about 1 MB.
// Synthetic (test/contract/flight-recorder-shaped-transcript.ts); the numbers are printed with WORFY_PERF=1
// only and are in the result section of ticket 27.
describe.skipIf(process.env.WORFY_PERF !== '1')('a live Run on a Session shaped like a real one', () => {
  it('a step after new lines parses only them', { timeout: ms(300_000) }, async () => {
    const data = await folder('data')
    const home = await folder('claude')
    const root = await folder('repo')
    const dir = join(home, 'projects', projectDirName(root))
    const turns = 3_000
    const turnSeconds = 170
    const window = 12 * 3600 * 1000
    const start = T0 - turns * turnSeconds * 1000
    // Written and let go: the heap below is the open Run's, not the test's copy of the files.
    const { end, tickets, bytes, agents, inWindow } = (() => {
      const shaped = shapedSession({ sessionId: SESSION, cwd: root, epic: 'e', turns, start, turnSeconds, toolResultBytes: 17_000, toolsPerTurn: 2, promptBytes: 15_000, reportBytes: 6_000, subagentRecords: 40, subagentRecordBytes: 27_000, subagentsFrom: T0 - window })
      return { bytes: writeShapedSession(dir, shaped, SESSION).bytes, end: shaped.end, agents: shaped.agents, inWindow: shaped.subagents.size, tickets: shaped.tickets }
    })()
    const transcriptBytes = (await stat(join(dir, `${SESSION}.jsonl`))).size
    const runStart = end - window
    const runAt = (offset: number) => new Date(runStart + offset).toISOString()
    const run = makeRunId(new Date(runStart), 'ffffff')
    const project = 'live-0a1b2c3d'
    // The Run's Tickets: those of the last Waves, as Autopilot names them.
    const numbers = tickets.slice(-12).map((ticket) => /(\d+)$/u.exec(ticket)![1]!.padStart(2, '0'))
    const journal = await writeJournal(data, run, [
      { at: runAt(0), run, project, epic: 'e', kind: 'run-started' },
      { at: runAt(1_000), run, project, epic: 'e', kind: 'wave-started', wave: 1, tickets: numbers, text: 'go', session: SESSION },
    ])
    expect(journal).toBeTruthy()
    const timer = manualTimer()
    let now = end + 10_000
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: home }, harnessHome: await folder('harness'), projectRoot: () => root, profile: async () => profileOf({ finish: 'local-green' }), gh: async () => '[]', running: () => true, git: noGit, now: () => now, schedule: timer.schedule })
    const heap = () => {
      ;(globalThis as { gc?: () => void }).gc?.()
      return process.memoryUsage().heapUsed
    }
    const before = heap()
    let started = performance.now()
    const subscriber = collector()
    const opened = await recorder.open(project, run, subscriber)
    const open = performance.now() - started
    const held = heap() - before
    const agentSpans = opened.timeline.spans.filter((span) => span.kind === 'agent').length
    // Each step: a line of the Orchestrator and a line of each of three Subagents that still work.
    const working = (await readdir(join(dir, SESSION, 'subagents'))).filter((name) => name.endsWith('.jsonl')).slice(-3)
    const steps: number[] = []
    const appended = vi.spyOn(TranscriptParse.prototype, 'append')
    // How long the main thread is held at a time: the reads in between leave it free.
    const blocked = monitorEventLoopDelay({ resolution: 1 })
    blocked.enable()
    for (let n = 0; n < 10; n++) {
      const at = new Date(end + (n + 1) * 1_000).toISOString()
      await appendFile(join(dir, `${SESSION}.jsonl`), `${JSON.stringify({ type: 'assistant', timestamp: at, cwd: root, sessionId: SESSION, isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text: `step ${n}` }] } })}\n`)
      for (const name of working) await appendFile(join(dir, SESSION, 'subagents', name), `${JSON.stringify({ type: 'assistant', timestamp: at, cwd: root, sessionId: SESSION, isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: `working ${n}` }] } })}\n`)
      now += RECOMPUTE_INTERVAL_MS
      started = performance.now()
      await timer.fire()
      steps.push(performance.now() - started)
    }
    blocked.disable()
    const parsed = appended.mock.calls.reduce((sum, [lines]) => sum + lines.length, 0)
    appended.mockRestore()
    expect(subscriber.views).toHaveLength(10)
    expect(parsed).toBe(10)
    // The live timeline is the one a whole read gives.
    expect(subscriber.views.at(-1)!.timeline.spans).toEqual((await recorder.view(project, run)).timeline.spans)
    steps.sort((a, b) => a - b)
    const mb = (value: number) => (value / 1024 / 1024).toFixed(0)
    console.info(
      `[flight-recorder] shaped Session: transcript ${mb(transcriptBytes)} MB, all files ${mb(bytes)} MB, ${agents} agents, ${inWindow} Subagent files in the 12 h window, ${agentSpans} agent spans in the Run; first open ${open.toFixed(0)} ms; a step after new lines: median ${steps[5]!.toFixed(1)} ms, max ${steps[9]!.toFixed(1)} ms, the main thread held at most ${(blocked.max / 1e6).toFixed(1)} ms at a time; heap held by the open Run ${mb(held)} MB${(globalThis as { gc?: unknown }).gc === undefined ? ' (no gc: an upper bound)' : ''}`,
    )
    recorder.dispose()
  })
})

describe('worktree paths of two readers', () => {
  it('an agent whose transcript names its worktree through a link and a gate run of the real worktree meet in one Ticket', async () => {
    const world = await liveWorld()
    const link = join(await folder('links'), 'wt-01')
    symlinkSync(world.worktree, link, process.platform === 'win32' ? 'junction' : 'dir')
    // impl-01 works in the worktree through the link; its report names no Ticket.
    const agentLine = (seconds: number, value: Record<string, unknown>) => `${JSON.stringify({ timestamp: at(seconds), cwd: link, sessionId: SESSION, isSidechain: true, ...value })}\n`
    await writeFile(join(world.subagents, 'agent-a1.jsonl'), agentLine(3, { type: 'user', message: { role: 'user', content: 'task' } }) + agentLine(40, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } }))
    await appendFile(
      world.transcript,
      record(world.root, 41, { type: 'user', message: { role: 'user', content: '<task-notification><task-id>a1</task-id><tool-use-id>c1</tool-use-id><status>completed</status><summary>done</summary></task-notification>' } }),
    )
    // A gate run of the real worktree, with a head no Ticket event names: only the worktree can place it.
    const harness = await folder('harness')
    const gateFolder = join(harness, 'gate', 'state', 'logs', '0b1c2d3e', `${at(20).replace(/\.\d+Z$/u, 'Z').replaceAll(':', '-')}-4242`)
    await mkdir(gateFolder, { recursive: true })
    await writeFile(
      join(gateFolder, 'timings.json'),
      JSON.stringify({ version: 1, profile: 'fast', key: 'worfy', worktree: world.worktree, head: 'f'.repeat(40), outcome: 'green', exit: 0, at: at(30).replace(/\.\d+Z$/u, 'Z'), total_ms: 10_000, steps: [{ step: 'worfy/.:lint', package: '.', script: 'lint', ms: 5_000, exit: 0 }], cached: [] }),
    )
    await appendFile(world.journal, journalLine({ at: at(2), run: world.run, project: world.project, epic: 'e', kind: 'ticket-status', ticket: '01', state: 'claimed' }))
    await appendFile(world.journal, journalLine({ at: at(60), run: world.run, project: world.project, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' }))
    const gh = vi.fn(async () => '[]')
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home }, harnessHome: harness, projectRoot: () => world.root, profile: async () => profileOf({ finish: 'local-green' }), gh, running: () => false, git: noGit, now: () => T0 + MINUTE * 5 })

    const view = await recorder.view(world.project, world.run)
    // workflow.finish local-green: the Tickets end without a PR, and gh is not run.
    expect(view.github).toEqual({ state: 'unused', reason: 'workflow.finish is local-green: the Tickets end without a PR' })
    expect(gh).not.toHaveBeenCalled()
    const { spans } = view.timeline
    const agent = spans.find((span) => span.kind === 'agent' && span.name === 'impl-01')
    const gate = spans.find((span) => span.kind === 'gate' && span.lost === null)
    expect(agent?.links.ticket).toBe('e/01')
    expect(gate?.links.ticket).toBe('e/01')
  })
})

describe('the Profile\'s GitHub account', () => {
  it('without github.account no comment is a verdict, and the view says why; no account is guessed', async () => {
    const world = await liveWorld()
    await appendFile(world.journal, journalLine({ at: at(2), run: world.run, project: world.project, epic: 'e', kind: 'ticket-status', ticket: '01', state: 'claimed' }))
    await appendFile(world.journal, journalLine({ at: at(600), run: world.run, project: world.project, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' }))
    // The PR of e/01: REJECTED by the account, a fix pushed, VERIFIED, merged.
    const pr = {
      number: 9,
      headRefName: 'e/01',
      state: 'MERGED',
      createdAt: at(100),
      mergedAt: at(500),
      mergeCommit: { oid: 'c'.repeat(40) },
      headRefOid: 'b'.repeat(40),
      commits: [
        { oid: 'a'.repeat(40), committedDate: at(90) },
        { oid: 'b'.repeat(40), committedDate: at(300) },
      ],
      comments: [
        { author: { login: ACCOUNT }, createdAt: at(200), body: 'REJECTED: [med] the test is missing' },
        { author: { login: ACCOUNT }, createdAt: at(400), body: 'VERIFIED' },
      ],
      statusCheckRollup: [],
      labels: [],
    }
    const gh = async (_root: string, args: readonly string[]) => (args[0] === 'pr' ? JSON.stringify([pr]) : '[]')
    const viewWith = async (profile: RunProfile) =>
      new FlightRecorder({ env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home }, harnessHome: await folder('harness'), projectRoot: () => world.root, profile: async () => profile, gh, running: () => false, git: noGit, now: () => T0 + MINUTE * 20 }).view(world.project, world.run)
    const withAccount = await viewWith(profileOf())
    const without = await viewWith(profileOf({ account: null, accountReason: 'github.account is null' }))
    // A Profile that names no account and gives no reason: the view says so itself.
    expect((await viewWith(profileOf({ account: null, accountReason: null }))).github).toMatchObject({ account: null, accountReason: 'the Profile names no github.account' })
    expect(withAccount.github).toEqual({ state: 'answered', at: expect.any(Number), account: ACCOUNT, accountReason: null })
    expect(without.github).toEqual({ state: 'answered', at: expect.any(Number), account: null, accountReason: 'github.account is null' })
    const stages = (view: RunView) => view.timeline.spans.filter((span) => span.kind === 'stage').map((span) => [span.name, span.attempt, span.outcome].join(' | '))
    // With the account: the REJECTED comment ends a review attempt and a second round follows.
    expect(stages(withAccount)).toEqual(['Queued | 1 | ok', 'Implementing + CI | 1 | ok', 'Agent review | 1 | rejected', 'Implementing + CI | 2 | ok', 'Agent review | 2 | ok', 'Gate & merge | 1 | ok', 'Closing | 1 | cut-off'])
    // Without one, the comments count for nothing: no boundary of review in the sources.
    expect(stages(without)).toEqual(['Queued | 1 | ok', 'Implementing + CI | 1 | ok', 'Agent review + Gate & merge | 1 | ok', 'Closing | 1 | cut-off'])
  })

  // worfy-polish ticket 460: a Profile that could not be read may name an account; gh's own does not read in its place.
  describe('a Profile whose account could not be read', () => {
    const WHY = "the Project's GitHub account could not be read from its Profile: registry is broken"
    const unread = () => profileOf({ account: null, accountReason: 'registry is broken', accountUnread: WHY })

    /** An open live Run whose Profile answers `profiles` in turn, the last one again and again. */
    async function opened(profiles: RunProfile[]) {
      const world = await liveWorld()
      const timer = manualTimer()
      const clock = { now: T0 + 10_000 }
      const gh = vi.fn(async () => '[]')
      const profile = vi.fn(async () => (profiles.length > 1 ? profiles.shift()! : profiles[0]!))
      const recorder = await liveRecorder(world, timer, { gh, profile, now: () => clock.now })
      const subscriber = collector()
      const first = await recorder.open(world.project, world.run, subscriber)
      const step = async (ms: number) => {
        clock.now += ms
        await timer.fire()
      }
      return { world, clock, gh, profile, recorder, subscriber, first, step }
    }

    it('GitHub did not answer, for that reason, and gh is not run', async () => {
      const { first, gh, clock, recorder } = await opened([unread()])
      expect(first.github).toEqual({ state: 'no-answer', at: clock.now, reason: WHY })
      expect(gh).not.toHaveBeenCalled()
      expect(first.timeline.spans.some((span) => span.lost === 'github-no-answer')).toBe(true)
      recorder.dispose()
    })

    it('an open Run asks the Profile again once an answer of GitHub would be old, and not on each step before', async () => {
      const { world, clock, first, gh, profile, recorder, subscriber, step } = await opened([unread(), unread(), profileOf()])
      const failedAt = clock.now
      expect(first.github).toMatchObject({ at: failedAt })
      // New lines before that: the timeline is made again, the Profile is not asked, and the failure keeps its time.
      await appendFile(world.journal, journalLine({ at: at(12), run: world.run, project: world.project, epic: 'e', kind: 'background-tasks', tasks: [] }))
      await step(RECOMPUTE_INTERVAL_MS)
      expect(subscriber.views).toHaveLength(1)
      expect(subscriber.views[0]!.github).toEqual({ state: 'no-answer', at: failedAt, reason: WHY })
      expect(profile).toHaveBeenCalledTimes(1)
      // Old, and it fails once more: the time of that read.
      await step(GITHUB_READ_INTERVAL_MS)
      expect(profile).toHaveBeenCalledTimes(2)
      expect(subscriber.views.at(-1)!.github).toEqual({ state: 'no-answer', at: clock.now, reason: WHY })
      expect(gh).not.toHaveBeenCalled()
      // And then it is read: gh as the Project's account, and that Profile is kept as before.
      await step(GITHUB_READ_INTERVAL_MS)
      expect(subscriber.views.at(-1)!.github).toMatchObject({ state: 'answered', account: ACCOUNT })
      expect(gh).toHaveBeenCalled()
      await step(GITHUB_READ_INTERVAL_MS)
      expect(profile).toHaveBeenCalledTimes(3)
      recorder.dispose()
    })

    it('«Retry» asks the Profile again at once', async () => {
      const { world, recorder } = await opened([unread(), profileOf()])
      expect((await recorder.retry(world.project, world.run)).github).toMatchObject({ state: 'answered', account: ACCOUNT })
      recorder.dispose()
    })
  })
})

describe('a Project whose Tickets end without a PR', () => {
  it('runs no gh and says why', async () => {
    const world = await liveWorld()
    const gh = vi.fn(async () => '[]')
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: world.data, WORFY_CLAUDE_HOME: world.home }, harnessHome: await folder('harness'), projectRoot: () => world.root, profile: async () => profileOf({ mode: 'silent' }), gh, running: () => false, git: noGit, now: () => T0 + MINUTE })
    const view = await recorder.view(world.project, world.run)
    expect(view.github).toEqual({ state: 'unused', reason: 'Silent mode: the Tickets end without a PR' })
    expect(gh).not.toHaveBeenCalled()
    expect(view.timeline.spans.some((span) => span.lost === 'github-no-answer')).toBe(false)
  })
})


// worfy-multi-vendor ticket 40: the service hands `run-started.vendor` to the reader of the transcripts,
// so a Run on Codex is read through the history of the Codex driver (a stand-in here), not the Claude home.
describe('a Run on Codex', () => {
  it('reads the Orchestrator\'s and the Subagent\'s threads through the Vendor\'s history, and nothing from the Claude home', async () => {
    const data = await folder('data')
    const home = await folder('claude-home')
    const root = await folder('codex-root')
    const at = (seconds: number): string => new Date(Date.UTC(2026, 10, 1, 10, 0, seconds)).toISOString()
    const run = makeRunId(new Date(at(0)), 'c0de00')
    const head = { run, project: 'p-codex', epic: 'e' }
    await writeJournal(data, run, [
      { ...head, at: at(0), kind: 'run-started', by: 'button', vendor: 'codex' },
      { ...head, at: at(1), kind: 'wave-started', wave: 1, tickets: ['01'], session: 'thr_orch' },
      { ...head, at: at(50), kind: 'wave-finished', wave: 1, tickets: ['01'] },
      { ...head, at: at(51), kind: 'run-stopped', reason: 'tickets-done' },
    ])
    const entry = (seconds: number, event: TranscriptEntry['event']): TranscriptEntry => ({ timestamp: at(seconds), sidechain: false, event })
    const threads: Record<string, TranscriptEntry[]> = {
      thr_orch: [
        entry(2, { type: 'notice', kind: 'user', text: '/worfy:epic-wave tickets 01 of epic e' }),
        entry(3, { type: 'subagent', phase: 'started', taskId: 'thr_a', toolUseId: 'call_1', description: 'impl_01', subagentType: null, status: null, summary: null }),
        entry(30, { type: 'subagent', phase: 'finished', taskId: 'thr_a', toolUseId: 'call_2', description: 'impl_01', subagentType: null, status: 'completed', summary: null }),
        entry(31, { type: 'text', text: 'Done.', messageId: 'm1', parentToolUseId: null, synthetic: false }),
      ],
      thr_a: [entry(3, { type: 'notice', kind: 'user', text: 'Implement ticket 01' }), entry(29, { type: 'text', text: '{"pr": 11}', messageId: 'm2', parentToolUseId: null, synthetic: false })],
    }
    const asked: string[] = []
    const reads: string[] = []
    const history: HistoryPart = {
      list: () => Promise.resolve([]),
      read: async (id) => {
        reads.push(id)
        const found = threads[id]
        if (found === undefined) throw new Error(`no thread ${id}`)
        return found
      },
    }
    const before = await readdir(home, { recursive: true })
    const recorder = new FlightRecorder({
      env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: home },
      harnessHome: await folder('harness'),
      projectRoot: () => root,
      profile: async () => profileOf({ mode: 'silent' }),
      gh: async () => '[]',
      running: () => false,
      git: noGit,
      history: (vendor) => (asked.push(vendor), history),
    })
    const view = await recorder.view('p-codex', run)
    expect(asked).toEqual(['codex'])
    expect(reads).toEqual(['thr_orch', 'thr_a'])
    expect(await readdir(home, { recursive: true })).toEqual(before)
    expect(view.timeline.spans.some((span) => span.lost === 'transcript-deleted')).toBe(false)
    const agents = view.timeline.spans.filter((span) => span.kind === 'agent')
    expect(agents.map((span) => [span.name, span.links.ticket ?? null])).toEqual([['impl_01', 'e/01']])
  })
})

// ── the Auto-approval decisions of a Run (worfy-auto-approve ticket 08) ──────

describe('the Auto-approval decisions of a Run', () => {
  it('come with its view, the command as the Journal masked it; with one in Shadow, the Project\'s Shadow decisions so far; none — no field', async () => {
    const data = await folder('data')
    const project = 'p-aa'
    const runOn = (day: string, suffix: string) => makeRunId(new Date(`2026-11-${day}T22:00:00.000Z`), suffix)
    const decision = (id: string, day: string, mode: string, outcome: string, more: Record<string, unknown> = {}) => ({
      at: `2026-11-${day}T22:30:00.000Z`,
      run: id,
      project,
      epic: 'e',
      kind: 'auto-approval',
      session: 's-1',
      vendor: 'claude',
      mode,
      outcome,
      rule: 'files-inside-roots',
      tool: 'Bash',
      targets: ['~/repo/build'],
      ...more,
    })
    const lines = (id: string, day: string, rest: Record<string, unknown>[], projectId = project) => [
      { at: `2026-11-${day}T22:00:00.000Z`, run: id, project: projectId, epic: 'e', kind: 'run-started' },
      ...rest,
      { at: `2026-11-${day}T23:00:00.000Z`, run: id, project: projectId, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' },
    ]
    const [first, second, on, none, other] = [runOn('01', 'aaaaaa'), runOn('02', 'bbbbbb'), runOn('03', 'cccccc'), runOn('04', 'dddddd'), runOn('05', 'eeeeee')]
    // A line of another shape (targets that are not texts) counts in neither the list nor the Shadow decisions so far.
    const firstFile = await writeJournal(data, first, lines(first, '01', [decision(first, '01', 'shadow', 'would-allow'), decision(first, '01', 'shadow', 'hard-deny', { rule: 'hard:ssh' })]))
    // Written as is: the journal's own writer refuses such a line.
    await appendFile(firstFile, `${JSON.stringify(decision(first, '01', 'shadow', 'would-allow', { targets: [1] }))}\n`)
    // A whole second, which every file system keeps exactly: the test restores it below.
    const FIXED = new Date('2026-11-01T00:00:00.000Z')
    await utimes(firstFile, FIXED, FIXED)
    await writeJournal(data, second, lines(second, '02', [decision(second, '02', 'shadow', 'would-deny', { rule: 'not-judged', command: 'GH_TOKEN=*** gh pr list' })]))
    await writeJournal(data, on, lines(on, '03', [decision(on, '03', 'on', 'park'), decision(on, '03', 'on', 'park-expired')]))
    await writeJournal(data, none, lines(none, '04', []))
    // Another Project's Shadow decision is not this Project's.
    await writeJournal(data, other, lines(other, '05', [decision(other, '05', 'shadow', 'would-allow')].map((each) => ({ ...each, project: 'p-other' })), 'p-other'))
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: await folder('claude') }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf({ finish: 'local-green' }), gh: async () => '[]', running: () => false, git: noGit })

    const shadow = await recorder.view(project, second)
    expect(shadow.autoApproval).toEqual({ decisions: [{ at: '2026-11-02T22:30:00.000Z', mode: 'shadow', outcome: 'would-deny', rule: 'not-judged', tool: 'Bash', targets: ['~/repo/build'], command: 'GH_TOKEN=*** gh pr list' }], shadowSoFar: 3 })
    expect((await recorder.view(project, on)).autoApproval).toEqual({ decisions: [expect.objectContaining({ outcome: 'park' }), expect.objectContaining({ outcome: 'park-expired' })], shadowSoFar: null })
    expect(await recorder.view(project, none)).not.toHaveProperty('autoApproval')
    // All (worfy-polish ticket 497) comes in a field of its own: a build that does not know the mode leaves the field
    // out, where a decision of an unknown mode would refuse it the whole view.
    const all = runOn('06', 'ffffff')
    await writeJournal(data, all, lines(all, '06', [decision(all, '06', 'on', 'deny'), decision(all, '06', 'all', 'allow', { rule: 'mode-all' })]))
    const mixed = await recorder.view(project, all)
    expect(mixed.autoApproval).toEqual({ decisions: [expect.objectContaining({ mode: 'on', outcome: 'deny' })], shadowSoFar: null, all: [expect.objectContaining({ mode: 'all', outcome: 'allow', rule: 'mode-all' })] })
    expect(runViewSchema.parse(JSON.parse(JSON.stringify(mixed))).autoApproval).toEqual(mixed.autoApproval)
    expect(new Set(mixed.autoApproval?.decisions.map((each) => each.mode))).toEqual(new Set(['on']))
    expect((await recorder.view(project, first)).skippedLines).toBe(1)

    // The count of a Journal is kept by its size and mtime: the same size and mtime are not read again…
    // ("park-expire" has the length of "would-allow" and is no outcome: read again, the line would count no more.)
    const text = await readFile(firstFile, 'utf8')
    await writeFile(firstFile, text.replace('"would-allow"', '"park-expire"'))
    await utimes(firstFile, FIXED, FIXED)
    expect((await recorder.view(project, second)).autoApproval?.shadowSoFar).toBe(3)
    // …a Journal that grew is.
    // (Read again: the first Journal's hard-deny and these two; its first line counts no more.)
    await appendFile(firstFile, journalLine(decision(first, '01', 'shadow', 'would-deny')) + journalLine(decision(first, '01', 'shadow', 'would-park')))
    expect((await recorder.view(project, second)).autoApproval?.shadowSoFar).toBe(4)
  })
})

// ── the guard's refusals of a Run (worfy-harness-guarantees ticket 10) ──────

describe("the guard's refusals of a Run", () => {
  it('come with its view as guard, in time order, the command as the Journal masked it; a Run without one has no field', async () => {
    const data = await folder('data')
    const project = 'p-guard'
    const [withRefusals, without] = [makeRunId(new Date('2026-11-06T22:00:00.000Z'), 'ffffff'), makeRunId(new Date('2026-11-07T22:00:00.000Z'), 'aaaaab')]
    const lines = (id: string, day: string, rest: Record<string, unknown>[]) => [
      { at: `2026-11-${day}T22:00:00.000Z`, run: id, project, epic: 'e', kind: 'run-started' },
      ...rest,
      { at: `2026-11-${day}T23:00:00.000Z`, run: id, project, epic: 'e', kind: 'run-stopped', reason: 'tickets-done' },
    ]
    const refusal = (refusedAt: string, more: Record<string, unknown>) => ({ at: '2026-11-06T22:40:00.000Z', run: withRefusals, project, epic: 'e', kind: 'guard-deny', session: 's-1', rule: 'verification-path', tool: 'Write', command: '', refusedAt, ...more })
    await writeJournal(data, withRefusals, lines(withRefusals, '06', [refusal('2026-11-06T22:31:00.000Z', { tool: 'Bash', command: 'GH_TOKEN=*** gh pr merge 7', rule: 'pipe-exit-code' }), refusal('2026-11-06T22:14:00.000Z', { agent: 'impl-07', ticket: 'e/07' })]))
    await writeJournal(data, without, lines(without, '07', []))
    const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: await folder('claude') }, harnessHome: await folder('harness'), projectRoot: () => base, profile: async () => profileOf({ finish: 'local-green' }), gh: async () => '[]', running: () => false, git: noGit })

    expect((await recorder.view(project, withRefusals)).guard).toEqual([
      { at: '2026-11-06T22:14:00.000Z', rule: 'verification-path', tool: 'Write', command: '', agent: 'impl-07', ticket: 'e/07' },
      { at: '2026-11-06T22:31:00.000Z', rule: 'pipe-exit-code', tool: 'Bash', command: 'GH_TOKEN=*** gh pr merge 7' },
    ])
    expect(await recorder.view(project, without)).not.toHaveProperty('guard')
  })
})
