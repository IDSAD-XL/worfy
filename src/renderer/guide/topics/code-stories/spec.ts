// The two diagrams of the Topic Code stories (worfy-guide-refresh ticket 17), from
// docs/features/code-stories.md, apart from their components so the tests can read them.
//
// CODE_STORIES_SCENE (Scene.tsx): where the three kinds of story come from and where they are read. On
// the Canvas, a Ticket in its Epic frame, the implementer that ships it and a Subagent of the
// Orchestrator; outside the Canvas, the PR story and the Epic story (files of the Project), `land` of
// the Harness that guards the merge and copies the Epic story, the story by the button (kept in
// worfy's own data) and the Story view that shows them. The five steps walk the PR story, the merge
// guard, the Epic story, the button and the Story view.
//
// CODE_STORIES_FLOW (Flow.tsx): the two "Data flow" paragraphs of the page. worfy's own plumbing in main
// is the neutral `machine`, as on the Flow of the Topic Workflow; the Story view is `workflow`, as the
// Code story block of the Map of worfy; the story files and git are the Project's; story-check is the
// Harness's; the one-off request runs as a Claude Code process of its own, `agents`, in its own area.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const CODE_STORIES_SCENE: SceneSpec = {
  width: 976,
  height: 526,
  regions: [{ label: 'notNodes', x: 450, y: 32 }],
  frames: [
    { block: 'canvas', kind: 'canvas', x: 16, y: 40, width: 240, height: 470 },
    { block: 'epic', kind: 'epic', x: 36, y: 104, width: 200, height: 150 },
  ],
  blocks: [
    // On the Canvas: the Ticket in its Epic frame, and the two agents that write stories, in the rows of
    // the stories they write.
    { id: 'canvas', x: 32, y: 24, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'epic', x: 52, y: 88, group: 'workflow', topic: 'workflow', page: page('workflow'), shape: 'tab', width: 72 },
    { id: 'ticket', x: 56, y: 168, group: 'workflow' },
    { id: 'implementer', x: 56, y: 300, group: 'agents' },
    { id: 'subagent', x: 56, y: 420, group: 'agents' },
    // Not Nodes: what each of them makes, in the same row, far enough from the Canvas that no label of
    // an Edge stands on its border; the Story view and land to the right.
    { id: 'byButton', x: 450, y: 168, group: 'machine' },
    { id: 'prStory', x: 450, y: 300, group: 'project' },
    { id: 'epicStory', x: 450, y: 420, group: 'project' },
    { id: 'storyView', x: 800, y: 100, group: 'workflow' },
    // Pull requests, where a PR's Code story opens the Story view too.
    { id: 'pullRequests', x: 800, y: 230, group: 'workflow', topic: 'pull-requests', page: page('pr-inbox') },
    { id: 'land', x: 800, y: 360, group: 'harness', topic: 'gate-and-github', page: page('gate-and-github') },
  ],
  edges: [
    { from: 'ticket', to: 'byButton', label: 'noFile' },
    { from: 'implementer', to: 'prStory', label: 'writes' },
    { from: 'subagent', to: 'epicStory', label: 'writes' },
    // Three ways into the left side of the Story view, apart; the lowest is farther down than across,
    // so its sides are named.
    { from: 'byButton', to: 'storyView', label: 'built', toShift: -20 },
    { from: 'prStory', to: 'storyView', label: 'opens' },
    { from: 'epicStory', to: 'storyView', label: 'opens', fromSide: 'right', toSide: 'left', toShift: 20 },
    // Up into the Story view's bottom.
    { from: 'pullRequests', to: 'storyView', label: 'opens' },
    // land reads the PR story at the PR's head before the merge and copies the Epic story: both on its
    // left side, apart.
    { from: 'prStory', to: 'land', label: 'checked', toShift: -12 },
    { from: 'land', to: 'epicStory', label: 'copies', fromShift: 12 },
  ],
  steps: [
    { caption: 'step1', blocks: ['ticket', 'implementer', 'prStory'], edges: ['implementer->prStory'] },
    { caption: 'step2', blocks: ['prStory', 'land'] },
    { caption: 'step3', blocks: ['epic', 'subagent', 'epicStory', 'land'], edges: ['subagent->epicStory', 'land->epicStory'] },
    { caption: 'step4', blocks: ['epic', 'ticket', 'byButton'] },
    { caption: 'step5', blocks: ['byButton', 'prStory', 'epicStory', 'storyView', 'pullRequests'], edges: ['byButton->storyView', 'prStory->storyView', 'epicStory->storyView', 'pullRequests->storyView'] },
  ],
}

export const CODE_STORIES_FLOW: SceneSpec = {
  width: 976,
  height: 560,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 330, y: 24 },
    { label: 'outside', x: 790, y: 24 },
    { label: 'claude', x: 790, y: 374 },
  ],
  blocks: [
    // The renderer.
    { id: 'view', x: 16, y: 280, group: 'workflow' },
    // The main process: the handlers the view calls, and the store they keep in.
    { id: 'watcher', x: 330, y: 60, group: 'machine' },
    { id: 'read', x: 330, y: 170, group: 'machine' },
    { id: 'code', x: 330, y: 280, group: 'machine' },
    { id: 'make', x: 330, y: 390, group: 'machine' },
    { id: 'store', x: 330, y: 490, group: 'machine' },
    // Outside worfy: the story files, story-check and git; under its own title, the Claude Code process
    // of the one-off request.
    { id: 'files', x: 790, y: 60, group: 'project' },
    { id: 'storyCheck', x: 790, y: 170, group: 'harness' },
    { id: 'git', x: 790, y: 280, group: 'project' },
    { id: 'vendor', x: 790, y: 390, group: 'agents' },
  ],
  edges: [
    { from: 'storyCheck', to: 'files', label: 'checks' },
    // The files leave by their left side twice, apart.
    { from: 'files', to: 'watcher', label: 'events', fromShift: -12 },
    { from: 'files', to: 'read', label: 'theFile', fromShift: 12 },
    { from: 'git', to: 'code', label: 'lines' },
    // Five channels on the right side of the view, apart; the top and bottom ones are farther down than
    // across, so their sides are named.
    { from: 'watcher', to: 'view', label: 'listed', fromSide: 'left', toSide: 'right', toShift: -24 },
    { from: 'view', to: 'read', label: 'storiesRead', fromShift: -12 },
    { from: 'view', to: 'code', label: 'storiesCode' },
    { from: 'view', to: 'make', label: 'storiesMake', fromShift: 12 },
    { from: 'view', to: 'store', label: 'storiesMarks', fromSide: 'right', toSide: 'left', fromShift: 24 },
    { from: 'make', to: 'vendor', label: 'oneShot' },
    { from: 'make', to: 'store', label: 'keeps' },
  ],
}
