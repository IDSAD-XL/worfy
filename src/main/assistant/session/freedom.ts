// What the Chat of the Assistant may do, for chat.ts (worfy-polish ticket 556; ADR-0114, the Amendment of 2026-12-28):
// everything, or only worfy's own data, by the person's switch in Settings → Assistant. Asked before each Claude Code of the
// Chat, so a change holds from the next message on, in the same conversation. The wakes never ask: they have no such choice.
//
// The conversation keeps with which rights it went last (chat-store.ts). When they change, the model is told, as what it
// said of its tools before no longer holds. A conversation without the field began before there was a choice: the first
// message that finds it widened makes one note of worfy in the window too (`doesMore`, chat.ts).
import type { AssistantChatRights } from '../../../shared/assistant/settings'
import type { ChatFreedom } from '../../vendors/claude/assistant-chat-options'
import type { ChatConversation } from './chat-store'
import { factsDigest, factsLines, type ChatFacts } from './facts'

export interface ChatFreedomSource {
  /** The person's choice, now. */
  rights: () => AssistantChatRights
  /** What a Claude Code that may do everything gets, now. */
  freedom: () => ChatFreedom
  facts: () => Promise<ChatFacts | null>
  /** A Claude Code of the Chat ended: a question of it that is still open waits for nobody. */
  over: () => void
  /** Whether the answer to the message of wake `turn` waits for the person now: such a pause is no silence (silence.ts). */
  waits: (turn: string) => boolean
}

/** What one message of the Chat takes from here. */
export interface ChatMay {
  rights: AssistantChatRights
  /** For the spec of its Claude Code; absent: only worfy's own data. */
  freedom?: ChatFreedom
  /** What the message tells the model of it, as data of worfy. */
  lines: string[]
  /** The digest of the facts the conversation knows after this message. */
  facts: string | null
}

const WIDENED =
  'From this message on you may do everything a full Session does: files, the shell, the web, GitHub, skills, agents and the MCP servers of the user, beside worfy-app. What you said before in this conversation of having no such tools, or of not seeing something, no longer holds: look now.'
const NARROWED =
  "The user set «What the chat may do» to «Only worfy's own data» in Settings → Assistant. From this message on you have the tools of worfy-app alone; for anything else say that this setting keeps you from it."

/** What the next message of `before` (null: a new conversation) may do, and tells of it. */
export async function chatMay(source: ChatFreedomSource, before: Pick<ChatConversation, 'rights' | 'facts'> | null): Promise<ChatMay> {
  const rights = source.rights()
  const last = before?.rights ?? 'own-data'
  const known = before?.facts ?? null
  if (rights === 'own-data') return { rights, lines: before !== null && last === 'everything' ? ['', NARROWED] : [], facts: known }
  const facts = await source.facts()
  const digest = facts === null ? known : factsDigest(facts)
  return {
    rights,
    freedom: source.freedom(),
    lines: [...(before !== null && last === 'own-data' ? ['', WIDENED] : []), ...(facts === null || digest === known ? [] : factsLines(facts, known !== null))],
    facts: digest,
  }
}
