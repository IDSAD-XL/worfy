// The turns the Sequence view shows (worfy-agent-turn ticket 05), as `claudeHome.agentTurn` answers them (ticket 04):
// the finished model of the turn, read where the transcript index runs, never in this window. A Claude Code Session's
// turn is subscribed to (`claudeHome.watchAgentTurn`, ../push.ts) while a view shows it: main pushes it again as its
// files grow, at most once a second. A Codex Session's turn is asked for once — main reads it from a short
// `codex app-server` only at the person's ask, and never pushes it.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { AgentTurnAnswer } from '../../shared/ipc/claude-home'
import { invoke } from '../ipc'
import { pushedChannel, type PushedResult } from '../push'

/** Which turn of which Session: the one whose person's message came at `at`. */
export interface TurnKey {
  projectRoot: string
  sessionId: string
  at: number
  /** A Codex Session: asked once, not subscribed to. */
  codex: boolean
}

export type TurnRead = { status: 'loading' } | { status: 'failed'; error: string } | { status: 'read'; answer: AgentTurnAnswer }

const LOADING: TurnRead = { status: 'loading' }

const keyOf = ({ projectRoot, sessionId, turn }: { projectRoot: string; sessionId: string; turn: { at: number } | { uuid: string } }): string =>
  `${projectRoot}\n${sessionId}\n${'at' in turn ? turn.at : turn.uuid}`

export const useTurnStore = create<{ byKey: Readonly<Record<string, TurnRead>> }>(() => ({ byKey: {} }))

function take(key: string, result: PushedResult<AgentTurnAnswer>): void {
  const read: TurnRead = result.ok ? { status: 'read', answer: result.value } : { status: 'failed', error: result.error }
  useTurnStore.setState(({ byKey }) => ({ byKey: { ...byKey, [key]: read } }))
}

const pushed = pushedChannel(
  { watch: 'claudeHome.watchAgentTurn', unwatch: 'claudeHome.unwatchAgentTurn', pushed: 'claudeHome.agentTurnPushed', ask: 'claudeHome.agentTurn' },
  keyOf,
  (input, result, changed) => {
    if (changed || !result.ok) take(keyOf(input), result)
  },
  // Main hears of its files itself: no timer for a key it pushes.
  { polled: () => false },
)

const users = new Map<string, number>()

function open(key: string, input: { projectRoot: string; sessionId: string; turn: { at: number } }, codex: boolean): void {
  const count = users.get(key) ?? 0
  users.set(key, count + 1)
  if (count > 0) return
  if (!codex) {
    pushed.open(input)
    return
  }
  void invoke('claudeHome.agentTurn', input).then((result) => {
    if (users.has(key)) take(key, result)
  })
}

function close(key: string, input: { projectRoot: string; sessionId: string; turn: { at: number } }, codex: boolean): void {
  const count = (users.get(key) ?? 1) - 1
  if (count > 0) {
    users.set(key, count)
    return
  }
  users.delete(key)
  if (!codex) pushed.close(input)
  useTurnStore.setState(({ byKey }) => {
    const rest = { ...byKey }
    delete rest[key]
    return { byKey: rest }
  })
}

/** The turn `turn` names while the caller shows it; null: no turn to read. */
export function useAgentTurn(turn: TurnKey | null): TurnRead {
  const key = turn === null ? null : keyOf({ projectRoot: turn.projectRoot, sessionId: turn.sessionId, turn: { at: turn.at } })
  const projectRoot = turn?.projectRoot
  const sessionId = turn?.sessionId
  const at = turn?.at
  const codex = turn?.codex ?? false
  useEffect(() => {
    if (key === null || projectRoot === undefined || sessionId === undefined || at === undefined) return
    const input = { projectRoot, sessionId, turn: { at } }
    open(key, input, codex)
    return () => close(key, input, codex)
  }, [key, projectRoot, sessionId, at, codex])
  return useTurnStore((store) => (key === null ? LOADING : (store.byKey[key] ?? LOADING)))
}
