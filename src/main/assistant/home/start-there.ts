// Start of a prepared Session in a Project of the other Machine of the pair (worfy-assistant-home ticket 03; ADR-0114,
// boundary 3; ADR-0129): a new Session there, then its first message, over the link, with exactly the text the user read.
//
// - A placeholder of Masking in the text stands for a value of the other Machine that a new Session does not know: its table
//   is empty, and nothing puts the value back. So such a text is refused before anything starts, as is one Masking did not show at all.
// - A text the other Machine would take for a command of its own (an Autopilot wave, a side question) is refused too: the
//   user asked for a Session with this text.
// - Once the Session is there nothing starts another: what became of the message is said with it.
import { sideQuestionIn } from '../../../shared/agent/side-question'
import { parseChatCommand } from '../../../shared/autopilot/chat-command'
import { agentSend } from '../../../shared/ipc/agent'
import { shownReason, type IpcResult } from '../../../shared/ipc/channels'
import type { AccessLevel } from '../../../shared/ipc/link'
import { LINK_LOST_ANSWER, sendProblem } from '../../../shared/ipc/linked'
import { layoutGet } from '../../../shared/ipc/layout'
import { sessionsNew } from '../../../shared/ipc/sessions'
import { REDACTED } from '../../../shared/terminal-ai/redact'
import { PLACEHOLDER } from '../../../shared/masking/placeholders'
import { NOT_SHOWN } from '../../agent/session/masking'
import type { StartedThere } from '../window/view'

/** What becomes of a Start whose answer the link lost. */
export const MAY_HAVE_BEEN_STARTED = 'May have been started: check the Canvas'

/** Whether a value stands hidden in `text`, or the whole of it: a new Session would get its placeholder, or the words that it is not shown. */
export const hiddenIn = (text: string): boolean => text.search(PLACEHOLDER) !== -1 || text.includes(REDACTED) || text.includes(NOT_SHOWN)

export const hiddenRefusal = (machine: string): string => `This text has hidden values, which a new Session does not know: take them out of the text, or start the Session on ${machine} by hand`

/** What a Machine answers of a Project that is not in its list (ProjectStore.get, src/main/projects/store.ts). */
const NO_PROJECT = /\bNo Project with id /

/**
 * Whether the Canvas of the Project `projectId` of that Machine, by its id there, still has the Node, archived or not; one
 * of a Project it no longer has is gone.
 * Rejects, with the reason, when the Machine does not say.
 */
export async function nodeThere({ link, call }: Pick<StartThereDeps, 'link' | 'call'>, projectId: string, nodeId: string): Promise<boolean> {
  const answer = await call(layoutGet.name, { projectId })
  const state = answer.ok ? layoutGet.output.safeParse(answer.value) : null
  if (state?.success === true) return state.data.layout.nodes.some((node) => node.id === nodeId)
  if (!answer.ok && NO_PROJECT.test(answer.error)) return false
  const { name } = link()
  throw new Error(`A Session of this was made already on ${name}, and ${name} does not say whether it is still there${answer.ok ? '' : `: ${shownReason(layoutGet.name, answer.error)}`}`)
}

export interface StartThereDeps {
  link(): { name: string; online: boolean; access: AccessLevel }
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(channel: string, input: unknown): Promise<IpcResult<unknown>>
  /** The agent of a prepared Session. */
  vendor: string
}

/** Starts it in the Project `projectId` of that Machine, by its id there; rejects, with the reason, while there is no Session. */
export async function startThere({ link, call, vendor }: StartThereDeps, projectId: string, text: string): Promise<StartedThere> {
  const { name, online, access } = link()
  if (hiddenIn(text)) throw new Error(hiddenRefusal(name))
  if (parseChatCommand(text) !== null || sideQuestionIn(text) !== null) throw new Error(`${name} would take this text for a command, not start a Session with it`)
  if (!online) throw new Error(`${name} is offline`)
  if (access !== 'all') throw new Error(`${name} gives this Machine no Full access`)
  const made = await call(sessionsNew.name, { projectId, vendor })
  if (!made.ok) throw new Error(LINK_LOST_ANSWER.test(made.error) ? MAY_HAVE_BEEN_STARTED : shownReason(sessionsNew.name, made.error))
  const session = sessionsNew.output.safeParse(made.value)
  if (!session.success) throw new Error(MAY_HAVE_BEEN_STARTED)
  const { nodeId, sessionId } = session.data
  const sent = await call(agentSend.name, { sessionId, text })
  if (sent.ok) return { nodeId, sessionId }
  const lost = sendProblem(sent.error, '')
  return { nodeId, sessionId, problem: lost === '' ? `The Session was made, but the text did not reach it: ${shownReason(agentSend.name, sent.error)}` : `The Session was made. Its text: ${lost}` }
}
