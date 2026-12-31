// The end of a Sitting (worfy-guided-acceptance ticket 03): every answer with Change, what they do, and Send; and what stands there once
// they are sent. The answers of a Project where Autopilot runs are held by main and go by themselves; until then each can
// be taken back from here. An answer that could not go as the queue is now (whyStays) says why and counts for nothing.
import { useEffect, useRef, type ReactNode } from 'react'
import { afterSending, countOf, heldTexts, itemRows, problemOf, refText, rowOf, whyStays } from '../../shared/acceptance/sitting'
import type { AcceptanceState, SittingCheck } from '../../shared/ipc/acceptance'
import { Button } from '../theme/Button'
import { PICTURE, plainText } from './item-text'
import { ANSWER_TEXT, answered, oneClick, openCheck, sendAnswers, showList, takeBack, useSitting } from './useSitting'

/** Why Send is inactive with nothing but answers that cannot go. */
const NONE_GOES = 'No answer can go as it is: change it or skip its check'

export function AnswerMark({ answer }: { answer: SittingCheck['answer'] }) {
  return (
    <span className="w-sitting-answer" data-answer={answer ?? 'none'}>
      {ANSWER_TEXT[answer ?? 'none']}
    </span>
  )
}

/** The name of a check: the title of its recipe, else the text of its item as it was answered. */
function titleOf(queue: AcceptanceState | null, check: SittingCheck): string {
  const recipe = rowOf(itemRows(queue), check)?.recipe
  return (recipe === undefined || recipe.state === 'later' ? null : recipe.title) ?? plainText({ text: check.text, manual: true })
}

function Row({ queue, check, problem, action }: { queue: AcceptanceState | null; check: SittingCheck; problem: string | null; action: ReactNode }) {
  return (
    <li className="w-sitting-row" data-testid="sitting-summary-row" data-answer={check.answer ?? 'none'}>
      <div className="w-sitting-row__what">
        <span className="w-sitting-row__title">{titleOf(queue, check)}</span>
        <span className="w-acc-muted">
          {check.projectName} · {refText(check)}
        </span>
        {check.answer === 'wrong' ? <q className="w-sitting-row__words">{check.words}</q> : null}
        {check.picture === undefined ? null : <span className="w-acc-muted">With {PICTURE}</span>}
        {problem !== null ? <span className="w-acc-error">{problem}</span> : null}
      </div>
      <div className="w-sitting-row__side">
        <AnswerMark answer={check.answer} />
        {action}
      </div>
    </li>
  )
}

export function SittingSummary({ queue, sent }: { queue: AcceptanceState | null; sent: boolean }) {
  const { state, busy, sent: went } = useSitting()
  const checks = state?.checks ?? []
  const held = state?.held ?? []
  const rows = itemRows(queue)
  const sending = busy || state?.sending === true
  // On their way the queue marks them as decided one by one: that is no reason to stay.
  const stays = new Map(checks.map((check) => [check.id, sending ? null : whyStays(queue, { checks, held }, check)]))
  const goes = (answer: SittingCheck['answer']): number => checks.filter((check) => check.answer === answer && stays.get(check.id) === null).length
  const yes = goes('yes')
  const wrong = goes('wrong')
  const count = yes + wrong
  const given = checks.filter(answered).length
  const noSend = sending ? 'Sending…' : count === 0 && given > 0 ? NONE_GOES : null
  const heading = useRef<HTMLHeadingElement>(null)
  // The button that led here is gone, and one more Enter must send nothing.
  useEffect(() => {
    heading.current?.focus()
  }, [sent])
  const change = (label: string, on: () => void): ReactNode => (
    <Button variant="link" aria-disabled={sending} onClick={oneClick(on)}>
      {label}
    </Button>
  )
  const title = sent ? ((went?.sent ?? 0) > 0 ? 'Sent' : 'Kept until Autopilot stops') : checks.length === 0 ? 'No answer waits for you to send it' : given === checks.length ? 'All checks answered' : `${given} of ${countOf(checks.length, 'check')} answered`
  return (
    <div className="w-acc w-acc--by-use w-sitting" data-testid="sitting-summary" data-sent={sent}>
      <header className="w-sitting-bar">
        <h1 className="w-acc__heading">Acceptance</h1>
        <span className="w-sitting-bar__space" />
        <Button onClick={oneClick(showList)} data-testid="sitting-back">
          Back to the list
        </Button>
      </header>
      <section className="w-sitting-hero">
        <div className="w-sitting-hero__what">
          <h2 ref={heading} tabIndex={-1} className="w-sitting-hero__title">
            {title}
          </h2>
          {sent ? (
            (went?.sent ?? 0) > 0 ? <p className="w-acc-muted">The agents have your {countOf(went!.sent, 'answer')}. Each check leaves the list when its line is written into the Ticket.</p> : null
          ) : checks.length > 0 ? (
            <p className="w-acc-muted" data-testid="sitting-after">
              After you send: {afterSending(yes, wrong, checks.length - count)}.
            </p>
          ) : null}
          {heldTexts(held).map((text) => (
            <p key={text} className="w-acc-muted" data-testid="sitting-held">
              {text}
            </p>
          ))}
        </div>
        {sent || checks.length === 0 ? null : (
          <Button variant="primary" className="w-sitting-big" aria-disabled={noSend !== null} title={noSend ?? undefined} onClick={oneClick(() => void sendAnswers())} data-testid="sitting-send">
            {sending ? 'Sending…' : count === 0 ? 'Finish' : `Send ${countOf(count, 'answer')}`}
          </Button>
        )}
      </section>
      {checks.length > 0 ? (
        <ul className="w-sitting-rows">
          {checks.map((check) => (
            <Row key={check.id} queue={queue} check={check} problem={stays.get(check.id) ?? problemOf(check, rowOf(rows, check))} action={change(answered(check) ? 'Change' : 'Check now', () => openCheck(check))} />
          ))}
        </ul>
      ) : null}
      {held.length > 0 ? (
        <section className="w-sitting-group">
          <h3 className="w-sitting-group__title">These go when Autopilot stops</h3>
          <ul className="w-sitting-rows">
            {held.map((check) => (
              <Row key={check.id} queue={queue} check={check} problem={check.problem} action={change('Change', () => void takeBack(check))} />
            ))}
          </ul>
        </section>
      ) : null}
      {!sent && checks.length > 0 ? <p className="w-acc-muted">Nothing is sent yet. You can change any answer until you send.</p> : null}
    </div>
  )
}
