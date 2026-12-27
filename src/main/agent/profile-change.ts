// The asker of profile_propose over a Session's PermissionGate (worfy-profile-proposal ticket 03, spec D1): an
// agent's proposed change of one field of its Project's Profile becomes a permission request of the Session, the
// card the owner already knows, with two answers — Accept and Decline. The same for every Vendor: a driver builds
// it from what its SessionStart gives (Claude Code: src/main/vendors/claude/session.ts; Codex: ticket 04).
//
// The question goes to the gate directly, never through the Vendor's canUseTool: no approval policy, no
// permission mode and no Always allow of the tool call answers it — only a person does. Its subject is a name no
// tool has, and it offers no `allow_always`, so the gate neither answers it from its list nor learns from it:
// every proposal is asked anew.
import { UNKNOWN_AGENT } from './permissions'
import { shownValue, type ProfileChangeAsker, type ProfileChangeProposal } from '../mcp/canvas-server'
import type { PermissionOption } from '../../shared/agent/events'
import type { SessionStart } from '../vendors/session'

/** The subject of a proposal's request: a name no tool has, so an Always allow of a tool never answers it. */
export const PROFILE_CHANGE_SUBJECT = 'worfy:profile-change'
/** The tool the request names: the canvas tool that asks. */
export const PROFILE_CHANGE_TOOL = 'profile_propose'

/** The ids of the two answers: Accept writes the field, Decline writes nothing. */
export const PROFILE_CHANGE_OPTION_IDS = { accept: 'allow', decline: 'deny' } as const

/** The answers of a proposal's card, in the order it shows them; never Always allow. */
export const PROFILE_CHANGE_OPTIONS: readonly PermissionOption[] = [
  { id: PROFILE_CHANGE_OPTION_IDS.accept, label: 'Accept', kind: 'allow' },
  { id: PROFILE_CHANGE_OPTION_IDS.decline, label: 'Decline', kind: 'deny' },
]

/** The line of the card and of Needs you: what the agent proposes. */
export const profileChangeTitle = (proposal: Pick<ProfileChangeProposal, 'field' | 'proposed'>): string => `Agent proposes ${proposal.field} = ${shownValue(proposal.proposed)}`

/**
 * Puts a proposal on the Session's gate and waits for the owner: Accept — `accept`, Decline — `decline`, a request
 * cancelled (the handler's signal: 10 minutes or the agent's cancel; the Session closing or interrupted) —
 * `cancelled`. While the Session is unattended — read at each proposal, like canUseTool's answer, since a stopped
 * run gives the Session back to a person as it runs — nobody is asked and the answer is `unattended`.
 */
export function profileChangeAsker(opts: Pick<SessionStart, 'permissions' | 'unattended'>): ProfileChangeAsker {
  return async (proposal, signal) => {
    if (opts.unattended) return 'unattended'
    const picked = await opts.permissions.ask({
      subject: PROFILE_CHANGE_SUBJECT,
      toolName: PROFILE_CHANGE_TOOL,
      toolUseId: null,
      input: { field: proposal.field, current: proposal.current, proposed: proposal.proposed, reason: proposal.reason },
      title: profileChangeTitle(proposal),
      description: proposal.reason,
      blockedPath: null,
      suggestions: [],
      options: PROFILE_CHANGE_OPTIONS.map((option) => ({ ...option })),
      // A canvas tool is not told which thread called it: it may be a Subagent in the background (worfy-polish ticket 408).
      agent: UNKNOWN_AGENT,
      // The Profile is the owner's: Auto-approval All leaves the proposal to them (worfy-polish ticket 497).
      choice: true,
      signal,
    })
    if (typeof picked !== 'string') return 'cancelled'
    return picked === PROFILE_CHANGE_OPTION_IDS.accept ? 'accept' : 'decline'
  }
}
