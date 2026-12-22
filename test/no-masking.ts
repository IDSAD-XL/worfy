// The Sessions of a registry without Masking, for a test whose subject is not Masking: a text goes to a Linked machine as it is.
import type { MaskedSessions } from '../src/main/agent/client-events'

export const NO_MASKING: MaskedSessions = {
  get: (id) => {
    throw new Error(`No live Session ${id}`)
  },
  find: () => undefined,
  vendorOf: () => undefined,
  masking: null,
}
