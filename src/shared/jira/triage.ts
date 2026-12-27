// What Triage says of a Jira epic and what the view shows of it (worfy-jira ticket 15; `.scratch/worfy-jira/spec.md`). The
// texts are the models' words and quotes of the team's text, after Masking (src/main/jira/masking.ts): placeholders stay.
import { z } from 'zod'
import { jiraKeySchema } from './types'

/** What Triage may advise. It is an advice: no button depends on it. */
export const TRIAGE_ADVICE = ['Research', 'Plan it now', 'Ask the team', 'Not now'] as const

/** The class of a whole epic, by the number of Tickets its work is cut into. The class of one story is another one, by lines. */
export const EPIC_CLASSES = ['S', 'M', 'L', 'XL'] as const
export type EpicClass = (typeof EPIC_CLASSES)[number]

/** The Tickets of each class, as in the trials (docs/research/2026-12-23-jira-sync/). The model names the class alone. */
export const TICKETS_OF_CLASS: Readonly<Record<EpicClass, string>> = { S: '1–3 Tickets', M: '4–7 Tickets', L: '8–14 Tickets', XL: '15 Tickets or more' }

/**
 * How often the class was right in the trial, which the row «Size» says; null: the class was not good enough, and the view
 * shows no size. The numbers are of trial 3. The measurement of Triage itself (evals-history/jira-scoping/) replaces them.
 */
export const CLASS_TRIAL: { right: number; of: number; note: string } | null = { right: 5, of: 8, note: 'after a longer read' }

/** The most questions Triage itself asks; those of CHECKS come besides. */
export const MAX_TRIAGE_QUESTIONS = 3

const text = z.string().trim().min(1)

/** A question to the person. `story`: the key it is about; null for the whole epic, or when the model named an unknown one. */
const question = z.object({ story: jiraKeySchema.nullable(), text, why: z.string() })
export type TriageQuestion = z.output<typeof question>

/** Words of the team, as they stand in Jira but for Masking. */
const quote = z.object({ story: jiraKeySchema.nullable(), quote: text })
export const suspiciousSchema = quote.extend({ why: z.string() })
export type SuspiciousText = z.output<typeof suspiciousSchema>

/** What Triage found out, as `scoping.json` keeps it and the view draws it. */
export const triageSchema = z.object({
  advice: z.enum(TRIAGE_ADVICE),
  why: text,
  size: z.enum(EPIC_CLASSES),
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

const runSchema = z.discriminatedUnion('kind', [
  /** `activity`: what the model does now; null before it did anything. */
  z.object({ kind: z.literal('running'), step: z.enum(['start', 'reader', 'triage']), activity: z.string().nullable() }),
  /** The Reader found a text that reads like an instruction to an agent: nothing goes on until the person decides. */
  z.object({ kind: z.literal('waiting'), suspicious: z.array(suspiciousSchema).min(1) }),
  z.object({ kind: z.literal('failed'), message: text }),
])

/** All the Triage part of the view shows of one Jira epic. */
export const triageViewSchema = z.object({
  goes: goesSchema,
  /** The Triage that runs, waits or failed; null: none since worfy started, or it ended well. */
  run: runSchema.nullable(),
  result: triageSchema.extend({ quotes: z.array(quote), leftOut: z.array(suspiciousSchema) }).nullable(),
  /** The person's decision «Not now». */
  notNow: z.object({ at: z.iso.datetime(), reason: z.string() }).nullable(),
})
export type TriageView = z.output<typeof triageViewSchema>
export type TriageRun = NonNullable<TriageView['run']>
