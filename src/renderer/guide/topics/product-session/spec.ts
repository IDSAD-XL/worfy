// The two diagrams of the Topic Product Session (worfy-guide-refresh ticket 16), from
// docs/features/product-session.md, apart from their components so the tests can read them.
//
// PRODUCT_SESSION_SCENE (Scene.tsx): the advisor as the owner sees it. The owner and the Product Session
// talk; the advisor puts nodes on the Mind map, which the owner only moves and folds; the critic gets the
// plan and writes a review; the advisor writes an Epic draft for the owner, and the Orchestrator moves an
// accepted one and is asked to save the files; the share of accepted advice is counted from the Mind
// map's advice and the reviews' Owner decision lines, and stored nowhere, so it is a chip.
//
// PRODUCT_SESSION_FLOW (Flow.tsx): the "How it works" paragraphs of the page. Claude Code asks the
// PreToolUse guard about every tool call and calls the tools of worfy-mind-map; MindMapWriter, the one
// writer of mind-map.json, writes the topic folder; the docs watch sees the change and the Mind map
// redraws, and the owner's drag and fold go back to the same writer. product_save reaches SaveSignal,
// which asks the Orchestrator to save the files.
//
// Groups (scene-colours.ts): a Session and a Subagent are `agents`, the Orchestrator is `harness`, an Epic
// draft is `workflow`, the files of a topic are the Project's, the Mind map on screen is `tools`, and
// worfy's own code in main is the neutral `machine`. The owner, a person, has no group of their own and
// takes the neutral `machine` too. A thing drawn in both diagrams has the same group in both.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

/**
 * Four columns 154, 110 and 70 apart, so that each lit Edge's label fits between its blocks: the owner
 * and the draft on the left, the advisor with the Mind map above it and the Orchestrator below it, the
 * critic with the share above it, and the review on the right.
 */
export const PRODUCT_SESSION_SCENE: SceneSpec = {
  width: 1000,
  height: 490,
  blocks: [
    { id: 'mindMap', x: 330, y: 40, group: 'tools' },
    { id: 'share', x: 620, y: 56, group: 'agents', shape: 'chip', width: 150 },
    { id: 'owner', x: 16, y: 230, group: 'machine' },
    { id: 'productSession', x: 330, y: 230, group: 'agents' },
    { id: 'critic', x: 600, y: 230, group: 'agents', topic: 'harness', page: page('harness') },
    { id: 'review', x: 830, y: 230, group: 'project' },
    { id: 'draft', x: 16, y: 410, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'orchestrator', x: 330, y: 410, group: 'harness', topic: 'sessions', page: page('sessions') },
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
    // Down out of the advisor's bottom: into the draft's top, right of the line up to the owner, and to the
    // Orchestrator straight below.
    { from: 'productSession', to: 'draft', label: 'writesDraft', fromSide: 'bottom', toSide: 'top', fromShift: -60, toShift: 50 },
    { from: 'draft', to: 'owner', label: 'toAccept', fromShift: -20, toShift: -20 },
    { from: 'orchestrator', to: 'draft', label: 'moves' },
    { from: 'productSession', to: 'orchestrator', label: 'asksToSave', fromSide: 'bottom', toSide: 'top', fromShift: 30, toShift: 30 },
  ],
  steps: [
    { caption: 'step1', blocks: ['owner', 'productSession'] },
    { caption: 'step2', blocks: ['owner', 'productSession', 'mindMap'], edges: ['productSession->mindMap', 'owner->mindMap'] },
    { caption: 'step3', blocks: ['productSession', 'critic', 'review'] },
    { caption: 'step4', blocks: ['productSession', 'draft', 'owner', 'orchestrator'], edges: ['productSession->draft', 'draft->owner', 'orchestrator->draft', 'productSession->orchestrator'] },
    { caption: 'step5', blocks: ['mindMap', 'review', 'share'] },
  ],
}

/**
 * Four columns: Claude Code and the Orchestrator; the guard, the Mind map server and SaveSignal in main;
 * MindMapWriter with the Mind map on screen below it; the topic folder with the docs watch below it. The
 * Mind map's loop (writer, folder, watch, screen, writer) goes round the square of the two right columns.
 */
export const PRODUCT_SESSION_FLOW: SceneSpec = {
  width: 1026,
  height: 450,
  blocks: [
    { id: 'claude', x: 16, y: 200, group: 'agents' },
    { id: 'orchestrator', x: 16, y: 360, group: 'harness' },
    { id: 'guard', x: 300, y: 50, group: 'machine' },
    { id: 'server', x: 300, y: 200, group: 'machine' },
    { id: 'saveSignal', x: 300, y: 360, group: 'machine' },
    { id: 'writer', x: 570, y: 200, group: 'machine' },
    { id: 'mindMap', x: 570, y: 360, group: 'tools' },
    { id: 'files', x: 850, y: 200, group: 'project' },
    { id: 'watch', x: 850, y: 360, group: 'machine' },
  ],
  edges: [
    // Each tool call to the guard and its answer back: the inner and the outer curve, so they do not cross.
    { from: 'claude', to: 'guard', label: 'toolCall', fromSide: 'top', toSide: 'left', fromShift: 20, toShift: 12 },
    { from: 'guard', to: 'claude', label: 'verdict', fromSide: 'left', toSide: 'top', fromShift: -12, toShift: -20 },
    { from: 'claude', to: 'server', label: 'tools' },
    { from: 'server', to: 'writer', label: 'change' },
    { from: 'writer', to: 'files', label: 'writes' },
    { from: 'files', to: 'watch', label: 'events' },
    { from: 'watch', to: 'mindMap', label: 'changed' },
    { from: 'mindMap', to: 'writer', label: 'layout' },
    { from: 'server', to: 'saveSignal', label: 'save' },
    { from: 'saveSignal', to: 'orchestrator', label: 'asksToSave' },
  ],
}
