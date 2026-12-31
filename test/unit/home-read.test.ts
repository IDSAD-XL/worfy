// What main reads for `home.watch` (worfy-mobile ticket 17): one Project made of its facts (src/main/home/project.ts), the
// run of Autopilot (run.ts), the last steps of the chats (steps.ts), and the keeper over the sources (keeper.ts, sources.ts)
// that answers for all Projects, over stand-ins of the app's parts (test/home-parts.ts). The way over the link is in
// test/contract/link-home.test.ts.
import { mkdtempSync, realpathSync } from 'node:fs'
import { appendFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HomeKeeper, MOTION_MS } from '../../src/main/home/keeper'
import { homeProjectOf, NO_FACTS, type ChatFacts, type HomeFacts } from '../../src/main/home/project'
import { homeRunOf, placeInPlan, STOPPED_SHOWN_MS, type RunSources } from '../../src/main/home/run'
import { homeSources } from '../../src/main/home/sources'
import { LastMoves, lastMoveIn, stepOf } from '../../src/main/home/steps'
import { homePatchOf, homeSchema, HOME_MAX, HOME_NOW_MAX, HOME_TITLE_MAX, type Home } from '../../src/shared/ipc/home'
import type { Ask, AskVerb } from '../../src/shared/asks/asks'
import { parseWavePlan } from '../../src/shared/workflow/wave-plan'
import { autopilotState, doneTicket, HomeStandIn, HOUR, line, pastRun, said, schedule, ticket, toolUse } from '../home-parts'
import { BY_HAND, leaks, maskedSessions, TOKEN } from '../masked-sessions'
import { NO_MASKING } from '../no-masking'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

let dir: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-home-')))
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const NOW = Date.parse('2026-12-31T10:00:00.000Z')
const SHOP = { id: 'p1', name: 'shop', path: '/home/user/shop' }
const chat = (over: Partial<ChatFacts> = {}): ChatFacts => ({ nodeId: 'n1', sessionId: 's1', sdkSessionId: 's1', kind: 'session', title: 'Fix the login', state: 'idle', at: 5, tasks: 0, step: null, cwd: SHOP.path, ...over })
const projectOf = (facts: Partial<HomeFacts>, sessions = NO_MASKING) => homeProjectOf(SHOP, { ...NO_FACTS, ...facts }, sessions)

describe('one Project of its facts', () => {
  const ask = (verb: AskVerb, over: Partial<Ask> = {}): Ask => ({ id: `ask-${verb}`, verb, kind: 'session-question', title: 'Fix the login', text: 'Which plan?', since: 3, target: { kind: 'session', sessionId: 's1', requestId: 'r1' }, answerHere: true, sent: null, ...over }) as Ask

  it('has the Asks the phone answers whole; those of the computer are numbers, a pull request each', () => {
    const { asks, asksMore, counts } = projectOf({
      asks: [ask('Answer'), ask('Review', { kind: 'pull-requests', text: '3 pull requests wait for your review' }), ask('Allow'), ask('Review', { kind: 'schedule-accept' as Ask['kind'], text: 'A Schedule waits' }), ask('Accept', { kind: 'checks', text: '12 checks to accept' }), ask('Resume', { sent: { at: 1, state: 'sent' } })],
    })
    expect(asks.map(({ verb }) => verb)).toEqual(['Answer', 'Allow', 'Resume'])
    expect([asksMore, counts]).toEqual([0, { review: 4, accept: 12, waits: 5 }])
  })

  it('counts the Asks past the longest list', () => {
    const { asks, asksMore } = projectOf({ asks: Array.from({ length: HOME_MAX.asks + 3 }, (_, n) => ask('Answer', { id: `a${n}`, sent: n === HOME_MAX.asks ? { at: 1, state: 'sent' } : null })) })
    expect([asks.length, asksMore]).toEqual([HOME_MAX.asks, 2])
  })

  it.each([
    ['a tool and its argument on one line', { tool: 'Bash', argument: 'pnpm test\n  --bail' }, 'Bash: pnpm test --bail'],
    ['a tool without an argument', { tool: 'Artifact', argument: '' }, 'Artifact'],
    ['the last line of an answer that says something', { text: 'Done.\n\n**All 12** tests pass\n\n```\n' }, 'All 12 tests pass'],
    ['nothing known', null, null],
  ])('says what a chat does now: %s', (_what, step, now) => {
    expect(projectOf({ chats: [chat({ step })] }).live[0]!.now).toBe(now)
  })

  it('cuts a long title and a long step', () => {
    const [live] = projectOf({ chats: [chat({ title: 'word '.repeat(80), step: { text: 'step '.repeat(80) } })] }).live
    expect([live!.title.length <= HOME_TITLE_MAX, live!.title.endsWith('…'), live!.now!.length <= HOME_NOW_MAX, live!.now!.endsWith('…')]).toEqual([true, true, true, true])
  })

  it('has the chat that moved last first, and the time of what moved last as its own', () => {
    const project = projectOf({ chats: [chat({ nodeId: 'a', at: null }), chat({ nodeId: 'b', at: 7 }), chat({ nodeId: 'c', at: 9 })], finished: [{ epic: 'returns', num: 1, title: 'One', at: 8, pr: null }] })
    expect([project.live.map(({ nodeId }) => nodeId), project.at, projectOf({}).at]).toEqual([['c', 'b', 'a'], 9, null])
  })

  it('masks what others wrote: a chat by the table of its Session, a Ticket and a Result by the detectors', () => {
    const stand = maskedSessions(dir)
    stand.add('s1', SHOP.path)
    const secret = `${BY_HAND} and ${TOKEN}`
    const project = projectOf(
      {
        chats: [chat({ title: secret, step: { tool: 'Bash', argument: `deploy ${secret}` } }), chat({ nodeId: 'n2', step: { text: `Read ${secret}` } })],
        orchestrator: chat({ kind: 'orchestrator', step: { text: secret } }),
        finished: [{ epic: 'returns', num: 1, title: `Rotate ${TOKEN}`, at: 8, pr: null }],
        results: [{ id: 'card:c1', kind: 'card', title: `Key ${TOKEN}`, at: 8 }],
        run: { ...homeRunOf(runOf())!, tickets: [{ num: 1, title: `Use ${TOKEN}`, state: 'work' }] },
      },
      stand.sessions,
    )
    expect(leaks(project)).toEqual([])
    expect(project.live[0]!.now).toBe('Bash: deploy ‹SECRET_1› and ‹API_KEY_1›')
    expect(project.finished[0]!.title).toBe('Rotate ‹API_KEY_1›')
  })
})

const PLAN = parseWavePlan('## Waves\n\n| Wave | Tickets |\n|---|---|\n| 1 | 01, 02 |\n| 2 | 03 |\n| 3 | 04, 05 |\n')
const runOf = (over: Partial<RunSources> = {}): RunSources => ({
  state: autopilotState('p1'),
  runs: [[line('p1', 'run-started', NOW - HOUR), line('p1', 'wave-started', NOW - HOUR / 2, { wave: 1, tickets: ['03'] })], pastRun('p1', 'run-0', 6, HOUR, NOW - 3 * HOUR)],
  plan: PLAN,
  tickets: [doneTicket('returns', 1, 'One', NOW), doneTicket('returns', 2, 'Two', NOW), ticket('returns', 3, 'Three', { state: 'work' }), ticket('returns', 4, 'Four'), ticket('returns', 5, 'Five'), ticket('other', 3, 'Not of it')],
  failureAsks: false,
  now: NOW,
  ...over,
})

describe('the run of Autopilot', () => {
  it('knows its Wave in the plan, the Tickets of it, how many are ready and by when it ends', () => {
    // An hour a Wave: this one, half an hour old, ends in half an hour, and one more comes after it.
    expect(homeRunOf(runOf())).toMatchObject({ epic: 'returns', status: 'running', wave: 2, waves: 3, done: 2, total: 5, endsBy: NOW + 1.5 * HOUR, tickets: [{ num: 3, title: 'Three', state: 'work' }] })
  })

  it('a Wave that takes longer than the ones before ends now at the earliest', () => {
    const runs = runOf().runs.map((events, n) => (n === 0 ? [line('p1', 'wave-started', NOW - 9 * HOUR, { wave: 1, tickets: ['03'] })] : events))
    expect(homeRunOf(runOf({ runs }))!.endsBy).toBe(NOW + HOUR)
  })

  it('without a plan there is no Wave to name and no end, but the Tickets of the Wave it sent are known', () => {
    expect(homeRunOf(runOf({ plan: null }))).toMatchObject({ wave: null, waves: null, endsBy: null, done: 2, total: 5, tickets: [{ num: 3 }] })
  })

  it('while it waits it has a reason and a time, and no end', () => {
    expect(homeRunOf(runOf({ state: autopilotState('p1', { status: 'waiting', waitingFor: 'limits', resumesAt: NOW + 1 }) }))).toMatchObject({ status: 'waiting', waitingFor: 'limits', resumesAt: NOW + 1, endsBy: null })
  })

  it.each([
    ['stopped by the person a while ago', { reason: 'user-stop', ended: { at: NOW - HOUR } }, false, { stoppedByYou: true, cutOff: false }],
    ['stopped by the person long ago', { reason: 'user-force-stop', ended: { at: NOW - STOPPED_SHOWN_MS } }, false, null],
    ['failed, and the failure still asks', { reason: 'turn-error' }, true, { stoppedByYou: false, cutOff: false }],
    ['failed, and the failure was dismissed', { reason: 'turn-error' }, false, null],
    ['every Ticket done', { reason: 'tickets-done' }, true, null],
    ['cut off by a restart', { reason: null, cutOff: { runId: 'run-1', at: NOW, after: 'quit' } }, false, { stoppedByYou: false, cutOff: true }],
    ['cut off, and it goes on by itself', { reason: null, cutOff: { runId: 'run-1', at: NOW, after: 'quit', goesOn: true } }, false, null],
    ['none ever', { reason: null }, false, null],
  ])('a stopped one is shown while somebody may go on with it: %s', (_what, state, failureAsks, shown) => {
    const run = homeRunOf(runOf({ state: autopilotState('p1', { status: 'stopped', ...state } as never), failureAsks }))
    if (shown === null) expect(run).toBeNull()
    else expect(run).toMatchObject({ status: 'stopped', endsBy: null, ...shown })
  })

  it.each([
    [[4], { wave: 3, waves: 3 }],
    // Nothing of the plan runs: the first Wave with a Ticket that is not done.
    [[9], { wave: 2, waves: 3 }],
    [[], { wave: 2, waves: 3 }],
  ])('the place of the Tickets %j in the plan', (running, place) => {
    expect(placeInPlan(PLAN, running, (num) => num <= 2)).toEqual(place)
    expect(placeInPlan(PLAN, [], () => true)).toBeNull()
  })
})

describe('the last step of a chat', () => {
  it.each([
    [toolUse('Bash', { command: 'pnpm test', description: 'Run the tests' }, 1), { tool: 'Bash', argument: 'pnpm test' }],
    [said('Done', 1), { text: 'Done' }],
    [said('  \n', 1), null],
    // Of a Subagent, not of the chat.
    [toolUse('Bash', { command: 'pnpm test' }, 1, 'tool-0'), null],
    [{ type: 'thinking', text: 'Hm', messageId: 'm', parentToolUseId: null } as const, null],
  ])('%j', (event, step) => {
    expect(stepOf(event)).toEqual(step)
  })

  const record = (content: object, at: string, over: object = {}): string => `${JSON.stringify({ parentUuid: null, isSidechain: false, type: 'assistant', uuid: at, timestamp: at, sessionId: 's1', message: { id: `m${at}`, role: 'assistant', model: 'claude-opus-5-5', content: [content] }, ...over })}\n`

  it('is read from the end of the transcript, past records that are no step', async () => {
    const file = join(dir, 's1.jsonl')
    await writeFile(file, record({ type: 'text', text: 'Early' }, '2026-12-31T09:00:00.000Z') + record({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }, '2026-12-31T09:01:00.000Z'))
    expect(await lastMoveIn(file)).toEqual({ at: Date.parse('2026-12-31T09:01:00.000Z'), step: { tool: 'Bash', argument: 'pnpm test' } })
    await appendFile(file, record({ type: 'text', text: 'Of a Subagent' }, '2026-12-31T09:02:00.000Z', { isSidechain: true }) + record({ type: 'thinking', thinking: 'Hm', signature: 'x' }, '2026-12-31T09:03:00.000Z') + `${JSON.stringify({ type: 'file-history-snapshot', messageId: 'x' })}\n`)
    expect(await lastMoveIn(file)).toEqual({ at: Date.parse('2026-12-31T09:03:00.000Z'), step: { tool: 'Bash', argument: 'pnpm test' } })
  })

  it('of a chat that was heard is not read from its transcript; what is heard during the read is newer; a new id takes it along', async () => {
    const asked: string[] = []
    const moves: LastMoves = new LastMoves(
      async (sessionId) => {
        asked.push(sessionId)
        if (sessionId === 's2') moves.heard('s2', said('Meanwhile', 8))
        return null
      },
      () => 9,
      () => undefined,
    )
    expect(moves.heard('s1', said('Done', 7))).toBe(true)
    expect(await moves.of('s1')).toEqual({ at: 7, step: { text: 'Done' } })
    expect(await moves.of('s2')).toEqual({ at: 8, step: { text: 'Meanwhile' } })
    // The end of a turn moves the chat and leaves its step.
    expect(moves.heard('s1', { type: 'result', isError: false } as never)).toBe(true)
    expect(moves.heard('s3', { type: 'renamed', from: 's1' } as never)).toBe(false)
    expect(await moves.of('s3')).toEqual({ at: 9, step: { text: 'Done' } })
    // Read once, though nothing was found.
    await moves.of('s4')
    await moves.of('s4')
    expect(asked).toEqual(['s2', 's4'])
  })
})

describe('the answer for all Projects', () => {
  /** A keeper over `stand` with a clock of the test. */
  function keeping(stand: HomeStandIn) {
    const state = { clock: 0, touches: 0 }
    const parts = stand.parts()
    const keeper = new HomeKeeper(homeSources(parts), parts.sessions, () => (state.touches += 1), () => state.clock)
    const read = async (fresh = false): Promise<Home> => {
      const home = await keeper.read(fresh)
      // The very objects are what a patch is made by.
      expect(homeSchema.parse(home)).toEqual(home)
      return home
    }
    return { keeper, state, read }
  }
  const named = (home: Home, id: string) => home.projects.find((project) => project.id === id)!
  /** Reads until the Results have come: they do after the first answer. */
  async function settled(stand: HomeStandIn, { read, state }: ReturnType<typeof keeping>): Promise<void> {
    await read()
    await until(() => expect(stand.reads.filter((what) => what.startsWith('results')).length).toBe(stand.projects.filter(({ localOnly }) => localOnly !== true).length))
    await until(() => expect(state.touches).toBeGreaterThan(0))
    await read()
    stand.reads.length = 0
    state.touches = 0
  }

  it('reads, listens to and times nothing before it is asked, and nothing after it ends', async () => {
    const stand = new HomeStandIn(dir, { timing: { resultsAgainMs: 1 } })
    stand.addSized('usual', 1)
    const { keeper, read } = keeping(stand)
    stand.speak()
    stand.tickets('usual-00000001', [])
    expect([stand.reads, stand.listening]).toEqual([[], 0])
    await read()
    expect(stand.listening).toBeGreaterThan(8)
    // The Results are read again and again, by the timer.
    await until(() => expect(stand.reads.filter((what) => what.startsWith('results')).length).toBeGreaterThan(2))
    keeper.closed()
    await until(() => expect(stand.listening).toBe(0))
    stand.reads.length = 0
    stand.speak()
    // A round of the timer would have come long before this.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stand.reads).toEqual([])
    await expect(keeper.read(false)).rejects.toThrow('nobody asks')
  })

  it('has every field of a busy Project, and the Projects in the order of the list', async () => {
    const stand = new HomeStandIn(dir)
    const busy = stand.addSized('busy', 1)
    stand.addSized('quiet', 2)
    const bench = keeping(stand)
    await settled(stand, bench)
    stand.speak()
    bench.state.clock += MOTION_MS
    const home = await bench.read()
    expect(home.projects.map(({ id }) => id)).toEqual(['busy-00000001', 'quiet-00000002'])
    const project = named(home, busy.id)
    expect(project).toMatchObject({ name: busy.name, path: busy.path, paused: false, counts: { waits: 4 }, run: { epic: 'returns', wave: 2, waves: 2, done: 2, total: 5 }, orchestrator: { kind: 'orchestrator', title: 'Orchestrator', tasks: 3 } })
    expect([project.asks.length, project.live.length, project.finished.length, project.results.length, project.next.length]).toEqual([4, 14, 10, 4, 3])
    expect(project.run!.tickets.map(({ num }) => num)).toEqual([3, 4, 5])
    expect(project.live.every(({ now, at }) => now !== null && at !== null)).toBe(true)
    expect(project.finished[0]).toMatchObject({ epic: 'payments', num: 1, pr: 100 })
  })

  it('for 20 Projects of a usual computer fits in 100 KB, and a change of one is a small part of it', async () => {
    const stand = new HomeStandIn(dir)
    stand.addTwenty()
    const bench = keeping(stand)
    await settled(stand, bench)
    stand.speak()
    bench.state.clock += MOTION_MS
    const before = await bench.read()
    const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')
    const of = (size: string): number => bytes(before.projects.find(({ id }) => id.startsWith(size)))
    expect(before.projects.length).toBe(20)
    expect(bytes(before)).toBeLessThanOrEqual(100 * 1024)
    const patchAfter = async (id: string): Promise<number> => {
      bench.state.clock += MOTION_MS
      stand.event(stand.of(id).chats[0]!.sessionId!, said('The next step of the work on the refunds of split payments', NOW + bench.state.clock))
      return bytes(homePatchOf(before, await bench.read()))
    }
    const [usual, busy] = [await patchAfter('usual-00000013'), await patchAfter('busy-00000018')]
    expect(usual).toBeLessThan(6 * 1024)
    // Both of them since `before`.
    expect(busy).toBeLessThan(20 * 1024)
    console.info(`[home] 20 Projects: ${bytes(before)} bytes; a quiet one ${of('quiet')}, a usual one ${of('usual')}, a busy one ${of('busy')}; the patch of a usual one ${usual}, of a usual and a busy one ${busy}`)
    bench.keeper.closed()
  })

  it('a Project of which one thing changed is built again, and no other', async () => {
    const stand = new HomeStandIn(dir)
    for (const n of [1, 2, 3]) stand.addSized('usual', n)
    const bench = keeping(stand)
    await settled(stand, bench)
    const before = await bench.read()
    expect(stand.reads).toEqual([])
    stand.tickets('usual-00000002', [doneTicket('returns', 9, 'Ninth', NOW)])
    expect(bench.state.touches).toBe(1)
    const after = await bench.read()
    expect(new Set(stand.reads.map((what) => what.split(' ')[1]))).toEqual(new Set(['usual-00000002']))
    expect(after.projects.map((project, n) => project === before.projects[n])).toEqual([true, false, true])
    expect(named(after, 'usual-00000002').finished.map(({ title }) => title)).toEqual(['Ninth'])
    // Built again and come out the same, it is the same object: a phone is sent its place alone. So is every one at the safety tick.
    bench.state.clock += MOTION_MS
    stand.run('usual-00000002', null)
    expect((await bench.read()).projects[1]).toBe(after.projects[1])
    const ticked = await bench.read(true)
    expect(ticked.projects.map((project, n) => project === after.projects[n])).toEqual([true, true, true])
    expect(new Set(stand.reads.map((what) => what.split(' ')[1])).size).toBe(3)
    bench.keeper.closed()
  })

  it('a read of the Results under way when the last phone goes is the last one', async () => {
    const stand = new HomeStandIn(dir, { timing: { resultsAgainMs: 1 } })
    stand.add('p1')
    stand.add('p2')
    let open = (): void => undefined
    stand.held.set('results p1', new Promise((resolve) => (open = resolve)))
    const { keeper, read, state } = keeping(stand)
    await read()
    await until(() => expect(stand.reads).toContain('results p1'))
    keeper.closed()
    const { touches } = state
    open()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stand.reads.filter((what) => what.startsWith('results'))).toEqual(['results p1'])
    expect(state.touches).toBe(touches)
  })

  it('a Project whose chats alone moved is sent once in 5 seconds; any other change of it at once', async () => {
    const stand = new HomeStandIn(dir)
    const id = stand.addSized('usual', 1).id
    const session = stand.of(id).chats[0]!.sessionId!
    const bench = keeping(stand)
    await settled(stand, bench)
    bench.state.clock = MOTION_MS
    const now = (home: Home): string | null => named(home, id).live.find(({ sessionId }) => sessionId === session)!.now
    stand.event(session, said('Step 1', NOW + 1))
    const first = await bench.read()
    expect([now(first), bench.keeper.pace()]).toEqual(['Step 1', {}])

    // Steps come each second: the answer stands, and the scheduler is asked to come back when the 5 seconds are over.
    for (const second of [1, 2, 3, 4]) {
      bench.state.clock = MOTION_MS + second * 1_000
      stand.event(session, said(`Step ${second + 1}`, NOW + 1 + second))
      expect((await bench.read()).projects[0]).toBe(first.projects[0])
      expect(bench.keeper.pace()).toEqual({ againMs: MOTION_MS - second * 1_000 })
    }
    bench.state.clock = 2 * MOTION_MS
    expect(now(await bench.read())).toBe('Step 5')

    // A question of another chat does not wait, and takes the newest step along.
    bench.state.clock += 1_000
    stand.event(session, said('Step 6', NOW + 9))
    stand.ask(id, {})
    await until(() => expect(bench.state.touches).toBeGreaterThan(6))
    const asked = await bench.read()
    expect([named(asked, id).asks, now(asked)]).toEqual([[], 'Step 6'])
  })

  it('a Project kept on this computer only is in no answer and nothing of it is read', async () => {
    const stand = new HomeStandIn(dir)
    stand.addSized('usual', 1)
    Object.assign(stand.addSized('busy', 2), { localOnly: true })
    const bench = keeping(stand)
    await settled(stand, bench)
    expect((await bench.read()).projects.map(({ id }) => id)).toEqual(['usual-00000001'])
    // It becomes one while the phone looks: it goes; and comes back.
    Object.assign(stand.of('usual-00000001'), { localOnly: true })
    stand.projectList.tell()
    expect(await bench.read()).toEqual({ projects: [] })
    stand.event(stand.of('busy-00000002').chats[0]!.sessionId!, said('Secret plans', NOW))
    await bench.read(true)
    expect(stand.reads.filter((what) => what.includes('busy') && !what.startsWith('asks'))).toEqual([])
  })

  it('a source that cannot be read costs its own fields alone', async () => {
    const stand = new HomeStandIn(dir)
    const { id } = stand.addSized('busy', 1)
    for (const what of ['asks', 'model', 'runs', 'spec', 'results']) stand.failing.add(`${what} ${id}`)
    const { read, keeper } = keeping(stand)
    const project = named(await read(), id)
    expect(project).toMatchObject({ asks: [], finished: [], results: [], run: { epic: 'returns', wave: null, tickets: [] }, orchestrator: { kind: 'orchestrator' } })
    expect([project.live.length, project.next.length]).toEqual([14, 3])
    keeper.closed()
  })

  it('does not wait for a source that takes long: its part comes with a later answer', async () => {
    const stand = new HomeStandIn(dir, { timing: { patienceMs: 5 } })
    const { id } = stand.addSized('usual', 1)
    let open = (): void => undefined
    stand.held.set(`model ${id}`, new Promise((resolve) => (open = resolve)))
    const bench = keeping(stand)
    expect(named(await bench.read(), id).finished).toEqual([])
    await until(() => expect(stand.reads.filter((what) => what.startsWith('results')).length).toBe(1))
    stand.held.clear()
    const { touches } = bench.state
    open()
    await until(() => expect(bench.state.touches).toBeGreaterThan(touches))
    expect(named(await bench.read(), id).finished.length).toBe(5)
    bench.keeper.closed()
  })

  it('has the runs of Schedules within 24 hours, the next first; a paused one is not in it, one to accept is', async () => {
    const stand = new HomeStandIn(dir)
    // It is 10:00: 13:40 and 23:40 today, 09:40 tomorrow; 10:40 was dealt with ahead.
    stand.add('p1', { schedules: [schedule('p1', 'c', 9), schedule('p1', 'a', 13), schedule('p1', 'b', 23, { state: 'Needs Accept' } as never), schedule('p1', 'd', 11, { state: 'Paused' } as never), schedule('p1', 'e', 10, { handledUntil: NOW + HOUR })] })
    const { read, keeper } = keeping(stand)
    expect((await read()).projects[0]!.next.map(({ id, at, state }) => [id, new Date(at).toISOString().slice(8, 16), state])).toEqual([
      ['a', '31T13:40', 'Active'],
      ['b', '31T23:40', 'Needs Accept'],
      ['c', '01T09:40', 'Active'],
    ])
    keeper.closed()
  })

  it('the journals and the spec are read once for a run, and again when a Wave starts or main is at another commit', async () => {
    const stand = new HomeStandIn(dir)
    const { id } = stand.addSized('busy', 1)
    stand.of(id).model = { ...stand.of(id).model!, source: { ref: 'refs/heads/main', sha: 'a1', updatedAt: null, notice: null } }
    const bench = keeping(stand)
    await settled(stand, bench)
    const costly = (): string[] => stand.reads.splice(0).filter((what) => /^(?:runs|spec) /u.test(what))
    stand.run(id, autopilotState(id, { revision: 2 }))
    await bench.read()
    expect(costly()).toEqual([])
    stand.lines.tell(line(id, 'wave-started', NOW, { wave: 2, tickets: ['05'] }))
    await bench.read()
    expect(costly()).toEqual([`runs ${id}`])
    stand.tickets(id, stand.of(id).model!.tickets, { source: { ref: 'refs/heads/main', sha: 'b2', updatedAt: null, notice: null } })
    await bench.read()
    expect(costly()).toEqual([`spec ${id}`])
    bench.keeper.closed()
  })

  it('hears the new name of a chat, and an Orchestrator that takes its own id only after the event that told of it', async () => {
    const stand = new HomeStandIn(dir)
    const { id, orchestrator, titles } = stand.addSized('usual', 1)
    const bench = keeping(stand)
    await settled(stand, bench)
    const { touches } = bench.state
    titles.set(stand.of(id).chats[0]!.sessionId!, 'The returns page')
    stand.nodeChanges.tell(id)
    expect(bench.state.touches).toBe(touches + 1)
    expect((await bench.read()).projects[0]!.live.map(({ title }) => title)).toContain('The returns page')

    // The registry tells of the event before the Orchestrator's own view has the id.
    stand.event('sdk-id', { type: 'renamed', from: orchestrator!.sessionId! } as never)
    stand.of(id).orchestrator = { ...orchestrator!, sessionId: 'sdk-id', state: 'busy' }
    await until(() => expect(bench.state.touches).toBe(touches + 2))
    expect((await bench.read()).projects[0]!.orchestrator).toMatchObject({ sessionId: 'sdk-id', state: 'busy' })
    bench.state.clock += MOTION_MS
    stand.event('sdk-id', said('The Wave goes on', NOW))
    expect((await bench.read()).projects[0]!.orchestrator!.now).toBe('The Wave goes on')
    bench.keeper.closed()
  })

  it('the chats of closed Sessions are not in it; a new chat is, and its events are heard', async () => {
    const stand = new HomeStandIn(dir)
    stand.add('p1')
    const bench = keeping(stand)
    await settled(stand, bench)
    // Before its chat is known, an event of the Session is of no Project.
    stand.event('fresh', said('Hello', NOW))
    expect(bench.state.touches).toBe(0)
    stand.chat('p1', 'fresh', { state: 'busy' })
    expect((await bench.read()).projects[0]!.live).toMatchObject([{ nodeId: 'fresh', state: 'busy', now: 'Hello' }])
    // A view that says nothing new is no change: one comes with every event.
    const { touches } = bench.state
    stand.chat('p1', 'fresh')
    expect(bench.state.touches).toBe(touches)
    bench.state.clock += MOTION_MS
    stand.event('fresh', said('Again', NOW + 1))
    expect((await bench.read()).projects[0]!.live[0]!.now).toBe('Again')
    stand.chat('p1', 'fresh', { state: 'closed' })
    expect((await bench.read()).projects[0]!.live).toEqual([])
    bench.keeper.closed()
  })
})
