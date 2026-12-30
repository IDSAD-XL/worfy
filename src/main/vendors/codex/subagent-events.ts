// What Codex says of the Subagents of a thread, as worfy's `subagent` events: subagentEvents reads one item of the
// parent thread, for the history (history.ts, worfy-multi-vendor ticket 40) and for a live turn alike; LiveSubagents follows
// the Subagents of a live Session (items.ts, worfy-polish ticket 601).
import type { AgentEvent } from '../../../shared/agent/events'
import type { ServerNotification } from './protocol/ts/ServerNotification'
import type { CollabAgentStatus } from './protocol/ts/v2/CollabAgentStatus'
import type { CollabAgentTool } from './protocol/ts/v2/CollabAgentTool'
import type { ThreadItem } from './protocol/ts/v2/ThreadItem'
import type { TurnStatus } from './protocol/ts/v2/TurnStatus'

export type SubagentEvent = Extract<AgentEvent, { type: 'subagent' }>

/**
 * How long a Subagent at work may give no sign before worfy gives it up: in a live Session (session.ts) and in the tree of the
 * Canvas (subagents.ts). Longer than Autopilot waits for a quiet background task (BACKGROUND_STALL_MS): its own rule, which
 * tells the person, comes first.
 */
export const SUBAGENT_SILENT_MS = 90 * 60_000

/** The name the model gave a Subagent: the last part of its agent path (`/root/impl_40` → `impl_40`). */
const agentName = (path: string): string | null => path.split('/').filter((part) => part !== '').at(-1) ?? null

/** How a Subagent's state ends, in the words of a task-notification (`completed`, `failed`, `stopped`); null while it works. */
const ENDED_AS: Readonly<Record<CollabAgentStatus, string | null>> = {
  pendingInit: null,
  running: null,
  completed: 'completed',
  shutdown: 'completed',
  errored: 'failed',
  notFound: 'failed',
  interrupted: 'stopped',
}

/** The collab tools that set a Subagent working again (send_message, followup_task…). */
const RESUMING_TOOLS: ReadonlySet<CollabAgentTool> = new Set(['sendMessage', 'followupTask', 'sendInput', 'resumeAgent'])

export const subagentEvent = (phase: SubagentEvent['phase'], taskId: string, toolUseId: string, fields: Partial<Pick<SubagentEvent, 'description' | 'status' | 'summary' | 'result'>> = {}): SubagentEvent => ({
  type: 'subagent',
  phase,
  taskId,
  toolUseId,
  description: fields.description ?? null,
  subagentType: null,
  status: fields.status ?? null,
  summary: fields.summary ?? null,
  ...(fields.result === undefined ? {} : { result: fields.result }),
})

/**
 * What an item of a parent thread says of its Subagents (worfy-multi-vendor ticket 40), as the
 * `subagent` events a Claude transcript gives for its agents: `started` when one is spawned or set
 * working again (send_message, followup_task), `finished` when it ends, each at its own time. A
 * `subAgentActivity` names the agent by the last part of its path; a `wait` or `closeAgent` gives the
 * states the Subagents ended in, with their answers. A spawn that failed is a start and a failed end,
 * with the state's message as the reason; one that names no thread stands for its Subagent by the
 * call's id, so the attempt still shows. Null for an item of another type.
 */
export function subagentEvents(item: ThreadItem): { at: number | null | undefined; event: SubagentEvent }[] | null {
  if (item.type === 'subAgentActivity') {
    const description = agentName(item.agentPath)
    const ended = item.kind === 'completed' ? 'completed' : item.kind === 'interrupted' ? 'stopped' : null
    const event = ended === null ? subagentEvent('started', item.agentThreadId, item.id, { description }) : subagentEvent('finished', item.agentThreadId, item.id, { description, status: ended })
    return [{ at: item.startedAtMs, event }]
  }
  if (item.type !== 'collabAgentToolCall') return null
  const started = item.startedAtMs
  const done = item.completedAtMs ?? item.startedAtMs
  if (item.status === 'failed') {
    if (item.tool !== 'spawnAgent') return []
    const agents = item.receiverThreadIds.length > 0 ? item.receiverThreadIds : [item.id]
    return agents.flatMap((agent) => [
      { at: started, event: subagentEvent('started', agent, item.id) },
      { at: done, event: subagentEvent('finished', agent, item.id, { status: 'failed', summary: item.agentsStates[agent]?.message ?? null }) },
    ])
  }
  if (item.tool === 'spawnAgent' || RESUMING_TOOLS.has(item.tool)) return item.receiverThreadIds.map((agent) => ({ at: started, event: subagentEvent('started', agent, item.id) }))
  if (item.tool === 'interruptAgent') return item.receiverThreadIds.map((agent) => ({ at: done, event: subagentEvent('finished', agent, item.id, { status: 'stopped' }) }))
  if (item.tool !== 'wait' && item.tool !== 'closeAgent') return []
  return Object.entries(item.agentsStates).flatMap(([agent, state]) => {
    const status = state === undefined ? null : ENDED_AS[state.status]
    return status === null || state === undefined ? [] : [{ at: done, event: subagentEvent('finished', agent, item.id, { status, result: state.message }) }]
  })
}

/** How a Subagent ended whose own turn did, in the words of ENDED_AS; a status worfy does not know ends it too. */
const ENDED_WITH: Readonly<Partial<Record<TurnStatus, string>>> = { interrupted: 'stopped', failed: 'failed' }

/** How often a Subagent in the background gives a sign of life at most: Autopilot counts them (ADR-0029), nothing shows them. */
const ALIVE_MS = 60_000

interface LiveSubagent {
  description: string | null
  over: boolean
  /** The Session's turn ended and it works on: a background task of the Session. */
  background: boolean
  aliveAt: number
}

/**
 * The Subagents of a live Session (worfy-polish ticket 601): `started` and `finished` once each, in the form Claude Code's
 * have. A Subagent is one an item of the Session's own thread names; what starts and ends it is that item or the turn of
 * its own thread, whichever Codex sends first. The children Codex starts by itself and a Subagent's own Subagents are
 * named by no such item, so they give nothing here, as in the history.
 *
 * `toolUseId` is the thread's id, which its steps carry as `parentToolUseId`.
 *
 * While the Session's turn runs, that turn is what Autopilot, an Update and a Close wait for. At its end a Subagent
 * whose own turn runs becomes a background task (`task_activity`), and any other ends with it, as do all with an interrupted
 * turn: an end Codex never sent holds nobody. One in the background ends with its own turn or thread, or by endAll.
 */
export class LiveSubagents {
  private readonly known = new Map<string, LiveSubagent>()
  /** The turn that runs now of each thread that is not the Session's own. */
  private readonly turns = new Map<string, string>()
  /** How each such thread ended last, by its turn or by an item, also before the Session's thread named it. */
  private readonly ends = new Map<string, string | null>()
  private inTurn = false
  /** The activity items told: Codex sends each when it starts and when it completes. */
  private readonly activities = new Set<string>()

  /** Whether one works on after the Session's turn. */
  get outlive(): boolean {
    return [...this.known.values()].some(({ over, background }) => !over && background)
  }

  turnStarted(): void {
    this.inTurn = true
  }

  /** The Session's turn ended: comes before its `result`, so whoever reads that knows what works on. */
  turnEnded(interrupted: boolean): AgentEvent[] {
    this.inTurn = false
    return [...this.known].flatMap(([id, agent]): AgentEvent[] => {
      if (agent.over) return []
      if (interrupted) return this.finish(id, 'stopped')
      // One that ended and was only told something since (send_message) has ended as it did.
      if (!this.turns.has(id)) return this.finish(id, this.ends.get(id) ?? 'stopped')
      if (agent.background) return []
      agent.background = true
      agent.aliveAt = Date.now()
      return [{ type: 'task_activity', taskId: id, backgrounded: true }]
    })
  }

  /** Ends those that work on after the Session's turn: they gave no sign of life for too long (session.ts). */
  endAll(): AgentEvent[] {
    return [...this.known].flatMap(([id, { background }]) => (background ? this.finish(id, 'stopped') : []))
  }

  /** What an item of the Session's own thread says of its Subagents. */
  item(item: ThreadItem): AgentEvent[] {
    if (item.type === 'subAgentActivity') {
      const activity = `${item.kind} ${item.id}`
      if (this.activities.has(activity)) return []
      this.activities.add(activity)
    }
    return (subagentEvents(item) ?? []).flatMap(({ event }) =>
      event.phase === 'started' ? this.start(event.taskId, event.description) : this.finish(event.taskId, event.status, event.summary, event.result),
    )
  }

  /** A notification of the thread `id`, not the Session's own. */
  own(id: string, notification: ServerNotification): AgentEvent[] {
    switch (notification.method) {
      case 'turn/started':
        this.turns.set(id, notification.params.turn.id)
        // Set working again after its end (followup_task).
        if (this.known.get(id)?.over === true) return this.start(id, null)
        break
      case 'turn/completed': {
        const { turn } = notification.params
        if ((this.turns.get(id) ?? turn.id) !== turn.id) break
        this.turns.delete(id)
        const status = ENDED_WITH[turn.status] ?? 'completed'
        this.ends.set(id, status)
        return this.finish(id, status)
      }
      case 'thread/closed':
        this.turns.delete(id)
        return this.finish(id, 'stopped')
      case 'thread/status/changed': {
        const { type } = notification.params.status
        // Idle comes before the first turn too, and right before a `turn/completed`, which says how the turn ended. Should
        // the Session's turn end between the two, it is taken for one that completed.
        if (type !== 'active' && this.turns.delete(id)) this.ends.set(id, 'completed')
        if (type === 'systemError') return this.finish(id, 'failed')
        if (type === 'notLoaded') return this.finish(id, 'stopped')
        break
      }
      default:
        break
    }
    const agent = this.known.get(id)
    if (agent === undefined || agent.over || !agent.background || Date.now() - agent.aliveAt < ALIVE_MS) return []
    agent.aliveAt = Date.now()
    return [{ type: 'task_activity', taskId: id, backgrounded: true }]
  }

  private start(id: string, description: string | null): AgentEvent[] {
    const agent = this.known.get(id)
    // Told already, but for a name that came after the start (spawn_agent names none).
    if (agent !== undefined && !agent.over && (description === null || agent.description !== null)) return []
    const named = description ?? agent?.description ?? null
    const background = agent?.over === false ? agent.background : !this.inTurn
    this.known.set(id, { description: named, over: false, background, aliveAt: Date.now() })
    return [{ ...subagentEvent('started', id, id, { description: named }), taskType: 'local_agent', ...(background ? { isBackgrounded: true } : {}) }]
  }

  private finish(id: string, status: string | null, summary: string | null = null, result?: string | null): AgentEvent[] {
    const agent = this.known.get(id)
    if (agent === undefined || agent.over) return []
    // A turn it never ended is over too: it does not make the next start one that works.
    this.turns.delete(id)
    this.ends.set(id, status)
    agent.over = true
    agent.background = false
    return [subagentEvent('finished', id, id, { description: agent.description, status, summary, ...(result === undefined ? {} : { result }) })]
  }
}
