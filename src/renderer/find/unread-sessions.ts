// The Sessions on the Canvas whose text the window does not have (worfy-polish ticket 605): those that ended before it was
// opened, or before the last change of Project. ⌘F searches what is in the window, so it says how many it left out, and on a
// press reads their transcripts. Not by itself: main reads and parses up to all of each file, and there may be dozens.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { TRANSCRIPT_WINDOW_BYTES } from '../../shared/ipc/claude-home'
import { shownOnCanvas } from '../../shared/layout/derived'
import { invoke } from '../ipc'
import { transcriptText, type FindNode, type FindSources } from './search-index'

type Texts = FindSources['transcripts']

/** Every word of the transcript, read back from its end; null when a part could not be read, or `isOver` while it was. */
async function wholeText(root: string, sessionId: string, isOver: () => boolean): Promise<string | null> {
  const parts: string[] = []
  let before: { offset: number; fileId: string | null } | undefined
  for (;;) {
    const result = await invoke('claudeHome.transcript', { projectRoot: root, sessionId, back: { bytes: TRANSCRIPT_WINDOW_BYTES, ...(before === undefined ? {} : { before }) } })
    // `reset`: the file was replaced between two windows.
    if (isOver() || !result.ok || (before !== undefined && result.value.reset)) return null
    const { found, events, cursor, more, earlier } = result.value
    if (found) parts.unshift(transcriptText(events as readonly AgentEvent[]))
    // An older build on a Linked machine reads from the start of the file and gives no `earlier`: all there is, or not.
    if (!found || earlier === undefined) return more ? null : parts.join('\n')
    if (earlier === 0) return parts.join('\n')
    before = { offset: earlier, fileId: cursor.fileId }
  }
}

export interface UnreadSessions {
  /** What was read of them, as the search takes it. */
  texts: Texts
  /** How many are not searched. */
  count: number
  /** How many of those could not be read. */
  failed: number
  /** Which of how many is read now; null: none. */
  reading: { at: number; of: number } | null
  read: () => void
}

/** The Sessions of `nodes`, in `scope` when there is one, without a log among `logs`; `onRead` once the texts of a press are in. */
export function useUnreadSessions(root: string, nodes: readonly FindNode[], logs: Texts, scope: ReadonlySet<string> | undefined, onRead: () => void): UnreadSessions {
  const [texts, setTexts] = useState<Texts>({})
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const [reading, setReading] = useState<UnreadSessions['reading']>(null)
  const over = useRef(false)
  useEffect(() => {
    over.current = false
    return () => {
      over.current = true
    }
  }, [])
  const missing = useMemo(() => {
    const ids = nodes.flatMap((node) => (shownOnCanvas(node) && scope?.has(node.id) !== false && typeof node.data.sessionId === 'string' ? [node.data.sessionId] : []))
    return [...new Set(ids)].filter((id) => logs[id] === undefined && texts[id] === undefined)
  }, [nodes, logs, scope, texts])

  const read = async (): Promise<void> => {
    const found: Record<string, Texts[string]> = {}
    const lost = new Set<string>()
    for (const [at, id] of missing.entries()) {
      setReading({ at: at + 1, of: missing.length })
      const text = await wholeText(root, id, () => over.current)
      if (over.current) return
      if (text === null) lost.add(id)
      else found[id] = { events: [{ type: 'text', text }] }
    }
    // All at once: the matches the person steps through change one time.
    setTexts((known) => ({ ...known, ...found }))
    setFailed(lost)
    setReading(null)
    onRead()
  }
  return { texts, count: missing.length, failed: missing.filter((id) => failed.has(id)).length, reading, read: () => void read() }
}
