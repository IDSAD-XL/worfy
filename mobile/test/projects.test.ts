// What stands on the pages of the Projects (src/data/projects.ts): which row goes where, in which order, and that its words are
// those of src/shared/home/ (test/unit/home-words.test.ts, test/unit/home-shared.test.ts).
import { describe, expect, it } from 'vitest'
import type { HomeAsk, HomeProjectShown } from '../../src/shared/home/read'
import type { HomeChat, HomeRun } from '../../src/shared/ipc/home'
import type { ComputerHome } from '../src/data/home'
import { chatPage, chatsPage, EARLIER_MAX, emptyWords, isNamed, isOld, oldWords, projectsPage, sameRow } from '../src/data/projects'
import type { ComputerView } from '../src/link/computers'

const computer = (id: string, name: string, over: Partial<ComputerView> = {}): ComputerView => ({ id, name, state: 'on', slow: false, justLost: false, why: '', access: 'all', sleeping: false, lastSeen: 1, address: '', build: '1', nearby: false, epoch: 1, ...over })
const project = (name: string, over: Partial<HomeProjectShown> = {}): HomeProjectShown => ({ id: name, name, path: `/home/user/${name}`, paused: false, at: 5, asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [], ...over })
const chat = (nodeId: string, over: Partial<HomeChat> = {}): HomeChat => ({ nodeId, sessionId: `live-${nodeId}`, sdkSessionId: `sdk-${nodeId}`, kind: 'session', title: `Chat ${nodeId}`, state: 'idle', at: 5, now: null, tasks: 0, ...over })
const run: HomeRun = { epic: 'returns', status: 'running', stopping: false, stoppedByYou: false, cutOff: false, waitingFor: null, resumesAt: null, wave: 4, waves: 6, done: 3, total: 8, endsBy: null, tickets: [] }
const ask = (id: string, node: string | null, over: object = {}): HomeAsk => ({ known: true, id, verb: 'Answer', kind: 'session-question', title: `Asks ${id}`, text: 'Which plan?', since: 3, target: node === null ? { kind: 'run', runId: 'r', epic: 'returns' } : { kind: 'session', sessionId: `live-${node}` }, answerHere: true, sent: null, ...over }) as HomeAsk
const waits = (count: number) => ({ counts: { review: 0, accept: 0, waits: count } })
const home = (...projects: HomeProjectShown[]): ComputerHome => ({ projects, fresh: true, at: null, problem: '' })

const STUDIO = computer('s', 'Studio Mac')
const ATTIC = computer('a', 'Attic PC')

describe('the Projects', () => {
  it('those that wait stand first, then those that work, each in the order of worfy; the quiet ones by their time', () => {
    const page = projectsPage(new Map([
      ['s', home(project('lantern', { run, at: 9 }), project('orchard', { at: 1 }), project('returns-shop', { ...waits(2), run, at: 2 }))],
      ['a', home(project('tide-table', { at: 7 }), project('paper-boat', { run: { ...run, status: 'stopped' }, at: 99 }), project('kite', { ...waits(1), at: 99 }))],
    ]), [STUDIO, ATTIC])
    expect(page.active.map(({ title, tone, word, line, count }) => [title, tone, word, line, count])).toEqual([
      ['returns-shop', 'waits', 'Waits for you', 'Autopilot, Wave 4 of 6 of \u201creturns\u201d', 2],
      ['kite', 'waits', 'Waits for you', '', 1],
      ['lantern', 'works', 'Works', 'Autopilot, Wave 4 of 6 of \u201creturns\u201d', 0],
      ['paper-boat', 'stopped', 'Stopped', 'Autopilot stopped in \u201creturns\u201d', 0],
    ])
    expect(page.quiet.map(({ title, tone, word }) => [title, tone, word])).toEqual([['tide-table', 'quiet', 'Nothing runs'], ['orchard', 'quiet', 'Nothing runs']])
    expect(page.chats).toEqual([])
  })

  it('names the computer where a name is there twice, and one that is not connected in place of the state', () => {
    const homes = new Map([['s', home(project('lantern', { run }))], ['a', home(project('lantern'), project('kite', { run }))]])
    const words = (attic: ComputerView) => {
      const { active, quiet } = projectsPage(homes, [STUDIO, attic])
      return [...active, ...quiet].map(({ computer, title, word, pale }) => `${computer} ${title}: ${word}${pale ? ' (pale)' : ''}`)
    }
    expect(words(ATTIC)).toEqual(['s lantern: Works, on Studio Mac', 'a kite: Works', 'a lantern: Nothing runs, on Attic PC'])
    expect(words({ ...ATTIC, state: 'away' })).toEqual(['s lantern: Works, on Studio Mac', 'a kite: Attic PC is not connected (pale)', 'a lantern: Attic PC is not connected (pale)'])
    // For two seconds after a loss nothing changes. At the start of the app the rows are pale, and nothing is said of the computer yet.
    expect(words({ ...ATTIC, state: 'connecting', justLost: true })).toEqual(words(ATTIC))
    expect(words({ ...ATTIC, state: 'connecting' })).toEqual(['s lantern: Works, on Studio Mac', 'a kite: Works (pale)', 'a lantern: Nothing runs, on Attic PC (pale)'])
    expect(words({ ...ATTIC, state: 'connecting', slow: true })[1]).toBe('a kite: Attic PC is not connected (pale)')
  })

  it('a computer is named over the list only when it is not plainly there', () => {
    const read = home(project('lantern'))
    for (const view of [STUDIO, { ...STUDIO, access: 'read' as const }, { ...STUDIO, state: 'connecting' as const }]) expect(isNamed(view, read)).toBe(false)
    for (const view of [{ ...STUDIO, access: 'off' as const }, { ...STUDIO, state: 'away' as const }, { ...STUDIO, state: 'connecting' as const, slow: true }, { ...STUDIO, state: 'connecting' as const, sleeping: true }]) expect(isNamed(view, read)).toBe(true)
    expect(isNamed(STUDIO, { ...read, problem: 'worfy on Studio Mac is older than this app' })).toBe(true)
  })

  it.each<[string, Map<string, ComputerHome>, ComputerView[], string]>([
    ['No Project and no open chat has \u201czebra\u201d in its name.', new Map([['s', home(project('lantern'))]]), [STUDIO], ' zebra '],
    ['Reading the Projects\u2026', new Map(), [STUDIO], ''],
    ['Reading the Projects\u2026', new Map([['s', home()]]), [STUDIO, ATTIC], 'x'],
    ['No Projects on Studio Mac yet. Add one there: in worfy press Add project.', new Map([['s', home()]]), [STUDIO, { ...ATTIC, state: 'away' }], ''],
    ['The phone has read no Projects of Attic PC yet.', new Map(), [{ ...ATTIC, state: 'away' }], ''],
    ['', new Map(), [{ ...STUDIO, access: 'off' }], ''],
  ])('in place of rows it says "%s"', (words, homes, computers, typed) => {
    expect(emptyWords(homes, computers, typed)).toBe(words)
  })

  it.each<[string, Partial<ComputerView>, Partial<ComputerHome>, boolean, string]>([
    ['the newest one', {}, {}, false, ''],
    // Nothing is wrong yet, so nothing is said.
    ['not answered yet over a new connection', {}, { fresh: false }, true, ''],
    ['of a computer that cannot read a new one', {}, { fresh: false, at: new Date(2026, 0, 3, 14, 5).getTime(), problem: 'Studio Mac could not read its Projects: the disk is full' }, true, 'Studio Mac could not read its Projects: the disk is full. This list is from 3 January at 14:05'],
    ['of nobody knows when', {}, { fresh: false, problem: 'worfy on Studio Mac is older than this app' }, true, 'worfy on Studio Mac is older than this app'],
    ['of a moment ago, as most drops are over by then', { state: 'connecting', justLost: true }, { fresh: false }, false, ''],
    ['of a computer that is looked for', { state: 'connecting' }, { fresh: false }, true, ''],
    ['of a computer that is away', { state: 'away', lastSeen: new Date(2026, 0, 3, 14, 5).getTime() }, { fresh: false, problem: 'x' }, true, 'Studio Mac is not reachable, last seen 3 January at 14:05'],
  ])('a list %s', (_what, view, over, old, words) => {
    const now = new Date(2026, 11, 31, 10).getTime()
    const [one, have] = [{ ...STUDIO, ...view }, { ...home(project('lantern', { run })), ...over }]
    expect([isOld(one, have), oldWords(one, have, now)]).toEqual([old, words])
    expect(projectsPage(new Map([['s', have]]), [one]).active[0]!.pale).toBe(old)
  })

  it('a computer without a list has no rows, and rows of two computers have keys of their own', () => {
    expect(projectsPage(new Map([['s', { projects: null, fresh: false, at: null, problem: 'x' }]]), [STUDIO, ATTIC])).toEqual({ active: [], quiet: [], chats: [] })
    const { quiet } = projectsPage(new Map([['s', home(project('lantern'))], ['a', home(project('lantern'))]]), [STUDIO, ATTIC])
    expect(new Set(quiet.map(({ key }) => key)).size).toBe(2)
  })

  it('a search looks at the names of Projects, computers and open chats', () => {
    const homes = new Map([
      ['s', home(project('lantern', { orchestrator: chat('o', { kind: 'orchestrator', title: '' }), live: [chat('1', { title: 'The Kite form' }), chat('2')] }))],
      ['a', home(project('kite'), project('orchard'))],
    ])
    const found = (typed: string) => {
      const { active, quiet, chats } = projectsPage(homes, [STUDIO, ATTIC], typed)
      return [[...active, ...quiet].map(({ title }) => title), chats.map(({ title, line, computer, project, node }) => [title, line, computer, project, node])]
    }
    expect(found(' kite ')).toEqual([['kite'], [['The Kite form', 'in lantern', 's', 'lantern', '1']]])
    expect(found('attic')).toEqual([['kite', 'orchard'], []])
    expect(found('orchestr')).toEqual([[], [['Orchestrator', 'in lantern', 's', 'lantern', 'o']]])
    expect(found('zebra')).toEqual([[], []])
  })

  it('a chat that is found says that it waits, also when its turn is over', () => {
    const homes = new Map([['s', home(project('lantern', { live: [chat('1'), chat('2')], asks: [ask('q', '1')] }))]])
    expect(projectsPage(homes, [STUDIO], 'chat').chats.map(({ word, tone }) => [word, tone])).toEqual([['Question', 'waits'], ['Idle', 'quiet']])
  })
})

it('a row is drawn again for each value but its time, which stands on it as an age', () => {
  const [row] = chatsPage(project('lantern', { live: [chat('1', { state: 'busy' })] }), null).working
  expect(sameRow(row!, { ...row!, at: 99 })).toBe(true)
  for (const other of [{ session: 'sdk-new' }, { node: 'n' }, { ask: 'q' }, { word: 'Idle' }, { pale: true }]) expect(sameRow(row!, { ...row!, ...other })).toBe(false)
})

describe('the chats of a Project', () => {
  const names = (rows: readonly { title: string }[]): string[] => rows.map(({ title }) => title)

  it('each chat stands in one place, and the Orchestrator apart with what it asks', () => {
    const page = chatsPage(
      project('lantern', {
        orchestrator: chat('o', { kind: 'orchestrator', title: '', state: 'needs_permission' }),
        live: [chat('asks', { state: 'needs_permission' }), chat('polls', { tasks: 2 }), chat('works', { state: 'busy', now: 'pnpm test', tasks: 1 }), chat('idle', { at: 40 }), chat('late', { state: 'needs_permission' }), chat('broken', { state: 'error' })],
        asks: [ask('of-o', 'o'), ask('1', 'asks', { verb: 'Allow', kind: 'permission' }), ask('2', 'polls'), ask('run', null, { verb: 'Resume', kind: 'run-failed' }), { known: false, id: 'budget:1', title: 'Budget', text: 'Raise it?', since: null }],
        asksMore: 3,
        counts: { review: 2, accept: 1, waits: 10 },
      }),
      [{ id: 'sdk-idle', title: 'The same chat', at: 1, codex: false }, { id: 'sdk-old', title: 'An older one', at: 30, codex: true }, { id: '0d6f4c9e-aa', title: null, at: 50, codex: false }],
    )
    expect(page.orchestrator).toMatchObject({ chat: { title: 'Orchestrator', tone: 'waits', node: 'o', session: 'sdk-o' }, needs: [{ ask: 'of-o', node: 'o', word: 'Question' }] })
    expect(page.needs.map(({ title, word, line, tone, ask, node, session }) => [title, word, line, tone, ask, node, session])).toEqual([
      ['Asks 1', 'Permission', 'Which plan?', 'waits', '1', 'asks', 'sdk-asks'],
      ['Asks 2', 'Question', 'Which plan?', 'waits', '2', 'polls', 'sdk-polls'],
      ['Asks run', 'Stopped', 'Which plan?', 'stopped', 'run', null, null],
      ['Budget', 'Waits for you', 'Raise it?', 'waits', 'budget:1', null, null],
      // Their Asks are among the three that did not come.
      ['Chat late', 'Waits for you', '', 'waits', null, 'late', 'sdk-late'],
      ['Chat broken', 'Ended in an error', '', 'stopped', null, 'broken', 'sdk-broken'],
    ])
    expect([page.waits, page.there]).toEqual([9, '2 to review, 1 to accept, 1 more to answer'])
    expect(page.working.map(({ title, word, line }) => [title, word, line])).toEqual([['Chat works', '1 background task', 'pnpm test']])
    expect(page.earlier.map(({ title, word, line, node, session }) => [title, word, line, node, session])).toEqual([
      ['Session 0d6f4c9e', '', '', null, '0d6f4c9e-aa'],
      ['Chat idle', 'Idle', '', 'idle', 'sdk-idle'],
      ['An older one', '', 'Codex', null, 'sdk-old'],
    ])
  })

  it('says that a chat works while nothing is known of what it does', () => {
    expect(chatsPage(project('lantern', { live: [chat('1', { state: 'busy', tasks: 2 })] }), null).working).toMatchObject([{ word: 'Works, 2 background tasks', line: '' }])
  })

  it('without the Orchestrator and without anything open there is only the history, and of a long one the newest', () => {
    const history = Array.from({ length: EARLIER_MAX + 7 }, (_, n) => ({ id: `s-${n}`, title: `Session ${n}`, at: n, codex: false }))
    const page = chatsPage(project('lantern'), history, true)
    expect(page).toMatchObject({ orchestrator: null, needs: [], working: [], waits: 0, there: '', older: 7 })
    expect(page.earlier).toHaveLength(EARLIER_MAX)
    expect(page.earlier[0]).toMatchObject({ title: `Session ${EARLIER_MAX + 6}`, pale: true })
    expect(names(chatsPage(project('lantern'), null).earlier)).toEqual([])
  })
})

describe('the page of one chat', () => {
  const all = project('lantern', {
    orchestrator: chat('o', { kind: 'orchestrator', title: '', state: 'busy' }),
    live: [chat('asks', { tasks: 1 }), chat('late', { state: 'needs_permission', now: 'npm install' }), chat('stuck'), chat('works', { state: 'busy', tasks: 2 }), chat('over', { state: 'closed' })],
    asks: [ask('1', 'asks'), ask('2', 'asks', { verb: 'Allow', kind: 'permission' }), ask('3', 'stuck', { verb: 'Resume', kind: 'run-failed' })],
  })
  const at = (node: string | null, session: string | null = null) => chatPage(all, { node, session })

  it('is found by its Node or by its history, and says how it is', () => {
    expect(at('works')).toEqual({ title: 'Chat works', orchestrator: false, tone: 'works', word: 'Works, 2 background tasks', live: true, needs: [] })
    expect(at(null, 'sdk-works')).toEqual(at('works'))
    expect(at('o')).toMatchObject({ title: 'Orchestrator', orchestrator: true, live: true })
    expect(at('over')).toMatchObject({ word: 'Closed', live: false })
    expect(at(null, 'sdk-gone')).toEqual({ title: '', orchestrator: false, tone: 'quiet', word: 'Closed', live: false, needs: [] })
    expect(at(null, null)).toMatchObject({ title: '' })
  })

  it('has every thing that waits in it, also one whose Ask did not come', () => {
    expect(at('asks')).toMatchObject({ tone: 'waits', word: 'Waits for you', needs: [{ ask: '1', word: 'Question' }, { ask: '2', word: 'Permission' }] })
    expect(at('late')).toMatchObject({ tone: 'waits', word: 'Waits for you', needs: [{ ask: null, word: 'Waits for you', line: 'npm install' }] })
    expect(at('stuck')).toMatchObject({ tone: 'stopped', word: 'Stopped', needs: [{ ask: '3' }] })
  })
})
