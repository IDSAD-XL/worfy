// Which resets of other models an Orchestrator waits for after a wake that went while their Limits were used up
// (worfy-polish tickets 610 and 615). Its Subagents on such a model would be refused again, so the closed list
// (closed-list.ts) sends no other wake until one of the models stops waiting, by its reset or earlier.
//
// - A model used up only after the wake is waited for too.
// - A model that stops waiting is worth one wake. When it is refused again with the same reset (a late answer had told of
//   room), a second one goes at that reset: at most RESET_WAKES for one reset, whatever the Limits say meanwhile.
// - Two times of one model within SAME_WINDOW_RESET_GAP_S are one reset: the sources of the Limits name it that far apart.
//
// The list goes into the line of each wake in the journal, and a restart of worfy reads it from there. A model used up
// since the last wake is not in it: still used up, it is found again; free again by then, it is forgotten.
import { SAME_WINDOW_RESET_GAP_S, type ModelWait } from '../../../shared/agent/limits'
import type { ActionJournalLine, ModelReset } from '../../../shared/assistant/actions'

const SAME_RESET_MS = SAME_WINDOW_RESET_GAP_S * 1000

/** How many wakes one reset of one model is worth at most: one before its time, and one at it. */
const RESET_WAKES = 2

/** A reset as main keeps it; `model` is null for a line of the journal of before `modelResets`, which named only the time. */
export type KnownReset = Omit<ModelReset, 'model'> & { model: string | null }

/** The resets a wake of the journal left to wait for. */
export function resetsOfLine({ modelResets, modelsWaitUntil }: Pick<ActionJournalLine, 'modelResets' | 'modelsWaitUntil'>): KnownReset[] {
  return modelResets ?? (modelsWaitUntil === undefined ? [] : [{ model: null, until: modelsWaitUntil, wakes: 0, over: false }])
}

const waits = (reset: KnownReset, waiting: readonly ModelWait[]): boolean => waiting.some(({ model }) => model === reset.model)

/** Whether the model stopped waiting, and no wake went for it yet; after one before its time, only from that time on. */
const isDue = (reset: KnownReset, waiting: readonly ModelWait[], now: number): boolean =>
  !reset.over && !waits(reset, waiting) && (reset.wakes === 0 || (reset.wakes < RESET_WAKES && reset.until <= now))

/** `resets` with what the Limits say now: the models of `waiting`, while a wake waits for any, and their latest times. */
export function noteWaiting(resets: readonly KnownReset[], waiting: readonly ModelWait[], now: number): KnownReset[] {
  const next = resets.filter(({ until, wakes, over }) => until + SAME_RESET_MS > now || (!over && wakes < RESET_WAKES)).map((reset) => ({ ...reset }))
  const holds = next.some(({ over }) => !over)
  for (const { model, until } of waiting) {
    const of = (name: string | null) => next.find((reset) => reset.model === name && Math.abs(reset.until - until) <= SAME_RESET_MS)
    const known = of(model) ?? of(null)
    if (known !== undefined) Object.assign(known, { model, until, over: false })
    else if (holds) next.push({ model, until, wakes: 0, over: false })
  }
  return next
}

/** Whether another wake would find the Subagents refused as the last one did; `resets` as noteWaiting gave them. */
export function heldByResets(resets: readonly KnownReset[], waiting: readonly ModelWait[], now: number): boolean {
  if (resets.some((reset) => isDue(reset, waiting, now))) return false
  return resets.some((reset) => !reset.over && (waits(reset, waiting) || (reset.wakes < RESET_WAKES && reset.until > now)))
}

/** `resets` after a wake at `now`: it went for each that was due, and every model of `waiting` is waited for. */
export function afterWake(resets: readonly KnownReset[], waiting: readonly ModelWait[], now: number): ModelReset[] {
  const next = resets.map((reset) => (isDue(reset, waiting, now) ? { ...reset, wakes: reset.wakes + 1, over: true } : reset))
  const added = waiting.filter(({ model }) => !next.some((reset) => reset.model === model && !reset.over)).map(({ model, until }) => ({ model, until, wakes: 0, over: false }))
  return [...next, ...added].flatMap(({ model, ...reset }) => (model === null ? [] : [{ model, ...reset }]))
}
