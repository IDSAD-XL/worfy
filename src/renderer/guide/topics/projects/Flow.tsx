// The data-flow diagram of Under the hood of the Topic Projects (worfy-guide ticket 16, brought up to
// date by worfy-guide-refresh ticket 07), from the "Implementation" parts of docs/features/projects.md:
// Remove project and Add project through project-connect, a switch, the pause in pause.json, the
// Vendor account of a Project, Edit profile and the move through profile-set, and the documents through
// LayoutCache and DocsHub. Labelled from `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PROJECTS_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={PROJECTS_FLOW} {...props} />
}
