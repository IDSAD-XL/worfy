// The Work track service (src/main/work-track/service.ts, harness-state.ts; worfy-work-track ticket 08) on
// fixtures built in a temporary folder: a Project repository with a Ticket whose status changes, a Run
// journal with one Wave, the Harness home with the Wave markers (of the Run's Wave and of a Wave sent by
// hand) and gate records (of the Project's worktree and of another Project's), a Claude home with three
// Sessions of the Project, and a stand-in for gh. Every fact of every source comes in the answer, the Run's
// Wave and its marker are one Wave, a source that fails is a gap while the rest still comes, and nothing in
// the Claude home, the Harness home or the repository changes (ADR-0005).
//
// The live Work track (worfy-agent-turn ticket 09), on the same fixtures with fake timers and the signals sent by hand:
// a Day or Week that holds now is recomputed at most once in 5 s, and sent only when it changed; GitHub once a minute;
// the Ticket status on a change of a Ticket file, at most once a minute; a Month and a past period are not followed;
// closing the view, moving it to a past period or its window going end the following. Over the link, `workTrack.watch`
// pushes `workTrack.changed` until `workTrack.unwatch` or access going off.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionStatesFolder } from '../../src/main/agent/session-states'
import { projectDirName } from '../../src/main/claude-home/registry'
import type { ClientId } from '../../src/main/clients'
import { TIMINGS_KEPT_MS } from '../../src/main/flight-recorder/gate-logs'
import { workTrackHandlers } from '../../src/main/ipc/work-track'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { inThread } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { GATE_GAP_WHY } from '../../src/main/work-track/harness-state'
import { WorkTrackService, type WorkTrackOptions, type WorkTrackSignals, type WorkTrackSubscriber } from '../../src/main/work-track/service'
import { TranscriptCache, type CanvasSession } from '../../src/main/work-track/transcripts'
import type { HistoryPart } from '../../src/main/vendors/history'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { workTrackViewSchema, type WorkTrackView } from '../../src/shared/ipc/work-track'
import type { Period } from '../../src/shared/work-track/facts'
import { lanesBySession, periodBounds } from '../../src/shared/work-track/lanes'
import { maskedSessions } from '../masked-sessions'
import { ms } from '../time-scale'
import { inZone } from '../zone'
import { assistantSessionDir } from '../../src/main/storage/own-sessions'
import { removeTestTree } from '../remove'

const PROJECT = 'demo-0a1b2c3d'
const HARNESS_PROJECT = 'demo'
const NOW = Date.parse('2026-03-06T12:00:00.000Z')
/** A local midnight, as a period starts (src/shared/work-track/facts.ts). */
const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const WEEK: Period = { kind: 'week', start: midnight(3, 2) }
const A = 'a0a0a0a0-0000-4000-8000-000000000001'
const B = 'b0b0b0b0-0000-4000-8000-000000000002'
const C = 'c0c0c0c0-0000-4000-8000-000000000003'
const RUN = makeRunId(new Date('2026-03-04T08:00:00.000Z'), 'aaaaaa')
const CANVAS: CanvasSession[] = [
  { id: A, title: 'Orchestrator', hidden: false },
  { id: B, title: 'Side quest', hidden: true },
]

let base: string
let repo: string
let claude: string
let harness: string
let data: string

// No auto maintenance: git 2.56 may start it detached after a commit, and its .git/objects/maintenance.lock
// comes and goes while a test compares the repository's files (#1510).
function git(cwd: string, at: string, ...args: string[]): string {
  const env = { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

/** A Session's transcript: one prompt and its answer, the file dated by its last record. */
async function session(id: string, cwd: string, from: string, to: string): Promise<void> {
  const file = join(claude, 'projects', projectDirName(repo), `${id}.jsonl`)
  const line = (type: 'user' | 'assistant', timestamp: string, content: unknown) => JSON.stringify({ type, sessionId: id, cwd, timestamp, isSidechain: false, message: { role: type, content } })
  await put(file, `${line('user', from, `SECRET-PROMPT-${id}`)}\n${line('assistant', to, [{ type: 'text', text: `SECRET-ANSWER-${id}` }])}\n`)
  await utimes(file, new Date(to), new Date(to))
}

/** A gate record, as gate-log.mjs writes it: the run folder named by its start. */
async function gateRun(tag: string, worktree: string, end: string, totalMs = 300_000): Promise<void> {
  const start = new Date(Date.parse(end) - totalMs)
  const name = `${start.toISOString().replace(/\.\d+Z$/u, 'Z').replaceAll(':', '-')}-4242`
  const record = { version: 1, profile: 'fast', worktree, head: 'f'.repeat(40), outcome: 'green', at: end, total_ms: totalMs, steps: [{ step: 'lint', script: 'lint', ms: 60_000, exit: 0 }], cached: [] }
  await put(join(harness, 'gate', 'state', 'logs', tag, name, 'timings.json'), JSON.stringify(record))
}

/** A Wave log of epic-wave: its start marker, its end marker. */
async function marker(folder: string, rows: readonly [string, string, string][]): Promise<void> {
  await put(join(harness, 'runs', HARNESS_PROJECT, folder, 'decisions.tsv'), `time_utc\tdecision\twhy\tevidence\n${rows.map((row) => `${row.join('\t')}\t-\n`).join('')}`)
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-wt-service-')))
  repo = join(base, 'repo')
  claude = join(base, 'claude')
  harness = join(base, 'harness')
  data = join(base, 'data')

  // The repository: Ticket e/05 open before the period, claimed in it.
  await mkdir(join(repo, '.claude', 'worktrees', '07'), { recursive: true })
  git(repo, '2026-03-01T09:00:00Z', 'init', '-q', '-b', 'main')
  await put(join(repo, '.scratch', 'e', 'issues', '05-five.md'), '# 05\n\nStatus: open\n')
  git(repo, '2026-03-01T09:00:00Z', 'add', '.')
  git(repo, '2026-03-01T09:00:00Z', 'commit', '-q', '-m', 'docs: ticket 05')
  await put(join(repo, '.scratch', 'e', 'issues', '05-five.md'), '# 05\n\nStatus: claimed\n')
  git(repo, '2026-03-04T08:05:00Z', 'commit', '-q', '-am', 'docs: claim 05')
  git(repo, '2026-03-04T08:05:00Z', 'remote', 'add', 'origin', 'https://github.com/example-org/example-repo.git')

  // The Run: one Wave of Ticket 05 sent to Session A.
  const head = { run: RUN, project: PROJECT, epic: 'e' }
  const events = [
    { ...head, at: '2026-03-04T08:00:00.000Z', kind: 'run-started' },
    { ...head, at: '2026-03-04T08:00:01.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: A },
    { ...head, at: '2026-03-04T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
    { ...head, at: '2026-03-04T10:05:00.000Z', kind: 'run-stopped', reason: 'tickets-done' },
  ]
  await put(join(data, 'autopilot', `${RUN}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))

  // The Wave markers: the Run's Wave, and Wave 06 sent by hand.
  await marker('e-wave-20260304T080010Z', [
    ['2026-03-04T08:00:10Z', 'wave-started', '05'],
    ['2026-03-04T09:58:00Z', 'wave-finished', 'merged 1'],
  ])
  await marker('e-wave-20260305T090000Z', [
    ['2026-03-05T09:00:00Z', 'wave-started', '06'],
    ['2026-03-05T10:00:00Z', 'ticket-left-wave', 'blocked by 05'],
    ['2026-03-05T11:00:00Z', 'wave-finished', 'merged 0'],
  ])

  // The gate: a run in the Project's worktree 07, an older one in its root, one in another Project's folder.
  await gateRun('aaaa1111', join(repo, '.claude', 'worktrees', '07'), '2026-03-05T10:30:00.000Z')
  await gateRun('cccc3333', repo, '2026-02-20T12:00:00.000Z')
  await mkdir(join(base, 'other'), { recursive: true })
  await gateRun('bbbb2222', join(base, 'other'), '2026-03-05T10:40:00.000Z')

  // Three Sessions: the Orchestrator in the Run's Wave, a hidden one, one with no Node in the worktree 07.
  await session(A, repo, '2026-03-04T08:10:00.000Z', '2026-03-04T08:20:00.000Z')
  await session(B, repo, '2026-03-04T13:00:00.000Z', '2026-03-04T13:30:00.000Z')
  await session(C, join(repo, '.claude', 'worktrees', '07'), '2026-03-05T09:30:00.000Z', '2026-03-05T10:00:00.000Z')
})

afterEach(() => {
  removeTestTree(base)
})

/** gh as the account would answer: PR #12 of branch e/05 merged in the Run's Wave, its CI run. */
const gh: WorkTrackOptions['gh'] = async (_root, args) => {
  if (args[1] === 'graphql') {
    const pr = { number: 12, title: 'Five', headRefName: 'e/05', createdAt: '2026-03-04T08:30:00Z', mergedAt: '2026-03-04T09:50:00Z', mergeCommit: { oid: 'm'.repeat(40) }, commits: { nodes: [{ commit: { oid: 'h'.repeat(40) } }] } }
    return JSON.stringify({ data: { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [pr] } } })
  }
  const run = { id: 1, name: 'CI', head_branch: 'e/05', head_sha: 'h'.repeat(40), status: 'completed', conclusion: 'success', created_at: '2026-03-04T09:00:00Z', run_started_at: '2026-03-04T09:00:00Z', updated_at: '2026-03-04T09:10:00Z', pull_requests: [{ number: 12 }] }
  return JSON.stringify({ total_count: 1, workflow_runs: [run] })
}

function service(over: Partial<WorkTrackOptions> = {}): WorkTrackService {
  return new WorkTrackService({
    env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: claude },
    harnessHome: harness,
    projectRoot: (projectId) => {
      if (projectId !== PROJECT) throw new Error(`no Project ${projectId}`)
      return repo
    },
    harnessProject: async () => HARNESS_PROJECT,
    canvas: async () => CANVAS,
    gh,
    running: () => false,
    // Every Session runs: a wait with no end goes on.
    sessionLive: () => true,
    codex: () => null,
    transcriptCache: new TranscriptCache(),
    now: () => NOW,
    ...over,
  })
}

const brief = (view: WorkTrackView) => view.facts.map((fact) => [fact.kind, fact.source, fact.title, fact.start, fact.end, fact.session, fact.epic ?? null, fact.parent ?? null])

describe('the Work track of a Project', () => {
  // worfy-polish ticket 193 (review of #2482): with the transcript index the Claude Code transcripts are asked of it,
  // and its answer carries no responses; nothing of them is parsed in the service's own cache.
  it('reads the Claude Code transcripts through the transcript index when it has one, and gives the same view', async () => {
    const port = inThread(new TranscriptIndex({ home: claude }))
    const asked = vi.spyOn(port, 'workTrackTranscripts')
    const cache = new TranscriptCache()
    const through = await service({ index: port, transcriptCache: cache }).read(PROJECT, WEEK, { wait: true })
    expect(asked).toHaveBeenCalled()
    expect(await asked.mock.results[0]!.value).toMatchObject({ usage: [] })
    expect([...cache.entries()]).toEqual([])
    const without = await service().read(PROJECT, WEEK, { wait: true })
    expect(brief(through)).toEqual(brief(without))
    expect(through.sessions).toEqual(without.sessions)
    expect(brief(through).some(([kind]) => kind === 'turn')).toBe(true)
  })

  // worfy-polish ticket 371: the Session of the Assistant's Chat keeps its transcript.
  it("does not show the Assistant's own Session of a worfy whose data folder lies in the Project", async () => {
    const inside = join(repo, 'worfy-data')
    const own = 'f0f0f0f0-0000-4000-8000-000000000371'
    await session(own, assistantSessionDir(inside), '2026-03-04T15:00:00.000Z', '2026-03-04T15:10:00.000Z')
    const ids = async (dataDir: string) => (await service({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claude } }).read(PROJECT, WEEK, { wait: true })).sessions.map((info) => info.id)
    expect(await ids(inside)).toEqual([A, B, C])
    // With its data folder elsewhere the folder is the Project's own, as any other.
    expect(await ids(data)).toContain(own)
  })

  it('gives every fact of every source: the Run, a Wave sent by hand, the turns of three Sessions, the PR, CI, gate and the status change', async () => {
    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(() => workTrackViewSchema.parse(view)).not.toThrow()
    expect(view.loading).toEqual([])
    expect(view.gaps).toEqual([])
    const runId = `run:${RUN}`
    const waveId = `wave:${RUN}:1`
    const facts = brief(view)
    expect(facts).toEqual(
      expect.arrayContaining([
        ['run', 'journal', 'Run · e', '2026-03-04T08:00:00.000Z', '2026-03-04T10:05:00.000Z', null, 'e', null],
        ['wave', 'journal', 'Wave 1 · tickets 05', '2026-03-04T08:00:01.000Z', '2026-03-04T10:00:00.000Z', A, 'e', runId],
        ['wave', 'wave-marker', 'Wave · tickets 06', '2026-03-05T09:00:00.000Z', '2026-03-05T11:00:00.000Z', null, 'e', null],
        // The Orchestrator's turn in the Run's Wave takes the Wave, and its Epic, as its parent.
        ['turn', 'transcript', expect.any(String), '2026-03-04T08:10:00.000Z', '2026-03-04T08:20:00.000Z', A, null, waveId],
        ['turn', 'transcript', expect.any(String), '2026-03-04T13:00:00.000Z', '2026-03-04T13:30:00.000Z', B, null, null],
        ['turn', 'transcript', expect.any(String), '2026-03-05T09:30:00.000Z', '2026-03-05T10:00:00.000Z', C, null, null],
        ['pr', 'github', '#12 Five', '2026-03-04T08:30:00Z', '2026-03-04T09:50:00Z', null, 'e', null],
        ['ci', 'github', 'CI', '2026-03-04T09:00:00Z', '2026-03-04T09:10:00Z', null, 'e', null],
        ['gate', 'gate-log', 'gate fast', '2026-03-05T10:25:00.000Z', '2026-03-05T10:30:00.000Z', null, null, null],
        ['ticket-status', 'git', '05 open → claimed', '2026-03-04T08:05:00.000Z', '2026-03-04T08:05:00.000Z', null, 'e', null],
      ]),
    )
    // The Run's Wave and its marker are one Wave; the gate run of another Project is not here.
    expect(view.facts.filter((fact) => fact.kind === 'wave')).toHaveLength(2)
    expect(view.facts.filter((fact) => fact.kind === 'gate')).toHaveLength(1)
    expect(view.sessions.map((info) => [info.id, info.name, info.hidden, info.archived])).toEqual([
      [A, 'Orchestrator', false, false],
      [B, 'Side quest', true, false],
      [C, expect.stringContaining('Session c0c0'), false, true],
    ])
    // Only names: no text of a prompt or an answer.
    expect(JSON.stringify(view)).not.toContain('SECRET')
    // The summary: one merged PR, one Run; the hours of work are the union of Waves and turns.
    expect(view.summary.prsMerged).toBe(1)
    expect(view.summary.runs).toBe(1)
    expect(view.summary.byEpic[0]).toEqual({ epic: 'e', ms: expect.any(Number) })
  })

  // worfy-continuity ticket 09: a Run continued after a restart is one Run, the restart a Wait on the Run's lane.
  it('gives the Wait `restart` of a continued Run as a fact of that Run, and the lanes put it on the lane of Runs', async () => {
    const run = makeRunId(new Date('2026-03-05T14:00:00.000Z'), 'bbbbbb')
    const head = { run, project: PROJECT, epic: 'e' }
    const events = [
      { ...head, at: '2026-03-05T14:00:00.000Z', kind: 'run-started' },
      { ...head, at: '2026-03-05T14:00:01.000Z', kind: 'wave-started', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T14:30:00.000Z', kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['07'], wait: null },
      { ...head, at: '2026-03-05T14:33:00.000Z', kind: 'run-continued', after: 'update' },
      { ...head, at: '2026-03-05T15:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T15:00:01.000Z', kind: 'run-stopped', reason: 'tickets-done' },
    ]
    await writeFile(join(data, 'autopilot', `${run}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(() => workTrackViewSchema.parse(view)).not.toThrow()
    const runId = `run:${run}`
    const byStart = (a: unknown[], b: unknown[]): number => String(a[3]).localeCompare(String(b[3]))
    expect(brief(view).filter((fact) => fact[0] === 'run' || fact[0] === 'wait').sort(byStart)).toEqual([
      ['run', 'journal', 'Run · e', '2026-03-04T08:00:00.000Z', '2026-03-04T10:05:00.000Z', null, 'e', null],
      ['run', 'journal', 'Run · e', '2026-03-05T14:00:00.000Z', '2026-03-05T15:00:01.000Z', null, 'e', null],
      ['wait', 'journal', 'restart (update)', '2026-03-05T14:30:00.000Z', '2026-03-05T14:33:00.000Z', null, 'e', runId],
    ])
    const runs = lanesBySession(view)[0]!
    expect(runs.kind).toBe('runs')
    expect(runs.spans.filter((span) => span.kind === 'wait').map((span) => [span.title, span.end - span.start])).toEqual([['restart (update)', 3 * 60_000]])
    // A Wait is no work: the hours and the count of Runs stay as they were.
    expect(view.summary.runs).toBe(2)
  })

  // mutation-2026-12-13-r12 ticket 07 (S16-M6): only a Wait `restart` goes on the lane of Runs; a finished Wait of
  // another cause (here the Limits) is no restart and gives no fact `restart (…)`.
  it('puts only the Waits `restart` of a Run on the lane of Runs, not its finished Wait for the Limits', async () => {
    const run = makeRunId(new Date('2026-03-05T14:00:00.000Z'), 'cccccc')
    const head = { run, project: PROJECT, epic: 'e' }
    const events = [
      { ...head, at: '2026-03-05T14:00:00.000Z', kind: 'run-started' },
      { ...head, at: '2026-03-05T14:00:01.000Z', kind: 'wave-started', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T14:10:00.000Z', kind: 'limits-hit', window: 'five_hour', resetsAt: '2026-03-05T14:20:00.000Z' },
      { ...head, at: '2026-03-05T14:10:00.000Z', kind: 'waiting-until', until: '2026-03-05T14:20:00.000Z' },
      { ...head, at: '2026-03-05T14:20:00.000Z', kind: 'resumed' },
      { ...head, at: '2026-03-05T14:30:00.000Z', kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['07'], wait: null },
      { ...head, at: '2026-03-05T14:33:00.000Z', kind: 'run-continued', after: 'update' },
      { ...head, at: '2026-03-05T15:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T15:00:01.000Z', kind: 'run-stopped', reason: 'tickets-done' },
    ]
    await writeFile(join(data, 'autopilot', `${run}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(() => workTrackViewSchema.parse(view)).not.toThrow()
    expect(brief(view).filter((fact) => fact[0] === 'wait')).toEqual([
      ['wait', 'journal', 'restart (update)', '2026-03-05T14:30:00.000Z', '2026-03-05T14:33:00.000Z', null, 'e', `run:${run}`],
    ])
    expect(view.facts.some((fact) => fact.kind === 'wait' && fact.start === '2026-03-05T14:10:00.000Z')).toBe(false)
  })

  // worfy-polish ticket 449: a Run over a queue is on its second Epic and later ones too, and each Wave is of its own.
  describe('a Run over a queue of Epics, on its second one', () => {
    const run = makeRunId(new Date('2026-03-05T14:00:00.000Z'), 'dddddd')
    const D = 'd0d0d0d0-0000-4000-8000-000000000449'
    /** The Autopilot of the app: its state names the Epic it works on now, the second of the queue. */
    const onSecond = { running: (projectId: string, epic: string) => projectId === PROJECT && epic === 'f' }

    beforeEach(async () => {
      const head = { run, project: PROJECT }
      const events = [
        { ...head, epic: 'e', at: '2026-03-05T14:00:00.000Z', kind: 'run-started', epics: ['e', 'f'] },
        { ...head, epic: 'e', at: '2026-03-05T14:00:01.000Z', kind: 'wave-started', wave: 1, tickets: ['07'] },
        { ...head, epic: 'e', at: '2026-03-05T15:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['07'] },
        { ...head, epic: 'e', at: '2026-03-05T15:00:01.000Z', kind: 'epic-finished', outcome: 'done' },
        { ...head, epic: 'f', at: '2026-03-05T15:00:02.000Z', kind: 'epic-started', index: 2, of: 2 },
        { ...head, epic: 'f', at: '2026-03-05T15:00:03.000Z', kind: 'wave-started', wave: 1, tickets: ['03'], session: D },
        { ...head, epic: 'f', at: '2026-03-05T16:00:00.000Z', kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['03'], wait: null },
        { ...head, epic: 'f', at: '2026-03-05T16:03:00.000Z', kind: 'run-continued', after: 'update' },
      ]
      await writeFile(join(data, 'autopilot', `${run}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
      await marker('f-wave-20260305T150010Z', [['2026-03-05T15:00:10Z', 'wave-started', '03']])
      await session(D, repo, '2026-03-05T15:10:00.000Z', '2026-03-05T15:20:00.000Z')
    })

    it('goes on, and so does its open Wave', async () => {
      const view = await service(onSecond).read(PROJECT, WEEK, { wait: true })
      expect(view.facts.filter((fact) => fact.id === `run:${run}` || fact.id === `wave:${run}:2`).map((fact) => [fact.kind, fact.end, fact.outcome])).toEqual([
        ['run', null, null],
        ['wave', null, null],
      ])
      // Autopilot on another Epic, or on none: the Run is over at its last line.
      const over = await service({ running: (_projectId, epic) => epic === 'g' }).read(PROJECT, WEEK, { wait: true })
      expect(over.facts.find((fact) => fact.id === `run:${run}`)).toMatchObject({ end: '2026-03-05T16:03:00.000Z', outcome: 'stopped' })
    })

    it('gives each Wave its own Epic, the turns in it that one too, and draws a Wave with a marker once', async () => {
      const view = await service(onSecond).read(PROJECT, WEEK, { wait: true })
      expect(() => workTrackViewSchema.parse(view)).not.toThrow()
      const start = '2026-03-05T14:00:00.000Z'
      expect(view.facts.filter((fact) => fact.kind === 'wave' && fact.start >= start).map((fact) => [fact.source, fact.epic, fact.ticket])).toEqual([
        ['journal', 'e', '07'],
        ['journal', 'f', '03'],
      ])
      expect(view.facts.find((fact) => fact.kind === 'wait' && fact.start >= start)).toMatchObject({ title: 'restart (update)', epic: 'f' })
      // The hours: the Wave of `f` up to now; `e` has its own two Waves and the one sent by hand.
      const hours = new Map(view.summary.byEpic.map(({ epic, ms }) => [epic, ms]))
      expect(hours.get('f')).toBe(NOW - Date.parse('2026-03-05T15:00:03.000Z'))
      expect(hours.get('e')).toBe(Date.parse('2026-03-04T10:00:00.000Z') - Date.parse('2026-03-04T08:00:01.000Z') + 2 * 3_600_000 + 3_599_000)
      const turn = view.facts.find((fact) => fact.kind === 'turn' && fact.session === D)
      expect(turn?.parent).toBe(`wave:${run}:2`)
    })

    it('gives a Wave with no Tickets the Epic its line names', async () => {
      const path = join(data, 'autopilot', `${run}.jsonl`)
      const wave = { run, project: PROJECT, epic: 'f', at: '2026-03-05T17:00:00.000Z', kind: 'wave-started', wave: 2, tickets: [] }
      await writeFile(path, (await readFile(path, 'utf8')) + formatJournalLine(wave as JournalEvent))
      const view = await service(onSecond).read(PROJECT, WEEK, { wait: true })
      expect(view.facts.find((fact) => fact.id === `wave:${run}:3`)).toMatchObject({ kind: 'wave', epic: 'f' })
    })
  })

  it('changes no file in the Claude home, the Harness home or the repository (ADR-0005)', async () => {
    const snapshot = async (): Promise<string[]> => {
      const entries = await readdir(base, { recursive: true, withFileTypes: true })
      return Promise.all(
        entries
          .map((entry) => join(entry.parentPath, entry.name))
          .sort()
          .map(async (path) => {
            const info = await stat(path)
            const hash = info.isFile() ? createHash('sha1').update(await readFile(path)).digest('hex') : 'dir'
            return `${path} ${info.size} ${info.mtimeMs} ${hash}`
          }),
      )
    }
    const before = await snapshot()
    const work = service()
    await work.read(PROJECT, WEEK)
    await work.read(PROJECT, WEEK, { wait: true })
    await work.read(PROJECT, { kind: 'month', start: midnight(3, 1) }, { wait: true })
    expect(await snapshot()).toEqual(before)
  })

  it('gives the part of the period before the gate keeps its records as a gap', async () => {
    const month: Period = { kind: 'month', start: midnight(2, 1) }
    const view = await service().read(PROJECT, month, { wait: true })
    // The oldest record of the Project is later than the 31 days: no data before it.
    expect(view.gaps.filter((gap) => gap.source === 'gate-log')).toEqual([{ source: 'gate-log', start: month.start, end: '2026-02-20T11:55:00.000Z', why: GATE_GAP_WHY }])
    expect(view.facts.filter((fact) => fact.kind === 'gate').map((fact) => fact.end)).toEqual(['2026-02-20T12:00:00.000Z'])
    // A record older than the limit: no data before the limit.
    await gateRun('aaaa1111', join(repo, '.claude', 'worktrees', '07'), '2026-02-01T12:00:00.000Z')
    const older = await service().read(PROJECT, month, { wait: true })
    expect(older.gaps.filter((gap) => gap.source === 'gate-log')).toEqual([{ source: 'gate-log', start: month.start, end: new Date(NOW - TIMINGS_KEPT_MS).toISOString(), why: GATE_GAP_WHY }])
    expect(older.summary.gapCount).toBeGreaterThan(0)
    // A Week inside the limit has no gate gap.
    expect((await service().read(PROJECT, WEEK, { wait: true })).gaps).toEqual([])
  })

  it('gives GitHub that does not answer as a gap, and every other source still', async () => {
    const view = await service({
      gh: async () => {
        throw new Error('could not resolve host: api.github.com')
      },
    }).read(PROJECT, WEEK, { wait: true })
    const github = view.gaps.filter((gap) => gap.source === 'github')
    expect(github).toHaveLength(1)
    expect(github[0]?.why).toContain('GitHub did not answer: could not resolve host')
    expect(view.facts.some((fact) => fact.source === 'github')).toBe(false)
    expect(new Set(view.facts.map((fact) => fact.kind))).toEqual(new Set(['run', 'wave', 'turn', 'gate', 'ticket-status']))
  })

  it('answers without the transcripts while they are read and names them in `loading`; `wait` answers with them', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const work = service({
      canvas: async () => {
        await held
        return CANVAS
      },
    })
    const first = await work.read(PROJECT, WEEK)
    expect(first.loading).toContain('transcripts')
    expect(first.facts.some((fact) => fact.kind === 'turn')).toBe(false)
    expect(first.facts.some((fact) => fact.kind === 'run')).toBe(true)
    const waiting = work.read(PROJECT, WEEK, { wait: true })
    release()
    const full = await waiting
    expect(full.loading).toEqual([])
    expect(full.facts.filter((fact) => fact.kind === 'turn')).toHaveLength(3)
  })

  // worfy-polish ticket 534: every reader and the summary take the end of the period from the zone the window sent.
  it('gives a window in another time zone its whole Day: every source, its GitHub question and its summary', async () => {
    // 5 March in Kyiv, from 22:00Z to 22:00Z; the Machine is in Los Angeles, whose next midnight is 08:00Z.
    const day: Period = { kind: 'day', start: '2026-03-04T22:00:00.000Z', timeZone: 'Europe/Kyiv' }
    const asked: string[] = []
    const asking: WorkTrackOptions['gh'] = async (root, args) => {
      asked.push(args.join(' '))
      return gh(root, args)
    }
    const view = await inZone('America/Los_Angeles', () => service({ gh: asking }).read(PROJECT, day, { wait: true }))
    expect(view.period).toEqual(day)
    expect(view.summary.days.map(({ start }) => new Date(start).toISOString())).toEqual([day.start])
    const kinds = brief(view).map(([kind]) => kind)
    expect(kinds).toEqual(expect.arrayContaining(['wave', 'turn', 'gate']))
    // Session C worked from 09:30Z to 10:00Z, inside the Wave sent by hand from 09:00Z to 11:00Z.
    expect(view.summary.workMs).toBe(2 * 3_600_000)
    expect(asked.some((args) => args.includes('merged:2026-03-04T22:00:00Z..2026-03-05T21:59:59Z'))).toBe(true)
  })

  it('keeps the answers for a Day of one zone apart from those for a Day that starts with it and ends at another midnight', async () => {
    const start = '2026-03-04T22:00:00.000Z'
    const asked: string[] = []
    let answer = (): void => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    const asking: WorkTrackOptions['gh'] = async (root, args) => {
      asked.push(args.join(' '))
      await answered
      return gh(root, args)
    }
    const ranges = (): string[] => asked.flatMap((args) => /merged:(\S+)/u.exec(args)?.[1] ?? []).sort()
    await inZone('America/Los_Angeles', async () => {
      const work = service({ gh: asking })
      // GitHub has not answered the first window yet when the second one asks.
      await work.read(PROJECT, { kind: 'day', start, timeZone: 'Europe/Kyiv' })
      // A window of an older build: the Day ends at the midnight of this Machine.
      await work.read(PROJECT, { kind: 'day', start })
      await vi.waitFor(() => expect(ranges()).toHaveLength(2), { timeout: ms(10_000) })
      answer()
      expect((await work.read(PROJECT, { kind: 'day', start }, { wait: true })).loading).toEqual([])
    })
    expect(ranges()).toEqual(['2026-03-04T22:00:00Z..2026-03-05T07:59:59Z', '2026-03-04T22:00:00Z..2026-03-05T21:59:59Z'])
  })

  it('refuses a Project that is not in the list', async () => {
    await expect(service().read('nope-00000000', WEEK)).rejects.toThrow(/no Project/)
  })
})

/** The journal of Session states of `id`, as src/main/agent/session-states.ts writes it: one JSON line per fact. */
async function journal(id: string, lines: readonly Record<string, unknown>[]): Promise<void> {
  await put(join(sessionStatesFolder({ WORFY_DATA_DIR: data }), `${id}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
}

const T = (iso: string): number => Date.parse(iso)
const USAGE = { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }
const result = (at: string, isError: boolean, interrupted = false) => ({ at: T(at), kind: 'result', durationMs: 1000, numTurns: 1, isError, interrupted, costUsd: 0, totalUsd: 0, usage: USAGE })
const waitLine = (at: string, phase: 'start' | 'end', requestId: string, ask: 'permission' | 'question' = 'permission') => ({ at: T(at), kind: 'wait', phase, requestId, toolUseId: `toolu_${requestId}`, ask })

/** The facts of the journals of Session states in a view, by their start. */
const stateFacts = (view: WorkTrackView | undefined) =>
  (view?.facts ?? [])
    .filter((fact) => fact.source === 'session-state')
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((fact) => [fact.session, fact.kind, fact.title, fact.start, fact.end, fact.outcome])

const iso = (text: string): string => new Date(text).toISOString()

// worfy-agent-turn ticket 10: the waits for a person's answer and the errors of a Session come from its journal of
// states (ticket 02), read only through readSessionStates; a Session's lane shows them. No text of the journal's
// requests reaches the view.
describe('the waits and errors of the Sessions from their journals of states (worfy-agent-turn ticket 10)', () => {
  it('gives each Session of the period its waits for a person and its errors, an unanswered one going on, and no ids of the requests', async () => {
    await journal(A, [
      { at: T('2026-03-04T08:11:00.000Z'), kind: 'state', state: 'busy' },
      waitLine('2026-03-04T08:12:00.000Z', 'start', 'r-1'),
      waitLine('2026-03-04T08:15:00.000Z', 'end', 'r-1'),
      result('2026-03-04T08:19:00.000Z', true),
      // an interrupted part is no error
      result('2026-03-04T08:19:30.000Z', true, true),
      { at: T('2026-03-04T08:20:00.000Z'), kind: 'state', state: 'error' },
      // a wait of the week before is not in the period
      waitLine('2026-02-20T08:00:00.000Z', 'start', 'r-old'),
      waitLine('2026-02-20T08:05:00.000Z', 'end', 'r-old'),
      waitLine('2026-03-06T11:50:00.000Z', 'start', 'r-2', 'question'),
    ])
    // A wait with no end in the journal ends when the Session closed.
    await journal(B, [waitLine('2026-03-04T13:05:00.000Z', 'start', 'r-3'), { at: T('2026-03-04T13:20:00.000Z'), kind: 'state', state: 'closed' }])
    // The journal of a Session of no Node and no transcript of this Project is not read.
    await journal('e0e0e0e0-0000-4000-8000-00000000000e', [waitLine('2026-03-05T10:00:00.000Z', 'start', 'r-4')])

    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(() => workTrackViewSchema.parse(view)).not.toThrow()
    expect(stateFacts(view)).toEqual([
      [A, 'wait', 'Waits for you · permission', iso('2026-03-04T08:12:00.000Z'), iso('2026-03-04T08:15:00.000Z'), 'ok'],
      [A, 'error', 'Turn ended with an error', iso('2026-03-04T08:19:00.000Z'), iso('2026-03-04T08:19:00.000Z'), 'failed'],
      [A, 'error', 'Agent stopped with an error', iso('2026-03-04T08:20:00.000Z'), iso('2026-03-04T08:20:00.000Z'), 'failed'],
      [B, 'wait', 'Waits for you · permission', iso('2026-03-04T13:05:00.000Z'), iso('2026-03-04T13:20:00.000Z'), 'ok'],
      [A, 'wait', 'Waits for you · question', iso('2026-03-06T11:50:00.000Z'), null, null],
    ])
    expect(view.gaps).toEqual([])
    const text = JSON.stringify(view.facts.filter((fact) => fact.source === 'session-state'))
    expect(text).not.toMatch(/toolu_|r-1|r-2|r-3/u)

    const lane = lanesBySession(view).find((each) => each.id === `session:${A}`)!
    expect([lane.waits.length, lane.errors.length]).toEqual([2, 2])
  })

  it('gives a Session of the Canvas with no transcript its lane, named by its Node, when its journal has a wait', async () => {
    const D = 'd0d0d0d0-0000-4000-8000-00000000000d'
    await journal(D, [waitLine('2026-03-06T11:58:00.000Z', 'start', 'r-5')])
    const view = await service({ canvas: async () => [...CANVAS, { id: D, title: 'Fresh helper', hidden: false }] }).read(PROJECT, WEEK, { wait: true })
    expect(stateFacts(view)).toEqual([[D, 'wait', 'Waits for you · permission', iso('2026-03-06T11:58:00.000Z'), null, null]])
    expect(view.sessions.find((session) => session.id === D)).toEqual({ id: D, name: 'Fresh helper', vendor: 'claude', hidden: false, archived: false })
    expect(lanesBySession(view).find((each) => each.id === `session:${D}`)?.title).toBe('Fresh helper')
  })

  it('gives nothing of a Session with no journal, and the view is as without journals', async () => {
    const without = await service().read(PROJECT, WEEK, { wait: true })
    await journal(A, [])
    const empty = await service().read(PROJECT, WEEK, { wait: true })
    expect(stateFacts(without)).toEqual([])
    expect(brief(empty)).toEqual(brief(without))
    expect(empty.sessions).toEqual(without.sessions)
  })

  it('draws a wait past the end of the turn to its own end: a Subagent in the background asked (worfy-polish ticket 408)', async () => {
    const state = (at: string, value: string) => ({ at: T(at), kind: 'state', state: value })
    const waits = [
      state('2026-03-04T09:00:00.000Z', 'busy'),
      waitLine('2026-03-04T09:01:00.000Z', 'start', 'r-8'),
      state('2026-03-04T09:01:00.001Z', 'needs_permission'),
      result('2026-03-04T09:02:00.000Z', false),
      state('2026-03-04T09:02:00.001Z', 'idle'),
      // The next turn begins with the request open.
      state('2026-03-04T09:10:00.000Z', 'busy'),
      state('2026-03-04T09:10:00.001Z', 'needs_permission'),
      result('2026-03-04T09:12:00.000Z', false),
      state('2026-03-04T09:12:00.001Z', 'idle'),
    ]
    await journal(A, waits)
    const drawn = async () => stateFacts(await service().read(PROJECT, WEEK, { wait: true }))
    expect(await drawn()).toEqual([[A, 'wait', 'Waits for you · permission', iso('2026-03-04T09:01:00.000Z'), null, null]])
    await journal(A, [...waits, waitLine('2026-03-04T09:40:00.000Z', 'end', 'r-8')])
    expect(await drawn()).toEqual([[A, 'wait', 'Waits for you · permission', iso('2026-03-04T09:01:00.000Z'), iso('2026-03-04T09:40:00.000Z'), 'ok']])
  })

  it('a wait whose own end the journal lost ends where the Session worked with no request open, not now', async () => {
    const state = (at: string, value: string) => ({ at: T(at), kind: 'state', state: value })
    const asked = waitLine('2026-03-04T09:01:00.000Z', 'start', 'r-9')
    const ended = async (...lines: unknown[]) => {
      await journal(A, [state('2026-03-04T09:00:00.000Z', 'busy'), asked, ...lines] as never)
      return stateFacts(await service().read(PROJECT, WEEK, { wait: true })).map((fact) => fact[4])
    }
    // Answered in the turn: it leaves needs_permission.
    expect(await ended(state('2026-03-04T09:01:00.001Z', 'needs_permission'), state('2026-03-04T09:05:00.000Z', 'busy'))).toEqual([iso('2026-03-04T09:05:00.000Z')])
    // Over between the turns: the next one begins and does not wait. The later start of the Session is not its end.
    expect(await ended(state('2026-03-04T09:06:00.000Z', 'idle'), state('2026-03-04T09:07:00.000Z', 'busy'), state('2026-03-04T09:08:00.000Z', 'idle'), state('2026-03-05T09:00:00.000Z', 'starting'))).toEqual([iso('2026-03-04T09:07:00.000Z')])
    // A turn that has only begun may wait yet: the line of it is about to be written.
    expect(await ended(state('2026-03-04T09:06:00.000Z', 'idle'), state('2026-03-04T09:07:00.000Z', 'busy'))).toEqual([null])
  })

  it('ends a wait with no end at the last line before the Session starts again: a wait does not outlive its process (worfy-polish ticket 408)', async () => {
    await journal(A, [
      waitLine('2026-03-04T09:00:00.000Z', 'start', 'r-6'),
      { at: T('2026-03-04T09:20:00.000Z'), kind: 'state', state: 'idle' },
      // worfy quit or the Machine went down meanwhile; the Session was resumed later
      { at: T('2026-03-05T09:30:00.000Z'), kind: 'state', state: 'starting' },
      { at: T('2026-03-05T09:31:00.000Z'), kind: 'state', state: 'busy' },
    ])
    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(stateFacts(view)).toEqual([[A, 'wait', 'Waits for you · permission', iso('2026-03-04T09:00:00.000Z'), iso('2026-03-04T09:20:00.000Z'), 'ok']])
  })

  it('ends a wait with no end at the last line of the journal when the app runs the Session no more, and keeps it going while it does', async () => {
    const lines = [waitLine('2026-03-04T13:05:00.000Z', 'start', 'r-7'), { at: T('2026-03-04T13:06:00.000Z'), kind: 'status', status: 'requesting' }]
    await journal(B, lines)
    const live = vi.fn((id: string) => id === B)
    const going = await service({ sessionLive: live }).read(PROJECT, WEEK, { wait: true })
    expect(stateFacts(going)).toEqual([[B, 'wait', 'Waits for you · permission', iso('2026-03-04T13:05:00.000Z'), null, null]])
    expect(live).toHaveBeenCalledWith(B)

    // worfy crashed or the Machine went down during the wait: its journal ends with no answer and no state.
    const gone = await service({ sessionLive: () => false }).read(PROJECT, WEEK, { wait: true })
    expect(stateFacts(gone)).toEqual([[B, 'wait', 'Waits for you · permission', iso('2026-03-04T13:05:00.000Z'), iso('2026-03-04T13:06:00.000Z'), 'ok']])
    // A later Day does not show it.
    const later = await service({ sessionLive: () => false }).read(PROJECT, { kind: 'day', start: midnight(3, 6) }, { wait: true })
    expect(stateFacts(later)).toEqual([])
  })
})

describe('the live Work track (worfy-agent-turn ticket 09)', () => {
  const D = 'd0d0d0d0-0000-4000-8000-000000000004'
  const E = 'e0e0e0e0-0000-4000-8000-000000000005'
  /** The local Day that holds NOW, and the one before it. */
  const today = (back = 0): Period => {
    const at = new Date(NOW)
    return { kind: 'day', start: new Date(at.getFullYear(), at.getMonth(), at.getDate() - back).toISOString() }
  }

  beforeEach(() => {
    // Only the clock and the timers: the files and git are read for real meanwhile.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The signals a test sends by hand, and how many listen to them now. */
  function signals() {
    const heard = { transcripts: new Set<() => void>(), journals: new Set<() => void>(), tickets: new Set<() => void>(), states: new Set<() => void>() }
    const listen = (set: Set<() => void>, changed: () => void) => {
      set.add(changed)
      return () => {
        set.delete(changed)
      }
    }
    const port: WorkTrackSignals = {
      transcripts: (changed) => listen(heard.transcripts, changed),
      journals: (projectId, changed) => listen(heard.journals, changed),
      tickets: (projectId, root, changed) => listen(heard.tickets, changed),
      states: (changed) => listen(heard.states, changed),
    }
    return {
      port,
      fire: (kind: keyof typeof heard) => [...heard[kind]].forEach((changed) => changed()),
      listening: () => heard.transcripts.size + heard.journals.size + heard.tickets.size + heard.states.size,
    }
  }

  function live(over: Partial<WorkTrackOptions> = {}) {
    const signal = signals()
    const canvas = vi.fn(async () => CANVAS)
    const work = service({ now: () => Date.now(), signals: signal.port, canvas, ...over })
    const sent: WorkTrackView[] = []
    const subscriber = (id: ClientId = 'window'): WorkTrackSubscriber => ({ id, send: (view) => sent.push(view) })
    /** Moves the clock by `ms`, and waits for the recompute it started to end. */
    const after = async (ms: number): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms)
      await work.idle()
    }
    return { work, signal, canvas, sent, subscriber, after }
  }

  const sessionsOf = (view: WorkTrackView | undefined): string[] => [...new Set((view?.facts ?? []).flatMap((fact) => (fact.session === null ? [] : [fact.session])))]
  const statusesOf = (view: WorkTrackView | undefined): string[] => (view?.facts ?? []).filter((fact) => fact.kind === 'ticket-status').map((fact) => fact.title)

  it('sends a followed Week at most once in 5 s however often its sources signal, with the work that came', async () => {
    const { work, signal, sent, subscriber, after } = live()
    const answer = await work.watch(PROJECT, WEEK, subscriber())
    expect(answer.live).toBe(true)
    expect(() => workTrackViewSchema.parse(answer.view)).not.toThrow()
    // The slow sources of the first answer come as soon as they are in.
    await work.idle()
    const first = sent.length
    expect([answer.view, ...sent].at(-1)!.loading).toEqual([])

    await session(D, repo, '2026-03-06T11:00:00.000Z', '2026-03-06T11:30:00.000Z')
    for (let second = 0; second < 4; second++) {
      await after(1_000)
      signal.fire('transcripts')
      signal.fire('journals')
    }
    await after(999)
    expect(sent).toHaveLength(first)
    await after(1)
    expect(sent).toHaveLength(first + 1)
    expect(sessionsOf(sent.at(-1))).toContain(D)

    // The next burst: again 5 s after the last recompute, not at its first signal.
    await session(E, repo, '2026-03-06T11:40:00.000Z', '2026-03-06T11:45:00.000Z')
    signal.fire('transcripts')
    await after(4_999)
    expect(sent).toHaveLength(first + 1)
    await after(1)
    expect(sent).toHaveLength(first + 2)
    expect(sessionsOf(sent.at(-1))).toContain(E)
    work.dispose()
  })

  // worfy-agent-turn ticket 10: a write to a journal of Session states is a signal of its own.
  it('recomputes on a write to a journal of Session states, and sends the wait for a person that came', async () => {
    const { work, signal, sent, subscriber, after } = live()
    await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const first = sent.length
    expect(stateFacts([...sent].at(-1))).toEqual([])

    await journal(A, [waitLine('2026-03-06T11:59:00.000Z', 'start', 'r-live')])
    await after(10_000)
    // No signal, no recompute: the journal is not polled.
    expect(sent).toHaveLength(first)
    signal.fire('states')
    await after(0)
    expect(sent).toHaveLength(first + 1)
    expect(stateFacts(sent.at(-1))).toEqual([[A, 'wait', 'Waits for you · permission', iso('2026-03-06T11:59:00.000Z'), null, null]])
    work.dispose()
  })

  it('recomputes on a signal but sends nothing when nothing changed, and recomputes nothing without one', async () => {
    const { work, signal, canvas, sent, subscriber, after } = live()
    await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const first = sent.length
    const reads = canvas.mock.calls.length
    await after(30_000)
    expect(canvas.mock.calls.length).toBe(reads)
    // The first signal is recomputed at once (the last computation was long ago), the second 5 s after it.
    signal.fire('transcripts')
    signal.fire('journals')
    await after(4_999)
    expect(canvas.mock.calls.length).toBe(reads + 1)
    await after(1)
    expect(canvas.mock.calls.length).toBe(reads + 2)
    expect(sent).toHaveLength(first)
    work.dispose()
  })

  // Review of #2806, round 1: a gap ends at `now` (the Codex archived threads, a source that failed), and `now` moves
  // with every recompute; that alone is no change of the Project's work.
  const codexListed: HistoryPart = {
    // One thread last written before the period: none is read, but the Project has Codex threads.
    list: async () => [{ id: 'thr-old-0001', cwd: repo, title: null, updatedAt: Date.parse('2026-02-20T08:00:00.000Z'), origin: 'external' }],
    read: async () => {
      throw new Error('no thread is read here')
    },
  }
  const failing = async (): Promise<CanvasSession[]> => {
    throw new Error('the layout could not be read')
  }
  it.each([
    ['the Codex archived threads', 'codex', { codex: () => codexListed }],
    ['a source that failed', 'transcript', { canvas: failing }],
    // The status is kept between its reads, and so is the end of its gap.
    ['git that does not start, its status kept', 'git', { gitProgram: 'worfy-test-no-such-git' }],
  ] as const)('sends nothing on signals when only a gap that ends at now moved: %s', async (_name, source, over) => {
    const { work, signal, sent, subscriber, after } = live(over)
    const answer = await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const view = [answer.view, ...sent].at(-1)!
    expect(view.gaps.filter((gap) => gap.source === source).map((gap) => gap.end)).toEqual([new Date(NOW).toISOString()])
    const first = sent.length
    for (let step = 0; step < 3; step++) {
      signal.fire('transcripts')
      await after(5_000)
    }
    expect(sent).toHaveLength(first)
    work.dispose()
  })

  it('sends the view with nothing left loading and each slow source a gap when its recompute fails, so the screen waits no more', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    // The following and the first answer find the Project; the recompute that brings the slow sources does not.
    let roots = 0
    const { work, sent, subscriber, after } = live({
      canvas: async () => {
        await held
        return CANVAS
      },
      projectRoot: () => {
        roots += 1
        if (roots > 2) throw new Error('the Project is not in the list any more')
        return repo
      },
    })
    const answer = await work.watch(PROJECT, WEEK, subscriber())
    expect(answer.view.loading).toContain('transcripts')
    await after(0)
    expect(sent).toHaveLength(1)
    const failed = sent[0]!
    expect(() => workTrackViewSchema.parse(failed)).not.toThrow()
    expect(failed.loading).toEqual([])
    expect(brief(failed)).toEqual(brief(answer.view))
    const why = failed.gaps.filter((gap) => gap.why.includes('the Project is not in the list any more'))
    expect(why.map((gap) => gap.source).sort()).toEqual(answer.view.loading.map((source) => (source === 'transcripts' ? 'transcript' : source)).sort())
    release()
    work.dispose()
  })

  it('sends nothing for a gap that ends at the now of a read another call started before', async () => {
    let held: (() => void) | null = null
    const canvas = async (): Promise<CanvasSession[]> => {
      if (held !== null) await new Promise<void>((resolve) => (held = resolve))
      return CANVAS
    }
    const { work, signal, sent, subscriber, after } = live({ codex: () => codexListed, canvas })
    await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const first = sent.length
    // A window's own read at 10 s starts the slow sources, and they wait; a recompute at 12 s takes them as they are.
    await after(10_000)
    held = () => undefined
    const read = work.read(PROJECT, WEEK)
    await after(2_000)
    signal.fire('transcripts')
    const release = held as () => void
    release()
    await work.idle()
    await read
    expect(sent).toHaveLength(first)
    work.dispose()
  })

  it('stops following a Day once it is over', async () => {
    const { work, signal, sent, canvas, subscriber, after } = live()
    const day = today()
    expect((await work.watch(PROJECT, day, subscriber())).live).toBe(true)
    await work.idle()
    expect(signal.listening()).toBe(4)
    // GitHub's minute keeps signalling through the day; the first signal after its end lets it go.
    await after(periodBounds(day).end - NOW + 1_000)
    expect(signal.listening()).toBe(0)
    const count = sent.length
    const reads = canvas.mock.calls.length
    await after(120_000)
    expect([sent.length, canvas.mock.calls.length]).toEqual([count, reads])
  })

  it('reads GitHub once a minute with no signal, and no more often for many', async () => {
    let searches = 0
    const counted: WorkTrackOptions['gh'] = async (root, args) => {
      const answer = await gh(root, args)
      if (args[1] !== 'graphql') return answer
      searches += 1
      if (searches === 1) return answer
      // The minute after: PR #13 merged today.
      const read = JSON.parse(answer) as { data: { search: { nodes: Record<string, unknown>[] } } }
      read.data.search.nodes.push({ ...read.data.search.nodes[0], number: 13, title: 'Thirteen', headRefName: 'e/06', createdAt: '2026-03-06T10:00:00Z', mergedAt: '2026-03-06T11:00:00Z' })
      return JSON.stringify(read)
    }
    const { work, signal, canvas, sent, subscriber, after } = live({ gh: counted })
    await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const first = sent.length
    const reads = canvas.mock.calls.length
    expect(searches).toBe(1)

    await after(59_999)
    expect([searches, canvas.mock.calls.length, sent.length]).toEqual([1, reads, first])
    await after(1)
    expect(searches).toBe(2)
    expect(sent).toHaveLength(first + 1)
    expect(sent.at(-1)!.facts.map((fact) => fact.title)).toContain('#13 Thirteen')

    // Signals every 5 s recompute the rest; GitHub waits for its minute.
    for (let step = 0; step < 11; step++) {
      signal.fire('transcripts')
      await after(5_000)
    }
    expect(searches).toBe(2)
    await after(5_000)
    expect(searches).toBe(3)
    work.dispose()
  })

  it('reads the Ticket status from the main branch the Profile names (worfy-polish ticket 509)', async () => {
    git(repo, '2026-03-04T08:05:00Z', 'branch', '-m', 'main', 'trunk')
    git(repo, '2026-03-04T08:05:00Z', 'branch', 'main', 'trunk~1')
    git(repo, '2026-03-04T08:05:00Z', 'checkout', '-q', 'main')
    const statuses = async (over: Partial<WorkTrackOptions>): Promise<string[]> => statusesOf(await service(over).read(PROJECT, WEEK, { wait: true }))
    const asked: string[] = []
    const mainBranch: WorkTrackOptions['mainBranch'] = async (root) => {
      asked.push(root)
      return { mainBranch: 'trunk' }
    }
    expect(await statuses({ mainBranch })).toEqual(['05 open → claimed'])
    expect(asked).toEqual([repo])
    // On `main` nobody claimed it.
    expect(await statuses({ mainBranch: async () => ({}) })).toEqual([])
    expect(await statuses({})).toEqual([])
    // The remote is behind: merged locally, the claim nobody has pushed is seen all the same.
    git(repo, '2026-03-04T08:05:00Z', 'update-ref', 'refs/remotes/origin/trunk', 'trunk~1')
    expect(await statuses({ mainBranch })).toEqual([])
    expect(await statuses({ mainBranch: async () => ({ mainBranch: 'trunk', finish: 'local-green' }) })).toEqual(['05 open → claimed'])
  })

  it('reads the Ticket status again on a change of a Ticket file, at most once a minute', async () => {
    const { work, signal, sent, subscriber, after } = live()
    const answer = await work.watch(PROJECT, WEEK, subscriber())
    await work.idle()
    const first = sent.length
    expect(statusesOf([answer.view, ...sent].at(-1))).toEqual(['05 open → claimed'])

    await after(10_000)
    await put(join(repo, '.scratch', 'e', 'issues', '05-five.md'), '# 05\n\nStatus: done\n')
    git(repo, '2026-03-06T11:50:00Z', 'commit', '-q', '-am', 'docs: 05 done')
    signal.fire('tickets')
    signal.fire('transcripts')
    // Recomputed for the transcripts at 15 s: the status is not read again within its minute, so nothing changed.
    await after(5_000)
    expect(sent).toHaveLength(first)
    await after(44_999)
    expect(sent).toHaveLength(first)
    await after(1)
    expect(sent).toHaveLength(first + 1)
    expect(statusesOf(sent.at(-1))).toEqual(['05 open → claimed', '05 claimed → done'])
    work.dispose()
  })

  it('follows no Month and no past period; a move to a past period, closing the view and a window going end the following', async () => {
    const { work, signal, canvas, sent, subscriber, after } = live()
    const month = await work.watch(PROJECT, { kind: 'month', start: midnight(3, 1) }, subscriber('a'))
    expect(month.live).toBe(false)
    expect(month.view.period.kind).toBe('month')
    expect(signal.listening()).toBe(0)
    expect((await work.watch(PROJECT, { kind: 'week', start: midnight(2, 23) }, subscriber('a'))).live).toBe(false)
    expect(signal.listening()).toBe(0)

    // The Day that holds now is followed; the window going to the Day before ends it.
    expect((await work.watch(PROJECT, today(), subscriber('a'))).live).toBe(true)
    expect(signal.listening()).toBe(4)
    expect((await work.watch(PROJECT, today(1), subscriber('a'))).live).toBe(false)
    expect(signal.listening()).toBe(0)

    // Two windows on the Week: one following for both, until the last of them leaves.
    await work.watch(PROJECT, WEEK, subscriber('a'))
    await work.watch(PROJECT, WEEK, subscriber('b'))
    expect(signal.listening()).toBe(4)
    expect(work.unwatch(PROJECT, 'a')).toBe(true)
    expect(signal.listening()).toBe(4)
    work.drop('b')
    expect(signal.listening()).toBe(0)
    expect(work.unwatch(PROJECT, 'b')).toBe(false)

    await work.idle()
    const count = sent.length
    const reads = canvas.mock.calls.length
    await after(120_000)
    expect([sent.length, canvas.mock.calls.length]).toEqual([count, reads])
  })

  // worfy-polish ticket 534: this Machine in Los Angeles; the Day of the window ends at its own midnight.
  it('follows the Day of a window in another time zone to its end there, apart from a window of an older build', async () => {
    const { work, signal, subscriber } = live()
    await inZone('America/Los_Angeles', async () => {
      // The Day of 6 March in Kyiv: 22:00Z to 22:00Z. For this Machine it would be over at 08:00Z, before NOW.
      const start = '2026-03-05T22:00:00.000Z'
      expect((await work.watch(PROJECT, { kind: 'day', start, timeZone: 'Europe/Kyiv' }, subscriber('new'))).live).toBe(true)
      expect((await work.watch(PROJECT, { kind: 'day', start }, subscriber('old'))).live).toBe(false)
      expect(signal.listening()).toBe(4)
      work.dispose()
      await work.idle()
    })
  })

  it('follows one Day for two windows in two zones apart: each gets the period it asked for', async () => {
    const { work, signal, subscriber } = live()
    const start = '2026-03-05T22:00:00.000Z'
    for (const timeZone of ['Europe/Kyiv', 'Africa/Johannesburg']) {
      const { view, live: followed } = await work.watch(PROJECT, { kind: 'day', start, timeZone }, subscriber(timeZone))
      expect([view.period, followed]).toEqual([{ kind: 'day', start, timeZone }, true])
    }
    expect(signal.listening()).toBe(8)
    work.dispose()
    await work.idle()
  })

  it('over the link: workTrack.watch answers the view and pushes workTrack.changed until workTrack.unwatch, and access off drops it', async () => {
    const view = await service().read(PROJECT, WEEK, { wait: true })
    const held = new Map<ClientId, WorkTrackSubscriber>()
    const calls: string[] = []
    const stub: Pick<WorkTrackService, 'read' | 'watch' | 'unwatch' | 'drop'> = {
      read: async () => view,
      watch: async (projectId, period, subscriber) => {
        calls.push(`watch ${period.kind}`)
        held.set(subscriber.id, subscriber)
        return { view, live: true }
      },
      unwatch: (projectId, id) => {
        calls.push('unwatch')
        return held.delete(id)
      },
      drop: (id) => {
        calls.push('drop')
        held.delete(id)
      },
    }
    const adapter = await createLinkIpc({ modules: { './work-track.ts': async () => workTrackHandlers(async () => stub, () => [{ id: PROJECT, path: base }], () => maskedSessions(base).sessions) }, isLinked: () => true })
    const got: [string, unknown][] = []
    const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: (channel, payload) => got.push([channel, payload]), local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess('read')
    try {
      expect(adapter.channels().sort()).toEqual(['workTrack.read', 'workTrack.unwatch', 'workTrack.watch'])
      expect(await adapter.call(peer, 'workTrack.watch', { projectId: PROJECT, period: WEEK }, 'Studio')).toMatchObject({ ok: true, value: { live: true, view: { projectId: PROJECT } } })
      for (const subscriber of held.values()) subscriber.send({ ...view, now: '2026-03-06T12:00:05.000Z' })
      expect(got.filter(([name]) => name === 'workTrack.changed').map(([, payload]) => (payload as WorkTrackView).now)).toEqual(['2026-03-06T12:00:05.000Z'])
      expect(await adapter.call(peer, 'workTrack.unwatch', { projectId: PROJECT }, 'Studio')).toEqual({ ok: true, value: { closed: true } })
      await adapter.call(peer, 'workTrack.watch', { projectId: PROJECT, period: WEEK }, 'Studio')
      peer.setAccess('off')
      await vi.advanceTimersByTimeAsync(0)
      await new Promise((resolve) => setImmediate(resolve))
      expect(calls).toEqual(['watch week', 'unwatch', 'watch week', 'drop'])
      expect(held.size).toBe(0)
    } finally {
      peer.close()
    }
  })
})

describe('the service of the app', () => {
  it('gets `worktree.base` and `workflow.finish` of the Profile as the workflow watch reads it (worfy-polish ticket 509)', async () => {
    vi.resetModules()
    const made: WorkTrackOptions[] = []
    const layout = { mode: 'full', mainBranch: 'upstream/dev', finish: 'local-green' }
    const mocks: Record<string, object> = {
      electron: { app: { on: () => undefined } },
      '../../src/main/work-track/service': {
        WorkTrackService: class {
          constructor(options: WorkTrackOptions) {
            made.push(options)
          }
        },
      },
      '../../src/main/ipc/autopilot': { sharedAutopilot: () => undefined },
      '../../src/main/ipc/checks': { sharedPrTracker: () => undefined },
      '../../src/main/ipc/workflow': { workflowHub: {} },
      '../../src/main/usage/transcript-index/app-index': { appTranscriptIndex: () => undefined },
      '../../src/main/workflow/folder': { projectLayouts: () => ({ get: (root: string) => Promise.resolve(root === repo ? layout : {}) }) },
    }
    for (const [path, module] of Object.entries(mocks)) vi.doMock(path, () => module)
    try {
      const { sharedWorkTrack } = await import('../../src/main/ipc/work-track')
      await sharedWorkTrack()
      expect(made).toHaveLength(1)
      expect(await made[0]!.mainBranch!(repo)).toMatchObject({ mainBranch: 'upstream/dev', finish: 'local-green' })
    } finally {
      for (const path of Object.keys(mocks)) vi.doUnmock(path)
      vi.resetModules()
    }
  })
})
