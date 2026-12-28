// The items of a check of a source (worfy-assistant ticket 11; spec, the section on checking sources through claude.ai
// connectors, the output): what one call of Haiku 5.5 over a claude.ai connector answers, and main's check of its form.
// The answer is text a model wrote after reading other people's messages, so nothing in it is trusted: main takes an
// entry only in this form, from the source it asked, with a link it can open, and the Assistant's Session gets it as
// data.
import { z } from 'zod'
import type { AttentionItem, SourceMessage } from './attention'

/**
 * The most items one answer may carry. When more came, the call reports the oldest ones, the check covers its time only
 * up to the newest of them (SourceItemsCheck.full, CheckRunResult), and the next check reads the rest. Decided
 * without the owner.
 */
export const SOURCE_ITEMS_MAX = 30

const line = (max: number) => z.string().trim().min(1).max(max)

/** One message of a source, as the call reports it. */
export const sourceItemSchema = z
  .object({
    /** The source the call read: the kind of the check (`slack`, `jira`). */
    source: line(40),
    /** The message's id in its source (a Slack channel and timestamp, a Jira issue key and comment). */
    id: line(200),
    author: line(200),
    /** When it was written, ISO 8601 with its offset. */
    at: z.iso.datetime({ offset: true }),
    /** Where the user opens it: an https link. */
    url: z.url({ protocol: /^https$/u }).max(2000),
    /** What it says, short. */
    text: line(500),
    concernsUser: z.boolean(),
    urgent: z.boolean(),
    /** The name of the user's Project it is about; null when none. */
    project: line(200).nullable(),
    /** The Ticket it is about (`<epic>/<NN>`, an issue key); null when none. */
    ticket: line(200).nullable(),
  })
  .strict()
export type SourceItem = z.output<typeof sourceItemSchema>

/** The host of a message's link: the site it was written on; null for a link that cannot be read. */
export const siteOf = (message: Pick<SourceMessage, 'url'>): string | null => (URL.canParse(message.url) ? new URL(message.url).host : null)

/** The name of the Jira site of `item` to show, by its host; null when nothing asks for it here (`shown`) nor on the Machine it came from. */
export function jiraSiteOf(item: Pick<AttentionItem, 'source' | 'message'>, shown: boolean): string | null {
  if (item.source !== 'jira' || item.message === undefined) return null
  return item.message.site ?? (shown ? siteOf(item.message) : null)
}

/**
 * What a message belongs to in its source: the Jira issue on its site, the Slack thread by the time of its first message;
 * null when its link does not tell. Another message of the same topic is the change a snoozed one waits for.
 */
export function topicOf(message: Pick<SourceMessage, 'source' | 'id' | 'url' | 'ticket'>): string | null {
  const site = siteOf(message)
  if (site === null) return null
  if (message.source === 'jira') return `${site}/${message.id.split('#')[0]}`
  if (message.source !== 'slack') return null
  const url = new URL(message.url)
  const [, channel, own] = /^\/archives\/([^/]+)\/p(\d+)/u.exec(url.pathname) ?? []
  if (channel === undefined || own === undefined) return null
  // A reply's link names its thread as `1764072000.000100`, the first message's own link as `p1764072000000100`.
  return `${site}/${channel}/${url.searchParams.get('thread_ts')?.replace('.', '') ?? own}`
}

/** The answer the call is asked for: its items, none when nothing came. */
export const sourceAnswerSchema = z.object({ items: z.array(sourceItemSchema).max(SOURCE_ITEMS_MAX) }).strict()

/** The answer's shape as Claude Code's structured output takes it (SDK option `outputFormat`). */
export function sourceAnswerJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(sourceAnswerSchema, { io: 'input' }) as Record<string, unknown>
}

/** What main takes from an answer: the items that passed, and why each other entry did not. */
export interface SourceItemsCheck {
  /** Oldest first; at most SOURCE_ITEMS_MAX. */
  items: SourceItem[]
  /** One line per entry refused: its number from 1 and the fields that failed; never the entry's text. */
  refused: string[]
  /**
   * The answer reached SOURCE_ITEMS_MAX entries: more may have come than it carried, so it covers its time only up to
   * its newest item taken.
   */
  full: boolean
}

const envelopeSchema = z.object({ items: z.array(z.unknown()) }).strict()

/** The fields of an entry that failed, by their path: the reason without the text a source wrote. */
const fieldsOf = (error: z.ZodError): string => [...new Set(error.issues.map((issue) => (issue.path.length > 0 ? issue.path.join('.') : issue.code)))].join(', ')

/**
 * Checks the form of an answer of the check of `source`. An answer outside the envelope gives null: no item of it is
 * taken. Inside, each entry is checked alone, and one from another source is refused: a message cannot speak for a
 * source it was not read from. Of the entries that pass, the SOURCE_ITEMS_MAX oldest are taken, oldest first: an
 * answer past the cap the schema sets leaves its newer messages to the next check, not lost. `ofSite` says whether an
 * entry is of the one site the call was for (worfy-polish 564): any other is refused too.
 */
export function sourceItemsOf(answer: unknown, source: string, ofSite: (item: SourceItem) => boolean = () => true): SourceItemsCheck | null {
  const envelope = envelopeSchema.safeParse(answer)
  if (!envelope.success) return null
  const passed: SourceItem[] = []
  const refused: string[] = []
  envelope.data.items.forEach((entry, index) => {
    const number = index + 1
    const item = sourceItemSchema.safeParse(entry)
    if (!item.success) return void refused.push(`item ${number} fails the form: ${fieldsOf(item.error)}`)
    if (item.data.source !== source) return void refused.push(`item ${number} names another source than ${source}`)
    if (!ofSite(item.data)) return void refused.push(`item ${number} links to another site than the one asked`)
    passed.push(item.data)
  })
  passed.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return { items: passed.slice(0, SOURCE_ITEMS_MAX), refused, full: envelope.data.items.length >= SOURCE_ITEMS_MAX }
}
