// What stands still and what can be done about it: a run, a chat, or a Ticket left over calls nobody knows of (data/asks.ts).
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { visible, visibleLines } from '../../../../../src/shared/visible'
import type { ResumeAct, ResumeShown } from '../../../data/asks'
import { Button } from '../../../kit/button'
import { Field } from '../../../kit/field'
import { Long } from '../../../kit/long'
import { Words } from '../../../kit/words'

/** `name`: of the chat or the Ticket; empty for a run. `text`: what worfy says of it, which it cuts to 300 letters. */
export function ResumeAsked({ shown: { title, label, note }, name, text }: { shown: ResumeShown; name: string; text: string }) {
  const [whole, setWhole] = useState(false)
  return (
    <View style={styles.head}>
      <Words look="section" testID="need-title">
        {title}
      </Words>
      {name !== '' && (
        <Words look="small" color="muted" testID="need-ticket">
          {visible(name)}
        </Words>
      )}
      <Long text={`${label === '' ? '' : `${label}: `}${visibleLines(text)}`} whole={whole} onWhole={() => setWhole(true)} look="line" testID="need-text" />
      {note !== '' && (
        <Words look="small" color="text2" testID="need-note">
          {note}
        </Words>
      )}
    </View>
  )
}

interface Props {
  shown: ResumeShown
  own: string
  disabled: boolean
  onOwn: (text: string) => void
  onPress: (act: ResumeAct, title: string) => void
}

export const ResumeAnswers = ({ shown: { acts }, own, disabled, onOwn, onPress }: Props) =>
  acts.map(({ act, title, note, look }) =>
    act === 'message' ? (
      <View key={act} style={styles.message}>
        <Field label="Your message" testID="own-1" value={own} onChangeText={onOwn} editable={!disabled} multiline kept />
        <Button title={title} look={look} disabled={disabled || own.trim() === ''} onPress={() => onPress(act, visibleLines(own.trim()))} />
      </View>
    ) : (
      <Button key={act} title={title} note={note} look={look} disabled={disabled} onPress={() => onPress(act, title)} />
    ),
  )

const styles = StyleSheet.create({ head: { gap: 6 }, message: { gap: 10 } })
