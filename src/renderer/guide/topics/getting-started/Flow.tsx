// The facts that mark the steps of Getting started (worfy-guide-refresh ticket 22), the diagram of the Topic's Under
// the hood, from "How it works" and "Implementation" of docs/features/onboarding.md. In main, GettingStartedProgress
// marks a step from each report of the checks, the Project list, a turn of the demo's Orchestrator, and the Stages and
// Status of the demo Ticket, which the marks file of the Harness home and the Ticket file give; the state file sends
// each change to the panel, and the panel only asks to show or hide. Labelled from the texts'
// `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { GETTING_STARTED_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={GETTING_STARTED_FLOW} {...props} />
}
