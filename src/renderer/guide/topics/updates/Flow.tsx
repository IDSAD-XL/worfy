// The data flow of Update (worfy-guide-refresh ticket 21), the diagram of the Topic's Under the hood,
// from "Behaviour", "How it works" and "Implementation" of docs/features/updates.md. UpdateChecks asks
// GitHub; UpdateService keeps the outcome in state.json, builds the snapshot every window gets and
// hands a build to UpdateBuilder, which writes its step into state.json and runs in worfy's own clone.
// A press goes to Restarts, which starts the swap helper and quits; the helper's result is read at the
// next start. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { UPDATES_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={UPDATES_FLOW} {...props} />
}
