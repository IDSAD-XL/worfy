// Which Ask of Needs you the person is at, and what they put into it and did not send (worfy-polish ticket 428). Held for
// the run of the window, outside the panel's tree: an Ask folded for another, another tab, the details of a Work section
// or another Project shown keeps it. Nothing is written to disk.
//
// - The choice and the words of a field, by Project and the Ask's id. Both go with the Ask, when the hub's list has it no
//   more (asks-store.ts): an Ask of the same id that comes later is a new one.
// - What the last answer of an Ask said when it did not go, or may not have (worfy-polish ticket 461), beside those words:
//   until the next answer, or as long as the Ask.
// - Whether an answer of an Ask is on its way, by the same: until it ended, the Ask opened again sends no second one. It
//   ends with the call alone, not with the list.
// - The options picked and the «Other» texts of a question, by the id of its request, for every card of it: the chat's
//   and the one of Needs you (session/QuestionCard.tsx). They go when the request is resolved, answered or cancelled
//   (session/store.ts), and not by the hub's list, which can be older than the question.
import { create } from 'zustand'
import type { QuestionPick } from '../../shared/agent/questions'
import type { AskList } from '../../shared/asks/asks'

interface ProjectDrafts {
  /** The Ask the person chose: by its line, or by the focus or an input in it while it stood open. */
  chosen: string | null
  /** The field of a Ticket's answer, or of the message to a Session in error, by the Ask's id. */
  words: Readonly<Record<string, string>>
  /** Why the last answer did not go, or that it may have been sent, by the Ask's id. */
  problems: Readonly<Record<string, string>>
  /** The message that did not go, a choice or «Done» too, until the words of the field change. By the Ask's id. */
  refused: Readonly<Record<string, string>>
  /** How many questions have ended by the Ask's id: a Ticket that asks again, or another thing, has the same id. */
  ended: Readonly<Record<string, number>>
  /** The Asks whose answer is on its way. */
  sending: Readonly<Record<string, true>>
}

interface AskDrafts {
  byProject: Readonly<Record<string, ProjectDrafts>>
  /** What is picked in each open question, one pick per question of its request, by the request's id. */
  picks: Readonly<Record<string, readonly QuestionPick[]>>
}

const without = <T>(all: Readonly<Record<string, T>>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([each]) => each !== id))

const NONE: ProjectDrafts = { chosen: null, words: {}, problems: {}, refused: {}, ended: {}, sending: {} }

export const useAskDrafts = create<AskDrafts>(() => ({ byProject: {}, picks: {} }))

function change(projectId: string, next: (held: ProjectDrafts) => ProjectDrafts): void {
  useAskDrafts.setState((state) => {
    const held = state.byProject[projectId] ?? NONE
    const changed = next(held)
    return changed === held ? state : { byProject: { ...state.byProject, [projectId]: changed } }
  })
}

export function chooseAsk(projectId: string, askId: string): void {
  change(projectId, (held) => (held.chosen === askId ? held : { ...held, chosen: askId }))
}

/**
 * The hub's next list of a Project: what was typed into an Ask it has no more goes, and so does the choice of it. The
 * choice also ends once its answer reads «Sent»: the next Ask opens.
 */
export function followList(list: AskList, before: AskList | undefined): void {
  change(list.projectId, (held) => {
    const isSent = (asks: AskList['asks'] | undefined): boolean => asks?.find((ask) => ask.id === held.chosen)?.sent?.state === 'sent'
    const here = new Set(list.asks.map((ask) => ask.id))
    const chosen = held.chosen !== null && here.has(held.chosen) && !(isSent(list.asks) && !isSent(before?.asks)) ? held.chosen : null
    // The questions this list has no more: the Ask went, or asks another thing in the same place.
    const over = new Set((before?.asks ?? []).filter((old) => list.asks.find((ask) => ask.id === old.id)?.text !== old.text).map((ask) => ask.id))
    const words = Object.entries(held.words).filter(([id]) => here.has(id))
    if (chosen === held.chosen && over.size === 0 && words.length === Object.keys(held.words).length) return held
    const left = (all: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(all).filter(([id]) => !over.has(id)))
    const ended = { ...held.ended, ...Object.fromEntries([...over].map((id) => [id, (held.ended[id] ?? 0) + 1])) }
    return { ...held, chosen, words: Object.fromEntries(words), problems: left(held.problems), refused: left(held.refused), ended }
  })
}

/** The field of an Ask: its words, and what sets them; an empty field is nothing to keep. */
export function useAskWords(projectId: string, askId: string): [string, (words: string) => void] {
  const words = useAskDrafts((state) => state.byProject[projectId]?.words[askId] ?? '')
  return [words, (next) => change(projectId, (held) => ({ ...held, words: next === '' ? without(held.words, askId) : { ...held.words, [askId]: next }, refused: without(held.refused, askId) }))]
}

/**
 * What the last answer of an Ask said when it did not go, or may not have; null: nothing. And what sets it, for the
 * question drawn with it: once that one has ended, what its answer says is dropped. Last, the message that did not go,
 * null once the words of the field changed.
 */
export function useAskProblem(projectId: string, askId: string): [string | null, (problem: string | null, refused?: string) => void, string | null] {
  const problem = useAskDrafts((state) => state.byProject[projectId]?.problems[askId] ?? null)
  const drawn = useAskDrafts((state) => state.byProject[projectId]?.ended[askId] ?? 0)
  const refused = useAskDrafts((state) => state.byProject[projectId]?.refused[askId] ?? null)
  const set = (next: string | null, message?: string): void =>
    change(projectId, (held) => {
      if ((held.ended[askId] ?? 0) !== drawn) return held
      return {
        ...held,
        problems: next === null ? without(held.problems, askId) : { ...held.problems, [askId]: next },
        refused: message === undefined ? without(held.refused, askId) : { ...held.refused, [askId]: message },
      }
    })
  return [problem, set, refused]
}

/** Whether an answer of an Ask is on its way, and what says so. */
export function useAskSending(projectId: string, askId: string): [boolean, (sending: boolean) => void] {
  const sending = useAskDrafts((state) => state.byProject[projectId]?.sending[askId] === true)
  return [sending, (next) => change(projectId, (held) => ({ ...held, sending: next ? { ...held.sending, [askId]: true } : without(held.sending, askId) }))]
}

/** What is picked in the question of `requestId`, the same for every card of it; undefined: nothing yet. */
export const useQuestionPicks = (requestId: string): readonly QuestionPick[] | undefined => useAskDrafts((state) => state.picks[requestId])

export function keepPicks(requestId: string, picks: readonly QuestionPick[]): void {
  useAskDrafts.setState((state) => ({ picks: { ...state.picks, [requestId]: picks } }))
}

export function dropPicks(requestId: string): void {
  useAskDrafts.setState((state) => (requestId in state.picks ? { picks: without(state.picks, requestId) } : state))
}
