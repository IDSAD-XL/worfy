// The first page of a phone without a computer: how to link the first one, or what became of the links it had. A linked phone has
// the tabs in its place (App.tsx).
import { useState } from 'react'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Problem } from '../kit/problem'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import type { Links } from '../link/computers'
import { wordsOf } from '../link/sockets'
import { computers, useLinks } from '../link/use-computers'
import { LinkForm } from './link'
import { Notices } from './over-lists'

/** The title of the page, by what stands on it; empty when the tabs stand there. */
export const homeTitle = (links: Links): string => (links.error !== '' ? 'worfy' : links.found ? 'Linked before' : links.computers.length === 0 ? 'Link your computer' : '')

export function HomeScreen() {
  const links = useLinks()
  if (links.error !== '') return <Unread why={links.error} />
  if (links.found) return <Found links={links} />
  return (
    <Page>
      <Notices />
      <LinkForm />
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
      <Problem text={problem} />
      <Words look="small" color="text2">
        If this iPhone was somebody else's, delete them. The computers keep it in Settings {'\u2192'} Machines until it is removed there.
      </Words>
    </Page>
  )
}
