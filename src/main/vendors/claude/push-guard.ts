// What a scheduled run writes to GitHub waits for the owner on Claude Code (worfy-schedules ticket 06; ADR-0118, how Q1 of
// the spec holds, variant (d) of its list, the fourth, chosen by the owner 2026-12-03). The Session of a run goes in
// bypassPermissions, where Claude Code asks no one about a plain `git push`, so the approval policy never hears of it. This
// PreToolUse guard does:
//
// - a Bash, PowerShell or Monitor call whose command pushes, opens a pull request, or writes to GitHub any other way — a
//   comment, a review, a merge, an issue, a writing `gh api` or `curl` (worfy-polish ticket 369: the run has the Project's
//   review skill) — is found by scheduledRunCommand (src/main/agent/product-guard.ts, read lexically: a script that runs
//   git or gh itself goes through). What only reads is not asked about. The call is judged first by the run's judgePush
//   (src/main/schedules/approval.ts): a hard deny is refused at once with the rule's hint. In a run over several
//   repositories it goes by the one the push leaves from: the folder of the call, and a `cd` or `git -C` in it;
// - anything else waits for the owner on the Session's gate as a park does (src/main/agent/auto-approve/park.ts): the
//   request shows `parked`, the run raises its Attention item and notification from it, and it waits at most the park's
//   limit at Off, Shadow and On alike, though at the first two the policy itself would only refuse. At All (worfy-polish
//   ticket 497) it gets a yes at once and waits for nobody. Allow lets the
//   call through, Deny refuses it, and no answer in the limit refuses it: the run then ends as Needs you;
// - while a person leads the Session (the run ended and gave it back, Session.becomeAttended) nothing is asked: the
//   person's own permission mode decides, as in any Session.
import type { ApprovalRequest } from '../../agent/auto-approve/policy'
import type { Parker } from '../../agent/auto-approve/park'
import { scheduledRunCommand, type ProductToolDecision } from '../../agent/product-guard'
import { guardedShell } from '../../agent/tool-targets'
import { NOT_STARTED_MESSAGE, type ApprovalWhere, type PushVerdict } from '../session'
import type { ToolUseGuard } from './options'

/** The options of a call the owner is asked about: one answer, for this one call. */
const PUSH_OPTIONS = [
  { id: 'allow', label: 'Allow', kind: 'allow' as const },
  { id: 'deny', label: 'Deny', kind: 'deny' as const },
]

/** What the agent reads when the owner denied the push. */
export const PUSH_DENIED_MESSAGE = 'The owner denied this push in worfy. Do not push: end the turn and say what is left to push.'

/** What the agent reads when the push waited for the owner and got no answer. */
export const PUSH_UNANSWERED_MESSAGE =
  'A push or a pull request of a scheduled run waits for the owner, and this one got no answer in time, so it is refused (worfy). Do not push: end the turn and say what is left to push.'

/** What the agent reads when the owner denied another write to GitHub: a comment, a review. */
export const POST_DENIED_MESSAGE = 'The owner denied this write to GitHub in worfy. Do not post it another way: end the turn and show in your last message what you would have posted.'

/** What the agent reads when that write waited for the owner and got no answer. */
export const POST_UNANSWERED_MESSAGE =
  'What a scheduled run writes to GitHub waits for the owner, and this got no answer in time, so it is refused (worfy). Do not post it another way: end the turn and show in your last message what you would have posted.'

/** What the agent reads when the policy refused the push outright, before its hint. */
const PUSH_REFUSED_MESSAGE = 'This push is refused without a question (worfy).'
const POST_REFUSED_MESSAGE = 'This write to GitHub is refused without a question (worfy).'

/** The commands the words about a push are for; any other the guard stops is a write to GitHub. */
const PUSHES = /^(git |gh pr (create|new)$)/

/** What the guard of a scheduled run's pushes needs: the run's judge, the park on the Session's gate, and whose Session it is. */
export interface ScheduledPush {
  /** Whether the Session is still the scheduled run's: read at each call, false once a person leads it. */
  active(): boolean
  /** The run's judgePush, with the Session's id and environment (SessionApproval.judgePush). */
  judge(request: ApprovalRequest, where: ApprovalWhere): Promise<PushVerdict>
  /** Waits on the Session's gate for the owner's answer, at most the park's limit. */
  park: Parker
  /** Where the shell stood for the call, when the driver knows more than its folder (ToolUseFolders). */
  where?(toolUseId: string | null, cwd: string | null): ApprovalWhere
}

/** The guard of a scheduled run's Session: a push, a pull request or another write to GitHub waits for the owner (see above). */
export function scheduledPushGuard(push: ScheduledPush): ToolUseGuard {
  return async (tool, input, cwd, call): Promise<ProductToolDecision> => {
    const shell = guardedShell(tool)
    if (shell === undefined || !push.active()) return { allow: true }
    const command = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).command : undefined
    const found = typeof command === 'string' ? scheduledRunCommand(command, shell) : null
    if (found === null) return { allow: true }
    const pushes = PUSHES.test(found)
    const fields = input as Record<string, unknown>
    // The policy knows Bash but no Monitor: a push through Monitor is judged as the Bash command it is, hard denies too.
    const request: ApprovalRequest = { tool: shell === 'bash' ? 'Bash' : tool, input: fields }
    const where = push.where?.(call.toolUseId, cwd) ?? { cwd, scratchpad: null }
    const { answer, decision } = await push.judge(request, where)
    const refused = pushes ? PUSH_REFUSED_MESSAGE : POST_REFUSED_MESSAGE
    if (answer === 'refuse') return { allow: false, reason: decision.hint === null ? refused : `${refused}\n${decision.hint}` }
    const end = await push.park({
      toolName: tool,
      toolUseId: call.toolUseId,
      input: fields,
      blockedPath: null,
      rule: decision.rule,
      targets: decision.targets,
      options: PUSH_OPTIONS,
      note: `A scheduled run wants to ${pushes ? 'push' : 'write to GitHub'} (${found}): only the owner decides.`,
      agent: call.agent ?? null,
      signal: call.signal,
      waits: () => push.active(),
    })
    if (end.outcome === 'answered') return end.kind === 'deny' ? { allow: false, reason: pushes ? PUSH_DENIED_MESSAGE : POST_DENIED_MESSAGE } : { allow: true, asked: true }
    if (end.outcome === 'not-started') return { allow: false, reason: NOT_STARTED_MESSAGE }
    return { allow: false, reason: pushes ? PUSH_UNANSWERED_MESSAGE : POST_UNANSWERED_MESSAGE }
  }
}
