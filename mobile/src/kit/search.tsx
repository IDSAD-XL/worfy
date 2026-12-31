import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { size, useTheme } from './theme'

/** One line that narrows what stands under it with every letter. */
export function Search({ label, onChange }: { label: string; onChange: (typed: string) => void }) {
  const theme = useTheme()
  const [typed, setTyped] = useState('')
  function change(next: string) {
    setTyped(next)
    onChange(next)
  }
  return (
    <View style={[styles.search, { backgroundColor: theme.track }]}>
      <View style={styles.sign}>
        <View style={[styles.glass, { borderColor: theme.muted }]} />
        <View style={[styles.stem, { backgroundColor: theme.muted }]} />
      </View>
      <TextInput
        testID="search"
        value={typed}
        onChangeText={change}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={theme.muted}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.input, { color: theme.text }]}
      />
      {typed !== '' && (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear" onPress={() => change('')} style={styles.clear}>
          <View style={[styles.cross, styles.one, { backgroundColor: theme.muted }]} />
          <View style={[styles.cross, styles.other, { backgroundColor: theme.muted }]} />
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', minHeight: size.touch, borderRadius: size.button, borderCurve: 'continuous', paddingLeft: 12 },
  sign: { width: 18, height: 18 },
  glass: { width: 13, height: 13, borderRadius: 6.5, borderWidth: 1.8 },
  stem: { position: 'absolute', left: 10, top: 13, width: 7, height: 1.8, borderRadius: 1, transform: [{ rotate: '45deg' }] },
  input: { flex: 1, minHeight: size.touch, paddingHorizontal: 10, paddingVertical: 8, fontSize: size.letter.body },
  clear: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  cross: { position: 'absolute', width: 14, height: 1.8, borderRadius: 1 },
  one: { transform: [{ rotate: '45deg' }] },
  other: { transform: [{ rotate: '-45deg' }] },
})
