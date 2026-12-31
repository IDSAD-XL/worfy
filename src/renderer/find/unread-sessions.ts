// The Sessions on the Canvas whose whole text the window does not have (worfy-polish ticket 605): those that ended before it
// was opened, or before the last change of Project, and those it has only the newest events of, after a Resume or a reload.
// ⌘F searches what is in the window, so it says how many it left out, and on a press reads their transcripts. Not by itself:
// main reads and parses up to all of each file, and there may be dozens.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import type { SessionLog } from '../../shared/chat/session-log'
import { TRANSCRIPT_WINDOW_BYTES, type HistorySession } from '../../shared/ipc/claude-home'
import { shownOnCanvas } from '../../shared/layout/derived'
import { claudeHomeNow, refreshClaudeHome, useClaudeHome } from '../claude-home/useClaudeHome'
import { invoke, windowMachine } from '../ipc'
import { useSessionLogs, type SessionLogs } from '../session/store'
import { transcriptParts, type FindNode, type FindSources } from './search-index'

/** What a press read of one Session. */
interface Read {
  parts: readonly string[]
  /** When the reading began, and the `lastAt` of the history then: what was written later may be missing. */
  at: number
  lastAt: string | undefined
  /** How many events the window had had of the Session then: a log that lost later ones has a gap after what was read. */
  upTo: number
  /** The same when the reading ended: the events after these are not in what was read. */
  heard: number
}

/** The file names a time a little after the window heard of the same: the records that close a turn. */
const LATE_MS = 10_000

const endOf = (log: SessionLog | undefined): number => (log === undefined ? 0 : log.first + log.events.length)

/** Every text of the transcript, read back from its end; null when a part could not be read, or `isOver` while it was. */
async function wholeText(root: string, sessionId: string, isOver: () => boolean): Promise<readonly string[] | null> {
  const windows: (readonly string[])[] = []
  let before: { offset: number; fileId: string | null } | undefined
  for (;;) {
    const result = await invoke('claudeHome.transcript', { projectRoot: root, sessionId, back: { bytes: TRANSCRIPT_WINDOW_BYTES, ...(before === undefined ? {} : { before }) } })
    // `reset`: the file was replaced between two windows. Not `found`: no file, or a Codex thread main does not know now.
    if (isOver() || !result.ok || !result.value.found || (before !== undefined && result.value.reset)) return null
    const { events, cursor, more, earlier } = result.value
    windows.unshift(transcriptParts(events as readonly AgentEvent[]))
    // An older build on a Linked machine reads from the start of the file and gives no `earlier`: all there is, or not.
    if (earlier === undefined) return more ? null : windows.flat()
    if (earlier === 0) return windows.flat()
    before = { offset: earlier, fileId: cursor.fileId }
  }
}

/**
 * Whether the window has every word of a Session: what was read of it, and what came after. Without a read the log must begin
 * no later than the file does and end no earlier, by the times of the history; what cannot be told is not known to be whole.
 * While the Session runs in worfy the window hears all of it, though a Subagent or a hook dates the file alone. The clock of a
 * Linked machine is another one: there only a read tells, and whether the file grew since without a word here.
 */
function hasWhole(log: SessionLog | undefined, read: Read | undefined, entry: HistorySession | undefined): boolean {
  if ((log?.first ?? 0) > (read?.upTo ?? 0)) return false
  const heard = log?.events.at(-1)?.at ?? 0
  const own = windowMachine() === null
  if (read === undefined) {
    const begins = log?.events[0]?.at
    if (!own || begins === undefined || entry?.firstAt === undefined || !(Date.parse(entry.firstAt) >= begins)) return false
  }
  const state = log?.events.findLast((event) => event.type === 'state')?.state
  const runs = state !== undefined && state !== 'closed' && state !== 'error'
  if (runs || entry?.lastAt === undefined || entry.lastAt === read?.lastAt) return true
  return own ? Date.parse(entry.lastAt) <= Math.max(heard, read?.at ?? 0) + LATE_MS : heard > (read?.at ?? 0)
}

export interface UnreadSessions {
  /** The texts of the Sessions as the search takes them: the logs, with what was read before them. */
  texts: FindSources['transcripts']
  /** How many are not searched, or not to the end. */
  count: number
  /** How many of those could not be read. */
  failed: number
  /** Which of how many is read now; null: none. */
  reading: { at: number; of: number } | null
  read: () => void
}

const NONE: readonly AgentEvent[] = []

/** The Sessions of `nodes`, in `scope` when there is one, whose whole text the window does not have; `onRead` once the texts of a press are in. */
export function useUnreadSessions(root: string, nodes: readonly FindNode[], logs: SessionLogs, scope: ReadonlySet<string> | undefined, onRead: () => void): UnreadSessions {
  const [reads, setReads] = useState<Readonly<Record<string, Read>>>({})
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const [reading, setReading] = useState<UnreadSessions['reading']>(null)
  const { history, unconfirmed } = useClaudeHome(root)
  const entries = useMemo(() => new Map(unconfirmed === true ? [] : history.map((entry) => [entry.sessionId, entry] as const)), [history, unconfirmed])
  const over = useRef(false)
  useEffect(() => {
    over.current = false
    return () => {
      over.current = true
    }
  }, [])
  const missing = useMemo(() => {
    const ids = nodes.flatMap((node) => (shownOnCanvas(node) && scope?.has(node.id) !== false && typeof node.data.sessionId === 'string' ? [node.data.sessionId] : []))
    return [...new Set(ids)].filter((id) => !hasWhole(logs[id], reads[id], entries.get(id)))
  }, [nodes, logs, scope, reads, entries])
  // A new Session is in the history only once that is read again, and one with a name asks for no such read by itself.
  const [unnamed] = useState(() => missing.some((id) => logs[id] !== undefined && !entries.has(id)))
  useEffect(() => {
    if (unnamed) refreshClaudeHome(root)
  }, [root, unnamed])
  const texts = useMemo(() => {
    const all: Record<string, UnreadSessions['texts'][string]> = { ...logs }
    for (const [id, { parts, heard }] of Object.entries(reads)) all[id] = { events: logs[id]?.events ?? NONE, read: { parts, heard: Math.max(0, heard - (logs[id]?.first ?? 0)) } }
    return all
  }, [logs, reads])

  const read = async (): Promise<void> => {
    const found: Record<string, Read> = {}
    const lost = new Set<string>()
    for (const [at, id] of missing.entries()) {
      setReading({ at: at + 1, of: missing.length })
      const from = { at: Date.now(), lastAt: claudeHomeNow(root).history.find((entry) => entry.sessionId === id)?.lastAt, upTo: endOf(useSessionLogs.getState().logs[id]) }
      const parts = await wholeText(root, id, () => over.current)
      if (over.current) return
      if (parts === null) lost.add(id)
      else found[id] = { parts, ...from, heard: endOf(useSessionLogs.getState().logs[id]) }
    }
    // All at once: the matches the person steps through change one time.
    setReads((before) => ({ ...before, ...found }))
    setFailed(lost)
    setReading(null)
    onRead()
  }
  return { texts, count: missing.length, failed: missing.filter((id) => failed.has(id)).length, reading, read: () => void read() }
}
