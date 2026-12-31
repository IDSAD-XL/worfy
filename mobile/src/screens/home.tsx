// The first page of the app: the Projects of the linked computers (projects.tsx), or how to link the first one, and over both
// what became of a link.
import { useState } from 'react'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Problem, useAnnounce } from '../kit/problem'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import type { Links } from '../link/computers'
import { wordsOf } from '../link/sockets'
import { computers, useLinks } from '../link/use-computers'
import { forgottenWords } from '../link/words'
import { LinkForm } from './link'
import { Projects } from './projects'

export const PROJECTS = 'Projects'
/** The title of the page, by what stands on it. */
export const homeTitle = (links: Links): string => (links.error !== '' ? 'worfy' : links.found ? 'Linked before' : links.computers.length === 0 ? 'Link your computer' : PROJECTS)

export function HomeScreen() {
  const links = useLinks()
  if (links.error !== '') return <Unread why={links.error} />
  if (links.found) return <Found links={links} />
  if (links.computers.length > 0) return <Projects notices={<Notices links={links} />} />
  return (
    <Page>
      <Notices links={links} />
      <LinkForm />
    </Page>
  )
}

function Notices({ links }: { links: Links }) {
  return (
    <>
      {links.removed.map(({ id, name }) => (
        <Notice key={id} id={id} testID="removed" title={`${name} removed this phone`} note="What the phone had of it is deleted. To go on, link it again with a new code." dot="critical" />
      ))}
      {links.forgotten.map((one) => (
        <Notice key={one.id} id={one.id} testID="forgotten" {...forgottenWords(one)} dot="blocked" />
      ))}
    </>
  )
}

/** What became of the link with computer `id`, until the person has read it. */
function Notice({ id, title, note, dot, testID }: { id: string; title: string; note: string; dot: 'critical' | 'blocked'; testID: string }) {
  useAnnounce(`${title}. ${note}`)
  return (
    <Card>
      <Row testID={testID} title={title} note={note} dot={dot} />
      <Button title="OK" look="plain" onPress={() => computers.acknowledge(id)} />
    </Card>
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
