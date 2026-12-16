// The Topic Pull requests (worfy-guide-refresh ticket 18), from docs/features/pr-inbox.md and
// docs/features/changes.md: the PR inbox and the Changes view as a person sees them. GitHub is read into
// the Pull requests view and its groups by whose move it is; Start review and Draft replies lead to the
// two writes, Submit review and Send, each on a click; a Ticket's Changes view reads git and writes
// nothing. The five steps of the player walk the opening read, the groups, a drafted reply, a review and
// the Changes view.
//
// GitHub, the Session and the Ticket lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { PULL_REQUESTS_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={PULL_REQUESTS_SCENE} {...props} />
}
