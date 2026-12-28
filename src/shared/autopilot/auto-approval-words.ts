// What each mode of Auto-approval means, and what All allows (worfy-polish tickets 497 and 557): one text for the Modes menu
// and its question before All (src/renderer/session/modes/), and for the card by which the chat of the Assistant proposes a
// mode (src/main/assistant/calls/present.ts). So nobody turns All on over fewer words than the menu says.
import type { AutoApprovalMode } from '../settings/app-settings'

/** The caption of each position. */
export const AUTO_APPROVAL_LABELS: Readonly<Record<AutoApprovalMode, string>> = { off: 'Off', shadow: 'Shadow', on: 'On', all: 'All' }

/** The tooltip of Off: what an unattended Run does with a permission request in it. */
export const AUTO_APPROVAL_OFF = 'Auto-approval off: in an unattended Run every permission request is refused, as before.'
/** The tooltip of Shadow. */
export const AUTO_APPROVAL_SHADOW = 'Auto-approval shadow: requests are still refused; worfy only writes to the Journal what the Approval policy would have done.'
/** The tooltip of On. */
export const AUTO_APPROVAL_ON =
  'Auto-approval on: in an unattended Run worfy answers permission requests by the Approval policy — allows what stays inside the Project, denies with a hint or parks the rest. Hard deny always applies.'
/** The tooltip of All: the one position that acts in the Sessions with a person too. */
export const AUTO_APPROVAL_ALL =
  'Auto-approval all: worfy says yes to every permission request in every Session of this Project — yours, Autopilot and Schedules — and asks nothing. Questions and plans in your Sessions still wait for you.'

/** The tooltip of each position. */
export const AUTO_APPROVAL_TITLES: Readonly<Record<AutoApprovalMode, string>> = { off: AUTO_APPROVAL_OFF, shadow: AUTO_APPROVAL_SHADOW, on: AUTO_APPROVAL_ON, all: AUTO_APPROVAL_ALL }

/** Before the list of what a "yes" to every request lets through. */
export const APPROVE_ALL_SAYS = 'worfy will say yes to every permission request, without asking you:'
export const APPROVE_ALL_ALLOWS = ['running any command', 'writing and deleting files, outside the Project too', 'git push', 'calls to your Integrations'] as const
/** In which Sessions; `machine` — the name of the Linked machine the Project lives on; null — this Machine. */
export const approveAllCovers = (machine: string | null): string =>
  `This covers every Session of this Project on ${machine ?? 'this Machine'}: your own ones and their Subagents, Autopilot and Schedules. Permission cards open now get a yes too. Questions and plans in your Sessions still wait for you.`
export const APPROVE_ALL_STAYS = 'worfy cannot undo what the agents do with it.'
