// "Open in editor" of a Ticket and of an ADR (worfy-polish ticket 542): opens a file of the Project in the system's default
// program, and a toast says why it did not open. The Evidence matrix, the Epic's materials and Results say it in their own
// places and words, a Markdown link next to itself.
import { shownReason } from '../../shared/ipc/channels'
import { invoke } from '../ipc'
import { showRevealed } from '../toast/revealed'
import { dismissToast, showToast } from '../toast/toasts'

const KEY = 'file-not-opened'

/** Opens `path` of Project `projectId`, in a window on this Machine; on a Linked machine the caller shows useFileElsewhere() instead. */
export async function openProjectFile(projectId: string, path: string): Promise<void> {
  dismissToast(KEY)
  const result = await invoke('shell.openInEditor', { projectId, path })
  if (!result.ok) showToast({ kind: 'error', key: KEY, projectId, text: `Could not open the file: ${shownReason('shell.openInEditor', result.error)}`, testId: KEY })
  // A symlink that leads to anything but a document: main asked, and the user chose to see it in the file manager.
  else if (result.value.revealedIn !== undefined) showRevealed(result.value.revealedIn)
}
