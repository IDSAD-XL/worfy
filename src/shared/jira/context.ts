// «What the agents will get» of a Jira epic (worfy-jira ticket 03; `.scratch/worfy-jira/spec.md`): what the Reader is given,
// what worfy could not read and why, and the reads that go on. Names and numbers alone: no description, comment or page is
// in it. Main counts it (src/main/jira/context.ts), src/renderer/jira/ContextList.tsx draws it.
import { z } from 'zod'

/** The most comments of one issue the Reader gets: the last ones. All of them are kept. */
export const READER_COMMENTS = 20
/** The most stories one Scoping takes. Of an epic with more the person chooses. */
export const MAX_SCOPED_STORIES = 100
/**
 * The most parts the Reader takes of a long text: each is a request that costs. A text of less than so many times the length
 * of one may still make more, since an issue is cut at its texts (src/main/jira/portions.ts).
 */
export const MAX_PORTIONS = 10

const count = z.number().int().nonnegative()

export const jiraContextSchema = z.object({
  /** Issues with a description, the epic among them. */
  descriptions: count,
  comments: z.object({
    /** What the Reader gets. */
    given: count,
    /** False before Start work: Jira gave their number alone, and no link in them is known. */
    read: z.boolean(),
  }),
  /** Issues with more comments than the Reader gets of one. */
  long: z.array(z.object({ key: z.string(), given: count, total: count })),
  /** The pages of Confluence that were read. */
  pages: z.array(z.object({ title: z.string() })),
  /** The team's own text fields, as Jira calls them; `issues`: how many have a text in it. */
  fields: z.array(z.object({ id: z.string(), name: z.string(), issues: count, on: z.boolean() })),
  /** What worfy did not read, and why. */
  unread: z.array(z.object({ what: z.string(), why: z.string() })),
  /** Of a text too long for one request: about how many the Reader takes, one per part. Counted before Masking, which changes the length. */
  parts: count.optional(),
})
export type JiraContext = z.output<typeof jiraContextSchema>

/** «Read 20 of 64 comments, 44 older not read». */
export const commentsLine = (given: number, total: number): string => `Read ${given} of ${total} comments, ${total - given} older not read`

/** A read of an epic that goes on in main, whichever window began it. */
export const jiraReadingSchema = z.object({
  /** The id and the key of the epic. */
  id: z.string(),
  key: z.string(),
  what: z.enum(['issues', 'pages']),
  /** The one that is read now, from 1; 0 of 0 while worfy does not know yet how many there are. */
  at: count,
  total: count,
})
export type JiraReading = z.output<typeof jiraReadingSchema>
