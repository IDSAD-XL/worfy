// The data-flow diagram of Under the hood of the Topic Link (worfy-guide ticket 17), from the "Data
// flow of a call" paragraph of docs/features/link.md (LINK_FLOW, spec.ts). Labelled from the Topic's
// `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { LINK_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={LINK_FLOW} {...props} />
}
