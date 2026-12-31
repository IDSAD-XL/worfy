import { useEffect, useRef, useState } from 'react'
import { StyleSheet, TextInput, type TextInputProps, View } from 'react-native'
import { size, useTheme } from './theme'
import { noteTyped } from './typed'
import { Words } from './words'

/** One line to type into, with its name above it. */
export function Field({ label, onChangeText, ...input }: { label: string } & Omit<TextInputProps, 'style' | 'accessibilityLabel' | 'onFocus' | 'onBlur'>) {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  const self = useRef({}).current
  useEffect(() => () => noteTyped(self, ''), [self])
  function change(text: string) {
    noteTyped(self, text)
    onChangeText?.(text)
  }
  return (
    <View style={styles.field}>
      <Words look="small" color="text2">
        {label}
      </Words>
      <TextInput
        {...input}
        onChangeText={change}
        accessibilityLabel={label}
        placeholderTextColor={theme.muted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, { backgroundColor: theme.surface, borderColor: focused ? theme.accent : theme.border, color: theme.text }]}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  input: { minHeight: size.row, borderWidth: 1, borderRadius: size.button, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 11, fontSize: size.letter.body },
})
