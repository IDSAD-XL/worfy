// A check of an outside source (worfy-assistant ticket 11; spec, the section on checking sources through claude.ai
// connectors): the run the scheduler of checks starts (src/main/assistant/schedule/scheduler.ts) for one kind, over the
// recipe of its source (Slack — ticket 12, Jira — ticket 13).
//
// One run: the user's claude.ai connector of the source, found in the list of MCP servers Claude Code gives
// (listConnectors, no model call); one call of Haiku 5.5 with its read tools only (askConnector, on Claude Code); the
// answer's form checked here (src/shared/assistant/source-items.ts); each item into the attention core as an event of
// its source, with its author, link and the rest as data (seam A); the call into the usage ledger
// (src/main/assistant/budget/ledger.ts) whenever it reached the model. What fails the form becomes no item and is
// written to the journal — main's log until the Assistant's journal (ticket 08) exists — by its fields, never by the
// text a source wrote. The Assistant's Session still sees only the tools of `worfy-app`: the items reach it as data.
//
// A run that could not read its source — no connector, one waiting for a sign-in in claude.ai, a call refused or
// without an answer, an answer outside the form, an answer whose every entry fails the form (ticket 22) — throws, so
// the scheduler keeps `since` at the last success and the next run covers the same time again; after several such
// runs in a row the scheduler waits longer between them. The reason it throws (CheckFailure) is kept with the mark of
// the check and shown in Settings (worfy-polish ticket 189): it holds nothing a source wrote and names no connector but
// the source's own. An error thrown on the way — listing the connectors, starting Claude Code, reading its context,
// recording the items — is told by its stage and its kind (worfy-polish ticket 366); its text goes to the console. An answer with no entries at all is a success: nothing new. An answer at its cap (SOURCE_ITEMS_MAX) covers the time only up to its newest
// item, and the run says so (CheckRunResult), so the next run asks from there. Each run asks for a little more than the
// time since the last one (ConnectorRecipe.overlapMs), and the attention core drops what it took before, so a run at its cap
// adds that overlap to how far it covered: else the next one would read the same entries again (worfy-polish 533). A usage ledger that cannot be written
// costs a log line, not the items of a paid answer.
import type { AttentionEvent } from '../../../shared/assistant/attention'
import type { SourceCheckKind } from '../../../shared/assistant/schedule/settings'
import { SOURCE_ITEMS_MAX, sourceAnswerJsonSchema, sourceItemsOf, type SourceItem } from '../../../shared/assistant/source-items'
import { ConnectorStepError, readToolsOf, statusText, type Connector, type ConnectorCallEnd, type ConnectorCallSpec } from '../../vendors/claude/connector-check'
import type { AssistantUsageLedger } from '../budget/ledger'
import type { AttentionCore } from '../core/attention-core'
import { errorKind } from '../schedule/error-kind'
import { CheckFailure, type CheckRun, type CheckRunResult } from '../schedule/scheduler'

/** How far back the first check of a kind reads, when no run has succeeded yet: a day. Decided without the owner. */
export const FIRST_CHECK_LOOKBACK_MS = 24 * 60 * 60_000

/** What the person can do about a connector that is not connected. */
const CONNECT_IT = 'connect it in claude.ai → Settings → Connectors'

/** What a source's check asks its call (tickets 12 and 13 write one per source). */
export interface ConnectorRecipe {
  kind: SourceCheckKind
  /** Whether the claude.ai connector named `name` (`claude.ai Slack`) is this source's. */
  isConnector(name: string): boolean
  /** The connector's read tools the call may use; a tool the connector marks as writing is left out anyway. */
  readTools: readonly string[]
  /**
   * How much earlier than `since` the task reaches, in ms: a source may show a message some time after it was written, and
   * the clock of this computer may be ahead of the source's. A message read twice is one item.
   */
  overlapMs: number
  /** What to look for since `since` (ms since the epoch) less overlapMs: the first part of the call's message. */
  task(input: { since: number; now: number }): string
  /**
   * Whether an item that passed the form reaches the attention core; every item when absent. An item left out still
   * counts as read: the time the answer covers does not change (ticket 12: Slack shows only what concerns the user).
   */
  keeps?(item: SourceItem): boolean
}

export interface SourceCheckDeps {
  /** The user's claude.ai connectors, without a model call, once the one `wanted` names is there or the time to wait is over. */
  listConnectors(wanted: (name: string) => boolean): Promise<Connector[]>
  /** One call over a connector with the message `text`. */
  ask(spec: ConnectorCallSpec, text: string): Promise<ConnectorCallEnd>
  core: Pick<AttentionCore, 'ingest' | 'rewrite'>
  ledger: Pick<AssistantUsageLedger, 'noteCall'>
  /** The Projects of this Machine: their names go into the message, and an item's Project name finds its id. */
  projects(): readonly { id: string; name: string }[]
  /** The journal of the checks. */
  log(line: string): void
}

/** The message of one call: the recipe's task, the cap of the answer, then the user's Projects by name. */
function messageOf(recipe: ConnectorRecipe, since: number, now: number, projects: readonly { name: string }[]): string {
  const names = projects.map((project) => project.name)
  return [
    recipe.task({ since, now }),
    `Report at most ${SOURCE_ITEMS_MAX} messages: when more came, report the ${SOURCE_ITEMS_MAX} oldest; the next check reads the rest.`,
    names.length === 0 ? 'The user has no Projects.' : `The user's Projects: ${names.join(', ')}.`,
  ].join('\n\n')
}

/** The event of the attention core an item of the check of `kind` is: a message of its source, in the scope of the Project it names. */
export function sourceEventOf(item: SourceItem, kind: SourceCheckKind, projects: readonly { id: string; name: string }[]): AttentionEvent {
  const named = item.project?.toLowerCase()
  const project = named === undefined ? undefined : projects.find((each) => each.name.toLowerCase() === named)
  const key = `${kind}:${item.id}`
  return {
    source: kind,
    id: key,
    // A message is written once: its time is its revision, however the call words its text and writes that time.
    revision: new Date(item.at).toISOString(),
    projectId: project?.id ?? null,
    subject: { kind: 'message', id: key, label: item.author },
    kind: item.urgent ? 'urgent-message' : 'message',
    text: item.text,
    at: Date.parse(item.at),
    message: { source: item.source, id: item.id, author: item.author, at: item.at, url: item.url, concernsUser: item.concernsUser, urgent: item.urgent, project: item.project, ticket: item.ticket },
  }
}

/** The run of the check of `recipe`'s source, for the scheduler of checks. */
export function sourceCheckRun(recipe: ConnectorRecipe, deps: SourceCheckDeps): CheckRun {
  const fail = (why: string, detail = ''): never => {
    deps.log(`[assistant] the ${recipe.kind} check: ${why}`)
    throw new CheckFailure(`the ${recipe.kind} check: ${why}${detail}`, why)
  }
  /** Fails the run on `error`, thrown at `stage`: the error's text goes into the message alone, which only the console gets. */
  const failAt = (stage: string, error: unknown): never => fail(`${stage} failed (${errorKind(error)})`, `: ${error instanceof Error ? error.message : String(error)}`)
  /**
   * Where the next run starts to read after an answer at its cap whose newest entry is of `newest`, when this one read from
   * `start`: at that entry, so others of its moment are read too. An answer that reached no further than `start` holds as
   * many entries of one moment as an answer may carry: the next run starts past that moment, first by a millisecond, then,
   * for a call that tells time without the fraction, by the second.
   */
  const nextStart = (newest: number, start: number): number => {
    if (newest > start) return newest
    deps.log(`[assistant] the ${recipe.kind} check: ${SOURCE_ITEMS_MAX} or more messages of one moment, ${new Date(newest).toISOString()}: the next check goes on after it, and more of that moment may be left out`)
    return newest === start ? start + 1 : (Math.floor(start / 1000) + 1) * 1000
  }
  return async ({ since, now }) => {
    const listed = await deps.listConnectors((name) => recipe.isConnector(name)).catch((error: unknown) => failAt('listing the claude.ai connectors', error))
    const connectors = listed.filter((each) => recipe.isConnector(each.name))
    const connector = connectors.find((each) => each.status === 'connected') ?? connectors.find((each) => each.status !== 'disabled') ?? connectors[0]
    // Another of the source that waits for its sign-in fails the check too: it may be the one read until now, and reading
    // only the other would move `since` past its changes. One the person turned off is not missed.
    const off = connectors.find((each) => each !== connector && each.status !== 'connected' && each.status !== 'disabled')
    // No connector, or no network yet, as after the Mac woke: Claude Code lists the same.
    if (connector === undefined) return fail(`Claude Code listed no claude.ai connector for it: check the network, or ${CONNECT_IT}`)
    if (connector.status !== 'connected') return fail(`its connector ${connectors.length > 1 ? `${connector.name} ` : ''}is ${statusText(connector.status)}: ${CONNECT_IT}`)
    if (off !== undefined) return fail(`its connector ${off.name} is ${statusText(off.status)}: ${CONNECT_IT}, or remove it there`)
    const readTools = readToolsOf(connector, recipe.readTools)
    if (readTools.length === 0) return fail('its connector has no read tool the recipe names')
    const projects = deps.projects()
    const others = listed.filter((each) => each !== connector).map((each) => each.name)
    // A last success after now is of a clock that was ahead: by how much nobody knows, so the run looks back a day too.
    const from = since !== null && since <= now ? since : now - FIRST_CHECK_LOOKBACK_MS
    const end = await deps
      .ask({ connector, others, readTools, outputSchema: sourceAnswerJsonSchema() }, messageOf(recipe, from, now, projects))
      .catch((error: unknown) => (error instanceof ConnectorStepError ? failAt(error.step, error.cause) : failAt('the call', error)))
    if (end.kind === 'refused') return fail(`the call was refused before the model: ${end.reason}`)
    try {
      deps.ledger.noteCall({ kind: 'source-check', source: recipe.kind, wakeId: null, model: end.model, usage: end.usage, costUsd: end.costUsd })
    } catch (error) {
      // The answer is paid for already: losing its items to a full disk would cost a second call.
      deps.log(`[assistant] the ${recipe.kind} check: the usage ledger could not note the call: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (end.kind === 'no-answer') return fail(`the call gave no answer (${end.detail})`)
    const check = sourceItemsOf(end.structured, recipe.kind)
    if (check === null) return fail('the answer is not in the form of items')
    for (const refused of check.refused) deps.log(`[assistant] the ${recipe.kind} check: ${refused}`)
    // Entries came and none passed: taking it as a success would move `since` past messages that never became items.
    if (check.items.length === 0 && check.refused.length > 0) return fail(`every entry of the answer (${check.refused.length}) fails the form`)
    const failures: unknown[] = []
    const record = (take: () => void): void => {
      try {
        take()
      } catch (error) {
        failures.push(error)
      }
    }
    // One item that cannot be recorded does not cost the others of a paid answer; the run fails, so `since` stays.
    for (const item of check.items) if (recipe.keeps?.(item) ?? true) record(() => deps.core.ingest(sourceEventOf(item, recipe.kind, projects)))
    // What an earlier run could not write is written before `since` moves past it, also when this answer lacks it.
    if (failures.length === 0) record(() => deps.core.rewrite(recipe.kind))
    if (failures.length > 0) return failAt('recording the items', failures[0])
    if (!check.full) return undefined
    // At its cap the answer covers the time only up to its newest item: the next check asks from there.
    const newest = check.items.at(-1)
    // Unreachable since the check above (a full answer has entries); kept for the type.
    if (newest === undefined) return fail('the answer is full of entries that fail the form')
    return { coveredUntil: nextStart(Date.parse(newest.at), from - recipe.overlapMs) + recipe.overlapMs } satisfies CheckRunResult
  }
}
