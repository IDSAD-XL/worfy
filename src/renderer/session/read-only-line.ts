// What the read-only Session view (ExternalSessionPanel.tsx) says under its transcript, and which
// action it offers (worfy-polish ticket 75). A Session started outside worfy is read-only for good:
// the line says where it was started. A Session worfy started is shown here only while it does not
// run — after a Close, or after worfy restarted — and that is not "read-only": the line says it is not
// running and offers Resume, as its Node on the Canvas does.
//
// Two of worfy's Sessions have no Resume here (ticket 375). The Orchestrator's current conversation is
// continued by the Orchestrator alone: Open leads there. One the person went on with outside worfy runs
// in that process, and main refuses a second one over the same transcript (src/main/agent/resume.ts): the
// line says where it runs, in main's words, until the process ends.
import { RESUME_LABELS } from '../../shared/ipc/sessions'
import type { LayoutNode } from '../../shared/layout/types'
import { readWorfySessionNodeData, SESSION_KIND, type SessionRow } from '../claude-home/session-nodes'

/**
 * The Session Node worfy runs (or ran) this Session on: the Node the view was opened on when it is
 * a worfy Node naming the Session, else any worfy Session Node of the Layout naming it (the palette,
 * a notification and the Work track open a Session by the id `session:<sessionId>`). undefined for a
 * Session worfy did not start.
 */
export function worfyNodeOf(nodes: readonly LayoutNode[] | undefined, nodeId: string, sessionId: string): LayoutNode | undefined {
  const names = (node: LayoutNode) => node.kind === SESSION_KIND && readWorfySessionNodeData(node.data)?.sessionId === sessionId
  return nodes?.find((node) => node.id === nodeId && names(node)) ?? nodes?.find(names)
}

export interface ReadOnlyLine {
  text: string
  /** `resume`: continue the Session on its Node; `open`: worfy runs it, show its live view; null: none. */
  action: 'resume' | 'open' | null
}

export interface ReadOnlyLineInput {
  /** The view shows one Subagent's transcript. */
  subagent: boolean
  /** Where the Session was started (session-source.ts); null while nothing says, or not all that decides is loaded. */
  source: SessionRow['source'] | null
  /** It is the current conversation of the Project's Orchestrator. */
  orchestrator: boolean
  /** worfy runs it now. */
  running: boolean
  /** Where a process worfy does not run has the Session now; null when none does. */
  elsewhere: 'terminal' | 'desktop' | null
  /** main can continue it: a Codex thread without a Node it cannot. */
  resumable: boolean
}

const STARTED_IN = { worfy: 'worfy', desktop: 'Claude desktop', terminal: 'terminal' } as const

export function readOnlyLine({ subagent, source, orchestrator, running, elsewhere, resumable }: ReadOnlyLineInput): ReadOnlyLine {
  if (subagent) return { text: 'Read-only: Subagent transcript', action: null }
  if (source === null) return { text: 'Read-only', action: null }
  if (source === 'worfy') {
    if (running) return { text: 'Running in worfy', action: 'open' }
    if (elsewhere !== null) return { text: RESUME_LABELS[elsewhere === 'desktop' ? 'desktop' : 'running'], action: null }
    if (orchestrator) return { text: "The Orchestrator's conversation", action: 'open' }
    if (resumable) return { text: 'Not running — Resume to continue', action: 'resume' }
  }
  return { text: `Read-only: started in ${STARTED_IN[source]}`, action: null }
}
