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

const GONE = 'It was answered somewhere else, or the agent does not wait for it any more. The chat shows which.'
/** Somebody else was first; `words`: what the person had answered here. `note`: what may have become of a thing no agent waits for. */
export const AlreadyAnswered = ({ words = '', note = GONE }: { words?: string; note?: string }) => (
  <Said title={ALREADY_ANSWERED} note={`${words === '' ? '' : `Your answer did not count: ${words}. `}${note}`} />
)

/** The list has it not, and nobody knows whether it still waits (standsOf of data/projects.ts). */
export const NotInTheList = ({ note }: { note: string }) => <Said title="Not in the list now" note={note} />

/** The answer to a Ticket went, from here or from the computer, and the Ticket does not show it yet. */
export const TicketSent = () => <Said title="Sent" note="The Orchestrator records it in the Ticket." good />

/** The Session ended, and its request with it. */
export const ChatClosed = ({ words = '' }: { words?: string }) => <Said title="This chat is closed" note={`${words === '' ? '' : `Your answer did not count: ${words}. `}Nothing waits in it any more.`} />

interface ShownProps {
  reply: Reply
  /** The computer. */
  name: string
  onUndo: () => void
  /** What was pressed is no answer but a thing to do: Resume, Dismiss. */
  act?: boolean
  /** Of one that somebody else answered. */
  gone?: string
}

/** One that failed is here only once its thing is gone: until then its words stand over the buttons, which are there again. */
export function ReplyShown({ reply, name, onUndo, act = false, gone }: ShownProps) {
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
      return <Said title={`${act ? 'Done' : 'You answered'}: ${reply.words}`} note={reply.note ?? ''} good />
    case 'already':
      return <AlreadyAnswered words={reply.words} note={gone} />
    case 'unknown':
    case 'taken':
      return <Said title={`${act ? 'You pressed' : 'Your answer'}: ${reply.words}`} note={reply.problem} />
    case 'failed':
      return <Said title={`${act ? 'You pressed' : 'Your answer'}: ${reply.words}`} note={`${reply.problem} ${gone ?? ''}`.trim()} />
  }
}

const styles = StyleSheet.create({ said: { gap: 10, padding: 14, borderRadius: size.card, borderCurve: 'continuous' } })
