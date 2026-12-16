// The data flow of Pull requests and Changes (worfy-guide-refresh ticket 18), the diagram of the Topic's
// Under the hood, from the sections "How it works" of docs/features/pr-inbox.md and
// docs/features/changes.md. Main's reader turns GitHub into the view's snapshot; the two writes,
// pr-reply-send and pr-review-submit, each post once on a click; the git runner reads the repository
// for the Changes view and writes nothing. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PULL_REQUESTS_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={PULL_REQUESTS_FLOW} {...props} />
}
