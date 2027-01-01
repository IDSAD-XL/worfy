// A Ticket that waits for the person: its question with the options and a field, its step with Done, or, for one from before worfy asked
// for either, why it is blocked and a field. The answer goes to the Orchestrator (data/asks.ts).
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { visible, visibleLines } from '../../../../../src/shared/visible'
import type { TicketAnswer, TicketShown } from '../../../data/asks'
import { Button } from '../../../kit/button'
import { Field } from '../../../kit/field'
import { Long } from '../../../kit/long'
import { Option } from '../../../kit/option'
import { Words } from '../../../kit/words'

/** The longest own words that go in one answer; a longer one is written on the computer. */
const OWN_MAX = 4_000

export function TicketAsked({ shown: { ticket, form } }: { shown: TicketShown }) {
  const [whole, setWhole] = useState(false)
  const asked = form === 'question' ? ticket.question : form === 'action' ? ticket.action : ticket.blockedReason
  return (
    <View style={styles.head}>
      <Words look="small" color="muted" testID="need-ticket">
        {`${ticket.epic} ${String(ticket.num).padStart(2, '0')}, ${visible(ticket.title)}`}
      </Words>
      {form === 'legacy' && (
        <Words look="small" color="muted" testID="need-label">
          No question recorded. Why it is blocked:
        </Words>
      )}
      <Long text={visibleLines(asked ?? 'It does not say.')} whole={whole} onWhole={() => setWhole(true)} look="section" testID="need-title" />
    </View>
  )
}

interface Props {
  shown: TicketShown
  /** The own words so far. */
  own: string
  disabled: boolean
  onOwn: (text: string) => void
  onAnswer: (answer: TicketAnswer, words: string) => void
}

/** What can be answered. With Read only the options are only read: `onOwn` and `onAnswer` are null then. */
export function TicketAnswers({ shown: { form, options }, own, disabled, onOwn, onAnswer }: Props | (Omit<Props, 'onOwn' | 'onAnswer'> & { onOwn: null; onAnswer: null })) {
  if (onAnswer === null) {
    return options.map((option) => (
      <Words key={option} look="strong" testID="need-option">
        {visible(option)}
      </Words>
    ))
  }
  if (form === 'action') return <Button title="Done" note="The Orchestrator records it" disabled={disabled} onPress={() => onAnswer({ kind: 'done' }, 'Done')} />
  return (
    <>
      {options.map((option) => (
        <Option key={option} title={visible(option)} note="" disabled={disabled} onPress={() => onAnswer({ kind: 'choice', text: option }, visible(option))} />
      ))}
      <Field label="In your own words" testID="own-1" value={own} onChangeText={onOwn} editable={!disabled} multiline maxLength={OWN_MAX} kept />
      <Button title="Send" disabled={disabled || own.trim() === ''} onPress={() => onAnswer({ kind: 'words', text: own }, visibleLines(own.trim()))} />
    </>
  )
}

const styles = StyleSheet.create({ head: { gap: 6 } })
