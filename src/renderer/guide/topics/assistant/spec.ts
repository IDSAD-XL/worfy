// The two diagrams of the Topic Assistant (worfy-guide-refresh ticket 14), from docs/features/assistant.md, apart
// from their components so the tests can read them: ASSISTANT_SCENE, the Assistant as a person sees it (Scene.tsx),
// and ASSISTANT_FLOW, the way from an event to a wake and a proposal in Under the hood (Flow.tsx). A thing drawn in
// both has the same group in both: the Assistant and its Session are `agents`, as on the Map of worfy; the Projects
// are `project`; Slack and Jira, read through the claude.ai connectors, are `tools`; what main keeps or decides (the
// attention core, the closed list, the Limits) and the parts of the window are the neutral `machine`, as the Topic The
// window and your data draws them.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const ASSISTANT_SCENE: SceneSpec = {
  width: 860,
  height: 540,
  // Position means belonging: everything is on this Machine but the Linked machine, under a title of its own.
  regions: [
    { label: 'thisMachine', x: 16, y: 24 },
    { label: 'otherMachine', x: 640, y: 344 },
  ],
  blocks: [
    // Where items come from: the checks of Slack and Jira and the Projects; the closed list acts in a Project.
    { id: 'sources', x: 16, y: 40, group: 'tools' },
    { id: 'projects', x: 16, y: 200, group: 'project', topic: 'projects', page: page('projects') },
    { id: 'closedList', x: 16, y: 360, group: 'machine' },
    // The attention core in main, the Assistant it wakes and the Limits that may hold a wake.
    { id: 'core', x: 330, y: 40, group: 'machine' },
    { id: 'assistant', x: 330, y: 200, group: 'agents' },
    { id: 'limits', x: 330, y: 360, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    // A Schedule, which the Assistant only proposes to change: your click on its card does.
    { id: 'schedule', x: 330, y: 460, group: 'agents', topic: 'schedules', page: page('schedules') },
    // What the person sees: the section, its speech card, and what waits on a Linked machine.
    { id: 'speech', x: 640, y: 40, group: 'machine' },
    { id: 'section', x: 640, y: 200, group: 'machine' },
    { id: 'linked', x: 640, y: 360, group: 'machine', topic: 'link', page: page('link') },
  ],
  edges: [
    // Into the core's left side, apart: Slack and Jira level, the Projects from below.
    { from: 'sources', to: 'core', label: 'asData', fromShift: -12, toShift: -12 },
    { from: 'projects', to: 'core', label: 'events', toShift: 14 },
    { from: 'core', to: 'assistant', label: 'wakes' },
    { from: 'limits', to: 'assistant', label: 'mayHold' },
    { from: 'assistant', to: 'closedList', label: 'asksStep' },
    { from: 'closedList', to: 'projects', label: 'fixedText' },
    // Out of the core's right side, apart: the speech card level, the section's items down.
    { from: 'core', to: 'speech', label: 'notInFront', fromShift: -12, toShift: -12 },
    { from: 'core', to: 'section', label: 'items', fromShift: 12, toShift: -14 },
    { from: 'assistant', to: 'section', label: 'proposes', fromShift: 12, toShift: 12 },
    // Up into the section's bottom, right of the OTHER MACHINE title.
    { from: 'linked', to: 'section', label: 'readOnly', fromShift: 50, toShift: 50 },
  ],
  steps: [
    { caption: 'step1', blocks: ['assistant', 'section'], edges: [] },
    { caption: 'step2', blocks: ['sources', 'projects', 'core', 'section'] },
    { caption: 'step3', blocks: ['core', 'assistant', 'limits'] },
    { caption: 'step4', blocks: ['assistant', 'closedList', 'projects'] },
    { caption: 'step5', blocks: ['assistant', 'section', 'schedule'] },
    { caption: 'step6', blocks: ['core', 'speech', 'section', 'linked'], edges: ['core->speech', 'linked->section'] },
  ],
}

export const ASSISTANT_FLOW: SceneSpec = {
  width: 1014,
  height: 580,
  regions: [
    { label: 'outside', x: 16, y: 24 },
    { label: 'main', x: 290, y: 24 },
    { label: 'claude', x: 838, y: 24 },
    { label: 'window', x: 16, y: 344 },
  ],
  blocks: [
    // Outside main: the connectors of claude.ai and the events of the Projects; the section of the window below.
    { id: 'connectors', x: 16, y: 40, group: 'tools' },
    { id: 'events', x: 16, y: 180, group: 'project' },
    { id: 'section', x: 16, y: 360, group: 'machine' },
    // The main process: the core, the decision to wake and the Limits it asks, the view, worfy-app and the closed list.
    { id: 'limits', x: 564, y: 40, group: 'machine' },
    { id: 'core', x: 290, y: 180, group: 'machine' },
    { id: 'wake', x: 564, y: 180, group: 'machine' },
    { id: 'view', x: 290, y: 360, group: 'machine' },
    { id: 'appServer', x: 564, y: 360, group: 'machine' },
    { id: 'closedList', x: 564, y: 500, group: 'machine' },
    // The Assistant's Session: a Claude Code process outside every Project, in a column of its own.
    { id: 'session', x: 838, y: 180, group: 'agents' },
  ],
  edges: [
    // Into the core's left side, apart: the connectors from above, the events level.
    { from: 'connectors', to: 'core', label: 'asData', toShift: -14 },
    { from: 'events', to: 'core', label: 'eventsIn', fromShift: 12, toShift: 12 },
    { from: 'core', to: 'wake', label: 'waiting' },
    { from: 'limits', to: 'wake', label: 'mayHold' },
    { from: 'wake', to: 'session', label: 'newSession' },
    { from: 'session', to: 'appServer', label: 'tools' },
    { from: 'appServer', to: 'closedList', label: 'actionRun' },
    { from: 'appServer', to: 'view', label: 'proposals' },
    { from: 'core', to: 'view', label: 'shown' },
    // There and back between the view and the section: two level lines, apart.
    { from: 'view', to: 'section', label: 'draws', fromShift: -12, toShift: -12 },
    { from: 'section', to: 'view', label: 'clicks', fromShift: 12, toShift: 12 },
  ],
}
