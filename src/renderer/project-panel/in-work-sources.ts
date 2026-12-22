// The facts the section In work of the Project panel reads (worfy-project-panel ticket 05, InWork.tsx, in-work.ts):
// the workflow model and the Pipeline of the Project, the Epic a Run of Autopilot drives, the Subagents of the
// Orchestrator bound to a Ticket, and the Project's other live Sessions with their Bindings. All of it is read
// through the stores other views share (useWorkflow, usePipeline, useClaudeHome, the Bindings store); only the state
// of Autopilot is asked here, as useAutopilotRuns asks it. Read-only (ADR-0002): nothing here writes.
import { useEffect, useMemo, useState } from 'react'
import { autopilotEpicAtWork, type AutopilotState } from '../../shared/ipc/autopilot'
import { agentKey } from '../../shared/ipc/bindings'
import { bindingWorkflowOf } from '../../shared/binding/resolve'
import { flattenSubagents } from '../../shared/transcript/subagents'
import { resolveAgentBindings, useManualBindings, useSessionSignals } from '../binding/store'
import { useLayout } from '../canvas/useLayout'
import { sessionNodeId, sessionRow, worfySessionIds, worfySessions } from '../claude-home/session-nodes'
import { useSubagentTree } from '../claude-home/subagents'
import { useClaudeHome } from '../claude-home/useClaudeHome'
import { invoke, subscribe } from '../ipc'
import { usePipeline } from '../pipeline/usePipeline'
import { useProjects } from '../projects/useProjects'
import { viewedNodeOf } from '../session/node-sessions'
import { useWorkflow } from '../workflow/useWorkflow'
import type { InWorkInput, InWorkSession, InWorkSubagent } from './in-work'
import type { WorkSectionProps } from './work-sections'

const NO_SESSIONS: readonly InWorkSession[] = []

/** The Epic a Run of Autopilot drives in Project `projectId` now, from `autopilot.state` and `autopilot.changed`. */
export function useAutopilotEpic(projectId: string): string | null {
  const [state, setState] = useState<{ projectId: string; revision: number; epic: string | null } | null>(null)
  useEffect(() => {
    let current = true
    const take = (next: Pick<AutopilotState, 'projectId' | 'revision' | 'epic' | 'status'>): void => {
      if (!current || next.projectId !== projectId) return
      // A state older than the one held is late: the newer stays.
      setState((known) => (known !== null && known.projectId === projectId && known.revision > next.revision ? known : { projectId, revision: next.revision, epic: autopilotEpicAtWork(next) }))
    }
    let off: () => void = () => undefined
    try {
      off = subscribe('autopilot.changed', take)
    } catch (error) {
      console.error('autopilot.changed: cannot subscribe', error)
    }
    void invoke('autopilot.state', { projectId }).then((result) => {
      if (result.ok) take(result.value)
    })
    return () => {
      current = false
      off()
    }
  }, [projectId])
  return state !== null && state.projectId === projectId ? state.epic : null
}

/** What the section In work reads of the Project of the Orchestrator beside which the panel stands. */
export function useInWorkInput({ projectId, sessionId, claudeSessionId }: Pick<WorkSectionProps, 'projectId' | 'sessionId' | 'claudeSessionId'>): InWorkInput {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const { snapshot } = usePipeline(root)
  const autopilotEpic = useAutopilotEpic(projectId)
  const { live, history } = useClaudeHome(root)
  const nodes = useLayout(projectId).state?.layout.nodes
  // The Orchestrator's Session as the tab Session's Subagents read it (rail/SubagentsRail.tsx): the marked row is there.
  const orchestrator = claudeSessionId ?? sessionId
  const tree = useSubagentTree(root, orchestrator)

  // The Project's live Sessions but the Orchestrator, by any id it goes by.
  const orchestratorIds = useMemo(() => {
    const ids = new Set([sessionId, claudeSessionId].filter((id): id is string => typeof id === 'string'))
    for (const node of nodes ?? []) if (node.kind === 'orchestrator' && typeof node.data.sessionId === 'string') ids.add(node.data.sessionId)
    return ids
  }, [nodes, sessionId, claudeSessionId])
  const others = useMemo(() => (live ?? []).filter((session) => !orchestratorIds.has(session.sessionId)), [live, orchestratorIds])

  const sessionIds = useMemo(() => [...(orchestrator === null ? [] : [orchestrator]), ...others.map((session) => session.sessionId)], [orchestrator, others])
  const signals = useSessionSignals(root, sessionIds)
  const manual = useManualBindings(projectId)
  const bindings = useMemo(() => resolveAgentBindings({ sessionIds, signals, manual, workflow: bindingWorkflowOf(model) }), [sessionIds, signals, manual, model])

  const subagents = useMemo((): InWorkSubagent[] => {
    if (orchestrator === null) return []
    const found: InWorkSubagent[] = []
    for (const info of flattenSubagents(tree)) {
      if (info.agentId === null) continue
      const target = bindings.get(agentKey(orchestrator, info.agentId))?.target
      if (target?.kind !== 'ticket') continue
      found.push({ agentId: info.agentId, name: info.name ?? info.description ?? 'Subagent', ticket: { epic: target.epic, num: target.num }, running: info.status === 'running' })
    }
    return found
  }, [orchestrator, tree, bindings])

  const sessions = useMemo((): readonly InWorkSession[] => {
    if (others.length === 0) return NO_SESSIONS
    const layoutNodes = nodes ?? []
    const worfyIds = worfySessionIds(layoutNodes, [])
    const worfy = worfySessions({ nodes: layoutNodes, orchestrators: [], sessionNodes: [], projectId, history })
    const titles = new Map(history.map((each) => [each.sessionId, each.title]))
    return others.map((session) => {
      const target = bindings.get(session.sessionId)?.target
      return {
        sessionId: session.sessionId,
        title: sessionRow(session, worfyIds, worfy, titles.get(session.sessionId) ?? session.name ?? 'Session').name,
        busy: session.status === 'busy',
        ticket: target?.kind === 'ticket' ? { epic: target.epic, num: target.num } : null,
      }
    })
  }, [others, nodes, projectId, history, bindings])

  return { model, snapshot, autopilotEpic, subagents, sessions }
}

/** The Node that shows a Session of the Project: the one that names it, the one main runs it on, else its Session Node. */
export function sessionNodeOf(projectId: string, nodes: readonly { id: string; data: Record<string, unknown> }[] | undefined, sessionId: string): string {
  return nodes?.find((node) => node.data.sessionId === sessionId)?.id ?? viewedNodeOf(projectId, sessionId) ?? sessionNodeId(sessionId)
}
