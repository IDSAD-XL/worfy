// A Session a person makes by hand (worfy-polish ticket 553): "New session" and "Product Session" of the sidebar
// (shell/sidebar/SessionsSection.tsx) and their commands of the palette (palette/commands.ts). Once main has made it, the
// Session view shows it at once with the focus in its field, so the person writes the first message there; its Node stands
// on the Canvas as before. A refusal changes no view, and a person who went to another Project meanwhile is not taken
// back: the Session waits on its Canvas. The Sessions of a Schedule, of Autopilot or of an agent do not come through here.
import type { SessionKind } from '../../shared/ipc/sessions'
import { invoke } from '../ipc'
import { projectsNow } from '../projects/useProjects'
import { isLeaving } from '../projects/switch-hold'
import { askFieldFocus, focusedLayer } from './field-focus'
import { openSession } from './navigation'

export interface NewSession {
  projectId: string
  /** The Vendor picked; the Project's default without one. */
  vendor?: string | undefined
  kind?: SessionKind | undefined
}

/** Asks main for the Session and opens it. Resolves to main's answer to a refusal, else to undefined. */
export async function startNewSession({ projectId, vendor, kind }: NewSession): Promise<string | undefined> {
  const from = focusedLayer()
  const result = await invoke('sessions.new', { projectId, ...(vendor === undefined ? {} : { vendor }), ...(kind === undefined ? {} : { kind }) })
  if (!result.ok) return result.error
  const open = projectsNow()
  if ((open !== undefined && open.activeId !== projectId) || isLeaving(projectId)) return undefined
  askFieldFocus(result.value.nodeId, from)
  openSession({ nodeId: result.value.nodeId, projectId })
  return undefined
}
