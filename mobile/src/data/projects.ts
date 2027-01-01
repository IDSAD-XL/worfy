// What stands on the page of the Projects and on the page of one: the lists of all computers put together, found by what the
// person typed, and the chats of a Project by what they need. Every word comes from src/shared/home/, so that this file only
// chooses and orders. Pure: no React, no clock.
import { askSessionTitle, needYouCount } from '../../../src/shared/asks/asks'
import type { HomeAsk, HomeProjectShown } from '../../../src/shared/home/read'
import { chatWorks, homeLine, homeState } from '../../../src/shared/home/state'
import { askWord, atComputerWords, chatWord, projectWord, tasksWords } from '../../../src/shared/home/words'
import type { HomeChat } from '../../../src/shared/ipc/home'
import type { ComputerView } from '../link/computers'
import { seemsOn, timeOf, wordsFor } from '../link/words'
import { type ComputerHome, type Homes, NO_HOME } from './home'

/** How a row looks: the shape of its sign and the colour of its word go together (kit/sign.tsx). */
export type Tone = 'waits' | 'stopped' | 'works' | 'quiet'

/** One row of a list. Only plain values: a row whose values stay is not drawn again. */
export interface ListRow {
  key: string
  title: string
  tone: Tone
  /** The state in one or a few words; empty when the line says enough. */
  word: string
  line: string
  /** When something last moved there. */
  at: number | null
  /** How many things wait. */
  count: number
  /** Shown as it last was. */
  pale: boolean
}
export interface ProjectRow extends ListRow {
  computer: string
  project: string
}
export interface ChatRow extends ListRow {
  /** Its Node on the Canvas; null for one that worfy does not run now. */
  node: string | null
  /** The id its history is read by. */
  session: string | null
}
/** A thing that waits, or a chat that waits and is not among the Asks that came. */
export interface NeedRow extends ChatRow {
  ask: string | null
}

export const waitWords = (count: number): string => (count === 0 ? '' : count === 1 ? '1 waits for you' : `${count} wait for you`)
/** What VoiceOver reads of a row; the number in its badge is left out when its words have it already. */
export const rowLabel = ({ title, word, count, line }: ListRow, age: string): string => [title, word, word.startsWith(`${count} `) ? '' : waitWords(count), line, age].filter((part) => part !== '').join(', ')

/** Whether both are drawn and pressed alike. `at` is not looked at: it stands there as an age, which changes later. */
export const sameRow = (a: ListRow, b: ListRow): boolean => ([...Object.keys(a), ...Object.keys(b)] as (keyof ListRow)[]).every((key) => key === 'at' || a[key] === b[key])

export const TONES = { Waits: 'waits', Stopped: 'stopped', Works: 'works', Quiet: 'quiet' } as const
const chatTone = (chat: HomeChat): Tone => (chat.state === 'needs_permission' ? 'waits' : chat.state === 'error' ? 'stopped' : chatWorks(chat) ? 'works' : 'quiet')
/** A Ticket whose answer is sent waits for the Orchestrator, not for the person. */
export const isSent = (ask: HomeAsk): boolean => ask.known && ask.sent?.state === 'sent'
export const askTone = (ask: HomeAsk): Tone => (isSent(ask) ? 'quiet' : ask.known && ask.verb === 'Resume' ? 'stopped' : 'waits')
const later = (a: { at: number | null }, b: { at: number | null }): number => (b.at ?? 0) - (a.at ?? 0)
const sentence = (parts: readonly string[]): string => parts.filter((part) => part !== '').join(', ')

/** The phone looks for the computer, and most often finds it in a moment: at the start of the app no row says yet that it is not there. */
const looks = ({ state, slow, sleeping }: ComputerView): boolean => state === 'connecting' && !slow && !sleeping
/** Of a Project of a computer that is not there; empty when it is, or when that is not known yet. */
export const awayWord = (computer: ComputerView): string => (seemsOn(computer) || looks(computer) ? '' : `${computer.name} is not connected`)

/**
 * Whether the list is not, or not yet, the newest one: its rows stand pale and nothing can be pressed by it. A new connection
 * answers in a moment, and until then only the paleness says so.
 */
export const isOld = (computer: ComputerView, { fresh }: ComputerHome): boolean => !seemsOn(computer) || (computer.state === 'on' && !fresh)

/** Whether the list has all that waits in the Project: main read the Asks for it, and left none out of a long list. */
export const saysAll = ({ asksRead, asksMore }: HomeProjectShown): boolean => asksRead && asksMore === 0

/**
 * Whether a thing still waits, by the list the phone has. A missing thing is `gone` only by the newest list, and one that says all:
 * after a reconnect the first list may come before the Asks were read. `unsure`: else nobody knows.
 */
export type Stands = 'waits' | 'gone' | 'unsure'
export const standsOf = (project: HomeProjectShown, listed: boolean, old: boolean): Stands => (listed ? 'waits' : !old && saysAll(project) ? 'gone' : 'unsure')

/** Why the phone shows an old list, and of when it is; empty when it is the newest, or while the answer is on its way. */
export function oldWords(computer: ComputerView, { fresh, at, problem }: ComputerHome, now?: number): string {
  if (awayWord(computer) !== '') return wordsFor(computer, now).long
  if (fresh || problem === '') return ''
  return at === null ? problem : `${problem}. This list is from ${timeOf(at, now)}`
}

/** Whether the first page says how the computer is, over the Projects: only when that explains what stands there. */
export const isNamed = (computer: ComputerView, { problem }: ComputerHome): boolean => awayWord(computer) !== '' || computer.access === 'off' || problem !== ''

/** What the page of the Projects says in place of rows; empty while there is nothing to say. */
export function emptyWords(homes: Homes, computers: readonly ComputerView[], typed: string): string {
  const lists = computers.map((computer) => ({ computer, home: homes.get(computer.id) ?? NO_HOME }))
  if (typed.trim() !== '' && lists.some(({ home }) => (home.projects ?? []).length > 0)) return `No Project and no open chat has \u201c${typed.trim()}\u201d in its name.`
  if (lists.some(({ computer, home }) => home.projects === null && !isNamed(computer, home))) return 'Reading the Projects\u2026'
  const empty = lists.filter(({ home }) => home.projects?.length === 0).map(({ computer }) => computer.name)
  if (empty.length > 0) return `No Projects on ${empty.join(' and ')} yet. Add one there: in worfy press Add project.`
  const never = lists.filter(({ computer, home }) => home.projects === null && computer.access !== 'off').map(({ computer }) => computer.name)
  return never.length > 0 ? `The phone has read no Projects of ${never.join(' and ')} yet.` : ''
}

/** The Orchestrator first: it has no name of its own in the list of a search. */
const chatsIn = ({ orchestrator, live }: Pick<HomeProjectShown, 'orchestrator' | 'live'>): HomeChat[] => [...(orchestrator === null ? [] : [{ ...orchestrator, title: 'Orchestrator' }]), ...live]

const chatRow = (chat: HomeChat, pale: boolean): ChatRow => ({
  key: chat.nodeId,
  node: chat.nodeId,
  session: chat.sdkSessionId,
  title: chat.title,
  tone: chatTone(chat),
  // What it does now says more than that it works.
  word: chatWorks(chat) && chat.now !== null ? tasksWords(chat.tasks) : sentence([chatWord(chat), tasksWords(chat.tasks)]),
  line: chat.now ?? '',
  at: chat.at,
  count: 0,
  pale,
})

/** The chat that is known by `node` or by `session`. */
export const chatOf = (project: HomeProjectShown, { node, session }: { node: string | null; session: string | null }): HomeChat | undefined =>
  chatsIn(project).find(({ nodeId, sdkSessionId }) => nodeId === node || (sdkSessionId !== null && sdkSessionId === session))
/** Whether `ask` is a thing of `chat`. */
export const isOf = (ask: HomeAsk, { sessionId, sdkSessionId }: HomeChat): boolean => {
  const target = ask.known ? ask.target : null
  return target?.kind === 'session' && (target.sessionId === sessionId || target.sessionId === sdkSessionId)
}
/** What a chat asks says more than its state: the turn of an agent that asked something may be over. */
function asksOf({ asks }: HomeProjectShown, chat: HomeChat): Partial<ChatRow> {
  const ask = asks.find((one) => isOf(one, chat))
  return ask === undefined ? {} : { tone: askTone(ask), word: askWord(ask) }
}

export interface ProjectsPage {
  /** What waits for the person first. */
  active: ProjectRow[]
  /** The one that moved last first. */
  quiet: ProjectRow[]
  /** The open chats a search found: `project` and `computer` say where. */
  chats: (ChatRow & { computer: string; project: string })[]
}

/**
 * The Projects of all `computers`, of each in the order of worfy's list: a row that moved with every step of an agent
 * would go from under the finger. With `typed`, only the ones with it in their name or that of their computer, and the
 * open chats with it in theirs.
 */
export function projectsPage(homes: Homes, computers: readonly ComputerView[], typed = ''): ProjectsPage {
  const wanted = typed.trim().toLowerCase()
  const has = (name: string): boolean => name.toLowerCase().includes(wanted)
  const all = computers.flatMap((computer) => (homes.get(computer.id) ?? NO_HOME).projects?.map((project) => ({ computer, project })) ?? [])
  const names = new Map<string, number>()
  for (const { project } of all) names.set(project.name, (names.get(project.name) ?? 0) + 1)
  const placed = all.map(({ computer, project }) => {
    const away = awayWord(computer)
    const where = (names.get(project.name) ?? 0) > 1 ? `on ${computer.name}` : ''
    const row: ProjectRow = {
      key: `${computer.id} ${project.id}`,
      computer: computer.id,
      project: project.id,
      title: project.name,
      tone: TONES[homeState(project)],
      word: away === '' ? sentence([projectWord(project), where]) : away,
      line: homeLine(project),
      at: project.at,
      count: project.counts.waits,
      pale: isOld(computer, homes.get(computer.id) ?? NO_HOME),
    }
    return { computer, project, row }
  })
  const found = placed.filter(({ computer, project }) => has(project.name) || has(computer.name)).map(({ row }) => row)
  const isQuiet = ({ tone }: ProjectRow): boolean => tone === 'quiet'
  const waits = ({ tone }: ProjectRow): boolean => tone === 'waits'
  return {
    active: [...found.filter(waits), ...found.filter((row) => !waits(row) && !isQuiet(row))],
    quiet: found.filter(isQuiet).sort(later),
    chats:
      wanted === ''
        ? []
        : placed.flatMap(({ project, row }) =>
            chatsIn(project)
              .filter(({ title }) => has(title))
              .map((chat) => ({ ...chatRow(chat, row.pale), ...asksOf(project, chat), key: `${row.key} ${chat.nodeId}`, line: `in ${project.name}`, computer: row.computer, project: row.project })),
          ),
  }
}

/** A Session of the history, as earlier.ts reads it. */
export interface Earlier {
  id: string
  title: string | null
  at: number
  codex: boolean
}
/** The most of the history that is listed: all of it is on the computer. */
export const EARLIER_MAX = 200

export interface ChatsPage {
  orchestrator: { chat: ChatRow; needs: NeedRow[] } | null
  needs: NeedRow[]
  /** How many things wait in the Project, without those of the Orchestrator. */
  waits: number
  /** What waits at the computer beside `needs`: what is reviewed and accepted there, and how many Asks did not come. */
  there: string
  working: ChatRow[]
  earlier: ChatRow[]
  /** How many older ones are not in `earlier`. */
  older: number
}

const needRow = (ask: HomeAsk, chat: HomeChat | undefined, pale: boolean): NeedRow => ({
  key: ask.id,
  ask: ask.id,
  node: chat?.nodeId ?? null,
  session: chat?.sdkSessionId ?? null,
  title: ask.title,
  tone: askTone(ask),
  word: askWord(ask),
  line: ask.text,
  at: ask.since,
  count: 0,
  pale,
})

export interface ChatPage {
  /** Empty: the list does not name it. */
  title: string
  orchestrator: boolean
  tone: Tone
  word: string
  /** worfy runs it, as far as the list knows. */
  live: boolean
  needs: NeedRow[]
}
/** What the list says of one chat, for its page: `node` or `session` is the one it is known by. */
export function chatPage(project: HomeProjectShown, at: { node: string | null; session: string | null }, pale = false): ChatPage {
  const chat = chatOf(project, at)
  if (chat === undefined) return { title: '', orchestrator: false, tone: 'quiet', word: 'Closed', live: false, needs: [] }
  const needs = project.asks.filter((ask) => isOf(ask, chat)).map((ask) => needRow(ask, chat, pale))
  // It waits, and its Ask is one of those that did not come.
  if (needs.length === 0 && chat.state === 'needs_permission') needs.push({ ...chatRow(chat, pale), word: chatWord(chat), ask: null })
  const [first] = needs
  const [tone, word] = first === undefined ? [chatTone(chat), sentence([chatWord(chat), tasksWords(chat.tasks)])] : [first.tone, first.tone === 'waits' ? 'Waits for you' : first.word]
  return { title: chat.title, orchestrator: chat.nodeId === project.orchestrator?.nodeId, tone, word, live: chat.state !== 'closed', needs }
}

/** The chats of `project`, each in one place. `history` is null until it was read. */
export function chatsPage(project: HomeProjectShown, history: readonly Earlier[] | null, pale = false): ChatsPage {
  const { orchestrator, live, asks, asksMore, counts } = project
  const chats = chatsIn(project)
  const asked = asks.map((ask) => ({ ask, chat: chats.find((chat) => isOf(ask, chat)) }))
  const waiting = new Set(asked.map(({ chat }) => chat?.nodeId))
  const needOf = ({ ask, chat }: (typeof asked)[number]): NeedRow => needRow(ask, chat, pale)
  // It waits, and its Ask is one of those that did not come.
  const bare = live.filter((chat) => !waiting.has(chat.nodeId) && (chat.state === 'needs_permission' || chat.state === 'error'))
  const isOrchestrators = ({ chat }: (typeof asked)[number]): boolean => chat !== undefined && chat.nodeId === orchestrator?.nodeId
  const rest = live.filter((chat) => !waiting.has(chat.nodeId) && !bare.includes(chat))
  const open = new Set(chats.map(({ sdkSessionId }) => sdkSessionId))
  const gone = (history ?? []).filter(({ id }) => !open.has(id))
  const earlier = [
    ...rest.filter((chat) => !chatWorks(chat)).map((chat) => chatRow(chat, pale)),
    ...gone.map(({ id, title, at, codex }): ChatRow => ({ key: id, node: null, session: id, title: askSessionTitle(id, title), tone: 'quiet', word: '', line: codex ? 'Codex' : '', at, count: 0, pale })),
  ].sort(later)
  return {
    orchestrator: orchestrator === null ? null : { chat: chatRow({ ...orchestrator, title: 'Orchestrator' }, pale), needs: asked.filter(isOrchestrators).map(needOf) },
    needs: [...asked.filter((one) => !isOrchestrators(one)).map(needOf), ...bare.map((chat) => ({ ...chatRow(chat, pale), ask: null }))],
    waits: Math.max(0, counts.waits - needYouCount(asked.filter(isOrchestrators).flatMap(({ ask }) => (ask.known ? [ask] : [])))),
    there: sentence([atComputerWords(counts), asksMore > bare.length ? `${asksMore - bare.length} more to answer` : '']),
    working: rest.filter(chatWorks).map((chat) => chatRow(chat, pale)),
    earlier: earlier.slice(0, EARLIER_MAX),
    older: Math.max(0, earlier.length - EARLIER_MAX),
  }
}
