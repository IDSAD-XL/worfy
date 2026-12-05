import type { CSSProperties } from 'react'
import type { ContextUsage } from '../../../shared/agent/events'
import { BLOCKED_FROM, WORKING_FROM, type LimitLevel } from '../../../shared/agent/limits'
import { AnimatedNumber } from '../../theme/AnimatedNumber'
import { formatTokens as tokens } from '../context-map'
import { ContextMap } from '../ContextMap'
import { useSessionContext } from '../store'
import type { ComposerItemProps } from './index'

// How full the Session's context window is (worfy-polish ticket 23): a ring and a number in the
// bar under the input field, from what Claude Code's getContextUsage() reports. 100 % is "compacts now": the share is of the autocompact threshold (the autocompact
// window minus the room kept for the summary), as the owner decided — not of the window, which is
// what `/context` and the SDK's `percentage` measure against. With autocompact off, or no
// threshold given, it falls back to that `percentage`. main asks after every turn and every
// compaction (src/main/agent/session.ts); until an answer, or when the ask failed, the ring is
// empty and says "no data". With an answer the ring is a button that opens the Context Map
// (../ContextMap.tsx, worfy-agent-activity ticket 08): what the window is made of.
//
// The colours are the levels of the Limits bars (src/renderer/limits/LimitBar.tsx), at the same
// shares of this one.

/**
 * On the line of the hint (index.ts), at its right end, in every width: the pickers have the line
 * below to themselves, so the meter never takes width from them (test/e2e/session-controls.spec.ts,
 * test/e2e/context-meter.spec.ts).
 */
export const order = 5
export const line = 'hint'

const FILL: Record<LimitLevel, string> = {
  normal: 'var(--text-secondary)',
  working: 'var(--working-dot)',
  blocked: 'var(--blocked-ring)',
}

const SIZE = 14
const STROKE = 2
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * The share in percent: of the autocompact threshold, at most 100, when autocompact is on and the
 * threshold is known; else Claude Code's own percentage of the window, which may pass 100.
 */
function percentOf(usage: ContextUsage): number {
  const threshold = usage.autoCompactThreshold
  if (usage.autoCompactEnabled && threshold !== null && threshold > 0) return Math.min((usage.totalTokens / threshold) * 100, 100)
  return usage.percentage
}

/** Normal, nearer the threshold, at it: the shares of the Limits bars. */
function levelOf(percent: number): LimitLevel {
  if (percent >= BLOCKED_FROM * 100) return 'blocked'
  if (percent >= WORKING_FROM * 100) return 'working'
  return 'normal'
}

/** `84.2K / 200K tokens · autocompact at 167K`, or `… · autocompact off`. */
function titleOf(usage: ContextUsage): string {
  const used = `${tokens(usage.totalTokens)} / ${tokens(usage.windowTokens)} tokens`
  if (!usage.autoCompactEnabled) return `${used} · autocompact off`
  return usage.autoCompactThreshold === null ? used : `${used} · autocompact at ${tokens(usage.autoCompactThreshold)}`
}

const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }

export default function ContextMeter({ sessionId }: ComposerItemProps) {
  const usage = useSessionContext(sessionId)
  if (sessionId === null) return null

  const exact = usage === null ? null : percentOf(usage)
  const level = exact === null ? null : levelOf(exact)
  const share = exact === null ? 0 : Math.min(Math.max(exact, 0), 100) / 100
  const percent = exact === null ? null : Math.round(exact)
  const said = usage === null ? null : `${percent}% · ${titleOf(usage)}`
  const meter =
    usage === null
      ? { 'aria-label': 'Context window: no data' }
      : { role: 'meter', 'aria-label': 'Context window', 'aria-valuenow': percent ?? 0, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuetext': said ?? '' }

  const ring = (
    <span
      className="w-context-meter"
      data-testid="context-meter"
      data-level={level ?? 'none'}
      title={usage === null ? 'Context window: no data' : titleOf(usage)}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 6px', fontSize: 'var(--text-11)', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}
      {...meter}
    >
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" style={{ flex: 'none' }}>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="var(--border)" strokeWidth={STROKE} />
        {level !== null && share > 0 ? (
          <circle
            data-testid="context-meter-arc"
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke={FILL[level]}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${CIRCUMFERENCE * share} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        ) : null}
      </svg>
      <span data-testid="context-meter-value" style={{ ...(percent === null ? {} : mono), color: level === 'blocked' ? 'var(--blocked-text)' : undefined }}>
        {percent === null ? 'no data' : <AnimatedNumber value={percent} suffix="%" />}
      </span>
    </span>
  )
  // Nothing to show before the first answer: the ring opens the Context Map only with one.
  if (usage === null || percent === null || said === null) return ring
  return (
    <ContextMap usage={usage} percent={percent} label={said}>
      {ring}
    </ContextMap>
  )
}
