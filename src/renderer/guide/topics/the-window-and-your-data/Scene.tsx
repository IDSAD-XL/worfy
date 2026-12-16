// The diagram of the Topic The window and your data (worfy-guide ticket 19, rebuilt in worfy-guide-refresh
// ticket 05), from docs/features/app-shell.md, docs/features/notifications.md and
// docs/features/storage-and-diagnostics.md, in the Living Canvas style of the epic's spec. Three areas, left
// to right: what worfy reads where it lies (the workflow files and Claude home); the window, laid out as it
// is — the sidebar and its Health check button on the left, the toolbar on top, Settings and a toast under
// it, the main area showing the Canvas with a Ticket and a Session, and the footer at the bottom; and what is
// outside the window — Diagnostics, the data folder, the system notification and the pull requests on
// GitHub that raise one. Where a block stands says where it is in the window: the View buttons are named in
// the notes of the three places that hold them, not drawn as arrows. The steps walk the layout, Settings,
// the notifications, the data folder and the diagnostics.
import type { SceneProps } from '../../content'
import { LivingScene } from '../../scene/LivingScene'
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

const WINDOW_SPEC: SceneSpec = {
  width: 1056,
  height: 656,
  regions: [
    { label: 'read', x: 16, y: 388 },
    { label: 'window', x: 232, y: 18 },
    { label: 'machine', x: 880, y: 18 },
  ],
  frames: [{ block: 'canvas', kind: 'canvas', x: 216, y: 356, width: 416, height: 212 }],
  blocks: [
    // Read where they lie, level with the Nodes read from them.
    { id: 'workflowFiles', x: 16, y: 404, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'claudeHome', x: 16, y: 494, group: 'machine' },
    // The window: the sidebar's column on the left, the toolbar's on the right of it.
    { id: 'sidebar', x: 232, y: 34, group: 'machine' },
    { id: 'toolbar', x: 536, y: 34, group: 'machine' },
    { id: 'healthCheck', x: 232, y: 134, group: 'machine' },
    { id: 'settings', x: 536, y: 134, group: 'machine' },
    { id: 'toast', x: 536, y: 234, group: 'machine' },
    // The Acceptance view, one of the seven View buttons.
    { id: 'acceptance', x: 232, y: 234, group: 'workflow', topic: 'evidence-and-acceptance', page: page('acceptance') },
    // The main area, showing the Canvas: its tab at the right of the frame's top edge, under the toast.
    { id: 'canvas', x: 520, y: 340, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'ticket', x: 360, y: 404, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'session', x: 360, y: 494, group: 'agents', topic: 'sessions', page: page('sessions') },
    // The footer, across the bottom of the window.
    { id: 'footer', x: 232, y: 580, group: 'machine' },
    // Outside the window.
    { id: 'diagnostics', x: 880, y: 34, group: 'machine' },
    { id: 'dataFolder', x: 880, y: 150, group: 'machine' },
    { id: 'notification', x: 880, y: 354, group: 'machine' },
    { id: 'pullRequests', x: 880, y: 494, group: 'project', topic: 'pull-requests', page: page('pr-inbox') },
    // An Update: a new build of worfy, which the version chip of the footer announces.
    { id: 'update', x: 880, y: 580, group: 'machine', topic: 'updates', page: page('updates') },
  ],
  edges: [
    // Three ways into Settings: the rail's button, Health check, and the palette of the toolbar's field.
    { from: 'sidebar', to: 'settings', label: 'railSettings', toShift: -12 },
    { from: 'healthCheck', to: 'settings', label: 'opensHealth', toShift: 12 },
    { from: 'toolbar', to: 'settings', label: 'paletteSettings' },
    { from: 'settings', to: 'dataFolder', label: 'savesSettings', toShift: -12 },
    { from: 'canvas', to: 'dataFolder', label: 'savesLayout', toShift: 12, labelAt: 0.68 },
    // Straight up from the tab into the toast above it.
    { from: 'canvas', to: 'toast', label: 'archived', fromSide: 'top', toSide: 'bottom' },
    { from: 'diagnostics', to: 'dataFolder', label: 'logs' },
    { from: 'workflowFiles', to: 'ticket', label: 'readsFiles', labelAt: 0.63 },
    { from: 'claudeHome', to: 'session', label: 'readsTranscripts', labelAt: 0.61 },
    { from: 'ticket', to: 'notification', label: 'waits', toShift: -12 },
    { from: 'session', to: 'notification', label: 'needsYou', toShift: 12, labelAt: 0.66 },
    { from: 'pullRequests', to: 'notification', label: 'reviewOrReply' },
  ],
  steps: [
    { caption: 'step1', blocks: ['sidebar', 'toolbar', 'canvas', 'footer'] },
    { caption: 'step2', blocks: ['sidebar', 'toolbar', 'healthCheck', 'settings'] },
    { caption: 'step3', blocks: ['session', 'ticket', 'pullRequests', 'notification', 'toast'] },
    {
      caption: 'step4',
      blocks: ['settings', 'canvas', 'dataFolder', 'workflowFiles', 'claudeHome', 'ticket', 'session'],
      edges: ['settings->dataFolder', 'canvas->dataFolder', 'workflowFiles->ticket', 'claudeHome->session'],
    },
    { caption: 'step5', blocks: ['diagnostics', 'dataFolder', 'settings'], edges: ['diagnostics->dataFolder'] },
  ],
}

export default function Scene(props: SceneProps) {
  return <LivingScene spec={WINDOW_SPEC} {...props} />
}
