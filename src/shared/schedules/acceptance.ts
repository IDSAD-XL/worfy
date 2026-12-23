// Whether a Schedule can be accepted, and if not, why (worfy-polish ticket 341): the one check behind the Accept and the
// Save of the editor (src/renderer/schedules/schedule-form.ts), the Accept of the Assistant's cards
// (src/renderer/assistant/ScheduleProposalCard.tsx) and the Assistant's tools that propose one
// (src/main/mcp/app-server.ts). What a Project needs for a Schedule is projectRefusal alone, over main's look at its folder
// (schedulePlace, src/main/schedules/repositories.ts; worfy-polish ticket 343): the look a run takes at its start.
import type { ScheduleFields } from './schedule'

/**
 * Where a run of a Project would work: `repositories` — by their places in the Project folder, `apps/web`, when the folder
 * is no repository itself; empty: the folder is the one repository. Or why no run can work there.
 */
export type SchedulePlace = { ok: true; repositories: readonly string[] } | { ok: false; error: string }

/** What the check reads of a Project; undefined where one is expected: it is not in the Machine's list. */
export interface AcceptProject {
  /** Null while main looks. */
  place: SchedulePlace | null
}

export const NEEDS_GIT = 'Schedules need a git repository: each run works in its own worktree.'
export const NEEDS_COMMIT = 'This repository has no commit yet: a run needs one to start from.'
export const INSIDE_ANOTHER = "This folder is inside another git repository: add that repository's own folder as the project."
export const NEEDS_PROJECT = 'Choose a project of this machine for this schedule.'
export const NOT_A_SHARE = 'A threshold is a share from 1 to 100 %.'
export const NO_DATES_LEFT = 'This rule has no dates after now: choose a later date.'

/** A Schedule as someone filled it in, perhaps not whole yet. */
export interface ScheduleCandidate {
  name: string
  model: string
  prompt: string
  /** Null: a threshold is no share. */
  limits: ScheduleFields['limits'] | null
  /** The dates of its rule after now as main counts them, or why the rule is refused; null while main counts. */
  next: { ok: true; dates: readonly unknown[] } | { ok: false; error: string } | null
}

/** What the click does with the candidate. */
export interface ScheduleClick {
  /** It gives consent (Accept); false: it only saves fields. */
  accepts: boolean
  /** The rule is new: a Schedule keeps a rule whose dates have passed while only its other fields are saved. */
  ruleChanged: boolean
}

/** Why no Schedule can run in this Project; null when one can, and while main looks. */
export function projectRefusal(project: AcceptProject | undefined): string | null {
  if (project === undefined) return NEEDS_PROJECT
  return project.place?.ok === false ? project.place.error : null
}

/** «Runs in: api, apps/web»; null for a Project of one repository, whose run needs no word of it. */
export function runsInLine(place: SchedulePlace | null): string | null {
  return place?.ok === true && place.repositories.length > 0 ? `Runs in: ${place.repositories.join(', ')}` : null
}

/** «Fill in Name, Model and Prompt.»; null when none is empty. */
function emptyFields({ name, model, prompt }: ScheduleCandidate): string | null {
  const empty = Object.entries({ Name: name, Model: model, Prompt: prompt }).flatMap(([label, text]) => (text.trim() === '' ? [label] : []))
  if (empty.length === 0) return null
  return `Fill in ${empty.length === 1 ? empty[0] : `${empty.slice(0, -1).join(', ')} and ${empty.at(-1)}`}.`
}

/** Why the click cannot go, one reason at a time, as the person or the Assistant reads it; null when nothing is against it. */
export function scheduleRefusal(candidate: ScheduleCandidate, project: AcceptProject | undefined, { accepts, ruleChanged }: ScheduleClick): string | null {
  const place = accepts ? projectRefusal(project) : null
  if (place !== null) return place
  const empty = emptyFields(candidate)
  if (empty !== null) return empty
  const { next, limits } = candidate
  if (next !== null && !next.ok) return next.error
  if (limits === null) return NOT_A_SHARE
  return (accepts || ruleChanged) && next !== null && next.dates.length === 0 ? NO_DATES_LEFT : null
}
