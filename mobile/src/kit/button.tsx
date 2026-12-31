import { Pressable, StyleSheet, Text } from 'react-native'
import { size, useTheme } from './theme'
import { useMostScale } from './words'

/** `fill`: the one main action of a page. `plain`: any other. `critical`: it takes something away. */
export type ButtonLook = 'fill' | 'plain' | 'critical'

/** `small`: beside words, on a card, so on a surface of its own and only as wide as its words. */
export function Button({ title, onPress, look = 'fill', disabled = false, small = false }: { title: string; onPress: () => void; look?: ButtonLook; disabled?: boolean; small?: boolean }) {
  const theme = useTheme()
  const most = useMostScale()
  const color = disabled ? theme.muted : look === 'fill' ? theme.primaryText : look === 'critical' ? theme.critical : theme.text
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, small && styles.small, { backgroundColor: disabled ? theme.raised : look === 'fill' ? theme.primary : small ? theme.press : theme.surface, opacity: pressed ? 0.75 : 1 }]}
    >
      <Text maxFontSizeMultiplier={most} style={[styles.words, small && styles.smallWords, { color }]}>{title}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: size.button, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 12 },
  small: { minHeight: size.touch, borderRadius: 10 },
  words: { fontSize: size.letter.body, fontWeight: '600', textAlign: 'center' },
  smallWords: { fontSize: size.letter.line },
})
