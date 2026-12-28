import { memo, useContext, useId, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { answerText, type GivenAnswer, type PollAnswer } from '../../shared/polls/answer'
import type { PollQuestion, Round } from '../../shared/polls/round'
import { roundInWords } from '../../shared/polls/text'
import { isNotMasked } from '../../shared/masking/unreadable'
import { SHORTCUTS } from '../../shared/shortcuts'
import { invoke, windowMachine } from '../ipc'
import { Markdown, type MarkdownProps } from '../markdown/Markdown'
import { writeAction } from '../projects/read-only'
import { AnswerOption } from '../session/AnswerOption'
import { MASKING_OFF } from '../session/composer/masking-input'
import { MaskingContext, maskedText, unmask } from '../session/transcript-view'
import { label as shortcutLabel, matches as matchesShortcut } from '../shortcuts/match'
import { Button } from '../theme/Button'
import { Radio, RadioGroup } from '../theme/kit/RadioGroup'
import { answersOf, changePoll, EMPTY_DRAFT, givenTo, pollDraft, usePollDrafts, yesToAll, type PollDraft, type PollPick } from './poll-store'
import { PollsContext, type PollsHere } from './polls'
import type { ShownPoll } from './read-polls'
import './poll.css'

// A round of questions of the agent as a poll (worfy-live-blocks ticket 02, ADR-0131): in the chat of a Session and of a
// Product Session it stands in place of the round's text, between the message's text before and after it.
//
// One frame holds every question of the round, so it is read whole, without Back and Next. A question has its number and
// title, its text, its options as buttons where the text shows them (../../shared/polls/round.ts), the advice, and one answer
// out of three: «Yes» takes the advice, an option, or the person's own words. The last action replaces the one before it.
// «Yes to all advice» fills the questions that have no answer and sends nothing; «Send answers» (⌘↩) sends all of them as
// one ordinary message (../../shared/polls/answer.ts), the ones left out as «no answer». The input field and the comments on
// quotes are not touched. An inactive control is `aria-disabled`, never `disabled`: that would take the focus from under the
// person, and ⌘↩ with it.
//
// What the history says of it (read-polls.ts) folds it: answered — the questions with their answers; answered in the chat,
// with «Open again»; a newer round came. A click on its line shows the message as it was written.
//
// The texts are the agent's: they are drawn as Markdown or as plain text and run nothing, and a code block has no Run
// (no `runId`). A poll is an answer in words, never a permission: a tool asks for its own (PermissionCard.tsx).

type TextProps = Pick<MarkdownProps, 'projectId' | 'sessionDir' | 'breaks' | 'rehypePlugins' | 'epicLinks'>

export interface AgentTextProps extends TextProps {
  text: string
  runId?: string | undefined
  /** The anchor of the finished message this text is; undefined while it is being written and for Claude Code's own text. */
  poll: string | undefined
}

/** A message of the agent in a chat: Markdown, with its round of questions, if it asks one, as a poll. */
export function AgentText({ text, runId, poll: anchor, ...rest }: AgentTextProps) {
  const here = useContext(PollsContext)
  const shown = anchor === undefined ? undefined : here?.polls.get(anchor)
  if (here === null || anchor === undefined || shown === undefined) return <Markdown text={text} runId={runId} {...rest} />
  const { intro, tail, tailAt } = shown.round
  return (
    <div className="w-poll-message">
      {intro.trim() === '' ? null : <Markdown text={intro} runId={runId} {...rest} />}
      <Poll anchor={anchor} shown={shown} here={here} {...rest} />
      {/* A code block of the message is known by its place in it: blank lines keep the place, and draw nothing. */}
      {tail.trim() === '' ? null : <Markdown text={'\n'.repeat(tailAt) + tail} runId={runId} {...rest} />}
    </div>
  )
}

/** The agent's text inside a poll: no code block of it can be run, and a link names the host it opens. */
const Said = ({ text, className, ...rest }: TextProps & { text: string; className?: string }): ReactNode =>
  text === '' ? null : (
    <div className={className}>
      <Markdown text={text} showLinkHost {...rest} />
    </div>
  )

/** What a control gets: `act` on a press; inactive with the reason `hint`, or without one while `off`. */
const control = <E,>(hint: string | null, off: boolean, act: (event: E) => void, title?: string) => ({
  ...writeAction<E>(hint, off ? () => undefined : act, title),
  ...(off ? { 'aria-disabled': 'true' as const } : {}),
})

const Poll = memo(function Poll({ anchor, shown, here, ...rest }: TextProps & { anchor: string; shown: ShownPoll; here: PollsHere }) {
  const { round, state } = shown
  const { session, sessionId, refusal } = here
  const masking = useContext(MaskingContext)
  const key = `${session}:${anchor}`
  const draft = usePollDrafts((all) => all[key]) ?? EMPTY_DRAFT
  const fold = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  const sent = draft.sending === 'sent'
  // The message came to the agent, though it does not read as this poll's answer: Masking hid a value the titles name.
  const delivered = state.kind === 'chat' && draft.message !== null && state.said.includes(draft.message)
  const answers = state.kind === 'answered' ? state.answers : sent ? answersOf(round, draft) : null
  const open = answers === null && (state.kind === 'open' || (state.kind === 'chat' && state.last && draft.reopened))

  // Folded by a newer round, or by an answer from elsewhere, before these were sent: they stay in sight.
  const unsent = draft.sending === 'sent' ? [] : answersOf(round, draft).filter(({ given }, at) => given !== null && JSON.stringify(given) !== JSON.stringify(answers?.[at]?.given))

  // The button that sent it is gone with the questions: the focus goes to the line they fold into.
  useLayoutEffect(() => {
    if (wasOpen.current && !open && sent && document.activeElement === document.body) fold.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open, sent])

  const send = async (asIs = false): Promise<void> => {
    // Read at the press, not from the render: a second press before the next render finds the first one on its way.
    const now = pollDraft(key)
    const given = answersOf(round, now)
    if (sessionId === null || refusal !== null || now.sending !== 'no' || given.every((answer) => answer.given === null)) return
    changePoll(key, { sending: 'now', problem: null })
    const text = answerText(given)
    const result = await invoke('agent.send', { sessionId, text, answerText: true, ...(asIs ? { masking: { reveal: [], override: MASKING_OFF } } : {}) })
    changePoll(key, result.ok ? { sending: 'sent', message: result.value?.text ?? text, reopened: false, unfolded: false } : { sending: 'no', problem: result.error })
  }

  const name = unmask(roundInWords(round), masking.shown)
  if (!open) {
    const waiting = sent && state.kind !== 'answered' && !delivered
    const says = waiting ? 'Waiting to send' : answers !== null ? 'Answered' : state.kind === 'chat' ? 'Answered in the chat' : 'Newer questions are below'
    // Not while the message waits: what is changed then would never go. Taken out of the queue, it opens the poll itself.
    const reopens = refusal === null && state.kind === 'chat' && state.last && answers === null
    return (
      <section className="w-poll w-poll--folded" aria-label={name} data-testid="poll" data-state={waiting ? 'waiting' : answers !== null ? 'answered' : state.kind}>
        <div className="w-poll__line">
          <button ref={fold} type="button" className="w-poll__fold" aria-expanded={draft.unfolded} title={draft.unfolded ? 'Hide the questions' : 'Show the questions as the agent wrote them'} data-testid="poll-fold" onClick={() => changePoll(key, { unfolded: !draft.unfolded })}>
            <Chevron open={draft.unfolded} />
            <span className="w-poll__says">{says}</span>
            {answers === null ? <Words round={round} /> : <span className="w-poll__count">{countOf(answers)}</span>}
          </button>
          {reopens ? (
            <Button variant="link" data-testid="poll-reopen" onClick={() => changePoll(key, { reopened: true, unfolded: false, sending: 'no', message: null })}>
              Open again
            </Button>
          ) : null}
        </div>
        {answers === null ? null : <Answers answers={answers} testId="poll-answer" />}
        {reopens || unsent.length === 0 ? null : (
          <div data-testid="poll-unsent">
            <span className="w-poll__unsent">Filled in and not sent</span>
            <Answers answers={unsent} testId="poll-unsent-answer" />
          </div>
        )}
        {draft.unfolded ? <Said className="w-poll__source" text={round.source} {...rest} /> : null}
      </section>
    )
  }

  const answered = answersOf(round, draft).filter(({ given }) => given !== null).length
  const total = round.questions.length
  const busy = draft.sending !== 'no'
  const unadvised = round.questions.filter((question) => question.advice === '' && givenTo(question, draft) === null).length
  const more = Object.keys(yesToAll(round, draft)).length > Object.keys(draft.picks).length
  const keys = shortcutLabel(SHORTCUTS.pollSend)
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys come up from the control inside that has the focus; the poll is no control.
    <section
      className="w-poll"
      aria-label={name}
      data-testid="poll"
      data-state="open"
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.nativeEvent.isComposing || !matchesShortcut(event.nativeEvent, SHORTCUTS.pollSend)) return
        event.preventDefault()
        void send()
      }}
    >
      {draft.reopened && state.kind === 'chat' ? (
        <div className="w-poll__line">
          <span className="w-poll__says">Answered in the chat</span>
          <Button variant="link" data-testid="poll-close" onClick={() => changePoll(key, { reopened: false })}>
            Fold
          </Button>
        </div>
      ) : null}
      {round.questions.map((question) => (
        <Question key={question.n} question={question} draft={draft} change={(change) => changePoll(key, change)} hint={refusal} busy={busy} {...rest} />
      ))}
      <div className="w-poll__foot">
        <Button variant="primary" data-testid="poll-send" {...control(refusal, answered === 0 || busy, () => void send(), `Send the answers as one message (${keys})`)}>
          Send answers
        </Button>
        {total > 1 && total > unadvised ? (
          <Button data-testid="poll-yes-to-all" {...control(refusal, !more || busy, () => changePoll(key, (now) => ({ picks: yesToAll(round, now) })), 'Take the advice where there is no answer yet. Nothing is sent')}>
            Yes to all advice
          </Button>
        ) : null}
        <span className="w-poll__status" data-testid="poll-status">
          {refusal ?? (
            <>
              <span>{`${answered} of ${total} answered`}</span>
              {unadvised > 0 && total > 1 ? <span>{unadvised === 1 ? '1 question has no advice' : `${unadvised} questions have no advice`}</span> : null}
            </>
          )}
        </span>
        {draft.problem === null ? null : (
          <div className="w-poll__problem" role="alert" data-testid="poll-problem">
            <span>{draft.problem}</span>
            {isNotMasked(draft.problem) && windowMachine() === null ? (
              <Button data-testid="poll-send-as-is" {...control(null, busy, () => void send(true), 'Send the answers without Masking: the model gets the text as it stands here')}>
                Send as is
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
})

interface QuestionProps extends TextProps {
  question: PollQuestion
  draft: PollDraft
  change: (change: (now: PollDraft) => Partial<PollDraft>) => void
  /** Why nothing can be answered; null: it can. */
  hint: string | null
  busy: boolean
}

function Question({ question, draft, change, hint, busy, ...rest }: QuestionProps) {
  const { shown } = useContext(MaskingContext)
  const title = useId()
  const leftOut = useId()
  const { n, options, recommended, advice } = question
  const pick = draft.picks[n]
  const chosen = pick === 'yes' ? recommended : (pick ?? null)
  // «Yes» and the option the advice names are one answer.
  const yes = pick === 'yes' || (recommended !== null && pick === recommended)
  const given = givenTo(question, draft)
  // Words typed before a button was pressed stay in sight, and an edit of them is the answer again.
  const words = draft.words[n] ?? ''
  const idle = pick !== undefined && words.trim() !== ''

  const press = (next: PollPick): void => change(({ picks }) => ({ picks: { ...picks, [n]: next } }))
  const takeBack = (): void => change(({ picks }) => ({ picks: Object.fromEntries(Object.entries(picks).filter(([each]) => Number(each) !== n)) }))

  return (
    <div className="w-poll__question" role="group" aria-labelledby={title} data-testid="poll-question" data-answered={given !== null}>
      <Said className="w-poll__lead" text={question.lead} {...rest} />
      <div className="w-poll__head">
        <span className="w-question__chip w-mono" data-answered={given !== null}>
          Q{n}
        </span>
        <span className="w-poll__title" id={title}>
          {maskedText(question.title, shown)}
        </span>
      </div>
      <Said text={question.body} {...rest} />
      {options.length === 0 ? null : (
        <RadioGroup className="w-question__options" aria-labelledby={title} value={chosen === null ? null : String(chosen)} readOnly={hint !== null || busy} onValueChange={(value: string) => press(Number(value))}>
          {options.map((option, at) => (
            <Radio
              key={option.label}
              value={String(at)}
              className="w-question__option"
              data-testid="poll-option"
              data-chosen={at === chosen}
              // The choice goes through the group. A click on the chosen one takes it back; the group's own press, by the arrows, has no `detail`.
              {...control(hint, busy, (event: MouseEvent) => (at === chosen && event.detail > 0 ? takeBack() : undefined))}
            >
              <AnswerOption {...(option.letter === null ? {} : { sign: option.letter })} label={option.label} description={option.note} advised={at === recommended} />
            </Radio>
          ))}
        </RadioGroup>
      )}
      <Said text={question.after} {...rest} />
      {advice === '' ? null : (
        <div className="w-poll__advice">
          <span className="w-poll__advice-label">Advice</span>
          <Said text={advice} {...rest} />
        </div>
      )}
      <div className="w-poll__answer">
        {advice === '' ? null : (
          <Button className="w-poll__yes" data-testid="poll-yes" aria-pressed={yes} {...control(hint, busy, () => (yes ? takeBack() : press('yes')), 'Take the advice')}>
            Yes
          </Button>
        )}
        <textarea
          className="w-poll__own"
          rows={1}
          aria-label="In your own words"
          placeholder="In your own words"
          data-testid="poll-own"
          value={words}
          data-left-out={idle}
          aria-describedby={idle ? leftOut : undefined}
          readOnly={hint !== null || busy}
          title={hint ?? undefined}
          onChange={(event) => {
            const text = event.target.value
            change(({ picks, words }) => ({ picks: Object.fromEntries(Object.entries(picks).filter(([each]) => Number(each) !== n)), words: { ...words, [n]: text } }))
          }}
        />
        {idle ? (
          <span className="w-poll__left-out" id={leftOut} data-testid="poll-left-out">
            These words are not in the answer: another one is chosen
          </span>
        ) : null}
      </div>
    </div>
  )
}

const countOf = (answers: readonly PollAnswer[]): string => `${answers.filter(({ given }) => given !== null).length} of ${answers.length}`

/** What the round asks, in words, cut to the line. */
function Words({ round }: { round: Round }) {
  const { shown } = useContext(MaskingContext)
  return <span className="w-poll__words">{maskedText(roundInWords(round), shown)}</span>
}

function givenWords(given: GivenAnswer): string {
  if (given.kind === 'yes') return 'Yes, as advised'
  return given.kind === 'option' ? given.label : given.text.trim()
}

/** Questions of a folded poll, each with its answer. */
function Answers({ answers, testId }: { answers: readonly PollAnswer[]; testId: string }) {
  const { shown } = useContext(MaskingContext)
  return (
    <ul className="w-poll__answers">
      {answers.map(({ n, title, given }) => (
        <li key={n} className="w-poll__answered" data-testid={testId}>
          <span className="w-question__chip w-mono">Q{n}</span>
          <span className="w-poll__pair">
            <span className="w-poll__asked">{maskedText(title, shown)}</span>
            <span className="w-poll__given" data-none={given === null}>
              {given === null ? 'No answer' : maskedText(givenWords(given), shown)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="w-poll__chevron" data-open={open} width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  )
}
