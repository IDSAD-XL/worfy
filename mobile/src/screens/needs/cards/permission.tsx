// A permission an agent asks for: what it would do, whole, and under it the buttons the request gives, in its order and no others.
import { StyleSheet, View } from 'react-native'
import { visible } from '../../../../../src/shared/visible'
import { optionNote, type Permission, permissionShown } from '../../../data/need-words'
import type { Answer } from '../../../data/needs'
import { Button } from '../../../kit/button'
import { Code } from '../../../kit/code'
import { Words } from '../../../kit/words'

export function PermissionShown({ request }: { request: Permission }) {
  const { title, tool, description, code, rows, notes } = permissionShown(request)
  return (
    <>
      <View style={styles.head}>
        <Words look="section" testID="need-title">
          {title}
        </Words>
        {tool !== '' && (
          <Words look="small" color="muted">
            {tool}
          </Words>
        )}
      </View>
      {description !== '' && <Words color="text2">{description}</Words>}
      {code !== '' && <Code text={code} testID="need-code" />}
      {rows.map(({ name, value, code: letters }) => (
        <View key={name} style={styles.head}>
          <Words look="state" color="muted">
            {name}
          </Words>
          {letters ? <Code text={value} testID={`need-${name.toLowerCase()}`} /> : <Words>{value}</Words>}
        </View>
      ))}
      {notes.length > 0 && (
        <View style={styles.notes}>
          {notes.map((note) => (
            <Words key={note} look="line" color="text2" testID="need-note">
              {note}
            </Words>
          ))}
        </View>
      )}
    </>
  )
}

export function PermissionAnswers({ request, disabled, onAnswer }: { request: Permission; disabled: boolean; onAnswer: (answer: Answer, words: string) => void }) {
  const main = request.options.findIndex(({ kind }) => kind === 'allow')
  return (
    <View style={styles.answers}>
      {request.options.map((option, at) => {
        const words = visible(option.label)
        return <Button key={option.id} title={words} note={optionNote(request, option)} look={at === main ? 'fill' : 'plain'} disabled={disabled} onPress={() => onAnswer({ kind: 'option', id: option.id }, words)} />
      })}
    </View>
  )
}

const styles = StyleSheet.create({ head: { gap: 4 }, notes: { gap: 6 }, answers: { gap: 8 } })
