// The weekly analytics (worfy-insights ticket 12), a view for the developer of worfy alone: what breaks, what is used, how much
// code was merged, and what the numbers say of the promises of the new Features. All six parts are in sight at once (variant B, the
// owner's choice of 2026-12-30): Week across the top, Errors beside Promises, Usage beside Totals, and across the bottom the
// Details of the row that is chosen in any of them. Each area scrolls by itself; in a narrow window they stand one under
// another, and Details stay in sight at the bottom.
//
// It reads each time it is shown, and shows meanwhile what it has. Nothing here changes anything on the server.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { issueUrl, type Week } from '../../../shared/insights/week'
import { invoke, readableReason } from '../../ipc'
import { Button } from '../../theme/Button'
import { SegmentedControl } from '../../theme/primitives'
import { Select } from '../../theme/Select'
import { errorsOf, promisesOf, totalsOf, usageOf, type AreaContent, type Row } from './rows'
import { askForKey, readWeek, useWeeks, weekBefore, weeksOffered, type WeekStore } from './store'
import { calendarBefore, num, problemText, readAt, shortWeek, signed, waitText, weekDates, weekTitle } from './words'
import './week.css'

/** The weeks that have a button each; the older ones are in a list. */
const BUTTONS = 6

export function WeekView({ shown }: { shown: boolean }): ReactElement {
  const store = useWeeks()
  const { keys, list, weeks } = store
  useEffect(() => {
    if (shown) void readWeek(useWeeks.getState().chosen)
  }, [shown, keys])
  const numbers = store.shown?.numbers ?? null
  const before = numbers === null ? undefined : weekBefore(list, numbers.week)
  return (
    <div className="w-week" data-testid="week-view">
      <div className="w-week__parts">
        <Header store={store} numbers={numbers} />
        {numbers === null ? null : <Areas key={numbers.week} week={numbers} before={before === undefined ? undefined : weeks[before]?.numbers} />}
      </div>
    </div>
  )
}

function Header({ store: { shown, reading, failed, list, newest, chosen }, numbers }: { store: WeekStore; numbers: Week | null }): ReactElement {
  const headingId = useId()
  const week = numbers?.week ?? chosen
  const problem = shown?.problem ?? null
  return (
    <section className="w-week-area w-week-area--wide w-week-head" aria-labelledby={headingId} data-area="week">
      <h1 id={headingId} className="w-week-head__title">
        {week === null ? 'Weekly analytics' : weekTitle(week)}
      </h1>
      {list === null ? null : <Weeks weeks={weeksOffered({ list, newest })} running={list.running} week={week} />}
      <Button className="w-week-head__again" aria-disabled={reading} onClick={() => void readWeek(chosen)}>
        {reading ? 'Reading…' : 'Read again'}
      </Button>
      {numbers === null ? null : <Facts week={numbers} />}
      <div className="w-week-head__notes" role="status">
        {problem === null ? null : (
          <p className="w-week-head__warning">
            {problemText(problem)}
            {numbers === null || shown === null || shown.read === null ? null : ` These are the numbers read last, on ${readAt(shown.read)}.`}
            {problem.kind === 'refused' ? (
              <Button variant="link" onClick={askForKey}>
                Change the key
              </Button>
            ) : null}
          </p>
        )}
        {failed === null ? null : <p className="w-week-head__warning">The numbers could not be read: {failed}</p>}
        {numbers === null || numbers.promises.problem === null ? null : <p className="w-week-head__warning">{numbers.promises.problem}</p>}
        {numbers?.server.waits.map((wait) => (
          <p key={wait} className="w-week-head__warning">
            {waitText(wait)}
          </p>
        ))}
        {numbers === null && problem === null && failed === null ? <p className="w-week-head__note">Reading the numbers…</p> : null}
      </div>
    </section>
  )
}

/** The newest weeks a button each, the older ones in a list. */
function Weeks({ weeks, running, week }: { weeks: readonly string[]; running: string; week: string | null }): ReactElement {
  const [newest, older] = [weeks.slice(0, BUTTONS), weeks.slice(BUTTONS)]
  const inOlder = week !== null && older.includes(week)
  return (
    <div className="w-week-head__weeks">
      {newest.length === 0 ? null : (
        <SegmentedControl
          label="Week"
          options={newest.map((each) => ({ value: each, label: shortWeek(each), title: weekTitle(each) }))}
          value={week ?? ''}
          onChange={(next) => void readWeek(next)}
        />
      )}
      {older.length === 0 ? null : (
        <Select
          aria-label="Earlier weeks"
          value={inOlder ? week : ''}
          options={[...(inOlder ? [] : [{ value: '', label: 'Earlier', disabled: true }]), ...older.map((each) => ({ value: each, label: shortWeek(each), detail: weekDates(each) }))]}
          onChange={(next) => void readWeek(next)}
        />
      )}
      <span className="w-week-head__running">{shortWeek(running)} is not over yet</span>
    </div>
  )
}

function Facts({ week: { week, installs } }: { week: Week }): ReactElement {
  if (installs.sent === 0)
    return (
      <p className="w-week-head__note">
        No installation sent a report in this week.{installs.quarantined === 0 ? '' : ` ${num(installs.quarantined)} in quarantine did.`}
      </p>
    )
  const facts: [string, string][] = [
    [num(installs.sent), installs.sent === 1 ? 'installation sent a report' : 'installations sent a report'],
    [signed(installs.change), `since ${calendarBefore(week)}`],
    ...(installs.newestBuild === null ? [] : [[num(installs.onNewest), `on the newest build, ${installs.newestBuild}`] as [string, string]]),
    [num(installs.quarantined), 'in quarantine'],
  ]
  return (
    <dl className="w-week-head__facts">
      {facts.map(([value, name]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const NO_NUMBERS: AreaContent = { aside: '', figures: [], lists: [], note: 'No numbers for this week.' }

function Areas({ week, before }: { week: Week; before: Week | undefined }): ReactElement {
  const [chosen, choose] = useState<string | null>(null)
  // A week without one report has no numbers of installations; a promise and the money of the month it may have.
  const empty = week.installs.sent === 0
  const { total, new: fresh, back, fixed } = week.errors
  const spent = week.server.spent + week.diagnoses.total + week.diagnoses.right + week.diagnoses.wrong > 0
  const areas: [string, string, AreaContent][] = [
    ['errors', 'Errors', empty && total + fresh + back + fixed === 0 ? NO_NUMBERS : errorsOf(week)],
    ['promises', 'Promises', empty && week.promises.list.length === 0 ? NO_NUMBERS : promisesOf(week)],
    ['usage', 'Usage', empty ? NO_NUMBERS : usageOf(week, before)],
    ['totals', 'Totals', empty && !spent ? NO_NUMBERS : totalsOf(week, empty)],
  ]
  const rows = areas.flatMap(([, , { lists }]) => lists.flatMap((list) => list.rows))
  const row = rows.find(({ key }) => key === chosen) ?? rows.find(({ key }) => key.startsWith('promise:')) ?? rows[0]
  return (
    <>
      {areas.map(([id, name, content]) => (
        <Area key={id} id={id} name={name} content={content} chosen={row?.key} onChoose={choose} />
      ))}
      <Details row={row} repo={week.repo} />
    </>
  )
}

function Area({ id, name, content: { aside, figures, lists, note }, chosen, onChoose }: { id: string; name: string; content: AreaContent; chosen: string | undefined; onChoose: (key: string) => void }): ReactElement {
  const headingId = useId()
  const list = useRef<HTMLDivElement>(null)
  const rows = lists.flatMap((each) => each.rows)
  // One Tab stop per area: its chosen row, else its first one.
  const stop = rows.find(({ key }) => key === chosen)?.key ?? rows[0]?.key
  const onKeyDown = (event: KeyboardEvent): void => {
    const at = rows.findIndex(({ key }) => key === (event.target as HTMLElement).dataset['row'])
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (next === undefined || at === -1) return
    event.preventDefault()
    const row = rows[next]
    if (row === undefined) return
    onChoose(row.key)
    list.current?.querySelectorAll<HTMLElement>('[data-row]')[next]?.focus()
  }
  return (
    <section className="w-week-area" aria-labelledby={headingId} data-area={id}>
      <div className="w-week-area__head">
        <h2 id={headingId} className="w-week-area__name">
          {name}
        </h2>
        <span className="w-week-area__aside">{aside}</span>
        <span className="w-week-area__figures">
          {figures.map(([value, word]) => (
            <span key={word}>
              <b>{value}</b> {word}
            </span>
          ))}
        </span>
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the arrow keys come up from the focused row. */}
      <div ref={list} className="w-week-area__list" onKeyDown={onKeyDown}>
        {lists.map((each, index) =>
          each.rows.length === 0 ? null : (
            <div key={each.title ?? index} role="group" aria-label={each.title ?? name}>
              {each.title === undefined ? null : <p className="w-week-area__title">{each.title}</p>}
              {each.rows.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  className="w-week-row"
                  data-row={row.key}
                  aria-pressed={row.key === chosen}
                  tabIndex={row.key === stop ? 0 : -1}
                  onClick={() => onChoose(row.key)}
                >
                  {row.line}
                </button>
              ))}
            </div>
          ),
        )}
        {note === undefined ? null : <p className="w-week-area__note">{note}</p>}
      </div>
    </section>
  )
}

function Details({ row, repo }: { row: Row | undefined; repo: string | undefined }): ReactElement {
  const headingId = useId()
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls by itself, so the keyboard has to reach it.
    <section className="w-week-area w-week-area--wide w-week-details" aria-labelledby={headingId} aria-live="polite" tabIndex={0} data-area="details">
      <div className="w-week-details__head">
        <h2 id={headingId} className="w-week-area__name">
          Details
        </h2>
        {row === undefined ? null : <span className="w-week-area__aside">{row.kind}</span>}
        {row?.chip}
      </div>
      {row === undefined ? (
        <p className="w-week-details__text">No numbers for this week.</p>
      ) : (
        <>
          <p className="w-week-details__what">{row.what}</p>
          <dl className="w-week-details__numbers">
            {row.numbers.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="w-week-details__text">{row.text}</p>
          {row.issue === undefined ? null : <Issue key={row.key} issue={row.issue} repo={repo} />}
        </>
      )}
    </section>
  )
}

/** Opens the issue in the browser; a server that does not name its repository leaves the number alone. */
function Issue({ issue, repo }: { issue: number | null; repo: string | undefined }): ReactNode {
  const [problem, setProblem] = useState<string>()
  if (issue === null) return <p className="w-week-details__text">No issue yet</p>
  if (repo === undefined) return <p className="w-week-details__text">Issue #{issue}</p>
  const open = (): void => {
    setProblem(undefined)
    void invoke('shell.openExternal', { url: issueUrl(repo, issue) }).then((result) => (result.ok ? undefined : setProblem(readableReason(result.error))))
  }
  return (
    <p className="w-week-details__text">
      <Button onClick={open}>Open issue #{issue}</Button>
      {problem === undefined ? null : <span role="alert"> The issue did not open: {problem}</span>}
    </p>
  )
}
