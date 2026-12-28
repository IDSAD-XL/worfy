// What worfy keeps of the Chat with the Assistant beside its messages (worfy-polish ticket 371):
// `<WORFY_DATA_DIR>/assistant/chat.json`, in worfy's own data folder (ADR-0005) — which Session of Claude Code the
// conversation is, what it cost so far, how full its context is and was at the start, whether it was compacted since the last message of the
// person, what of the memory it was told, and the messages of wakes it was not told yet. No message of the person is
// here: the messages the window shows are in window.json (src/main/assistant/window/store.ts), the conversation itself in
// Claude Code's transcript. A file of its own, so a worfy older than it never reads it.
import { join } from 'node:path'
import { z } from 'zod'
import { callUsageSchema } from '../../../shared/assistant/budget'
import { chatRightsSchema } from '../../../shared/assistant/settings'
import { readJsonFile, writeJsonFile } from '../../storage/json-file'

export const chatConversationSchema = z.object({
  /** The Session of Claude Code the next message goes on with. */
  sessionId: z.string(),
  /** The running totals its last result reported: a call costs the rise since them (src/main/agent/turn-cost.ts). */
  spent: z.object({ costUsd: z.number().nonnegative(), usage: callUsageSchema }),
  /** The tokens its context held after the last answer, or after its compaction. */
  contextTokens: z.number().nonnegative(),
  /**
   * How many of them its first call was sent: the system prompt, the tools, the skills and the first message; after a
   * compaction, the first call after it. Null: the next call tells. Absent: it began before worfy kept this (chat.ts).
   */
  baseTokens: z.number().nonnegative().nullable().optional().catch(undefined),
  /** When the person wrote last, ms. */
  lastMessageAt: z.number(),
  /** Whether the one compaction of the pause after that message was started. */
  compacted: z.boolean(),
  /** The digest of each entry of the memory file the conversation was told, by its key; null: the whole memory goes with the next message. */
  memory: z.record(z.string(), z.string()).nullable(),
  /** With which rights its last message went (freedom.ts); absent: it began before worfy-polish ticket 556. */
  rights: chatRightsSchema.optional().catch(undefined),
  /** The digest of what it was told of this Machine and its Projects (facts.ts); null or absent: nothing it still holds. */
  facts: z.string().nullable().optional().catch(undefined),
  /** Its last answer was closed in its work and the model was not told yet: by the person's Stop, or for its silence. */
  cut: z.enum(['user', 'silence']).optional().catch(undefined),
})
export type ChatConversation = z.output<typeof chatConversationSchema>

/** What an automatic wake, or the introduction, said in the chat outside the conversation's own Session. */
export const chatNewsSchema = z.object({ at: z.number(), reason: z.enum(['urgent', 'batch', 'morning', 'intro', 'change']), text: z.string() })
export type ChatNews = z.output<typeof chatNewsSchema>

export const chatStateSchema = z.object({
  /** Null: the next message starts a new Session. */
  conversation: chatConversationSchema.nullable(),
  /** Not told to the conversation yet, oldest first. */
  news: z.array(chatNewsSchema),
  /** How many older ones left the list for its size (CHAT_NEWS_MAX) and were never told. */
  newsLeftOut: z.number().int().nonnegative(),
})
export type ChatState = z.output<typeof chatStateSchema>

export interface ChatStore {
  read(): ChatState
  /** Throws when it cannot write. */
  write(state: ChatState): void
}

const empty = (): ChatState => ({ conversation: null, news: [], newsLeftOut: 0 })

/** The file under worfy's data root. */
export function chatStatePath(root: string): string {
  return join(root, 'assistant', 'chat.json')
}

/** The store over `file`; an unreadable file is set aside by readJsonFile, and the next message starts a new Session. */
export function chatStateFile(file: string): ChatStore {
  return { read: () => readJsonFile(file, chatStateSchema) ?? empty(), write: (state) => writeJsonFile(file, chatStateSchema, state) }
}

/** A store in memory, for tests. */
export function memoryChatState(initial: ChatState = empty()): ChatStore {
  let kept = structuredClone(initial)
  return { read: () => structuredClone(kept), write: (state) => void (kept = structuredClone(state)) }
}
