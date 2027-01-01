// What an agent asks with answers to choose from: one question, or several at once. One question with one answer is answered by a tap,
// and Undo takes a wrong one back; anything else is chosen first and sent with a button. Own words go beside the options or
// instead of them, as in the window of worfy (src/shared/agent/questions.ts holds the rules of both).
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { OpenRequestEvent } from '../../../../../src/shared/agent/events'
import { EMPTY_PICK, pickWithOther, type QuestionPick, toggledPick } from '../../../../../src/shared/agent/questions'
import { visible, visibleLines } from '../../../../../src/shared/visible'
import { answerWords, isAnswered } from '../../../data/need-words'
import type { Answer } from '../../../data/needs'
import { Button } from '../../../kit/button'
import { Code } from '../../../kit/code'
import { Field } from '../../../kit/field'
import { Long } from '../../../kit/long'
import { Option } from '../../../kit/option'
import { Words } from '../../../kit/words'

type Questions = Extract<OpenRequestEvent, { type: 'question_request' }>

/** The longest own words worfy takes: questionPickSchema. */
const OWN_MAX = 4_000

/** `onPick` is null while nobody may answer: then the options are only read. */
interface Props {
  request: Questions
  picks: readonly QuestionPick[]
  disabled: boolean
  onPick: ((picks: readonly QuestionPick[]) => void) | null
  onAnswer: (answer: Answer, words: string) => void
}

function Asked({ text }: { text: string }) {
  const [whole, setWhole] = useState(false)
  return <Long text={text} whole={whole} onWhole={() => setWhole(true)} look="section" testID="need-title" />
}

/** The questions with their options. `picks`: what is chosen and typed so far. */
export function QuestionShown({ request, picks, disabled, onPick, onAnswer }: Props) {
  const { questions } = request
  const atOnce = questions.length === 1 && !questions[0]!.multiSelect
  return questions.map((question, at) => {
    const pick = picks[at] ?? EMPTY_PICK
    const change = (next: QuestionPick): void => onPick?.(questions.map((_, n) => (n === at ? next : (picks[n] ?? EMPTY_PICK))))
    return (
      <View key={at} style={styles.question}>
        <View style={styles.head}>
          {questions.length > 1 && question.header !== '' && (
            <Words look="state" color="muted">
              {visible(question.header)}
            </Words>
          )}
          <Asked text={visibleLines(question.question)} />
          {question.multiSelect && (
            <Words look="small" color="muted">
              Choose one or more
            </Words>
          )}
        </View>
        {question.options.map(({ label, description, preview }, option) => (
          <View key={option} style={styles.option}>
            {onPick === null ? (
              <View>
                <Words look="strong" testID="need-option">
                  {visible(label)}
                </Words>
                {description !== '' && (
                  <Words look="small" color="text2">
                    {visibleLines(description)}
                  </Words>
                )}
              </View>
            ) : (
              <Option
                title={visible(label)}
                note={visibleLines(description)}
                mark={atOnce ? undefined : question.multiSelect ? 'many' : 'one'}
                chosen={pick.selected.includes(label)}
                disabled={disabled}
                onPress={() => {
                  const next = toggledPick(question, pick, label)
                  if (atOnce) onAnswer({ kind: 'picks', picks: [next] }, visible(label))
                  else change(next)
                }}
              />
            )}
            {preview !== null && <Code text={visibleLines(preview)} wide />}
          </View>
        ))}
        {onPick !== null && (
          <Field
            label={questions.length > 1 ? `${question.header === '' ? `Question ${at + 1}` : visible(question.header)}, in your own words` : 'In your own words'}
            testID={`own-${at + 1}`}
            value={pick.other ?? ''}
            onChangeText={(text) => change(pickWithOther(question, pick, text))}
            editable={!disabled}
            multiline
            maxLength={OWN_MAX}
            kept
          />
        )}
      </View>
    )
  })
}

export function QuestionAnswers({ request, picks, disabled, onAnswer }: Omit<Props, 'onPick'>) {
  const { questions } = request
  return (
    <View style={styles.answers}>
      <Button title="Send" disabled={disabled || !isAnswered(questions, picks)} onPress={() => onAnswer({ kind: 'picks', picks }, visibleLines(answerWords(questions, picks)))} />
      <Button title="Decline" note="The agent goes on without an answer" look="plain" disabled={disabled} onPress={() => onAnswer({ kind: 'decline' }, 'Decline')} />
    </View>
  )
}

const styles = StyleSheet.create({ question: { gap: 10 }, head: { gap: 4 }, option: { gap: 6 }, answers: { gap: 8 } })
