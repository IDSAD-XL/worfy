// Main makes a Project active by itself at the end of a longer work: "Add project" (src/main/ipc/projects.ts) and
// "Create demo project" (src/main/getting-started/demo.ts). That closes the pages of the Project on screen, so they are
// asked right before it (worfy-polish ticket 536): the person may type into one while the work goes on. When one may
// lose something the Project before stays active, and the window opens the new one itself, with its question
// (src/renderer/projects/leave-question.ts).
import type { ProjectStore } from './store'

/** The pages of a Project that may lose something when another one opens (LiveBrowsers.leaving). */
export type LeavingPages = (projectId: string) => Promise<readonly unknown[]>

/** Makes Project `id` active; false when a page of the active one may hold unsaved changes: that one stays. */
export async function openUnlessUnsaved(projects: Pick<ProjectStore, 'active' | 'select'>, id: string, leaving: LeavingPages): Promise<boolean> {
  let before = projects.active()?.id
  while (before !== undefined && before !== id) {
    if ((await leaving(before)).length > 0) return false
    const now = projects.active()?.id
    if (now === before) break
    // Another Project was opened while the pages answered: its own are asked.
    before = now
  }
  projects.select(id)
  return true
}
