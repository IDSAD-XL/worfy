// When what the window read of a Session is read again, for a Session of a Vendor that keeps no file worfy watches
// (a Codex thread, worfy-polish ticket 529). Main tells of no change of its transcript: only the Project's history does,
// asked every CODEX_SESSIONS_POLL_MS, by the Session's `modifiedAt`. The open chat (useClaudeHome.ts) and the open
// Sequence (../agent-turn/turn-store.ts) follow it by the one rule here. A Session that rests is not read again.
import type { AgentEvent } from '../../shared/agent/events'

/** Codex tells the time of a thread's change in whole seconds. */
const TOLD_IN_MS = 1000

export interface RereadRule {
  /** A read starts now. */
  reads: () => void
  /** The read failed; `shown`: what an earlier one found is still on screen, so the next history tries again. */
  failed: (shown: boolean) => void
  /**
   * Whether to read again now that the history gives `modifiedAt`. `got`: what the last read got — the Session (`found`),
   * the answer that main does not know it yet (`missing`), or nothing, as it failed (`failed`).
   */
  due: (modifiedAt: number, got: 'found' | 'missing' | 'failed') => boolean
}

/**
 * The rule for one Session; `known`: its `modifiedAt` in the history the window has as the first read starts. It is read
 * again when the history first names it and there is nothing to show, when its `modifiedAt` changed, and once more when the
 * last read began within the second `modifiedAt` names: more may have been written in that second.
 */
export function rereadRule(known: number | undefined): RereadRule {
  let seen = known
  let sure = known === undefined || Date.now() >= known + TOLD_IN_MS
  let readAt = -Infinity
  let stale = false
  return {
    reads: () => {
      readAt = Date.now()
      stale = false
    },
    failed: (shown) => {
      stale = shown
    },
    due: (modifiedAt, got) => {
      const news = seen === undefined ? got !== 'found' || readAt < modifiedAt + TOLD_IN_MS : seen !== modifiedAt || !sure
      const due = news || stale || got === 'missing'
      // Another read of the same `modifiedAt` comes a whole poll later, also by the clock of a Linked machine that runs ahead.
      if (due) sure = seen === modifiedAt || Date.now() >= modifiedAt + TOLD_IN_MS
      seen = modifiedAt
      return due
    },
  }
}

/**
 * `fresh`, a thread read again whole, in the order the window shows it in (`shown`). Rows are keyed by the position of
 * their event (fold.ts), and the reader's place is held by such a key. The result of a call that ended since stands in
 * `fresh` right after its call, before what was said while it ran: here it goes after all that was shown, so nothing
 * shown moves. A result is matched to its call by its id, wherever it stands. When the two do not go together (the thread
 * was cut back), `fresh` as it is.
 */
export function inShownOrder(shown: readonly AgentEvent[], fresh: readonly AgentEvent[]): readonly AgentEvent[] {
  if (shown.length === 0) return fresh
  const results = new Map<string, AgentEvent>()
  for (const event of fresh) if (event.type === 'tool_result') results.set(event.toolUseId, event)
  const others = fresh.filter((event) => event.type !== 'tool_result')
  const ordered: AgentEvent[] = []
  const placed = new Set<AgentEvent>()
  const calls = new Set<string>()
  let next = 0
  for (const event of shown) {
    const now = event.type === 'tool_result' ? (calls.has(event.toolUseId) ? results.get(event.toolUseId) : undefined) : others[next++]
    if (now === undefined || placed.has(now)) return fresh
    if (now.type === 'tool_use') calls.add(now.id)
    placed.add(now)
    ordered.push(now)
  }
  return [...ordered, ...fresh.filter((event) => !placed.has(event))]
}
