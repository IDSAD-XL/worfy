// The data flow of Evidence and Acceptance (worfy-guide-refresh ticket 19), the diagram of the Topic's
// Under the hood, from the "Data flow" of docs/features/evidence.md and the "How it works" sections of
// docs/features/acceptance.md. The workflow reader in main parses each done section; the chip and the
// matrix draw the items, and the Acceptance service groups them with the Stable copy line and sends the
// queue to the view. A decision goes back through the ActionLauncher to the Orchestrator, whose skill
// owner-check runs the Harness's ticket evidence, the only writer of a line. Labelled from the texts'
// `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { EVIDENCE_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={EVIDENCE_FLOW} {...props} />
}
