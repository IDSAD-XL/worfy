// How main builds a run's timeline (worfy-guide-refresh ticket 20), the diagram of the Topic's Under the hood, from
// "How it works" and "Data flow" of docs/features/flight-recorder.md and the data flow of
// docs/features/limits-ledger.md. The screen opens a run over `runs.open`; the service reads the journal, the gate
// logs and GitHub and hands the facts to the worker thread of the transcript index, which tails the transcripts and
// makes the timeline; a live run's changes come back as `runs.patched`. Where the Limits went asks `ledger.read`,
// counted in the same worker. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { RUN_HISTORY_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={RUN_HISTORY_FLOW} {...props} />
}
