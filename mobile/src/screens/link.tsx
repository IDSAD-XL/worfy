// Linking a computer: the ones in this network by name, or the address it shows, and its code.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'
import { parseLinkAddress } from '../../../src/shared/ipc/link'
import type { Pages } from '../App'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Field } from '../kit/field'
import { Page } from '../kit/page'
import { Row } from '../kit/row'
import { Words } from '../kit/words'
import { computers, useLinks } from '../link/use-computers'

/** The page of another computer; the first one is linked on the first page. */
export const LinkScreen = ({ navigation }: NativeStackScreenProps<Pages, 'Link'>) => (
  <Page>
    <LinkForm linked={() => navigation.popToTop()} />
  </Page>
)

export function LinkForm({ linked }: { linked?: () => void }) {
  const { nearby } = useLinks()
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    computers.browse(true)
    return () => computers.browse(false)
  }, [])

  async function link() {
    const typed = parseLinkAddress(address)
    if (!typed.ok) return setProblem(typed.error)
    // With large letters the answer would stand under the keys, and the keys of a number have none that puts them away.
    Keyboard.dismiss()
    setBusy(true)
    setProblem('')
    const said = await computers.pair(address, code)
    setBusy(false)
    setProblem(said)
    if (said === '') linked?.()
  }

  return (
    <>
      <Words color="text2">Open worfy on the computer. Under Machines in its sidebar press Link a machine: it shows an address and a code.</Words>
      {nearby.length > 0 && (
        <>
          <Words look="strong">In this network</Words>
          <Card>
            {nearby.map((one) => (
              <Row key={one.address} testID="nearby" title={one.name} note={one.address === address ? `${one.address}, chosen: type its code` : one.address} dot={one.address === address ? 'ready' : 'muted'} onPress={() => setAddress(one.address)} />
            ))}
          </Card>
        </>
      )}
      <Field label="Address" testID="address" value={address} onChangeText={setAddress} placeholder="192.0.2.20:51234" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
      <Field label="Code" testID="code" value={code} onChangeText={setCode} placeholder="6 digits" keyboardType="number-pad" maxLength={6} />
      {problem !== '' && (
        <Words look="small" color="critical" testID="problem">
          {problem}
        </Words>
      )}
      <Button title={busy ? 'Linking' : 'Link'} disabled={busy || address.trim() === '' || code.length !== 6} onPress={() => void link()} />
    </>
  )
}
