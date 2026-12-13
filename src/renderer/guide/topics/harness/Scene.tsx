// The Topic Harness (worfy-guide ticket 18, worfy-guide-refresh ticket 02), from docs/features/harness.md
// and docs/features/skills-agents-and-hooks.md: the plugin worfy installs, the two places it goes, and
// the Sessions it reaches. Codex and, under "HARNESS HOME", the installed plugin and the Profile; worfy
// and, under "SESSIONS", the Orchestrator, a Subagent and the critic; under "PLUGIN worfy", its skills,
// hooks, scripts, qmd and agents. The Gate the hooks run has no block: step 5 names it, and it has a
// Topic of its own. The six steps of the player walk the install, the install into Codex, a worfy
// Session, the four agents and the Profile, the hooks, and the scripts with qmd.
//
// The Orchestrator and the Subagent lead to the Topic Sessions, or to its Full page while it is not
// written; the rest are this Topic and lead nowhere.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { HARNESS_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={HARNESS_SCENE} {...props} />
}
