// When Jira may be asked (worfy-jira ticket 04; the table of failures in `.scratch/worfy-jira/spec.md`): one line of calls per
// Integration, whichever Project or epic they are for, and the pause a failure starts. Nothing here sleeps or asks
// Jira: a call that comes during a pause is refused at once, and the watch of ticket 06 asks `due` when to come again.
//
// The pause is kept in `<Project data folder>/jira/watch.json`, so a restart does not forget it: its cause, the tool, the
// names of worfy's own form and times, no text of the team and none of an answer.
//
// - Jira asked to wait: nobody calls it before the time, whichever Project of the Integration was told.
// - Any other pause holds the scheduled reads alone. A person who presses a button may have put right what was wrong, and
//   only a call can tell.
// - An unknown form of the group Open epics, or of the team's own fields, starts no pause, and a good answer of theirs ends
//   none of that kind: the group and «Not readable» tell it themselves, and an epic is read without them.
import { join } from 'node:path'
import { z } from 'zod'
import type { Integration } from '../../shared/integrations/types'
import { JiraFailed, type JiraFailure, type JiraForm, type JiraReadTool, JIRA_READ_TOOLS } from './client'
import { JIRA_DIR, readVersioned, writeVersioned } from './store'

const MINUTE_MS = 60_000

/** Every number of the pace. Nobody knows the limit of the server, and it is not to be found by load: these are a start. */
export const JIRA_PACE = Object.freeze({
  /** Between two scheduled reads while all is well. */
  everyMs: 10 * MINUTE_MS,
  /** Jira does not answer: the first wait, twice as long after each failure, up to the most. */
  retryMs: 10 * MINUTE_MS,
  retryMostMs: 60 * MINUTE_MS,
  /** Jira asked to wait and did not say how long. */
  limitMs: 15 * MINUTE_MS,
  /** The shortest wait and the longest one worfy believes: a wrong header must neither let it ask at once nor close Jira for good. */
  limitLeastMs: MINUTE_MS,
  limitMostMs: 24 * 60 * MINUTE_MS,
  /** How long worfy waits for the list of tools, which tells whether a refused one was closed. */
  toolsMs: 5_000,
})

const pauseSchema = z.object({
  cause: z.enum(['unreachable', 'sign-in', 'closed', 'limit', 'unknown-form']),
  integrationId: z.string(),
  since: z.iso.datetime(),
  /** When Jira may be asked again; null — not before a person does it. */
  until: z.iso.datetime().nullable(),
  /** Scheduled reads that failed in a row. */
  tries: z.number().int().positive(),
  /** The call that failed. */
  tool: z.enum(JIRA_READ_TOOLS),
  fields: z.array(z.string()),
  /** The sign-in that was refused: a new one ends the pause of `sign-in` and of `closed`. */
  signIn: z.string().nullable(),
})
export type JiraPause = z.output<typeof pauseSchema>

const watchSchema = z.looseObject({ version: z.literal(1), pause: pauseSchema.optional() })

/** The Integration a call goes through, and the Project it is for. */
export interface JiraPlace {
  dataDir: string
  integration: Pick<Integration, 'id' | 'signIn'>
  /** Whether the Project is still the one of the list: nothing is written into the folder of another. */
  listed: () => boolean
}

/** The failure a pause stands for. */
export function pausedFailure({ cause, tool, fields, until }: JiraPause): JiraFailure {
  if (cause === 'closed') return { kind: cause, tool }
  if (cause === 'unknown-form') return { kind: cause, tool, fields }
  if (cause === 'limit') return { kind: cause, ...(until === null ? {} : { until }) }
  return { kind: cause }
}

export class JiraPace {
  /** The end of the line of each Integration. */
  private readonly lines = new Map<string, Promise<unknown>>()
  /**
   * The wait Jira asked an Integration for: it holds for every Project of it.
   * shortcut: after a restart only the Projects that met the wait know of it, revisit when a Project's first call after a
   * restart is seen to meet the same wait often.
   */
  private readonly limits = new Map<string, JiraPause>()
  /** The epics being read now by their key, of each Integration. */
  private readonly asked = new Map<string, Set<Promise<unknown>>>()

  constructor(private readonly now: () => Date) {}

  /** Runs `work` once everything of Integration `id` that came before it is over. */
  async inLine<T>(id: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.lines.get(id) ?? Promise.resolve()).then(work)
    const end = mine.then(
      () => undefined,
      () => undefined,
    )
    this.lines.set(id, end)
    try {
      return await mine
    } finally {
      if (this.lines.get(id) === end) this.lines.delete(id)
    }
  }

  /** Runs `work`, a read of several calls the person asked for: a call that goes `aside` waits until it is over. */
  async ahead<T>(id: string, work: () => Promise<T>): Promise<T> {
    const asked = this.asked.get(id) ?? new Set()
    this.asked.set(id, asked)
    const mine = work()
    asked.add(mine)
    try {
      return await mine
    } finally {
      asked.delete(mine)
    }
  }

  /** Ends when no such read of Integration `id` runs: the list of open epics asks before each of its calls (worfy-jira ticket 17). */
  async aside(id: string): Promise<void> {
    for (;;) {
      const [asked] = this.asked.get(id) ?? []
      if (asked === undefined) return
      await asked.catch(() => undefined)
    }
  }

  /** One call of `tool` with the reading of its answer, in line; a pause refuses it, and its end starts one or ends it. */
  turn<T>(place: JiraPlace, tool: JiraReadTool, read: () => Promise<T>, by: 'person' | 'schedule' = 'person', form?: JiraForm): Promise<T> {
    return this.inLine(place.integration.id, async () => {
      const pause = this.pause(place)
      if (pause !== undefined && (by === 'schedule' || pause.cause === 'limit')) {
        // Told to another Project of the Integration: this one remembers it over a restart too.
        if (pause.cause === 'limit') this.keep(place, pause)
        throw new JiraFailed(pausedFailure(pause))
      }
      try {
        const answer = await read()
        this.answered(place, tool, form)
        return answer
      } catch (error) {
        throw error instanceof JiraFailed ? new JiraFailed(this.failed(place, tool, error.failure, form)) : error
      }
    })
  }

  /** The pause that holds now; undefined when Jira may be asked. */
  pause(place: JiraPlace): JiraPause | undefined {
    const pause = this.kept(place)
    if (pause === undefined || pause.until === null) return pause
    return Date.parse(pause.until) > this.now().getTime() ? pause : undefined
  }

  /** When the next scheduled read may go, the last good one being `last`; null — not before a person did something. */
  due(place: JiraPlace, last: Date): Date | null {
    if (this.kept(place) === undefined) return new Date(last.getTime() + JIRA_PACE.everyMs)
    const pause = this.pause(place)
    if (pause === undefined) return this.now()
    return pause.until === null ? null : new Date(pause.until)
  }

  /** The pause as it is remembered, its time over or not. */
  private kept(place: JiraPlace): JiraPause | undefined {
    const { id, signIn } = place.integration
    const now = this.now().getTime()
    const limit = this.limits.get(id)
    if (limit !== undefined && Date.parse(limit.since) <= now && Date.parse(limit.until ?? '') > now) return limit
    this.limits.delete(id)
    const pause = this.watch(place)?.pause
    // One that begins later than now: the clock was set back, and its times say nothing any more.
    if (pause === undefined || pause.integrationId !== id || Date.parse(pause.since) > now) return undefined
    // Another account may be let where the one before was not.
    const signedInAgain = (pause.cause === 'sign-in' || pause.cause === 'closed') && signIn !== null && signIn.at !== pause.signIn
    return signedInAgain ? undefined : pause
  }

  /** Jira answered `tool`. A tool that was closed, or answered in an unknown form, is well again only by its own answer. */
  private answered(place: JiraPlace, tool: JiraReadTool | null, form?: JiraForm): void {
    const pause = this.kept(place)
    if (pause === undefined || ((pause.cause === 'closed' || pause.cause === 'unknown-form') && pause.tool !== tool)) return
    if (pause.cause === 'unknown-form' && form !== undefined) return
    this.limits.delete(place.integration.id)
    this.keep(place, undefined)
  }

  /** The failure as the view tells it, once its pause is kept. */
  failed(place: JiraPlace, tool: JiraReadTool, failure: JiraFailure, form?: JiraForm): JiraFailure {
    if (failure.kind === 'off') return failure
    if (failure.kind === 'not-found' || failure.kind === 'refused' || (failure.kind === 'unknown-form' && form !== undefined)) {
      this.answered(place, null)
      return failure
    }
    const known = this.kept(place)
    // Pressed again before its time: a person's tries do not make the scheduled ones rarer.
    if (failure.kind === 'unreachable' && known?.cause === 'unreachable' && this.pause(place) !== undefined) return failure
    const now = this.now()
    const tries = failure.kind === 'unreachable' && known?.cause === 'unreachable' ? known.tries + 1 : 1
    const waitMs =
      failure.kind === 'unreachable'
        ? Math.min(JIRA_PACE.retryMs * 2 ** (tries - 1), JIRA_PACE.retryMostMs)
        : failure.kind === 'limit'
          ? Math.min(Math.max(failure.waitMs ?? JIRA_PACE.limitMs, JIRA_PACE.limitLeastMs), JIRA_PACE.limitMostMs)
          : null
    const pause: JiraPause = {
      cause: failure.kind,
      integrationId: place.integration.id,
      since: now.toISOString(),
      until: waitMs === null ? null : new Date(now.getTime() + waitMs).toISOString(),
      tries,
      tool,
      fields: failure.kind === 'unknown-form' ? failure.fields : [],
      signIn: place.integration.signIn?.at ?? null,
    }
    if (failure.kind === 'limit') this.limits.set(place.integration.id, pause)
    this.keep(place, pause)
    return pausedFailure(pause)
  }

  // ── watch.json ──────────────────────────────────────────────────────────────

  private file(place: JiraPlace): string {
    return join(place.dataDir, JIRA_DIR, 'watch.json')
  }

  /** The file; undefined when there is none, or this worfy cannot read it: then nothing is remembered. */
  private watch(place: JiraPlace): z.output<typeof watchSchema> | undefined {
    try {
      return readVersioned(this.file(place), watchSchema)
    } catch {
      return undefined
    }
  }

  /** Remembers `pause` in place of the one before; what a later worfy keeps beside it stays. A failure to write hides no failure of Jira. */
  private keep(place: JiraPlace, pause: JiraPause | undefined): void {
    if (!place.listed()) return
    try {
      writeVersioned(this.file(place), watchSchema, { ...this.watch(place), version: 1, pause })
    } catch (error) {
      console.warn(`[jira] the pause was not kept: ${error instanceof Error ? error.name : 'an error'}`)
    }
  }
}
