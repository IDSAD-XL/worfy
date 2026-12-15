// The Topic Schedules (worfy-guide-refresh ticket 13), from docs/features/schedules.md: a Schedule as a person meets
// it. The Schedules view and the Assistant's chat make one, both ending in an Accept; a Schedule that waits for an
// Accept, or one paused after three failed runs, waits in Needs you of the Project panel. At its date a run starts: a
// Session Node on the Project's Canvas, in a worktree of its own, held by the Limits when they are at the threshold,
// with a line in the History. The five steps of the player walk making it, the Accept, a run, where a run shows, and
// the pause after three failed runs.
//
// Needs you and the Limits lead to the Topic Sessions, the Canvas tab to the Topic Canvas; the other blocks only
// highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { SCHEDULES_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={SCHEDULES_SCENE} {...props} />
}
