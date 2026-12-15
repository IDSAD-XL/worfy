// The Topic Updates (worfy-guide-refresh ticket 21), from docs/features/updates.md: Update as a person
// sees it. On GitHub, main with its ci-ok; on this Machine, the check, the version chip, the build in
// worfy's own clone, Settings → General → Updates, the Stable copy with the previous copy kept for Roll
// back, the Harness the new copy installs and the Orchestrator a Wave boundary tells. The seven steps of
// the player walk the check, the build, the restart, the Harness, the Wave boundary, Roll back and
// What's new.
//
// The Harness leads to its Topic; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { UPDATES_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={UPDATES_SCENE} {...props} />
}
