// Where a line of Needs you of the Project panel leads (worfy-project-panel ticket 07, NeedsYou.tsx): a Ticket's card
// on the Canvas, a Session, the views Pull requests, Acceptance and Schedules, and the card of the Orchestrator's own
// request in its conversation beside the panel, and the Orchestrator itself for its own Ask without a request (its Session
// in `error`), and the Start Autopilot window over the Epic of a Run that ended in a failure (ticket 08). Only views and
// windows open here: the answers go from NeedsYou.tsx and ResumeAsk.tsx.
import { openAcceptanceOf } from '../acceptance/open'
import { askStart, startQueue } from '../autopilot/start-modal'
import { showPoll } from '../polls/poll-jump'
import { openPrInboxOf } from '../pr-inbox/open'
import { projectsNow } from '../projects/useProjects'
import { openSchedules } from '../schedules/open'
import { loadOpenRequests } from '../session/store'
import { goToOrchestrator } from './go-to-orchestrator'
import { inWorkActions } from './in-work-actions'

/** What the section's lines lead to; the section's own by default (needsYouActions), a test's in a test. */
export interface NeedsYouActions {
  openTicket: (ticket: { epic: string; num: number }) => void
  openSession: (sessionId: string) => void
  /** The chat of the Session, as it opens, goes to the poll it waits with. */
  showPoll: (sessionId: string) => void
  openPullRequests: () => void
  /** On the first check of the Project that waits. */
  openAcceptance: () => void
  /** On the card of the Schedule, when the line names one. */
  openSchedules: (scheduleId?: string) => void
  /** The Orchestrator's conversation, which main starts again if it is down: for its own Ask without a request card. */
  openOrchestrator: () => void
  /** Scrolls the Orchestrator's conversation to the card of its request. */
  showOrchestratorCard: (sessionId: string, requestId: string) => void
  /** «Start again…» of a Run that ended in a failure: the Start Autopilot window over its Epic. */
  startAgain: (epic: string) => void
}

/** The card of request `requestId` in the conversation, not one the panel draws; null when the transcript has none. */
function cardInConversation(requestId: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>('[data-request-id]')) {
    if (element.getAttribute('data-request-id') === requestId && element.closest('[data-testid="project-panel"]') === null) return element
  }
  return null
}

/** Scrolls to the card and puts the focus on its first control, so the keys answer it at once. */
function reveal(card: HTMLElement): void {
  card.scrollIntoView?.({ block: 'center' })
  card.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')?.focus({ preventScroll: true })
}

/** The section's own actions in Project `projectId`. */
export function needsYouActions(projectId: string): NeedsYouActions {
  const inWork = inWorkActions(projectId)
  return {
    openTicket: inWork.openTicket,
    openSession: inWork.openSession,
    showPoll,
    openPullRequests: () => {
      void openPrInboxOf(projectId, projectsNow()?.activeId ?? undefined).then((refused) => {
        if (refused !== undefined) console.error('The Pull requests view could not be opened:', refused)
      })
    },
    openAcceptance: () => openAcceptanceOf(projectId),
    openSchedules,
    openOrchestrator: () => goToOrchestrator(projectId),
    showOrchestratorCard: (sessionId, requestId) => {
      const card = cardInConversation(requestId)
      if (card !== null) {
        reveal(card)
        return
      }
      // A window that opened after the request went out draws its card once main tells it of the request.
      void loadOpenRequests(sessionId).then(() =>
        setTimeout(() => {
          const late = cardInConversation(requestId)
          if (late !== null) reveal(late)
        }, 0),
      )
    },
    // As the Autopilot button of the Epic's frame: the window first; the start, a refusal and «Start anyway» are its own.
    startAgain: (epic) =>
      void askStart({
        projectId,
        epics: [epic],
        from: 'canvas',
        start: (mode, epics) => startQueue(projectId, epics, mode),
        startAnyway: async (mode, epics) => {
          const result = await startQueue(projectId, epics, mode, true)
          return typeof result === 'object' ? result.elsewhere : result
        },
      }),
  }
}
