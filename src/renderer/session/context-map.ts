import type { ContextPartId, ContextUsage } from '../../shared/agent/events'

// The numbers and colours of the Context Map (ContextMap.tsx, worfy-agent-activity ticket 08), and the
// token figures the context meter (composer/ContextMeter.tsx) shares with it.

/**
 * The colour of each part: a token of tokens.css (`--context-*`), bound to the part and never to its
 * place by size. A part worfy does not know (`other`) is neutral.
 */
export const PART_COLOURS: Readonly<Record<ContextPartId, string>> = {
  messages: 'var(--context-messages)',
  system_tools: 'var(--context-system-tools)',
  memory_files: 'var(--context-memory-files)',
  mcp_tools: 'var(--context-mcp-tools)',
  system_prompt: 'var(--context-system-prompt)',
  skills: 'var(--context-skills)',
  custom_agents: 'var(--context-custom-agents)',
  other: 'var(--text-muted)',
}

/** 950, 84.2K, 200K, 1M, 1.2M. */
export function formatTokens(count: number): string {
  const short = (value: number, unit: string) => `${Number(value.toFixed(1))}${unit}`
  if (count >= 1_000_000) return short(count / 1_000_000, 'M')
  if (count >= 1_000) return short(count / 1_000, 'K')
  return String(Math.round(count))
}

/** The autocompact threshold when Claude Code compacts at a known one; else null. */
export function thresholdOf(usage: ContextUsage): number | null {
  const threshold = usage.autoCompactThreshold
  return usage.autoCompactEnabled && threshold !== null && threshold > 0 ? threshold : null
}

/**
 * The free space: before the threshold when there is one, as the ring counts; else what Claude Code calls
 * free, or else the rest of the window.
 */
export function freeOf(usage: ContextUsage): number {
  const threshold = thresholdOf(usage)
  if (threshold !== null) return Math.max(threshold - usage.totalTokens, 0)
  return usage.breakdown?.freeTokens ?? Math.max(usage.windowTokens - usage.totalTokens, 0)
}

/** `96.9K used · 70.1K left before autocompact · 58% · window 200K`; without a threshold, no "left". */
export function totalOf(usage: ContextUsage, percent: number): string {
  const left = thresholdOf(usage) === null ? [] : [`${formatTokens(freeOf(usage))} left before autocompact`]
  return [`${formatTokens(usage.totalTokens)} used`, ...left, `${percent}%`, `window ${formatTokens(usage.windowTokens)}`].join(' · ')
}

/** A share of `of` in whole percent; nothing when `of` is not above zero. */
export const shareOf = (tokens: number, of: number): string => (of > 0 ? `${Math.round((tokens / of) * 100)}%` : '')
