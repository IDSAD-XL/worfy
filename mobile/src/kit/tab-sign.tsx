// The signs of the tabs, drawn as in the prototype: three lines for Overview, a folder for the Projects. VoiceOver reads the name.
import { StyleSheet, View } from 'react-native'

export function OverviewSign({ color }: { color: string }) {
  const line = { backgroundColor: color }
  return (
    <View style={styles.box}>
      <View style={[styles.line, styles.whole, line]} />
      <View style={[styles.line, styles.short, line]} />
      <View style={[styles.line, styles.middle, line]} />
    </View>
  )
}

export function ProjectsSign({ color }: { color: string }) {
  return (
    <View style={styles.box}>
      <View style={[styles.ear, { borderColor: color }]} />
      <View style={[styles.folder, { borderColor: color }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: 25, height: 22, justifyContent: 'center' },
  line: { height: 2, borderRadius: 1, marginVertical: 2.3, marginLeft: 3 },
  whole: { width: 19 },
  short: { width: 12 },
  middle: { width: 15 },
  ear: { width: 9, height: 4, marginLeft: 3, borderWidth: 2, borderBottomWidth: 0, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  folder: { width: 19, height: 13, marginLeft: 3, borderWidth: 2, borderRadius: 3, borderTopLeftRadius: 0 },
})
