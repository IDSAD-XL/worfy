// The data flow of a Schedule (worfy-guide-refresh ticket 13), the diagram of the Topic's Under the hood, from the
// "How it works" sections of docs/features/schedules.md. The editor creates or accepts a Schedule in the store; the
// scheduler in main waits for the next date the recurrence module counts from the rule and starts the run. The checks
// count the consent's fingerprint again from the store, and the run goes or is Skipped; it adds a git worktree, starts
// its Session with the prompt as the first message, and writes its outcome to the History file the view reads.
// Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { SCHEDULES_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={SCHEDULES_FLOW} {...props} />
}
