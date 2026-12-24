// Where a Session was started: one rule for the rows of History (HistoryPopover.tsx, worfy-week ticket 12) and the
// read-only view of a Session (ExternalSessionPanel.tsx, worfy-polish ticket 375).
//
// «worfy» for a Session worfy runs or has a Node of — the sidebar's rule (claude-home/session-nodes.ts, sessionRow) —
// else «desktop» or «terminal» by its `entrypoint`. `sdk-cli` is `claude -p` in a terminal. A finished `sdk-ts` Session
// no Node names any more — an earlier conversation of the Orchestrator, a Session whose Node was removed — is «worfy»
// too: worfy keeps no list of the Sessions it ran, and it is the program on the Agent SDK for TypeScript that writes
// transcripts into its Projects. Not so for one with a read-only Node: worfy found it running as someone else's. A live
// one follows the sidebar: worfy knows every Session it runs now, so an unknown live `sdk-ts` is not its. Such a
// transcript says only who began it, so the place is its read-only Node's, which kept what the live process said, else
// the live process's own. A transcript that records no `entrypoint` goes by the same two.
//
// A Codex thread is «worfy» or «terminal» by where Codex says it was started.
import { useEffect, useMemo } from 'react'
import type { HistorySession, LiveSession } from '../../shared/ipc/claude-home'
import type { LayoutNode } from '../../shared/layout/types'
import { useOrchestratorViews } from '../canvas/nodes/orchestrator-view'
import { externalSource, isCodexSession, readSessionNodeData, SESSION_KIND, worfySessionIds, worfySessions, type SessionNodeData, type SessionRow } from '../claude-home/session-nodes'
import { ensureProject, useSessionNodeViews } from './node-sessions'

/** The Sessions worfy and others run, as the Layout and main's views know them. */
export interface KnownSessions {
  /** Ids worfy runs, or has a Node of its own for. */
  worfy: ReadonlySet<string>
  /** Named by a read-only Session Node — worfy found them running as someone else's — and where the Node says they were started. */
  external: ReadonlyMap<string, SessionNodeData['source']>
  /** Named by a live process of the registry, and the place that process is of. */
  live: ReadonlyMap<string, SessionNodeData['source']>
}

export function useKnownSessions(projectId: string, nodes: readonly LayoutNode[] | undefined, history: readonly HistorySession[], live: readonly LiveSession[] | undefined): KnownSessions {
  const orchestrators = useOrchestratorViews()
  const sessionNodes = useSessionNodeViews()
  useEffect(() => { ensureProject(projectId) }, [projectId])
  return useMemo(() => {
    const running = worfySessions({ nodes: nodes ?? [], orchestrators: Object.values(orchestrators), sessionNodes: Object.values(sessionNodes), projectId, history })
    const external = new Map<string, SessionNodeData['source']>()
    for (const node of nodes ?? []) {
      const data = node.kind === SESSION_KIND ? readSessionNodeData(node.data) : null
      if (data !== null) external.set(data.sessionId, data.source)
    }
    return { worfy: worfySessionIds(nodes ?? [], [...running.keys()]), external, live: new Map((live ?? []).map((session) => [session.sessionId, externalSource(session.entrypoint)])) }
  }, [nodes, orchestrators, sessionNodes, projectId, history, live])
}

/** Where a Session was started, by the rule at the head of the file. */
export function sessionSource(session: Pick<HistorySession, 'sessionId' | 'entrypoint' | 'vendor' | 'origin'>, known: KnownSessions): SessionRow['source'] {
  if (known.worfy.has(session.sessionId)) return 'worfy'
  if (isCodexSession(session)) return session.origin === 'worfy' ? 'worfy' : 'terminal'
  if (session.entrypoint !== undefined && session.entrypoint !== 'sdk-ts') return externalSource(session.entrypoint)
  return known.external.get(session.sessionId) ?? known.live.get(session.sessionId) ?? (session.entrypoint === 'sdk-ts' ? 'worfy' : 'terminal')
}
