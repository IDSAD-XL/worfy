// What stands on the page of the Projects and on the page of one: the lists of all computers put together, found by what the
// person typed, and the chats of a Project by what they need. Every word comes from src/shared/home/, so that this file only
// chooses and orders. Pure: no React, no clock.
import { askSessionTitle } from '../../../src/shared/asks/asks'
import type { HomeAsk, HomeProjectShown } from '../../../src/shared/home/read'
import { chatWorks, homeLine, homeState } from '../../../src/shared/home/state'
import { askWord, chatWord, projectWord, tasksWords } from '../../../src/shared/home/words'
import type { HomeChat } from '../../../src/shared/ipc/home'
import type { ComputerView } from '../link/computers'
import { seemsOn } from '../link/words'
import { type Homes, NO_HOME } from './home'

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

const TONES = { Waits: 'waits', Stopped: 'stopped', Works: 'works', Quiet: 'quiet' } as const
const chatTone = (chat: HomeChat): Tone => (chat.state === 'needs_permission' ? 'waits' : chat.state === 'error' ? 'stopped' : chatWorks(chat) ? 'works' : 'quiet')
const askTone = (ask: HomeAsk): Tone => (ask.known && ask.verb === 'Resume' ? 'stopped' : 'waits')
const later = (a: { at: number | null }, b: { at: number | null }): number => (b.at ?? 0) - (a.at ?? 0)
const sentence = (parts: readonly string[]): string => parts.filter((part) => part !== '').join(', ')

/** Whether what stands there is as it is now. For two seconds after a loss nothing changes, as with the computer's own words. */
export const isNow = (computer: ComputerView): boolean => seemsOn(computer)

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
    const now = isNow(computer)
    const where = (names.get(project.name) ?? 0) > 1 ? `on ${computer.name}` : ''
    const row: ProjectRow = {
      key: `${computer.id} ${project.id}`,
      computer: computer.id,
      project: project.id,
      title: project.name,
      tone: TONES[homeState(project)],
      word: now ? sentence([projectWord(project), where]) : `${computer.name} is not connected`,
      line: homeLine(project),
      at: project.at,
      count: project.counts.waits,
      pale: !now,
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
              .map((chat) => ({ ...chatRow(chat, row.pale), key: `${row.key} ${chat.nodeId}`, line: `in ${project.name}`, computer: row.computer, project: row.project })),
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
  /** How many more things wait than came, or than `needs` shows. */
  more: number
  working: ChatRow[]
  earlier: ChatRow[]
  /** How many older ones are not in `earlier`. */
  older: number
}

/** The chats of `project`, each in one place. `history` is null until it was read. */
export function chatsPage(project: HomeProjectShown, history: readonly Earlier[] | null, pale = false): ChatsPage {
  const { orchestrator, live, asks, asksMore } = project
  const chats = chatsIn(project)
  const chatOf = (ask: HomeAsk): HomeChat | undefined => {
    const target = ask.known ? ask.target : null
    return target?.kind === 'session' ? chats.find(({ sessionId, sdkSessionId }) => target.sessionId === sessionId || target.sessionId === sdkSessionId) : undefined
  }
  const asked = asks.map((ask) => ({ ask, chat: chatOf(ask) }))
  const waiting = new Set(asked.map(({ chat }) => chat?.nodeId))
  const needOf = ({ ask, chat }: (typeof asked)[number]): NeedRow => ({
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
    more: Math.max(0, asksMore - bare.length),
    working: rest.filter(chatWorks).map((chat) => chatRow(chat, pale)),
    earlier: earlier.slice(0, EARLIER_MAX),
    older: Math.max(0, earlier.length - EARLIER_MAX),
  }
}
