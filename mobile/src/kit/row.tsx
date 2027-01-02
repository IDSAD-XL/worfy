// A row of a card: a title, a line under it, a dot of a state before them. With `onPress` it is a button.
import { Pressable, StyleSheet, View } from 'react-native'
import { size, type Theme, useTheme } from './theme'
import { Words } from './words'

export interface RowProps {
  title: string
  note?: string
  /** The colour of a state: its words stand in `note`, a colour alone says nothing to many people. */
  dot?: keyof Theme
  onPress?: () => void
  /** A sign at the end that it opens a page, for a card where other rows do not. */
  leads?: boolean
  /** It ends something. */
  critical?: boolean
  testID?: string
}

/** The sign of a thing that opens a page. */
export const Leads = () => <View style={[styles.leads, { borderColor: useTheme().muted }]} />

export function Row({ title, note, dot, onPress, leads = false, critical = false, testID }: RowProps) {
  const theme = useTheme()
  const inside = (
    <>
      {dot !== undefined && <View style={[styles.dot, { backgroundColor: theme[dot] }]} />}
      <View style={styles.words}>
        <Words look="strong" color={critical ? 'critical' : 'text'} testID={testID === undefined ? undefined : `${testID}-title`}>
          {title}
        </Words>
        {note !== undefined && (
          <Words look="small" color="muted" testID={testID === undefined ? undefined : `${testID}-note`}>
            {note}
          </Words>
        )}
      </View>
      {leads && <Leads />}
    </>
  )
  if (onPress === undefined) return <View style={styles.row}>{inside}</View>
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={note === undefined ? title : `${title}, ${note}`} onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.press }]}>
      {inside}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: size.row, paddingVertical: 11, paddingHorizontal: 14 },
  words: { flex: 1, gap: 2 },
  leads: { width: 9, height: 9, marginRight: 4, borderTopWidth: 2, borderRightWidth: 2, opacity: 0.6, transform: [{ rotate: '45deg' }] },
  dot: { width: 8, height: 8, borderRadius: 4 },
})
