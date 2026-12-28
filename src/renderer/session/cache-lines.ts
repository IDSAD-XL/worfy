// The lines before an action that loses a Session's prompt cache (Epic worfy-limits-ledger, ticket 11; the spec's
// implementation note on the lines before an action): a model switch in the model picker (composer/Pickers.tsx), a
// message after a pause longer than the cache lives over the input field (CacheLine.tsx), and the continuation of
// Auto-continue (composer/ContinueCountdown.tsx). Each says how many tokens the next request sends again and, with `k`
// of the ledger, what share of the 7-day window that is. Nothing here blocks: the owner's decision of 2026-11-28 (the
// spec's Q4, answer a) — a line, no question.
//
// What a line reads:
// - the context: the Session's last `context` event; a `cache` event that came after the last response (a hook of a
//   resume or of a model switch) tells a newer one; else the context of the last response the ledger found;
// - when the cache runs out: the last response — the latest of the Session's `result` events (not one of worfy's own,
//   `beforeAgent`: no request was made) and the ledger's last response — plus the life of the cache its last write went
//   to (5 minutes or an hour: PostModelSwitch names it, and the store keeps what it named past the next response; else
//   the ledger's last response). While the life is not known, no line says the cache ran out by the clock, and no line
//   names a share of the week. A resume whose SessionStart hook says the cache is likely gone, and a model switch, need
//   no clock;
// - the Vendor: the weights, the cache lifetimes and `k` are Claude's, so a Session of another Vendor (Codex) gets no
//   line at all — not in the picker, not over the field, not on Auto-continue;
// - the weights: rereadEstimate of src/shared/usage/cache-loss.ts, the ledger's own, so the numbers agree with the
//   ledger's screens; the share is `k` times the weight (`ledger.cache`, src/main/usage/service.ts). Claude Code's own
//   estimate in dollars is not shown.
// The window computes each line itself; main only gives `k`, the last response and the new-start estimate.
import { useEffect, useState } from 'react'
import { ledgerCacheViewSchema, type LedgerCacheView } from '../../shared/ipc/ledger'
import { CACHE_LIFETIME_MS, rereadEstimate, type CacheLifetime } from '../../shared/usage/cache-loss'
import { FALLBACK_MODEL, isPriced, PRICES } from '../../shared/usage/response.mjs'
import { UNNAMED_VENDOR, type VendorId } from '../../shared/vendors/vendor'
import { useOrchestratorViews } from '../canvas/nodes/orchestrator-view'
import { invoke } from '../ipc'
import { useSessionNodeViews } from './node-sessions'
import { useResultAt, useSessionLog } from './store'

/** What the ledger gives a Session's lines; null while it has not answered or could not. */
export type CacheFacts = LedgerCacheView | null

/** The model the weights of `model` are those of: the table's own, else the newest of its family, else the fallback. */
export function pricedModel(model: string | null | undefined): string {
  const bare = (model ?? '').replace(/\[[^\]]*\]$/u, '').trim()
  if (bare !== '' && isPriced(bare)) return bare
  const family = /opus|sonnet|haiku/iu.exec(bare)?.[0]?.toLowerCase()
  return (family === undefined ? undefined : Object.keys(PRICES).find((name) => name.includes(family))) ?? FALLBACK_MODEL
}

/** Tokens as a line shows them: «≈180K», «≈1.2M». */
export function tokensText(tokens: number): string {
  if (tokens < 1000) return `≈${Math.round(tokens)}`
  if (tokens < 999_500) return `≈${Math.round(tokens / 1000)}K`
  return `≈${(tokens / 1e6).toFixed(1).replace(/\.0$/u, '')}M`
}

/** A share of the window (0..1) as a line shows it: «≈1.6%», «≈12%», «<0.1%». */
export function shareText(share: number): string {
  const percent = share * 100
  if (percent >= 10) return `≈${Math.round(percent)}%`
  if (percent >= 0.1) return `≈${percent.toFixed(1)}%`
  return '<0.1%'
}

/** The share of the window `weight` API dollars take by `k`; null without an estimate. */
function shareOf(facts: CacheFacts, weight: number): number | null {
  return facts?.calibration.estimate === true ? facts.calibration.k * weight : null
}

/** « (≈1.6% of the week)», or nothing without an estimate. */
const weekPart = (share: number | null): string => (share === null ? '' : ` (${shareText(share)} of the week)`)

/** What a Session's lines know of its cache. */
export interface CacheState {
  /** The context the next request sends; null: not known yet. */
  context: number | null
  /** The model the Session runs on now, as the window knows it; null: not known. */
  model: string | null
  /** When the Session's last response came, ms; null: none known. */
  lastAt: number | null
  /** How long the cache of its last write lives; null: not known, so no line says the cache ran out by the clock. */
  lifetime: CacheLifetime | null
  /**
   * Claude Code runs the Session: the weights, the cache lifetimes and `k` are Claude's. Another Vendor's Session
   * (Codex) gets no line at all.
   */
  claude: boolean
  /** Claude Code switched the model since the last response: the next request writes a cache of the new model. */
  switched: boolean
  /** Claude Code resumed the Session and said its cache is likely gone, and no response came since. */
  expiredOnResume: boolean
}

/** Why the next message re-reads the whole context; null while the cache is alive or nothing is known. */
export type CacheCause = 'idle' | 'model-switch'

/** When the cache of the Session runs out, ms; null when no response is known. */
export function coldAt(state: CacheState): number | null {
  return !state.claude || state.lastAt === null || state.lifetime === null ? null : state.lastAt + CACHE_LIFETIME_MS[state.lifetime]
}

/** Why the next message re-reads the context at `now`: a model switch, a pause longer than the cache lives; null: it does not. */
export function causeAt(state: CacheState, now: number): CacheCause | null {
  if (!state.claude || state.context === null) return null
  if (state.switched) return 'model-switch'
  if (state.expiredOnResume) return 'idle'
  const cold = coldAt(state)
  return cold !== null && now > cold ? 'idle' : null
}

/** The line of a model switch in the picker's list: the tokens and the share of the week a switch to `label` re-reads. */
export function switchLine(state: CacheState, facts: CacheFacts, target: { label: string; model: string }): { title: string; detail: string } | null {
  if (!state.claude || state.context === null || runsOn(state, target.model)) return null
  const { reread } = rereadEstimate({ context: state.context, model: pricedModel(target.model), lifetime: state.lifetime ?? '5m', current: pricedModel(state.model) })
  const share = state.lifetime === null ? null : shareOf(facts, reread)
  return {
    title: `Switching to ${target.label} re-reads ${tokensText(state.context)} tokens of this conversation${weekPart(share)}`,
    detail: share === null ? tokensText(state.context) : `${tokensText(state.context)} · ${shareText(share)}`,
  }
}

/** A family alias of the model picker (`opus`, `sonnet`, `haiku`), with or without a `[…]` suffix. */
const FAMILY_ALIAS = /^(?:opus|sonnet|haiku)$/iu

/**
 * The model a name runs, as far as the window knows it: the name without its `[…]` suffix; a family alias is the
 * current model of its family in the price table (the model the alias takes now, as the weights already assume). A full
 * name is never mapped to another: a model missing from the table (claude-sonnet-4-5) stays itself.
 */
function runningModel(model: string): string {
  const bare = model.replace(/\[[^\]]*\]$/u, '').trim()
  return FAMILY_ALIAS.test(bare) ? pricedModel(bare) : bare
}

/**
 * The Session runs on `model` already (worfy-limits-ledger ticket 11, rounds 2 and 3): so the picker's default setting
 * (`model` null) puts no switch line under the alias row of the model it runs, while a switch between two models of
 * one family (claude-sonnet-4-5 to `sonnet`) keeps its line.
 */
function runsOn(state: CacheState, model: string): boolean {
  return state.model !== null && (state.model === model || runningModel(state.model) === runningModel(model))
}

/** The share of the week re-reading the Session's context on the model it runs on takes; null without an estimate or a known lifetime. */
function rereadShare(state: CacheState, facts: CacheFacts, context: number): number | null {
  if (state.lifetime === null) return null
  return shareOf(facts, rereadEstimate({ context, model: pricedModel(state.model), lifetime: state.lifetime }).reread)
}

/** The line over the input field once the cache is gone. */
export function idleLine(state: CacheState, facts: CacheFacts, cause: CacheCause): string | null {
  if (!state.claude || state.context === null) return null
  const what = cause === 'model-switch' ? 'New model, nothing cached yet' : 'Not cached any more'
  return `${what}: the next message re-reads ${tokensText(state.context)} tokens${weekPart(rereadShare(state, facts, state.context))}`
}

/** What the continuation of Auto-continue re-reads, when the cache is gone by then. */
export function continueLine(state: CacheState, facts: CacheFacts): string | null {
  if (!state.claude || state.context === null) return null
  return `the continuation re-reads ${tokensText(state.context)} tokens${weekPart(rereadShare(state, facts, state.context))}`
}

/** The label of the Orchestrator's «New Orchestrator Session» next to the line, with what a new Session starts with. */
export function newSessionLabel(facts: CacheFacts): { label: string; title: string } {
  const start = facts?.newStart ?? null
  if (start === null) return { label: 'New Orchestrator Session', title: 'Start a new Orchestrator Session: it does not read this conversation again' }
  const share = shareOf(facts, start.cost)
  return { label: `New Orchestrator Session · starts with ${tokensText(start.tokens)}`, title: `A new Orchestrator Session starts with ${tokensText(start.tokens)} tokens${weekPart(share)}` }
}

/**
 * The project of a Session the window shows: an Orchestrator's or a Session Node's; null when it knows neither. With
 * its Vendor: a view without one, or a Session the window knows no view of, is Claude Code's (UNNAMED_VENDOR). `tasks`:
 * the background tasks of an Orchestrator that live now.
 */
export function useSessionProject(sessionId: string | null): { projectId: string | null; orchestrator: boolean; vendor: VendorId; tasks: number } {
  const orchestrators = useOrchestratorViews()
  const nodes = useSessionNodeViews()
  if (sessionId === null) return { projectId: null, orchestrator: false, vendor: UNNAMED_VENDOR, tasks: 0 }
  const orchestrator = Object.values(orchestrators).find((view) => view.sessionId === sessionId)
  if (orchestrator !== undefined) return { projectId: orchestrator.projectId, orchestrator: true, vendor: orchestrator.vendor ?? UNNAMED_VENDOR, tasks: orchestrator.backgroundTasks ?? 0 }
  const node = Object.values(nodes).find((view) => view.sessionId === sessionId)
  return { projectId: node?.projectId ?? null, orchestrator: false, vendor: node?.vendor ?? UNNAMED_VENDOR, tasks: 0 }
}

/** How long an answer of `ledger.cache` serves every line of a Session: they mount together, and k moves slowly. */
const KEEP_MS = 60_000
const asked = new Map<string, { at: number; answer: Promise<CacheFacts> }>()

/**
 * What the ledger gives the lines of `session`, asked once a minute at most and again after each of its responses
 * (`resultAt`); null when main could not answer.
 */
function readFacts(projectId: string, session: string, resultAt: number | null): Promise<CacheFacts> {
  const key = `${projectId}\0${session}\0${resultAt ?? ''}`
  const kept = asked.get(key)
  if (kept !== undefined && Date.now() - kept.at < KEEP_MS) return kept.answer
  const answer = invoke('ledger.cache', { projectId, session }).then((result) => {
    if (!result.ok) {
      console.warn(`ledger.cache ${session} failed:`, result.error)
      return null
    }
    const parsed = ledgerCacheViewSchema.safeParse(result.value)
    return parsed.success ? parsed.data : null
  })
  // A key per response: the answers older than a minute go, so the map does not grow with the Session.
  for (const [old, entry] of asked) if (Date.now() - entry.at >= KEEP_MS) asked.delete(old)
  asked.set(key, { at: Date.now(), answer })
  return answer
}

/**
 * What the ledger gives the lines of the Session; null while it has not answered, or without a Project. Asked again
 * after each response the Session gives here, so a new Session learns its last response and the lifetime of its cache;
 * the earlier answer serves until the new one comes.
 */
export function useCacheFacts(sessionProject: string | null, sessionId: string | null): CacheFacts {
  // A Session of another Vendor has no line, so the ledger is never asked for it.
  const { vendor } = useSessionProject(sessionId)
  const projectId = vendor === 'claude' ? sessionProject : null
  const [found, setFound] = useState<{ key: string; facts: CacheFacts } | null>(null)
  const resultAt = useResultAt(sessionId)
  const key = projectId === null || sessionId === null ? null : `${projectId}\0${sessionId}`
  useEffect(() => {
    if (projectId === null || sessionId === null) return
    let active = true
    void readFacts(projectId, sessionId, resultAt).then((facts) => {
      if (active) setFound({ key: `${projectId}\0${sessionId}`, facts })
    })
    return () => {
      active = false
    }
  }, [projectId, sessionId, resultAt])
  return found !== null && found.key === key ? found.facts : null
}

/** What the window knows of the Session's cache: its events (cache-lines' header) and the ledger's `facts`. */
export function useCacheState(sessionId: string | null, facts: CacheFacts): CacheState {
  const { vendor } = useSessionProject(sessionId)
  const log = useSessionLog(sessionId)
  const { events } = log
  let resultAt: number | null = null
  let initModel: string | null = null
  for (let index = events.length - 1; index >= 0 && (resultAt === null || initModel === null); index--) {
    const event = events[index]
    if (event?.type === 'result' && event.beforeAgent !== true && resultAt === null) resultAt = event.at ?? null
    if (event?.type === 'init' && initModel === null) initModel = event.model
  }
  const hook = log.cache ?? null
  const last = facts?.last ?? null
  const lastAt = Math.max(resultAt ?? -Infinity, last?.at ?? -Infinity, hook?.source === 'resume' && hook.sinceLastResponseMs !== null && hook.at !== undefined ? hook.at - hook.sinceLastResponseMs : -Infinity)
  // A hook since the last response knows the context the next request sends better than the meter's last reading.
  const context = hook?.contextTokens ?? log.context?.totalTokens ?? last?.context ?? null
  return {
    context,
    model: (hook?.source === 'model-switch' ? hook.model : null) ?? initModel ?? last?.model ?? log.settings?.model ?? null,
    lastAt: Number.isFinite(lastAt) ? lastAt : null,
    // The lifetime a hook named outlives the response after it (the store's cacheLifetime); unknown stays unknown.
    lifetime: hook?.lifetime ?? log.cacheLifetime ?? last?.lifetime ?? null,
    claude: vendor === 'claude',
    switched: hook?.source === 'model-switch',
    expiredOnResume: hook?.source === 'resume' && hook.warm === false,
  }
}

/**
 * The clock of a line, in ms: read when the line mounts, and again just after `at` and whenever `at` changes — the
 * line changes by itself the moment the cache runs out.
 */
export function useClockPast(at: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (at === null) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()) + 1)
    return () => clearTimeout(timer)
  }, [at])
  return now
}
