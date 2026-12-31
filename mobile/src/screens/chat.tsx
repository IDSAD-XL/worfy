// A chat, as far as the list of its Project knows it: how it is, what it waits for, and where it is read. The conversation itself
// takes the place of that (worfy-mobile ticket 05).
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useEffect } from 'react'
import type { Pages } from '../App'
import { awayWord, chatsPage, TONES } from '../data/projects'
import { useProject } from '../data/use-home'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import { wordsFor } from '../link/words'
import { OnTheComputer, useGone } from './project'

const DOTS = { [TONES.Waits]: 'blocked', [TONES.Stopped]: 'critical', [TONES.Works]: 'working', [TONES.Quiet]: 'muted' } as const

export function ChatScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Chat'>) {
  const { computer, project: id, node, title } = route.params
  const { view, project } = useProject(route.params)
  useGone(navigation, view === undefined || project === undefined)
  const page = project === undefined ? null : chatsPage(project, null)
  const all = page === null ? [] : [...(page.orchestrator === null ? [] : [page.orchestrator.chat, ...page.orchestrator.needs]), ...page.needs, ...page.working, ...page.earlier]
  const here = node === null ? [] : all.filter((row) => row.node === node)
  const needs = here.flatMap((row) => ('ask' in row && typeof row.ask === 'string' ? [{ ...row, ask: row.ask }] : []))
  const chat = here.find((row) => !needs.some(({ key }) => key === row.key))
  // Its agent may give it another name while the page is open.
  const name = chat?.title ?? title
  useEffect(() => navigation.setOptions({ title: name }), [navigation, name])
  if (view === undefined || project === undefined) return null
  const words = [chat?.word ?? '', chat?.line ?? ''].filter((part) => part !== '')
  return (
    <Page>
      {awayWord(view) !== '' && (
        <Words look="small" color="muted">
          {wordsFor(view).long}
        </Words>
      )}
      {(needs.length > 0 || (chat !== undefined && words.length > 0)) && (
        <Card>
          {chat !== undefined && words.length > 0 && <Row testID="chat-state" title={words[0]!} note={words[1]} dot={DOTS[chat.tone]} />}
          {needs.map((need) => (
            <Row key={need.key} testID="chat-need" leads title={need.word} note={need.line} dot={DOTS[need.tone]} onPress={() => navigation.navigate('Need', { computer, project: id, ask: need.ask })} />
          ))}
        </Card>
      )}
      <OnTheComputer view={view} project={project} />
    </Page>
  )
}
