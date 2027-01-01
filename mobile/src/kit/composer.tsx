// The field at the bottom of a chat. It grows up to five lines and scrolls from then on; Return begins a new line, and only the
// button sends.
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native'
import { FIELD } from './keyboard-page'
import { StepIcon } from './step-icon'
import { size, useTheme } from './theme'

const LINE = 22
const LINES = 5
const EDGE = 11

export function Composer({ label, text, onText, onSend, can }: { label: string; text: string; onText: (text: string) => void; onSend: () => void; /** It can be sent now. */ can: boolean }) {
  const theme = useTheme()
  const { fontScale, height } = useWindowDimensions()
  const [focused, setFocused] = useState(false)
  const ready = can && text.trim() !== ''
  return (
    <View style={[styles.field, { backgroundColor: theme.surface, borderColor: focused ? theme.accent : theme.border }]}>
      <TextInput
        testID="message"
        nativeID={FIELD}
        // React Native reads the placeholder aloud after the label: the same words twice.
        accessibilityLabel={text === '' ? undefined : label}
        placeholder={label}
        placeholderTextColor={theme.muted}
        multiline
        value={text}
        onChangeText={onText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // With the largest letters five lines would leave no room for the chat.
        style={[styles.input, { color: theme.text, maxHeight: Math.min(LINES * LINE * fontScale + 2 * EDGE, height * 0.28) }]}
      />
      <Pressable testID="send" accessibilityRole="button" accessibilityLabel="Send" disabled={!ready} onPress={onSend} style={({ pressed }) => [styles.send, pressed && styles.pressed]}>
        <View style={[styles.round, ready && { backgroundColor: theme.primary }]}>
          <StepIcon kind="send" color={ready ? 'primaryText' : 'muted'} width={20} stroke={1.9} />
        </View>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderRadius: 22, borderCurve: 'continuous', minHeight: size.touch },
  input: { flex: 1, minHeight: size.touch - 2, paddingTop: EDGE - 1, paddingBottom: EDGE - 1, paddingLeft: 16, paddingRight: 4, fontSize: size.letter.body, lineHeight: LINE },
  send: { width: size.touch, height: size.touch - 2, alignItems: 'center', justifyContent: 'center' },
  round: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
})
