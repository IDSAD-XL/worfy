import { useId, useState, type CSSProperties } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { DemoCost } from '../../shared/ipc/getting-started'
import { invoke } from '../ipc'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { acceptGettingStarted } from './store'

/**
 * The cost switch of the demo (worfy-onboarding ticket 09; spec, decision 5), under step 2 of
 * Getting started while there is a Demo project: the settings of the demo's Orchestrator, Sonnet with
 * effort medium or Opus. Main saves the pick for the Orchestrator's Node and gives it to a live
 * Session from its next turn (`gettingStarted.setCost`); the switch shows the demo record's cost.
 * Texts are those of the spec, section "Texts (draft)": no prices, no numbers.
 */

const COST_LABEL = 'Demo agents'
const COST_OPTIONS: readonly { cost: DemoCost; text: string }[] = [
  { cost: 'cheaper', text: 'Sonnet — a bit cheaper' },
  { cost: 'more-expensive', text: 'Opus — a bit more expensive' },
]

const styles = {
  group: { margin: '4px 0 0', minWidth: 0 },
  label: { display: 'block', fontSize: 'var(--text-11)', lineHeight: '14px', fontWeight: 600, color: 'var(--text-muted)' },
  options: { display: 'flex', flexDirection: 'column', margin: '-2px 0' },
  error: { margin: '4px 0 0', fontSize: 'var(--text-12)', lineHeight: '16px', color: 'var(--blocked-text)', overflowWrap: 'anywhere' },
} satisfies Record<string, CSSProperties>

export default function CostSwitch({ cost }: { cost: DemoCost }) {
  const label = useId()
  /** The pick on its way to main: shown until main answers. */
  const [pending, setPending] = useState<DemoCost | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = async (next: DemoCost): Promise<void> => {
    setPending(next)
    setError(null)
    const result = await invoke('gettingStarted.setCost', { cost: next })
    setPending(null)
    if (!result.ok) setError(failureReason('gettingStarted.setCost', result.error))
    else acceptGettingStarted(result.value)
  }

  return (
    <div style={styles.group} data-testid="getting-started-cost" data-cost={cost}>
      <span id={label} style={styles.label}>
        {COST_LABEL}
      </span>
      <RadioGroup aria-labelledby={label} style={styles.options} value={pending ?? cost} onValueChange={(next) => void pick(next)}>
        {COST_OPTIONS.map((option) => (
          <RadioOption key={option.cost} value={option.cost} disabled={pending !== null}>
            {option.text}
          </RadioOption>
        ))}
      </RadioGroup>
      {error !== null ? (
        <p role="alert" style={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
