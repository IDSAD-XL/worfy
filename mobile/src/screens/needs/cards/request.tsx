// A permission or a question that waits: what it asks, and its answer at the end, where the thumb is. The same on the page of the thing
// and in its chat, with the same answer (data/needs.ts keeps one for each request): what is pressed in one place is pressed in both.
import { type ReactNode, useEffect, useState } from 'react'
import { View } from 'react-native'
import type { HomeProjectShown } from '../../../../../src/shared/home/read'
import type { ComputerHome } from '../../../data/home'
import type { Answer, NeedPlace } from '../../../data/needs'
import { isOld, type NeedRow, saysAll, type Stands } from '../../../data/projects'
import { needs, usePicks, useReply, useRequest } from '../../../data/use-needs'
import { Button } from '../../../kit/button'
import { Problem } from '../../../kit/problem'
import { Words } from '../../../kit/words'
import type { ComputerView } from '../../../link/computers'
import { wordsFor } from '../../../link/words'
import { OldList, OnTheComputer } from '../../project'
import { PermissionAnswers, PermissionShown } from './permission'
import { QuestionAnswers, QuestionShown } from './question'
import { AlreadyAnswered, ChatClosed, ReplyShown } from './reply'

export interface Parts {
  view: ComputerView
  home: ComputerHome
  project: HomeProjectShown
  row: NeedRow
  /** Whether it still waits, by the list of the computer. */
  stands: Stands
  /** The way to its chat, and to the next thing. */
  chat: ReactNode
  onward: ReactNode
}

/** With Read only there is no button and no field, and these words say why. */
export const ReadOnly = ({ view }: { view: ComputerView }) =>
  view.state === 'on' && view.access === 'read' ? (
    <Words look="small" color="muted" testID="need-note-access">
      {wordsFor(view).long}
    </Words>
  ) : null

/** `inChat`: it stands in its chat, which says by itself how the computer is and shows an answer that went. */
export function Request({ place, view, home, project, row, stands, chat, onward, inChat = false }: Parts & { place: NeedPlace; inChat?: boolean }) {
  const { computer, session, request: id } = place
  const old = isOld(view, home)
  // The computer sends only the first of many things that wait: what is not among them may wait all the same.
  const cut = !saysAll(project) || project.counts.waits > project.asks.length
  const { end, request, problem, again } = useRequest(view, place, stands === 'waits', old || cut)
  /** The long texts of the request that are open: while one is not, nobody can allow it. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const reply = useReply(place)
  const picks = usePicks(place) ?? []
  useEffect(() => () => needs.read({ computer, session, request: id }), [computer, session, id])
  const failed = reply?.state === 'failed'
  // With Read only there is no button and no field: the words of the page say why. By an old list nothing is pressed.
  const asks = end === null && (reply === undefined || failed)
  const may = asks && view.access === 'all'
  const disabled = view.state !== 'on' || old
  // Nothing stands between the field of a question and its Send.
  const fields = may && request?.type === 'question_request'
  const answer = (given: Answer, words: string): void => needs.answer(place, given, words)
  const Ended = end === 'closed' ? ChatClosed : AlreadyAnswered
  if (inChat && stands !== 'waits' && reply?.state === 'sent') return null
  return (
    <>
      {request === undefined || request === null ? (
        <Words testID="need-text">{row.line}</Words>
      ) : request.type === 'permission_request' ? (
        <PermissionShown request={request} opened={opened} onOpen={(text) => setOpened(new Set(opened).add(text))} />
      ) : (
        <QuestionShown request={request} picks={picks} disabled={disabled} onPick={may ? (next) => needs.pick(place, next) : null} onAnswer={answer} />
      )}
      {!fields && chat}
      {!inChat && <OldList view={view} home={home} />}
      {reply !== undefined && !failed && <ReplyShown reply={reply} name={view.name} onUndo={() => needs.undo(place)} />}
      {end !== null && (reply === undefined || failed) && <Ended words={reply?.words} />}
      {!asks && onward}
      {asks && (
        <>
          <Problem text={failed ? reply.problem : ''} testID="need-problem" />
          {request === null && <OnTheComputer view={view} project={project} />}
          {request === undefined && problem !== '' && (
            <View>
              <Problem text={`${view.name} does not say what it asks: ${problem}`} testID="need-unread" />
              <Button title="Try again" look="plain" onPress={again} />
            </View>
          )}
          {request !== undefined && request !== null && !inChat && <ReadOnly view={view} />}
          {request !== undefined && request !== null && may && (request.type === 'permission_request' ? <PermissionAnswers request={request} opened={opened} disabled={disabled} onAnswer={answer} /> : <QuestionAnswers request={request} picks={picks} disabled={disabled} onAnswer={answer} />)}
        </>
      )}
      {fields && chat}
    </>
  )
}
