// A command, or any text whose every letter counts: monospaced, and never cut without a word. A long one shows its beginning, says
// how much is left, and shows that too.
import { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { shownOf } from '../data/needs'
import { More } from './long'
import { size, useTheme } from './theme'

/**
 * `wide`: its lines are not broken but go under a finger to the side: a drawing made of letters. `whole` and `onWhole`: for a page
 * that has to know whether all of it is open.
 */
export function Code({ text, wide = false, whole, onWhole, testID }: { text: string; wide?: boolean; whole?: boolean; onWhole?: () => void; testID?: string }) {
  const theme = useTheme()
  const [own, setOwn] = useState(false)
  const all = whole ?? own
  const { some, left } = useMemo(() => shownOf(text, all), [text, all])
  const letters = some.map((piece, at) => (
    <Text key={at} selectable testID={at === 0 ? testID : undefined} style={[styles.letters, { color: theme.text }]}>
      {piece}
    </Text>
  ))
  return (
    <View style={styles.code}>
      <View style={[styles.box, { backgroundColor: theme.code, borderColor: theme.hair }]}>
        {wide ? (
          <ScrollView horizontal contentContainerStyle={styles.pad}>
            <View>{letters}</View>
          </ScrollView>
        ) : (
          <View style={styles.pad}>{letters}</View>
        )}
      </View>
      <More left={left} onPress={onWhole ?? (() => setOwn(true))} />
    </View>
  )
}

const styles = StyleSheet.create({
  code: { gap: 8 },
  box: { borderRadius: size.button, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  pad: { paddingVertical: 10, paddingHorizontal: 12 },
  letters: { fontFamily: 'Menlo', fontSize: size.letter.small, lineHeight: 20 },
})
