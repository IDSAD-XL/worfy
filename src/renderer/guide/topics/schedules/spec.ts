// The two diagrams of the Topic Schedules (worfy-guide-refresh ticket 13), from docs/features/schedules.md, apart from
// their components so the tests can read them: SCHEDULES_SCENE, a Schedule as a person meets it (Scene.tsx), and
// SCHEDULES_FLOW, the data flow of Under the hood (Flow.tsx). A thing drawn in both has the same group in both: the
// Schedule and the Session of a run are `agents`, as the Map's Schedule block is; what worfy keeps or counts for them on
// this Machine (the view, the store, the dates, the History) is `machine`; the run's worktree and the Needs you of the
// Project panel are the Project's, `project`.
import type { SceneSpec } from '../../scene/model'

export const SCHEDULES_SCENE: SceneSpec = {
  width: 976,
  height: 420,
  // The Session of a run is a Node on the Project's Canvas (schedules.md:4-5): it lies inside the Canvas frame. The
  // frame is as narrow as the run allows, so the labels of the Edges that leave it stand off its lines.
  frames: [{ block: 'canvas', kind: 'canvas', x: 535, y: 40, width: 190, height: 200 }],
  blocks: [
    // Where a Schedule is made: the Schedules view with its editor, and the Assistant's chat.
    { id: 'view', x: 16, y: 60, group: 'machine' },
    { id: 'assistant', x: 16, y: 250, group: 'agents', topic: 'assistant', page: 'docs/features/assistant.md' },
    // The Schedule, and the Needs you of the Project panel under it.
    { id: 'schedule', x: 230, y: 155, group: 'agents' },
    { id: 'needsYou', x: 230, y: 330, group: 'project', topic: 'sessions', page: 'docs/features/project-panel.md' },
    // On the Canvas: the Session of a run.
    { id: 'canvas', x: 547, y: 24, group: 'project', topic: 'canvas', page: 'docs/features/canvas.md', shape: 'tab', width: 92 },
    { id: 'run', x: 555, y: 115, group: 'agents' },
    // Outside the Canvas: the run's History beside it; the Limits checked before it and its worktree below.
    { id: 'history', x: 800, y: 115, group: 'machine' },
    { id: 'limits', x: 555, y: 340, group: 'machine', topic: 'sessions', page: 'docs/features/transcripts-and-usage.md' },
    { id: 'worktree', x: 800, y: 340, group: 'project' },
  ],
  edges: [
    // Both ways into the Schedule end in an Accept; they enter its left side apart.
    { from: 'view', to: 'schedule', label: 'accept', toShift: -10 },
    { from: 'assistant', to: 'schedule', label: 'acceptOnCard', toShift: 10 },
    { from: 'schedule', to: 'needsYou', label: 'waits' },
    // There and back between the Schedule and a run: two lines, apart.
    { from: 'schedule', to: 'run', label: 'atItsDate', fromShift: -12, toShift: -12 },
    { from: 'run', to: 'schedule', label: 'threeFailed', fromShift: 12, toShift: 12 },
    { from: 'run', to: 'history', label: 'aLine' },
    { from: 'limits', to: 'run', label: 'mayHold' },
    // Out of the run's bottom, right of the Limits' line, under the frame into the worktree's left side.
    { from: 'run', to: 'worktree', label: 'worksIn', fromSide: 'bottom', toSide: 'left', fromShift: 50 },
  ],
  steps: [
    { caption: 'step1', blocks: ['view', 'assistant', 'schedule'] },
    { caption: 'step2', blocks: ['view', 'schedule', 'needsYou'], edges: ['view->schedule', 'schedule->needsYou'] },
    { caption: 'step3', blocks: ['schedule', 'canvas', 'run', 'worktree', 'limits'], edges: ['schedule->run', 'run->worktree', 'limits->run'] },
    { caption: 'step4', blocks: ['run', 'worktree', 'history'], edges: ['run->history'] },
    { caption: 'step5', blocks: ['run', 'schedule', 'needsYou'], edges: ['run->schedule', 'schedule->needsYou'] },
  ],
}

export const SCHEDULES_FLOW: SceneSpec = {
  width: 976,
  height: 480,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 300, y: 24 },
    { label: 'project', x: 800, y: 24 },
  ],
  blocks: [
    // The renderer: the editor (and the chat's card) that Accepts, the view that reads the History.
    { id: 'editor', x: 16, y: 60, group: 'machine' },
    { id: 'view', x: 16, y: 330, group: 'machine' },
    // The main process: the store and the dates above, the checks and the scheduler between, the run and its lines below.
    { id: 'store', x: 300, y: 60, group: 'machine' },
    { id: 'recurrence', x: 540, y: 60, group: 'machine' },
    { id: 'checks', x: 300, y: 195, group: 'machine' },
    { id: 'scheduler', x: 540, y: 195, group: 'machine' },
    { id: 'history', x: 300, y: 330, group: 'machine' },
    { id: 'run', x: 540, y: 330, group: 'agents' },
    // In the Project: the run's worktree and its Session.
    { id: 'worktree', x: 800, y: 250, group: 'project' },
    { id: 'session', x: 800, y: 400, group: 'agents' },
  ],
  edges: [
    { from: 'editor', to: 'store', label: 'accept' },
    { from: 'store', to: 'recurrence', label: 'rule' },
    { from: 'recurrence', to: 'scheduler', label: 'nextDate' },
    { from: 'scheduler', to: 'run', label: 'starts' },
    { from: 'store', to: 'checks', label: 'fingerprint' },
    // Into the run's left side above the line that leaves it for the History.
    { from: 'checks', to: 'run', label: 'passOrSkip', toShift: -14 },
    { from: 'run', to: 'history', label: 'outcome', fromShift: 12, toShift: 12 },
    { from: 'history', to: 'view', label: 'historyChannel', fromShift: 12, toShift: 12 },
    { from: 'run', to: 'worktree', label: 'worktreeAdd', fromShift: -12 },
    { from: 'run', to: 'session', label: 'firstMessage', fromShift: 12 },
  ],
}
