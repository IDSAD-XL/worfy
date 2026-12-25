// The PR inbox's notifications and its morning digest (worfy-pr-inbox ticket 07): PrInboxNotices of
// src/main/notify.ts over snapshots of the reader (src/main/github/inbox.ts), and PrInboxDigest of
// src/main/github/inbox-digest.ts. No system notification is posted: the notes go to the test's own
// Notifier parts. Every login, repository and text is invented.
import { describe, expect, it, vi } from 'vitest'
import type { PrInboxGroup, PrInboxRow, PrInboxSnapshot, PrInboxThread } from '../../src/shared/ipc/pr-inbox'
import { PR_INBOX_GROUPS } from '../../src/shared/ipc/pr-inbox'

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false
  },
}))
// The real window module loads the app's page.
vi.mock('../../src/main/window', () => ({ createMainWindow: () => undefined }))

const { PrInboxNotices, installPrInboxNotifications, prInboxNoteBody, openNote } = await import('../../src/main/notify')
const { PendingOpens } = await import('../../src/main/notify-pending')
const { PrInboxDigest, digestCounts, digestText } = await import('../../src/main/github/inbox-digest')

type PrInboxNote = Parameters<ConstructorParameters<typeof PrInboxNotices>[0]['show']>[0]

const ME = 'dev-me'
const ANA = 'dev-ana'
const PROJECT = { id: 'web-0000000w', name: 'web' }
/** A second Project of the same Machine that reads the same repository (a second checkout of it). */
const OPS = { id: 'ops-0000000o', name: 'ops' }
const SECRET = 'Please rename the secret helper before merge'

const comment = (id: string, author: string | null, body = SECRET) => ({ id, databaseId: 1, author, body, createdAt: '2026-11-09T10:00:00Z', url: `https://github.com/example-org/web/pull/1#${id}` })
const thread = (id: string, comments: ReturnType<typeof comment>[], isResolved = false): PrInboxThread => ({ id, isResolved, isOutdated: false, path: 'src/a.ts', line: 3, viewerCanReply: true, comments })

function row(number: number, over: Partial<PrInboxRow> = {}): PrInboxRow {
  return {
    repo: 'example-org/web',
    number,
    title: `Change number ${number}`,
    url: `https://github.com/example-org/web/pull/${number}`,
    isDraft: false,
    author: ME,
    headRefName: `feature/${number}`,
    headRefOid: `sha${number}`,
    createdAt: '2026-11-08T10:00:00Z',
    updatedAt: '2026-11-09T10:00:00Z',
    ci: 'passing',
    reviewDecision: null,
    mergeStateStatus: 'CLEAN',
    additions: null,
    deletions: null,
    viaTeam: false,
    unresolvedThreads: 0,
    newSinceSeen: 0,
    lastActivityAt: '2026-11-09T10:00:00Z',
    threads: [],
    comments: [],
    ...over,
  }
}

function snapshot(groups: Partial<Record<PrInboxGroup, PrInboxRow[]>>, over: Partial<PrInboxSnapshot> = {}): PrInboxSnapshot {
  return {
    projectId: PROJECT.id,
    enabled: true,
    viewer: ME,
    groups: PR_INBOX_GROUPS.map((group) => ({ group, rows: groups[group] ?? [] })),
    readAt: '2026-11-10T08:00:00Z',
    nextSearchAt: '2026-11-10T08:05:00Z',
    error: null,
    notice: null,
    ...over,
  }
}

/** PrInboxNotices over the test's own focus, display and switch. */
function notices() {
  const state = { focused: false as boolean | Promise<boolean>, on: true }
  const shown: { note: PrInboxNote; click: () => void }[] = []
  const opened: PrInboxNote[] = []
  const subject = new PrInboxNotices(
    {
      focused: () => state.focused,
      show: (note, click) => shown.push({ note, click }),
      open: (note) => opened.push(note),
    },
    () => state.on,
  )
  return { state, shown, opened, read: (snap: PrInboxSnapshot) => subject.read(PROJECT, snap), readFor: (project: { id: string; name: string }, snap: PrInboxSnapshot) => subject.read(project, snap) }
}

const asked = (number: number) => row(number, { author: ANA })
const mine = (number: number, threads: PrInboxThread[]) => row(number, { threads, unresolvedThreads: threads.filter((each) => !each.isResolved).length })

describe('PrInboxNotices: a new review request', () => {
  it('without the focus gives one notification; the same PR and event again gives none', () => {
    const { shown, opened, read } = notices()
    read(snapshot({}))
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(1)
    expect(shown[0]!.note).toMatchObject({ title: 'web', sessionId: null, pr: { projectId: PROJECT.id, repo: 'example-org/web', number: 5 } })
    expect(shown[0]!.note.body).toBe('Review requested: example-org/web#5 Change number 5')
    read(snapshot({ 'needs-review': [asked(5)] }))
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(1)
    // A click opens the Pull requests view on that PR.
    shown[0]!.click()
    expect(opened).toEqual([shown[0]!.note])
  })

  it('with a worfy window in focus gives none, and none later for the same request', async () => {
    const { state, shown, read } = notices()
    read(snapshot({}))
    state.focused = true
    read(snapshot({ 'needs-review': [asked(5)] }))
    state.focused = Promise.resolve(true)
    read(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    await Promise.resolve()
    state.focused = false
    read(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    expect(shown).toHaveLength(0)
  })

  it('waits for the system when the focus is a promise, and shows once', async () => {
    const { state, shown, read } = notices()
    read(snapshot({}))
    state.focused = Promise.resolve(false)
    read(snapshot({ 'needs-review': [asked(5)] }))
    read(snapshot({ 'needs-review': [asked(5)] }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(shown.map((each) => each.note.pr.number)).toEqual([5])
  })

  it('what the first read of a Project holds gives nothing; a request asked again after it went gives one more', () => {
    const { shown, read } = notices()
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(0)
    // The user reviewed: the PR left the group, then the review is asked again.
    read(snapshot({ waiting: [] }))
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(1)
  })

  it('a snapshot not read yet, of a reader that is off, or without a viewer is no first read', () => {
    const { shown, read } = notices()
    read(snapshot({}, { readAt: null }))
    read(snapshot({ 'needs-review': [asked(5)] }, { viewer: null }))
    read(snapshot({ 'needs-review': [asked(5)] }, { enabled: false }))
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(0)
    read(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    expect(shown.map((each) => each.note.pr.number)).toEqual([6])
  })

  it('a reader turned off and on again starts from its next read, as a first read', () => {
    const { shown, read } = notices()
    read(snapshot({}))
    read(snapshot({}, { enabled: false }))
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(0)
    read(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    expect(shown.map((each) => each.note.pr.number)).toEqual([6])
  })

  it('two Projects that read the same repository notify one event once, whichever reads first', () => {
    const { shown, read, readFor } = notices()
    read(snapshot({}))
    readFor(OPS, snapshot({}, { projectId: OPS.id }))
    // The same request in both Projects' next reads.
    read(snapshot({ 'needs-review': [asked(5)] }))
    readFor(OPS, snapshot({ 'needs-review': [asked(5)] }, { projectId: OPS.id }))
    expect(shown.map((each) => `${each.note.title} ${each.note.pr.number}`)).toEqual(['web 5'])
    // The other order, for a reply on my PR.
    const reply = mine(118, [thread('T1', [comment('C1', ANA)])])
    readFor(OPS, snapshot({ 'needs-review': [asked(5)], 'needs-answer': [reply] }, { projectId: OPS.id }))
    read(snapshot({ 'needs-review': [asked(5)], 'needs-answer': [reply] }))
    expect(shown.map((each) => `${each.note.title} ${each.note.pr.number}`)).toEqual(['web 5', 'ops 118'])
    // One Project no longer holds the request, the other still does: it comes back to the first without a note.
    read(snapshot({ 'needs-answer': [reply] }))
    read(snapshot({ 'needs-review': [asked(5)], 'needs-answer': [reply] }))
    expect(shown).toHaveLength(2)
  })

  it('the first read of a Project is its own baseline; PRs the other Project never had notify in each', () => {
    const { shown, read, readFor } = notices()
    read(snapshot({}))
    // ops's first read holds #5, which web never saw: nothing.
    readFor(OPS, snapshot({ 'needs-review': [asked(5)] }, { projectId: OPS.id }))
    expect(shown).toHaveLength(0)
    // web sees #5 later: ops holds it now, so it is not new on this Machine.
    read(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown).toHaveLength(0)
    read(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    readFor(OPS, snapshot({ 'needs-review': [asked(5), asked(7)] }, { projectId: OPS.id }))
    expect(shown.map((each) => `${each.note.title} ${each.note.pr.number}`)).toEqual(['web 6', 'ops 7'])
  })
})

describe('PrInboxNotices: a new reply in a thread of my PR', () => {
  it('a colleague’s reply gives one notification; my own reply gives none', () => {
    const { shown, read } = notices()
    read(snapshot({ waiting: [mine(118, [thread('T1', [comment('C1', ME, 'first')])])] }))
    // My own reply: still the last comment is mine.
    read(snapshot({ waiting: [mine(118, [thread('T1', [comment('C1', ME, 'first'), comment('C2', ME, 'second')])])] }))
    expect(shown).toHaveLength(0)
    // A colleague answers.
    read(snapshot({ 'needs-answer': [mine(118, [thread('T1', [comment('C1', ME), comment('C2', ME), comment('C3', ANA)])])] }))
    expect(shown).toHaveLength(1)
    expect(shown[0]!.note.body).toBe('New reply: example-org/web#118 Change number 118')
    // The same reply in the next read: nothing more.
    read(snapshot({ 'needs-answer': [mine(118, [thread('T1', [comment('C1', ME), comment('C2', ME), comment('C3', ANA)])])] }))
    expect(shown).toHaveLength(1)
    // Replies in two threads at once: one notification for the PR.
    read(
      snapshot({
        'needs-answer': [mine(118, [thread('T1', [comment('C3', ANA), comment('C4', ANA)]), thread('T2', [comment('C5', ANA)])])],
      }),
    )
    expect(shown).toHaveLength(2)
  })

  it('a reply in a resolved thread, or on a PR of someone else, gives none', () => {
    const { shown, read } = notices()
    read(snapshot({}))
    read(snapshot({ waiting: [mine(118, [thread('T1', [comment('C1', ME), comment('C2', ANA)], true)])] }))
    read(snapshot({ 'needs-answer': [row(7, { author: ANA, threads: [thread('T9', [comment('C8', ME), comment('C9', ANA)])] })] }))
    expect(shown).toHaveLength(0)
  })

  it('the text names repo#N, the title and the kind of event, never a comment', () => {
    const { shown, read } = notices()
    read(snapshot({}))
    read(snapshot({ 'needs-answer': [mine(118, [thread('T1', [comment('C1', ANA, SECRET)])])], 'needs-review': [row(5, { author: ANA, comments: [comment('C7', ANA, SECRET)] })] }))
    expect(shown).toHaveLength(2)
    for (const { note } of shown) {
      expect(`${note.title} ${note.body}`).not.toContain('secret helper')
      expect(note.body).not.toContain(ANA)
    }
    expect(prInboxNoteBody('reply', { repo: 'example-org/web', number: 3, title: 'x'.repeat(200) }).length).toBeLessThan(120)
  })
})

describe('PrInboxNotices: the switch prInboxNotify', () => {
  it('off gives no notification, and what came while it was off does not come later', () => {
    const { state, shown, read } = notices()
    read(snapshot({}))
    state.on = false
    read(snapshot({ 'needs-review': [asked(5)], 'needs-answer': [mine(118, [thread('T1', [comment('C1', ANA)])])] }))
    expect(shown).toHaveLength(0)
    state.on = true
    read(snapshot({ 'needs-review': [asked(5)], 'needs-answer': [mine(118, [thread('T1', [comment('C1', ANA)])])] }))
    expect(shown).toHaveLength(0)
  })
})

describe('installPrInboxNotifications', () => {
  it('looks at the snapshot of each Project whose inbox changed; a reader gone off forgets it, so on again is a first read', () => {
    const snapshots = new Map<string, PrInboxSnapshot>([[PROJECT.id, snapshot({})]])
    let listener: ((projectId: string) => void) | undefined
    const shown: PrInboxNote[] = []
    const stop = installPrInboxNotifications(
      {
        snapshot: (id) => snapshots.get(id)!,
        onChange: (each) => {
          listener = each
          return () => {
            listener = undefined
          }
        },
      },
      () => [PROJECT],
      () => true,
      { focused: () => false, show: (note) => shown.push(note), open: () => undefined },
    )
    const change = (snap: PrInboxSnapshot): void => {
      snapshots.set(PROJECT.id, snap)
      listener?.(PROJECT.id)
    }
    change(snapshot({}))
    change(snapshot({ 'needs-review': [asked(5)] }))
    expect(shown.map((note) => note.pr.number)).toEqual([5])
    // Off (the reader tells of it with a snapshot that is off), then on with a new request already there.
    change(snapshot({}, { enabled: false }))
    change(snapshot({ 'needs-review': [asked(5), asked(6)] }))
    expect(shown).toHaveLength(1)
    // A Project no longer in the list is not looked at.
    listener?.('gone-00000000')
    stop()
    change(snapshot({ 'needs-review': [asked(5), asked(6), asked(7)] }))
    expect(shown).toHaveLength(1)
  })
})

// A Project removed from worfy's list is read no more: what it saw last must not silence the others (worfy-polish 429).
describe('a Project removed from the list', () => {
  /** PROJECT and OPS read one repository and both hold the request #5; then the person reviews and the author asks again. */
  function play(removed: boolean, back = false): string[] {
    const snapshots = new Map<string, PrInboxSnapshot>()
    let listener: (projectId: string) => void = () => undefined
    let listed = [PROJECT, OPS]
    const shown: PrInboxNote[] = []
    installPrInboxNotifications(
      { snapshot: (id) => snapshots.get(id)!, onChange: (each) => ((listener = each), () => undefined) },
      () => listed,
      () => true,
      { focused: () => false, show: (note) => void shown.push(note), open: () => undefined },
    )
    const change = (id: string, rows: PrInboxRow[]): void => {
      snapshots.set(id, snapshot({ 'needs-review': rows }, { projectId: id }))
      listener(id)
    }
    change(PROJECT.id, [asked(5)])
    change(OPS.id, [asked(5)])
    if (removed) listed = [PROJECT]
    else change(OPS.id, [])
    change(PROJECT.id, [])
    if (back) {
      listed = [PROJECT, OPS]
      change(OPS.id, [asked(5), asked(6)])
    }
    change(PROJECT.id, [asked(5)])
    return shown.map((note) => `${note.title} ${note.body}`)
  }

  it('a request asked again in the other Project of its repository notifies, as with both in the list', () => {
    expect(play(false)).toHaveLength(1)
    expect(play(true)).toEqual(play(false))
  })

  it('added again, it starts from a first read: what that read holds gives nothing', () => {
    expect(play(true, true)).toEqual([])
  })
})

describe('openNote of a PR inbox note', () => {
  it('raises the window and leaves the PR for its renderer to open in the Pull requests view', async () => {
    const { BrowserWindow } = await import('electron')
    const emitted: string[] = []
    const window = {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      showInactive: vi.fn(),
      focus: vi.fn(),
      webContents: { id: 7, once: vi.fn(), send: (channel: string) => emitted.push(channel), isDestroyed: () => false },
    }
    vi.spyOn(BrowserWindow, 'getAllWindows').mockReturnValue([window as never])
    const pending = new PendingOpens()
    openNote({ title: 'web', body: 'Review requested: example-org/web#5 x', sessionId: null, pr: { projectId: PROJECT.id, repo: 'example-org/web', number: 5 } }, pending, () => window as never, {
      takesFocus: true,
      systemNotifications: false,
    } as never)
    expect(pending.take(7)).toEqual({ view: 'pull-requests', projectId: PROJECT.id, repo: 'example-org/web', number: 5 })
  })
})

describe('PrInboxDigest: the morning digest', () => {
  const NOW = Date.parse('2026-11-10T09:00:00')
  const MINUTE = 60_000
  /** A snapshot read a minute before `at`, its next search four minutes after it. */
  const snap = (groups: Partial<Record<PrInboxGroup, PrInboxRow[]>>, over: Partial<PrInboxSnapshot> = {}, at = NOW): PrInboxSnapshot =>
    snapshot(groups, { readAt: new Date(at - MINUTE).toISOString(), nextSearchAt: new Date(at + 4 * MINUTE).toISOString(), ...over })
  const counted = snap({
    'needs-review': [row(5, { author: ANA, createdAt: new Date(NOW - 2 * 86_400_000 - 60_000).toISOString() }), row(6, { author: ANA, createdAt: new Date(NOW - 3_600_000).toISOString() }), row(9, { author: ANA })],
    'needs-answer': [row(118, { newSinceSeen: 2 })],
    'needs-fix': [row(40, { newSinceSeen: 1 })],
    ready: [row(12)],
  })

  it('counts the reviews, their oldest, the PRs with new comments and those ready to merge', () => {
    expect(digestCounts([counted], NOW)).toMatchObject({ reviews: 3, commented: 2, ready: 1 })
    expect(digestText(digestCounts([counted], NOW))).toBe('3 reviews wait for you (oldest 2 days) · 2 PRs have new comments · 1 ready to merge')
    expect(digestText(digestCounts([snap({ 'needs-review': [row(6, { author: ANA, createdAt: new Date(NOW - 5 * 3_600_000).toISOString() })] })], NOW))).toBe('1 review waits for you (5 hours)')
    expect(digestText(digestCounts([snap({ waiting: [row(3, { newSinceSeen: 1 })] })], NOW))).toBe('1 PR has new comments')
    expect(digestText(digestCounts([snap({ waiting: [row(3)] })], NOW))).toBeNull()
  })

  it('a PR two Projects both read is counted once', () => {
    const twice = [snap({ ready: [row(12)], 'needs-review': [row(5, { author: ANA })] }), snap({ ready: [row(12)], 'needs-review': [row(5, { author: ANA })] }, { projectId: 'ops-0000000o' })]
    expect(digestCounts(twice, NOW)).toMatchObject({ ready: 1, reviews: 1 })
  })

  function digest(snapshots: PrInboxSnapshot[], on = true) {
    const clock = { now: NOW }
    const state = { on, snapshots }
    const subject = new PrInboxDigest({ snapshots: () => state.snapshots, enabled: () => state.on, now: () => clock.now })
    return { clock, state, ask: () => subject.ask() }
  }

  it('the first ask of a day shows it once; the next ask that day shows nothing; the next day shows it again', () => {
    const { clock, state, ask } = digest([counted])
    expect(ask()).toEqual({ state: 'show', text: '3 reviews wait for you (oldest 2 days) · 2 PRs have new comments · 1 ready to merge', projectIds: [PROJECT.id] })
    expect(ask()).toEqual({ state: 'none' })
    clock.now += 3 * 3_600_000
    expect(ask()).toEqual({ state: 'none' })
    clock.now += 24 * 3_600_000
    state.snapshots = [{ ...counted, readAt: new Date(clock.now - MINUTE).toISOString(), nextSearchAt: new Date(clock.now + 4 * MINUTE).toISOString() }]
    expect(ask().state).toBe('show')
  })

  it("after a night's sleep waits for a fresh read instead of counting yesterday's snapshots", () => {
    const yesterday = NOW - 24 * 3_600_000
    // Read yesterday; its next search came due while the computer slept, and the reader has not run it yet.
    const { state, ask } = digest([{ ...counted, readAt: new Date(yesterday - MINUTE).toISOString(), nextSearchAt: new Date(yesterday + 4 * MINUTE).toISOString() }])
    expect(ask()).toEqual({ state: 'pending' })
    expect(ask()).toEqual({ state: 'pending' })
    // The fresh read came: the digest counts it, and the day is taken.
    state.snapshots = [counted]
    expect(ask().state).toBe('show')
    expect(ask()).toEqual({ state: 'none' })
  })

  it("when the read after the night fails, waits for a good one instead of counting yesterday's snapshot", () => {
    const yesterday = NOW - 24 * 3_600_000
    // The read after the wake failed: the reader kept yesterday's rows and readAt and moved the next search ahead.
    const failed = { ...counted, readAt: new Date(yesterday - MINUTE).toISOString(), nextSearchAt: new Date(NOW + 10 * MINUTE).toISOString(), error: 'error connecting to api.github.com' }
    const { clock, state, ask } = digest([failed])
    expect(ask()).toEqual({ state: 'pending' })
    // The next read, ten minutes later, is good: the digest counts it, and the day is taken.
    clock.now += 10 * MINUTE
    state.snapshots = [{ ...counted, readAt: new Date(clock.now).toISOString(), nextSearchAt: new Date(clock.now + 5 * MINUTE).toISOString() }]
    expect(ask().state).toBe('show')
    expect(ask()).toEqual({ state: 'none' })
  })

  it('waits at most half an hour for a Project whose reads keep failing, then leaves its old rows out', () => {
    const yesterday = NOW - 24 * 3_600_000
    const failing = snap({ 'needs-review': [row(5, { author: ANA })] }, { projectId: 'a-1', readAt: new Date(yesterday).toISOString(), nextSearchAt: new Date(NOW + 10 * MINUTE).toISOString(), error: 'gh failed' })
    const fresh = snap({ ready: [row(4)] }, { projectId: 'b-2' })
    const { clock, state, ask } = digest([failing, fresh])
    expect(ask()).toEqual({ state: 'pending' })
    clock.now += 29 * MINUTE
    state.snapshots = [{ ...failing, nextSearchAt: new Date(clock.now + 20 * MINUTE).toISOString() }, { ...fresh, readAt: new Date(clock.now).toISOString(), nextSearchAt: new Date(clock.now + 5 * MINUTE).toISOString() }]
    expect(ask()).toEqual({ state: 'pending' })
    clock.now += MINUTE
    expect(ask()).toEqual({ state: 'show', text: '1 ready to merge', projectIds: ['b-2'] })
  })

  it('a failed read of a Project read within the last search interval does not hold the digest back', () => {
    const { ask } = digest([{ ...counted, error: 'gh failed' }])
    expect(ask().state).toBe('show')
  })

  it('waits while a Project on is not read yet, and an empty inbox shows nothing', () => {
    const { state, ask } = digest([snap({}, { readAt: null })])
    expect(ask()).toEqual({ state: 'pending' })
    expect(ask()).toEqual({ state: 'pending' })
    state.snapshots = [snap({ waiting: [row(3)] })]
    expect(ask()).toEqual({ state: 'none' })
    // The day is taken: a request that comes later that day waits for the next one.
    state.snapshots = [counted]
    expect(ask()).toEqual({ state: 'none' })
  })

  it('a Project whose read failed, or that is off, does not hold the digest back', () => {
    const { ask } = digest([counted, snap({}, { projectId: 'a-1', readAt: null, error: 'gh failed' }), snap({}, { projectId: 'b-2', readAt: null, enabled: false })])
    expect(ask().state).toBe('show')
  })

  it('off (prInboxDigest false) shows nothing and keeps the day for when it is on', () => {
    const { state, ask } = digest([counted], false)
    expect(ask()).toEqual({ state: 'none' })
    state.on = true
    expect(ask().state).toBe('show')
  })

  it('names the Projects with something to show, in the order of the list', () => {
    const { ask } = digest([snap({ waiting: [row(3)] }, { projectId: 'a-1' }), snap({ ready: [row(4)] }, { projectId: 'b-2' }), snap({ 'needs-review': [row(5, { author: ANA })] }, { projectId: 'c-3' })])
    expect(ask()).toMatchObject({ state: 'show', projectIds: ['b-2', 'c-3'] })
  })
})
