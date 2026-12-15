// The path of a text through Masking (worfy-guide-refresh ticket 15), the diagram of the Topic's Under the hood, from
// "Where it masks" and "How it works" of docs/features/masking.md. The input field sends a paste and a message to the
// SessionMasker of its Session (src/main/agent/session/masking.ts) and gets placeholders back; the other senders pass
// it in Session.send. It reads the Project settings, has the engine find the values, keeps them in the Masking store
// and gives Claude Code or Codex the masked text; the store gives the Transcript the real values. Labelled from the
// texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { MASKING_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={MASKING_FLOW} {...props} />
}
