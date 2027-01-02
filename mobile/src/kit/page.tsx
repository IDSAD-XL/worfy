import { type ComponentRef, createContext, type PropsWithChildren, useCallback, useContext, useRef } from 'react'
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { size } from './theme'

type Part = ComponentRef<typeof View>

/** How a page brings a part of itself into sight. One that is no `Page` gives its own way. */
export const Reveal = createContext<(part: Part) => void>(() => {})

/** A page that scrolls under the title bar and moves up for the keyboard. */
export function Page({ children }: PropsWithChildren) {
  const { height } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const content = useRef<Part>(null)
  const reveal = useCallback(
    (part: Part): void =>
      content.current?.measureInWindow((_x, top) =>
        part.measureInWindow((_partX, partTop, _width, partHeight) => {
          const end = partTop + partHeight + bottom + size.page
          if (end > height) scroll.current?.scrollTo({ y: end - top - height, animated: true })
        }),
      ),
    [height, bottom],
  )
  return (
    <Reveal value={reveal}>
      <ScrollView ref={scroll} innerViewRef={content} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.page}>
        {children}
      </ScrollView>
    </Reveal>
  )
}

/** A part of the page that comes into sight by itself, down to its end: what the person has only a moment for. */
export function InSight({ children }: PropsWithChildren) {
  const reveal = useContext(Reveal)
  const part = useRef<Part>(null)
  return (
    <View ref={part} onLayout={() => part.current !== null && reveal(part.current)}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({ page: { padding: size.page, gap: 14 } })
