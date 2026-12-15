// The data flow of the Story view (worfy-guide-refresh ticket 17), the diagram of the Topic's Under the
// hood, from the two "Data flow" paragraphs of docs/features/code-stories.md. story-check checks the story
// files; the watcher lets them through and the reader lists them with the Epic; the view opens a file with
// stories.read, asks stories.code for each step's code from git, builds a story with stories.make (a
// one-off request of the Vendor) and keeps questions and marks through stories.ask and its siblings in
// stories.json. Labelled from the texts' `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { CODE_STORIES_FLOW } from './spec'

export default function Flow(props: SceneProps) {
  return <LivingScene spec={CODE_STORIES_FLOW} {...props} />
}
