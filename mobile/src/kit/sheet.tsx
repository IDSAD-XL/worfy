// A sheet from below: iOS draws it, as a page of the navigation. sheetOptions go to its Stack.Screen, Sheet is what it holds.
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack'
import type { PropsWithChildren } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { size, type Theme } from './theme'
import { Words } from './words'

/** Half of the screen first, then nearly all of it: with large letters the content is longer than a half. */
export const sheetOptions = (theme: Theme): NativeStackNavigationOptions => ({
  presentation: 'formSheet',
  headerShown: false,
  sheetAllowedDetents: [0.5, 0.92],
  sheetGrabberVisible: true,
  sheetCornerRadius: 22,
  contentStyle: { backgroundColor: theme.bg },
})

export function Sheet({ title, children }: PropsWithChildren<{ title: string }>) {
  const { bottom } = useSafeAreaInsets()
  return (
    <ScrollView contentContainerStyle={[styles.sheet, { paddingBottom: bottom + size.page }]}>
      <Words look="section">{title}</Words>
      {children}
    </ScrollView>
  )
}

const styles = StyleSheet.create({ sheet: { padding: size.page, paddingTop: 28, gap: 14 } })
