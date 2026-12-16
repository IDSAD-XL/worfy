// The data flow of a Product Session (worfy-guide-refresh ticket 16), the diagram of the Topic's Under
// the hood, from "How it works" of docs/features/product-session.md. Claude Code asks the PreToolUse
// guard about each tool call and calls the tools of worfy-mind-map; MindMapWriter writes the topic
// folder, the docs watch sends product.changed and the Mind map redraws; a drag or a fold goes back to
// the same writer; product_save reaches SaveSignal, which asks the Orchestrator to save. Labelled from
// the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PRODUCT_SESSION_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={PRODUCT_SESSION_FLOW} {...props} />
}
