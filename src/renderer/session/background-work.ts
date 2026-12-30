// What works in the background of a Session, in the words of the question before an Interrupt (InterruptQuestion.tsx,
// worfy-polish ticket 561).
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import type { SubagentInfo } from '../../shared/transcript/subagents'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'

type Kind = 'agent' | 'command' | 'workflow' | 'other task'
const KINDS: readonly Kind[] = ['agent', 'command', 'workflow', 'other task']
const KIND_OF_TASK: Readonly<Record<string, Kind>> = { local_agent: 'agent', local_bash: 'command', local_workflow: 'workflow' }

interface Work {
  id: string
  kind: Kind
  name: string | null
}

/** What works in the background of a Session; `sure`: an Interrupt ends it; `tasks`: how many of it main counts (`endTasks`). */
export interface BackgroundWork {
  items: readonly Work[]
  sure: boolean
  tasks: number
}

/**
 * The live background tasks of a Session, with the running Subagents of a Vendor whose tree main builds (Codex), each once:
 * its tasks are only the Subagents that work on after a turn (worfy-polish ticket 601), and its tree is asked for once in
 * a while. `vendor`: whose agent runs the Session. Only Claude Code is known to end them all at an Interrupt (ADR-0050).
 */
export function workOf(tasks: readonly BackgroundTask[] = [], subagents: readonly SubagentInfo[], vendor: string = UNNAMED_VENDOR): BackgroundWork {
  const inTree = new Set(subagents.map((info) => info.agentId))
  return {
    // Main builds the tree of another Vendor alone: it tells one whose Session the window has no view of.
    sure: vendor === UNNAMED_VENDOR && subagents.length === 0,
    tasks: tasks.length,
    items: [
      ...subagents.map((info): Work => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })),
      ...tasks.filter((task) => !inTree.has(task.taskId)).map((task): Work => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })),
    ],
  }
}

/** `2 agents, 1 command and 1 workflow`. */
export function counted(items: readonly Work[]): string {
  const parts = KINDS.flatMap((kind) => {
    const count = items.filter((item) => item.kind === kind).length
    return count === 0 ? [] : [`${count} ${kind}${count === 1 ? '' : 's'}`]
  })
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`
}
