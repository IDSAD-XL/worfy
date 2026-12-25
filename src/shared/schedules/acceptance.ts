// Whether a Schedule can be accepted, and if not, why (worfy-polish ticket 341): the one check behind the Accept and the
// Save of the editor (src/renderer/schedules/schedule-form.ts), the Accept of the Assistant's cards
// (src/renderer/assistant/ScheduleProposalCard.tsx) and the Assistant's tools that propose one
// (src/main/mcp/app-server.ts). What a Project needs for a Schedule is projectRefusal alone, over main's look at its folder
// (schedulePlace, src/main/schedules/repositories.ts; worfy-polish ticket 343): the look a run takes at its start.
// codexSkillsLine is no refusal: it tells of a Schedule on Codex whose prompt names a skill Codex does not get
// (worfy-polish ticket 369). Nor is codexToolsLine: it says what every run on Codex may do (worfy-polish ticket 430).
import type { ScheduleFields } from './schedule'

/**
 * Where a run of a Project would work: `repositories` — by their places in the Project folder, `apps/web`, when the folder
 * is no repository itself; empty: the folder is the one repository. Or why no run can work there. `skills`: the names of
 * the Project's private skills a run on Claude Code gets (src/main/schedules/skills.ts); absent: none.
 */
export type SchedulePlace = { ok: true; repositories: readonly string[]; skills?: readonly string[] | undefined } | { ok: false; error: string }

/** The name of a skill as a prompt calls it, `/human-review`. */
export const SKILL_NAME = /^[A-Za-z0-9][\w-]{0,63}$/

/** How many names of a Project's private skills are told of; a run gets the whole folder. */
export const SKILLS_MAX = 50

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

/**
 * What a Schedule on Codex is told before its Accept: its prompt calls a private skill of the Project (`/human-review`),
 * which only a run on Claude Code gets. Null when there is nothing to tell.
 */
export function codexSkillsLine({ vendor, prompt }: Pick<ScheduleFields, 'vendor' | 'prompt'>, place: SchedulePlace | null): string | null {
  if (vendor !== 'codex' || place?.ok !== true) return null
  // A name in a path (`skills/human-review/SKILL.md`) is no call.
  const called = new Set(prompt.match(/(?<![\w./-])\/[A-Za-z0-9][\w-]*(?![\w/-])/g))
  const missing = (place.skills ?? []).map((name) => `/${name}`).filter((name) => called.has(name))
  return missing.length === 0 ? null : `A run on Codex does not have ${missing.join(' and ')}: choose Claude Code to use the project's own skills.`
}

/**
 * What a Schedule on Codex says where a person accepts it: its runs have full access, and nobody is asked about a tool of an
 * MCP server; only the Integration's own switch keeps it out. Null on Claude Code.
 */
export function codexToolsLine({ vendor }: Pick<ScheduleFields, 'vendor'>): string | null {
  return vendor === 'codex' ? 'A run on Codex calls MCP tools without asking, also of integrations “Available to Autopilot”.' : null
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
