// The Topic Product Session (worfy-guide-refresh ticket 16), from docs/features/product-session.md: the
// advisor as the owner sees it. The owner and the Product Session talk; the advisor adds nodes to the
// Mind map, gives the critic the plan, writes an Epic draft for the owner, and asks the Orchestrator to
// save its files; the share of accepted advice is counted from the Mind map and the reviews. The five
// steps of the player walk opening it, the Mind map, the critic, the draft, and the share.
//
// The critic leads to the Topic Harness, the draft to Workflow and the Orchestrator to Sessions; the
// other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PRODUCT_SESSION_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={PRODUCT_SESSION_SCENE} {...props} />
}
