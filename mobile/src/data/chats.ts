// The chats that are open on the phone: read from the file of the Session at the computer and heard live, joined by
// src/shared/chat/followed-chat.ts, and written to. No React Native here: use-chat.ts gives it to the page.
//
// A chat that worfy runs is followed by the steps of `agent.follow` (src/shared/ipc/agent.ts): follow, read the end of the file
// with what waits and what is queued, read on once more, and again when a turn ends. The call names every chat that is open, so
// a second one starts the steps of the first again. Without one it names none: else the phone would be sent every word of every
// agent. A chat that worfy does not run is read from its file, and read on when the computer says that the file grew.
//
// After a new connection, and when a turn ends, the file is read on from where the phone had it, piece after piece. When more came
// than READ.pieces hold, or the file is another one, the chat begins anew with its end, and what was heard above that goes with
// the rest: a chat that begins later is right, one with a hole, or with a part of it twice, is not. So the chat says where it
// begins also when the phone holds more events than it keeps: its beginning goes then, never its middle (followed-chat.ts).
//
// The computer sends what happened during a short drop as soon as it is over, and `agent.follow` is answered after that. So what
// comes until then is kept (`waiting`) and heard with the answer: before the hole when it is of the old connection, else after it.
//
// Nothing of a chat is ever written to a file of the app. A page that is left keeps its chat in memory, so that coming back shows it
// at once; what is of a computer goes with its list (home.ts).
import { z } from 'zod'
import { type AgentEvent, agentEvent, type OpenRequestEvent, openRequestEvent, queueSnapshotSchema, type QueuedMessage } from '../../../src/shared/agent/events'
import { chatEvents, chatFollowed, chatFromFile, chatHeard, chatRead, EMPTY_CHAT, type FollowedChat } from '../../../src/shared/chat/followed-chat'
import type { Keep } from '../../../src/shared/chat/session-log'
import { agentControls, agentEvent as agentHeard, agentFollow, agentRequests } from '../../../src/shared/ipc/agent'
import { claudeHomeTranscript } from '../../../src/shared/ipc/claude-home'
import type { HomeChat } from '../../../src/shared/ipc/home'
import { orchestratorOpen } from '../../../src/shared/ipc/orchestrator'
import { sessionsResume } from '../../../src/shared/ipc/sessions'
import { answerText } from '../../../src/shared/polls/answer'
import { answersOf } from '../../../src/shared/polls/draft'
import type { Round } from '../../../src/shared/polls/round'
import type { Computers, ComputerView } from '../link/computers'
import type { Transport } from '../link/transport'
import { type ChatLine, chatLines, type NowLine } from './chat-lines'
import { type Draft, type Drafts, markOf, NOT_SENT } from './drafts'
import { CODEX, type Folders } from './folders'
import { type HomeStore, NO_HOME, projectOf } from './home'
import { LATE_MS } from './needs'
import { askedRound, isAsked, pollCan } from './polls'

/** Where a chat is: the computer, the Project there, its Node on the Canvas while worfy runs it, and the id of its history. */
export interface ChatPlace {
  computer: string
  project: string
  node: string | null
  session: string | null
}

export interface ChatView {
  lines: readonly ChatLine[]
  /** Something was read: a chat without lines is empty then. */
  read: boolean
  /** Read over the connection that is there now, to its end. */
  fresh: boolean
  /** What is above the first line. `cut`: more than the phone keeps. */
  above: 'nothing' | 'more' | 'reading' | 'cut'
  /** worfy runs it, so it can be written to; false: it is closed. null: not known yet. */
  runs: boolean | null
  now: NowLine | null
  /** A turn runs. */
  turn: boolean
  /** The round of questions the computer says the chat waits with, in its words (polls.ts, askedRound); null: with none. */
  asked: string | null
  /** That round is not among the lines: it is looked for further up, or it was not found. */
  round: 'here' | 'seeking' | 'missing'
  /** Why it could not be read, in words of the computer; else empty. */
  problem: string
  /** Its ids now: `/clear` gives it another history. */
  node: string | null
  session: string | null
}
export const NO_CHAT: ChatView = { lines: [], read: false, fresh: false, above: 'nothing', runs: null, now: null, turn: false, asked: null, round: 'here', problem: '', node: null, session: null }

/** What a phone keeps of a chat. */
const KEEP: Keep = { events: 5_000, steps: 40, lists: 20, allSteps: 400, ended: false }
/**
 * Bytes of the file: the first read of a chat, one of «Load earlier», and one that goes on from where the phone had it; of those
 * `pieces` one after the other at the most.
 */
export const READ = { end: 512 * 1024, page: 512 * 1024, on: 1024 * 1024, pieces: 8 }
/** A page of tools alone holds no line to read: so many are read at once, at the most. */
const PAGES = 3
const LINES = 8
/** So many pages are read by themselves for the beginning of a round of questions: 4 MB. */
const SEEK = 8
/** So many chats stay in memory after their page was left. */
const LEFT = 4
const NOT_THERE = 'This chat is not on the computer any more'
const NOT_IN_TIME = 'Not sent in time. What you filled in stays here.'
const BEGUN_ANEW = 'Not sent: this chat was begun anew.'

/** Item by item, as src/shared/home/read.ts: one event of a newer worfy must not take the chat from the phone. */
const each = <T extends z.ZodType>(one: T) => z.array(z.unknown()).transform((all) => all.flatMap((item): z.output<T>[] => {
  const read = one.safeParse(item)
  return read.success ? [read.data] : []
}))
const cursorSchema = claudeHomeTranscript.output.shape.cursor
type Cursor = z.output<typeof cursorSchema>
const transcript = { ...claudeHomeTranscript, output: z.object({ found: z.boolean(), events: each(agentEvent), cursor: cursorSchema, reset: z.boolean(), more: z.boolean(), earlier: z.number().optional().catch(undefined) }) }
const requests = { ...agentRequests, output: z.object({ requests: each(openRequestEvent) }) }
const controls = { ...agentControls, output: z.object({ queue: queueSnapshotSchema, turn: z.boolean().optional().catch(undefined) }) }

interface Open {
  place: ChatPlace
  /** The pages it is on. */
  users: number
  root: string | null
  /** The live Session, by the id of the `agent.*` channels; null: worfy does not run it. */
  live: string | null
  known: boolean
  /**
   * Ids it had until it was renamed, with the `epoch` of the connection that told so: over that one the list of the Project may
   * still hold an old id. One that the list calls closed, or that a new connection brings, is no old one: it runs again.
   */
  was: Map<string, number>
  /** Until the list of the Project holds the Session that was just started again. */
  ahead: boolean
  /** The `epoch` of the connection over which it was heard all the time until now; null: something may be missing. */
  heard: number | null
  chat: FollowedChat
  /** What was read above the end, by «Load earlier», and the place in the file where that begins. */
  older: readonly AgentEvent[]
  earlier: number | null
  cut: boolean
  cursor: Cursor | null
  requests: readonly OpenRequestEvent[]
  queue: { items: readonly QueuedMessage[]; paused: boolean }
  /** The message on its way that `view` has. */
  sent: Draft['sent']
  /** The anchors of the rounds answered from this phone. */
  mine: Set<string>
  /** The round the computer says it waits with, and how many pages were read for it. */
  asking: string | null
  sought: number
  turn: boolean
  /** What the reads now are for: the connection with its access, and the id of the Session or of the history. */
  over: string | null
  /** The newest steps: an answer to older ones is not looked at. */
  run: object
  /** The steps for which the computer said what waits and what is queued. */
  asked: object | null
  /** One read of the file at a time. */
  reading: Promise<void>
  read: boolean
  fresh: boolean
  paging: boolean
  problem: string
  folder: (() => void) | null
  timer: ReturnType<typeof setTimeout> | undefined
  lines: ReturnType<typeof chatLines>
  view: ChatView
  stale: boolean
}

/** One `agent.follow`, over one connection. */
interface Follow {
  /** The connection and the ids. */
  key: string
  done: boolean
  timer?: ReturnType<typeof setTimeout>
}
/** An event that came while no `agent.follow` was answered. */
interface Early {
  epoch: number
  session: string
  event: AgentEvent
}

const unread = (place: ChatPlace): Open => ({
  place, users: 0, root: null, live: null, known: false, was: new Map(), ahead: false, heard: null, chat: EMPTY_CHAT, older: [], earlier: null, cut: false, cursor: null, requests: [],
  queue: { items: [], paused: false }, sent: null, mine: new Set(), asking: null, sought: 0, turn: false, over: null, run: {}, asked: null, reading: Promise.resolve(), read: false, fresh: false, paging: false, problem: '', folder: null, timer: undefined,
  lines: chatLines(), view: NO_CHAT, stale: false,
})
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
/** worfy runs no Session with the id it was asked for. */
const isOver = (error: unknown): boolean => /No live Session /.test(wordsOf(error))
/** The connection the computer keeps subscriptions for; null: none, or it shows this phone nothing. A change of the access ends them too. */
const linkOf = ({ state, access, epoch }: ComputerView): string | null => (state === 'on' && access !== null && access !== 'off' ? `${epoch} ${access}` : null)

export function createChats({
  computers,
  transport,
  home,
  folders,
  drafts,
  pace = 50,
  retry = 5_000,
  most = READ.pieces,
}: {
  computers: Pick<Computers, 'get' | 'subscribe'>
  transport: Transport
  home: Pick<HomeStore, 'get' | 'subscribe'>
  folders: Folders
  drafts: Pick<Drafts, 'get' | 'send' | 'look' | 'subscribe' | 'fill' | 'answer' | 'settled'>
  /** The least time between two looks at the events, ms: an agent sends dozens a second. */
  pace?: number
  /** After a call that failed over a connection that holds, and before a file that was not there is looked for again. */
  retry?: number
  /** So many reads go on from a place in the file before the chat begins anew. */
  most?: number
}) {
  let opens: Open[] = []
  const listeners = new Set<() => void>()
  const follows = new Map<string, Follow>()
  const hearing = new Map<string, () => void>()
  /** What came from a computer before `agent.follow` was answered, oldest first. */
  const waiting = new Map<string, Early[]>()
  let drawing: ReturnType<typeof setTimeout> | null = null
  /** How long the last drawing took, from the look at the events until the page stood there, and when it ended. */
  let last = { took: 0, at: 0 }
  /** When the one that goes on now began, and what waits for its end. */
  let drawn: { from: number; end: ReturnType<typeof setTimeout> } | null = null

  const find = ({ computer, project, node, session }: ChatPlace): Open | undefined =>
    opens.find(({ place }) => place.computer === computer && place.project === project && ((node !== null && place.node === node) || (session !== null && place.session === session)))
  const viewOf = (id: string): ComputerView | undefined => computers.get().computers.find((view) => view.id === id)

  // ---- What the page sees

  /**
   * Joining and folding a long chat, reading its last text and drawing it cost some milliseconds, so it is done once for all that
   * came meanwhile, and never for more than a third of the time: the rest is for the finger of the person.
   */
  function changed(open: Open): void {
    open.stale = true
    if (drawn === null) drawing ??= setTimeout(draw, Math.max(0, last.at + Math.max(pace, last.took * 2) - Date.now()))
  }
  function draw(): void {
    if (drawing !== null) clearTimeout(drawing)
    drawing = null
    // React draws after the listeners, still in this task: what is timed now comes once the page stands there.
    drawn ??= { from: Date.now(), end: setTimeout(stood) }
    for (const open of opens) if (open.stale && open.users > 0) look(open)
    for (const listener of listeners) listener()
  }
  function stood(): void {
    last = { took: Date.now() - drawn!.from, at: Date.now() }
    drawn = null
    const late = opens.find(({ stale, users }) => stale && users > 0)
    if (late !== undefined) changed(late)
  }
  function eventsOf({ chat, older }: Open): { events: readonly AgentEvent[]; first: number } {
    const { events, first } = chatEvents(chat)
    return older.length === 0 ? { events, first } : { events: [...older, ...events], first: first - older.length }
  }
  function look(open: Open): void {
    open.stale = false
    const { place, chat, queue, requests: asked, turn, live } = open
    const { events, first } = eventsOf(open)
    const whole = open.earlier === 0
    const { sent } = drafts.get(place)
    if (sent !== null && open.fresh && (sent.mark?.after !== null || whole)) drafts.look(place, events, queue.items)
    const asking = new Set(asked.flatMap(({ toolUseId }) => (toolUseId === null ? [] : [toolUseId])))
    const from = drafts.get(place)
    if (from.sent?.poll !== undefined) open.mine.add(from.sent.poll)
    for (const [anchor, { message }] of Object.entries(from.polls)) if (message !== null) open.mine.add(anchor)
    const linesWith = (now: Draft['sent']) => open.lines({ events, first, approved: chat.log.approved, subagents: chat.log.steps, turn: turn && live !== null, asking, queue, sent: now, mine: open.mine })
    let read = linesWith(from.sent)
    drafts.settled(place, read.lines)
    const now = drafts.get(place).sent
    if (now !== from.sent) read = linesWith(now)
    open.sent = now
    const { lines, now: doing, polls } = read
    const round = open.asking === null || !open.fresh || [...polls.values()].some((poll) => isAsked(open.asking!, poll.round)) ? 'here' : open.paging || (open.sought < SEEK && open.earlier !== null && open.earlier !== 0) ? 'seeking' : 'missing'
    if (round === 'seeking' && !open.paging) void seekRound(open)
    open.view = {
      turn: turn && live !== null,
      asked: open.asking,
      round,
      lines,
      read: open.read,
      fresh: open.fresh,
      above: open.paging ? 'reading' : open.cut ? 'cut' : open.earlier === null || open.earlier === 0 ? 'nothing' : 'more',
      runs: open.known ? live !== null : null,
      now: asked.length > 0 ? null : doing,
      problem: open.problem,
      node: place.node,
      session: place.session,
    }
  }

  /** The round the computer says it waits with begins above what was read: one page more, and the next look asks again. */
  async function seekRound(open: Open): Promise<void> {
    const { asking } = open
    open.sought += 1
    // Not in the look that found it missing: the page looks itself.
    await Promise.resolve()
    if (open.users === 0 || open.asking !== asking) return
    await page(open, 1)
    // The same call again would fail the same way: «Load earlier» is there.
    if (open.problem !== '') open.sought = SEEK
  }

  /** Of what the person writes, only the message on its way stands in the chat: a letter in the field changes nothing there. */
  function written(): void {
    for (const open of opens) if (open.users > 0 && drafts.get(open.place).sent !== open.sent) changed(open)
  }

  // ---- Which Session it is

  /** What the list of the Project says of the chat: `live`: its Session, null when it is closed. An old list says nothing: null. */
  function listed({ place: { computer, project: id, node, session }, was }: Open): { chat: HomeChat | undefined; live: string | null } | null {
    const project = projectOf(home.get(), computer, id)
    if (project === undefined || home.get().get(computer)?.fresh !== true) return null
    const all = [...(project.orchestrator === null ? [] : [project.orchestrator]), ...project.live]
    const chat = all.find(({ nodeId, sdkSessionId }) => nodeId === node || (sdkSessionId !== null && sdkSessionId === session))
    const live = chat === undefined || chat.state === 'closed' ? null : chat.sessionId
    if (live !== null && was.has(live) && was.get(live) === viewOf(computer)?.epoch) return null
    return { chat, live }
  }
  function place(open: Open): void {
    const { computer, project: id } = open.place
    const project = projectOf(home.get(), computer, id)
    open.root = project?.path ?? open.root
    const asking = project === undefined ? null : askedRound(project, open.place)
    if (asking !== open.asking) {
      Object.assign(open, { asking, sought: 0 })
      changed(open)
    }
    const now = listed(open)
    if (now === null) return
    const { chat, live } = now
    open.known = true
    if (live === null && open.ahead) return
    // From here on the list is newer than each name the Session had.
    open.was.clear()
    if (chat !== undefined) {
      open.place = { ...open.place, node: chat.nodeId }
      if (chat.sdkSessionId !== null && chat.sdkSessionId !== open.place.session) {
        const same = open.place.session === null
        another(open, chat.sdkSessionId, same)
        // Another conversation, and nobody told of its beginning.
        if (!same) Object.assign(open, { chat: EMPTY_CHAT, read: false })
        if (open.live !== null && open.asked === open.run) readOn(open)
      }
    }
    open.ahead = false
    if (live === open.live) return
    open.live = live
    open.heard = null
    if (live === null) Object.assign(open, { requests: [], queue: { items: [], paused: false }, turn: false })
    changed(open)
  }

  /** The chat goes on in the file `session`. `same`: with the same conversation, whose file was not known yet. */
  function another(open: Open, session: string, same: boolean): void {
    open.place = { ...open.place, session }
    open.cursor = null
    if (same) return
    Object.assign(open, { older: [], earlier: null, cut: false, fresh: false })
  }

  // ---- The steps

  function update(): void {
    const { computers: links, loaded, error, found } = computers.get()
    if (!loaded || error !== '' || found) return
    for (const id of new Set([...follows.keys(), ...hearing.keys(), ...opens.map(({ place: { computer } }) => computer)])) {
      const view = links.find((one) => one.id === id)
      if (view === undefined || view.access === 'off') forget(id)
    }
    for (const view of links) {
      const mine = opens.filter(({ place: { computer }, users }) => computer === view.id && users > 0)
      for (const open of mine) place(open)
      // A chat nobody looks at now: which names of it are old is known all the same.
      for (const open of opens) if (open.place.computer === view.id && open.users === 0 && listed(open) !== null) open.was.clear()
      follow(view, mine)
      const link = linkOf(view)
      for (const open of mine) {
        if (link === null) {
          if (open.fresh) changed(open)
          open.fresh = false
        }
        const over = link === null || !open.known || open.live !== null ? null : `${link} ${open.place.session}`
        if (open.live === null && open.over !== over) {
          open.over = over
          if (over !== null) void begin(open)
        }
      }
    }
  }

  /** Nothing of the computer stays. */
  function forget(id: string): void {
    hearing.get(id)?.()
    hearing.delete(id)
    clearTimeout(follows.get(id)?.timer)
    follows.delete(id)
    waiting.delete(id)
    const gone = opens.filter(({ place: { computer } }) => computer === id)
    if (gone.length === 0) return
    for (const open of gone) stop(open)
    opens = opens.filter((open) => !gone.includes(open))
    for (const listener of listeners) listener()
  }
  function stop(open: Open): void {
    open.run = {}
    open.over = null
    open.heard = null
    clearTimeout(open.timer)
    open.folder?.()
    open.folder = null
  }

  /** Names the open chats to the computer, and begins their steps once it hears them. */
  function follow(view: ComputerView, mine: readonly Open[]): void {
    const { id } = view
    const link = linkOf(view)
    const old = follows.get(id)
    if (link === null) {
      clearTimeout(old?.timer)
      follows.delete(id)
      return
    }
    const sessions = [...new Set(mine.flatMap(({ live }) => (live === null ? [] : [live])))].slice(0, 20)
    const key = [link, ...sessions].join(' ')
    if (old?.key === key) return
    clearTimeout(old?.timer)
    const now: Follow = { key, done: false }
    follows.set(id, now)
    if (!hearing.has(id)) {
      const listen = transport.on(id, agentHeard, ({ sessionId, event }) => {
        if (follows.get(id)?.done === true) return heard(id, sessionId, event)
        const all = waiting.get(id) ?? []
        waiting.set(id, all)
        all.push({ epoch: viewOf(id)?.epoch ?? 0, session: sessionId, event })
        if (all.length <= KEEP.events) return
        // The computer goes on telling and does not answer: the oldest go, and what is heard later stands after a hole.
        all.shift()
        for (const open of opens) if (open.place.computer === id) open.heard = null
      })
      hearing.set(id, listen)
    }
    void ask(id, now, sessions)
  }
  async function ask(id: string, now: Follow, sessions: string[]): Promise<void> {
    try {
      await transport.call(id, agentFollow, { sessions, brief: true })
    } catch (error) {
      if (follows.get(id) !== now) return
      // An older worfy knows no such call, and sends every event of every Session: those of others are left out here.
      if (!/not open to Linked machines$/.test(wordsOf(error))) {
        now.timer = setTimeout(() => {
          if (follows.get(id) !== now) return
          follows.delete(id)
          update()
        }, retry)
        return
      }
    }
    if (follows.get(id) !== now) return
    now.done = true
    const early = waiting.get(id) ?? []
    waiting.delete(id)
    for (const { epoch, session, event } of early) {
      for (const open of opens) {
        if (open.place.computer !== id || open.users === 0 || open.heard === epoch) continue
        open.heard = epoch
        open.chat = chatFollowed(open.chat)
      }
      heard(id, session, event)
    }
    for (const open of opens) {
      if (open.place.computer !== id || open.users === 0 || open.live === null) continue
      open.over = now.key
      void begin(open)
    }
  }

  /** What waits, what is queued and the file: all that the phone has not heard. */
  async function begin(open: Open): Promise<void> {
    const run = {}
    open.run = run
    clearTimeout(open.timer)
    // What was not heard from here back to the last event is looked for in the file, and a text begun is told from its start.
    open.chat = chatFollowed(open.chat)
    const { live, root, place: { computer, session } } = open
    open.heard = live === null ? null : (viewOf(computer)?.epoch ?? null)
    if (root === null) return
    if (open.problem !== '') {
      open.problem = ''
      changed(open)
    }
    try {
      if (live !== null) {
        open.folder?.()
        open.folder = null
        const [, there] = await Promise.all([asks(open, live, run), seek(open, run)])
        if (open.run !== run) return
        open.asked = run
        // Without its file nobody knows what was said before the phone listened.
        if (!there) return changed(open)
      } else {
        if (session === null) throw new Error(NOT_THERE)
        open.folder ??= grows(open, root)
        // The chat first, and once more when the folder was read: its changes are told from then on, and a chat of Codex is only
        // found by the id the computer has listed.
        const listed = folders.read(computer, root)
        listed.catch(() => undefined)
        const found = await next(open, run)
        let { loading } = await listed
        let there = await next(open, run)
        for (let times = 1; !found && !there && loading && times < CODEX.times && open.run === run; times += 1) {
          await new Promise((resolve) => setTimeout(resolve, CODEX.after))
          ;({ loading } = await folders.read(computer, root))
          there = await next(open, run)
        }
        if (!there) throw new Error(NOT_THERE)
      }
      if (open.run !== run) return
      open.fresh = true
      changed(open)
    } catch (error) {
      if (open.run !== run) return
      // Without a connection its words say enough, and the next one begins again.
      const view = viewOf(computer)
      if (view === undefined || linkOf(view) === null) return
      if (isOver(error) && ended(open)) return
      open.problem = wordsOf(error)
      changed(open)
      if (open.problem !== NOT_THERE) open.timer = setTimeout(() => open.run === run && void begin(open), retry)
    }
  }

  /**
   * The Session of `open` is over. One that was just started again may end before any list named it: then the list that calls it
   * closed is no old one. True: the chat was begun as a closed one.
   */
  function ended(open: Open): boolean {
    if (!open.ahead) return false
    const { run } = open
    open.ahead = false
    update()
    return open.run !== run
  }

  async function asks(open: Open, live: string, run: object): Promise<void> {
    const { computer } = open.place
    // What is told while the question is on its way is newer than the answer.
    const before = open.requests
    const newer = new Set<string>()
    const listen = transport.on(computer, agentHeard, ({ sessionId, event }) => {
      if (event.type === 'permission_resolved' || event.type === 'question_resolved') newer.add(event.requestId)
      else if (sessionId === open.live) newer.add(event.type)
    })
    try {
      const [asked, { queue, turn }] = await Promise.all([transport.call(computer, requests, { sessionId: live }), transport.call(computer, controls, { sessionId: live })])
      if (open.run !== run) return
      const came = open.requests.filter((one) => !before.includes(one))
      open.requests = [...asked.requests.filter(({ requestId }) => !newer.has(requestId) && !came.some((one) => one.requestId === requestId)), ...came]
      if (!newer.has('queue')) open.queue = queue
      if (!newer.has('state') && turn !== undefined) open.turn = turn
      changed(open)
    } finally {
      listen()
    }
  }

  // ---- The file

  /** One read after another, for one chat. */
  function next(open: Open, run: object): Promise<boolean> {
    const read = open.reading.then(() => (open.run === run ? readFile(open, run) : false))
    open.reading = read.then(() => undefined, () => undefined)
    return read
  }
  /** Reads what came to the file since. */
  function readOn(open: Open): void {
    const { run } = open
    const read = (there: boolean): void => {
      if (!there || open.fresh || open.run !== run || open.asked !== run) return
      open.fresh = true
      changed(open)
    }
    // What fails here is read by the next connection, or by the next turn; a file that was never read, before that.
    void (open.live === null ? next(open, run) : seek(open, run)).then(read, () => open.fresh || open.run !== run || open.asked !== run || again(open, retry))
  }
  function again(open: Open, after: number): void {
    const { run } = open
    clearTimeout(open.timer)
    open.timer = setTimeout(() => open.run === run && readOn(open), after)
  }
  /** Reads on when the computer says that the file was written to. It says so from the next `folders.read` on. Returns what ends it. */
  const grows = (open: Open, root: string): (() => void) => folders.hear(open.place.computer, root, (chats) => void (open.place.session !== null && chats.includes(open.place.session) && readOn(open)))
  /**
   * Reads the file of a chat that runs. False: the computer has none. That of a new Session is written with its first message, and a
   * chat of Codex is found only by an id the computer has listed: so the folder is read, and the file is looked for again.
   */
  async function seek(open: Open, run: object): Promise<boolean> {
    if (await next(open, run)) return true
    const { root, place: { computer } } = open
    if (open.run !== run || root === null) return false
    open.folder ??= grows(open, root)
    const { loading } = await folders.read(computer, root)
    const there = await next(open, run)
    if (open.run !== run) return false
    if (there) {
      open.folder?.()
      open.folder = null
      return true
    }
    if (open.fresh) changed(open)
    open.fresh = false
    again(open, loading ? Math.min(CODEX.after, retry) : retry)
    return false
  }

  /** False: the computer has no such file. */
  async function readFile(open: Open, run: object): Promise<boolean> {
    const { root, place: { computer, session } } = open
    if (root === null || session === null) return true
    const call = (input: object): Promise<z.output<typeof transcript.output>> => transport.call(computer, transcript, { projectRoot: root, sessionId: session, brief: true, ...input })
    const isIt = (): boolean => open.run === run && open.place.session === session
    let { cursor } = open
    let came: readonly AgentEvent[] = []
    for (let piece = 1; cursor !== null && piece <= most; piece += 1) {
      const answer: z.output<typeof transcript.output> = await call({ cursor, maxBytes: READ.on })
      if (!isIt()) return true
      if (!answer.found) break
      if (answer.reset) {
        // Another file: what was heard until now is of the old one.
        open.chat = chatFollowed(open.chat)
        break
      }
      came = [...came, ...answer.events]
      cursor = answer.cursor
      if (answer.more) continue
      // All of them at once: a chat with a part of what was missed would have a hole in the meantime.
      took(open, came, 'cursor')
      open.cursor = cursor
      return true
    }
    const end = await call({ back: { bytes: READ.end } })
    if (!isIt()) return true
    if (!end.found) return false
    Object.assign(open, { older: [], cut: false, earlier: end.earlier ?? 0, cursor: end.cursor, read: true, sought: 0 })
    took(open, end.events, 'end')
    // The file is written a little after the events, so what came right before the phone heard the chat may be in it only now.
    const more = await call({ cursor: end.cursor, maxBytes: READ.on })
    if (!isIt() || !more.found || more.reset || more.more) return true
    took(open, more.events, 'cursor')
    open.cursor = more.cursor
    draw()
    if (open.view.lines.length < LINES) await page(open, 1)
    return true
  }
  function took(open: Open, events: readonly AgentEvent[], from: 'end' | 'cursor'): void {
    const held = from === 'end' ? 0 : open.chat.file.length
    const read = chatRead(open.chat, events, from, KEEP)
    // What is above the end comes with «Load earlier»: it does not stay in what was heard.
    open.chat = from === 'end' ? chatFromFile(read) : read
    // The file is one piece with what is above it only while nothing of its beginning goes.
    if (open.chat.file.length < held + events.length) cutOff(open)
    changed(open)
  }
  /** The chat begins later from now on, and says so. */
  const cutOff = (open: Open): void => void Object.assign(open, { older: [], earlier: null, cut: true })

  /** The part of the file above the first line; while it holds nothing to read, the one above that. */
  async function page(open: Open, pages = PAGES): Promise<void> {
    const { root, place: { computer, session }, cursor } = open
    if (open.paging || root === null || session === null || cursor === null || open.earlier === null || open.earlier === 0) return
    open.paging = true
    open.problem = ''
    changed(open)
    draw()
    const lines = open.view.lines.length
    try {
      for (let read = 0; read < pages; read += 1) {
        const from: number = open.earlier
        const answer = await transport.call(computer, transcript, { projectRoot: root, sessionId: session, brief: true, back: { bytes: READ.page, before: { offset: from, fileId: cursor.fileId } } })
        // Meanwhile the chat was begun anew.
        if (open.place.session !== session || open.earlier !== from) return
        if (!answer.found || answer.reset) return void Object.assign(open, { earlier: null, cut: true })
        open.older = [...answer.events, ...open.older]
        open.earlier = answer.earlier ?? 0
        look(open)
        if (open.earlier === 0 || open.view.lines.length > lines) return
      }
    } catch (error) {
      const view = viewOf(computer)
      if (view !== undefined && linkOf(view) !== null) open.problem = wordsOf(error)
    } finally {
      open.paging = false
      changed(open)
      draw()
    }
  }

  // ---- What is told

  function heard(computer: string, id: string, event: AgentEvent): void {
    for (const open of opens) {
      if (open.place.computer !== computer || open.users === 0 || open.live === null) continue
      // The list of the Project may have told the new id first.
      if (event.type === 'renamed' && (event.from === open.live || id === open.live)) renamed(open, id, event)
      else if (id === open.live) hear(open, event)
    }
  }
  function takes(open: Open, event: AgentEvent): void {
    const held = open.chat.log.events.length
    open.chat = chatHeard(open.chat, { ...event, at: event.at ?? Date.now() }, KEEP)
    // More than the phone keeps: the oldest went.
    if (open.chat.log.events.length < held) cutOff(open)
  }

  function renamed(open: Open, id: string, event: Extract<AgentEvent, { type: 'renamed' }>): void {
    open.was.set(event.from, viewOf(open.place.computer)?.epoch ?? 0)
    open.was.delete(id)
    open.live = id
    const begins = event.newConversation === true
    takes(open, event)
    if (begins || open.place.session === null) another(open, id, !begins)
    changed(open)
    // The computer goes on telling of the Session under its new id. Its own list names it so later.
    const follow = follows.get(open.place.computer)
    if (follow !== undefined) follow.key = follow.key.split(' ').map((one) => (one === event.from ? id : one)).join(' ')
    readOn(open)
  }

  function hear(open: Open, event: AgentEvent): void {
    switch (event.type) {
      case 'permission_request':
      case 'question_request':
        if (!open.requests.some(({ requestId }) => requestId === event.requestId)) open.requests = [...open.requests, event]
        return changed(open)
      case 'permission_resolved':
      case 'question_resolved':
        open.requests = open.requests.filter(({ requestId }) => requestId !== event.requestId)
        return changed(open)
      case 'queue':
        open.queue = { items: event.items, paused: event.paused }
        return changed(open)
      case 'state':
        open.turn = event.state === 'busy' || event.state === 'needs_permission'
        // No turn, nothing to answer.
        if (event.state === 'closed' || event.state === 'error') open.requests = []
        break
      default:
    }
    takes(open, event)
    changed(open)
    // A message the phone missed may be written only now.
    if (event.type === 'result') readOn(open)
    if (event.type === 'state' && event.state === 'closed') ended(open)
  }

  // ---- Who needs it

  /** `mine` is read and followed until what this returns is called: for a page, or for an answer that is not sent yet. */
  function hold(mine: Open): () => void {
    // The one that was open last is the last to go.
    opens = [...opens.filter((one) => one !== mine), mine]
    mine.users += 1
    if (mine.users === 1) {
      mine.over = null
      // It was not heard while nobody looked.
      mine.fresh = false
      // No list has named the Session that was just started: what started it knows more.
      if (!mine.ahead) Object.assign(mine, { live: null, known: false })
      update()
      changed(mine)
    }
    let over = false
    return () => {
      if (over) return
      over = true
      mine.users -= 1
      if (mine.users > 0) return
      stop(mine)
      // The next page begins with what was there, and must not take it for the newest.
      mine.view = { ...mine.view, fresh: false }
      const left = opens.filter(({ users }) => users === 0)
      for (const old of left.slice(0, Math.max(0, left.length - LEFT))) opens = opens.filter((one) => one !== old)
      update()
    }
  }

  const isLinked = ({ place: { computer } }: Open): boolean => {
    const view = viewOf(computer)
    return view !== undefined && linkOf(view) !== null
  }
  /** Read to its end, or known as closed. */
  const isRead = (open: Open): boolean => open.fresh || (open.known && open.live === null)
  /** Until `open` is read, or cannot be, or `isOver`, at `end` at the latest. */
  const untilRead = (open: Open, end: number, isOver: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      const stops: (() => void)[] = []
      const over = (): void => {
        for (const one of stops.splice(0)) one()
        resolve()
      }
      const see = (): void => void ((isRead(open) || open.problem !== '' || !isLinked(open) || isOver()) && over())
      const timer = setTimeout(over, Math.max(0, end - Date.now()))
      listeners.add(see)
      stops.push(() => clearTimeout(timer), () => listeners.delete(see), computers.subscribe(see))
      see()
    })
  /**
   * Reads the chat once more, and returns why it could not; else ''. A page that opens begins its reads anew: what was read until
   * then may be half of it, so it is read again. After `/clear` there is nothing to read: what was said before is over.
   */
  async function readAgain(open: Open): Promise<string> {
    const end = Date.now() + LATE_MS
    const { session } = open.place
    const isOver = (): boolean => session !== null && open.place.session !== session
    for (;;) {
      const { live, run } = open
      const isSame = (): boolean => open.run === run && open.live === live
      try {
        if (live !== null) await Promise.all([asks(open, live, run), next(open, run)])
        if (isSame() && isRead(open) && Date.now() <= end) return isLinked(open) ? '' : NOT_SENT
      } catch (error) {
        if (!isLinked(open)) return NOT_SENT
        if (isSame()) return wordsOf(error)
      }
      await untilRead(open, end, isOver)
      if (!isLinked(open)) return NOT_SENT
      if (isOver()) return BEGUN_ANEW
      if (Date.now() > end) return NOT_IN_TIME
      if (!isRead(open)) return open.problem || NOT_IN_TIME
    }
  }

  return {
    get: (at: ChatPlace): ChatView => find(at)?.view ?? NO_CHAT,
    /** The requests that wait in the chat, whole. */
    requests: (at: ChatPlace): readonly OpenRequestEvent[] => find(at)?.requests ?? [],
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** A page of the chat is there: it is read and followed until the last one is gone. Returns what says so. */
    open(at: ChatPlace): () => void {
      return hold(find(at) ?? unread(at))
    },
    /** The chat `at` was just made, and its Session is `live`: its page knows that before the list of the Project does. */
    began(at: ChatPlace, live: string): void {
      const open = find(at) ?? unread(at)
      // Nothing was said in it, so there is nothing to read.
      Object.assign(open, { live, known: true, ahead: true, read: true })
      if (!opens.includes(open)) opens = [...opens, open]
      if (open.users > 0) update()
    },
    /** The live Session of the chat, by the id of the `agent.*` channels; null while worfy runs none, or nobody knows. */
    live: (at: ChatPlace): string | null => find(at)?.live ?? null,
    /** The folder of its Project at the computer; null while no list named it. */
    root: (at: ChatPlace): string | null => find(at)?.root ?? null,
    /** «Load earlier». */
    async earlier(at: ChatPlace): Promise<void> {
      const open = find(at)
      if (open !== undefined) await page(open)
    },
    /** Sends what stands in the field. Does nothing when worfy does not run the chat. */
    async send(at: ChatPlace): Promise<void> {
      const open = find(at)
      if (open === undefined || open.live === null) return
      const { events } = eventsOf(open)
      const mark = open.fresh ? markOf(events, open.queue.items, drafts.get(open.place).text) : null
      await drafts.send(open.place, open.live, mark?.after === null && open.earlier !== 0 ? null : mark)
    },
    /**
     * Sends what is filled in of the round at `anchor`. The chat is read again first: a round that was answered or replaced
     * meanwhile gets nothing, and so does one the computer does not name as waiting. The person may leave the page at once: the
     * chat is held until the answer went.
     */
    async answer(at: ChatPlace, anchor: string): Promise<void> {
      const open = find(at)
      if (open === undefined || open.live === null) return
      const draft = drafts.get(open.place)
      if (draft.sent !== null || draft.polls[anchor] === undefined || draft.polls[anchor].checking) return
      drafts.fill(open.place, anchor, { checking: true, problem: '' })
      const leave = hold(open)
      try {
        let problem = await readAgain(open)
        let round: Round | null = null
        const { computer } = open.place
        const view = viewOf(computer)
        if (problem === '' && view !== undefined) {
          look(open)
          const line = open.view.lines.find((one) => one.kind === 'poll' && one.anchor === anchor)
          // What else became of it, its card says.
          if (line?.kind === 'poll' && line.stands.is === 'open') {
            const can = pollCan(line.round, { view, home: home.get().get(computer) ?? NO_HOME, asked: open.asking, chat: open.view, busy: drafts.get(open.place).sent !== null })
            problem = can.send ? '' : can.why || NOT_SENT
            if (can.send) ({ round } = line)
          }
        }
        // Forgotten meanwhile.
        const entry = drafts.get(open.place).polls[anchor]
        if (entry === undefined) return
        const answers = round === null ? [] : answersOf(round, entry)
        const { live } = open
        if (live === null || answers.every(({ given }) => given === null)) return drafts.fill(open.place, anchor, { checking: false, problem })
        const text = answerText(answers)
        const mark = markOf(eventsOf(open).events, open.queue.items, text)
        const going = drafts.answer(open.place, live, anchor, text, mark.after === null && open.earlier !== 0 ? null : mark)
        draw()
        await going
      } finally {
        leave()
        draw()
      }
    },
    /** Continue of a closed chat: worfy starts its Session again. Answers where the chat is from now on. */
    async resume(at: ChatPlace): Promise<ChatPlace> {
      const { node, session } = find(at)?.place ?? at
      let nodeId = node
      let now = session
      let live: string | null
      if (node !== null && projectOf(home.get(), at.computer, at.project)?.orchestrator?.nodeId === node) {
        // Its Session started by itself would be a chat like any other.
        live = (await transport.call(at.computer, orchestratorOpen, { projectId: at.project })).sessionId
      } else {
        if (session === null) throw new Error(NOT_THERE)
        const view = await transport.call(at.computer, sessionsResume, { projectId: at.project, sessionId: session })
        ;[nodeId, live, now] = [view.nodeId, view.sessionId, view.sdkSessionId ?? session]
      }
      const to: ChatPlace = { ...at, node: nodeId, session: now }
      const open = find(at)
      // Without an id it starts only now, and the list of the Project tells of it.
      if (open !== undefined && live !== null) {
        open.place = to
        open.was.delete(live)
        Object.assign(open, { live, known: true, ahead: true })
        update()
        changed(open)
      }
      return to
    },
    /** Follows the links and the lists; returns what stops it. */
    start(): () => void {
      const stops = [computers.subscribe(update), home.subscribe(update), drafts.subscribe(written)]
      update()
      return () => {
        for (const end of stops) end()
        for (const open of opens) stop(open)
        for (const end of hearing.values()) end()
        for (const { timer } of follows.values()) clearTimeout(timer)
        hearing.clear()
        follows.clear()
        if (drawing !== null) clearTimeout(drawing)
        if (drawn !== null) clearTimeout(drawn.end)
        drawing = drawn = null
      }
    },
  }
}
export type Chats = ReturnType<typeof createChats>
