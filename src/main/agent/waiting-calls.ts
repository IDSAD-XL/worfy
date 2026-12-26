// Which tool calls of a Session wait for a person's permission and so have not started (worfy-polish ticket 504), from
// the Session's events: a call whose `permission_request` is open. The quit does not wait for such a call
// (src/main/quit-grace.ts), and after a crash it is no call that may have run (src/main/agent/live-sessions.ts).
//
// The mistake that must not happen is to take a call that has started for one that has not. So a call counts only from its
// first request to the end of it: any end — the "yes", a "no", a cancel — takes it out for good, also when it asks once
// more or has a second request open. A request of a call that runs already (`begun`) never puts it in. A call nobody asked
// about, or whose request names no call, is not here.
import type { AgentEvent } from '../../shared/agent/events'

/** The calls of one Session that wait for their permission. */
export class WaitingCalls {
  /** The call of each open request, by the request's id. */
  private readonly open = new Map<string, string>()
  /** The calls that may have started: a request of theirs ended, or came from the middle of the call. */
  private readonly started = new Set<string>()

  /** Takes in an event of the Session; answers whether the calls that wait may be others now. */
  take(event: AgentEvent): boolean {
    if (event.type === 'permission_request') {
      if (event.toolUseId === null || event.toolUseId === '') return false
      if (event.begun === true) this.started.add(event.toolUseId)
      else this.open.set(event.requestId, event.toolUseId)
      return true
    }
    if (event.type !== 'permission_resolved') return false
    const call = this.open.get(event.requestId)
    if (call === undefined) return false
    this.open.delete(event.requestId)
    this.started.add(call)
    return true
  }

  has(toolUseId: string): boolean {
    return !this.started.has(toolUseId) && [...this.open.values()].includes(toolUseId)
  }

  /** The ids of the calls, in the order they asked. */
  ids(): string[] {
    return [...new Set(this.open.values())].filter((call) => !this.started.has(call))
  }
}
