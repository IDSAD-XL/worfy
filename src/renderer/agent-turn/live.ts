// The live turn of the Sequence view (worfy-agent-turn ticket 06): what the stream of a live Session gives the model of
// its running turn (src/shared/agent-turn/model.ts) beyond its own events.
//
// - The waits for the person: a permission request or a question of the stream opens one on its call, its answer
//   ends it; one still open has no end, and the view lets it grow. The journal of states (ticket 02) gives the same
//   waits to a turn read from the files; live, the stream has them first.
// - The steps of the turn's Subagents: the list of steps the Session's store keeps per Subagent (session-log.ts, `steps`,
//   worfy-agent-activity ticket 05), held whole while the view is open (holdSubagentSteps). A list is found by the
//   call that started its Subagent (Claude Code) or by its task, a Codex Subagent's thread. What the store no longer
//   holds — the steps before the view opened, cut to the latest ones — comes from the Subagent's file, when the
//   transcript index read one; a call both have is the store's, the newer of the two.
//
// Pure: no DOM, no IPC.
import { agentTurns, type TurnWait } from '../../shared/agent-turn/model'
import type { AgentEvent } from '../../shared/agent/events'
import type { SubagentSteps as StoredSteps } from '../../shared/chat/session-log'
import type { AgentTurnRead } from '../../shared/ipc/claude-home'
import type { SubagentSteps } from './sequence'

/** The waits for the person's answer the stream tells of, in the order they began. */
export function liveWaits(events: readonly AgentEvent[]): TurnWait[] {
  const waits: TurnWait[] = []
  const open = new Map<string, TurnWait>()
  for (const event of events) {
    if (event.type === 'permission_request' || event.type === 'question_request') {
      if (event.at === undefined || open.has(event.requestId)) continue
      const wait: TurnWait = { start: event.at, end: null, toolUseId: event.toolUseId }
      open.set(event.requestId, wait)
      waits.push(wait)
    } else if (event.type === 'permission_resolved' || event.type === 'question_resolved') {
      const wait = open.get(event.requestId)
      if (wait === undefined) continue
      open.delete(event.requestId)
      wait.end = event.at ?? null
    }
  }
  return waits
}

/** The turns of one Subagent's kept steps, by the list (the store makes a new list for each step): each list is read once. */
const turnsOfList = new WeakMap<readonly AgentEvent[], AgentTurnRead[]>()

/** A Subagent's kept steps as turns of its own: its events, taken as those of its own thread. */
function ownTurns(list: readonly AgentEvent[]): AgentTurnRead[] {
  const known = turnsOfList.get(list)
  if (known !== undefined) return known
  const own = list.map((event) => ('parentToolUseId' in event && event.parentToolUseId !== null ? { ...event, parentToolUseId: null } : event))
  const turns = agentTurns(own)
  turnsOfList.set(list, turns)
  return turns
}

const callIds = (turns: readonly AgentTurnRead[]): Set<string> => new Set(turns.flatMap((turn) => turn.sections.flatMap((section) => section.calls.map((call) => call.id))))

/** `turns` without the calls `ids` names. */
const without = (turns: readonly AgentTurnRead[], ids: ReadonlySet<string>): AgentTurnRead[] =>
  turns.map((turn) => ({ ...turn, sections: turn.sections.map((section) => ({ ...section, calls: section.calls.filter((call) => !ids.has(call.id)) })) }))

/**
 * The steps of each Subagent of the live `turn`: from the store's list of its steps (`lists`), with the steps of its file
 * (`fromFile`, the answer of `claudeHome.agentTurn`) that the list no longer holds. A Subagent with no list keeps its
 * file's steps, or none.
 */
export function liveSubagentSteps(turn: AgentTurnRead, lists: StoredSteps, fromFile: readonly SubagentSteps[]): SubagentSteps[] {
  const steps: SubagentSteps[] = []
  const taken = new Set<string>()
  for (const subagent of turn.subagents) {
    const list = (subagent.toolUseId === null ? undefined : lists[subagent.toolUseId]) ?? lists[subagent.taskId]
    if (list === undefined) continue
    taken.add(subagent.taskId)
    const file = fromFile.find((each) => each.taskId === subagent.taskId)
    const own = ownTurns(list)
    steps.push({ taskId: subagent.taskId, turns: [...without(file?.turns ?? [], callIds(own)), ...own] })
  }
  for (const file of fromFile) if (!taken.has(file.taskId)) steps.push(file)
  return steps
}
