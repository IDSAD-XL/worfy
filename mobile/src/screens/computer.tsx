// The linked computer: its name as it says it itself, and a sheet with the rest. The pages of the Projects take its place
// (worfy-mobile ticket 04).
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { Pages } from '../App'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { Sheet } from '../kit/sheet'
import type { Theme } from '../kit/theme'
import { Words } from '../kit/words'
import type { ComputerView } from '../link/computer'
import { computer, useComputer } from '../link/use-computer'

function shown({ state, machine }: ComputerView): { dot: keyof Theme; words: string } {
  if (state === 'on' && machine !== null) return { dot: 'ready', words: 'Connected' }
  if (state === 'connecting' || state === 'on') return { dot: 'working', words: 'Connecting' }
  return { dot: 'blocked', words: 'Not connected' }
}

export function ComputerScreen({ navigation }: NativeStackScreenProps<Pages, 'Computer'>) {
  const view = useComputer()
  const { dot, words } = shown(view)
  const lost = view.state === 'failed' || view.state === 'off'
  return (
    <Page>
      <Card>
        <Row testID="computer" title={view.machine?.name ?? view.paired?.name ?? ''} note={words} dot={dot} onPress={() => navigation.navigate('About')} />
      </Card>
      {view.why !== '' && (
        <Words look="small" color="text2" testID="why">
          {view.why}
        </Words>
      )}
      {lost && <Button title="Try again" onPress={() => void computer.connect()} />}
    </Page>
  )
}

/** The sheet. */
export function AboutScreen({ navigation }: NativeStackScreenProps<Pages, 'About'>) {
  const { machine, paired } = useComputer()
  return (
    <Sheet title={machine?.name ?? paired?.name ?? ''}>
      <Card>
        <Row title="Address" note={paired?.address ?? ''} />
        <Row title="worfy" note={machine?.build ?? 'Not known without a connection'} />
      </Card>
      <Button
        title="Forget this computer"
        look="critical"
        onPress={() => {
          navigation.goBack()
          void computer.forget()
        }}
      />
    </Sheet>
  )
}
