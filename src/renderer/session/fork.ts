// «Fork from here» on a message of a Session's transcript (worfy-polish ticket 180): a new Session Node that continues
// the conversation from that message (`sessions.fork`; src/main/agent/node-sessions.ts). Transcript.tsx draws the item
// on the rows whose event names its transcript record (`recordUuid`, src/shared/transcript/parse.ts): messages of the
// person and of the agent, never a tool call or a Subagent's message.
//
// Only an event read from the transcript file has that name. A live event gets it here from the file, which the Session
// view follows while the Session runs (withRecords): by what both carry, never by its place.
import { useCallback, useRef } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { identity, typed } from '../../shared/chat/past-and-live'
import { invoke } from '../ipc'
import { showToast } from '../toast/toasts'
import { openSession, useNavigation } from './navigation'

/** The records of a transcript file, for the live events that stand for them. */
export interface TranscriptRecords {
  /** The record of each text block, by its message id and text; null where a message says the same in two blocks. */
  texts: ReadonlyMap<string, string | null>
  /** The prompts right before the first event of each identity, in their order. */
  prompts: ReadonlyMap<string, readonly { text: string; uuid: string }[]>
}

const textKey = (event: Extract<AgentEvent, { type: 'text' }>): string => `${event.messageId}\0${event.text}`

/** The records of `past`, the events of a Session's transcript file. */
export function transcriptRecords(past: readonly AgentEvent[]): TranscriptRecords {
  const texts = new Map<string, string | null>()
  const prompts = new Map<string, readonly { text: string; uuid: string }[]>()
  let open: { text: string; uuid: string }[] = []
  for (const event of past) {
    if (event.type === 'notice' && event.recordUuid !== undefined) open.push({ text: typed(event) ?? '', uuid: event.recordUuid })
    const id = identity(event)
    if (id === null) continue
    if (!prompts.has(id)) prompts.set(id, open)
    open = []
    if (event.type !== 'text' || event.recordUuid === undefined) continue
    const key = textKey(event)
    const known = texts.get(key)
    texts.set(key, known === undefined || known === event.recordUuid ? event.recordUuid : null)
  }
  return { texts, prompts }
}

/**
 * `events` with the records of the file on those that came live. A text is the block of the same message with the same
 * text; a message that says the same in two blocks, in the file or live, gets none on them: which is which cannot be
 * told, and the other one's record would end the fork elsewhere. A prompt carries nothing of the file, so it is the
 * prompt of the same text right before the same next event: the same words typed twice are told apart, and a prompt the
 * agent has not answered yet gets no record.
 */
export function withRecords(events: readonly AgentEvent[], { texts, prompts }: TranscriptRecords): readonly AgentEvent[] {
  if (texts.size === 0 && prompts.size === 0) return events
  const named = [...events]
  /** The blocks that stand in `events` more than once. */
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const event of events) {
    if (event.type !== 'text') continue
    const key = textKey(event)
    if (seen.has(key)) twice.add(key)
    seen.add(key)
  }
  // From the end: the prompts before the event last met, the nearest one last.
  let before: { text: string; uuid: string }[] = []
  let changed = false
  for (let at = events.length - 1; at >= 0; at -= 1) {
    const event = events[at] as AgentEvent
    const id = identity(event)
    if (id !== null) before = [...(prompts.get(id) ?? [])]
    if (event.type !== 'text' && !(event.type === 'notice' && event.kind === 'user')) continue
    let uuid = event.recordUuid
    if (event.type === 'text') uuid ??= twice.has(textKey(event)) ? undefined : (texts.get(textKey(event)) ?? undefined)
    else {
      const found = before.map((each) => each.text).lastIndexOf(typed(event) ?? '')
      if (found >= 0) uuid ??= before[found]?.uuid
      if (found >= 0) before = before.slice(0, found)
    }
    if (uuid === event.recordUuid) continue
    named[at] = { ...event, recordUuid: uuid }
    changed = true
  }
  return changed ? named : events
}

/**
 * Forks the Session `sessionId` after a message, then shows the new Session, unless the user went to another one
 * meanwhile; a refusal is a toast. One fork at a time: a second click while one is made does nothing.
 */
export function useFork(projectId: string, sessionId: string | undefined): (recordUuid: string) => void {
  const forking = useRef(false)
  return useCallback(
    (recordUuid) => {
      if (sessionId === undefined || forking.current) return
      forking.current = true
      const shown = useNavigation.getState()
      void invoke('sessions.fork', { projectId, sessionId, messageId: recordUuid })
        .then((result) => {
          if (!result.ok) throw new Error(result.error)
          const now = useNavigation.getState()
          if (now.view === shown.view && now.opened[projectId] === shown.opened[projectId]) openSession({ nodeId: result.value.nodeId, projectId })
        })
        .catch((error: unknown) => showToast({ kind: 'error', key: 'session-fork', projectId, text: `Could not fork the Session: ${error instanceof Error ? error.message : String(error)}` }))
        .finally(() => {
          forking.current = false
        })
    },
    [projectId, sessionId],
  )
}
