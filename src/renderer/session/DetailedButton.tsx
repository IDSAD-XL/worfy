// The switch «Compact / Detailed» of the Session view's header (worfy-ui ticket 25, worfy-polish ticket 559); its choice
// is kept per Session by transcript-view.ts.
import { hintProps } from '../theme/kit/hint'

/**
 * The header button: pressed while the transcript is Detailed. An icon with its name in aria-label and
 * the tooltip, as the Subagent view's back arrow: words would take the room the
 * header's title needs at the default window width.
 */
export function DetailedButton({ detailed, onChange }: { detailed: boolean; onChange: (detailed: boolean) => void }) {
  const hint = detailed
    ? 'Detailed: a row for each step of the agent’s work. Click for Compact, one line of icons between two messages. Remembered for this Session'
    : 'Compact: the agent’s work between two messages is one line of icons. Click for Detailed, a row for each step. Remembered for this Session'
  return (
    <button type="button" className="w-session__button w-session__toggle" aria-label="Detailed" aria-pressed={detailed} data-testid="session-detailed" onClick={() => onChange(!detailed)} {...hintProps(hint)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 3.5h11M2.5 12.5h11M5.5 6.5L8 9l2.5-2.5" />
      </svg>
    </button>
  )
}
