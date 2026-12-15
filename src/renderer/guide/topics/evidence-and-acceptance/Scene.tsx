// The Topic Evidence and Acceptance (worfy-guide-refresh ticket 19), from docs/features/evidence.md and
// docs/features/acceptance.md: an item of a Ticket as a person sees it. The implementer and the
// Orchestrator write Evidence lines into the Ticket file, and a screenshot or video line leads to its file; the
// Ticket card on the Canvas counts them. A manual item waits in the Acceptance view, you pass or fail
// it, and the Orchestrator records your word; the Stable copy says whether the change is in your copy.
// The five steps of the player walk the line and its state, the chip and the matrix, Acceptance, the
// Stable copy, and screenshots and clips as Evidence.
//
// The Canvas tab, the Ticket card and the two agents lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { EVIDENCE_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={EVIDENCE_SCENE} {...props} />
}
