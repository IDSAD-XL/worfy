// What a phone never gets by `home.watch`, and what does not keep the answer from it (worfy-mobile ticket 17): a secret a
// cut or a change of form would show, one Project that spoils the answer for all, a source that hangs, fails once or takes
// long, a Project that left the list meanwhile. Over the stand-ins of test/home-parts.ts; what is read and when it is sent
// is in test/unit/home-read.test.ts.
import { mkdtempSync, realpathSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { maskedForLinked } from '../../src/main/agent/client-events'
import { EVENT_SHAPE } from '../../src/main/agent/session/masking'
import { MOTION_MS } from '../../src/main/home/keeper'
import { mainArgument } from '../../src/shared/agent-turn/model'
import type { AgentEvent } from '../../src/shared/agent/events'
import { ASK_TITLE_MAX } from '../../src/shared/asks/asks'
import { HOME_NOW_MAX, HOME_TITLE_MAX, type HomeProject } from '../../src/shared/ipc/home'
import { autopilotState, doneTicket, HomeStandIn, keeping, line, named, said, settled, ticket, toolUse } from '../home-parts'
import { BY_HAND, leaks, maskedSessions, PASSWORD, TABLE, TOKEN, type MaskedStandIn } from '../masked-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

let dir: string
let masked: MaskedStandIn
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-home-limits-')))
  masked = maskedSessions(dir)
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const NOW = Date.parse('2026-12-31T10:00:00.000Z')
const [ID, SESSION] = ['p1', 's1']
/** A password of several words. */
const WORDS = 'correct horse battery staple river window candle'

/** A Project with one chat whose Session is masked, asked for once. */
async function oneChat(options: ConstructorParameters<typeof HomeStandIn>[1] = {}) {
  const stand = new HomeStandIn(dir, { sessions: masked.sessions, ...options })
  const project = stand.add(ID)
  masked.add(SESSION, project.path)
  stand.chat(ID, SESSION)
  const bench = keeping(stand)
  await bench.read()
  const next = async (): Promise<HomeProject> => {
    bench.state.clock += MOTION_MS
    return named(await bench.read(), ID)
  }
  return { stand, project, bench, next }
}

/** What a source that hangs answers with, and what lets it. */
function hold(stand: HomeStandIn, name: string): () => void {
  let open = (): void => undefined
  stand.held.set(name, new Promise((resolve) => (open = resolve)))
  return () => {
    stand.held.delete(name)
    open()
  }
}

describe('no secret is shown that the chat of a Linked machine hides', () => {
  it.each<[string, object, string]>([
    ['mcp__db__login', { user: 'bob', password: 'correct horse battery staple' }, 'battery'],
    ['mcp__db__login', { user: 'bob', password: 'horse.battery' }, 'battery'],
    ['mcp__db__login', { apiKey: 'with a "quote" and a space' }, 'quote'],
    ['mcp__db__login', { password: ['first battery horse', 'second staple'] }, 'staple'],
    [`mcp__${BY_HAND}__search`, { query: 'orders' }, BY_HAND],
    ['Bash', { command: `deploy --token ${TOKEN}`, description: 'Deploy' }, TOKEN.slice(0, 12)],
    // Shown to its 120th character: the value stands across it.
    ['Bash', { command: `${'x'.repeat(100)} ${TOKEN} | tee log` }, TOKEN.slice(0, 12)],
  ])('a call of %s with %j reads as it does in the chat', async (tool, input, secret) => {
    const { stand, next, bench } = await oneChat()
    const call = toolUse(tool, input, NOW) as Extract<AgentEvent, { type: 'tool_use' }>
    stand.event(SESSION, call)
    const { now } = (await next()).live[0]!
    const chat = maskedForLinked(masked.sessions, masked.sessions.find(SESSION)!, call, EVENT_SHAPE)
    const whole = `${chat.name}: ${mainArgument(chat.input)}`
    expect(whole).not.toContain(secret)
    expect(now).not.toContain(secret)
    if (whole.length <= HOME_NOW_MAX) expect(now).toBe(whole)
    else expect(whole.startsWith(now!.slice(0, -1))).toBe(true)
    bench.keeper.closed()
  })

  it('a long answer that ends in a table keeps the password of its last row hidden; of one longer than 100,000 characters nothing is shown', async () => {
    const { stand, next, bench } = await oneChat()
    const rows = Array.from({ length: 2_500 }, (_, n) => `row-${n}-of-the-table,${n}`)
    const table = [...TABLE.split('\n').slice(0, 1), ...rows, `${PASSWORD},1`].join('\n')
    expect(table.length).toBeGreaterThan(40_000)
    stand.event(SESSION, said(table, NOW))
    expect(leaks(await next())).toEqual([])
    stand.event(SESSION, said('A short one', NOW + 1))
    expect((await next()).live[0]!.now).toBe('A short one')
    stand.event(SESSION, said(`${'word '.repeat(20_001)}\nthe end`, NOW + 2))
    // It moved, and what it said before is no longer what it does now.
    expect((await next()).live[0]).toMatchObject({ now: null, at: NOW + 2 })
    stand.event(SESSION, toolUse('Write', { file_path: '/home/user/shop/orders.csv', content: 'word '.repeat(20_001) }, NOW + 3))
    expect((await next()).live[0]!.now).toBe('Write')
    bench.keeper.closed()
  })

  it.each([
    ['the last character shown', `${'x'.repeat(HOME_TITLE_MAX - 10)} ${TOKEN} and more words`],
    ['the end of what is read', `${'word '.repeat(1_998)}${TOKEN} and more words`],
    // The value before it is one placeholder, so the end of what is read comes near to what is shown.
    ['the end of what is read, after a long value', `password="${'aB3x'.repeat(2_490)}" ${TOKEN} and more words`],
    // Several words: without the last one, cut in two, the others would stand, and no quote ends the value.
    ['the last character shown, in several words,', `${'x'.repeat(HOME_TITLE_MAX - 50)} mytool --password "${WORDS}" and more words`],
    ['the end of what is read, in several words,', `password="${'aB3x'.repeat(2_485)}" mytool --password "${WORDS}" and more words`],
  ])('a value across %s of a title is not shown in part', async (_what, title) => {
    const { stand, project, next, bench } = await oneChat()
    project.titles.set(SESSION, title)
    stand.tickets(ID, [doneTicket('returns', 1, title, NOW)])
    const { live, finished } = await next()
    expect([...leaks([live, finished]), ...WORDS.split(' ').filter((word) => JSON.stringify([live, finished]).includes(word))]).toEqual([])
    expect([live[0]!.title.length, finished[0]!.title.length].every((length) => length > 0 && length <= HOME_TITLE_MAX)).toBe(true)
    bench.keeper.closed()
  })

  it('an Ask the hub tells of by itself is masked as one that was asked for', async () => {
    const { stand, bench, next } = await oneChat()
    const { touches } = bench.state
    const secret = `${BY_HAND} and ${TOKEN}`
    stand.ask(ID, { sessions: [{ id: SESSION, title: `Try ${BY_HAND}`, requests: [{ requestId: 'r1', type: 'question', at: 1, text: `Deploy with ${secret}?` }], error: null, restart: null, product: null, poll: null }] })
    await until(() => expect(bench.state.touches).toBeGreaterThan(touches))
    stand.reads.length = 0
    const { asks } = await next()
    // The list the hub sent, not one read for this answer.
    expect(stand.reads.filter((what) => what.startsWith('asks'))).toEqual([])
    expect([asks.length, leaks(asks)]).toEqual([1, []])
    bench.keeper.closed()
  })
})

describe('one Project does not spoil the answer for the others', () => {
  it.each(['0206-10-17', '1969-12-31'])('a Ticket done on %s is of nobody knows when', async (day) => {
    const stand = new HomeStandIn(dir)
    stand.add(ID)
    stand.addSized('usual', 2)
    const bench = keeping(stand)
    await settled(stand, bench)
    stand.tickets(ID, [{ ...doneTicket('returns', 1, 'One', NOW), statusAt: day }, doneTicket('returns', 2, 'Two', NOW)])
    const home = await bench.read()
    expect(home.projects.map(({ finished }) => finished.length)).toEqual([1, 5])
    bench.keeper.closed()
  })

  it('an event, an Ask, a run and a Result from before 1970 have no time either', async () => {
    const stand = new HomeStandIn(dir)
    const before = Date.parse('1960-01-01')
    stand.add(ID, {
      autopilot: autopilotState(ID),
      runs: [[line(ID, 'wave-started', before, { wave: 1, tickets: ['01'] })]],
      asks: { sessions: [{ id: SESSION, title: 'Fix the login', requests: [{ requestId: 'r1', type: 'question', at: before, text: 'Which plan?' }], error: null, restart: null, product: null, poll: null }] },
      results: [{ id: 'card:c1', kind: 'card', title: 'A plan', at: '1960-01-01T00:00:00.000Z' }, { id: 'card:c2', kind: 'card', title: 'A plan', at: 'soon' }] as never,
    })
    stand.chat(ID, SESSION)
    const bench = keeping(stand)
    await bench.read()
    stand.event(SESSION, said('Done', before))
    bench.state.clock += MOTION_MS
    const project = named(await bench.read(), ID)
    expect(project).toMatchObject({ at: null, asks: [{ since: null }], results: [], live: [{ at: null, now: 'Done' }], run: { status: 'running' } })
    bench.keeper.closed()
  })

  it('one that does not fit the contract goes by its name alone, and is said once in the log, without its content', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stand = new HomeStandIn(dir)
    const broken = stand.addSized('usual', 1)
    stand.addSized('usual', 2)
    const bench = keeping(stand)
    await settled(stand, bench)
    broken.schedules = [{ ...broken.schedules[0]!, id: '', name: `Rotate ${TOKEN}` }]
    for (let n = 0; n < 2; n += 1) {
      stand.schedulesChanged.tell(broken.id)
      const home = await bench.read()
      expect(home.projects.map(({ live, finished, name }) => [name !== '', live.length, finished.length])).toEqual([
        [true, 0, 0],
        [true, 3, 5],
      ])
    }
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/usual-00000001.*next\.0\.id/u)]])
    expect(leaks(warn.mock.calls)).toEqual([])
    // Mended, it is whole again.
    broken.schedules = []
    stand.schedulesChanged.tell(broken.id)
    expect(named(await bench.read(), broken.id).live.length).toBe(3)
    bench.keeper.closed()
  })

  it('20 Tickets that wait, with titles of 900 KB each, fit in the answer', async () => {
    const stand = new HomeStandIn(dir)
    const long = 'a very long title '.repeat(50_000)
    const tickets = Array.from({ length: 20 }, (_, n) => ticket('returns', n + 1, `${n} ${long}`, { state: 'blocked', waits: 'owner', question: `Which plan? ${long}` }))
    stand.add(ID, { asks: { tickets } })
    stand.tickets(ID, tickets)
    const bench = keeping(stand)
    const project = named(await bench.read(), ID)
    expect(project.asks.length).toBe(20)
    expect(project.asks.every(({ title }) => title.length <= ASK_TITLE_MAX)).toBe(true)
    expect(JSON.stringify(project).length).toBeLessThan(20_000)
    bench.keeper.closed()
  })
})

describe('a source that takes long, or fails', () => {
  const BUSY = 'busy-00000001'
  /** A busy Project whose first chat said something in its transcript, and a quiet one. */
  async function two(patienceMs = 5) {
    const stand = new HomeStandIn(dir, { timing: { patienceMs } })
    const busy = stand.addSized('busy', 1)
    stand.addSized('quiet', 2)
    const session = busy.chats[0]!.sessionId!
    const file = join(dir, 'chat.jsonl')
    await writeFile(file, `${JSON.stringify({ parentUuid: null, isSidechain: false, type: 'assistant', uuid: 'u1', timestamp: '2026-12-31T09:00:00.000Z', sessionId: session, message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'From the transcript' }] } })}\n`)
    stand.transcripts.set(session, file)
    return { stand, busy, session, bench: keeping(stand) }
  }
  const now = (project: HomeProject, session: string): string | null => project.live.find(({ sessionId }) => sessionId === session)!.now

  it.each<[string, (project: HomeProject, session: string) => unknown, unknown, unknown]>([
    ['asks', ({ asks }) => asks.length, 0, 4],
    ['model', ({ finished }) => finished.length, 0, 10],
    ['autopilot', ({ run }) => run?.epic ?? null, null, 'returns'],
    ['runs', ({ run }) => run?.tickets.length, 0, 3],
    ['spec', ({ run }) => run?.waves, null, 2],
    ['transcript', now, null, 'From the transcript'],
  ])('%s: the answer goes without it, and it comes with a later one', async (source, of, empty, value) => {
    const { stand, session, bench } = await two()
    const open = hold(stand, `${source} ${source === 'transcript' ? session : BUSY}`)
    const home = await bench.read()
    expect(named(home, 'quiet-00000002').finished.length).toBe(3)
    expect(of(named(home, BUSY), session)).toBe(empty)
    expect(named(home, BUSY).live.length).toBe(14)
    await until(() => expect(stand.reads.filter((what) => what.startsWith('results')).length).toBe(2))
    const { touches } = bench.state
    open()
    await until(() => expect(bench.state.touches).toBeGreaterThan(touches))
    bench.state.clock += MOTION_MS
    expect(of(named(await bench.read(), BUSY), session)).toBe(value)
    bench.keeper.closed()
  })

  it.each<[string, (project: HomeProject) => unknown]>([
    ['asks', ({ asks }) => asks.length],
    ['model', ({ finished, run }) => [finished.length, run?.total]],
    ['autopilot', ({ run }) => run?.epic],
    ['runs', ({ run }) => run?.tickets.length],
    ['spec', ({ run }) => run?.waves],
  ])('%s: what was known last stands while it takes long and when it fails', async (source, of) => {
    const { stand, busy, bench } = await two()
    await settled(stand, bench)
    const before = of(named(await bench.read(), BUSY))
    // The journals and the spec are read again when a Wave starts and when main is at another commit.
    const again = (sha: string) => {
      stand.lines.tell(line(BUSY, 'wave-started', NOW, { wave: 2, tickets: ['05'] }))
      stand.tickets(BUSY, busy.model!.tickets, { source: { ref: 'refs/heads/main', sha, updatedAt: null, notice: null } })
    }
    const open = hold(stand, `${source} ${BUSY}`)
    again('a1')
    expect(of(named(await bench.read(true), BUSY))).toEqual(before)
    stand.failing.add(`${source} ${BUSY}`)
    open()
    await new Promise((resolve) => setTimeout(resolve, 20))
    again('b2')
    expect(of(named(await bench.read(true), BUSY))).toEqual(before)
    bench.keeper.closed()
  })

  it('the answer says whether its Asks were read for it: a list that is empty, or one of before, says nothing of what is missing in it', async () => {
    const { stand, bench } = await two()
    const read = async (fresh = false): Promise<[number, boolean]> => {
      const { asks, asksRead } = named(await bench.read(fresh), BUSY)
      return [asks.length, asksRead]
    }
    const open = hold(stand, `asks ${BUSY}`)
    expect(await read()).toEqual([0, false])
    open()
    await until(async () => expect(await read()).toEqual([4, true]))
    // They are read anew and take long: those of before stand, and may lack what the phone was told of since.
    stand.hub.close()
    const again = hold(stand, `asks ${BUSY}`)
    expect(await read(true)).toEqual([4, false])
    again()
    bench.keeper.closed()
  })

  it('the answer says so too when the hub could read only some of what is asked', async () => {
    const { stand, busy, bench } = await two()
    await settled(stand, bench)
    const asksRead = async (): Promise<boolean> => named(await bench.read(), BUSY).asksRead
    expect(await asksRead()).toBe(true)
    stand.ask(BUSY, { ...busy.asks, unread: true })
    await until(async () => expect(await asksRead()).toBe(false))
    // The same Asks, and now they are all: the phone hears it.
    stand.ask(BUSY, { ...busy.asks, unread: false })
    await until(async () => expect(await asksRead()).toBe(true))
    bench.keeper.closed()
  })

  it('a list of Tickets that came with an error leaves the last one', async () => {
    const { stand, busy, bench } = await two()
    await settled(stand, bench)
    const { finished, run } = named(await bench.read(), BUSY)
    stand.tickets(BUSY, [], { error: { code: 'failed', message: 'git did not answer' } })
    expect(named(await bench.read(), BUSY)).toMatchObject({ finished, run: { done: run!.done, total: run!.total, waves: 2 } })
    stand.tickets(BUSY, busy.model!.tickets.slice(0, 0))
    expect(named(await bench.read(), BUSY).finished).toEqual([])
    bench.keeper.closed()
  })

  it('what came late is taken as it is, unless something changed while it was read', async () => {
    const { stand, bench } = await two()
    await settled(stand, bench)
    const models = (): string[] => stand.reads.splice(0).filter((what) => what === `model ${BUSY}`)
    /** Reads the Tickets past the patience of an answer; `meanwhile` runs while they are read. */
    const slowly = async (meanwhile: () => void): Promise<void> => {
      const open = hold(stand, `model ${BUSY}`)
      await bench.read(true)
      // Under way already: no other read of it begins.
      stand.run(BUSY, null)
      await bench.read()
      expect(models()).toEqual([`model ${BUSY}`])
      meanwhile()
      const { touches } = bench.state
      open()
      await until(() => expect(bench.state.touches).toBeGreaterThan(touches))
      await bench.read()
    }
    await slowly(() => stand.tickets(BUSY, [doneTicket('returns', 9, 'Ninth', NOW)]))
    expect(models()).toEqual([`model ${BUSY}`])
    expect(named(await bench.read(), BUSY).finished.map(({ title }) => title)).toEqual(['Ninth'])
    // A Project whose run ended changes nothing more by itself.
    const open = hold(stand, `model ${BUSY}`)
    await bench.read(true)
    const { touches } = bench.state
    open()
    await until(() => expect(bench.state.touches).toBeGreaterThan(touches))
    expect(models()).toEqual([`model ${BUSY}`])
    await bench.read()
    expect(models()).toEqual([])
    bench.keeper.closed()
  })

  it.each([
    ['spec', (project: HomeProject) => project.run?.waves, 2],
    // The end of a run is reckoned from the Waves of the runs before it.
    ['runs', ({ run }: HomeProject) => run?.endsBy && 'has an end', 'has an end'],
    ['transcript', now, 'From the transcript'],
  ])('%s that failed once is read again with the next answer, and asks for none itself', async (source, of, value) => {
    const { stand, session, bench } = await two(ms(5_000))
    const what = `${source} ${source === 'transcript' ? session : BUSY}`
    stand.failing.add(what)
    await settled(stand, bench)
    expect(of(named(await bench.read(), BUSY), session)).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect([stand.reads.filter((each) => each === what), bench.state.touches]).toEqual([[], 0])
    stand.failing.clear()
    stand.schedulesChanged.tell(BUSY)
    bench.state.clock += MOTION_MS
    expect(of(named(await bench.read(), BUSY), session)).toBe(value)
    stand.reads.length = 0
    stand.schedulesChanged.tell(BUSY)
    await bench.read()
    expect(stand.reads).not.toContain(what)
    bench.keeper.closed()
  })

  it('all the Projects together wait once, not one after another', async () => {
    const patienceMs = 400
    const stand = new HomeStandIn(dir, { timing: { patienceMs } })
    stand.addTwenty()
    for (const { chats } of stand.projects) for (const { sessionId } of chats) stand.held.set(`transcript ${sessionId!}`, new Promise(() => undefined))
    for (const { id } of stand.projects) stand.held.set(`model ${id}`, new Promise(() => undefined))
    const { read, keeper } = keeping(stand)
    const from = performance.now()
    expect((await read()).projects.length).toBe(20)
    // Five rounds of four Projects, each of which would wait on its own.
    expect(performance.now() - from).toBeLessThan(3 * patienceMs)
    keeper.closed()
  })
})

describe('the windows have their turn while the answer is made', () => {
  it('between two chats that take long to mask, those of two Projects too', async () => {
    const own = new Set<string>()
    /** The chats masked in each turn of the event loop. */
    const turns: Set<string>[] = [new Set()]
    const find: typeof masked.sessions.find = (id) => {
      if (own.has(id) && !turns.at(-1)!.has(id)) {
        turns.at(-1)!.add(id)
        const from = performance.now()
        while (performance.now() - from < 12);
      }
      return masked.sessions.find(id)
    }
    const stand = new HomeStandIn(dir, { sessions: Object.assign(Object.create(masked.sessions) as typeof masked.sessions, { find }) })
    for (let p = 0; p < 4; p += 1) {
      const project = stand.add(`p${p}`)
      for (let c = 0; c < 3; c += 1) {
        own.add(`s${p}-${c}`)
        masked.add(`s${p}-${c}`, project.path)
        stand.chat(project.id, `s${p}-${c}`)
      }
    }
    const { keeper } = keeping(stand)
    let ticking = true
    const tick = (): void => {
      turns.push(new Set())
      if (ticking) setImmediate(tick)
    }
    tick()
    await keeper.read(false)
    ticking = false
    expect(turns.flatMap((ids) => [...ids]).length).toBe(own.size)
    expect(Math.max(...turns.map(({ size }) => size))).toBe(1)
    keeper.closed()
  })
})

describe('what changes while the answer is made, or only the Session tells', () => {
  it.each<[string, (stand: HomeStandIn) => void]>([
    ['removed', (stand) => void stand.projects.splice(1, 1)],
    ['kept on this computer only', (stand) => void Object.assign(stand.of('p2'), { localOnly: true })],
  ])('a Project %s meanwhile is not in the answer', async (_what, leave) => {
    const stand = new HomeStandIn(dir)
    for (const id of ['p1', 'p2', 'p3']) stand.add(id)
    const { read, keeper } = keeping(stand)
    const open = hold(stand, 'asks p3')
    const answer = read()
    await until(() => expect(stand.reads).toContain('asks p3'))
    leave(stand)
    open()
    expect((await answer).projects.map(({ id }) => id)).toEqual(['p1', 'p3'])
    keeper.closed()
  })

  it('a background task of the Orchestrator that ended, and its Session that closed, are heard at once', async () => {
    const stand = new HomeStandIn(dir)
    const { id, orchestrator } = stand.addSized('busy', 1)
    const bench = keeping(stand)
    await settled(stand, bench)
    const own = orchestrator!.sessionId!
    stand.event(own, { type: 'background_tasks', tasks: [] } as never)
    stand.of(id).orchestrator = { ...orchestrator!, backgroundTasks: 0 }
    await until(() => expect(bench.state.touches).toBe(1))
    expect(named(await bench.read(), id).orchestrator).toMatchObject({ tasks: 0 })

    // It said nothing yet since the phone came, and by the time its Project is looked for it has none.
    const other = new HomeStandIn(join(dir, 'other'))
    const quiet = other.addSized('quiet', 2)
    const second = keeping(other)
    await settled(other, second)
    const closing = quiet.orchestrator!.sessionId!
    quiet.orchestrator = null
    other.event(closing, { type: 'state', state: 'closed', error: null } as never)
    await until(() => expect(second.state.touches).toBe(1))
    expect(named(await second.read(), quiet.id).orchestrator).toBeNull()
    bench.keeper.closed()
    second.keeper.closed()
  })
})
