// One line of a chat, by its kind (src/data/chat-lines.ts): what the person said, what the agent answered, its steps as one line
// that opens, its Subagents, the answers that were given, and a word of worfy between them.
import { memo, useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { type ChatLine, plainOf } from '../data/chat-lines'
import { pieces, shownOf } from '../data/needs'
import { Card } from '../kit/card'
import { More } from '../kit/long'
import { Markdown } from '../kit/markdown/markdown'
import { Plain } from '../kit/plain'
import { Row } from '../kit/row'
import { StepIcon } from '../kit/step-icon'
import { size, useStacked, useTheme } from '../kit/theme'
import { Words } from '../kit/words'
import { timeOf } from '../link/words'

const STATE_WORDS: Readonly<Record<Extract<ChatLine, { kind: 'me' }>['state'], string>> = {
  '': '',
  sending: 'Sending\u2026',
  unknown: 'Not known whether it arrived',
  queued: 'Waits until this turn is over',
  held: 'Waits: the queue is stopped on the computer',
}
const minuteOf = (line: ChatLine | undefined): number | null => (line !== undefined && 'at' in line && line.at !== null ? Math.floor(line.at / 60_000) : null)

/** Whether the time stands over an answer: not when the line before it is of the same minute. */
export const isStamped = (line: ChatLine, before: ChatLine | undefined): boolean => line.kind === 'text' && line.at !== null && minuteOf(line) !== minuteOf(before)

interface Props {
  line: ChatLine
  stamped: boolean
  open: boolean
  onOpen: (key: string) => void
}

/** Drawn again only when the line itself is another one: a chat grows with every word of its agent. */
export const ChatLineView = memo(function ChatLineView({ line, stamped, open, onOpen }: Props) {
  return (
    <View style={styles.line}>
      {stamped && 'at' in line && line.at !== null && (
        <Words look="tiny" color="muted">
          {timeOf(line.at)}
        </Words>
      )}
      <Plain of={line} plain={<AsWritten text={plainOf(line)} />}>
        <Inside line={line} open={open} onOpen={onOpen} />
      </Plain>
    </View>
  )
})

function AsWritten({ text }: { text: string }) {
  return (
    <View testID="as-written">
      {pieces(text).map((piece, at) => (
        <Words key={at}>{piece}</Words>
      ))}
    </View>
  )
}

function Inside({ line, open, onOpen }: Omit<Props, 'stamped'>) {
  switch (line.kind) {
    case 'text':
      return (
        <View testID="answer">
          <Markdown text={line.text} grows={line.streaming} of={line.key} />
        </View>
      )
    case 'me':
      return <Own line={line} open={open} onOpen={onOpen} />
    case 'steps':
      return <Steps line={line} open={open} onOpen={onOpen} />
    case 'agent':
      return <Agent line={line} />
    case 'answered':
      return (
        <Card>
          {line.answers.map(({ question, answer }) => (
            <Row key={question} testID="answered" title={answer} note={question} />
          ))}
        </Card>
      )
    case 'poll':
      return (
        <Card>
          <Row testID="poll" dot="blocked" title={line.questions === 1 ? '1 question waits for you' : `${line.questions} questions wait for you`} note="Open the chat at the computer" />
        </Card>
      )
    case 'note':
      return (
        <View style={styles.note}>
          <Words look="tiny" color={line.failed ? 'critical' : 'muted'} testID="note">
            {line.text}
          </Words>
        </View>
      )
  }
}

function Own({ line: { key, text, files, state, at }, open, onOpen }: { line: Extract<ChatLine, { kind: 'me' }>; open: boolean; onOpen: (key: string) => void }) {
  const theme = useTheme()
  const { some, left } = useMemo(() => shownOf(text, open), [text, open])
  const under = state === '' ? (at === null ? '' : timeOf(at)) : STATE_WORDS[state]
  return (
    <View style={styles.own}>
      <View style={[styles.own, styles.all]} accessible testID="own" accessibilityLabel={['You', some.join('\n'), files, under].filter((part) => part !== '').join(', ')}>
        <View style={[styles.say, { backgroundColor: theme.selected }]}>
          {text !== '' && (
            <View>
              {some.map((piece, n) => (
                <Text key={n} selectable style={[styles.text, { color: theme.text }]}>
                  {piece}
                </Text>
              ))}
            </View>
          )}
          {files !== '' && (
            <Words look="small" color="muted">
              {files}
            </Words>
          )}
        </View>
        {under !== '' && (
          <Words look="tiny" color={state === 'unknown' ? 'blockedText' : 'muted'}>
            {under}
          </Words>
        )}
      </View>
      <More left={left} onPress={() => onOpen(key)} />
    </View>
  )
}

function Steps({ line: { key, icons, words, label, at, steps, running }, open, onOpen }: { line: Extract<ChatLine, { kind: 'steps' }>; open: boolean; onOpen: (key: string) => void }) {
  const theme = useTheme()
  const stacked = useStacked()
  return (
    <View>
      <Pressable
        testID="steps"
        accessibilityRole="button"
        accessibilityLabel={[label, at === null ? '' : timeOf(at)].filter((part) => part !== '').join(', ')}
        accessibilityState={{ expanded: open }}
        onPress={() => onOpen(key)}
        style={({ pressed }) => [styles.steps, stacked && styles.wrap, pressed && styles.pressed]}
      >
        <View style={styles.icons}>
          {icons.map(({ kind, failed }, n) => (
            <StepIcon key={n} kind={kind} color={failed ? 'critical' : running && n === icons.length - 1 ? 'working' : 'muted'} />
          ))}
        </View>
        <Words look="small" color="muted">
          {words}
        </Words>
        <View style={[styles.opens, { borderColor: theme.muted }, open && styles.opened]} />
        {at !== null && (
          <View style={styles.end}>
            <Words look="tiny" color="muted">
              {timeOf(at)}
            </Words>
          </View>
        )}
      </Pressable>
      {open && (
        <View style={styles.list} testID="step-list">
          {steps.map(({ key: step, kind, name, detail, state, error }) => (
            <View key={step} style={styles.step} accessible accessibilityLabel={[name, detail, state === 'error' ? 'failed' : state === 'running' ? 'runs' : '', error].filter((part) => part !== '').join(', ')}>
              <View style={styles.icon}>
                <StepIcon kind={kind} color={state === 'error' ? 'critical' : state === 'running' ? 'working' : 'muted'} />
              </View>
              <View style={styles.grow}>
                <Words look="line" color="text2" lines={3}>
                  {detail === '' ? name : `${name} ${detail}`}
                </Words>
                {error !== '' && (
                  <Words look="small" color="critical" lines={3}>
                    {error}
                  </Words>
                )}
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  )
}

const AGENT_WORDS = { works: 'Works', done: 'Done', failed: 'Failed' } as const
function Agent({ line: { name, line, state } }: { line: Extract<ChatLine, { kind: 'agent' }> }) {
  return (
    <View style={styles.step} accessible testID="agent" accessibilityLabel={[`Subagent ${name}`, AGENT_WORDS[state], line].filter((part) => part !== '').join(', ')}>
      <View style={styles.icon}>
        <StepIcon kind="agent" color={state === 'works' ? 'working' : state === 'failed' ? 'critical' : 'muted'} />
      </View>
      <View style={styles.grow}>
        <Words look="line" color="text2" lines={2}>
          {name}
        </Words>
        <Words look="small" color={state === 'works' ? 'workingText' : state === 'failed' ? 'critical' : 'muted'} lines={2}>
          {line === '' ? AGENT_WORDS[state] : line}
        </Words>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  line: { paddingBottom: 20, gap: 6 },
  text: { fontSize: size.letter.body, lineHeight: 23 },
  own: { alignItems: 'flex-end', gap: 3 },
  all: { width: '100%' },
  say: { maxWidth: '86%', borderRadius: 18, borderBottomRightRadius: 5, borderCurve: 'continuous', paddingVertical: 9, paddingHorizontal: 14, gap: 4 },
  note: { alignItems: 'center' },
  steps: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: size.touch, marginVertical: -8 },
  wrap: { flexWrap: 'wrap', marginVertical: 0 },
  pressed: { opacity: 0.6 },
  icons: { flexDirection: 'row', gap: 6 },
  opens: { width: 7, height: 7, borderTopWidth: 1.8, borderRightWidth: 1.8, transform: [{ rotate: '45deg' }] },
  opened: { transform: [{ rotate: '135deg' }] },
  end: { marginLeft: 'auto' },
  list: { paddingTop: 10, gap: 9 },
  step: { flexDirection: 'row', gap: 10 },
  icon: { paddingTop: 2 },
  grow: { flex: 1, gap: 1 },
})
