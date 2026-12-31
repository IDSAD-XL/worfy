// The sources of the attention core (worfy-assistant ticket 03): the seven sources of main become items with their
// fields, the waits are counted for every Project of the Machine with no window open, and what came while worfy was
// closed becomes an item after the start. Fixture events take the shape the events measurement saw
// (the events measurement of the proactive-runtime map, docs/product/proactive-runtime/): rules (d), (e) and (f).
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import type { LimitsState } from '../../src/shared/agent/limits'
import { attentionItemSchema } from '../../src/shared/assistant/attention'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import type { FirstRunReport } from '../../src/shared/ipc/first-run'
import type { PrInboxSnapshot } from '../../src/shared/ipc/pr-inbox'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { installAttentionCore, type AttentionSources } from '../../src/main/assistant/core/install'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { projectOfPath, scheduleAttention, scheduleAttentionResolved, SESSION_WAIT_MS } from '../../src/main/assistant/core/sources'
import { markRunSession, unmarkRunSession } from '../../src/main/schedules/run-sessions'
import { removeTree } from '../../src/main/storage/remove'

const temp = mkdtempSync(join(tmpdir(), 'worfy-attention-sources-'))
afterAll(() => removeTree(temp))

// Native paths: a Project's folder as the Project list spells it on this system.
const WORK = resolve(sep, 'work')
const ALPHA = { id: 'p-alpha', path: join(WORK, 'alpha') }
const BETA = { id: 'p-beta', path: join(WORK, 'beta') }
const MIN = 60_000

const ticket = (epic: string, num: number, extra: Partial<Ticket> = {}): Ticket => ({
  epic,
  num,
  slug: 'slug',
  title: `Title of ${epic} ${num}`,
  statusRaw: 'work',
  state: 'work',
  statusAt: '2026-11-13T09:00Z',
  statusError: null,
  blockedReason: null,
  waits: 'agent',
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  branch: null,
  repo: null,
  files: [],
  filesListed: true,
  fromBranch: null,
  ...extra,
})
/** Rule (f): a Ticket became `blocked` with `Waits: owner`. */
const owner = (epic: string, num: number, statusAt = '2026-11-13T10:00Z'): Ticket => ticket(epic, num, { state: 'blocked', statusRaw: 'blocked', waits: 'owner', blockedReason: 'acceptance by the owner', statusAt })
const model = (root: string, tickets: Ticket[]): WorkflowModel => ({ root, epics: [], tickets, error: null, branchErrors: [] })

/** Rule (d): a line `run-stopped` of an Autopilot journal. */
const runStopped = (at: string, reason = 'blocked-tickets'): JournalEvent => ({ kind: 'run-stopped', at, run: '2026-11-17T08-00-00-000Z-abcd', project: ALPHA.id, epic: 'worfy-x', reason }) as JournalEvent

interface Harness {
  sources: AttentionSources
  /** worfy quits: the registry departs, and the Sessions it halts close. */
  quit: () => void
  session: (sessionId: string, event: AgentEvent) => void
  /** What the live Sessions say of themselves; one that is not here is not live. */
  live: Map<string, { requests: OpenRequestEvent[]; quietSince: number | null }>
  journalLine: (line: JournalEvent) => void
  prChanged: (projectId: string) => void
  health: (report: FirstRunReport) => void
  limits: (state: LimitsState) => void
  time: { now: () => number; add: (ms: number) => void }
}

let roots = 0
/** Sources that are fakes of main's: a workflow hub that answers `models` (no window subscribes), and the rest by hand. */
function harness(models: Record<string, WorkflowModel>, options: { root?: string; start?: string; journal?: JournalEvent[][]; pr?: PrInboxSnapshot } = {}): Harness {
  const root = options.root ?? join(temp, `root-${roots++}`)
  let at = Date.parse(options.start ?? '2026-11-13T12:00:00Z')
  let departing = false
  const live: Harness['live'] = new Map()
  const listeners: Record<string, (...args: never[]) => void> = {}
  const keep =
    (name: string) =>
    (listener: (...args: never[]) => void): (() => void) => {
      listeners[name] = listener
      return () => delete listeners[name]
    }
  const sources: AttentionSources = {
    now: () => at,
    store: attentionFileStore(attentionPaths((id) => join(root, 'projects', id), root)),
    settings: () => ({ timeZone: 'Europe/Berlin' }),
    projects: () => [ALPHA, BETA],
    sessions: {
      observe: keep('session'),
      isDeparting: () => departing,
      find: (id) => {
        const found = live.get(id)
        return found && { openRequests: () => found.requests, controls: () => ({ quietSince: found.quietSince }) }
      },
    },
    hub: { open: async (path: string) => models[path] ?? model(path, []), close: async () => true } as unknown as AttentionSources['hub'],
    prInbox: { snapshot: () => options.pr!, onChange: keep('pr') },
    health: { subscribe: keep('health'), current: () => null },
    limits: { subscribe: keep('limits'), snapshot: () => ({ windows: {} }) },
    journal: { onLine: keep('journal'), recent: async () => options.journal ?? [] },
  }
  const call =
    (name: string) =>
    (...args: unknown[]) =>
      (listeners[name] as (...args: unknown[]) => void)(...args)
  return { sources, quit: () => (departing = true), session: call('session'), live, journalLine: call('journal'), prChanged: call('pr'), health: call('health'), limits: call('limits'), time: { now: () => at, add: (ms) => (at += ms) } }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the seven sources', () => {
  it('each source gives items with the source, Project, subject, kind, start, revision, state and duty', async () => {
    const h = harness({ [ALPHA.path]: model(ALPHA.path, [owner('worfy-x', 1), ticket('worfy-x', 2, { state: 'blocked', statusRaw: 'blocked', waits: 'agent', blockedReason: 'waits for 01' })]) })
    const { core, stop } = installAttentionCore(h.sources)
    await settle()

    h.session('s-1', { type: 'init', cwd: join(ALPHA.path, '.claude', 'worktrees', '07') } as AgentEvent)
    h.session('s-1', { type: 'question_request', requestId: 'q1', toolUseId: null, questions: [{ question: 'Which port?' }] } as AgentEvent)
    h.session('s-2', { type: 'init', cwd: BETA.path } as AgentEvent)
    h.session('s-2', { type: 'state', state: 'error', error: 'rate_limit' } as AgentEvent)
    h.session('s-3', { type: 'init', cwd: BETA.path } as AgentEvent)
    h.session('s-3', { type: 'permission_request', requestId: 'p1', toolName: 'Bash', input: {} } as unknown as AgentEvent)
    h.session('s-4', { type: 'init', cwd: BETA.path } as AgentEvent)
    h.session('s-4', { type: 'quiet', quietSince: h.time.now() - 10 * MIN } as AgentEvent)
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z'))
    h.prChanged(ALPHA.id)
    h.health({ checkedAt: '2026-11-13T12:00:00Z', checks: [{ id: 'github-access', group: 'Projects', title: 'GitHub access', status: 'fail', severity: 'non-critical', project: { id: BETA.id, name: 'beta' }, detail: 'gh is not signed in', hint: '', command: null, actions: [] }] } as unknown as FirstRunReport)
    h.limits({ windows: { five_hour: { utilization: 1, resetsAt: 1_763_000_000, status: 'rejected', receivedAt: h.time.now(), source: 'sdk' } } })

    const kinds = (scope: string | null) => core.items(scope).map((item) => `${item.source}:${item.kind}:${item.subject.kind}:${item.subject.id}`)
    expect(kinds(ALPHA.id)).toEqual(['ticket-waits:waits:ticket:worfy-x/1', 'workflow:blocked:ticket:worfy-x/2', 'session:question:session:s-1', 'autopilot:run-stopped:run:2026-11-17T08-00-00-000Z-abcd'])
    expect(kinds(BETA.id)).toEqual(['session:error:session:s-2', 'session:permission:session:s-3', 'session:quiet:session:s-4', 'health:check-failed:check:github-access'])
    expect(kinds(null)).toEqual(['limits:limit-reached:limit:five_hour'])
    expect(core.items(ALPHA.id)[0]).toEqual(
      expect.objectContaining({ projectId: ALPHA.id, startedAt: Date.parse('2026-11-13T10:00Z'), revision: expect.any(String), state: 'new', duty: null, text: 'acceptance by the owner' }),
    )
    stop()
  })

  it('a `Waits: owner` left in a Ticket set to open or done by hand is no item (worfy-polish ticket 543)', async () => {
    const left = (num: number, state: 'open' | 'done'): Ticket => ({ ...owner('worfy-x', num), state, statusRaw: state })
    const h = harness({ [ALPHA.path]: model(ALPHA.path, [left(1, 'open'), left(2, 'done'), owner('worfy-x', 3)]) })
    const { core, stop } = installAttentionCore(h.sources)
    await settle()
    expect(core.items(ALPHA.id).map((item) => item.subject.id)).toEqual(['worfy-x/3'])
    stop()
  })

  it('a scheduled run (worfy-schedules ticket 06): its Session gives no item of its own, the Schedule does; one of no Project is the Machine\'s', async () => {
    const h = harness({})
    // No `scheduled` of its own: the core asks the runs' list (run-sessions.ts), as the app's does.
    markRunSession('run-1')
    const { core, stop } = installAttentionCore(h.sources)
    h.session('run-1', { type: 'init', cwd: ALPHA.path } as AgentEvent)
    h.session('run-1', { type: 'permission_request', requestId: 'p1', toolName: 'Bash', input: {} } as unknown as AgentEvent)
    h.session('run-1', { type: 'state', state: 'error', error: 'rate_limit' } as AgentEvent)
    expect(core.items(ALPHA.id)).toEqual([])

    scheduleAttention(core, { scheduleId: 'sch-1', name: 'Nightly audit', projectId: ALPHA.id, kind: 'needs-you', text: 'Nightly audit needs you: Bash waits for your answer', revision: 'r1', run: 'one' })
    scheduleAttention(core, { scheduleId: 'sch-1', name: 'Nightly audit', projectId: ALPHA.id, kind: 'missed', text: 'Nightly audit: Missed 2 runs', revision: 'r1' })
    scheduleAttention(core, { scheduleId: 'sch-2', name: 'Weekly deps', projectId: null, kind: 'project-not-found', text: 'Weekly deps: Skipped: Project not found. The schedule is paused.', revision: 'r1' })
    const kinds = (scope: string | null) => core.items(scope).map((item) => `${item.source}:${item.kind}:${item.subject.kind}:${item.subject.id}:${item.state}`)
    expect(kinds(ALPHA.id)).toEqual(['schedule:needs-you:schedule:sch-1:new', 'schedule:missed:schedule:sch-1:new'])
    expect(kinds(null)).toEqual(['schedule:project-not-found:schedule:sch-2:new'])
    scheduleAttentionResolved(core, 'sch-1', ALPHA.id, 'another')
    expect(kinds(ALPHA.id)).toEqual(['schedule:needs-you:schedule:sch-1:new', 'schedule:missed:schedule:sch-1:new'])
    scheduleAttentionResolved(core, 'sch-1', ALPHA.id, 'one')
    expect(kinds(ALPHA.id)).toEqual(['schedule:needs-you:schedule:sch-1:closed', 'schedule:missed:schedule:sch-1:new'])

    // Given back to a person, the Session's own items come again.
    unmarkRunSession('run-1')
    h.session('run-1', { type: 'permission_request', requestId: 'p2', toolName: 'Bash', input: {} } as unknown as AgentEvent)
    expect(kinds(ALPHA.id)).toContain('session:permission:session:run-1:new')
    stop()
  })

  it('the PR inbox: a PR that needs the user is an item; once it waits on others, its item closes', async () => {
    const row = { repo: 'acme/app', number: 7, title: 'Fix', updatedAt: '2026-11-13T11:30:00Z' }
    const pr = (group: string): PrInboxSnapshot => ({ projectId: ALPHA.id, enabled: true, viewer: 'me', readAt: '2026-11-13T12:00:00Z', groups: [{ group, rows: [row] }] }) as unknown as PrInboxSnapshot
    let snapshot = pr('needs-review')
    const h = harness({})
    h.sources.prInbox.snapshot = () => snapshot
    const { core, stop } = installAttentionCore(h.sources)
    h.prChanged(ALPHA.id)
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.text, item.state])).toEqual([['needs-review', 'Needs my review: acme/app#7 Fix', 'new']])
    snapshot = pr('waiting')
    h.prChanged(ALPHA.id)
    expect(core.items(ALPHA.id).map((item) => item.state)).toEqual(['closed'])
    stop()
  })

  describe('a PR the search of the PR inbox no longer finds (worfy-polish 172)', () => {
    const row = { repo: 'acme/app', number: 7, title: 'Fix', updatedAt: '2026-11-13T11:30:00Z' }
    const KEY = 'acme/app#7'
    type Read = Partial<Pick<PrInboxSnapshot, 'enabled' | 'readAt' | 'error' | 'search'>> & { rows?: (typeof row)[] }
    const read = ({ rows = [row], ...over }: Read = {}): PrInboxSnapshot =>
      ({ projectId: ALPHA.id, enabled: true, viewer: 'me', readAt: '2026-11-13T12:00:00Z', error: null, groups: [{ group: 'needs-fix', rows }], search: { complete: true, found: rows.map(() => KEY) }, ...over }) as unknown as PrInboxSnapshot
    /** The core with the open item of PR #7, and a function that gives it the next read. */
    const opened = () => {
      let snapshot = read()
      const h = harness({})
      h.sources.prInbox.snapshot = () => snapshot
      const { core, stop } = installAttentionCore(h.sources)
      h.prChanged(ALPHA.id)
      return { core, stop, next: (next: PrInboxSnapshot) => ((snapshot = next), h.prChanged(ALPHA.id)), states: () => core.items(ALPHA.id).map((item) => item.state) }
    }

    it('still found and still in a group that needs the user: the item stays open', () => {
      const { next, states, stop } = opened()
      next(read())
      expect(states()).toEqual(['new'])
      stop()
    })

    it('not in a whole, successful search (merged or closed): the item closes', () => {
      const { next, states, stop } = opened()
      next(read({ rows: [], search: { complete: true, found: ['acme/app#8'] } }))
      expect(states()).toEqual(['closed'])
      stop()
    })

    it('a PR one whole search missed and the next one finds again, unchanged, opens its item again', () => {
      const { core, next, states, stop } = opened()
      next(read({ rows: [], search: { complete: true, found: [] } }))
      expect(states()).toEqual(['closed'])
      next(read())
      // The same read again is a repeat: nothing changes.
      next(read())
      expect(core.items(ALPHA.id).map((item) => [item.state, item.events])).toEqual([['new', 2]])
      stop()
    })

    it.each<[string, Read]>([
      ['the read failed', { rows: [], error: 'HTTP 502', search: { complete: true, found: [] } }],
      ['the search filled its page (100 PRs)', { rows: [], search: { complete: false, found: [] } }],
      ['the reader is off', { rows: [], enabled: false, search: null }],
      ['the Project was never read', { rows: [], readAt: null, search: null }],
      ['the snapshot does not say what the search found', { rows: [], search: undefined }],
      ['only its details left the cache: the search still found it', { rows: [], search: { complete: true, found: [KEY] } }],
    ])('cannot tell — %s: the item stays open', (_, over) => {
      const { next, states, stop } = opened()
      next(read(over))
      expect(states()).toEqual(['new'])
      stop()
    })

    it('neither a PR inbox read nor a Health check report closes an item of Slack, Jira or Autopilot', () => {
      const h = harness({})
      h.sources.prInbox.snapshot = () => read({ rows: [], search: { complete: true, found: [] } })
      const { core, stop } = installAttentionCore(h.sources)
      for (const source of ['slack', 'jira'] as const) {
        core.ingest({ source, id: `${source}-1`, revision: 'r1', projectId: ALPHA.id, subject: { kind: 'message', id: `${source}-1`, label: source }, kind: 'mention', text: `A ${source} message` })
      }
      h.journalLine(runStopped('2026-11-13T11:00:00.000Z'))
      h.prChanged(ALPHA.id)
      h.health({ checkedAt: '2026-11-13T12:00:00Z', checks: [{ id: 'harness', group: 'Harness', title: 'Harness plugin', status: 'ok', severity: 'critical', detail: '1.0.0', hint: '', command: null, actions: [] }] } as unknown as FirstRunReport)
      expect(core.items(ALPHA.id).map((item) => [item.source, item.state])).toEqual([
        ['slack', 'new'],
        ['jira', 'new'],
        ['autopilot', 'new'],
      ])
      stop()
    })
  })

  it('a Session that ended its turn and heard nothing for 15 minutes waits for the user: one item; a prompt closes it', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.session('s-1', { type: 'init', cwd: ALPHA.path } as AgentEvent)
    h.session('s-1', { type: 'result', isError: false, interrupted: false, at: h.time.now() } as AgentEvent)
    h.time.add(SESSION_WAIT_MS)
    core.tick()
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.state])).toEqual([
      ['turn-end', 'new'],
      ['waiting', 'new'],
    ])
    h.session('s-1', { type: 'prompt', text: 'go on' } as AgentEvent)
    expect(core.items(ALPHA.id).map((item) => item.state)).toEqual(['closed', 'closed'])
    stop()
  })

  it('a Session that closes after its turn closes its items and its «nothing happened» condition never fires', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.session('s-1', { type: 'init', cwd: ALPHA.path } as AgentEvent)
    h.session('s-1', { type: 'result', isError: false, interrupted: false, at: h.time.now() } as AgentEvent)
    h.session('s-1', { type: 'state', state: 'closed', error: null } as AgentEvent)
    h.time.add(SESSION_WAIT_MS)
    core.tick()
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.state])).toEqual([['turn-end', 'closed']])
    stop()
  })

  it('two lines of one kind in one Autopilot run — two Tickets set aside — are two events of the run’s item', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    const setAside = (ticket: string, at: string): JournalEvent => ({ kind: 'ticket-set-aside', at, run: '2026-11-17T08-00-00-000Z-abcd', project: ALPHA.id, epic: 'worfy-x', ticket, cause: 'limits', attempts: 2 }) as unknown as JournalEvent
    h.journalLine(setAside('03', '2026-11-13T11:00:00.000Z'))
    h.journalLine(setAside('05', '2026-11-13T11:30:00.000Z'))
    // Another Ticket set aside in the same millisecond is news too; the same line once more (read back at a start) is not.
    h.journalLine(setAside('07', '2026-11-13T11:30:00.000Z'))
    h.journalLine(setAside('05', '2026-11-13T11:30:00.000Z'))
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.events, item.text])).toEqual([['ticket-set-aside', 3, 'worfy-x: Ticket 07 set aside']])
    stop()
  })

  it('a PR that moves from Needs my answer to Needs a fix with the same updatedAt is news of its item', async () => {
    const row = { repo: 'acme/app', number: 7, title: 'Fix', updatedAt: '2026-11-13T11:30:00Z' }
    let group = 'needs-answer'
    const h = harness({})
    h.sources.prInbox.snapshot = () => ({ projectId: ALPHA.id, enabled: true, viewer: 'me', readAt: '2026-11-13T12:00:00Z', groups: [{ group, rows: [row] }] }) as unknown as PrInboxSnapshot
    const { core, stop } = installAttentionCore(h.sources)
    h.prChanged(ALPHA.id)
    group = 'needs-fix'
    h.prChanged(ALPHA.id)
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.events])).toEqual([['needs-fix', 2]])
    stop()
  })

  describe('a cause that went away and came back, with the revision it had (worfy-polish 446)', () => {
    const row = { repo: 'acme/app', number: 7, title: 'Fix', updatedAt: '2026-11-13T11:30:00Z', mergeStateStatus: 'BLOCKED' }
    /** PR #7 in Needs a fix, and a function that gives the core a read with it in `group`; a `day` passes before the read. */
    const pull = () => {
      let snapshot: PrInboxSnapshot
      const h = harness({})
      h.sources.prInbox.snapshot = () => snapshot
      const { core, stop } = installAttentionCore(h.sources)
      const read = (group: string, mergeStateStatus = 'BLOCKED', day = 0): void => {
        h.time.add(day * 24 * 60 * MIN)
        snapshot = { projectId: ALPHA.id, enabled: true, viewer: 'me', readAt: '2026-11-13T12:00:00Z', groups: [{ group, rows: [{ ...row, mergeStateStatus }] }] } as unknown as PrInboxSnapshot
        h.prChanged(ALPHA.id)
      }
      read('needs-fix')
      return { core, stop, read, items: () => core.items(ALPHA.id).map((item) => [item.kind, item.state, item.events]) }
    }

    it('a PR whose job ran again and failed again needs a fix again; the same read twice is one event', () => {
      const { core, read, items, stop } = pull()
      core.mark(ALPHA.id, core.items(ALPHA.id)[0]!.id, 'seen')
      // An approved PR goes to Ready once its job passed.
      for (const [index, group] of ['waiting', 'ready'].entries()) {
        read(group)
        expect(items()).toEqual([['needs-fix', 'closed', index + 1]])
        read('needs-fix')
        read('needs-fix')
        expect(items()).toEqual([['needs-fix', 'new', index + 2]])
      }
      stop()
    })

    it.each(['waiting', 'ready'])('while GitHub works out mergeability (UNKNOWN, read as %s) the item stays as the person left it', (group) => {
      for (const state of ['new', 'seen', 'snoozed', 'dismissed'] as const) {
        const { core, read, items, stop } = pull()
        core.mark(ALPHA.id, core.items(ALPHA.id)[0]!.id, state)
        read(group, 'UNKNOWN', 1)
        expect(items()).toEqual([['needs-fix', state, 1]])
        read('needs-fix', 'DIRTY')
        expect(items()).toEqual([['needs-fix', state, 1]])
        // Worked out, and no conflict: the cause is gone.
        read('waiting', 'BLOCKED')
        expect(items()).toEqual([['needs-fix', state === 'dismissed' ? 'dismissed' : 'closed', 1]])
        stop()
      }
    })

    it('an answer the user owes is no matter of mergeability: once given, the item closes, UNKNOWN or not', () => {
      const { read, items, stop } = pull()
      read('needs-answer', 'UNKNOWN')
      expect(items()).toEqual([['needs-answer', 'new', 2]])
      read('waiting', 'UNKNOWN')
      expect(items()).toEqual([['needs-answer', 'closed', 2]])
      stop()
    })

    it('an item the person dismissed stays so when its job fails again', () => {
      const { core, read, items, stop } = pull()
      core.mark(ALPHA.id, core.items(ALPHA.id)[0]!.id, 'dismissed')
      read('waiting', 'BLOCKED', 1)
      read('needs-fix')
      expect(items()).toEqual([['needs-fix', 'dismissed', 2]])
      stop()
    })

    it('a Health check row that fails, passes and fails with the same words waits again; another row whose id begins the same is no news', () => {
      const h = harness({})
      const { core, stop } = installAttentionCore(h.sources)
      const report = (status: string): FirstRunReport =>
        ({ checkedAt: '2026-11-13T12:00:00Z', checks: [['login', status], ['login-codex', 'fail']].map(([id, each]) => ({ id, group: 'Vendors', title: id, status: each, severity: 'critical', detail: 'not signed in', hint: '', command: null, actions: [] })) }) as unknown as FirstRunReport
      const items = () => core.items(null).map((item) => [item.subject.id, item.state, item.events])
      h.health(report('fail'))
      h.health(report('ok'))
      expect(items()).toEqual([['login', 'closed', 1], ['login-codex', 'new', 1]])
      h.health(report('fail'))
      expect(items()).toEqual([['login', 'new', 2], ['login-codex', 'new', 1]])
      stop()
    })

    it('a Limits window that was reached, allowed and reached again before its reset waits again; the window of another name is no news', () => {
      const h = harness({})
      const { core, stop } = installAttentionCore(h.sources)
      const windows = (status: string): LimitsState =>
        ({ windows: Object.fromEntries([['seven_day', status], ['seven_day_opus', 'rejected']].map(([name, each]) => [name, { utilization: 1, resetsAt: 1_763_000_000, status: each, receivedAt: 0, source: 'sdk' }])) }) as LimitsState
      const items = () => core.items(null).map((item) => [item.subject.id, item.state, item.events])
      h.limits(windows('rejected'))
      h.limits(windows('allowed'))
      expect(items()).toEqual([['seven_day', 'closed', 1], ['seven_day_opus', 'new', 1]])
      h.limits(windows('rejected'))
      expect(items()).toEqual([['seven_day', 'new', 2], ['seven_day_opus', 'new', 1]])
      stop()
    })
  })

  it('the Sessions worfy closes when it quits stay as they are: their items stay open and their conditions armed for the next start', async () => {
    const root = join(temp, 'quit-sessions')
    const h = harness({}, { root })
    const one = installAttentionCore(h.sources)
    h.session('s-1', { type: 'init', cwd: ALPHA.path } as AgentEvent)
    h.session('s-1', { type: 'result', isError: false, interrupted: false, at: h.time.now() } as AgentEvent)
    h.quit()
    h.session('s-1', { type: 'state', state: 'closed', error: null } as AgentEvent)
    one.stop()

    const after = harness({}, { root, start: '2026-11-13T12:30:00Z' })
    const two = installAttentionCore(after.sources)
    expect(two.core.items(ALPHA.id).map((item) => [item.kind, item.state])).toEqual([
      ['turn-end', 'new'],
      ['waiting', 'new'],
    ])
    two.stop()
  })
})

/**
 * A Session that sends its events in the order the app's own does (src/main/agent/session.ts): a request leaves its list
 * before the event of its end, the end of a turn comes before the end of the turn's own requests, and an error of the
 * agent before the end of them all. test/contract/assistant-waiting-requests.test.ts holds the same on the app's Session.
 */
function liveSession(h: Harness, id = 's-1', resumed = false) {
  const own = { requests: [] as OpenRequestEvent[], quietSince: null as number | null }
  let current = id
  h.live.set(current, own)
  const send = (event: object): void => h.session(current, event as AgentEvent)
  const opens = (event: object): void => {
    own.requests.push(event as OpenRequestEvent)
    send(event)
  }
  const session = {
    send,
    permission: (requestId: string, toolName = 'Bash') => opens({ type: 'permission_request', requestId, toolName, input: {} }),
    question: (requestId: string, question: string) => opens({ type: 'question_request', requestId, toolUseId: null, questions: [{ question }] }),
    /** The end of a request: what the person picked, or `cancelled`. */
    settle: (requestId: string, decision = 'allow') => {
      const asked = own.requests.find((each) => each.requestId === requestId)!
      own.requests = own.requests.filter((each) => each !== asked)
      send(asked.type === 'question_request' ? { type: 'question_resolved', requestId, outcome: decision === 'cancelled' ? 'cancelled' : 'answered', answers: {} } : { type: 'permission_resolved', requestId, decision })
    },
    quiet: (since: number | null) => {
      own.quietSince = since
      send({ type: 'quiet', quietSince: since })
    },
    ends: (over: object = {}) => {
      if (own.quietSince !== null) session.quiet(null)
      send({ type: 'result', isError: false, interrupted: false, at: h.time.now(), ...over })
    },
    prompt: () => send({ type: 'prompt', text: 'go on' }),
    /** The Session goes on under another id: its real one, or that of the conversation after /clear. */
    renamed: (to: string, newConversation: boolean) => {
      h.live.delete(current)
      h.live.set(to, own)
      const from = current
      current = to
      send({ type: 'renamed', from, newConversation })
      if (newConversation) for (const each of [...own.requests]) session.settle(each.requestId, 'cancelled')
      send({ type: 'init', cwd: ALPHA.path })
    },
  }
  if (!resumed) send({ type: 'init', cwd: ALPHA.path })
  return session
}

describe('a request of a Session that still waits for an answer (worfy-polish 417)', () => {
  const NEEDS = (tool: string) => `Needs permission: ${tool}`
  const world = (options: Parameters<typeof harness>[1] = {}, resumed = false) => {
    const h = harness({}, options)
    const { core, stop } = installAttentionCore(h.sources)
    const items = () => core.items(ALPHA.id)
    return { h, core, stop, s: liveSession(h, resumed ? 'pending-1' : 's-1', resumed), items, open: () => items().filter((item) => ['new', 'seen', 'snoozed'].includes(item.state)).map((item) => item.text), states: () => items().map((item) => [item.text, item.state]) }
  }

  it('the end of the turn stands beside its item; the wait since the end of the turn comes too', () => {
    const { h, core, s, open, stop } = world()
    s.permission('p1')
    s.ends()
    expect(open()).toEqual([NEEDS('Bash'), 'Finished its turn'])
    h.time.add(SESSION_WAIT_MS)
    core.tick()
    expect(open()).toEqual([NEEDS('Bash'), 'Finished its turn', 'Waits for you since the end of its turn'])
    stop()
  })

  it('a message of the person closes the others and leaves it; the answer closes it', () => {
    const { h, core, s, open, states, stop } = world()
    s.permission('p1')
    s.ends()
    h.time.add(SESSION_WAIT_MS)
    core.tick()
    s.prompt()
    expect(open()).toEqual([NEEDS('Bash')])
    s.settle('p1')
    expect(open()).toEqual([])
    // The next turn goes into the items of the day, as before.
    s.ends()
    expect(states()).toEqual([[NEEDS('Bash'), 'closed'], ['Finished its turn', 'new'], ['Waits for you since the end of its turn', 'closed']])
    stop()
  })

  it('one after the other, a quiet, a request and the end of the turn are one item of the day', () => {
    const { h, s, items, stop } = world()
    s.quiet(h.time.now())
    s.quiet(null)
    s.permission('p1')
    s.settle('p1')
    s.ends()
    expect(items()).toMatchObject([{ text: 'Finished its turn', state: 'new', events: 3 }])
    stop()
  })

  it('two at once are one item: the answer to one leaves it with the other, the answer to the last closes it', () => {
    const { s, items, open, stop } = world()
    s.question('q1', 'Which port?')
    s.permission('p1')
    s.permission('p2', 'Write')
    expect(open()).toEqual([NEEDS('Write')])
    s.settle('p2')
    expect(items()).toMatchObject([{ text: NEEDS('Bash'), kind: 'permission', revision: 'p1', state: 'new', events: 3 }])
    s.settle('p1')
    expect(items()).toMatchObject([{ text: 'Asks: Which port?', kind: 'question', revision: 'q1', state: 'new', events: 3 }])
    s.settle('q1')
    expect(open()).toEqual([])
    stop()
  })

  it('the answer to an earlier one leaves the item as it is; a long question comes back whole', () => {
    const { s, items, stop } = world()
    const long = `Which port? ${'x'.repeat(200)}`
    s.question('q1', long)
    s.permission('p1')
    s.permission('p2', 'Write')
    s.settle('p1')
    expect(items()).toMatchObject([{ text: NEEDS('Write'), state: 'new' }])
    expect(items()[0]).not.toHaveProperty('whole')
    s.settle('p2')
    expect(items()).toMatchObject([{ whole: `Asks: ${long}` }])
    stop()
  })

  it('two of two days are two items, and each closes with its own', () => {
    const { h, s, states, stop } = world({ start: '2026-11-13T12:00:00Z' })
    s.permission('p1')
    h.time.add(24 * 60 * MIN)
    s.permission('p2', 'Write')
    expect(states()).toEqual([[NEEDS('Bash'), 'new'], [NEEDS('Write'), 'new']])
    s.settle('p2')
    expect(states()).toEqual([[NEEDS('Bash'), 'new'], [NEEDS('Write'), 'closed']])
    s.settle('p1')
    expect(states()).toEqual([[NEEDS('Bash'), 'closed'], [NEEDS('Write'), 'closed']])
    stop()
  })

  it('a turn that goes quiet stands beside it; the answer leaves the quiet, a sign of life closes it', () => {
    const { h, s, open, stop } = world()
    s.permission('p1')
    s.quiet(h.time.now())
    expect(open()).toEqual([NEEDS('Bash'), 'The turn has gone quiet'])
    s.settle('p1')
    expect(open()).toEqual(['The turn has gone quiet'])
    s.quiet(null)
    expect(open()).toEqual([])
    stop()
  })

  it('asked while the turn is quiet: both stand, and a sign of life leaves the request', () => {
    const { h, s, open, stop } = world()
    s.quiet(h.time.now())
    s.permission('p1')
    expect(open()).toEqual(['The turn has gone quiet', NEEDS('Bash')])
    s.quiet(null)
    expect(open()).toEqual([NEEDS('Bash')])
    stop()
  })

  it('a turn that ends with an error: both stand, and the message of the person closes the error alone', () => {
    const { s, open, stop } = world()
    s.permission('p1')
    s.ends({ isError: true, error: 'overloaded' })
    expect(open()).toEqual([NEEDS('Bash'), 'overloaded'])
    s.prompt()
    expect(open()).toEqual([NEEDS('Bash')])
    stop()
  })

  it('a request worfy withdraws at the end of the turn or with the agent closes its own item alone, and the wait still comes', () => {
    const { h, core, s, open, stop } = world()
    s.permission('p1')
    s.ends()
    s.settle('p1', 'cancelled')
    expect(open()).toEqual(['Finished its turn'])
    h.time.add(SESSION_WAIT_MS)
    core.tick()
    expect(open()).toEqual(['Finished its turn', 'Waits for you since the end of its turn'])
    s.prompt()
    s.question('q1', 'Which port?')
    s.send({ type: 'state', state: 'error', error: 'The agent exited', at: h.time.now() })
    s.settle('q1', 'cancelled')
    expect(open()).toEqual(['The agent exited'])
    stop()
  })

  it('/clear closes its item, though the Session goes on under another id', () => {
    const { s, open, stop } = world()
    s.permission('p1')
    s.ends()
    s.prompt()
    s.renamed('s-2', true)
    expect(open()).toEqual([])
    stop()
  })

  it('asked before the Session had its real id, it goes on under that id', () => {
    const { s, items, open, stop } = world()
    s.permission('p1')
    s.renamed('real', false)
    expect(open()).toEqual([NEEDS('Bash')])
    expect(items().map((item) => [item.subject.id, item.state])).toEqual([['s-1', 'closed'], ['real', 'new']])
    // The `init` of each next turn says nothing new.
    s.send({ type: 'init', cwd: ALPHA.path })
    s.settle('p1')
    expect(items()).toMatchObject([{ state: 'closed', events: 1 }, { state: 'closed', events: 1 }])
    stop()
  })

  it('asked in a scheduled run, it is the item of the Schedule while the run lasts, and of the Session once a person leads', () => {
    const { s, open, stop } = world()
    markRunSession('s-1')
    s.permission('p1')
    s.send({ type: 'init', cwd: ALPHA.path })
    expect(open()).toEqual([])
    unmarkRunSession('s-1')
    s.send({ type: 'init', cwd: ALPHA.path })
    expect(open()).toEqual([NEEDS('Bash')])
    stop()
  })

  it('the Session closes: its item too', () => {
    const { s, open, stop } = world()
    s.permission('p1')
    s.ends()
    s.send({ type: 'state', state: 'closed', error: null })
    expect(open()).toEqual([])
    stop()
  })

  /** worfy started again over `root`; the person's message to the resumed Session comes before its real id does (pending-…, src/main/agent/session.ts). */
  const again = (root: string) => {
    const two = world({ root, start: '2026-11-13T12:05:00Z' }, true)
    return {
      ...two,
      goesOn: () => {
        two.s.prompt()
        two.s.renamed('s-1', false)
      },
    }
  }

  it('a restart of worfy: the request died with the old process, its item stays until the agent goes on', () => {
    const root = join(temp, `restart-with-request-${roots++}`)
    const one = world({ root })
    one.s.permission('p1')
    one.s.ends()
    one.h.quit()
    one.s.settle('p1', 'cancelled')
    one.stop()

    const two = again(root)
    expect(two.open()).toEqual([NEEDS('Bash'), 'Finished its turn'])
    two.goesOn()
    expect(two.open()).toEqual(['Finished its turn'])
    two.stop()
  })

  it('a restart of worfy with a quiet turn: a message of the person closes the quiet of the old process', () => {
    const root = join(temp, `restart-with-quiet-prompt-${roots++}`)
    const one = world({ root })
    one.s.quiet(one.h.time.now())
    one.h.quit()
    one.stop()

    const two = again(root)
    expect(two.open()).toEqual(['The turn has gone quiet'])
    two.goesOn()
    expect(two.open()).toEqual([])
    two.stop()
  })

  it('a restart of worfy with a quiet turn: a request of the new process takes the item of the old one', () => {
    const root = join(temp, `restart-with-quiet-${roots++}`)
    const one = world({ root })
    one.s.quiet(one.h.time.now())
    one.h.quit()
    one.stop()

    const two = again(root)
    two.goesOn()
    two.s.permission('p1')
    expect(two.open()).toEqual([NEEDS('Bash')])
    two.s.settle('p1')
    expect(two.open()).toEqual([])
    two.stop()
  })

  it('a turn told quiet is told once: after a sleep the later time of its quiet is no news, dismissed or snoozed, today or tomorrow', () => {
    const { h, core, s, items, stop } = world()
    const quietAgain = () => {
      h.time.add(24 * 60 * MIN)
      s.quiet(h.time.now())
    }
    s.quiet(h.time.now())
    for (const state of ['seen', 'snoozed', 'dismissed'] as const) {
      core.mark(ALPHA.id, items()[0]!.id, state)
      const before = structuredClone(items())
      quietAgain()
      expect(items()).toEqual(before)
    }
    // The turn went on and is quiet anew: that is news.
    s.quiet(null)
    quietAgain()
    expect(items().map((item) => item.state)).toEqual(['dismissed', 'new'])
    stop()
  })

  it.each(['dismissed', 'snoozed'] as const)('an error the person %s does not take a request of that day; the next error goes into it', (state) => {
    const { core, s, items, states, stop } = world()
    s.ends({ isError: true, error: 'overloaded' })
    core.mark(ALPHA.id, items()[0]!.id, state)
    s.permission('p1')
    expect(states()).toEqual([['overloaded', state], [NEEDS('Bash'), 'new']])
    s.ends({ isError: true, error: 'overloaded again', at: items()[0]!.startedAt + 1 })
    expect(states()).toEqual([['overloaded again', state], [NEEDS('Bash'), 'new']])
    stop()
  })

  it('dismissed, it does not come back: not at the end of the turn, a message, or the answer to another request', () => {
    const { core, s, items, stop } = world()
    s.permission('p1')
    s.permission('p2', 'Write')
    core.mark(ALPHA.id, items()[0]!.id, 'dismissed')
    s.settle('p2')
    s.ends()
    s.prompt()
    s.ends({ isError: true, error: 'overloaded' })
    expect(items().map((item) => item.state)).toEqual(['dismissed'])
    s.settle('p1')
    expect(items().map((item) => item.state)).toEqual(['dismissed'])
    // The turn ended in it, so it is no item of a request any more: a new one gets its own.
    s.permission('p3')
    expect(items().map((item) => item.state)).toEqual(['dismissed', 'new'])
    stop()
  })

  it('dismissed yesterday, it does not come back in the item of today, when the request of today is answered', () => {
    const { h, core, s, states, items, stop } = world()
    s.permission('p1')
    core.mark(ALPHA.id, items()[0]!.id, 'dismissed')
    s.ends()
    h.time.add(24 * 60 * MIN)
    s.permission('p2', 'Write')
    s.settle('p2')
    expect(states()).toEqual([['Finished its turn', 'dismissed'], [NEEDS('Write'), 'closed']])
    stop()
  })

  it('snoozed, it stays so, and what a snooze «until it changes» looks at stays too; it closes with the last request', () => {
    const { core, s, items, stop } = world()
    s.permission('p1')
    s.permission('p2', 'Write')
    core.mark(ALPHA.id, items()[0]!.id, 'snoozed')
    s.ends()
    s.prompt()
    s.settle('p2')
    // The view wakes a snooze «until it changes» when the revision does (src/main/assistant/window/view.ts).
    expect(items()[0]).toMatchObject({ text: NEEDS('Bash'), state: 'snoozed', revision: 'p2' })
    s.ends()
    s.prompt()
    expect(items()[0]).toMatchObject({ text: NEEDS('Bash'), state: 'snoozed', revision: 'p2' })
    s.settle('p1')
    expect(items()[0]!.state).toBe('closed')
    stop()
  })

  it('seen, it stays seen when the answer to another request leaves it', () => {
    const { core, s, items, stop } = world()
    s.permission('p1')
    s.permission('p2', 'Write')
    core.mark(ALPHA.id, items()[0]!.id, 'seen')
    s.settle('p2')
    expect(items()).toMatchObject([{ text: NEEDS('Bash'), state: 'seen' }])
    stop()
  })
})

describe('every Project of the Machine', () => {
  it('the waits are counted for every Project with no window showing its Pipeline', async () => {
    const h = harness({ [ALPHA.path]: model(ALPHA.path, [owner('worfy-x', 1)]), [BETA.path]: model(BETA.path, [owner('worfy-y', 3), owner('worfy-y', 4)]) })
    const { core, stop } = installAttentionCore(h.sources)
    await settle()
    const waits = (projectId: string) => core.items(projectId).filter((item) => item.kind === 'waits').length
    expect([waits(ALPHA.id), waits(BETA.id)]).toEqual([1, 2])
    stop()
  })

  // worfy-polish 151: the start of the e2e Project of 682 Tickets (test/e2e/epic-frame.spec.ts) wrote the file 96
  // times, once per item, in the main process before the window became interactive.
  it('one read of a Project — 682 Tickets, 111 of them blocked or waiting — is one write of its file and one call of the listeners', async () => {
    const tickets = Array.from({ length: 682 }, (_, n) =>
      n % 7 === 6 ? ticket('worfy-big', n + 1, { state: 'blocked', statusRaw: 'blocked', blockedReason: 'waiting for review' }) : n % 49 === 0 ? owner('worfy-big', n + 1) : ticket('worfy-big', n + 1),
    )
    const h = harness({ [ALPHA.path]: model(ALPHA.path, tickets) })
    const files = h.sources.store
    const writes: (string | null)[] = []
    h.sources.store = { read: files.read, write: (scope, file) => (writes.push(scope), files.write(scope, file)) }
    let told = 0
    const { core, stop } = installAttentionCore(h.sources)
    core.subscribe((scope) => (scope === ALPHA.id ? (told += 1) : undefined))
    // The start keeps the new scope at once (its `since`); the workflow read comes after, from the hub.
    expect(writes.filter((scope) => scope === ALPHA.id)).toHaveLength(1)
    writes.length = 0
    await settle()
    expect(core.items(ALPHA.id).length).toBe(tickets.filter((each) => each.state === 'blocked').length)
    expect(core.items(ALPHA.id).length).toBe(111)
    expect(writes.filter((scope) => scope === ALPHA.id)).toHaveLength(1)
    expect(told).toBe(1)
    stop()
  })

  it('projectOfPath: a worktree inside a Project belongs to it, the longest folder wins, a folder of none is the Machine’s', () => {
    const nested = { id: 'p-nested', path: join(ALPHA.path, 'sub') }
    expect(projectOfPath([ALPHA, nested], join(ALPHA.path, 'sub', 'x'))).toBe('p-nested')
    expect(projectOfPath([ALPHA, nested], ALPHA.path)).toBe(ALPHA.id)
    expect(projectOfPath([ALPHA, nested], join(ALPHA.path, 'sub', '..', 'other'))).toBe(ALPHA.id)
    expect(projectOfPath([{ ...ALPHA, path: ALPHA.path + sep }], join(ALPHA.path, 'x'))).toBe(ALPHA.id)
    expect(projectOfPath([ALPHA], join(WORK, 'alphabet'))).toBeNull()
  })

  it('projectOfPath reads real paths: a folder reached through a link, or /var for /private/var on a Mac, is the Project’s', () => {
    const real = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-attention-real-')))
    const project = join(real, 'project')
    mkdirSync(join(project, 'sub'), { recursive: true })
    const link = join(real, 'link')
    symlinkSync(project, link, 'junction')
    expect(projectOfPath([{ id: 'p-real', path: link }], join(project, 'sub'))).toBe('p-real')
    expect(projectOfPath([{ id: 'p-real', path: project }], join(link, 'sub'))).toBe('p-real')
    // A cwd that is gone (a removed worktree) falls back to the path as it is.
    expect(projectOfPath([{ id: 'p-real', path: project }], join(project, 'gone'))).toBe('p-real')
    removeTree(real)
  })

  it('projectOfPath on Windows: backslashes, either case of the letters, a drive letter', () => {
    const projects = [{ id: 'p-win', path: 'C:\\Work\\Alpha' }]
    expect(projectOfPath(projects, 'c:\\work\\alpha\\.claude\\worktrees\\07', 'win32')).toBe('p-win')
    expect(projectOfPath(projects, 'C:/Work/Alpha', 'win32')).toBe('p-win')
    expect(projectOfPath(projects, 'C:\\Work\\Alphabet', 'win32')).toBeNull()
    expect(projectOfPath(projects, 'c:\\work\\alpha', 'darwin')).toBeNull()
  })
})

describe('catching up after the start', () => {
  it('a Ticket that came to wait while worfy was closed is an item after the start; one taken before is not taken again', async () => {
    const root = join(temp, 'restart-waits')
    const first = harness({ [ALPHA.path]: model(ALPHA.path, [owner('worfy-x', 1)]) }, { root })
    const one = installAttentionCore(first.sources)
    await settle()
    one.stop()

    const second = harness({ [ALPHA.path]: model(ALPHA.path, [owner('worfy-x', 1), owner('worfy-x', 2, '2026-11-13T20:00Z')]) }, { root, start: '2026-11-14T08:00:00Z' })
    const two = installAttentionCore(second.sources)
    await settle()
    expect(two.core.items(ALPHA.id).map((item) => [item.subject.id, item.events, item.startedAt])).toEqual([
      ['worfy-x/1', 1, Date.parse('2026-11-13T10:00Z')],
      ['worfy-x/2', 1, Date.parse('2026-11-13T20:00Z')],
    ])
    two.stop()
  })

  it('an Autopilot journal line written while worfy was closed is an item after the start; lines older than the core are history', async () => {
    const root = join(temp, 'restart-journal')
    const one = installAttentionCore(harness({}, { root, start: '2026-11-13T12:00:00Z' }).sources)
    one.stop()

    const journal = [[runStopped('2026-11-12T09:00:00.000Z', 'app-quit'), runStopped('2026-11-13T22:00:00.000Z')]]
    const two = installAttentionCore(harness({}, { root, start: '2026-11-14T08:00:00Z', journal }).sources)
    await settle()
    expect(two.core.items(ALPHA.id).map((item) => [item.kind, item.startedAt])).toEqual([['run-stopped', Date.parse('2026-11-13T22:00:00.000Z')]])
    two.stop()
  })

  it('a start over 14 days after the core began reads the journal back only 14 days: older lines, whose keys are gone, give no item again', async () => {
    const root = join(temp, 'restart-journal-old')
    const one = installAttentionCore(harness({}, { root, start: '2026-11-01T12:00:00Z' }).sources)
    one.stop()

    const journal = [[runStopped('2026-11-05T09:00:00.000Z'), runStopped('2026-11-20T09:00:00.000Z', 'app-quit')]]
    const two = installAttentionCore(harness({}, { root, start: '2026-11-25T08:00:00Z', journal }).sources)
    await settle()
    expect(two.core.items(ALPHA.id).map((item) => [item.kind, item.startedAt])).toEqual([['run-stopped', Date.parse('2026-11-20T09:00:00.000Z')]])
    two.stop()
  })

  it('a journal read to its end after the stop is taken no more: nothing is written into the data folder (worfy-polish ticket 620)', async () => {
    const root = join(temp, `stopped-in-the-read-${roots++}`)
    const h = harness({}, { root, journal: [[runStopped('2026-11-13T12:30:00.000Z')]] })
    const { core, stop } = installAttentionCore(h.sources)
    stop()
    removeTree(root)
    await settle()
    expect(core.items(ALPHA.id)).toEqual([])
    expect(existsSync(root)).toBe(false)
  })
})

describe('the stop of an Autopilot Run (ticket 23)', () => {
  const RUN = '2026-11-17T08-00-00-000Z-abcd'
  it('the item of a stop carries its reason in a field of its own and names it in words', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z', 'user-stop'))
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.stopReason, item.text])).toEqual([['run-stopped', 'user-stop', 'worfy-x: stopped by the user (user-stop)']])
    stop()
  })

  it('another stop carries its own reason; a Run that did its Tickets is still run-finished, with its reason', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z', 'main-red'))
    h.journalLine({ ...runStopped('2026-11-13T11:30:00.000Z', 'tickets-done'), run: 'run-2' } as JournalEvent)
    // Also after 24 h of passing 429s, which are not the Limits (worfy-polish ticket 425).
    h.journalLine({ ...runStopped('2026-11-13T11:40:00.000Z', 'limits-timeout'), run: 'run-3' } as JournalEvent)
    expect(core.items(ALPHA.id).map((item) => [item.subject.id, item.kind, item.stopReason, item.text])).toEqual([
      [RUN, 'run-stopped', 'main-red', 'worfy-x: main was red, so the stuck Ticket was not continued (main-red)'],
      ['run-2', 'run-finished', 'tickets-done', 'worfy-x: every Ticket of the Run is done (tickets-done)'],
      ['run-3', 'run-stopped', 'limits-timeout', 'worfy-x: the wait for the Limits or the API ended (limits-timeout)'],
    ])
    stop()
  })

  it('a stop glued into an item of the Run gives it the reason; a reason this build does not know stays text only', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.journalLine({ kind: 'ticket-set-aside', at: '2026-11-13T10:00:00.000Z', run: RUN, project: ALPHA.id, epic: 'worfy-x', ticket: '03', cause: 'no-progress', attempts: 2 } as unknown as JournalEvent)
    expect(core.items(ALPHA.id)[0]?.stopReason).toBeUndefined()
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z', 'user-force-stop'))
    expect(core.items(ALPHA.id).map((item) => [item.kind, item.events, item.stopReason, item.text])).toEqual([['run-stopped', 2, 'user-force-stop', 'worfy-x: force-stopped by the user (user-force-stop)']])
    h.journalLine({ ...runStopped('2026-11-13T11:30:00.000Z', 'some-later-reason'), run: 'run-3' } as JournalEvent)
    const later = core.items(ALPHA.id).find((item) => item.subject.id === 'run-3')
    expect(later).toMatchObject({ kind: 'run-stopped', text: 'worfy-x: some-later-reason' })
    expect(later).not.toHaveProperty('stopReason')
    stop()
  })

  it('a line of the Run glued in after its stop takes the reason away: the item is no longer a stop', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z', 'user-stop'))
    h.journalLine({ kind: 'session-error', at: '2026-11-13T11:05:00.000Z', run: RUN, project: ALPHA.id, epic: 'worfy-x', message: 'the Session failed' } as unknown as JournalEvent)
    const [item] = core.items(ALPHA.id)
    expect([item?.kind, item?.events, item?.text]).toEqual(['session-error', 2, 'worfy-x: the Session failed'])
    expect(item).not.toHaveProperty('stopReason')
    stop()
  })

  it('a project rule that matches the reason id in the text still matches', async () => {
    const h = harness({})
    const { core, stop } = installAttentionCore(h.sources)
    h.journalLine(runStopped('2026-11-13T11:00:00.000Z', 'blocked-tickets'))
    expect(core.items(ALPHA.id)[0]?.text).toContain('blocked-tickets')
    stop()
  })

  it('a file of items written before the field reads, and so does a reason a later build wrote', async () => {
    const root = join(temp, 'stop-reason-old-file')
    const item = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      source: 'autopilot',
      projectId: ALPHA.id,
      subject: { kind: 'run', id, label: 'Autopilot · worfy-x' },
      kind: 'run-stopped',
      text: 'worfy-x: user-stop',
      startedAt: Date.parse('2026-11-13T11:00:00.000Z'),
      updatedAt: Date.parse('2026-11-13T11:00:00.000Z'),
      revision: 'r1',
      state: 'new',
      duty: null,
      events: 1,
      ...extra,
    })
    const store = attentionFileStore(attentionPaths((id) => join(root, 'projects', id), root))
    mkdirSync(join(root, 'projects', ALPHA.id), { recursive: true })
    writeFileSync(
      join(root, 'projects', ALPHA.id, 'assistant-items.json'),
      JSON.stringify({ since: Date.parse('2026-11-13T09:00:00.000Z'), items: [item('old'), item('newer', { stopReason: 'some-later-reason' })], seen: {}, conditions: [] }),
    )
    const read = store.read(ALPHA.id)
    expect(read?.items.map((each) => [each.id, each.stopReason])).toEqual([
      ['old', undefined],
      ['newer', 'some-later-reason'],
    ])
    // A build before the field: the same schema without it drops the field and reads the item.
    const before = attentionItemSchema.omit({ stopReason: true })
    expect(before.parse(item('x', { stopReason: 'user-stop' }))).not.toHaveProperty('stopReason')
  })
})
