// The signs before a row: how a Project or a chat is. Each has a shape of its own, not only a colour, and its word stands
// beside it, so VoiceOver passes over them.
import { StyleSheet, View } from 'react-native'
import type { Tone } from '../data/projects'
import { type Theme, useTheme } from './theme'

/** The colour of the word beside a sign. */
export const TONE_COLOR: Readonly<Record<Tone, keyof Theme>> = { waits: 'blockedText', stopped: 'critical', works: 'workingText', quiet: 'muted' }

export function Sign({ tone }: { tone: Tone }) {
  const theme = useTheme()
  return (
    <View style={styles.box}>
      <View style={[styles[tone], tone === 'waits' ? { borderColor: theme.blocked } : tone === 'quiet' ? { borderColor: theme.border } : { backgroundColor: tone === 'works' ? theme.working : theme.critical }]} />
    </View>
  )
}

/** The Orchestrator: one that leads two. */
export function OrchestratorSign() {
  const { orchText } = useTheme()
  const dot = { backgroundColor: orchText }
  return (
    <View style={styles.orchestrator}>
      <View style={[styles.head, dot]} />
      <View style={[styles.arms, { borderColor: orchText }]} />
      <View style={styles.hands}>
        <View style={[styles.head, dot]} />
        <View style={[styles.head, dot]} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: 18, height: 21, alignItems: 'center', justifyContent: 'center' },
  waits: { width: 12, height: 12, borderRadius: 6, borderWidth: 3 },
  works: { width: 10, height: 10, borderRadius: 5 },
  stopped: { width: 10, height: 10, borderRadius: 2.5 },
  quiet: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.8 },
  orchestrator: { width: 20, height: 18, alignItems: 'center' },
  head: { width: 6, height: 6, borderRadius: 3 },
  arms: { width: 15, height: 6, borderWidth: 1.6, borderBottomWidth: 0, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  hands: { width: 20, flexDirection: 'row', justifyContent: 'space-between' },
})
