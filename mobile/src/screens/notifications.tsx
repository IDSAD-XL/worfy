// Whether worfy may call: asked by a press of the person, with the reason before it, for iOS asks only once.
import { useState } from 'react'
import { Linking } from 'react-native'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Problem } from '../kit/problem'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import { wordsOf } from '../link/sockets'
import { usePermission } from '../push/use-push'

export function Notifications() {
  const { permission, ask } = usePermission()
  const [problem, setProblem] = useState('')
  if (permission === null) return null
  if (permission === 'unasked') {
    return (
      <>
        <Words look="small" color="text2" testID="why-notifications">
          An agent that asks you something stands still until you answer. worfy can tell you, also while the app is closed.
        </Words>
        <Button title="Allow notifications" look="plain" onPress={() => void ask().catch((error: unknown) => setProblem(wordsOf(error)))} />
        <Problem text={problem} />
      </>
    )
  }
  const off = permission === 'denied'
  return (
    <>
      <Card>
        <Row testID="notifications" title="Notifications" note={off ? 'Off. iOS asks only once: allow them in its settings' : 'On'} />
      </Card>
      {off && <Button title="Open the settings of iOS" look="plain" onPress={() => void Linking.openSettings()} />}
    </>
  )
}
