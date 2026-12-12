// The queue of the Card pictures this window wants (worfy-results ticket 07; ADR-0121): a tile of a Card whose picture
// of its version and theme is missing, while the tile is on screen and the window is shown, wants one. Only one at a
// time: the first that wants one gets the turn (CardSnapshot.tsx draws its page and waits for main), the next one when
// it is over. main keeps one picture at a time for the whole app too, and answers `busy` meanwhile.
//
// A want is a slot: the Card, the files part of its version and the theme. A change of the Card's data alone keeps the
// slot, so a picture under way goes on; the slot then wants the picture of the new version (main may answer `later`:
// the picture of the same files is too recent). A version main answers `skip` for — nothing to take — or whose picture
// was taken is not asked again in this window; a `skip` is forgotten when the window is shown again (it may have come
// while the window was not). One that ends without a picture is asked again, at most PICTURE_TRIES times in a row:
// main counts the failures of the Card and gives up after two (the list then says `gaveUp`).
import { create } from 'zustand'

/** How many times one window asks for one picture at most. */
export const PICTURE_TRIES = 3

/** A slot: the Card, the files part of its version (`stamp`) and the theme, as one key. */
export const snapshotSlot = (projectId: string, cardId: string, stamp: string, theme: string): string => `${projectId}/${cardId}@${stamp.slice(0, 8)}.${theme}`

interface QueueState {
  /** The slots that want a picture, in the order they came. */
  wanted: readonly string[]
  /** The slot whose page is drawn now. */
  turn: string | null
  /** Counts the turns given: a slot given the turn again gets a new round. */
  round: number
}

export const useSnapshotQueue = create<QueueState>(() => ({ wanted: [], turn: null, round: 0 }))

/** The version each slot must show now. */
const versions = new Map<string, string>()
/** The version of each slot whose picture was taken, or that main skipped. */
const settled = new Map<string, string>()
/** The slots settled by a `skip`. */
const skipped = new Set<string>()
/** Tries without a picture in a row, by slot. */
const tries = new Map<string, number>()
/** The slots main asked to wait (`later`), until their timer. */
const deferred = new Map<string, ReturnType<typeof setTimeout>>()

const open = (slot: string): boolean => versions.has(slot) && settled.get(slot) !== versions.get(slot) && !deferred.has(slot) && (tries.get(slot) ?? 0) < PICTURE_TRIES

function nextTurn(): void {
  const { wanted, turn } = useSnapshotQueue.getState()
  if (turn !== null && wanted.includes(turn)) return
  const next = wanted.find(open) ?? null
  if (next === turn) return
  useSnapshotQueue.setState((state) => ({ turn: next, round: next === null ? state.round : state.round + 1 }))
}

/** The version slot `slot` must show is `version` now. */
export function versionIs(slot: string, version: string): void {
  versions.set(slot, version)
  nextTurn()
}

/** The version slot `slot` must show now; null for a slot not told yet. */
export const versionOf = (slot: string): string | null => versions.get(slot) ?? null

/** `slot` wants its picture; answers the function that takes the want back (the tile left the screen, or went). */
export function wantPicture(slot: string): () => void {
  useSnapshotQueue.setState((state) => ({ wanted: state.wanted.includes(slot) ? state.wanted : [...state.wanted, slot] }))
  nextTurn()
  return () => {
    useSnapshotQueue.setState((state) => ({ wanted: state.wanted.filter((each) => each !== slot), turn: state.turn === slot ? null : state.turn }))
    nextTurn()
  }
}

export type TurnOutcome = { outcome: 'skip' | 'taken' | 'not-taken' } | { outcome: 'later'; afterMs: number }

/**
 * The turn of `slot`, started for `version`, is over: `taken` or `skip` — that version is not asked again; `not-taken`
 * — one try counted; `later` — asked again after `afterMs`. The next want gets the turn: the same slot again when its
 * version moved on meanwhile.
 */
export function turnOver(slot: string, version: string, done: TurnOutcome): void {
  if (done.outcome === 'later') {
    clearTimeout(deferred.get(slot))
    deferred.set(
      slot,
      setTimeout(() => {
        deferred.delete(slot)
        nextTurn()
      }, done.afterMs),
    )
  } else if (done.outcome === 'not-taken') tries.set(slot, (tries.get(slot) ?? 0) + 1)
  else {
    settled.set(slot, version)
    if (done.outcome === 'skip') skipped.add(slot)
    else {
      skipped.delete(slot)
      tries.delete(slot)
    }
  }
  useSnapshotQueue.setState((state) => ({ turn: state.turn === slot ? null : state.turn }))
  nextTurn()
}

/** The window is shown again: the versions main skipped are asked again. */
export function forgetSkips(): void {
  for (const slot of skipped) settled.delete(slot)
  skipped.clear()
  nextTurn()
}

/** Forgets everything; for tests. */
export function resetSnapshotQueue(): void {
  for (const timer of deferred.values()) clearTimeout(timer)
  deferred.clear()
  versions.clear()
  settled.clear()
  skipped.clear()
  tries.clear()
  useSnapshotQueue.setState({ wanted: [], turn: null, round: 0 })
}
