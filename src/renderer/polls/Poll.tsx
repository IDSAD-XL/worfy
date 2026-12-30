import { memo, useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { answerText, type GivenAnswer, type PollAnswer } from '../../shared/polls/answer'
import type { PollQuestion, Round } from '../../shared/polls/round'
import { asSentence, roundInWords, withoutLetter } from '../../shared/polls/text'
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
import { hintProps } from '../theme/kit/hint'
import { Radio, RadioGroup } from '../theme/kit/RadioGroup'
import { pollPart } from './poll-find'
import { answersOf, changePoll, EMPTY_DRAFT, followPoll, givenTo, isOpen, markSent, pollDraft, pollKey, settlePolls, unsentOf, usePollDrafts, useUnsaved, without, yesToAll, type PollDraft, type PollPick } from './poll-store'
import { PollsContext, type PollsHere } from './polls'
import type { ShownPoll } from './read-polls'
import './poll.css'

// A round of questions of the agent as a poll (worfy-live-blocks ticket 02, ADR-0131): in the chat of a Session and of a
// Product Session it stands in place of the round's text, between the message's text before and after it.
//
// One frame holds every question of the round, so it is read whole, without Back and Next. A question has its number and
// title, its text, its options as lines where the text shows them (../../shared/polls/round.ts), and one answer: an option,
// «Yes» or «No» to the advice where there are no options, or the person's own words, in a field a link opens. The advice stands
// under the option it names, else on a line of its own. The last action replaces the one before it.
//
// An answered question stays as it was (ticket 13, the owner's word): its options, its text and the focus are where they
// were, and another answer is one press away. An answer never scrolls the chat. The words an option replaced stay in their
// field, struck through, as they are not in the answer. No answer changes the height of a question or of the foot, at any
// width: the chat that stands at its end would move the question from under the pointer. So what comes with an answer has
// its room before it, and nothing goes from the foot. «Clear answer» goes with its press, so the question takes the focus,
// not a button of it: one more Enter must not answer (as ../theme/kept-focus.ts).
// «Yes to all advice» fills the questions that have no answer and sends nothing; «Send answers» (⌘↩) sends all of them as
// one ordinary message (../../shared/polls/answer.ts), the ones left out as «no answer». The input field and the comments on
// quotes are not touched. An inactive control is `aria-disabled`, never `disabled`: that would take the focus from under the
// person, and ⌘↩ with it.
//
// What the history says of it (read-polls.ts) folds it: answered — the questions with their answers; answered in the chat,
// with «Open again»; a newer round came. A click on its line shows the message as it was written.
//
// Find (⌘F) looks in the agent's texts alone (poll-find.ts): each has its id in `data-find`. The current match opens the
// folded poll it is in. No comment is put on a part of a poll (`data-no-quote`, ../session/quote-text.ts).
//
// The texts are the agent's: they are drawn as Markdown or as plain text and run nothing, and a code block has no Run
// (no `runId`). A poll is an answer in words, never a permission: a tool asks for its own (PermissionCard.tsx).

type TextProps = Pick<MarkdownProps, 'projectId' | 'sessionDir' | 'breaks' | 'rehypePlugins' | 'epicLinks'>

export interface AgentTextProps extends TextProps {
  text: string
  runId?: string | undefined
  /** The anchor of the finished message this text is; undefined while it is being written and for Claude Code's own text. */
  poll: string | undefined
  /** The id find knows a part of this message by (transcript-find.ts). */
  find: (part: string) => string
  /** Find's current match in this message needs the folded poll opened: the step to the match. */
  reveal: string | null
}

/** A message of the agent in a chat: Markdown, with its round of questions, if it asks one, as a poll. */
export function AgentText({ text, runId, poll: anchor, find, reveal, ...rest }: AgentTextProps) {
  const here = useContext(PollsContext)
  const shown = anchor === undefined ? undefined : here?.polls.get(anchor)
  if (here === null || anchor === undefined || shown === undefined) return <Markdown text={text} runId={runId} {...rest} />
  const { intro, tail, tailAt } = shown.round
  return (
    <div className="w-poll-message">
      {intro.trim() === '' ? null : (
        <div data-find={find(pollPart.intro)}>
          <Markdown text={intro} runId={runId} {...rest} />
        </div>
      )}
      <Poll anchor={anchor} shown={shown} here={here} row={find('')} reveal={reveal} {...rest} />
      {/* A code block of the message is known by its place in it: blank lines keep the place, and draw nothing. */}
      {tail.trim() === '' ? null : (
        <div data-find={find(pollPart.tail)}>
          <Markdown text={'\n'.repeat(tailAt) + tail} runId={runId} {...rest} />
        </div>
      )}
    </div>
  )
}

/** The agent's text inside a poll: no code block of it can be run, and a link names the host it opens. */
const Said = ({ text, className, find, ...rest }: TextProps & { text: string; className?: string; find: string }): ReactNode =>
  text === '' ? null : (
    <div className={className} data-find={find}>
      <Markdown text={text} showLinkHost {...rest} />
    </div>
  )

/** One press of Enter does one thing: held, it would press again what it has just pressed, or what took the focus from it. */
const onePress = (event: KeyboardEvent<HTMLElement>): void => {
  if (!event.repeat || event.key !== 'Enter') return
  event.preventDefault()
  event.stopPropagation()
}

/** What a control gets: `act` on a press; inactive with the reason `hint`, or without one while `off`. */
const control = <E,>(hint: string | null, off: boolean, act: (event: E) => void, title?: string) => ({
  ...writeAction<E>(hint, off ? () => undefined : act, title),
  ...(off ? { 'aria-disabled': 'true' as const } : {}),
})

/** What the person does with question `n`. */
interface QuestionActs {
  pick: (n: number, pick: PollPick) => void
  write: (n: number, text: string) => void
  /** They have left the field they typed in: a screen reader is told the answer, once for all of the words. */
  wrote: (n: number) => void
  clear: (n: number) => void
}

/** The last step of find into each folded poll: one the person folds after it stays folded, also when the row is drawn again. */
const revealedBy = new Map<string, string>()

/** One poll. A chat that draws the text around it itself, the Assistant's, takes it alone; the others take AgentText. */
export const Poll = memo(function Poll({ anchor, shown, here, row, reveal, ...rest }: TextProps & { anchor: string; shown: ShownPoll; here: PollsHere; row: string; reveal: string | null }) {
  const { round, state } = shown
  const { session, sessionId, refusal, queued } = here
  const masking = useContext(MaskingContext)
  const key = pollKey(session, anchor)
  const kept = usePollDrafts((all) => all[key]) ?? EMPTY_DRAFT
  // Opened in this very render: find scrolls to the match as soon as it is drawn.
  const toOpen = reveal !== null && revealedBy.get(key) !== reveal ? reveal : null
  const draft = toOpen === null || kept.unfolded ? kept : { ...kept, unfolded: true }
  useLayoutEffect(() => {
    if (reveal === null) revealedBy.delete(key)
    if (toOpen === null) return
    revealedBy.set(key, toOpen)
    if (!pollDraft(key).unfolded) changePoll(key, { unfolded: true })
  }, [key, reveal, toOpen])
  const unsaved = useUnsaved(key)
  const fold = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  // What a screen reader is told: each line is an element of its own, so the same words are told again.
  const [told, setTold] = useState<readonly { id: number; text: string }[]>([])

  const sent = draft.sending === 'sent'
  // The message came to the agent, though it may not read as this poll's answer: Masking hid a value the titles name.
  const delivered = (state.kind === 'chat' || state.kind === 'answered') && draft.message !== null && state.said.includes(draft.message)
  const inQueue = sent && queued !== null && queued.includes(draft.message ?? '')
  const answers = state.kind === 'answered' ? state.answers : sent ? answersOf(round, draft) : null
  const open = isOpen(state, draft)

  // Folded by a newer round, or by an answer from elsewhere, before these were sent: they stay in sight, but for the ones
  // on their way to the agent.
  const unsent = inQueue || delivered ? [] : unsentOf(round, draft, answers)

  // The button that sent it is gone with the questions: the focus goes to the line they fold into.
  useLayoutEffect(() => {
    if (wasOpen.current && !open && sent && document.activeElement === document.body) fold.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open, sent])

  const tell = (text: string): void => {
    const { length } = answersOf(round, pollDraft(key)).filter(({ given }) => given !== null)
    setTold((was) => [...was.slice(-2), { id: (was.at(-1)?.id ?? 0) + 1, text: `${text}. ${length} of ${round.questions.length} answered` }])
  }
  const tellAnswer = (n: number): void => {
    const question = round.questions.find((each) => each.n === n)
    const given = question === undefined ? null : givenTo(question, pollDraft(key))
    if (question !== undefined && given !== null) tell(unmask(`Question ${n}, ${question.title}: ${answerWords(question, given)}`, masking.shown))
  }
  const acts: QuestionActs = {
    pick: (n, pick) => {
      if (pollDraft(key).picks[n] === pick) return
      changePoll(key, ({ picks }) => ({ picks: { ...picks, [n]: pick } }))
      tellAnswer(n)
    },
    write: (n, text) => changePoll(key, ({ picks, words }) => ({ picks: without(picks, n), words: { ...words, [n]: text } })),
    wrote: tellAnswer,
    clear: (n) => changePoll(key, ({ picks }) => ({ picks: without(picks, n) })),
  }
  const takeAdvice = (): void => {
    changePoll(key, (now) => ({ picks: yesToAll(round, now) }))
    tell('The advice is taken')
  }

  const send = async (asIs = false): Promise<void> => {
    // Read at the press, not from the render: a second press before the next render finds the first one on its way.
    const now = pollDraft(key)
    const given = answersOf(round, now)
    if (sessionId === null || refusal !== null || now.sending !== 'no' || given.every((answer) => answer.given === null)) return
    // An answer from another window or Machine may have come since the last render: the poll folds, and nothing goes.
    const latest = here.now().get(anchor)
    if (latest !== undefined && !isOpen(latest.state, now)) return
    changePoll(key, { sending: 'now', problem: null })
    const text = answerText(given)
    const follow = followPoll(key)
    const going = here.send === undefined ? invoke('agent.send', { sessionId, text, answerText: true, ...(asIs ? { masking: { reveal: [], override: MASKING_OFF } } : {}) }) : here.send(text)
    const result = await going.finally(() => follow.stop())
    if (!result.ok) return changePoll(follow.key(), { sending: 'no', problem: result.error })
    markSent(follow.key(), result.value?.text ?? text)
    // The chat may have shown the message before main answered here.
    settlePolls(follow.key().slice(0, -anchor.length - 1), here.now())
  }

  const notSaved =
    unsaved && (open || sent || unsent.length > 0) ? (
      <div className="w-poll__unsaved" role="status" data-testid="poll-unsaved">
        These answers could not be saved. They stay in this window until it closes: a restart loses them.
      </div>
    ) : null

  const name = unmask(roundInWords(round), masking.shown)
  if (!open) {
    const waiting = sent && state.kind !== 'answered' && !delivered
    const says = waiting ? 'Waiting to send' : answers !== null ? 'Answered' : state.kind === 'chat' ? 'Answered in the chat' : state.kind === 'ended' ? 'A new chat began below' : 'Newer questions are below'
    // Not while the message waits: what is changed then would never go. Taken out of the queue, it opens the poll itself.
    const reopens = refusal === null && state.kind === 'chat' && state.last && answers === null
    // Close gives a queue back to the field of the Node, and another window can take the message out: nothing here says so.
    // Only of a live Session is it known. Pressed while the message may still go, the answers would go twice.
    const back = waiting && queued !== null && !inQueue
    // A closed Session has no queue to look in: what it takes to go on is the reason that nothing goes.
    const waits = waiting && queued === null ? refusal : null
    return (
      <section className="w-poll w-poll--folded" aria-label={name} data-no-quote="" data-testid="poll" data-state={waiting ? 'waiting' : answers !== null ? 'answered' : state.kind}>
        <div className="w-poll__line">
          <button ref={fold} type="button" className="w-poll__fold" aria-expanded={draft.unfolded} title={draft.unfolded ? 'Hide the questions' : 'Show the questions as the agent wrote them'} data-testid="poll-fold" onKeyDown={onePress} onClick={() => changePoll(key, { unfolded: !draft.unfolded })}>
            <Chevron open={draft.unfolded} />
            <span className="w-poll__says">{says}</span>
            {answers === null ? <Words round={round} /> : <span className="w-poll__count">{countOf(answers)}</span>}
          </button>
          {reopens ? (
            <Button variant="link" data-testid="poll-reopen" onClick={() => changePoll(key, { reopened: true, unfolded: false, sending: 'no', message: null })}>
              Open again
            </Button>
          ) : null}
          {back ? (
            <Button variant="link" title="This answer no longer waits to be sent: open the poll to send it again" data-testid="poll-back" onClick={() => changePoll(key, { sending: 'no', message: null, reopened: state.kind === 'chat' })}>
              Back to the answers
            </Button>
          ) : null}
        </div>
        {waits === null ? null : (
          <div className="w-poll__waits" data-testid="poll-waits">
            {waits}
          </div>
        )}
        {answers === null ? null : <Answers answers={answers} testId="poll-answer" />}
        {reopens || unsent.length === 0 ? null : (
          <div data-testid="poll-unsent">
            <span className="w-poll__unsent">Filled in and not sent</span>
            <Answers answers={unsent} testId="poll-unsent-answer" />
          </div>
        )}
        {notSaved}
        {draft.unfolded ? <Said className="w-poll__source" text={round.source} find={row + pollPart.source} {...rest} /> : null}
      </section>
    )
  }

  const answered = answersOf(round, draft).filter(({ given }) => given !== null).length
  const total = round.questions.length
  const busy = draft.sending !== 'no'
  const more = Object.keys(yesToAll(round, draft)).length > Object.keys(draft.picks).length
  const keys = shortcutLabel(SHORTCUTS.pollSend)
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys come up from the control inside that has the focus; the poll is no control.
    <section
      className="w-poll"
      aria-label={name}
      data-no-quote=""
      data-testid="poll"
      data-state="open"
      onClickCapture={(event: MouseEvent) => {
        // «Open again» brings the questions under the pointer: the second press of a double click there answers and sends nothing.
        if (event.detail < 2) return
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDownCapture={(event: KeyboardEvent<HTMLElement>) => {
        // The reason stands among the options: the kit would choose one by the arrows of a link in it. Here they scroll.
        if (event.key.startsWith('Arrow') && event.target instanceof Element && event.target.closest('.w-poll__reason') !== null) event.stopPropagation()
        // Held, Enter would send again while main refuses, and write into the field it opened.
        onePress(event)
      }}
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
        <Question key={question.n} question={question} draft={draft} acts={acts} hint={refusal} busy={busy} row={row} text={rest} />
      ))}
      <div className="w-poll__foot">
        <Button variant="primary" data-testid="poll-send" {...control(refusal, answered === 0 || busy, () => void send(), `Send the answers as one message (${keys})`)}>
          Send answers
        </Button>
        {total > 1 ? (
          <Button data-testid="poll-yes-to-all" {...control(refusal, !more || busy, takeAdvice, 'Take the advice where there is no answer yet. Nothing is sent')}>
            Yes to all advice
          </Button>
        ) : null}
        <span className="w-poll__status" data-testid="poll-status">
          {refusal ?? (
            <>
              {/* As wide for 9 of 12 as for 10 of 12. */}
              <span className="w-poll__done" style={{ minWidth: `${String(total).length}ch` }}>
                {answered}
              </span>
              {` of ${total} answered`}
            </>
          )}
        </span>
        {draft.problem === null ? null : (
          <div className="w-poll__problem" role="alert" data-testid="poll-problem">
            <span>{draft.problem}</span>
            {isNotMasked(draft.problem) && windowMachine() === null && here.send === undefined ? (
              <Button data-testid="poll-send-as-is" {...control(null, busy, () => void send(true), 'Send the answers without Masking: the model gets the text as it stands here')}>
                Send as is
              </Button>
            ) : null}
          </div>
        )}
        {notSaved}
      </div>
      <div className="w-poll__heard" role="status" aria-atomic="false" data-testid="poll-told">
        {told.map(({ id, text }) => (
          <div key={id}>{text}</div>
        ))}
      </div>
    </section>
  )
})

interface QuestionProps {
  question: PollQuestion
  draft: PollDraft
  acts: QuestionActs
  /** Why nothing can be answered; null: it can. */
  hint: string | null
  busy: boolean
  /** What the id of a part begins with, for find. */
  row: string
  /** How the agent's texts are drawn. */
  text: TextProps
}

/** Of the person's words once a button was pressed: they are struck through, and this is the tooltip of their field, under the pointer and at the focus of the keyboard, and what a screen reader says. */
const LEFT_OUT = 'These words are not in the answer: another one is chosen'

function Question({ question, draft, acts, hint, busy, row, text }: QuestionProps) {
  const { shown } = useContext(MaskingContext)
  const titleId = useId()
  const reason = useId()
  const [fieldOpen, setFieldOpen] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  /** Typed in since the field was last left. */
  const typed = useRef(false)
  const { n, options, recommended, advice } = question
  const pick = draft.picks[n]
  const chosen = pick === 'yes' ? recommended : typeof pick === 'number' ? pick : null
  // Words typed before a button was pressed stay in sight, and an edit of them is the answer again.
  const words = draft.words[n] ?? ''
  const idle = pick !== undefined && words.trim() !== ''
  const hasField = fieldOpen || words !== ''
  const inactive = hint !== null || busy
  const says = idle ? LEFT_OUT : hint

  // The link that opened the field is gone with the press: the field takes the focus.
  useLayoutEffect(() => {
    if (!fieldOpen || document.activeElement === field.current) return
    field.current?.focus({ preventScroll: true })
    // jsdom has no scrollIntoView.
    field.current?.scrollIntoView?.({ block: 'nearest' })
  }, [fieldOpen])

  return (
    <div className="w-poll__question" role="group" tabIndex={-1} aria-labelledby={titleId} data-testid="poll-question" data-answered={givenTo(question, draft) !== null}>
      <Said className="w-poll__lead" text={question.lead} find={row + pollPart.of(n, 'lead')} {...text} />
      <div className="w-poll__head">
        <span className="w-question__chip w-mono">Q{n}</span>
        <span className="w-poll__title" id={titleId} data-find={row + pollPart.of(n, 'title')}>
          {maskedText(question.title, shown)}
        </span>
      </div>
      <Said text={asSentence(question.body)} find={row + pollPart.of(n, 'body')} {...text} />
      {options.length === 0 ? null : (
        <RadioGroup
          className="w-poll__options"
          aria-labelledby={titleId}
          value={chosen === null ? null : String(chosen)}
          readOnly={inactive}
          onValueChange={(value: string) => acts.pick(n, Number(value))}
        >
          {options.map((option, at) => [
            <Radio
              key={option.label}
              value={String(at)}
              className="w-question__option w-question__option--dense"
              data-testid="poll-option"
              data-chosen={at === chosen}
              aria-describedby={at === recommended ? reason : undefined}
              // Enter is no key of a radio, and a person who reads «press» tries it.
              onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                if (event.key === 'Enter' && !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)) event.currentTarget.click()
              }}
              // A press is the group's, as the arrows are.
              {...control(hint, busy, () => undefined)}
            >
              <AnswerOption dense {...(option.letter === null ? {} : { sign: option.letter })} label={option.label} description={option.note} advised={at === recommended} find={{ label: row + pollPart.option(n, at, 'label'), note: row + pollPart.option(n, at, 'note') }} />
            </Radio>,
            at === recommended ? (
              <div key="reason" id={reason} className="w-poll__reason" data-lettered={option.letter !== null} data-testid="poll-reason">
                <Said text={withoutLetter(advice, option.letter)} find={row + pollPart.of(n, 'advice')} {...text} />
              </div>
            ) : null,
          ])}
        </RadioGroup>
      )}
      <Said text={question.after} find={row + pollPart.of(n, 'after')} {...text} />
      {advice === '' || recommended !== null ? null : (
        <div className="w-poll__advice" data-testid="poll-advice">
          {/* With options that the advice names none of, nothing else shows that «Yes to all advice» took it: the mark looks as a
              pressed «Yes», and says so to a screen reader. More words in it would wrap the advice anew. */}
          <span className="w-question__advised" data-chosen={pick === 'yes' && options.length > 0}>
            Advice
            {pick === 'yes' && options.length > 0 ? <span className="w-poll__heard">, your answer</span> : null}
          </span>
          <Said className="w-poll__advice-text" text={advice} find={row + pollPart.of(n, 'advice')} {...text} />
        </div>
      )}
      <div className="w-poll__answer">
        {advice === '' || options.length > 0 ? null : (
          <>
            <Button className="w-poll__yes" data-testid="poll-yes" aria-pressed={pick === 'yes'} {...control(hint, busy, () => acts.pick(n, 'yes'), 'Take the advice')}>
              Yes
            </Button>
            <Button className="w-poll__yes" data-testid="poll-no" aria-pressed={pick === 'no'} {...control(hint, busy, () => acts.pick(n, 'no'), 'Turn the advice down')}>
              No
            </Button>
          </>
        )}
        {hasField ? (
          <textarea
            ref={field}
            className="w-poll__own"
            rows={1}
            aria-label="In your own words"
            placeholder="In your own words"
            data-testid="poll-own"
            value={words}
            data-left-out={idle}
            readOnly={inactive}
            {...(says === null ? {} : hintProps(says))}
            // Emptied again, it stays: the person is in it.
            onFocus={() => setFieldOpen(true)}
            onChange={(event) => {
              typed.current = true
              acts.write(n, event.target.value)
            }}
            onBlur={() => {
              if (typed.current) acts.wrote(n)
              typed.current = false
            }}
          />
        ) : (
          <Button variant="link" aria-label="Answer in your own words" data-testid="poll-own-open" {...control(hint, busy, () => setFieldOpen(true))}>
            <span className="w-poll__own-link">
              <span className="w-poll__wide">Answer in your </span>own words
            </span>
          </Button>
        )}
        <Button
          variant="link"
          aria-label="Clear answer"
          // Its room is kept before the answer: under a press the words must not wrap anew, nor this link take a line of its own.
          style={pick === undefined ? { visibility: 'hidden' } : undefined}
          data-testid="poll-clear"
          {...control(hint, busy, ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
            currentTarget.closest<HTMLElement>('.w-poll__question')?.focus({ preventScroll: true })
            acts.clear(n)
          })}
        >
          <span>
            Clear<span className="w-poll__wide"> answer</span>
          </span>
        </Button>
      </div>
    </div>
  )
}

const countOf = (answers: readonly PollAnswer[]): string => `${answers.filter(({ given }) => given !== null).length} of ${answers.length}`

/** What the round asks, in words, cut to the line; its tooltip has all of them. */
function Words({ round }: { round: Round }) {
  const { shown } = useContext(MaskingContext)
  const words = roundInWords(round)
  return (
    <span className="w-poll__words" title={unmask(words, shown)}>
      {maskedText(words, shown)}
    </span>
  )
}

function givenWords(given: GivenAnswer): string {
  if (given.kind === 'yes') return 'Yes, as advised'
  if (given.kind === 'no') return 'No, not as advised'
  return given.kind === 'option' ? given.label : given.text.trim()
}

/** The answer as its question shows it: the option the advice named, where there is one. */
function answerWords({ options, recommended }: PollQuestion, given: GivenAnswer): string {
  const option = given.kind === 'yes' && recommended !== null ? options[recommended] : undefined
  return option === undefined ? givenWords(given) : `${option.label}, as advised`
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
