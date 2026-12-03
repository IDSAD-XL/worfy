// A side question of a Claude Code Session (worfy-polish ticket 181): the control request `side_question`, which the
// SDK's query object sends with askSideQuestion(). Claude Code 2.1.332 answers it in a fork of the conversation of one
// turn, without tools and without a transcript entry, also while a turn runs.
//
// The SDK ships askSideQuestion() and does not declare it in its types (0.3.332), so it is no method of QueryHandle
// (test/contract/sdk-compat.test.ts holds those to the types): it is looked for on the query, and a query without it
// takes no side questions. test/contract/side-question-sdk.test.ts holds it to the SDK package.json pins.
import { z } from 'zod'
import type { SideReply } from '../../../shared/agent/side-question'

type Ask = (question: string) => Promise<unknown>

const methodOf = (query: object): Ask | null => {
  const ask: unknown = (query as { askSideQuestion?: unknown }).askSideQuestion
  return typeof ask === 'function' ? (ask as Ask).bind(query) : null
}

/** Whether the query takes side questions. */
export const takesSideQuestions = (query: object): boolean => methodOf(query) !== null

/** `synthetic`: no answer of the model but a text Claude Code made up, such as an API error. */
const replySchema = z.object({ response: z.string().min(1), synthetic: z.boolean().catch(false) })

/** Asks `question` aside; never rejects. null: the query takes no side questions, and nothing was asked. */
export function askSideQuestion(query: object, question: string): Promise<SideReply> | null {
  const ask = methodOf(query)
  if (ask === null) return null
  return Promise.resolve()
    .then(() => ask(question))
    .then(
      (reply): SideReply => {
        const read = replySchema.safeParse(reply)
        if (!read.success) return { answer: null, error: 'Claude Code gave no answer' }
        return read.data.synthetic ? { answer: null, error: read.data.response } : { answer: read.data.response, error: null }
      },
      (error: unknown): SideReply => ({ answer: null, error: error instanceof Error ? error.message : String(error) }),
    )
}
