// What a check looks like in both windows it is answered in (worfy-guided-acceptance ticket 06): the side of the Acceptance view
// (./Sitting.tsx) and the strip of a Check copy (../check-copy/CheckStrip.tsx). The styles are in ./sitting.css.
import type { AcceptanceReady } from '../../shared/ipc/acceptance'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'

type Look = AcceptanceReady['look']

/** What to do and what to see, by number. */
export function LookList({ look, testId }: { look: Look; testId: string }) {
  return (
    <ol className="w-sitting-look" data-testid={testId}>
      {look.map((each, at) => (
        <li key={at}>
          <span className="w-sitting-look__num" aria-hidden="true">
            {at + 1}
          </span>
          <span>
            <b>{each.do}</b>
            <span className="w-sitting-look__see">{each.see}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

interface StepPickerProps {
  look: Look
  step: number | null
  onStep: (step: number | null) => void
  label: string
  className?: string
}

/** Which step is wrong; pressed again, a step is let go. */
export function StepPicker({ look, step, onStep, label, className = '' }: StepPickerProps) {
  return (
    // The second click of a double one would take the step back.
    <ToggleGroup aria-label={label} className={`w-segmented ${className}`.trim()} onClickCapture={(event) => void (event.detail > 1 && event.stopPropagation())} value={step === null ? null : String(step)} onValueChange={(value: string | null) => onStep(value === null ? null : Number(value))}>
      {look.map((each, at) => (
        <ToggleGroupItem key={at} value={String(at + 1)} className="w-segmented__item" title={each.do}>
          Step {at + 1}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
