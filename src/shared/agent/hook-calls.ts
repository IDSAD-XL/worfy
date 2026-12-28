// The hooks that run for a tool call, and how a hook of a live Session names its tool (worfy-polish ticket 579). A hook of
// Claude Code comes as `PreToolUse:Bash`: the event and the tool, and not the call. A Codex hook goes by the id of its run,
// which tells no tool.
import type { AgentEvent } from './events'

type Hook = Extract<AgentEvent, { type: 'hook' }>

const SIDES: ReadonlyMap<string, 'before' | 'after'> = new Map([
  ['PreToolUse', 'before'],
  ['PermissionRequest', 'before'],
  ['PermissionDenied', 'after'],
  ['PostToolUse', 'after'],
  ['PostToolUseFailure', 'after'],
])

/** Whether hooks of `hookEvent` run before a tool call or after it; null for those that run for no call (SessionStart, Stop). */
export const hookSide = (hookEvent: string): 'before' | 'after' | null => SIDES.get(hookEvent) ?? null

/** The tool a hook's name tells: `Bash` of `PreToolUse:Bash`; null when it tells none. */
export function hookTool({ hookEvent, hookName }: Pick<Hook, 'hookEvent' | 'hookName'>): string | null {
  const start = `${hookEvent}:`
  return hookName.startsWith(start) && hookName.length > start.length ? hookName.slice(start.length) : null
}
