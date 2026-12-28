// The turns the Sequence view shows (worfy-agent-turn ticket 05), as `claudeHome.agentTurn` answers them (ticket 04):
// the finished model of the turn, read where the transcript index runs, never in this window. A Claude Code Session's
// turn is subscribed to (`claudeHome.watchAgentTurn`, ../push.ts) while a view shows it: main pushes it again as its
// files grow, at most once a second. A Codex Session's turn main reads from a short `codex app-server`, only when a window
// asks, and never pushes it: it is asked for when it opens, and again while it is open and the Project's history says the
// thread changed — the last turn, or one main did not find yet (../claude-home/reread.ts, worfy-polish ticket 529).
import { useEffect } from 'react'
import { create } from 'zustand'
import type { AgentTurnAnswer } from '../../shared/ipc/claude-home'
import { rereadRule, type RereadRule } from '../claude-home/reread'
import { recordedAt, useClaudeHome, vendorModifiedAt } from '../claude-home/useClaudeHome'
import { invoke } from '../ipc'
import { pushedChannel, type PushedResult } from '../push'

/** Which turn of which Session: the one whose person's message came at `at`. */
export interface TurnKey {
  projectRoot: string
  sessionId: string
  at: number
  /** A Codex Session: asked for, not subscribed to. */
  codex: boolean
}

type TurnInput = { projectRoot: string; sessionId: string; turn: { at: number } }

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
interface CodexTurn {
  input: TurnInput
  rule: RereadRule
  asking: boolean
  /** What the history said while main was asked. */
  waiting?: { modifiedAt: number; last: boolean } | undefined
}
/** The open turns of Codex Sessions. A turn opened anew is another object. */
const codexTurns = new Map<string, CodexTurn>()

function ask(key: string, turn: CodexTurn): void {
  turn.asking = true
  turn.rule.reads()
  void invoke('claudeHome.agentTurn', turn.input).then((result) => {
    if (codexTurns.get(key) !== turn) return
    turn.asking = false
    const shown = useTurnStore.getState().byKey[key]?.status === 'read'
    if (!result.ok) turn.rule.failed(shown)
    // A turn on screen stays when it could not be read again.
    if (!result.ok && shown) console.error(`claudeHome.agentTurn ${turn.input.sessionId} (again) failed:`, result.error)
    else take(key, result)
    const { waiting } = turn
    turn.waiting = undefined
    if (waiting !== undefined) recorded(key, waiting.modifiedAt, waiting.last)
  })
}

/** The Project's history gives the thread `modifiedAt`; `last`: the turn is the last one, which may go on. */
function recorded(key: string, modifiedAt: number, last: boolean): void {
  const turn = codexTurns.get(key)
  if (turn === undefined) return
  if (turn.asking) {
    turn.waiting = { modifiedAt, last }
    return
  }
  const read = useTurnStore.getState().byKey[key]
  const got = read?.status !== 'read' ? 'failed' : read.answer.found ? 'found' : 'missing'
  if ((got !== 'found' || last) && turn.rule.due(modifiedAt, got)) ask(key, turn)
}

function open(key: string, input: TurnInput, codex: boolean): void {
  const count = users.get(key) ?? 0
  users.set(key, count + 1)
  if (count > 0) return
  if (!codex) {
    pushed.open(input)
    return
  }
  const turn: CodexTurn = { input, rule: rereadRule(recordedAt(input.projectRoot, input.sessionId)), asking: false }
  codexTurns.set(key, turn)
  ask(key, turn)
}

function close(key: string, input: TurnInput, codex: boolean): void {
  const count = (users.get(key) ?? 1) - 1
  if (count > 0) {
    users.set(key, count)
    return
  }
  users.delete(key)
  codexTurns.delete(key)
  if (!codex) pushed.close(input)
  useTurnStore.setState(({ byKey }) => {
    const rest = { ...byKey }
    delete rest[key]
    return { byKey: rest }
  })
}

/** The turn `turn` names while the caller shows it; null: no turn to read. `last`: no later turn is known. */
export function useAgentTurn(turn: TurnKey | null, last: boolean): TurnRead {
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
  const { history } = useClaudeHome(codex ? projectRoot : undefined)
  const modifiedAt = codex && sessionId !== undefined ? vendorModifiedAt(history, sessionId) : undefined
  // Each list of the history, also one that names no news: a read that failed is tried again then.
  useEffect(() => {
    if (key !== null && modifiedAt !== undefined) recorded(key, modifiedAt, last)
  }, [key, modifiedAt, last, history])
  return useTurnStore((store) => (key === null ? LOADING : (store.byKey[key] ?? LOADING)))
}
