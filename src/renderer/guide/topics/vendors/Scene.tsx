// The Topic Vendors (worfy-guide-refresh ticket 11), from docs/features/vendors.md: the Vendors as a
// person meets them. The Project's default Vendor comes first in the list "New session on" and is the
// Orchestrator's; a pick starts a Session on Claude Code or on Codex; Settings → Vendors signs in to
// each, and each reports its windows to the Limits. The five steps of the player walk the sign-in, the
// pick, the Sessions of both Vendors, the Orchestrator, and the Limits.
//
// The Orchestrator, the Sessions and the Limits lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { VENDORS_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={VENDORS_SCENE} {...props} />
}
