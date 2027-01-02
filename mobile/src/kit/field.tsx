import { type ComponentRef, createContext, useContext, useEffect, useRef, useState } from 'react'
import { StyleSheet, TextInput, type TextInputProps, View } from 'react-native'
import { size, useTheme } from './theme'
import { noteTyped } from './typed'
import { Words } from './words'

/** Keeps a field that is typed into between the top of its list and the keyboard. Null: the page does it itself (kit/page.tsx). */
export const FieldInSight = createContext<((field: ComponentRef<typeof View>) => void) | null>(null)

/**
 * One line to type into, with its name above it. `kept`: what is typed is not lost with the page, so a pressed push may leave it.
 * `tall`: many lines, as a letter has; it grows with them until the keyboard is near, and scrolls from then on.
 */
export function Field({ label, kept = false, tall = false, onChangeText, ...input }: { label: string; kept?: boolean; tall?: boolean } & Omit<TextInputProps, 'style' | 'accessibilityLabel' | 'onFocus' | 'onBlur'>) {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  const [self] = useState(() => ({}))
  const inSight = useContext(FieldInSight)
  const place = useRef<ComponentRef<typeof View>>(null)
  const show = (): void => void (place.current !== null && inSight?.(place.current))
  useEffect(() => () => noteTyped(self, ''), [self])
  // The page may empty it too, by a press on something else.
  useEffect(() => {
    if (input.value === '') noteTyped(self, '')
  }, [self, input.value])
  function change(text: string) {
    if (!kept) noteTyped(self, text)
    onChangeText?.(text)
  }
  return (
    // It grows with what is typed.
    <View ref={place} onLayout={() => focused && show()} style={styles.field}>
      <Words look="small" color="text2">
        {label}
      </Words>
      <TextInput
        {...input}
        onChangeText={change}
        accessibilityLabel={label}
        placeholderTextColor={theme.muted}
        onFocus={() => (setFocused(true), show())}
        onBlur={() => setFocused(false)}
        multiline={tall || input.multiline}
        style={[styles.input, tall && styles.tall, { backgroundColor: theme.surface, borderColor: focused ? theme.accent : theme.border, color: theme.text }]}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  tall: { minHeight: 148, maxHeight: 260 },
  input: { minHeight: size.row, borderWidth: 1, borderRadius: size.button, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 11, fontSize: size.letter.body },
})
