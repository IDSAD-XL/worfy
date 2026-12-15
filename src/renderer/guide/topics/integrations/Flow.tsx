// The path of a tool call from a Session to the service (worfy-guide-refresh ticket 12), the diagram of
// the Topic's Under the hood, from "How it works" and the "Data flow" paragraph of
// docs/features/integrations.md. At a Session's start the Vendor's query asks session-set for the
// Integrations the Session gets and the proxy for one server each; a Claude Code Session reaches the
// proxy inside worfy's process, a Codex Session on worfy's endpoint; the proxy calls the service with the
// token from the secret store and tells each change of status to the Health check rows. Labelled from
// the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { INTEGRATIONS_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={INTEGRATIONS_FLOW} {...props} />
}
