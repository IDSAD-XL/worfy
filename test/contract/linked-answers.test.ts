// The answers and pushes that quote the agent beside worfy's own words go to a Linked machine masked (worfy-polish ticket
// 290): the names of a terminal's live Sessions, the state of Autopilot, the history of a Schedule, a Run's timeline, the
// error of a call. A window of this Machine gets each as it is. Each domain's own handlers run over a stand-in of its
// service and Sessions whose Masking is real (test/masked-sessions.ts).
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorTextForLinked, linkedAnswer, NOT_SHOWN } from '../../src/main/agent/client-events'
import type { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import type { RunSubscriber } from '../../src/main/flight-recorder/service'
import { autopilotHandlers } from '../../src/main/ipc/autopilot'
import { claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { projectPulseHandlers } from '../../src/main/ipc/project-pulse'
import { runsHandlers } from '../../src/main/ipc/runs'
import { schedulesHandlers } from '../../src/main/ipc/schedules'
import { workTrackHandlers } from '../../src/main/ipc/work-track'
import { setErrorMasking } from '../../src/main/link/caller'
import { PushScheduler } from '../../src/main/push/scheduler'
import type { ScheduleStore } from '../../src/main/schedules/store'
import type { WorkTrackSubscriber } from '../../src/main/work-track/service'
import { journalFacts } from '../../src/shared/flight-recorder/from-journal'
import { buildTimeline, type Span } from '../../src/shared/flight-recorder/spans'
import type { AutopilotState } from '../../src/shared/ipc/autopilot'
import type { LiveSession } from '../../src/shared/ipc/claude-home'
import type { ProjectPulseState } from '../../src/shared/ipc/project-pulse'
import { applyRunPatch, diffRunView, type RunPatch, type RunView } from '../../src/shared/ipc/runs'
import type { WorkTrackView } from '../../src/shared/ipc/work-track'
import { SCHEDULE_REASON_MAX, type Schedule, type ScheduledRun } from '../../src/shared/schedules/schedule'
import { BY_HAND, callsOf, leaks, maskedSessions, TABLE, TOKEN, type Calls, type MaskedStandIn } from '../masked-sessions'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const PROJECT = 'demo-00000011'
const ID = '0d6f4c9e-1111-4222-8333-944455556666'
const RUN = '2026-10-17T22-29-32-707Z-58e783'

let root: string
let repo: string
let stand: MaskedStandIn

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-linked-answers-')))
  repo = join(root, 'demo')
  mkdirSync(repo)
  stand = maskedSessions(root)
  stand.add(ID, repo)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  setErrorMasking((_input, error) => error)
  vi.restoreAllMocks()
  removeTestTree(root)
})

/** Runs `ask`, and says whether a table was read for it: with a window alone nothing is masked. */
const tablesRead = async (ask: () => Promise<unknown>): Promise<number> => {
  const tables = vi.spyOn(stand.store, 'table')
  await ask()
  return tables.mock.calls.length
}

describe('the live Sessions of a terminal', () => {
  const session = (name: string | undefined, sessionId = ID): LiveSession => ({ pid: 7, sessionId, cwd: repo, status: 'idle', ...(name === undefined ? {} : { name }) })
  let live: () => Promise<LiveSession[]>
  let push: PushScheduler
  let calls: Calls

  beforeEach(async () => {
    live = async () => [session(`${BY_HAND} and ${TOKEN}`), session(undefined, 'other')]
    const registry = { live: () => live(), sessions: async () => ({ live: await live(), history: [] }), worktrees: async () => [], subscribe: async () => () => undefined } as unknown as ClaudeHomeRegistry
    push = new PushScheduler()
    const subscriptions = { subscribe: async () => undefined } as never
    calls = await callsOf(claudeHomeHandlers(registry, subscriptions, undefined, () => [{ path: repo }], undefined, undefined, undefined, undefined, push, async () => stand.sessions.masking))
  })
  afterEach(() => push.dispose())

  type Answer = { live: LiveSession[] }
  /** The names in an answer, of a subscription's too. */
  const names = (answer: unknown): (string | undefined)[] => ('result' in (answer as object) ? (answer as { result: { value: Answer } }).result.value : (answer as Answer)).live.map((each) => each.name)

  it.each(['claudeHome.live', 'claudeHome.sessions', 'claudeHome.watchLive'])('%s: a Linked machine reads their names masked, a window as they are', async (channel) => {
    const there = await calls.there(channel, { projectRoot: repo })
    expect(names(there)).toEqual(['‹SECRET_1› and ‹API_KEY_1›', undefined])
    expect(leaks(there)).toEqual([])
    expect(names(await calls.here(channel, { projectRoot: repo }))).toEqual([`${BY_HAND} and ${TOKEN}`, undefined])
  })

  it('no name is masked for a window', async () => {
    expect(await tablesRead(() => calls.here('claudeHome.live', { projectRoot: repo }))).toBe(0)
  })

  it('a read that fails tells a subscribed Linked machine the error masked, a window as it is', async () => {
    setErrorMasking((input, error) => errorTextForLinked(stand.sessions, [{ path: repo }], input, error))
    live = () => Promise.reject(new Error(`EACCES: ${TOKEN}`))
    expect(await calls.there('claudeHome.watchLive', { projectRoot: repo })).toMatchObject({ result: { ok: false, error: 'EACCES: ‹API_KEY_1›' } })
    expect(await calls.here('claudeHome.watchLive', { projectRoot: repo })).toMatchObject({ result: { ok: false, error: `EACCES: ${TOKEN}` } })
  })
})

describe('the live Sessions of every Project', () => {
  const session = (sessionId: string, name?: string): LiveSession => ({ pid: 7, sessionId, cwd: repo, status: 'busy', ...(name === undefined ? {} : { name }) })
  const state = (word: string): ProjectPulseState => ({
    projects: [
      { projectId: PROJECT, live: [session(ID, `${word} ${BY_HAND} and ${TOKEN}`), session('of-a-terminal', `${word} kestrel`), session('unnamed')], busy: 3 },
      { projectId: 'other-1', live: [session('elsewhere', `${word} kestrel`)], busy: 1 },
      { projectId: 'gone-1', live: [session('nowhere', TOKEN)], busy: 1 },
    ],
  })
  const names = (heard: unknown): (string | undefined)[][] => (heard as ProjectPulseState).projects.map((project) => project.live.map((each) => each.name))

  it('projectPulse.get and projectPulse.changed: a Linked machine gets their names masked, each by its Session or its Project, a window as they are', async () => {
    const other = join(root, 'other')
    stand.byCwd.set(repo, { level: 'secrets', ownWords: ['kestrel'] })
    const send: ((next: ProjectPulseState) => void)[] = []
    const hub = { subscribe: async (_sender: unknown, listener: (next: ProjectPulseState) => void) => (send.push(listener), state('first')), unsubscribe: () => undefined }
    const calls = await callsOf(
      projectPulseHandlers(
        () => hub as never,
        () => new Set(),
        () => stand.sessions,
        () => [{ id: PROJECT, path: repo }, { id: 'other-1', path: other }],
      ),
    )
    const masked = (word: string) => [[`${word} ‹SECRET_1› and ‹API_KEY_1›`, `${word} ‹WORD_1›`, undefined], [`${word} kestrel`], [NOT_SHOWN]]
    expect(await tablesRead(async () => expect(await calls.here('projectPulse.get', undefined)).toEqual(state('first')))).toBe(0)
    const there = await calls.there('projectPulse.get', undefined)
    expect(names(there)).toEqual(masked('first'))
    expect(leaks(there)).toEqual([])
    for (const listener of send) listener(state('next'))
    expect(calls.heardHere('projectPulse.changed')).toEqual([state('next')])
    const heard = calls.heardThere('projectPulse.changed')
    expect(heard.map(names)).toEqual([masked('next')])
    expect(leaks(heard)).toEqual([])
  })
})

describe('the Work track', () => {
  const at = '2026-03-06T12:00:00.000Z'
  const fact = (id: string, session: string | null, title: string): WorkTrackView['facts'][number] => ({ id, kind: 'subagent', start: at, end: null, outcome: null, session, source: 'transcript', title })
  const view = (word: string): WorkTrackView => ({
    projectId: PROJECT,
    period: { kind: 'day', start: at },
    now: at,
    // The words of two Sessions may be the same; a fact of no Session keeps its title.
    facts: [fact('e', 'closed', `${word} ${BY_HAND}`), fact('a', ID, `${word} ${BY_HAND}`), fact('b', ID, `look for ${TOKEN}`), fact('c', 'closed', `${word} kestrel`), fact('d', null, 'kestrel #7')],
    sessions: [{ id: ID, name: `${word} ${TOKEN}`, vendor: 'claude', hidden: false, archived: false }],
    gaps: [{ source: 'transcript', start: at, end: at, why: `cannot read: ${TABLE} kestrel` }],
    summary: { workMs: 0, byEpic: [], prsMerged: 0, runs: 0, gaps: [{ source: 'transcript', start: 0, end: 1, why: [`cannot read: ${TABLE} kestrel`] }], gapCount: 1, days: [] },
    loading: [],
  })
  const masked = (word: string): WorkTrackView => {
    const plain = view(word)
    const why = 'cannot read: password,id\n‹PASSWORD_1›,1 ‹WORD_1›'
    return {
      ...plain,
      facts: [fact('e', 'closed', `${word} ${BY_HAND}`), fact('a', ID, `${word} ‹SECRET_1›`), fact('b', ID, 'look for ‹API_KEY_1›'), fact('c', 'closed', `${word} ‹WORD_1›`), fact('d', null, 'kestrel #7')],
      sessions: [{ ...plain.sessions[0]!, name: `${word} ‹API_KEY_1›` }],
      gaps: [{ ...plain.gaps[0]!, why }],
      summary: { ...plain.summary, gaps: [{ ...plain.summary.gaps[0]!, why: [why] }] },
    }
  }
  const INPUT = { projectId: PROJECT, period: { kind: 'day', start: at } }

  it('workTrack.read, workTrack.watch and workTrack.changed: a Linked machine gets the names of Sessions and Subagents and the errors masked, a window as they are', async () => {
    stand.byCwd.set(repo, { level: 'secrets', ownWords: ['kestrel'] })
    const subscribers: WorkTrackSubscriber[] = []
    const service = { read: async () => view('read'), watch: async (_project: string, _period: unknown, subscriber: WorkTrackSubscriber) => (subscribers.push(subscriber), { view: view('watch'), live: true }), unwatch: () => true, drop: () => undefined }
    const calls = await callsOf(
      workTrackHandlers(
        async () => service,
        () => [{ id: PROJECT, path: repo }],
        () => stand.sessions,
      ),
    )
    expect(await calls.there('workTrack.read', INPUT)).toEqual(masked('read'))
    expect(await calls.there('workTrack.watch', INPUT)).toEqual({ view: masked('watch'), live: true })
    expect(
      await tablesRead(async () => {
        expect(await calls.here('workTrack.read', INPUT)).toEqual(view('read'))
        expect(await calls.here('workTrack.watch', INPUT)).toEqual({ view: view('watch'), live: true })
      }),
    ).toBe(0)
    for (const subscriber of subscribers) subscriber.send(view('changed'))
    expect(calls.heardThere('workTrack.changed')).toEqual([masked('changed')])
    expect(calls.heardHere('workTrack.changed')).toEqual([view('changed')])
  })
})

describe('the state of Autopilot', () => {
  const STATE: AutopilotState = {
    projectId: PROJECT,
    epic: 'demo',
    status: 'stopped',
    wave: 1,
    backgroundTasks: 1,
    resumesAt: null,
    reason: 'session-error',
    message: `The Session stopped: ${BY_HAND} refused ${TOKEN}`,
    resumable: [],
    stopping: false,
    ticketsInWork: 0,
    harnessBehind: null,
    revision: 1,
  }

  it.each(['start', 'stop', 'forceStop', 'queue', 'startNow', 'resume', 'discard', 'include', 'state'])('autopilot.%s answers a Linked machine through the masking, a window with the state itself', async (name) => {
    const state = () => STATE
    const autopilot = { state, start: async () => STATE, stop: state, forceStop: async () => STATE, editQueue: state, startNow: async () => STATE, resumeCutOff: async () => STATE, discardCutOff: state, includeChecked: state }
    const calls = await callsOf(autopilotHandlers(() => autopilot as never, undefined, (given) => ({ ...given, message: 'masked' })))
    const input = { projectId: PROJECT, ...(name === 'start' ? { epic: 'demo' } : name === 'queue' ? { add: 'next' } : name === 'include' ? { epic: 'demo', ticket: 4 } : {}) }
    expect(await calls.there(`autopilot.${name}`, input)).toEqual({ ...STATE, message: 'masked' })
    expect(await calls.here(`autopilot.${name}`, input)).toEqual(STATE)
  })
})

describe('the error of a call that names a folder', () => {
  const projects = [{ id: PROJECT, path: '/demo' }, { id: 'other-1', path: '/other' }]
  const told = (input: unknown, error: string): string => errorTextForLinked(stand.sessions, projects, input, error)

  beforeEach(() => {
    stand.byCwd.set('/demo', { level: 'secrets', ownWords: ['kestrel'] })
    stand.byCwd.set('/other', { level: 'secrets', ownWords: ['osprey'] })
    // A relative path means the folder the app itself runs in, which may lie in a Project.
    stand.byCwd.set('src/main.ts', { level: 'secrets' })
    // As the app has it: no settings outside every Project.
    Object.assign(stand.sessions.masking!, { settings: (cwd: string) => stand.byCwd.get(cwd) ?? null })
  })

  it.each([
    ['a relative one', { path: 'src/main.ts' }],
    ['one outside every Project', { cwd: '/elsewhere' }],
    ['both', { cwd: '/elsewhere', path: 'src/main.ts' }],
  ])('%s: is masked by every Project in turn', (_name, input) => {
    const text = told(input, `ENOENT: Kestrel, Osprey and ${TOKEN}`)
    expect(text).toMatch(/^ENOENT: ‹WORD_\d›, ‹WORD_\d› and ‹API_KEY_\d›$/)
  })

  it('a folder of a Project beside a relative path: that Project masks it', () => {
    expect(told({ projectRoot: '/demo', path: 'src/main.ts' }, 'Kestrel and Osprey')).toBe('‹WORD_1› and Osprey')
    expect(told({ path: '/demo' }, 'Kestrel and Osprey')).toBe('‹WORD_1› and Osprey')
  })

  it('a live Session is masked by its own table, with a relative path beside it too', () => {
    stand.byCwd.set(repo, { level: 'secrets' })
    expect(told({ sessionId: ID, path: 'src/main.ts' }, `no ${BY_HAND}`)).toBe('no ‹SECRET_1›')
  })

  it('settings that cannot be read show no text', () => {
    Object.assign(stand.sessions.masking!, {
      settings: () => {
        throw new Error('EACCES')
      },
    })
    expect(told({ cwd: '/demo' }, `ENOENT ${TOKEN}`)).toBe(NOT_SHOWN)
  })

  // worfy-polish ticket 299: masked by the other Project's words alone, the text would show the words of this one.
  it('settings that cannot be read show no text, though the Projects on the list have theirs read', () => {
    Object.assign(stand.sessions.masking!, {
      settings: (cwd: string) => {
        if (cwd === '/demo') throw new Error('EACCES')
        return stand.byCwd.get(cwd) ?? null
      },
    })
    expect(errorTextForLinked(stand.sessions, [projects[1]!], { cwd: '/demo' }, 'ENOENT: Kestrel')).toBe(NOT_SHOWN)
  })
})

describe('the runs of a Schedule', () => {
  const run = (outcome: ScheduledRun['outcome'], sessionId: string | null = ID): ScheduledRun => ({
    id: '11111111-1111-4111-8111-111111111111',
    plannedAt: 1,
    kind: 'scheduled',
    startedAt: 1,
    endedAt: 2,
    outcome,
    sessionId,
    nodeId: null,
    worktree: null,
    branch: null,
    pr: null,
  })
  let runs: ScheduledRun[]
  let calls: Calls
  const schedule = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Nightly',
    slug: 'nightly',
    projectId: PROJECT,
    vendor: 'claude',
    model: 'claude-opus-5-5',
    modelAlias: null,
    prompt: `Rotate ${TOKEN}`,
    rule: { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'UTC' },
    limits: 'global',
    consent: null,
    paused: null,
  }

  beforeEach(async () => {
    const store = { list: () => [schedule as unknown as Schedule], get: () => schedule as unknown as Schedule, history: () => runs, stateOf: () => 'Active', nextOf: () => null }
    calls = await callsOf(
      schedulesHandlers({
        store: () => store as unknown as ScheduleStore,
        projects: () => [{ id: PROJECT, path: repo }, { id: 'other-1', path: '/other' }],
        sessions: () => stand.sessions,
        machineName: () => undefined,
        runNow: async () => undefined,
        removeWorktree: async () => undefined,
        place: async () => ({ ok: true, repositories: [] }),
        now: () => 1,
      }),
    )
  })

  const outcomes = async (ask: Calls['here']): Promise<unknown[]> => ((await ask('schedules.history', { id: schedule.id })) as { runs: ScheduledRun[] }).runs.map((each) => each.outcome)

  it('schedules.history: why a run failed, waited or was skipped is masked by the table of its Session', async () => {
    runs = [
      run({ kind: 'error', reason: `${BY_HAND} refused ${TOKEN}` }),
      run({ kind: 'needs-you', reason: `Asks: ${TABLE}` }),
      run({ kind: 'skipped', reason: 'Limits', detail: `no ${TOKEN}` }, null),
      run({ kind: 'done' }),
      run(null),
    ]
    const there = await outcomes(calls.there)
    expect(there).toEqual([
      { kind: 'error', reason: '‹SECRET_1› refused ‹API_KEY_1›' },
      { kind: 'needs-you', reason: 'Asks: password,id\n‹PASSWORD_1›,1' },
      { kind: 'skipped', reason: 'Limits', detail: 'no ‹API_KEY_1›' },
      { kind: 'done' },
      null,
    ])
    expect(await outcomes(calls.here)).toEqual(runs.map((each) => each.outcome))
  })

  // worfy-polish ticket 523: the reason is the output of the Project's own profile script, whatever the run ended with.
  it.each([null, { kind: 'done' }, { kind: 'timed-out' }, { kind: 'error', reason: 'no branch' }, { kind: 'skipped', reason: 'Limits', detail: 'later' }, { kind: 'skipped', reason: 'Limits' }] as ScheduledRun['outcome'][])(
    'why a run went without the skills of the Project is masked, with the outcome %j',
    async (outcome) => {
      const words = `the profile script failed: ${BY_HAND} ${TOKEN}`
      runs = [{ ...run(outcome), skillsMissing: words }]
      const missing = async (ask: Calls['here']): Promise<unknown[]> => {
        const history = (await ask('schedules.history', { id: schedule.id })) as { runs: ScheduledRun[] }
        const list = (await ask('schedules.list', undefined)) as { schedules: { lastRun: ScheduledRun }[] }
        return [history.runs[0]!, list.schedules[0]!.lastRun].map((each) => each.skillsMissing)
      }
      expect(await missing(calls.there)).toEqual(Array(2).fill('the profile script failed: ‹SECRET_1› ‹API_KEY_1›'))
      expect(await outcomes(calls.there)).toEqual([outcome])
      expect(await missing(calls.here)).toEqual([words, words])
    },
  )

  it('a run without a Session is masked by the Project it went in, not by the one its Schedule has now (worfy-polish ticket 465)', async () => {
    stand.byCwd.set('/other', { level: 'secrets', ownWords: ['osprey'] })
    const failed = run({ kind: 'error', reason: 'no branch Osprey' }, null)
    runs = [{ ...failed, projectId: 'other-1' }]
    expect(await outcomes(calls.there)).toEqual([{ kind: 'error', reason: 'no branch ‹WORD_1›' }])
    expect(await calls.there('schedules.list', undefined)).toMatchObject({ schedules: [{ lastRun: { outcome: { reason: 'no branch ‹WORD_1›' } } }] })
    runs = [failed]
    expect(await outcomes(calls.there)).toEqual([{ kind: 'error', reason: 'no branch Osprey' }])
  })

  it('how a run that still closes ended is not sent: it goes there, masked, once it is the outcome (worfy-polish ticket 396)', async () => {
    runs = [{ ...run(null), closing: { at: 2, outcome: { kind: 'error', reason: `${BY_HAND} refused ${TOKEN}` } }, skillsMissing: `no ${TOKEN}` }]
    expect(await calls.there('schedules.history', { id: schedule.id })).toEqual({ runs: [{ ...run(null), skillsMissing: 'no ‹API_KEY_1›' }] })
    expect(await calls.there('schedules.list', undefined)).toMatchObject({ schedules: [{ lastRun: { outcome: null } }] })
    expect(JSON.stringify(await calls.there('schedules.list', undefined))).not.toContain('closing')
  })

  it('schedules.list: the prompt and the last run are masked, and the Schedule’s name stays', async () => {
    runs = [run({ kind: 'error', reason: `no ${TOKEN}` })]
    const first = async (ask: Calls['here']) => ((await ask('schedules.list', undefined)) as { schedules: unknown[] }).schedules[0]
    expect(await first(calls.there)).toMatchObject({ name: 'Nightly', prompt: 'Rotate ‹API_KEY_1›', lastRun: { outcome: { reason: 'no ‹API_KEY_1›' } } })
    expect(await first(calls.here)).toMatchObject({ prompt: `Rotate ${TOKEN}`, lastRun: { outcome: { reason: `no ${TOKEN}` } } })
    expect(await tablesRead(() => calls.here('schedules.list', undefined))).toBe(0)
  })

  it('a reason that grew over its limit when masked is cut, not refused', async () => {
    const long = `${'x'.repeat(SCHEDULE_REASON_MAX - BY_HAND.length - 1)} ${BY_HAND}`
    runs = [run({ kind: 'error', reason: long })]
    expect(await outcomes(calls.there)).toEqual([{ kind: 'error', reason: `${'x'.repeat(SCHEDULE_REASON_MAX - BY_HAND.length - 1)} ` }])
  })
})

describe('a Run of Autopilot', () => {
  const span = (over: Partial<Span>): Span => ({
    id: 'run',
    kind: 'run',
    subkind: null,
    lane: 'tree',
    parent: null,
    name: RUN,
    start: 0,
    end: 1,
    until: 1,
    segments: [],
    outcome: 'ok',
    reason: null,
    attempt: 1,
    retryOf: null,
    links: { run: RUN },
    startSource: null,
    endSource: null,
    lost: null,
    note: null,
    stages: [],
    waitCause: null,
    ...over,
  })
  const wave = span({ id: 'wave:1', kind: 'wave', name: 'Wave 1', links: { run: RUN, wave: 1, session: ID } })
  const VIEW: RunView = {
    projectId: PROJECT,
    run: RUN,
    epic: 'e',
    timeline: {
      runId: RUN,
      live: true,
      now: 2,
      spans: [
        span({ outcome: 'failed', reason: `session-error: ${TABLE}` }),
        wave,
        span({ id: 'script:1', kind: 'script', name: `curl ${TOKEN}`, note: `by ${BY_HAND}`, reason: 'no end in sources', links: { run: RUN, session: ID } }),
      ],
      blocks: [{ ticket: 'e/01', at: 1, until: 2, reason: `needs ${TOKEN}`, waits: 'owner', cleared: false, source: 'journal' }],
      orchestratorMarks: [{ kind: 'refused-dialog', at: 1, text: `Bash echo ${BY_HAND}` }],
    },
    summary: { topStages: [], waits: [], work: [], workNote: 'summed; parallel', runDuration: 0 },
    github: { state: 'no-answer', at: 1, reason: `gh: ${TOKEN}` },
    repoUrl: null,
    profileReason: `no profile: ${TOKEN}`,
    skippedLines: 0,
    error: `EACCES ${TOKEN}`,
    autoApproval: { decisions: [{ at: 't', mode: 'on', outcome: 'allow', rule: 'outside', tool: 'Bash', targets: [`/tmp/${BY_HAND}`], command: `echo ${TOKEN}` }], shadowSoFar: null, all: [{ at: 't', mode: 'all', outcome: 'allow', rule: 'mode-all', tool: 'Bash', targets: [`/tmp/${BY_HAND}`], command: `rm ${TOKEN}` }] },
    guard: [{ at: 't', rule: 'r', tool: 'Bash', command: `rm ${BY_HAND}` }],
    rev: 1,
  }
  const MASKED = {
    timeline: {
      spans: [{ id: 'run', name: RUN, reason: 'session-error: password,id\n‹PASSWORD_1›,1' }, { id: 'wave:1', name: 'Wave 1' }, { id: 'script:1', name: 'curl ‹API_KEY_1›', note: 'by ‹SECRET_1›', reason: 'no end in sources' }],
      blocks: [{ ticket: 'e/01', reason: 'needs ‹API_KEY_1›', waits: 'owner' }],
      orchestratorMarks: [{ text: 'Bash echo ‹SECRET_1›' }],
    },
    github: { reason: 'gh: ‹API_KEY_1›' },
    profileReason: 'no profile: ‹API_KEY_1›',
    error: 'EACCES ‹API_KEY_1›',
    autoApproval: { decisions: [{ targets: ['/tmp/‹SECRET_1›'], command: 'echo ‹API_KEY_1›' }], all: [{ targets: ['/tmp/‹SECRET_1›'], command: 'rm ‹API_KEY_1›' }] },
    guard: [{ command: 'rm ‹SECRET_1›' }],
  }
  let calls: Calls
  let subscribers: RunSubscriber[]

  beforeEach(async () => {
    subscribers = []
    const service = { list: async () => [], open: async (_project: string, _run: string, subscriber: RunSubscriber) => (subscribers.push(subscriber), VIEW), close: () => true, drop: () => undefined, retry: async () => VIEW }
    calls = await callsOf(runsHandlers(async () => service, () => [{ id: PROJECT, path: repo }], () => stand.sessions))
  })

  it('runs.open, runs.retry and runs.changed give a Linked machine every text masked, a window the view as it is', async () => {
    for (const channel of ['runs.open', 'runs.retry']) {
      const there = await calls.there(channel, { projectId: PROJECT, run: RUN })
      expect(there).toMatchObject(MASKED)
      expect(leaks(there)).toEqual([])
      expect(await calls.here(channel, { projectId: PROJECT, run: RUN })).toEqual(VIEW)
    }
    for (const subscriber of subscribers) subscriber.send(VIEW)
    expect(calls.heardThere('runs.changed')).toEqual([expect.objectContaining(await calls.there('runs.open', { projectId: PROJECT, run: RUN }) as object)])
    expect(calls.heardHere('runs.changed')).toEqual([VIEW])
    // GitHub answered, and the Profile could not say for which account.
    subscribers[0]!.send({ ...VIEW, github: { state: 'answered', at: 1, account: null, accountReason: `profile: ${TOKEN}` } })
    expect(calls.heardThere('runs.changed').at(-1)).toMatchObject({ github: { accountReason: 'profile: ‹API_KEY_1›' } })
  })

  it('runs.patched makes of the masked view before it the masked view after it', async () => {
    const before = (await calls.there('runs.open', { projectId: PROJECT, run: RUN, patches: true })) as RunView
    await calls.here('runs.open', { projectId: PROJECT, run: RUN, patches: true })
    const [linked, window] = subscribers
    const after: RunView = {
      ...VIEW,
      rev: 2,
      error: `again ${TOKEN}`,
      timeline: {
        ...VIEW.timeline,
        now: 5,
        // The Wave that names the Session did not change, so the patch does not hold it.
        spans: [...VIEW.timeline.spans, span({ id: 'gate:1', kind: 'gate', name: 'gate fast', reason: `${BY_HAND} is red` })],
        blocks: [{ ...VIEW.timeline.blocks[0]!, reason: `now ${BY_HAND}` }],
        orchestratorMarks: [...VIEW.timeline.orchestratorMarks, { kind: 'refused-dialog', at: 2, text: `Bash cat ${BY_HAND}` }],
      },
    }
    const patch = diffRunView({ ...VIEW, rev: 1 }, { ...after, rev: 2 })
    linked!.patch!(patch)
    window!.patch!(patch)
    expect(calls.heardHere('runs.patched')).toEqual([patch])
    const [heard] = calls.heardThere('runs.patched') as RunPatch[]
    expect(leaks(heard)).toEqual([])
    const made = applyRunPatch(before, heard!)
    expect(made).toMatchObject({ error: 'again ‹API_KEY_1›', timeline: { blocks: [{ reason: 'now ‹SECRET_1›' }], orchestratorMarks: [{}, { text: 'Bash cat ‹SECRET_1›' }] } })
    expect(made.timeline.spans.map((each) => each.reason)).toEqual([...before.timeline.spans.map((each) => each.reason), '‹SECRET_1› is red'])
  })

  // Every table names its values from 1 on (worfy-polish ticket 599).
  describe('of two Sessions, each of which hides a value of its own as its first', () => {
    const SECOND = '0d6f4c9e-1111-4222-8333-944455556667'
    const OTHER = 'Kestrel'
    const LATER = 'Merganser'
    const table = (id: string) => stand.store.table({ vendor: 'claude', id })
    const hide = (id: string, value: string): string => {
      const own = table(id)
      const placeholder = own.hide(value)
      stand.store.saveTable({ vendor: 'claude', id }, own)
      return placeholder
    }
    const script = (id: string, session: string, note: string): Span => span({ id, kind: 'script', name: 'make', note, links: { run: RUN, session } })
    const viewOf = (spans: Span[], over: Partial<RunView> = {}): RunView => ({ ...VIEW, error: null, profileReason: null, ...over, timeline: { ...VIEW.timeline, spans, blocks: [], orchestratorMarks: [] } })
    const notes = (view: RunView): (string | null)[] => view.timeline.spans.map((each) => each.note)
    const open = async (view: RunView, retried = view): Promise<RunView> => {
      const service = { list: async () => [], open: async (_project: string, _run: string, subscriber: RunSubscriber) => (subscribers.push(subscriber), view), close: () => true, drop: () => undefined, retry: async () => retried }
      calls = await callsOf(runsHandlers(async () => service, () => [{ id: PROJECT, path: repo }], () => stand.sessions))
      return (await calls.there('runs.open', { projectId: PROJECT, run: RUN, patches: true })) as RunView
    }
    const BOTH = [script('a', ID, `for ${BY_HAND}`), script('b', SECOND, `for ${OTHER}`)]

    it('the two values have two names, in a text of no Session too, and a value of both has one', async () => {
      expect([hide(SECOND, OTHER), table(ID).hide(BY_HAND)]).toEqual(['\u2039SECRET_1\u203a', '\u2039SECRET_1\u203a'])
      hide(SECOND, BY_HAND)
      const there = await open(viewOf([...BOTH, script('c', SECOND, `for ${BY_HAND}`), script('d', SECOND, 'the agent wrote \u2039SECRET_1\u203a')], { error: `${BY_HAND} and ${OTHER} are red` }))
      expect(notes(there)).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a', 'for \u2039SECRET_1\u203a', 'the agent wrote \u2039SECRET_2\u203a'])
      expect(there.error).toBe('\u2039SECRET_1\u203a and \u2039SECRET_2\u203a are red')
    })

    it('and keep them in every change of the open Run, while the tables grow and a Session comes', async () => {
      const first = viewOf([BOTH[0]!])
      let there = await open(first)
      let before = { ...first, rev: 1 }
      const change = (after: RunView): (string | null)[] => {
        const heard = calls.heardThere('runs.patched')
        subscribers[0]!.patch!(diffRunView(before, { ...after, rev: before.rev + 1 }))
        there = applyRunPatch(there, heard.concat(calls.heardThere('runs.patched')).at(-1) as RunPatch)
        before = { ...after, rev: before.rev + 1 }
        return notes(there)
      }
      hide(SECOND, OTHER)
      expect(change(viewOf(BOTH))).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a'])
      // The first Session gives its next value the number the other one's has here already.
      expect(hide(ID, LATER)).toBe('\u2039SECRET_2\u203a')
      const grown = [...BOTH, script('c', ID, `for ${LATER} and ${BY_HAND}`), script('d', SECOND, `for ${OTHER} again`)]
      expect(change(viewOf(grown))).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a', 'for \u2039SECRET_3\u203a and \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a again'])
      expect(leaks(there)).toEqual([])
    })

    it('Retry of the open Run calls them as its changes do', async () => {
      hide(SECOND, OTHER)
      const there = await open(viewOf([BOTH[1]!, BOTH[0]!]), viewOf(BOTH))
      expect(notes(there)).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a'])
      const again = async () => notes((await calls.there('runs.retry', { projectId: PROJECT, run: RUN })) as RunView)
      expect(await again()).toEqual(['for \u2039SECRET_2\u203a', 'for \u2039SECRET_1\u203a'])
      subscribers[0]!.send(viewOf(BOTH))
      expect(notes(calls.heardThere('runs.changed').at(-1) as RunView)).toEqual(['for \u2039SECRET_2\u203a', 'for \u2039SECRET_1\u203a'])
      // Once closed, nothing is kept of it.
      await calls.there('runs.close', { projectId: PROJECT, run: RUN })
      expect(await again()).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a'])
      // Nor when the Linked machine that had it open goes.
      await calls.there('runs.open', { projectId: PROJECT, run: RUN, patches: true })
      expect(await again()).toEqual(['for \u2039SECRET_2\u203a', 'for \u2039SECRET_1\u203a'])
      calls.goneThere()
      expect(await again()).toEqual(['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a'])
    })

    it.each([
      ['leaves no names behind', false, ['for \u2039SECRET_1\u203a', 'for \u2039SECRET_2\u203a']],
      ['leaves those of the Run that is open already', true, ['for \u2039SECRET_2\u203a', 'for \u2039SECRET_1\u203a']],
    ])('an open that fails %s', async (_case, isOpen, names) => {
      hide(SECOND, OTHER)
      let fails = false
      const service = {
        list: async () => [],
        open: async (_project: string, _run: string, subscriber: RunSubscriber) => {
          subscriber.send(viewOf([BOTH[1]!, BOTH[0]!]))
          if (fails) throw new Error('the Journal does not read')
          return viewOf([])
        },
        close: () => true,
        drop: () => undefined,
        retry: async () => viewOf(BOTH),
      }
      calls = await callsOf(runsHandlers(async () => service, () => [{ id: PROJECT, path: repo }], () => stand.sessions))
      if (isOpen) await calls.there('runs.open', { projectId: PROJECT, run: RUN })
      fails = true
      await expect(calls.there('runs.open', { projectId: PROJECT, run: RUN })).rejects.toThrow('the Journal does not read')
      expect(notes((await calls.there('runs.retry', { projectId: PROJECT, run: RUN })) as RunView)).toEqual(names)
    })

    const sent = (view: RunView): (string | null)[] => {
      subscribers[0]!.send(view)
      return notes(calls.heardThere('runs.changed').at(-1) as RunView)
    }

    it('a value is called as in the chat of its Session, and no value gets a name that stands for nothing in a text', async () => {
      const own = table(SECOND)
      own.noteForeign('\u2039SECRET_1\u203a')
      expect(own.hide(OTHER)).toBe('\u2039SECRET_2\u203a')
      stand.store.saveTable({ vendor: 'claude', id: SECOND }, own)
      const alone = [BOTH[1]!, script('c', SECOND, 'the agent wrote \u2039SECRET_1\u203a')]
      expect(notes(await open(viewOf(alone)))).toEqual(['for \u2039SECRET_2\u203a', 'the agent wrote \u2039SECRET_1\u203a'])
      expect(sent(viewOf([...alone, BOTH[0]!]))).toEqual(['for \u2039SECRET_2\u203a', 'the agent wrote \u2039SECRET_1\u203a', 'for \u2039SECRET_3\u203a'])
    })

    it('nor one that stands for nothing in a text of no Session, with Masking off too', async () => {
      stand.byCwd.set(repo, { level: 'off' })
      expect((await open(viewOf([], { error: 'the agent wrote \u2039SECRET_1\u203a' }))).error).toBe('the agent wrote \u2039SECRET_1\u203a')
      expect(sent(viewOf([BOTH[0]!]))).toEqual(['for \u2039SECRET_2\u203a'])
    })

    it('what was found in a closed Session is no value of a later answer, and in an open one it goes into its table', async () => {
      const key = ['ghp', 'Wq5N'.repeat(9)].join('_')
      expect(notes(await open(viewOf([script('a', SECOND, `by ${key}`)])))).toEqual(['by \u2039API_KEY_2\u203a'])
      expect(sent(viewOf([script('b', SECOND, 'the agent wrote \u2039API_KEY_2\u203a')]))).toEqual(['the agent wrote \u2039API_KEY_3\u203a'])
      sent(viewOf([script('c', ID, `by ${key}`)]))
      expect(Object.values(table(ID).snapshot().values)).toContain(key)
    })

    it('one Session whose table cannot be read hides its own texts, and those of no Session', async () => {
      const read = stand.store.table.bind(stand.store)
      vi.spyOn(stand.store, 'table').mockImplementation((session) => {
        if (session.id === SECOND) throw new Error('masking.json is broken')
        return read(session)
      })
      const there = await open(viewOf(BOTH, { error: 'red' }))
      expect(notes(there)).toEqual(['for \u2039SECRET_1\u203a', NOT_SHOWN])
      expect(there.error).toBe(NOT_SHOWN)
    })

    it('a value found in a text of no Session keeps its name too, before the Run names a Session and after', async () => {
      const first = await open(viewOf([], { error: `${TOKEN} is refused` }))
      expect(first.error).toBe('\u2039API_KEY_1\u203a is refused')
      const second = ['ghp', 'Wq5N'.repeat(9)].join('_')
      subscribers[0]!.send(viewOf([script('a', ID, `by ${second}`)], { error: `${second} is refused, ${TOKEN} was` }))
      const heard = calls.heardThere('runs.changed').at(-1) as RunView
      expect(heard.error).toBe('\u2039API_KEY_2\u203a is refused, \u2039API_KEY_1\u203a was')
      expect(notes(heard)).toEqual(['by \u2039API_KEY_2\u203a'])
    })
  })

  // From the Journal's line to the wire: a refused Run named no Session, and its reason may quote what the Project hides (worfy-polish ticket 298).
  it('a refused Run: the reason the Journal gives reaches a Linked machine masked, a window as it is', async () => {
    const line = (kind: string, fields: object) => JSON.stringify({ at: '2026-10-18T10:00:00.000Z', run: RUN, project: PROJECT, epic: 'e', kind, ...fields })
    const facts = journalFacts({ run: RUN, lines: [line('run-started', {}), line('run-stopped', { reason: 'start-refused', message: `gh refused ${TOKEN}` })] })
    const timeline = buildTimeline({ run: { ...facts!.run, live: false }, now: '2026-10-18T10:01:00.000Z', pipeline: [], waves: [], ticketEvents: [], work: [], retryCauses: [], waits: [], turns: [], lost: [], orchestratorMarks: [] })
    const refused = { ...VIEW, timeline }
    const calls = await callsOf(runsHandlers(async () => ({ list: async () => [], open: async () => refused, close: () => true, drop: () => undefined, retry: async () => refused }), () => [{ id: PROJECT, path: repo }], () => stand.sessions))
    const there = await calls.there('runs.open', { projectId: PROJECT, run: RUN })
    expect(there).toMatchObject({ timeline: { spans: [{ id: 'run', reason: 'start-refused', note: 'gh refused ‹API_KEY_1›' }] } })
    expect(leaks((there as RunView).timeline)).toEqual([])
    expect(await calls.here('runs.open', { projectId: PROJECT, run: RUN })).toMatchObject({ timeline: { spans: [{ note: `gh refused ${TOKEN}` }] } })
  })

  it('of a Project that is gone shows no text', async () => {
    const gone = await callsOf(runsHandlers(async () => ({ list: async () => [], open: async () => ({ ...VIEW, timeline: { ...VIEW.timeline, spans: [] } }), close: () => true, drop: () => undefined, retry: async () => VIEW }), () => [], () => stand.sessions))
    expect(await gone.there('runs.open', { projectId: PROJECT, run: RUN })).toMatchObject({ error: NOT_SHOWN, timeline: { blocks: [{ reason: NOT_SHOWN }] } })
  })
})

describe('the error of a call', () => {
  const other = '/other'
  const projects = [{ id: PROJECT, path: '/demo' }, { id: 'other-1', path: other }]
  const told = (input: unknown, error: string): string => errorTextForLinked(stand.sessions, projects, input, error)

  beforeEach(() => {
    stand.byCwd.set('/demo', { level: 'secrets', ownWords: ['kestrel'] })
    stand.byCwd.set(other, { level: 'secrets', ownWords: ['osprey'] })
  })

  it('that names a Session is masked by its table, after worfy’s own words too', () => {
    expect(told({ sessionId: ID }, `Could not send: ${TABLE} ${BY_HAND}`)).toBe('Could not send: password,id\n‹PASSWORD_1›,1 ‹SECRET_1›')
  })

  it.each([
    ['its id', { projectId: PROJECT }],
    ['its folder', { cwd: '/demo' }],
  ])('that names a Project by %s is masked by that Project', (_name, input) => {
    expect(told(input, 'Kestrel and Osprey')).toBe('‹WORD_1› and Osprey')
  })

  it('that names neither is masked by every Project in turn', () => {
    const text = told({ id: 'a-schedule' }, 'Kestrel and Osprey')
    expect(text).not.toContain('Kestrel')
    expect(text).not.toContain('Osprey')
  })
})

describe('an answer of many texts', () => {
  it('reads and saves the table of an owner once, and one owner that cannot be masked does not stop another', () => {
    const save = vi.spyOn(stand.store, 'saveTable')
    const texts = linkedAnswer(stand.sessions, (textsOf) => [
      ...[1, 2, 3].map((n) => textsOf({ id: ID, cwd: repo })((mask) => mask(`${n} ${TOKEN}`))),
      textsOf({ id: 'closed', cwd: null })((mask) => mask(TOKEN)),
    ])
    expect(texts).toEqual(['1 ‹API_KEY_1›', '2 ‹API_KEY_1›', '3 ‹API_KEY_1›', NOT_SHOWN])
    expect(save).toHaveBeenCalledTimes(1)
  })
})
