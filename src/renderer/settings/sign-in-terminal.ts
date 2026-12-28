// The Terminal of a Vendor account's sign-in (worfy-accounts ticket 04): a Terminal Node on the active Project's Canvas
// whose shell main starts with the account's folder in CLAUDE_CONFIG_DIR or CODEX_HOME and with the Vendor's command
// typed in (`vendors.openSignInTerminal`, a `local` channel), as the first-run screen opens the one of `gh auth login`
// (src/renderer/shell/FirstRunChecks.tsx). The person signs in there; worfy reads nothing they type. The Node is removed
// when its shell ends.
import { failureReason } from '../../shared/ipc/channels'
import { applyLayoutOp } from '../canvas/useLayout'
import { focusCanvasNode } from '../find/canvas-requests'
import { invoke, subscribe, windowMachine } from '../ipc'
import { activeProject, projectsNow } from '../projects/useProjects'
import { setView } from '../session/navigation'

const TERMINAL_SIZE = { w: 560, h: 340 }

/**
 * Why this window cannot show the Terminal of a sign-in of this Machine, or undefined when it can (worfy-polish ticket
 * 320). A window on a Linked machine has only that Machine's Canvas: a Terminal made on it would be a shell there.
 */
export function signInTerminalRefusal(): string | undefined {
  if (windowMachine() === null) return undefined
  return "Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's Canvas."
}

/** The sign-ins whose Terminal is opening now, by account. */
const opening = new Map<string, Promise<string | undefined>>()

/**
 * Opens the Terminal of `accountId`'s sign-in on the active Project's Canvas and shows it; answers why not, or undefined.
 * Pressed again while it opens, it is the same Terminal (worfy-polish ticket 527).
 */
export function openAccountSignInTerminal(accountId: string): Promise<string | undefined> {
  const before = opening.get(accountId)
  if (before !== undefined) return before
  const now = openTerminal(accountId).finally(() => opening.delete(accountId))
  opening.set(accountId, now)
  return now
}

async function openTerminal(accountId: string): Promise<string | undefined> {
  const refusal = signInTerminalRefusal()
  if (refusal !== undefined) return refusal
  const project = activeProject(projectsNow())
  if (project === undefined) return 'Open a Project first: the Terminal of the sign-in opens on its Canvas.'
  const projectId = project.id
  // The camera this machine saved for the Canvas: the Terminal lands in sight.
  const camera = await invoke('viewport.get', { projectId })
  const viewport = (camera.ok ? camera.value : null) ?? { x: 0, y: 0, zoom: 1 }
  const id = `terminal-${crypto.randomUUID()}`
  // Hidden until its shell runs: the Node's own view must not start a shell without the account's folder first.
  const created = await applyLayoutOp(projectId, {
    op: 'create',
    node: { id, kind: 'terminal', x: Math.round(-viewport.x / viewport.zoom) + 40, y: Math.round(-viewport.y / viewport.zoom) + 40, ...TERMINAL_SIZE, hidden: true },
  })
  if (created !== undefined) return created
  // When its shell ends, the Node goes: a shell started again in it would have neither the account's folder nor
  // anything saying whose sign-in it was. Listened to before the shell starts, so that a quick end is not missed.
  const stop = subscribe('terminal.exit', (ended) => {
    if (ended.projectId !== projectId || ended.nodeId !== id) return
    stop()
    void applyLayoutOp(projectId, { op: 'remove', id })
  })
  const opened = await invoke('vendors.openSignInTerminal', { accountId, projectId, nodeId: id, cols: 80, rows: 24 })
  if (!opened.ok) {
    stop()
    await applyLayoutOp(projectId, { op: 'remove', id })
    return failureReason('vendors.openSignInTerminal', opened.error)
  }
  const shown = await applyLayoutOp(projectId, { op: 'hide', id, hidden: false })
  if (shown !== undefined) return shown
  setView('canvas')
  focusCanvasNode(projectId, id)
  return undefined
}
