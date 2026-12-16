// The Topic Code stories (worfy-guide-refresh ticket 17), from docs/features/code-stories.md: where the
// three kinds of story come from and where they are read. On the Canvas, a Ticket in its Epic frame, the
// implementer that ships it and a Subagent of the Orchestrator; outside it, the PR story, the Epic story,
// land of the Harness, the story by the button and the Story view. The five steps of the player walk the
// PR story, the merge guard, the Epic story, the button and the Story view.
//
// The Canvas tab, the Epic tab and land lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { CODE_STORIES_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={CODE_STORIES_SCENE} {...props} />
}
