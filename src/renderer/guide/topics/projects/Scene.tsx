// The diagram of the Topic Projects (worfy-guide ticket 16, brought up to date by worfy-guide-refresh
// ticket 07), from docs/features/projects.md and docs/features/human-review.md: Add project with its
// account step, the Projects list under the toolbar's Pause, a row's menu with Project settings (Edit
// profile, the Team reviewer) and Remove project, the Harness and the Profile, the Workflow folder with
// the mode, and the Canvas where a switch shows the Orchestrator and the HANDOFF Node. The eight steps
// walk adding a Project, the mode, a switch, the documents, the pause, the settings and a move between
// the modes, the Team reviewer and the removal.
//
// The Canvas tab, the Harness, the Profile and the Orchestrator lead to their Topics; the other blocks
// only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PROJECTS_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={PROJECTS_SCENE} {...props} />
}
