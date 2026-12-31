// Text in the sizes and colours of the prototype. It wraps and grows with the text size of the phone.
import { createContext, type PropsWithChildren, useContext } from 'react'
import { PixelRatio, StyleSheet, Text } from 'react-native'
import { size, type Theme, useTheme } from './theme'

const Most = createContext<number | undefined>(undefined)
/** How much the letters here may grow; undefined: as the phone says. */
export const useMostScale = (): number | undefined => useContext(Most)
/**
 * What stands still over or under a list, in a page with a keyboard. Its words and buttons grow only so far, as those in the bars
 * of iOS do: with the largest letters nothing would be left for the list itself.
 */
export const Fixed = ({ children }: PropsWithChildren) => <Most value={1.5}>{children}</Most>

const LOOKS = {
  title: { fontSize: size.letter.title, fontWeight: '700', letterSpacing: -0.6 },
  section: { fontSize: size.letter.section, fontWeight: '700', letterSpacing: -0.3 },
  /** The name of a Project in the list of them. */
  name: { fontSize: size.letter.name, fontWeight: '600', letterSpacing: -0.2 },
  /** The name of a page that has little room for it. */
  head: { fontSize: size.letter.name, lineHeight: 23, fontWeight: '700', letterSpacing: -0.2 },
  strong: { fontSize: size.letter.body, fontWeight: '600' },
  body: { fontSize: size.letter.body },
  /** What goes on, under a name. */
  line: { fontSize: size.letter.line },
  /** The word of a state. */
  state: { fontSize: size.letter.small, fontWeight: '600' },
  /** That word inside a line. */
  gist: { fontSize: size.letter.line, fontWeight: '600' },
  small: { fontSize: size.letter.small },
  /** An age: its digits keep their places. */
  tiny: { fontSize: size.letter.tiny, fontVariant: ['tabular-nums'] },
  badge: { fontSize: size.letter.small, fontWeight: '600', fontVariant: ['tabular-nums'] },
} as const

interface Props {
  look?: keyof typeof LOOKS
  color?: keyof Theme
  /** The most lines that are shown, with larger letters as many more: what a row leaves out, its page has. */
  lines?: number
  testID?: string
}

export function Words({ look = 'body', color = 'text', lines, testID, children }: PropsWithChildren<Props>) {
  const theme = useTheme()
  const most = useMostScale()
  return (
    <Text testID={testID} maxFontSizeMultiplier={most} accessibilityRole={look === 'title' || look === 'section' || look === 'head' ? 'header' : undefined} numberOfLines={lines === undefined ? undefined : Math.ceil(lines * PixelRatio.getFontScale())} style={[styles.words, LOOKS[look], { color: theme[color] }]}>
      {children}
    </Text>
  )
}

const styles = StyleSheet.create({ words: { flexShrink: 1 } })
