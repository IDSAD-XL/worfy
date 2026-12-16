// The two diagrams of the Topic Projects (worfy-guide ticket 16, brought up to date by
// worfy-guide-refresh ticket 07), from docs/features/projects.md and docs/features/human-review.md,
// apart from their components so a check can read them: PROJECTS_SCENE, Projects as a person sees them
// (Scene.tsx), and PROJECTS_FLOW, the data flow of Under the hood (Flow.tsx). A thing drawn in both has
// the same group in both: worfy's window and its data folder are the neutral `machine`, the Harness,
// the Profile and the Orchestrator are `harness`, the repository is `project`, the Workflow folder is
// `workflow`, as scene-colours.ts says.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

/**
 * Four columns: "Add project" with its account step and the Harness it writes through; the Projects
 * list under the toolbar's Pause, with the two items of a row's menu that this Topic shows; Project
 * settings with Edit profile and the Team reviewer; and the Canvas frame, where the Orchestrator and the
 * HANDOFF Node lie. The Profile, the Workflow folder, the repository and the ADR section are the bottom
 * rows. Edit profile writes the Profile and moves the Workflow folder; the Edge from the Workflow folder
 * to the HANDOFF Node runs up the gap between the third and the fourth column, clear of the Team reviewer.
 */
export const PROJECTS_SCENE: SceneSpec = {
  width: 1016,
  height: 630,
  frames: [{ block: 'canvas', kind: 'canvas', x: 568, y: 40, width: 432, height: 186 }],
  blocks: [
    // "Add project" and the Harness it writes through.
    { id: 'account', x: 16, y: 40, group: 'machine', topic: 'vendors', page: page('vendors') },
    { id: 'addProject', x: 16, y: 168, group: 'machine' },
    { id: 'harness', x: 16, y: 296, group: 'harness', topic: 'harness', page: page('harness') },
    // The toolbar, the Projects list and the items of a row's menu.
    { id: 'pause', x: 296, y: 40, group: 'machine' },
    { id: 'projects', x: 296, y: 168, group: 'machine' },
    { id: 'remove', x: 296, y: 296, group: 'machine' },
    { id: 'settings', x: 544, y: 296, group: 'machine', topic: 'integrations', page: page('integrations') },
    { id: 'editProfile', x: 544, y: 424, group: 'machine' },
    // Three settings of the General tab, one under another: Team reviewer, Masking, Code stories for PRs.
    { id: 'teamReviewer', x: 832, y: 296, group: 'harness' },
    { id: 'masking', x: 832, y: 380, group: 'agents', topic: 'masking', page: page('masking') },
    { id: 'codeStories', x: 832, y: 464, group: 'workflow', topic: 'code-stories', page: page('code-stories') },
    // On the Canvas.
    { id: 'canvas', x: 584, y: 24, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'orchestrator', x: 600, y: 152, group: 'harness', topic: 'sessions', page: page('sessions') },
    { id: 'handoff', x: 832, y: 152, group: 'machine' },
    // The Profile and the files.
    { id: 'profile', x: 296, y: 424, group: 'harness', topic: 'harness', page: page('harness') },
    { id: 'repository', x: 16, y: 552, group: 'project' },
    { id: 'workflowFolder', x: 544, y: 552, group: 'workflow' },
    { id: 'adrs', x: 792, y: 552, group: 'machine' },
  ],
  edges: [
    // "Add project".
    { from: 'account', to: 'addProject', label: 'thenFolder' },
    { from: 'addProject', to: 'projects', label: 'joinsList' },
    { from: 'addProject', to: 'harness', label: 'connect' },
    { from: 'harness', to: 'profile', label: 'writes', fromShift: 12 },
    // The mode.
    { from: 'harness', to: 'repository', label: 'noTrace' },
    { from: 'profile', to: 'workflowFolder', label: 'namesFolder', fromShift: 12 },
    { from: 'workflowFolder', to: 'repository', label: 'fullRoot' },
    // A switch, and the pause.
    { from: 'projects', to: 'canvas', label: 'switches', fromSide: 'right', toSide: 'left', fromShift: -16 },
    { from: 'projects', to: 'orchestrator', label: 'opens' },
    { from: 'pause', to: 'projects', label: 'paused' },
    // A row's menu: Project settings and Remove project.
    { from: 'projects', to: 'settings', label: 'rowMenu', fromShift: 16 },
    { from: 'settings', to: 'editProfile', label: 'generalTab' },
    { from: 'editProfile', to: 'profile', label: 'save', toShift: -12 },
    { from: 'editProfile', to: 'workflowFolder', label: 'moveFiles' },
    { from: 'settings', to: 'teamReviewer', label: 'buildUpdate' },
    { from: 'projects', to: 'remove', label: 'removeItem' },
    { from: 'remove', to: 'harness', label: 'unregisters', toShift: -12 },
    // The documents: up the gap between the columns, into the HANDOFF Node's left side.
    { from: 'workflowFolder', to: 'handoff', label: 'handoffFile', fromSide: 'right', toSide: 'left', fromShift: -12 },
    { from: 'workflowFolder', to: 'adrs', label: 'adrFiles', fromShift: 12 },
  ],
  steps: [
    { caption: 'step1', blocks: ['account', 'addProject', 'harness', 'profile', 'projects'] },
    { caption: 'step2', blocks: ['profile', 'workflowFolder', 'repository', 'harness'], edges: ['profile->workflowFolder', 'workflowFolder->repository', 'harness->repository'] },
    { caption: 'step3', blocks: ['projects', 'canvas', 'orchestrator'] },
    { caption: 'step4', blocks: ['workflowFolder', 'handoff', 'adrs'] },
    { caption: 'step5', blocks: ['pause', 'projects'] },
    { caption: 'step6', blocks: ['projects', 'settings', 'editProfile', 'profile', 'workflowFolder', 'masking', 'codeStories'], edges: ['projects->settings', 'settings->editProfile', 'editProfile->profile', 'editProfile->workflowFolder'] },
    { caption: 'step7', blocks: ['addProject', 'settings', 'teamReviewer'], edges: ['settings->teamReviewer'] },
    { caption: 'step8', blocks: ['projects', 'remove', 'harness', 'profile'], edges: ['projects->remove', 'remove->harness'] },
  ],
}

/**
 * The data flow, in four columns: the renderer, main in two columns, and the Harness with the files.
 * Each row is one path: Remove project and Add project both end at project-connect, which stands
 * between their rows; then a switch with the Orchestrators that follow it, the pause, the Vendor account, Edit profile, and the
 * documents.
 * The second main column holds the Project's data folder, what asks it before a start, and LayoutCache;
 * the rows whose Edges cross it leave it empty.
 */
export const PROJECTS_FLOW: SceneSpec = {
  width: 1048,
  height: 690,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 344, y: 24 },
    { label: 'harness', x: 880, y: 24 },
  ],
  blocks: [
    // The renderer.
    { id: 'removeDialog', x: 16, y: 40, group: 'machine' },
    { id: 'dialog', x: 16, y: 136, group: 'machine' },
    { id: 'useProjects', x: 16, y: 232, group: 'machine' },
    { id: 'accountUi', x: 16, y: 424, group: 'machine' },
    { id: 'pauseButton', x: 16, y: 328, group: 'machine' },
    { id: 'editProfile', x: 16, y: 520, group: 'machine' },
    { id: 'views', x: 16, y: 616, group: 'machine' },
    // The main process.
    { id: 'remover', x: 344, y: 40, group: 'machine' },
    { id: 'connector', x: 344, y: 136, group: 'machine' },
    { id: 'store', x: 344, y: 232, group: 'machine' },
    { id: 'orchestrators', x: 344, y: 328, group: 'harness' },
    { id: 'accounts', x: 344, y: 424, group: 'machine' },
    { id: 'profileEdit', x: 344, y: 520, group: 'machine' },
    { id: 'docsHub', x: 344, y: 616, group: 'machine' },
    { id: 'dataFolder', x: 600, y: 232, group: 'machine' },
    { id: 'starters', x: 600, y: 328, group: 'machine' },
    { id: 'layout', x: 600, y: 424, group: 'machine' },
    // The Harness and the Workflow folder.
    { id: 'connect', x: 880, y: 88, group: 'harness' },
    { id: 'scripts', x: 880, y: 424, group: 'harness' },
    { id: 'profileSet', x: 880, y: 520, group: 'harness' },
    { id: 'folder', x: 880, y: 616, group: 'workflow' },
  ],
  edges: [
    // "Remove project…" and "Add project".
    { from: 'removeDialog', to: 'remover', label: 'removeCall' },
    { from: 'remover', to: 'connect', label: 'removeRun' },
    { from: 'dialog', to: 'connector', label: 'connectCalls' },
    { from: 'connector', to: 'connect', label: 'runs' },
    { from: 'connector', to: 'store', label: 'add' },
    // A switch.
    { from: 'useProjects', to: 'store', label: 'select', fromShift: -12, toShift: -12 },
    { from: 'store', to: 'useProjects', label: 'changed', fromShift: 12, toShift: 12 },
    { from: 'store', to: 'orchestrators', label: 'onChange' },
    // The pause.
    { from: 'pauseButton', to: 'store', label: 'pauseCall', toShift: 24 },
    { from: 'store', to: 'dataFolder', label: 'pauseFile' },
    { from: 'starters', to: 'dataFolder', label: 'asksPause' },
    // The Vendor account of a Project.
    { from: 'accountUi', to: 'accounts', label: 'accountsCalls' },
    { from: 'accounts', to: 'dataFolder', label: 'vendorAccounts', fromSide: 'right', toSide: 'left', toShift: 14 },
    // Edit profile, and the move of the workflow files.
    { from: 'editProfile', to: 'profileEdit', label: 'editCalls' },
    { from: 'profileEdit', to: 'profileSet', label: 'setRuns' },
    { from: 'profileSet', to: 'folder', label: 'moves' },
    // The documents.
    { from: 'layout', to: 'scripts', label: 'asks' },
    { from: 'layout', to: 'docsHub', label: 'root', fromSide: 'left', toSide: 'right', toShift: -12 },
    { from: 'folder', to: 'docsHub', label: 'watch', toShift: 12 },
    { from: 'docsHub', to: 'views', label: 'docsChanged', fromShift: -12, toShift: -12 },
    { from: 'views', to: 'docsHub', label: 'docsRead', fromShift: 12, toShift: 12 },
  ],
}
