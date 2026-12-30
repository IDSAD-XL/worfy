// What the Chat of the Assistant does while it answers, as the events of an ordinary Session (worfy-polish ticket 558):
// the calls of its tools with their results, its thinking, the hooks, what Claude Code adds, and its Subagents. The
// window folds them as it folds a Session's and draws the same line of icons (src/shared/chat/fold.ts,
// src/renderer/session/work-rows.ts). The steps of a Subagent are its own, and the text of the answer comes with its end.
import type { AgentEvent } from '../../../shared/agent/events'
import { sdkMessageToEvents } from '../../../shared/vendors/claude/events'
import type { SdkRecord } from './lane'

/** An event a step of an answer is made of. */
export type StepEvent = Extract<AgentEvent, { type: 'tool_use' | 'tool_result' | 'thinking' | 'hook' | 'notice' | 'subagent' }>

export function isStepEvent(event: AgentEvent): event is StepEvent {
  switch (event.type) {
    case 'tool_use':
    case 'tool_result':
    case 'thinking':
      return event.parentToolUseId === null
    case 'notice':
      return event.kind === 'synthetic'
    // One without its call has no step to stand on.
    case 'subagent':
      return event.toolUseId !== null
    case 'hook':
      return true
    default:
      return false
  }
}

/** The steps a message of Claude Code tells of, at `at`; thinking that came without its text is none (worfy-polish ticket 579). */
export const stepEvents = (message: SdkRecord, at: number): StepEvent[] =>
  sdkMessageToEvents(message)
    .filter(isStepEvent)
    .filter((event) => event.type !== 'thinking' || event.text.trim() !== '')
    .map((event) => ({ ...event, at }))
