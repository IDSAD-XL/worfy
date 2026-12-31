// A card: rows on a surface of their own, a hair line between them.
import { Children, Fragment, type PropsWithChildren } from 'react'
import { StyleSheet, View } from 'react-native'
import { size, useTheme } from './theme'

export function Card({ children }: PropsWithChildren) {
  const theme = useTheme()
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      {Children.toArray(children).map((row, at) => (
        <Fragment key={at}>
          {at > 0 && <View style={[styles.line, { backgroundColor: theme.hair }]} />}
          {row}
        </Fragment>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: size.card, borderCurve: 'continuous', overflow: 'hidden' },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 14 },
})
