import { useContext, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { pickAnswers, type Question, type QuestionPick } from '../../shared/agent/questions'
import { answerProblem } from '../../shared/ipc/linked'
import { isNotMasked } from '../../shared/masking/unreadable'
import { invoke, windowMachine } from '../ipc'
import { Markdown } from '../markdown/Markdown'
import { keepPicks, useQuestionPicks } from '../project-panel/ask-drafts'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { Radio, RadioGroup } from '../theme/kit/RadioGroup'
import { DontAskAgain } from './DontAskAgain'
import type { QuestionRequestEvent } from './open-requests'
import { answersWithEnter } from './question-keys'
import { useSessionLog } from './store'
import { MaskingContext, maskedText, placeholdersIn, unmask, type MaskedValues } from './transcript-view'
import './question-card.css'

// Questions with answer options in the transcript (worfy-ui ticket 17): what Claude Code asks with
// its AskUserQuestion tool, shown like the question window of Claude Code desktop. One question at
// a time, with Back / Next between them when there are several; the header chips above say which
// are answered. A question's options are buttons with the description under the label — one choice,
// or switches for multiSelect — and an "Other" field for the user's own words. The preview of the
// option picked or pointed at shows next to the options, as markdown in a monospaced block.
// "Submit" is active once every question has an answer; "Decline" refuses the call. The answer
// goes to main with `agent.answerQuestion`; once resolved (answered here or from a toast, declined,
// or cancelled by Interrupt or by closing the Session) the card shows the answers and no controls.
//
// Keys, while the focus is in the card: 1–4 pick an option of the question shown; Enter on an option
// or in the "Other" field goes to the next question or, with every question answered, submits (on
// any other button Enter presses that button). The options of a single-choice question are the
// kit's RadioGroup (worfy-ui-kit ticket 14): Tab enters them in one step, the arrows move the choice,
// Home and End choose the first and the last; Tab moves between the switches of a multiSelect one. On a
// read-only screen (worfy-link ticket 25) the card shows and nothing in it answers.
//
// «Don't ask this again» (DontAskAgain.tsx, worfy-habits ticket 07) is on the card of a live Session while it is open
// and once it is answered, with the answer: it drafts a Habit from the questions for the chip of the input field. A
// card read back from history or in a Product Session's chat (ResolvedQuestions) has none.
//
// With Masking the question and the answer carry placeholders, as every text the model reads or writes; the card shows
// the real values behind them the way a message does (MaskingContext, worfy-polish ticket 290). What goes to main is the
// option's label as the agent wrote it. The draft of a Habit is asked for with the placeholders — a model writes it —
// and what the person typed is put back into it in this window. An answer main refused because the Masking settings cannot
// be read has «Send as is» beside the reason, as a message in the input field (worfy-polish ticket 437).
//
// The options picked and the «Other» texts live by the request's id in the store of Needs you (project-panel/ask-drafts.ts,
// worfy-polish ticket 428): the card comes back with them after a Subagent's window or another view, and the chat and
// Needs you show the same. Needs you lets no card that took the place of another Ask take the focus (`takesFocus`).

type Resolution = Extract<AgentEvent, { type: 'question_resolved' }>

export interface QuestionCardProps {
  request: QuestionRequestEvent
  /** The live Session the request belongs to. */
  sessionId: string | null
  projectId?: string | undefined
  /** False: the card does not take the focus when it appears, even while nothing has it. */
  takesFocus?: boolean
}

const OUTCOME: Record<Resolution['outcome'], string> = {
  answered: 'Answered',
  declined: 'Declined',
  cancelled: 'Cancelled',
}

const EMPTY: QuestionPick = { selected: [], other: null }

/** How a request was resolved, from the Session's events; null while it is open. */
function useResolution(sessionId: string | null, requestId: string): Resolution | null {
  const { events } = useSessionLog(sessionId)
  return useMemo(() => {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type === 'question_resolved' && event.requestId === requestId) return event
    }
    return null
  }, [events, requestId])
}

/** A pick with `label` chosen: the only one of a single-choice question (the "Other" text goes), one more of a multiSelect one. */
function toggled(question: Question, pick: QuestionPick, label: string): QuestionPick {
  if (!question.multiSelect) return { selected: [label], other: null }
  return { ...pick, selected: pick.selected.includes(label) ? pick.selected.filter((each) => each !== label) : [...pick.selected, label] }
}

/** A pick with the "Other" text typed: for a single-choice question it replaces the option picked. */
function withOther(question: Question, pick: QuestionPick, text: string): QuestionPick {
  if (!question.multiSelect && text.trim() !== '') return { selected: [], other: text }
  return { ...pick, other: text }
}

/** The picks as main takes them: blank "Other" text is none. */
const sent = (picks: readonly QuestionPick[]): QuestionPick[] => picks.map(({ selected, other }) => ({ selected, other: other !== null && other.trim() !== '' ? other : null }))

/** The text of an option button: its key, its mark, its label and description. */
function OptionText({ option, index, multi }: { option: Question['options'][number]; index: number; multi: boolean }) {
  const { shown } = useContext(MaskingContext)
  return (
    <>
      <span className="w-question__key w-mono" aria-hidden="true">
        {index < 4 ? index + 1 : ''}
      </span>
      <span className="w-question__mark" aria-hidden="true" data-multi={multi} />
      <span className="w-question__label">
        <span className="w-question__name">{maskedText(option.label, shown)}</span>
        {option.description !== '' ? <span className="w-question__description">{maskedText(option.description, shown)}</span> : null}
      </span>
    </>
  )
}

export interface ResolvedQuestionsProps {
  /** The request's id, or the call's id for a question read back from the Session's file. */
  requestId: string
  questions: readonly Question[]
  /** The answers by the question's text; null — none given. */
  answers: Readonly<Record<string, string>> | null
  /** null: not answered. */
  outcome: Resolution['outcome'] | null
}

/**
 * A question card once resolved: each question with its answer, and how it ended; no controls. The chat of a
 * Product Session draws a question answered before Resume with it too (worfy-polish ticket 147).
 */
export function ResolvedQuestions(props: ResolvedQuestionsProps) {
  return resolvedRow(props, useContext(MaskingContext).shown)
}

/**
 * The answer to question `index` of `questions`; null — none given. By its text; by its place among the answers, which come
 * in the questions' order, when Masking on a Linked machine left two questions with one text or named the keys anew
 * (maskedData of src/main/agent/session/masking.ts).
 */
function answerTo(questions: readonly Question[], index: number, answers: Readonly<Record<string, string>> | null): string | null {
  if (answers === null) return null
  const { question } = questions[index]!
  if (Object.hasOwn(answers, question) && questions.filter((each) => each.question === question).length === 1) return answers[question] ?? null
  const given = Object.values(answers)
  return given.length === questions.length ? (given[index] ?? null) : null
}

/** The questions of a card as one text, for a Habit's draft. */
const asked = (questions: readonly Question[]): string => questions.map((each) => each.question).join('\n')

/** The values the person typed into an answer: behind its placeholders, but for those the options the agent offered carry. */
function typedValues(questions: readonly Question[], answers: Readonly<Record<string, string>>, values: MaskedValues): MaskedValues {
  const offered = placeholdersIn(questions.flatMap((each) => each.options.map((option) => option.label)))
  return new Map([...placeholdersIn(Object.values(answers))].flatMap((placeholder) => (values.has(placeholder) && !offered.has(placeholder) ? [[placeholder, values.get(placeholder)!] as const] : [])))
}

/**
 * The resolved card's row; a plain function, so a card that resolves keeps its element (QuestionCard). `shown`: the real
 * values it shows; `action`: what goes under the outcome (a live card's «Don't ask this again»).
 */
function resolvedRow({ requestId, questions, answers, outcome }: ResolvedQuestionsProps, shown: MaskedValues, action: ReactNode = null) {
  return (
    <div className="w-tr__row" data-testid="question-card" data-request-id={requestId} data-resolution={outcome ?? 'open'}>
      <div className="w-tr__who w-mono w-tr__who--assistant">ask</div>
      <div className="w-tr__body">
        <div className="w-permission w-question" data-open="false">
          <ol className="w-question__answers">
            {questions.map((each, index) => (
              <li key={index} className="w-question__answer" data-testid="question-answer">
                {each.header !== '' ? <span className="w-question__chip w-mono">{maskedText(each.header, shown)}</span> : null}
                <span className="w-question__asked">{maskedText(each.question, shown)}</span>
                <span className="w-question__given" data-testid="question-answer-text">
                  {maskedText(answerTo(questions, index, answers) ?? '—', shown)}
                </span>
              </li>
            ))}
          </ol>
          <div className="w-permission__resolved w-mono" data-testid="question-resolution">
            {outcome === null ? 'Not answered' : OUTCOME[outcome]}
          </div>
          {action}
        </div>
      </div>
    </div>
  )
}

export function QuestionCard({ request, sessionId, projectId, takesFocus = true }: QuestionCardProps) {
  const resolution = useResolution(sessionId, request.requestId)
  const readOnly = useReadOnly()
  const masking = useContext(MaskingContext)
  const { questions } = request
  const picks = useQuestionPicks(request.requestId) ?? questions.map(() => EMPTY)
  const [step, setStep] = useState(0)
  const [pointed, setPointed] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const startOption = useRef<HTMLButtonElement>(null)
  const otherField = useRef<HTMLInputElement>(null)
  const previewBox = useRef<HTMLDivElement>(null)
  const open = resolution === null && sessionId !== null
  const question = questions[step] ?? questions[0]!
  const pick = picks[step] ?? EMPTY
  const answered = questions.map((each, index) => pickAnswers(each, picks[index]))
  const complete = answered.every(Boolean)
  const last = step === questions.length - 1
  // What the card stands on when it takes the focus: the answer Enter would send, else the first option.
  const pickedAt = question.options.findIndex((option) => pick.selected.includes(option.label))
  const startAt = Math.max(0, pickedAt)
  const startsInOther = pickedAt === -1 && (pick.other ?? '').trim() !== ''

  // A question that arrives while nothing has the focus takes it, so 1–4 and Enter work at once — on
  // what is picked already when the card comes back (worfy-polish ticket 428);
  // it never takes the focus from the message field or anything else, and never scrolls the
  // transcript to the card (the transcript keeps the reader where they are).
  useEffect(() => {
    if (takesFocus && open && readOnly === null && document.activeElement === document.body) (startsInOther ? otherField : startOption).current?.focus({ preventScroll: true })
    // Only when the card first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const change = (next: QuestionPick): void => keepPicks(request.requestId, picks.map((each, index) => (index === step ? next : each)))

  const go = (to: number): void => {
    setStep(to)
    setPointed(null)
  }

  const send = async (answers: QuestionPick[] | null, { asIs = false } = {}): Promise<void> => {
    if (sessionId === null || sending) return
    setSending(true)
    setProblem(null)
    const result = await invoke('agent.answerQuestion', { sessionId, requestId: request.requestId, answers, ...(asIs ? { asIs } : {}) })
    setSending(false)
    if (!result.ok) setProblem(answerProblem('agent.answerQuestion', result.error))
    else if (!result.value.answered) setProblem('This question is no longer open')
  }

  const submit = (): void => {
    if (complete) void send(sent(picks))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // A key that ends or edits an IME composition belongs to the input method (Enter commits the text).
    if (!open || readOnly !== null || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return
    const typing = event.target instanceof HTMLInputElement
    if (event.key === 'Enter') {
      // Enter on Decline, Back, Next or a step chip is that button's own press.
      if (!answersWithEnter(event.target)) return
      event.preventDefault()
      if (complete) submit()
      else if (answered[step] === true && !last) go(step + 1)
      return
    }
    if (typing || !/^[1-4]$/.test(event.key)) return
    const option = question.options[Number(event.key) - 1]
    if (option === undefined) return
    event.preventDefault()
    change(toggled(question, pick, option.label))
  }

  if (!open) {
    const answers = resolution?.answers ?? null
    // An answered card drafts with the answer; a declined or cancelled one has nothing to learn from.
    const action =
      resolution?.outcome === 'answered' && sessionId !== null ? (
        <DontAskAgain projectId={projectId} question={asked(questions)} answer={answers === null ? null : Object.values(answers).join('\n')} typed={typedValues(questions, answers ?? {}, masking.values)} />
      ) : null
    return resolvedRow({ requestId: request.requestId, questions, answers, outcome: resolution?.outcome ?? null }, masking.shown, action)
  }

  const shown = pointed ?? pick.selected.at(-1) ?? null
  const preview = question.options.find((option) => option.label === shown)?.preview ?? null
  // The preview's column stays while the question has previews at all: an option that moved when
  // the pointer came over it would leave the pointer, and the preview would blink.
  const previews = question.options.some((option) => option.preview !== null)
  const hint = readOnly
  /** What every option button carries, a radio or a switch. */
  const optionProps = (label: string, chosen: boolean) => ({
    className: 'w-question__option',
    'data-testid': 'question-option',
    'data-chosen': chosen,
    disabled: sending,
    onMouseEnter: () => setPointed(label),
    onMouseLeave: () => setPointed(null),
    onFocus: () => setPointed(label),
    onBlur: (event: FocusEvent) => {
      // The focus that goes into the preview — Copy of a code block there — does not take the preview away.
      if (previewBox.current?.contains(event.relatedTarget) !== true) setPointed(null)
    },
  })
  return (
    <div className="w-tr__row" data-testid="question-card" data-request-id={request.requestId} data-resolution="open">
      <div className="w-tr__who w-mono w-tr__who--assistant">ask</div>
      <div className="w-tr__body">
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the keys come up from the focused option or field inside; the card is not a control. */}
        <div className="w-permission w-question" data-open="true" data-read-only={hint !== null ? '' : undefined} onKeyDown={onKeyDown}>
          <div className="w-permission__head">
            <span className="w-permission__title">{questions.length > 1 ? 'Claude Code asks' : 'Claude Code asks a question'}</span>
            {questions.length > 1 ? (
              <span className="w-question__steps" data-testid="question-steps">
                {questions.map((each, index) => (
                  <button
                    key={index}
                    type="button"
                    className="w-question__chip w-mono"
                    data-current={index === step}
                    data-answered={answered[index]}
                    aria-current={index === step ? 'step' : undefined}
                    onClick={() => go(index)}
                  >
                    {each.header !== '' ? maskedText(each.header, masking.shown) : `${index + 1}`}
                  </button>
                ))}
              </span>
            ) : question.header !== '' ? (
              <span className="w-question__chip w-mono" data-testid="question-header">
                {maskedText(question.header, masking.shown)}
              </span>
            ) : null}
          </div>
          <div className="w-question__text" data-testid="question-text">
            {maskedText(question.question, masking.shown)}
          </div>
          <div className={`w-question__body${previews ? ' w-question__body--preview' : ''}`}>
            {/* The options and the "Other" field, one column. The options are a group of their own, in the
                same column class, so the arrows of the group never reach the field (worfy-ui-kit ticket 14). */}
            <div className="w-question__options">
              {question.multiSelect ? (
                <div className="w-question__options" role="group" aria-label={unmask(question.question, masking.shown)}>
                  {question.options.map((option, index) => {
                    const chosen = pick.selected.includes(option.label)
                    return (
                      <button
                        key={option.label}
                        ref={index === startAt ? startOption : undefined}
                        type="button"
                        {...optionProps(option.label, chosen)}
                        role="checkbox"
                        aria-checked={chosen}
                        {...writeAction(hint, () => change(toggled(question, pick, option.label)))}
                      >
                        <OptionText option={option} index={index} multi />
                      </button>
                    )
                  })}
                </div>
              ) : (
                // One choice: the kit's RadioGroup, Tab enters it in one step and the arrows move the choice.
                <RadioGroup
                  className="w-question__options"
                  aria-label={unmask(question.question, masking.shown)}
                  value={pick.selected[0] ?? null}
                  readOnly={hint !== null}
                  onValueChange={(label: string) => change(toggled(question, pick, label))}
                >
                  {question.options.map((option, index) => (
                    <Radio
                      key={option.label}
                      ref={index === startAt ? startOption : undefined}
                      value={option.label}
                      {...optionProps(option.label, pick.selected.includes(option.label))}
                      // The choice goes through the group; writeAction gives the read-only marks and tooltip.
                      {...writeAction(hint, () => undefined)}
                    >
                      <OptionText option={option} index={index} multi={false} />
                    </Radio>
                  ))}
                </RadioGroup>
              )}
              <label className="w-question__other">
                <span className="w-question__other-label">Other</span>
                <input
                  ref={otherField}
                  type="text"
                  className="w-question__other-input"
                  data-testid="question-other"
                  placeholder="Type your own answer"
                  value={pick.other ?? ''}
                  readOnly={hint !== null}
                  title={hint ?? undefined}
                  disabled={sending}
                  onChange={(event) => change(withOther(question, pick, event.target.value))}
                />
              </label>
            </div>
            {previews ? (
              <div className="w-question__preview w-mono" data-testid="question-preview" data-empty={preview === null} ref={previewBox} onBlur={(event) => (event.currentTarget.contains(event.relatedTarget) ? undefined : setPointed(null))}>
                {preview !== null ? <Markdown text={preview} projectId={projectId} rehypePlugins={masking.rehypePlugins} /> : <span className="w-question__preview-hint">Point at an option to see its preview</span>}
              </div>
            ) : null}
          </div>
          <div className="w-permission__actions">
            {questions.length > 1 ? (
              <>
                <Button data-testid="question-back" disabled={step === 0} onClick={() => go(step - 1)}>
                  Back
                </Button>
                <Button data-testid="question-next" disabled={last} onClick={() => go(step + 1)}>
                  Next
                </Button>
              </>
            ) : null}
            <Button variant="primary" data-testid="question-submit" disabled={!complete || sending} {...writeAction(hint, submit)}>
              Submit
            </Button>
            <Button variant="danger" quiet data-testid="question-decline" disabled={sending} {...writeAction(hint, () => void send(null))}>
              Decline
            </Button>
            <DontAskAgain projectId={projectId} question={asked(questions)} />
          </div>
          {problem !== null ? (
            <div className="w-permission__problem" role="alert">
              {problem}
              {isNotMasked(problem) && windowMachine() === null ? (
                <Button className="w-composer__as-is" data-testid="question-send-as-is" disabled={!complete || sending} title="Send the answer without Masking: the model gets the text as it stands here" onClick={() => void send(sent(picks), { asIs: true })}>
                  Send as is
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
