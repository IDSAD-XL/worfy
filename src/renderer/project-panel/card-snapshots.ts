// The queue of the Card pictures this window wants (worfy-results ticket 07; ADR-0121): a tile of a Card whose picture
// of its version and theme is missing, while the tile is on screen and the window is shown, wants one. Only one at a
// time: the first that wants one gets the turn (CardSnapshot.tsx draws its page and waits for main), the next one when
// it is over. main keeps one picture at a time for the whole app too, and answers `busy` meanwhile.
//
// A want that main answers `skip` — there is nothing to take for that version and theme — or whose picture was taken is
// not asked again in this window. One that ends without a picture is asked again, at most PICTURE_TRIES times in a row: main counts the
// failures of the Card and gives up after two (the list then says `gaveUp`).
import { create } from 'zustand'

/** How many times one window asks for one picture at most. */
export const PICTURE_TRIES = 3

/** A want: the Card, the version and the theme of the picture, as one key. */
export const snapshotKey = (projectId: string, cardId: string, stamp: string, theme: string): string => `${projectId}/${cardId}@${stamp}.${theme}`

interface QueueState {
  /** The keys that want a picture, in the order they came. */
  wanted: readonly string[]
  /** The key whose page is drawn now. */
  turn: string | null
}

export const useSnapshotQueue = create<QueueState>(() => ({ wanted: [], turn: null }))

/** The keys main said `skip` for, and the tries of each key. */
const settled = new Set<string>()
const tries = new Map<string, number>()

function nextTurn(): void {
  const { wanted, turn } = useSnapshotQueue.getState()
  if (turn !== null && wanted.includes(turn)) return
  const next = wanted.find((key) => !settled.has(key) && (tries.get(key) ?? 0) < PICTURE_TRIES) ?? null
  useSnapshotQueue.setState({ turn: next })
}

/** `key` wants its picture; answers the function that takes the want back (the tile left the screen, or was taken). */
export function wantPicture(key: string): () => void {
  if (!settled.has(key)) {
    useSnapshotQueue.setState((state) => ({ wanted: state.wanted.includes(key) ? state.wanted : [...state.wanted, key] }))
    nextTurn()
  }
  return () => {
    useSnapshotQueue.setState((state) => ({ wanted: state.wanted.filter((each) => each !== key), turn: state.turn === key ? null : state.turn }))
    nextTurn()
  }
}

/** The turn of `key` is over: `skip` or `taken` — not asked again; otherwise one try counted. The next want gets the turn. */
export function turnOver(key: string, outcome: 'skip' | 'taken' | 'not-taken'): void {
  if (outcome !== 'not-taken') settled.add(key)
  else tries.set(key, (tries.get(key) ?? 0) + 1)
  useSnapshotQueue.setState((state) => ({ turn: state.turn === key ? null : state.turn }))
  nextTurn()
}

/** Forgets everything; for tests. */
export function resetSnapshotQueue(): void {
  settled.clear()
  tries.clear()
  useSnapshotQueue.setState({ wanted: [], turn: null })
}
