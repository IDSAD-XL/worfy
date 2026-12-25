// The prompt cache losses of one conversation (Epic worfy-limits-ledger, ticket 04): which responses wrote their
// context to the cache again, why, and what that cost; and the estimates the lines before an action show — what a
// model switch or a message after a pause re-reads, and what a new Session starts with. A pure module over the
// `UsageRecord`s a reader made (src/shared/usage/response.mjs): it counts by the rule and the weights of that module.
import { contextOf, isRewrite, pricesOf, scaleOf, type UsageRecord } from './response.mjs'

/**
 * Why a response lost the cache, in the order the causes are tried: the first that fits names the loss.
 * - `compaction` — the response came after a compaction summary (`compacted`);
 * - `model-switch` — the previous response ran on another model, and each model has a cache of its own;
 * - `limits-wait` — the conversation waited for the Limits: a refusal between the two responses, or a `limits-hit`
 *   and a `resumed` line of the Run's journal inside the pause;
 * - `idle` — the pause outlived the cache the previous responses wrote (5 minutes or 1 hour);
 * - `tools-changed` — the tools of a live worfy Session changed between the two responses (its `mcp` events);
 * - `unknown` — none of these.
 */
export const CACHE_LOSS_CAUSES = ['compaction', 'model-switch', 'limits-wait', 'idle', 'tools-changed', 'unknown'] as const
export type CacheLossCause = (typeof CACHE_LOSS_CAUSES)[number]

/** How long a cache entry lives, by the lifetime it was written with. */
export const CACHE_LIFETIME_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const
export type CacheLifetime = keyof typeof CACHE_LIFETIME_MS

/** A line of a Run's journal (src/shared/autopilot/journal.ts): only its kind and time are read. */
export interface JournalMark {
  kind: string
  /** ISO time, as the journal writes it. */
  at: string
}

/** What a transcript does not tell about a conversation, from the callers that know it. */
export interface CacheLossSources {
  /** The lines of the journal of the Run the conversation ran in; the `limits-hit` and `resumed` ones are read. */
  journal?: readonly JournalMark[]
  /** The times, ms since the epoch, the tools of a live worfy Session changed: toolsChangesOf of its `mcp` events. */
  toolsChanged?: readonly number[]
}

/** One response that wrote its context to the cache again. */
export interface CacheLoss {
  record: UsageRecord
  /** The response before it in the conversation, a Limits refusal skipped. */
  previous: UsageRecord
  cause: CacheLossCause
  /** The time between the two responses. */
  pauseMs: number
  /** The tokens the response wrote to the cache. */
  tokens: number
  /** What the write cost over reading the same tokens from a live cache, in API dollars: lossCostOf. */
  cost: number
}

/**
 * The lifetime of the cache a response wrote: an hour when it wrote to the 1-hour cache alone, else 5 minutes. A
 * response that wrote both keeps the tail of its conversation 5 minutes only, and that part goes first.
 */
export const lifetimeOf = (record: UsageRecord): CacheLifetime => (record.write1h > 0 && record.write5m === 0 ? '1h' : '5m')

/**
 * The weight a loss cost: the written tokens times the write weight less the read weight, in API dollars. A response
 * of another Vendor (a Codex record carries `vendor`) weighs nothing, as in the ledger (countsOf of ledger.ts): the
 * prices are Claude's.
 */
export function lossCostOf(record: UsageRecord & { vendor?: string }): number {
  if ((record.vendor ?? 'claude') !== 'claude') return 0
  const [, , read, write5m, write1h] = pricesOf(record.model)
  return (record.write5m * (write5m - read) + record.write1h * (write1h - read)) * scaleOf(record)
}

const wrote = (record: UsageRecord): boolean => record.write5m + record.write1h > 0

/** The responses of a conversation in time order, the Limits refusals among them. */
const inOrder = (records: Iterable<UsageRecord>): UsageRecord[] => [...records].sort((a, b) => a.ts - b.ts)

/** Whether the Run's journal has a `limits-hit` and, after it, a `resumed` line from `from` to `to`. */
function journalWait(journal: readonly JournalMark[], from: number, to: number): boolean {
  let hit = Infinity
  for (const line of journal) {
    const at = Date.parse(line.at)
    if (Number.isNaN(at) || at < from || at > to) continue
    if (line.kind === 'limits-hit') hit = Math.min(hit, at)
    else if (line.kind === 'resumed' && at >= hit) return true
  }
  return false
}

/** The conversation a response is of: its Session's own, or one Subagent's. Each has a cache of its own. */
export const conversationOf = (record: UsageRecord): string => `${record.session}\0${record.subagent ?? ''}`

/**
 * What cacheLosses needs of the time before `start` to judge the first response after it: of each conversation among
 * `records` its last response before `start`, the last one that wrote to the cache when that is another (its lifetime
 * is the cache's), and a Limits refusal after them. They belong to no total of the period.
 */
export function beforePeriod(records: Iterable<UsageRecord>, start: number): UsageRecord[] {
  const last = new Map<string, { previous: UsageRecord; writer: UsageRecord | undefined; refusal: UsageRecord | undefined }>()
  for (const record of inOrder([...records].filter((each) => each.ts < start))) {
    const key = conversationOf(record)
    const known = last.get(key)
    if (!record.limitsRefused) last.set(key, { previous: record, writer: wrote(record) ? record : known?.writer, refusal: undefined })
    else if (known !== undefined) known.refusal = record
  }
  return [...last.values()].flatMap(({ previous, writer, refusal }) => [...(writer === undefined || writer === previous ? [] : [writer]), previous, ...(refusal === undefined ? [] : [refusal])])
}

/**
 * The cache losses of one conversation — a main session or one Subagent, whose responses share a cache. A loss is a
 * response, not the first of the conversation, that wrote more than half of its context (isRewrite): over a period the
 * records before it must be among `records` (beforePeriod). A Limits
 * refusal is neither a loss nor the previous response: it only marks a Limits wait. The records may come in any
 * order; they are read by time.
 */
export function cacheLosses(records: Iterable<UsageRecord>, sources: CacheLossSources = {}): CacheLoss[] {
  const journal = sources.journal ?? []
  const toolsChanged = sources.toolsChanged ?? []
  const losses: CacheLoss[] = []
  let previous: UsageRecord | undefined
  /** The last response before this one that wrote to the cache: its lifetime is the cache's. */
  let writer: UsageRecord | undefined
  let refusedSince = false
  for (const record of inOrder(records)) {
    if (record.limitsRefused) {
      refusedSince = true
      continue
    }
    if (previous !== undefined && isRewrite(record)) {
      const pauseMs = record.ts - previous.ts
      const from = previous.ts
      const cause: CacheLossCause = record.compacted
        ? 'compaction'
        : record.model !== previous.model
          ? 'model-switch'
          : refusedSince || journalWait(journal, from, record.ts)
            ? 'limits-wait'
            : pauseMs > CACHE_LIFETIME_MS[writer === undefined ? '5m' : lifetimeOf(writer)]
              ? 'idle'
              : toolsChanged.some((at) => at >= from && at <= record.ts)
                ? 'tools-changed'
                : 'unknown'
      losses.push({ record, previous, cause, pauseMs, tokens: record.write5m + record.write1h, cost: lossCostOf(record) })
    }
    previous = record
    if (wrote(record)) writer = record
    refusedSince = false
  }
  return losses
}

/** What a message re-reads when the cache is gone, against what it reads from a live cache. */
export interface RereadEstimate {
  /** The context the message sends. */
  tokens: number
  /** The context written to the cache again, in API dollars. */
  reread: number
  /** The context read from a live cache, in API dollars. */
  cached: number
}

export interface RereadInput {
  /** The context of the conversation, in tokens (the Session's `context` event). */
  context: number
  /** The model the next message runs on: the new one for a model switch. */
  model: string
  /** The lifetime the next message writes with; 5 minutes when not known. */
  lifetime?: CacheLifetime
  fast?: boolean
  /** The model whose cache is live now; `model` when it does not change. */
  current?: string
}

/** The estimate for a line before an action that loses the cache: the context times the write weight, against the read weight. */
export function rereadEstimate({ context, model, lifetime = '5m', fast = false, current = model }: RereadInput): RereadEstimate {
  const [, , , write5m, write1h] = pricesOf(model)
  const scale = scaleOf({ fast })
  return { tokens: context, reread: context * (lifetime === '1h' ? write1h : write5m) * scale, cached: context * pricesOf(current)[2] * scale }
}

/** What a new Session starts with: the context of its first response and the weight of that context, in API dollars. */
export interface NewStartEstimate {
  tokens: number
  cost: number
}

/** The new-start estimate from the responses of a new Session: its first response, a Limits refusal skipped; null without one. */
export function newStartEstimate(records: Iterable<UsageRecord>): NewStartEstimate | null {
  const first = inOrder(records).find((record) => !record.limitsRefused)
  if (first === undefined) return null
  const [input, , read, write5m, write1h] = pricesOf(first.model)
  const cost = (first.input * input + first.cacheRead * read + first.write5m * write5m + first.write1h * write1h) * scaleOf(first)
  return { tokens: contextOf(first), cost }
}

/** The fields of an `mcp` event of a Session (src/shared/agent/events.ts) that toolsChangesOf reads. */
export interface McpListEvent {
  at?: number
  servers: readonly { name: string; status: string; tools: number | null }[] | null
}

/**
 * The times the tools of a live Session changed: an `mcp` event whose connected servers, or their tool counts,
 * differ from the last list before it. The first list is where the Session started, not a change; an event with no
 * list (`servers` null) says nothing; an event without a time changes the list but gives no time.
 */
export function toolsChangesOf(events: Iterable<McpListEvent>): number[] {
  const changes: number[] = []
  let last: string | undefined
  for (const event of events) {
    if (event.servers === null) continue
    const tools = event.servers
      .filter((server) => server.status === 'connected')
      .map((server) => `${server.name}:${server.tools ?? '?'}`)
      .sort()
      .join('\n')
    if (last !== undefined && tools !== last && event.at !== undefined) changes.push(event.at)
    last = tools
  }
  return changes
}
