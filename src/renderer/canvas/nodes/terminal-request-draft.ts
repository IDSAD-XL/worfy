import type { Layout } from '../../../shared/layout/types'

// The words of an open Command request panel (TerminalAiRequest.tsx), kept while its Node is off the
// screen: the Canvas unmounts a Node that leaves its visible part, and the panel goes with it. A
// draft is there exactly while the panel is open, so a view that mounts again and finds one opens the
// panel with it.
//
// - One draft per view of a Terminal: focus mode draws the Node in a tile while the Canvas keeps its
//   own copy mounted (terminal-views.ts), and each copy has a panel of its own.
// - A draft belongs to the shell it was written over, named by its pid. After a Restart, on this
//   screen or another, the Terminal has another shell and the words are dropped (claimRequestDraft).
// - Esc and an answer in the line drop it (dropRequestDraft); a Node that leaves the Layout by any
//   route takes its drafts along (dropGoneRequestDrafts, called by canvas/useLayout.ts).
// - Only the memory of this window has it: words for a command are never written to a storage.

export interface RequestDraft {
  /** The words in the field. */
  text: string
  /** Why the last request put nothing into the line; null for no note. */
  message: string | null
  /** When the note is over (ms): a refusal of the Limits, at their reset; null for one that stays. */
  over: number | null
}

const drafts = new Map<string, RequestDraft & { pid: number | null }>()

/** The key of a view's draft: `<view>:<Project>/<Node>`. */
export function requestDraftKey(view: 'canvas' | 'tile', projectId: string, nodeId: string): string {
  return `${view}:${projectId}/${nodeId}`
}

/** The panel opens over the shell `pid` (null while the view does not know it yet); a draft already there stays. */
export function openRequestDraft(key: string, pid: number | null): void {
  if (!drafts.has(key)) drafts.set(key, { pid, text: '', message: null, over: null })
}

export function readRequestDraft(key: string): RequestDraft | undefined {
  return drafts.get(key)
}

/** Keeps a change of the open panel; nothing when the panel was closed meanwhile. */
export function keepRequestDraft(key: string, change: Partial<RequestDraft>): void {
  const draft = drafts.get(key)
  if (draft !== undefined) drafts.set(key, { ...draft, ...change })
}

/** True when the view, now attached to the shell `pid`, has a draft written over it; one of another shell is dropped. */
export function claimRequestDraft(key: string, pid: number): boolean {
  const draft = drafts.get(key)
  if (draft === undefined) return false
  if (draft.pid !== null && draft.pid !== pid) {
    drafts.delete(key)
    return false
  }
  drafts.set(key, { ...draft, pid })
  return true
}

export function dropRequestDraft(key: string): void {
  drafts.delete(key)
}

/** Drops the drafts of the Nodes of `projectId` that were in `before` and are gone from `after`. */
export function dropGoneRequestDrafts(projectId: string, before: Layout | undefined, after: Layout): void {
  if (drafts.size === 0 || before === undefined) return
  const now = new Set(after.nodes.map((node) => node.id))
  for (const { id } of before.nodes) {
    if (now.has(id)) continue
    drafts.delete(requestDraftKey('canvas', projectId, id))
    drafts.delete(requestDraftKey('tile', projectId, id))
  }
}
