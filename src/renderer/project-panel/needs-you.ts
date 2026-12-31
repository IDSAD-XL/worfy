// What the section Needs you of the Project panel shows of a list of Asks (worfy-project-panel ticket 07; the spec's
// adviser decisions on the Asks), apart from React (NeedsYou.tsx): which Ask stands open, which are the Orchestrator's
// own, where a Ticket's step leads and what «Details» shows. Pure: no DOM, no IPC. The message an answer to a Ticket
// sends the Orchestrator is in src/shared/chat/ticket-answer.ts.
import type { Ask } from '../../shared/asks/asks'

/** The kinds of Ask whose body ResumeAsk.tsx draws, each with its own answer (worfy-project-panel ticket 08). */
export const RESUME_KINDS: ReadonlySet<Ask['kind']> = new Set(['run-cut-off', 'run-failed', 'session-error', 'session-cut-off', 'side-effects', 'schedule-paused'])

/** The line under the answer field while a Run of Autopilot goes on. */
export const RUN_GOES_ON = 'Autopilot runs: your answer waits in its queue and changes the run'

/** The Session an Ask leads to, or null for an Ask of a Ticket, a Run or a view. */
export const sessionOf = (ask: Pick<Ask, 'target'>): string | null => (ask.target.kind === 'session' ? ask.target.sessionId : null)

/**
 * An Ask of the Orchestrator itself: its card stands in the conversation beside the panel, so the panel draws it as one
 * line that scrolls the conversation to it, never a second card. `orchestrator` holds every id the Orchestrator goes by.
 */
export function isOrchestratorAsk(ask: Pick<Ask, 'target'>, orchestrator: ReadonlySet<string>): boolean {
  const session = sessionOf(ask)
  return session !== null && orchestrator.has(session)
}

/** Whether an Ask opens in place in the list: one the panel answers, but not the Orchestrator's own. */
export function opensInPlace(ask: Pick<Ask, 'answerHere' | 'target'>, orchestrator: ReadonlySet<string>): boolean {
  return ask.answerHere && !isOrchestratorAsk(ask, orchestrator)
}

/**
 * The Ask that stands open (Q30): the one the person chose while it is in the list, else the first that opens in place
 * and is not «Sent»; null when none opens in place. The others are one line each.
 */
export function openAsk(asks: readonly Ask[], orchestrator: ReadonlySet<string>, chosen: string | null): string | null {
  const opening = asks.filter((ask) => opensInPlace(ask, orchestrator))
  if (chosen !== null && opening.some((ask) => ask.id === chosen)) return chosen
  return (opening.find((ask) => ask.sent?.state !== 'sent') ?? opening[0])?.id ?? null
}

/** Where «Open» of a Ticket's step leads: a link in its text, or a view of worfy it names. */
export type ActionTarget = { kind: 'url'; url: string } | { kind: 'view'; view: 'acceptance' | 'pull-requests' | 'schedules' }

/**
 * The place a step names (worfy-polish ticket 220): its first http(s) link, without the punctuation that ends a
 * sentence, else the view of worfy it names by its name; null when it names neither, and the step has no «Open».
 */
export function actionTarget(action: string): ActionTarget | null {
  const link = /https?:\/\/\S+/.exec(action)?.[0].replace(/[.,;:!?)»"']+$/, '')
  if (link !== undefined && link !== '') return { kind: 'url', url: link }
  if (/\bAcceptance\b/i.test(action)) return { kind: 'view', view: 'acceptance' }
  if (/\bPull requests?\b/i.test(action)) return { kind: 'view', view: 'pull-requests' }
  if (/\bSchedules\b/i.test(action)) return { kind: 'view', view: 'schedules' }
  return null
}

/** The heading of the section a Ticket says what happens under, in English. */
const WHAT_HAPPENS = /^##[ \t]+What happens[ \t]*$/i

/**
 * What «Details» shows of a Ticket file (worfy-polish ticket 220): the text of its section «What happens» up to the next
 * `## ` heading, trimmed — null without one — and the first http(s) link of its `Source:` line, the decision it came
 * from — null without one. A Ticket written in another language names that section in its own words, and it comes
 * first (the Tickets of worfy itself): without the English heading, the first `## ` section stands for it.
 */
export function ticketDetails(text: string): { happens: string | null; source: string | null } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const named = lines.findIndex((line) => WHAT_HAPPENS.test(line))
  const at = named !== -1 ? named : lines.findIndex((line) => line.startsWith('## '))
  let happens: string | null = null
  if (at !== -1) {
    const end = lines.findIndex((line, index) => index > at && line.startsWith('## '))
    happens = lines.slice(at + 1, end === -1 ? undefined : end).join('\n').trim() || null
  }
  const sourceLine = lines.find((line) => /^Source:/.test(line)) ?? ''
  const source = /https?:\/\/[^\s)>\]]+/.exec(sourceLine)?.[0].replace(/[.,;:!?»"']+$/, '') ?? null
  return { happens, source }
}
