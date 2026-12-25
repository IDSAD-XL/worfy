// What the Schedules view says of a Schedule and of its runs (worfy-schedules ticket 07; spec.md,
// its sections on the view and on a scheduled run): the words, without a component.
import type { ScheduleView } from '../../shared/ipc/schedules'
import { pauseReasonText, type RunRepositoryLine, type RunReview, type ScheduledRun } from '../../shared/schedules/schedule'

const PARTS = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const

function partsOf(at: number, timeZone: string): (type: Intl.DateTimeFormatPartTypes) => string {
  const parts = new Intl.DateTimeFormat('en-US', { ...PARTS, timeZone }).formatToParts(at)
  return (type) => parts.find((part) => part.type === type)?.value ?? ''
}

/** The time zone of a rule, and the one of the Machine its Schedule runs on. */
export interface Zones {
  rule: string
  machine: string
}

/**
 * A moment in the time zone of its rule: `Mon 30 Nov, 07:40`, with the year when it is not the current one. A Machine
 * where it is another time adds its own: `Mon 30 Nov, 07:40 (01:40 America/New_York)`, with the day when it is another one.
 */
export function dateWords(at: number, { rule, machine }: Zones): string {
  const words = `${dayWords(at, rule)}, ${timeWords(at, rule)}`
  const [day, time] = [dayWords(at, machine), timeWords(at, machine)]
  if (words === `${day}, ${time}`) return words
  return `${words} (${day === dayWords(at, rule) ? '' : `${day}, `}${time} ${machine})`
}

function dayWords(at: number, timeZone: string): string {
  const part = partsOf(at, timeZone)
  const year = part('year') === partsOf(Date.now(), timeZone)('year') ? '' : ` ${part('year')}`
  return `${part('weekday')} ${part('day')} ${part('month')}${year}`
}

function timeWords(at: number, timeZone: string): string {
  const part = partsOf(at, timeZone)
  return `${part('hour')}:${part('minute')}`
}

/** The next date of a Schedule, or why it has none. */
export function nextWords({ state, paused, next, rule }: ScheduleView, machine: string): string {
  // "Project not found" is a sentence of its own; the other reasons go on from "Paused".
  const pause = paused === null ? '' : `Paused${paused.kind === 'project' ? ':' : ''} ${pauseReasonText(paused)}`
  switch (state) {
    case 'Paused':
      return pause
    case 'Needs Accept':
      return `Does not run until you accept it${pause === '' ? '' : `. ${pause}`}`
    case 'Finished':
      return 'No dates left'
    case 'Active':
      return next === null ? 'Its last date has come' : `Next: ${dateWords(next, { rule: rule.timeZone, machine })}`
  }
}

export function lastRunWords({ lastRun, rule }: ScheduleView, machine: string): string {
  return `Last run: ${lastRun === null ? 'none on record' : `${outcomeWords(lastRun.outcome)} · ${dateWords(lastRun.plannedAt, { rule: rule.timeZone, machine })}`}`
}

/** The outcome of a run with its reason; a run without one goes on. */
export function outcomeWords(outcome: ScheduledRun['outcome']): string {
  switch (outcome?.kind) {
    case undefined:
      return 'Running'
    case 'done':
      return 'Done'
    case 'needs-you':
      return `Needs you: ${outcome.reason}`
    case 'error':
      return `Error: ${outcome.reason}`
    case 'timed-out':
      return 'Timed out after 2 hours'
    case 'interrupted':
      return 'Interrupted: worfy restarted during the run and did not continue it'
    case 'skipped':
      return `Skipped: ${outcome.reason}${outcome.detail === undefined ? '' : ` (${outcome.detail})`}`
    case 'missed':
      // The history of every system says 'Mac asleep': files and Linked machines of other versions hold it.
      return `Missed (${outcome.count}): ${outcome.reason === 'Mac asleep' ? 'computer asleep' : outcome.reason}`
  }
}

/** How a run came to be. */
export function kindWords({ kind, plannedAt }: ScheduledRun, timeZone: string): string {
  switch (kind) {
    case 'scheduled':
      return 'Scheduled'
    case 'catch-up':
      return `Catch-up for ${timeWords(plannedAt, timeZone)}`
    case 'run now':
      return 'Run now'
  }
}

/** What a run that ended left in one of its repositories (worfy-polish ticket 343). */
export function repositoryWords({ worktree, branch }: RunRepositoryLine): string {
  if (worktree !== null) return 'worktree kept'
  return branch === null ? 'nothing left' : 'branch kept'
}

/** How many pull requests a run reviewed in Review mode (worfy-polish ticket 372); while it goes on, only that it does. */
export function reviewsWords(reviews: readonly RunReview[], running: boolean): string {
  if (running) return 'Reviewing'
  const done = reviews.filter(({ state }) => state === 'done' || state === 'past').length
  return done === 0 ? 'No review finished' : `Reviewed ${done} ${done === 1 ? 'pull request' : 'pull requests'}`
}

/** What a review draft of a run came to, unless the run finished it; null then, and while it is written. */
export function reviewWords({ state }: RunReview): string | null {
  switch (state) {
    case 'stopped':
      return 'not finished'
    case 'person':
      return 'handled by you'
    case 'empty':
      return 'not reviewed'
    case 'starting':
    case 'writing':
    case 'done':
    case 'past':
      return null
  }
}

/** `PR #41` of a pull request's address; `PR` when the address has no number. */
export function prWords(url: string): string {
  const number = /\/pull\/(\d+)/.exec(url)?.[1]
  return number === undefined ? 'PR' : `PR #${number}`
}
