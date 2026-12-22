// scripts/dev-speed.mjs: the numbers of Epic worfy-dev-speed (ticket 10), from GitHub, the transcripts, the guard's
// log, the Autopilot Journals and the Ticket files. The fixture (test/fixtures/dev-speed/, synthetic) is one week,
// 2026-11-01 … 2026-11-07, counted by hand below; every number the test checks comes from that count.
//
// gh.json, the recorded answers of gh (key: the arguments joined by a space):
//   PR runs of the CI workflow, attempt 1 (minutes from the run's creation to its last job):
//     101 demo-a/01  21 min, critical path macos-e2e (10:20), windows-e2e shards 11 and 13 min, the last ends at 14;
//     102 demo-a/01  12 min, critical path windows-e2e (12:11), shards 10 and 9 min, the last ends at 11;
//     103 demo-b/02  31 min, critical path macos-e2e; run_attempt 2, so attempt 1's verdict comes from its jobs;
//     104 demo-b/02  cancelled: left out;  105 docs/x: only lint-typecheck ran, no code run;
//     106 demo-c/03  11 min, critical path linux-tests (09:10), one windows-e2e shard of 8 min ending at 9;
//     108 demo-d/04  12 min, critical path macos-tests (a macOS job too); its PR was opened before the window;
//     110 demo-x/07  run_attempt 2, attempt 1 cancelled (its jobs say so): left out;
//     111 demo-f/06  5 min, critical path "windows (1/3) / tests", the job windows; created before its PR was opened;
//     107 in progress: left out, its jobs never asked for;  301 workflow_dispatch: not a PR or a push, never asked.
//   → 6 code runs: 5, 11, 12, 12, 21, 31 → median 12, p90 31, 4 of 6 within 15 min; macOS critical 3 of 6, the top
//     job macos-e2e (2); the longest windows-e2e shard 13, 10, 8 → median 10; its end after the start 14, 11, 9 → 11.
//   Push runs on main: 201 fails (attempt 1 ends 11-02 13:21), 202 fails in attempt 1 (14:31) and passes in attempt
//     2 (16:00): episode 1, 13:21 → 16:00, 2.65 h. 203 passes. 204 fails (11-06 10:31), 205 passes (11:41): episode
//     2, 1 h 10 min. 206 fails, but no test ran: no code run, no episode. 207 fails (11-07 20:31) and nothing passes
//     after it: episode 3, still red at the window's end, 3 h 29 min. 208 (created 11-03 10:00, the push of a merge)
//     fails at 10:40 and 209 passes at 11:30: episode 4, 50 min. 8.1333 h in a 7-day window. A merge counts over
//     red from the creation of the failed push run (the guilty merge) to the episode's end: 13:00, 11-06 10:00,
//     11-07 20:00 and 11-03 10:00.
//   Merged PRs: 11 demo-a/01 (src/a.ts; first verdict REJECTED; merged 11-02 14:10, inside episode 1; runs 101+102
//     = 33 min), 12 demo-b/02 (code; first verdict VERIFIED after a comment without one; run 103 = 31 min, 104
//     cancelled), 13 docs/x (documents), 14 demo-c/03 (harness/x.mjs; a stranger's VERIFIED does not count, the
//     first verdict is REJECTED; merged inside episode 2; run 106 = 11 min), 15 land-docs/abc (documents, merged
//     inside episode 2: not code, not counted), 16 demo-d/04 (code, opened before the window: run 108 is not
//     summed; merged inside episode 2; no verdict), 17 demo-f/06 (code, merged 19 min after episode 2 ended; run
//     111 came before the PR: no CI sum; no verdict), 18 demo-g/07 and 19 demo-h/08 (code, merged 11-03 10:10 and
//     10:20 while push run 208 still ran: both over red; no runs, no verdict).
//   → documents 2 of 9, 2 per 7 code PRs; Ticket PRs 7, with a verdict 3, first REJECTED 2; CI per merged code PR
//     33, 31, 11 → median 31, p90 33, runs median 1; merges over red 1 + 2 + 0 + 2 = 5, at most 2 in one episode.
// transcripts/: s-orch.jsonl, a main session: "Update 0.5.1 is ready" twice and "Update 0.5.2 is ready" in the
//   window (2 versions), one "worfy updated to 0.5.1; continue demo-a" (a tool result quoting the text is no
//   message), an update notice of 10-25 (out of the window), a main session tool call (not a Subagent's).
//   subagents/agent-aimp1 (implementer by meta.json), 10:00 → 11:40 = 100 min: tests 5, gate fast 10 + 10, a gh loop
//   30, gh run watch 10, one gh read 1, a loop over its own log 20, a plain sleep 1, a background start and a Read
//   (no wait; its start answers a minute later): 10 tool calls. agent-aimp2 (implementer by its brief), 60 min: pnpm lint 2 and pnpm test:e2e 20 (no
//   waits of the slice), gate fast 5: 3 tool calls. agent-arev (reviewer): 3 tool calls, one refused by the pipe
//   rule. agent-aold (implementer, 10-20): out of the window.
//   → implementers 2, wall 160 min, slice 92 min = 57.5 %, CI 41 min, gate fast 3 = 1.5 per implementer; Subagent
//     tool calls 16, the transcript's pipe refusals 1.
// guard-log/g1.jsonl (--project /repo): Subagent refusals in the window pipe-exit-code 1 (cwd /repo) and
//   ci-poll-implementer 2 (cwd a worktree of /repo); the main Session's line, a line of 10-20, a line that is no
//   JSON, one without a rule and three of other folders (/other, /repo-other/…, none) are left out → 3 per 16 calls.
// journals/: run-1.jsonl of the Project of /repo, one run-continued in the window and one of 10-20; run-2.jsonl of
//   the Projects of /other and /repo-other, two run-continued in the window that do not count; run-3.jsonl of the
//   Project of /repo, two run-continued in the window, each refused before it sent anything (continue-refused); run-4.jsonl of it, one
//   run-continued of 10-20 refused in the window: it was not counted, so nothing is taken off.
// tickets/demo-a/issues/: 01 blocked, Waits: owner, on a look in Stable; 02 blocked, Waits: owner; 03 blocked,
//   Waits: team; 04 open.
// verdicts/ (the Orchestrator's verdict files, `<PR>-r<round>.md`; worfy-dev-speed ticket 16): 11-r1 REJECTED,
//   12-r1 VERIFIED after a lead-in, 16-r1 VERIFIED, 17-r1 without a verdict line; 14 has only r2, 13 is no Ticket PR,
//   99 was not merged in the window, 11-r1.md.posted.* is a marker, not a verdict file.
//   → Ticket PRs 7, with a round-1 file 4, with a verdict 3, REJECTED 1 = 1/3.
// The reasons week (gh.json, merged PRs of 2026-11-08 … 11-14; ticket 16): the first Gate verdict of each Ticket PR,
//   its lens and the kind of its first finding (the first item of Act on, else the first list item before a group,
//   else the verdict line's own text; the text from "Fix:" on is the remedy and is not read):
//     21 correctness, "the mutant … survives" → mutation;      22 tests, Act on "no test" (Consider not read) → tests;
//     23 documentation, the line names docs/features/c.md → docs; 24 correctness, a Windows path → windows;
//     25 no lens, "gate 3" → gate;                              26 module boundaries, "imports … across" → boundaries;
//     27 correctness, a logic error, its Fix names a test → code; 28 no lens, a bare REJECTED → unstated;
//     32 no lens, the finding's file is test/unit/g.test.ts → tests; 34 correctness, inline Act on, "translation" → docs;
//     29 first verdict VERIFIED, 31 a stranger's REJECTED before the Gate's VERIFIED, 33 docs/y no Ticket branch.
//   → Ticket PRs 12, with a verdict 12, first REJECTED 10; kinds tests 2, docs 2, mutation 1, windows 1, gate 1,
//     boundaries 1, code 1, unstated 1; lenses correctness 4, unnamed 3, tests 1, documentation 1, boundaries 1.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { scriptNode } from '../script-node'

const SCRIPT = join(import.meta.dirname, '..', '..', 'scripts', 'dev-speed.mjs')
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'dev-speed')
const GH = join(FIXTURE, 'gh.json')

type Gh = (args: string[], cwd: string) => Promise<{ code: number | null; stdout: string; stderr: string; missing?: boolean }>
type Deps = {
  env: Record<string, string | undefined>
  home: string
  cwd: string
  platform: string
  gh: Gh
  documents: (paths: string[]) => boolean
  out: (text: string) => void
  err: (line: string) => void
}
interface DevSpeed {
  devSpeed: (args: string[], deps: Deps) => Promise<number>
  waitKind: (command: string) => string | null
  isGateFast: (command: string) => boolean
  percentile: (values: number[], p: number) => number | null
  inProject: (cwd: unknown, root: string) => boolean
  projectIdOf: (root: string) => string
  rejectionReason: (body: string) => { kind: string; lenses: string[] } | null
}
const { devSpeed, waitKind, isGateFast, percentile, inProject, projectIdOf, rejectionReason } = (await import(pathToFileURL(SCRIPT).href)) as DevSpeed

const WINDOW = ['--since', '2026-11-01', '--until', '2026-11-07']
const SOURCES = [
  '--repo',
  'demo-owner/demo-repo',
  '--transcripts',
  join(FIXTURE, 'transcripts'),
  '--guard-log',
  join(FIXTURE, 'guard-log'),
  '--journals',
  join(FIXTURE, 'journals'),
  '--tickets',
  join(FIXTURE, 'tickets'),
  '--project',
  '/repo',
]

/** Runs the script under the real node (test/script-node.ts): it spawns scripts/ci-scope.mjs --documents itself. */
function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(scriptNode(), [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: join(FIXTURE, 'no-config') } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** The recorded answers of gh.json; an unrecorded call fails, as gh would on a wrong URL. */
function replay(asked: string[][] = []): Gh {
  const answers = JSON.parse(readFileSync(GH, 'utf8')) as Record<string, unknown>
  return async (args) => {
    asked.push(args)
    const key = args.join(' ')
    return key in answers ? { code: 0, stdout: JSON.stringify(answers[key]), stderr: '' } : { code: 1, stdout: '', stderr: `not recorded: ${key}` }
  }
}

/** The documents rule for the in-process runs: every path under .scratch/ or docs/. */
const documents = (paths: string[]): boolean => paths.length > 0 && paths.every((path) => path.startsWith('.scratch/') || path.startsWith('docs/'))

async function inProcess(args: string[], gh: Gh = replay()): Promise<{ status: number; stdout: string; stderr: string }> {
  let stdout = ''
  let stderr = ''
  const status = await devSpeed(args, {
    env: { CLAUDE_CONFIG_DIR: join(FIXTURE, 'no-config'), WORFY_DATA_DIR: join(FIXTURE, 'no-data') },
    home: join(FIXTURE, 'no-home'),
    cwd: FIXTURE,
    platform: process.platform,
    gh,
    documents,
    out: (text) => (stdout += text),
    err: (line) => (stderr += `${line}\n`),
  })
  return { status, stdout, stderr }
}

describe('dev-speed on the fixture week', () => {
  // One spawn of the real script: the documents rule is scripts/ci-scope.mjs --documents, as in bin/land.
  const result = run([...WINDOW, ...SOURCES, '--gh-replay', GH, '--json'])
  const report = JSON.parse(result.stdout || '{}')

  it('exits 0 with nothing on stderr', () => {
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(report.window).toEqual({ since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z', days: 7 })
  })

  it('counts the wall time of PR code runs, attempt 1, without cancelled runs', () => {
    expect(report.ci.prCodeRuns).toEqual({ n: 6, median: 12, p90: 31, within15: 4 / 6 })
  })

  it('names the critical path: the job that finished last, macOS among them', () => {
    expect(report.ci.criticalPath).toEqual({
      n: 6,
      macos: 3,
      macosShare: 0.5,
      top: { job: 'macos-e2e', count: 2 },
      byJob: { 'macos-e2e': 2, 'macos-tests': 1, 'windows-e2e': 1, 'linux-tests': 1, windows: 1 },
    })
  })

  it('measures the longest windows-e2e shard with its setup, and when it ended after the run started', () => {
    expect(report.ci.windowsE2e).toEqual({ runs: 3, longestShardMedian: 10, lastShardEndMedian: 11 })
  })

  it('sums the CI of each merged code PR opened in the window', () => {
    expect(report.ci.mergedCodePrs).toEqual({ n: 3, ciMinutesMedian: 31, ciMinutesP90: 33, runsMedian: 1 })
  })

  it('splits the waits of the implementers: the slice of the retrospective and the CI waits apart', () => {
    const i = report.implementer
    expect(i.agents).toBe(2)
    expect(i.wallHours).toBeCloseTo(160 / 60, 6)
    expect(i.waitHours).toBeCloseTo(92 / 60, 6)
    expect(i.waitShare).toBeCloseTo(0.575, 6)
    expect(i.ciHours).toBeCloseTo(41 / 60, 6)
    expect(i.ciLoopHours).toBeCloseTo(30 / 60, 6)
    expect(i.ciWatchHours).toBeCloseTo(10 / 60, 6)
    expect(i.ciReadHours).toBeCloseTo(1 / 60, 6)
    expect(i.backgroundHours).toBeCloseTo(20 / 60, 6)
    expect(i.sleepHours).toBeCloseTo(1 / 60, 6)
    expect(i.gateHours).toBeCloseTo(25 / 60, 6)
    expect(i.testHours).toBeCloseTo(5 / 60, 6)
    expect(i.gateFast).toBe(3)
    expect(i.gateFastPerAgent).toBe(1.5)
  })

  it('counts documents PRs among the merged PRs', () => {
    expect(report.docs).toEqual({ merged: 9, documents: 2, share: 2 / 9, perCodePr: 2 / 7 })
  })

  it('counts the Ticket PRs whose first verdict comment is REJECTED', () => {
    expect(report.review).toEqual({ ticketPrs: 7, withVerdict: 3, firstRejected: 2, share: 2 / 3 })
  })

  it('counts the guard refusals per 1000 Subagent tool calls, by rule, and the pipe refusals of the transcripts', () => {
    expect(report.guard).toEqual({
      subagentCalls: 16,
      refusals: 3,
      per1000: 187.5,
      byRule: { 'ci-poll-implementer': { count: 2, per1000: 125 }, 'pipe-exit-code': { count: 1, per1000: 62.5 } },
      transcriptPipe: { count: 1, per1000: 62.5 },
    })
  })

  it('measures red main from the end of a failed code push run to the end of the next green one, merges over it from the creation of that run', () => {
    const red = report.redMain
    expect(red.episodes).toBe(4)
    expect(red.open).toBe(1)
    expect(red.hours).toBeCloseTo(2.65 + 70 / 60 + 209 / 60 + 50 / 60, 6)
    expect(red.hoursPerWeek).toBeCloseTo(2.65 + 70 / 60 + 209 / 60 + 50 / 60, 6)
    expect(red.mergesOverRed).toBe(5)
    expect(red.maxMergesPerEpisode).toBe(2)
  })

  it('counts the blocked Tickets that wait for the owner, and those on a look in Stable', () => {
    expect(report.owner).toEqual({ blocked: 3, waitsOwner: 2, stableLook: 1 })
  })

  it('counts the Stable updates at a Wave boundary and the Waves that went on after them', () => {
    expect(report.stable).toEqual({ boundaryUpdates: 2, continued: 1, autopilotContinued: 1 })
  })
})

describe('dev-speed table', () => {
  it('prints base, now and target, and no path, host or repository name', async () => {
    const result = await inProcess([...WINDOW, ...SOURCES])
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('| Median wall time of a PR code run | 27.6 min | 12 min | ≤ 15 min |')
    expect(result.stdout).toContain('| PR code runs with a macOS job as the critical path | 81 % | 50 % | ≤ 20 % |')
    expect(result.stdout).toContain('| Gate fast runs per implementer | 2.4 | 1.5 | ≤ 1.3 |')
    expect(result.stdout).toContain('| CI wall time per merged code PR (attempt 1 of each run), median | 50 min | 31 min | — |')
    expect(result.stdout).toContain('| Guard refusals per 1000 Subagent tool calls | 26 | 187.5 | ≤ 5 |')
    for (const secret of ['demo-owner', 'demo-repo', FIXTURE, '/opt/', '/repo']) expect(result.stdout).not.toContain(secret)
  })

  it('asks gh for each day of the window, the attempt-1 jobs of PR and push runs only, and the merged PRs', async () => {
    const asked: string[][] = []
    await inProcess([...WINDOW, ...SOURCES, '--json'], replay(asked))
    const urls = asked.map((args) => (args[0] === 'api' ? (args[3] ?? '') : args.slice(0, 2).join(' ')))
    expect(urls.filter((url) => url.includes('/actions/workflows/ci.yml/runs')).length).toBe(7)
    expect(urls.filter((url) => url.includes('/jobs')).sort()).toEqual(
      [101, 102, 103, 105, 106, 108, 110, 111, 201, 202, 203, 204, 205, 206, 207, 208, 209].map((id) => `repos/demo-owner/demo-repo/actions/runs/${id}/attempts/1/jobs?per_page=100`).sort(),
    )
    expect(urls.filter((url) => url === 'pr list').length).toBe(1)
  })

  it('stops with exit 1 and gh error when gh fails, and prints no report', async () => {
    const result = await inProcess([...WINDOW, ...SOURCES], async () => ({ code: 1, stdout: '', stderr: 'HTTP 403: API rate limit exceeded' }))
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('API rate limit exceeded')
  })

  it('refuses a wrong argument and a missing folder with exit 2', async () => {
    expect((await inProcess(['--nope'])).status).toBe(2)
    expect((await inProcess(['--since', 'yesterday'])).status).toBe(2)
    const missing = await inProcess([...WINDOW, '--transcripts', join(FIXTURE, 'no-such-folder')])
    expect(missing.status).toBe(2)
    expect(missing.stderr).toContain('--transcripts')
  })
})

describe('the first review round: both sources and the reasons of REJECTED', () => {
  const VERDICTS = ['--verdicts', join(FIXTURE, 'verdicts')]
  const REASONS_WEEK = ['--since', '2026-11-08', '--until', '2026-11-14']

  it('counts round 1 by the verdict files next to the comments, for the Ticket PRs merged in the window', async () => {
    const result = await inProcess([...WINDOW, ...SOURCES, ...VERDICTS, '--json'])
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout)
    expect(report.review).toEqual({ ticketPrs: 7, withVerdict: 3, firstRejected: 2, share: 2 / 3 })
    expect(report.reviewFiles).toEqual({ ticketPrs: 7, withFile: 4, withVerdict: 3, firstRejected: 1, share: 1 / 3 })
  })

  it('prints both sources in one table row, and says so when the verdict files are not given', async () => {
    const both = await inProcess([...WINDOW, ...SOURCES, ...VERDICTS])
    expect(both.stdout).toContain('| First review round REJECTED (Ticket PRs: verdict comments; verdict files) | 41 % (verdict files) | 66.7 % comments; 33.3 % files | ≤ 25 % |')
    const comments = await inProcess([...WINDOW, ...SOURCES])
    expect(comments.stdout).toContain('| First review round REJECTED (Ticket PRs: verdict comments; verdict files) | 41 % (verdict files) | 66.7 % comments; files not given | ≤ 25 % |')
    expect((await inProcess([...WINDOW, ...SOURCES, '--verdicts', join(FIXTURE, 'no-such-folder')])).status).toBe(2)
  })

  it('--review-reasons counts the kind and the lens of the first finding of each first-round REJECTED, with one gh call', async () => {
    const asked: string[][] = []
    const result = await inProcess([...REASONS_WEEK, '--repo', 'demo-owner/demo-repo', '--gh-replay', GH, '--review-reasons', '--json'], replay(asked))
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const report = JSON.parse(result.stdout)
    expect(report.review).toEqual({ ticketPrs: 12, withVerdict: 12, firstRejected: 10, share: 10 / 12 })
    expect(report.reviewFiles).toBeNull()
    expect(report.reasons).toEqual({
      rejected: 10,
      byKind: { tests: 2, docs: 2, mutation: 1, windows: 1, gate: 1, boundaries: 1, code: 1, unstated: 1 },
      byLens: { correctness: 4, unnamed: 3, tests: 1, documentation: 1, boundaries: 1 },
    })
    // --gh-replay replaces gh, so the faked gh is never asked; a run without it asks for the merged PRs only.
    expect(asked).toEqual([])
    const live: string[][] = []
    await inProcess([...REASONS_WEEK, '--repo', 'demo-owner/demo-repo', '--review-reasons', '--json'], replay(live))
    expect(live.map((args) => args.slice(0, 2).join(' '))).toEqual(['pr list'])
  })

  it('--review-reasons prints numbers, lenses and kinds only: no path, finding text or repository name', async () => {
    const result = await inProcess([...REASONS_WEEK, '--repo', 'demo-owner/demo-repo', '--review-reasons'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('| Kind of the first finding | PRs |')
    expect(result.stdout).toContain('| tests | 2 |')
    expect(result.stdout).toContain('| code | 1 |')
    expect(result.stdout).toContain('| Lens | PRs |')
    expect(result.stdout).toContain('| correctness | 4 |')
    expect(result.stdout).toContain('verdict comments 83.3 % (10 of 12)')
    for (const secret of ['demo-owner', 'demo-repo', 'demo-r/', 'src/', 'test/unit', 'mutant', 'Windows path', 'button', FIXTURE]) expect(result.stdout).not.toContain(secret)
  })

  it('--review-reasons on the fixture week: the two first-round REJECTED are a missing test and a Windows path', async () => {
    const result = await inProcess([...WINDOW, '--repo', 'demo-owner/demo-repo', '--gh-replay', GH, ...VERDICTS, '--review-reasons', '--json'])
    const report = JSON.parse(result.stdout)
    expect(report.reasons).toEqual({ rejected: 2, byKind: { tests: 1, windows: 1 }, byLens: { unnamed: 2 } })
    expect(report.reviewFiles).toEqual({ ticketPrs: 7, withFile: 4, withVerdict: 3, firstRejected: 1, share: 1 / 3 })
  })

  it.each([
    ['VERIFIED', null],
    ['A lead-in\nREJECTED: gate 3 — the environment is unavailable', { kind: 'gate', lenses: ['unnamed'] }],
    ['REJECTED\nlens: tests and interface\nAct on:\n- [med] src/a.ts:1 — the mutation `<` → `<=` is not caught', { kind: 'mutation', lenses: ['tests'] }],
    ['REJECTED\nlens correctness\n- [high] src/a.ts:1 — on win32 the path keeps its backslash', { kind: 'windows', lenses: ['correctness'] }],
    ['REJECTED\nlens: documentation\n- [med] harness/skills/x/SKILL.md:4 — the step names a flag the script lacks', { kind: 'docs', lenses: ['documentation'] }],
    ['REJECTED\n- [med] src/a.ts:1 — the new parser is not covered by any test', { kind: 'tests', lenses: ['unnamed'] }],
    ['REJECTED\nConsider:\n- [low] src/a.ts:1 — no test', { kind: 'unstated', lenses: ['unnamed'] }],
    ['REJECTED\nlens: simplification\n- [med] src/a.ts:1 — two copies of one loop', { kind: 'code', lenses: ['simplification'] }],
    ['REJECTED\nlens: module boundaries\n- [med] src/a.ts:1 — renderer imports from main', { kind: 'boundaries', lenses: ['boundaries'] }],
    // The result section of a Ticket, quoted in a comment as the Russian Ticket names it, is a document.
    ['REJECTED\n- [med] src/a.ts:1 — the sentence in «Итог» about the limit is false', { kind: 'docs', lenses: ['unnamed'] }],
    ['NARROW: REJECTED: src/a.ts:1 the guard is off by one', { kind: 'code', lenses: ['unnamed'] }],
    // Two lenses in one round: the PR counts for each; "two lenses." and a lens of no known name name none.
    ['REJECTED: a summary\n\nReview round 1, two lenses (correctness, tests).\n\n1. src/a.ts:3 [med] — a reopened item stays closed', { kind: 'code', lenses: ['correctness', 'tests'] }],
    ['REJECTED: a summary\n\nDepth medium, two lenses. Head 0123abc.\n\n- src/a.ts:3 [med] — x', { kind: 'code', lenses: ['unnamed'] }],
    ['REJECTED\nlens (claims, EN/RU parity)\n- [med] src/a.ts:3 — x', { kind: 'code', lenses: ['documentation'] }],
    ['REJECTED\nlens: tasks and story\n- [med, both lenses] src/a.ts:3 — the test of x', { kind: 'code', lenses: ['unnamed'] }],
    // A ticket file with a non-Latin name is a document; a test file named by the verdict line alone is a test.
    ['REJECTED\n- `.scratch/demo/issues/07-проверка.md:12` [med] — the result section overstates the proof', { kind: 'docs', lenses: ['unnamed'] }],
    ['REJECTED: test/contract/a.test.ts:4 asserts the stub', { kind: 'tests', lenses: ['unnamed'] }],
  ])('rejectionReason(%j)', (body, reason) => {
    expect(rejectionReason(body)).toEqual(reason)
  })
})

describe('the wait kind of a shell command', () => {
  it.each([
    ['node /opt/harness/hooks/gate.mjs fast </dev/null; echo "EXIT=$?"', 'gate'],
    ['set -o pipefail; pnpm test test/unit/a.test.ts | tail -5', 'tests'],
    ['CI=1 pnpm vitest run test/unit/a.test.ts', 'tests'],
    ['pnpm test:e2e', null],
    ['pnpm test:package', null],
    ['grep -n "pnpm test" README.md', null],
    ['gh run watch 12 --exit-status', 'ci-watch'],
    ['gh pr checks 12 --watch', 'ci-watch'],
    ['while gh pr checks 12 | grep -q pending; do sleep 20; done', 'ci-loop'],
    ['sleep 120; gh run view 99 --json status', 'ci-loop'],
    ['gh pr checks 12', 'ci-read'],
    ['until grep -q EXIT= log.txt; do sleep 10; done', 'background'],
    ['sleep 30', 'sleep'],
    ['git status', null],
  ])('%s → %s', (command, kind) => {
    expect(waitKind(command)).toBe(kind)
  })

  it('tells gate fast from gate full', () => {
    expect(isGateFast('node "$H/hooks/gate.mjs" fast </dev/null')).toBe(true)
    expect(isGateFast('node /opt/harness/hooks/gate.mjs full </dev/null')).toBe(false)
  })

  it('keeps the guard lines of the repository and its worktrees only, a Windows drive in any case', () => {
    expect(inProject('/repo', '/repo')).toBe(true)
    expect(inProject('/repo/.claude/worktrees/07', '/repo/')).toBe(true)
    expect(inProject('/repo-other', '/repo')).toBe(false)
    expect(inProject('C:\\Work\\Repo\\.claude\\worktrees\\07', 'c:/work/repo')).toBe(true)
    expect(inProject(null, '/repo')).toBe(false)
  })

  it('names the Project as worfy does: the folder name and 8 hex digits of the path as git spells it', () => {
    expect(projectIdOf('/repo')).toBe('repo-816fc349')
    expect(projectIdOf('\\repo')).toBe('repo-816fc349')
  })

  it('takes a percentile by the nearest rank', () => {
    expect(percentile([], 0.5)).toBeNull()
    expect(percentile([3, 1, 2], 0.9)).toBe(3)
    expect(percentile([10, 20, 30, 40], 0.9)).toBe(40)
  })
})
