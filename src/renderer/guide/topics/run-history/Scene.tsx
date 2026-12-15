// The Topic Run history (worfy-guide-refresh ticket 20), from docs/features/flight-recorder.md: the screen as a person
// sees it. Autopilot writes the run's journal; the journal, the transcripts, GitHub and the gate logs feed the Run
// history screen, and the Limits ledger its block Where the Limits went; the screen shows the summary, the timeline,
// the detail panel a click opens, and the Auto-approval and Guard blocks. The six steps of the player walk where it
// opens, the sources, the summary and the timeline, the filter and the panel, the Limits, and the two blocks.
//
// Autopilot and the transcripts lead to their Topics, the Limits ledger to its Full page; the other blocks only
// highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { RUN_HISTORY_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={RUN_HISTORY_SCENE} {...props} />
}
