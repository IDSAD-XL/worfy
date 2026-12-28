// Which merged branches a Session of worfy worked on (worfy-insights ticket 03). A Session of worfy is one with a journal in
// `session-states/` (src/main/agent/session-states.ts): worfy ran it on this Machine, Claude Code and Codex alike, in the
// last 35 days. It is linked to a branch when it, or a Subagent of it, is bound to the Ticket of that branch, or when it was
// on that branch at any time. The rules of a Binding are those of the Canvas (src/shared/binding/agents.ts).
//
// Nothing here is written, and nothing asks a Vendor for more than the Bindings of the Canvas do.
import { resolveAgentBindings } from '../../../shared/binding/agents'
import { bindingTargetLabel, EMPTY_AGENT_SIGNALS, resolveBinding, type BindingWorkflow } from '../../../shared/binding/resolve'
import type { ManualBinding, SessionBindingSignals } from '../../../shared/ipc/bindings'

/** What binds a Session, and `branches`: every git branch it was on. */
export type SessionHistory = Pick<SessionBindingSignals, 'session' | 'subagents'> & { branches: readonly string[] }

export interface SessionSources {
  /** The stored Bindings of a Project, by hand and by a launch. */
  stored(projectId: string): readonly ManualBinding[]
  workflow(root: string): Promise<BindingWorkflow | undefined>
  /** The ids of the Sessions of worfy whose folder is this Project, the one written last first. */
  own(root: string): Promise<readonly string[]>
  /** What the history of one of them says, with its Subagents; null when there is none. */
  signals(root: string, sessionId: string): Promise<SessionHistory | null>
}

/** Branches that are nobody's: work is gathered there, and every Session of the main checkout is on one. */
const MAIN_BRANCHES: ReadonlySet<string> = new Set(['main', 'master', 'trunk', 'develop', 'development', 'dev'])
/** `release`, `releases/2.1`, `release-2.1`, `release-v2`: nobody's too, unless it is the branch of a Ticket (of an Epic `release`). */
const RELEASE_BRANCH = /^releases?(?:\/.*|-v?\d.*)?$/u

/** The Ticket `branch` is the branch of; null for none. */
function ticketOfBranch(branch: string, workflow: BindingWorkflow | undefined): string | null {
  const target = resolveBinding({ signals: { ...EMPTY_AGENT_SIGNALS, gitBranch: branch } }, workflow)?.target
  return target?.kind === 'ticket' ? bindingTargetLabel(target) : null
}

/** Those of `branches` where work is gathered, by their names; the main branch of a repository may have another one. */
export async function gatheringBranches(project: { path: string }, branches: readonly string[], sources: Pick<SessionSources, 'workflow'>): Promise<ReadonlySet<string>> {
  const releases = branches.filter((branch) => RELEASE_BRANCH.test(branch))
  const workflow = releases.length === 0 ? undefined : await sources.workflow(project.path)
  return new Set(branches.filter((branch) => MAIN_BRANCHES.has(branch) || (releases.includes(branch) && ticketOfBranch(branch, workflow) === null)))
}

/** Those of `branches` a Session of worfy worked on, each with whether it is the branch of a Ticket. */
export async function branchesOfSessions(project: { id: string; path: string }, branches: readonly string[], sources: SessionSources): Promise<ReadonlyMap<string, boolean>> {
  const found = new Map<string, boolean>()
  const wanted = new Set(branches.filter((branch) => !MAIN_BRANCHES.has(branch)))
  if (wanted.size === 0) return found
  const own = await sources.own(project.path)
  if (own.length === 0) return found

  const workflow = await sources.workflow(project.path)
  const ticketOf = new Map<string, string>()
  for (const branch of wanted) {
    const ticket = ticketOfBranch(branch, workflow)
    if (ticket !== null) ticketOf.set(branch, ticket)
    else if (RELEASE_BRANCH.test(branch)) wanted.delete(branch)
  }
  const link = (fits: (branch: string) => boolean): void => {
    for (const branch of wanted) {
      if (!fits(branch)) continue
      wanted.delete(branch)
      found.set(branch, ticketOf.has(branch))
    }
  }

  const manual = sources.stored(project.id)
  // First what is known without a file: the Bindings that are stored.
  for (const read of [false, true]) {
    for (const id of own) {
      if (wanted.size === 0) return found
      const history = read ? await sources.signals(project.path, id) : null
      if (read && history === null) continue
      const bindings = resolveAgentBindings({ sessionIds: [id], signals: new Map(history === null ? [] : [[id, { found: true, session: history.session, subagents: history.subagents }]]), manual, workflow })
      const tickets = new Set([...bindings.values()].map(({ target }) => (target.kind === 'ticket' ? bindingTargetLabel(target) : null)))
      const was = new Set(history?.branches)
      link((branch) => was.has(branch) || tickets.has(ticketOf.get(branch) ?? ''))
    }
  }
  return found
}
