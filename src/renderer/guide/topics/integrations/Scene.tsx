// The Topic Integrations (worfy-guide-refresh ticket 12), from docs/features/integrations.md: an
// Integration as a person sees it. Add integration adds it from the catalogue, worfy signs in to the
// service and keeps the sign-in on this Machine, a Project turns it on, and its Session gets the tools
// without the token; a refused sign-in gives Health check a row. The four steps of the player walk
// adding it, turning it on, what a Session gets, and Health check.
//
// The Project and the Session lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { INTEGRATIONS_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={INTEGRATIONS_SCENE} {...props} />
}
