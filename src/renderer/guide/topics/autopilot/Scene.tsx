// The Topic Autopilot (worfy-guide ticket 06), from docs/features/autopilot.md: one run of an Epic, as
// a person sees it. On the Canvas, the Epic frame with its Tickets and the "Ready wave · N" chip, the
// Orchestrator with its Modes button and the implementers it starts in the background; outside it,
// under "NOT NODES", Autopilot with the Limits it waits for, the journal it keeps and reads back after
// a restart, and Needs you of the Project panel. The seven steps of the player walk one run: the Start
// Autopilot window, "Run wave" and Auto-approval, the work, the end of the Wave, the waits and the
// countdown, the restart, and what the run leaves to the person (worfy-guide-refresh ticket 06).
//
// Blocks that have a Topic of their own lead to it, or to its Full page while it is not written; the
// Autopilot block and the journal lead nowhere, they are this Topic.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { AUTOPILOT_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={AUTOPILOT_SCENE} {...props} />
}
