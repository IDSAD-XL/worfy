// The diagram of the Topic Link (worfy-guide ticket 17), from docs/features/link.md, in the Living
// Canvas style of the epic's spec: two linked Machines as a person sees them (LINK_SCENE, spec.ts).
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { LINK_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={LINK_SCENE} {...props} />
}
