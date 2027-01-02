// A list with a field under it. Both follow the keyboard on the UI thread, in the same frames as the keyboard itself:
// React Native's own KeyboardAvoidingView starts only after JavaScript has heard of the keyboard, and the field came late.
import { createContext, type PropsWithChildren, type ReactNode, type Ref, useCallback, useRef } from 'react'
import { type ScrollViewProps, StyleSheet, View } from 'react-native'
import { KeyboardChatScrollView, type KeyboardChatScrollViewRef, KeyboardGestureArea, KeyboardStickyView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from './theme'

/** The field of the page. The finger that pulls the keyboard down starts to move it at the upper edge of this field. */
export const FIELD = 'chat-field'

/** The scroll view of a list whose end stays over the keyboard, for its `renderScrollComponent`. */
export function useKeyboardScroll() {
  const { bottom } = useSafeAreaInsets()
  return useCallback(
    ({ ref, ...props }: ScrollViewProps & { ref?: Ref<KeyboardChatScrollViewRef> }) => (
      <KeyboardChatScrollView {...props} ref={ref} offset={bottom} automaticallyAdjustContentInsets={false} contentInsetAdjustmentBehavior="never" keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" />
    ),
    [bottom],
  )
}

/** How much of the screen the field of the page takes over an open keyboard. */
export const FootHeight = createContext<{ readonly current: number }>({ current: 0 })

/** `foot` stands over the keyboard, or at the bottom of the page without one. */
export function KeyboardPage({ foot, children }: PropsWithChildren<{ foot: ReactNode }>) {
  const { bottom } = useSafeAreaInsets()
  const theme = useTheme()
  const height = useRef(0)
  return (
    <KeyboardGestureArea interpolator="ios" textInputNativeID={FIELD} style={styles.page}>
      <FootHeight value={height}>
        <View style={styles.page}>{children}</View>
      </FootHeight>
      <KeyboardStickyView offset={{ closed: 0, opened: bottom }} style={[styles.foot, { paddingBottom: bottom, backgroundColor: theme.bg, borderColor: theme.hair }]}>
        <View onLayout={({ nativeEvent }) => (height.current = nativeEvent.layout.height)}>{foot}</View>
      </KeyboardStickyView>
    </KeyboardGestureArea>
  )
}

const styles = StyleSheet.create({ page: { flex: 1 }, foot: { borderTopWidth: StyleSheet.hairlineWidth } })
