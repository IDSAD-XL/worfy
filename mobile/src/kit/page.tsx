import type { PropsWithChildren } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { size } from './theme'

/** A page that scrolls under the title bar and moves up for the keyboard. */
export const Page = ({ children }: PropsWithChildren) => (
  <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.page}>
    {children}
  </ScrollView>
)

const styles = StyleSheet.create({ page: { padding: size.page, gap: 14 } })
