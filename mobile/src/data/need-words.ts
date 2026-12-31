// What the page of one request says, apart from how it looks. What is read out of a permission is src/shared/agent/permission-view.ts,
// the same as in the window of worfy. Pure: no React.
import { isMcpCallTitle, isStdin } from '../../../src/shared/agent/codex-request'
import type { OpenRequestEvent, PermissionOption } from '../../../src/shared/agent/events'
import { accessNotes, commandOf, filesOf, jsonValue, permissionInputText, proposalOf, reasonLine } from '../../../src/shared/agent/permission-view'
import { formatAnswers, pickAnswers, type Question, type QuestionPick } from '../../../src/shared/agent/questions'
import type { HomeAsk, HomeProjectShown } from '../../../src/shared/home/read'
import { ALREADY_ANSWERED } from '../../../src/shared/ipc/assistant-home-view'
import { visible, visibleLines } from '../../../src/shared/visible'
import { placeOf, type Replies, type Reply, replyIn, shownOf, waitsOn } from './needs'
import { chatsPage, type ChatsPage, type NeedRow, type Tone } from './projects'

export interface NeedFound {
  ask: HomeAsk
  row: NeedRow
  waits: ReturnType<typeof waitsOn>
}
/** One thing that waits in a Project: its row, and where it is answered. */
export function needIn(project: HomeProjectShown, id: string): NeedFound | undefined {
  const { orchestrator, needs } = chatsPage(project, null)
  const ask = project.asks.find((one) => one.id === id)
  const row = [...(orchestrator?.needs ?? []), ...needs].find((one) => one.ask === id)
  return ask === undefined || row === undefined ? undefined : { ask, row, waits: waitsOn(ask) }
}

const REPLY_WORDS: Readonly<Record<Reply['state'], string>> = { held: 'Sending', sending: 'Sending', sent: 'Answered', taken: 'Not done yet', already: ALREADY_ANSWERED, failed: 'Not sent', unknown: 'Not known if your answer arrived' }

/** What a row says of an answer that was given on this phone. */
export const replyWord = ({ state }: Reply): { word: string; tone: Tone } => ({ word: REPLY_WORDS[state], tone: state === 'failed' ? 'stopped' : state === 'unknown' || state === 'taken' ? 'waits' : 'quiet' })

/** The page of a Project with what became of the answers given on this phone, on the rows they answer: the list of the computer says it later. */
export function withReplies(page: ChatsPage, { id: project, asks }: HomeProjectShown, computer: string, replies: Replies): ChatsPage {
  const told = (row: NeedRow): NeedRow => {
    const ask = asks.find(({ id }) => id === row.ask)
    const reply = ask === undefined ? undefined : replyIn(replies, placeOf(computer, project, ask))
    return reply === undefined ? row : { ...row, ...replyWord(reply) }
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

/** `files`: null for changes of a form worfy does not know. */
const changeTitle = (title: string | null, files: string[] | null): string => (title !== null ? visible(title) : files === null ? 'Change files?' : `Change ${files.length} ${files.length === 1 ? 'file' : 'files'}?`)

export function permissionShown(request: Permission): PermissionShown {
  const { toolName, input, subject, title, blockedPath } = request
  const proposal = proposalOf(request)
  const command = commandOf(toolName, input)
  // The subject of a change of files is all of them in one line: the list under the title names each, and once.
  const change = toolName === 'fileChange'
  const description = request.description ?? (change ? null : title)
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
    title: change ? changeTitle(title, filesOf(toolName, input)) : command === null ? `Allow ${visible(subject)}?` : isStdin(toolName, input) ? 'Send this to a running command?' : 'Run this command?',
    tool: command === null || subject === command.command ? '' : visibleLines(subject),
    description: description === null ? '' : isMcpCallTitle(title) ? visible(description) : visibleLines(description),
    code: permissionInputText(toolName, input),
    rows: [],
    notes,
  }
}

/** Whether a part of what the page shows of a request is still hidden behind "Show the other ... characters". `opened`: the texts the person has opened. */
export function hidesPart(request: Permission, opened: ReadonlySet<string>): boolean {
  const { title, tool, description, code, rows, notes } = permissionShown(request)
  return [title, tool, description, code, ...rows.map(({ value }) => value), ...notes].some((text) => shownOf(text, opened.has(text)).left > 0)
}
/** Nobody allows what they could not read; to refuse it nobody has to read it whole. */
export const canPress = (kind: PermissionOption['kind'], hides: boolean): boolean => kind === 'deny' || !hides
export const HIDDEN = 'Some of it is still hidden. Show all of it before you allow it.'

/** What stands under the button of an option: for how long an Always allow holds. */
export function optionNote({ productWrite }: Permission, { kind }: PermissionOption): string {
  if (kind !== 'allow_always') return ''
  return productWrite === undefined ? 'for the rest of this Session' : `Product Session may write in ${visible(productWrite.folder)} from now on`
}

/** Whether every question has its answer. */
export const isAnswered = (questions: readonly Question[], picks: readonly QuestionPick[]): boolean => questions.every((question, at) => pickAnswers(question, picks[at]))

/** What the person answered, on one line: with several questions each by its short name. */
export function answerWords(questions: readonly Question[], picks: readonly QuestionPick[]): string {
  // Each by itself: formatAnswers keys the answers by the text of the question, and Masking may give two the same one.
  const given = (question: Question, at: number): string => formatAnswers([question], [picks[at]!])[question.question]!
  return questions.map((question, at) => `${questions.length === 1 ? '' : `${question.header === '' ? at + 1 : question.header}: `}${given(question, at)}`).join('; ')
}
