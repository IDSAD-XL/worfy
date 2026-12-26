// The events of a real Session whose turn a person interrupts while its agent is still being started (Session.interrupt):
// what the window gets, for test/unit/message-input-cache-line.test.tsx. The web tests' types do not follow main's code,
// so that test imports this file by a path the type checker does not follow; the text and the type below keep the two in step.
import { vi } from 'vitest'
import { SessionRegistry } from '../../src/main/agent/session'
import type { AgentEvent } from '../../src/shared/agent/events'

export async function interruptedStart(): Promise<AgentEvent[]> {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  // An agent that never comes up: no process, and nothing of a Vendor.
  const registry = new SessionRegistry(() => new Promise<never>(() => undefined))
  const events: AgentEvent[] = []
  const session = registry.start(process.cwd(), undefined, (_id, event) => events.push(event))
  session.send('Go on.')
  if (!(await session.interrupt())) throw new Error('no turn ran')
  const seen = [...events]
  registry.closeAll()
  vi.mocked(console.warn).mockRestore()
  return seen
}
