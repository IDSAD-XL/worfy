// The screens of a Code story read and the person's answers to its "Check yourself", as the renderer holds them
// (worfy-code-stories ticket 13; spec, owner decision 15, stories 20 and 21): read from main once per story the view shows
// (`stories.marks`, kept in stories.json of worfy's data under the key of the story's answers), and added to as the
// person reads and answers. A screen read before main has named the key is sent once it has. Held by the story object,
// as its answers about lines are (story-answers.ts): a story opened anew is read anew. Nothing depends on them.
//
// What main refused (worfy-polish ticket 542): an answer it did not keep is taken back, and SelfCheck.tsx shows the question
// again with the text and the reason; a refused `stories.marks` is asked again at the next screen read, the next answer
// and the next opening of the view. On a read-only screen nothing is sent. A refused read mark is only logged: it shows
// until the window is loaded again.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { shownReason } from '../../shared/ipc/channels'
import type { StoryReadMark, StorySelfCheck } from '../../shared/ipc/stories'
import type { StoryFile } from '../../shared/stories/schema'
import { invoke } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'
import { madeStoryKey } from './open'

/** What the view shows of the reading of a story: the screens read and the answers to "Check yourself". */
export interface ShownMarks {
  read: readonly StoryReadMark[]
  checks: readonly StorySelfCheck[]
  /** The answers main did not keep, one per question, until it is answered again. */
  refused: readonly RefusedCheck[]
}

export interface RefusedCheck {
  question: string
  answer: string | null
  reason: string
}

interface Kept {
  shown: ShownMarks
  /** The key main keeps them under; null until it has said. */
  key: string | null
  projectId: string | null
  /** `stories.marks` is under way, or was answered in a shape that keeps nothing. */
  asked: boolean
  /** Screens read and questions answered before main named the key: sent once it has. */
  pending: StoryReadMark[]
  pendingChecks: StorySelfCheck[]
  listeners: Set<() => void>
}

const kept = new WeakMap<object, Kept>()

function keptOf(story: StoryFile): Kept {
  let entry = kept.get(story)
  if (entry === undefined) {
    entry = { shown: { read: [], checks: [], refused: [] }, key: null, projectId: null, asked: false, pending: [], pendingChecks: [], listeners: new Set() }
    kept.set(story, entry)
  }
  return entry
}

/** Whether two marks name the same screen. */
export const sameMark = (a: StoryReadMark, b: StoryReadMark): boolean =>
  'screen' in a ? 'screen' in b && a.screen === b.screen : !('screen' in b) && a.ticket === b.ticket && a.step === b.step

function changed(entry: Kept, shown: ShownMarks): void {
  entry.shown = shown
  for (const listener of entry.listeners) listener()
}

const send = (projectId: string, key: string, mark: StoryReadMark): void => {
  if (readOnlyNow() !== null) return
  void invoke('stories.markRead', { projectId, key, mark }).then((result) => {
    if (!result.ok) console.error('stories.markRead failed:', result.error)
  })
}

/** Takes back the answers main did not keep. */
function takeBack(entry: Kept, checks: readonly StorySelfCheck[], reason: string): void {
  if (checks.length === 0) return
  changed(entry, {
    ...entry.shown,
    checks: entry.shown.checks.filter((check) => !checks.includes(check)),
    refused: [...entry.shown.refused, ...checks.map(({ question, answer }) => ({ question, answer, reason }))],
  })
}

const sendCheck = (entry: Kept, projectId: string, key: string, check: StorySelfCheck): void => {
  void invoke('stories.selfCheck', { projectId, key, answer: { question: check.question, answer: check.answer } }).then((result) => {
    if (!result.ok) takeBack(entry, [check], shownReason('stories.selfCheck', result.error))
  })
}

/** Asks main, until it has answered once, for what it keeps of `story`; what was read or answered meanwhile stays, and is sent. */
function readOnce(projectId: string, story: StoryFile): void {
  const entry = keptOf(story)
  entry.projectId ??= projectId
  if (entry.asked || entry.projectId !== projectId) return
  entry.asked = true
  const made = madeStoryKey(story)
  void invoke('stories.marks', { projectId, story, ...(made === undefined ? {} : { key: made }) }).then((result) => {
    if (!result.ok) {
      entry.asked = false
      takeBack(entry, entry.pendingChecks.splice(0), shownReason('stories.marks', result.error))
      return
    }
    // A reply of another shape (a stand-in of main) keeps nothing.
    if (!Array.isArray(result.value.read) || !Array.isArray(result.value.checks)) return
    const { key, read, checks } = result.value
    entry.key = key
    for (const mark of entry.pending) if (!read.some((one) => sameMark(one, mark))) send(projectId, key, mark)
    for (const check of entry.pendingChecks) sendCheck(entry, projectId, key, check)
    entry.pending = []
    entry.pendingChecks = []
    changed(entry, {
      ...entry.shown,
      read: [...read, ...entry.shown.read.filter((mark) => !read.some((one) => sameMark(one, mark)))],
      // An answer of now, taken back with its text too, stands over the one main keeps.
      checks: [...checks.filter(({ question }) => ![...entry.shown.checks, ...entry.shown.refused].some((one) => one.question === question)), ...entry.shown.checks],
    })
  })
}

/** Marks screen `mark` of `story` read; main keeps it when the view has a Project. */
export function markRead(story: StoryFile, mark: StoryReadMark): void {
  const entry = keptOf(story)
  if (entry.shown.read.some((one) => sameMark(one, mark))) return
  changed(entry, { ...entry.shown, read: [...entry.shown.read, mark] })
  if (entry.projectId === null) return
  if (entry.key === null) {
    entry.pending.push(mark)
    readOnce(entry.projectId, story)
  } else send(entry.projectId, entry.key, mark)
}

/** Shows the person's answer to `question` of `story` (null: "I don't know"), and has main keep it; one main refuses is taken back. */
export function answerSelfCheck(story: StoryFile, question: string, answer: string | null): void {
  const entry = keptOf(story)
  const check: StorySelfCheck = { at: new Date().toISOString(), question, answer }
  const others = <T extends { question: string }>(list: readonly T[]): T[] => list.filter((one) => one.question !== question)
  changed(entry, { ...entry.shown, checks: [...others(entry.shown.checks), check], refused: others(entry.shown.refused) })
  if (entry.projectId === null) return
  if (entry.key === null) {
    entry.pendingChecks = [...others(entry.pendingChecks), check]
    readOnce(entry.projectId, story)
  } else sendCheck(entry, entry.projectId, entry.key, check)
}

/** The screens of `story` read and its answers to "Check yourself"; nothing is read or kept without a Project. */
export function useStoryMarks(projectId: string | undefined, story: StoryFile): ShownMarks {
  const subscribe = useCallback(
    (listener: () => void) => {
      const entry = keptOf(story)
      entry.listeners.add(listener)
      return () => {
        entry.listeners.delete(listener)
      }
    },
    [story],
  )
  const marks = useSyncExternalStore(subscribe, () => keptOf(story).shown)
  useEffect(() => {
    if (projectId !== undefined) readOnce(projectId, story)
  }, [projectId, story])
  return marks
}
