// The titles of the Sessions in the Asks (worfy-mobile ticket 02). The Node of a Session worfy runs keeps no name: the
// Canvas shows the title from its history, which the Claude home registry and the list of the Codex threads hold. A build
// of the hub waits for neither: it takes the last title known, and a look goes on beside it. A look comes with a build, at
// most once per `againMs` for a Session, and once more without one: Claude Code writes its title a moment after the first
// message, and Codex lists a thread after its first turn began. Only a new title tells the hub, so a look starts no loop.
import { CODEX_SESSIONS_POLL_MS } from '../../shared/ipc/claude-home'
import type { ClaudeHomeRegistry } from '../claude-home/registry'
import type { CodexSessions } from '../vendors/codex/sessions-on-canvas'

/** A Session as its Vendor keeps it: what its Node saves of it. */
export interface SavedSession {
  vendor: string
  id: string
}

/** The whole title of a Session of the Project at `root`; null without one. */
export type ReadSessionTitle = (root: string, session: SavedSession) => Promise<string | null>

/** How long after a look at a transcript of Claude Code the next may come: its own title is there within seconds of the first message. */
const CLAUDE_AGAIN_MS = 10_000

/** How long after a look at a Session of `vendor` the next may come; Codex is asked for a list no more often than for the Canvas. */
export const titleAgainMs = (vendor: string): number => (vendor === 'claude' ? CLAUDE_AGAIN_MS : CODEX_SESSIONS_POLL_MS)

/** The titles the Canvas shows: of the transcripts the lists have read (HistoryCache), and of the last list Codex gave. */
export function historyTitles(claude: Pick<ClaudeHomeRegistry, 'title'>, codex: Pick<CodexSessions, 'settled'>): ReadSessionTitle {
  return async (root, { vendor, id }) => {
    if (vendor === 'claude') return claude.title({ path: root, local: true }, id)
    if (vendor === 'codex') return (await codex.settled(root)).find((session) => session.id === id)?.title ?? null
    return null
  }
}

export interface SessionTitlesOptions {
  /** The title of a Session of the Project; null without one. */
  read: (projectId: string, session: SavedSession) => Promise<string | null>
  againMs: (vendor: string) => number
  /** Called with the Project of a Session whose title is another one now. */
  changed: (projectId: string) => void
  log: (message: string, error: unknown) => void
}

interface Kept {
  projectId: string
  /** The live Session whose Ask asked last. */
  sessionId: string
  session: SavedSession
  /** The last title found; null before the first. */
  title: string | null
  /** When the last look began, by performance.now(). */
  at: number
  looking: boolean
  /** Whether the look that comes without a build was planned. */
  followed: boolean
  timer?: ReturnType<typeof setTimeout>
}

/** The last title of each Session with an Ask, by its Project, Vendor and saved id. */
export class SessionTitles {
  private readonly kept = new Map<string, Kept>()

  constructor(private readonly options: SessionTitlesOptions) {}

  /** The last title known of `session`, at once; null before one is found. A look starts beside it when the last is old. */
  of(projectId: string, sessionId: string, session: SavedSession): string | null {
    const key = JSON.stringify([projectId, session.vendor, session.id])
    let kept = this.kept.get(key)
    if (kept === undefined) {
      kept = { projectId, sessionId, session, title: null, at: Number.NEGATIVE_INFINITY, looking: false, followed: false }
      this.kept.set(key, kept)
    }
    kept.sessionId = sessionId
    if (!kept.looking && performance.now() - kept.at >= this.options.againMs(session.vendor)) void this.look(key, kept)
    return kept.title
  }

  /** Drops the titles of the Project's Sessions that are not among `sessions` any more. */
  keep(projectId: string, sessions: ReadonlySet<string>): void {
    for (const [key, kept] of this.kept) {
      if (kept.projectId !== projectId || sessions.has(kept.sessionId)) continue
      clearTimeout(kept.timer)
      this.kept.delete(key)
    }
  }

  clear(): void {
    for (const kept of this.kept.values()) clearTimeout(kept.timer)
    this.kept.clear()
  }

  /** Reads the title once. An error leaves the title as it was. */
  private async look(key: string, kept: Kept): Promise<void> {
    const { projectId, session } = kept
    clearTimeout(kept.timer)
    kept.looking = true
    kept.at = performance.now()
    let title: string | null = null
    try {
      title = await this.options.read(projectId, session)
    } catch (error) {
      this.options.log(`[asks] the title of a Session of ${projectId} could not be read`, error)
    }
    kept.looking = false
    // Dropped meanwhile: nobody asks for it.
    if (this.kept.get(key) !== kept) return
    if (!kept.followed) {
      kept.followed = true
      kept.timer = setTimeout(() => void this.look(key, kept), this.options.againMs(session.vendor))
      kept.timer.unref?.()
    }
    if (title === null || title === kept.title) return
    kept.title = title
    this.options.changed(projectId)
  }
}
