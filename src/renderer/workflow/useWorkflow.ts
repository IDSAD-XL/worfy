// The renderer's copy of each Project's workflow model (Epics and Tickets, read by main through
// epic-status; ADR-0002). Several views read one Project — the Canvas's Epic frames, the sidebar's
// Epics section — so the copy is shared: the first user opens the Project in main
// (`workflow.open`), the last one to leave closes it (`workflow.close`), and every
// `workflow.changed` delta is applied here once. The copy of a Project the window leaves stays, `unconfirmed` until
// the next visit's `workflow.open` has answered (../kept-copies.ts).
//
// A delta replaces only the Epics and Tickets it carries; every other object keeps its identity,
// so a view can tell cheaply which Epic changed.
import { useEffect } from 'react'
import { create } from 'zustand'
import { ticketKey, type WorkflowDelta, type WorkflowModel } from '../../shared/workflow/types'
import { invoke, showSubscribeError, subscribe } from '../ipc'
import { keepCopies } from '../kept-copies'

export interface WorkflowEntry {
  /** Undefined until main has answered `workflow.open`. */
  model: WorkflowModel | undefined
  /** Why `workflow.open` failed. */
  error: string | undefined
  /** The model is what an earlier visit left: `workflow.open` of this one has not answered yet. */
  unconfirmed?: true
}

interface WorkflowStore {
  byRoot: Readonly<Record<string, WorkflowEntry>>
}

const useWorkflowStore = create<WorkflowStore>(() => ({ byRoot: {} }))

/** Calls `listener` after every update of the shared copy; returns the unsubscribe (a measure, canvas/loading-steps.ts). */
export function onWorkflowStoreUpdate(listener: () => void): () => void {
  return useWorkflowStore.subscribe(listener)
}

const EMPTY: WorkflowEntry = { model: undefined, error: undefined }

/**
 * Applies a delta to a model; objects that the delta does not name are kept as they are, and so is the
 * repository's page (`repoUrl`), which a delta does not carry.
 */
export function applyWorkflowDelta(model: WorkflowModel, delta: WorkflowDelta): WorkflowModel {
  const changedEpics = new Map(delta.epics.map((epic) => [epic.epic, epic]))
  const removedEpics = new Set(delta.removedEpics)
  const epics = model.epics.filter((epic) => !removedEpics.has(epic.epic)).map((epic) => changedEpics.get(epic.epic) ?? epic)
  for (const epic of delta.epics) if (!model.epics.some((known) => known.epic === epic.epic)) epics.push(epic)

  const changedTickets = new Map(delta.tickets.map((ticket) => [ticketKey(ticket), ticket]))
  const removedTickets = new Set(delta.removedTickets.map(ticketKey))
  const known = new Set(model.tickets.map(ticketKey))
  const tickets = model.tickets
    .filter((ticket) => !removedTickets.has(ticketKey(ticket)))
    .map((ticket) => changedTickets.get(ticketKey(ticket)) ?? ticket)
  for (const ticket of delta.tickets) if (!known.has(ticketKey(ticket))) tickets.push(ticket)

  // shortcut: a new `origin` of the root reaches the window with the next workflow.open, not with a delta
  // (diffModels leaves repoUrl out), redo when the Evidence links must follow a remote changed while open.
  // The source of the list (ADR-0107) comes with every delta that has one; a delta of an older worfy keeps the model's.
  const source = delta.source !== undefined ? delta.source : model.source
  return {
    root: model.root,
    epics,
    tickets,
    error: delta.error,
    branchErrors: delta.branchErrors,
    ...(model.repoUrl === undefined ? {} : { repoUrl: model.repoUrl }),
    ...(source === undefined ? {} : { source }),
  }
}

function setEntry(root: string, entry: WorkflowEntry): void {
  useWorkflowStore.setState(({ byRoot }) => ({ byRoot: { ...byRoot, [root]: entry } }))
}

let subscribed = false
/**
 * Deltas that arrived while `workflow.open` was still on its way. They are applied on top of its
 * answer: applying a delta the answer already contains changes nothing, so none is lost.
 */
const early = new Map<string, WorkflowDelta[]>()

function onChanged(delta: WorkflowDelta): void {
  if (copies.visit(delta.root) === undefined) return
  const entry = useWorkflowStore.getState().byRoot[delta.root]
  if (!entry?.model || entry.unconfirmed) {
    early.set(delta.root, [...(early.get(delta.root) ?? []), delta])
    return
  }
  setEntry(delta.root, { model: applyWorkflowDelta(entry.model, delta), error: undefined })
}

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('workflow.changed', onChanged)
  } catch (error) {
    showSubscribeError('workflow.changed', error)
  }
}

function read(root: string, visiting: () => boolean): void {
  void invoke('workflow.open', { root }).then((result) => {
    // Everyone left while main was reading; the close below already went out.
    if (!visiting()) return
    const pending = early.get(root) ?? []
    early.delete(root)
    if (result.ok) setEntry(root, { model: pending.reduce(applyWorkflowDelta, result.value), error: undefined })
    else {
      console.error(`workflow.open ${root} failed:`, result.error)
      setEntry(root, { model: undefined, error: result.error })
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
    void invoke('workflow.close', { root })
  },
  keep(root) {
    const model = useWorkflowStore.getState().byRoot[root]?.model
    if (model === undefined) return false
    setEntry(root, { model, error: undefined, unconfirmed: true })
    return true
  },
  drop: (root) =>
    useWorkflowStore.setState(({ byRoot }) => {
      const rest = { ...byRoot }
      delete rest[root]
      return { byRoot: rest }
    }),
})

/** Retry of a read that failed, for every view that shows the Project at `root`. */
export function readWorkflowAgain(root: string): void {
  const visit = copies.visit(root)
  if (visit === undefined) return
  setEntry(root, EMPTY)
  read(root, () => copies.visit(root) === visit)
}

/** The workflow model of the Project at `root`, kept current while the calling component is mounted. */
export function useWorkflow(root: string | undefined): WorkflowEntry {
  useEffect(() => {
    if (root === undefined) return
    return copies.hold(root)
  }, [root])
  return useWorkflowStore((store) => (root === undefined ? EMPTY : (store.byRoot[root] ?? EMPTY)))
}
