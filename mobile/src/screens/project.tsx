// One Project: how it is, its Autopilot, its Orchestrator, and its chats by what they need. The title shrinks into the bar as the
// page scrolls. Its other pages (what the Project is about, its Results) come with their own Tickets: no empty one is shown.
import { useIsFocused } from '@react-navigation/native'
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack'
import { useCallback, useEffect, useMemo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import { homeState } from '../../../src/shared/home/state'
import { ageOf, projectWord, runWords, waveWords } from '../../../src/shared/home/words'
import type { Pages } from '../App'
import { type Act, actsOf } from '../data/autopilot'
import type { ComputerHome } from '../data/home'
import { withReplies } from '../data/need-words'
import { awayWord, type ChatRow, chatsPage, isOld, type NeedRow, oldWords, TONES } from '../data/projects'
import { autopilot, type Place, useDoing, useEarlier, useNow, useProject } from '../data/use-home'
import { useReplies } from '../data/use-needs'
import { BarButton } from '../kit/bar-button'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { List, type Section } from '../kit/list'
import { Problem } from '../kit/problem'
import { Leads, Row } from '../kit/row'
import { OrchestratorSign, TONE_COLOR } from '../kit/sign'
import { size, useStacked, useTheme } from '../kit/theme'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computers'
import { timeOf, wordsFor } from '../link/words'

type Navigation = NativeStackNavigationProp<Pages>

/** Goes back to the first page once the phone has nothing of the Project any more: it is gone there, or the access is. */
export function useGone(navigation: Navigation, gone: boolean): void {
  const focused = useIsFocused()
  useEffect(() => {
    if (gone && focused) navigation.popToTop()
  }, [gone, focused, navigation])
}

export function ProjectScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Project'>) {
  const { computer, project: id } = route.params
  const place = useMemo(() => ({ computer, project: id }), [computer, id])
  const { view, home, project } = useProject(place)
  const history = useEarlier(view, project)
  const now = useNow()
  useGone(navigation, view === undefined || project === undefined)
  useEffect(() => () => autopilot.leave(computer, id), [computer, id])
  const open = useCallback(
    (row: NeedRow | ChatRow) => {
      if ('ask' in row && row.ask !== null) navigation.navigate('Need', { ...place, ask: row.ask })
      else navigation.navigate('Chat', { ...place, node: row.node, session: row.session, title: row.title })
    },
    [navigation, place],
  )
  const full = view?.access === 'all'
  useEffect(() => navigation.setOptions({ headerRight: full ? () => <BarButton title="New Session" onPress={() => navigation.navigate('NewSession', place)} /> : undefined }), [navigation, full, place])
  const old = view === undefined || isOld(view, home)
  const replies = useReplies()
  const page = useMemo(() => (project === undefined ? null : withReplies(chatsPage(project, history.sessions, old), project, computer, replies)), [project, history.sessions, old, computer, replies])
  if (view === undefined || project === undefined || page === null) return null

  const { orchestrator, needs, waits, there, working, earlier, older } = page
  const reading = history.sessions === null && history.problem === '' && awayWord(view) === ''
  const notes = [
    history.problem === '' ? '' : `The earlier chats could not be read: ${history.problem}`,
    reading ? 'Reading the earlier chats\u2026' : '',
    older === 0 ? '' : older === 1 ? '1 older chat is on the computer.' : `${older} older chats are on the computer.`,
    history.sessions?.length === 0 && [...needs, ...working, ...earlier].length === 0 ? 'No chats yet.' : '',
  ]
  const sections: Section<NeedRow | ChatRow>[] = [
    { title: 'Needs you', rows: needs, number: waits, note: there === '' ? '' : `On ${view.name}: ${there}` },
    { title: 'Working', rows: working },
    { title: 'Earlier', rows: earlier, note: notes.filter((note) => note !== '').join(' ') },
  ]
  return (
    <List<NeedRow | ChatRow>
      testID="project"
      sections={sections}
      onPress={open}
      now={now}
      head={
        <View style={styles.head}>
          <Gist view={view} home={home} project={project} />
          {project.run !== null && <Strip place={place} view={view} old={old} run={project.run} navigation={navigation} />}
          {orchestrator !== null && <Orchestrator {...orchestrator} run={project.run} now={now} onPress={open} />}
        </View>
      }
      foot={
        history.problem !== '' && view.state === 'on' ? (
          <View style={styles.foot}>
            <Button title="Try again" look="plain" onPress={history.again} />
          </View>
        ) : undefined
      }
    />
  )
}

/** How the Project is, and where. What the phone may not do there, or since when it knows nothing new and why, stands under it. */
function Gist({ view, home, project }: { view: ComputerView; home: ComputerHome; project: HomeProjectShown }) {
  const tone = TONES[homeState(project)]
  return (
    <View style={styles.gist}>
      <Words look="line" color="text2" testID="gist">
        <Words look="gist" color={isOld(view, home) ? 'muted' : TONE_COLOR[tone]}>
          {projectWord(project)}
        </Words>
        {`, on ${view.name}`}
      </Words>
      <OldList view={view} home={home} />
      {awayWord(view) === '' && view.access === 'read' && (
        <Words look="small" color="muted" testID="gist-note">
          {wordsFor(view).long}
        </Words>
      )}
    </View>
  )
}

const LABELS: Readonly<Record<Act, { title: string; busy: string }>> = {
  stop: { title: 'Stop', busy: 'Stopping' },
  stopNow: { title: 'Stop now', busy: 'Stopping' },
  start: { title: 'Start again', busy: 'Starting' },
  resume: { title: 'Resume', busy: 'Resuming' },
  discard: { title: 'Discard', busy: 'Discarding' },
}

/**
 * The run of Autopilot and what can be done with it. With Read only there is no button: the words of the page say why. By an `old`
 * list nothing is pressed: the run may be another one by now.
 */
function Strip({ place, view, old, run, navigation }: { place: Place; view: ComputerView; old: boolean; run: NonNullable<HomeProjectShown['run']>; navigation: Navigation }) {
  const { act: pressed, problem } = useDoing(place)
  const theme = useTheme()
  const { title, note } = runWords(run, timeOf)
  const acts = view.access === 'all' ? actsOf(run) : []
  const stacked = useStacked()
  return (
    <View style={styles.gap}>
      <View style={[styles.strip, stacked && styles.stacked, { backgroundColor: theme.surface }]}>
        <View style={stacked ? styles.above : styles.run} accessible testID="run">
          <Words look="strong">{title}</Words>
          {note !== '' && (
            <Words look="tiny" color="muted">
              {note}
            </Words>
          )}
        </View>
        {(pressed === null ? acts : [pressed]).map((act) => (
          <Button
            key={act}
            small
            title={pressed === null ? LABELS[act].title : LABELS[act].busy}
            look={act === 'start' || act === 'resume' ? 'plain' : 'critical'}
            disabled={pressed !== null || old || view.state !== 'on'}
            onPress={() => navigation.navigate('Autopilot', { ...place, act })}
          />
        ))}
      </View>
      <Problem text={problem} testID="autopilot-problem" />
    </View>
  )
}

function Orchestrator({ chat, needs, run, now, onPress }: { chat: ChatRow; needs: NeedRow[]; run: HomeProjectShown['run']; now: number; onPress: (row: NeedRow | ChatRow) => void }) {
  const theme = useTheme()
  const wave = run === null ? null : waveWords(run)
  const age = chat.at === null ? '' : ageOf(chat.at, now)
  // What it asks stands under it, in full.
  const says = needs.length > 0 && chat.line === '' ? '' : chat.line === '' ? chat.word : chat.line
  return (
    <View style={[styles.orchestrator, { backgroundColor: theme.orchTint }, chat.pale && styles.pale]}>
      <Pressable testID="orchestrator" accessibilityRole="button" accessibilityLabel={[chat.title, chat.word, chat.line, wave?.title ?? '', wave?.ready ?? '', age].filter((part) => part !== '').join(', ')} onPress={() => onPress(chat)} style={({ pressed }) => [styles.lead, pressed && styles.pressed]}>
        <View style={styles.name}>
          <OrchestratorSign />
          <View style={styles.long}>
            <Words look="section" color="orchText">
              {chat.title}
            </Words>
          </View>
          {age !== '' && (
            <Words look="tiny" color="orchText">
              {age}
            </Words>
          )}
        </View>
        {says !== '' && (
          <Words look="line" lines={3}>
            {says}
          </Words>
        )}
        {wave !== null && (
          <>
            <View style={styles.wave}>
              <View style={styles.long}>
                <Words look="state">{wave.title}</Words>
              </View>
              <Words look="small">{wave.ready}</Words>
            </View>
            <View style={styles.bar}>
              {run!.tickets.map(({ num, state }) => (
                <View key={num} style={[styles.part, state === 'done' ? { backgroundColor: theme.ready } : state === 'work' ? { backgroundColor: theme.working } : { backgroundColor: theme.orch, opacity: 0.24 }]} />
              ))}
            </View>
          </>
        )}
      </Pressable>
      {needs.map((need) => (
        <Pressable key={need.key} testID="orchestrator-asks" accessibilityRole="button" accessibilityLabel={`${need.word}, ${need.line}`} onPress={() => onPress(need)} style={({ pressed }) => [styles.inner, { backgroundColor: pressed ? theme.press : theme.orchInner }]}>
          <View style={styles.grow}>
            <Words look="state" color={TONE_COLOR[need.tone]}>
              {need.word}
            </Words>
            <Words look="strong" lines={3}>
              {need.line}
            </Words>
          </View>
          <Leads />
        </Pressable>
      ))}
    </View>
  )
}

/** Why the page shows an old list, and of when it is. */
export function OldList({ view, home }: { view: ComputerView; home: ComputerHome }) {
  const words = oldWords(view, home)
  if (words === '') return null
  return (
    <Words look="small" color="muted" testID="old-list">
      {words}
    </Words>
  )
}

/** What a page the phone does not have yet says in its place, and where the thing itself is. */
export const OnTheComputer = ({ view, project }: { view: ComputerView; project: HomeProjectShown }) => (
  <Card>
    <Row testID="on-the-computer" title="Open on the computer" note={`In worfy on ${view.name}, Project ${project.name}`} />
  </Card>
)

const styles = StyleSheet.create({
  head: { gap: 12 },
  foot: { paddingTop: 12 },
  gap: { gap: 8 },
  gist: { gap: 2 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 52, paddingVertical: 4, paddingRight: 4, paddingLeft: 14, borderRadius: size.card, borderCurve: 'continuous' },
  run: { flex: 1, paddingVertical: 6 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', paddingRight: 14, paddingBottom: 14 },
  above: { paddingVertical: 6 },
  orchestrator: { borderRadius: 18, borderCurve: 'continuous', overflow: 'hidden', paddingBottom: 4 },
  pale: { opacity: 0.75 },
  lead: { paddingTop: 14, paddingBottom: 10, paddingHorizontal: 16, gap: 6 },
  pressed: { opacity: 0.7 },
  name: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  grow: { flex: 1 },
  // What stands beside it goes under it when there is no room for both.
  long: { flexGrow: 1, flexShrink: 1 },
  wave: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 6 },
  bar: { flexDirection: 'row', gap: 3, height: 8 },
  part: { flex: 1, borderRadius: 2.5 },
  inner: { marginHorizontal: 10, marginBottom: 6, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 12, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: size.touch },
})
