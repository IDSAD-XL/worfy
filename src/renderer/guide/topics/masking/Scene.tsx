// The Topic Masking (worfy-guide-refresh ticket 15), from docs/features/masking.md: Masking as a person meets it.
// Your text, the messages of the other senders and of a Linked machine pass Masking on this Machine, by the level of
// the Project settings; the model gets only the placeholder, the Session's table keeps the value and gives it to the
// chat; what the agent reads itself reaches the model past Masking. The six steps of the player walk where it masks,
// the level, the input field, the chat, a Linked machine and what Masking does not cover.
//
// The Project settings, the chat and the Linked machine lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { MASKING_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={MASKING_SCENE} {...props} />
}
