// The diagram of the Topic Sessions (worfy-guide ticket 08, worfy-guide-refresh ticket 01), from
// docs/features/sessions.md and docs/features/transcripts-and-usage.md, in the Living Canvas style of the
// worfy-guide spec. On the Canvas frame lie the Nodes of Sessions: the Orchestrator, a Session with the
// Subagent it started to its right, and a read-only Session started outside worfy. Outside the Canvas: the
// agent of the Session's Vendor (Claude Code or Codex), the folder Claude Code keeps its transcripts in
// (Claude home), the Codex threads worfy asks Codex for, the Transcript on screen, the Limits in the
// toolbar, and a terminal or Claude desktop, which start Sessions too. The steps walk a message and the
// Vendor, the Transcript, Subagents, Sessions from outside, the Limits and the continuation after a restart.
// worfy-guide-refresh ticket 23: the blocks that name a feature with a Topic of its own open it — the Vendor's
// agent (Vendors), a Product Session on the Canvas, Masking under the Transcript and Run history.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import type { SceneSpec } from '../../scene/model'

const SESSIONS_SPEC: SceneSpec = {
  width: 976,
  height: 676,
  frames: [{ block: 'canvas', kind: 'canvas', x: 16, y: 40, width: 420, height: 530 }],
  blocks: [
    // On the Canvas.
    { id: 'canvas', x: 32, y: 24, group: 'project', topic: 'canvas', page: 'docs/features/canvas.md', shape: 'tab', width: 92 },
    { id: 'orchestrator', x: 40, y: 80, group: 'harness' },
    { id: 'session', x: 40, y: 200, group: 'agents' },
    { id: 'subagent', x: 256, y: 296, group: 'agents' },
    { id: 'readOnly', x: 40, y: 490, group: 'agents' },
    // A Product Session is a Node of its own, high on the right, above the Orchestrator's Edge to the agent.
    { id: 'productSession', x: 256, y: 52, group: 'agents', topic: 'product-session', page: 'docs/features/product-session.md' },
    // Outside the Canvas: the Vendor's agent and what it writes, left; what the person sees and the other
    // programs that start Sessions, right.
    { id: 'vendor', x: 517, y: 200, group: 'agents', width: 166, topic: 'vendors', page: 'docs/features/vendors.md' },
    { id: 'claudeHome', x: 520, y: 380, group: 'machine' },
    { id: 'limits', x: 800, y: 80, group: 'machine' },
    { id: 'transcript', x: 800, y: 200, group: 'project' },
    // Under the Transcript: Masking of a pasted text, before it reaches the input field.
    { id: 'masking', x: 800, y: 290, group: 'agents', topic: 'masking', page: 'docs/features/masking.md' },
    { id: 'outside', x: 800, y: 380, group: 'tools' },
    { id: 'codexThreads', x: 800, y: 490, group: 'machine' },
    // Run history opens a turn of a Session in its Sequence.
    { id: 'runHistory', x: 800, y: 600, group: 'workflow', topic: 'run-history', page: 'docs/features/flight-recorder.md' },
  ],
  edges: [
    // Out of the lower half of the Orchestrator's right side, under the Product Session.
    { from: 'orchestrator', to: 'vendor', label: 'messages', fromShift: 10, toShift: -12 },
    { from: 'session', to: 'vendor', label: 'messages', toShift: 10 },
    // Down out of the Session's Node, so the Edge does not leave it where its message does.
    { from: 'session', to: 'subagent', label: 'starts', fromSide: 'bottom', toSide: 'left', fromShift: 30 },
    { from: 'vendor', to: 'transcript', label: 'liveEvents' },
    // Up and over to the Limits, apart from the Edge to the Transcript.
    { from: 'vendor', to: 'limits', label: 'reports', fromSide: 'top', toSide: 'left' },
    { from: 'vendor', to: 'claudeHome', label: 'writes', fromShift: -30, toShift: -30 },
    // Out of Claude home's right side, above the Edge that comes in from outside, into the lower half of the
    // Transcript's left side: clear of Masking under the Transcript.
    { from: 'claudeHome', to: 'transcript', label: 'readsFile', fromSide: 'right', toSide: 'left', fromShift: -18, toShift: 18 },
    { from: 'outside', to: 'claudeHome', label: 'writesToo' },
    { from: 'outside', to: 'codexThreads', label: 'codexWrites' },
    // Both sources of read-only Nodes enter its right side, apart.
    { from: 'claudeHome', to: 'readOnly', label: 'readOnlyNode', toShift: -12, labelAt: 0.54 },
    { from: 'codexThreads', to: 'readOnly', label: 'codexNode', toShift: 12, labelAt: 0.37 },
    { from: 'readOnly', to: 'session', label: 'resume', fromShift: -30, toShift: -30 },
  ],
  steps: [
    { caption: 'step1', blocks: ['orchestrator', 'session', 'vendor'] },
    { caption: 'step2', blocks: ['vendor', 'claudeHome', 'transcript'] },
    { caption: 'step3', blocks: ['session', 'subagent'] },
    { caption: 'step4', blocks: ['outside', 'claudeHome', 'codexThreads', 'readOnly', 'session'] },
    { caption: 'step5', blocks: ['vendor', 'limits'] },
    { caption: 'step6', blocks: ['orchestrator', 'session', 'vendor'] },
  ],
}

export default function Scene(props: SceneProps) {
  return <LivingScene spec={SESSIONS_SPEC} {...props} />
}
