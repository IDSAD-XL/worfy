// One of several answers. `mark`: `one` and `many` are chosen and sent later, one of them or any number; without it a tap answers.
import { Pressable, StyleSheet, View } from 'react-native'
import { size, useStacked, useTheme } from './theme'
import { Words } from './words'

interface Props {
  title: string
  note: string
  mark?: 'one' | 'many'
  chosen?: boolean
  disabled: boolean
  onPress: () => void
  /** On a card, among many: lower, on a surface of its own. */
  dense?: boolean
  /** The letter an agent gave it, before its name. */
  sign?: string
  /** The agent advises it. */
  advised?: boolean
}

export function Option({ title, note, mark, chosen = false, disabled, onPress, dense = false, sign = '', advised = false }: Props) {
  const theme = useTheme()
  const stacked = useStacked()
  const ground = advised ? theme.advised : dense ? theme.press : theme.surface
  return (
    <Pressable
      testID="option"
      accessibilityRole={mark === undefined ? 'button' : mark === 'one' ? 'radio' : 'checkbox'}
      accessibilityState={mark === undefined ? { disabled } : { disabled, checked: chosen }}
      accessibilityLabel={[sign, title, note, advised ? 'advised' : ''].filter((part) => part !== '').join(', ')}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, dense && styles.dense, { backgroundColor: pressed && !dense ? theme.press : ground, borderColor: chosen ? theme.accent : ground, opacity: pressed && dense ? 0.7 : 1 }]}
    >
      {mark !== undefined && (
        <View style={[styles.mark, mark === 'many' && styles.many, { borderColor: chosen ? theme.accent : theme.muted }]}>
          {chosen && (mark === 'one' ? <View style={[styles.dot, { backgroundColor: theme.accent }]} /> : <View style={[styles.tick, { borderColor: theme.accent }]} />)}
        </View>
      )}
      <View style={[styles.words, stacked ? styles.under : styles.beside]}>
        <View style={styles.texts}>
          <Words look={dense ? 'gist' : 'strong'} color={disabled ? 'muted' : 'text'}>
            {sign === '' ? title : `${sign}. ${title}`}
          </Words>
          {note !== '' && (
            <Words look="small" color="text2">
              {note}
            </Words>
          )}
        </View>
        {advised && (
          <Words look="state" color="accent">
            Advice
          </Words>
        )}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 12, paddingHorizontal: 14, borderRadius: size.button, borderCurve: 'continuous', borderWidth: 2 },
  dense: { minHeight: size.touch, paddingVertical: 8, paddingHorizontal: 10, gap: 10 },
  words: { flex: 1, gap: 2 },
  beside: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  under: { flexDirection: 'column' },
  texts: { flexShrink: 1, flexGrow: 1, gap: 2 },
  mark: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  many: { borderRadius: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tick: { width: 6, height: 11, marginTop: -3, borderRightWidth: 2.5, borderBottomWidth: 2.5, transform: [{ rotate: '45deg' }] },
})
