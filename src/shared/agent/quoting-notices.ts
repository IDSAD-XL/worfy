// The notices of worfy's own that quote a text of another side: the name of an MCP server, the command of a call
// (worfy-polish ticket 511). The event carries that text as it came: Masking reads it before a Linked machine does, and
// does not know a word of Own words beside a hidden character once that is spelled out as \uXXXX. Whoever shows such a
// notice spells the hidden characters out, after Masking (shownNotice); one that asks a permission: codex-request.ts.
import { visible } from '../visible'

const MCP_INPUT = 'The MCP server '
const NOT_STARTED = 'worfy did not start "'

/** An MCP server of a Codex Session asked the person for input. */
export const mcpInputNotice = (server: string): string => `${MCP_INPUT}${server} asked for input, which worfy does not show here: the request was declined.`

/** The call a person allowed was not started. */
export const notStartedNotice = (call: string): string =>
  `${NOT_STARTED}${call}", though you allowed it: it could not save its record of this Session to the disk. Another program may hold the file, or the disk is full. Nothing was run, and the turn goes on: the agent can ask for it again.`

/** The text of a `notification` notice as a window shows it: one of the above on one line with nothing hidden, any other as it is. */
export const shownNotice = (text: string): string => (text.startsWith(MCP_INPUT) || text.startsWith(NOT_STARTED) ? visible(text) : text)
