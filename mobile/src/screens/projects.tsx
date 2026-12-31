// The Projects of all linked computers in one list: what waits and what works first. A computer that is not plainly there is
// named over them, with its words and its last time (link/words.ts).
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useNavigation } from '@react-navigation/native'
import { type ReactElement, useCallback, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Pages } from '../App'
import { NO_HOME } from '../data/home'
import { type ChatRow, emptyWords, isNamed, type ListRow, type ProjectRow, projectsPage } from '../data/projects'
import { useHomes, useNow } from '../data/use-home'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { List, type Section } from '../kit/list'
import { Row } from '../kit/row'
import { Search } from '../kit/search'
import { Words } from '../kit/words'
import { computers, useLinks } from '../link/use-computers'
import { wordsFor } from '../link/words'

type Found = ProjectRow | (ChatRow & { computer: string; project: string })
const isChat = (row: Found): row is ChatRow & { computer: string; project: string } => 'node' in row

/** `notices`: what stands over everything until the person has read it. */
export function Projects({ notices }: { notices: ReactElement }) {
  const navigation = useNavigation<NativeStackNavigationProp<Pages, 'Home'>>()
  const links = useLinks().computers
  const homes = useHomes()
  const now = useNow()
  const [typed, setTyped] = useState('')
  const { active, quiet, chats } = useMemo(() => projectsPage(homes, links, typed), [homes, links, typed])
  const open = useCallback(
    (row: Found) => {
      const { computer, project } = row
      if (isChat(row)) navigation.navigate('Chat', { computer, project, node: row.node, session: row.session, title: row.title })
      else navigation.navigate('Project', { computer, project, name: row.title })
    },
    [navigation],
  )
  const named = links.filter((computer) => isNamed(computer, homes.get(computer.id) ?? NO_HOME))
  const away = links.filter(({ state }) => state === 'away')
  const sections: Section<Found>[] = [
    { title: 'Wait or work', rows: active },
    { title: 'Quiet', rows: quiet },
    { title: 'Chats', rows: chats },
  ]
  const empty = sections.every(({ rows }) => rows.length === 0) ? emptyWords(homes, links, typed) : ''
  return (
    <List<ListRow>
      testID="projects"
      sections={sections}
      onPress={open as (row: ListRow) => void}
      now={now}
      large
      head={
        <View style={styles.head}>
          {notices}
          {named.length > 0 && (
            <Card>
              {named.map((computer) => {
                const { dot, long } = wordsFor(computer)
                const problem = homes.get(computer.id)?.problem ?? ''
                const words = long.includes(computer.name) ? long : `${computer.name}: ${long}`
                return <Row key={computer.id} testID="named-computer" title={problem === '' ? words : problem} dot={problem === '' ? dot : 'blocked'} onPress={() => navigation.navigate('Computer', { id: computer.id })} />
              })}
            </Card>
          )}
          {away.length > 0 && <Button title="Try again" look="plain" onPress={() => away.forEach(({ id }) => computers.again(id))} />}
          <Search label="Find a Project or a chat" onChange={setTyped} />
          {empty !== '' && (
            <View style={styles.empty}>
              <Words color="text2" testID="empty">
                {empty}
              </Words>
            </View>
          )}
        </View>
      }
    />
  )
}

const styles = StyleSheet.create({ head: { gap: 12 }, empty: { paddingTop: 12 } })
