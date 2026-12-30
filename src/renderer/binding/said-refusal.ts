// A Binding main did not write or did not remove, said in a toast with the reason: by a drop on the Canvas, "Remove binding"
// of a Node's menu (canvas/overlays/BindingDrop.tsx) and that of the Session rail (session/rail/BindingRail.tsx).
import { shownReason } from '../../shared/ipc/channels'
import type { BindingTarget } from '../../shared/binding/resolve'
import { bindingTargetLabel } from '../../shared/binding/resolve'
import type { BindingAgent } from '../../shared/ipc/bindings'
import { dismissToast, showToast } from '../toast/toasts'
import { bindManually, removeManualBinding } from './store'

/** Binds the agent to `target` by hand; a refusal is a toast, until it is bound. */
export async function bindSaid(projectId: string, agent: BindingAgent, target: BindingTarget): Promise<void> {
  const refused = await bindManually(projectId, agent, target)
  const key = `binding-set:${agent.sessionId}`
  if (refused === undefined) return dismissToast(key)
  showToast({ kind: 'error', key, projectId, text: `Could not bind to ${bindingTargetLabel(target)}: ${shownReason('bindings.set', refused)}`, testId: 'binding-refused' })
}

/** Removes the agent's Binding made by hand; a refusal is a toast, until it is removed. */
export async function removeBindingSaid(projectId: string, agent: BindingAgent): Promise<void> {
  const refused = await removeManualBinding(projectId, agent)
  const key = `binding-remove:${agent.sessionId}`
  if (refused === undefined) return dismissToast(key)
  showToast({ kind: 'error', key, projectId, text: `Could not remove the Binding: ${shownReason('bindings.remove', refused)}`, testId: 'binding-refused' })
}
