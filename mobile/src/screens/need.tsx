// One thing that waits for the person: what it is, whose, and its answer, and from it the way to the next one of all that waits on
// all computers (data/queue.ts). A permission and a question are read from their Session (data/needs.ts), a Ticket out of the
// Tickets of its Project (data/asks.ts), and what stands still is in the list itself. What this page cannot answer it leads to: a
// poll to its chat, anything else to the computer.
//
// Nothing here goes on by itself: the page stays at its thing, also when that waits no more, until the person presses Next.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { HomeAsk, HomeProjectShown } from '../../../src/shared/home/read'
import { ageOf } from '../../../src/shared/home/words'
import type { Pages } from '../App'
import { isRunning, resumeShown, unsureWords } from '../data/asks'
import { type ComputerHome, projectOf } from '../data/home'
import { needIn } from '../data/need-words'
import { type Answer, type AskPlace, askPlace, keyOf, type NeedPlace, type Way } from '../data/needs'
import { chatsPage, isOld, type NeedRow, saysAll, type Stands, standsOf } from '../data/projects'
import { roundOf, standing, whose } from '../data/queue'
import { home as lists, useNow, useProject } from '../data/use-home'
import { needs, usePicks, useReply, useRequest } from '../data/use-needs'
import { useQueue, useTicket, ways } from '../data/use-queue'
import { BarButton } from '../kit/bar-button'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Problem } from '../kit/problem'
import { Row } from '../kit/row'
import { TONE_COLOR } from '../kit/sign'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computers'
import { useLinks } from '../link/use-computers'
import { wordsFor } from '../link/words'
import { PermissionAnswers, PermissionShown } from './needs/cards/permission'
import { QuestionAnswers, QuestionShown } from './needs/cards/question'
import { AlreadyAnswered, ChatClosed, NotInTheList, ReplyShown, TicketSent } from './needs/cards/reply'
import { ResumeAnswers, ResumeAsked } from './needs/cards/resume'
import { TicketAnswers, TicketAsked } from './needs/cards/ticket'
import { OldList, OnTheComputer, useGone } from './project'

type Screen = NativeStackScreenProps<Pages, 'Need'>

export function NeedScreen({ navigation, route }: Screen) {
  const { computer, project, ask } = route.params
  const { rows, unsure } = useQueue()
  const here = `${computer} ${project} ${ask}`
  const [before, setBefore] = useState<readonly string[]>([])
  const round = useMemo(() => roundOf(before, rows, here, unsure), [before, rows, here, unsure])
  if (round.join('\n') !== before.join('\n')) setBefore(round)
  const { title: place, next, left } = standing(round, rows, here)
  // What does not wait any more has no place among those that do: then the title only says whose it is.
  const title = place === '' ? (projectOf(lists.get(), computer, project)?.name ?? '') : place
  const to = next?.key
  useLayoutEffect(() => {
    const go = next?.ask == null ? null : { computer: next.computer, project: next.project, ask: next.ask }
    navigation.setOptions({ title, headerRight: go === null ? undefined : () => <BarButton title="Next" onPress={() => navigation.setParams(go)} /> })
    // A row is another object with every change at a computer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, title, to])
  const onward =
    next?.ask == null ? (
      <Words look="small" color="muted" testID="need-last">
        {unsure.length === 0 ? 'Nothing else waits for you here.' : 'Nothing else is in the list now.'}
      </Words>
    ) : (
      <Button title="Next" note={left === 1 ? '1 more waits' : `${left} more wait`} onPress={() => navigation.setParams({ computer: next.computer, project: next.project, ask: next.ask! })} />
    )
  return <Thing key={here} navigation={navigation} route={route} onward={onward} />
}

/** `onward`: what stands under an answer that was given, and under a thing that waits no more. */
function Thing({ navigation, route, onward }: Screen & { onward: ReactNode }) {
  const { computer, project: id, ask } = route.params
  const { view, home, project } = useProject(route.params)
  const { computers } = useLinks()
  const now = useNow()
  useGone(navigation, view === undefined || project === undefined)
  const found = useMemo(() => (project === undefined ? undefined : needIn(project, ask)), [project, ask])
  // The list has it no more once it is answered, and the page still says what it was and what became of the answer.
  const [last, setLast] = useState(found)
  if (found !== undefined && found !== last) setLast(found)
  const need = found ?? last
  const listed = found !== undefined
  const seen = view === undefined || project === undefined ? 'unsure' : standsOf(project, listed, isOld(view, home))
  // What is known to be over stays so when the next list does not say it.
  const [over, setOver] = useState(false)
  if (over ? listed : seen === 'gone') setOver(!over)
  const stands = over && !listed ? 'gone' : seen
  if (view === undefined || project === undefined) return null
  if (need === undefined) {
    return (
      <Page>
        {stands === 'gone' ? <Words testID="need-gone">This does not wait for you any more.</Words> : <NotInTheList note={unsureWords(view.name, project.asksMore)} />}
        {onward}
      </Page>
    )
  }
  const { row, waits } = need
  // A Ticket has no chat of its own: its answer goes to the Orchestrator.
  const { node, session, title } = waits.kind === 'ticket' ? (chatsPage(project, null).orchestrator?.chat ?? row) : row
  const chat = node !== null && (
    <Card>
      <Row testID="open-chat" leads title="Open the chat" note={`${project.name}, ${title}`} onPress={() => navigation.navigate('Chat', { computer, project: id, node, session, title })} />
    </Card>
  )
  const place = askPlace(computer, id, need.ask)
  const parts = { view, home, project, row, stands, chat, onward }
  return (
    <Page>
      <Words look="state" color={TONE_COLOR[row.tone]} testID="need-word">
        {[row.word, whose(project.name, view, computers), ...(row.at === null ? [] : [ageOf(row.at, now)])].join(', ')}
      </Words>
      {waits.kind === 'request' ? (
        <Request key={waits.request} place={{ computer, session: waits.session, request: waits.request }} {...parts} />
      ) : waits.kind === 'ticket' ? (
        <Ticket key={keyOf(place)} place={place} ask={need.ask} {...parts} />
      ) : waits.kind === 'resume' ? (
        <Resume key={keyOf(place)} place={place} ask={need.ask} {...parts} />
      ) : (
        <>
          <View style={styles.head}>
            {row.title !== '' && (
              <Words look="section" testID="need-title">
                {row.title}
              </Words>
            )}
            <Words testID="need-text">{row.line}</Words>
          </View>
          <OldList view={view} home={home} />
          {chat}
          {stands === 'waits' ? (
            (waits.kind === 'other' || node === null) && <OnTheComputer view={view} project={project} />
          ) : (
            <>
              {stands === 'gone' ? <AlreadyAnswered note={GONE} /> : <NotInTheList note={unsureWords(view.name, project.asksMore)} />}
              {onward}
            </>
          )}
        </>
      )}
    </Page>
  )
}

interface Parts {
  view: ComputerView
  home: ComputerHome
  project: HomeProjectShown
  row: NeedRow
  /** Whether it still waits, by the list of the computer. */
  stands: Stands
  chat: ReactNode
  onward: ReactNode
}

/** Of a thing that is no request, that is over and that nothing was pressed for here. */
const GONE = 'Somebody did it on the computer, or it does not wait for you any more.'

/** With Read only there is no button and no field, and these words say why. */
const ReadOnly = ({ view }: { view: ComputerView }) =>
  view.state === 'on' && view.access === 'read' ? (
    <Words look="small" color="muted" testID="need-note-access">
      {wordsFor(view).long}
    </Words>
  ) : null

/** A permission or a question: what it asks, the way to its chat, and its answer at the end, where the thumb is. */
function Request({ place, view, home, project, row, stands, chat, onward }: Parts & { place: NeedPlace }) {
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
          {request !== undefined && request !== null && <ReadOnly view={view} />}
          {request !== undefined && request !== null && may && (request.type === 'permission_request' ? <PermissionAnswers request={request} opened={opened} disabled={disabled} onAnswer={answer} /> : <QuestionAnswers request={request} picks={picks} disabled={disabled} onAnswer={answer} />)}
        </>
      )}
      {fields && chat}
    </>
  )
}

/** What a thing that is no request can be asked now, and what became of its answer. */
function useAsk(place: AskPlace, { view, home, stands }: Pick<Parts, 'view' | 'home' | 'stands'>) {
  const reply = useReply(place)
  const own = usePicks(place)?.[0]?.other ?? ''
  const [at] = useState(place)
  useEffect(() => () => needs.read(at), [at])
  const failed = reply?.state === 'failed'
  const waits = stands === 'waits' && (reply === undefined || failed)
  return {
    reply,
    waits,
    may: waits && view.access === 'all',
    disabled: view.state !== 'on' || isOld(view, home),
    own,
    onOwn: (text: string): void => needs.pick(place, [{ selected: [], other: text }]),
    act: (way: Way, words: string): void => needs.act(place, way, words),
  }
}

/** What became of the answer, in the place of the buttons, or why the last one did not go, over them. */
function Became({ place, asked: { reply, waits, disabled }, act = false, view, project, stands, onward, again }: { place: AskPlace; asked: ReturnType<typeof useAsk>; act?: boolean; again: string } & Pick<Parts, 'view' | 'project' | 'stands' | 'onward'>) {
  if (waits) return <Problem text={reply?.state === 'failed' ? reply.problem : ''} testID="need-problem" />
  return (
    <>
      {reply !== undefined && <ReplyShown reply={reply} name={view.name} act={act} gone={reply.state === 'failed' ? (stands === 'gone' ? 'It does not wait any more.' : '') : GONE} onUndo={() => needs.undo(place)} />}
      {reply === undefined && stands === 'gone' && <AlreadyAnswered note={GONE} />}
      {(reply === undefined || reply.state === 'failed') && stands === 'unsure' && <NotInTheList note={unsureWords(view.name, project.asksMore)} />}
      {stands === 'waits' && (reply?.state === 'unknown' || reply?.state === 'taken') && view.access === 'all' && (
        <Button title={again} note={`When you have seen that it ${reply.state === 'taken' ? 'was not done' : 'did not arrive'}`} look="plain" disabled={disabled} onPress={() => needs.again(place)} />
      )}
      {onward}
    </>
  )
}

function Ticket({ place, ask, ...parts }: Parts & { place: AskPlace; ask: HomeAsk }) {
  const { view, home, project, row, stands, chat, onward } = parts
  const { shown, problem, again } = useTicket(view, project.path, ask)
  const asked = useAsk(place, { view, home, stands })
  /** An answer that the Ticket does not show after a day may be sent once more. */
  const [anew, setAnew] = useState(false)
  const sent = stands === 'waits' && asked.reply === undefined && ask.known ? (ask.sent?.state ?? null) : null
  const waits = asked.waits && (sent === null || anew)
  const none = project.orchestrator?.sessionId == null
  const disabled = asked.disabled || none
  const unread = problem !== '' ? problem : shown === null ? 'it does not find the Ticket' : ''
  const field = waits && asked.may && shown != null && shown.form !== 'action'
  return (
    <>
      {shown == null ? <Words testID="need-text">{row.line}</Words> : <TicketAsked shown={shown} />}
      {!field && chat}
      <OldList view={view} home={home} />
      {sent === 'sent' ? (
        <>
          <TicketSent />
          {onward}
        </>
      ) : sent === 'not-recorded' && !anew ? (
        <>
          <Words testID="need-not-recorded">Your answer was sent, and the Ticket did not change in 24 hours.</Words>
          <ReadOnly view={view} />
          {asked.may && <Button title="Send again" look="plain" disabled={disabled} onPress={() => setAnew(true)} />}
        </>
      ) : (
        <Became place={place} asked={asked} view={view} project={project} stands={stands} onward={onward} again="Answer again" />
      )}
      {waits && (
        <>
          {unread !== '' && (
            <View>
              <Problem text={`${view.name} does not give the Ticket: ${unread}`} testID="need-unread" />
              <Button title="Try again" look="plain" onPress={again} />
            </View>
          )}
          <ReadOnly view={view} />
          {none && !asked.disabled && (
            <Words look="small" color="text2" testID="need-no-orchestrator">
              {`The Orchestrator is not running. Open it on ${view.name} to answer.`}
            </Words>
          )}
          {isRunning(project) && asked.may && (
            <Words look="small" color="text2" testID="need-running">
              Autopilot runs: your answer waits in its queue and changes the run.
            </Words>
          )}
          {shown != null &&
            (asked.may ? (
              <TicketAnswers shown={shown} own={asked.own} disabled={disabled} onOwn={asked.onOwn} onAnswer={(answer, words) => asked.act(ways.ticket(place, shown, answer), words)} />
            ) : (
              <TicketAnswers shown={shown} own="" disabled onOwn={null} onAnswer={null} />
            ))}
        </>
      )}
      {field && chat}
    </>
  )
}

function Resume({ place, ask, view, home, project, stands, chat, onward }: Parts & { place: AskPlace; ask: HomeAsk }) {
  const asked = useAsk(place, { view, home, stands })
  if (!ask.known) return null
  const shown = resumeShown(ask, view.name)
  const { waits, may, disabled, own, onOwn, act } = asked
  return (
    <>
      {/* The title of a run has its Epic already. */}
      <ResumeAsked shown={shown} name={ask.target.kind === 'run' ? '' : ask.title} text={ask.text} />
      {chat}
      <OldList view={view} home={home} />
      <Became place={place} asked={asked} act view={view} project={project} stands={stands} onward={onward} again="Press again" />
      {waits && <ReadOnly view={view} />}
      {may && <ResumeAnswers shown={shown} own={own} disabled={disabled} onOwn={onOwn} onPress={(one, words) => act(ways.resume(place, ask, one, own), words)} />}
    </>
  )
}

const styles = StyleSheet.create({ head: { gap: 6 } })
