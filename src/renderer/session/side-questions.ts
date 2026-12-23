// The side questions of the Session view (`/btw <question>`, worfy-polish ticket 181): what was asked on each Node and
// what came of it. They are kept in this window's memory alone, never in the Session's log (store.ts) or a file: a
// reload drops them.
//
// They are kept by Node, as drafts are (drafts.ts), and a Node that leaves the Layout or that the archive takes drops
// its questions (dropGoneSideQuestions, canvas/useLayout.ts). Each belongs to the conversation it was asked in, as
// comments on quotes do (quote-store.ts): «New Orchestrator Session» starts another one on the same Node, which shows
// none of them. A resumed Session has a temporary id until its first init, so a question keeps that id too and both
// go along when it is renamed (sideQuestionsRenamed, store.ts).
//
// shortcut: an answer that came while the window was disconnected from its Linked machine is lost and the question
// stays «Answering…» until it is dismissed; redo when a side question is asked over the link often enough to matter.
import { create } from 'zustand'
import { SIDE_QUESTION_ATTACHMENTS, SIDE_QUESTION_EMPTY } from '../../shared/agent/side-question'
import type { MessageMaskingChoice } from '../../shared/ipc/agent'
import type { EventPayload } from '../../shared/ipc/channels'
import { failureReason } from '../../shared/ipc/channels'
import { LINK_NO_ANSWER } from '../../shared/ipc/linked'
import { isArchived, type Layout } from '../../shared/layout/types'
import { invoke, readableReason, showSubscribeError, subscribe } from '../ipc'

/** What a question was asked of: the Session by its id of now, and the conversation it runs (the SDK session id). */
export interface SideQuestionOf {
  sessionId: string
  conversation: string
}

export interface SideQuestion extends SideQuestionOf {
  id: string
  question: string
  /** null while it is being answered. */
  reply: { answer: string | null; error: string | null } | null
}

/** The side questions by Node (sideQuestionKey), in the order asked. */
export const useSideQuestions = create<{ asked: Readonly<Record<string, readonly SideQuestion[]>> }>(() => ({ asked: {} }))

/** The key of a Node's side questions. */
export const sideQuestionKey = (projectId: string, nodeId: string): string => `${projectId}/${nodeId}`

/** Whether a view of Session `sessionId` and its conversation shows the question. */
export const isAskedOf = (question: SideQuestion, sessionId: string | null, conversation: string | null): boolean =>
  question.sessionId === sessionId || question.conversation === conversation

/** Changes the side questions under every key `change` gives others for. */
function change(next: (questions: readonly SideQuestion[], key: string) => readonly SideQuestion[]): void {
  useSideQuestions.setState(({ asked }) => ({ asked: Object.fromEntries(Object.entries(asked).map(([key, questions]) => [key, next(questions, key)])) }))
}

const settle = (id: string, reply: NonNullable<SideQuestion['reply']>): void =>
  change((questions) => (questions.some((each) => each.id === id) ? questions.map((each) => (each.id === id ? { ...each, reply } : each)) : questions))

/**
 * The Session `from` goes on under the id `to`: the id of its conversation when `from` was the temporary one of a
 * resumed Session, else another conversation, which takes none of its questions along.
 */
export function sideQuestionsRenamed(from: string, to: string): void {
  if (!from.startsWith('pending-')) return
  change((questions) => questions.map((each) => (each.sessionId === from || each.conversation === from ? { ...each, sessionId: to, conversation: to } : each)))
}

/**
 * Drops the questions of the Nodes of `projectId` that `after` no longer shows: archived in it, or in `before` and
 * gone from it (deleted). A Node absent from both is left alone, as drafts.ts does.
 */
export function dropGoneSideQuestions(projectId: string, before: Layout | undefined, after: Layout): void {
  const gone = new Set(after.nodes.filter(isArchived).map((node) => sideQuestionKey(projectId, node.id)))
  const now = new Set(after.nodes.map((node) => node.id))
  for (const node of before?.nodes ?? []) if (!now.has(node.id)) gone.add(sideQuestionKey(projectId, node.id))
  const { asked } = useSideQuestions.getState()
  if (Object.keys(asked).some((key) => gone.has(key))) useSideQuestions.setState({ asked: Object.fromEntries(Object.entries(asked).filter(([key]) => !gone.has(key))) })
}

/** Takes an answer, as `agent.sideAnswer` delivers it; one of another window, or of a dismissed question, is nobody's. */
export function acceptSideAnswer({ id, answer, error }: EventPayload<'agent.sideAnswer'>): void {
  settle(id, { answer, error })
}

let subscribed = false

/** Subscribes to `agent.sideAnswer` once for the whole renderer. */
function ensureSideAnswers(): void {
  if (subscribed) return
  subscribe('agent.sideAnswer', acceptSideAnswer)
  subscribed = true
}

/**
 * Asks `question` aside and shows it under `key`. Answers once main took it or did not: why it was not asked (it is
 * shown no more, and the field gets its text back) or null. The answer comes to the question shown. A field that has
 * the next message in it by then (`fieldEmpty`) takes no text back (MessageInput.tsx): the question stays, with the
 * reason. So does one the link timed out on: it may have arrived, and its answer may still come. `masking`: the field's
 * Masking choices for it, as a message has them (worfy-polish ticket 309).
 */
export async function askAside(key: string, of: SideQuestionOf, question: string, files: number, fieldEmpty: () => boolean, masking?: MessageMaskingChoice): Promise<string | null> {
  if (question === '') return SIDE_QUESTION_EMPTY
  if (files > 0) return SIDE_QUESTION_ATTACHMENTS
  const id = crypto.randomUUID()
  try {
    ensureSideAnswers()
  } catch (error) {
    showSubscribeError('agent.sideAnswer', error)
    return 'The answer could not be shown in this window'
  }
  useSideQuestions.setState(({ asked }) => ({ asked: { ...asked, [key]: [...(asked[key] ?? []), { ...of, id, question, reply: null }] } }))
  // Shown before main answers: its answer to the question may come first.
  const result = await invoke('agent.sideQuestion', { sessionId: of.sessionId, id, question, ...(masking === undefined ? {} : { masking }) })
  const refused = result.ok ? result.value.refused : readableReason(failureReason('agent.sideQuestion', result.error))
  if (refused === null) return null
  if (!fieldEmpty() || (!result.ok && LINK_NO_ANSWER.test(result.error))) {
    settle(id, { answer: null, error: refused })
    return null
  }
  dismissSideQuestion(key, id)
  return refused
}

/** Takes the question off the view; an answer that comes later is dropped. */
export function dismissSideQuestion(key: string, id: string): void {
  change((questions, each) => (each === key ? questions.filter((one) => one.id !== id) : questions))
}
