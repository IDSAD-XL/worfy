// The two diagrams of the Topic Pull requests (worfy-guide-refresh ticket 18), from docs/features/pr-inbox.md
// and docs/features/changes.md, apart from their components so the tests can read them:
// PULL_REQUESTS_SCENE, the PR inbox and the Changes view as a person sees them (Scene.tsx), and
// PULL_REQUESTS_FLOW, the data flow of Under the hood (Flow.tsx).
//
// The Scene: GitHub at the top is read down into the Pull requests view, whose groups by whose move it
// is stand under it as a chip — main computes them on each read and keeps them nowhere (pr-inbox.md:431).
// The two buttons of the selected PR that lead to a write go out of the view's sides (pr-inbox.md:93-95,
// :292): Start review to Review mode on the left, Draft replies to a Session on the right; each comes
// back up to GitHub only by a click, Submit review and Send. The Changes view of a Ticket is the row at
// the bottom: it reads git and writes nothing (changes.md:75).
//
// A thing drawn in both has the same group in both. The Pull requests view, its groups, a draft reply,
// Review mode and the Changes view are `workflow`, as the block Pull requests on the Map of worfy; GitHub
// and a repository are `project`, as in the Topic Gate and GitHub; a Session is `agents`; worfy's own
// code in main is the neutral `machine`. No group of its own for GitHub: a new one is not this Topic's
// to add (the epic's spec, decision 5).
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const PULL_REQUESTS_SCENE: SceneSpec = {
  width: 920,
  height: 510,
  blocks: [
    { id: 'github', x: 380, y: 40, group: 'project', topic: 'gate-and-github', page: page('gate-and-github') },
    // The view, its groups under it, and the two ways back up to GitHub on its sides.
    { id: 'inbox', x: 380, y: 300, group: 'workflow' },
    { id: 'groups', x: 372, y: 370, group: 'workflow', shape: 'chip', width: 176 },
    { id: 'review', x: 60, y: 170, group: 'workflow' },
    // Code story of a PR row: the story of the PR's Ticket.
    { id: 'codeStory', x: 60, y: 300, group: 'workflow', topic: 'code-stories', page: page('code-stories') },
    { id: 'reply', x: 700, y: 170, group: 'workflow' },
    { id: 'session', x: 700, y: 300, group: 'agents', topic: 'sessions', page: page('sessions') },
    // The bottom row: a Ticket, its Changes view, the repository it reads.
    { id: 'ticket', x: 60, y: 430, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'changes', x: 380, y: 430, group: 'workflow' },
    { id: 'repo', x: 700, y: 430, group: 'project' },
  ],
  edges: [
    { from: 'github', to: 'inbox', label: 'reads' },
    // Into Review mode's right side and back out of it, apart.
    { from: 'inbox', to: 'review', label: 'startReview', toShift: 14 },
    { from: 'review', to: 'github', label: 'submit', fromShift: -14 },
    { from: 'inbox', to: 'session', label: 'draftReplies' },
    { from: 'session', to: 'reply', label: 'writes' },
    { from: 'reply', to: 'github', label: 'send' },
    { from: 'ticket', to: 'changes', label: 'changesButton' },
    { from: 'changes', to: 'repo', label: 'readsGit' },
  ],
  steps: [
    { caption: 'step1', blocks: ['github', 'inbox'] },
    { caption: 'step2', blocks: ['inbox', 'groups'] },
    { caption: 'step3', blocks: ['inbox', 'session', 'reply', 'github'], edges: ['inbox->session', 'session->reply', 'reply->github'] },
    { caption: 'step4', blocks: ['inbox', 'review', 'github'], edges: ['inbox->review', 'review->github'] },
    { caption: 'step5', blocks: ['ticket', 'changes', 'repo'] },
  ],
}

export const PULL_REQUESTS_FLOW: SceneSpec = {
  width: 976,
  height: 470,
  // Each block stands under the caption of where it runs: the renderer, main, GitHub, the Claude Code
  // process of the Session, the disk of the Project's Machine.
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 330, y: 24 },
    { label: 'githubRegion', x: 800, y: 24 },
    { label: 'claude', x: 800, y: 184 },
    { label: 'disk', x: 800, y: 374 },
  ],
  blocks: [
    // The renderer: the three views.
    { id: 'view', x: 16, y: 40, group: 'workflow' },
    { id: 'reviewMode', x: 16, y: 250, group: 'workflow' },
    { id: 'changesView', x: 16, y: 390, group: 'workflow' },
    // The main process: the reader, the two writes, the runner of reading git.
    { id: 'reader', x: 330, y: 40, group: 'machine' },
    { id: 'send', x: 330, y: 160, group: 'machine' },
    { id: 'submit', x: 330, y: 280, group: 'machine' },
    { id: 'gitRunner', x: 330, y: 390, group: 'machine' },
    // Outside worfy.
    { id: 'github', x: 800, y: 40, group: 'project' },
    { id: 'session', x: 800, y: 200, group: 'agents' },
    { id: 'repo', x: 800, y: 390, group: 'project' },
  ],
  edges: [
    // The read along the top, level, above the writes that enter GitHub's left side lower down.
    { from: 'github', to: 'reader', label: 'search', fromShift: -14, toShift: -14 },
    { from: 'reader', to: 'view', label: 'snapshot', fromShift: -14, toShift: -14 },
    { from: 'view', to: 'send', label: 'sendChannel', fromShift: 14 },
    { from: 'session', to: 'send', label: 'draftFile', toShift: 14 },
    { from: 'send', to: 'github', label: 'post', fromShift: -10, toShift: 6 },
    { from: 'reviewMode', to: 'submit', label: 'submitChannel' },
    { from: 'submit', to: 'github', label: 'post', toShift: 22 },
    { from: 'changesView', to: 'gitRunner', label: 'channels' },
    { from: 'gitRunner', to: 'repo', label: 'readsOnly' },
  ],
}
