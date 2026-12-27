// Reads the parts of a Project the window opens for the first time while the one before it is still on screen
// (switch-hold.ts): what the sidebar, the conversation with its panel and the Canvas draw in their first frame. It
// draws nothing. The views share what it holds (../kept-copies.ts), so nothing is read twice.
import { useEffect } from 'react'
import { ORCHESTRATOR_KIND, readOrchestratorData } from '../../shared/ipc/orchestrator'
import type { ProjectView } from '../../shared/ipc/projects'
import { useOpeningCamera } from '../canvas/opening-camera'
import { useLayout } from '../canvas/useLayout'
import { useClaudeHome, useSessionTranscript } from '../claude-home/useClaudeHome'
import { usePipeline } from '../pipeline/usePipeline'
import { useResults } from '../project-panel/results-store'
import { useNavigation } from '../session/navigation'
import { useWorkflow } from '../workflow/useWorkflow'
import { endHold, startPreparing, useComingProject } from './switch-hold'

function Parts({ project }: { project: ProjectView }) {
  const workflow = useWorkflow(project.path)
  const pipeline = usePipeline(project.path)
  const sessions = useClaudeHome(project.path)
  useResults(project.id)
  const layout = useLayout(project.id)
  const camera = useOpeningCamera(project.id, layout.state?.layout)
  const orchestrator = layout.state?.layout.nodes.find((node) => node.kind === ORCHESTRATOR_KIND)
  const saved = orchestrator === undefined ? null : readOrchestratorData(orchestrator.data).sessionId
  const conversation = useSessionTranscript(project.path, saved ?? undefined)
  const canvas = useNavigation((store) => store.view === 'canvas')

  const placed = layout.error !== undefined || (layout.state !== undefined && (canvas ? camera !== undefined : saved === null || conversation.loaded))
  const ready =
    placed &&
    (workflow.model !== undefined || workflow.error !== undefined) &&
    (pipeline.snapshot !== undefined || pipeline.error !== undefined) &&
    (sessions.live !== undefined || sessions.error !== undefined)
  useEffect(() => {
    if (ready) endHold()
  }, [ready])
  return null
}

export function ProjectPreparer() {
  const project = useComingProject()
  useEffect(startPreparing, [])
  return project === null ? null : <Parts key={project.id} project={project} />
}
