// What became of the answer the person gave here, in the place of the buttons.
import type { PropsWithChildren } from 'react'
import { StyleSheet, View } from 'react-native'
import { ALREADY_ANSWERED } from '../../../../../src/shared/ipc/assistant-home-view'
import type { Reply } from '../../../data/needs'
import { Button } from '../../../kit/button'
import { InSight } from '../../../kit/page'
import { useAnnounce } from '../../../kit/problem'
import { size, useTheme } from '../../../kit/theme'
import { Words } from '../../../kit/words'

/** `good`: it went as the person wanted. */
function Said({ title, note, good = false, children }: PropsWithChildren<{ title: string; note: string; good?: boolean }>) {
  const theme = useTheme()
  useAnnounce(note === '' ? title : `${title}. ${note}`)
  return (
    <View style={[styles.said, { backgroundColor: good ? theme.readyBg : theme.surface }]}>
      <Words look="strong" color={good ? 'readyText' : 'text'} testID="reply">
        {title}
      </Words>
      {note !== '' && (
        <Words look="line" color="text2" testID="reply-note">
          {note}
        </Words>
      )}
      {children}
    </View>
  )
}

/** Somebody else was first; `words`: what the person had answered here. */
export const AlreadyAnswered = ({ words = '' }: { words?: string }) => (
  <Said title={ALREADY_ANSWERED} note={`${words === '' ? '' : `Your answer did not count: ${words}. `}It was answered somewhere else, or the agent does not wait for it any more. The chat shows which.`} />
)

/** The Session ended, and its request with it. */
export const ChatClosed = ({ words = '' }: { words?: string }) => <Said title="This chat is closed" note={`${words === '' ? '' : `Your answer did not count: ${words}. `}Nothing waits in it any more.`} />

/** `name`: the computer. A reply that failed is not here: its words stand over the buttons, which are there again. */
export function ReplyShown({ reply, name, onUndo }: { reply: Exclude<Reply, { state: 'failed' }>; name: string; onUndo: () => void }) {
  switch (reply.state) {
    case 'held':
      return (
        // Large text or a long question would leave Undo under the edge of the screen until it is too late.
        <InSight>
          <Said title={`Sending: ${reply.words}`} note={`It goes to ${name} in a moment, also when you leave the app.`} good>
            <Button title="Undo" look="plain" onPress={onUndo} />
          </Said>
        </InSight>
      )
    case 'sending':
      return <Said title={`Sending: ${reply.words}`} note="" good />
    case 'sent':
      return <Said title={`You answered: ${reply.words}`} note="" good />
    case 'already':
      return <AlreadyAnswered words={reply.words} />
    case 'unknown':
      return <Said title={`Your answer: ${reply.words}`} note={reply.problem} />
  }
}

const styles = StyleSheet.create({ said: { gap: 10, padding: 14, borderRadius: size.card, borderCurve: 'continuous' } })
