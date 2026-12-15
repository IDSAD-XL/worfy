// The data flow of a new Session on a Vendor (worfy-guide-refresh ticket 11), the diagram of the Topic's
// Under the hood, from "Data flow" and "How it works" of docs/features/vendors.md. "New session" with a
// Vendor goes to main, which checks the sign-in and starts the Session on the Vendor's driver: the
// Claude Code driver over the Agent SDK, the Codex driver over JSON-RPC with codex app-server. Each
// driver turns its agent's messages into AgentEvents, and the Session view draws itself from the
// Session's capabilities. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { VENDORS_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={VENDORS_FLOW} {...props} />
}
