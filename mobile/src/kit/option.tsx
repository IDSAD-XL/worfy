// One of several answers. `mark`: `one` and `many` are chosen and sent later, one of them or any number; without it a tap answers.
import { Pressable, StyleSheet, View } from 'react-native'
import { size, useTheme } from './theme'
import { Words } from './words'

interface Props {
  title: string
  note: string
  mark?: 'one' | 'many'
  chosen?: boolean
  disabled: boolean
  onPress: () => void
}

export function Option({ title, note, mark, chosen = false, disabled, onPress }: Props) {
  const theme = useTheme()
  return (
    <Pressable
      testID="option"
      accessibilityRole={mark === undefined ? 'button' : mark === 'one' ? 'radio' : 'checkbox'}
      accessibilityState={mark === undefined ? { disabled } : { disabled, checked: chosen }}
      accessibilityLabel={note === '' ? title : `${title}, ${note}`}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? theme.press : theme.surface, borderColor: chosen ? theme.accent : theme.surface }]}
    >
      {mark !== undefined && (
        <View style={[styles.mark, mark === 'many' && styles.many, { borderColor: chosen ? theme.accent : theme.muted }]}>
          {chosen && (mark === 'one' ? <View style={[styles.dot, { backgroundColor: theme.accent }]} /> : <View style={[styles.tick, { borderColor: theme.accent }]} />)}
        </View>
      )}
      <View style={styles.words}>
        <Words look="strong" color={disabled ? 'muted' : 'text'}>
          {title}
        </Words>
        {note !== '' && (
          <Words look="small" color="text2">
            {note}
          </Words>
        )}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 12, paddingHorizontal: 14, borderRadius: size.button, borderCurve: 'continuous', borderWidth: 2 },
  words: { flex: 1, gap: 2 },
  mark: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  many: { borderRadius: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tick: { width: 6, height: 11, marginTop: -3, borderRightWidth: 2.5, borderBottomWidth: 2.5, transform: [{ rotate: '45deg' }] },
})
