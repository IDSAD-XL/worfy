// «Ask about this» of a material in the Epic overview (worfy-epic-overview ticket 07; the spec's Decision, point 4):
// the material's path goes into the input field of the conversation with the Project's Orchestrator, and the Session
// view shows that conversation. Nothing is sent: the person writes the question and sends it.
//
// A reference, not an attachment: an attachment carries bytes the window read from a File the person pasted or dropped
// (session/attach-files.ts, `agent.attach`), and the overview has no such File — only a path main read. The Orchestrator
// works in the Project and reads the file by its path itself. The path goes into the field's draft (session/drafts.ts),
// the one copy of the field's text, so it is there when the field shows, and stays if the person leaves first.
import { ORCHESTRATOR_KIND } from '../../shared/ipc/orchestrator'
import { currentLayout } from '../canvas/useLayout'
import { invoke } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'
import { draftKey, keepDraft, readDraft } from '../session/drafts'
import { openOrchestrator } from '../session/navigation'

/** The draft with `path` added: on a line of its own after what the field holds, a space after it for the question. */
export function withReference(draft: string, path: string): string {
  const reference = `\`${path}\` `
  const kept = draft.replace(/\s+$/u, '')
  return kept === '' ? reference : `${kept}\n${reference}`
}

/** The Node of the Project's Orchestrator: the one its Layout has, else the one main opens. */
async function orchestratorNode(projectId: string): Promise<string | { refused: string }> {
  const node = currentLayout(projectId)?.nodes.find((each) => each.kind === ORCHESTRATOR_KIND)
  if (node !== undefined) return node.id
  const opened = await invoke('orchestrator.open', { projectId })
  return opened.ok ? opened.value.nodeId : { refused: opened.error }
}

/**
 * Puts `path` into the input field of the Orchestrator of Project `projectId` and shows its conversation; sends nothing.
 * Resolves to why it could not, or null.
 */
export async function askAboutFile(projectId: string, path: string): Promise<string | null> {
  // A read-only screen (worfy-link ticket 25) shows the Orchestrator without an input field.
  const readOnly = readOnlyNow()
  if (readOnly !== null) return readOnly
  const node = await orchestratorNode(projectId)
  if (typeof node !== 'string') return `The Orchestrator could not be opened: ${node.refused}`
  const key = draftKey('chat', projectId, node)
  keepDraft(key, withReference(readDraft(key), path))
  return (await openOrchestrator(projectId)) ?? null
}
