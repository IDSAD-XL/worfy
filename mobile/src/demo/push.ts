// The pushes of the made-up phone (computer.ts): iOS asks nobody here, so a UI test can look at the page before and after.
import type { Permission, PushWire } from '../push/push'

/** `name`: the value of WORFY_DEMO. */
export function createDemoPush(name: string): PushWire {
  let permission: Permission = name === 'muted' ? 'denied' : 'unasked'
  return {
    permission: async () => permission,
    ask: async () => (permission = 'allowed'),
    address: () => Promise.reject(new Error('A made-up phone has no device token')),
    take: async () => null,
    addListener: () => ({ remove: () => undefined }),
  }
}
