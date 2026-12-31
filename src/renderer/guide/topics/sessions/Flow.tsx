// The data-flow diagram of Under the hood of the Topic Sessions (worfy-guide ticket 08, worfy-guide-refresh
// ticket 01), from the "Data flow" paragraphs of docs/features/sessions.md and
// docs/features/transcripts-and-usage.md. Three columns: the renderer, the main process, and the agent of the
// Session's Vendor (Claude Code or Codex) with Claude home. A message goes out on agent.send into the
// Session's process; its events come back on agent.event. The transcript comes back through
// claudeHome.transcript, read from Claude home; the Subagents through claudeHome.subagents, and the Limits
// through limits.changed. A Codex thread's history is not drawn: a short-lived codex app-server of its own
// reads it, not the Session's process (review round 1), and a block for it in the agent's column would cross
// the Edges of Claude home; the description says it in words. Labelled from the Topic's
// `underTheHood.flow.labels`.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import type { SceneSpec } from '../../scene/model'

const SESSIONS_FLOW_SPEC: SceneSpec = {
  width: 976,
  height: 476,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 408, y: 24 },
    { label: 'agent', x: 800, y: 24 },
  ],
  blocks: [
    // The renderer.
    { id: 'bars', x: 16, y: 40, group: 'machine' },
    { id: 'store', x: 16, y: 160, group: 'project' },
    { id: 'view', x: 16, y: 280, group: 'project' },
    { id: 'tree', x: 16, y: 400, group: 'project' },
    // The main process.
    { id: 'tracker', x: 408, y: 40, group: 'machine' },
    { id: 'session', x: 408, y: 160, group: 'agents' },
    { id: 'reader', x: 408, y: 280, group: 'agents' },
    { id: 'subagents', x: 408, y: 400, group: 'agents' },
    // The Vendor's agent and Claude home.
    { id: 'process', x: 794, y: 160, group: 'agents', width: 166 },
    { id: 'home', x: 800, y: 340, group: 'machine' },
  ],
  edges: [
    // Out: the message, from the input field to the process.
    { from: 'view', to: 'session', label: 'send', fromShift: -12, toShift: 14 },
    { from: 'session', to: 'process', label: 'input', fromShift: -12, toShift: -12 },
    // Back: the live events, the transcript, the Subagents and the Limits.
    { from: 'process', to: 'session', label: 'messages', fromShift: 12, toShift: 12 },
    { from: 'session', to: 'store', label: 'event', fromShift: -12, toShift: -12 },
    { from: 'session', to: 'tracker', label: 'rateLimit' },
    { from: 'tracker', to: 'bars', label: 'changed' },
    { from: 'store', to: 'view', label: 'live' },
    { from: 'process', to: 'home', label: 'writes', fromShift: 3 },
    { from: 'home', to: 'reader', label: 'lines', fromShift: -10 },
    { from: 'reader', to: 'view', label: 'transcript', toShift: 10 },
    { from: 'home', to: 'subagents', label: 'appended', fromShift: 10 },
    { from: 'subagents', to: 'tree', label: 'subagentsCall' },
  ],
}

export default function Flow(props: SceneProps) {
  return <LivingScene spec={SESSIONS_FLOW_SPEC} {...props} />
}
