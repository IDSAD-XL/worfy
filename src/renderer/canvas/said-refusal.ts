// What main refused of a gesture on the Canvas, said in a toast (worfy-polish tickets 536 and 542). The screen already shows
// what main has, so without a word the gesture looks lost. The Canvas's own `apply` (Canvas.tsx) says every refusal, with
// words by the operation; applySaid() is for a gesture with better words; the selection toolbar, a Note's text and an added
// image say theirs in their own places (`said` of layout-ops.ts).
import { EMPTY_LAYOUT, type LayoutOpInput } from '../../shared/layout/types'
import { showToast } from '../toast/toasts'
import { named } from './history'
import type { LayoutOps } from './layout-ops'
import { currentLayout, screenChannel } from './useLayout'

/** main's reason to refuse `op`, with the titles of the Nodes in place of their ids. */
export const refusalWords = (projectId: string | undefined, op: LayoutOpInput, refusal: string): string =>
  projectId === undefined ? refusal : named(refusal, op, currentLayout(projectId) ?? EMPTY_LAYOUT, screenChannel(projectId))

/** What a gesture of this operation did, after "Could not ". */
function whatOf(op: LayoutOpInput): string {
  switch (op.op) {
    case 'create':
      return 'create the Node'
    case 'move':
      return 'move the Node'
    case 'moveMany':
      return op.moves.length === 1 ? 'move the Node' : 'move the Nodes'
    case 'resize':
      return 'resize the Node'
    case 'remove':
      return 'remove the Node'
    case 'hide':
      return op.hidden ? 'hide the Node' : 'show the Node'
    case 'restore':
      return op.ids.length === 1 ? 'show the Node' : 'show the Nodes'
    case 'archive':
      return 'archive the Node'
    default:
      return 'save the change'
  }
}

/** The toast of a gesture main refused, one per Project: «Could not <what>: <the reason>». */
export function sayRefused(projectId: string | undefined, op: LayoutOpInput, refusal: string, what: string = whatOf(op)): void {
  showToast({ kind: 'error', key: `layout-refused:${projectId ?? ''}`, ...(projectId === undefined ? {} : { projectId }), text: `Could not ${what}: ${refusalWords(projectId, op, refusal)}`, testId: 'layout-refused' })
}

/** Sends `op`; when main refuses it, a toast says «Could not <what>: <the reason>». */
export async function applySaid(ops: LayoutOps, op: LayoutOpInput, what: string): Promise<void> {
  const refusal = await ops.apply(op, undefined, { said: true })
  if (typeof refusal === 'string') sayRefused(ops.projectId, op, refusal, what)
}
