// The Topic Terminal (worfy-guide ticket 13, worfy-guide-refresh ticket 24), from docs/features/terminal.md:
// the Terminal as a person sees it. On the Canvas, the Terminal Node; outside it, the shell it runs in the
// Project folder, another screen that opens the same shell, Terminal AI, which asks a Claude Code process
// of its own and pauses near the Limits, and a Session's chat whose command block runs in a Snippet
// terminal. The six steps of the player walk the start, a shell that outlives its view and how closing
// ends it, several screens, the grey text of Terminal AI, Fix, and Run on a command block.
//
// The Canvas tab, the Limits and the Session chat lead to their Topics; the other blocks only highlight.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import { TERMINAL_SCENE } from './spec'

export default function Scene(props: SceneProps) {
  return <LivingScene spec={TERMINAL_SCENE} {...props} />
}
