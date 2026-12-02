import { useState } from 'react'
import type { SubagentInfo } from '../../shared/transcript/subagents'
import { INTERRUPTED_TOOLTIP } from '../claude-home/subagents'
import { useNow } from '../limits/useLimits'
import { useAgentTails, type TailAgent } from './agent-tails'
import { criticReviewOf, isCritic, objectionCount, productAgentName, productAgentState, productAgentTime } from './product-agents'

// The list the agents strip of a Product Session opens (ProductSessionPanel.tsx; worfy-product-session
// ticket 20, Q6 of the owner's decisions of 2026-11-08), as the prototype has it: one row per agent of the
// Session with a status dot and the name, what it was asked to do under them, and its state on a muted line
// of its own with the time and the critic's objections — «working · 1 min · 3 objections», «done · 4 min ago»
// (ticket 22). The words are in product-agents.ts.

/**
 * The number of objections of each critic in `agents`, by agent id, once its transcript holds the Write of
 * its review. Read when the list opens and when a critic's state changes, and again while a critic runs
 * (agent-tails.ts): it writes its review before it answers. The agent id is enough — the live events of the
 * Session name it before the Subagent tree has read the critic's files. A read that fails, or a transcript
 * not written yet, leaves that critic without a number.
 */
function useObjectionCounts(root: string | undefined, session: string | null, agents: readonly SubagentInfo[]): ReadonlyMap<string, number> {
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map())
  const critics = agents.flatMap((info): TailAgent[] => (isCritic(info) && info.agentId !== null ? [[info.agentId, info.status]] : []))
  useAgentTails(root, session, critics, (agentId, result) => {
    const text = result.ok ? criticReviewOf(result.events) : undefined
    const count = text === undefined ? undefined : objectionCount(text)
    if (count === undefined) return
    setCounts((was) => (was.get(agentId) === count ? was : new Map(was).set(agentId, count)))
  })
  return counts
}

export function ProductAgentsList({ agents, root, session }: { agents: readonly SubagentInfo[]; root: string | undefined; session: string | null }) {
  const counts = useObjectionCounts(root, session, agents)
  // The times on the state lines move on with the clock, a minute at a time.
  const now = useNow()
  if (agents.length === 0) {
    return (
      <p className="w-product__agents-empty" data-testid="product-agents-empty">
        No agents yet
      </p>
    )
  }
  return (
    <ul className="w-product__agents-list" data-testid="product-agents-list">
      {agents.map((info) => {
        const objections = isCritic(info) && info.agentId !== null ? counts.get(info.agentId) : undefined
        return (
          <li
            key={info.id}
            className="w-product__agent"
            style={info.depth > 1 ? { paddingLeft: `calc(var(--space-3) + ${(info.depth - 1) * 14}px)` } : undefined}
            title={info.status === 'interrupted' ? INTERRUPTED_TOOLTIP : undefined}
            data-status={info.status}
            data-testid="product-agent"
          >
            <div className="w-product__agent-line" data-testid="product-agent-line">
              <span className="w-product__agent-dot" data-status={info.status} aria-hidden="true" />
              <span className="w-product__agent-name">{productAgentName(info)}</span>
            </div>
            {info.description ? <div className="w-product__agent-about">{info.description}</div> : null}
            <div className="w-product__agent-state" data-testid="product-agent-state">
              {productAgentState(info.status, objections, productAgentTime(info, now))}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
