// The Projects of a made-up computer (computer.ts), with invented names: what waits, works, is stopped and is quiet, an Autopilot
// that can be told things, and a history. A press changes the list and tells the phone, as worfy does; never the other way.
import type { z } from 'zod'
import type { OpenRequestEvent } from '../../../src/shared/agent/events'
import type { Ask } from '../../../src/shared/asks/asks'
import type { agentPermission, agentRequests } from '../../../src/shared/ipc/agent'
import { type autopilotDiscard, type autopilotForceStop, type autopilotInclude, type autopilotResume, type autopilotStart, type autopilotStop } from '../../../src/shared/ipc/autopilot'
import type { claudeHomeClose, claudeHomeSessions, HistorySession } from '../../../src/shared/ipc/claude-home'
import { type Home, type HomeChat, type homePushed, type HomeProject, type HomeRun, type homeWatch } from '../../../src/shared/ipc/home'
import type { sessionNodeViewSchema, sessionsStart, sessionsViews } from '../../../src/shared/ipc/sessions'
import type { workflowClose, workflowOpen } from '../../../src/shared/ipc/workflow'
import { briefly } from '../../../src/shared/polls/text'
import { type Around, madeChats, ROUNDS } from './chats'
import { REQUESTS } from './needs'
import { madeStarts, type Starts } from './new-session'
import { OTHER_ASKS, OTHER_TICKETS, STILL_ASKS, STRANGE_ASK, TICKET_ASKS, TICKETS } from './tickets'

/**
 * `usual`, or what is special about it. `waits`: its run waits for a busy Orchestrator. `stuck`: its run was cut off and cannot be
 * discarded. `lost`: the connection ends in the middle of Stop. `unread`: it cannot read its lists until it is asked for a history
 * the second time. `talks`, `long`, `lines` and `leaves` are of the first chat that is opened (chats.ts). `asks`: its agents ask for each kind of thing, one of them twice. `taken`: somebody at the computer is always
 * faster with an answer. `broken`: the connection ends in the middle of one. `refuses`: it refuses each.
 * `closed`: a chat ends soon after its request was read. `tickets`: Tickets of every form wait beside a permission. `markless`: the
 * same, and it cannot keep that an answer was sent. `dropped`: the connection ends in the middle of the answer to one. `vanishes`:
 * the oldest one is answered at the computer soon after it was read. `folded`: one Ticket waits. `still`: one thing of every kind
 * stands still. `late`: soon after a Ticket was read its list comes without the Asks, as when they were not read in time, and
 * later with them. `there`: what waits is only looked at on the computer. `strange`: it asks something this app does not know.
 * `lively`: its list changes five times in a second. `polls`: three chats wait with a round of questions (chats.ts).
 */
export type MadeKind = 'usual' | 'lively' | 'other' | 'empty' | 'stopped' | 'waits' | 'cut' | 'stuck' | 'elsewhere' | 'lost' | 'unread' | 'many' | 'talks' | 'long' | 'lines' | 'leaves' | 'asks' | 'taken' | 'broken' | 'refuses' | 'closed' | 'tickets' | 'markless' | 'dropped' | 'vanishes' | 'folded' | 'still' | 'late' | 'there' | 'strange' | 'polls'

/** What the computer answers on a channel; it does not know one that is not here. An error it throws is its answer too. */
export type Answers = Map<string, (input: Record<string, unknown>) => unknown>

const MINUTE = 60_000
const NOW = Date.now()
const ago = (minutes: number): number => NOW - minutes * MINUTE

const chat = (nodeId: string, title: string, over: Partial<HomeChat> = {}): HomeChat => ({ nodeId, sessionId: `live-${nodeId}`, sdkSessionId: `00000000-${nodeId}`, kind: 'session', title, state: 'idle', at: ago(12), now: null, tasks: 0, ...over })
const lead = (id: string, over: Partial<HomeChat>): HomeChat => chat(`${id}-orchestrator`, '', { kind: 'orchestrator', ...over })
const ask = (id: string, over: Partial<Ask> & Pick<Ask, 'title' | 'text' | 'target'>): Ask => ({ id, verb: 'Answer', kind: 'session-question', since: ago(5), answerHere: true, sent: null, ...over })
const project = (name: string, over: Partial<HomeProject> = {}): HomeProject => ({
  id: name, name, path: `/Users/user/work/${name}`, paused: false, at: ago(60 * 26), asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 },
  run: null, orchestrator: null, live: [], finished: [], results: [], next: [], ...over,
})

const RUN: HomeRun = {
  epic: 'returns', status: 'running', stopping: false, stoppedByYou: false, cutOff: false, waitingFor: null, resumesAt: null, wave: 4, waves: 6, done: 14, total: 22, endsBy: NOW + 95 * MINUTE,
  tickets: [
    { num: 15, title: 'The form takes a photo', state: 'done' },
    { num: 16, title: 'The mail names the parcel', state: 'done' },
    { num: 17, title: 'A refund goes to the card', state: 'done' },
    { num: 18, title: 'The list of returns', state: 'work' },
    { num: 19, title: 'A return is undone', state: 'work' },
    { num: 20, title: 'The label is printed', state: 'open' },
  ],
}

const RETURNS = project('returns-shop', {
  at: ago(0),
  asks: [
    ask('o1', { title: 'Orchestrator', text: briefly(ROUNDS['returns-orchestrator']), target: { kind: 'session', sessionId: 'live-returns-orchestrator' } }),
    ask('a1', { verb: 'Allow', kind: 'permission', title: 'Print the return label', text: 'Bash: npm install label-printer@4', since: ago(3), target: { kind: 'session', sessionId: 'live-label', requestId: 'r1' } }),
    ask('q1', { title: 'Words of the refund mail', text: 'Two texts are ready, a short one and one that names the day the money comes. Which one goes out?', since: ago(47), target: { kind: 'session', sessionId: 'live-mail', requestId: 'q1' } }),
  ],
  counts: { review: 2, accept: 1, waits: 5 },
  run: RUN,
  orchestrator: lead('returns', { state: 'busy', at: ago(0), now: 'Two Tickets are in work. The label waits for the printer, so it goes last.', tasks: 2 }),
  live: [
    chat('label', 'Print the return label', { state: 'needs_permission', at: ago(3), now: 'npm install label-printer@4' }),
    chat('list', 'The list of returns', { state: 'busy', at: ago(0), now: 'Reading how the orders are sorted before the list gets a filter of its own.', tasks: 2 }),
    chat('undo', 'A return is undone by the customer', { state: 'busy', at: ago(1), now: 'npm test -- returns/undo' }),
    chat('mail', 'Words of the refund mail', { at: ago(47), now: 'Two texts are ready.' }),
    chat('photo', 'The form takes a photo', { at: ago(74), now: 'Done: a photo up to 10 MB is taken, a larger one is made smaller first.' }),
  ],
  finished: [{ epic: 'returns', num: 17, title: 'A refund goes to the card', at: ago(33), pr: 212 }],
})

const permission = { verb: 'Allow', kind: 'permission' } as const
/** More of what waits: a second request of one chat, a change of many files, several questions at once, a proposal, one this app does not know, and one that is over. */
const MORE_ASKS = [
  ask('a2', { ...permission, title: 'Print the return label', text: 'Bash: cat > labels/table.csv <<EOF', target: { kind: 'session', sessionId: 'live-label', requestId: 'r2' } }),
  ask('c1', { ...permission, title: 'The shelves have new numbers', text: 'Codex wants to change files', target: { kind: 'session', sessionId: 'live-shelf', requestId: 'c1' } }),
  ask('q2', { title: 'A return is undone by the customer', text: 'Until when can a customer undo a return?', target: { kind: 'session', sessionId: 'live-undo', requestId: 'q2' } }),
  ask('p1', { ...permission, title: 'The list of returns', text: 'Profile change proposed: commands.test', target: { kind: 'session', sessionId: 'live-list', requestId: 'p1' } }),
  ask('s1', { ...permission, title: 'The form takes a photo', text: 'Signs the build', target: { kind: 'session', sessionId: 'live-photo', requestId: 's1' } }),
  ask('g1', { ...permission, title: 'The basket keeps its goods', text: 'Bash: npm test', target: { kind: 'session', sessionId: 'live-photo', requestId: 'g1' } }),
]

/** The chats that wait with a round of questions, named as worfy names them. */
const POLLS = ([['money', 'The page of the refund', 26], ['raced', 'The label at home', 31], ['far', 'The export at night', 60]] as const).map(([node, title, minutes]) => ({
  chat: chat(node, title, { at: ago(minutes), now: briefly(ROUNDS[node]) }),
  ask: ask(`session:live-${node}:poll`, { title, text: briefly(ROUNDS[node]), since: ago(minutes), target: { kind: 'session', sessionId: `live-${node}` }, answerHere: false }),
}))

const asAsk = ({ minutes, ...over }: (typeof TICKET_ASKS)[number]): Ask => ask(over.id, { ...over, since: ago(minutes) })

const QUIET = ['orchard', 'tide-table', 'paper-boat', 'kite-club', 'night-train', 'salt-map']
const usual = (): HomeProject[] => [
  project('lantern', { at: ago(4), live: [chat('wick', 'The light follows the sunset', { state: 'busy', at: ago(4), now: 'Measuring how long the lamp takes to go dim.' }), chat('glass', 'A second colour', { at: ago(190) })] }),
  RETURNS,
  project('orchard', { at: ago(60 * 3), finished: [{ epic: 'harvest', num: 8, title: 'The harvest is counted by tree', at: ago(60 * 3), pr: null }] }),
  project('tide-table', { paused: true, results: [{ id: 'card:1', kind: 'card', title: 'Three ways to show a spring tide', at: ago(60 * 27) }] }),
]

function made(kind: MadeKind): HomeProject[] {
  const [lantern, returns, ...rest] = usual() as [HomeProject, HomeProject, ...HomeProject[]]
  const quietly = { ...returns, asks: [], counts: { review: 0, accept: 0, waits: 0 }, live: returns.live.slice(3), orchestrator: { ...returns.orchestrator!, state: 'idle' as const, tasks: 0, now: 'Wave 4 is stopped: 3 of its 6 Tickets are ready.', at: ago(20) } }
  switch (kind) {
    case 'empty':
      return []
    case 'other':
      return [project('paper-boat', { at: ago(60 * 5), live: [chat('fold', 'Fold it from one sheet', { at: ago(60 * 5), now: 'Done: the drawing has nine steps.' })] }), project('kite-club', { at: ago(60 * 50) })]
    case 'stopped':
    case 'elsewhere':
      return [lantern, { ...quietly, run: { ...RUN, status: 'stopped', stoppedByYou: true, endsBy: null, tickets: [] } }, ...rest]
    case 'waits':
      return [lantern, { ...returns, run: { ...RUN, status: 'waiting', waitingFor: 'orchestrator', wave: null, waves: null, endsBy: null, tickets: [] } }, ...rest]
    case 'cut':
    case 'stuck':
      return [lantern, { ...quietly, run: { ...RUN, status: 'stopped', cutOff: true, endsBy: null, tickets: [] } }, ...rest]
    case 'asks':
      return [lantern, { ...returns, asks: [...returns.asks, ...MORE_ASKS], counts: { ...returns.counts, waits: returns.counts.waits + MORE_ASKS.length } }, ...rest]
    case 'tickets':
    case 'markless':
    case 'dropped':
    case 'vanishes':
    case 'late':
      return [lantern, { ...returns, asks: [returns.asks[1]!, ...TICKET_ASKS.map(asAsk)], counts: { review: 2, accept: 1, waits: TICKET_ASKS.length + 2 } }, ...rest]
    case 'there':
      return [lantern, { ...quietly, run: null, counts: { review: 3, accept: 2, waits: 2 } }, ...rest]
    case 'strange':
      return [lantern, { ...quietly, asks: [asAsk(STRANGE_ASK)], counts: { review: 0, accept: 0, waits: 1 } }, ...rest]
    case 'polls':
      return [lantern, { ...quietly, run: null, live: POLLS.map(({ chat }) => chat), asks: POLLS.map(({ ask }) => ask), counts: { review: 0, accept: 0, waits: POLLS.length } }, ...rest]
    case 'folded':
      return [project('paper-boat', { at: ago(90), orchestrator: lead('boat', { at: ago(90) }), asks: OTHER_ASKS.map(asAsk), counts: { review: 0, accept: 0, waits: OTHER_ASKS.length } })]
    case 'still':
      return [lantern, { ...quietly, live: returns.live.slice(1).map((one) => (one.nodeId === 'photo' ? { ...one, state: 'error' } : one)), asks: STILL_ASKS.map(asAsk), counts: { review: 0, accept: 0, waits: STILL_ASKS.length } }, ...rest]
    case 'many':
      return Array.from({ length: 20 }, (_, n) => {
        const one = n % 4 === 0 ? returns : n % 4 === 1 ? lantern : project(QUIET[n % QUIET.length]!, { at: ago(60 * n), finished: rest[0]!.finished })
        return { ...one, id: `${one.id}-${n + 1}`, name: `${one.name}-${n + 1}`, path: `${one.path}-${n + 1}` }
      })
    default:
      return [lantern, returns, ...rest]
  }
}

const TITLES = ['The basket keeps its goods', 'Prices with a discount are rounded as the bank does it', 'Search finds an order by its number', 'The delivery date in the mail', 'An address is checked before the parcel is made, also one in another country']
const history = (count: number): HistorySession[] =>
  Array.from({ length: count }, (_, n) => ({ sessionId: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: TITLES[n % TITLES.length]!, size: 1_000, modifiedAt: ago(60 * 5 * (n + 1)), live: false, ...(n % 7 === 3 ? { vendor: 'codex' } : {}) }))

type Answer<C extends { output: z.ZodType }> = z.input<C['output']>

/**
 * The answers of a computer of `kind`. `push`: what it tells the phone by itself. `lose`: the connection ends, and the computer is
 * not there any more. `drop`: it ends, and the phone finds the computer again. `starts`: how it begins a chat.
 */
export function madeHome(kind: MadeKind, { push, lose, drop = lose }: { push: (channel: string, payload: unknown) => void; lose: () => void; drop?: () => void }, starts?: Starts): Answers {
  let home: Home = { projects: made(kind) }
  let version = 1
  const list = (next: (project: HomeProject) => HomeProject): void => {
    home = { projects: home.projects.map(next) }
    version += 1
    push('home.pushed', { version, result: { ok: true, value: home } } satisfies z.input<(typeof homePushed)['payload']>)
  }
  /** Without these Asks, and without them in the number. */
  const freed = (one: HomeProject, isOver: (ask: Ask) => boolean): HomeProject => {
    const asks = one.asks.filter((each) => !isOver(each))
    return asks.length === one.asks.length ? one : { ...one, asks, counts: { ...one.counts, waits: one.counts.waits - one.asks.length + asks.length } }
  }
  /** What was pressed is done, and the list is told later, as at a real computer. */
  const goes = (isOver: (ask: Ask) => boolean): void => void setTimeout(() => list((one) => freed(one, isOver)), 700)
  const change = (id: unknown, run: HomeRun | null): void =>
    list((one) => (one.id === id ? { ...freed(one, ({ target }) => target.kind === 'run'), run, orchestrator: run?.status === 'running' ? one.orchestrator : (one.orchestrator && { ...one.orchestrator, state: 'idle', tasks: 0 }) } : one))
  /** What was answered: each counts once, also here. */
  const over = new Set<string>()
  /** Only what the list names waits in a chat too: else an agent that works would wait there. */
  const asked = new Set(home.projects.flatMap(({ asks }) => asks.flatMap(({ target }) => (target.kind === 'session' ? [target.requestId] : []))))
  const waiting = (sessionId: unknown): readonly OpenRequestEvent[] => (REQUESTS[String(sessionId)] ?? []).filter(({ requestId }) => asked.has(requestId) && !over.has(requestId))
  function takes({ sessionId, requestId }: Record<string, unknown>): Answer<typeof agentPermission> | undefined {
    if (kind === 'broken') return void lose()
    if (kind === 'refuses') throw new Error('agent.permission: worfy closes and takes no answers')
    const waits = waiting(sessionId).some((each) => each.requestId === requestId)
    over.add(String(requestId))
    const isIt = ({ target }: Ask): boolean => target.kind === 'session' && target.requestId === requestId
    // The list is told later, as at a real computer.
    setTimeout(() => list((one) => (one.asks.some(isIt) ? { ...one, asks: one.asks.filter((each) => !isIt(each)), counts: { ...one.counts, waits: one.counts.waits - 1 }, live: one.live.map((each) => (each.sessionId === sessionId && waiting(sessionId).length === 0 ? { ...each, state: 'busy', now: 'It goes on.' } : each)) } : one)), 700)
    return { answered: waits && kind !== 'taken' }
  }
  let read = false
  function requests({ sessionId }: Record<string, unknown>): Answer<typeof agentRequests> {
    if (kind === 'closed') {
      if (read) throw new Error(`agent.requests: No live Session ${String(sessionId)}`)
      read = true
      const isIn = ({ target }: Ask): boolean => target.kind === 'session' && target.sessionId === sessionId
      setTimeout(() => list((one) => ({ ...one, asks: one.asks.filter((each) => !isIn(each)), live: one.live.filter((each) => each.sessionId !== sessionId) })), 700)
    }
    return { requests: [...waiting(sessionId)] }
  }
  /** The state of the run as worfy answers it; what the list shows comes after it. */
  const state = (projectId: unknown, over: object = {}): Answer<typeof autopilotStop> => ({
    projectId: String(projectId), epic: 'returns', status: 'running', wave: 4, backgroundTasks: 0, resumesAt: null, reason: null, message: null, resumable: [], stopping: false, ticketsInWork: 0, harnessBehind: null, revision: version, ...over,
  })
  const told = (projectId: unknown, run: HomeRun | null, answer: Answer<typeof autopilotStop>): Answer<typeof autopilotStop> => {
    setTimeout(() => change(projectId, run), 700)
    return answer
  }
  const stopped: HomeRun = { ...RUN, status: 'stopped', stoppedByYou: true, endsBy: null, tickets: [] }
  if (kind === 'lively') setInterval(() => list((one) => ({ ...one, live: one.live.map((each) => (each.state === 'busy' ? { ...each, now: `Reads file ${version}.` } : each)) })), 200)
  let histories = 0
  const node = (nodeId: string, sessionId: string): z.input<typeof sessionNodeViewSchema> => ({ projectId: 'returns-shop', nodeId, sessionId, sdkSessionId: null, state: 'closed', error: null, cwd: '/Users/user/work/returns-shop', model: null, version: 1 })
  const around: Around = {
    push,
    drop,
    lose,
    list: (projectId, next) => {
      home = { projects: home.projects.map((one) => (one.id === projectId ? next(one) : one)) }
      version += 1
      push('home.pushed', { version, result: { ok: true, value: home } } satisfies z.input<(typeof homePushed)['payload']>)
    },
  }
  const chats = madeChats(kind, around)
  const fresh = madeStarts(starts, chats, around)
  const channels = {
    'workflow.open': ({ root }: Record<string, unknown>): Answer<typeof workflowOpen> => {
      if (kind === 'vanishes') setTimeout(() => list((one) => freed(one, ({ target }) => target.kind === 'ticket' && target.num === 21)), 2_500)
      if (kind === 'late') {
        const { projects } = home
        setTimeout(() => list((one) => ({ ...one, asks: [], asksRead: false })), 2_500)
        setTimeout(() => list((one) => projects.find(({ id }) => id === one.id)!), 12_000)
      }
      return { root: String(root), epics: [], tickets: [...(kind === 'folded' ? OTHER_TICKETS : TICKETS)], error: null, branchErrors: [] }
    },
    'workflow.close': (): Answer<typeof workflowClose> => ({ closed: true }),
    'asks.answerSent': ({ epic, num }: Record<string, unknown>): void => {
      if (kind === 'markless') throw new Error('asks.answerSent: its disk is full')
      const isIt = ({ target }: Ask): boolean => target.kind === 'ticket' && target.epic === epic && target.num === num
      setTimeout(() => list((one) => (one.asks.some(isIt) ? { ...one, asks: one.asks.map((each) => (isIt(each) ? { ...each, sent: { at: Date.now(), state: 'sent' } } : each)), counts: { ...one.counts, waits: one.counts.waits - 1 } } : one)), 700)
    },
    'asks.dismissRun': ({ runId }: Record<string, unknown>): void => goes(({ target }) => target.kind === 'run' && target.runId === runId),
    'autopilot.include': ({ projectId, ticket }: Record<string, unknown>): Answer<typeof autopilotInclude> => {
      goes(({ kind: what, target }) => what === 'side-effects' && target.kind === 'ticket' && target.num === ticket)
      return state(projectId)
    },
    'sessions.views': (): Answer<typeof sessionsViews> => ({ views: [node('photo', 'live-photo'), node('old', 'live-old'), node('list', 'live-list')] }),
    'sessions.start': ({ nodeId }: Record<string, unknown>): Answer<typeof sessionsStart> => {
      const begun = fresh.again(nodeId)
      if (begun !== undefined) return begun
      goes(({ kind: what }) => what === 'session-cut-off')
      return node('old', 'live-old')
    },
    'home.watch': (): Answer<typeof homeWatch> => ({ version, result: kind === 'unread' ? { ok: false, error: 'its disk does not answer' } : { ok: true, value: home } }),
    'claudeHome.sessions': ({ projectRoot }: Record<string, unknown>): Answer<typeof claudeHomeSessions> => {
      histories += 1
      if (kind === 'unread' && histories === 1) throw new Error('its disk does not answer')
      if (kind === 'unread') setTimeout(() => change(null, null), 700)
      return { live: [], history: history(kind === 'many' ? 200 : String(projectRoot).endsWith('returns-shop') ? 9 : 2) }
    },
    'agent.requests': requests,
    'agent.permission': takes,
    'agent.answerQuestion': takes,
    'claudeHome.close': (): Answer<typeof claudeHomeClose> => ({ closed: true }),
    'autopilot.stop': ({ projectId }: Record<string, unknown>): Answer<typeof autopilotStop> | undefined => {
      if (kind === 'lost') return void lose()
      // Without a Ticket in work there is nothing to wait for.
      if (kind === 'waits') return told(projectId, { ...stopped, wave: null, waves: null }, state(projectId, { status: 'stopped', wave: 0, reason: 'user-stop' }))
      return told(projectId, { ...RUN, stopping: true }, state(projectId, { stopping: true, ticketsInWork: 2 }))
    },
    'autopilot.forceStop': ({ projectId }: Record<string, unknown>): Answer<typeof autopilotForceStop> => told(projectId, stopped, state(projectId, { status: 'stopped', reason: 'user-force-stop' })),
    'autopilot.start': ({ projectId }: Record<string, unknown>): Answer<typeof autopilotStart> =>
      kind === 'elsewhere' ? { runningElsewhere: { epic: 'returns', machine: 'Attic PC', message: 'Autopilot is already running Epic returns of this repository on Attic PC' } } : told(projectId, RUN, state(projectId)),
    'autopilot.resume': ({ projectId }: Record<string, unknown>): Answer<typeof autopilotResume> => told(projectId, RUN, state(projectId)),
    'autopilot.discard': ({ projectId }: Record<string, unknown>): Answer<typeof autopilotDiscard> =>
      kind === 'stuck'
        ? state(projectId, { status: 'stopped', message: 'Could not discard the Run: the disk is full', cutOff: { at: ago(9), after: 'crash' } })
        : told(projectId, null, state(projectId, { status: 'stopped', reason: 'discarded' })),
    ...chats,
    ...fresh.channels,
    // A chat takes the message, and what waited for one is over.
    'agent.send': (input: Record<string, unknown>): unknown => {
      if (kind === 'dropped') return void lose()
      goes(({ kind: what, target }) => what === 'session-error' && target.kind === 'session' && target.sessionId === input['sessionId'])
      return chats['agent.send']!(input)
    },
  }
  return new Map<string, (input: Record<string, unknown>) => unknown>(Object.entries(channels))
}

/** The list the phone kept of a computer that was last there at `seen`: it is as it was then, and has no line of a chat. */
export function keptHome(kind: MadeKind, seen = NOW): Home {
  const then = (at: number | null): number | null => at && at - (NOW - seen)
  const kept = (one: HomeChat): HomeChat => ({ ...one, at: then(one.at), now: null })
  return { projects: made(kind).map((one) => ({ ...one, at: then(one.at), asks: one.asks.map((each) => ({ ...each, since: then(each.since) })), orchestrator: one.orchestrator && kept(one.orchestrator), live: one.live.map(kept) })) }
}
