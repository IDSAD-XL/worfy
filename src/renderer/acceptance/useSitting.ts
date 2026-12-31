// The Sitting in the window (worfy-guided-acceptance ticket 03): main keeps the checks and the answers
// (src/main/acceptance/sitting.ts), the window what is its own: which screen of the Sitting stands in the Acceptance view, the
// check on it, and the words typed and not saved yet. An answer main did not take leaves the check on the screen.
import { useEffect } from 'react'
import { create } from 'zustand'
import { checkKeyOf, rowCheckKey, sameCheck, itemRows, type CheckKey } from '../../shared/acceptance/sitting'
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
  /** The check on the screen, by checkKeyOf. */
  at: string | null
  /** An answer or a send is with main: no second one goes. */
  busy: boolean
  /** The words of "What is wrong?" not saved yet, by check. Only in this window's memory. */
  drafts: Readonly<Record<string, Draft>>
  sent: { sent: number; held: number } | null
  /** The checks whose fault the Orchestrator was asked to mend from this window. */
  asked: ReadonlySet<string>
}

export const useSittingStore = create<SittingStore>(() => ({ state: null, view: 'list', at: null, busy: false, drafts: {}, sent: null, asked: new Set() }))

type Answer = InvokeInput<'acceptance.sitting.answer'>['answer']

const NONE: readonly SittingCheck[] = []
export const checksOf = (state: SittingState | null): readonly SittingCheck[] => state?.checks ?? NONE
export const answered = ({ answer }: SittingCheck): boolean => answer === 'yes' || answer === 'wrong'

/** Each answer as the summary and the segments name it. */
export const ANSWER_TEXT = { yes: 'Yes', wrong: 'Something is wrong', skip: 'Skipped', broken: 'Could not be prepared', none: 'Not answered' } as const

/** Whether the queue has anything a Sitting shows: without one Check recipe the Acceptance view is as it was. */
export const hasSitting = (queue: AcceptanceState | null, sitting: SittingState | null): boolean => checksOf(sitting).length > 0 || (sitting?.held.length ?? 0) > 0 || itemRows(queue).some(({ recipe }) => recipe !== undefined)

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

/** The row of the queue a check is of; undefined once its item waits for no one. */
export const rowOfCheck = (state: AcceptanceState | null, check: CheckKey): AcceptanceItemRow | undefined => itemRows(state).find((row) => sameCheck(rowCheckKey(row), check))

export function openCheck(check: CheckKey): void {
  useSittingStore.setState({ view: 'check', at: checkKeyOf(check) })
}
export const showList = (): void => useSittingStore.setState({ view: 'list', at: null, sent: null })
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

/** Gives main the answer and opens the next check; main's refusal leaves this one on the screen, its words with it. */
export async function answerCheck(check: CheckKey, answer: Answer): Promise<void> {
  const { projectId, epic, num, item } = check
  const key = checkKeyOf(check)
  const taken = await once(async () => {
    const result = await invoke('acceptance.sitting.answer', { projectId, epic, num, item, version: useSittingStore.getState().state?.version ?? 0, answer })
    if (result.ok) take(result.value)
    return result
  })
  if (!taken) return
  if (answer.kind === 'wrong') dropDraft(key)
  // The person went elsewhere meanwhile: they stay there.
  const { view, at, state } = useSittingStore.getState()
  if (view === 'check' && at === key) openNext(checksOf(state).findIndex((each) => sameCheck(each, check)))
}

export async function sendAnswers(): Promise<void> {
  await once(async () => {
    const result = await invoke('acceptance.sitting.send', { version: useSittingStore.getState().state?.version ?? 0 })
    if (!result.ok) return result
    const { state, sent, held, refused: stayed } = result.value
    take(state)
    if (stayed > 0) showSummary()
    else if (sent + held === 0) showList()
    else useSittingStore.setState({ view: 'sent', at: null, sent: { sent, held } })
    return result
  })
}

/** "Change" of an answer that waits for Autopilot to stop. */
export async function takeBack(check: SittingCheck): Promise<void> {
  const { projectId, epic, num, item } = check
  const taken = await once(async () => {
    const result = await invoke('acceptance.sitting.takeBack', { projectId, epic, num, item })
    if (result.ok) take(result.value)
    return result
  })
  if (taken) openCheck(check)
}

export async function askToFix(check: CheckKey): Promise<void> {
  const { projectId, epic, num, item } = check
  const result = await invoke('acceptance.askToFix', { projectId, epic, num, item })
  if (!result.ok) return refused(result.error)
  useSittingStore.setState(({ asked }) => ({ asked: new Set([...asked, checkKeyOf(check)]) }))
  showToast({ kind: 'success', text: 'The Orchestrator has the fault and where it is' })
}

export function setDraft(key: string, draft: Draft): void {
  useSittingStore.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: draft } }))
}

function dropDraft(key: string): void {
  useSittingStore.setState(({ drafts }) => {
    const rest = { ...drafts }
    delete rest[key]
    return { drafts: rest }
  })
}
