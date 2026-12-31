// One thing that waits for the person: what it is, whose, and where it is answered. The answers themselves take the place of that
// (worfy-mobile ticket 06).
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { ageOf } from '../../../src/shared/home/words'
import type { Pages } from '../App'
import { awayWord, chatsPage } from '../data/projects'
import { useNow, useProject } from '../data/use-home'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { TONE_COLOR } from '../kit/sign'
import { Words } from '../kit/words'
import { wordsFor } from '../link/words'
import { OnTheComputer, useGone } from './project'

export function NeedScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Need'>) {
  const { computer, project: id, ask } = route.params
  const { view, project } = useProject(route.params)
  const now = useNow()
  useGone(navigation, view === undefined || project === undefined)
  if (view === undefined || project === undefined) return null
  const page = chatsPage(project, null)
  const need = [...(page.orchestrator?.needs ?? []), ...page.needs].find((row) => row.ask === ask)
  if (need === undefined) {
    return (
      <Page>
        <Words testID="need-gone">This does not wait for you any more.</Words>
      </Page>
    )
  }
  const { node, session, title } = need
  return (
    <Page>
      <Words look="state" color={TONE_COLOR[need.tone]} testID="need-word">
        {need.at === null ? need.word : `${need.word}, ${ageOf(need.at, now)}`}
      </Words>
      <Words testID="need-text">{need.line}</Words>
      {awayWord(view) !== '' && (
        <Words look="small" color="muted">
          {wordsFor(view).long}
        </Words>
      )}
      {node !== null && (
        <Card>
          <Row testID="open-chat" leads title="Open the chat" note={title} onPress={() => navigation.navigate('Chat', { computer, project: id, node, session, title })} />
        </Card>
      )}
      <OnTheComputer view={view} project={project} />
    </Page>
  )
}
