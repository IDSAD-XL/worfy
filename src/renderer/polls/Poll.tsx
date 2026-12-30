import { memo, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { answerText, type GivenAnswer, type PollAnswer } from '../../shared/polls/answer'
import type { PollQuestion, Round } from '../../shared/polls/round'
import { roundInWords, withoutLetter } from '../../shared/polls/text'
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
import { layerOf } from '../theme/open-layers'
import { pollPart, type PollReveal } from './poll-find'
import { answersOf, changePoll, EMPTY_DRAFT, followPoll, givenTo, isFolded, isOpen, markSent, pollDraft, pollKey, settlePolls, unsentOf, usePollDrafts, useUnsaved, without, yesToAll, type PollDraft, type PollPick } from './poll-store'
import { PollsContext, type PollsHere } from './polls'
import type { ShownPoll } from './read-polls'
import './poll.css'

// A round of questions of the agent as a poll (worfy-live-blocks ticket 02, ADR-0131): in the chat of a Session and of a
// Product Session it stands in place of the round's text, between the message's text before and after it.
//
// One frame holds every question of the round, so it is read whole, without Back and Next. A question has its number and
// title, its text, its options as lines where the text shows them (../../shared/polls/round.ts), and one answer: an option,
// «Yes» to the advice where there are no options, or the person's own words, in a field a link opens. The advice stands
// under the option it names, else on a line of its own. The last action replaces the one before it.
//
// An answered question stands as one line with «Change» (poll-store.ts, `isFolded`): at once after a press, and once the
// person has left it after words or the arrows. A press moves the focus on to the next question without an answer, and after
// the last one to «Send answers»; a person who has left is where they went. The question takes it, not a button of it: one
// more Enter must not answer what nobody has read (as ../theme/kept-focus.ts). A field with words in it is never taken
// away while its question is open, and the words an option replaced stay in the draft, with a note on the line.
// «Yes to all advice» fills the questions that have no answer and sends nothing; «Send answers» (⌘↩) sends all of them as
// one ordinary message (../../shared/polls/answer.ts), the ones left out as «no answer». The input field and the comments on
// quotes are not touched. An inactive control is `aria-disabled`, never `disabled`: that would take the focus from under the
// person, and ⌘↩ with it. An answer moves what is under the pointer, so the second press of a double click and a key still
// held do nothing.
//
// What the history says of it (read-polls.ts) folds it: answered — the questions with their answers; answered in the chat,
// with «Open again»; a newer round came. A click on its line shows the message as it was written.
//
// Find (⌘F) looks in the agent's texts alone (poll-find.ts): each has its id in `data-find`. The current match opens the
// question or the folded poll it is in. No comment is put on a part of a poll (`data-no-quote`, ../session/quote-text.ts).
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
  /** What find's current match in this message needs opened, and by which step to it: `question:3 <step>`. */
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

/** What a control gets: `act` on a press; inactive with the reason `hint`, or without one while `off`. */
const control = <E,>(hint: string | null, off: boolean, act: (event: E) => void, title?: string) => ({
  ...writeAction<E>(hint, off ? () => undefined : act, title),
  ...(off ? { 'aria-disabled': 'true' as const } : {}),
})

/** What the person does with question `n`. `keys`: by a key or a screen reader, not by the pointer. */
interface QuestionActs {
  /** `done`: this is the answer; else the person is still choosing, with the arrows. */
  pick: (n: number, pick: PollPick, done: boolean, keys: boolean) => void
  write: (n: number, text: string) => void
  change: (n: number) => void
  clear: (n: number) => void
  /** The focus or a press went elsewhere: what the question holds is its answer. */
  leave: (n: number) => void
}

/** What is brought into view, and the focus with it, once a press on question `n` is drawn. */
interface Move {
  n: number
  to: 'next' | 'answer' | 'question'
  keys: boolean
}

const questionIn = (poll: HTMLElement, n: number): HTMLElement | null => poll.querySelector(`[data-question="${n}"]`)

/** Where the answer of an open question was given. */
const answerIn = (question: HTMLElement): HTMLElement | null =>
  question.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ?? question.querySelector<HTMLElement>('.w-poll__own:not([data-left-out="true"])')

// jsdom has no scrollIntoView.
const intoView = (element: HTMLElement | null | undefined): void => void element?.scrollIntoView?.({ block: 'nearest' })

/** The last step of find into something that folds in each poll: what the person folds after it stays folded, also when the row is drawn again. */
const revealedBy = new Map<string, string>()

/** `draft` with what find's current match is in opened; the same draft when it is open. */
function opened({ questions }: Round, draft: PollDraft, reveal: string): PollDraft {
  const [what] = reveal.split(' ') as [Exclude<PollReveal, null>]
  if (what === 'poll') return draft.unfolded ? draft : { ...draft, unfolded: true }
  const question = questions.find(({ n }) => what === `question:${n}`)
  return question === undefined || !isFolded(question, draft) ? draft : { ...draft, editing: { ...draft.editing, [question.n]: true } }
}

/** One poll. A chat that draws the text around it itself, the Assistant's, takes it alone; the others take AgentText. */
export const Poll = memo(function Poll({ anchor, shown, here, row, reveal, ...rest }: TextProps & { anchor: string; shown: ShownPoll; here: PollsHere; row: string; reveal: string | null }) {
  const { round, state } = shown
  const { session, sessionId, refusal, queued } = here
  const masking = useContext(MaskingContext)
  const key = pollKey(session, anchor)
  const kept = usePollDrafts((all) => all[key]) ?? EMPTY_DRAFT
  // Opened in this very render: find scrolls to the match as soon as it is drawn.
  const toOpen = reveal !== null && revealedBy.get(key) !== reveal ? reveal : null
  const draft = toOpen === null ? kept : opened(round, kept, toOpen)
  useLayoutEffect(() => {
    if (reveal === null) revealedBy.delete(key)
    if (toOpen === null) return
    revealedBy.set(key, toOpen)
    const now = pollDraft(key)
    const next = opened(round, now, toOpen)
    if (next !== now) changePoll(key, next)
  }, [key, reveal, toOpen, round])
  const unsaved = useUnsaved(key)
  const fold = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const poll = useRef<HTMLElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  const move = useRef<Move | null>(null)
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

  useLayoutEffect(() => {
    const going = move.current
    move.current = null
    if (going === null || poll.current === null) return
    const question = questionIn(poll.current, going.n)
    if (going.to !== 'next') {
      const to = (going.to === 'answer' && question !== null ? answerIn(question) : null) ?? question
      to?.focus({ preventScroll: true })
      if (to instanceof HTMLTextAreaElement) to.setSelectionRange(to.value.length, to.value.length)
      intoView(question)
      return
    }
    const at = round.questions.findIndex(({ n }) => n === going.n)
    if (at < 0 || !isFolded(round.questions[at]!, draft)) return
    // A question whose top was scrolled away has folded above the visible part, and drew the next one after it.
    intoView(question)
    const next = [...round.questions.slice(at + 1), ...round.questions.slice(0, at)].find((each) => givenTo(each, draft) === null)
    const to = next === undefined ? sendButton.current : questionIn(poll.current, next.n)
    to?.focus({ preventScroll: true })
    // The pointer is where the person looks: the chat does not move under it.
    if (going.keys) intoView(to)
  }, [draft, round])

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
    pick: (n, pick, done, keys) => {
      if (done) move.current = { n, to: 'next', keys }
      changePoll(key, ({ picks, editing }) => ({ picks: { ...picks, [n]: pick }, editing: done ? without(editing, n) : { ...editing, [n]: true } }))
      if (done) tellAnswer(n)
    },
    write: (n, text) => changePoll(key, ({ picks, words, editing }) => ({ picks: without(picks, n), words: { ...words, [n]: text }, editing: { ...editing, [n]: true } })),
    change: (n) => {
      move.current = { n, to: 'answer', keys: true }
      changePoll(key, ({ editing }) => ({ editing: { ...editing, [n]: true } }))
    },
    clear: (n) => {
      move.current = { n, to: 'question', keys: true }
      changePoll(key, ({ picks }) => ({ picks: without(picks, n) }))
    },
    leave: (n) => {
      // The focus that a press moves on tells of leaving too, before the question knows that it has folded.
      if (pollDraft(key).editing[n] !== true) return
      changePoll(key, ({ editing }) => ({ editing: without(editing, n) }))
      tellAnswer(n)
    },
  }
  const takeAdvice = ({ currentTarget }: MouseEvent<HTMLButtonElement>): void => {
    changePoll(key, (now) => ({ picks: yesToAll(round, now), editing: {} }))
    tell('The advice is taken')
    // The questions above the visible part fold: the button stays in it.
    requestAnimationFrame(() => intoView(currentTarget))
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
          {back ? (
            <Button variant="link" title="This answer is not in the queue of the Session any more: open the poll to send it again" data-testid="poll-back" onClick={() => changePoll(key, { sending: 'no', message: null, reopened: state.kind === 'chat' })}>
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
  const unadvised = round.questions.filter((question) => question.advice === '' && givenTo(question, draft) === null).length
  const more = Object.keys(yesToAll(round, draft)).length > Object.keys(draft.picks).length
  const keys = shortcutLabel(SHORTCUTS.pollSend)
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys come up from the control inside that has the focus; the poll is no control.
    <section
      ref={poll}
      className="w-poll"
      aria-label={name}
      data-no-quote=""
      data-testid="poll"
      data-state="open"
      onClickCapture={(event: MouseEvent) => {
        if (event.detail < 2) return
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDownCapture={(event: KeyboardEvent<HTMLElement>) => {
        // The reason stands among the options: the kit would choose one by the arrows of a link in it. Here they scroll.
        if (event.key.startsWith('Arrow') && event.target instanceof Element && event.target.closest('.w-poll__reason') !== null) return event.stopPropagation()
        if (!event.repeat || (event.key !== 'Enter' && event.key !== ' ') || event.target instanceof HTMLTextAreaElement) return
        event.preventDefault()
        event.stopPropagation()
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
        <Button ref={sendButton} variant="primary" data-testid="poll-send" {...control(refusal, answered === 0 || busy, () => void send(), `Send the answers as one message (${keys})`)}>
          Send answers
        </Button>
        {total > 1 && total > unadvised ? (
          <Button data-testid="poll-yes-to-all" {...control(refusal, !more || busy, takeAdvice, 'Take the advice where there is no answer yet. Nothing is sent')}>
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
            {isNotMasked(draft.problem) && windowMachine() === null && here.send === undefined ? (
              <Button data-testid="poll-send-as-is" {...control(null, busy, () => void send(true), 'Send the answers without Masking: the model gets the text as it stands here')}>
                Send as is
              </Button>
            ) : null}
          </div>
        )}
        {notSaved}
      </div>
      <div className="w-poll__told" role="status" aria-atomic="false" data-testid="poll-told">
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

function Question(props: QuestionProps) {
  const { question, draft, acts, row, text } = props
  const { n, lead } = question
  const title = useId()
  const group = useRef<HTMLDivElement>(null)
  const answered = givenTo(question, draft) !== null
  const folded = isFolded(question, draft)
  useLeft(group, answered && !folded, () => acts.leave(n))
  return (
    <div ref={group} className="w-poll__question" role="group" tabIndex={-1} aria-labelledby={title} data-testid="poll-question" data-question={n} data-answered={answered} data-folded={folded}>
      <Said className="w-poll__lead" text={lead} find={row + pollPart.of(n, 'lead')} {...text} />
      {folded ? <FoldedQuestion titleId={title} {...props} /> : <OpenQuestion titleId={title} {...props} />}
    </div>
  )
}

/**
 * Whether `node` is in a dialog, a menu or a list over the page of `place`: it gives the focus back when it closes. Or in the
 * find bar, whose buttons step through the matches of `place` itself.
 */
function inLayerOver(place: Node | null, node: EventTarget | null): boolean {
  if (node instanceof Element && node.closest('.w-session-find') !== null) return true
  // The portal holds what keeps the focus in the layer, too: it has the focus for a moment.
  const layer = layerOf(node) ?? (node instanceof Element ? node.closest('[data-base-ui-portal]') : null)
  return layer !== null && !layer.contains(place)
}

/**
 * Calls `left` when the person goes away from `place`: the focus moved out of it, or they pressed something else. A press
 * is waited for to its end: what `left` draws moves the page, and the click would land on another control or on none.
 */
function useLeft(place: RefObject<HTMLElement | null>, watch: boolean, left: () => void): void {
  const onLeft = useEffectEvent(left)
  useEffect(() => {
    if (!watch) return
    let pressed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const outside = (node: EventTarget | null): boolean => !(node instanceof Node && place.current?.contains(node) === true) && !inLayerOver(place.current, node)
    const check = (): void => {
      if (outside(document.activeElement)) onLeft()
    }
    const onDown = ({ target }: PointerEvent): void => {
      pressed = outside(target)
    }
    // The end of a press can go to a menu of the system: with the next Tab it is over.
    const onKey = ({ key }: globalThis.KeyboardEvent): void => {
      if (key === 'Tab') pressed = false
    }
    const onUp = (): void => {
      if (pressed) timer = setTimeout(check)
      pressed = false
    }
    const onFocusIn = (): void => {
      if (!pressed) check()
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [watch, place])
}

/** Its number, its title, the answer and «Change», on one line. */
function FoldedQuestion({ question, draft, acts, hint, busy, row, titleId }: QuestionProps & { titleId: string }) {
  const { shown } = useContext(MaskingContext)
  const { n, title } = question
  const given = givenTo(question, draft)
  if (given === null) return null
  const answer = answerWords(question, given)
  const leftOut = given.kind !== 'own' && (draft.words[n] ?? '').trim() !== ''
  return (
    <>
      <div className="w-poll__done">
        <span className="w-question__chip w-mono" data-answered="true">
          Q{n}
        </span>
        <span className="w-poll__done-title" id={titleId} title={unmask(title, shown)} data-find={row + pollPart.of(n, 'title')}>
          {maskedText(title, shown)}
        </span>
        <span className="w-poll__done-answer" title={unmask(answer, shown)} data-testid="poll-done-answer">
          {maskedText(answer, shown)}
        </span>
        <Button variant="link" className="w-poll__change" aria-describedby={titleId} data-testid="poll-change" {...control(hint, busy, () => acts.change(n))}>
          Change
        </Button>
      </div>
      {leftOut ? (
        <span className="w-poll__left-out" data-testid="poll-left-out">
          Your own words are kept, and are not in the answer
        </span>
      ) : null}
    </>
  )
}

function OpenQuestion({ question, draft, acts, hint, busy, row, text, titleId }: QuestionProps & { titleId: string }) {
  const { shown } = useContext(MaskingContext)
  const leftOut = useId()
  const reason = useId()
  const [fieldOpen, setFieldOpen] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const { n, options, recommended, advice } = question
  const pick = draft.picks[n]
  const chosen = pick === 'yes' ? recommended : (pick ?? null)
  // Words typed before a button was pressed stay in sight, and an edit of them is the answer again.
  const words = draft.words[n] ?? ''
  const idle = pick !== undefined && words.trim() !== ''
  const inactive = hint !== null || busy

  // The link that opened the field is gone with the press: the field takes the focus.
  useLayoutEffect(() => {
    if (!fieldOpen || document.activeElement === field.current) return
    field.current?.focus({ preventScroll: true })
    intoView(field.current)
  }, [fieldOpen])

  /** Home and End choose as the arrows do: the kit would press the option, and a press is the answer. */
  const toTheEnds = (event: KeyboardEvent<HTMLElement>): void => {
    // A link of the advice stands in the group too, and its keys scroll.
    if (inactive || !(event.target instanceof HTMLElement && event.target.getAttribute('role') === 'radio')) return
    if ((event.key !== 'Home' && event.key !== 'End') || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    const at = event.key === 'Home' ? 0 : options.length - 1
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus()
    acts.pick(n, at, false, true)
  }

  return (
    <>
      <div className="w-poll__head">
        <span className="w-question__chip w-mono">Q{n}</span>
        <span className="w-poll__title" id={titleId} data-find={row + pollPart.of(n, 'title')}>
          {maskedText(question.title, shown)}
        </span>
      </div>
      <Said text={question.body} find={row + pollPart.of(n, 'body')} {...text} />
      {options.length === 0 ? null : (
        <RadioGroup
          className="w-poll__options"
          aria-labelledby={titleId}
          value={chosen === null ? null : String(chosen)}
          readOnly={inactive}
          onKeyDown={toTheEnds}
          // Of the arrows alone: a click is taken below.
          onValueChange={(value: string) => acts.pick(n, Number(value), false, true)}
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
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || inactive) return
                event.preventDefault()
                acts.pick(n, at, true, true)
              }}
              {...control(hint, busy, (event: MouseEvent) => {
                event.preventDefault()
                acts.pick(n, at, true, event.detail === 0)
              })}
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
          {/* With options that the advice names none of, nothing else shows that «Yes to all advice» took it. */}
          <span className="w-question__advised">{pick === 'yes' && options.length > 0 ? 'Advice, your answer' : 'Advice'}</span>
          <Said className="w-poll__advice-text" text={advice} find={row + pollPart.of(n, 'advice')} {...text} />
        </div>
      )}
      <div className="w-poll__answer">
        {advice === '' || options.length > 0 ? null : (
          <Button className="w-poll__yes" data-testid="poll-yes" aria-pressed={pick === 'yes'} {...control(hint, busy, (event: MouseEvent) => acts.pick(n, 'yes', true, event.detail === 0), 'Take the advice')}>
            Yes
          </Button>
        )}
        {fieldOpen || words !== '' ? (
          <textarea
            ref={field}
            className="w-poll__own"
            rows={1}
            aria-label="In your own words"
            placeholder="In your own words"
            data-testid="poll-own"
            value={words}
            data-left-out={idle}
            aria-describedby={idle ? leftOut : undefined}
            readOnly={inactive}
            title={hint ?? undefined}
            // Emptied again, it stays: the person is in it.
            onFocus={() => setFieldOpen(true)}
            onChange={(event) => acts.write(n, event.target.value)}
          />
        ) : (
          <Button variant="link" data-testid="poll-own-open" {...control(hint, busy, () => setFieldOpen(true))}>
            Answer in your own words
          </Button>
        )}
        {pick === undefined ? null : (
          <Button variant="link" data-testid="poll-clear" {...control(hint, busy, () => acts.clear(n))}>
            Clear answer
          </Button>
        )}
        {idle ? (
          <span className="w-poll__left-out" id={leftOut} data-testid="poll-left-out">
            These words are not in the answer: another one is chosen
          </span>
        ) : null}
      </div>
    </>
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
