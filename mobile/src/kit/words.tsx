// Text in the sizes and colours of the prototype. It wraps and grows with the text size of the phone.
import type { PropsWithChildren } from 'react'
import { StyleSheet, Text } from 'react-native'
import { size, type Theme, useTheme } from './theme'

const LOOKS = {
  title: { fontSize: size.letter.title, fontWeight: '700', letterSpacing: -0.6 },
  section: { fontSize: size.letter.section, fontWeight: '700', letterSpacing: -0.3 },
  strong: { fontSize: size.letter.body, fontWeight: '600' },
  body: { fontSize: size.letter.body },
  small: { fontSize: size.letter.small },
} as const

export function Words({ look = 'body', color = 'text', testID, children }: PropsWithChildren<{ look?: keyof typeof LOOKS; color?: keyof Theme; testID?: string }>) {
  const theme = useTheme()
  return (
    <Text testID={testID} accessibilityRole={look === 'title' || look === 'section' ? 'header' : undefined} style={[styles.words, LOOKS[look], { color: theme[color] }]}>
      {children}
    </Text>
  )
}

const styles = StyleSheet.create({ words: { flexShrink: 1 } })
