// The linked computers, and how to link another one.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useIsFocused } from '@react-navigation/native'
import { useEffect } from 'react'
import type { Pages } from '../App'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { useLinks } from '../link/use-computers'
import { wordsFor } from '../link/words'

export function ComputersScreen({ navigation }: NativeStackScreenProps<Pages, 'Computers'>) {
  const { computers } = useLinks()
  const focused = useIsFocused()
  // The last one is gone: the first page says how to link one.
  useEffect(() => {
    if (computers.length === 0 && focused) navigation.popToTop()
  }, [computers, focused, navigation])
  if (computers.length === 0) return null
  return (
    <Page>
      <Card>
        {computers.map((computer) => {
          const { dot, short } = wordsFor(computer)
          return <Row key={computer.id} testID="computer" title={computer.name} note={short} dot={dot} onPress={() => navigation.navigate('Computer', { id: computer.id })} />
        })}
      </Card>
      <Button title="Link another computer" look="plain" onPress={() => navigation.navigate('Link')} />
    </Page>
  )
}
