// «Archive finished sessions now» (worfy-canvas ticket 08, ADR-0076, point 9): the palette's command
// asks main which Session Nodes the archive rule takes now (`layout.archiveCandidates`) and sends
// one `archive` with a new batch through the screen's recorded channel, as the Canvas's LayoutOps
// do (history.ts): one step of ⌘Z, whose undo brings every Node of the batch back. Main takes, at
// the write and at a redo, only the Nodes the rule still takes: one kept or running again meanwhile
// stays (src/main/layout/archive.ts, archiveFromScreen).
//
// «Archive all» of the sidebar's group Finished (worfy-polish ticket 553) goes the same way for the Sessions the group
// lists, of any age, and shows the toast of the automatic archive, whose Undo takes back this step alone.
import { shownReason } from '../../shared/ipc/channels'
import { invoke } from '../ipc'
import { showArchived } from './archive-toast'
import { applyRecorded, historyOf, type LayoutChannel } from './history'
import { screenChannel } from './useLayout'

/**
 * Archives the finished Sessions of the Project now, as one step of its undo history. Resolves to
 * the reason when main could not tell the candidates or refused the archive (a read-only screen, or
 * every candidate kept or running again meanwhile), to undefined when it worked or there was nothing
 * to archive.
 */
export async function archiveFinishedNow(projectId: string, channel: LayoutChannel = screenChannel(projectId)): Promise<string | undefined> {
  const result = await invoke('layout.archiveCandidates', { projectId })
  if (!result.ok) return shownReason('layout.archiveCandidates', result.error)
  if (result.value.length === 0) return undefined
  return applyRecorded(projectId, { op: 'archive', batch: crypto.randomUUID(), nodes: result.value.map(({ id, rule }) => ({ id, rule })) }, channel)
}

/**
 * What «Archive all» says when main takes none of the Sessions. Main names no reason: a message may wait in the queue, one
 * may run again, the worktrees may not have been listed, or an older worfy on a Linked machine does not know `all`.
 */
export const NOTHING_TO_ARCHIVE = 'Nothing was archived: none of these Sessions could go now. Archive on a row takes that one alone'

/**
 * Archives those of `nodeIds`, the finished Sessions the sidebar lists, that main says can go, as one step of the undo
 * history with a toast. Resolves to the reason when none went, else to undefined.
 */
export async function archiveAllFinished(projectId: string, nodeIds: readonly string[], channel: LayoutChannel = screenChannel(projectId)): Promise<string | undefined> {
  const result = await invoke('layout.archiveCandidates', { projectId, all: true })
  if (!result.ok) return shownReason('layout.archiveCandidates', result.error)
  // Only what the person sees in the list: a Session that has finished since is not among them.
  const listed = new Set(nodeIds)
  const nodes = result.value.filter(({ id }) => listed.has(id)).map(({ id, rule }) => ({ id, rule }))
  if (nodes.length === 0) return NOTHING_TO_ARCHIVE
  const batch = crypto.randomUUID()
  const history = historyOf(projectId)
  const before = history.latest
  const problem = await applyRecorded(projectId, { op: 'archive', batch, nodes }, channel)
  if (problem !== undefined) return problem
  const step = history.latest
  showArchived({ projectId, batch, count: nodes.length }, () => (step === undefined || step === before ? Promise.resolve(false as const) : history.undoStep(step)))
  return undefined
}
