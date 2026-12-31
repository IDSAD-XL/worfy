// Which Sessions a client over a Link hears (`agent.follow`, worfy-mobile ticket 18). A phone shows one chat, and without
// this it gets every event of every live Session, the output of tools with it. A client that never asked hears them all, as
// before: an older worfy at the other end, and a window of this Machine, which cannot ask.
//
// What a client follows is kept by its object, and the link makes a new one for each connection and at each change of the
// access level (LinkPeer, src/main/link/ipc-adapter.ts). So it ends with them, and the next client starts by hearing all.
// A connection that goes on after a short drop keeps its client, and what it follows.
import type { AgentEvent } from '../../shared/agent/events'

/** What a client asked for: the ids it named, with the later ones of the same Sessions, and whether tools come cut (brief.ts). */
interface Follow {
  readonly sessions: Set<string>
  readonly brief: boolean
}

const follows = new WeakMap<object, Follow>()

/** From now on `client` hears the Sessions `sessions` alone; in place of what it followed before. */
export function followSessions(client: object, sessions: readonly string[], brief: boolean): void {
  follows.set(client, { sessions: new Set(sessions), brief })
}

/** Whom a text being written is counted for (LinkedBlocks, client-events.ts): another one at each call, so it starts anew. */
export function listenerOf(client: object): object {
  return follows.get(client) ?? client
}

/** The requests that wait for the person, and what became of them: a client hears them of every Session, and whole. */
const ASKS: ReadonlySet<AgentEvent['type']> = new Set(['permission_request', 'question_request', 'permission_resolved', 'question_resolved'])

/**
 * How `client` takes `event` of the Session `sessionId`: `whole`, `brief`, or `none` when it does not hear it. `under`: the
 * live Session an id names, by an id it had before too (sessionUnder, client-events.ts); undefined when none does.
 */
export function hears(client: object, sessionId: string, event: AgentEvent, under: (id: string) => object | undefined): 'whole' | 'brief' | 'none' {
  const follow = follows.get(client)
  if (follow === undefined || ASKS.has(event.type)) return 'whole'
  if (!follow.sessions.has(sessionId)) {
    const session = under(sessionId)
    if (session === undefined || ![...follow.sessions].some((id) => under(id) === session)) return 'none'
    // The Session has another id than the one named. Kept: once it closes, only its last id finds it again.
    follow.sessions.add(sessionId)
  }
  return follow.brief ? 'brief' : 'whole'
}
