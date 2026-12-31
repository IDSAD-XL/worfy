import { Pressable, StyleSheet, Text } from 'react-native'
import { size, useTheme } from './theme'

/** `fill`: the one main action of a page. `plain`: any other. `critical`: it takes something away. */
export type ButtonLook = 'fill' | 'plain' | 'critical'

export function Button({ title, onPress, look = 'fill', disabled = false }: { title: string; onPress: () => void; look?: ButtonLook; disabled?: boolean }) {
  const theme = useTheme()
  const color = disabled ? theme.muted : look === 'fill' ? theme.primaryText : look === 'critical' ? theme.critical : theme.text
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: disabled ? theme.raised : look === 'fill' ? theme.primary : theme.surface, opacity: pressed ? 0.75 : 1 }]}
    >
      <Text style={[styles.words, { color }]}>{title}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: size.button, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 12 },
  words: { fontSize: size.letter.body, fontWeight: '600', textAlign: 'center' },
})
