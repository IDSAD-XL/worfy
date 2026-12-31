import { createContext } from 'react'
import type { QueuedMessage, QueueSnapshot, SessionState } from '../../shared/agent/events'
import { answeredQuestion } from '../../shared/chat/answered-question'
import type { TranscriptItem } from '../../shared/chat/fold'

// What the Session view's parts share about a Product Session (worfy-product-session ticket 07), apart
// from its body (ProductSessionPanel.tsx): a file of components may export nothing else.

/** True inside a Product Session's chat: the transcript draws the conversation only (ticket 19). */
export const ProductSessionContext = createContext(false)

/**
 * The items of the input field's bar (composer/index.ts) a Product Session leaves out (Q4 of the owner's
 * decisions of 2026-11-08, ticket 19): the context meter, the queue and the model, effort and permission
 * pickers; and the chip of MCP servers, which a Product Session's header never had either (worfy-mcp-live
 * ticket 09). Its field keeps the text, Send, Interrupt and attaching a picture.
 */
export const PRODUCT_SESSION_HIDDEN_COMPOSER_ITEMS: readonly string[] = ['ContextMeter', 'Queue', 'Pickers', 'McpServers']

/**
 * Whether a Product Session's chat draws a row (Q1 of the owner's decisions of 2026-11-08, ticket 19): the
 * owner's messages, the advisor's answers, a turn that failed or was interrupted, the Session's error, and
 * the permission and question cards, and the line of a write outside its folder that Auto-approval All allowed without a
 * card (worfy-polish ticket 497). Thinking, tool calls (a failed one too), Subagents, hooks, Claude
 * Code's notices and its synthetic messages, «Turn finished» and slash commands are left out: the whole
 * log is in the Flight Recorder. A question answered before Resume is drawn too (productChatItems). The rows are folded as for any Session (fold.ts); only the drawing and
 * find (transcript-find.ts) skip the others.
 */
export function shownInProductChat(item: TranscriptItem): boolean {
  switch (item.kind) {
    case 'prompt':
    case 'error':
    case 'approved-write':
      return true
    case 'text':
      return !item.synthetic
    case 'result':
      return item.event.isError || item.event.interrupted
    case 'extension':
      return item.event.type === 'permission_request' || item.event.type === 'question_request'
    default:
      return false
  }
}

/**
 * The rows a Product Session's chat draws, in order: the ones shownInProductChat keeps, and the answered
 * questions read back from the Session's file (worfy-polish ticket 147), each group of tool calls cut to
 * them. A question still asked in this window has its request's card: its call adds no second one.
 */
export function productChatItems(items: readonly TranscriptItem[]): TranscriptItem[] {
  const asked = new Set<string>()
  for (const item of items) if (item.kind === 'extension' && item.event.type === 'question_request' && item.event.toolUseId !== null) asked.add(item.event.toolUseId)
  const drawn: TranscriptItem[] = []
  for (const item of items) {
    if (shownInProductChat(item)) drawn.push(item)
    else if (item.kind === 'tools') {
      const calls = item.calls.filter((call) => !asked.has(call.id) && answeredQuestion(call) !== null)
      if (calls.length > 0) drawn.push({ ...item, calls })
    }
  }
  return drawn
}

/**
 * The Session's queue as a Product Session's chat draws it (ticket 28, owner 2026-11-09): every message still
 * queued, oldest first, after the last row. `queued` — it goes on its own after the running turn; `held` —
 * Interrupt or a crash held the queue (src/main/agent/queue.ts), it waits for «Send queued»; `not-sent` —
 * the Session is closed, and a closed Session sends nothing more. Null when nothing is queued.
 */
export interface ChatQueue {
  items: readonly QueuedMessage[]
  status: 'queued' | 'held' | 'not-sent'
}

export function chatQueue(queue: QueueSnapshot | null, state: SessionState): ChatQueue | null {
  if (queue === null || queue.items.length === 0) return null
  const status = state === 'closed' ? 'not-sent' : queue.paused ? 'held' : 'queued'
  return { items: queue.items, status }
}
