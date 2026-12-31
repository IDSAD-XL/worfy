// One linked computer: how it is and what helps, its address, and the sheet that forgets it.
import { useIsFocused } from '@react-navigation/native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'
import type { Pages } from '../App'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Field } from '../kit/field'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { Sheet } from '../kit/sheet'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computers'
import { wordsOf } from '../link/sockets'
import { computers, useComputer } from '../link/use-computers'
import { adviceFor, timeOf, wordsFor } from '../link/words'

const ACCESS = { off: 'Off', read: 'Read only', all: 'Full access' }

export function ComputerScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Computer'>) {
  const computer = useComputer(route.params.id)
  const focused = useIsFocused()
  // The computer removed this phone while its page was open: the first page says so.
  useEffect(() => {
    if (computer === undefined && focused) navigation.popToTop()
  }, [computer, focused, navigation])
  if (computer === undefined) return null
  const { dot, long } = wordsFor(computer)
  const advice = adviceFor(computer)
  return (
    <Page>
      <Card>
        <Row testID="state" title={long} dot={dot} />
      </Card>
      {advice !== '' && (
        <Words look="small" color="text2" testID="advice">
          {advice}
        </Words>
      )}
      {computer.state === 'away' && <Button title="Try again" onPress={() => computers.again(computer.id)} />}
      <Card>
        <Row title="Access" note={computer.access === null ? 'Known once it is connected' : ACCESS[computer.access]} />
        <Row title="Address" note={computer.address} />
        <Row title="worfy" note={computer.build} />
        {computer.state !== 'on' && computer.lastSeen !== null && <Row title="Last seen" note={timeOf(computer.lastSeen)} />}
      </Card>
      <Address computer={computer} />
      <Button title="Forget this computer" look="critical" onPress={() => navigation.navigate('Forget', { id: computer.id, name: computer.name })} />
    </Page>
  )
}

/** The address by hand, for a computer that moved where the phone cannot see it. */
function Address({ computer }: { computer: ComputerView }) {
  const [typed, setTyped] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  if (typed === null) return <Button title="Change address" look="plain" onPress={() => setTyped(computer.address)} />

  async function save(address: string) {
    Keyboard.dismiss()
    setBusy(true)
    const said = await computers.setAddress(computer.id, address)
    setBusy(false)
    setProblem(said)
    if (said === '') setTyped(null)
  }
  return (
    <>
      <Field label="New address" testID="new-address" value={typed} onChangeText={setTyped} selectTextOnFocus keyboardType="url" autoCapitalize="none" autoCorrect={false} />
      {problem !== '' && (
        <Words look="small" color="critical" testID="address-problem">
          {problem}
        </Words>
      )}
      <Button title={busy ? 'Looking there' : 'Save address'} disabled={busy || typed.trim() === ''} onPress={() => void save(typed)} />
      <Button title="Cancel" look="plain" onPress={() => setTyped(null)} />
    </>
  )
}

/** Asks first. When the computer could not be told, it says what stays there. */
export function ForgetScreen({ navigation, route }: NativeStackScreenProps<Pages, 'Forget'>) {
  const { id, name } = route.params
  const connected = useComputer(id)?.state === 'on'
  const [busy, setBusy] = useState(false)
  const [end, setEnd] = useState<{ title: string; words: string } | null>(null)
  const stays = `${name} keeps this phone in its list until you remove it there: Settings \u2192 Machines.`

  async function forget() {
    setBusy(true)
    try {
      const { told } = await computers.forget(id)
      if (told) navigation.popToTop()
      else setEnd({ title: `${name} is forgotten`, words: `${name} was not told. ${stays}` })
    } catch (error) {
      setEnd({ title: `${name} is not forgotten yet`, words: `The key stays on the phone: ${wordsOf(error)}. Open the app again and forget it once more.` })
    }
    setBusy(false)
  }

  if (end !== null)
    return (
      <Sheet title={end.title}>
        <Words testID="forgotten">{end.words}</Words>
        <Button title="Done" onPress={() => navigation.popToTop()} />
      </Sheet>
    )
  return (
    <Sheet title={`Forget ${name}?`}>
      <Words testID="forget-words">
        The phone deletes its key to the computer and all it has of it. To use it again, link it with a new code. {connected ? `${name} removes this phone from its list too.` : `It is not connected now, so ${stays}`}
      </Words>
      <Button title={busy ? 'Forgetting' : 'Forget'} look="critical" disabled={busy} onPress={() => void forget()} />
      <Button title="Cancel" look="plain" disabled={busy} onPress={() => navigation.goBack()} />
    </Sheet>
  )
}
