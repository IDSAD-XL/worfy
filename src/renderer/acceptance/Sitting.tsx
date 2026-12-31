// The Sitting in the Acceptance view (worfy-guided-acceptance ticket 03): the strip with "Start checking", the three groups under it, and one
// check after another — its place on the left (CheckPlace.tsx), on the right where to look, what worfy prepared and the three
// answers. Nobody but the person judges the result: nothing here says that it works. An answer goes to main, which keeps
// it, and the next check opens; nothing is sent before Send of the summary (SittingSummary.tsx).
//
// Yes and "Something is wrong" are inactive until the place is on the screen. No answer has a key, and the focus stands on
// the title of the check after each change, so Enter pressed once too often answers nothing.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { CHECK_CHANGED, CHECK_GONE, SITTING_MAX, checkKeyOf, countOf, heldTexts, placeText, reasonText, refText, rowCheckKey, rowsWith, sameCheck, shownText, type RowWith } from '../../shared/acceptance/sitting'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { SITTING_WORDS_MAX, type AcceptanceItemRow, type AcceptanceReady, type AcceptanceState, type SittingCheck, type SittingState } from '../../shared/ipc/acceptance'
import { useProjects } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
import { CheckPlace, DocumentOutlines } from './CheckPlace'
import { WORDS_GO_PUBLIC, plainText } from './item-text'
import { AnswerMark } from './SittingSummary'
import { useAutopilotRuns, useProjectMode } from './useAcceptance'
import { ANSWER_TEXT, answerCheck, answered, askToFix, checksOf, goOn, openCheck, rowOfCheck, setDraft, showList, showSummary, startSitting, useSitting, type Draft } from './useSitting'

const NOT_JUDGED = 'Nobody has judged the result yet: that is your answer.'
const DECIDED = 'This check has a Pass or a Fail already: skip it here'
const NOT_SHOWN = 'Wait until the place of the check is shown'

// ── the list: the strip and the groups ──

const refLine = (row: AcceptanceItemRow): string => `${row.ticket.projectName} · ${refText(rowCheckKey(row))}`

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null
  return (
    <section className="w-sitting-group" data-testid="sitting-group">
      <h3 className="w-sitting-group__title">
        {title} <span className="w-acc-muted">{count}</span>
      </h3>
      <ul className="w-sitting-rows">{children}</ul>
    </section>
  )
}

function Row({ row, title, detail, children }: { row: AcceptanceItemRow; title: string | null; detail?: string; children: ReactNode }) {
  return (
    <li className="w-sitting-row" data-testid="sitting-row">
      <div className="w-sitting-row__what">
        <span className="w-sitting-row__title">{title ?? plainText(row.item)}</span>
        <span className="w-acc-muted">{refLine(row)}</span>
        {detail === undefined ? null : <span className="w-acc-muted w-sitting-row__detail">{detail}</span>}
      </div>
      <div className="w-sitting-row__side">{children}</div>
    </li>
  )
}

function BrokenRow({ row }: { row: RowWith<'broken'> }) {
  const { asked } = useSitting()
  const autopilot = useAutopilotRuns(row.ticket.projectId)
  const done = asked.has(checkKeyOf(rowCheckKey(row)))
  const reason = autopilot ? OWNER_CHECK_AUTOPILOT_HINT : done ? 'The Orchestrator has it already' : null
  return (
    <Row row={row} title={row.recipe.title} detail={`${row.recipe.step}: ${row.recipe.error}`}>
      <Button aria-disabled={reason !== null} title={reason ?? 'Send the fault and where it is to the Orchestrator'} onClick={() => void askToFix(rowCheckKey(row))} data-testid="sitting-ask-fix">
        {done ? 'Asked' : 'Ask the agent to fix it'}
      </Button>
    </Row>
  )
}

function Hero({ ready, sitting, busy }: { ready: number; sitting: SittingState | null; busy: boolean }) {
  const checks = checksOf(sitting)
  const held = heldTexts(sitting?.held ?? [])
  if (ready === 0 && checks.length === 0 && held.length === 0) return null
  const open = checks.findIndex(({ answer }) => answer === null)
  const left = checks.filter(({ answer }) => answer === null).length
  const kept = checks.filter(answered).length
  const most = Math.min(ready, SITTING_MAX)
  const paused = checks.length > 0
  const title = paused ? (open < 0 ? `You answered ${countOf(checks.length, 'check')}` : `You stopped at check ${open + 1} of ${checks.length}`) : ready > 0 ? `${countOf(ready, 'check is', 'checks are')} ready for you` : 'Your answers wait for Autopilot'
  return (
    <section className="w-sitting-hero" data-testid="sitting-hero">
      <div className="w-sitting-hero__what">
        <h2 className="w-sitting-hero__title">{title}</h2>
        {paused ? <p className="w-acc-muted">{countOf(kept, 'answer is', 'answers are')} kept on this computer and not sent yet.</p> : ready > 0 ? <p className="w-acc-muted">worfy opens each place itself. You look and answer. You can stop at any check.</p> : null}
        {held.map((text) => (
          <p key={text} className="w-acc-muted" data-testid="sitting-held">
            {text}
          </p>
        ))}
      </div>
      {paused || held.length > 0 ? (
        <Button onClick={showSummary} variant={paused && left === 0 ? 'primary' : 'secondary'} className={paused && left === 0 ? 'w-sitting-big' : undefined} data-testid="sitting-review">
          Review answers
        </Button>
      ) : null}
      {paused && left > 0 ? (
        <Button variant="primary" className="w-sitting-big" onClick={goOn} data-testid="sitting-continue">
          Continue, {left} left
        </Button>
      ) : null}
      {!paused && most > 0 ? (
        <Button variant="primary" className="w-sitting-big" aria-disabled={busy} onClick={() => void startSitting()} data-testid="sitting-start">
          Start checking, {countOf(most, 'check')}
        </Button>
      ) : null}
    </section>
  )
}

export function SittingStrip({ queue }: { queue: AcceptanceState | null }) {
  const { state: sitting, busy } = useSitting()
  const ids = (useProjects()?.projects ?? []).map(({ id }) => id)
  const ready = rowsWith(queue, 'ready', ids).filter((row) => !(sitting?.held ?? []).some((each) => sameCheck(each, rowCheckKey(row))))
  const cannot = rowsWith(queue, 'cannot', ids)
  const broken = rowsWith(queue, 'broken', ids)
  return (
    <div className="w-sitting-strip" data-testid="sitting-strip">
      <Hero ready={ready.length} sitting={sitting} busy={busy} />
      <Group title="worfy can open these" count={ready.length}>
        {ready.map((row) => {
          const check = checksOf(sitting).find((each) => sameCheck(each, rowCheckKey(row)))
          return (
            <Row key={checkKeyOf(rowCheckKey(row))} row={row} title={row.recipe.title}>
              {check === undefined || check.answer === null ? <span className="w-acc-muted">{placeText(row.recipe)}</span> : <AnswerMark answer={check.answer} />}
            </Row>
          )
        })}
      </Group>
      <Group title="These need more than a screen" count={cannot.length}>
        {cannot.map((row) => (
          <Row key={checkKeyOf(rowCheckKey(row))} row={row} title={row.recipe.title} detail={row.recipe.why}>
            <span>{reasonText(row.recipe.reason, row.item.needs?.platform)}</span>
          </Row>
        ))}
      </Group>
      <Group title="Could not be prepared" count={broken.length}>
        {broken.map((row) => (
          <BrokenRow key={checkKeyOf(rowCheckKey(row))} row={row} />
        ))}
      </Group>
    </div>
  )
}

// ── one check ──

/** The second click of a double click falls on the next check, which stands in the same place: it answers nothing. */
const oneClick =
  (on: () => void) =>
  ({ detail }: MouseEvent): void => {
    if (detail < 2) on()
  }

const SIGN = { yes: '✓', wrong: '!', skip: '–', broken: '×' } as const

function Segments({ checks, at }: { checks: readonly SittingCheck[]; at: number }) {
  return (
    <div className="w-sitting-segs" role="group" aria-label="The checks of this Sitting">
      {checks.map((check, index) => (
        <button
          key={checkKeyOf(check)}
          type="button"
          className="w-sitting-seg"
          aria-current={index === at ? 'step' : undefined}
          data-answer={check.answer ?? 'none'}
          aria-label={`Check ${index + 1}, ${ANSWER_TEXT[check.answer ?? 'none']}`}
          onClick={() => openCheck(check)}
        >
          {check.answer === null ? index + 1 : SIGN[check.answer]}
        </button>
      ))}
    </div>
  )
}

export function SittingCheckScreen({ queue, sitting, at }: { queue: AcceptanceState | null; sitting: SittingState; at: number }) {
  const check = sitting.checks[at]!
  const row = rowOfCheck(queue, check)
  return (
    <div className="w-acc w-sitting w-sitting--check" data-testid="sitting-check" data-key={checkKeyOf(check)}>
      <header className="w-sitting-bar">
        <h1 className="w-acc__heading">
          Check {at + 1} of {sitting.checks.length}
        </h1>
        <Segments checks={sitting.checks} at={at} />
        <span className="w-sitting-bar__space" />
        <Button onClick={showList} data-testid="sitting-later">
          Finish later
        </Button>
      </header>
      {/* An item with other words is another thing to look at: its place is shown again before it can be answered. */}
      <Check key={`${checkKeyOf(check)}\n${row?.item.text ?? ''}`} check={check} row={row} sitting={sitting} />
    </div>
  )
}

function Check({ check, row, sitting }: { check: SittingCheck; row: AcceptanceItemRow | undefined; sitting: SittingState }) {
  const { busy, drafts } = useSitting()
  const root = useProjects()?.projects.find(({ id }) => id === check.projectId)?.path
  /** The commit of what stands on the screen; null until it does. */
  const [shown, setShown] = useState<string | null>(null)
  const [wrong, setWrong] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!wrong) title.current?.focus()
  }, [wrong])
  const recipe = row?.recipe
  const ready = recipe?.state === 'ready' ? recipe : null
  const stuck = check.answer === 'broken'
  /** Why the place did not open: it stays on the screen when main did not take that. */
  const [fell, setFell] = useState<string | null>(null)
  const broken = (step: string, error: string): void => {
    setFell(error)
    void answerCheck(check, { kind: 'broken', step: step.slice(0, 200), error: error.slice(0, 1000) })
  }
  // The recipe was found broken after the Sitting began: the check leaves it by itself, unless the person looks at it already.
  const fault = recipe?.state === 'broken' && !stuck && shown === null ? recipe : null
  const tellFault = useRef(false)
  useEffect(() => {
    if (fault === null || tellFault.current) return
    tellFault.current = true
    broken(fault.step, fault.error)
  })
  const reason = ready === null || shown === null ? NOT_SHOWN : busy ? 'Saving…' : null
  const itemText = row?.item.text ?? ''
  const key = checkKeyOf(check)
  const draft: Draft = drafts[key] ?? { words: check.answer === 'wrong' ? check.words : '', step: check.answer === 'wrong' ? check.step : null }

  let place: ReactNode
  if (row === undefined) place = <Note text={CHECK_GONE} />
  else if (stuck || fell !== null) place = <Note text={check.problem ?? fell ?? ''} />
  // The person decided on it in the panes meanwhile: the queue gives its recipe no more.
  else if (row.sent?.state === 'sent' || row.item.state === 'failed') place = <Note text={DECIDED} />
  else if (ready !== null) place = <CheckPlace check={check} recipe={ready} root={root} sitting={sitting} onShown={setShown} onBroken={broken} />
  else if (recipe === undefined && row.item.check !== undefined) place = <DocumentOutlines />
  else place = <Note text={recipe?.state === 'broken' ? recipe.error : CHECK_CHANGED} />

  return (
    <div className="w-sitting-check">
      <div className="w-sitting-stage" data-testid="sitting-stage">
        {place}
      </div>
      <aside className="w-sitting-side" aria-label="The check">
        <div className="w-sitting-side__scroll">
          <div>
            <p className="w-acc-muted">
              {check.projectName} · {refText(check)}
            </p>
            <h2 ref={title} tabIndex={-1} className="w-sitting-side__title" data-testid="sitting-title">
              {ready?.title ?? (row === undefined ? refText(check) : plainText(row.item))}
            </h2>
          </div>
          {ready === null ? null : wrong ? <Wrong root={root} recipe={ready} commit={shown} draft={draft} onDraft={(next) => setDraft(key, next)} /> : <Look recipe={ready} shown={shown !== null} />}
        </div>
        {wrong && ready !== null ? (
          <div className="w-sitting-side__answer">
            <Button
              variant="primary"
              className="w-sitting-big"
              aria-disabled={busy || shown === null || draft.words.trim() === ''}
              title={draft.words.trim() === '' ? 'Write what is wrong first' : undefined}
              onClick={() => void answerCheck(check, { kind: 'wrong', itemText, commit: shown, words: draft.words, step: draft.step })}
              data-testid="sitting-save"
            >
              Save and go on
            </Button>
            <Button className="w-sitting-big" onClick={() => setWrong(false)}data-testid="sitting-back-to-check">
              Back to the check
            </Button>
          </div>
        ) : (
          <div className="w-sitting-side__answer">
            <Button variant="primary" className="w-sitting-big" aria-disabled={reason !== null} title={reason ?? undefined} onClick={oneClick(() => void answerCheck(check, { kind: 'yes', itemText, commit: shown }))} data-testid="sitting-yes">
              Yes, it is right
            </Button>
            <Button variant="danger" quiet className="w-sitting-big" aria-disabled={reason !== null} title={reason ?? undefined} onClick={oneClick(() => setWrong(true))} data-testid="sitting-wrong">
              Something is wrong
            </Button>
            <Button className="w-sitting-big" onClick={oneClick(() => void answerCheck(check, { kind: 'skip' }))} data-testid="sitting-skip">
              Skip
            </Button>
          </div>
        )}
      </aside>
    </div>
  )
}

const Note = ({ text }: { text: string }) => (
  <p className="w-sitting-note" data-testid="sitting-note">
    {text}
  </p>
)

function Look({ recipe, shown }: { recipe: AcceptanceReady; shown: boolean }) {
  const opened = `${shown ? 'Opened' : 'Opening'} ${shownText(recipe)}`
  return (
    <>
      <section>
        <h3 className="w-acc-pane__subtitle">Look here</h3>
        <ol className="w-sitting-look" data-testid="sitting-look">
          {recipe.look.map((each, at) => (
            <li key={at}>
              <span className="w-sitting-look__num" aria-hidden="true">
                {at + 1}
              </span>
              <span>
                <b>{each.do}</b>
                <span className="w-sitting-look__see">{each.see}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3 className="w-acc-pane__subtitle">Prepared by worfy</h3>
        <div className="w-sitting-prep" data-testid="sitting-prepared">
          <ul>
            {[...recipe.prepared, opened].map((line, at) => (
              <li key={at}>{line}</li>
            ))}
          </ul>
          <p>
            {recipe.notReal === null ? null : `${recipe.notReal} `}
            {NOT_JUDGED}
          </p>
        </div>
      </section>
    </>
  )
}

function Wrong({ root, recipe, commit, draft, onDraft }: { root: string | undefined; recipe: AcceptanceReady; commit: string | null; draft: Draft; onDraft: (draft: Draft) => void }) {
  const mode = useProjectMode(root)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  const goes = [shownText(recipe), ...(draft.step === null ? [] : [`step ${draft.step}`]), ...(commit === null ? [] : [`commit ${commit.slice(0, 7)}`])]
  return (
    <>
      <label className="w-sitting-words">
        <span className="w-acc-pane__subtitle">What is wrong?</span>
        <textarea ref={field} className="w-acc-decision__words" placeholder="In your own words" rows={5} maxLength={SITTING_WORDS_MAX} value={draft.words} onChange={(event) => onDraft({ ...draft, words: event.target.value })} data-testid="sitting-words" />
      </label>
      {recipe.look.length > 1 ? (
        <section>
          <h3 className="w-acc-pane__subtitle">Which step is it? You may leave this open</h3>
          <ToggleGroup aria-label="Which step is it?" className="w-segmented w-sitting-steps" value={draft.step === null ? null : String(draft.step)} onValueChange={(value: string | null) => onDraft({ ...draft, step: value === null ? null : Number(value) })}>
            {recipe.look.map((each, at) => (
              <ToggleGroupItem key={at} value={String(at + 1)} className="w-segmented__item" title={each.do}>
                Step {at + 1}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>
      ) : null}
      <div className="w-sitting-prep" data-testid="sitting-goes">
        <p>Goes with it: {goes.join(', ')}.</p>
        {mode === 'full' ? <p>{WORDS_GO_PUBLIC}</p> : null}
      </div>
    </>
  )
}
