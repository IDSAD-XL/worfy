// What changed between two timelines of a Run (worfy-perf ticket 10): a live Run's screen gets the spans that are new or
// changed, not the whole timeline. Pure: the worker of the transcript index makes the patch
// (src/main/flight-recorder/run-timelines.ts), the main process and the renderer apply it. `apply(before, diff(before,
// after))` is `after`, field for field; what did not change keeps its object, so nothing is copied or compared for it.
import type { BlockMark, Span, Timeline } from './spans'

/** A list as pieces of the list before: `copy` — `count` of its items from `at` on; `put` — items it did not have. */
export type ListPiece<T> = { copy: readonly [at: number, count: number] } | { put: readonly T[] }
export type ListPatch<T> = readonly ListPiece<T>[]

export type OrchestratorMark = Timeline['orchestratorMarks'][number]

/** A list left out did not change. */
export interface TimelinePatch {
  live: boolean
  now: number
  spans?: ListPatch<Span> | undefined
  blocks?: ListPatch<BlockMark> | undefined
  orchestratorMarks?: ListPatch<OrchestratorMark> | undefined
}

/** Whether two JSON values are the same, field for field; a field that is undefined is one that is not there. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((item, index) => sameJson(item, (b as unknown[])[index]))
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>]
  for (const key of Object.keys(one)) if (!sameJson(one[key], other[key])) return false
  for (const key of Object.keys(other)) if (one[key] === undefined && other[key] !== undefined) return false
  return true
}

/** The pieces of `after` over `before`; undefined when it is the same list. `keyOf` names an item, to find one that moved. */
export function diffList<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): ListPatch<T> | undefined {
  const pieces: ({ copy: [number, number] } | { put: T[] })[] = []
  let places: Map<string, number> | undefined
  /** Just past the item last copied: where the next one most likely is. */
  let next = 0
  for (const item of after) {
    let at: number | undefined = next < before.length && sameJson(before[next], item) ? next : undefined
    if (at === undefined) {
      places ??= new Map(before.map((each, index) => [keyOf(each), index]))
      const place = places.get(keyOf(item))
      if (place !== undefined && sameJson(before[place], item)) at = place
    }
    const last = pieces.at(-1)
    if (at === undefined) {
      if (last !== undefined && 'put' in last) last.put.push(item)
      else pieces.push({ put: [item] })
      // An item that changed in place: the one after it follows.
      if (next < before.length && keyOf(before[next]!) === keyOf(item)) next += 1
      continue
    }
    if (last !== undefined && 'copy' in last && last.copy[0] + last.copy[1] === at) last.copy[1] += 1
    else pieces.push({ copy: [at, 1] })
    next = at + 1
  }
  const only = pieces[0]
  if (after.length === before.length && (pieces.length === 0 || (pieces.length === 1 && only !== undefined && 'copy' in only))) return undefined
  return pieces
}

/** The list the pieces make of `before`; throws for pieces that are not of it. */
export function applyList<T>(before: readonly T[], patch: ListPatch<T>): T[] {
  const after: T[] = []
  for (const piece of patch) {
    if ('put' in piece) {
      for (const item of piece.put) after.push(item)
      continue
    }
    const [at, count] = piece.copy
    if (at < 0 || count < 0 || at + count > before.length) throw new Error('a patch of a timeline that is not this one')
    for (let index = at; index < at + count; index++) after.push(before[index]!)
  }
  return after
}

const asJson = (item: unknown): string => JSON.stringify(item)

/** What changed from `before` to `after`: timelines of one Run. */
export function diffTimeline(before: Timeline, after: Timeline): TimelinePatch {
  const spans = diffList(before.spans, after.spans, (span) => span.id)
  const blocks = diffList(before.blocks, after.blocks, asJson)
  const orchestratorMarks = diffList(before.orchestratorMarks, after.orchestratorMarks, asJson)
  return {
    live: after.live,
    now: after.now,
    ...(spans === undefined ? {} : { spans }),
    ...(blocks === undefined ? {} : { blocks }),
    ...(orchestratorMarks === undefined ? {} : { orchestratorMarks }),
  }
}

export function applyTimeline(before: Timeline, patch: TimelinePatch): Timeline {
  return {
    runId: before.runId,
    live: patch.live,
    now: patch.now,
    spans: patch.spans === undefined ? before.spans : applyList(before.spans, patch.spans),
    blocks: patch.blocks === undefined ? before.blocks : applyList(before.blocks, patch.blocks),
    orchestratorMarks: patch.orchestratorMarks === undefined ? before.orchestratorMarks : applyList(before.orchestratorMarks, patch.orchestratorMarks),
  }
}
