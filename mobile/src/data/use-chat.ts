// The chats of this app for its page: chats.ts and drafts.ts over the links of the app.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { computers, transport, wire } from '../link/use-computers'
import type { SessionModels } from '../../../src/shared/ipc/sessions'
import { type ChatMenu, type ChatMenuStore, createChatMenu } from './chat-menu'
import { type ChatPlace, type ChatView, createChats } from './chats'
import { createDrafts, type Draft } from './drafts'
import { createNewChats, type NewChat, readOffer } from './new-session'
import type { PollEntry } from './polls'
import { folders, home, type Place } from './use-home'
import { measure } from './use-measure'

const drafts = createDrafts({ computers, transport, wire })
const chats = createChats({ computers, transport, home, folders, drafts })

export interface OpenChat extends ChatView {
  draft: Draft
  type: (text: string) => void
  send: () => void
  /** What becomes of a message nobody knows the fate of. */
  settle: (how: 'back' | 'away') => void
  earlier: () => void
  /** Something of the round of questions at `anchor` is filled in, and its answers go. */
  fill: (anchor: string, next: Partial<PollEntry>) => void
  answer: (anchor: string) => void
  /** Continue of a closed chat; throws what the computer said against it. */
  resume: () => Promise<void>
}

/** Reads and follows the chat while its page is there. `at` is looked at once: another chat is another page. */
export function useChat(at: ChatPlace): OpenChat {
  const [opened] = useState(() => (measure.begin(), at))
  // Before the page itself, which listens from an effect after this one.
  useEffect(() => chats.subscribe(() => chats.get(opened).lines.length > 0 && measure.read()), [opened])
  useEffect(() => chats.open(opened), [opened])
  const [place, setPlace] = useState(at)
  const view = useSyncExternalStore(chats.subscribe, () => chats.get(place))
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.get(place))
  // A chat opened from the history has no Node until worfy runs it. By its Node it is found also after `/clear`.
  if (place.node === null && view.node !== null) setPlace({ ...place, node: view.node })
  return {
    ...view,
    draft,
    type: useCallback((text) => drafts.type(place, text), [place]),
    send: useCallback(() => void chats.send(place), [place]),
    settle: useCallback((how) => drafts.settle(place, how), [place]),
    earlier: useCallback(() => void chats.earlier(place), [place]),
    fill: useCallback((anchor, next) => drafts.fill(place, anchor, next), [place]),
    answer: useCallback((anchor) => void chats.answer(place, anchor), [place]),
    resume: useCallback(async () => setPlace(await chats.resume(place)), [place]),
  }
}

export const newChats = createNewChats({ drafts, transport, chats })
/** The chat that the person is about to begin in a Project: its text, and how far it got. */
export const useNewChat = ({ computer, project }: Place): NewChat => useSyncExternalStore(newChats.subscribe, () => newChats.get(computer, project))

/** What a new chat of the Project can run on, read at each connection over which something `can` be pressed. undefined: not read yet. null: an older worfy does not say. */
export function useOffer({ computer, project }: Place, can: boolean): { offer: SessionModels | null | undefined; problem: string } {
  const [state, setState] = useState<{ offer: SessionModels | null | undefined; problem: string }>({ offer: undefined, problem: '' })
  useEffect(() => {
    if (!can) return
    let over = false
    readOffer(transport, computer, project).then(
      (offer) => over || setState({ offer, problem: '' }),
      (error: unknown) => over || setState((last) => ({ ...last, problem: error instanceof Error ? error.message : String(error) })),
    )
    return () => void (over = true)
  }, [can, computer, project])
  return state
}

/** What the menu of the chat `at` shows and does, while it is open. Its page lies under it and follows the chat. `can`: as of useOffer. */
export function useChatMenu(at: ChatPlace, can: boolean): { menu: ChatMenuStore; now: ChatMenu } {
  const [menu] = useState(() => createChatMenu({ transport, chats }, at))
  useEffect(() => menu.follow(), [menu])
  useEffect(() => void (can && menu.read()), [menu, can])
  return { menu, now: useSyncExternalStore(menu.subscribe, menu.get) }
}

/** Follows the links and keeps the drafts. Called once, by App, after useHomeLife. */
export function useChatLife(): void {
  useEffect(() => {
    const stops = [drafts.start(), chats.start()]
    const listener = AppState.addEventListener('change', (now) => {
      if (now === 'background') void drafts.save()
    })
    return () => {
      listener.remove()
      for (const stop of stops) stop()
    }
  }, [])
}
