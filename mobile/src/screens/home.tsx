// The first page of the app: the linked computers, or how to link the first one. The pages of the Projects take the place of
// the list (worfy-mobile ticket 04).
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useState } from 'react'
import type { Pages } from '../App'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import type { Links } from '../link/computers'
import { wordsOf } from '../link/sockets'
import { computers, useLinks } from '../link/use-computers'
import { wordsFor } from '../link/words'
import { LinkForm } from './link'

/** The title of the page, by what stands on it. */
export const homeTitle = (links: Links): string => (links.error !== '' ? 'worfy' : links.found ? 'Linked before' : links.computers.length === 0 ? 'Link your computer' : 'Computers')

export function HomeScreen({ navigation }: NativeStackScreenProps<Pages, 'Home'>) {
  const links = useLinks()
  if (links.error !== '') return <Unread why={links.error} />
  if (links.found) return <Found links={links} />
  return (
    <Page>
      {links.removed.map(({ id, name }) => (
        <Card key={id}>
          <Row testID="removed" title={`${name} removed this phone`} note="What the phone had of it is deleted. To go on, link it again with a new code." dot="critical" />
          <Button title="OK" look="plain" onPress={() => computers.acknowledge(id)} />
        </Card>
      ))}
      {links.computers.length === 0 ? (
        <LinkForm />
      ) : (
        <>
          <Card>
            {links.computers.map((computer) => {
              const { dot, short } = wordsFor(computer)
              return <Row key={computer.id} testID="computer" title={computer.name} note={short} dot={dot} onPress={() => navigation.navigate('Computer', { id: computer.id })} />
            })}
          </Card>
          <Button title="Link another computer" look="plain" onPress={() => navigation.navigate('Link')} />
        </>
      )}
    </Page>
  )
}

/** The Keychain did not give the links: that is not a phone without them. */
const Unread = ({ why }: { why: string }) => (
  <Page>
    <Words testID="unread">The phone could not read its links.</Words>
    <Words look="small" color="text2">
      {why}
    </Words>
    <Button title="Try again" onPress={() => void computers.start()} />
  </Page>
)

/** iOS keeps the Keychain of an app that is deleted. */
function Found({ links }: { links: Links }) {
  const [problem, setProblem] = useState('')
  return (
    <Page>
      <Words testID="found">The app was deleted from this iPhone and is here again. iOS kept its links with these computers:</Words>
      <Card>
        {links.computers.map(({ id, name }) => (
          <Row key={id} title={name} />
        ))}
      </Card>
      <Button title="Go on with them" onPress={() => computers.goOn()} />
      <Button title="Delete them and link anew" look="critical" onPress={() => void computers.startOver().catch((error: unknown) => setProblem(wordsOf(error)))} />
      {problem !== '' && (
        <Words look="small" color="critical">
          {problem}
        </Words>
      )}
      <Words look="small" color="text2">
        If this iPhone was somebody else's, delete them. The computers keep it in Settings {'\u2192'} Machines until it is removed there.
      </Words>
    </Page>
  )
}
