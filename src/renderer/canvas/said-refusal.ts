// What main refused of a gesture that has no place of its own to say it (worfy-polish ticket 536): a Node made by a
// double click, from the Canvas menu or from the Command palette, and the buttons in the header of a Session Node. The
// screen already shows what main has, so without a word the gesture looks lost. The selection toolbar says its refusals
// in itself (overlays/SelectionToolbar.tsx).
import { EMPTY_LAYOUT, type LayoutOpInput } from '../../shared/layout/types'
import { showToast } from '../toast/toasts'
import { named } from './history'
import type { LayoutOps } from './layout-ops'
import { currentLayout, screenChannel } from './useLayout'

/** main's reason to refuse `op`, with the titles of the Nodes in place of their ids. */
export const refusalWords = (projectId: string | undefined, op: LayoutOpInput, refusal: string): string =>
  projectId === undefined ? refusal : named(refusal, op, currentLayout(projectId) ?? EMPTY_LAYOUT, screenChannel(projectId))

/** Sends `op`; when main refuses it, a toast says «Could not <what>: <the reason>». */
export async function applySaid(ops: LayoutOps, op: LayoutOpInput, what: string): Promise<void> {
  const refusal = await ops.apply(op)
  if (typeof refusal !== 'string') return
  const { projectId } = ops
  showToast({ kind: 'error', key: `layout-refused:${projectId ?? ''}`, ...(projectId === undefined ? {} : { projectId }), text: `Could not ${what}: ${refusalWords(projectId, op, refusal)}`, testId: 'layout-refused' })
}
