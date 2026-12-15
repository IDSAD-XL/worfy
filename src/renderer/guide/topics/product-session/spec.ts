// The two diagrams of the Topic Product Session (worfy-guide-refresh ticket 16), from
// docs/features/product-session.md, apart from their components so the tests can read them.
//
// PRODUCT_SESSION_SCENE (Scene.tsx): the advisor as the owner sees it. The owner and the Product Session
// talk; the advisor puts nodes on the Mind map, which the owner only moves and folds; the critic gets the
// plan and writes a review; the advisor writes an Epic draft for the owner, and the Orchestrator moves an
// accepted one; worfy's save signal, sent by the advisor's product_save (or a Close or an Archive of the
// Node, which its note names), asks the Orchestrator to save the files; the share of accepted advice is
// counted from the Mind map's advice and the reviews' Owner decision lines, and stored nowhere, so it is
// a chip.
//
// PRODUCT_SESSION_FLOW (Flow.tsx): the "How it works" paragraphs of the page. Claude Code asks the
// PreToolUse guard about each tool call and calls the tools of worfy-mind-map; MindMapWriter, the one
// writer of mind-map.json, writes the topic folder; the docs watch sees the change and the Mind map
// redraws. product_save reaches SaveSignal (so do a Close and an Archive of the Node, from node-sessions.ts,
// which the texts name), and SaveSignal asks the Orchestrator to save the files. The owner's
// drag and fold also go through MindMapWriter (on product.layout); the texts say so, the diagram draws no
// Edge for it, as that Edge would cross the one from the folder to the watch.
//
// Groups (scene-colours.ts): a Session and a Subagent are `agents`, the Orchestrator is `harness`, an Epic
// draft is `workflow`, the topic's files and the Mind map that shows them are the Project's, and worfy's
// own code in main is the neutral `machine`. The owner, a person, has no group of their own and takes the
// neutral `machine` too. A thing drawn in both diagrams has the same group in both.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

/**
 * Four columns 154, 126 and 70 apart, so that each lit Edge's label fits between its blocks: the owner
 * and the draft on the left, the advisor with the Mind map above it and the Orchestrator below it, the
 * critic with the share above it and the save signal below it, and the review on the right.
 */
export const PRODUCT_SESSION_SCENE: SceneSpec = {
  width: 1016,
  height: 490,
  blocks: [
    { id: 'mindMap', x: 330, y: 40, group: 'project' },
    { id: 'share', x: 636, y: 56, group: 'agents', shape: 'chip', width: 150 },
    { id: 'owner', x: 16, y: 230, group: 'machine' },
    { id: 'productSession', x: 330, y: 230, group: 'agents' },
    // The Topic Harness covers skills-agents-and-hooks.md, the page that names the critic.
    { id: 'critic', x: 616, y: 230, group: 'agents', topic: 'harness', page: page('skills-agents-and-hooks') },
    { id: 'review', x: 846, y: 230, group: 'project' },
    { id: 'draft', x: 16, y: 410, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'orchestrator', x: 330, y: 410, group: 'harness', topic: 'sessions', page: page('sessions') },
    // worfy's own code in main sends the save message, not the advisor.
    { id: 'saveSignal', x: 616, y: 410, group: 'machine' },
  ],
  edges: [
    // There and back between the owner and the advisor: two level lines, apart.
    { from: 'owner', to: 'productSession', label: 'question', fromShift: -12, toShift: -12 },
    { from: 'productSession', to: 'owner', label: 'asksBack', fromShift: 12, toShift: 12 },
    { from: 'productSession', to: 'mindMap', label: 'addsNodes' },
    // Up out of the owner's top, so that it does not meet the two lines of the conversation.
    { from: 'owner', to: 'mindMap', label: 'movesFolds', fromSide: 'top', toSide: 'left' },
    { from: 'productSession', to: 'critic', label: 'plan' },
    { from: 'critic', to: 'review', label: 'writes' },
    { from: 'mindMap', to: 'share', label: 'adviceNodes' },
    { from: 'review', to: 'share', label: 'ownerDecision' },
    // Down out of the advisor's bottom: into the draft's top, right of the line up to the owner, and into
    // the save signal's top, past the Orchestrator's right.
    { from: 'productSession', to: 'draft', label: 'writesDraft', fromSide: 'bottom', toSide: 'top', fromShift: -60, toShift: 50 },
    { from: 'draft', to: 'owner', label: 'toAccept', fromShift: -20, toShift: -20 },
    { from: 'orchestrator', to: 'draft', label: 'moves' },
    { from: 'productSession', to: 'saveSignal', label: 'productSave', fromSide: 'bottom', toSide: 'top', fromShift: 50, toShift: -20 },
    { from: 'saveSignal', to: 'orchestrator', label: 'asksToSave' },
  ],
  steps: [
    { caption: 'step1', blocks: ['owner', 'productSession'] },
    { caption: 'step2', blocks: ['owner', 'productSession', 'mindMap'], edges: ['productSession->mindMap', 'owner->mindMap'] },
    { caption: 'step3', blocks: ['productSession', 'critic', 'review'] },
    {
      caption: 'step4',
      blocks: ['productSession', 'draft', 'owner', 'orchestrator', 'saveSignal'],
      edges: ['productSession->draft', 'draft->owner', 'orchestrator->draft', 'productSession->saveSignal', 'saveSignal->orchestrator'],
    },
    { caption: 'step5', blocks: ['mindMap', 'review', 'share'] },
  ],
}

/**
 * Each block stands under the caption of where it runs or lies: the Sessions on the left (the Product
 * Session's Claude Code and the Orchestrator); main in the two middle columns (the guard, the Mind map
 * server and SaveSignal, then MindMapWriter with the docs watch below it); on the right the topic folder
 * under "PRODUCT SESSION FOLDER" and the Mind map under "RENDERER". The columns stand 110 or more apart,
 * so that a lit Edge's label fits between them.
 */
export const PRODUCT_SESSION_FLOW: SceneSpec = {
  width: 1030,
  height: 440,
  regions: [
    { label: 'sessionsArea', x: 16, y: 24 },
    { label: 'mainArea', x: 300, y: 24 },
    { label: 'folderArea', x: 850, y: 184 },
    { label: 'rendererArea', x: 850, y: 344 },
  ],
  blocks: [
    { id: 'claude', x: 16, y: 200, group: 'agents' },
    { id: 'orchestrator', x: 16, y: 360, group: 'harness' },
    { id: 'guard', x: 300, y: 50, group: 'machine' },
    { id: 'server', x: 300, y: 200, group: 'machine' },
    { id: 'saveSignal', x: 300, y: 360, group: 'machine' },
    { id: 'writer', x: 570, y: 200, group: 'machine' },
    { id: 'watch', x: 570, y: 360, group: 'machine' },
    { id: 'files', x: 850, y: 200, group: 'project' },
    { id: 'mindMap', x: 850, y: 360, group: 'project' },
  ],
  edges: [
    // Each tool call to the guard and its answer back: the inner and the outer curve, so they do not cross.
    { from: 'claude', to: 'guard', label: 'toolCall', fromSide: 'top', toSide: 'left', fromShift: 20, toShift: 12 },
    { from: 'guard', to: 'claude', label: 'verdict', fromSide: 'left', toSide: 'top', fromShift: -12, toShift: -20 },
    { from: 'claude', to: 'server', label: 'tools' },
    { from: 'server', to: 'writer', label: 'change' },
    // Into the folder's left side above the middle, and out of it below, down to the watch.
    { from: 'writer', to: 'files', label: 'writes', toShift: -14 },
    { from: 'files', to: 'watch', label: 'events', fromSide: 'left', toSide: 'right', fromShift: 14, toShift: -14 },
    { from: 'watch', to: 'mindMap', label: 'changed', fromShift: 14, toShift: 14 },
    { from: 'server', to: 'saveSignal', label: 'save' },
    { from: 'saveSignal', to: 'orchestrator', label: 'asksToSave' },
  ],
}
