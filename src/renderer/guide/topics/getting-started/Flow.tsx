// The facts that mark the steps of Getting started (worfy-guide-refresh ticket 22), the diagram of the Topic's Under
// the hood, from "How it works" and "Implementation" of docs/features/onboarding.md. A report of the First run checks
// that passes marks step 1 in the state file itself (noteFirstRunReport); in main, GettingStartedProgress marks the
// other steps from the Project list, a turn of the demo's Orchestrator, and the Stages and Status of the demo Ticket,
// which the marks file the Orchestrator writes in the Harness home and the Ticket file give. The state file sends each
// change to the panel, which marks no step. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { GETTING_STARTED_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={GETTING_STARTED_FLOW} {...props} />
}
