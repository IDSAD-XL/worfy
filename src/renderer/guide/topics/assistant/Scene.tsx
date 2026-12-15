// The Topic Assistant (worfy-guide-refresh ticket 14), from docs/features/assistant.md: the Assistant as a person
// sees it. The events of the Projects and the messages of Slack and Jira become items in the attention core; the
// section lists them, and the items that wait go to the Assistant, whose wake the Limits may hold. By itself it only
// asks the closed list for a step; everything else it proposes to the person in its section, and the speech card
// tells of new items while the section is not in front. A Linked machine's items show there read-only. The six
// steps of the player walk turning it on, the items, a wake, the duties and the closed list, a proposal, and the
// notifications.
//
// The Projects, the Limits and the Linked machine lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { ASSISTANT_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={ASSISTANT_SCENE} {...props} />
}
