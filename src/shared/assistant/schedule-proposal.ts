// What the Assistant proposes about Schedules (worfy-schedules ticket 09; the spec's section «Assistant»; owner's
// decisions Q3, Q7 and Q9 of the grilling): a card of a new Schedule, and a card «before → after» of a change of one —
// its fields, or Pause, Resume or Delete. The Assistant writes them with `schedule_propose` and `schedule_change_propose`
// of `worfy-app` (src/main/mcp/app-server.ts); main checks the fields, keeps them in a proposal
// (src/shared/assistant/proposals.ts) and changes no Schedule. Only the person's click on the card does — Accept, or
// Delete with the same question as the Schedules view — through the same channels as the editor
// (src/shared/ipc/schedules.ts). No tool of the Assistant creates, changes or deletes a Schedule (ADR-0114, boundary 3,
// and its Amendment of worfy-schedules ticket 01).
import { z } from 'zod'
import { describeRule } from '../schedules/recurrence'
import { pauseReasonText, scheduleFieldsSchema, scheduleIdSchema, type ScheduleFields, type Schedule, type ScheduleState } from '../schedules/schedule'
import { vendorLabel } from '../vendors/vendor'
import type { ChangeRow } from './settings-change'

/** What a card of a change proposes: other fields, or a Pause, a Resume or a Delete the person still has to click. */
export const SCHEDULE_CHANGE_ACTIONS = ['edit', 'pause', 'resume', 'delete'] as const
export type ScheduleChangeAction = (typeof SCHEDULE_CHANGE_ACTIONS)[number]

/** The fields a change may name: every field the person fills in; the alias follows the model (fieldsAfter). */
export const scheduleChangeFieldsSchema = scheduleFieldsSchema.omit({ modelAlias: true }).partial()
export type ScheduleChangeFields = z.output<typeof scheduleChangeFieldsSchema>

export const scheduleProposalSchema = z.discriminatedUnion('kind', [
  /** A new Schedule: the fields as main checked them; the card shows them and the person may change them before Accept. */
  z.object({ kind: z.literal('new'), fields: scheduleFieldsSchema }),
  /** A change of the Schedule `scheduleId`: with `edit`, the fields that change. */
  z.object({ kind: z.literal('change'), scheduleId: scheduleIdSchema, action: z.enum(SCHEDULE_CHANGE_ACTIONS), fields: scheduleChangeFieldsSchema.optional() }),
])
export type ScheduleProposal = z.output<typeof scheduleProposalSchema>
export type ScheduleChangeProposal = Extract<ScheduleProposal, { kind: 'change' }>

/** The four fields consent is given to (Q3; Q4 of the spec): a change of any of them needs a new Accept. */
export const CONSENT_FIELDS = ['prompt', 'projectId', 'vendor', 'model'] as const
export type ConsentField = (typeof CONSENT_FIELDS)[number]

const CONSENT_WORDS: Readonly<Record<ConsentField, string>> = { prompt: 'prompt', projectId: 'Project', vendor: 'Vendor', model: 'model' }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The fields of `change` that differ from the Schedule's: a field named with the value it has is no change. */
export function changedFields(before: ScheduleFields, change: ScheduleChangeFields): ScheduleChangeFields {
  return Object.fromEntries(Object.entries(change).filter(([key, value]) => value !== undefined && !same(value, before[key as keyof ScheduleFields]))) as ScheduleChangeFields
}

/** The consented fields the change makes different, in the order of CONSENT_FIELDS. */
export function consentChanges(before: ScheduleFields, change: ScheduleChangeFields): ConsentField[] {
  const changed = changedFields(before, change)
  return CONSENT_FIELDS.filter((field) => field in changed)
}

/** «Changing the model needs a new Accept», naming each consented field the change makes different; null for none. */
export function needsAcceptLine(fields: readonly ConsentField[]): string | null {
  if (fields.length === 0) return null
  const words = fields.map((field) => `the ${CONSENT_WORDS[field]}`)
  const named = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
  return `Changing ${named} needs a new Accept`
}

/** The Schedule's fields once the change is applied: the alias the person picked leads to the model only while it stays. */
export function fieldsAfter(before: ScheduleFields, change: ScheduleChangeFields): ScheduleFields {
  const changed = changedFields(before, change)
  // Only the fields: `before` may be a whole Schedule as the window reads it.
  const { name, projectId, vendor, model, prompt, rule, limits } = { ...before, ...changed }
  return { name, projectId, vendor, model, modelAlias: changed.model === undefined ? before.modelAlias : null, prompt, rule, limits }
}

/** The Limits threshold in words, as the editor names it. */
export function limitsWords(limits: ScheduleFields['limits']): string {
  if (limits === 'global') return 'Global threshold'
  return `5-hour window ${limits.fiveHour} %, ${limits.week === null ? 'no weekly threshold' : `week ${limits.week} %`}`
}

/** What the card reads a Schedule as: its fields, its state and why it is paused. */
export type ScheduleNow = ScheduleFields & { state: ScheduleState; paused: Schedule['paused'] }

const stateWords = ({ state, paused }: Pick<ScheduleNow, 'state' | 'paused'>): string => (state === 'Paused' && paused !== null ? `Paused ${pauseReasonText(paused)}` : state)

/**
 * The rows of a card «before → after» (the shape of the settings' card, settings-change.ts): each field the change makes
 * different, as it is and as it would be; for Pause, Resume and Delete the state. `projectName` names a Project by its id.
 */
export function scheduleChangeRows(before: ScheduleNow, proposal: Pick<ScheduleChangeProposal, 'action' | 'fields'>, projectName: (id: string) => string): ChangeRow[] {
  switch (proposal.action) {
    case 'pause':
      return [{ label: 'State', before: stateWords(before), after: 'Paused by you' }]
    case 'resume':
      return [{ label: 'State', before: stateWords(before), after: 'Active' }]
    case 'delete':
      return [{ label: 'Schedule', before: stateWords(before), after: 'Deleted: its history goes too; worktrees and branches stay' }]
    case 'edit': {
      const changed = changedFields(before, proposal.fields ?? {})
      const rows: ChangeRow[] = []
      const row = (label: string, was: string, will: string | undefined): void => {
        if (will !== undefined) rows.push({ label, before: was, after: will })
      }
      row('Name', before.name, changed.name)
      row('Project', projectName(before.projectId), changed.projectId === undefined ? undefined : projectName(changed.projectId))
      row('Vendor', vendorLabel(before.vendor), changed.vendor === undefined ? undefined : vendorLabel(changed.vendor))
      row('Model', before.model, changed.model)
      row('Prompt', before.prompt, changed.prompt)
      row('When', describeRule(before.rule), changed.rule === undefined ? undefined : describeRule(changed.rule))
      row('Limits', limitsWords(before.limits), changed.limits === undefined ? undefined : limitsWords(changed.limits))
      return rows
    }
  }
}
