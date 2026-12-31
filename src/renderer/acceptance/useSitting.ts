// The Sitting in the window (worfy-guided-acceptance ticket 03): main keeps the checks and the answers
// (src/main/acceptance/sitting.ts), the window what is its own: which screen of the Sitting stands in the Acceptance view, the
// check on it, and the words typed and not saved yet. An answer main did not take leaves the check on the screen.
import { useEffect, type MouseEvent } from 'react'
import { create } from 'zustand'
import { countOf, itemRows, rowCheckKey, checkKeyOf, type CheckKey, type RowWith, type SeenItem } from '../../shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceState, SittingCheck, SittingState } from '../../shared/ipc/acceptance'
import type { InvokeInput } from '../../shared/ipc/channels'
import { invoke, readableReason, subscribe, windowMachine } from '../ipc'
import { showToast } from '../toast/toasts'

/** `list`: the queue with the strip; `check`: one check; `summary`: every answer; `sent`: what became of Send. */
export type SittingView = 'list' | 'check' | 'summary' | 'sent'

export interface Draft {
  words: string
  step: number | null
}

export interface SittingStore {
  /** null until main has answered, and in a window on a Linked machine. */
  state: SittingState | null
  view: SittingView
  /** The check on the screen, by its id. */
  at: string | null
  /** The person came back to the list, and its heading has not got the focus yet. */
  back: boolean
  /** An answer or a send is with main: no second one goes. */
  busy: boolean
  /** The words of "What is wrong?" not saved yet, by the item they were typed for (draftKey). Only in this window's memory. */
  drafts: Readonly<Record<string, Draft>>
  sent: { sent: number; held: number } | null
  /** The faults the Orchestrator was asked to mend from this window (faultKey): another fault of the same check is not among them. */
  asked: ReadonlySet<string>
}

export const useSittingStore = create<SittingStore>(() => ({ state: null, view: 'list', at: null, back: false, busy: false, drafts: {}, sent: null, asked: new Set() }))

type Answer = InvokeInput<'acceptance.sitting.answer'>['answer']

const NONE: readonly SittingCheck[] = []
export const checksOf = (state: SittingState | null): readonly SittingCheck[] => state?.checks ?? NONE
export const answered = ({ answer }: SittingCheck): boolean => answer === 'yes' || answer === 'wrong'

/** Each answer as the summary and the segments name it. */
export const ANSWER_TEXT = { yes: 'Yes', wrong: 'Something is wrong', skip: 'Skipped', broken: 'Could not be prepared', none: 'Not answered' } as const

/**
 * A click that is not the second one of a double click: that one falls on the button that has just come up in the same place,
 * and must neither answer the next check nor send the answers.
 */
export const oneClick =
  (on: () => void) =>
  ({ detail }: MouseEvent): void => {
    if (detail < 2) on()
  }

/** Whether the queue has anything a Sitting shows: without one Check recipe the Acceptance view is as it was. */
export const hasSitting = (queue: AcceptanceState | null, sitting: SittingState | null): boolean =>
  checksOf(sitting).length > 0 || (sitting?.held.length ?? 0) > 0 || (sitting?.unread.length ?? 0) > 0 || itemRows(queue).some(({ recipe }) => recipe !== undefined && recipe.state !== 'later')

function take(state: SittingState): void {
  // The answer to a call and the event of the same change come in any order.
  useSittingStore.setState((store) => (store.state !== null && store.state.version > state.version ? store : { state }))
}

function refused(error: string): void {
  showToast({ kind: 'error', text: readableReason(error) })
}

let started = false

function start(): void {
  if (started || windowMachine() !== null) return
  started = true
  try {
    subscribe('acceptance.sitting.changed', take)
  } catch (error) {
    console.error('acceptance.sitting.changed: cannot subscribe', error)
  }
  void invoke('acceptance.sitting.get').then((result) => {
    if (result.ok) take(result.value)
    else refused(result.error)
  })
}

/** The Sitting and the window's own state of it; the first call starts the reading. */
export function useSitting(): SittingStore {
  useEffect(start, [])
  return useSittingStore()
}

export function openCheck({ id }: SittingCheck): void {
  useSittingStore.setState({ view: 'check', at: id, back: false })
}
export const showList = (): void => useSittingStore.setState({ view: 'list', at: null, sent: null, back: true })
/** The list in place of a check or the summary, for a row of the list something else has asked for: the row takes the eye. The words typed stay. */
export const leaveForRow = (): void => useSittingStore.setState({ view: 'list', at: null, sent: null, back: false })
/** The heading of the list has the focus. */
export const cameBack = (): void => useSittingStore.setState({ back: false })
export const showSummary = (): void => useSittingStore.setState({ view: 'summary', at: null })

/** The first check without an answer after `at`, round the end; the summary when every check has one. */
function openNext(at: number): void {
  const checks = checksOf(useSittingStore.getState().state)
  const next = [...checks.slice(at + 1), ...checks.slice(0, at + 1)].find(({ answer }) => answer === null)
  if (next === undefined) showSummary()
  else openCheck(next)
}

/** Runs one call to main at a time; its refusal is a toast. True when main took it. */
async function once(call: () => Promise<{ ok: true } | { ok: false; error: string }>): Promise<boolean> {
  if (useSittingStore.getState().busy) return false
  useSittingStore.setState({ busy: true })
  try {
    const result = await call()
    if (!result.ok) refused(result.error)
    return result.ok
  } finally {
    useSittingStore.setState({ busy: false })
  }
}

export async function startSitting(): Promise<void> {
  const taken = await once(async () => {
    const result = await invoke('acceptance.sitting.start')
    if (result.ok) take(result.value)
    return result
  })
  if (taken) openNext(-1)
}

/** Goes on with the first check that has no answer. */
export const goOn = (): void => openNext(-1)
/** Goes on from `check`, whose answer stays as it is. */
export const goOnFrom = ({ id }: SittingCheck): void => openNext(checksOf(useSittingStore.getState().state).findIndex((each) => each.id === id))

/**
 * Gives main the answer and opens the next check; main's refusal leaves this one on the screen, its words with it. So does a
 * place that did not open under a Yes or a "Something is wrong": the person says what becomes of the answer.
 */
export async function answerCheck(check: SittingCheck, answer: Answer): Promise<void> {
  const taken = await once(async () => {
    const result = await invoke('acceptance.sitting.answer', { id: check.id, version: useSittingStore.getState().state?.version ?? 0, answer })
    if (result.ok) take(result.value)
    return result
  })
  if (!taken) return
  if (answer.kind === 'wrong') dropDraft(draftKey({ ...check, text: answer.itemText }), answer)
  if (answer.kind === 'broken' && answered(check)) return
  // The person went elsewhere meanwhile: they stay there.
  const { view, at } = useSittingStore.getState()
  if (view === 'check' && at === check.id) goOnFrom(check)
}

export async function sendAnswers(): Promise<void> {
  await once(async () => {
    const result = await invoke('acceptance.sitting.send', { version: useSittingStore.getState().state?.version ?? 0 })
    if (!result.ok) return result
    const { state, sent, held, refused: stayed } = result.value
    take(state)
    // The person went elsewhere meanwhile: they stay there, and hear only of what did not go.
    const here = useSittingStore.getState().view === 'summary'
    if (stayed > 0 && (sent > 0 || !here)) showToast({ kind: 'info', text: `${countOf(sent, 'answer')} went, ${countOf(stayed, 'answer')} could not: the reason is in the list` })
    if (!here || stayed > 0) return result
    if (sent + held === 0) showList()
    else useSittingStore.setState({ view: 'sent', at: null, sent: { sent, held } })
    return result
  })
}

/** "Change" of an answer that waits for Autopilot to stop. The check opens unless the person has left the summary meanwhile. */
export async function takeBack(check: SittingCheck): Promise<void> {
  const from = useSittingStore.getState().view
  const taken = await once(async () => {
    const result = await invoke('acceptance.sitting.takeBack', { id: check.id })
    if (result.ok) take(result.value)
    return result
  })
  if (taken && useSittingStore.getState().view === from) openCheck(check)
}

export const faultKey = (row: RowWith<'broken'>): string => [checkKeyOf(rowCheckKey(row)), row.item.text, row.recipe.step, row.recipe.error].join('\n')

export async function askToFix(row: RowWith<'broken'>): Promise<void> {
  const { projectId, epic, num, item }: CheckKey = rowCheckKey(row)
  const result = await invoke('acceptance.askToFix', { projectId, epic, num, item })
  if (!result.ok) return refused(result.error)
  useSittingStore.setState(({ asked }) => ({ asked: new Set([...asked, faultKey(row)]) }))
  showToast({ kind: 'success', text: 'The Orchestrator has the fault and where it is' })
}

/** Asks the Project's Orchestrator to prepare these checks; false when main refused, with a toast. main says in the Sitting which were asked about. */
export async function askToPrepare(projectId: string, rows: readonly AcceptanceItemRow[]): Promise<boolean> {
  const result = await invoke('acceptance.askToPrepare', { projectId, items: rows.map(({ ticket: { epic, num }, item }) => ({ epic, num, item: item.index, itemText: item.text })) })
  if (!result.ok) refused(result.error)
  else showToast({ kind: 'success', text: `The Orchestrator has the request for ${countOf(rows.length, 'check')}` })
  return result.ok
}

/** The words go by the text of the item, never by its number: an item added above takes the number (worfy-polish ticket 457). */
export const draftKey = ({ projectId, epic, num, text }: Omit<SeenItem, 'item'>): string => `${projectId}\n${epic}\n${num}\n${text}`

export function setDraft(key: string, draft: Draft): void {
  useSittingStore.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: draft } }))
}

/** Drops the draft that was saved as `saved`; one typed on meanwhile stays. */
function dropDraft(key: string, saved: Draft): void {
  useSittingStore.setState(({ drafts }) => {
    if (drafts[key]?.words !== saved.words || drafts[key].step !== saved.step) return {}
    const rest = { ...drafts }
    delete rest[key]
    return { drafts: rest }
  })
}
