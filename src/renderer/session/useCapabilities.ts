import { useCallback, useEffect, useState } from 'react'
import { capabilitiesSchema, CLAUDE_CAPABILITIES, type Capabilities } from '../../shared/vendors/capabilities'
import { invoke } from '../ipc'

// What the Vendor of a Session can do, for its pickers and slash menu (worfy-multi-vendor ticket 25):
// `agent.capabilities` answers the driver's capabilities for the Session's live agent. The interface
// reads the flags and lists, never the Vendor's name. A Session whose capabilities main cannot give
// is taken for Claude Code's, as a Session Node saved without a Vendor is.

/**
 * What this hook last gave for each Session, for the first frame of a view drawn anew: a window that comes back to a
 * Project (worfy-polish ticket 506) names the effort and the permission mode at once, and the pickers do not move.
 */
const lastFound = new Map<string, Capabilities>()

/**
 * The capabilities of a Session's Vendor (`agent.capabilities`): undefined until main has answered for the Session
 * once, Claude Code's when it cannot. `refresh` asks again: a live agent may list more (its models' effort levels); so
 * does a change of `of`.
 */
export function useCapabilities(sessionId: string | null, of: string | null = null): { capabilities: Capabilities | undefined; refresh: () => void } {
  const [found, setFound] = useState<{ sessionId: string; capabilities: Capabilities } | null>(null)
  const refresh = useCallback(() => {
    if (sessionId === null) return
    void invoke('agent.capabilities', { sessionId }).then((result) => {
      const parsed = result.ok ? capabilitiesSchema.safeParse(result.value) : null
      if (parsed?.success !== true) console.warn(`agent.capabilities ${sessionId} gave nothing:`, result.ok ? 'not capabilities' : result.error)
      const capabilities = parsed?.success === true ? parsed.data : CLAUDE_CAPABILITIES
      lastFound.set(sessionId, capabilities)
      setFound({ sessionId, capabilities })
    })
  }, [sessionId])
  useEffect(refresh, [refresh, of])
  if (found !== null && found.sessionId === sessionId) return { capabilities: found.capabilities, refresh }
  return { capabilities: sessionId === null ? undefined : lastFound.get(sessionId), refresh }
}
