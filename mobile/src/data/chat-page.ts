// What the page of a chat lets a person do now, and why not: by the connection, the access, and whether worfy runs the chat.
// Pure: no React, no clock.
import type { ComputerView } from '../link/computers'
import { wordsFor } from '../link/words'
import type { ChatView } from './chats'
import { type Draft, MAYBE_SENT, NOT_SENT } from './drafts'

export interface ChatFoot {
  /** `field`: it is written to. `closed`: worfy starts it again by Continue. `none`: this phone may only read. */
  shows: 'field' | 'closed' | 'none'
  /** Its button can be pressed. A text can be written without it: it stays on the phone. */
  can: boolean
  /** Over the field: what became of the last message, or why none goes. `bad`: something went wrong. */
  words: string
  bad: boolean
  /** Nobody knows whether the last message arrived: the person takes it back into the field, or away. */
  unknown: boolean
}

/**
 * What a chat does that was opened from a round of questions: goes to it, or waits until it was read. `over`: the round was answered
 * meanwhile or was not found, and the next one must not move the chat under a person who reads. `waits`: one stands open there.
 */
export function jumpOf({ fresh, round }: Pick<ChatView, 'fresh' | 'round'>, waits: boolean): 'go' | 'wait' | 'over' {
  if (!fresh) return 'wait'
  return waits ? 'go' : round === 'seeking' ? 'wait' : 'over'
}

/** `live`: what the list of the Project says, until the chat itself is known. `old`: that list is not the newest. */
export function footOf(view: ComputerView, old: boolean, live: boolean, chat: Pick<ChatView, 'runs' | 'read'>, { text, sent, problem, told }: Draft): ChatFoot {
  const unknown = sent?.state === 'unknown'
  const on = view.state === 'on' && !old
  const said = { words: unknown ? MAYBE_SENT : problem, bad: true, unknown }
  if (view.access === 'read' || view.access === 'off') return { shows: 'none', can: false, ...said, ...(said.words === '' ? { words: wordsFor(view).long, bad: false } : {}) }
  if (!(chat.runs ?? live)) return { shows: 'closed', can: on && chat.read && chat.runs === false, ...said, ...(said.words === '' ? { words: 'This chat is closed', bad: false } : {}) }
  const away = !on && text.trim() !== '' ? NOT_SENT : ''
  // A connection that is back takes the reason with it.
  const why = said.words === '' || (problem === NOT_SENT && !unknown) ? away : said.words
  return { shows: 'field', can: on && chat.runs === true && sent === null, words: why === '' ? told : why, bad: why !== '' && why !== NOT_SENT, unknown }
}
