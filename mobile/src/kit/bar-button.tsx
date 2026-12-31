import { Pressable, StyleSheet, Text } from 'react-native'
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

const styles = StyleSheet.create({
  button: { minHeight: size.touch, justifyContent: 'center', paddingHorizontal: 8 },
  words: { fontSize: size.letter.body, fontWeight: '500' },
  pressed: { opacity: 0.6 },
})
