// The Browsers of a Session whose Node goes on with another conversation (`/clear`; worfy-polish ticket 439). The Session
// is the same to the user and so are its Browsers, but every rule about them compares the Session's id: which Session a
// Browser was opened by (`openedBy`), which one drives it, which ones leave the Canvas with it. So they move to the new id.
import type { Layout, LayoutOpInput } from '../../shared/layout/types'
import { BROWSER_KIND } from '../../shared/browser/tools'
import type { LiveBrowsers } from './live'

export interface BrowserCarryDeps {
  layout: { get(projectId: string): { layout: Layout }; apply(projectId: string, op: LayoutOpInput): unknown }
  live: Pick<LiveBrowsers, 'nextConversation'>
}

/** Conversation `to` began on the Node of conversation `from`: the Browsers `from` opened and drives are those of `to`. */
export function carryBrowsers({ layout, live }: BrowserCarryDeps, projectId: string, from: string, to: string): void {
  for (const node of layout.get(projectId).layout.nodes) {
    if (node.kind === BROWSER_KIND && node.data.openedBy === from) layout.apply(projectId, { op: 'patchData', id: node.id, data: { openedBy: to } })
  }
  live.nextConversation(projectId, from, to)
}
