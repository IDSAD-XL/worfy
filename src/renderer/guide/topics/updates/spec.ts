// The two diagrams of the Topic Updates (worfy-guide-refresh ticket 21), from docs/features/updates.md,
// apart from their components so the tests can read them.
//
// UPDATES_SCENE, as a person sees it: under GITHUB, main with its ci-ok; under THIS MACHINE, the check
// below it, the build below the check and the Stable copy below the build, the line an Update runs down.
// On the left, what the person sees and presses: the version chip, Settings → General → Updates, and the
// Harness the new copy installs. On the right, the Orchestrator a Wave boundary tells and the previous
// copy kept for Roll back.
//
// UPDATES_FLOW, the data flow of Under the hood: the renderer, the main process, and on the right
// GitHub, the data folder and the helper process that swaps the copy after worfy quits.
//
// A thing drawn in both has the same group in both: GitHub is `project`, as on the other Topics' diagrams;
// the Harness and the Orchestrator are `harness`, as scene-colours.ts says; worfy's own parts, its
// copies and its files are the neutral `machine`, as the block Update is on the Map of worfy.
import type { SceneSpec } from '../../scene/model'

export const UPDATES_SCENE: SceneSpec = {
  width: 880,
  height: 500,
  regions: [
    { label: 'githubRegion', x: 370, y: 24 },
    { label: 'machineRegion', x: 16, y: 136 },
  ],
  blocks: [
    // GitHub.
    { id: 'main', x: 370, y: 40, group: 'project' },
    // This Machine: the line an Update runs down.
    { id: 'check', x: 370, y: 160, group: 'machine' },
    { id: 'build', x: 370, y: 290, group: 'machine' },
    { id: 'stable', x: 370, y: 420, group: 'machine' },
    // What the person sees and presses, and the Harness.
    { id: 'chip', x: 40, y: 160, group: 'machine' },
    { id: 'settings', x: 40, y: 290, group: 'machine' },
    { id: 'harness', x: 40, y: 420, group: 'harness', topic: 'harness' },
    // The Orchestrator a Wave boundary tells, and the previous copy.
    { id: 'orchestrator', x: 700, y: 290, group: 'harness' },
    { id: 'previous', x: 700, y: 420, group: 'machine' },
  ],
  edges: [
    { from: 'main', to: 'check', label: 'headCiOk' },
    // Out of main's left side, over the chip's top: What's new reads its comparison.
    { from: 'main', to: 'chip', label: 'whatsNewEdge', fromSide: 'left', toSide: 'top' },
    { from: 'check', to: 'chip', label: 'amberDot' },
    { from: 'check', to: 'build', label: 'availableUpdate' },
    // Into the build's left side, apart from the step it shows on the chip.
    { from: 'settings', to: 'build', label: 'autoUpdateEdge', toShift: 14 },
    { from: 'build', to: 'chip', label: 'buildStep', fromShift: -14, toShift: 14 },
    { from: 'build', to: 'stable', label: 'swap' },
    { from: 'build', to: 'orchestrator', label: 'finishWave' },
    { from: 'stable', to: 'harness', label: 'installsHarness' },
    // There and back between the Stable copy and the previous copy: two level lines, apart.
    { from: 'stable', to: 'previous', label: 'becomesPrevious', fromShift: -12, toShift: -12 },
    { from: 'previous', to: 'stable', label: 'rollBackEdge', fromShift: 12, toShift: 12 },
  ],
  steps: [
    { caption: 'step1', blocks: ['main', 'check', 'chip'], edges: ['main->check', 'check->chip'] },
    { caption: 'step2', blocks: ['check', 'settings', 'build', 'chip'], edges: ['check->build', 'settings->build', 'build->chip'] },
    { caption: 'step3', blocks: ['build', 'stable', 'previous'], edges: ['build->stable', 'stable->previous'] },
    { caption: 'step4', blocks: ['stable', 'harness'] },
    { caption: 'step5', blocks: ['build', 'orchestrator'] },
    { caption: 'step6', blocks: ['settings', 'previous', 'stable'], edges: ['previous->stable'] },
    { caption: 'step7', blocks: ['main', 'chip'] },
  ],
}

export const UPDATES_FLOW: SceneSpec = {
  width: 1006,
  height: 496,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 290, y: 24 },
    { label: 'githubRegion', x: 830, y: 24 },
    { label: 'dataFolder', x: 830, y: 144 },
    { label: 'helperRegion', x: 830, y: 404 },
  ],
  blocks: [
    // The renderer.
    { id: 'store', x: 16, y: 160, group: 'machine' },
    { id: 'views', x: 16, y: 300, group: 'machine' },
    // The main process.
    { id: 'checks', x: 290, y: 40, group: 'machine' },
    { id: 'service', x: 290, y: 160, group: 'machine' },
    { id: 'builder', x: 560, y: 300, group: 'machine' },
    { id: 'restarts', x: 290, y: 420, group: 'machine' },
    // GitHub, the data folder and the helper process.
    { id: 'github', x: 830, y: 40, group: 'project' },
    { id: 'state', x: 830, y: 160, group: 'machine' },
    { id: 'clone', x: 830, y: 300, group: 'machine' },
    { id: 'helper', x: 830, y: 420, group: 'machine' },
  ],
  edges: [
    { from: 'github', to: 'checks', label: 'headCiOk' },
    { from: 'checks', to: 'service', label: 'availableUpdate' },
    // There and back between the service and state.json: two level lines, apart.
    { from: 'service', to: 'state', label: 'outcome', fromShift: -20, toShift: -20 },
    { from: 'state', to: 'service', label: 'snapshotRead', fromShift: 4, toShift: 4 },
    // Below that pair, out of the service's right side and down into the builder.
    { from: 'service', to: 'builder', label: 'builds', fromSide: 'right', toSide: 'top', fromShift: 24 },
    { from: 'builder', to: 'state', label: 'step', fromShift: -14, toShift: 24 },
    { from: 'builder', to: 'clone', label: 'fetchBuild', fromShift: 14, toShift: 14 },
    // The window: the snapshot comes, a press goes.
    { from: 'service', to: 'store', label: 'changed', fromShift: -12, toShift: -12 },
    { from: 'views', to: 'service', label: 'press', toShift: 12 },
    { from: 'store', to: 'views', label: 'draws' },
    { from: 'service', to: 'restarts', label: 'restartRollBack' },
    // There and back between Restarts and the helper: two level lines, apart.
    { from: 'restarts', to: 'helper', label: 'spawns', fromShift: -12, toShift: -12 },
    { from: 'helper', to: 'restarts', label: 'result', fromShift: 12, toShift: 12 },
  ],
}
