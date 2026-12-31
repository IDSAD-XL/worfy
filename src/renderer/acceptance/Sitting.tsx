// The Sitting in the Acceptance view (worfy-guided-acceptance ticket 03): the strip with "Start checking", the three groups under it, and one
// check after another — its place on the left (CheckPlace.tsx), on the right where to look, what worfy prepared and the three
// answers. Nobody but the person judges the result: nothing here says that it works. An answer goes to main, which keeps
// it, and the next check opens; nothing is sent before Send of the summary (SittingSummary.tsx).
//
// Yes and "Something is wrong" are inactive until the place is on the screen, and again when it becomes another one. The
// Epic as a whole takes no Yes while another check of it is open. No answer has a key, and the focus stands on the title of
// the check after each change, so Enter pressed once too often answers nothing; nor does the second click of a double click.
//
// A check is its item by the text (rowOf). A Yes or a "Something is wrong" stays when the place does not open any more: the
// person sees the reason beside it and keeps it, changes it or skips.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CHECK_CHANGED,
  CHECK_DECIDED,
  SITTING_MAX,
  changedRowOf,
  checkKeyOf,
  countOf,
  heldTexts,
  isDecided,
  isWholeEpic,
  itemRows,
  openOthers,
  openOthersText,
  placeGone,
  placeText,
  problemOf,
  reasonText,
  refText,
  rowCheckKey,
  rowOf,
  rowsWith,
  shownText,
  whyNoRow,
  yesOf,
  type RowWith,
} from '../../shared/acceptance/sitting'
import { OWNER_CHECK_AUTOPILOT_HINT } from '../../shared/actions/render-template'
import { SITTING_WORDS_MAX, type AcceptanceItemRow, type AcceptanceReady, type AcceptanceState, type SittingCheck, type SittingState } from '../../shared/ipc/acceptance'
import { currentPlatform } from '../platform'
import { useProjects } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
import { CheckPlace, DocumentOutlines } from './CheckPlace'
import { PICTURE, WORDS_GO_PUBLIC, plainText } from './item-text'
import { AnswerMark } from './SittingSummary'
import { useAutopilotRuns, useProjectMode } from './useAcceptance'
import { ANSWER_TEXT, answerCheck, answered, askToFix, checksOf, draftKey, faultKey, goOn, goOnFrom, oneClick, openCheck, setDraft, showList, showSummary, startSitting, useSitting, type Draft } from './useSitting'

const NOT_JUDGED = 'Nobody has judged the result yet: that is your answer.'
const NOT_SHOWN = 'Wait until the place of the check is shown'
const NO_WINDOW = 'Look at it in the check window first'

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
  const done = asked.has(faultKey(row))
  const reason = autopilot ? OWNER_CHECK_AUTOPILOT_HINT : done ? 'The Orchestrator has it already' : null
  return (
    <Row row={row} title={row.recipe.title} detail={`${row.recipe.step}: ${row.recipe.error}`}>
      <Button aria-disabled={reason !== null} title={reason ?? 'Send the fault and where it is to the Orchestrator'} onClick={oneClick(() => void askToFix(row))} data-testid="sitting-ask-fix">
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
  const title = paused ? (open < 0 ? `You answered ${kept === checks.length ? '' : `${kept} of `}${countOf(checks.length, 'check')}` : `You stopped at check ${open + 1} of ${checks.length}`) : ready > 0 ? `${countOf(ready, 'check is', 'checks are')} ready for you` : 'Your answers wait for Autopilot'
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
        <Button onClick={oneClick(showSummary)} variant={paused && left === 0 ? 'primary' : 'secondary'} className={paused && left === 0 ? 'w-sitting-big' : undefined} data-testid="sitting-review">
          Review answers
        </Button>
      ) : null}
      {paused && left > 0 ? (
        <Button variant="primary" className="w-sitting-big" onClick={oneClick(goOn)} data-testid="sitting-continue">
          Continue, {left} left
        </Button>
      ) : null}
      {!paused && most > 0 ? (
        <Button variant="primary" className="w-sitting-big" aria-disabled={busy} onClick={oneClick(() => void startSitting())} data-testid="sitting-start">
          Start checking, {countOf(most, 'check')}
        </Button>
      ) : null}
    </section>
  )
}

export function SittingStrip({ queue }: { queue: AcceptanceState | null }) {
  const { state: sitting, busy } = useSitting()
  const ids = (useProjects()?.projects ?? []).map(({ id }) => id)
  const rows = itemRows(queue)
  const held = new Set((sitting?.held ?? []).map((each) => rowOf(rows, each)))
  const unread = sitting?.unread ?? []
  // As main starts a Sitting: without the answers that wait, and without a Project whose kept answers it could not read.
  const ready = rowsWith(queue, 'ready', ids).filter((row) => !held.has(row) && !unread.some(({ projectId }) => projectId === row.ticket.projectId))
  const cannot = rowsWith(queue, 'cannot', ids)
  const broken = rowsWith(queue, 'broken', ids)
  return (
    <div className="w-sitting-strip" data-testid="sitting-strip">
      <Hero ready={ready.length} sitting={sitting} busy={busy} />
      {unread.map(({ projectId, projectName, reason }) => (
        <p key={projectId} className="w-acc-error" data-testid="sitting-unread">
          The answers kept for {projectName} could not be read on this computer: {reason}. Its checks wait until they can be.
        </p>
      ))}
      <Group title="worfy can open these" count={ready.length}>
        {ready.map((row) => {
          const check = checksOf(sitting).find((each) => rowOf(rows, each) === row)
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
            <span>{reasonText(row.recipe.reason, row.item.needs?.platform, currentPlatform())}</span>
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

const SIGN = { yes: '✓', wrong: '!', skip: '–', broken: '×' } as const

function Segments({ checks, at }: { checks: readonly SittingCheck[]; at: number }) {
  return (
    <div className="w-sitting-segs" role="group" aria-label="The checks of this Sitting">
      {checks.map((check, index) => (
        <button
          key={check.id}
          type="button"
          className="w-sitting-seg"
          aria-current={index === at ? 'step' : undefined}
          data-answer={check.answer ?? 'none'}
          aria-label={`Check ${index + 1}, ${ANSWER_TEXT[check.answer ?? 'none']}`}
          onClick={oneClick(() => openCheck(check))}
        >
          {check.answer === null ? index + 1 : SIGN[check.answer]}
        </button>
      ))}
    </div>
  )
}

export function SittingCheckScreen({ queue, sitting, at }: { queue: AcceptanceState | null; sitting: SittingState; at: number }) {
  const check = sitting.checks[at]!
  const rows = itemRows(queue)
  const same = rowOf(rows, check)
  const row = same ?? changedRowOf(rows, check, [...sitting.checks, ...sitting.held])
  return (
    <div className="w-acc w-sitting w-sitting--check" data-testid="sitting-check" data-key={checkKeyOf(check)}>
      <header className="w-sitting-bar">
        <h1 className="w-acc__heading">
          Check {at + 1} of {sitting.checks.length}
        </h1>
        <Segments checks={sitting.checks} at={at} />
        <span className="w-sitting-bar__space" />
        <Button onClick={oneClick(showList)} data-testid="sitting-later">
          Finish later
        </Button>
      </header>
      {/* An item with other words is another thing to look at: its place is shown again before it can be answered. */}
      <Check key={`${check.id}\n${row?.item.text ?? check.text}`} check={check} row={row} changed={same === undefined && row !== undefined} queue={queue} sitting={sitting} />
    </div>
  )
}

/** Names what a recipe shows: another section, other pictures or pictures of another state are another place. */
const placeId = (recipe: AcceptanceReady): string => JSON.stringify(recipe.place === 'text' ? recipe.open : recipe.place === 'app' ? [recipe.open, recipe.data] : [recipe.writtenFor, recipe.pictures])

/** The last line of "Prepared by worfy": what the place shows. */
function openedText(recipe: AcceptanceReady, shown: boolean): string {
  if (recipe.place !== 'app') return `${shown ? 'Opened' : 'Opening'} ${shownText(recipe)}`
  return `A second worfy with ${recipe.data === null ? shownText(recipe) : `the made-up data "${shownText(recipe)}"`}`
}

/** What stands in place of the place of a check; `gone`: no answer to the check counts any more. null: the place can be opened. */
function insteadOfPlace(queue: AcceptanceState, check: SittingCheck, row: AcceptanceItemRow | undefined): { text: string; gone: boolean } | 'reading' | null {
  if (row === undefined) {
    const unread = (queue.unread ?? []).find(({ projectId }) => projectId === check.projectId)
    return unread === undefined ? { text: whyNoRow(itemRows(queue), check), gone: true } : { text: `The Tickets of ${unread.projectName} could not be read: ${unread.reason}`, gone: false }
  }
  if (isDecided(row)) return { text: CHECK_DECIDED, gone: true }
  const { recipe } = row
  if (recipe === undefined) return row.item.check === undefined ? { text: 'This check has no Check recipe any more', gone: false } : 'reading'
  if (recipe.state === 'later') return { text: `This check cannot be looked at now: ${recipe.why}`, gone: false }
  if (recipe.state === 'cannot') return { text: `${reasonText(recipe.reason, row.item.needs?.platform, currentPlatform())}: ${recipe.why}`, gone: false }
  return recipe.state === 'broken' ? { text: recipe.error, gone: false } : null
}

interface CheckProps {
  check: SittingCheck
  /** Its item as the queue has it; with `changed`, the one that has its number and other words. */
  row: AcceptanceItemRow | undefined
  changed: boolean
  queue: AcceptanceState | null
  sitting: SittingState
}

function Check({ check, row, changed, queue, sitting }: CheckProps) {
  const { busy, drafts } = useSitting()
  const root = useProjects()?.projects.find(({ id }) => id === check.projectId)?.path
  /** The place that stands on the screen, and the commit of it; null until one does, and with the id '' once it has left it. */
  const [shown, setShown] = useState<{ id: string; commit: string | null } | null>(null)
  const [wrong, setWrong] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!wrong) title.current?.focus()
  }, [wrong])
  const recipe = row?.recipe
  const instead = queue === null ? 'reading' : insteadOfPlace(queue, check, row)
  const ready = instead === null && recipe?.state === 'ready' ? recipe : null
  const id = ready === null ? null : placeId(ready)
  // A place that has become another one is not shown yet.
  const seen = shown !== null && shown.id === id ? shown : null
  /** Why the place did not open: it stays on the screen when main did not take that. */
  const [fell, setFell] = useState<string | null>(null)
  // The queue says it now, and will say when it is mended.
  if (fell !== null && recipe?.state === 'broken') setFell(null)
  const told = useRef(false)
  const broken = (step: string, error: string): void => {
    told.current = true
    setFell(error)
    void answerCheck(check, { kind: 'broken', itemText: row?.item.text ?? check.text, step: step.slice(0, 200), error: error.slice(0, 1000) })
  }
  // The place left the screen: it is shown again before an answer. That the person has looked at one stays known.
  if (ready === null && shown !== null && shown.id !== '') setShown({ ...shown, id: '' })
  // The recipe was found broken after the Sitting began: the check leaves it by itself, unless the person looks at it already.
  const fault = recipe?.state === 'broken' && check.answer !== 'broken' && check.problem !== placeGone(recipe.error) && shown === null ? recipe : null
  useEffect(() => {
    if (fault !== null && !told.current) broken(fault.step, fault.error)
  })

  const given = answered(check)
  // The answer was given while the place opened: it stays, and its words may still be changed.
  const stays = given && !changed && (fell !== null || (instead !== null && instead !== 'reading' && !instead.gone))
  const notShown = fell ?? (instead !== null && instead !== 'reading' ? instead.text : seen === null ? (ready?.place === 'app' ? NO_WINDOW : NOT_SHOWN) : null)
  const saving = busy ? 'Saving…' : null
  const rows = itemRows(queue)
  const others = row !== undefined && isWholeEpic(row) ? openOthers(rows, row, yesOf(sitting)).length : 0
  const noYes = notShown ?? (others > 0 ? openOthersText(others) : null) ?? saving
  const noWrong = (stays ? null : notShown) ?? saving
  const itemText = row?.item.text ?? check.text
  const key = draftKey({ ...check, text: itemText })
  const draft: Draft = drafts[key] ?? (check.answer === 'wrong' && !changed ? { words: check.words, step: check.step } : { words: '', step: null })
  /** What the words are about: the place on the screen, or the one the answer was given on. */
  const about = ready !== null && fell === null ? { shown: shownText(ready), commit: seen?.commit ?? null, look: ready.look } : stays ? { shown: check.shown, commit: check.commit, look: [] } : null
  const noSave = noWrong ?? (draft.words.trim() === '' ? 'Write what is wrong first' : null)

  let place: ReactNode
  if (fell !== null) place = <Note text={fell} />
  else if (instead === 'reading') place = <DocumentOutlines />
  else if (instead !== null) place = <Note text={instead.text} />
  else if (row !== undefined && ready !== null && id !== null) place = <CheckPlace key={id} check={check} row={row} recipe={ready} root={root} sitting={sitting} onShown={(commit) => setShown({ id, commit })} onBroken={broken} />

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
              {ready?.title ?? plainText({ text: itemText, manual: true })}
            </h2>
          </div>
          {changed ? <Before check={check} typed={drafts[draftKey(check)]?.words ?? ''} /> : wrong ? null : <Given check={check} problem={problemOf(check, row)} />}
          {/* The place may be gone while the person writes: the field stays, with the words and the focus. */}
          {wrong ? <Wrong root={root} about={about} pictured={!changed && check.picture !== undefined} draft={draft} onDraft={(next) => setDraft(key, next)} /> : ready !== null && fell === null ? <Look recipe={ready} shown={seen !== null} /> : null}
          {!wrong && about === null && draft.words.trim() !== '' && draft.words !== check.words ? (
            <section data-testid="sitting-unsaved">
              <h3 className="w-acc-pane__subtitle">Your words, not saved</h3>
              <div className="w-sitting-prep">
                <q className="w-sitting-row__words">{draft.words}</q>
              </div>
            </section>
          ) : null}
        </div>
        {wrong ? (
          <div className="w-sitting-side__answer">
            <Button
              variant="primary"
              className="w-sitting-big"
              aria-disabled={noSave !== null}
              title={noSave ?? undefined}
              onClick={oneClick(() => void answerCheck(check, { kind: 'wrong', itemText, shown: stays || about === null ? null : about.shown, commit: about?.commit ?? null, words: draft.words, step: draft.step }))}
              data-testid="sitting-save"
            >
              Save and go on
            </Button>
            <Button className="w-sitting-big" onClick={oneClick(() => setWrong(false))} data-testid="sitting-back-to-check">
              Back to the check
            </Button>
          </div>
        ) : (
          <div className="w-sitting-side__answer">
            {others > 0 && notShown === null ? (
              <p className="w-acc-muted" data-testid="sitting-no-yes">
                {openOthersText(others)}
              </p>
            ) : null}
            {stays ? (
              <Button variant="primary" className="w-sitting-big" onClick={oneClick(() => goOnFrom(check))} data-testid="sitting-keep">
                Keep my answer
              </Button>
            ) : (
              <Button
                variant="primary"
                className="w-sitting-big"
                aria-disabled={noYes !== null}
                title={noYes ?? undefined}
                onClick={oneClick(() => void answerCheck(check, { kind: 'yes', itemText, shown: about?.shown ?? '', commit: about?.commit ?? null }))}
                data-testid="sitting-yes"
              >
                Yes, it is right
              </Button>
            )}
            <Button variant="danger" quiet className="w-sitting-big" aria-disabled={noWrong !== null} title={noWrong ?? undefined} onClick={oneClick(() => setWrong(true))} data-testid="sitting-wrong">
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

function Answer({ check }: { check: SittingCheck }) {
  return (
    <p>
      <AnswerMark answer={check.answer} />
      {check.step === null ? null : ` step ${check.step}`}
      {check.picture === undefined ? null : `, with ${PICTURE}`}
    </p>
  )
}

/** At Change: the answer that stands until another one is given, its words, and why it could not go or its place does not open. */
function Given({ check, problem }: { check: SittingCheck; problem: string | null }) {
  if (!answered(check)) return null
  return (
    <section data-testid="sitting-given">
      <h3 className="w-acc-pane__subtitle">Your answer so far</h3>
      <div className="w-sitting-prep">
        <Answer check={check} />
        {check.answer === 'wrong' ? <q className="w-sitting-row__words">{check.words}</q> : null}
        {problem === null ? null : <p className="w-acc-error">{problem}</p>}
      </div>
    </section>
  )
}

/** The item has other words now: what the person said and typed stands under the words it was for, and does not go with the new ones. */
function Before({ check, typed }: { check: SittingCheck; typed: string }) {
  const words = [...(check.answer === 'wrong' ? [check.words] : []), ...(typed.trim() === '' || typed === check.words ? [] : [typed])]
  return (
    <section data-testid="sitting-changed">
      <h3 className="w-acc-pane__subtitle">{CHECK_CHANGED}</h3>
      <div className="w-sitting-prep">
        <p>Before: “{plainText({ text: check.text, manual: true })}”</p>
        {answered(check) ? <Answer check={check} /> : null}
        {words.map((each) => (
          <q key={each} className="w-sitting-row__words">
            {each}
          </q>
        ))}
      </div>
    </section>
  )
}

function Look({ recipe, shown }: { recipe: AcceptanceReady; shown: boolean }) {
  const opened = openedText(recipe, shown)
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

interface WrongProps {
  root: string | undefined
  /** What the words are about; null while the place is not there. */
  about: { shown: string; commit: string | null; look: AcceptanceReady['look'] } | null
  /** The answer given in the check window has a picture, which other words keep. */
  pictured: boolean
  draft: Draft
  onDraft: (draft: Draft) => void
}

function Wrong({ root, about, pictured, draft, onDraft }: WrongProps) {
  const mode = useProjectMode(root)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  const look = about?.look ?? []
  const goes = about === null ? [] : [about.shown, ...(draft.step === null ? [] : [`step ${draft.step}`]), ...(about.commit === null ? [] : [`commit ${about.commit.slice(0, 7)}`]), ...(pictured ? [PICTURE] : [])]
  return (
    <>
      <label className="w-sitting-words">
        <span className="w-acc-pane__subtitle">What is wrong?</span>
        <textarea ref={field} className="w-acc-decision__words" placeholder="In your own words" rows={5} maxLength={SITTING_WORDS_MAX} value={draft.words} onChange={(event) => onDraft({ ...draft, words: event.target.value })} data-testid="sitting-words" />
      </label>
      {look.length > 1 ? (
        <section>
          <h3 className="w-acc-pane__subtitle">Which step is it? You may leave this open</h3>
          {/* The second click of a double one would take the step back. */}
          <ToggleGroup aria-label="Which step is it?" className="w-segmented w-sitting-steps" onClickCapture={(event) => void (event.detail > 1 && event.stopPropagation())} value={draft.step === null ? null : String(draft.step)} onValueChange={(value: string | null) => onDraft({ ...draft, step: value === null ? null : Number(value) })}>
            {look.map((each, at) => (
              <ToggleGroupItem key={at} value={String(at + 1)} className="w-segmented__item" title={each.do}>
                Step {at + 1}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>
      ) : null}
      {goes.length > 0 ? (
        <div className="w-sitting-prep" data-testid="sitting-goes">
          <p>Goes with it: {goes.join(', ')}.</p>
          {mode === 'full' ? <p>{WORDS_GO_PUBLIC}</p> : null}
        </div>
      ) : null}
    </>
  )
}
