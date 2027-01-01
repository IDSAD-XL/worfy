// The icons of a step of an agent's work (src/shared/chat/step-paths.ts, worfy-polish ticket 559): one for each kind, 16 × 16 strokes of one
// width in the current colour. A glyph the app already draws is that glyph: the prompt is a Session's own (canvas/kind-icons.tsx),
// the magnifier the search of Pull requests, the globe and the plug those of Settings, the page and the bolt the Assistant's.
import type { ReactElement } from 'react'
import { STEP_PATHS } from '../../shared/chat/step-paths'
import type { StepKind } from '../../shared/chat/steps'

export function StepIcon({ kind }: { kind: StepKind }): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={STEP_PATHS[kind]} />
    </svg>
  )
}
