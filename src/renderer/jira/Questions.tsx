// The questions of the Scoping screen, «Decide» (worfy-jira ticket 09): one is open, with two or three answers to choose from,
// «Ask the team» and an answer in the person's own words. A press of the mouse goes on to the next question without an
// answer; a choice made with the arrows leaves the focus where it is, since each arrow is a choice. The texts are a
// model's, shown as text.
import { useEffect, useId, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { answerText, earlierAnswers, MAX_OWN_ANSWER, takeProposed, type Decisions, type Plan, type PlanAnswer, type PlanChange, type PlanQuestion } from '../../shared/jira/plan-state'
import { Button } from '../theme/Button'
import { Chip } from '../theme/Chip'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { focusQuestion } from './focus-question'
import type { NotKept } from './useDecisions'

/** So many questions are in view before «All questions». */
const FIRST = 5

export interface QuestionsProps {
  plan: Plan
  decisions: Decisions
  /** The question that is open; null for none. */
  open: string | null
  onOpen: (id: string | null) => void
  onDecide: (change: PlanChange) => void
  notKept: NotKept | null
  /** Where the heads of the questions are found by `data-question`. */
  root: RefObject<HTMLElement | null>
}

export function Questions({ plan, decisions, open, onOpen, onDecide, notKept, root }: QuestionsProps) {
  const { questions } = plan
  const titleId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const [all, setAll] = useState(false)
  // The answers in the person's own words that are being written, by question: one that was not kept is not lost.
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({})
  // Own words that were sent and not kept stand in their field as they were typed. Those main kept stay so when another answer to the question is refused.
  const [refused, setRefused] = useState(notKept)
  if (refused !== notKept) {
    setRefused(notKept)
    if (notKept !== null) setDrafts((before) => Object.fromEntries(Object.entries(before).map(([id, draft]) => [id, notKept.own.includes(id) ? { ...draft, sent: false } : draft])))
  }
  /** The question the focus goes to with the next picture. */
  const next = useRef<string | null>(null)
  useEffect(() => {
    if (next.current === null) return
    focusQuestion(root.current, next.current)
    next.current = null
  })
  const proposed = takeProposed(plan)
  const shown = all ? questions : questions.filter(({ question: { id } }, at) => at < FIRST || id === open)
  /** The next one without an answer, from this one on and around. */
  const after = (id: string): string | null => {
    const at = questions.findIndex(({ question }) => question.id === id)
    return [...questions.slice(at + 1), ...questions.slice(0, at)].find(({ answer }) => answer === null)?.question.id ?? null
  }
  const goOn = (id: string): void => {
    const to = after(id)
    if (to === null) return
    next.current = to
    onOpen(to)
  }
  /** The button goes away with it, so the focus goes on: to what is still to answer, or to the heading. */
  const takeAll = (change: PlanChange): void => {
    onDecide(change)
    const left = questions.find(({ question, answer }) => answer === null && question.options.every((option) => option.proposed !== true))?.question.id
    if (left === undefined) return heading.current?.focus()
    next.current = left
    onOpen(left)
  }
  return (
    <section ref={root} className="w-jira-decide" aria-labelledby={titleId}>
      <div className="w-jira-decide__head">
        <h4 ref={heading} id={titleId} className="w-jira__label" tabIndex={-1}>
          Decide
        </h4>
        {questions.length === 0 ? null : (
          <span className="w-jira-muted">
            {questions.filter(({ answer }) => answer !== null).length} of {questions.length}
          </span>
        )}
        {proposed === null ? null : (
          <Button variant="link" className="w-jira-decide__all" onClick={() => takeAll(proposed)}>
            Take all proposed
          </Button>
        )}
      </div>
      {questions.length === 0 ? <p className="w-jira-empty">Research found no open question.</p> : null}
      <ol className="w-jira-decide__list">
        {shown.map((each) => {
          const { id } = each.question
          return (
            <Question
              key={id}
              of={each}
              earlier={earlierAnswers(decisions, each.question, questions.map(({ question }) => question))}
              open={open === id}
              draft={drafts[id]}
              onDraft={(draft) => setDrafts((before) => ({ ...before, [id]: draft }))}
              onOpen={() => onOpen(open === id ? null : id)}
              onAnswer={(answer, byMouse) => {
                onDecide({ do: 'answer', answers: [{ question: id, answer }] })
                if (byMouse) goOn(id)
              }}
              onNext={after(id) === null ? null : () => goOn(id)}
            />
          )
        })}
      </ol>
      {questions.length <= FIRST ? null : (
        <Button variant="link" className="w-jira-decide__more" aria-expanded={all} onClick={() => setAll((was) => !was)}>
          {all ? 'Show the first five' : `All questions (${questions.length})`}
        </Button>
      )}
    </section>
  )
}

/** The value of a radio: an option by its place, or one of the two that every question has. */
const valueOf = (answer: PlanAnswer | null, { options }: PlanQuestion['question']): string | null =>
  answer === null ? null : answer.kind === 'option' ? `option ${options.findIndex(({ text }) => text === answer.text)}` : answer.kind

/** Own words in the field. `sent`: they went to main, and what it kept is shown in place of them: it is the text after Masking. */
interface Draft {
  text: string
  sent: boolean
}

interface QuestionProps {
  of: PlanQuestion
  earlier: ReturnType<typeof earlierAnswers>
  open: boolean
  /** The own words being written; undefined before the first one. */
  draft: Draft | undefined
  onDraft: (draft: Draft) => void
  onOpen: () => void
  /** `byMouse`: the person pressed the answer, and did not come over it with an arrow. */
  onAnswer: (answer: PlanAnswer, byMouse: boolean) => void
  onNext: (() => void) | null
}

function Question({ of, earlier, open, draft, onDraft, onOpen, onAnswer, onNext }: QuestionProps) {
  const { question, number, answer, holds } = of
  const { id, title, text, flagged } = question
  const textId = useId()
  const bodyId = useId()
  const state = answer === null ? 'open' : answer.kind === 'team' ? 'team' : 'done'
  return (
    <li className={`w-jira-question w-jira-question--${state}`}>
      <button type="button" className="w-jira-question__head" data-question={id} aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={onOpen}>
        <span className="w-jira-question__number">{number}</span>
        <span className="w-jira-question__ask" id={textId}>
          {open || answer === null ? text : `${title === '' ? text : title}: ${answerText(answer)}`}
        </span>
        <Chip variant="neutral" icon={null} label={holds.length === 0 ? 'holds nothing' : holds.length > 2 ? `${holds.length} stories` : holds.join(', ')} />
      </button>
      {open ? (
        <div id={bodyId} className="w-jira-question__body">
          {question.why === '' ? null : <p>{question.why}</p>}
          {question.where === '' ? null : <p className="w-mono w-jira-muted">{question.where}</p>}
          {question.options.length > 0 || question.about.length === 0 ? null : (
            <p className="w-jira-muted">
              About <span className="w-mono">{question.about.join(', ')}</span>
            </p>
          )}
          {flagged === true ? <p className="w-jira-muted">The text of the epic asks for this or says that it is agreed, so worfy proposes nothing: a person decides.</p> : null}
          <Earlier all={earlier} text={text} />
          <Answers of={of} labelledBy={textId} draft={draft} onDraft={onDraft} onAnswer={onAnswer} />
          {answer === null || onNext === null ? null : (
            <Button variant="link" className="w-jira-question__next" onClick={onNext}>
              Next question
            </Button>
          )}
        </div>
      ) : null}
    </li>
  )
}

/** What the person answered before Research changed the question whose words are `text` now. */
function Earlier({ all, text }: { all: QuestionProps['earlier']; text: string }) {
  const [first] = all
  if (first === undefined) return null
  return (
    <div className="w-jira-question__earlier">
      {all.length === 1 ? (
        <>
          <p>You answered {answerText(first.answer)} before. Research changed this question, so it is open again.</p>
          {first.asked === text ? null : <p className="w-jira-muted">Before it was: {first.asked}</p>}
        </>
      ) : (
        <>
          <p>Research changed this question, so it is open again. You answered before:</p>
          <ul className="w-jira-question__before">
            {all.map(({ question, asked, answer }) => (
              <li key={question}>
                {answerText(answer)}
                <span className="w-jira-question__then">To: {asked}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function Answers({ of: { question, answer }, labelledBy, draft, onDraft, onAnswer }: Pick<QuestionProps, 'of' | 'draft' | 'onDraft' | 'onAnswer'> & { labelledBy: string }) {
  /** «Other answer» is chosen and nothing of it is kept yet: what was answered before still holds. */
  const [writing, setWriting] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const byMouse = useRef(false)
  const fieldId = useId()
  const own = answer?.kind === 'other' ? answer.text : null
  const words = draft === undefined || (draft.sent && own !== null) ? (own ?? '') : draft.text
  const { taken } = question
  const choose = (value: string): void => {
    setWriting(value === 'other')
    if (value === 'team') onAnswer({ kind: 'team' }, byMouse.current)
    const option = question.options.find((_, at) => value === `option ${at}`)
    if (option !== undefined) onAnswer({ kind: 'option', text: option.text }, byMouse.current)
    // The field is drawn with this very change.
    if (value === 'other' && byMouse.current) setTimeout(() => field.current?.focus())
  }
  /** A press of a key makes a click too, without a button: `detail` is 0 then. The kit's hidden input is no radio of this page. */
  const pressed = ({ detail, target }: MouseEvent): void => {
    if (target instanceof Element && target.closest('[role="radio"]') !== null) byMouse.current = detail > 0
  }
  const value = writing ? 'other' : valueOf(answer, question)
  return (
    <div className="w-jira-question__answers" onClickCapture={pressed}>
      <RadioGroup value={value} onValueChange={choose} aria-labelledby={labelledBy} className="w-jira-question__options">
        {question.options.map((option, at) => (
          <RadioOption key={at} card value={`option ${at}`}>
            <span className="w-jira-question__option">
              {option.text}
              {option.proposed === true ? <Chip variant="ready" icon={null} label="proposed" /> : null}
            </span>
            {option.consequence === '' ? null : <span className="w-jira-question__then">{option.consequence}</span>}
            {option.basis === '' ? null : <span className="w-jira-question__then">Based on: {option.basis}</span>}
          </RadioOption>
        ))}
        <RadioOption card value="team">
          Ask the team
          <span className="w-jira-question__then">It goes into the text you copy, and the story waits.</span>
        </RadioOption>
        <RadioOption card value="other">
          Other answer
          <span className="w-jira-question__then">In your own words. The size does not change: «Research again» counts it.</span>
        </RadioOption>
      </RadioGroup>
      {value === 'other' ? (
        <div className="w-jira-question__own">
          <label className="w-jira__label" htmlFor={fieldId}>
            Your answer
          </label>
          <textarea ref={field} id={fieldId} className="w-jira-area" rows={3} maxLength={MAX_OWN_ANSWER} value={words} onChange={(event) => onDraft({ text: event.target.value, sent: false })} />
          <div className="w-jira-triage__line">
            <p className="w-jira-muted w-jira-triage__text" role="status">
              {ownText(answer, words, taken)}
            </p>
            <Button
              aria-disabled={words.trim() === '' || words.trim() === own}
              onClick={() => {
                onDraft({ text: words, sent: true })
                onAnswer({ kind: 'other', text: words.trim() }, false)
                setWriting(false)
              }}
            >
              Save
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** What becomes of the person's own words: `words` as they stand in the field, `taken` as Research got them. Until they are saved `answer` holds. */
function ownText(answer: PlanAnswer | null, words: string, taken: string | undefined): string {
  if (answer === null) return 'The question waits until you save.'
  if (answer.kind !== 'other' || words.trim() !== answer.text) return `Not saved yet. Until then your answer is: ${answerText(answer)}`
  return answer.text === taken ? 'Saved. Research counted it in the stories and in the size.' : 'Saved. The stories do not wait for it any more. The size has not changed: «Research again» counts your answer.'
}
