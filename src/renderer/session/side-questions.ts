// The side questions of the Session view (`/btw <question>`, worfy-polish ticket 181): what was asked on each Node and
// what came of it. They are kept in this window's memory alone, never in the Session's log (store.ts) or a file: a
// reload drops them. The Node is the key, as of a draft (drafts.ts): a Session's id may change while it waits.
//
// shortcut: an answer that came while the window was disconnected from its Linked machine is lost and the question
// stays «Answering…» until it is dismissed; redo when a side question is asked over the link often enough to matter.
import { create } from 'zustand'
import { SIDE_QUESTION_ATTACHMENTS, SIDE_QUESTION_EMPTY } from '../../shared/agent/side-question'
import type { EventPayload } from '../../shared/ipc/channels'
import { failureReason } from '../../shared/ipc/channels'
import { invoke, readableReason, showSubscribeError, subscribe } from '../ipc'

export interface SideQuestion {
  id: string
  question: string
  /** null while it is being answered. */
  reply: { answer: string | null; error: string | null } | null
}

/** The side questions by Node (sideQuestionKey), in the order asked. */
export const useSideQuestions = create<{ asked: Readonly<Record<string, readonly SideQuestion[]>> }>(() => ({ asked: {} }))

/** The key of a Node's side questions. */
export const sideQuestionKey = (projectId: string, nodeId: string): string => `${projectId}/${nodeId}`

/** Changes the side questions under every key `change` gives others for. */
function change(next: (questions: readonly SideQuestion[], key: string) => readonly SideQuestion[]): void {
  useSideQuestions.setState(({ asked }) => ({ asked: Object.fromEntries(Object.entries(asked).map(([key, questions]) => [key, next(questions, key)])) }))
}

const settle = (id: string, reply: NonNullable<SideQuestion['reply']>): void =>
  change((questions) => (questions.some((each) => each.id === id) ? questions.map((each) => (each.id === id ? { ...each, reply } : each)) : questions))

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
 * Asks `question` of the Session aside and shows it under `key`. Answers at once, why it was not asked (the field then
 * keeps its text) or null; a refusal of main, and the answer, come to the question shown.
 */
export function askAside(key: string, sessionId: string, question: string, files: number): string | null {
  if (question === '') return SIDE_QUESTION_EMPTY
  if (files > 0) return SIDE_QUESTION_ATTACHMENTS
  const id = crypto.randomUUID()
  try {
    ensureSideAnswers()
  } catch (error) {
    showSubscribeError('agent.sideAnswer', error)
    return 'The answer could not be shown in this window'
  }
  useSideQuestions.setState(({ asked }) => ({ asked: { ...asked, [key]: [...(asked[key] ?? []), { id, question, reply: null }] } }))
  void invoke('agent.sideQuestion', { sessionId, id, question }).then((result) => {
    if (!result.ok) settle(id, { answer: null, error: readableReason(failureReason('agent.sideQuestion', result.error)) })
    else if (result.value.refused !== null) settle(id, { answer: null, error: result.value.refused })
  })
  return null
}

/** Takes the question off the view; an answer that comes later is dropped. */
export function dismissSideQuestion(key: string, id: string): void {
  change((questions, each) => (each === key ? questions.filter((one) => one.id !== id) : questions))
}
