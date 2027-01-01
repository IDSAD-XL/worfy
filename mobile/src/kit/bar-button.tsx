import { Pressable, StyleSheet, Text, View } from 'react-native'
import { size, useTheme } from './theme'

/** A word in the title bar that leads somewhere. The bar has one height, so it grows only a little with the text size of the phone. */
export function BarButton({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Text maxFontSizeMultiplier={1.3} style={[styles.words, { color: theme.accent }]}>
        {title}
      </Text>
    </Pressable>
  )
}

/** Three dots in the title bar: the way to what can be done with the page. `label`: what VoiceOver says of them. */
export function MenuButton({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.menu, pressed && styles.pressed]}>
      {[0, 1, 2].map((dot) => (
        <View key={dot} style={[styles.dot, { backgroundColor: theme.accent }]} />
      ))}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  menu: { width: size.touch, height: size.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  dot: { width: 4.5, height: 4.5, borderRadius: 3 },
  button: { minHeight: size.touch, justifyContent: 'center', paddingHorizontal: 8 },
  words: { fontSize: size.letter.body, fontWeight: '500' },
  pressed: { opacity: 0.6 },
})
