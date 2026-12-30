// What the areas of the weekly analytics list, and what Details say of the row that is chosen (worfy-insights ticket 12): made of
// the numbers of a week alone, without state. Every text of the server is a text node: the template of an error comes from the
// computers of others.
import type { ReactNode } from 'react'
import type { PromiseRow, Week } from '../../../shared/insights/week'
import { Chip, type ChipVariant } from '../../theme/Chip'
import { CAUSES, dollars, featureName, many, monthName, num, OWNER_DECIDES, PROPOSALS, proposalMeaning, shortWeek, signed, WINDOW_DAYS, type ErrorRow } from './words'

/** A row, and its details. */
export interface Row {
  key: string
  /** The row itself, in its area. */
  line: ReactNode
  kind: string
  chip?: ReactNode
  what: ReactNode
  numbers: readonly (readonly [string, ReactNode])[]
  text: string
  /** Of an error: the number of its issue; null when there is none. */
  issue?: number | null
}

export interface Listed {
  /** The words over the first rows; none over the others. */
  title?: string
  rows: readonly Row[]
}

/** What one area shows. */
export interface AreaContent {
  /** Next to the name of the area. */
  aside: string
  /** The large numbers of its head. */
  figures: readonly (readonly [string, string])[]
  lists: readonly Listed[]
  /** Under the rows, or in their place. */
  note?: string
}

const CAUSE_CHIPS: Record<ErrorRow['cause'], ChipVariant> = { likely: 'working', weak: 'blocked', 'not found': 'neutral', 'not looked for': 'neutral' }
const causeChip = (cause: ErrorRow['cause']): ReactNode => {
  const variant = CAUSE_CHIPS[cause]
  return variant === 'neutral' ? <Chip variant="neutral" icon={null} label={CAUSES[cause].word} /> : <Chip variant={variant} icon={null} label={CAUSES[cause].word} />
}

const errorName = (error: ErrorRow): ReactNode => (
  <>
    {error.label} <span className="w-week__template">{error.template}</span>
  </>
)

export function errorsOf({ errors }: Week): AreaContent {
  const rows = errors.top.map((error): Row => {
    const { word, meaning } = CAUSES[error.cause]
    return {
      key: `error:${error.fingerprint}`,
      line: (
        <>
          <span className="w-week-row__line">
            <span className="w-week-row__name">{error.label}</span>
            <span className="w-week-row__cut w-week__template">{error.template}</span>
            <span className="w-week-row__small">{error.issue === null ? 'No issue yet' : `#${error.issue}`}</span>
          </span>
          <span className="w-week-row__meta">
            {many(error.installs, 'installation')} · {many(error.times, 'time')} · {word}
          </span>
        </>
      ),
      kind: 'Error',
      chip: causeChip(error.cause),
      what: errorName(error),
      numbers: [
        ['installations', num(error.installs)],
        ['times', num(error.times)],
        ['fingerprint', <span className="w-week__template">{error.fingerprint}</span>],
      ],
      text: meaning,
      issue: error.issue,
    }
  })
  return {
    aside: `${num(errors.back)} back · ${num(errors.fixed)} fixed`,
    figures: [
      [num(errors.total), 'total'],
      [num(errors.new), 'new'],
    ],
    lists: [{ rows }],
    ...(rows.length === 0 ? { note: 'No errors in this week.' } : errors.total > rows.length ? { note: `${num(rows.length)} of ${num(errors.total)} errors are listed.` } : {}),
  }
}

/** The ids of the errors that are listed are the ones a promise can be told by name of. */
const errorOf = (week: Week, { measure, subject }: PromiseRow): ErrorRow | undefined => (measure === 'error' ? week.errors.top.find(({ fingerprint }) => fingerprint === subject) : undefined)

const proposalChip = (proposal: NonNullable<PromiseRow['proposal']>): ReactNode =>
  proposal === 'NOT ENOUGH DATA' ? <Chip variant="neutral" icon={null} label={PROPOSALS[proposal]} /> : <Chip variant={proposal === 'KEEP' ? 'ready' : 'blocked'} icon={null} label={PROPOSALS[proposal]} />

export function promisesOf(week: Week): AreaContent {
  const { list } = week.promises
  const ended = list.filter(({ proposal }) => proposal !== null).length
  const rows = list.map((promise): Row => {
    const { id, measure, subject, got, promised, active, day, proposal } = promise
    const error = errorOf(week, promise)
    const ofError = measure === 'error'
    const name = !ofError ? featureName(subject) : error === undefined ? `Error ${subject.slice(0, 8)}` : `${error.label}: ${error.template}`
    return {
      key: `promise:${id}`,
      line: (
        <>
          <span className="w-week-row__line">
            <span className="w-week-row__name w-week-row__name--grows">{name}</span>
            {proposal === null ? null : proposalChip(proposal)}
          </span>
          <span className="w-week-row__line">
            <span className="w-week-row__meta w-week-row__name--grows">{ofError ? `${many(got, 'case')}, at most ${num(promised)}` : `${num(got)} of ${many(promised, 'installation')}`}</span>
            <span className="w-week-row__small">
              day {day} of {WINDOW_DAYS}
            </span>
          </span>
        </>
      ),
      kind: `Promise ${id}`,
      chip: proposal === null ? null : proposalChip(proposal),
      what: error === undefined ? name : errorName(error),
      numbers: [
        [ofError ? 'cases' : 'installations', num(got)],
        ['promised', ofError ? `at most ${num(promised)}` : num(promised)],
        ['active installations', num(active)],
        ['day', `${day} of ${WINDOW_DAYS}`],
      ],
      text: `${proposalMeaning(promise)} ${OWNER_DECIDES}`,
      ...(error === undefined ? {} : { issue: error.issue }),
    }
  })
  return {
    aside: '',
    figures: [
      [num(ended), 'ended'],
      [num(list.length - ended), 'running'],
    ],
    lists: [{ rows }],
    ...(rows.length === 0 ? { note: 'No promises in this week.' } : {}),
  }
}

/** `before`: the week before on the list of the server, once it was read. */
export function usageOf({ features }: Week, before: Week | undefined): AreaContent {
  const most = Math.max(1, ...features.used.map(({ installs }) => installs))
  const row = (feature: string, installs: number | null): Row => {
    const old = before === undefined || before.installs.sent === 0 ? undefined : (before.features.used.find((each) => each.feature === feature)?.installs ?? 0)
    return {
      key: `feature:${feature}`,
      line: (
        <span className="w-week-row__line">
          <span className="w-week-row__name w-week-row__name--grows">{featureName(feature)}</span>
          {installs === null || installs === 0 ? null : (
            <span className="w-week-row__bar" aria-hidden="true">
              <span style={{ width: `${Math.round((100 * installs) / most)}%` }} />
            </span>
          )}
          <span className="w-week-row__number">{installs === 0 ? '1 day' : num(installs ?? 0)}</span>
        </span>
      ),
      kind: 'Feature',
      what: featureName(feature),
      numbers: [['on two or more days', num(installs ?? 0)], ...(old === undefined ? [] : [[`in ${shortWeek(before!.week)}`, num(old)] as const])],
      text:
        installs === null
          ? 'Nobody used it in this week.'
          : installs === 0
            ? 'It was used in this week, but nobody came back to it on a second day.'
            : `${many(installs, 'installation')} used it on two or more days of this week.`,
    }
  }
  const back = features.used.filter(({ installs }) => installs > 0)
  const once = features.used.filter(({ installs }) => installs === 0)
  return {
    aside: 'installations, on two or more days',
    figures: [
      [num(back.length), 'used'],
      [num(once.length), 'one day'],
      [num(features.nobody.length), 'not used'],
    ],
    lists: [
      { rows: back.map(({ feature, installs }) => row(feature, installs)) },
      { title: 'Used on one day at most', rows: once.map(({ feature }) => row(feature, 0)) },
      { title: 'Nobody used', rows: features.nobody.map((feature) => row(feature, null)) },
    ],
  }
}

const LINES = [
  ['code', 'Code'],
  ['tests', 'Tests'],
  ['docs', 'Docs'],
] as const

/** `empty`: nobody sent a report in this week, so of the merged code nothing is known. */
export function totalsOf({ code, diagnoses, server }: Week, empty: boolean): AreaContent {
  const lines = LINES.map(([key, name]): Row => {
    const [added, deleted] = [code.added[key], code.deleted[key]]
    return {
      key: `lines:${key}`,
      line: (
        <span className="w-week-row__line">
          <span className="w-week-row__name w-week-row__name--grows">{name}</span>
          <span className="w-week-row__lines">+{num(added)}</span>
          <span className="w-week-row__lines">−{num(deleted)}</span>
        </span>
      ),
      kind: 'Lines',
      what: name,
      numbers: [
        ['lines added', num(added)],
        ['lines deleted', num(deleted)],
        ['difference', signed(added - deleted)],
      ],
      text: `${many(code.branches, 'branch', 'branches')} merged in this week, ${num(code.tickets)} of them with a ticket.`,
    }
  })
  const of = `${dollars(server.spent)} of ${dollars(server.limit)}`
  const money: Row = {
    key: 'money',
    line: (
      <span className="w-week-row__line">
        <span className="w-week-row__name w-week-row__name--grows">Spent in {monthName(server.month)}</span>
        <span className="w-week-row__small">{of}</span>
      </span>
    ),
    kind: 'Money',
    what: `Spent in ${monthName(server.month)}`,
    numbers: [
      ['spent', dollars(server.spent)],
      ['limit of the month', dollars(server.limit)],
      ['left', dollars(Math.max(0, server.limit - server.spent))],
    ],
    text: 'The money goes to the models that look for causes of errors.',
  }
  const causes: Row = {
    key: 'causes',
    line: (
      <>
        <span className="w-week-row__line">
          <span className="w-week-row__name w-week-row__name--grows">Causes looked for</span>
          <span className="w-week-row__number">{num(diagnoses.total)}</span>
        </span>
        <span className="w-week-row__meta">
          {num(diagnoses.right)} right · {num(diagnoses.wrong)} wrong · {num(diagnoses.rejected)} rejected
        </span>
      </>
    ),
    kind: 'Causes',
    what: 'Causes looked for',
    numbers: [
      ['total', num(diagnoses.total)],
      ['right', num(diagnoses.right)],
      ['wrong', num(diagnoses.wrong)],
      ['rejected', num(diagnoses.rejected)],
    ],
    text: 'How often a model looked for the cause of an error. You mark a cause as right or wrong on its issue; a rejected one quoted what stands nowhere.',
  }
  return {
    aside: empty ? '' : `${num(code.tickets)} with a ticket`,
    figures: empty ? [] : [[num(code.branches), code.branches === 1 ? 'merged branch' : 'merged branches']],
    lists: [{ rows: [...(empty ? [] : lines), money, causes] }],
  }
}
