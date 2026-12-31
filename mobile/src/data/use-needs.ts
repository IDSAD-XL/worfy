// What waits for the person, for the pages: needs.ts over the links of this app.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { nativeLink } from '../../modules/worfy-link'
import type { OpenRequestEvent } from '../../../src/shared/agent/events'
import type { QuestionPick } from '../../../src/shared/agent/questions'
import { holdOf } from '../demo/computer'
import type { ComputerView } from '../link/computers'
import { computers, transport, wire } from '../link/use-computers'
import { createNeeds, type NeedPlace, needsOf, type Replies, type Reply } from './needs'

export const needs = createNeeds({
  transport,
  nameOf: (id) => computers.get().computers.find((one) => one.id === id)?.name ?? 'The computer',
  awake: (on) => wire.awake(on),
  hold: holdOf(nativeLink.demo),
})

/** What is held goes when the person leaves the app. Called once, by App. */
export function useNeedsLife(): void {
  useEffect(() => {
    // `inactive` is a moment: a call, or the list of apps.
    const listener = AppState.addEventListener('change', (now) => {
      if (now === 'background') needs.leave()
    })
    return () => listener.remove()
  }, [])
}

export const useReply = (place: NeedPlace): Reply | undefined => useSyncExternalStore(needs.subscribe, () => needs.reply(place))
export const usePicks = (place: NeedPlace): readonly QuestionPick[] | undefined => useSyncExternalStore(needs.subscribe, () => needs.picks(place))
export const useReplies = (): Replies => useSyncExternalStore(needs.subscribe, needs.replies)

export interface RequestRead {
  /** Whether it waits; null until the computer said so. */
  open: boolean | null
  /** undefined: not read yet, and null: of a kind this app does not know. It stays once the request is over. */
  request: OpenRequestEvent | null | undefined
  /** Why it could not be read, over a connection that holds. */
  problem: string
}

/** One request, read when the page opens, with each new connection, when the list of the computer has it no more (`listed`), and by `again`. */
export function useRequest(view: ComputerView | undefined, { computer, session, request }: NeedPlace, listed: boolean): RequestRead & { again: () => void } {
  const [on, epoch] = [view?.state === 'on', view?.epoch]
  const [read, setRead] = useState<RequestRead>({ open: null, request: undefined, problem: '' })
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!on) return undefined
    let left = false
    void needsOf(transport, computer, session).then(
      (all) => {
        // An answer nobody knew of is known by this, also when the page is left meanwhile.
        needs.learned({ computer, session }, all)
        const one = all.find(({ id }) => id === request)
        if (!left) setRead((before) => ({ open: one !== undefined, request: one === undefined ? before.request : one.request, problem: '' }))
      },
      (error: unknown) => {
        if (!left) setRead((before) => ({ ...before, problem: error instanceof Error ? error.message : String(error) }))
      },
    )
    return () => {
      left = true
    }
  }, [on, epoch, computer, session, request, listed, times])
  return { ...read, again: useCallback(() => setTimes((before) => before + 1), []) }
}
