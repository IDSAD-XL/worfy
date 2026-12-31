// The renderer's copy of each Project's Pipeline and the Stages of its Tickets, computed in main
// (src/main/workflow/stages.ts, ADR-0067). Several views read one Project — the Pipeline board, the
// sidebar section, the stepper on a Ticket's Card — so the copy is shared: the first user asks main
// (`pipeline.get`), which from then on sends `pipeline.changed` with the whole snapshot; the last
// one to leave closes it (`pipeline.close`). The copy of a Project the window leaves stays, `unconfirmed` until the next
// visit's `pipeline.get` has answered (../kept-copies.ts).
import { useEffect } from 'react'
import { create } from 'zustand'
import type { PipelineSnapshot, PipelineTicket } from '../../shared/ipc/pipeline'
import { invoke, subscribe } from '../ipc'
import { keepCopies } from '../kept-copies'

export interface PipelineEntry {
  /** Undefined until main has answered `pipeline.get`. */
  snapshot: PipelineSnapshot | undefined
  /** Why `pipeline.get` failed. */
  error: string | undefined
  /** The snapshot is what an earlier visit left: `pipeline.get` of this one has not answered yet. */
  unconfirmed?: true
}

const usePipelineStore = create<{ byRoot: Readonly<Record<string, PipelineEntry>> }>(() => ({ byRoot: {} }))

const EMPTY: PipelineEntry = { snapshot: undefined, error: undefined }

function setEntry(root: string, entry: PipelineEntry): void {
  usePipelineStore.setState(({ byRoot }) => ({ byRoot: { ...byRoot, [root]: entry } }))
}

let subscribed = false
/** A snapshot that came while `pipeline.get` was on its way: newer than the answer, so it wins. */
const early = new Map<string, PipelineSnapshot>()

function onChanged(snapshot: PipelineSnapshot): void {
  if (copies.visit(snapshot.root) === undefined) return
  const entry = usePipelineStore.getState().byRoot[snapshot.root]
  if (!entry?.snapshot || entry.unconfirmed) {
    early.set(snapshot.root, snapshot)
    return
  }
  setEntry(snapshot.root, { snapshot, error: undefined })
}

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('pipeline.changed', onChanged)
  } catch (error) {
    console.error('pipeline.changed: cannot subscribe', error)
  }
}

function read(root: string, visiting: () => boolean): void {
  void invoke('pipeline.get', { root }).then((result) => {
    // Everyone left while main was computing; the close below already went out.
    if (!visiting()) return
    const newer = early.get(root)
    early.delete(root)
    if (result.ok) setEntry(root, { snapshot: newer ?? result.value, error: undefined })
    else {
      console.error(`pipeline.get ${root} failed:`, result.error)
      setEntry(root, { snapshot: undefined, error: result.error })
    }
  })
}

const copies = keepCopies({
  open(root, visiting) {
    ensureSubscribed()
    read(root, visiting)
  },
  close(root) {
    early.delete(root)
    void invoke('pipeline.close', { root })
  },
  keep(root) {
    const snapshot = usePipelineStore.getState().byRoot[root]?.snapshot
    if (snapshot === undefined) return false
    setEntry(root, { snapshot, error: undefined, unconfirmed: true })
    return true
  },
  drop: (root) =>
    usePipelineStore.setState(({ byRoot }) => {
      const rest = { ...byRoot }
      delete rest[root]
      return { byRoot: rest }
    }),
})

/** Retry of a read that failed, for every view that shows the Project at `root`. */
export function readPipelineAgain(root: string): void {
  const visit = copies.visit(root)
  if (visit === undefined) return
  setEntry(root, EMPTY)
  read(root, () => copies.visit(root) === visit)
}

/** The Pipeline and Stages of the Project at `root`, kept current while the calling component is mounted. */
export function usePipeline(root: string | undefined): PipelineEntry {
  useEffect(() => {
    if (root === undefined) return
    return copies.hold(root)
  }, [root])
  return usePipelineStore((store) => (root === undefined ? EMPTY : (store.byRoot[root] ?? EMPTY)))
}

/** The Stage of one Ticket in a snapshot; null when the snapshot does not name it. */
export function stageOfTicket(snapshot: PipelineSnapshot | undefined, ticket: { epic: string; num: number }): PipelineTicket | null {
  return snapshot?.tickets.find((each) => each.epic === ticket.epic && each.num === ticket.num) ?? null
}
