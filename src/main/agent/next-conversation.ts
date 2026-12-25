// What the app hands to the next conversation of a Node (`/clear`) beside its manual Binding: the Session's Browsers and its
// Snippet terminals (worfy-polish ticket 439). The owners of the Nodes call it (node-sessions.ts, orchestrator.ts), not a
// listener of the Session's `renamed` event: a Session resumed has a temporary id until its first answer, so after a
// `/clear` sent first that event does not name the conversation it resumed; the Node does.
//
// Without a next conversation (`to` null: an Orchestrator Session started anew, ticket 461) the Browsers are let go. The
// Snippet terminals stay with their conversation, whose chat shows them when it is opened again.
import { carryBrowsers } from '../browser/carry'
import { liveBrowsers } from '../browser/live'
import { layoutStore } from '../layout/store'
import { madeSnippets } from '../terminal/snippets'

export function appNextConversation(projectId: string, from: string, to: string | null): void {
  // The terminals first: they are in memory, so nothing about the Layout keeps them from it.
  if (to !== null) madeSnippets()?.nextConversation(projectId, from, to)
  carryBrowsers({ layout: layoutStore(), live: liveBrowsers() }, projectId, from, to)
}
