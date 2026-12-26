// The review drafts of a scheduled run (worfy-polish ticket 372; the Amendment of ADR-0105): a run starts a review draft
// through its tool `review_draft_start`, writes it with harness/bin/pr-review-draft under the environment of its launch, and
// the person finds it in Review mode (the prReview channels). Real: ScheduledRuns, RunReviews, PrReviewAgent,
// PrReviewDrafts, the MCP server and the script; stand-ins: the Session, whose events the test sends, the worktree, and gh,
// which answers one GraphQL query and notes every call.
// - nothing goes to GitHub: every call of gh is that query;
// - a draft of the person, one they changed, an Agent review under way or starting stay byte for byte; a pull request of the
//   user's own, of another repository, closed, or that GitHub does not show is refused;
// - a later run skips the same commit, and on a new head replaces only a draft no person changed;
// - Done, a failure, a time limit, Needs you, a quit with a restart: no draft stays «being written»;
// - at most RUN_REVIEWS_MAX a run, each pull request once; one notification a run.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import { PrReviewAgent, type AgentSession } from '../../src/main/github/pr-review-agent'
import { PrReviewDrafts, reviewDraftFilePath } from '../../src/main/github/pr-review-draft'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { prReviewHandlers } from '../../src/main/ipc/pr-review'
import { REVIEW_TOOL_NAME, reviewServer } from '../../src/main/mcp/review-server'
import { RUN_PULL_QUERY, RUN_REVIEWS_MAX, RunReviews } from '../../src/main/schedules/reviews'
import { ScheduledRuns, type RunSession, type ScheduledRunDeps, type ScheduleRunNote } from '../../src/main/schedules/run'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { reviewDraftSchema, UNCONFIRMED, type PrReviewDraftAnswer, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import { scheduledRunSchema, type Schedule, type ScheduledRun } from '../../src/shared/schedules/schedule'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const CLI = join(process.cwd(), 'harness', 'bin', 'pr-review-draft')
const REPO = 'example-org/app'
/** The repositories of the Project: two on github.com, one on a GitHub Enterprise. */
const PLACES = [
  { host: 'github.com', repo: REPO },
  { host: 'github.com', repo: 'example-org/lib' },
  { host: 'ghe.example.invalid', repo: 'example-org/inside' },
]
const PROJECT = 'demo-0000000d'
const SCHEDULE_ID = '7d3f0a52-6f0a-4c1e-9d5e-0a1b2c3d4e5f'
const NOW = Date.UTC(2026, 11, 24, 6, 0)
const LONG = { timeout: ms(60_000) }

let root: string
let home: string
let harnessHome: string
let repo: string
let profileDir: string
/** Two commits: the head of a pull request, and its head after a push. */
let head: string
let newer: string
let clean: NodeJS.ProcessEnv

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-run-reviews-')))
  home = join(root, 'home')
  harnessHome = join(root, 'hh')
  repo = join(root, 'repo')
  for (const dir of [home, join(harnessHome, 'gate'), join(harnessHome, 'projects', 'fp'), join(repo, 'src')]) mkdirSync(dir, { recursive: true })
  const git = (...args: string[]): string => {
    const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-C', repo, ...args], { encoding: 'utf8' })
    expect(run.status, run.stderr).toBe(0)
    return run.stdout.trim()
  }
  git('init', '-q')
  const commit = (text: string): string => {
    writeFileSync(join(repo, 'src', 'cart.ts'), text)
    git('add', '.')
    git('commit', '-q', '-m', 'cart')
    return git('rev-parse', 'HEAD')
  }
  head = commit('export const items = []\nexport const total = 3\n')
  newer = commit('export const items = [1]\nexport const total = 3\n')
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'fp', match: repo, profile: 'fp', pm: 'npm', root: {}, workspace: {} }] }))
  writeFileSync(join(harnessHome, 'projects', 'fp', 'profile.json'), JSON.stringify({ schema: 2, name: 'fp', mode: 'full', attribution: 'on', tickets: { root: '.scratch/' } }))
  profileDir = join(harnessHome, 'projects', 'fp')
  clean = { ...process.env, HOME: home, USERPROFILE: home, HARNESS_HOME: harnessHome, EVAL_HARNESS_HOME: '' }
  for (const name of ['CLAUDE_GATE_CONFIG', 'CLAUDE_GATE_RESOLVE', 'CLAUDE_PROFILES_DIR', 'CLAUDE_PROFILE_BIN', 'CLAUDE_TICKET_BIN', 'WORFY_SCHEDULED_RUN', 'WORFY_SCHEDULED_RUN_ID']) delete clean[name]
})
afterAll(() => removeTestTree(root))

beforeEach(() => removeTestTree(join(profileDir, 'state')))
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const at = (event: Record<string, unknown>): AgentEvent => ({ at: NOW, ...event }) as unknown as AgentEvent
const result = (more: Record<string, unknown> = {}): AgentEvent => at({ type: 'result', subtype: 'success', isError: false, text: 'Reviewed.', error: null, interrupted: false, ...more })

class FakeSession implements RunSession {
  readonly nodeId = 'node-1'
  listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  id = 'session-1'
  sessionId = (): string => this.id
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void {
    this.listener = listener
    return () => (this.listener = null)
  }
  emit = (event: AgentEvent): void => this.listener?.(this.id, event)
  giveBack = (): Promise<void> => Promise.resolve()
  close = (): Promise<void> => Promise.resolve()
  interrupt = (): Promise<void> => Promise.resolve()
}

interface Pull {
  state: string
  author: string | null
  head: string
  /** The repository's name as GitHub has it. */
  repo: string
}

/** One start of worfy over the files of the test: its drafts, its runs, and gh, which knows `pulls`. */
function worfy(over: { vendor?: 'claude' | 'codex'; lines?: ScheduledRun[]; pulls?: Record<string, Partial<Pull>>; viewer?: string | null; worktreeInUse?: ScheduledRunDeps['worktreeInUse'] } = {}) {
  const calls: string[][] = []
  const lines = over.lines ?? []
  const notes: ScheduleRunNote[] = []
  const launches: SessionLaunch[] = []
  const session = new FakeSession()
  /** `deleted`: the Schedule is gone from the list, as after Delete during its run. */
  const flags = { departing: false, deleted: false }
  /** Each line as it was written, in order. */
  const written: ScheduledRun[] = []
  /** The pull requests whose draft the windows were told changed. */
  const changed: number[] = []
  const live = new Map<string, AgentSession>()
  /** A reason: the Project has no Profile folder. */
  const profile: { reason: string | null } = { reason: null }
  const disk = { full: false }
  const drafts = new PrReviewDrafts({
    profileDir: () => Promise.resolve(profile.reason === null ? { dir: profileDir, reason: null } : { dir: null, reason: profile.reason }),
    writeFile: async (path, text) => {
      if (disk.full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      await writeFile(path, text)
    },
    warn: () => undefined,
  })
  const agent = new PrReviewAgent({
    drafts,
    profileDir: () => Promise.resolve({ dir: profileDir, reason: null }),
    sessions: {
      create: () => {
        const id = `agent-${live.size + 1}`
        live.set(id, { state: 'busy', send: () => undefined, halt: () => Promise.resolve() } as unknown as AgentSession)
        return { nodeId: 'node-a', sessionId: id }
      },
    },
    registry: {
      find: (id) => live.get(id),
      get: (id) => {
        throw new Error(`no live Session ${id}`)
      },
      observe: () => () => undefined,
    },
    changed: ({ number }) => void changed.push(number),
    pollMs: 20,
    warn: () => undefined,
  })
  cleanups.push(() => agent.closeAll())
  const pulls = over.pulls ?? {}
  const github = {
    /** Runs before gh answers. */
    before: (): Promise<void> => Promise.resolve(),
  }
  const gh = async (args: readonly string[]): Promise<string> => {
    calls.push([...args])
    await github.before()
    const field = (name: string): string => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
    const slug = `${field('owner')}/${field('name')}#${field('pr')}`
    const pull = { state: 'OPEN', author: 'colleague', head, repo: `${field('owner')}/${field('name')}`, ...pulls[slug] }
    if (pulls[slug] === undefined && field('pr') === '404') return JSON.stringify({ data: { viewer: { login: 'me' }, repository: { nameWithOwner: pull.repo, pullRequest: null } } })
    return JSON.stringify({
      data: {
        viewer: over.viewer === null ? null : { login: over.viewer ?? 'me' },
        repository: { nameWithOwner: pull.repo, pullRequest: { state: pull.state, author: pull.author === null ? null : { login: pull.author }, headRefOid: pull.head } },
      },
    })
  }
  const schedule = {
    id: SCHEDULE_ID,
    name: 'Morning review',
    projectId: PROJECT,
    vendor: over.vendor ?? 'claude',
    model: 'claude-opus-4-5',
    modelAlias: null,
    prompt: '/human-review the open pull requests',
    rule: { timeZone: 'UTC' },
    limits: 'global',
    slug: 'morning-review',
    handledUntil: NOW,
    paused: null,
    consent: null,
  } as unknown as Schedule
  const deps: ScheduledRunDeps = {
    store: {
      get: () => schedule,
      history: () => {
        if (flags.deleted) throw new Error(`No schedule with id ${SCHEDULE_ID}`)
        return [...lines].reverse()
      },
      putRun: (_id, line) => {
        // Kept as the store keeps it: a field the schema does not know would be gone.
        const kept = scheduledRunSchema.parse(JSON.parse(JSON.stringify(line)))
        written.push(kept)
        const index = lines.findIndex((each) => each.id === line.id)
        if (index === -1) lines.push(kept)
        else lines[index] = kept
      },
      pause: () => schedule,
      dropConsent: () => schedule,
    },
    project: () => ({ name: 'demo', root: repo }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: () => true,
    mayStart: () => ({ ok: true }),
    worktrees: {
      isRepository: () => Promise.resolve(true),
      make: () => Promise.resolve({ path: join(repo, '.claude', 'worktrees', 'schedule-morning-review-20261224-0600'), branch: 'schedule/morning-review/2026-12-24-0600', base: head, offline: false }),
      removeIfClean: () => Promise.resolve(true),
    },
    worktreeInUse: over.worktreeInUse ?? (() => Promise.resolve(null)),
    sessionLiveIn: () => false,
    removeTemp: () => Promise.resolve(),
    approval: () =>
      Promise.resolve({
        runTemp: root,
        launch: { mode: () => 'on', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'allow', rule: 'r', hint: null, targets: [] }) },
        judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
        close: () => Promise.resolve(),
      } as ScheduleApproval),
    startSession: (start) => {
      launches.push(start.launch)
      return Promise.resolve(session)
    },
    reviews: (run, known) => new RunReviews({ agent, repos: () => Promise.resolve(PLACES), github: () => gh }, run, known),
    attention: { raise: () => undefined, resolve: () => undefined },
    notify: (note) => notes.push(note),
    now: () => NOW,
    departing: () => flags.departing,
  }
  const runs = new ScheduledRuns(deps)
  /** The tool as the agent calls it, on the server the launch of the run gives. */
  const tool = async (pull: string, launch = launches.at(-1)): Promise<{ text: string; refused: boolean }> => {
    const [start] = reviewServer(launch!.startReview!).tools
    expect(start?.name).toBe(REVIEW_TOOL_NAME)
    const answer = await start!.call({ pull })
    return { text: (answer.content[0] as { text: string }).text, refused: answer.isError === true }
  }
  /** harness/bin/pr-review-draft as a command of the run's Session. */
  const script = (args: string[], launch = launches.at(-1)): { status: number | null; err: string } => {
    const run = spawnSync(scriptNode(), [CLI, ...args], { cwd: repo, encoding: 'utf8', env: { ...clean, ...launch!.approval!.environment() } })
    return { status: run.status, err: run.stderr }
  }
  return { runs, gh, calls, lines, written, notes, launches, session, flags, changed, profile, disk, drafts, agent, github, pulls, live, tool, script }
}
type Worfy = ReturnType<typeof worfy>

const fileOf = (pr: number): string => reviewDraftFilePath(profileDir, REPO, pr)
const bytes = (pr: number): string => readFileSync(fileOf(pr), 'utf8')
const saved = (pr: number): ReviewDraft => reviewDraftSchema.parse(JSON.parse(bytes(pr)))
function put(draft: Partial<ReviewDraft> & { pr: number }): string {
  mkdirSync(join(profileDir, 'state', 'pr-review'), { recursive: true })
  writeFileSync(fileOf(draft.pr), `${JSON.stringify({ schema: 1, repo: REPO, startedOn: head, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'draft', ...draft }, null, 2)}\n`)
  return bytes(draft.pr)
}
const comment = (body: string) => ({ path: 'src/cart.ts', line: 1, side: 'RIGHT' as const, body })
const start = async (w: Worfy) => w.runs.start(SCHEDULE_ID, 'scheduled', NOW)

/** A run that reviewed #1 to its end, on `head`. */
async function reviewed(pr = 1): Promise<string> {
  const w = worfy()
  const { ended } = await start(w)
  expect(await w.tool(`${REPO}#${pr}`)).toMatchObject({ refused: false })
  expect(w.script([`${REPO}#${pr}`, 'comment', 'src/cart.ts', '1', 'Why empty?'])).toMatchObject({ status: 0 })
  expect(w.script([`${REPO}#${pr}`, 'done'])).toMatchObject({ status: 0 })
  w.session.emit(result())
  await ended
  return bytes(pr)
}

describe('a scheduled run writes its reviews into Review mode', () => {
  it('starts a draft on the head, writes a comment and done; the person finds it in Review mode; nothing went to GitHub', LONG, async () => {
    const w = worfy()
    const { ended, line } = await start(w)
    const started = await w.tool(`${REPO}#1`)
    expect(started).toEqual({ refused: false, text: expect.stringContaining(`Review the commit ${head}: number the lines of each comment at that commit.`) as string })
    expect(started.text).toContain(`When git does not have that commit, fetch it first: git fetch <remote of ${REPO}> pull/1/head.`)
    expect(started.text).toContain('end with done: without a comment too, after a summary of one line')
    expect(started.text).toContain('Agent review: write the review draft only through bin/pr-review-draft')
    expect(saved(1)).toEqual({ schema: 1, repo: REPO, pr: 1, startedOn: head, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'draft', agent: { sessionId: 'session-1', state: 'writing', run: line.id } })
    expect(w.lines[0]?.reviews).toEqual([{ repo: REPO, pr: 1, head, state: 'writing' }])

    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '2', 'Why three?'])).toEqual({ status: 0, err: '' })
    expect(w.script([`${REPO}#1`, 'summary', 'One question.'])).toMatchObject({ status: 0 })
    expect(w.script([`${REPO}#1`, 'done'])).toMatchObject({ status: 0 })
    // Finished is finished: the agent does not come back to it.
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'One more.'])).toMatchObject({ status: 1, err: expect.stringContaining('the review is done') as string })
    w.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, reviews: [{ repo: REPO, pr: 1, head, state: 'done' }] })

    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    await registerIpc(ipc, { modules: { './pr-review.ts': async () => prReviewHandlers({ drafts: () => w.drafts, root: () => repo, agent: () => w.agent }) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const call = async <T,>(channel: string, input: unknown) => (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
    expect(await call<PrReviewDraftAnswer>('prReview.draft', { projectId: PROJECT, repo: REPO, number: 1 })).toMatchObject({
      ok: true,
      value: { problem: null, draft: { payload: { body: 'One question.', comments: [{ path: 'src/cart.ts', line: 2, body: 'Why three?' }] }, bodyBy: 'agent', state: 'draft', agent: { state: 'done' } } },
    })
    expect(await call('prReview.drafts', { projectId: PROJECT })).toMatchObject({ ok: true, value: { drafts: [{ repo: REPO, pr: 1, comments: 1, startedOn: head, state: 'draft' }] } })

    // The script refuses to write into it, so nothing follows it: not even while its Session, a person's by now, works.
    w.live.set('session-1', { state: 'busy', turnsEnded: { count: 1, failure: null }, backgroundTasks: () => [] } as unknown as AgentSession)
    const reads = vi.spyOn(w.drafts, 'draft')
    expect(await call('prReview.draft', { projectId: PROJECT, repo: REPO, number: 1 })).toMatchObject({ ok: true })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(reads).toHaveBeenCalledTimes(1)

    // One query of GitHub, and it is a query.
    expect(RUN_PULL_QUERY).toMatch(/^query\(/)
    expect(w.calls).toEqual([['api', 'graphql', '-f', `query=${RUN_PULL_QUERY}`, '-f', 'owner=example-org', '-f', 'name=app', '-F', 'pr=1']])
  })

  it('one notification for a run of several reviews, with their number; a Done without one gives none', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    for (const pr of [1, 2, 3]) expect(await w.tool(`${REPO}#${pr}`)).toMatchObject({ refused: false })
    // The first with nothing in it, but ended: a review that found nothing.
    expect(w.script([`${REPO}#1`, 'done'])).toMatchObject({ status: 0 })
    for (const pr of [2, 3]) expect(w.script([`${REPO}#${pr}`, 'summary', 'Nothing to change.'])).toMatchObject({ status: 0 })
    w.session.emit(result())
    await ended
    // As an Agent review whose turn ended without `done`.
    expect([1, 2, 3].map((pr) => saved(pr).agent?.state)).toEqual(['done', 'done', 'done'])
    // A click on it opens the first of them, not the Session.
    expect(w.notes).toEqual([
      { title: 'Morning review', body: 'Done in demo. 3 review drafts wait for you in Review mode', sessionId: 'session-1', root: repo, review: { projectId: PROJECT, repo: REPO, number: 1 } },
    ])

    const quiet = worfy()
    const second = await start(quiet)
    quiet.session.emit(result())
    await second.ended
    expect(quiet.notes).toEqual([])
    expect(quiet.lines[0]).not.toHaveProperty('reviews')
  })

  it('a draft a Done run left with nothing in it and without done was not reviewed: it is gone, not counted, and the next run starts it', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    for (const pr of [1, 2, 3, 4, 5]) expect(await w.tool(`${REPO}#${pr}`)).toMatchObject({ refused: false })
    expect(w.script([`${REPO}#2`, 'verdict', 'approve'])).toMatchObject({ status: 0 })
    // Looked through by the person meanwhile, and a Stop of theirs: theirs, however empty.
    await w.drafts.setViewed(repo, REPO, 3, head, 'src/cart.ts', 'b10b')
    await w.agent.stop({ projectId: PROJECT, root: repo, repo: REPO, number: 4 })
    w.session.emit(result())
    expect((await ended).reviews?.map(({ pr, state }) => [pr, state])).toEqual([[1, 'empty'], [2, 'done'], [3, 'done'], [4, 'person'], [5, 'empty']])
    expect((await w.drafts.list(repo)).drafts.map(({ pr }) => pr)).toEqual([2, 3, 4])
    expect(w.notes.map(({ body }) => body)).toEqual(['Done in demo. 2 review drafts wait for you in Review mode'])

    const next = worfy({ lines: w.lines })
    await start(next)
    expect(await next.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    expect(await next.tool(`${REPO}#2`)).toMatchObject({ refused: true })
  })

  it('a run that left nothing but empty drafts gives no notification', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    w.session.emit(result())
    expect((await ended).reviews).toEqual([{ repo: REPO, pr: 1, head, state: 'empty' }])
    expect(w.notes).toEqual([])
  })

  it('a review the person submitted while the run went on, and one another run replaced, were reviewed and wait no more', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    for (const pr of [1, 2, 3]) {
      await w.tool(`${REPO}#${pr}`)
      expect(w.script([`${REPO}#${pr}`, 'done'])).toMatchObject({ status: 0 })
    }
    await w.drafts.changeNow(repo, REPO, 1, (draft) => ({ ...draft!, state: 'submitted' }))
    // Another Schedule, after a push.
    w.agent.openRun('run-2')
    await w.agent.startForRun({ projectId: PROJECT, root: repo, repo: REPO, number: 2 }, { run: 'run-2', head: newer, sessionId: 'session-2' })
    w.session.emit(result())
    expect((await ended).reviews?.map(({ state }) => state)).toEqual(['past', 'past', 'done'])
    expect(w.notes[0]).toMatchObject({ body: 'Done in demo. 1 review draft waits for you in Review mode', review: { number: 3 } })
    // The end of one run is no end of the draft of the other.
    expect(saved(2).agent).toEqual({ sessionId: 'session-2', state: 'writing', run: 'run-2' })
  })

  it('a run on Codex gets no way to start one', async () => {
    const w = worfy({ vendor: 'codex' })
    await start(w)
    expect(w.launches[0]).not.toHaveProperty('startReview')
    expect(w.launches[0]?.approval?.environment()).toEqual({ WORFY_SCHEDULED_RUN: '1' })
  })
})

describe('what a run may not start', () => {
  /** Review mode cannot take these: the review, when the prompt asks for it, goes into the last message. */
  const LAST_MESSAGE = /If the user's prompt asks for this review, write the whole of it into your last message/
  const LEAVE_IT = /Write no review of it, also not in your last message/
  const REFUSED: [string, string, Record<string, Partial<Pull>>, RegExp][] = [
    ["the user's own pull request", `${REPO}#1`, { [`${REPO}#1`]: { author: 'Me' } }, /the user's own pull request/],
    ['a merged one', `${REPO}#1`, { [`${REPO}#1`]: { state: 'MERGED' } }, /is not open/],
    ['a closed one', `${REPO}#1`, { [`${REPO}#1`]: { state: 'CLOSED' } }, /is not open/],
    ['one of a repository the Project does not have', 'other-org/app#1', {}, /not a repository of this Project/],
    ['one GitHub does not show', `${REPO}#404`, {}, /GitHub does not show/],
    ['one on GitHub Enterprise', 'example-org/inside#1', {}, /example-org\/inside is on ghe\.example\.invalid, and worfy opens review drafts for github\.com only/],
    ['no name of a pull request', 'the first one', {}, /<owner>\/<name>#<N>/],
    ['a name with more than a name', `${REPO}#1 and other-org/app#2`, {}, /<owner>\/<name>#<N>/],
    ['a path in the name', '../../secrets#1', {}, /<owner>\/<name>#<N>/],
  ]
  it.each(REFUSED)('%s: refused, no draft', async (_what, pull, pulls, reason) => {
    const w = worfy({ pulls })
    await start(w)
    const answer = await w.tool(pull)
    expect(answer).toEqual({ refused: true, text: expect.stringMatching(reason) as string })
    if (!reason.source.startsWith('<owner>')) expect(answer.text).toMatch(LAST_MESSAGE)
    expect(answer.text).not.toMatch(LEAVE_IT)
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })
    expect(w.lines[0]?.reviews ?? []).toEqual([])
    // Another repository is refused before GitHub is asked anything about it.
    if (/^(other-org|example-org\/inside)/.test(pull)) expect(w.calls).toEqual([])
  })

  it('without the account of the Project known, or GitHub answering, none starts', async () => {
    const w = worfy({ viewer: null })
    await start(w)
    const unread = await w.tool(`${REPO}#1`)
    expect(unread).toEqual({ refused: true, text: expect.stringContaining(`Not started: ${REPO}#1 could not be read on GitHub. Review mode cannot take it.`) as string })
    expect(unread.text).toMatch(LAST_MESSAGE)
    w.github.before = () => Promise.reject(new Error('HTTP 502'))
    expect(await w.tool(`${REPO}#1`)).toEqual({ refused: true, text: expect.stringContaining(`${REPO}#1 could not be read on GitHub: HTTP 502. Review mode cannot take it.`) as string })
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })
  })

  it('a Project without a Profile folder, and a draft that could not be written: the review goes into the last message, the run may ask again', async () => {
    const w = worfy()
    await start(w)
    w.profile.reason = 'the project is not registered'
    const without = await w.tool(`${REPO}#1`)
    expect(without).toMatchObject({ refused: true, text: expect.stringContaining('The Project has no Profile folder') as string })
    expect(without.text).toMatch(LAST_MESSAGE)
    w.profile.reason = null
    w.disk.full = true
    const unwritten = await w.tool(`${REPO}#1`)
    expect(unwritten).toMatchObject({ refused: true, text: expect.stringContaining('The review draft could not be written') as string })
    expect(unwritten.text).toMatch(LAST_MESSAGE)
    expect(w.lines[0]?.reviews ?? []).toEqual([])
    // Refused, not put off: the draft does not come later, when the disk has room again.
    w.disk.full = false
    await w.drafts.flush()
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
  })

  it('a repository renamed on GitHub: asked for by both of its names, it is started once', async () => {
    const w = worfy({ pulls: { 'example-org/lib#1': { repo: REPO } } })
    await start(w)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    const before = bytes(1)
    expect(await w.tool('example-org/lib#1')).toMatchObject({ refused: true, text: expect.stringContaining(`This run started the review of ${REPO}#1 already`) as string })
    expect(bytes(1)).toBe(before)
    expect(w.lines[0]?.reviews).toHaveLength(1)
  })

  it('an author whose account is gone is somebody else; the name goes by the spelling of GitHub', async () => {
    const w = worfy({ pulls: { 'Example-Org/App#1': { author: null, repo: REPO } } })
    await start(w)
    expect(await w.tool('Example-Org/App#1')).toMatchObject({ refused: false, text: expect.stringContaining(`pr-review-draft ${REPO}#1,`) as string })
    expect(saved(1).repo).toBe(REPO)
  })

  it.each<[string, Partial<ReviewDraft>, RegExp?]>([
    ['a comment of the person', { payload: { body: '', comments: [comment('Mine.')] }, anchors: [{ text: 'x', by: 'person' as const }] }],
    ['a summary of the person', { payload: { body: 'Mine.', comments: [] }, bodyBy: 'person' as const }],
    ['nothing in it yet: the person opened Review mode', {}],
    ['a submitted review', { state: 'submitted' as const }, /is submitted: it stays as it is/],
    ['a Submit under way', { state: 'submitting' as const }, /is submitting: it stays as it is/],
    ['an Agent review the person started, done', { agent: { sessionId: 'agent-9', state: 'done' as const } }],
    ['an Agent review under way', { agent: { sessionId: 'agent-9', state: 'writing' as const } }, /An Agent review writes/],
  ])('a draft with %s stays byte for byte, also from the script of the run', LONG, async (_what, more, reason = /a review draft of the user in worfy/) => {
    // On another commit than the head: nothing here is a mere skip of the same one.
    const before = put({ pr: 1, startedOn: newer, ...more })
    const w = worfy()
    const { ended } = await start(w)
    const answer = await w.tool(`${REPO}#1`)
    expect(answer).toEqual({ refused: true, text: expect.stringMatching(reason) as string })
    expect(answer.text).toMatch(LEAVE_IT)
    expect(answer.text).not.toMatch(LAST_MESSAGE)
    for (const args of [['comment', 'src/cart.ts', '1', 'Mine now.'], ['summary', 'Mine now.'], ['verdict', 'approve'], ['done']]) expect(w.script([`${REPO}#1`, ...args]), args[0]).toMatchObject({ status: 1 })
    w.session.emit(result())
    expect(await ended).not.toHaveProperty('reviews')
    expect(bytes(1)).toBe(before)
    // The run goes on with the next one.
    expect(w.notes).toEqual([])
  })

  it('an Agent review the person is starting: the draft stays free for it', LONG, async () => {
    const w = worfy()
    await start(w)
    // The two at once: the click of the person comes while worfy asks GitHub for the run.
    let clicked: Promise<unknown> = Promise.resolve()
    w.github.before = () => {
      clicked = w.agent.start({ projectId: PROJECT, root: repo, repo: REPO, number: 1, head, fill: 'new' })
      return Promise.resolve()
    }
    const answer = await w.tool(`${REPO}#1`)
    await clicked
    expect(answer).toMatchObject({ refused: true, text: expect.stringContaining(`An Agent review of ${REPO}#1 is starting: its draft is not touched. Write no review of it, also not in your last message`) as string })
    expect(saved(1).agent).toEqual({ sessionId: 'agent-1', state: 'writing' })
  })

  it('a comment of the person saved at the same moment is kept, whichever comes first', LONG, async () => {
    await reviewed()
    const w = worfy({ pulls: { [`${REPO}#1`]: { head: newer } } })
    await start(w)
    const [, answer] = await Promise.all([w.drafts.saveComment(repo, REPO, 1, { head, comment: comment('Mine.'), anchor: 'export const items = []' }).catch(() => null), w.tool(`${REPO}#1`)])
    const { draft } = await w.drafts.draft(repo, REPO, 1)
    // The run was refused and the comment is there, or the draft was replaced first and the comment was refused with a reason.
    if (answer.refused) expect(draft?.payload.comments.at(-1)?.body).toBe('Mine.')
    else expect(draft).toMatchObject({ startedOn: newer, payload: { comments: [] } })
  })

  it('a change another process writes between the look and the write decides: the draft it left stays', LONG, async () => {
    await reviewed()
    const w = worfy({ pulls: { [`${REPO}#1`]: { head: newer } } })
    await start(w)
    // Another writer holds the lock of the file while the run looks at it, and leaves a comment of the person there.
    const lock = `${fileOf(1)}.lock`
    writeFileSync(lock, '1\n')
    const asked = w.tool(`${REPO}#1`)
    await vi.waitFor(() => expect(w.lines[0]?.reviews).toHaveLength(1), { timeout: ms(5_000) })
    await new Promise((resolve) => setTimeout(resolve, 60))
    const theirs = put({ ...saved(1), payload: { body: '', comments: [comment('Mine.')] }, anchors: [{ text: 'x', by: 'person' }] })
    removeTestTree(lock)
    expect(await asked).toMatchObject({ refused: true, text: expect.stringMatching(/draft of the user/) as string })
    expect(JSON.parse(bytes(1))).toEqual(JSON.parse(theirs))
    expect(w.lines[0]).not.toHaveProperty('reviews')
  })

  it('at most ten a run, each pull request once, also when they are asked for at once and after a Discard', LONG, async () => {
    const w = worfy()
    await start(w)
    const twice = await Promise.all([w.tool(`${REPO}#1`), w.tool(`${REPO}#1`)])
    expect(twice.map(({ refused }) => refused).sort()).toEqual([false, true])
    await w.drafts.discard(repo, REPO, 1)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: true, text: expect.stringContaining('started the review of') as string })
    const rest = await Promise.all(Array.from({ length: RUN_REVIEWS_MAX + 1 }, (_, n) => w.tool(`${REPO}#${n + 2}`)))
    expect(RUN_REVIEWS_MAX).toBe(10)
    expect(rest.filter(({ refused }) => !refused)).toHaveLength(RUN_REVIEWS_MAX - 1)
    expect(rest.at(-1)?.text).toMatch(/started 10 reviews, the most one run may/)
    expect((await w.drafts.list(repo)).drafts).toHaveLength(RUN_REVIEWS_MAX - 1)
  })
})

describe('the draft of an earlier run', () => {
  it('on the same head the pull request is skipped, the draft as it was', LONG, async () => {
    const before = await reviewed()
    const w = worfy()
    await start(w)
    expect(await w.tool(`${REPO}#1`)).toEqual({ refused: true, text: `Not started: An earlier run reviewed ${REPO}#1 at this commit (${head.slice(0, 7)}) already: its draft waits for the user. Write no review of it, also not in your last message, and go on with the next.` })
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Again.'])).toMatchObject({ status: 1, err: expect.stringContaining('did not start this review draft') as string })
    expect(bytes(1)).toBe(before)
  })

  it('the person discarded it: the next runs do not start it again at that commit, but do after a push', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    expect(w.script([`${REPO}#1`, 'done'])).toMatchObject({ status: 0 })
    w.session.emit(result())
    await ended
    await w.drafts.discard(repo, REPO, 1)

    const next = worfy({ lines: w.lines })
    await start(next)
    const answer = await next.tool(`${REPO}#1`)
    expect(answer).toMatchObject({ refused: true, text: expect.stringContaining(`An earlier run reviewed ${REPO}#1 at this commit (${head.slice(0, 7)}) already, and the user discarded its draft. Write no review of it`) as string })
    expect(next.lines.at(-1)).not.toHaveProperty('reviews')
    next.pulls[`${REPO}#1`] = { head: newer }
    expect(await next.tool(`${REPO}#1`)).toMatchObject({ refused: false })
  })

  it('the line says a review is starting before its draft is there, then that it is written', LONG, async () => {
    const w = worfy()
    await start(w)
    await w.tool(`${REPO}#1`)
    expect(w.written.flatMap(({ reviews }) => (reviews === undefined ? [] : [reviews.map(({ state }) => state)]))).toEqual([['starting'], ['writing']])
  })

  it('the Schedule was deleted while its run goes on: it has no earlier runs, and the review starts', LONG, async () => {
    const w = worfy()
    await start(w)
    w.flags.deleted = true
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    expect(saved(1).agent?.state).toBe('writing')
  })

  it('earlier runs that cannot be read start nothing and lock nothing: the run may ask again', LONG, async () => {
    const w = worfy()
    let broken = true
    const earlier = (): never[] => {
      if (broken) throw new Error('EACCES: the history')
      return []
    }
    const reviews = new RunReviews({ agent: w.agent, repos: () => Promise.resolve(PLACES), github: () => w.gh }, { id: 'run-1', projectId: PROJECT, root: repo, sessionId: () => 'session-1', earlier, changed: () => undefined })
    await expect(reviews.start(`${REPO}#1`)).rejects.toThrow('EACCES')
    expect(reviews.list()).toEqual([])
    broken = false
    expect(await reviews.start(`${REPO}#1`)).toContain('is open in worfy')
    await reviews.end('stopped')
  })

  it('one a crash left with nothing in it is no review: the next run starts it again', LONG, async () => {
    put({ pr: 1, agent: { sessionId: 'session-0', state: 'stopped', run: 'run-0' } })
    const w = worfy()
    const { line } = await start(w)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    expect(saved(1).agent).toEqual({ sessionId: 'session-1', state: 'writing', run: line.id })
  })

  it('on a new head it is replaced by a new one', LONG, async () => {
    await reviewed()
    const w = worfy({ pulls: { [`${REPO}#1`]: { head: newer } } })
    const { line } = await start(w)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    expect(saved(1)).toMatchObject({ startedOn: newer, payload: { body: '', comments: [] }, agent: { state: 'writing', run: line.id } })
  })

  it.each<[string, (w: Worfy) => Promise<unknown>]>([
    ['added a comment', (w) => w.drafts.saveComment(repo, REPO, 1, { head, comment: { ...comment('Mine.'), line: 2 }, anchor: 'export const total = 3' })],
    ['changed a comment of the agent', (w) => w.drafts.saveComment(repo, REPO, 1, { head, ref: { index: 0, ...comment('Why empty?') }, comment: comment('Why is it empty?'), anchor: 'export const items = []' })],
    ['deleted a comment of the agent', (w) => w.drafts.deleteComment(repo, REPO, 1, { index: 0, ...comment('Why empty?') })],
    [
      'added a comment and deleted it',
      async (w) => {
        await w.drafts.saveComment(repo, REPO, 1, { head, comment: { ...comment('Mine.'), line: 2 }, anchor: 'export const total = 3' })
        await w.drafts.deleteComment(repo, REPO, 1, { index: 1, ...comment('Mine.'), line: 2 })
      },
    ],
    ['marked a file Viewed', (w) => w.drafts.setViewed(repo, REPO, 1, head, 'src/cart.ts', 'b10b')],
    ['tried to submit it', (w) => w.drafts.changeNow(repo, REPO, 1, (draft) => ({ ...draft!, error: 'HTTP 422' }))],
    ['asked the agent to add comments', (w) => w.agent.start({ projectId: PROJECT, root: repo, repo: REPO, number: 1, head, fill: 'add' })],
  ])('the person %s: it stays on a new head too', LONG, async (_what, act) => {
    await reviewed()
    const w = worfy({ pulls: { [`${REPO}#1`]: { head: newer } } })
    await act(w)
    await w.drafts.flush()
    await start(w)
    const before = bytes(1)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: true })
    expect(bytes(1)).toBe(before)
  })

  it('two runs at once: the draft one writes is not taken by the other', LONG, async () => {
    const w = worfy()
    await start(w)
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    const before = bytes(1)
    const other = new RunReviews(
      { agent: w.agent, repos: () => Promise.resolve(PLACES), github: () => () => Promise.resolve(JSON.stringify({ data: { viewer: { login: 'me' }, repository: { nameWithOwner: REPO, pullRequest: { state: 'OPEN', author: { login: 'a' }, headRefOid: newer } } } })) },
      { id: '2b1c0d9e-0000-4000-8000-000000000002', projectId: PROJECT, root: repo, sessionId: () => 'session-2', earlier: () => [], changed: () => undefined },
    )
    await expect(other.start(`${REPO}#1`)).rejects.toThrow(/An Agent review writes/)
    expect(bytes(1)).toBe(before)
  })
})

describe('no draft stays «being written»', () => {
  const ENDS: [string, 'done' | 'stopped', (w: Worfy) => unknown, string][] = [
    ['its end', 'done', (w) => w.session.emit(result()), 'done'],
    ['a failure', 'stopped', (w) => w.session.emit(result({ isError: true, error: 'API Error: 500' })), 'error'],
    ['the Session closed', 'stopped', (w) => w.session.emit(at({ type: 'state', state: 'closed', error: null })), 'error'],
    ['its 2 hours', 'stopped', (w) => w.runs.timeOut(SCHEDULE_ID), 'timed-out'],
    ['an Interrupt of the person', 'stopped', (w) => w.session.emit(result({ interrupted: true })), 'needs-you'],
  ]
  it.each(ENDS)('after %s it is %s, with what the agent wrote', LONG, async (_what, state, end, outcome) => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Why empty?'])).toMatchObject({ status: 0 })
    void end(w)
    expect(await ended).toMatchObject({ outcome: { kind: outcome }, reviews: [{ repo: REPO, pr: 1, head, state }] })
    expect(saved(1)).toMatchObject({ agent: { state }, payload: { comments: [{ body: 'Why empty?' }] } })
    expect(w.notes.at(-1)?.body).toMatch(/\. 1 review draft waits for you in Review mode$/)
    // The Session of a Needs you goes on with the person: it starts and writes no review of the run any more, nor asks GitHub.
    w.calls.length = 0
    expect(await w.tool(`${REPO}#2`)).toMatchObject({ refused: true, text: expect.stringContaining('The run is over') as string })
    expect(w.calls).toEqual([])
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '2', 'Late.'])).toMatchObject({ status: 1 })
  })

  it('a draft being started when the run ends is not started, or ended with it', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    let ends = (): void => undefined
    w.github.before = () => new Promise((resolve) => (ends = resolve))
    const asked = w.tool(`${REPO}#1`)
    await vi.waitFor(() => expect(w.calls).toHaveLength(1))
    w.session.emit(result())
    const line = await ended
    ends()
    expect(await asked).toMatchObject({ refused: true, text: expect.stringContaining('The run is over') as string })
    expect(line).not.toHaveProperty('reviews')
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })

    const next = worfy()
    const second = await start(next)
    const racing = next.tool(`${REPO}#2`)
    await vi.waitFor(() => expect(next.lines[0]?.reviews).toHaveLength(1), { interval: 1 })
    next.session.emit(result({ isError: true, error: 'x' }))
    await second.ended
    await racing
    // Refused, or ended with the run, with nothing in it.
    expect((await next.drafts.draft(repo, REPO, 2)).draft).toBeNull()
  })

  it('the end that comes while a draft waits for its lock: it is not written', async () => {
    const w = worfy()
    const pull = { projectId: PROJECT, root: repo, repo: REPO, number: 1 }
    w.agent.openRun('run-1')
    const starting = w.agent.startForRun(pull, { run: 'run-1', head, sessionId: 'session-1' })
    w.agent.sealRun('run-1')
    await expect(starting).rejects.toThrow('The run is over')
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })
  })

  it('the end waits for a draft being written, and lists it only when it was', async () => {
    let refuse: (error: Error) => void = () => undefined
    const over: string[][] = []
    const reviews = new RunReviews(
      {
        agent: {
          openRun: () => undefined,
          sealRun: () => undefined,
          takeUpRun: () => Promise.resolve([]),
          startForRun: () => new Promise((_resolve, reject) => (refuse = reject)),
          closeRun: (_id, pulls) => {
            over.push(pulls.map(({ number }) => `#${number}`))
            return Promise.resolve(pulls.map(() => 'stopped' as const))
          },
        },
        repos: () => Promise.resolve(PLACES),
        github: () => () => Promise.resolve(JSON.stringify({ data: { viewer: { login: 'me' }, repository: { nameWithOwner: REPO, pullRequest: { state: 'OPEN', author: null, headRefOid: head } } } })),
      },
      { id: 'run-1', projectId: PROJECT, root: repo, sessionId: () => 'session-1', earlier: () => [], changed: () => undefined },
    )
    const asked = reviews.start(`${REPO}#1`).catch(String)
    await vi.waitFor(() => expect(reviews.list()).toHaveLength(1))
    const ended = reviews.end('stopped')
    refuse(new Error('The run is over'))
    expect(await ended).toEqual([])
    expect(over).toEqual([[]])
    expect(await asked).toContain('The run is over')
  })

  /** A run a quit cut off while it wrote #1; #2 is done. */
  async function cutOff(): Promise<Worfy> {
    const w = worfy()
    await start(w)
    for (const pr of [1, 2]) expect(await w.tool(`${REPO}#${pr}`)).toMatchObject({ refused: false })
    expect(w.script([`${REPO}#1`, 'summary', 'So far so good.'])).toMatchObject({ status: 0 })
    expect(w.script([`${REPO}#2`, 'done'])).toMatchObject({ status: 0 })
    w.flags.departing = true
    w.session.emit(at({ type: 'state', state: 'closed', error: null }))
    await vi.waitFor(() => expect(w.runs.running(SCHEDULE_ID)).toBe(false))
    await w.agent.closeAll()
    expect(w.lines[0]).toMatchObject({ outcome: null, reviews: [{ pr: 1 }, { pr: 2 }] })
    expect(saved(1).agent?.state).toBe('writing')
    return w
  }

  it('a quit, and a start after that does not continue the run: stopped, the one that was done stays done', LONG, async () => {
    const { lines } = await cutOff()
    const w = worfy({ lines })
    const { line } = await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, null)
    expect(line).toMatchObject({ outcome: { kind: 'interrupted' }, reviews: [{ pr: 1, state: 'stopped' }, { pr: 2, state: 'done' }] })
    expect([1, 2].map((pr) => saved(pr).agent?.state)).toEqual(['stopped', 'done'])
    // One note, with the number of the drafts; the run failed, so a click opens its Session.
    expect(w.notes).toEqual([
      { title: 'Morning review', body: 'Interrupted in demo: worfy restarted during the run and did not continue it. 2 review drafts wait for you in Review mode', sessionId: 'session-1', root: repo },
    ])
  })

  it('a quit while the Session of a Done run closes: the start after finishes its drafts and tells of them once (worfy-polish ticket 396)', LONG, async () => {
    const gone = worfy()
    await start(gone)
    expect(await gone.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    expect(gone.script([`${REPO}#1`, 'summary', 'Looks right.'])).toMatchObject({ status: 0 })
    gone.session.close = () => new Promise(() => undefined)
    gone.session.emit(result())
    await gone.agent.closeAll()
    expect(gone.lines[0]).toMatchObject({ outcome: null, closing: { outcome: { kind: 'done' } }, reviews: [{ pr: 1, state: 'writing' }] })
    let free: (reason: null) => void = () => undefined
    const w = worfy({ lines: gone.lines, worktreeInUse: () => new Promise((answer) => (free = answer)) })
    const ending = w.runs.afterRestart(SCHEDULE_ID, gone.lines[0]!, null)
    // A person opens Review mode while the start waits for the previous process: the draft is not left by nobody.
    expect((await w.agent.settled({ projectId: PROJECT, root: repo, repo: REPO, number: 1 }, await w.drafts.draft(repo, REPO, 1))).draft?.agent?.state).toBe('writing')
    free(null)
    const { line } = await ending
    expect(line).toMatchObject({ outcome: { kind: 'done' }, reviews: [{ pr: 1, state: 'done' }] })
    expect(saved(1).agent?.state).toBe('done')
    expect([...gone.notes, ...w.notes].map(({ body }) => body)).toEqual(['Done in demo. 1 review draft waits for you in Review mode'])
  })

  it('a quit, and a start after that continues the run: it writes on, starts another, and its end ends them', LONG, async () => {
    const { lines } = await cutOff()
    const w = worfy({ lines })
    // A window reads the draft before the run goes on: nobody writes it yet.
    const pull = { projectId: PROJECT, root: repo, repo: REPO, number: 1 }
    expect((await w.agent.settled(pull, await w.drafts.draft(repo, REPO, 1))).draft?.agent?.state).toBe('stopped')
    const launches: SessionLaunch[] = []
    const { ended } = await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, (launch) => {
      launches.push(launch)
      return Promise.resolve(w.session)
    })
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Why empty?'], launches[0])).toEqual({ status: 0, err: '' })
    expect((await w.agent.settled(pull, await w.drafts.draft(repo, REPO, 1))).draft?.agent?.state).toBe('writing')
    expect(await w.tool(`${REPO}#1`, launches[0])).toMatchObject({ refused: true, text: expect.stringContaining('go on writing it') as string })
    expect(await w.tool(`${REPO}#3`, launches[0])).toMatchObject({ refused: false })
    expect(w.script([`${REPO}#3`, 'summary', 'Half of it.'], launches[0])).toMatchObject({ status: 0 })
    w.session.emit(result({ isError: true, error: 'API Error: 500' }))
    expect(await ended).toMatchObject({ reviews: [{ pr: 1, state: 'stopped' }, { pr: 2, state: 'done' }, { pr: 3, state: 'stopped' }] })
    expect([1, 2, 3].map((pr) => saved(pr).agent?.state)).toEqual(['stopped', 'done', 'stopped'])
  })

  it('a run that goes on writes its draft as the Session it has then, and the window is told of what it writes', LONG, async () => {
    const { lines } = await cutOff()
    const w = worfy({ lines })
    // The Vendor renamed the Session after the draft was started.
    w.session.id = 'session-9'
    const launches: SessionLaunch[] = []
    await w.runs.afterRestart(SCHEDULE_ID, { ...lines[0]!, sessionId: 'session-9' }, (launch) => {
      launches.push(launch)
      return Promise.resolve(w.session)
    })
    expect(saved(1).agent).toMatchObject({ sessionId: 'session-9', state: 'writing' })
    expect(w.agent.watching()).toBe(1)
    w.changed.length = 0
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Why empty?'], launches[0])).toMatchObject({ status: 0 })
    await vi.waitFor(() => expect(w.changed).toEqual([1]), { timeout: ms(5_000) })
  })

  it.each<[string, (w: Worfy) => Promise<unknown> | unknown, RegExp]>([
    ['stopped it', (w) => w.agent.stop({ projectId: PROJECT, root: repo, repo: REPO, number: 1 }), /was stopped/],
    ['commented in it', (w) => w.drafts.saveComment(repo, REPO, 1, { head, comment: comment('Mine.'), anchor: 'export const items = []' }), /was stopped/],
    // A Submit GitHub did not confirm keeps the texts as they went.
    ['submitted it, and GitHub did not confirm it', () => put({ ...saved(1), error: UNCONFIRMED, submittingAt: new Date(NOW).toISOString(), agent: { ...saved(1).agent!, state: 'stopped' } }), /was stopped/],
    // A Submit GitHub refused (422) is over, but the texts are the ones the person sent.
    ['submitted it, and GitHub refused it', () => put({ ...saved(1), error: 'GitHub refused the review: Unprocessable Entity', agent: { ...saved(1).agent!, state: 'stopped' } }), /was stopped/],
    ['gave it to another run', () => put({ ...saved(1), agent: { sessionId: 'session-2', state: 'stopped', run: 'run-2' } }), /was stopped/],
  ])('the person %s before the run went on: the run does not write it again', LONG, async (_what, act, words) => {
    const { lines } = await cutOff()
    const w = worfy({ lines })
    await act(w)
    await w.drafts.flush()
    const before = bytes(1)
    const launches: SessionLaunch[] = []
    const { ended } = await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, (launch) => {
      launches.push(launch)
      return Promise.resolve(w.session)
    })
    expect(bytes(1)).toBe(before)
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '2', 'Me again.'], launches[0])).toMatchObject({ status: 1, err: expect.stringMatching(words) as string })
    w.session.emit(result())
    await ended
    expect(bytes(1)).toBe(before)
  })

  describe('a crash between the line of the run and its draft', () => {
    /** The line as it was written just before the draft. */
    async function crashed(): Promise<ScheduledRun[]> {
      const w = worfy()
      await start(w)
      return [{ ...w.lines[0]!, reviews: [{ repo: REPO, pr: 1, head, state: 'starting' }] }]
    }

    it('the run that goes on starts that review again', LONG, async () => {
      const lines = await crashed()
      const w = worfy({ lines })
      const launches: SessionLaunch[] = []
      await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, (launch) => {
        launches.push(launch)
        return Promise.resolve(w.session)
      })
      expect(w.lines[0]).not.toHaveProperty('reviews')
      expect(await w.tool(`${REPO}#1`, launches[0])).toMatchObject({ refused: false })
      expect(w.lines[0]?.reviews).toEqual([{ repo: REPO, pr: 1, head, state: 'writing' }])
    })

    it('a run that does not go on names nobody as the one who has it, and the next run starts it', LONG, async () => {
      const lines = await crashed()
      const w = worfy({ lines })
      const { line } = await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, null)
      expect(line).not.toHaveProperty('reviews')
      expect(w.notes[0]?.body).not.toContain('Review mode')
      const next = worfy({ lines: w.lines })
      await start(next)
      expect(await next.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    })

    it('nor does its line keep the next run away when the Project was gone at that start and nothing could be looked at', LONG, async () => {
      const lines = await crashed()
      const next = worfy({ lines: [{ ...lines[0]!, endedAt: NOW, outcome: { kind: 'interrupted' } }] })
      await start(next)
      expect(await next.tool(`${REPO}#1`)).toMatchObject({ refused: false })
    })

    it('the draft was written, the line was not told: the run goes on writing it', LONG, async () => {
      const lines = await crashed()
      put({ pr: 1, agent: { sessionId: 'session-1', state: 'writing', run: lines[0]!.id } })
      const w = worfy({ lines })
      await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, () => Promise.resolve(w.session))
      expect(w.lines[0]?.reviews).toEqual([{ repo: REPO, pr: 1, head, state: 'writing' }])
    })
  })

  it('the last command of the agent, while its Session closes, is in the draft; only then is the draft ended', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    let last: { status: number | null; err: string } | null = null
    w.session.close = () => {
      last = w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Why empty?'])
      return Promise.resolve()
    }
    w.session.emit(result({ isError: true, error: 'API Error: 500' }))
    await ended
    expect(last).toEqual({ status: 0, err: '' })
    expect(saved(1)).toMatchObject({ agent: { state: 'stopped' }, payload: { comments: [{ body: 'Why empty?' }] } })
  })

  it('while the Session of a Needs you is handed over it starts no review any more', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    let given = (): void => undefined
    w.session.giveBack = () => new Promise((resolve) => (given = resolve))
    w.session.emit(result({ interrupted: true }))
    expect(await w.tool(`${REPO}#1`)).toMatchObject({ refused: true, text: expect.stringContaining('The run is over') as string })
    given()
    expect(await ended).not.toHaveProperty('reviews')
    expect(await w.drafts.list(repo)).toEqual({ drafts: [], problem: null })
  })

  it('a run whose Session cannot be continued ends them too', LONG, async () => {
    const { lines } = await cutOff()
    const w = worfy({ lines })
    const { line } = await w.runs.afterRestart(SCHEDULE_ID, lines[0]!, () => Promise.reject(new Error('no transcript')))
    expect(line).toMatchObject({ outcome: { kind: 'interrupted' }, reviews: [{ pr: 1, state: 'stopped' }, { pr: 2, state: 'done' }] })
    expect(saved(1).agent?.state).toBe('stopped')
  })

  it('the line of the run is gone: a look at the draft ends it', LONG, async () => {
    await cutOff()
    const w = worfy()
    expect((await w.agent.settled({ projectId: PROJECT, root: repo, repo: REPO, number: 1 }, await w.drafts.draft(repo, REPO, 1))).draft?.agent?.state).toBe('stopped')
    expect(saved(1).agent?.state).toBe('stopped')
  })
})

describe('the person beside a run that writes', () => {
  it('Stop and Take over end the writing of that draft alone; the run goes on with the next', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    await w.tool(`${REPO}#2`)
    const stopped = await w.agent.stop({ projectId: PROJECT, root: repo, repo: REPO, number: 1 })
    expect(stopped.draft?.agent).toMatchObject({ state: 'stopped', touched: true })
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Still me.'])).toMatchObject({ status: 1, err: expect.stringContaining('stopped') as string })
    expect(w.script([`${REPO}#2`, 'comment', 'src/cart.ts', '1', 'Why empty?'])).toMatchObject({ status: 0 })
    w.session.emit(result())
    expect((await ended).reviews).toEqual([
      { repo: REPO, pr: 1, head, state: 'person' },
      { repo: REPO, pr: 2, head, state: 'done' },
    ])
    expect(w.notes.at(-1)?.body).toContain('. 1 review draft waits')
  })

  it('a comment of theirs makes the draft theirs: the run writes it no more', LONG, async () => {
    const w = worfy()
    const { ended } = await start(w)
    await w.tool(`${REPO}#1`)
    // Right after the run opened it, within the interval of the writes of a draft: in the file all the same.
    await w.drafts.saveComment(repo, REPO, 1, { head, comment: comment('Mine.'), anchor: 'export const items = []' })
    const before = bytes(1)
    expect(w.script([`${REPO}#1`, 'comment', 'src/cart.ts', '1', 'Mine too.'])).toMatchObject({ status: 1 })
    w.session.emit(result())
    expect((await ended).reviews).toEqual([{ repo: REPO, pr: 1, head, state: 'person' }])
    expect(bytes(1)).toBe(before)
    expect(saved(1).payload.comments).toEqual([comment('Mine.')])
  })
})
