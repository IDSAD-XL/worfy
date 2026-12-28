// What works in the background of a Session, in the words of the question before an Interrupt (InterruptQuestion.tsx,
// worfy-polish ticket 561).
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import type { SubagentInfo } from '../../shared/transcript/subagents'

type Kind = 'agent' | 'command' | 'workflow' | 'other task'
const KINDS: readonly Kind[] = ['agent', 'command', 'workflow', 'other task']
const KIND_OF_TASK: Readonly<Record<string, Kind>> = { local_agent: 'agent', local_bash: 'command', local_workflow: 'workflow' }

interface Work {
  id: string
  kind: Kind
  name: string | null
}

/** What works in the background of a Session; `sure`: an Interrupt ends it. */
export interface BackgroundWork {
  items: readonly Work[]
  sure: boolean
}

/** The live background tasks of a Session; without any, the running Subagents of a Vendor that names no tasks. */
export function workOf(tasks: readonly BackgroundTask[] | undefined, subagents: readonly SubagentInfo[]): BackgroundWork {
  if (tasks !== undefined && tasks.length > 0) {
    return { sure: true, items: tasks.map((task) => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })) }
  }
  return { sure: false, items: subagents.map((info) => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })) }
}

/** `2 agents, 1 command and 1 workflow`. */
export function counted(items: readonly Work[]): string {
  const parts = KINDS.flatMap((kind) => {
    const count = items.filter((item) => item.kind === kind).length
    return count === 0 ? [] : [`${count} ${kind}${count === 1 ? '' : 's'}`]
  })
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`
}
