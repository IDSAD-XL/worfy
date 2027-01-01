// A round of questions in its chat, as the window of worfy has it (src/renderer/polls/): every question with its answers under it, the
// advice at the answer it names, and own words for each. Nothing goes until Send, and then all of it is one message. What can be
// pressed and what became of it, data/polls.ts says.
import { createContext, type ReactNode, useContext } from 'react'
import { StyleSheet, View } from 'react-native'
import type { PollAnswer } from '../../../../../src/shared/polls/answer'
import { answersOf, countOf, givenWords, type PollPick, without, withWords, yesToAll } from '../../../../../src/shared/polls/draft'
import type { PollQuestion, Round } from '../../../../../src/shared/polls/round'
import { asSentence, withoutLetter } from '../../../../../src/shared/polls/text'
import type { ChatLine } from '../../../data/chat-lines'
import type { Draft } from '../../../data/drafts'
import { NO_POLL, type PollCan, pollCard, type PollEntry } from '../../../data/polls'
import { Button } from '../../../kit/button'
import { Card } from '../../../kit/card'
import { Field } from '../../../kit/field'
import { Markdown } from '../../../kit/markdown/markdown'
import { Option } from '../../../kit/option'
import { Problem } from '../../../kit/problem'
import { Words } from '../../../kit/words'

/** The longest own words of one question: as long as of a question with a request. */
const OWN_MAX = 4_000

/** What the chat gives its rounds. */
export interface PollsHere {
  entries: Draft['polls']
  sent: Draft['sent']
  can: (round: Round) => PollCan
  /** Whether the answer `entry` took its way some time ago and the computer still shows the round as open. */
  isLost: (round: Round, entry: PollEntry) => boolean
  fill: (anchor: string, next: Partial<PollEntry>) => void
  send: (anchor: string) => void
}
export const Polls = createContext<PollsHere | null>(null)

type PollLine = Extract<ChatLine, { kind: 'poll' }>

/** `open`: the questions of a round that is over stand there as the agent wrote them. */
export function Poll({ line, open, onOpen }: { line: PollLine; open: boolean; onOpen: (key: string) => void }) {
  const here = useContext(Polls)
  if (here === null) return <Markdown text={line.round.source} of={line.key} />
  const { anchor, round, stands } = line
  const entry = here.entries[anchor] ?? NO_POLL
  const sent = here.sent?.poll === anchor ? here.sent : null
  const card = pollCard(stands, round, entry, sent, here.isLost(round, entry))
  const head = (
    <View style={styles.part}>
      <Words look="strong" testID="poll">
        {card.title}
      </Words>
      {card.note !== '' && (
        <Words look="small" color="text2">
          {card.note}
        </Words>
      )}
    </View>
  )
  if (card.shows === 'questions') return <Questions line={line} entry={entry} head={head} here={here} />
  return (
    <Card>
      {head}
      {card.answers.some(({ given }) => given !== null) && <Answers answers={card.answers} testID="poll-answer" />}
      {card.unsent.length > 0 && (
        <View>
          <View style={styles.part}>
            <Words look="state" color="blockedText">
              Filled in here and not sent
            </Words>
          </View>
          <Answers answers={card.unsent} testID="poll-unsent" />
        </View>
      )}
      {open && (
        <View style={styles.part} testID="poll-source">
          <Markdown text={round.source} of={`${line.key}-source`} />
        </View>
      )}
      <View style={styles.part}>
        {card.back && <Button small look="plain" title="Back to the answers" onPress={() => here.fill(anchor, { message: null })} />}
        <Button small look="plain" title={open ? 'Hide the questions' : 'Show the questions'} onPress={() => onOpen(line.key)} />
      </View>
    </Card>
  )
}

function Answers({ answers, testID }: { answers: readonly PollAnswer[]; testID: string }) {
  return (
    <View style={styles.part}>
      {answers.map(({ n, title, given }) => {
        const words = given === null ? 'No answer' : givenWords(given)
        return (
          <View key={n} accessible testID={testID} accessibilityLabel={`${title}: ${words}`}>
            <Words look="small" color="muted">
              {title}
            </Words>
            <Words look="gist" color={given === null ? 'muted' : 'text'}>
              {words}
            </Words>
          </View>
        )
      })}
    </View>
  )
}

function Questions({ line: { key, anchor, round }, entry, head, here }: { line: PollLine; entry: PollEntry; head: ReactNode; here: PollsHere }) {
  const can = here.can(round)
  const busy = entry.checking
  const answers = answersOf(round, entry)
  const all = yesToAll(round, entry)
  const more = Object.keys(all).length > Object.keys(entry.picks).length
  const fill = (next: Partial<PollEntry>): void => here.fill(anchor, { ...next, problem: '' })
  return (
    <Card>
      {head}
      {round.questions.map((question) => (
        <Question key={question.n} question={question} of={`${key}-${question.n}`} entry={entry} reads={can.reads} disabled={!can.fill || busy} onFill={fill} />
      ))}
      <View style={[styles.part, styles.send]}>
        <Problem text={entry.problem} testID="poll-problem" />
        {can.why !== '' && can.why !== entry.problem && (
          <Words look="small" color="text2" testID="poll-why">
            {can.why}
          </Words>
        )}
        {!can.reads && (
          <>
            {round.questions.length > 1 && more && <Button small look="plain" title="Yes to all advice" note="Where there is no answer yet" disabled={!can.fill || busy} onPress={() => fill({ picks: all })} />}
            <Button title={busy ? 'Looking once more\u2026' : 'Send answers'} note={`${countOf(answers)} answered`} disabled={!can.send || busy || answers.every(({ given }) => given === null)} onPress={() => here.send(anchor)} />
          </>
        )}
      </View>
    </Card>
  )
}

interface QuestionProps {
  question: PollQuestion
  /** What its blocks of code are known by, as the key of a line. */
  of: string
  entry: PollEntry
  /** This phone may only read. */
  reads: boolean
  disabled: boolean
  onFill: (next: Partial<PollEntry>) => void
}
function Question({ question, of, entry, reads, disabled, onFill }: QuestionProps) {
  const { n, title, lead, body, after, options, recommended, advice } = question
  const pick = entry.picks[n]
  const words = entry.words[n] ?? ''
  // «Yes» to the advice is the option the advice names.
  const chosen = pick === 'yes' ? recommended : typeof pick === 'number' ? pick : null
  const named = recommended === null ? undefined : options[recommended]
  // Pressed once more, a choice is taken back.
  const press = (to: PollPick, is: boolean): void => onFill({ picks: is ? without(entry.picks, n) : { ...entry.picks, [n]: to } })
  const idle = pick !== undefined && words.trim() !== ''
  return (
    <View style={styles.part} testID="poll-question">
      {lead !== '' && <Markdown text={lead} of={`${of}-lead`} />}
      <View>
        <Words look="state" color="muted">{`Q${n}`}</Words>
        <Words look="strong">{title}</Words>
      </View>
      {body !== '' && <Markdown text={asSentence(body)} of={of} />}
      {options.map((option, at) => (
        <View key={at} style={styles.option}>
          {reads ? (
            <View testID="poll-option">
              <Words look="gist">{option.letter === null ? option.label : `${option.letter}. ${option.label}`}</Words>
              {option.note !== '' && (
                <Words look="small" color="text2">
                  {option.note}
                </Words>
              )}
            </View>
          ) : (
            <Option dense mark="one" title={option.label} note={option.note} {...(option.letter === null ? {} : { sign: option.letter })} advised={at === recommended} chosen={at === chosen} disabled={disabled} onPress={() => press(at, at === chosen)} />
          )}
          {at === recommended && <Advice text={withoutLetter(advice, option.letter)} of={`${of}-advice`} named={reads} />}
        </View>
      ))}
      {after !== '' && <Markdown text={after} of={`${of}-after`} />}
      {named === undefined && advice !== '' && <Advice text={advice} of={`${of}-advice`} named />}
      {!reads && options.length === 0 && advice !== '' && (
        <View style={styles.option}>
          <Option dense mark="one" title="Yes, as advised" note="" chosen={pick === 'yes'} disabled={disabled} onPress={() => press('yes', pick === 'yes')} />
          <Option dense mark="one" title="No" note="" chosen={pick === 'no'} disabled={disabled} onPress={() => press('no', pick === 'no')} />
        </View>
      )}
      {!reads && (
        <View style={styles.option}>
          <Field label={`Q${n}, in your own words`} testID={`poll-own-${n}`} value={words} onChangeText={(text) => onFill(withWords(entry, n, text))} editable={!disabled} multiline maxLength={OWN_MAX} kept />
          {idle && (
            <Words look="small" color="muted">
              These words are not in the answer: another one is chosen.
            </Words>
          )}
        </View>
      )}
    </View>
  )
}

/** Why the agent advises it. `named`: no row over it says that it is the advice. */
const Advice = ({ text, of, named }: { text: string; of: string; named: boolean }) => (
  <View style={styles.advice} testID="poll-advice">
    {named && (
      <Words look="state" color="accent">
        Advice
      </Words>
    )}
    <Markdown text={asSentence(text)} of={of} />
  </View>
)

const styles = StyleSheet.create({
  part: { paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
  send: { gap: 10 },
  option: { gap: 6 },
  advice: { paddingHorizontal: 12, paddingBottom: 2, gap: 2 },
})
