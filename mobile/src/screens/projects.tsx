// The Projects of all linked computers in one list: what waits and what works first.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useCallback, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Pages } from '../App'
import { type ChatRow, emptyWords, type ListRow, type ProjectRow, projectsPage } from '../data/projects'
import { useHomes, useNow } from '../data/use-home'
import { List, type Section } from '../kit/list'
import { Search } from '../kit/search'
import { Words } from '../kit/words'
import { useLinks } from '../link/use-computers'
import { OverLists } from './over-lists'

type Found = ProjectRow | (ChatRow & { computer: string; project: string })
const isChat = (row: Found): row is ChatRow & { computer: string; project: string } => 'node' in row

export function ProjectsScreen({ navigation }: NativeStackScreenProps<Pages, 'Projects'>) {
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
          <OverLists />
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
