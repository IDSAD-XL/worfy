// A chat: what was said, what its agent does now, what in it waits for the person, and the field to write to it. It is read and
// followed by src/data/chats.ts; what a person can do here now, src/data/chat-page.ts says.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { type PropsWithChildren, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Round } from '../../../src/shared/polls/round'
import type { Pages } from '../App'
import type { ChatLine } from '../data/chat-lines'
import { footOf, jumpOf } from '../data/chat-page'
import { pollCan, type PollEntry } from '../data/polls'
import { awayWord, type ChatPage, chatPage, isOld } from '../data/projects'
import { type OpenChat, useChat } from '../data/use-chat'
import { useNow, useProject } from '../data/use-home'
import { useMeasure } from '../data/use-measure'
import { MenuButton } from '../kit/bar-button'
import { Button } from '../kit/button'
import { Composer } from '../kit/composer'
import { EndList, type EndListRef } from '../kit/end-list'
import { KeyboardPage } from '../kit/keyboard-page'
import { Opened, type OpenedThings } from '../kit/opened'
import { Reveal } from '../kit/page'
import { Problem } from '../kit/problem'
import { OrchestratorSign, Sign, TONE_COLOR } from '../kit/sign'
import { size, useTheme } from '../kit/theme'
import { Fixed, Words } from '../kit/words'
import { ChatLineView, isStamped } from './chat-line'
import { ChatWaits } from './chat-waits'
import { Polls, type PollsHere } from './needs/cards/poll'
import { OldList, useGone } from './project'

/** An answer to a round of questions that the chat does not show after so many milliseconds may be lost: its queue was emptied. */
const LOST = 10_000
/** Each round is a page of its own: none is drawn into the place of another. */
const kindOf = ({ kind, key }: ChatLine): string => (kind === 'poll' ? key : kind)
/** A view, though an empty one: without any iOS shows the title of the page itself. */
const NO_TITLE = () => <View style={styles.noTitle} />

export function ChatScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Chat'>) {
  const { computer, project: id, node, session, title } = route.params
  const { view, home, project } = useProject(route.params)
  const chat = useChat({ computer, project: id, node, session })
  const list = useRef<EndListRef>(null)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const theme = useTheme()
  const measured = useMeasure(chat.lines.length > 0)
  useGone(navigation, view === undefined || project === undefined)

  const old = view === undefined || isOld(view, home)
  // `/clear` gives it another history, Continue a Node.
  const [nodeNow, sessionNow] = [chat.node ?? node, chat.session ?? session]
  const listed = project === undefined ? null : chatPage(project, { node: nodeNow, session: sessionNow }, old)
  // One that was just started runs before any list says so.
  const page = listed !== null && !listed.live && chat.runs === true ? { ...listed, tone: 'works' as const, word: 'Starts' } : listed
  // Its agent may give it another name while the page is open.
  const name = page === null || page.title === '' ? title : page.title
  const orchestrator = page?.orchestrator === true
  useEffect(() => {
    // The name stands on the page itself, whole; the title is for the list of pages behind the back button.
    navigation.setOptions({ title: name, headerTitle: NO_TITLE, headerStyle: { backgroundColor: orchestrator ? theme.orchTint : theme.bg }, headerTintColor: orchestrator ? theme.orchText : theme.accent })
  }, [navigation, name, orchestrator, theme])
  useEffect(() => navigation.setOptions({ headerRight: () => <MenuButton label="Menu of the chat" onPress={() => navigation.navigate('ChatMenu', { computer, project: id, node: nodeNow, session: sessionNow, title: name })} /> }), [navigation, computer, id, nodeNow, sessionNow, name])

  const open = useCallback((key: string) => setOpened((all) => (all.has(key) ? new Set([...all].filter((one) => one !== key)) : new Set([...all, key]))), [])
  /** The rest of a text of thousands of lines: the person reads on where they are. */
  const openLong = useCallback((key: string) => (list.current?.stay(), open(key)), [open])
  const things = useMemo(() => ({ all: opened, onOpen: openLong }), [opened, openLong])
  const draw = useCallback((line: ChatLine, before: ChatLine | undefined) => <ChatLineView line={line} stamped={isStamped(line, before)} open={opened.has(line.key)} onOpen={line.kind === 'me' ? openLong : open} />, [opened, open, openLong])
  const { asked, fresh, turn, runs, draft, fill, answer } = chat
  const now = useNow()
  const polls = useMemo((): PollsHere | null => {
    if (view === undefined) return null
    const can = (round: Round) => pollCan(round, { view, home, asked, chat: { fresh, turn, runs }, busy: draft.sent !== null })
    const isLost = (round: Round, { message, at }: PollEntry): boolean => message !== null && now - at > LOST && can(round).send
    return { entries: draft.polls, sent: draft.sent, can, isLost, fill, send: answer }
  }, [view, home, asked, fresh, turn, runs, draft.polls, draft.sent, fill, answer, now])
  const waits = chat.lines.findLastIndex((line) => line.kind === 'poll' && line.stands.is === 'open')
  const pollKey = waits === -1 ? '' : chat.lines[waits]!.key
  // A word of the agent may stand under it.
  const near = waits !== -1 && waits >= chat.lines.length - 2
  const toPoll = useCallback(() => list.current?.toRow(pollKey), [pollKey])
  // Opened from a round that waits: straight to it, once it is there.
  const jump = useRef(route.params.poll === true)
  const to = jumpOf(chat, pollKey !== '')
  useEffect(() => {
    if (!jump.current || to === 'wait') return
    jump.current = false
    if (to === 'go') toPoll()
  }, [to, toPoll])
  const reveal = useCallback(() => list.current?.toEnd(), [])
  if (view === undefined || project === undefined || page === null) return null

  const { lines, problem, read } = chat
  // Without a connection its own words say why.
  const words = lines.length > 0 ? '' : problem !== '' ? '' : read ? 'Nothing was said here yet.' : awayWord(view) === '' ? 'Reading the chat\u2026' : 'The phone has not read this chat yet.'
  const send = (): void => {
    chat.send()
    list.current?.toEnd()
  }
  return (
    <KeyboardPage
      foot={
        <Fixed>
          <Foot chat={chat} foot={footOf(view, old, page.live, chat, chat.draft)} orchestrator={orchestrator} onSend={send} />
        </Fixed>
      }
    >
      <Fixed>
        <View style={[styles.head, { borderColor: theme.hair, backgroundColor: orchestrator ? theme.orchTint : theme.bg }]}>
          <View style={styles.name}>
            {orchestrator && <OrchestratorSign />}
            <Words look="head" color={orchestrator ? 'orchText' : 'text'} testID="chat-title">
              {name}
            </Words>
          </View>
          <State page={page} old={old} project={project.name} />
          <OldList view={view} home={home} />
          {measured !== '' && (
            <Words look="tiny" color="muted" testID="measured">
              {measured}
            </Words>
          )}
        </View>
      </Fixed>
      <View style={[styles.grow, old && styles.pale]}>
        <Around things={things} polls={polls} reveal={reveal}>
          <EndList
            ref={list}
            testID="chat"
            rows={lines}
            draw={draw}
            kindOf={kindOf}
            extra={opened}
            head={<Above above={chat.above} name={view.name} can={!old} onEarlier={chat.earlier} />}
            foot={
              <View style={styles.foot}>
                {words !== '' && (
                  <Words look="line" color="muted" testID="chat-empty">
                    {words}
                  </Words>
                )}
                {chat.now !== null && !old && (
                  <View style={styles.now}>
                    <Sign tone="works" />
                    <Words look="line" color="workingText" lines={2} testID="chat-now">
                      {chat.now.text}
                    </Words>
                  </View>
                )}
                <ChatWaits view={view} home={home} project={project} needs={page.needs} chat={chat} near={near} onNeed={(ask) => navigation.navigate('Need', { computer, project: id, ask })} onPoll={toPoll} />
                <Problem text={problem === '' ? '' : read ? problem : `The chat could not be read: ${problem}`} testID="chat-problem" />
              </View>
            }
          />
        </Around>
      </View>
    </KeyboardPage>
  )
}

/** What the lines and the cards under them take from their page. */
const Around = ({ things, polls, reveal, children }: PropsWithChildren<{ things: OpenedThings; polls: PollsHere | null; reveal: () => void }>) => (
  <Opened value={things}>
    <Polls value={polls}>
      <Reveal value={reveal}>{children}</Reveal>
    </Polls>
  </Opened>
)

/** How the chat is, and in which Project. */
function State({ page: { tone, word }, old, project }: { page: ChatPage; old: boolean; project: string }) {
  return (
    <View style={styles.state} accessible testID="chat-state" accessibilityLabel={`${word}, ${project}`}>
      <Sign tone={old ? 'quiet' : tone} />
      <View style={styles.grow}>
        <Words look="small" color="text2">
          <Words look="state" color={old ? 'muted' : TONE_COLOR[tone]}>
            {word}
          </Words>
          {`, ${project}`}
        </Words>
      </View>
    </View>
  )
}

/** What stands over the first line: the way to what was said before it. */
function Above({ above, name, can, onEarlier }: { above: OpenChat['above']; name: string; can: boolean; onEarlier: () => void }) {
  if (above === 'nothing') return null
  return (
    <View style={styles.above}>
      {above === 'cut' ? (
        <Words look="tiny" color="muted" testID="chat-cut">
          {`What was said before is on ${name}`}
        </Words>
      ) : (
        <Button small title={above === 'reading' ? 'Reading\u2026' : 'Load earlier'} look="plain" disabled={!can || above === 'reading'} onPress={onEarlier} />
      )}
    </View>
  )
}

function Foot({ chat, foot, orchestrator, onSend }: { chat: OpenChat; foot: ReturnType<typeof footOf>; orchestrator: boolean; onSend: () => void }) {
  const [starting, setStarting] = useState(false)
  const [refusal, setRefusal] = useState('')
  const resume = async (): Promise<void> => {
    setStarting(true)
    setRefusal('')
    try {
      await chat.resume()
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error))
    }
    setStarting(false)
  }
  const { shows, words, bad, unknown, can } = foot
  return (
    <View style={styles.field}>
      {bad ? (
        <Problem text={words} testID="chat-words" />
      ) : (
        words !== '' && (
          <Words look="small" color="muted" testID="chat-words">
            {words}
          </Words>
        )
      )}
      {unknown && (
        <View style={styles.settle}>
          <Button small look="plain" title="Put it back" onPress={() => chat.settle('back')} />
          <Button small look="plain" title="It arrived" onPress={() => chat.settle('away')} />
        </View>
      )}
      {shows === 'closed' && (
        <>
          <Problem text={refusal} testID="chat-refusal" />
          <Button title={starting ? 'Starting\u2026' : 'Continue'} disabled={!can || starting} onPress={() => void resume()} />
        </>
      )}
      {shows === 'field' && <Composer label={orchestrator ? 'Message to the Orchestrator' : 'Message'} text={chat.draft.text} onText={chat.type} onSend={onSend} can={can} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: size.page, paddingBottom: 10, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth },
  noTitle: { width: 1, height: 1 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: -3 },
  grow: { flex: 1 },
  pale: { opacity: 0.75 },
  above: { alignItems: 'center', paddingBottom: 20 },
  foot: { gap: 14 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: -3 },
  field: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  settle: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
