// A choice of one: `Pick` is a row of a card with a check mark when it is chosen, `Chips` are a few short words beside each other.
import { Pressable, StyleSheet, View } from 'react-native'
import { size, useTheme } from './theme'
import { Words } from './words'

export function Pick({ title, chosen, disabled, onPress }: { title: string; chosen: boolean; disabled: boolean; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      testID="pick"
      accessibilityRole="radio"
      accessibilityLabel={title}
      accessibilityState={{ checked: chosen, selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.pick, pressed && { backgroundColor: theme.press }]}
    >
      <View style={styles.words}>
        <Words look={chosen ? 'strong' : 'body'} color={disabled ? 'muted' : 'text'}>
          {title}
        </Words>
      </View>
      <View style={styles.mark}>{chosen && <View style={[styles.tick, { borderColor: disabled ? theme.muted : theme.accent }]} />}</View>
    </Pressable>
  )
}

/** `label`: what is chosen, for VoiceOver, which reads each of them alone. */
export function Chips({ label, all, chosen, disabled, onPress }: { label: string; all: readonly { key: string; title: string }[]; chosen: string; disabled: boolean; onPress: (key: string) => void }) {
  const theme = useTheme()
  return (
    <View accessibilityRole="radiogroup" style={styles.chips}>
      {all.map(({ key, title }) => {
        const is = key === chosen
        return (
          <Pressable
            key={key}
            testID="chip"
            accessibilityRole="radio"
            accessibilityLabel={`${label}: ${title}`}
            accessibilityState={{ checked: is, selected: is, disabled }}
            disabled={disabled}
            onPress={() => onPress(key)}
            style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? theme.press : is ? theme.selected : theme.surface, borderColor: is ? theme.accent : theme.surface }]}
          >
            <Words look={is ? 'gist' : 'line'} color={disabled ? 'muted' : is ? 'accent' : 'text'}>
              {title}
            </Words>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: size.row, paddingVertical: 9, paddingHorizontal: 14 },
  words: { flex: 1 },
  mark: { width: 22, alignItems: 'center' },
  tick: { width: 7, height: 13, marginTop: -3, borderRightWidth: 2.5, borderBottomWidth: 2.5, transform: [{ rotate: '45deg' }] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: size.touch, minWidth: size.touch, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 22, borderCurve: 'continuous', borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
})
