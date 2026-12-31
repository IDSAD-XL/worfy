// What the page of one request says, apart from how it looks. What is read out of a permission is src/shared/agent/permission-view.ts,
// the same as in the window of worfy. Pure: no React.
import { isMcpCallTitle, isStdin } from '../../../src/shared/agent/codex-request'
import type { OpenRequestEvent, PermissionOption } from '../../../src/shared/agent/events'
import { accessNotes, commandOf, jsonValue, permissionInputText, proposalOf, reasonLine } from '../../../src/shared/agent/permission-view'
import { formatAnswers, pickAnswers, type Question, type QuestionPick } from '../../../src/shared/agent/questions'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import { ALREADY_ANSWERED } from '../../../src/shared/ipc/assistant-home-view'
import { visible, visibleLines } from '../../../src/shared/visible'
import { type Replies, type Reply, replyIn, waitsOn } from './needs'
import { chatsPage, type ChatsPage, type NeedRow } from './projects'

/** One thing that waits in a Project: its row, and where it is answered. */
export function needIn(project: HomeProjectShown, id: string): { row: NeedRow; waits: ReturnType<typeof waitsOn> } | undefined {
  const { orchestrator, needs } = chatsPage(project, null)
  const ask = project.asks.find((one) => one.id === id)
  const row = [...(orchestrator?.needs ?? []), ...needs].find((one) => one.ask === id)
  return ask === undefined || row === undefined ? undefined : { row, waits: waitsOn(ask) }
}

const REPLY_WORDS: Readonly<Record<Reply['state'], string>> = { held: 'Sending', sending: 'Sending', sent: 'Answered', already: ALREADY_ANSWERED, failed: 'Not sent', unknown: 'Not known if your answer arrived' }

/** The page of a Project with what became of the answers given on this phone, on the rows they answer: the list of the computer says it later. */
export function withReplies(page: ChatsPage, { asks }: HomeProjectShown, computer: string, replies: Replies): ChatsPage {
  const told = (row: NeedRow): NeedRow => {
    const ask = asks.find(({ id }) => id === row.ask)
    const waits = ask === undefined ? null : waitsOn(ask)
    const reply = waits?.kind === 'request' ? replyIn(replies, { computer, session: waits.session, request: waits.request }) : undefined
    if (reply === undefined) return row
    return { ...row, word: REPLY_WORDS[reply.state], tone: reply.state === 'failed' ? 'stopped' : reply.state === 'unknown' ? 'waits' : 'quiet' }
  }
  return { ...page, needs: page.needs.map(told), orchestrator: page.orchestrator && { ...page.orchestrator, needs: page.orchestrator.needs.map(told) } }
}

export type Permission = Extract<OpenRequestEvent, { type: 'permission_request' }>

export interface PermissionShown {
  title: string
  /** What asks, when the title does not name it. */
  tool: string
  description: string
  /** The command, the files, or the whole input; empty for a proposal, which has `rows`. */
  code: string
  rows: { name: string; value: string; code: boolean }[]
  /** What else is allowed with it, and why it is asked, a line each. */
  notes: string[]
}

export function permissionShown(request: Permission): PermissionShown {
  const { toolName, input, subject, title, blockedPath } = request
  const proposal = proposalOf(request)
  const command = commandOf(toolName, input)
  const description = request.description ?? title
  const reason = request.reason === undefined ? null : reasonLine(request.reason)
  const notes = [
    ...(command?.cwd == null ? [] : [`In ${visible(command.cwd)}`]),
    ...accessNotes(toolName, input).map(({ text }) => text),
    // The window shows the rest of a long one in a tooltip; a phone has none.
    ...(reason === null ? [] : [`Why it asks: ${reason.tooltip ?? reason.text}`]),
    ...(blockedPath === null ? [] : [visible(blockedPath)]),
  ]
  if (proposal !== null) {
    const rows = [
      { name: 'Field', value: visible(proposal.field), code: true },
      { name: 'Now', value: jsonValue(proposal.current), code: true },
      { name: 'Proposed', value: jsonValue(proposal.proposed), code: true },
      { name: 'Reason', value: proposal.reason, code: false },
    ]
    return { title: 'Profile change proposed', tool: '', description: '', code: '', rows, notes }
  }
  return {
    title: command === null ? `Allow ${visible(subject)}?` : isStdin(toolName, input) ? 'Send this to a running command?' : 'Run this command?',
    tool: command === null || subject === command.command ? '' : visibleLines(subject),
    description: description === null ? '' : isMcpCallTitle(title) ? visible(description) : visibleLines(description),
    code: permissionInputText(toolName, input),
    rows: [],
    notes,
  }
}

/** What stands under the button of an option: for how long an Always allow holds. */
export function optionNote({ productWrite }: Permission, { kind }: PermissionOption): string {
  if (kind !== 'allow_always') return ''
  return productWrite === undefined ? 'for the rest of this Session' : `Product Session may write in ${visible(productWrite.folder)} from now on`
}

/** Whether every question has its answer. */
export const isAnswered = (questions: readonly Question[], picks: readonly QuestionPick[]): boolean => questions.every((question, at) => pickAnswers(question, picks[at]))

/** What the person answered, on one line: with several questions each by its short name. */
export function answerWords(questions: readonly Question[], picks: readonly QuestionPick[]): string {
  const given = formatAnswers(questions, picks)
  return questions.map(({ question, header }, at) => `${questions.length === 1 ? '' : `${header === '' ? at + 1 : header}: `}${given[question]!}`).join('; ')
}
