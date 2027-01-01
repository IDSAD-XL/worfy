// A question of the agent that the person answered, read back from the call and its result: the chat of a Product Session draws
// it (src/renderer/session/product-session.ts), and so does a chat on the phone (mobile/src/data/chat-lines.ts).
import { ASK_USER_QUESTION, parseQuestions, type Question } from '../agent/questions'
import type { ToolCall } from './fold'

/**
 * An AskUserQuestion call the owner answered, as the Session's file holds it (worfy-polish ticket 147): after
 * Resume or a reload there is no question request, only the call and its result. `answers` maps a question's
 * text to the answer the result names; a question the result does not name is not in it.
 */
export interface AnsweredQuestion {
  toolUseId: string
  questions: Question[]
  answers: Record<string, string>
}

/**
 * The answers Claude Code's result of an AskUserQuestion call names: `"<question>"="<answer>"` for each
 * question, joined by ", " (src/main/agent/fake-query.ts, questionResultText, copies its words). An answer
 * runs to the next question's `", "<question>"="`, or to the last `"` of the text.
 */
function namedAnswers(questions: readonly Question[], content: string): Record<string, string> {
  const marks = questions
    .map((each) => ({ question: each.question, at: content.indexOf(`"${each.question}"="`) }))
    .filter((each) => each.at !== -1)
    .sort((a, b) => a.at - b.at)
  const entries: [string, string][] = []
  marks.forEach((mark, index) => {
    const start = mark.at + mark.question.length + 4
    const next = marks[index + 1]
    const end = next === undefined ? content.lastIndexOf('"') : content.lastIndexOf('", ', next.at)
    if (end >= start) entries.push([mark.question, content.slice(start, end)])
  })
  // Object.fromEntries keeps a question whose text is "__proto__" as its own key (formatAnswers does the same).
  return Object.fromEntries(entries)
}

/** The call as an answered question; null for another tool, a call with no result yet, a refused one, or one the owner did not answer. */
export function answeredQuestion(call: ToolCall): AnsweredQuestion | null {
  if (call.name !== ASK_USER_QUESTION || call.result === null || call.result.isError) return null
  const questions = parseQuestions(call.input)
  if (questions === null) return null
  const answers = namedAnswers(questions, call.result.content)
  return Object.keys(answers).length === 0 ? null : { toolUseId: call.id, questions, answers }
}
