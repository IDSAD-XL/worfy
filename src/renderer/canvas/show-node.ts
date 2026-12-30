// Putting a Layout Node back on the Canvas from outside it — "Show" in the history of Sessions, a
// row of the sidebar's Sessions, a "go to" command of the palette — before the Canvas is centered
// on it. An archived Node comes back through `restore` (ADR-0076), a hidden one through `hide`
// false. Both are one step of the Project's undo history (history.ts): ⌘Z takes the Node back
// into the archive, at its old place, or hides it again.
import type { LayoutNode } from '../../shared/layout/types'
import { kindLabel } from '../find/search-index'
import { settleToast, showToast } from '../toast/toasts'
import { applyRecorded, grouped } from './history'
import { refusalWords } from './said-refusal'
import { showOps } from './show-ops'
import { screenChannel } from './useLayout'

export { showOps }

/**
 * Brings the Node back onto the Canvas when it is archived or hidden; nothing for a Node already
 * shown. Resolves to main's refusal (a read-only screen, a Node gone meanwhile), or undefined.
 */
export async function showNode(projectId: string, node: Pick<LayoutNode, 'id' | 'hidden' | 'archived'>): Promise<string | undefined> {
  const ops = showOps(node)
  if (ops.length === 0) return undefined
  const channel = screenChannel(projectId)
  return grouped(async (group) => {
    for (const op of ops) {
      const refusal = await applyRecorded(projectId, op, channel, group)
      if (refusal !== undefined) return refusalWords(projectId, op, refusal)
    }
    return undefined
  })
}

/** showNode() for a click with no place of its own for a refusal: a toast says it, until the Node is shown. Resolves to whether the Node is on the Canvas. */
export async function showNodeSaid(projectId: string, node: Pick<LayoutNode, 'id' | 'hidden' | 'archived'> & { kind?: string }): Promise<boolean> {
  const refused = await showNode(projectId, node)
  const key = `show-refused:${projectId}`
  if (refused === undefined) {
    settleToast(key, node.id)
    return true
  }
  showToast({ kind: 'error', key, about: node.id, projectId, text: `Could not show the ${node.kind === undefined ? 'Node' : kindLabel(node.kind)} on the Canvas: ${refused}`, testId: 'show-refused' })
  return false
}
