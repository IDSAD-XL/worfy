// A permission an agent asks for: what it would do, whole, and under it the buttons the request gives, in its order and no others.
// While a part of it is hidden, only a refusal can be pressed.
import { StyleSheet, View } from 'react-native'
import { visible } from '../../../../../src/shared/visible'
import { canPress, HIDDEN, hidesPart, optionNote, type Permission, permissionShown } from '../../../data/need-words'
import type { Answer } from '../../../data/needs'
import { Button } from '../../../kit/button'
import { Code } from '../../../kit/code'
import { Long } from '../../../kit/long'
import { Words } from '../../../kit/words'

/** `opened`: the long texts the person has opened, and `onOpen` for one more. */
export function PermissionShown({ request, opened, onOpen }: { request: Permission; opened: ReadonlySet<string>; onOpen: (text: string) => void }) {
  const { title, tool, description, code, rows, notes } = permissionShown(request)
  const of = (text: string) => ({ text, whole: opened.has(text), onWhole: () => onOpen(text) })
  return (
    <>
      <View style={styles.head}>
        <Long {...of(title)} look="section" testID="need-title" />
        {tool !== '' && <Long {...of(tool)} look="small" color="muted" />}
      </View>
      {description !== '' && <Long {...of(description)} color="text2" />}
      {code !== '' && <Code {...of(code)} testID="need-code" />}
      {rows.map(({ name, value, code: letters }) => (
        <View key={name} style={styles.head}>
          <Words look="state" color="muted">
            {name}
          </Words>
          {letters ? <Code {...of(value)} testID={`need-${name.toLowerCase()}`} /> : <Long {...of(value)} />}
        </View>
      ))}
      {notes.length > 0 && (
        <View style={styles.notes}>
          {notes.map((note, at) => (
            <Long key={at} {...of(note)} look="line" color="text2" testID="need-note" />
          ))}
        </View>
      )}
    </>
  )
}

export function PermissionAnswers({ request, opened, disabled, onAnswer }: { request: Permission; opened: ReadonlySet<string>; disabled: boolean; onAnswer: (answer: Answer, words: string) => void }) {
  const main = request.options.findIndex(({ kind }) => kind === 'allow')
  const hides = hidesPart(request, opened)
  return (
    <View style={styles.answers}>
      {hides && (
        <Words look="small" color="text2" testID="need-hidden">
          {HIDDEN}
        </Words>
      )}
      {request.options.map((option, at) => {
        const words = visible(option.label)
        const can = canPress(option.kind, hides)
        return <Button key={option.id} title={words} note={optionNote(request, option)} hint={can ? undefined : HIDDEN} look={at === main ? 'fill' : 'plain'} disabled={disabled || !can} onPress={() => onAnswer({ kind: 'option', id: option.id }, words)} />
      })}
    </View>
  )
}

const styles = StyleSheet.create({ head: { gap: 4 }, notes: { gap: 6 }, answers: { gap: 8 } })
