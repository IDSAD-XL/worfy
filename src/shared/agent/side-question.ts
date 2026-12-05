// A side question (worfy-polish ticket 181): `/btw <question>` typed in the Session view. It is answered from the
// conversation of the Session and stays out of it: neither the question nor the answer is part of the agent's
// context, of the transcript file or of the Session's events. `/btw` is a command of Claude Code's own terminal
// screen, which a Session of the SDK does not run, so worfy asks by the SDK's askSideQuestion()
// (src/main/vendors/claude/side-question.ts) and shows the answer over the input field
// (src/renderer/session/SideQuestions.tsx).

/** The command, as Claude Code's terminal screen names it. */
export const SIDE_QUESTION_COMMAND = 'btw'

/** The longest side question, in characters. */
export const MAX_SIDE_QUESTION = 100_000

export const SIDE_QUESTION_EMPTY = 'Type the question after /btw'
export const SIDE_QUESTION_ATTACHMENTS = 'A side question (/btw) takes no files: remove them, or send a message'
/** The refusal of `/btw` sent as a message (the field of a Session Node): its answer is shown in the Session view alone. */
export const SIDE_QUESTION_ELSEWHERE = 'Ask a side question (/btw) in the Session view: its answer is shown there'
export const NOT_RUNNING = 'The agent of this Session is not running: send a message to start it, then ask'
export const NO_SIDE_QUESTIONS = 'The agent of this Session takes no side questions (/btw)'

/** What came of a side question: the answer, or why there is none. */
export type SideReply = { answer: string; error: null } | { answer: null; error: string }

/** The question of a `/btw` message, empty when nothing follows the command; null for any other text. */
export function sideQuestionIn(text: string): string | null {
  const typed = text.trim()
  const match = /^\/btw(?:\s+|$)/u.exec(typed)
  return match === null ? null : typed.slice(match[0].length)
}
