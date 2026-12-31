// The draft of a review (worfy-pr-review ticket 07, src/main/github/pr-review-draft.ts) through the `prReview` IPC
// handlers, over a temporary Profile folder:
// - a change lands through a temporary file and a rename: a write broken half way leaves the file as it was, and no
//   temporary file behind;
// - at most one write in 500 ms per draft: a burst of changes is one write now and one after the interval, and every
//   answer shows all of them at once;
// - Discard removes the file and the changes waiting for it; a draft being submitted is not discarded;
// - a submitted draft is kept 30 days, then removed at the first look at the Project's drafts in a run of worfy;
// - a Linked machine, at any access level, is refused every `prReview.*` channel before the handler.
// - Start review (worfy-pr-review ticket 09, `prReview.start`): a PR without a draft gets one on its head, with the files
//   the account marked Viewed on github.com (`viewerViewedState`, Q3 (a)) — read once, by one GraphQL query, over the gh
//   stand-in (test/fixtures/gh/gh-stub.mjs), which fails the test on any `--method` and any `mutation`; a PR with a draft
//   reads nothing.
// The race of main with bin/pr-review-draft is ticket 08's. Apart from Start review nothing reaches GitHub: no gh is
// given at all.
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCK_STALE_MS, PrReviewDrafts, REFUSED_MS, reviewDraftFilePath, SUBMITTED_KEEP_MS, WRITE_INTERVAL_MS, type PrReviewDraftsOptions } from '../../src/main/github/pr-review-draft'
import { appUrlMatcher, registerIpc, type IpcMainLike, type ModuleLoader } from '../../src/main/ipc/index'
import { prReviewHandlers, tellOtherWindows } from '../../src/main/ipc/pr-review'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import { MOVE_RETRIES } from '../../src/main/storage/move'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { LISTING_WAIT_MS, prReviewDeleteComment, prReviewDiscard, prReviewDraft, prReviewDrafts, prReviewSaveComment, prReviewSetViewed, prReviewStart, TEXTS_LOCKED, UNCONFIRMED, type PrReviewDraftAnswer, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { ghWorld, type GhWorld } from './gh-world'

const API = 'demo-org/api'
const PR = 118
const HEAD = 'a1b2c3d4e5f6'
const PROJECT = 'demo-0000000d'
const DAY = 24 * 60 * 60 * 1000

/** The windows of the app (src/main/broadcast.ts stood in); the first one makes the calls. */
const windows = vi.hoisted(() => [1, 2].map((id) => ({ id, got: [] as [string, unknown][], send(channel: string, payload: unknown) { this.got.push([channel, payload]) } })))
vi.mock('../../src/main/broadcast', () => ({ toEveryWindow: (send: (client: unknown) => void) => windows.forEach(send) }))

/** The file whose removal the system refuses; null: none. The others are removed for real. */
const removal = vi.hoisted(() => ({ refused: null as string | null, /** Another program holds every temporary file, on Windows. */ temporaries: false }))
vi.mock('../../src/main/storage/remove', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/remove')>()
  const unlinkSync = (path: string): never => {
    throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${path}'`), { code: 'EBUSY' })
  }
  return {
    ...real,
    removeFile: (path: string, options?: Parameters<typeof real.removeFile>[1]) => {
      if (removal.temporaries && path.endsWith('.tmp')) return real.removeFile(path, { ...options, platform: 'win32', fs: { ...fs, unlinkSync } as never })
      if (path === removal.refused) throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${path}'`), { code: 'EBUSY', syscall: 'unlink' })
      real.removeFile(path, options)
    },
  }
})

/** How many moves in a row are refused at the quit, as Windows refuses a file another program holds. */
const busy = vi.hoisted(() => ({ refusals: 0 }))
vi.mock('../../src/main/storage/move', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/move')>()
  const rename = (from: string, to: string): void => {
    if (busy.refusals-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: 'EPERM' })
    renameSync(from, to)
  }
  return {
    ...real,
    moveWhenFree: (from: string, to: string, options?: Parameters<typeof real.moveWhenFree>[2]) => real.moveWhenFree(from, to, busy.refusals > 0 ? { ...options, platform: 'win32', rename } : options),
  }
})

const temps: string[] = []
const made: PrReviewDrafts[] = []
afterEach(() => {
  for (const window of windows) window.got.length = 0
  // Their timers end with it: a later write would make the folder again after the removal.
  for (const drafts of made.splice(0)) drafts.flushSync()
  for (const dir of temps.splice(0)) removeTestTree(dir)
})

interface Setup {
  profileDir: string
  file: string
  drafts: PrReviewDrafts
  /** When each write of a draft file was renamed into place. */
  writes: number[]
  call: <T>(channel: string, input: unknown) => Promise<IpcResult<T>>
  /** The draft file as it is now; null without one. */
  onDisk: () => ReviewDraft | null
}

async function setup(over: Partial<PrReviewDraftsOptions> = {}, world?: GhWorld): Promise<Setup> {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-pr-review-')))
  temps.push(base)
  const root = join(base, 'project')
  const profileDir = join(base, 'profile')
  mkdirSync(root, { recursive: true })
  const writes: number[] = []
  const drafts = new PrReviewDrafts({ profileDir: async () => ({ dir: profileDir, reason: null }), wrote: () => void writes.push(Date.now()), warn: () => undefined, ...over })
  made.push(drafts)
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
  await registerIpc(ipc, { modules: { './pr-review.ts': async () => prReviewHandlers({ drafts: () => drafts, root: () => root, changed: tellOtherWindows, ...(world === undefined ? {} : { github: () => (args) => world.run(args, root) }) }) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  const call = async <T,>(channel: string, input: unknown) => (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ sender: windows[0], senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
  const file = reviewDraftFilePath(profileDir, API, PR)
  return { profileDir, file, drafts, writes, call, onDisk: () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ReviewDraft) : null) }
}

function ok<T>(result: IpcResult<T>): T {
  if (!result.ok) throw new Error(`refused: ${result.error}`)
  return result.value
}

const refusal = (code: string, words: string, syscall: string, path: string): Error => Object.assign(new Error(`${code}: ${words}, ${syscall} '${path}'`), { code, syscall })

/**
 * The disk under the lock of a draft file: `full` — the lock is created and its text refused with ENOSPC, as on a full
 * APFS volume; a code — its creation is refused with it. Null: as it is.
 */
async function withLockDisk<T>(run: (disk: { lock: 'full' | 'EACCES' | 'EPERM' | null; tries: number }) => Promise<T>): Promise<T> {
  const disk: { lock: 'full' | 'EACCES' | 'EPERM' | null; tries: number } = { lock: null, tries: 0 }
  const real = { openSync: fs.openSync, writeFileSync: fs.writeFileSync }
  const locks = new Set<number>()
  fs.openSync = ((path: string, ...rest: [string]) => {
    if (!String(path).endsWith('.lock')) return real.openSync(path, ...rest)
    disk.tries += 1
    if (disk.lock === 'EACCES' || disk.lock === 'EPERM') throw refusal(disk.lock, 'refused by the test', 'open', path)
    const fd = real.openSync(path, ...rest)
    locks.add(fd)
    return fd
  }) as typeof fs.openSync
  fs.writeFileSync = ((to: number | string, ...rest: [string]) => {
    if (typeof to === 'number' && locks.delete(to) && disk.lock === 'full') throw refusal('ENOSPC', 'no space left on device', 'write', 'x')
    real.writeFileSync(to, ...rest)
  }) as typeof fs.writeFileSync
  syncBuiltinESMExports()
  try {
    return await run(disk)
  } finally {
    Object.assign(fs, real)
    syncBuiltinESMExports()
  }
}

const pull = { projectId: PROJECT, repo: API, number: PR }
const comment = (line: number, body: string) => ({ path: 'src/upload.ts', line, side: 'RIGHT', body })
const save = (line: number, body: string) => ({ ...pull, head: HEAD, comment: comment(line, body), anchor: `line ${line}` })

describe('the draft through the prReview channels', () => {
  it('no draft: none, and nothing is written by a look', async () => {
    const s = await setup()
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull))).toEqual({ repo: API, pr: PR, draft: null, problem: null })
    expect(ok(await s.call('prReview.drafts', { projectId: PROJECT }))).toEqual({ drafts: [], problem: null })
    expect(existsSync(join(s.profileDir, 'state'))).toBe(false)
  })

  it('a first comment creates the draft on the head of the PR, in state/pr-review/, the person as its author', async () => {
    const s = await setup()
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(12, 'Why three tries?')))
    expect(s.file).toBe(join(s.profileDir, 'state', 'pr-review', 'demo-org-api-118.json'))
    expect(s.onDisk()).toEqual({ schema: 1, repo: API, pr: PR, startedOn: HEAD, payload: { body: '', comments: [comment(12, 'Why three tries?')] }, anchors: [{ text: 'line 12', by: 'person' }], viewed: {}, state: 'draft' })
    expect(answer.draft).toEqual(s.onDisk())
    expect(ok(await s.call('prReview.drafts', { projectId: PROJECT }))).toEqual({ drafts: [{ repo: API, pr: PR, comments: 1, startedOn: HEAD, state: 'draft' }], problem: null })
  })

  it('a comment saved or deleted is told to the other windows, not to the one that did it; a refused change to none (worfy-polish 485)', async () => {
    const s = await setup()
    const told = ['worfy:prReview.changed', pull]
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    expect(windows.map((window) => window.got)).toEqual([[], [told]])
    const ref = { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' }
    ok(await s.call('prReview.deleteComment', { ...pull, ref }))
    expect(windows.map((window) => window.got)).toEqual([[], [told, told]])
    expect((await s.call('prReview.deleteComment', { ...pull, ref })).ok).toBe(false)
    expect(windows.map((window) => window.got)).toEqual([[], [told, told]])
  })

  it('Start review, Viewed and Discard are told to the other windows too, a refused Discard to none (worfy-polish 541)', async () => {
    const s = await setup()
    const told = ['worfy:prReview.changed', pull]
    let count = 0
    for (const [channel, input] of [
      ['prReview.start', { ...pull, head: HEAD, files: [] }],
      ['prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: 'b10b5a' }],
      ['prReview.discard', pull],
    ] as const) {
      ok(await s.call(channel, input))
      count += 1
      expect(windows.map((window) => window.got), channel).toEqual([[], Array.from({ length: count }, () => told)])
    }
    mkdirSync(dirname(s.file), { recursive: true })
    const submitting: ReviewDraft = { schema: 1, repo: API, pr: PR, startedOn: HEAD, payload: { event: 'COMMENT', body: 'Fine.', comments: [] }, anchors: [], viewed: {}, state: 'submitting', submittingAt: new Date().toISOString() }
    writeFileSync(s.file, JSON.stringify(submitting))
    expect((await s.call('prReview.discard', pull)).ok).toBe(false)
    expect(windows[1]!.got).toHaveLength(count)
  })

  it("the app's own handlers tell the other windows too (worfy-polish 493)", async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-pr-review-app-')))
    temps.push(base)
    // What the app adds to the drafts: its quit, the Project's root and the folder bin/profile names.
    vi.resetModules()
    vi.doMock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined } }))
    vi.doMock('../../src/main/projects/store', () => ({ projectStore: () => ({ get: () => ({ path: base }) }) }))
    vi.doMock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve({}) }))
    vi.doMock('../../src/main/workflow/profile', async (original) => ({ ...(await original<object>()), readProfileFolder: () => Promise.resolve({ dir: join(base, 'profile'), reason: null }) }))
    try {
      const { default: app } = await import('../../src/main/ipc/pr-review')
      const call = (channel: string, input: unknown) => app.find((each) => each.channel.name === channel)!.handle(input as never, { event: { sender: windows[0] } } as never)
      const told = ['worfy:prReview.changed', pull]
      await call('prReview.saveComment', save(12, 'Why three tries?'))
      expect(windows.map((window) => window.got)).toEqual([[], [told]])
      await call('prReview.deleteComment', { ...pull, ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' } })
      expect(windows.map((window) => window.got)).toEqual([[], [told, told]])
      ;(await import('../../src/main/ipc/pr-review')).sharedPrReviewDrafts().flushSync()
    } finally {
      for (const module of ['electron', '../../src/main/projects/store', '../../src/main/harness/script-env', '../../src/main/workflow/profile']) vi.doUnmock(module)
      vi.resetModules()
    }
  })

  it('a change, Viewed and a delete land in the file; a delete of a comment that is not there is refused', async () => {
    // A clock that never moves would hold every write after the first; this one is moved by hand.
    let now = 0
    const t = await setup({ now: () => now })
    for (const [channel, input] of [
      ['prReview.saveComment', save(12, 'Why three tries?')],
      ['prReview.saveComment', { ...save(12, 'Why not two?'), ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' } }],
      ['prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: 'b10b5a' }],
      ['prReview.saveComment', save(30, 'And here.')],
      ['prReview.deleteComment', { ...pull, ref: { index: 1, path: 'src/upload.ts', line: 30, side: 'RIGHT', body: 'And here.' } }],
    ] as const) {
      now += WRITE_INTERVAL_MS
      ok(await t.call(channel, input))
    }
    expect(t.onDisk()).toMatchObject({ payload: { comments: [comment(12, 'Why not two?')] }, anchors: [{ text: 'line 12', by: 'person' }], viewed: { 'src/upload.ts': 'b10b5a' } })
    expect(t.writes).toHaveLength(5)
    expect(await t.call('prReview.deleteComment', { ...pull, ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Gone.' } })).toEqual({
      ok: false,
      error: 'prReview.deleteComment failed: The comment changed meanwhile (an Agent review writes the draft): look at it again',
    })
  })
})

describe('Start review: the files Viewed on github.com, read once and only read', () => {
  const FILES = [
    { path: 'src/upload.ts', blob: 'b10b5a' },
    { path: 'src/old.ts', blob: 'b20b5a' },
    { path: 'README.md', blob: 'b30b5a' },
  ]
  const start = { ...pull, head: HEAD, files: FILES }

  /** The stand-in with the PR whose files the account marked on github.com: one Viewed, one Viewed before a change since, one not. */
  function world(): GhWorld {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-pr-review-gh-')))
    temps.push(dir)
    const made = ghWorld(join(dir, 'gh'), { accounts: [] })
    writeFileSync(join(made.dir, 'graphql.json'), JSON.stringify({ viewer: 'dev-me', pulls: [{ repo: API, number: PR, updatedAt: '2026-11-20T10:00:00Z', headRefOid: HEAD, viewed: { 'src/upload.ts': 'VIEWED', 'src/old.ts': 'DISMISSED', 'README.md': 'UNVIEWED' } }] }))
    return made
  }

  /** No call of the stand-in writes: no method but GET, no field of a REST call, no GraphQL mutation. */
  const readsOnly = (calls: string[][]): void => {
    for (const args of calls) {
      expect(args.slice(0, 2)).toEqual(['api', 'graphql'])
      expect(args.some((arg) => /^(?:--method|-X)/u.test(arg))).toBe(false)
      expect(args.some((arg) => /\bmutation\b/u.test(arg))).toBe(false)
    }
  }

  it('a PR without a draft: one GraphQL read; the draft starts on the head with the files marked VIEWED at their blob', async () => {
    const gh = world()
    const s = await setup({}, gh)
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.start', start))
    expect(s.onDisk()).toEqual({ schema: 1, repo: API, pr: PR, startedOn: HEAD, payload: { body: '', comments: [] }, anchors: [], viewed: { 'src/upload.ts': 'b10b5a' }, state: 'draft' })
    expect(answer).toEqual({ repo: API, pr: PR, draft: s.onDisk(), problem: null })
    expect(gh.calls()).toHaveLength(1)
    expect(gh.calls()[0]!.join(' ')).toContain('viewerViewedState')
    readsOnly(gh.calls())
  })

  it('once: a second Start review, and two at once, read GitHub no more; the marks of the person stay', async () => {
    const gh = world()
    const s = await setup({}, gh)
    await Promise.all([s.call('prReview.start', start), s.call('prReview.start', start)])
    ok(await s.call('prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: null }))
    const again = ok(await s.call<PrReviewDraftAnswer>('prReview.start', start))
    expect(again.draft?.viewed).toEqual({})
    expect(gh.calls()).toHaveLength(1)
    readsOnly(gh.calls())
  })

  it('a PR with a draft already (a comment, an Agent review): nothing is read, the draft stays as it is', async () => {
    const gh = world()
    const s = await setup({}, gh)
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    const before = readFileSync(s.file, 'utf8')
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...start, head: 'ffeeddccbbaa' }))
    expect(answer.draft?.startedOn).toBe(HEAD)
    expect(gh.calls()).toEqual([])
    expect(readFileSync(s.file, 'utf8')).toBe(before)
  })

  it('the comments of Review mode (worfy-pr-review ticket 10) — new, on a range, changed, an agent\'s made the person\'s, moved, deleted — and Discard: no call to GitHub at all', async () => {
    const gh = world()
    const s = await setup({}, gh)
    ok(await s.call('prReview.start', start))
    const read = gh.calls().length
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    ok(await s.call('prReview.saveComment', { ...pull, head: HEAD, comment: { path: 'src/upload.ts', line: 14, side: 'RIGHT', start_line: 13, start_side: 'RIGHT', body: '```suggestion\nconst TRIES = 2\nconst WAIT = 100\n```' }, anchor: 'line 13\nline 14' }))
    ok(await s.call('prReview.saveComment', { ...save(12, 'Why not two?'), ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why three tries?' } }))
    ok(await s.call('prReview.saveComment', { ...save(30, 'Why not two?'), ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why not two?' } }))
    const left = ok(await s.call<PrReviewDraftAnswer>('prReview.deleteComment', { ...pull, ref: { index: 1, path: 'src/upload.ts', line: 14, side: 'RIGHT', start_line: 13, body: '```suggestion\nconst TRIES = 2\nconst WAIT = 100\n```' } }))
    expect(left.draft?.payload.comments).toEqual([{ path: 'src/upload.ts', line: 30, side: 'RIGHT', body: 'Why not two?' }])
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.discard', pull)).draft).toBeNull()
    expect(s.onDisk()).toBeNull()
    expect(gh.calls()).toHaveLength(read)
    readsOnly(gh.calls())
  })

  describe('`restart`: a draft with nothing in it starts again on a later head (worfy-polish 327)', () => {
    const LATER = 'ffeeddccbbaa'
    const again = { ...start, head: LATER, restart: true }

    it('nothing is read of GitHub again; the marks Viewed stay', async () => {
      const gh = world()
      const s = await setup({}, gh)
      ok(await s.call('prReview.start', start))
      const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.start', again))
      expect(answer.draft).toEqual({ schema: 1, repo: API, pr: PR, startedOn: LATER, payload: { body: '', comments: [] }, anchors: [], viewed: { 'src/upload.ts': 'b10b5a' }, state: 'draft' })
      expect(s.onDisk()).toEqual(answer.draft)
      expect(gh.calls()).toHaveLength(1)
    })

    it('a window that has not read the new head yet does not take it back to a commit it left; after a Discard any head starts it', async () => {
      const s = await setup()
      ok(await s.call('prReview.start', start))
      ok(await s.call('prReview.start', again))
      const stale = ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...start, restart: true }))
      expect(stale.draft?.startedOn).toBe(LATER)
      expect(s.onDisk()?.startedOn).toBe(LATER)
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...again, head: '0123456789ab' })).draft?.startedOn).toBe('0123456789ab')
      // The author took the push back: Discard is the way on, and forgets the commits left.
      ok(await s.call('prReview.discard', pull))
      ok(await s.call('prReview.start', again))
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...start, restart: true })).draft?.startedOn).toBe(HEAD)
    })

    it('not without `restart`, and not when the draft is on that head already (a short sha of it too)', async () => {
      const s = await setup()
      ok(await s.call('prReview.start', start))
      const before = s.writes.length
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...start, head: LATER })).draft?.startedOn).toBe(HEAD)
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...start, head: `${HEAD}00aa`, restart: true })).draft?.startedOn).toBe(HEAD)
      expect(s.writes).toHaveLength(before)
    })

    it.each<[string, Partial<ReviewDraft>]>([
      ['a comment', { payload: { body: '', comments: [{ path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'Why?' }] }, anchors: [{ text: 'line 12', by: 'person' }] }],
      ['a summary', { payload: { body: 'Mine.', comments: [] } }],
      ['an Agent review', { agent: { sessionId: 's-1', state: 'writing' } }],
      ['a Submit that may be on GitHub', { state: 'submitting' }],
      ['a Submit GitHub did not confirm', { error: `${UNCONFIRMED}: gh timed out` }],
      ['a review submitted', { state: 'submitted' }],
    ])('a draft with %s stays as it is, on its commit', async (_name, over) => {
      const s = await setup()
      ok(await s.call('prReview.start', start))
      writeFileSync(s.file, JSON.stringify({ ...s.onDisk(), ...over }))
      const before = readFileSync(s.file, 'utf8')
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', again)).draft?.startedOn).toBe(HEAD)
      expect(readFileSync(s.file, 'utf8')).toBe(before)
    })

    it('an agent that wrote the file between the look and the write keeps its draft: the draft stays on its commit', async () => {
      const s = await setup()
      ok(await s.call('prReview.start', start))
      const look = s.drafts.draft.bind(s.drafts)
      vi.spyOn(s.drafts, 'draft').mockImplementationOnce(async (...args) => {
        const seen = await look(...args)
        writeFileSync(s.file, JSON.stringify({ ...s.onDisk(), agent: { sessionId: 's-1', state: 'writing' } }))
        return seen
      })
      const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.start', again))
      expect(answer.draft).toMatchObject({ startedOn: HEAD, agent: { state: 'writing' } })
      expect(s.onDisk()).toMatchObject({ startedOn: HEAD, agent: { state: 'writing' } })
    })

    it('a comment saved at the same moment is not lost: whichever comes first, the draft holds it on the lines of its commit', async () => {
      const s = await setup()
      ok(await s.call('prReview.start', start))
      const [saved, restarted] = await Promise.all([s.call<PrReviewDraftAnswer>('prReview.saveComment', save(12, 'Why three tries?')), s.call<PrReviewDraftAnswer>('prReview.start', again)])
      const now = ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft
      expect(restarted.ok).toBe(true)
      expect([now?.startedOn, now?.payload.comments.length]).toEqual(saved.ok ? [HEAD, 1] : [LATER, 0])
    })
  })

  it('a comment on the lines of another commit than the draft is on is refused: its line there is another one', async () => {
    const s = await setup()
    ok(await s.call('prReview.start', start))
    expect(await s.call('prReview.saveComment', { ...save(12, 'Why three tries?'), head: 'ffeeddccbbaa' })).toEqual({
      ok: false,
      error: 'prReview.saveComment failed: The review draft is on a1b2c3d now, not on ffeeddc whose lines this comment is on: copy its text and write it on the lines of the review',
    })
    expect(s.onDisk()?.payload.comments).toEqual([])
  })

  it('GitHub does not answer: the draft starts without marks, and the read is not tried again', async () => {
    const gh = world()
    writeFileSync(join(gh.dir, 'offline'), '')
    const s = await setup({}, gh)
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.start', start))
    expect(answer.draft).toMatchObject({ startedOn: HEAD, viewed: {} })
    ok(await s.call('prReview.start', start))
    expect(gh.calls()).toHaveLength(1)
  })

  it('without a reader of GitHub (a test build): the draft starts without marks', async () => {
    const s = await setup()
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.start', start)).draft).toMatchObject({ startedOn: HEAD, viewed: {} })
  })
})

describe('a write goes through a temporary file and a rename', () => {
  it('a write broken half way leaves the file as it was, no temporary file behind; the change is taken, told as not written yet, and written once', async () => {
    let broken = false
    let now = 0
    const s = await setup({
      now: () => now,
      writeFile: async (file, text) => {
        if (!broken) return writeFile(file, text)
        // Half the text, then the process "dies" mid-write.
        await writeFile(file, text.slice(0, Math.floor(text.length / 2)))
        throw new Error('the disk went away')
      },
    })
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    const before = readFileSync(s.file, 'utf8')
    broken = true
    now += WRITE_INTERVAL_MS
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(30, 'And here.')))
    expect(answer.draft?.payload.comments.map((each) => each.body)).toEqual(['Why three tries?', 'And here.'])
    expect(answer.problem).toBe('The review draft is not written yet: the disk went away. worfy tries again every 5 s, and when it quits')
    expect(readFileSync(s.file, 'utf8')).toBe(before)
    expect(readdirSync(dirname(s.file))).toEqual(['demo-org-api-118.json'])
    // The view has the comment once, and is told so on every look; the next write saves it once.
    const look = ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull))
    expect(look.draft?.payload.comments).toHaveLength(2)
    expect(look.problem).toBe(answer.problem)
    broken = false
    now += WRITE_INTERVAL_MS
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: 'b10b5a' })).problem).toBeNull()
    expect(s.onDisk()?.payload.comments.map((each) => each.body)).toEqual(['Why three tries?', 'And here.'])
  })

  describe('a write that failed is tried again by itself (worfy-polish 354)', () => {
    const RETRY = 40
    /** A disk that is full until told otherwise, each try with its time. */
    async function onFullDisk(over: Partial<PrReviewDraftsOptions> = {}) {
      const disk = { full: false, tries: [] as number[], warned: [] as string[] }
      const s = await setup({
        retryMs: RETRY,
        warn: (message) => void disk.warned.push(message),
        writeFile: async (file, text) => {
          disk.tries.push(performance.now())
          if (disk.full) throw refusal('ENOSPC', 'no space left on device', 'open', file)
          await writeFile(file, text)
        },
        ...over,
      })
      return { s, disk }
    }
    const bodies = (draft: ReviewDraft | null | undefined) => draft?.payload.comments.map((each) => each.body)

    it('with a pause between the tries, until the file has it; the answers say so till then, the log once', { timeout: ms(20_000) }, async () => {
      const { s, disk } = await onFullDisk()
      disk.full = true
      const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(12, 'First.')))
      expect(answer.problem).toBe('The review draft is not written yet: ENOSPC: no space left on device. worfy tries again every 0.04 s, and when it quits')
      await vi.waitFor(() => expect(disk.tries.length).toBeGreaterThanOrEqual(4), { timeout: ms(5_000) })
      // A timer of node may fire a millisecond early.
      for (const [at, time] of disk.tries.entries()) if (at > 0) expect(time - disk.tries[at - 1]!).toBeGreaterThanOrEqual(RETRY - 2)
      expect(disk.warned).toHaveLength(1)
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull))).toMatchObject({ problem: answer.problem })
      disk.full = false
      await vi.waitFor(() => expect(bodies(s.onDisk())).toEqual(['First.']), { timeout: ms(5_000) })
      await vi.waitFor(async () => expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).problem).toBeNull(), { timeout: ms(5_000) })
      const tries = disk.tries.length
      await new Promise((done) => setTimeout(done, RETRY * 3))
      expect(disk.tries).toHaveLength(tries)
      expect(readdirSync(dirname(s.file))).toEqual(['demo-org-api-118.json'])
    })

    it('so is a write whose own time had come, and what waited beside a mark that was taken back', { timeout: ms(20_000) }, async () => {
      const { s, disk } = await onFullDisk()
      ok(await s.call('prReview.saveComment', save(12, 'First.')))
      disk.full = true
      // Taken for the write after the interval; that one fails with nobody asking.
      expect(ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(30, 'Second.'))).problem).toBeNull()
      await vi.waitFor(() => expect(disk.tries.length).toBeGreaterThanOrEqual(3), { timeout: ms(5_000) })
      const marked = await s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, state: 'submitting' }), { orDrop: true })
      expect(marked).toMatchObject({ draft: { state: 'draft' }, problem: 'The review draft could not be written: ENOSPC: no space left on device' })
      disk.full = false
      await vi.waitFor(() => expect(bodies(s.onDisk())).toEqual(['First.', 'Second.']), { timeout: ms(5_000) })
      expect(s.onDisk()?.state).toBe('draft')
    })

    it('a lock the full disk took no text into is removed: the next look, the next try and the quit do not wait for it', { timeout: ms(60_000) }, async () => {
      await withLockDisk(async (disk) => {
        const warned: string[] = []
        const s = await setup({ retryMs: RETRY, warn: (message) => void warned.push(message) })
        disk.lock = 'full'
        const from = performance.now()
        const problem = 'The review draft is not written yet: ENOSPC: no space left on device. worfy tries again every 0.04 s, and when it quits'
        expect(ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(12, 'First.'))).problem).toBe(problem)
        expect(readdirSync(dirname(s.file))).toEqual([])
        expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).problem).toBe(problem)
        await vi.waitFor(() => expect(disk.tries).toBeGreaterThanOrEqual(4), { timeout: ms(5_000) })
        s.drafts.flushSync()
        // The lock goes stale after 10 s: nobody waited for that.
        expect(performance.now() - from).toBeLessThan(LOCK_STALE_MS)
        expect(readdirSync(dirname(s.file))).toEqual([])
        expect(warned).toEqual([`[pr-review] ${s.file} was not written: ENOSPC: no space left on device`, `[pr-review] ${s.file} was not written at quit: ENOSPC: no space left on device; 1 change waiting for it is lost`])
      })
    })

    it.each<['EACCES' | 'EPERM']>([['EACCES'], ['EPERM']])('a folder that takes no file (%s, no lock there): told as it is after REFUSED_MS, not as a lock of another writer', { timeout: ms(60_000) }, async (code) => {
      await withLockDisk(async (disk) => {
        const s = await setup()
        ok(await s.call('prReview.saveComment', save(12, 'First.')))
        disk.lock = code
        const from = performance.now()
        const answer = await s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, viewed: { a: 'b10b' } }))
        expect(answer.problem).toBe(`The review draft is not written yet: ${code}: refused by the test. worfy tries again every 5 s, and when it quits`)
        s.drafts.flushSync()
        expect(performance.now() - from).toBeLessThan(LOCK_STALE_MS)
      })
    })

    // worfy-polish ticket 378: five refusals in a row, 20 to 50 ms, ended the write.
    it('a folder refused for a moment (an antivirus, an indexer): waited out for REFUSED_MS, by the clock and not by the tries', { timeout: ms(60_000) }, async () => {
      await withLockDisk(async (disk) => {
        const s = await setup()
        ok(await s.call('prReview.saveComment', save(12, 'First.')))
        const from = Date.now()
        const clock = vi.spyOn(Date, 'now').mockReturnValue(from)
        try {
          const tried = async (more: number): Promise<void> => {
            const at = disk.tries
            await vi.waitFor(() => expect(disk.tries).toBeGreaterThan(at + more), { timeout: ms(5_000) })
          }
          const viewed = (blob: string) => s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, viewed: { a: blob } }))
          disk.lock = 'EPERM'
          const change = viewed('b10b')
          await tried(12)
          clock.mockReturnValue(from + REFUSED_MS - 1)
          await tried(12)
          disk.lock = null
          expect((await change).problem).toBeNull()
          expect(s.onDisk()?.viewed).toEqual({ a: 'b10b' })

          // Another change counts from its own first refusal, and a second of them is the folder's.
          disk.lock = 'EPERM'
          const late = viewed('b10c')
          await tried(1)
          clock.mockReturnValue(from + 2 * REFUSED_MS - 1)
          expect((await late).problem).toContain('EPERM: refused by the test')
        } finally {
          clock.mockRestore()
        }
      })
    })

    it('a refusal while the lock of another writer is there, or as it goes (Windows), is waited out', { timeout: ms(60_000) }, async () => {
      await withLockDisk(async (disk) => {
        const s = await setup()
        ok(await s.call('prReview.saveComment', save(12, 'First.')))
        const lock = `${s.file}.lock`
        disk.lock = 'EPERM'
        disk.tries = 0
        const from = Date.now()
        const clock = vi.spyOn(Date, 'now').mockReturnValue(from)
        try {
          const change = s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, viewed: { a: 'b10b' } }))
          // Refused with no lock there, then with one there for longer than a folder's refusal gets: the count is over. The
          // lock goes, one more is refused, a count of its own, and the next is taken.
          const tried = async (): Promise<void> => {
            const at = disk.tries
            await vi.waitFor(() => expect(disk.tries).toBeGreaterThan(at + 2), { timeout: ms(5_000) })
          }
          await tried()
          await writeFile(lock, '1\n')
          await tried()
          clock.mockReturnValue(from + 2 * REFUSED_MS)
          await tried()
          await rm(lock)
          const at = disk.tries
          while (disk.tries === at) await new Promise((done) => setImmediate(done))
          disk.lock = null
          expect((await change).problem).toBeNull()
          expect(s.onDisk()?.viewed).toEqual({ a: 'b10b' })
        } finally {
          clock.mockRestore()
        }
      })
    })

    it('at quit the folder that refuses gets REFUSED_MS once for all the drafts that wait, not for each', async () => {
      await withLockDisk(async (disk) => {
        const warned: string[] = []
        // The clock of the drafts stands: the second change of each waits for the quit.
        const s = await setup({ now: () => 0, warn: (message) => void warned.push(message) })
        const prs = [1, 2, 3]
        for (const number of prs) for (const line of [12, 30]) ok(await s.call('prReview.saveComment', { ...save(line, 'Mine.'), number }))
        disk.lock = 'EPERM'
        disk.tries = 0
        const from = Date.now()
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => from + disk.tries * 50)
        try {
          s.drafts.flushSync()
        } finally {
          clock.mockRestore()
        }
        // 21 tries of 50 ms for the first, one for each of the others: another folder may still take its draft.
        expect(disk.tries).toBe(REFUSED_MS / 50 + 1 + 2)
        expect(warned).toHaveLength(prs.length)
        for (const line of warned) expect(line).toContain('was not written at quit: EPERM')
      })
    })

    // The system refuses the read itself: a mode keeps nobody out on Windows, nor root anywhere.
    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a draft the quit cannot read is not taken for none: it stays as it was, and the log says what was not written (worfy-polish ticket 521)', async () => {
      const warned: string[] = []
      // The clock of the drafts stands: the second comment waits for the quit.
      const s = await setup({ now: () => 0, warn: (message) => void warned.push(message) })
      for (const [line, text] of [[12, 'First.'], [30, 'Second.']] as const) ok(await s.call('prReview.saveComment', save(line, text)))
      expect(bodies(s.onDisk())).toEqual(['First.'])
      chmodSync(s.file, 0o000)
      try {
        s.drafts.flushSync()
      } finally {
        chmodSync(s.file, 0o600)
      }
      expect(bodies(s.onDisk())).toEqual(['First.'])
      expect(warned).toEqual([`[pr-review] ${s.file} was not written at quit: EACCES: permission denied; 1 change waiting for it is lost`])
    })

    it('a draft the quit wrote is not called lost when only its lock could not be removed', async () => {
      const warned: string[] = []
      const s = await setup({ now: () => 0, warn: (message) => void warned.push(message) })
      for (const [line, text] of [[12, 'First.'], [30, 'Second.']] as const) ok(await s.call('prReview.saveComment', save(line, text)))
      // A lock another program holds: the removal of the file is refused.
      removal.refused = `${s.file}.lock`
      try {
        s.drafts.flushSync()
      } finally {
        removal.refused = null
      }
      expect(bodies(s.onDisk())).toEqual(['First.', 'Second.'])
      expect(warned).toEqual([expect.stringContaining('was written at quit, but its lock could not be removed: EBUSY')])
    })

    // worfy-polish ticket 611.
    it('a draft another program holds for a moment is written by the quit, which waits for all the drafts no longer than for one', async () => {
      const warned: string[] = []
      const s = await setup({ now: () => 0, warn: (message) => void warned.push(message) })
      const prs = [1, 2, 3]
      for (const number of prs) for (const [line, text] of [[12, 'First.'], [30, 'Second.']] as const) ok(await s.call('prReview.saveComment', { ...save(line, text), number }))
      const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
      // The first fails all its tries, the second is free at its third.
      busy.refusals = MOVE_RETRIES + 1 + 2
      try {
        s.drafts.flushSync()
        expect(wait).toHaveBeenCalledTimes(MOVE_RETRIES)
      } finally {
        busy.refusals = 0
        wait.mockRestore()
      }
      const written = prs.map((number) => bodies(JSON.parse(readFileSync(reviewDraftFilePath(s.profileDir, API, number), 'utf8')) as ReviewDraft))
      expect(written).toEqual([['First.'], ['First.', 'Second.'], ['First.', 'Second.']])
      expect(warned).toEqual([expect.stringContaining('was not written at quit: EPERM')])
      // Nothing half written stays beside them.
      expect(readdirSync(dirname(s.file)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    })

    it('temporary files another program holds hold the quit no longer than one draft does', async () => {
      const warned: string[] = []
      const s = await setup({ now: () => 0, warn: (message) => void warned.push(message) })
      for (const number of [1, 2]) for (const [line, text] of [[12, 'First.'], [30, 'Second.']] as const) ok(await s.call('prReview.saveComment', { ...save(line, text), number }))
      const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
      busy.refusals = 2 * (MOVE_RETRIES + 1)
      removal.temporaries = true
      try {
        s.drafts.flushSync()
        expect(wait).toHaveBeenCalledTimes(MOVE_RETRIES)
      } finally {
        removal.temporaries = false
        busy.refusals = 0
        wait.mockRestore()
      }
      expect(warned).toHaveLength(2)
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('one refused for a moment is waited out by the quit, and has every comment', async () => {
      const s = await setup({ now: () => 0 })
      for (const [line, text] of [[12, 'First.'], [30, 'Second.']] as const) ok(await s.call('prReview.saveComment', save(line, text)))
      chmodSync(s.file, 0o000)
      // The first pause between two tries is when the other program lets the file go.
      const wait = vi.spyOn(Atomics, 'wait').mockImplementation(() => (chmodSync(s.file, 0o600), 'timed-out'))
      try {
        s.drafts.flushSync()
        expect(wait).toHaveBeenCalledTimes(1)
      } finally {
        wait.mockRestore()
      }
      expect(bodies(s.onDisk())).toEqual(['First.', 'Second.'])
    })

    it('the mark `writing` of an Agent review that could not be written does not wait: the draft is as it was; `stopped` waits', { timeout: ms(20_000) }, async () => {
      const { s, disk } = await onFullDisk()
      disk.full = true
      const agent = (state: 'writing' | 'stopped') => s.drafts.setAgent(s.profileDir, API, PR, { head: HEAD, agent: { sessionId: 's-1', state } })
      expect(await agent('writing')).toEqual({ repo: API, pr: PR, draft: null, problem: 'The review draft could not be written: ENOSPC: no space left on device' })
      const tries = disk.tries.length
      await new Promise((done) => setTimeout(done, RETRY * 3))
      expect(disk.tries).toHaveLength(tries)
      disk.full = false
      expect((await agent('writing')).problem).toBeNull()
      disk.full = true
      expect((await agent('stopped')).problem).toContain('not written yet')
      disk.full = false
      await vi.waitFor(() => expect(s.onDisk()?.agent?.state).toBe('stopped'), { timeout: ms(5_000) })
    })

    it('a change meanwhile does not wait for the long pause: it goes at its own time', { timeout: ms(20_000) }, async () => {
      const { s, disk } = await onFullDisk({ retryMs: 60_000 })
      ok(await s.call('prReview.saveComment', save(12, 'First.')))
      disk.full = true
      expect((await s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, viewed: { a: 'b10b' } }))).problem).not.toBeNull()
      disk.full = false
      ok(await s.call('prReview.saveComment', save(30, 'Second.')))
      await vi.waitFor(() => expect(bodies(s.onDisk())).toEqual(['First.', 'Second.']), { timeout: ms(10_000) })
    })

    it('Discard ends the tries, and so does the quit: with a write running too, no timer and no write after it', { timeout: ms(20_000) }, async () => {
      const one = await onFullDisk()
      ok(await one.s.call('prReview.saveComment', save(12, 'First.')))
      one.disk.full = true
      expect((await one.s.drafts.changeNow(one.s.profileDir, API, PR, (draft) => ({ ...draft!, viewed: { a: 'b10b' } }))).problem).not.toBeNull()
      expect(ok(await one.s.call<PrReviewDraftAnswer>('prReview.discard', pull)).draft).toBeNull()
      const afterDiscard = one.disk.tries.length

      const two = await onFullDisk()
      two.disk.full = true
      ok(await two.s.call('prReview.saveComment', save(12, 'First.')))
      two.s.drafts.flushSync()
      // The quit writes by itself, past the stand-in disk.
      expect(bodies(two.s.onDisk())).toEqual(['First.'])
      const afterQuit = two.disk.tries.length

      let fail = (): void => undefined
      const three = await onFullDisk({ writeFile: () => new Promise((_, reject) => (fail = () => reject(new Error('ENOSPC')))) })
      const running = three.s.call<PrReviewDraftAnswer>('prReview.saveComment', save(12, 'First.'))
      await vi.waitFor(() => expect(readdirSync(dirname(three.s.file)).some((name) => name.endsWith('.lock'))).toBe(true), { timeout: ms(5_000) })
      const late = three.s.call<PrReviewDraftAnswer>('prReview.saveComment', save(30, 'Late.'))
      three.s.drafts.flushSync()
      const set = vi.spyOn(globalThis, 'setTimeout')
      try {
        fail()
        // The quit has written it: not told, not logged as unwritten.
        expect(ok(await running).problem).toBeNull()
        expect(three.disk.warned).toEqual([])
        await vi.waitFor(() => expect(readdirSync(dirname(three.s.file)).some((name) => name.endsWith('.lock'))).toBe(true), { timeout: ms(5_000) })
        fail()
        await late
        expect(set.mock.calls.filter(([, wait]) => wait === RETRY)).toEqual([])
      } finally {
        set.mockRestore()
      }
      await new Promise((done) => setTimeout(done, RETRY * 3))
      expect(one.disk.tries).toHaveLength(afterDiscard)
      expect(existsSync(one.s.file)).toBe(false)
      expect(two.disk.tries).toHaveLength(afterQuit)
    })
  })

  it('a change of `orDrop` that could not be written does not wait: the draft is as it was, what waited before it is still written', async () => {
    let full = false
    let now = 0
    const s = await setup({
      now: () => now,
      writeFile: async (file, text) => {
        if (full) throw new Error('ENOSPC: no space left on device')
        await writeFile(file, text)
      },
    })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    // Waits for its write: the interval is not over.
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    full = true
    const mark = (draft: ReviewDraft | null): ReviewDraft => ({ ...draft!, state: 'submitting', payload: { body: '', comments: [] }, anchors: [] })
    const answer = await s.drafts.changeNow(s.profileDir, API, PR, mark, { orDrop: true })
    expect(answer.problem).toBe('The review draft could not be written: ENOSPC: no space left on device')
    expect(answer.draft).toMatchObject({ state: 'draft', payload: { comments: [comment(12, 'First.'), comment(30, 'Second.')] } })
    full = false
    now += WRITE_INTERVAL_MS
    await s.drafts.flush()
    expect(s.onDisk()).toMatchObject({ state: 'draft', payload: { comments: [comment(12, 'First.'), comment(30, 'Second.')] } })
    // With nothing else waiting, nothing is left to write.
    full = true
    expect((await s.drafts.changeNow(s.profileDir, API, PR, mark, { orDrop: true })).problem).not.toBeNull()
    const writes = s.writes.length
    full = false
    now += WRITE_INTERVAL_MS
    await s.drafts.flush()
    expect(s.writes).toHaveLength(writes)
    expect(s.onDisk()?.state).toBe('draft')
  })

  it('a change that is in the file is written, also when the clean-up after it fails: neither taken back nor told as not written', async () => {
    let broken = false
    const s = await setup({
      removeTemp: async (file) => {
        if (broken) throw new Error('EPERM: the temporary file is held')
        await rm(file, { force: true })
      },
    })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    broken = true
    const answer = await s.drafts.changeNow(s.profileDir, API, PR, (draft) => ({ ...draft!, state: 'submitting' }), { orDrop: true })
    expect(answer).toMatchObject({ draft: { state: 'submitting' }, problem: null })
    expect(s.onDisk()?.state).toBe('submitting')
  })

  it('removeIf looks at the draft with what waits, and takes that away with it: nothing brings the draft back (worfy-polish 372)', async () => {
    let now = 0
    const s = await setup({ now: () => now })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    expect(s.onDisk()?.payload.comments).toHaveLength(1)
    expect(await s.drafts.removeIf(s.profileDir, API, PR, (draft) => draft.payload.comments.length === 1)).toBe(false)
    expect(await s.drafts.removeIf(s.profileDir, API, PR, (draft) => draft.payload.comments.length === 2)).toBe(true)
    now += WRITE_INTERVAL_MS
    await s.drafts.flush()
    expect(s.onDisk()).toBeNull()
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft).toBeNull()
  })

  it('the changes waiting are kept when the file cannot be read at the time of the write, and written once it can', async () => {
    let now = 0
    const s = await setup({ now: () => now })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    const good = readFileSync(s.file, 'utf8')
    // Another writer leaves the file half written for a moment.
    writeFileSync(s.file, good.slice(0, 20))
    now += WRITE_INTERVAL_MS
    await expect(s.drafts.flush()).rejects.toThrow(/not JSON/u)
    writeFileSync(s.file, good)
    await s.drafts.flush()
    expect(s.onDisk()?.payload.comments.map((each) => each.body)).toEqual(['First.', 'Second.'])
  })

  // worfy-polish ticket 378: the parser quotes what it stopped at.
  it('a file that is not JSON: the reason has none of its text, in the log and in the answer', async () => {
    const warned: string[] = []
    let now = 0
    const s = await setup({ now: () => now, warn: (message) => void warned.push(message) })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    const good = readFileSync(s.file, 'utf8')
    writeFileSync(s.file, 'Private words of a comment')
    now += WRITE_INTERVAL_MS
    await expect(s.drafts.flush()).rejects.toThrow('is not JSON (26 characters)')
    const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull))
    // The look at the Project's drafts reads the file for its age too.
    await s.drafts.list(s.profileDir)
    expect(answer.problem).toBe(`The review draft ${s.file} is not JSON (26 characters)`)
    expect(warned).toHaveLength(2)
    for (const line of warned) expect(line).toContain('is not JSON (26 characters)')
    expect([...warned, answer.problem].join('\n')).not.toMatch(/Private|words/u)
    writeFileSync(s.file, good)
    await s.drafts.flush()
    expect(s.onDisk()?.payload.comments.map((each) => each.body)).toEqual(['First.', 'Second.'])
  })

  it('a write keeps what another writer put into the file meanwhile and fields this version does not know', async () => {
    let now = 0
    const s = await setup({ now: () => now })
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    // An Agent review adds a comment and a field of its own, by a rename as bin/pr-review-draft will.
    const agent = { ...s.onDisk()!, later: { kept: true } }
    agent.payload.comments.push(comment(40, 'From the agent.') as ReviewDraft['payload']['comments'][number])
    agent.anchors.push({ text: 'line 40', by: 'agent' })
    writeFileSync(`${s.file}.agent`, JSON.stringify(agent))
    renameSync(`${s.file}.agent`, s.file)
    now += WRITE_INTERVAL_MS
    ok(await s.call('prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: 'b10b5a' }))
    expect(s.onDisk()).toMatchObject({ later: { kept: true }, anchors: [{ by: 'person' }, { by: 'agent' }], viewed: { 'src/upload.ts': 'b10b5a' } })
  })
})

describe('at most one write in 500 ms', () => {
  it('a burst of five changes: one write now, one after the interval with the rest; every answer shows them all', async () => {
    const s = await setup()
    const started = Date.now()
    for (let i = 1; i <= 5; i++) {
      const answer = ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', save(i * 10, `Comment ${i}.`)))
      expect(answer.draft?.payload.comments).toHaveLength(i)
    }
    // Only the first is in the file while the interval runs (the loop is far shorter than 500 ms on any runner; if not, the check below still holds).
    if (Date.now() - started < WRITE_INTERVAL_MS) expect(s.onDisk()?.payload.comments).toHaveLength(1)
    await vi.waitFor(() => expect(s.onDisk()?.payload.comments).toHaveLength(5), { timeout: ms(5_000), interval: 50 })
    expect(s.writes.length).toBeLessThanOrEqual(2)
    for (let i = 1; i < s.writes.length; i++) expect(s.writes[i]! - s.writes[i - 1]!).toBeGreaterThanOrEqual(WRITE_INTERVAL_MS)
  })

  it('a quit between the rename and the removal of the temporary file writes nothing twice', async () => {
    let now = 0
    let quitting = false
    const holder: { drafts?: PrReviewDrafts } = {}
    const s = await setup({
      now: () => now,
      removeTemp: async (path) => {
        // worfy quits (will-quit) while the write still removes its temporary file.
        if (quitting) holder.drafts!.flushSync()
        await rm(path, { force: true })
      },
    })
    holder.drafts = s.drafts
    ok(await s.call('prReview.saveComment', save(12, 'A.')))
    quitting = true
    now += WRITE_INTERVAL_MS
    ok(await s.call('prReview.saveComment', save(30, 'B.')))
    expect(s.onDisk()?.payload.comments.map((each) => each.body)).toEqual(['A.', 'B.'])
  })

  it('what waits is written at quit, synchronously', async () => {
    const now = 0
    const s = await setup({ now: () => now })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    expect(s.onDisk()?.payload.comments).toHaveLength(1)
    s.drafts.flushSync()
    expect(s.onDisk()?.payload.comments).toHaveLength(2)
    expect(readdirSync(dirname(s.file))).toEqual(['demo-org-api-118.json'])
  })
})

describe('Discard', () => {
  it('removes the file and the changes waiting for it: nothing comes back after the interval', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.discard', pull))).toEqual({ repo: API, pr: PR, draft: null, problem: null })
    expect(existsSync(s.file)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, WRITE_INTERVAL_MS + 200))
    expect(existsSync(s.file)).toBe(false)
    expect(ok(await s.call('prReview.drafts', { projectId: PROJECT }))).toEqual({ drafts: [], problem: null })
  })

  it('a review being submitted is not discarded', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    writeFileSync(s.file, JSON.stringify({ ...s.onDisk()!, state: 'submitting', submittingAt: new Date().toISOString() }))
    expect(await s.call('prReview.discard', pull)).toEqual({ ok: false, error: 'prReview.discard failed: This review is being submitted: it is not discarded' })
    expect(existsSync(s.file)).toBe(true)
  })

  it('a Submit GitHub did not confirm, or a mark `submitting` older than the wait (worfy quit while it ran), is discarded: the lookup may fail for good', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    const draft = s.onDisk()!
    writeFileSync(s.file, JSON.stringify({ ...draft, error: `${UNCONFIRMED}: gh: Not Found (HTTP 404)`, submittingAt: new Date().toISOString() }))
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.discard', pull)).draft).toBeNull()
    expect(existsSync(s.file)).toBe(false)
    const t = await setup()
    ok(await t.call('prReview.saveComment', save(12, 'First.')))
    writeFileSync(t.file, JSON.stringify({ ...t.onDisk()!, state: 'submitting', submittingAt: new Date(Date.now() - LISTING_WAIT_MS - 60_000).toISOString() }))
    expect(ok(await t.call<PrReviewDraftAnswer>('prReview.discard', pull)).draft).toBeNull()
    expect(existsSync(t.file)).toBe(false)
  })

  it.each([
    ['half written', '{"schema": 1, "repo": "demo-org/api", "pr": 118, "payl'],
    ['of another shape', JSON.stringify({ schema: 1, repo: API, pr: PR, comments: 'none' })],
  ])('removes a file that is not a draft any more (%s), which nothing else can change or remove', async (_, text) => {
    const s = await setup()
    mkdirSync(dirname(s.file), { recursive: true })
    writeFileSync(s.file, text)
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).problem).toMatch(/not JSON|another shape/u)
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.discard', pull))).toEqual({ repo: API, pr: PR, draft: null, problem: null })
    expect(existsSync(s.file)).toBe(false)
  })

  it.each([
    ['demo-org/api-x', 7],
    ['demo-org/api-x', PR],
    [API, 7],
  ])('does not remove a draft of another PR found at its path: %s#%i', async (repo, pr) => {
    const s = await setup()
    mkdirSync(dirname(s.file), { recursive: true })
    writeFileSync(s.file, JSON.stringify({ schema: 1, repo, pr, startedOn: HEAD, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'draft' }))
    expect(await s.call('prReview.discard', pull)).toEqual({ ok: false, error: `prReview.discard failed: The review draft ${s.file} is of ${repo}#${pr}` })
    expect(existsSync(s.file)).toBe(true)
  })
})

describe('one PR, its repository spelled in two letter cases (worfy-polish 489)', () => {
  /** API as GitHub spells it: the row of the PR has this name, a draft of an earlier worfy the one the person typed. */
  const GITHUB = 'Demo-Org/Api'
  const theirs = { ...pull, repo: GITHUB }
  /** The draft an earlier worfy wrote for the name typed, `api`, with one comment. */
  const typedDraft = (s: Setup, over: Record<string, unknown> = {}): void => {
    mkdirSync(dirname(s.file), { recursive: true })
    writeFileSync(s.file, JSON.stringify({ schema: 1, repo: API, pr: PR, startedOn: HEAD, payload: { body: '', comments: [comment(12, 'Why three tries?')] }, anchors: [{ text: 'line 12', by: 'person' }], viewed: {}, state: 'draft', ...over }))
  }
  const files = (s: Setup): string[] => readdirSync(dirname(s.file)).sort()
  const bodies = (answer: PrReviewDraftAnswer): string[] | undefined => answer.draft?.payload.comments.map((each) => each.body)

  it('the draft an earlier worfy kept under the name typed is read, changed and discarded; no second one is made', async () => {
    const s = await setup()
    typedDraft(s)
    const read = ok(await s.call<PrReviewDraftAnswer>('prReview.draft', theirs))
    expect([read.problem, bodies(read)]).toEqual([null, ['Why three tries?']])
    const started = ok(await s.call<PrReviewDraftAnswer>('prReview.start', { ...theirs, head: HEAD, files: [] }))
    expect(bodies(started)).toEqual(['Why three tries?'])
    expect(bodies(ok(await s.call<PrReviewDraftAnswer>('prReview.saveComment', { ...save(30, 'And here?'), repo: GITHUB })))).toEqual(['Why three tries?', 'And here?'])
    expect(files(s)).toEqual(['demo-org-api-118.json'])
    expect(s.onDisk()?.payload.comments).toHaveLength(2)
    expect(ok(await s.call<{ drafts: { pr: number }[] }>('prReview.drafts', { projectId: PROJECT })).drafts).toHaveLength(1)
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.discard', theirs)).draft).toBeNull()
    expect(files(s)).toEqual([])
  })

  it('a change that waits for its write, under the other spelling too, is in every answer', async () => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    ok(await s.call('prReview.saveComment', save(30, 'Second.')))
    expect(bodies(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', theirs)))).toEqual(['First.', 'Second.'])
  })

  it('a draft that could not be written yet has no file: the other spelling finds it all the same', async () => {
    const s = await setup({ writeFile: () => Promise.reject(new Error('ENOSPC: no space left on device')) })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    expect(files(s)).toEqual([])
    expect(bodies(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', theirs)))).toEqual(['First.'])
    ok(await s.call('prReview.discard', theirs))
    expect(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)).draft).toBeNull()
  })

  it('two drafts an earlier worfy left on a disk that tells the cases apart: each name finds its own', async (test) => {
    const s = await setup()
    typedDraft(s)
    const other = reviewDraftFilePath(s.profileDir, GITHUB, PR)
    test.skip(existsSync(other), 'the disk does not tell letter cases apart: there is one file')
    writeFileSync(other, JSON.stringify({ ...s.onDisk()!, repo: GITHUB, payload: { body: '', comments: [comment(3, 'Theirs.')] } }))
    expect(bodies(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', theirs)))).toEqual(['Theirs.'])
    expect(bodies(ok(await s.call<PrReviewDraftAnswer>('prReview.draft', pull)))).toEqual(['Why three tries?'])
  })
})

describe('a submitted draft is kept 30 days', () => {
  it('older ones go at the first look at the Project drafts in a run, by submittedAt, else by the time of the file', async () => {
    const now = Date.UTC(2026, 10, 20)
    const s = await setup({ now: () => now })
    const dir = dirname(s.file)
    mkdirSync(dir, { recursive: true })
    const draft = (pr: number, over: Record<string, unknown>) => {
      const file = reviewDraftFilePath(s.profileDir, API, pr)
      writeFileSync(file, JSON.stringify({ schema: 1, repo: API, pr, startedOn: HEAD, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'submitted', ...over }))
      return file
    }
    const old = draft(1, { submittedAt: new Date(now - SUBMITTED_KEEP_MS - DAY).toISOString(), reviewUrl: 'https://github.com/demo-org/api/pull/1#pullrequestreview-1' })
    const recent = draft(2, { submittedAt: new Date(now - SUBMITTED_KEEP_MS + DAY).toISOString() })
    const byFileTime = draft(3, {})
    utimesSync(byFileTime, new Date(now - SUBMITTED_KEEP_MS - DAY), new Date(now - SUBMITTED_KEEP_MS - DAY))
    const openOld = draft(4, { state: 'draft' })
    utimesSync(openOld, new Date(now - 90 * DAY), new Date(now - 90 * DAY))
    const answer = ok(await s.call<{ drafts: { pr: number }[] }>('prReview.drafts', { projectId: PROJECT }))
    expect(answer.drafts.map((row) => row.pr)).toEqual([2, 4])
    expect([old, recent, byFileTime, openOld].map((file) => existsSync(file))).toEqual([false, true, false, true])
  })
})

describe('a Submit GitHub did not confirm keeps its texts in main too', () => {
  it('saveComment and deleteComment are refused; the file stays as it is', async () => {
    let now = 0
    const s = await setup({ now: () => now })
    ok(await s.call('prReview.saveComment', save(12, 'First.')))
    const locked = { ...s.onDisk()!, error: `${UNCONFIRMED}: gh: Bad Gateway (HTTP 502)`, submittingAt: new Date().toISOString() }
    writeFileSync(s.file, JSON.stringify(locked))
    for (const [channel, input] of [
      ['prReview.saveComment', save(30, 'Another.')],
      ['prReview.saveComment', { ...save(12, 'Changed.'), ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'First.' } }],
      ['prReview.deleteComment', { ...pull, ref: { index: 0, path: 'src/upload.ts', line: 12, side: 'RIGHT', body: 'First.' } }],
    ] as const) {
      now += WRITE_INTERVAL_MS
      const answer = await s.call(channel, input)
      expect(answer.ok).toBe(false)
      expect(answer.ok ? '' : answer.error).toContain(TEXTS_LOCKED)
    }
    expect(s.onDisk()).toEqual(locked)
  })
})

describe('a Linked machine', () => {
  const LINKED = '66666666-6666-4666-8666-666666666666'

  it('every prReview channel is `local`', () => {
    expect([prReviewDraft, prReviewSaveComment, prReviewDeleteComment, prReviewSetViewed, prReviewDiscard, prReviewDrafts, prReviewStart].map((channel) => channel.access)).toEqual(Array(7).fill('local'))
  })

  it.each(['all', 'read'] as const)('with access %s: every prReview channel is refused before the handler; nothing is read or written', async (level) => {
    const s = await setup()
    ok(await s.call('prReview.saveComment', save(12, 'Why three tries?')))
    const before = readFileSync(s.file, 'utf8')
    const spy = { draft: vi.fn(), saveComment: vi.fn(), deleteComment: vi.fn(), setViewed: vi.fn(), discard: vi.fn(), list: vi.fn(), start: vi.fn() }
    const modules: Record<string, ModuleLoader> = { './pr-review.ts': async () => prReviewHandlers({ drafts: () => spy as never, root: () => '/nowhere' }) }
    const adapter = await createLinkIpc({ modules, isLinked: (id) => id === LINKED })
    expect(adapter.channels()).toEqual([])
    const peer = new LinkPeer({ machineId: LINKED, describe: () => LINKED, push: () => undefined, local: () => ({ id: 'beta', name: 'Beta', protocol: 1, build: 'x' }), warn: () => undefined })
    peer.setAccess(level)
    const ref = { index: 0, path: 'src/upload.ts', body: 'Why three tries?' }
    for (const [channel, input] of [
      ['prReview.draft', pull],
      ['prReview.saveComment', save(30, 'x')],
      ['prReview.deleteComment', { ...pull, ref }],
      ['prReview.setViewed', { ...pull, head: HEAD, path: 'src/upload.ts', blob: 'b10b5a' }],
      ['prReview.discard', pull],
      ['prReview.drafts', { projectId: PROJECT }],
      ['prReview.start', { ...pull, head: HEAD, files: [{ path: 'src/upload.ts', blob: 'b10b5a' }] }],
    ] as const)
      expect(await adapter.call(peer, channel, input, 'Beta')).toEqual({ ok: false, error: `${channel}: not open to Linked machines` })
    for (const each of Object.values(spy)) expect(each).not.toHaveBeenCalled()
    expect(readFileSync(s.file, 'utf8')).toBe(before)
  })
})
