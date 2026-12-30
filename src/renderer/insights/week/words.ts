// The words of the weekly analytics (worfy-insights ticket 12): names, dates and sentences, without a component. What this worfy
// does not know yet — a Feature or a trouble of a newer server — is shown by the name the server gives it.
import type { FeatureId } from '../../../shared/insights/schema'
import { mondayOf, weekOf, type PromiseRow, type Week } from '../../../shared/insights/week'
import type { WeekProblem } from '../../../shared/ipc/insights-week'

export type ErrorRow = Week['errors']['top'][number]
type Proposal = NonNullable<PromiseRow['proposal']>

/** The days a promise is looked at (insights-server/src/promises.ts). */
export const WINDOW_DAYS = 14
/** With fewer active installations there is no proposal. */
export const ACTIVE_MIN = 8

const FEATURES: Record<FeatureId, string> = {
  session: 'Sessions',
  autopilot: 'Autopilot',
  schedules: 'Schedules',
  assistant: 'Assistant',
  terminal: 'Terminal',
  'terminal-ai': 'Terminal AI',
  browser: 'Browser',
  'pr-review': 'Pull request review',
  'pr-inbox': 'Pull requests',
  stories: 'Code stories',
  'epic-edit': 'Epic editing',
  acceptance: 'Acceptance',
  jira: 'Jira',
  habits: 'Habits',
  machines: 'Linked machines',
}
export const featureName = (id: string): string => (Object.hasOwn(FEATURES, id) ? FEATURES[id as FeatureId] : id)

export const CAUSES: Record<ErrorRow['cause'], { word: string; meaning: string }> = {
  likely: { word: 'Cause found', meaning: 'The larger model found a cause. It stands in the issue.' },
  weak: { word: 'Weak guess', meaning: 'Only the smaller model found a cause. Check it before you act.' },
  'not found': { word: 'No cause found', meaning: 'A model looked and found no cause.' },
  'not looked for': { word: 'Not looked for', meaning: 'No model has looked at it yet.' },
}

export const PROPOSALS: Record<Proposal, string> = { KEEP: 'Keep', REWORK: 'Rework', REMOVE: 'Remove', 'NOT ENOUGH DATA': 'Not enough data' }

/** Why the numbers speak for the proposal, by what was promised. */
const MEANINGS: Record<PromiseRow['measure'], Record<Exclude<Proposal, 'NOT ENOUGH DATA'>, string>> = {
  feature: { KEEP: 'The promise is kept.', REWORK: 'Half of the promise or more, but not all of it.', REMOVE: 'Less than half of the promise.' },
  error: { KEEP: 'The promise is kept.', REWORK: 'More cases than promised, but at most twice as many.', REMOVE: 'More than twice as many cases as promised.' },
}

export function proposalMeaning({ measure, proposal }: PromiseRow): string {
  if (proposal === null) return `The days still run. The proposal comes on day ${WINDOW_DAYS}.`
  if (proposal === 'NOT ENOUGH DATA') return `Fewer than ${ACTIVE_MIN} active installations: the numbers say nothing.`
  return MEANINGS[measure][proposal]
}
export const OWNER_DECIDES = 'You decide: worfy changes nothing by itself.'

const WAITS: Record<string, string> = {
  issues: 'GitHub refuses the token of the server: no issue is made or changed.',
  causes: 'Anthropic refuses the key of the server, or it has no money: no cause is looked for.',
}
export const waitText = (id: string): string => (Object.hasOwn(WAITS, id) ? WAITS[id]! : `Something waits on the server: ${id}.`)

export const num = (value: number): string => value.toLocaleString('en-US')
export const many = (value: number, one: string, more = `${one}s`): string => `${num(value)} ${value === 1 ? one : more}`
export const signed = (value: number): string => (value > 0 ? `+${num(value)}` : value < 0 ? `−${num(-value)}` : '0')
/** Of microdollars. */
export const dollars = (micro: number): string => (micro / 1_000_000).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

const DAY_MS = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** `2027-02` is Feb. */
export const monthName = (month: string): string => MONTHS[Number(month.slice(5, 7)) - 1] ?? month

/** `W07` of `2027-W07`. */
export const shortWeek = (week: string): string => week.slice(5)

/** The days of a week, `15 – 21 Feb 2027`, by UTC as the server counts them. */
export function weekDates(week: string): string {
  const monday = mondayOf(week)
  if (monday === undefined) return week
  const [first, last] = [new Date(`${monday}T00:00:00Z`), new Date(Date.parse(`${monday}T00:00:00Z`) + 6 * DAY_MS)]
  const day = (date: Date, parts: 1 | 2 | 3): string => [date.getUTCDate(), MONTHS[date.getUTCMonth()], date.getUTCFullYear()].slice(0, parts).join(' ')
  const same = first.getUTCFullYear() !== last.getUTCFullYear() ? 3 : first.getUTCMonth() !== last.getUTCMonth() ? 2 : 1
  return `${day(first, same)} – ${day(last, 3)}`
}
export const weekTitle = (week: string): string => `Week ${Number(week.slice(6))}, ${weekDates(week)}`

/** The week the change of the installations is counted from. */
export function calendarBefore(week: string): string {
  const monday = mondayOf(week)
  return monday === undefined ? 'the week before' : shortWeek(weekOf(new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * DAY_MS).toISOString().slice(0, 10)))
}

/** The time of this computer, `22 Feb at 08:07`; with the year when it is another one. */
export function readAt(time: string, now = new Date()): string {
  const date = new Date(time)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year} at ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Why the numbers are not fresh, or not there. */
export function problemText(problem: WeekProblem): string {
  switch (problem.kind) {
    case 'no-server':
      return 'The server is not set up yet: this worfy has no address to ask.'
    case 'offline':
      return 'The server does not answer.'
    case 'refused':
      return 'The key does not fit.'
    case 'no-week':
      return 'The server has no numbers for this week.'
    case 'answer':
      return problem.status === null ? 'This worfy cannot read the answer of the server: a newer one may.' : `The server answered with an error (${problem.status}).`
  }
}
