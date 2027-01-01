// What waits for the person, for the pages: needs.ts over the links of this app.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { nativeLink } from '../../modules/worfy-link'
import type { OpenRequestEvent } from '../../../src/shared/agent/events'
import type { QuestionPick } from '../../../src/shared/agent/questions'
import { holdOf } from '../demo/computer'
import type { ComputerView } from '../link/computers'
import { computers, transport, wire } from '../link/use-computers'
import { type AskPlace, createNeeds, endOf, type NeedPlace, readRequest, type Replies, type Reply, type RequestRead } from './needs'

/** The name of a computer, for words about it. */
export const nameOf = (id: string): string => computers.get().computers.find((one) => one.id === id)?.name ?? 'The computer'

export const needs = createNeeds({
  transport,
  computers,
  nameOf,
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

export const useReply = (place: NeedPlace | AskPlace): Reply | undefined => useSyncExternalStore(needs.subscribe, () => needs.reply(place))
export const usePicks = (place: NeedPlace | AskPlace): readonly QuestionPick[] | undefined => useSyncExternalStore(needs.subscribe, () => needs.picks(place))
export const useReplies = (): Replies => useSyncExternalStore(needs.subscribe, needs.replies)

export interface RequestShown {
  /** Why it can be answered no more: somebody else did or it was withdrawn, or its Session ended. null while it can. */
  end: 'over' | 'closed' | null
  /** undefined: not read yet, and null: of a kind this app does not know. It stays once the request is over. */
  request: OpenRequestEvent | null | undefined
  /** Why it could not be read, over a connection that holds. */
  problem: string
  again: () => void
}

/**
 * One request, read when the page opens, with each new connection, when the list of the computer has it no more, and by `again`.
 * `listed`: that list has it. `old`: the list is not the newest one, or not whole.
 */
export function useRequest(view: ComputerView, { computer, session, request }: NeedPlace, listed: boolean, old: boolean): RequestShown {
  const on = view.state === 'on'
  const { epoch } = view
  const [shown, setShown] = useState<OpenRequestEvent | null | undefined>(undefined)
  const [read, setRead] = useState<RequestRead | null>(null)
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!on) return undefined
    let left = false
    // An answer nobody knew of is known by this, also when the page is left meanwhile.
    void readRequest(transport, { computer, session, request }, (all) => needs.learned({ computer, session }, all)).then((now) => {
      if (left) return
      if (now.is === 'waits') setShown(now.request)
      // What is over stays so, also when the computer cannot be asked again.
      setRead((before) => ('problem' in now && endOf(before, true, true) !== null ? before : now))
    })
    return () => {
      left = true
    }
  }, [on, epoch, computer, session, request, listed, times])
  return { end: endOf(read, listed, old), request: shown, problem: read !== null && 'problem' in read ? read.problem : '', again: useCallback(() => setTimes((before) => before + 1), []) }
}
