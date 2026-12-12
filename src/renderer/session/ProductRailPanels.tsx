import { useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import type { SubagentInfo } from '../../shared/transcript/subagents'
import { useNow } from '../limits/useLimits'
import { Markdown } from '../markdown/Markdown'
import { useAgentTails } from './agent-tails'
import {
  criticWriteOf,
  fileNameOf,
  ideasSkillRunOf,
  isCritic,
  isIdeaGenerator,
  lastAnswerOf,
  latestAgent,
  objectionCount,
  productAgentState,
  productAgentTime,
  type ProductDraft,
} from './product-agents'

// The panels the Critic, Idea generator and Drafts buttons of a Product Session's strip open
// (ProductSessionPanel.tsx; worfy-product-session ticket 27, Q2 of the owner's decisions of 2026-11-09), in
// the column the agents list uses:
//
// - Critic — the review the Session's last critic wrote: the Write of `critic/*.md` in its own transcript
//   (product-agents.ts, criticWriteOf), as the agents list counts its objections. A review the orchestrator's
//   critic wrote into `docs/product/critic/` outside this Session is not here: the renderer reads no file of
//   that folder (`docs.read` serves HANDOFF.md and ADRs only).
// - Idea generator — the last run of `product-ideas`, its task, state and answer: a Subagent's from its own
//   transcript, or the advisor's own run of the skill in a turn of this chat (ticket 36), whichever started later.
// - Drafts — the advisor's drafts this Session's chat wrote (product-agents.ts, draftsOf).
//
// A Write or an Edit counts only once its tool_result says it ended well: a refused or failed call changed no file.

/**
 * The events of an agent's own transcript, read when the panel opens and when the agent's state changes, and
 * again while it runs (agent-tails.ts). Undefined until the first answer; `error` when the read fails. None while
 * the agent's transcript cannot be named yet (no agent id, Project root or Session id): it has written nothing
 * this panel could show.
 */
function useAgentEvents(root: string | undefined, session: string | null, agent: SubagentInfo | undefined): { events: readonly AgentEvent[] | undefined; error: string | undefined } {
  const agentId = agent?.agentId ?? null
  const [state, setState] = useState<{ agentId: string; events?: readonly AgentEvent[]; error?: string } | null>(null)
  useAgentTails(root, session, agent === undefined || agentId === null ? [] : [[agentId, agent.status]], (from, result) => {
    if (result.ok) setState({ agentId: from, events: result.events })
    else setState((was) => (was?.agentId === from && was.events !== undefined ? was : { agentId: from, error: result.error }))
  })
  if (root === undefined || session === null || agentId === null) return { events: agent === undefined ? undefined : [], error: undefined }
  return state !== null && state.agentId === agentId ? { events: state.events, error: state.error } : { events: undefined, error: undefined }
}

function Empty({ testId, children }: { testId: string; children: string }) {
  return (
    <p className="w-product__agents-empty" data-testid={testId}>
      {children}
    </p>
  )
}

/** The name, the task and the state line of the agent a panel shows, as a row of the agents list has them. */
function AgentLine({ agent, objections }: { agent: Pick<SubagentInfo, 'description' | 'status' | 'startedAt' | 'durationMs'>; objections?: number | undefined }) {
  const now = useNow()
  return (
    <div className="w-product__rail-agent" data-status={agent.status}>
      {agent.description ? <div className="w-product__agent-about">{agent.description}</div> : null}
      <div className="w-product__agent-state" data-testid="product-rail-state">
        <span className="w-product__agent-dot" data-status={agent.status} aria-hidden="true" /> {productAgentState(agent.status, objections, productAgentTime(agent, now))}
      </div>
    </div>
  )
}

interface AgentPanelProps {
  projectId: string
  agents: readonly SubagentInfo[]
  root: string | undefined
  session: string | null
}

/** The Critic button's panel: the last critic's review, its file and its objections. */
export function CriticPanel({ projectId, agents, root, session }: AgentPanelProps) {
  const critic = latestAgent(agents, isCritic)
  const { events, error } = useAgentEvents(root, session, critic)
  if (critic === undefined) return <Empty testId="product-critic-empty">No critic in this Session yet</Empty>
  const review = events === undefined ? undefined : criticWriteOf(events)
  return (
    <div className="w-product__rail-body" data-testid="product-critic">
      <AgentLine agent={critic} objections={review === undefined ? undefined : objectionCount(review.text)} />
      {review !== undefined ? (
        <>
          <div className="w-product__rail-file w-mono" title={review.path} data-testid="product-critic-file">
            {fileNameOf(review.path)}
          </div>
          <div className="w-product__rail-text" data-testid="product-critic-review">
            <Markdown text={review.text} projectId={projectId} />
          </div>
        </>
      ) : error !== undefined ? (
        <Empty testId="product-critic-error">{`Could not read the critic’s transcript: ${error}`}</Empty>
      ) : events === undefined ? null : (
        <Empty testId="product-critic-no-review">No review written yet</Empty>
      )}
    </div>
  )
}

interface IdeasPanelProps extends AgentPanelProps {
  /** The chat's events: the advisor's own runs of the skill are in them. */
  chat: readonly AgentEvent[]
  /** The Session's turn is running. */
  busy: boolean
}

/**
 * The Idea generator button's panel: the last idea generator's task, state and last answer — an idea generator
 * Subagent, or the run of the skill in the chat (ideasSkillRunOf), whichever started later; a run with no start time
 * only when neither has one.
 */
export function IdeasPanel({ projectId, agents, root, session, chat, busy }: IdeasPanelProps) {
  const subagent = latestAgent(agents, isIdeaGenerator)
  const run = ideasSkillRunOf(chat, busy)
  const inChat = run !== undefined && (subagent === undefined || (run.startedAt ?? Number.NEGATIVE_INFINITY) >= (subagent.startedAt ?? Number.NEGATIVE_INFINITY))
  const generator = inChat ? undefined : subagent
  const read = useAgentEvents(root, session, generator)
  if (inChat) {
    return (
      <div className="w-product__rail-body" data-testid="product-ideas">
        <AgentLine agent={run} />
        {run.answer !== undefined ? (
          <div className="w-product__rail-text" data-testid="product-ideas-answer">
            <Markdown text={run.answer} projectId={projectId} breaks />
          </div>
        ) : (
          <Empty testId="product-ideas-no-answer">No ideas written yet</Empty>
        )}
      </div>
    )
  }
  if (generator === undefined) return <Empty testId="product-ideas-empty">No idea generator in this Session yet</Empty>
  const { events, error } = read
  const answer = events === undefined ? undefined : lastAnswerOf(events)
  return (
    <div className="w-product__rail-body" data-testid="product-ideas">
      <AgentLine agent={generator} />
      {answer !== undefined ? (
        <div className="w-product__rail-text" data-testid="product-ideas-answer">
          <Markdown text={answer} projectId={projectId} breaks />
        </div>
      ) : error !== undefined ? (
        <Empty testId="product-ideas-error">{`Could not read the idea generator’s transcript: ${error}`}</Empty>
      ) : events === undefined ? null : (
        <Empty testId="product-ideas-no-answer">No ideas written yet</Empty>
      )}
    </div>
  )
}

/** The Drafts button's panel: the advisor's drafts this chat wrote, the last written first; a click shows one. */
export function DraftsPanel({ projectId, drafts }: { projectId: string; drafts: readonly ProductDraft[] }) {
  const [shown, setShown] = useState<string | null>(null)
  if (drafts.length === 0) return <Empty testId="product-drafts-empty">No drafts in this chat yet</Empty>
  return (
    <ul className="w-product__agents-list" data-testid="product-drafts-list">
      {drafts.map((draft) => {
        const open = shown === draft.path
        return (
          <li key={draft.path} className="w-product__agent" data-testid="product-draft">
            <button type="button" className="w-hover-block w-hover-block--flush w-product__draft-button" aria-expanded={open} title={draft.path} onClick={() => setShown(open ? null : draft.path)}>
              <span className="w-product__agent-name w-mono">{draft.file}</span>
              <span className="w-product__agent-state">
                {draft.topic} · {draft.writes === 1 ? 'written once' : `written ${draft.writes} times`}
              </span>
            </button>
            {open ? (
              <div className="w-product__rail-text" data-testid="product-draft-text">
                {draft.text === null ? (
                  <Empty testId="product-draft-no-text">Only edits of this draft are in this chat</Empty>
                ) : (
                  <>
                    {draft.editedSince ? <Empty testId="product-draft-edited">Edited after this text was written</Empty> : null}
                    <Markdown text={draft.text} projectId={projectId} />
                  </>
                )}
              </div>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
