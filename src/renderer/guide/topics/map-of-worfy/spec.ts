// The diagram of the Map of worfy (worfy-guide ticket 05), apart from its component so the tests can
// read it: where every block stands, where it leads, the Edges and the steps. Scene.tsx draws it.
//
// Four areas, as the style of the epic's spec names them, and the position says which one a block is
// in: above the caption "THIS MACHINE" only the Linked machine ("OTHER MACHINE"); below it everything
// of this Machine — the column of the Machine, the Project, the Profile, the Harness and the Gate, the
// Canvas frame, on the right, under "NOT NODES", Autopilot and Limits with what else works beside
// Autopilot (Run history, Schedule, Assistant), and under "AROUND THE CANVAS" the band of the other
// features that are not Nodes (worfy-guide-refresh 25). The blocks of the twelve Topics of
// worfy-guide-refresh 11–22 have no Edges: none of their pages names a link to another block that this
// layout could draw without crossing a block, and their notes and the steps say how they fit.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const MAP_SPEC: SceneSpec = {
  width: 976,
  height: 900,
  regions: [
    { label: 'otherMachine', x: 16, y: 18 },
    { label: 'thisMachine', x: 16, y: 112 },
    { label: 'notNodes', x: 800, y: 160 },
    { label: 'aroundCanvas', x: 16, y: 708 },
  ],
  frames: [
    { block: 'canvas', kind: 'canvas', x: 320, y: 140, width: 432, height: 534 },
    { block: 'epic', kind: 'epic', x: 332, y: 200, width: 408, height: 128 },
  ],
  blocks: [
    // The other Machine.
    { id: 'linked', x: 16, y: 28, group: 'machine', topic: 'link', page: page('link') },
    // This Machine, outside the Canvas: the Machine, the Project and the Harness.
    { id: 'machine', x: 16, y: 124, group: 'machine', topic: 'the-window-and-your-data', page: page('storage-and-diagnostics') },
    { id: 'project', x: 16, y: 234, group: 'project', topic: 'projects', page: page('projects') },
    { id: 'profile', x: 16, y: 344, group: 'harness', topic: 'harness', page: page('harness') },
    { id: 'harness', x: 16, y: 454, group: 'harness', topic: 'harness', page: page('harness') },
    { id: 'gate', x: 16, y: 564, group: 'harness', topic: 'gate-and-github', page: page('gate-and-github') },
    // The Canvas and what lies on it.
    { id: 'canvas', x: 336, y: 124, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'epic', x: 348, y: 184, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'tab', width: 72 },
    { id: 'wave', x: 600, y: 187, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'chip', width: 128 },
    { id: 'ticket', x: 360, y: 244, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'session', x: 336, y: 384, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'subagent', x: 576, y: 384, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'card', x: 336, y: 496, group: 'tools', topic: 'cards', page: page('cards') },
    { id: 'browser', x: 512, y: 496, group: 'tools', topic: 'browser', page: page('browser') },
    // A Product Session is a Session Node on the Canvas (product-session.md:22-23).
    { id: 'productSession', x: 336, y: 600, group: 'agents', topic: 'product-session', page: page('product-session') },
    { id: 'terminal', x: 576, y: 600, group: 'tools', topic: 'terminal', page: page('terminal') },
    // This Machine, not Nodes: Autopilot and the Limits it waits for, then what else works beside it.
    { id: 'autopilot', x: 800, y: 171, group: 'workflow', topic: 'autopilot', page: page('autopilot') },
    { id: 'limits', x: 800, y: 300, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'runHistory', x: 800, y: 410, group: 'workflow', topic: 'run-history', page: page('flight-recorder') },
    { id: 'schedule', x: 800, y: 520, group: 'agents', topic: 'schedules', page: page('schedules') },
    { id: 'assistant', x: 800, y: 630, group: 'agents', topic: 'assistant', page: page('assistant') },
    // Around the Canvas: the app itself in the column of the Machine; what a Session runs on and is given;
    // what stands around a finished change.
    { id: 'gettingStarted', x: 16, y: 720, group: 'machine', topic: 'getting-started', page: page('onboarding') },
    { id: 'vendor', x: 216, y: 720, group: 'agents', topic: 'vendors', page: page('vendors') },
    { id: 'integration', x: 416, y: 720, group: 'tools', topic: 'integrations', page: page('integrations') },
    { id: 'masking', x: 616, y: 720, group: 'agents', topic: 'masking', page: page('masking') },
    { id: 'update', x: 16, y: 830, group: 'machine', topic: 'updates', page: page('updates') },
    { id: 'pullRequests', x: 216, y: 830, group: 'workflow', topic: 'pull-requests', page: page('pr-inbox') },
    { id: 'codeStory', x: 416, y: 830, group: 'workflow', topic: 'code-stories', page: page('code-stories') },
    { id: 'evidence', x: 616, y: 830, group: 'workflow', topic: 'evidence-and-acceptance', page: page('evidence') },
  ],
  edges: [
    // No label: the Linked machine's note says it.
    { from: 'linked', to: 'machine', fromShift: 44, toShift: 44 },
    // Into the tab from above: the Project's Edge enters it from the left.
    { from: 'linked', to: 'canvas', label: 'opensIfAllowed', toSide: 'top' },
    { from: 'machine', to: 'project', label: 'hosts' },
    { from: 'project', to: 'canvas', label: 'hasOne' },
    // Round the right of the Project and the Profile, between the column and the Canvas.
    { from: 'machine', to: 'harness', label: 'onePerMachine', fromSide: 'right', toSide: 'right', fromShift: 12, toShift: -14, labelAt: 0.34 },
    { from: 'harness', to: 'profile', label: 'runsBy' },
    { from: 'profile', to: 'project', label: 'describes' },
    { from: 'harness', to: 'session', label: 'guides', fromShift: 14, labelAt: 0.44 },
    { from: 'harness', to: 'gate', label: 'includes' },
    // Into the chip from below, not along the Epic frame's top edge.
    { from: 'ticket', to: 'wave', label: 'readyNow', fromSide: 'right', toSide: 'bottom' },
    { from: 'autopilot', to: 'wave', label: 'runsWaves', labelAt: 0.31 },
    { from: 'autopilot', to: 'limits', label: 'waitsForReset' },
    { from: 'session', to: 'subagent', label: 'starts' },
    { from: 'session', to: 'ticket', label: 'binding', toShift: -30 },
    { from: 'subagent', to: 'ticket', label: 'binding', toShift: 30 },
    { from: 'session', to: 'card', label: 'mayChange', fromShift: -40 },
    { from: 'session', to: 'browser', label: 'signedIn', fromShift: 40 },
  ],
  steps: [
    { caption: 'step1', blocks: ['epic', 'ticket', 'wave', 'autopilot', 'limits'] },
    { caption: 'step2', blocks: ['harness', 'profile', 'project', 'gate', 'session', 'subagent', 'ticket'] },
    { caption: 'step3', blocks: ['session', 'card', 'browser', 'terminal'] },
    { caption: 'step4', blocks: ['session', 'productSession', 'vendor', 'integration', 'masking'] },
    { caption: 'step5', blocks: ['autopilot', 'runHistory', 'schedule', 'assistant'] },
    { caption: 'step6', blocks: ['ticket', 'pullRequests', 'codeStory', 'evidence'] },
    { caption: 'step7', blocks: ['machine', 'gettingStarted', 'update'] },
  ],
}
