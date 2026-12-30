// Agent review (worfy-pr-review ticket 08, src/main/github/pr-review-agent.ts) through the `prReview` IPC handlers, on the
// fake agent (WORFY_AGENT=fake: a Session plays test/fixtures/agent-scripts/interrupt.jsonl, no model, no Claude Code):
// - prReview.agentReview starts a Session on Claude Code with the Team reviewer (`/human-review`) when the Project has
//   one built, else with `/worfy:code-review`, the rule of the draft in the same message; the draft gets
//   `agent: { sessionId, state: 'writing' }` on disk before the Session's first word;
// - `fill: 'add'` (Ask the agent to add comments) keeps the person's draft; `'new'` is refused over it, and a second
//   Agent review is refused while one writes;
// - main watches the draft file while the Session writes and sends prReview.changed; the watch ends with `done`;
// - the mark of the end that could not be written once is written by a later look (worfy-polish ticket 378);
// - prReview.stopAgent (Stop, Take over) stops the Session and marks the draft `stopped`, keeping what the agent wrote;
// - an Agent review is `writing` while its Session has live background tasks, and after Stop or Take over a person goes on in
//   that Session (worfy-polish ticket 409);
// - a draft an earlier run of worfy left `writing` is read as `stopped`, one being written now is not touched
//   (worfy-polish ticket 349);
// - a Linked machine is refused both channels before the handler.
// Nothing reaches GitHub: no gh is given at all.
import { pbkdf2 } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { SessionRegistry } from '../../src/main/agent/session'
import { END_LOOKS, PrReviewAgent } from '../../src/main/github/pr-review-agent'
import { PrReviewDrafts, reviewDraftFilePath } from '../../src/main/github/pr-review-draft'
import { AGENT_WRITING, NO_ACCOUNT, PrReviewSubmitter } from '../../src/main/github/pr-review-submit'
import { appUrlMatcher, registerIpc, type IpcMainLike, type ModuleLoader } from '../../src/main/ipc/index'
import { prReviewHandlers } from '../../src/main/ipc/pr-review'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { privateFolder, reviewerSkill } from '../../src/main/projects/review-offer'
import { REASON_MAX } from '../../src/shared/autopilot/journal'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { prReviewAgentReview, prReviewChanged, prReviewStopAgent, TEXTS_LOCKED, UNCONFIRMED, type PrReviewDraftAnswer, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const API = 'demo-org/api'
const PR = 118
const HEAD = 'a1b2c3d4e5f6'
const NEWER = 'b2c3d4e5f6a7'
const PROJECT = 'demo-0000000d'
const RULE = 'Agent review: write the review draft only through bin/pr-review-draft (pr-review-draft --help); the verdict is only a suggestion; nothing goes to GitHub.'
const AT = (sha: string): string => `Review the commit ${sha}: number the lines of each comment at that commit.`
const scriptsDir = join(process.cwd(), 'test', 'fixtures', 'agent-scripts')

const temps: string[] = []
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  for (const dir of temps.splice(0)) removeTestTree(dir)
})

interface Setup {
  root: string
  profileDir: string
  file: string
  agent: PrReviewAgent
  calls: FakeCall[]
  vendors: VendorId[]
  changed: unknown[]
  registry: SessionRegistry
  releases: FakeReleases
  /** The next `n` looks of the watch at the draft fail, as a read of a file being replaced may; `failing()` is how many are left. */
  failLooks: (n: number) => void
  /** How many looks of the watch are reading the draft now: Windows refuses a rename over the file meanwhile. */
  reading: () => number
  failing: () => number
  /** The next `n` marks of the end, of an Agent review or a run, fail before they are taken, as a read of the file under them may. */
  failMarks: (n: number) => void
  /** The next `n` changes of the draft (changeNow) are not written, as on a full disk. */
  failChanges: (n: number) => void
  /** How many listeners PrReviewAgent has on the events of the Sessions now. */
  observing: () => number
  /** What PrReviewAgent put into the log. */
  warned: string[]
  call: <T>(channel: string, input: unknown) => Promise<IpcResult<T>>
  onDisk: () => ReviewDraft
}

interface SetupOptions {
  teamReviewer?: boolean
  script?: string
  readMs?: number
  pollMs?: number
  tasksGraceMs?: number
  /** The next run of worfy over the folders of this one. */
  after?: Setup
  /** Runs once PrReviewAgent has read the draft or marked the agent in it, before it goes on, and before it changes the draft (changeNow). */
  step?: (what: 'read' | 'marked' | 'change') => Promise<void>
}

async function setup(options: SetupOptions = {}): Promise<Setup> {
  const base = options.after === undefined ? realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-pr-review-agent-'))) : join(options.after.root, '..')
  if (options.after === undefined) temps.push(base)
  const root = join(base, 'project')
  const profileDir = join(base, 'profile')
  mkdirSync(root, { recursive: true })
  if (options.teamReviewer === true) {
    const skill = reviewerSkill(privateFolder(profileDir))
    mkdirSync(join(skill, '..'), { recursive: true })
    writeFileSync(skill, '---\nname: human-review\n---\n')
  }
  const calls: FakeCall[] = []
  const releases = new FakeReleases()
  const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir, script: options.script ?? 'interrupt', record: (call) => calls.push(call), releases }), () => null, () => null)
  cleanups.push(() => registry.closeAll())
  const drafts = new PrReviewDrafts({ profileDir: async () => ({ dir: profileDir, reason: null }), warn: () => undefined })
  const vendors: VendorId[] = []
  const changed: unknown[] = []
  let nodes = 0
  let failing = 0
  let reading = 0
  let failingMarks = 0
  let failingChanges = 0
  let observing = 0
  const warned: string[] = []
  const agent = new PrReviewAgent({
    drafts: {
      draft: async (root, repo, number) => {
        if (failing === 0) {
          // A read that keeps the file open `readMs` longer, on a timer of this process, as a read in flight does.
          reading++
          try {
            const answer = await drafts.draft(root, repo, number)
            if (options.readMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.readMs))
            await options.step?.('read')
            return answer
          } finally {
            reading--
          }
        }
        failing--
        return { repo, pr: number, draft: null, problem: `The review draft of ${repo}#${number} cannot be read: EBUSY` }
      },
      setAgent: async (...args) => {
        if (failingMarks > 0) {
          failingMarks--
          throw new Error('The review draft cannot be read: EBUSY')
        }
        const answer = await drafts.setAgent(...args)
        await options.step?.('marked')
        return answer
      },
      changeNow: async (...args) => {
        await options.step?.('change')
        if (failingChanges === 0) return drafts.changeNow(...args)
        failingChanges--
        return { ...(await drafts.draft(args[0], args[1], args[2])), problem: 'The review draft could not be written: ENOSPC' }
      },
      startForRun: (...args) => drafts.startForRun(...args),
      // The first thing the end of a run does to a draft.
      removeIf: async (...args) => {
        if (failingMarks > 0) {
          failingMarks--
          throw new Error('The review draft cannot be read: EBUSY')
        }
        return drafts.removeIf(...args)
      },
    },
    profileDir: async () => ({ dir: profileDir, reason: null }),
    sessions: {
      create: (_projectId, _near, vendor) => {
        vendors.push(vendor)
        const session = registry.start(root, undefined, () => undefined)
        return { nodeId: `node-${++nodes}`, sessionId: session.id }
      },
    },
    registry: { find: (sessionId) => registry.find(sessionId), get: (sessionId) => registry.get(sessionId), observe: (listener) => {
        const stop = registry.observe(listener)
        observing++
        return () => {
          stop()
          observing--
        }
      } },
    changed: (input) => changed.push(input),
    pollMs: options.pollMs ?? 50,
    ...(options.tasksGraceMs === undefined ? {} : { tasksGraceMs: options.tasksGraceMs }),
    warn: (message) => void warned.push(message),
  })
  cleanups.push(() => agent.closeAll())
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
  await registerIpc(ipc, { modules: { './pr-review.ts': async () => prReviewHandlers({ drafts: () => drafts, root: () => root, agent: () => agent }) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  const call = async <T,>(channel: string, input: unknown) => (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
  const file = reviewDraftFilePath(profileDir, API, PR)
  return { root, profileDir, file, agent, calls, vendors, changed, registry, releases, failLooks: (n) => void (failing = n), failing: () => failing, failMarks: (n) => void (failingMarks = n), failChanges: (n) => void (failingChanges = n), observing: () => observing, warned, reading: () => reading, call, onDisk: () => JSON.parse(readFileSync(file, 'utf8')) as ReviewDraft }
}

function ok<T>(result: IpcResult<T>): T {
  if (!result.ok) throw new Error(`refused: ${result.error}`)
  return result.value
}

const pull = { projectId: PROJECT, repo: API, number: PR }
type Started = { nodeId: string; sessionId: string; text: string; draft: ReviewDraft }
const messages = (calls: FakeCall[]): string[] => calls.flatMap((each) => (each.kind === 'message' ? [each.text] : []))

/** What a writer on Windows retries: the lock taken, or the target opened for a moment by a reader. */
const BUSY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])

/**
 * Runs `step` until it does not fail with a code of BUSY, 5 s at most, waiting between tries on a timer. A synchronous
 * wait here would hold the event loop of this process, which is main's too: a read of the draft main has open (Windows
 * refuses a rename over an open file) would never close, and every try would fail.
 */
async function retried(step: () => void): Promise<void> {
  const until = Date.now() + 5000
  for (;;) {
    try {
      step()
      return
    } catch (error) {
      if (!BUSY.has((error as NodeJS.ErrnoException).code ?? '') || Date.now() > until) throw error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
}

/**
 * What bin/pr-review-draft does to the file, without the script: under the lock `<file>.lock`, the draft with `change`
 * through a temporary file and a rename, retried while Windows refuses it because main reads the file at that moment.
 * The script runs in a process of its own; here main shares this process, so the retry yields to it.
 */
async function agentWrites(file: string, change: (draft: ReviewDraft) => void, refuseWhile: () => boolean = () => false): Promise<void> {
  const lock = `${file}.lock`
  await retried(() => writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' }))
  try {
    const draft = JSON.parse(readFileSync(file, 'utf8')) as ReviewDraft
    change(draft)
    writeFileSync(`${file}.agent.tmp`, JSON.stringify(draft, null, 2))
    await retried(() => {
      // Windows: a rename over a file another handle has open fails with EPERM until that handle closes.
      if (refuseWhile()) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
      renameSync(`${file}.agent.tmp`, file)
    })
  } finally {
    unlinkSync(lock)
  }
}

/**
 * Keeps the thread pool of this process (libuv: fs requests, crypto) busy with `depth` hashing jobs in a loop, as a
 * loaded machine does: each fs request waits its turn behind them. Returns the stop, which resolves once the jobs drained.
 */
function busyThreadPool(depth = 8): () => Promise<void> {
  let on = true
  const hash = (): Promise<void> => new Promise((resolve) => pbkdf2('worfy', 'salt', 100_000, 32, 'sha256', () => resolve()))
  const lanes = Array.from({ length: depth }, async () => {
    while (on) await hash()
  })
  return async () => {
    on = false
    await Promise.all(lanes)
  }
}

describe('prReview.agentReview', () => {
  it('without a Team reviewer: a Session on Claude Code with /worfy:code-review and the rule; the draft is created on the head with the agent writing', async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    expect(started.text).toBe(`/worfy:code-review ${API}#${PR} ${RULE} ${AT(HEAD)}`)
    expect(s.vendors).toEqual(['claude'])
    expect(started.nodeId).toBe('node-1')
    expect(s.onDisk()).toEqual({ schema: 1, repo: API, pr: PR, startedOn: HEAD, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'draft', agent: { sessionId: started.sessionId, state: 'writing' } })
    expect(started.draft).toEqual(s.onDisk())
    await vi.waitFor(() => expect(messages(s.calls)).toEqual([started.text]))
  })

  it('with the Team reviewer built: /human-review over the PR', async () => {
    const s = await setup({ teamReviewer: true })
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    expect(started.text).toBe(`/human-review ${API}#${PR} ${RULE} ${AT(HEAD)}`)
    await vi.waitFor(() => expect(messages(s.calls)).toEqual([started.text]))
  })

  it('fill add keeps the person’s draft and asks to add; new is refused over it; a second one is refused while the first writes', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', { ...pull, head: HEAD, comment: { path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' }, anchor: 'line 12' }))
    expect(await s.call('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' })).toEqual({
      ok: false,
      error: 'prReview.agentReview failed: This pull request has a review draft already: Ask the agent to add comments to it',
    })
    expect(s.vendors).toEqual([])
    // The author pushed since the person started: the agent reviews the commit the draft is placed on, not the new head.
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: NEWER, fill: 'add' }))
    expect(started.text).toBe(`/worfy:code-review ${API}#${PR} ${RULE} ${AT(HEAD)} Add your comments to the person's draft: their comments and their summary stay.`)
    expect(s.onDisk().startedOn).toBe(HEAD)
    expect(s.onDisk()).toMatchObject({ payload: { comments: [{ body: 'Why three tries?' }] }, anchors: [{ by: 'person' }], agent: { sessionId: started.sessionId, state: 'writing' } })
    expect(await s.call('prReview.agentReview', { ...pull, head: HEAD, fill: 'add' })).toEqual({
      ok: false,
      error: `prReview.agentReview failed: Agent review is writing the review of ${API}#${PR} already: Stop it first`,
    })
    expect(s.vendors).toEqual(['claude'])
  })

  it('a draft whose Submit GitHub did not confirm: the agent is not started, its texts stay as they went', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', { ...pull, head: HEAD, comment: { path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' }, anchor: 'line 12' }))
    const locked = { ...s.onDisk(), error: `${UNCONFIRMED}: gh: Bad Gateway (HTTP 502)`, submittingAt: new Date().toISOString() }
    writeFileSync(s.file, JSON.stringify(locked))
    const answer = await s.call('prReview.agentReview', { ...pull, head: HEAD, fill: 'add' })
    expect(answer.ok).toBe(false)
    expect(answer.ok ? '' : answer.error).toContain(TEXTS_LOCKED)
    expect(s.vendors).toEqual([])
    expect(s.onDisk()).toEqual(locked)
  })

  it('sends prReview.changed while the agent writes the file; done ends the watch', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const before = s.changed.length
    expect(s.agent.watching()).toBe(1)
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(before), { timeout: ms(10_000) })
    expect(s.changed.at(-1)).toEqual(pull)
    await agentWrites(s.file, (draft) => {
      draft.agent = { sessionId: draft.agent?.sessionId ?? '', state: 'done' }
    })
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
  })
})

describe('the watch of an Agent review', () => {
  it('a write that lands right after the start is reported, however late the first poll of the file runs', { timeout: ms(60_000) }, async () => {
    const s = await setup()
    // The poll of the file takes its first state from a stat in the thread pool: busy, that stat runs after the write.
    const stop = busyThreadPool()
    let before: number
    try {
      ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
      before = s.changed.length
      await agentWrites(s.file, (draft) => {
        draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
        draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
      })
    } finally {
      await stop()
    }
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(before), { timeout: ms(10_000) })
    expect(s.changed.at(-1)).toEqual(pull)
    expect(s.agent.watching()).toBe(1)
  })

  it('a look that cannot read the draft is skipped: the watch goes on and ends with done', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.failLooks(3)
    await vi.waitFor(() => expect(s.failing()).toBe(0), { timeout: ms(10_000) })
    expect(s.agent.watching()).toBe(1)
    await agentWrites(s.file, (draft) => {
      draft.agent = { sessionId: draft.agent?.sessionId ?? '', state: 'done' }
    })
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
  })

  it('a draft that stays unreadable does not keep the watch once the Session closed', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    await retried(() => writeFileSync(s.file, '{ "schema": 1, broken'))
    const before = s.changed.length
    s.registry.get(started.sessionId).close()
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    // The view reads the draft again, and hears why it cannot be shown.
    expect(s.changed.slice(before)).toEqual([pull])
    expect(s.warned).toHaveLength(1)
  })

  // worfy-polish ticket 378: the watch stayed, looked no more, and the finished review was shown as being written until Stop.
  it('the mark of the end that failed is written by a later look, with one line in the log', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-turn' })
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    // A look sees the turn running before it ends.
    s.failLooks(2)
    await vi.waitFor(() => expect(s.failing()).toBe(0), { timeout: ms(10_000) })
    s.failMarks(3)
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId: started.sessionId, state: 'done' })
    expect(s.changed.at(-1)).toEqual(pull)
    expect(s.warned).toHaveLength(1)
  })

  it('a draft that cannot be read for a moment as the review ends is marked once it can', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.registry.get(started.sessionId).close()
    s.failLooks(END_LOOKS - 1)
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.failing()).toBe(0)
    expect(s.onDisk().agent).toEqual({ sessionId: started.sessionId, state: 'stopped' })
    expect(s.changed.at(-1)).toEqual(pull)
  })

  it('looks that fail while the Session writes do not count for its end', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    s.failLooks(1_000)
    await vi.waitFor(() => expect(s.failing()).toBeLessThan(1_000 - END_LOOKS - 1), { timeout: ms(10_000) })
    s.registry.get(started.sessionId).close()
    s.failLooks(END_LOOKS - 1)
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId: started.sessionId, state: 'stopped' })
  })

  it('a look that reads the draft starts the count of the failed ones anew', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.registry.get(started.sessionId).close()
    s.failLooks(END_LOOKS - 1)
    s.failMarks(1_000)
    // The draft was read, and its mark failed.
    await vi.waitFor(() => expect(s.warned).toHaveLength(1), { timeout: ms(10_000) })
    s.failLooks(END_LOOKS - 1)
    // A read under way when they were set has failed its mark too by the time a look fails.
    await vi.waitFor(() => expect(s.failing()).toBeLessThan(END_LOOKS - 1), { timeout: ms(10_000), interval: 5 })
    s.failMarks(0)
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId: started.sessionId, state: 'stopped' })
  })

  it.each([
    ['a moment: it is marked by a later try', END_LOOKS - 1, 'done', 0],
    ['longer: it stays as it is, with one line in the log', END_LOOKS, 'writing', 1],
  ])('the end of a scheduled run whose draft cannot be read for %s', { timeout: ms(30_000) }, async (_name, failures, state, lines) => {
    const s = await setup()
    s.agent.openRun('run-1')
    await s.agent.startForRun({ ...pull, root: s.root }, { run: 'run-1', head: HEAD, sessionId: 'session-1' })
    await agentWrites(s.file, (draft) => {
      draft.payload.body = 'Two remarks.'
      draft.bodyBy = 'agent'
    })
    s.failMarks(failures)
    expect(await s.agent.closeRun('run-1', [{ ...pull, root: s.root }], 'done')).toEqual(['done'])
    expect(s.onDisk().agent?.state).toBe(state)
    expect(s.warned).toHaveLength(lines)
  })

  it('the Session’s turn ends without done: the draft is marked done and the watch ends', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-turn' })
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    // A look sees the turn running before it ends.
    const changes = s.changed.length
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(changes), { timeout: ms(10_000) })
    expect(s.agent.watching()).toBe(1)
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk()).toMatchObject({ payload: { comments: [{ body: 'A magic number.' }] }, agent: { sessionId: started.sessionId, state: 'done' } })
    expect(s.changed.at(-1)).toEqual(pull)
  })

  it('the Session closes while it writes: the draft is marked stopped, what the agent wrote stays, and the watch ends', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    s.registry.get(started.sessionId).close()
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk()).toMatchObject({ payload: { comments: [{ body: 'A magic number.' }] }, agent: { sessionId: started.sessionId, state: 'stopped' } })
    expect(s.changed.at(-1)).toEqual(pull)
  })
})

// worfy-polish ticket 496: any idle Session after a turn counted as a finished review.
describe('how the turn of an Agent review ended', () => {
  const COMMENT = { path: 'src/upload.ts', line: 3, side: 'RIGHT' as const, body: 'A magic number.' }

  /** An Agent review in its turn, one comment written. */
  async function inTurn(script: string): Promise<{ s: Setup; sessionId: string }> {
    const s = await setup({ script })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(sessionId).state).toBe('busy'), { timeout: ms(10_000) })
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push(COMMENT)
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    // Two whole looks of the watch see the turn running.
    s.failLooks(2)
    await vi.waitFor(() => expect(s.failing()).toBe(0), { timeout: ms(10_000) })
    return { s, sessionId }
  }

  it('a turn that failed (the usage limit): stopped, with the first line of the reason; the comments stay', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('pr-review-agent-failed')
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk()).toMatchObject({ state: 'draft', payload: { comments: [COMMENT] } })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped', reason: "You've hit your limit · resets 7:10am (UTC)" })
    expect(s.changed.at(-1)).toEqual(pull)
  })

  it('a long reason is cut: the bar has one line for it', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('pr-review-agent-failed')
    vi.spyOn(s.registry.get(sessionId), 'turnsEnded', 'get').mockReturnValue({ count: 1, failure: 'x'.repeat(REASON_MAX + 1) })
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped', reason: 'x'.repeat(REASON_MAX) })
  })

  it('the home folder in the reason is written ~', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('pr-review-agent-failed')
    vi.spyOn(s.registry.get(sessionId), 'turnsEnded', 'get').mockReturnValue({ count: 1, failure: `EACCES: ${join(homedir(), 'notes')}` })
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent?.reason).toBe(`EACCES: ${join('~', 'notes')}`)
  })

  it('a turn a person interrupted: stopped, and the reason says so', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('interrupt')
    await s.registry.get(sessionId).interrupt()
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().payload.comments).toEqual([COMMENT])
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped', reason: 'The turn was interrupted' })
  })

  it('an agent that died: stopped, with the reason', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'crash' })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.registry.get(sessionId).state).toBe('error')
    expect(s.onDisk().agent).toMatchObject({ sessionId, state: 'stopped' })
    expect(s.onDisk().agent?.reason).toMatch(/\S/u)
    expect(s.onDisk().agent?.reason).not.toContain('\n')
  })

  it('a turn that failed with a message of the person in the queue: the next turn goes on writing, and its end is the end', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('pr-review-agent-failed')
    s.registry.get(sessionId).send('Go on')
    s.releases.release('end')
    await vi.waitFor(() => expect(messages(s.calls).at(-1)).toBe('Go on'), { timeout: ms(10_000) })
    s.failLooks(2)
    await vi.waitFor(() => expect(s.failing()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent?.state).toBe('writing')
    s.releases.release('next')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })

  it('the reason goes with its review: a new Agent review over the draft and its Stop have none', { timeout: ms(30_000) }, async () => {
    const { s } = await inTurn('pr-review-agent-failed')
    s.releases.release('end')
    await vi.waitFor(() => expect(s.onDisk().agent?.reason).toBeDefined(), { timeout: ms(10_000) })
    const next = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'add' }))
    expect(s.onDisk().agent).toEqual({ sessionId: next.sessionId, state: 'writing' })
    ok(await s.call('prReview.stopAgent', pull))
    expect(s.onDisk().agent).toEqual({ sessionId: next.sessionId, state: 'stopped' })
  })

  it('a turn shorter than the time between two looks ends the review', { timeout: ms(30_000) }, async () => {
    // The looks come long after the turn is over: none of them sees the Session busy.
    const s = await setup({ script: 'pr-review-agent-quick', pollMs: ms(1_500) })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(sessionId).turnsEnded).toEqual({ count: 1, failure: null }), { timeout: ms(1_400), interval: 5 })
    expect(s.onDisk().agent?.state).toBe('writing')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })

  it('a turn that failed before the watch began is not this review’s: a Session that closes then has no reason', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inTurn('pr-review-agent-failed')
    const session = s.registry.get(sessionId)
    s.releases.release('end')
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('stopped'), { timeout: ms(10_000) })
    // As worfy left it in an earlier run, with that Session in a turn again: watched from now on.
    await s.agent.closeAll()
    await agentWrites(s.file, (draft) => {
      draft.agent = { sessionId, state: 'writing' }
    })
    session.send('Go on')
    expect(session.state).toBe('busy')
    ok(await s.call('prReview.draft', pull))
    expect(s.agent.watching()).toBe(1)
    session.close()
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped' })
  })
})

// worfy-polish ticket 496: the script refused every comment of that turn, naming a Stop nobody pressed.
describe('the person goes on in the Session of an Agent review that stopped by itself', () => {
  const COMMENT = { path: 'src/upload.ts', line: 3, side: 'RIGHT' as const, body: 'A magic number.' }
  const LIMIT = "You've hit your limit · resets 7:10am (UTC)"
  /** Long enough for several looks. */
  const someLooks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400))

  /** An Agent review whose turn hit the usage limit. */
  async function limited(options: SetupOptions = {}): Promise<{ s: Setup; sessionId: string }> {
    const s = await setup({ script: 'pr-review-agent-failed', ...options })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.releases.release('end')
    await vi.waitFor(() => expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped', reason: LIMIT }), { timeout: ms(10_000) })
    return { s, sessionId }
  }

  /** The turn after the stop: the review is written in it, and its end marks it. */
  async function goesOn(s: Setup, sessionId: string): Promise<void> {
    await vi.waitFor(() => expect(s.onDisk().agent).toEqual({ sessionId, state: 'writing' }), { timeout: ms(10_000) })
    expect(s.agent.watching()).toBe(1)
    const told = s.changed.length
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push(COMMENT)
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(told), { timeout: ms(10_000) })
    s.releases.release('next')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk()).toMatchObject({ payload: { comments: [COMMENT] } })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  }

  it('"continue" after the usage limit: written again, without the reason, and the end of that turn finishes it', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await limited()
    await someLooks()
    s.registry.get(sessionId).send('continue')
    await goesOn(s, sessionId)
  })

  it('a message after an Interrupt, later than one look: the same', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-interrupted' })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const session = s.registry.get(sessionId)
    await vi.waitFor(() => expect(session.state).toBe('busy'), { timeout: ms(10_000) })
    await session.interrupt()
    await vi.waitFor(() => expect(s.onDisk().agent?.reason).toBe('The turn was interrupted'), { timeout: ms(10_000) })
    await someLooks()
    session.send('Only look at src')
    await goesOn(s, sessionId)
  })

  it('a message to an agent that died: written again with its new process, until that dies too', { timeout: ms(30_000) }, async () => {
    let marks = 0
    const s = await setup({ script: 'crash', step: async (what) => void (what === 'marked' && marks++) })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.onDisk().agent).toMatchObject({ state: 'stopped', reason: expect.stringMatching(/\S/u) as string }), { timeout: ms(10_000) })
    await someLooks()
    expect(marks).toBe(2)
    s.registry.get(sessionId).send('continue')
    // The end is marked only on a review that is written.
    await vi.waitFor(() => expect(marks).toBe(3), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toMatchObject({ sessionId, state: 'stopped', reason: expect.stringMatching(/\S/u) as string })
  })

  it('with one more message in the queue: the turn it starts goes on writing, and its end is the end', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-interrupted' })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const session = s.registry.get(sessionId)
    await vi.waitFor(() => expect(session.state).toBe('busy'), { timeout: ms(10_000) })
    await session.interrupt()
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('stopped'), { timeout: ms(10_000) })
    session.send('Only look at src')
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('writing'), { timeout: ms(10_000) })
    expect(session.send('And the tests')).toBe('queued')
    s.releases.release('next')
    await vi.waitFor(() => expect(messages(s.calls).at(-1)).toBe('And the tests'), { timeout: ms(10_000) })
    await someLooks()
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'writing' })
    s.releases.release('last')
    await vi.waitFor(() => expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' }), { timeout: ms(10_000) })
  })

  it('the start of the turn does it, not the next look: the script may write at once', { timeout: ms(60_000) }, async () => {
    const { s, sessionId } = await limited({ pollMs: ms(5_000) })
    s.registry.get(sessionId).send('continue')
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('writing'), { timeout: ms(2_000) })
  })

  it('a message sent while the mark of the stop is written: the same', { timeout: ms(60_000) }, async () => {
    const marks: (() => void)[] = []
    const s = await setup({ script: 'pr-review-agent-failed', pollMs: ms(5_000), step: async (what) => void (what === 'marked' && marks.shift()?.()) })
    let at = 0
    marks.push(() => undefined, () => {
      s.registry.get(sessionId).send('continue')
      at = Date.now()
    })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.releases.release('end')
    await vi.waitFor(() => expect(at).toBeGreaterThan(0), { timeout: ms(20_000), interval: 5 })
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('writing'), { timeout: ms(2_000) })
  })

  /** `step` that holds the changes of the draft until `release`; `held()` — how many have come. */
  function heldChanges(): { step: NonNullable<SetupOptions['step']>; held: () => number; release: () => void } {
    let count = 0
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    const step = async (what: 'read' | 'marked' | 'change'): Promise<void> => {
      if (what !== 'change') return
      count++
      await released
    }
    return { step, held: () => count, release: () => release() }
  }

  it('looks during a slow write of that mark: one change of the draft, and the review is written and ended as usual (worfy-polish 499)', { timeout: ms(30_000) }, async () => {
    const changes = heldChanges()
    const { s, sessionId } = await limited({ step: changes.step })
    s.registry.get(sessionId).send('continue')
    await vi.waitFor(() => expect(changes.held()).toBe(1), { timeout: ms(10_000) })
    await someLooks()
    expect(changes.held()).toBe(1)
    changes.release()
    await goesOn(s, sessionId)
  })

  it('a new Agent review starts meanwhile: the turn of the Session before does not end its watch (worfy-polish 499)', { timeout: ms(30_000) }, async () => {
    const changes = heldChanges()
    const { s, sessionId } = await limited({ step: changes.step })
    s.registry.get(sessionId).send('continue')
    await vi.waitFor(() => expect(changes.held()).toBe(1), { timeout: ms(10_000) })
    const next = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'add' }))
    expect(s.agent.watching()).toBe(1)
    changes.release()
    await someLooks()
    expect(s.registry.get(next.sessionId).state).toBe('busy')
    expect(s.onDisk().agent).toEqual({ sessionId: next.sessionId, state: 'writing' })
    expect(s.agent.watching()).toBe(1)
    const told = s.changed.length
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push(COMMENT)
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(told), { timeout: ms(10_000) })
  })

  it.each(['Stop', 'Take over'])('after %s the review stays stopped, also once the view read the draft again', { timeout: ms(30_000) }, async (button) => {
    // Stop while the agent writes, Take over once it stopped by itself: both are prReview.stopAgent.
    const { s, sessionId } = button === 'Stop' ? await limited().then(async (each) => {
      each.s.registry.get(each.sessionId).send('continue')
      await vi.waitFor(() => expect(each.s.onDisk().agent?.state).toBe('writing'), { timeout: ms(10_000) })
      return each
    }) : await limited()
    ok(await s.call('prReview.stopAgent', pull))
    ok(await s.call('prReview.draft', pull))
    const session = s.registry.get(sessionId)
    await vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ms(10_000) })
    session.send('Why is this a bug?')
    expect(session.state).toBe('busy')
    await someLooks()
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped' })
    expect(s.agent.watching()).toBe(0)
  })

  it.each<[string, (draft: ReviewDraft) => void]>([
    ['submitted', (draft) => void (draft.state = 'submitted')],
    ['being submitted', (draft) => void (draft.state = 'submitting')],
    ['sent by a Submit GitHub did not confirm', (draft) => void (draft.error = UNCONFIRMED)],
    ['of another Session', (draft) => void (draft.agent!.sessionId = 'another')],
  ])('a draft %s stays as it is', { timeout: ms(30_000) }, async (_name, change) => {
    const { s, sessionId } = await limited()
    await agentWrites(s.file, change)
    const before = s.onDisk()
    s.registry.get(sessionId).send('continue')
    await someLooks()
    expect(s.onDisk()).toEqual(before)
    expect(s.agent.watching()).toBe(0)
    expect(s.warned).toEqual([])
  })

  it('a mark that could not be written is tried again at the next looks, with one line in the log', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await limited()
    s.failChanges(3)
    s.registry.get(sessionId).send('continue')
    await goesOn(s, sessionId)
    expect(s.warned).toEqual([expect.stringContaining('ENOSPC')])
  })

  it('after a restart of worfy: the same, once the view read the draft with that Session open', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await limited()
    await s.agent.closeAll()
    s.registry.closeAll()
    const next = await setup({ after: s, script: 'pr-review-agent-failed' })
    const session = next.registry.start(s.root, sessionId, () => undefined)
    ok(await next.call('prReview.draft', pull))
    session.send('continue')
    await vi.waitFor(() => expect(next.onDisk().agent).toEqual({ sessionId, state: 'writing' }), { timeout: ms(10_000) })
  })

  it('a Session that closes meanwhile leaves the review stopped, and nothing in the log', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await limited()
    expect(s.observing()).toBe(1)
    s.registry.get(sessionId).close()
    await someLooks()
    expect(s.warned).toEqual([])
    expect(s.observing()).toBe(0)
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped', reason: LIMIT })
  })
})

// worfy-polish ticket 496: the watch was gone, so the open Review mode did not show it, and Submit dropped it.
describe('a comment the agent adds after the review is done', () => {
  const comment = (line: number, body: string): ((draft: ReviewDraft) => void) => (draft) => {
    draft.payload.comments.push({ path: 'src/upload.ts', line, side: 'RIGHT', body })
    draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
  }

  /** A finished Agent review whose Session is idle and lives; `reads` — how often the draft was read since. */
  async function finished(script: string, options: SetupOptions = {}): Promise<{ s: Setup; sessionId: string; reads: () => number }> {
    let reads = 0
    const s = await setup({ script, step: async (what) => void (what === 'read' && reads++), ...options })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.releases.release('end')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
    return { s, sessionId, reads: () => reads }
  }

  /** Long enough for several looks. */
  const someLooks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400))

  it('every window is told while the turn the person asked for runs', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await finished('pr-review-agent-turn')
    const session = s.registry.get(sessionId)
    session.send('Also comment on line 5.')
    expect(session.state).toBe('busy')
    await someLooks()
    const told = s.changed.length
    await agentWrites(s.file, comment(5, 'Second.'))
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(told), { timeout: ms(10_000) })
    expect(s.changed.at(-1)).toEqual(pull)
    // It is no Agent review again: nothing says it is written, and the end of that turn marks nothing.
    expect(s.agent.watching()).toBe(0)
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })

  it('also after a review the agent itself said is done, in the same turn', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-turn' })
    ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await agentWrites(s.file, (draft) => void (draft.agent!.state = 'done'))
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    await someLooks()
    const told = s.changed.length
    await agentWrites(s.file, comment(5, 'Second.'))
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(told), { timeout: ms(10_000) })
  })

  it('also when that turn is over before the next look; the draft is not read while the Session rests', { timeout: ms(30_000) }, async () => {
    const { s, sessionId, reads } = await finished('pr-review-agent-quick')
    await someLooks()
    const rested = reads()
    const told = s.changed.length
    await agentWrites(s.file, comment(5, 'Second.'))
    await someLooks()
    expect(reads()).toBe(rested)
    expect(s.changed).toHaveLength(told)
    s.registry.get(sessionId).send('Also comment on line 5.')
    await vi.waitFor(() => expect(s.changed).toHaveLength(told + 1), { timeout: ms(10_000) })
  })

  it('a draft that cannot be read for a moment is read again, and the window is told', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await finished('pr-review-agent-quick')
    await someLooks()
    const told = s.changed.length
    s.failLooks(3)
    await agentWrites(s.file, comment(5, 'Second.'))
    s.registry.get(sessionId).send('Also comment on line 5.')
    await vi.waitFor(() => expect(s.changed).toHaveLength(told + 1), { timeout: ms(10_000) })
    expect(s.failing()).toBe(0)
  })

  it('after a restart of worfy: a finished draft read for the view is followed while its Session lives', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await finished('pr-review-agent-turn')
    await s.agent.closeAll()
    s.registry.closeAll()
    const next = await setup({ after: s, script: 'pr-review-agent-turn' })
    const session = next.registry.start(s.root, sessionId, () => undefined)
    ok(await next.call('prReview.draft', pull))
    session.send('Also comment on line 5.')
    await agentWrites(s.file, comment(5, 'Second.'))
    await vi.waitFor(() => expect(next.changed).toEqual([pull]), { timeout: ms(10_000) })
    expect(next.onDisk().agent?.state).toBe('done')
  })

  it('Take over ends it: the turns after that are the person’s own', { timeout: ms(30_000) }, async () => {
    const { s, sessionId, reads } = await finished('pr-review-agent-turn')
    ok(await s.call('prReview.stopAgent', pull))
    await someLooks()
    const rested = reads()
    s.registry.get(sessionId).send('Why is this a bug?')
    await someLooks()
    expect(reads()).toBe(rested)
  })

  it.each<[string, (s: Setup) => Promise<void>]>([
    ['submitted', (s) => agentWrites(s.file, (draft) => void (draft.state = 'submitted'))],
    ['discarded', (s) => retried(() => unlinkSync(s.file))],
  ])('a review %s since is read once more in the next turn, and then no more', { timeout: ms(30_000) }, async (_name, change) => {
    const { s, sessionId, reads } = await finished('pr-review-agent-turn')
    await someLooks()
    const rested = reads()
    await change(s)
    s.registry.get(sessionId).send('Why is this a bug?')
    await someLooks()
    expect(reads()).toBe(rested + 1)
  })

  it('a view that reads the draft again and again starts no other watch of it', { timeout: ms(30_000) }, async () => {
    const { s, reads } = await finished('pr-review-agent-quick')
    await someLooks()
    const rested = reads()
    for (let read = 0; read < 3; read++) ok(await s.call('prReview.draft', pull))
    await someLooks()
    expect(reads()).toBe(rested)
  })

  it('it is over with its Session: nothing in the log', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await finished('pr-review-agent-quick')
    s.registry.get(sessionId).close()
    await someLooks()
    expect(s.warned).toEqual([])
  })
})

// worfy-polish ticket 409: the turn ended while a Subagent went on, and the review was shown as finished.
describe('an Agent review whose Session has a background task', () => {
  /** The Session's turn ended, its background task lives; each look since then has seen both. */
  async function inBackground(options: SetupOptions = {}): Promise<{ s: Setup; sessionId: string }> {
    const s = await setup({ script: 'pr-review-agent-tasks', ...options })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const session = s.registry.get(sessionId)
    await vi.waitFor(() => expect(session.backgroundTasks()).toHaveLength(1))
    await looks(s)
    s.releases.release('end')
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    await looks(s)
    return { s, sessionId }
  }

  /** Two whole looks of the watch, or as many as it still makes. */
  async function looks(s: Setup): Promise<void> {
    s.failLooks(2)
    await vi.waitFor(() => expect(s.failing() === 0 || s.agent.watching() === 0).toBe(true), { timeout: ms(10_000) })
  }

  it('is still written after the turn, its comments come, and the end of the turn the task starts ends it', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inBackground()
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'writing' })
    expect(s.agent.watching()).toBe(1)
    const changes = s.changed.length
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await vi.waitFor(() => expect(s.changed.length).toBeGreaterThan(changes), { timeout: ms(10_000) })
    // The task ended; the turn its notification starts has not begun yet.
    s.releases.release('task')
    await vi.waitFor(() => expect(s.registry.get(sessionId).backgroundTasks()).toEqual([]))
    await looks(s)
    expect(s.onDisk().agent?.state).toBe('writing')
    s.releases.release('notified')
    await vi.waitFor(() => expect(s.registry.get(sessionId).state).toBe('busy'))
    await looks(s)
    expect(s.onDisk().agent?.state).toBe('writing')
    s.releases.release('last')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk()).toMatchObject({ payload: { comments: [{ body: 'A magic number.' }] }, agent: { sessionId, state: 'done' } })
  })

  it('a task whose end starts no turn: the review is done once the wait for that turn is over', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inBackground({ tasksGraceMs: 200 })
    expect(s.onDisk().agent?.state).toBe('writing')
    s.releases.release('task')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })

  // worfy-polish ticket 613: Codex starts no turn with the end of a task (Session.reportTurn).
  it('on a Vendor that starts no turn with the end of a task the review is written while the task lives, and done at its end', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inBackground()
    Object.defineProperty(s.registry.get(sessionId), 'reportTurn', { value: false })
    await looks(s)
    expect(s.onDisk().agent?.state).toBe('writing')
    s.releases.release('task')
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })

  it('a task that never ends: the Session that closes ends the review', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inBackground()
    s.registry.get(sessionId).close()
    await vi.waitFor(() => expect(s.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped' })
  })

  it('a task that never ends: Stop ends it with the review, and the agent does not go on by itself', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await inBackground()
    ok(await s.call('prReview.stopAgent', pull))
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped' })
    const session = s.registry.get(sessionId)
    expect(session.backgroundTasks()).toEqual([])
    expect(s.calls).toContainEqual({ kind: 'close', backgroundTasks: ['task_review_1'] })
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    expect(session.send('Why is this a bug?')).toBe('sent')
    await vi.waitFor(() => expect(messages(s.calls).at(-1)).toBe('Why is this a bug?'))
    expect(s.calls.flatMap((each) => (each.kind === 'start' ? [each.resume] : []))).toEqual([null, sessionId])
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'stopped' })
  })
})

describe('the agent writes while main reads the draft', () => {
  it('a rename refused while a look of main has the file open goes through once the read ends (Windows)', { timeout: ms(30_000) }, async () => {
    const s = await setup({ readMs: 30 })
    ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.reading()).toBeGreaterThan(0), { timeout: ms(10_000), interval: 1 })
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    }, () => s.reading() > 0)
    expect(s.onDisk().payload.comments.map((each) => each.body)).toEqual(['A magic number.'])
  })
})

describe('prReview.stopAgent', () => {
  it('stops the Session, marks the draft stopped and keeps what the agent wrote; the watch ends', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).toBe('busy'))
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push({ path: 'src/upload.ts', line: 3, side: 'RIGHT', body: 'A magic number.' })
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.stopAgent', pull))
    expect(answer.draft).toMatchObject({ payload: { comments: [{ body: 'A magic number.' }] }, anchors: [{ by: 'agent' }], agent: { sessionId: started.sessionId, state: 'stopped' } })
    expect(s.onDisk()).toEqual(answer.draft)
    await vi.waitFor(() => expect(s.registry.get(started.sessionId).state).not.toBe('busy'))
    expect(s.agent.watching()).toBe(0)
    expect(s.changed.at(-1)).toEqual(pull)
    // Stopped: a new Agent review may start over it.
    ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'add' }))
  })

  // worfy-polish ticket 409: the message stayed in the queue for good, "Send queued" and Restart did nothing.
  it('the person goes on in that Session: their next message reaches the agent, one queued before Stop waits for "Send queued"', { timeout: ms(30_000) }, async () => {
    const s = await setup()
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const session = s.registry.get(started.sessionId)
    await vi.waitFor(() => expect(session.state).toBe('busy'))
    session.send('Look at the tests too')
    ok(await s.call('prReview.stopAgent', pull))
    expect(session.state).toBe('idle')
    expect(session.queued()).toMatchObject({ items: [{ text: 'Look at the tests too' }], paused: true })
    expect(messages(s.calls)).toEqual([started.text])
    expect(session.send('Why is the second comment a bug?')).toBe('sent')
    await vi.waitFor(() => expect(messages(s.calls)).toEqual([started.text, 'Why is the second comment a bug?']))
    expect(session.queued().paused).toBe(true)
    expect(s.onDisk().agent?.state).toBe('stopped')
  })

  it('Take over of a finished review: the same', { timeout: ms(30_000) }, async () => {
    const s = await setup({ script: 'pr-review-agent-turn' })
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    const session = s.registry.get(started.sessionId)
    await vi.waitFor(() => expect(session.state).toBe('busy'))
    s.failLooks(2)
    await vi.waitFor(() => expect(s.failing()).toBe(0), { timeout: ms(10_000) })
    s.releases.release('end')
    await vi.waitFor(() => expect(s.onDisk().agent?.state).toBe('done'), { timeout: ms(10_000) })
    ok(await s.call('prReview.stopAgent', pull))
    expect(session.send('Why is the second comment a bug?')).toBe('sent')
    await vi.waitFor(() => expect(messages(s.calls).at(-1)).toBe('Why is the second comment a bug?'))
    expect(s.onDisk().agent?.state).toBe('stopped')
  })

  it('without an Agent review: refused, nothing written', async () => {
    const s = await setup()
    expect(await s.call('prReview.stopAgent', pull)).toEqual({ ok: false, error: `prReview.stopAgent failed: No Agent review writes the review of ${API}#${PR}` })
  })
})

describe('a draft an earlier run of worfy left writing (worfy-polish ticket 349)', () => {
  const COMMENT = { path: 'src/upload.ts', line: 3, side: 'RIGHT' as const, body: 'A magic number.' }

  /** An Agent review that wrote one comment when worfy quit: its watch and its Session are gone, the draft says `writing`. */
  async function quitWhileWriting(): Promise<{ s: Setup; sessionId: string }> {
    const s = await setup()
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    await vi.waitFor(() => expect(s.registry.get(sessionId).state).toBe('busy'), { timeout: ms(10_000) })
    await agentWrites(s.file, (draft) => {
      draft.payload.comments.push(COMMENT)
      draft.anchors.push({ text: 'const tries = 3', by: 'agent' })
    })
    await s.agent.closeAll()
    s.registry.closeAll()
    expect(s.onDisk().agent).toEqual({ sessionId, state: 'writing' })
    return { s, sessionId }
  }

  const stopped = (sessionId: string): object => ({ state: 'draft', payload: { comments: [COMMENT] }, anchors: [{ by: 'agent' }], agent: { sessionId, state: 'stopped' } })

  it.each([
    ['prReview.draft', pull],
    ['prReview.start', { ...pull, head: HEAD, files: [] }],
  ] as const)('%s reads it as stopped, on disk too, with the comments; every window is told', { timeout: ms(30_000) }, async (channel, input) => {
    const { s, sessionId } = await quitWhileWriting()
    const next = await setup({ after: s })
    const answer = ok(await next.call<PrReviewDraftAnswer>(channel, input))
    expect(answer.problem).toBeNull()
    expect(answer.draft).toMatchObject(stopped(sessionId))
    expect(next.onDisk()).toEqual(answer.draft)
    expect(next.changed).toEqual([pull])
    // Read again: nothing changes any more, and nobody is told, else the windows would read for ever.
    expect(ok(await next.call<PrReviewDraftAnswer>(channel, input)).draft).toEqual(answer.draft)
    expect(next.changed).toEqual([pull])
    expect(next.agent.watching()).toBe(0)
  })

  it('two windows that read it at once both get it stopped, with the comments', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await quitWhileWriting()
    const next = await setup({ after: s })
    const answers = await Promise.all([1, 2].map(() => next.call<PrReviewDraftAnswer>('prReview.draft', pull)))
    for (const answer of answers) expect(ok(answer).draft).toMatchObject(stopped(sessionId))
    expect(next.onDisk()).toMatchObject(stopped(sessionId))
  })

  it('Submit refused it as being written, and does not after the read', { timeout: ms(30_000) }, async () => {
    const { s } = await quitWhileWriting()
    const next = await setup({ after: s })
    const profileDir = async (): Promise<{ dir: string; reason: null }> => ({ dir: s.profileDir, reason: null })
    // Without an account Submit stops at its next check, before anything of GitHub.
    const submitter = new PrReviewSubmitter({
      run: () => Promise.reject(new Error('no gh here')),
      account: async () => ({ account: null, reason: null }),
      drafts: new PrReviewDrafts({ profileDir, warn: () => undefined }),
      profileDir,
      lint: () => Promise.reject(new Error('no lint here')),
    })
    const submit = async (): Promise<string | null> => (await submitter.submit(s.root, API, PR, { event: 'COMMENT', body: '', comments: [COMMENT], commit: HEAD, head: HEAD })).reason
    expect(await submit()).toBe(AGENT_WRITING)
    ok(await next.call('prReview.draft', pull))
    expect(await submit()).toBe(NO_ACCOUNT)
  })

  it('an Agent review being started stays writing: read between its mark and its watch, and before its first turn', { timeout: ms(30_000) }, async () => {
    const seen: { what: string; mark: string | undefined; working: boolean }[] = []
    const s: Setup = await setup({
      step: async (what) => {
        // The read of the start, its mark, the first read of its watch; the later looks are not of the start.
        if (seen.length === 3) return
        const at = { what, mark: undefined as string | undefined, working: false }
        seen.push(at)
        at.mark = ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft?.agent?.state
        at.working = s.registry.list().some((session) => session.state === 'busy')
      },
    })
    const started = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    expect(seen).toEqual([
      { what: 'read', mark: undefined, working: false },
      { what: 'marked', mark: 'writing', working: false },
      { what: 'read', mark: 'writing', working: false },
    ])
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft?.agent).toEqual({ sessionId: started.sessionId, state: 'writing' })
    expect(s.onDisk().agent).toEqual({ sessionId: started.sessionId, state: 'writing' })
    expect(s.agent.watching()).toBe(1)
  })

  it('a turn that just ended is left to its watch, which marks it done, not stopped', { timeout: ms(30_000) }, async () => {
    // No look of the watch comes in this test.
    const s = await setup({ script: 'pr-review-agent-turn', pollMs: 600_000 })
    const { sessionId } = ok(await s.call<Started>('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }))
    s.releases.release('end')
    await vi.waitFor(() => expect(s.registry.get(sessionId).state).toBe('idle'), { timeout: ms(10_000) })
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft?.agent).toEqual({ sessionId, state: 'writing' })
    expect(s.agent.watching()).toBe(1)
  })

  it('a start that failed after its mark leaves nobody writing: the next read stops it', async () => {
    let fail = true
    const s: Setup = await setup({
      step: async (what) => {
        if (what !== 'marked' || !fail) return
        fail = false
        throw new Error('the disk went away')
      },
    })
    expect((await s.call('prReview.agentReview', { ...pull, head: HEAD, fill: 'new' })).ok).toBe(false)
    expect(s.onDisk().agent?.state).toBe('writing')
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft?.agent?.state).toBe('stopped')
  })

  it.each([
    ['a new Agent review started', { sessionId: 'another-session', state: 'writing' }],
    ['the agent said done', { state: 'done' }],
  ] as const)('%s after the draft was read: its mark stays', { timeout: ms(30_000) }, async (_what, mark) => {
    const { s, sessionId } = await quitWhileWriting()
    const next = await setup({ after: s })
    const read: PrReviewDraftAnswer = { repo: API, pr: PR, draft: next.onDisk(), problem: null }
    await agentWrites(s.file, (draft) => {
      draft.agent = { sessionId, ...mark }
    })
    const answer = await next.agent.settled({ projectId: PROJECT, root: s.root, repo: API, number: PR }, read)
    expect(answer.draft?.agent).toEqual({ sessionId, ...mark })
    expect(next.onDisk().agent).toEqual({ sessionId, ...mark })
  })

  it('its Session, continued by the person, is in a turn: the draft stays writing, is watched again, and the end of the turn ends it', { timeout: ms(30_000) }, async () => {
    const { s, sessionId } = await quitWhileWriting()
    const next = await setup({ after: s, script: 'pr-review-agent-turn' })
    const session = next.registry.start(s.root, sessionId, () => undefined)
    session.send('Go on')
    // Its agent has not reported yet: the registry lists it under a temporary id.
    expect(session.state).toBe('busy')
    expect(session.id).not.toBe(sessionId)
    const read = next.agent.settled({ projectId: PROJECT, root: s.root, repo: API, number: PR }, { repo: API, pr: PR, draft: next.onDisk(), problem: null })
    expect((await read).draft?.agent).toEqual({ sessionId, state: 'writing' })
    expect(next.onDisk().agent).toEqual({ sessionId, state: 'writing' })
    expect(next.agent.watching()).toBe(1)
    next.releases.release('end')
    await vi.waitFor(() => expect(next.agent.watching()).toBe(0), { timeout: ms(10_000) })
    expect(next.onDisk().agent).toEqual({ sessionId, state: 'done' })
  })
})

describe('a Linked machine', () => {
  const LINKED = '66666666-6666-4666-8666-666666666666'

  it('the Agent review channels are `local`', () => {
    expect([prReviewAgentReview, prReviewStopAgent, prReviewChanged].map((channel) => channel.access)).toEqual(['local', 'local', 'local'])
  })

  it.each(['all', 'read'] as const)('with access %s: both are refused before the handler; no Session starts', async (level) => {
    const spy = { start: vi.fn(), stop: vi.fn(), settled: vi.fn(), closeAll: vi.fn(), watching: vi.fn() }
    const drafts = { draft: vi.fn(), saveComment: vi.fn(), deleteComment: vi.fn(), setViewed: vi.fn(), discard: vi.fn(), list: vi.fn() }
    const modules: Record<string, ModuleLoader> = { './pr-review.ts': async () => prReviewHandlers({ drafts: () => drafts as never, root: () => '/nowhere', agent: () => spy as never }) }
    const adapter = await createLinkIpc({ modules, isLinked: (id) => id === LINKED })
    const peer = new LinkPeer({ machineId: LINKED, describe: () => LINKED, push: () => undefined, local: () => ({ id: 'beta', name: 'Beta', protocol: 1, build: 'x' }), warn: () => undefined })
    peer.setAccess(level)
    for (const [channel, input] of [
      ['prReview.agentReview', { ...pull, head: HEAD, fill: 'new' }],
      ['prReview.stopAgent', pull],
    ] as const)
      expect(await adapter.call(peer, channel, input, 'Beta')).toEqual({ ok: false, error: `${channel}: not open to Linked machines` })
    for (const each of [...Object.values(spy), ...Object.values(drafts)]) expect(each).not.toHaveBeenCalled()
  })
})
