import { app } from 'electron'
import { layoutApply, layoutArchiveCandidates, layoutArchived, layoutChanged, layoutGet, layoutRecentBatches, layoutRestoreBatch, layoutSaving, layoutUnsaved, type LayoutChangeEvent, type LayoutSavingEvent } from '../../shared/ipc/layout'
import type { LayoutState } from '../../shared/layout/types'
import { sharedRegistry } from '../agent/app-registry'
import { nodePutBack } from '../browser/carry'
import { changeWithoutUrls, layoutWithoutUrls, readOnlyClient } from '../browser/read-only'
import { toEveryWindow } from '../broadcast'
import { clientOf } from '../clients'
import { onArchiveBatch, recentBatches, restoreBatch, runningArchiver, type AutoArchiver } from '../layout/archive'
import { LinkedLayouts } from '../layout/linked'
import { layoutStore } from '../layout/store'
import { isRemoteCall, localProjectIn } from '../link/caller'
import { projectStore } from '../projects/store'
import { defineHandler, emit, type HandlerModule } from './index'

const store = layoutStore()
const linkedLayouts = new LinkedLayouts(sharedRegistry, (projectId) => projectStore().get(projectId).path)

/**
 * `state` as the caller reads it: a Linked machine gets the names of outside Sessions masked (src/main/layout/linked.ts),
 * a read-only one no address of a Browser either.
 */
function shownTo(event: { readonly sender?: unknown }, state: LayoutState): LayoutState {
  if (!isRemoteCall(event)) return state
  const masked = linkedLayouts.state(state)
  return readOnlyClient(clientOf(event)) ? layoutWithoutUrls(masked) : masked
}

// Every client (src/main/clients.ts) hears about every change, whoever made it: this window,
// another one, a client without a window, or a later part of main (the MCP tools) calling the
// store directly. The change carries its operation and the screen that sent it, so a screen's undo
// history can tell when another screen changed a Node it would undo (worfy-link ticket 07).
// A Linked machine gets it with the names of outside Sessions masked, once for all of them (src/main/layout/linked.ts);
// a read-only one without the address of any Browser too (src/main/browser/read-only.ts).
store.onChange(({ projectId, layout, revision, op, screen }) => {
  const change = { projectId, layout, revision, op, screen }
  let linked: LayoutChangeEvent | undefined
  toEveryWindow((client) => {
    if (!isRemoteCall({ sender: client })) return emit(client, layoutChanged, change)
    linked ??= linkedLayouts.change(change)
    emit(client, layoutChanged, readOnlyClient(client) ? changeWithoutUrls(linked) : linked)
  })
})

// Each batch of main's archive timer: every window of its Project shows the toast with Undo
// (worfy-canvas ticket 10, ADR-0076, point 8).
onArchiveBatch((batch) => {
  toEveryWindow((client) => emit(client, layoutArchived, batch))
})

/** The name of a listed Project; undefined once it left the list. */
const nameOf = (projectId: string): string | undefined => projectStore().find(projectId)?.name

// A Layout that could not be written, and the end of it, for the toast of every window of this
// Machine: `local`, so the link hands it to no Linked machine (src/main/link/ipc-adapter.ts).
store.onSaving((saving) => {
  const { projectId } = saving
  let event: LayoutSavingEvent
  if (saving.state === 'dropped') event = { state: 'dropped', projectId }
  else {
    const name = nameOf(projectId)
    if (name === undefined) return
    event = saving.state === 'failed' ? { state: 'failed', projectId, name, reason: saving.reason } : { state: 'saved', projectId, name }
  }
  toEveryWindow((client) => emit(client, layoutSaving, event))
})

// Writes are debounced; what is still pending is written before the app exits.
app.on('will-quit', () => store.flushAll())

/** The app's archiver; without it nobody can tell a live Session, so nothing is archived (not known — not closed). */
function appArchiver(): AutoArchiver {
  const archiver = runningArchiver()
  if (archiver === null) throw new Error('the automatic archive is not running')
  return archiver
}

export default [
  defineHandler(layoutGet, ({ projectId }, { event }) => shownTo(event, store.get(projectId))),
  // An `archive` from a window or a Linked machine keeps the archive rule's exceptions, checked by
  // the app's archiver at the write (ADR-0076); main's own timer applies to the store directly.
  // An operation that may take a Session off the Canvas first asks the pages of its Browsers for
  // unsaved changes (src/main/layout/store.ts, askBrowsersFirst).
  defineHandler(layoutApply, async ({ projectId, op, screen }, { event }) => {
    await store.askBrowsersFirst(projectId, op)
    if (op.op === 'archive') return shownTo(event, await appArchiver().archiveFromScreen(projectId, op, screen ?? null))
    const asked = isRemoteCall(event) ? linkedLayouts.fromLinked(projectId, op) : op
    // A window creates a Node anew, or puts back one it had (⌘Z): a Browser may name a conversation that is gone by now.
    const applied = asked.op === 'create' ? { ...asked, node: nodePutBack(store.get(projectId).layout, asked.node) } : asked
    return shownTo(event, store.apply(projectId, applied, screen ?? null))
  }),
  defineHandler(layoutUnsaved, () =>
    store.unsaved().flatMap(({ projectId, reason }) => {
      const name = nameOf(projectId)
      return name === undefined ? [] : [{ projectId, name, reason }]
    }),
  ),
  // The candidates of «Archive finished sessions now», read by the app's archiver (src/main/index.ts).
  defineHandler(layoutArchiveCandidates, ({ projectId }) => appArchiver().candidatesNow(projectId)),
  // The Undo of a batch's toast: that batch alone, without a screen (src/main/layout/archive.ts).
  defineHandler(layoutRestoreBatch, ({ projectId, batch }, { event }) => shownTo(event, restoreBatch(store, projectId, batch))),
  // The batches a window missed while its page loaded, asked once it listens (src/main/layout/archive.ts).
  // A Linked machine does not hear of a Project local to this Machine (src/main/link/caller.ts).
  defineHandler(layoutRecentBatches, (_input, { event }) => recentBatches(store, Date.now()).filter((batch) => !isRemoteCall(event) || localProjectIn('layout.archived', batch) === null)),
] satisfies HandlerModule
