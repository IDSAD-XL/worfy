// The Bindings of every agent of a Project's Sessions (ticket 16): each Session, each Subagent with a transcript, and
// each Subagent bound by hand, resolved by the rules of resolve.ts from the stored Bindings and the signals of the
// transcripts. Pure; shared by the renderer's Canvas (src/renderer/binding/store.ts) and main's Limits ledger
// (src/main/usage/service.ts), so both place an agent on the same Ticket.
import { agentKey, isLaunchBinding, type ManualBinding, type SessionBindingSignals } from '../ipc/bindings'
import { resolveBinding, type Binding, type BindingWorkflow } from './resolve'

export interface AgentBindingsInput {
  sessionIds: readonly string[]
  signals: ReadonlyMap<string, SessionBindingSignals>
  manual: readonly ManualBinding[]
  workflow: BindingWorkflow | undefined
}

/**
 * The Binding of every agent of these Sessions, by agentKey(): each Session, each Subagent that
 * has a transcript, and each Subagent the user bound by hand. Agents without a Binding are left out.
 */
export function resolveAgentBindings({ sessionIds, signals, manual, workflow }: AgentBindingsInput): Map<string, Binding> {
  const byKey = (launch: boolean) =>
    new Map(manual.filter((binding) => isLaunchBinding(binding) === launch).map((binding) => [agentKey(binding.sessionId, binding.agentId), binding.target]))
  const manualByKey = byKey(false)
  const launchByKey = byKey(true)
  const result = new Map<string, Binding>()
  const add = (key: string, binding: Binding | null) => {
    if (binding) result.set(key, binding)
  }
  for (const sessionId of sessionIds) {
    const found = signals.get(sessionId)
    add(sessionId, resolveBinding({ manual: manualByKey.get(sessionId), launch: launchByKey.get(sessionId), signals: found?.session }, workflow))
    for (const { agentId, signals: own } of found?.subagents ?? []) {
      const key = agentKey(sessionId, agentId)
      add(key, resolveBinding({ manual: manualByKey.get(key), launch: launchByKey.get(key), signals: own, subagent: true }, workflow))
    }
    for (const binding of manual) {
      const key = agentKey(binding.sessionId, binding.agentId)
      if (binding.sessionId === sessionId && binding.agentId !== null && !result.has(key))
        add(key, resolveBinding({ manual: manualByKey.get(key), launch: launchByKey.get(key), subagent: true }, workflow))
    }
  }
  return result
}
