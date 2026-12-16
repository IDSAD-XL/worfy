// The two diagrams of the Topic Getting started (worfy-guide-refresh ticket 22), from docs/features/onboarding.md,
// apart from their components so the tests can read them: GETTING_STARTED_SCENE, the way from a fresh install to one
// merged Ticket as a person sees it (Scene.tsx), and GETTING_STARTED_FLOW, the facts that mark the steps of the panel
// in Under the hood (Flow.tsx). A thing drawn in both has the same group in both: the First run dialog and the panel
// are parts of the window, the neutral `machine`; the demo's Orchestrator is `harness` and its reviewer `agents`, as
// scene-colours.ts says; the Epic and the Ticket are `workflow`; the Demo project and its Ticket file are `project`.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const GETTING_STARTED_SCENE: SceneSpec = {
  width: 776,
  height: 416,
  // Position means belonging: First run and the panel stand above the Canvas, in a column of their own;
  // the Orchestrator, its reviewer, the Epic and the Ticket lie on the Canvas of the Demo project.
  regions: [{ label: 'aboveCanvas', x: 16, y: 24 }],
  frames: [
    { block: 'demo', kind: 'canvas', x: 196, y: 40, width: 560, height: 360 },
    { block: 'epic', kind: 'epic', x: 316, y: 104, width: 420, height: 130 },
  ],
  blocks: [
    // Above the Canvas: the welcome page, the checks and the panel, top to bottom.
    { id: 'welcome', x: 16, y: 40, group: 'machine' },
    { id: 'firstRun', x: 16, y: 170, group: 'machine' },
    { id: 'panel', x: 16, y: 300, group: 'machine' },
    // The Canvas of the Demo project: the Epic todo with Ticket 01, the Orchestrator and its reviewer.
    { id: 'demo', x: 212, y: 24, group: 'project', topic: 'projects', page: page('projects'), shape: 'tab', width: 128 },
    { id: 'epic', x: 332, y: 88, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'tab', width: 96 },
    { id: 'ticket', x: 436, y: 140, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'orchestrator', x: 336, y: 300, group: 'harness', topic: 'harness', page: page('harness') },
    { id: 'reviewer', x: 576, y: 300, group: 'agents' },
  ],
  edges: [
    // Down the column: the welcome page to the checks, a passing report to step 1.
    { from: 'welcome', to: 'firstRun', label: 'next' },
    { from: 'firstRun', to: 'panel', label: 'marksStep1' },
    // Level into the Canvas: the buttons of steps 3 and 4 put a text into the Orchestrator's field.
    { from: 'panel', to: 'orchestrator', label: 'readyText' },
    { from: 'orchestrator', to: 'reviewer', label: 'starts' },
    // Up into the Ticket's bottom, apart: the Orchestrator ships it, the reviewer reviews it.
    { from: 'orchestrator', to: 'ticket', label: 'shipsIt', fromSide: 'top', toSide: 'bottom', toShift: -30 },
    { from: 'reviewer', to: 'ticket', label: 'reviewsIt', fromSide: 'top', toSide: 'bottom', toShift: 30 },
  ],
  steps: [
    { caption: 'step1', blocks: ['welcome', 'firstRun'] },
    { caption: 'step2', blocks: ['firstRun', 'panel'] },
    { caption: 'step3', blocks: ['panel'] },
    // The facts the steps mark themselves by: the checks, the Orchestrator's turn, the Ticket's Stages.
    { caption: 'step4', blocks: ['panel', 'firstRun', 'orchestrator', 'ticket'], edges: [] },
    { caption: 'step5', blocks: ['panel', 'demo', 'epic', 'ticket'], edges: [] },
    { caption: 'step6', blocks: ['panel', 'orchestrator', 'ticket', 'reviewer'] },
    { caption: 'step7', blocks: ['panel', 'demo', 'ticket'], edges: [] },
  ],
}

export const GETTING_STARTED_FLOW: SceneSpec = {
  width: 1014,
  height: 504,
  // The demo's Orchestrator is a Claude Code process, in a column of its own; the marks file lives in the
  // Harness home and the Ticket file in the demo's folder, each under its own title.
  regions: [
    { label: 'main', x: 290, y: 24 },
    { label: 'claude', x: 16, y: 150 },
    { label: 'harnessHome', x: 16, y: 284 },
    { label: 'demoFolder', x: 16, y: 414 },
    { label: 'window', x: 838, y: 150 },
  ],
  blocks: [
    // Outside main: the Orchestrator, the marks file and the Ticket file.
    { id: 'orchestrator', x: 16, y: 166, group: 'harness' },
    { id: 'marks', x: 16, y: 300, group: 'harness' },
    { id: 'ticketFile', x: 16, y: 430, group: 'project' },
    // The main process: the facts, GettingStartedProgress between them, the checks and the state file.
    { id: 'projects', x: 290, y: 40, group: 'machine' },
    { id: 'progress', x: 290, y: 166, group: 'machine' },
    { id: 'stages', x: 290, y: 366, group: 'workflow' },
    { id: 'checks', x: 564, y: 40, group: 'machine' },
    { id: 'state', x: 564, y: 166, group: 'machine' },
    // The window.
    { id: 'panel', x: 838, y: 166, group: 'machine' },
  ],
  edges: [
    // A report of the checks marks step 1 in the state itself (noteFirstRunReport), not through the progress.
    { from: 'checks', to: 'state', label: 'reportMarks' },
    // Three facts into the progress: the list from above, a turn from the left, the Stages from below.
    { from: 'projects', to: 'progress', label: 'theList' },
    { from: 'orchestrator', to: 'progress', label: 'turnEnds' },
    { from: 'stages', to: 'progress', label: 'stagesIn' },
    // The Orchestrator writes the marks with the Harness's script; the Stages read them and the Ticket's Status, apart.
    { from: 'orchestrator', to: 'marks', label: 'ticketMark', fromShift: 40, toShift: 40 },
    { from: 'marks', to: 'stages', label: 'markRows', toShift: -12 },
    { from: 'ticketFile', to: 'stages', label: 'statusLine', toShift: 12 },
    { from: 'progress', to: 'state', label: 'marksStep' },
    // There and back between the state and the panel: two level lines, apart.
    { from: 'state', to: 'panel', label: 'changed', fromShift: -12, toShift: -12 },
    { from: 'panel', to: 'state', label: 'showHide', fromShift: 12, toShift: 12 },
  ],
}
