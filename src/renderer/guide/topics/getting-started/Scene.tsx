// The Topic Getting started (worfy-guide-refresh ticket 22), from docs/features/onboarding.md: the way from a fresh
// install to one merged Ticket as a person sees it. Above the Canvas, the page "Welcome to worfy", the First run checks
// and the Getting started panel; on the Canvas of the Demo project, the Epic todo with Ticket 01, the demo's
// Orchestrator and the reviewer it starts. The seven steps of the player walk First run, the checks and Fix, the panel
// and its pill, the steps that mark themselves, the Demo project and its cost, the work on the Ticket, and Done, Skip
// and the way back.
//
// The Demo project leads to the Topic Projects, the Epic and the Ticket to Workflow, the Orchestrator to Harness; the
// other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { GETTING_STARTED_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={GETTING_STARTED_SCENE} {...props} />
}
