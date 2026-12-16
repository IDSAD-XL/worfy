// The two diagrams of the Topic Autopilot (worfy-guide ticket 06), apart from their components so
// the tests can read them: AUTOPILOT_SCENE, one run as a person sees it (Scene.tsx), and
// AUTOPILOT_FLOW, the data flow of a run in Under the hood (Flow.tsx). A thing drawn in both has the
// same group in both, so the same colour: the Orchestrator is `harness`, as scene-colours.ts says,
// and worfy's own code of a run (the run, its cycle, the launcher, the approval policy) is `workflow`.
//
// worfy-guide-refresh ticket 06 brought both up to the pages of 2026-12: the Modes of the
// Orchestrator (its own settings, so they stand right under its Node, with no Edge), Needs you of
// the Project panel that a run leaves things to, and the journal read back as the run's checkpoint
// after a restart. Every block is placed so that no label lit at once — a step, or a block under the
// pointer — covers another lit label or a block, in English and Russian
// (test/unit/guide-autopilot.test.tsx computes it).
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const AUTOPILOT_SCENE: SceneSpec = {
  width: 1116,
  height: 520,
  regions: [{ label: 'notNodes', x: 740, y: 68 }],
  frames: [
    { block: 'canvas', kind: 'canvas', x: 16, y: 32, width: 600, height: 440 },
    { block: 'epic', kind: 'epic', x: 36, y: 96, width: 560, height: 124 },
  ],
  blocks: [
    // On the Canvas: the Epic frame with its Tickets and Wave, the Orchestrator with its Modes and its
    // implementers.
    { id: 'canvas', x: 32, y: 16, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'epic', x: 52, y: 80, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'tab', width: 72 },
    { id: 'wave', x: 420, y: 83, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'chip', width: 150 },
    { id: 'tickets', x: 64, y: 140, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'implementers', x: 64, y: 300, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'orchestrator', x: 392, y: 300, group: 'harness', topic: 'sessions', page: page('sessions') },
    // The Modes button under the Orchestrator's input field, whose settings the Project keeps: the
    // Orchestrator's own, so in its group and right under it.
    { id: 'modes', x: 392, y: 380, group: 'harness', page: page('orchestrator-modes') },
    // Not Nodes: the run, the Limits it waits for, its journal, and Needs you of the Project panel.
    { id: 'limits', x: 740, y: 80, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'autopilot', x: 740, y: 300, group: 'workflow' },
    { id: 'journal', x: 740, y: 444, group: 'machine', topic: 'run-history', page: page('flight-recorder') },
    { id: 'needsYou', x: 940, y: 190, group: 'project', page: page('project-panel') },
  ],
  edges: [
    // Into the chip from below, side by side.
    { from: 'tickets', to: 'wave', label: 'readyNow', fromSide: 'right', toSide: 'bottom', toShift: -30 },
    { from: 'autopilot', to: 'wave', label: 'takes', fromSide: 'top', toSide: 'bottom', fromShift: -40, toShift: 30 },
    // There and back between Autopilot and the Orchestrator: two level lines, apart.
    { from: 'autopilot', to: 'orchestrator', label: 'sendsRunWave', fromShift: -12, toShift: -12, labelAt: 0.35 },
    { from: 'orchestrator', to: 'autopilot', label: 'turnEnded', fromShift: 12, toShift: 12, labelAt: 0.63 },
    { from: 'orchestrator', to: 'implementers', label: 'startsInBackground' },
    { from: 'implementers', to: 'tickets', label: 'workOn' },
    { from: 'autopilot', to: 'limits', label: 'waitsForReset', fromShift: 20, toShift: 20 },
    // Down to the journal and back up after a restart: two upright lines far enough apart for both
    // labels side by side.
    { from: 'autopilot', to: 'journal', label: 'records', fromShift: 70, toShift: 70 },
    { from: 'journal', to: 'autopilot', label: 'readBack', fromShift: -70, toShift: -70 },
    // Up and right, so the label stands clear of both blocks.
    { from: 'autopilot', to: 'needsYou', label: 'leavesToYou', fromSide: 'right', toSide: 'bottom' },
  ],
  steps: [
    { caption: 'step1', blocks: ['epic', 'tickets', 'wave', 'autopilot'] },
    { caption: 'step2', blocks: ['autopilot', 'orchestrator', 'modes'], edges: ['autopilot->orchestrator'] },
    { caption: 'step3', blocks: ['orchestrator', 'implementers', 'tickets'] },
    { caption: 'step4', blocks: ['orchestrator', 'tickets', 'wave', 'autopilot'], edges: ['orchestrator->autopilot', 'tickets->wave', 'autopilot->wave'] },
    { caption: 'step5', blocks: ['autopilot', 'limits', 'orchestrator', 'modes'], edges: ['autopilot->limits'] },
    { caption: 'step6', blocks: ['autopilot', 'journal'], edges: ['autopilot->journal', 'journal->autopilot'] },
    { caption: 'step7', blocks: ['autopilot', 'needsYou'], edges: ['autopilot->needsYou'] },
  ],
}

export const AUTOPILOT_FLOW: SceneSpec = {
  width: 1040,
  height: 510,
  blocks: [
    { id: 'button', x: 40, y: 20, group: 'workflow' },
    { id: 'ipc', x: 40, y: 160, group: 'machine' },
    { id: 'watch', x: 40, y: 380, group: 'project' },
    { id: 'cycle', x: 320, y: 20, group: 'workflow' },
    { id: 'run', x: 320, y: 160, group: 'workflow' },
    { id: 'journal', x: 320, y: 430, group: 'machine' },
    { id: 'launcher', x: 600, y: 250, group: 'workflow' },
    { id: 'power', x: 600, y: 430, group: 'machine' },
    { id: 'session', x: 860, y: 250, group: 'harness' },
    { id: 'policy', x: 860, y: 430, group: 'workflow' },
  ],
  edges: [
    // Down and back up between the button and IPC, far enough apart for both labels side by side.
    { from: 'button', to: 'ipc', label: 'start', fromShift: -60, toShift: -60 },
    { from: 'ipc', to: 'button', label: 'changed', fromShift: 60, toShift: 60 },
    { from: 'ipc', to: 'run', label: 'checks', fromShift: -10, toShift: -10 },
    { from: 'run', to: 'ipc', label: 'newState', fromShift: 10, toShift: 10 },
    { from: 'run', to: 'cycle', label: 'event', fromShift: -70, toShift: -70 },
    { from: 'cycle', to: 'run', label: 'effects', fromShift: 70, toShift: 70 },
    { from: 'run', to: 'launcher', label: 'sendWave', fromSide: 'right', toSide: 'left', fromShift: 4 },
    { from: 'launcher', to: 'session', label: 'text' },
    // Up and over the launcher, into the run's right side above the Edge to the launcher.
    { from: 'session', to: 'run', label: 'events', fromSide: 'top', toSide: 'right', toShift: -18 },
    { from: 'watch', to: 'run', label: 'ticketsChanged', fromSide: 'right', toSide: 'bottom', toShift: -40 },
    // Down to the journal and back up after a restart, either side of the watch's arrowhead.
    { from: 'run', to: 'journal', label: 'lines', fromSide: 'bottom', toSide: 'top', fromShift: 30, toShift: 30 },
    { from: 'journal', to: 'run', label: 'checkpoint', fromSide: 'top', toSide: 'bottom', fromShift: -70, toShift: -70 },
    // From the run's bottom right down to keep-awake, under the launcher.
    { from: 'run', to: 'power', label: 'keepAwake', fromSide: 'bottom', toSide: 'top', fromShift: 60 },
    // There and back between the Session and the policy below it, far enough apart for both labels.
    { from: 'session', to: 'policy', label: 'request', fromShift: -50, toShift: -50 },
    { from: 'policy', to: 'session', label: 'decision', fromShift: 50, toShift: 50 },
  ],
  steps: [
    { caption: 'step1', blocks: ['button', 'ipc', 'run'], edges: ['button->ipc', 'ipc->run'] },
    { caption: 'step2', blocks: ['run', 'session', 'journal', 'power', 'watch'], edges: ['run->journal', 'run->power', 'watch->run'] },
    { caption: 'step3', blocks: ['run', 'cycle', 'launcher', 'session'], edges: ['run->cycle', 'cycle->run', 'run->launcher', 'launcher->session'] },
    { caption: 'step4', blocks: ['session', 'watch', 'run', 'ipc', 'button'], edges: ['session->run', 'watch->run', 'run->ipc', 'ipc->button'] },
    { caption: 'step5', blocks: ['session', 'policy'], edges: ['session->policy', 'policy->session'] },
    { caption: 'step6', blocks: ['journal', 'run'], edges: ['journal->run'] },
  ],
}
