// The way from an event to a wake and a proposal (worfy-guide-refresh ticket 14), the diagram of the Topic's Under
// the hood, from the "How it works" paragraphs of docs/features/assistant.md. The attention core in main turns the
// events of the Projects and what the checks of Slack and Jira read into items; the decision to wake takes the items
// that wait and asks the Limits, then starts a new Session of Claude Code. The Session's only tools are those of
// worfy-app: action_run reaches the closed list, and its proposals reach the view main builds, which the section only
// draws. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { ASSISTANT_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={ASSISTANT_FLOW} {...props} />
}
