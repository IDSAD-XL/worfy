import type { HistorySession } from '../../shared/ipc/claude-home'
import { isProductSessionNode } from '../../shared/ipc/sessions'
import type { LayoutNode } from '../../shared/layout/types'
import { activeCodexSessions } from '../claude-home/session-nodes'
import type { OpenedSession } from './navigation'
import { pickerSessions, type PickerInput } from './session-picker'

// The rows of the group «Finished» in the sidebar's section Sessions (shell/sidebar/SessionsSection.tsx draws it with
// FinishedSessions.tsx, worfy-polish ticket 553): the Sessions of the open Project that have a Node on the Canvas and no
// process, chosen as the Session picker chooses its last part (session-picker.ts), the one that wrote last first. A
// Codex thread that changed a moment ago may still run in its terminal (activeCodexSessions): it is not finished yet.
//
// A row says why the automatic archive leaves its Session on the Canvas (src/main/layout/archive.ts): the Node is kept
// or pinned, its Session is a Product Session, or a restart of worfy cut it off. The first two hold a person's Archive
// too (archiveFromScreen), so its button is inactive and says what to do.

/** The word a row says for a Session the automatic archive leaves. */
export type StaysBecause = 'kept' | 'pinned' | 'Product Session' | 'interrupted'

/** What each word means, for the tooltip of the row. */
export const STAYS_BECAUSE: Readonly<Record<StaysBecause, string>> = {
  kept: 'Kept on the Canvas: worfy does not archive it by itself',
  pinned: 'Pinned to the screen: worfy does not archive it by itself',
  'Product Session': 'worfy never archives a Product Session by itself',
  interrupted: 'Cut off by a restart of worfy: it waits for Continue, and worfy does not archive it by itself',
}

export interface FinishedSession {
  nodeId: string
  sessionId: string
  title: string
  /** What a click opens (navigation.ts, nodeSession). */
  opens: OpenedSession
  /** When the Session wrote its last record, in ms; null when nothing tells it. */
  lastAt: number | null
  /** Why the automatic archive leaves it; null when it takes it in its time. */
  stays: StaysBecause | null
  /** Why a person cannot archive it either; null when they can. */
  blocked: string | null
}

export interface FinishedInput extends PickerInput {
  history: readonly HistorySession[]
  now: number
}

function staysBecause(node: LayoutNode, interrupted: boolean): StaysBecause | null {
  if (node.keep === true) return 'kept'
  if (node.pinned) return 'pinned'
  if (isProductSessionNode(node)) return 'Product Session'
  return interrupted ? 'interrupted' : null
}

const BLOCKED: Readonly<Partial<Record<StaysBecause, string>>> = {
  kept: 'Kept on the Canvas: press Kept on its Node to let it go first',
  pinned: 'Pinned to the screen: unpin its Node first',
}

/** The time of the last record, else of the last write of the file; null for a Session without a transcript. */
function lastRecord(session: HistorySession | undefined): number | null {
  if (session === undefined) return null
  const at = session.lastAt === undefined ? Number.NaN : Date.parse(session.lastAt)
  return Number.isFinite(at) ? at : session.modifiedAt
}

/** The finished Sessions, the latest first; those nothing tells the time of come last. None before the live Sessions are read: any of them may run. */
export function finishedSessions({ now, ...input }: FinishedInput): FinishedSession[] {
  if (input.live === undefined) return []
  const nodes = new Map(input.nodes.map((node) => [node.id, node]))
  const history = new Map(input.history.map((session) => [session.sessionId, session]))
  const active = new Set(activeCodexSessions(input.history, now).map((session) => session.sessionId))
  const rows = pickerSessions(input).flatMap(({ nodeId, orchestrator, running, title, opens }): FinishedSession[] => {
    const node = nodes.get(nodeId)
    const sessionId = opens.external?.sessionId
    if (orchestrator || running || node === undefined || sessionId === undefined || active.has(sessionId)) return []
    const stays = staysBecause(node, input.sessionNodes[nodeId]?.restart !== undefined)
    return [{ nodeId, sessionId, title, opens, lastAt: lastRecord(history.get(sessionId)), stays, blocked: (stays !== null ? BLOCKED[stays] : undefined) ?? null }]
  })
  return rows.sort((a, b) => (b.lastAt ?? Number.NEGATIVE_INFINITY) - (a.lastAt ?? Number.NEGATIVE_INFINITY) || 0)
}

/** «just now», «5 min ago», «3 h ago», «1 day ago», «3 days ago»; «time unknown» without a time. */
export function lastRecordText(at: number | null, now: number): string {
  if (at === null) return 'time unknown'
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}
