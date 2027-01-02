// What waits for the person in a chat, under its last line: a permission and a question are answered there, by the card of their own
// page; a round of questions stands among the lines, so its row leads up to it; anything else leads to its page.
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import type { ComputerHome } from '../data/home'
import { needIn } from '../data/need-words'
import { isOld, type NeedRow, standsOf } from '../data/projects'
import type { OpenChat } from '../data/use-chat'
import { Card } from '../kit/card'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computers'
import { Request } from './needs/cards/request'

interface Props {
  view: ComputerView
  home: ComputerHome
  project: HomeProjectShown
  needs: readonly NeedRow[]
  chat: OpenChat
  /** The round that is open stands so near the end that no row has to lead to it. */
  near: boolean
  onNeed: (ask: string) => void
  onPoll: () => void
}

const isThere = <T,>(one: T | undefined): one is T => one !== undefined

export function ChatWaits({ view, home, project, needs, chat, near, onNeed, onPoll }: Props) {
  const found = useMemo(() => needs.map((row) => ({ row, need: row.ask === null ? undefined : needIn(project, row.ask) })), [needs, project])
  const waiting = found.flatMap(({ row, need }) => (need?.waits.kind === 'request' ? [{ key: row.key, row, waits: need.waits }] : []))
  // The one that waits no more stays until the next one: it says what became of it.
  const [last, setLast] = useState(waiting.at(-1))
  const newest = waiting.at(-1)
  if (newest !== undefined && newest.key !== last?.key) setLast(newest)
  const gone = waiting.length === 0 ? last : undefined
  const cards = [...waiting, gone].filter(isThere)
  const rows = found.filter(({ need }) => need?.waits.kind !== 'request')
  return (
    <>
      {cards.map(({ key, row, waits }) => {
        const stands = standsOf(project, gone === undefined, isOld(view, home))
        return (
          <View key={key} style={styles.card} testID="chat-request">
            <Request place={{ computer: view.id, session: waits.session, request: waits.request }} view={view} home={home} project={project} row={row} stands={stands} chat={null} onward={null} inChat />
          </View>
        )
      })}
      {rows.map(({ row, need }) => (need?.waits.kind === 'poll' && chat.asked !== null ? <PollWaits key={row.key} row={row} chat={chat} near={near} name={view.name} onPress={onPoll} /> : <Waits key={row.key} row={row} onPress={onNeed} />))}
    </>
  )
}

function Waits({ row: { ask, tone, word, line }, onPress }: { row: NeedRow; onPress: (ask: string) => void }) {
  const title = tone === 'waits' && word !== 'Waits for you' ? `Waits for you: ${word}` : word
  return (
    <Card>
      {ask === null ? <Row testID="chat-need" dot="blocked" title={title} note={line === '' ? 'Open the chat at the computer' : line} /> : <Row testID="chat-need" leads dot={tone === 'stopped' ? 'critical' : 'blocked'} title={title} note={line} onPress={() => onPress(ask)} />}
    </Card>
  )
}

function PollWaits({ row, chat: { round, above, fresh }, near, name, onPress }: { row: NeedRow; chat: OpenChat; near: boolean; name: string; onPress: () => void }) {
  if (near) return null
  if (round === 'here' && fresh)
    return (
      <Card>
        <Row testID="chat-need" leads dot="blocked" title="Questions wait for you" note={row.line} onPress={onPress} />
      </Card>
    )
  return (
    <View style={styles.words}>
      <Words look="small" color="text2" testID="chat-round">
        {round === 'missing'
          ? above === 'more'
            ? `Questions wait for you further up than the phone reads by itself: ${row.line}. Load earlier goes on, or answer them on ${name}.`
            : `Questions wait for you that the phone does not find in this chat: ${row.line}. Answer them on ${name}.`
          : `Looking for the questions that wait for you\u2026`}
      </Words>
    </View>
  )
}

const styles = StyleSheet.create({ card: { gap: 14 }, words: { paddingHorizontal: 2 } })
