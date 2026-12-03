import { useEffect } from 'react'
import { create } from 'zustand'
import { failureReason } from '../../shared/ipc/channels'
import type { SnippetTerminal } from '../../shared/ipc/terminal'
import { invoke, subscribe } from '../ipc'
import { showToast } from '../toast/toasts'

// The Snippet terminals of the Sessions on screen (worfy-polish ticket 208): main keeps them, this store has what main
// last said of each Session, and what is this screen's alone — which of them are collapsed, and the block whose Run was
// just pressed, so its terminal takes the focus once.

export interface SnippetRefs {
  projectId: string
  sessionId: string
  snippetId: string
}

interface State {
  /** By sessionKey. */
  sessions: Record<string, readonly SnippetTerminal[]>
  /** By snippetKey. */
  collapsed: Record<string, boolean>
}

export const useSnippetTerminals = create<State>(() => ({ sessions: {}, collapsed: {} }))

const sessionKey = (projectId: string, sessionId: string): string => `${projectId} ${sessionId}`
export const snippetKey = ({ projectId, sessionId, snippetId }: SnippetRefs): string => `${projectId} ${sessionId} ${snippetId}`

/** The terminal of a block that shows `command`; undefined while it has none. */
export function useSnippetTerminal({ projectId, sessionId, snippetId }: SnippetRefs, command: string): SnippetTerminal | undefined {
  return useSnippetTerminals((state) => state.sessions[sessionKey(projectId, sessionId)]?.find((each) => each.snippetId === snippetId && each.command === command))
}

/** Follows the terminals of one Session while its chat is on screen; nothing for null. */
export function useFollowSnippets(projectId: string, sessionId: string | null): void {
  useEffect(() => {
    if (sessionId === null) return
    const put = (terminals: readonly SnippetTerminal[]): void => useSnippetTerminals.setState((state) => ({ sessions: { ...state.sessions, [sessionKey(projectId, sessionId)]: terminals } }))
    let current = true
    // What main says meanwhile is newer than its answer to the list.
    let heard = false
    const off = subscribe('terminal.snippet.changed', (payload) => {
      if (payload.projectId !== projectId || payload.sessionId !== sessionId) return
      heard = true
      put(payload.terminals)
    })
    void invoke('terminal.snippet.list', { projectId, sessionId }).then((result) => {
      if (current && !heard && result.ok && Array.isArray(result.value)) put(result.value)
    })
    return () => {
      current = false
      off()
    }
  }, [projectId, sessionId])
}

export function setCollapsed(ref: SnippetRefs, collapsed: boolean): void {
  useSnippetTerminals.setState((state) => ({ collapsed: { ...state.collapsed, [snippetKey(ref)]: collapsed } }))
}

let pressed: string | null = null

/** Whether Run of this block was the last one pressed; true once. */
export function takePressed(ref: SnippetRefs): boolean {
  if (pressed !== snippetKey(ref)) return false
  pressed = null
  return true
}

/** The columns a terminal of `width` px is about to have; its view gives the shell the exact size when it is drawn. */
const columnsOf = (width: number): number => Math.max(20, Math.floor((width - 24) / 7.25) || 0)
const ROWS = 14

/** A press of Run or Run again, over a block `width` px wide (0: not known). Of a block that runs: its screen is shown. */
export async function runSnippet(ref: SnippetRefs, command: string, width: number): Promise<void> {
  setCollapsed(ref, false)
  const shown = useSnippetTerminals.getState().sessions[sessionKey(ref.projectId, ref.sessionId)]?.find((each) => each.snippetId === ref.snippetId)
  if (shown !== undefined && shown.exit === null) return
  pressed = snippetKey(ref)
  const result = await invoke('terminal.snippet.run', { ...ref, command, cols: width > 0 ? columnsOf(width) : 80, rows: ROWS })
  if (result.ok) return
  pressed = null
  showToast({ kind: 'error', key: 'snippet-run', projectId: ref.projectId, text: `Run: ${failureReason('terminal.snippet.run', result.error)}`, testId: 'snippet-run-refused' })
}
