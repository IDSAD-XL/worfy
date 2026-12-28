// What Claude Code asks about in the Chat of the Assistant (worfy-polish ticket 556) in spite of `bypassPermissions`: an
// `rm` whose target it cannot tell before the command runs, and the like. The gate of an ordinary Session holds the open
// questions (src/main/agent/permissions.ts); it needs no Session of the registry and no Node, so the Chat has one of its
// own. The section shows them under the conversation (src/renderer/assistant/ChatQuestion.tsx) and answers by
// `assistant.answer`.
//
// Nothing here answers for the person: a question ends with their Allow or Deny, with the time it may wait
// (assistant-chat-options.ts), or with its Claude Code (cancel), and only Allow lets the call go. It is not kept: a
// worfy that quits closes that Claude Code too.
import type { ChatQuestion } from '../../../shared/assistant/window'
import { PermissionGate } from '../../agent/permissions'
import type { PermissionAsker } from '../../vendors/session'

export class ChatQuestions {
  private readonly listeners = new Set<() => void>()
  private readonly gate = new PermissionGate(
    () => undefined,
    () => {
      for (const listener of [...this.listeners]) listener()
    },
  )

  /** Who answers what Claude Code asks: the person, here. */
  get asker(): PermissionAsker {
    return this.gate
  }

  /** The open questions, oldest first. */
  open(): ChatQuestion[] {
    return this.gate.openRequests().flatMap((request) => (request.type === 'permission_request' ? [request] : []))
  }

  /** The person's answer: the id of an option of the question. False when it is no longer open. */
  answer(requestId: string, optionId: string): boolean {
    return this.gate.answer(requestId, optionId)
  }

  /** The Claude Code that asked is gone. */
  cancel(): void {
    this.gate.cancelAll()
  }

  /** Follows the questions, a new one and an answered one; answers the unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

let shared: ChatQuestions | undefined

/** The questions of the Chat of the running app. */
export function appChatQuestions(): ChatQuestions {
  shared ??= new ChatQuestions()
  return shared
}
