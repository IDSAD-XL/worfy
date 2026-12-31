// A text that may be of any length, in the look of any other words: drawn in pieces, for iOS leaves one of many thousand letters
// empty. A very long one shows its beginning, says how much is left, and shows that too (shownOf of data/needs.ts). kit/code.tsx is
// the same for a command.
import { type ComponentProps, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { shownOf } from '../data/needs'
import { Button } from './button'
import { Words } from './words'

/** Nothing while nothing is hidden. */
export const More = ({ left, onPress }: { left: number; onPress: () => void }) => (left === 0 ? null : <Button title={`Show the other ${left.toLocaleString('en-US')} characters`} look="plain" onPress={onPress} />)

/** `onWhole`: the person opens the rest; who draws it gives `whole` then. */
export function Long({ text, whole, onWhole, testID, ...words }: Omit<ComponentProps<typeof Words>, 'lines' | 'children'> & { text: string; whole: boolean; onWhole: () => void }) {
  const { some, left } = useMemo(() => shownOf(text, whole), [text, whole])
  return (
    <View style={styles.long}>
      <View>
        {some.map((piece, at) => (
          <Words key={at} testID={at === 0 ? testID : undefined} {...words}>
            {piece}
          </Words>
        ))}
      </View>
      <More left={left} onPress={onWhole} />
    </View>
  )
}

const styles = StyleSheet.create({ long: { gap: 8 } })
