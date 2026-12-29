// The answers in the person's own words that main does not have yet (worfy-jira ticket 20): they are typed on the Scoping
// screen (Questions.tsx), and stay while the person looks at another epic, another Project or another view. In the memory of
// the window alone: they did not go through Masking, so they are written nowhere, and a restart loses them.
import { useCallback, useSyncExternalStore } from 'react'

/** Own words of one question, as they were typed. */
export interface OwnWords {
  text: string
  /** They went to main, and what it kept is shown in place of them: it is the text after Masking. */
  sent: boolean
  /** «Other answer» is chosen for them: until they are saved, what was answered before holds. */
  writing: boolean
}

/** The words by question, the last written last. */
type OfEpic = Readonly<Record<string, OwnWords>>
export interface OneEpic {
  projectId: string
  id: string
}

const NONE: OfEpic = {}
const kept = new Map<string, OfEpic>()
const listeners = new Set<() => void>()
const keyOf = ({ projectId, id }: OneEpic): string => `${projectId} ${id}`

function keep(one: OneEpic, words: OfEpic): void {
  if (Object.keys(words).length === 0) kept.delete(keyOf(one))
  else kept.set(keyOf(one), words)
  for (const each of listeners) each()
}

const without = (words: OfEpic, question: string): OfEpic => Object.fromEntries(Object.entries(words).filter(([id]) => id !== question))

export const ownWordsOf = (one: OneEpic): OfEpic => kept.get(keyOf(one)) ?? NONE

/** The question the person wrote an answer to last and did not save; null when there is none. */
export const beingWritten = (one: OneEpic): string | null => Object.entries(ownWordsOf(one)).findLast(([, { writing, text }]) => writing && text.trim() !== '')?.[0] ?? null

export function writeOwnWords(one: OneEpic, question: string, words: OwnWords): void {
  keep(one, { ...without(ownWordsOf(one), question), [question]: words })
}

/** Main has the answers to `questions`, or did not take them: then they stand in their field as they were typed. What was typed since is neither. */
export function settleOwnWords(one: OneEpic, questions: readonly string[], isKept: boolean): void {
  let words = ownWordsOf(one)
  for (const question of questions) {
    const own = words[question]
    if (own?.sent === true) words = isKept ? without(words, question) : { ...words, [question]: { ...own, sent: false, writing: true } }
  }
  if (words !== ownWordsOf(one)) keep(one, words)
}

/** When the work on each epic began, by the last list that said so; undefined while none did. */
const begun = new Map<string, string | undefined>()

/**
 * Forgets the words about each epic of the Project that is not In work any more, or whose work began anew since the list of
 * before: it has other questions then, under the same ids. A row without `startedAt` says nothing of that: worfy lost it.
 */
export function forgetOwnWords(projectId: string, inWork: readonly { id: string; startedAt?: string | undefined }[]): void {
  const now = new Map(inWork.map(({ id, startedAt }) => [keyOf({ projectId, id }), startedAt]))
  for (const key of new Set([...kept.keys(), ...begun.keys()])) {
    if (!key.startsWith(`${projectId} `)) continue
    const start = now.get(key)
    if (!now.has(key) || (start !== undefined && begun.has(key) && begun.get(key) !== start)) kept.delete(key)
    if (!now.has(key)) begun.delete(key)
  }
  for (const [key, start] of now) if (start !== undefined || !begun.has(key)) begun.set(key, start)
  for (const each of listeners) each()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useOwnWords({ projectId, id }: OneEpic): OfEpic {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => ownWordsOf({ projectId, id }), [projectId, id]),
  )
}
