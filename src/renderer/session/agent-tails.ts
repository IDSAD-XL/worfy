// The end of the transcripts of a Product Session's agents, as its agents list (ProductAgentsList.tsx) and its panels
// (ProductRailPanels.tsx) read them while they are open: 2 MB each. One read of an agent at a time; a transcript that has
// not grown since the last read is not read again (main answers `unchanged` by its size alone); a read still under way
// when the list closes, or an agent's state changes, is canceled in main (worfy-perf ticket 05).
import { useEffect, useEffectEvent, useRef } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import type { SubagentInfo } from '../../shared/transcript/subagents'
import type { TranscriptEnd } from '../../shared/ipc/claude-home'
import { invoke } from '../ipc'

/** The end of an agent's transcript that is read: a review and an answer both come at its end. */
export const TAIL_BYTES = 2 * 1024 * 1024
/** How often the transcript of a running agent is looked at while the list is open. */
export const TAIL_READ_MS = 5_000

/** An agent by its id, with its state: a change of it has the transcript read once more. */
export type TailAgent = readonly [agentId: string, status: SubagentInfo['status']]

/** The answer of a read that was not canceled: new events, or why there are none. */
type TailResult = { ok: true; events: readonly AgentEvent[] } | { ok: false; error: string }

let reads = 0
/** Names a read for its cancel: the windows on one Linked machine are one client there. */
const readId = (): string => `${Math.random().toString(36).slice(2)}-${++reads}`

/**
 * Reads the ends of the transcripts of `agents` now, once more when the state of one changes, and every TAIL_READ_MS
 * while it runs. `onResult` gets what a read found new, and each failure.
 */
export function useAgentTails(root: string | undefined, session: string | null, agents: readonly TailAgent[], onResult: (agentId: string, result: TailResult) => void): void {
  const result = useEffectEvent(onResult)
  /** Where each transcript ended at its last read. */
  const ends = useRef(new Map<string, TranscriptEnd>())
  // The agents and their states, as one value: the same ones in the same states are read no sooner.
  const key = JSON.stringify(agents)
  useEffect(() => {
    const entries = JSON.parse(key) as TailAgent[]
    const fileOf = (agentId: string): string => JSON.stringify([root, session, agentId])
    // An agent that is asked about no more may come back when nothing of it is kept: it is read whole then.
    const asked = new Set(entries.map(([agentId]) => fileOf(agentId)))
    for (const file of ends.current.keys()) if (!asked.has(file)) ends.current.delete(file)
    if (root === undefined || session === null || entries.length === 0) return
    /** The reads under way, by agent: the name of each. */
    const reading = new Map<string, string>()
    const failed = new Set<string>()
    const read = (agentId: string): void => {
      if (reading.has(agentId)) return
      const file = fileOf(agentId)
      const id = readId()
      reading.set(agentId, id)
      const known = ends.current.get(file)
      void invoke('claudeHome.subagentTranscript', { projectRoot: root, sessionId: session, agentId, back: { bytes: TAIL_BYTES }, read: id, ...(known === undefined ? {} : { known }) }).then((answer) => {
        // Canceled.
        if (reading.get(agentId) !== id) return
        reading.delete(agentId)
        if (!answer.ok) {
          // Once per opening: a running agent is read again and again.
          if (!failed.has(agentId)) console.error(`claudeHome.subagentTranscript ${session}/${agentId} failed:`, answer.error)
          failed.add(agentId)
          result(agentId, { ok: false, error: answer.error })
          return
        }
        if (answer.value.unchanged === true) return
        if (answer.value.end !== undefined) ends.current.set(file, answer.value.end)
        // No file for a moment: the list is empty now, so the same file is read whole when it is back.
        else ends.current.delete(file)
        result(agentId, { ok: true, events: answer.value.events })
      })
    }
    for (const [agentId] of entries) read(agentId)
    const running = entries.flatMap(([agentId, status]) => (status === 'running' ? [agentId] : []))
    const timer = running.length > 0 ? setInterval(() => running.forEach(read), TAIL_READ_MS) : undefined
    return () => {
      if (timer !== undefined) clearInterval(timer)
      const canceled = [...reading.values()]
      reading.clear()
      for (const id of canceled) void invoke('claudeHome.cancelTranscript', { read: id })
    }
  }, [root, session, key])
}
