// The Browsers of a Session whose Node goes on with another conversation (`/clear`; worfy-polish ticket 439). The Session
// is the same to the user and so are its Browsers, but every rule about them compares the Session's id: which Session a
// Browser was opened by (`openedBy`), which one drives it, which ones leave the Canvas with it. So they move to the new id.
//
// A conversation that ends without a next one lets its Browsers go instead (worfy-polish ticket 461): "New Orchestrator
// Session" starts another Session on the Node. They stay on the Canvas as the user's own, without `openedBy`, and nobody
// drives them. The same for a Browser that comes back by ⌘Z when the conversation that opened it is on no Node any more:
// nothing here can tell its next one. (No Browser goes into the Trash: it comes back after its Session, which is there.)
import { ORCHESTRATOR_KIND } from '../../shared/ipc/orchestrator'
import { SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import type { Layout, LayoutOpInput } from '../../shared/layout/types'
import { BROWSER_KIND } from '../../shared/browser/tools'
import type { LiveBrowsers } from './live'

export interface BrowserCarryDeps {
  layout: { get(projectId: string): { layout: Layout }; apply(projectId: string, op: LayoutOpInput): unknown }
  live: Pick<LiveBrowsers, 'nextConversation' | 'letGo'>
}

/**
 * Conversation `to` began on the Node of conversation `from`: the Browsers `from` opened and drives are those of `to`.
 * With null, `from` has no next conversation: they are the user's own, and nobody drives them.
 */
export function carryBrowsers({ layout, live }: BrowserCarryDeps, projectId: string, from: string, to: string | null): void {
  for (const node of layout.get(projectId).layout.nodes) {
    // A patch cannot drop a key; null reads as no opener.
    if (node.kind === BROWSER_KIND && node.data.openedBy === from) layout.apply(projectId, { op: 'patchData', id: node.id, data: { openedBy: to } })
  }
  if (to === null) live.letGo(projectId, [from])
  else live.nextConversation(projectId, from, to)
}

/**
 * Node `node` as it goes back on the Canvas of `layout` by ⌘Z: a Browser comes without its opener when no Node, shown or
 * not, is of that conversation. Any other Node comes as it is.
 */
export function nodePutBack<T extends { kind: string; data?: Record<string, unknown> | undefined }>(layout: Layout, node: T): T {
  const opener = node.data?.openedBy
  if (node.kind !== BROWSER_KIND || typeof opener !== 'string') return node
  if (layout.nodes.some((each) => (each.kind === SESSION_NODE_KIND || each.kind === ORCHESTRATOR_KIND) && each.data.sessionId === opener)) return node
  const back = { ...node, data: { ...node.data } }
  delete back.data.openedBy
  return back
}
