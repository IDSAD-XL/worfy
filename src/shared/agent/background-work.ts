// What works in the background of a Session, and the words of the question before an Interrupt that ends it (worfy-polish
// ticket 561): the window asks in InterruptQuestion.tsx, the phone on the menu of a chat (worfy-mobile ticket 20).
import { flattenSubagents, type SubagentInfo } from '../transcript/subagents'
import type { BackgroundTask } from './background-tasks'
import { subagentTypeLabel } from './subagent-type'
import { UNNAMED_VENDOR } from '../vendors/vendor'

type Kind = 'agent' | 'command' | 'workflow' | 'other task'
const KINDS: readonly Kind[] = ['agent', 'command', 'workflow', 'other task']
const KIND_OF_TASK: Readonly<Record<string, Kind>> = { local_agent: 'agent', local_bash: 'command', local_workflow: 'workflow' }

interface Work {
  id: string
  kind: Kind
  name: string | null
}

/** A running Subagent of a Vendor whose tree main builds: of SubagentInfo (src/shared/transcript/subagents.ts). */
interface SubagentAtWork {
  id: string
  agentId: string | null
  name: string | null
  description: string | null
  subagentType: string | null
}

/** Who of such a tree is at work: the agents of the running turn too, which are no background tasks. */
export const subagentsAtWork = (tree: readonly SubagentInfo[]): readonly SubagentInfo[] => flattenSubagents(tree).filter((info) => info.status === 'running')

/** What works in the background of a Session; `sure`: an Interrupt ends it; `tasks`: how many of it main counts (`endTasks`). */
export interface BackgroundWork {
  items: readonly Work[]
  sure: boolean
  tasks: number
}

/**
 * The live background tasks of a Session, with the running Subagents of a Vendor whose tree main builds (Codex), each once:
 * its tasks are only the Subagents that work on after a turn (worfy-polish ticket 601), and its tree is asked for once in
 * a while. `vendor`: whose agent runs the Session, null when the caller does not know it. Only Claude Code is known to end
 * them all at an Interrupt (ADR-0050).
 */
export function workOf(tasks: readonly BackgroundTask[] = [], subagents: readonly SubagentAtWork[], vendor: string | null = null): BackgroundWork {
  const inTree = new Set(subagents.map((info) => info.agentId))
  return {
    sure: vendor === UNNAMED_VENDOR,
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

export type InterruptAction = 'Interrupt' | 'Restart'

/** How many names the question lists; the others are "and N more". */
const NAMES_SHOWN = 5

/** What the action stops: the turn, the background tasks of a Session between two turns, or both. */
export function interruptTitle(action: InterruptAction, turn: boolean, { items, sure }: BackgroundWork): string {
  if (action === 'Restart') return 'Restart the agent?'
  if (!turn && items.length > 0) return 'Interrupt the background tasks?'
  return items.length > 0 && sure ? 'Interrupt the turn and the background tasks?' : 'Interrupt the turn?'
}

/** `what`: the action, as it begins a sentence. */
export const workUnknown = (what: string): string => `what works in the background is not known. ${what} may stop it too.`

/** `silent`: who does not answer, so that only what is known here can be said; '' when main has said what works. */
export function interruptText(action: InterruptAction, turn: boolean, { items, sure }: BackgroundWork, silent = ''): string {
  const what = action === 'Restart' ? 'A Restart' : 'Interrupt'
  const quiet = `${silent} does not answer`
  if (items.length === 0) {
    if (silent !== '') return `${quiet}: ${workUnknown(what)}`
    return turn ? `Nothing works in the background now. ${what} stops only the turn.` : 'Nothing works any more: there is nothing left to interrupt.'
  }
  const works = `${counted(items)} ${items.length === 1 ? 'works' : 'work'} in the background.`
  return `${silent === '' ? '' : `${quiet}. As far as this window knows, `}${works} ${what} ${sure ? 'stops' : 'may stop'} ${items.length === 1 ? 'it' : 'them'}${turn ? ' too' : ''}:`
}

/** The names under it, and how many more there are. */
export function workNames({ items }: BackgroundWork): { names: { id: string; name: string }[]; more: number } {
  return { names: items.slice(0, NAMES_SHOWN).map(({ id, kind, name }) => ({ id, name: name ?? `${kind} without a name` })), more: Math.max(0, items.length - NAMES_SHOWN) }
}
