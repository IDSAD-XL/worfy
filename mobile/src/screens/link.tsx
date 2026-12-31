// The first page of the app: the address and the code a computer shows. worfy-mobile ticket 03 finds the computers by itself.
import { useState } from 'react'
import { Keyboard } from 'react-native'
import { parseLinkAddress } from '../../../src/shared/ipc/link'
import { Button } from '../kit/button'
import { Field } from '../kit/field'
import { Page } from '../kit/page'
import { Words } from '../kit/words'
import { computer } from '../link/use-computer'

export function LinkScreen() {
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  async function link() {
    const typed = parseLinkAddress(address)
    if (!typed.ok) return setProblem(typed.error)
    // With large letters the answer would stand under the keys, and the keys of a number have none that puts them away.
    Keyboard.dismiss()
    setBusy(true)
    setProblem(await computer.pair(address.trim(), code))
    setBusy(false)
  }

  return (
    <Page>
      <Words color="text2">On the computer, open Settings, then Machines, and press Link a machine. It shows an address and a code.</Words>
      <Field label="Address" testID="address" value={address} onChangeText={setAddress} placeholder="192.0.2.20:51234" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
      <Field label="Code" testID="code" value={code} onChangeText={setCode} placeholder="6 digits" keyboardType="number-pad" maxLength={6} />
      {problem !== '' && (
        <Words look="small" color="critical" testID="problem">
          {problem}
        </Words>
      )}
      <Button title={busy ? 'Linking' : 'Link'} disabled={busy || address.trim() === '' || code.length !== 6} onPress={() => void link()} />
    </Page>
  )
}
