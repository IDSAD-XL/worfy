// What main refused of a gesture on the Canvas, said in a toast (worfy-polish tickets 536 and 542). The screen already shows
// what main has, so without a word the gesture looks lost. The Canvas's own `apply` (Canvas.tsx) says every refusal, with
// words by the operation; applySaid() is for a gesture with better words; the selection toolbar, a Note's text and an added
// image say theirs in their own places (`said` of layout-ops.ts).
import { EMPTY_LAYOUT, type LayoutOpInput } from '../../shared/layout/types'
import { settleToast, showToast } from '../toast/toasts'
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

const toastKey = (projectId: string | undefined): string => `layout-refused:${projectId ?? ''}`

/** The gesture `op` is, the same when the person tries it again: what it does to which Node, not where or with what text. */
function gestureOf(op: LayoutOpInput): string {
  if (op.op === 'create') return `create ${op.node.kind}`
  if (op.op === 'hide') return `hide ${op.id} ${op.hidden}`
  if (op.op === 'keep') return `keep ${op.id} ${op.keep}`
  if (op.op === 'moveMany') return `move ${op.moves.map(({ id }) => id).join(' ')}`
  if (op.op === 'archive') return `archive ${op.nodes.map(({ id }) => id).join(' ')}`
  if (op.op === 'restore') return `restore ${op.ids.join(' ')}`
  // By its fields: the data of a Browser is its address and its profile, and one that is saved says nothing of the other.
  if (op.op === 'patchData') return `patchData ${op.id} ${Object.keys(op.data).sort().join(' ')}`
  return `${op.op} ${op.id}`
}

/** main did `op`: what it said of the same gesture before is over. */
export const settleRefused = (projectId: string | undefined, op: LayoutOpInput): void => settleToast(toastKey(projectId), gestureOf(op))

/** The toast of a gesture main refused, one per Project: «Could not <what>: <the reason>». It goes once the same gesture is done. */
export function sayRefused(projectId: string | undefined, op: LayoutOpInput, refusal: string, what: string = whatOf(op)): void {
  showToast({ kind: 'error', key: toastKey(projectId), about: gestureOf(op), ...(projectId === undefined ? {} : { projectId }), text: `Could not ${what}: ${refusalWords(projectId, op, refusal)}`, testId: 'layout-refused' })
}

/** Sends `op`; when main refuses it, a toast says «Could not <what>: <the reason>», until it is done. */
export async function applySaid(ops: LayoutOps, op: LayoutOpInput, what: string): Promise<void> {
  const refusal = await ops.apply(op, undefined, { said: true })
  if (typeof refusal === 'string') sayRefused(ops.projectId, op, refusal, what)
  else settleRefused(ops.projectId, op)
}
