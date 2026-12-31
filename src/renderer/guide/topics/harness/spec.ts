// The two diagrams of the Topic Harness (worfy-guide ticket 18, worfy-guide-refresh ticket 02), apart
// from their components so the tests can read them: HARNESS_SCENE, the plugin, the two places it is
// installed and the Sessions it reaches (Scene.tsx), and HARNESS_FLOW, the data flow of an install and
// of a Session start in Under the hood (Flow.tsx). From docs/features/harness.md and
// docs/features/skills-agents-and-hooks.md. A thing drawn in both has the same group in both: the
// Harness and its folders are `harness`, worfy's own code and the homes of the vendors are the neutral
// `machine`, Claude Code, Codex and their Sessions are `agents`.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

/**
 * Three columns, and the position says which area a block is in. On the left, Codex on top and the
 * Harness home below it (the installed plugin and the Profiles): the two places worfy installs to. In
 * the middle, worfy on top and the Sessions below it: the Orchestrator, a Subagent, and the critic,
 * the fourth agent, which no code work starts. On the right, under "PLUGIN worfy", the parts of the
 * plugin. The columns stand 232 apart, so that a lit Edge's label fits between them. The plugin's
 * parts are ordered so that no two Edges cross: what the Orchestrator uses on top, what a Subagent
 * uses below, the agents at the bottom, level with the critic.
 */
export const HARNESS_SCENE: SceneSpec = {
  width: 976,
  height: 520,
  regions: [
    { label: 'harnessHome', x: 16, y: 124 },
    { label: 'sessions', x: 408, y: 124 },
    { label: 'plugin', x: 800, y: 24 },
  ],
  blocks: [
    // The two places worfy installs to: Codex, and the Harness home.
    { id: 'codex', x: 16, y: 40, group: 'agents', topic: 'vendors', page: page('vendors') },
    { id: 'installed', x: 16, y: 140, group: 'harness', width: 182 },
    { id: 'profile', x: 16, y: 240, group: 'harness' },
    // worfy, and the Sessions below it.
    { id: 'app', x: 408, y: 40, group: 'machine' },
    { id: 'orchestrator', x: 408, y: 140, group: 'harness', topic: 'sessions', page: page('sessions') },
    { id: 'subagent', x: 408, y: 290, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'critic', x: 408, y: 440, group: 'agents' },
    // The plugin.
    { id: 'skills', x: 800, y: 40, group: 'harness' },
    { id: 'hooks', x: 800, y: 140, group: 'harness' },
    { id: 'scripts', x: 800, y: 240, group: 'harness' },
    { id: 'qmd', x: 800, y: 340, group: 'harness' },
    { id: 'agents', x: 800, y: 440, group: 'harness' },
  ],
  edges: [
    // Both installs leave worfy's left side, 20 apart: Codex straight across, the plugin down to the left.
    { from: 'app', to: 'codex', label: 'installsCodex', fromShift: -10, toShift: -10 },
    { from: 'app', to: 'installed', label: 'installs', fromShift: 10 },
    // Down the right of the caption "SESSIONS", not through it.
    { from: 'app', to: 'orchestrator', label: 'inline', fromShift: 50, toShift: 50 },
    { from: 'orchestrator', to: 'subagent', label: 'starts' },
    { from: 'orchestrator', to: 'skills', label: 'runsSkill', fromShift: -12 },
    { from: 'hooks', to: 'orchestrator', label: 'mainRules', fromShift: -6, toShift: 6 },
    // Four Edges meet the Subagent's right side, in the order of the blocks they lead to, so that none crosses another.
    { from: 'hooks', to: 'subagent', label: 'commonRules', fromSide: 'left', toSide: 'right', fromShift: 10, toShift: -18 },
    { from: 'subagent', to: 'scripts', label: 'runsScripts', fromShift: -6 },
    { from: 'subagent', to: 'qmd', label: 'searches', fromShift: 6 },
    { from: 'agents', to: 'subagent', label: 'role', fromShift: -10, toShift: 18 },
    { from: 'agents', to: 'critic', label: 'criticRole', fromShift: 6, toShift: 6 },
    { from: 'subagent', to: 'profile', label: 'profileFirst' },
  ],
  steps: [
    { caption: 'step1', blocks: ['app', 'installed'] },
    { caption: 'step2', blocks: ['app', 'codex'] },
    { caption: 'step3', blocks: ['app', 'orchestrator', 'skills'] },
    { caption: 'step4', blocks: ['orchestrator', 'subagent', 'critic', 'agents', 'profile'] },
    { caption: 'step5', blocks: ['hooks', 'orchestrator', 'subagent', 'codex'] },
    { caption: 'step6', blocks: ['subagent', 'scripts', 'qmd'] },
  ],
}

/**
 * Three columns, 232 apart: the renderer with the plugin folder of the Harness home below it, the
 * main process, and the two vendors, Codex on top and Claude Code below. An install goes out on
 * harness.install and comes back on harness.changed; the installer runs the commands of both vendors
 * and writes the Codex agent files itself; a Session gets the bundled copy inline; the scripts run
 * from the plugin folder. The installer's three Edges to the right leave it in the order of the
 * blocks they lead to, so that none crosses another.
 */
export const HARNESS_FLOW: SceneSpec = {
  width: 976,
  height: 532,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'home', x: 16, y: 184 },
    { label: 'main', x: 408, y: 24 },
    { label: 'codex', x: 800, y: 24 },
    { label: 'claude', x: 800, y: 240 },
  ],
  blocks: [
    // The renderer, and the Harness home below it.
    { id: 'item', x: 16, y: 40, group: 'machine' },
    { id: 'pluginFolder', x: 16, y: 200, group: 'harness' },
    // The main process.
    { id: 'installer', x: 408, y: 40, group: 'machine' },
    { id: 'locate', x: 408, y: 200, group: 'machine' },
    { id: 'runner', x: 408, y: 320, group: 'machine' },
    { id: 'options', x: 408, y: 440, group: 'machine' },
    // Codex.
    { id: 'codexCli', x: 800, y: 40, group: 'agents' },
    { id: 'codexHome', x: 800, y: 140, group: 'machine' },
    // Claude Code.
    { id: 'cli', x: 800, y: 256, group: 'agents' },
    { id: 'claudeHome', x: 800, y: 356, group: 'machine' },
    { id: 'session', x: 800, y: 456, group: 'agents' },
  ],
  edges: [
    // Two straight lines 22 apart, so that their labels do not touch.
    { from: 'item', to: 'installer', label: 'install', fromShift: -18, toShift: -18 },
    { from: 'installer', to: 'item', label: 'changed', fromShift: 4, toShift: 4 },
    { from: 'installer', to: 'codexCli', label: 'codexCommands', fromShift: -16, toShift: -16 },
    { from: 'installer', to: 'codexHome', label: 'agentFiles', fromShift: 4 },
    { from: 'installer', to: 'cli', label: 'commands', fromShift: 22 },
    { from: 'codexCli', to: 'codexHome', label: 'codexWrites' },
    { from: 'cli', to: 'claudeHome', label: 'writes' },
    { from: 'installer', to: 'pluginFolder', label: 'swap', fromShift: 20, toShift: -14 },
    { from: 'pluginFolder', to: 'locate', label: 'found' },
    { from: 'runner', to: 'pluginFolder', label: 'runs', toShift: 14 },
    { from: 'locate', to: 'runner', label: 'binDir' },
    // Round the right of the Script runner, between the main process and the vendors.
    { from: 'locate', to: 'options', label: 'kind', fromSide: 'right', toSide: 'right', toShift: -14 },
    { from: 'options', to: 'session', label: 'inline' },
  ],
}
