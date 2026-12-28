// What Triage says of a Jira epic and what the view shows of it (worfy-jira ticket 15; `.scratch/worfy-jira/spec.md`), with
// what Research found (./scoping.ts). The texts are the models' words and quotes of the team's text, after Masking
// (src/main/jira/masking.ts): placeholders stay.
import { z } from 'zod'
import { decisionsSchema } from './plan-state'
import { researchSchema } from './scoping'
import { jiraIdSchema, jiraKeySchema } from './types'

/** What Triage may advise. It is an advice: no button depends on it. */
export const TRIAGE_ADVICE = ['Research', 'Plan it now', 'Ask the team', 'Not now'] as const

/** The class of a whole epic, by the number of Tickets its work is cut into. The class of one story is another one, by lines. */
export const EPIC_CLASSES = ['S', 'M', 'L', 'XL'] as const
export type EpicClass = (typeof EPIC_CLASSES)[number]

/** The Tickets of each class, as in the trials (docs/research/2026-12-23-jira-sync/). The model is told them and names the class alone. */
export const TICKETS_OF_CLASS: Readonly<Record<EpicClass, string>> = { S: '1 to 3', M: '4 to 7', L: '8 to 14', XL: '15 or more' }

/** The most questions Triage itself asks; those of CHECKS come besides. */
export const MAX_TRIAGE_QUESTIONS = 3

const text = z.string().trim().min(1)

/** A question to the person. `story`: the key it is about; null for the whole epic, or when the model named an unknown one. */
const question = z.object({
  story: jiraKeySchema.nullable(),
  text,
  why: z.string(),
  /** Made of a fact the Reader flagged, in the Reader's words; absent for a question of the model that read the code. */
  flagged: z.literal(true).optional(),
})
export type TriageQuestion = z.output<typeof question>

/** Words of the team, as they stand in Jira but for Masking. */
const quote = z.object({ story: jiraKeySchema.nullable(), quote: text })
/** `quote`: empty when the model named such a text and did not quote it. */
export const suspiciousSchema = quote.extend({ quote: z.string(), why: z.string() })
export type SuspiciousText = z.output<typeof suspiciousSchema>

/** What Triage found out, as `scoping.json` keeps it and the view draws it. */
export const triageSchema = z.object({
  advice: z.enum(TRIAGE_ADVICE),
  why: text,
  /**
   * Shown nowhere, and Research does not get it: over the eight public epics the class was right in 4 answers of 16
   * (evals-history/jira-scoping/epics.json). Absent when no model was asked: the epic says nothing, so there is nothing to
   * research either.
   */
  size: z.enum(EPIC_CLASSES).optional(),
  questions: z.array(question),
  /** Stories that are in the code already. */
  already: z.array(z.object({ story: jiraKeySchema, how: z.enum(['fully', 'partly']), where: z.string() })),
})
export type Triage = z.output<typeof triageSchema>

/** How the text of the epic goes to the model, by the Masking settings of the Project now. */
const goesSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('masked') }),
  /** Masking is off. */
  z.object({ kind: z.literal('off') }),
  /** «Detect only»: found, and not replaced. */
  z.object({ kind: z.literal('detect') }),
  /** Nothing goes: the settings, or the own words they hide, cannot be read. */
  z.object({ kind: z.literal('nothing'), reason: text }),
])
export type TextGoes = z.output<typeof goesSchema>

/** The run is a Research (worfy-jira ticket 05); absent for a Triage. An epic has one run at a time. */
const research = z.literal(true).optional()
/** A Research made again (ticket 09): the last one stays on the screen meanwhile. */
const again = z.literal(true).optional()

const runSchema = z.discriminatedUnion('kind', [
  /** `activity`: what the model does now; null before it did anything. `part`: of a long epic, the part the Reader reads. */
  z.object({ kind: z.literal('running'), step: z.enum(['start', 'reader', 'triage', 'research']), research, again, activity: z.string().nullable(), part: z.object({ at: z.number().int(), of: z.number().int() }).optional() }),
  /** The Reader found a text that reads like an instruction to an agent: nothing goes on until the person decides. */
  z.object({ kind: z.literal('waiting'), research, again, suspicious: z.array(suspiciousSchema).min(1) }),
  /** `read`: the parts of the text the Reader answered about before the failure; the next run does not send them again. */
  z.object({ kind: z.literal('failed'), research, again, message: text, read: z.object({ parts: z.number().int(), of: z.number().int() }).optional() }),
])

/** All the Triage part of the view shows of one Jira epic. */
export const triageViewSchema = z.object({
  goes: goesSchema,
  /** The Triage or the Research that runs, waits or failed; null: none since worfy started, or it ended well. */
  run: runSchema.nullable(),
  /** `research`: what Research found, once it was made; then `decisions` are the person's answers, and `taken` the stories that are in an Epic already. */
  result: triageSchema
    .extend({
      quotes: z.array(quote),
      leftOut: z.array(suspiciousSchema),
      research: researchSchema.optional(),
      decisions: decisionsSchema.optional(),
      /** The file with the answers could not be read and was set aside; until the next answer. */
      answersLost: z.literal(true).optional(),
      taken: z.array(z.object({ story: jiraKeySchema, epic: text })).optional(),
    })
    .nullable(),
  /** The person's decision «Not now». */
  notNow: z.object({ at: z.iso.datetime(), reason: z.string() }).nullable(),
  /** The ids of the stories chosen for Scoping, of an epic with more than it takes (worfy-jira ticket 03). */
  chosen: z.array(jiraIdSchema).optional(),
})
export type TriageView = z.output<typeof triageViewSchema>
export type TriageRun = NonNullable<TriageView['run']>
