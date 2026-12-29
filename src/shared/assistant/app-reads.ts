// The four tools of worfy-app that read a Project of this Machine or of the other one of the pair, and what each answers
// (worfy-assistant-home ticket 06; ADR-0129). The answer of the other Machine is held to these schemas on both sides of
// the link: a text worfy did not write stands in an outside-text block alone, and what a schema does not name is dropped.
import { z } from 'zod'
import type { AppToolName } from './app-tools'

/** Text worfy did not write, given to the agent as data: where it came from and who wrote it (null: not known). */
export const outsideTextSchema = z.object({ kind: z.literal('outside-text'), source: z.string(), author: z.string().nullable(), text: z.string() })
export type OutsideText = z.output<typeof outsideTextSchema>

const commentSchema = z.object({ author: z.string().nullable(), at: z.string(), url: z.string(), body: outsideTextSchema })

/** A ticket's state, a Run's kind of event and the like are texts here: a newer worfy may have more of them. */
export const appReadAnswers = {
  workflow_read: z.object({
    projectId: z.string(),
    error: outsideTextSchema.nullable(),
    epics: z.array(z.object({ epic: z.string(), title: outsideTextSchema.nullable() })),
    tickets: z.array(
      z.object({
        epic: z.string(),
        num: z.number(),
        title: outsideTextSchema,
        state: z.string(),
        pr: z.number().nullable(),
        blockedBy: z.array(z.number()),
        blockedReason: outsideTextSchema.nullable(),
        waits: outsideTextSchema.nullable(),
      }),
    ),
  }),
  pr_threads_read: z.object({
    repo: z.string(),
    number: z.number(),
    url: z.string(),
    author: z.string().nullable(),
    title: outsideTextSchema,
    threads: z.array(z.object({ path: outsideTextSchema.nullable(), line: z.number().nullable(), resolved: z.boolean(), outdated: z.boolean(), comments: z.array(commentSchema) })),
    comments: z.array(commentSchema),
  }),
  session_tail_read: z.object({ sessionId: z.string(), lines: z.array(z.object({ at: z.string().nullable(), who: z.enum(['user', 'agent']), text: outsideTextSchema })) }),
  autopilot_runs_read: z.object({
    runs: z.array(z.object({ run: z.string(), epic: z.string(), startedAt: z.string(), events: z.array(z.object({ at: z.string(), kind: z.string(), details: outsideTextSchema.nullable() })) })),
  }),
} satisfies Partial<Record<AppToolName, z.ZodType>>

export type AppReadName = keyof typeof appReadAnswers
export type AppReadAnswer<Name extends AppReadName> = z.output<(typeof appReadAnswers)[Name]>
