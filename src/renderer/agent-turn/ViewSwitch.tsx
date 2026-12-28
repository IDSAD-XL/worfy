// The switch `Transcript | Sequence` in the header of the Session view and of a Subagent's window (worfy-agent-turn
// ticket 05), right of the title, beside «Compact / Detailed» — which the Sequence view has no use for, so the header hides it
// there. The choice belongs to the panel: SessionPanel is not keyed by the Session it shows, so another Session opened
// in it keeps the mode; a Subagent's window (ExternalSessionPanel, keyed by its node and agent) opens on its Transcript.
//
// The header is one line of 44 px that cuts what does not fit (session.css): in the default window the segments are
// their icons, their names in aria-label and the tooltip, as «Compact / Detailed» is; a header with room to spare shows the
// names too (session.css, .w-session__mode-switch).
import { SegmentedControl, type SegmentOption } from '../theme/primitives'

export type SessionMode = 'transcript' | 'sequence'

const icon = (path: string) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
)

const OPTIONS: readonly SegmentOption<SessionMode>[] = [
  {
    value: 'transcript',
    label: 'Transcript',
    title: 'Transcript: every message and call of the Session',
    testId: 'session-mode-transcript',
    icon: icon('M3 4h10M3 8h10M3 12h6'),
  },
  {
    value: 'sequence',
    label: 'Sequence',
    title: 'Sequence: one turn as a diagram — who called what, and how long it took',
    testId: 'session-mode-sequence',
    icon: icon('M3.5 2.5v11M12.5 2.5v11M3.5 5.5h7M8.5 3.5l2 2-2 2M12.5 10.5h-7M7.5 8.5l-2 2 2 2'),
  },
]

export function ViewSwitch({ mode, onChange }: { mode: SessionMode; onChange: (mode: SessionMode) => void }) {
  return (
    <span className="w-session__mode-switch" data-testid="session-mode">
      <SegmentedControl label="Session view" options={OPTIONS} value={mode} onChange={onChange} />
    </span>
  )
}
