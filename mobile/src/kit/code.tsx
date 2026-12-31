// A command, or any text whose every letter counts: monospaced, and never cut without a word. A long one shows its beginning, says
// how much is left, and shows that too.
import { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { pieces } from '../data/needs'
import { Button } from './button'
import { size, useTheme } from './theme'

/** Of `pieces`, about ten thousand letters: a page of a hundred thousand is slow to come. */
const FIRST = 5

/** `wide`: its lines are not broken but go under a finger to the side: a drawing made of letters. */
export function Code({ text, wide = false, testID }: { text: string; wide?: boolean; testID?: string }) {
  const theme = useTheme()
  const [whole, setWhole] = useState(false)
  const all = useMemo(() => pieces(text), [text])
  const left = whole ? 0 : all.slice(FIRST).reduce((sum, piece) => sum + piece.length, 0)
  const letters = (whole ? all : all.slice(0, FIRST)).map((piece, at) => (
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
      {left > 0 && <Button title={`Show the other ${left.toLocaleString('en-US')} characters`} look="plain" onPress={() => setWhole(true)} />}
    </View>
  )
}

const styles = StyleSheet.create({
  code: { gap: 8 },
  box: { borderRadius: size.button, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  pad: { paddingVertical: 10, paddingHorizontal: 12 },
  letters: { fontFamily: 'Menlo', fontSize: size.letter.small, lineHeight: 20 },
})
