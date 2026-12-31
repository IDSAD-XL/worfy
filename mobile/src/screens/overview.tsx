// The first tab: what waits for the person on all their computers. Its other sections come with their own Tickets, each as one more
// of `sections`: no empty one is shown.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useCallback } from 'react'
import { StyleSheet, View } from 'react-native'
import type { Pages } from '../App'
import { type QueueRow, quietWords } from '../data/queue'
import { projectOf } from '../data/home'
import { home, useHomes, useNow } from '../data/use-home'
import { useQueue } from '../data/use-queue'
import { List, type Section } from '../kit/list'
import { Words } from '../kit/words'
import { useLinks } from '../link/use-computers'
import { OverLists } from './over-lists'

export function OverviewScreen({ navigation }: NativeStackScreenProps<Pages, 'Overview'>) {
  const links = useLinks().computers
  const homes = useHomes()
  const now = useNow()
  const { rows, there, folded } = useQueue()
  const open = useCallback(
    ({ computer, project, ask }: QueueRow) => {
      if (ask !== null) navigation.navigate('Need', { computer, project, ask })
      else navigation.navigate('Project', { computer, project, name: projectOf(home.get(), computer, project)?.name ?? '' })
    },
    [navigation],
  )
  const sections: Section<QueueRow>[] = [
    { title: 'Needs you', rows, number: rows.filter((row) => row.open).length },
    { title: 'On the computer', rows: there, number: there.reduce((sum, { count }) => sum + count, 0), note: folded ? 'The number on the tab counts all pull requests of a Project as one, and all its checks as one.' : '' },
  ]
  return (
    <List<QueueRow>
      testID="overview"
      sections={sections}
      onPress={open}
      now={now}
      head={
        <View style={styles.head}>
          <OverLists />
          {rows.length === 0 && (
            <View style={styles.empty}>
              <Words color="text2" testID="empty">
                {quietWords(homes, links)}
              </Words>
            </View>
          )}
        </View>
      }
    />
  )
}

const styles = StyleSheet.create({ head: { gap: 12 }, empty: { paddingTop: 12 } })
