// Opens the view of a check in a Check copy (worfy-guided-acceptance ticket 06), by the same ways the person has, and says when it stands
// on the screen: the view is there, and nothing in it is a skeleton of what is still read.
import type { CheckAsk } from '../../shared/ipc/check-copy'
import { currentLayout } from '../canvas/useLayout'
import { readWorfySessionNodeData } from '../claude-home/session-nodes'
import { activeProject, projectsNow } from '../projects/useProjects'
import { nodeSession, openSession, setView, useNavigation } from '../session/navigation'
import { isRunning, sessionNodeViewOf } from '../session/node-sessions'
import { closeSettings, openSettings } from '../settings/settings-window'

const LOOK_MS = 200
/** Half of what main gives a check (SHOWN_WITHIN_MS, src/main/acceptance/check-copy.ts): the reason comes from here, not from its clock. */
const WITHIN_MS = 30_000

type Open = CheckAsk['open']

/** The views that show one Epic or one Ticket. The made-up Project has none: its Tickets would need a profile of the Harness. */
const OF_AN_EPIC: readonly string[] = ['story', 'changes', 'epic-overview']

/** Asks for the view; false while what it needs has not been read yet. */
function ask({ view, node }: Open): boolean {
  if (view === 'settings') {
    openSettings()
    return true
  }
  if (view === 'session') {
    const projectId = activeProject(projectsNow())?.id
    const placed = projectId === undefined ? undefined : currentLayout(projectId)?.nodes.find(({ id }) => id === node)
    if (projectId === undefined || placed === undefined) return false
    const sessionId = readWorfySessionNodeData(placed.data)?.sessionId
    const opens = nodeSession(placed, projectId, sessionId !== undefined && isRunning(sessionNodeViewOf(sessionId)))
    if (opens === null) return false
    openSession(opens)
    return true
  }
  setView(view)
  // A view this worfy does not offer, or not yet, leads to the Canvas.
  return useNavigation.getState().view === view
}

/** The view on the screen, with everything it reads read. */
function stands(view: Open['view']): boolean {
  const place = document.querySelector(view === 'settings' ? '[data-testid="settings"]' : `.w-shell__view[data-view="${view}"]:not([hidden], [data-unshown])`)
  return place !== null && place.querySelector('[aria-busy="true"]') === null
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, LOOK_MS))

/** Null once the view stands, else why it does not. Stops, with null, when `signal` says so. */
export async function openView(open: Open, signal: AbortSignal): Promise<string | null> {
  if (OF_AN_EPIC.includes(open.view)) return `The view "${open.view}" shows one Epic, and the made-up Project has none`
  if (open.view !== 'settings') closeSettings()
  const until = Date.now() + WITHIN_MS
  while (!signal.aborted && !ask(open)) {
    if (Date.now() > until) return open.view === 'session' ? 'The Session of the check is not in the made-up Project' : `This worfy has no view "${open.view}"`
    await pause()
  }
  // Two looks in a row: between two reads of one view nothing waits for a moment.
  for (let seen = 0; !signal.aborted && seen < 2; ) {
    await pause()
    seen = stands(open.view) ? seen + 1 : 0
    if (Date.now() > until) return `The view "${open.view}" was still loading after ${WITHIN_MS / 1000} seconds`
  }
  return null
}
