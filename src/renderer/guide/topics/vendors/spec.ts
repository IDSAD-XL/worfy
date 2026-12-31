// The two diagrams of the Topic Vendors (worfy-guide-refresh ticket 11), from docs/features/vendors.md,
// apart from their components so the tests can read them: VENDORS_SCENE, the Vendors as a person meets
// them (Scene.tsx), and VENDORS_FLOW, the data flow of a new Session in Under the hood (Flow.tsx). A
// thing drawn in both has the same group in both: Sessions and the agents they run on are `agents`, as
// scene-colours.ts says, the Orchestrator is `harness`, and worfy's own screens and code are the
// neutral `machine`.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

/**
 * Three columns 232 apart, so that a lit Edge's label fits between them: the Project and the list
 * "New session on" on the left; the Orchestrator, the two Sessions and Settings → Vendors in the
 * middle; the Limits and the two agents on the right. Each Session stands level with the agent it
 * runs on. The Edge from Codex to the Limits passes left of Claude Code, not through it.
 */
export const VENDORS_SCENE: SceneSpec = {
  width: 976,
  height: 490,
  blocks: [
    // The Project and where a Session starts.
    { id: 'project', x: 16, y: 40, group: 'project' },
    { id: 'newSession', x: 16, y: 220, group: 'machine' },
    // The Orchestrator, the Sessions, and the sign-in.
    { id: 'orchestrator', x: 408, y: 40, group: 'harness', topic: 'autopilot', page: page('autopilot') },
    { id: 'claudeSession', x: 408, y: 160, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'codexSession', x: 408, y: 280, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'settings', x: 408, y: 400, group: 'machine' },
    // The agents, and the Limits they report.
    { id: 'limits', x: 800, y: 40, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'claude', x: 800, y: 160, group: 'agents' },
    { id: 'codex', x: 800, y: 280, group: 'agents' },
  ],
  edges: [
    { from: 'project', to: 'newSession', label: 'defaultFirst' },
    { from: 'project', to: 'orchestrator', label: 'defaultVendor' },
    { from: 'newSession', to: 'claudeSession', label: 'pick' },
    { from: 'newSession', to: 'codexSession', label: 'pick' },
    { from: 'claudeSession', to: 'claude', label: 'runsOn' },
    { from: 'codexSession', to: 'codex', label: 'runsOn' },
    { from: 'settings', to: 'claude', label: 'claudeSignIn' },
    { from: 'settings', to: 'codex', label: 'codexSignIn' },
    { from: 'claude', to: 'limits', label: 'claudeWindows' },
    // Round the left of Claude Code, up to the Limits.
    { from: 'codex', to: 'limits', label: 'codexWindows', fromSide: 'left', toSide: 'left' },
  ],
  steps: [
    { caption: 'step1', blocks: ['settings', 'claude', 'codex'], edges: ['settings->claude', 'settings->codex'] },
    { caption: 'step2', blocks: ['project', 'newSession', 'claudeSession', 'codexSession'], edges: ['project->newSession', 'newSession->claudeSession', 'newSession->codexSession'] },
    { caption: 'step3', blocks: ['claudeSession', 'codexSession', 'claude', 'codex'], edges: ['claudeSession->claude', 'codexSession->codex'] },
    { caption: 'step4', blocks: ['project', 'orchestrator'] },
    { caption: 'step5', blocks: ['claude', 'codex', 'limits'], edges: ['claude->limits', 'codex->limits'] },
  ],
}

/**
 * Three columns 232 apart: the renderer, the main process and the agents' processes. "New session"
 * goes to the Session start in main, which starts the Session on the Vendor's driver; each driver
 * stands level with its agent, and its AgentEvents go down to the Session, which sends them to the
 * Session view. The Claude Code driver's Edge to the Session passes left of the Codex driver.
 */
export const VENDORS_FLOW: SceneSpec = {
  width: 976,
  height: 500,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 408, y: 24 },
    { label: 'processes', x: 800, y: 24 },
  ],
  blocks: [
    // The renderer.
    { id: 'picker', x: 16, y: 40, group: 'machine' },
    { id: 'view', x: 16, y: 410, group: 'machine' },
    // The main process.
    { id: 'start', x: 408, y: 40, group: 'machine' },
    // Wider to the left alone: the label of the Edge to the Codex driver stands right of it.
    { id: 'claudeDriver', x: 390, y: 170, group: 'machine', width: 178 },
    { id: 'codexDriver', x: 408, y: 290, group: 'machine' },
    { id: 'session', x: 408, y: 410, group: 'agents' },
    // The agents' processes.
    { id: 'claude', x: 800, y: 170, group: 'agents' },
    { id: 'codex', x: 800, y: 290, group: 'agents' },
  ],
  edges: [
    { from: 'picker', to: 'start', label: 'newSession' },
    { from: 'start', to: 'claudeDriver', label: 'startsOn', toShift: 9 },
    // Round the right of the Claude Code driver, down to the Codex driver.
    { from: 'start', to: 'codexDriver', label: 'startsOn', fromSide: 'right', toSide: 'right' },
    // A driver and its agent: there and back, two level lines apart.
    { from: 'claudeDriver', to: 'claude', label: 'query', fromShift: -12, toShift: -12 },
    { from: 'claude', to: 'claudeDriver', label: 'sdkMessages', fromShift: 12, toShift: 12 },
    { from: 'codexDriver', to: 'codex', label: 'rpc', fromShift: -12, toShift: -12 },
    { from: 'codex', to: 'codexDriver', label: 'items', fromShift: 12, toShift: 12 },
    // Round the left of the Codex driver, down to the Session.
    { from: 'claudeDriver', to: 'session', label: 'events', fromSide: 'left', toSide: 'left' },
    { from: 'codexDriver', to: 'session', label: 'events' },
    // The Session and its view: there and back, apart.
    { from: 'session', to: 'view', label: 'toWindows', fromShift: 12, toShift: 12 },
    { from: 'view', to: 'session', label: 'capabilities', fromShift: -12, toShift: -12 },
  ],
}
