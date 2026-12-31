// One thing that waits for the person: what it is, whose, and its answer. A permission and a question are read from their Session
// and answered here, without the chat (data/needs.ts, needs/cards). What this page cannot answer yet it leads to: a poll to its
// chat, anything else to the computer.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import { ageOf } from '../../../src/shared/home/words'
import type { Pages } from '../App'
import type { ComputerHome } from '../data/home'
import { needIn } from '../data/need-words'
import type { Answer, NeedPlace } from '../data/needs'
import { isOld, type NeedRow } from '../data/projects'
import { useNow, useProject } from '../data/use-home'
import { needs, usePicks, useReply, useRequest } from '../data/use-needs'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Problem } from '../kit/problem'
import { Row } from '../kit/row'
import { TONE_COLOR } from '../kit/sign'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computers'
import { wordsFor } from '../link/words'
import { PermissionAnswers, PermissionShown } from './needs/cards/permission'
import { QuestionAnswers, QuestionShown } from './needs/cards/question'
import { AlreadyAnswered, ChatClosed, ReplyShown } from './needs/cards/reply'
import { OldList, OnTheComputer, useGone } from './project'

export function NeedScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Need'>) {
  const { computer, project: id, ask } = route.params
  const { view, home, project } = useProject(route.params)
  const now = useNow()
  useGone(navigation, view === undefined || project === undefined)
  const found = useMemo(() => (project === undefined ? undefined : needIn(project, ask)), [project, ask])
  // The list has it no more once it is answered, and the page still says what it was and what became of the answer.
  const [last, setLast] = useState(found)
  if (found !== undefined && found !== last) setLast(found)
  const need = found ?? last
  if (view === undefined || project === undefined) return null
  if (need === undefined) {
    return (
      <Page>
        <Words testID="need-gone">This does not wait for you any more.</Words>
      </Page>
    )
  }
  const { row, waits } = need
  const { node, session, title } = row
  const chat = node !== null && (
    <Card>
      <Row testID="open-chat" leads title="Open the chat" note={`${project.name}, ${title}`} onPress={() => navigation.navigate('Chat', { computer, project: id, node, session, title })} />
    </Card>
  )
  return (
    <Page>
      <Words look="state" color={TONE_COLOR[row.tone]} testID="need-word">
        {row.at === null ? row.word : `${row.word}, ${ageOf(row.at, now)}`}
      </Words>
      {waits.kind === 'request' ? (
        <Request key={waits.request} place={{ computer, session: waits.session, request: waits.request }} view={view} home={home} project={project} row={row} listed={found !== undefined} chat={chat} />
      ) : (
        <>
          <Words testID="need-text">{row.line}</Words>
          <OldList view={view} home={home} />
          {chat}
          {(waits.kind === 'other' || node === null) && <OnTheComputer view={view} project={project} />}
        </>
      )}
    </Page>
  )
}

interface RequestProps {
  place: NeedPlace
  view: ComputerView
  home: ComputerHome
  project: HomeProjectShown
  row: NeedRow
  /** Whether the list of the computer still has it. */
  listed: boolean
  chat: React.ReactNode
}

/** A permission or a question: what it asks, the way to its chat, and its answer at the end, where the thumb is. */
function Request({ place, view, home, project, row, listed, chat }: RequestProps) {
  const { computer, session, request: id } = place
  const old = isOld(view, home)
  // The computer sends only the first of many things that wait: what is not among them may wait all the same.
  const cut = project.counts.waits > project.asks.length
  const { end, request, problem, again } = useRequest(view, place, listed, old || cut)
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
      <OldList view={view} home={home} />
      {reply !== undefined && !failed && <ReplyShown reply={reply} name={view.name} onUndo={() => needs.undo(place)} />}
      {end !== null && (reply === undefined || failed) && <Ended words={reply?.words} />}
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
          {request !== undefined && request !== null && view.state === 'on' && view.access === 'read' && (
            <Words look="small" color="muted" testID="need-note-access">
              {wordsFor(view).long}
            </Words>
          )}
          {request !== undefined && request !== null && may && (request.type === 'permission_request' ? <PermissionAnswers request={request} opened={opened} disabled={disabled} onAnswer={answer} /> : <QuestionAnswers request={request} picks={picks} disabled={disabled} onAnswer={answer} />)}
        </>
      )}
      {fields && chat}
    </>
  )
}
