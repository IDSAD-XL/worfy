// The two diagrams of the Topic Masking (worfy-guide-refresh ticket 15), from docs/features/masking.md, apart
// from their components so the tests can read them: MASKING_SCENE, Masking as a person meets it (Scene.tsx), and
// MASKING_FLOW, the path of a text through main in Under the hood (Flow.tsx). A thing drawn in both has the same
// group in both: Masking and the Session's text are `agents`, as on the Map of worfy; the table of placeholders and
// the store that keeps it are the neutral `machine`, since the values never leave this Machine; the Project's
// settings and what the agent reads itself (the Project's files first) are `project`; the other senders are `harness`,
// after the Orchestrator, the first of them (scene-colours.ts: "The Harness and the Orchestrator").
import type { SceneSpec } from '../../scene/model'

export const MASKING_SCENE: SceneSpec = {
  width: 920,
  height: 400,
  blocks: [
    // The person's side: the input field, the Project's settings and the chat.
    { id: 'field', x: 24, y: 56, group: 'agents' },
    { id: 'settings', x: 24, y: 186, group: 'project', topic: 'projects' },
    { id: 'chat', x: 24, y: 316, group: 'agents', topic: 'sessions' },
    // This Machine: the other senders, Masking and the table it keeps.
    { id: 'senders', x: 374, y: 56, group: 'harness', width: 172 },
    { id: 'masking', x: 380, y: 186, group: 'agents' },
    { id: 'table', x: 380, y: 316, group: 'machine' },
    // Beyond: a Linked machine, the model, and what the agent reads by itself.
    { id: 'linked', x: 736, y: 56, group: 'machine', topic: 'link' },
    { id: 'model', x: 736, y: 186, group: 'agents' },
    { id: 'agentReads', x: 736, y: 316, group: 'project' },
  ],
  edges: [
    // Into Masking from the left: the field from above, the settings level; from above: the senders.
    { from: 'field', to: 'masking', label: 'yourText', toShift: -14 },
    { from: 'settings', to: 'masking', label: 'rules', toShift: 8 },
    { from: 'senders', to: 'masking', label: 'theirText' },
    // From the right: a Linked machine from above; out to the model, level.
    { from: 'linked', to: 'masking', label: 'linkedText', toShift: -14 },
    { from: 'masking', to: 'model', label: 'toModel', fromShift: 8, toShift: 8 },
    // Down to the table, and from the table to the chat.
    { from: 'masking', to: 'table', label: 'keeps' },
    { from: 'table', to: 'chat', label: 'realValues' },
    // Up into the model, past Masking: what the agent reads itself.
    { from: 'agentReads', to: 'model', label: 'unmasked' },
  ],
  steps: [
    { caption: 'step1', blocks: ['field', 'senders', 'masking', 'model'], edges: ['field->masking', 'senders->masking', 'masking->model'] },
    { caption: 'step2', blocks: ['settings', 'masking', 'table'], edges: ['settings->masking', 'masking->table'] },
    { caption: 'step3', blocks: ['field', 'masking'] },
    { caption: 'step4', blocks: ['chat', 'table'] },
    { caption: 'step5', blocks: ['linked', 'masking', 'model'], edges: ['linked->masking', 'masking->model'] },
    { caption: 'step6', blocks: ['agentReads', 'model'] },
  ],
}

export const MASKING_FLOW: SceneSpec = {
  width: 976,
  height: 440,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 320, y: 24 },
    { label: 'agent', x: 800, y: 24 },
  ],
  blocks: [
    // The renderer: the input field and the Transcript.
    { id: 'field', x: 16, y: 190, group: 'agents' },
    { id: 'transcript', x: 16, y: 360, group: 'agents' },
    // The main process.
    { id: 'senders', x: 314, y: 40, group: 'harness', width: 172 },
    { id: 'engine', x: 570, y: 40, group: 'agents' },
    { id: 'masker', x: 320, y: 190, group: 'agents' },
    { id: 'store', x: 314, y: 360, group: 'machine', width: 172 },
    { id: 'settings', x: 570, y: 360, group: 'project' },
    // The agent's process.
    { id: 'driver', x: 800, y: 190, group: 'agents' },
  ],
  edges: [
    // The field and the SessionMasker: there and back, two level lines apart.
    { from: 'field', to: 'masker', label: 'pasteSend', fromShift: -12, toShift: -12 },
    { from: 'masker', to: 'field', label: 'placeholders', fromShift: 12, toShift: 12 },
    { from: 'senders', to: 'masker', label: 'sendLabel' },
    { from: 'masker', to: 'engine', label: 'detect', fromSide: 'right', toSide: 'bottom', fromShift: -16 },
    { from: 'settings', to: 'masker', label: 'level', fromSide: 'top', toSide: 'right', toShift: 16 },
    { from: 'masker', to: 'store', label: 'table' },
    { from: 'store', to: 'transcript', label: 'values' },
    { from: 'masker', to: 'driver', label: 'masked' },
  ],
}
