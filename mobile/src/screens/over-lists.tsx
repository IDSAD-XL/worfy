// What stands over the lists of both tabs, Overview and Projects: what became of a link, and the computers that are not plainly there,
// each with its words and its last time (link/words.ts).
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useNavigation } from '@react-navigation/native'
import type { Pages } from '../App'
import { NO_HOME } from '../data/home'
import { isNamed } from '../data/projects'
import { useHomes } from '../data/use-home'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { useAnnounce } from '../kit/problem'
import { Row } from '../kit/row'
import { computers, useLinks } from '../link/use-computers'
import { forgottenWords, wordsFor } from '../link/words'

export function OverLists() {
  const navigation = useNavigation<NativeStackNavigationProp<Pages>>()
  const links = useLinks().computers
  const homes = useHomes()
  const named = links.filter((computer) => isNamed(computer, homes.get(computer.id) ?? NO_HOME))
  const away = links.filter(({ state }) => state === 'away')
  return (
    <>
      <Notices />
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
    </>
  )
}

/** Also over the page of a phone without a computer. */
export function Notices() {
  const links = useLinks()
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
